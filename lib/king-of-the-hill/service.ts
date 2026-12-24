import 'server-only'

import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { acquireAutomationLock, releaseAutomationLock } from '@/lib/automation/locks'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { createLeagueChatMessage } from '@/lib/league-chat/LeagueChatMessageService'
import { playoffRoundWeeks, readChampionshipLength } from '@/lib/playoff-runtime/playoffRoundWeeks'
import { readPlayoffSeriesLengths } from '@/lib/playoff-runtime/playoffSeries'
import { readExtraMatchupRecord } from '@/lib/redraft/oddTeamExtraMatchupRules'
import { isPreLeagueMatchup } from '@/lib/redraft/preLeagueWeeksRules'
import { scoreRosterForWeek, weekRosterAsOf } from '@/lib/redraft/scoringEngine'
import { REDRAFT_SEASON_STATUS } from '@/lib/redraft/seasonStatus'
import { isSealedWeek } from '@/lib/redraft/weekSealed'
import { adjustmentFor, readScoreAdjustments } from '@/lib/score-adjustments/scoreAdjustments'
import { loadDroppedPlayerHoldPolicy } from '@/lib/waiver-wire/dropped-player-waivers'
import { maxHoldHours } from '@/lib/waiver-wire/hold-by-position'
import { getEffectiveLeagueWaiverSettings } from '@/lib/waiver-wire/settings-service'
import { kothChampionAnnouncement, kothChampionChatKey, kothWeekAnnouncement, kothWeekChatKey, type KothReleaseKind } from './announcement'
import { decideCrownWeek, selectCrownDrops, type KothDropCandidate, type KothWeekTeam } from './crown'
import { crownMatchupFor, setCrownBonus } from './crownBonus'
import { releaseCrownPlayer } from './crownDrops'
import { isKingOfTheHillLeague, kothBonusFor, kothDropsApply, readKingOfTheHillRules, type KingOfTheHillRules } from './rules'
import {
  KOTH_DROP_MAX_ATTEMPTS,
  KOTH_PHASE,
  appendKothEntry,
  kothBonusForRound,
  readKothPastKings,
  readKothState,
  replaceKothEntry,
  withKothState,
  type KothPastKing,
  type KothLedgerBonus,
  type KothLedgerDrop,
  type KothLedgerEntry,
  type KothSeasonState,
} from './state'

/**
 * King of the Hill, week by week.
 *
 * ONE DECISION PER FINISHED WEEK, IN ORDER. Every run looks for weeks that are sealed and not yet in the
 * crown record, decides each one from the scores the league recorded, and writes the decision down
 * before doing anything about it. What follows from a decision — the King's bonus for the week ahead,
 * the players a dethroned King loses, the post in league chat — is then carried out FROM the record, and
 * ticked off on it. A run that dies halfway is finished by the next one; nothing is ever decided twice.
 *
 * REGULAR SEASON. A week is decided once every head-to-head game in it is final. The King's bonus for
 * the next week is written onto his matchup at that moment (./crownBonus.ts), so it is on the
 * scoreboard from the first kickoff.
 *
 * PLAYOFFS. A round is decided once the bracket has advanced past it, from the round's final scores.
 * Only a team that won its game can take the crown. The King's bonus counts in the playoff scorer
 * (lib/playoff-runtime/playoffRoundScoring.ts) when the league keeps it on; the players a dethroned
 * King loses are released only when the commissioner turned playoff drops on.
 *
 * Called from the score sync after a week seals, from the playoff scorer before it scores a round, and
 * from season finalize, which also crowns the champion. Every call is safe to repeat.
 */

const LOCK_TTL_MS = 5 * 60_000
const CHAMPION_LOCK_TRIES = 5
const CHAMPION_LOCK_WAIT_MS = 400

export type KothRunOutcome = 'not_king_of_the_hill' | 'not_supported' | 'busy' | 'no_season' | 'ok'

export type KothRunResult = {
  outcome: KothRunOutcome
  /** Weeks and playoff rounds decided by this run. */
  decided: number
  /** The team wearing the crown after this run. */
  king: string | null
  announced: number
  dropped: number
  /** Decisions with something still to carry out (a busy waiver lock, a failed post): the next run retries. */
  pending: number
}

type SeasonRow = {
  id: string
  leagueId: string
  season: number
  status: string
  totalWeeks: number
  playoffStartWeek: number
}

type LeagueRow = {
  id: string
  userId: string | null
  sport: string | null
  platform: string | null
  leagueType: string | null
  leagueVariant: string | null
  settings: unknown
  playoffWeeksPerRound: number | null
}

type RosterRow = {
  id: string
  ownerId: string | null
  managerUserId: string | null
  teamName: string | null
  ownerName: string | null
  pointsFor: number | null
  wins: number | null
}

type Ctx = {
  season: SeasonRow
  league: LeagueRow
  rules: KingOfTheHillRules
  rosters: Map<string, RosterRow>
  lastRegularWeek: number
  hasPlayoffs: boolean
}

const round2 = (n: number) => Math.round(n * 100) / 100

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function scoringMode(settings: unknown): string {
  const s = record(settings)
  return String(s.scoring_mode ?? record(s.scoringSettings).scoringMode ?? 'points')
}

async function withCrownLock<T>(leagueId: string, fn: () => Promise<T>): Promise<{ ran: true; value: T } | { ran: false }> {
  const key = `koth:crown:${leagueId}`
  const owner = `koth:${randomUUID()}`
  let held = false
  try {
    const lock = await acquireAutomationLock(key, { owner, ttlMs: LOCK_TTL_MS })
    if (!lock.ok) {
      if (String(lock.reason ?? '').startsWith('Lock held')) return { ran: false }
      console.warn(`[king-of-the-hill] league ${leagueId}: lock unavailable (${lock.reason}); proceeding without it`)
    } else held = true
  } catch (e) {
    // A broken lock table must not stop the crown: the record itself refuses a week decided twice.
    console.warn(`[king-of-the-hill] league ${leagueId}: lock failed; proceeding without it`, e instanceof Error ? e.message : e)
  }
  try {
    return { ran: true, value: await fn() }
  } finally {
    if (held) await releaseAutomationLock(key, owner).catch(() => undefined)
  }
}

async function loadContext(seasonId: string): Promise<{ ctx: Ctx } | { outcome: Exclude<KothRunOutcome, 'ok' | 'busy'> }> {
  const season = (await prisma.redraftSeason.findUnique({
    where: { id: seasonId },
    select: { id: true, leagueId: true, season: true, status: true, totalWeeks: true, playoffStartWeek: true },
  })) as SeasonRow | null
  if (!season) return { outcome: 'no_season' }
  const league = (await prisma.league.findUnique({
    where: { id: season.leagueId },
    select: { id: true, userId: true, sport: true, platform: true, leagueType: true, leagueVariant: true, settings: true, playoffWeeksPerRound: true },
  })) as LeagueRow | null
  if (!league) return { outcome: 'no_season' }
  if (!isKingOfTheHillLeague(league)) return { outcome: 'not_king_of_the_hill' }
  // The crown is decided on points and carried out on our own rosters, waivers and chat.
  if (!isNativePlatform(league.platform) || scoringMode(league.settings) !== 'points') return { outcome: 'not_supported' }
  const rosterRows = (await prisma.redraftRoster.findMany({
    where: { seasonId: season.id },
    select: { id: true, ownerId: true, managerUserId: true, teamName: true, ownerName: true, pointsFor: true, wins: true },
  })) as RosterRow[]
  const hasPlayoffs = season.playoffStartWeek > 0 && season.playoffStartWeek <= season.totalWeeks
  return {
    ctx: {
      season,
      league,
      rules: readKingOfTheHillRules(league.settings),
      rosters: new Map(rosterRows.map((r) => [r.id, r])),
      lastRegularWeek: hasPlayoffs ? season.playoffStartWeek - 1 : season.totalWeeks,
      hasPlayoffs,
    },
  }
}

const nameOf = (ctx: Ctx) => (rosterId: string | null | undefined) => {
  const row = rosterId ? ctx.rosters.get(rosterId) : null
  return row?.teamName?.trim() || row?.ownerName?.trim() || 'A team'
}

async function readState(ctx: Ctx): Promise<KothSeasonState> {
  const row = await prisma.specialtyPhaseState.findUnique({ where: { leagueId: ctx.league.id }, select: { metadata: true } })
  return readKothState(row?.metadata ?? null, ctx.season.id, ctx.season.season)
}

async function saveState(ctx: Ctx, state: KothSeasonState): Promise<void> {
  const row = await prisma.specialtyPhaseState.findUnique({ where: { leagueId: ctx.league.id }, select: { metadata: true } })
  const metadata = {
    ...withKothState(row?.metadata ?? null, state),
    season: ctx.season.season,
    crown: state.king ? { holderRosterId: state.king, sinceWeek: state.kingSince } : null,
  } as Prisma.InputJsonObject
  await prisma.specialtyPhaseState.upsert({
    where: { leagueId: ctx.league.id },
    create: { leagueId: ctx.league.id, currentPhase: KOTH_PHASE, currentWeekContext: state.lastDecidedWeek, metadata },
    update: { currentPhase: KOTH_PHASE, currentWeekContext: state.lastDecidedWeek, metadata },
  })
}

type MatchupRow = {
  id: string
  week: number
  type: string | null
  homeRosterId: string
  awayRosterId: string | null
  homeScore: number | null
  awayScore: number | null
  status: string
  isMedianMatchup: boolean | null
  lineupSnapshots: unknown
}

/**
 * Every team's score for a regular-season week, as the league recorded it. A team on a bye has no game,
 * but it still scored: its number is the bye row's when that row was scored, else worked out now.
 */
async function regularWeekTeams(ctx: Ctx, week: number, rows: readonly MatchupRow[]): Promise<KothWeekTeam[]> {
  const teams: KothWeekTeam[] = []
  const season = (rosterId: string) => ({
    seasonPoints: Number(ctx.rosters.get(rosterId)?.pointsFor ?? 0),
    wins: Number(ctx.rosters.get(rosterId)?.wins ?? 0),
  })
  for (const m of rows) {
    if (!m.awayRosterId) continue
    const home = Number(m.homeScore ?? 0)
    const away = Number(m.awayScore ?? 0)
    teams.push({ rosterId: m.homeRosterId, score: home, opponentRosterId: m.awayRosterId, opponentScore: away, ...season(m.homeRosterId) })
    teams.push({ rosterId: m.awayRosterId, score: away, opponentRosterId: m.homeRosterId, opponentScore: home, ...season(m.awayRosterId) })
  }
  const played = new Map(teams.map((t) => [t.rosterId, t.score]))
  let adjustments: ReturnType<typeof readScoreAdjustments> | null = null
  for (const m of rows) {
    if (m.awayRosterId || played.has(m.homeRosterId)) continue
    let score: number
    if (m.status !== 'scheduled') score = Number(m.homeScore ?? 0)
    else {
      const summary = await scoreRosterForWeek({ leagueId: ctx.league.id, rosterId: m.homeRosterId, week, seasonYear: ctx.season.season })
      // Read now, not from `ctx`: a run catching up on two weeks wrote this week's bonus a moment ago.
      adjustments ??= readScoreAdjustments((await prisma.league.findUnique({ where: { id: ctx.league.id }, select: { settings: true } }))?.settings)
      score = round2(summary.points + adjustmentFor(adjustments, m.id, m.homeRosterId))
    }
    // The extra matchup an odd-team league can play instead of the bye is that team's game for the week.
    const extra = readExtraMatchupRecord(m.lineupSnapshots)
    const opponentScore = extra ? played.get(extra.opponentRosterId) ?? null : null
    teams.push({
      rosterId: m.homeRosterId,
      score,
      opponentRosterId: extra && opponentScore != null ? extra.opponentRosterId : null,
      opponentScore,
      ...season(m.homeRosterId),
    })
  }
  return teams
}

/**
 * The players a dethroned King loses: his top scorers over `weeks`, one per position, among the players
 * still on his roster. Scored the way the week was scored, bench included, and on the roster that played it:
 * a player he picked up after the week ended scored nothing for him, so he is not one of his top scorers.
 */
async function planCrownDrops(ctx: Ctx, rosterId: string, weeks: readonly number[], count: number): Promise<KothLedgerDrop[]> {
  const points = new Map<string, { points: number; isStarter: boolean }>()
  const games = (await prisma.redraftMatchup.findMany({
    where: { seasonId: ctx.season.id, week: { in: [...weeks] }, OR: [{ homeRosterId: rosterId }, { awayRosterId: rosterId }] },
  })) as unknown as MatchupRow[]
  for (const week of weeks) {
    const game = games.find((m) => m.week === week && !m.isMedianMatchup)
    const summary = await scoreRosterForWeek({
      leagueId: ctx.league.id, rosterId, week, seasonYear: ctx.season.season, includeBench: true, collectPlayerPoints: true,
      rosterAsOf: game ? weekRosterAsOf(game) : null,
    })
    for (const p of summary.playerPoints ?? []) {
      const prev = points.get(p.playerId)
      points.set(p.playerId, { points: round2((prev?.points ?? 0) + p.points), isStarter: Boolean(prev?.isStarter) || p.isStarter })
    }
  }
  const held = (await prisma.redraftRosterPlayer.findMany({
    where: { rosterId, droppedAt: null },
    select: { playerId: true, playerName: true, position: true },
  })) as Array<{ playerId: string; playerName: string; position: string }>
  const candidates: KothDropCandidate[] = held.flatMap((p) => {
    const scored = points.get(p.playerId)
    return scored ? [{ playerId: p.playerId, playerName: p.playerName, position: p.position, points: scored.points, isStarter: scored.isStarter }] : []
  })
  return selectCrownDrops(candidates, count, ctx.league.sport).map((p) => ({
    playerId: p.playerId, playerName: p.playerName, position: p.position, points: p.points, status: 'pending' as const,
  }))
}

/** Decide every sealed regular-season week not yet in the record. Returns whether the regular season is fully decided. */
async function decideRegularWeeks(ctx: Ctx, start: KothSeasonState): Promise<{ state: KothSeasonState; decided: number; complete: boolean }> {
  let state = start
  let decided = 0
  for (let week = state.lastDecidedWeek + 1; week <= ctx.lastRegularWeek; week += 1) {
    const all = (await prisma.redraftMatchup.findMany({ where: { seasonId: ctx.season.id, week } })) as unknown as MatchupRow[]
    const rows = all.filter((m) => !m.isMedianMatchup && !isPreLeagueMatchup(m))
    // No games of this league's own in the week (it started later): nothing to decide.
    if (rows.length === 0) continue
    if (!isSealedWeek(rows)) return { state, decided, complete: false }
    // The King is still owed this week's bonus (the write failed): the week waits for it, or the crown
    // would be decided on a score that is short. The next run writes the bonus first, then decides.
    const owed = state.entries[state.entries.length - 1]?.bonus
    if (owed && !owed.applied && owed.weeks.includes(week) && crownMatchupFor(rows, owed.rosterId)) return { state, decided, complete: false }

    const teams = await regularWeekTeams(ctx, week, rows)
    const decision = decideCrownWeek({ mode: ctx.rules.crownMode, king: state.king, teams })
    if (decision.outcome === 'no_decision') return { state, decided, complete: false }

    let bonus: KothLedgerBonus | null = null
    if (decision.kingAfter && ctx.rules.crownBonus > 0) {
      if (week < ctx.lastRegularWeek) bonus = { rosterId: decision.kingAfter, points: ctx.rules.crownBonus, weeks: [week + 1], applied: false }
      else if (ctx.hasPlayoffs && ctx.rules.playoffBonus) bonus = { rosterId: decision.kingAfter, points: ctx.rules.crownBonus, weeks: [], round: 1 }
    }
    const drops = decision.outcome === 'dethroned' && decision.kingBefore && kothDropsApply(false, ctx.rules)
      ? await planCrownDrops(ctx, decision.kingBefore, [week], ctx.rules.dropCount)
      : []
    const entry: KothLedgerEntry = {
      week, phase: 'regular', mode: ctx.rules.crownMode, ...decision, bonus, drops, announced: false, decidedAt: new Date().toISOString(),
    }
    state = appendKothEntry(state, entry)
    await saveState(ctx, state)
    decided += 1
    state = await settleEntry(ctx, state, entry)
  }
  return { state, decided, complete: true }
}

type PlayoffMatchup = {
  id: string
  homeRosterId: string | null
  awayRosterId: string | null
  homeScore: number | null
  awayScore: number | null
  winnerRosterId: string | null
  status: string
  metadata: unknown
}
type PlayoffRound = { roundNumber: number; roundName: string | null; status: string; matchups: PlayoffMatchup[] }

/** A game on the way to the title: not the third-place game, not the consolation bracket. */
function isTitlePath(m: PlayoffMatchup): boolean {
  const type = String(record(m.metadata).bracketType ?? 'championship').toLowerCase().replace('-', '_')
  return type !== 'third_place' && type !== 'consolation'
}

async function loadTitleRounds(ctx: Ctx): Promise<PlayoffRound[]> {
  const rounds = (await prisma.redraftPlayoffRound.findMany({
    where: { seasonId: ctx.season.id, roundNumber: { lt: 100 } },
    orderBy: { roundNumber: 'asc' },
    select: {
      roundNumber: true,
      roundName: true,
      status: true,
      matchups: {
        orderBy: { matchupNumber: 'asc' },
        select: { id: true, homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true, winnerRosterId: true, status: true, metadata: true },
      },
    },
  })) as unknown as PlayoffRound[]
  return rounds.filter((r) => r.roundNumber >= 1 && r.roundNumber < 100)
}

/** Decide every playoff round the bracket has advanced past and the record does not hold yet. */
async function decidePlayoffRounds(ctx: Ctx, start: KothSeasonState): Promise<{ state: KothSeasonState; decided: number }> {
  let state = start
  let decided = 0
  const rounds = await loadTitleRounds(ctx)
  if (rounds.length === 0) return { state, decided }
  const finalRound = rounds[rounds.length - 1]!.roundNumber
  const seriesLengths = readPlayoffSeriesLengths(ctx.league.settings)
  const championshipLength = readChampionshipLength(ctx.league.settings)

  for (const round of rounds) {
    if (state.entries.some((e) => e.phase === 'playoffs' && e.round === round.roundNumber)) continue
    const title = round.matchups.filter(isTitlePath)
    const games = title.filter((m): m is PlayoffMatchup & { homeRosterId: string; awayRosterId: string } =>
      Boolean(m.homeRosterId && m.awayRosterId) && m.status !== 'bye')
    if (games.length === 0) continue
    // Decided only once the bracket has named every winner: a tied game is settled there, by seed.
    if (!games.every((m) => m.winnerRosterId && m.homeScore != null && m.awayScore != null)) break

    const season = (rosterId: string) => ({
      seasonPoints: Number(ctx.rosters.get(rosterId)?.pointsFor ?? 0),
      wins: Number(ctx.rosters.get(rosterId)?.wins ?? 0),
    })
    const teams: KothWeekTeam[] = games.flatMap((m) => {
      const home = Number(m.homeScore)
      const away = Number(m.awayScore)
      return [
        { rosterId: m.homeRosterId, score: home, opponentRosterId: m.awayRosterId, opponentScore: away, result: m.winnerRosterId === m.homeRosterId ? 'win' as const : 'loss' as const, ...season(m.homeRosterId) },
        { rosterId: m.awayRosterId, score: away, opponentRosterId: m.homeRosterId, opponentScore: home, result: m.winnerRosterId === m.awayRosterId ? 'win' as const : 'loss' as const, ...season(m.awayRosterId) },
      ]
    })
    const playing = new Set(teams.map((t) => t.rosterId))
    const resting = new Set(title.flatMap((m) => [m.homeRosterId, m.awayRosterId]).filter((id): id is string => Boolean(id) && !playing.has(id as string)))
    const decision = decideCrownWeek({
      mode: ctx.rules.crownMode,
      king: state.king,
      teams,
      kingIdle: Boolean(state.king && resting.has(state.king)),
      successors: games.map((m) => m.winnerRosterId as string),
    })
    if (decision.outcome === 'no_decision') break

    const weeks = playoffRoundWeeks({
      playoffStartWeek: ctx.season.playoffStartWeek,
      roundNumber: round.roundNumber,
      weeksPerRound: ctx.league.playoffWeeksPerRound,
      finalRoundNumber: finalRound,
      championshipLength,
      seriesLengths,
    })
    const bonus: KothLedgerBonus | null =
      decision.kingAfter && ctx.rules.crownBonus > 0 && ctx.rules.playoffBonus && round.roundNumber < finalRound
        ? { rosterId: decision.kingAfter, points: ctx.rules.crownBonus, weeks: [], round: round.roundNumber + 1 }
        : null
    const drops = decision.outcome === 'dethroned' && decision.kingBefore && kothDropsApply(true, ctx.rules)
      ? await planCrownDrops(ctx, decision.kingBefore, weeks, ctx.rules.dropCount)
      : []
    const entry: KothLedgerEntry = {
      week: weeks[weeks.length - 1]!, phase: 'playoffs', round: round.roundNumber, weeks, mode: ctx.rules.crownMode,
      ...decision, bonus, drops, announced: false, decidedAt: new Date().toISOString(),
    }
    state = appendKothEntry(state, entry)
    await saveState(ctx, state)
    decided += 1
    state = await settleEntry(ctx, state, entry, round.roundName)
  }
  return { state, decided }
}

/**
 * How this league hands out a released player today, for the words of the week's post. Read from the
 * same settings the waiver run uses. Unreadable: the format's default (FAAB), the common case.
 */
async function releaseKindFor(leagueId: string): Promise<KothReleaseKind> {
  try {
    const settings = await getEffectiveLeagueWaiverSettings(leagueId)
    const policy = await loadDroppedPlayerHoldPolicy(leagueId, settings)
    if (!(maxHoldHours(policy) > 0)) return 'free_agents'
    return settings.normalizedWaiverType === 'faab' ? 'faab' : 'waivers'
  } catch {
    return 'faab'
  }
}

function entryPending(entry: KothLedgerEntry): boolean {
  return !entry.announced || entry.drops.some((d) => d.status === 'pending') ||
    Boolean(entry.bonus && entry.bonus.weeks.length > 0 && !entry.bonus.applied)
}

/**
 * Carry out what a decision calls for, ticking each step off on the record: the King's bonus for the
 * week ahead, the old King's players to waivers, then the post in league chat (last, so it names the
 * players that actually went). Anything that could not be done stays pending for the next run.
 */
async function settleEntry(ctx: Ctx, start: KothSeasonState, entry: KothLedgerEntry, roundName?: string | null): Promise<KothSeasonState> {
  let next = entry
  let changed = false

  if (next.bonus && next.bonus.weeks.length > 0 && !next.bonus.applied) {
    try {
      const applied = await setCrownBonus({
        leagueId: ctx.league.id, seasonId: ctx.season.id, week: next.bonus.weeks[0]!, rosterId: next.bonus.rosterId, points: next.bonus.points,
      })
      if (applied.ok) {
        next = { ...next, bonus: { ...next.bonus, applied: true } }
        changed = true
      }
    } catch (e) {
      console.error('[king-of-the-hill] crown bonus not written', { leagueId: ctx.league.id, week: next.week, error: e instanceof Error ? e.message : String(e) })
    }
  }

  if (next.kingBefore && next.drops.some((d) => d.status === 'pending')) {
    const drops: KothLedgerDrop[] = []
    for (const drop of next.drops) {
      if (drop.status !== 'pending') {
        drops.push(drop)
        continue
      }
      try {
        const result = await releaseCrownPlayer({ leagueId: ctx.league.id, redraftRosterId: next.kingBefore, playerId: drop.playerId, week: next.week })
        if (result === 'dropped') drops.push({ ...drop, status: 'dropped' })
        else if (result === 'not_on_roster') drops.push({ ...drop, status: 'skipped', note: 'Already off the roster.' })
        // Busy: another roster move holds the league right now. Not a failure, and not counted as one.
        else drops.push(drop)
      } catch (e) {
        console.error('[king-of-the-hill] crown drop failed', { leagueId: ctx.league.id, week: next.week, playerId: drop.playerId, error: e instanceof Error ? e.message : String(e) })
        // A release that fails every time must not hold the week's post back for the rest of the season.
        const attempts = (drop.attempts ?? 0) + 1
        drops.push(attempts >= KOTH_DROP_MAX_ATTEMPTS
          ? { ...drop, status: 'skipped', attempts, note: 'Could not be released automatically. The commissioner can drop this player by hand.' }
          : { ...drop, attempts })
      }
    }
    if (drops.some((d, i) => d.status !== next.drops[i]!.status || d.attempts !== next.drops[i]!.attempts)) changed = true
    next = { ...next, drops }
  }

  if (!next.announced && !next.drops.some((d) => d.status === 'pending') && ctx.league.userId) {
    try {
      const release = next.drops.some((d) => d.status === 'dropped') ? await releaseKindFor(ctx.league.id) : 'faab'
      await createLeagueChatMessage(ctx.league.id, ctx.league.userId, kothWeekAnnouncement(next, nameOf(ctx), { roundName, release }), {
        type: 'host_announcement',
        idempotencyKey: kothWeekChatKey(ctx.league.id, ctx.season.season, next.week),
        metadata: {
          senderIsHost: true,
          contentType: 'koth_crown',
          kothCrown: true,
          week: next.week,
          outcome: next.outcome,
          kingRosterId: next.kingAfter,
          previousKingRosterId: next.kingBefore,
        },
      })
      // A duplicate key answers null: the post is already there, which is what was wanted.
      next = { ...next, announced: true }
      changed = true
    } catch (e) {
      console.error('[king-of-the-hill] crown post failed', { leagueId: ctx.league.id, week: next.week, error: e instanceof Error ? e.message : String(e) })
    }
  }

  if (!changed) return start
  const state = replaceKothEntry(start, next)
  await saveState(ctx, state)
  return state
}

/**
 * The bonus for the week being played, put back if anything took it off the league's adjustment list
 * (settings are one JSON document, and a stale write elsewhere can drop a list entry). Only while the
 * week is open: a rescore then rebuilds the score from stats plus the list, so the two cannot disagree.
 * A sealed week is never touched, because its stored score already holds the bonus.
 */
async function keepOpenWeekBonus(ctx: Ctx, state: KothSeasonState): Promise<void> {
  const latest = state.entries[state.entries.length - 1]
  const bonus = latest?.bonus
  if (!bonus || !bonus.applied || bonus.weeks.length === 0) return
  const week = bonus.weeks[0]!
  const rows = (await prisma.redraftMatchup.findMany({
    where: { seasonId: ctx.season.id, week },
    select: { status: true, awayRosterId: true, homeRosterId: true, isMedianMatchup: true },
  })) as Array<{ status: string; awayRosterId: string | null; homeRosterId: string; isMedianMatchup: boolean | null }>
  const own = rows.filter((m) => !m.isMedianMatchup && (m.homeRosterId === bonus.rosterId || m.awayRosterId === bonus.rosterId))
  if (own.length === 0 || own.some((m) => m.status === 'final')) return
  await setCrownBonus({ leagueId: ctx.league.id, seasonId: ctx.season.id, week, rosterId: bonus.rosterId, points: bonus.points })
}

async function runLocked(ctx: Ctx): Promise<KothRunResult> {
  let state = await readState(ctx)
  const before = { announced: state.entries.filter((e) => e.announced).length, dropped: state.entries.flatMap((e) => e.drops).filter((d) => d.status === 'dropped').length }

  // Finish what an earlier run started before deciding anything new.
  for (const entry of state.entries.filter(entryPending)) state = await settleEntry(ctx, state, state.entries.find((e) => e.week === entry.week) ?? entry)

  const regular = await decideRegularWeeks(ctx, state)
  state = regular.state
  let decided = regular.decided
  if (regular.complete && ctx.hasPlayoffs) {
    const playoffs = await decidePlayoffRounds(ctx, state)
    state = playoffs.state
    decided += playoffs.decided
  }
  try {
    await keepOpenWeekBonus(ctx, state)
  } catch (e) {
    console.warn('[king-of-the-hill] open-week bonus check failed', e instanceof Error ? e.message : e)
  }
  return {
    outcome: 'ok',
    decided,
    king: state.king,
    announced: state.entries.filter((e) => e.announced).length - before.announced,
    dropped: state.entries.flatMap((e) => e.drops).filter((d) => d.status === 'dropped').length - before.dropped,
    pending: state.entries.filter(entryPending).length,
  }
}

const EMPTY: Omit<KothRunResult, 'outcome'> = { decided: 0, king: null, announced: 0, dropped: 0, pending: 0 }

/** Bring one season's crown up to date. Safe to call on any league and at any time. */
export async function runKingOfTheHillForSeason(seasonId: string): Promise<KothRunResult> {
  const loaded = await loadContext(seasonId)
  if (!('ctx' in loaded)) return { ...EMPTY, outcome: loaded.outcome }
  const { ctx } = loaded
  if (ctx.season.status === REDRAFT_SEASON_STATUS.SETUP) return { ...EMPTY, outcome: 'ok' }
  const run = await withCrownLock(ctx.league.id, () => runLocked(ctx))
  return run.ran ? run.value : { ...EMPTY, outcome: 'busy' }
}

/**
 * The King's bonus in a playoff round, for the playoff scorer: who scores it and how many points a
 * week. Brings the crown up to date first, so the round is scored with the King the round before left.
 * Null in any league that is not King of the Hill, and when the league turned the playoff bonus off.
 */
export async function kingOfTheHillPlayoffBonus(args: { seasonId: string; roundNumber: number }): Promise<{ rosterId: string; points: number } | null> {
  const run = await runKingOfTheHillForSeason(args.seasonId)
  if (run.outcome !== 'ok' && run.outcome !== 'busy') return null
  const loaded = await loadContext(args.seasonId)
  if (!('ctx' in loaded)) return null
  return kothBonusForRound(await readState(loaded.ctx), args.roundNumber)
}

export type KothChampionResult = { outcome: 'not_king_of_the_hill' | 'not_supported' | 'no_season' | 'busy' | 'crowned' | 'already_crowned'; championRosterId?: string }

/**
 * The season's last act: the champion is crowned King of the Hill, and league chat is told. Called when
 * the season is finalized (lib/redraft/offseason/finalizeSeasonAndEnterOffseason.ts), after the last
 * playoff round has been decided here. Repeat calls change nothing and post nothing twice.
 */
export async function crownKingOfTheHillChampion(args: { seasonId: string; championRosterId: string }): Promise<KothChampionResult> {
  const caughtUp = await runKingOfTheHillForSeason(args.seasonId)
  if (caughtUp.outcome !== 'ok' && caughtUp.outcome !== 'busy') return { outcome: caughtUp.outcome }
  const loaded = await loadContext(args.seasonId)
  if (!('ctx' in loaded)) return { outcome: loaded.outcome }
  const { ctx } = loaded
  const crown = async (): Promise<KothChampionResult> => {
    let state = await readState(ctx)
    const already = state.champion?.rosterId === args.championRosterId
    const championName = nameOf(ctx)(args.championRosterId)
    if (!already) {
      state = {
        ...state,
        king: args.championRosterId,
        kingSince: state.king === args.championRosterId ? state.kingSince : state.lastDecidedWeek,
        champion: { rosterId: args.championRosterId, teamName: championName, crownedAt: new Date().toISOString() },
      }
      await saveState(ctx, state)
    }
    // Told once. The post's own key would stop a second copy too, but a finalize that is retried (a failed
    // archive is) should not write to chat at all once this is done.
    if (ctx.league.userId && state.champion && !state.champion.announced) {
      try {
        await createLeagueChatMessage(
          ctx.league.id,
          ctx.league.userId,
          kothChampionAnnouncement({
            season: ctx.season.season,
            championName,
            reigns: state.entries.filter((e) => e.kingAfter === args.championRosterId).length,
            rules: ctx.rules,
          }),
          {
            type: 'host_announcement',
            idempotencyKey: kothChampionChatKey(ctx.league.id, ctx.season.season),
            metadata: { senderIsHost: true, contentType: 'koth_champion', kothChampion: true, championRosterId: args.championRosterId, season: ctx.season.season },
          },
        )
        state = { ...state, champion: { ...state.champion, announced: true } }
        await saveState(ctx, state)
      } catch (e) {
        console.error('[king-of-the-hill] champion post failed', { leagueId: ctx.league.id, error: e instanceof Error ? e.message : String(e) })
      }
    }
    return { outcome: already ? 'already_crowned' : 'crowned', championRosterId: args.championRosterId }
  }
  // The season is finalized once, and nothing comes back to a completed season to try again. So a crown
  // run holding the league for a moment is waited out here instead of being reported as busy.
  for (let attempt = 0; attempt < CHAMPION_LOCK_TRIES; attempt += 1) {
    const run = await withCrownLock(ctx.league.id, crown)
    if (run.ran) return run.value
    await new Promise((resolve) => setTimeout(resolve, CHAMPION_LOCK_WAIT_MS))
  }
  return { outcome: 'busy' }
}

export type KothStatusView = {
  rules: KingOfTheHillRules
  season: number
  king: { rosterId: string; teamName: string; sinceWeek: number | null } | null
  champion: { rosterId: string; teamName: string } | null
  /** Champions of the seasons already played, oldest first. */
  pastKings: KothPastKing[]
  history: Array<{
    week: number
    phase: 'regular' | 'playoffs'
    round: number | null
    outcome: KothLedgerEntry['outcome']
    kingBefore: string | null
    kingAfter: string | null
    kingName: string
    /** The team that held the crown going into the week; null for the first crown. */
    previousKingName: string | null
    topScore: number | null
    drops: Array<{ playerName: string; position: string; status: KothLedgerDrop['status'] }>
  }>
}

/**
 * What the King has to get through next. `game`: a head-to-head game. `bye`: no opponent that week or
 * round. `out`: the King is not in the title bracket, so the round's winners play for a free crown.
 * `unset`: the regular season is over and the next playoff games are not drawn yet.
 */
export type KothNextDefense = {
  phase: 'regular' | 'playoffs'
  /** Regular season only; a playoff round can run several weeks and goes by `roundName`. */
  week: number | null
  roundName: string | null
  situation: 'game' | 'bye' | 'out' | 'unset'
  opponent: { rosterId: string; teamName: string } | null
  /** Points the King scores for the crown in it, each week. 0: none. */
  bonus: number
}

/** The crown as league home shows it: the status, the King's next test, and where the viewer stands. */
export type KothHomeView = KothStatusView & {
  next: KothNextDefense | null
  /** Null when the viewer runs no team in the season (a commissioner who only hosts). */
  viewer: { isKing: boolean; playsKing: boolean; isChampion: boolean } | null
}

type LoadedStatus = { view: KothStatusView; live: { ctx: Ctx; state: KothSeasonState } | null }

async function loadStatus(leagueId: string): Promise<LoadedStatus | null> {
  const [season, phase] = await Promise.all([
    prisma.redraftSeason.findFirst({ where: { leagueId }, orderBy: { season: 'desc' }, select: { id: true } }),
    prisma.specialtyPhaseState.findUnique({ where: { leagueId }, select: { metadata: true } }),
  ])
  const metadata = phase?.metadata ?? null
  const blank = (league: { settings: unknown; season: number | null }): LoadedStatus => ({
    view: {
      rules: readKingOfTheHillRules(league.settings),
      season: Number(league.season ?? new Date().getFullYear()),
      king: null,
      champion: null,
      pastKings: readKothPastKings(metadata),
      history: [],
    },
    live: null,
  })
  if (!season) {
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { leagueType: true, leagueVariant: true, settings: true, season: true } })
    if (!league || !isKingOfTheHillLeague(league)) return null
    return blank(league)
  }
  const loaded = await loadContext(season.id)
  if (!('ctx' in loaded)) {
    if (loaded.outcome !== 'not_supported') return null
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true, season: true } })
    return league ? blank(league) : null
  }
  const { ctx } = loaded
  const state = readKothState(metadata, ctx.season.id, ctx.season.season)
  const name = nameOf(ctx)
  const view: KothStatusView = {
    rules: ctx.rules,
    season: ctx.season.season,
    king: state.king ? { rosterId: state.king, teamName: name(state.king), sinceWeek: state.kingSince } : null,
    champion: state.champion ? { rosterId: state.champion.rosterId, teamName: state.champion.teamName } : null,
    // Through `withKothState`, so last season's champion shows as soon as the league is renewed, before
    // the new season has written a record of its own.
    pastKings: readKothPastKings(withKothState(metadata, state)),
    history: state.entries.map((e) => ({
      week: e.week,
      phase: e.phase,
      round: e.round ?? null,
      outcome: e.outcome,
      kingBefore: e.kingBefore,
      kingAfter: e.kingAfter,
      kingName: name(e.kingAfter),
      previousKingName: e.kingBefore ? name(e.kingBefore) : null,
      topScore: e.topScore,
      drops: e.drops.map((d) => ({ playerName: d.playerName, position: d.position, status: d.status })),
    })),
  }
  return { view, live: { ctx, state } }
}

/** The crown for the league's newest season, for the settings card and the trade notes. Null when it is not a King of the Hill league. */
export async function readKingOfTheHillStatus(leagueId: string): Promise<KothStatusView | null> {
  return (await loadStatus(leagueId))?.view ?? null
}

/** The first week or playoff round the record has not decided yet, from the King's side. Null with no King, or with nothing left to play. */
async function readNextDefense(ctx: Ctx, state: KothSeasonState): Promise<KothNextDefense | null> {
  const king = state.king
  if (!king || state.champion) return null
  const name = nameOf(ctx)
  const team = (rosterId: string | null | undefined) => (rosterId ? { rosterId, teamName: name(rosterId) } : null)

  if (state.lastDecidedWeek < ctx.lastRegularWeek) {
    const ahead = ((await prisma.redraftMatchup.findMany({
      where: {
        seasonId: ctx.season.id,
        week: { gt: state.lastDecidedWeek, lte: ctx.lastRegularWeek },
        OR: [{ homeRosterId: king }, { awayRosterId: king }],
      },
    })) as unknown as MatchupRow[]).filter((m) => !m.isMedianMatchup && !isPreLeagueMatchup(m))
    if (ahead.length > 0) {
      const week = Math.min(...ahead.map((m) => m.week))
      const own = crownMatchupFor(ahead.filter((m) => m.week === week), king)!
      // The extra matchup an odd-team league can play instead of the bye is a game like any other.
      const foe = own.awayRosterId
        ? (own.homeRosterId === king ? own.awayRosterId : own.homeRosterId)
        : readExtraMatchupRecord(own.lineupSnapshots)?.opponentRosterId ?? null
      const owed = state.entries[state.entries.length - 1]?.bonus
      return {
        phase: 'regular', week, roundName: null, situation: foe ? 'game' : 'bye', opponent: team(foe),
        bonus: owed && owed.rosterId === king && owed.weeks.includes(week) ? owed.points : 0,
      }
    }
  }

  if (!ctx.hasPlayoffs) return null
  const rounds = await loadTitleRounds(ctx)
  const left = rounds.filter((r) => !state.entries.some((e) => e.phase === 'playoffs' && e.round === r.roundNumber))
  if (rounds.length > 0 && left.length === 0) return null
  // The first round still to be decided. A round with nobody in it yet has not been drawn.
  const undecided = left
    .map((r) => ({ ...r, matchups: r.matchups.filter((m) => isTitlePath(m) && Boolean(m.homeRosterId || m.awayRosterId)) }))
    .filter((r) => r.matchups.length > 0)
  const round = undecided[0]
  if (!round) return { phase: 'playoffs', week: null, roundName: null, situation: 'unset', opponent: null, bonus: 0 }
  const plays = (m: PlayoffMatchup) => m.homeRosterId === king || m.awayRosterId === king
  const game = round.matchups.find((m) => plays(m) && m.homeRosterId && m.awayRosterId && m.status !== 'bye')
  const resting = !game && undecided.some((r) => r.matchups.some(plays))
  const owed = kothBonusForRound(state, round.roundNumber)
  return {
    phase: 'playoffs',
    week: null,
    roundName: round.roundName?.trim() || `Playoff round ${round.roundNumber}`,
    situation: game ? 'game' : resting ? 'bye' : 'out',
    opponent: game ? team(game.homeRosterId === king ? game.awayRosterId : game.homeRosterId) : null,
    // A bonus is scored in a game, so a King with none this round has none to score.
    bonus: game && owed && owed.rosterId === king ? owed.points : 0,
  }
}

/** The King, while losing the crown would still cost them players. */
export type CrownAtStake = {
  seasonId: string
  season: number
  sport: string | null
  king: string
  rules: KingOfTheHillRules
  state: KothSeasonState
  /** Regular-season weeks already decided. */
  decidedWeeks: number
  totalWeeks: number
  /** What the King scores on top the next time the crown is decided. */
  bonus: number
}

/**
 * The King's players at stake, for the trade grade (./tradeRiskLoader.ts). Null whenever the next decision
 * cannot cost the King a player: no King yet, the champion is crowned, the league takes no players, the
 * playoffs have started without playoff drops, or the King is out of the bracket.
 */
export async function readCrownAtStake(leagueId: string): Promise<CrownAtStake | null> {
  const live = (await loadStatus(leagueId))?.live
  if (!live?.state.king) return null
  const { ctx, state } = live
  const next = await readNextDefense(ctx, state)
  if (!next || next.situation === 'out' || !kothDropsApply(next.phase === 'playoffs', ctx.rules)) return null
  return {
    seasonId: ctx.season.id,
    season: ctx.season.season,
    sport: ctx.league.sport,
    king: state.king!,
    rules: ctx.rules,
    state,
    decidedWeeks: Math.min(state.lastDecidedWeek, ctx.lastRegularWeek),
    totalWeeks: ctx.season.totalWeeks,
    bonus: kothBonusFor(next.phase === 'playoffs', ctx.rules),
  }
}

/** The crown for league home, seen by one member. Null when it is not a King of the Hill league. */
export async function readKingOfTheHillHome(leagueId: string, viewerId: string): Promise<KothHomeView | null> {
  const loaded = await loadStatus(leagueId)
  if (!loaded) return null
  if (!loaded.live) return { ...loaded.view, next: null, viewer: null }
  const { ctx, state } = loaded.live
  const next = await readNextDefense(ctx, state)
  // A manager can run more than one team in a league, so any of them counts.
  const mine = new Set([...ctx.rosters.values()].filter((r) => r.ownerId === viewerId || r.managerUserId === viewerId).map((r) => r.id))
  const has = (rosterId: string | null | undefined) => Boolean(rosterId && mine.has(rosterId))
  return {
    ...loaded.view,
    next,
    viewer: mine.size > 0
      ? { isKing: has(state.king), playsKing: has(next?.opponent?.rosterId), isChampion: has(state.champion?.rosterId) }
      : null,
  }
}
