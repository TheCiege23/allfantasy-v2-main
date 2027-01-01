import 'server-only'

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { readListSettings } from '@/lib/dashboard/get-dashboard-league-list'
import { effectiveDraftStatus } from '@/lib/dynasty-core/rookieDraftDone'
import { hasSyncedProviderPicks } from '@/lib/league-trade-engine/importedFuturePicks'
import { futurePickInventory, rookieRoundsFromDraftHistory, upcomingDraftSeasons } from '@/lib/league-trade-engine/futurePickInventory'
import { isNativeFuturePickLeague, loadNativeFuturePicks } from '@/lib/league-trade-engine/nativeFuturePicks'
import { resolveLeagueCardTypeKey } from '@/lib/league-media/leagueTypeMedia'
import { isDynastyLeague } from '@/lib/league/isDynastyLeague'
import { isOfficialOnAllFantasy } from '@/lib/league/switching/switchingLeague'
import { CONSOLATION_ROUND_OFFSET } from '@/lib/playoff-runtime/playoffRoundWeeks'
import { loadFinishedNflWeeks } from './finishedNflWeeks'
import { espnAllPlayEliminationSize, espnKnockoutWeek } from './espnKnockoutWeek'
import { formatOf } from './leagueProgress'
import { leagueSportKey } from './leagueSports'
import { leagueWeekProgress } from './leagueWeekProgress'
import {
  bestNextPick,
  estimatedDraftSlots,
  NO_LEAGUE_RANKS,
  rankLeagueList,
  titleChance,
  type LeagueListRanks,
  type LeagueStanding,
  type SlotTeam,
} from './leagueListRank'
import { hasImportedBracket, playoffBoardFrom, playoffWindow } from './playoffBoard'
import { rowsUnderTeamIds } from './rosterIdMatch'
import { aliveForTitle, assembleBracket, finalPlaceIn, yourPathIn, type BoardGameInput, type BoardTeam, type Bracket } from './playoffBoardModel'
import { choppedBefore } from './railMatchups'
import { nativeWeeklyLeague, weeklyFormat, weeklyScopeKey } from './weeklyCapabilities'

/**
 * Where every league you play stands, for the order of the league list (`leagueListRank.ts`).
 *
 * One loader for /core and for the page inside a league, so the two lists cannot be ordered from different
 * facts. Postgres only, and set-based: the reads below do not grow with the number of leagues, except the
 * pick inventory of an AllFantasy dynasty league, which has its own reader.
 *
 * ⚠ THE ORDER HAS TO BE KNOWN WHEN THE LIST FIRST DRAWS. A list that re-sorts itself a second later moves
 * the row under your finger, so this is awaited with the shell and kept for a minute per account rather
 * than streamed after it. A failure is "no ranks", which draws the list in its usual order.
 */

const FRESH_MS = 60_000
const USABLE_MS = 10 * 60_000
const MAX_ENTRIES = 500
const memo = new Map<string, { at: number; value: Promise<LeagueListRanks>; ready: boolean }>()

export async function getLeagueListRanks(userId: string, leagueIds: readonly string[], now: Date = new Date()): Promise<LeagueListRanks> {
  if (!userId || leagueIds.length === 0) return NO_LEAGUE_RANKS
  const key = `${userId}|${[...leagueIds].sort().join(',')}`
  const hit = memo.get(key)
  const age = hit ? now.getTime() - hit.at : Infinity
  if (hit && age < FRESH_MS) return hit.value
  const load = loadLeagueListRanks(userId, [...leagueIds], now)
  const entry = { at: now.getTime(), value: load, ready: false }
  memo.set(key, entry)
  while (memo.size > MAX_ENTRIES) memo.delete(memo.keys().next().value!)
  load.then(
    () => { entry.ready = true },
    // A failed read is not kept: the next page asks again. The list then draws in its usual order, which looks
    // the same as "no playoffs yet", so say it here: the name and code only, never the message (it names the host).
    (error: unknown) => {
      if (memo.get(key) === entry) memo.delete(key)
      const { name, code } = (error ?? {}) as { name?: string; code?: string }
      console.error('[league-list-order] ranks failed', { name, code, leagues: leagueIds.length })
    },
  )
  // A minute-old order is still the right order: show it now and let the new one replace it.
  if (hit?.ready && age < USABLE_MS) return hit.value
  return load
}

/** Test hook. */
export function resetLeagueListRanksMemo(): void {
  memo.clear()
}

type Row = Prisma.LeagueGetPayload<{ select: typeof LEAGUE_SELECT }> & { settings: unknown }
const LEAGUE_SELECT = {
  id: true, platform: true, platformLeagueId: true, sport: true, season: true, status: true, lifecycleState: true,
  leagueType: true, leagueVariant: true, isDynasty: true, guillotineMode: true, bestBallMode: true, playoffSeedingRule: true,
  bigBrotherConfig: { select: { id: true } }, survivorConfig: { select: { id: true } }, zombieConfig: { select: { id: true } },
} satisfies Prisma.LeagueSelect

export type TeamRow = {
  leagueId: string; externalId: string; claimedByUserId: string | null; wins: number; losses: number; ties: number
  pointsFor: number; currentRank: number | null; divisionId: string | null; eliminatedAt: Date | null
}
type WeekRow = { leagueId: string; seasonYear: number; week: number; rosterId: string; matchupId: number | null; pointsFor: number }
type OddsRow = { scope: string; team: string; title: number; playoff: number }

const COMPLETE = /^(complete|completed|finished)$/i
const NOT_STARTED = /^(pre_draft|drafting|setup)$/i
const ELIMINATION = new Set(['guillotine', 'survivor_guillotine', 'survivor'])
const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

async function loadLeagueListRanks(userId: string, ids: string[], now: Date): Promise<LeagueListRanks> {
  /*
   * The whole page waits for this order the first time, so nothing here queues behind a read it does not need.
   * The brackets need only the ids and the odds only the leagues; both used to start after everything above them.
   */
  const leaguesRead = prisma.league.findMany({ where: { id: { in: ids } }, select: LEAGUE_SELECT })
  const [leagues, settings, teams, natives, bigBrother, survivors, tournaments, structures, odds] = await Promise.all([
    leaguesRead,
    readListSettings(ids),
    prisma.leagueTeam.findMany({
      where: { leagueId: { in: ids } },
      select: { leagueId: true, externalId: true, claimedByUserId: true, wins: true, losses: true, ties: true, pointsFor: true, currentRank: true, divisionId: true, eliminatedAt: true },
    }) as Promise<TeamRow[]>,
    readNativeSeasons(ids),
    prisma.bigBrotherCycle.findMany({ where: { leagueId: { in: ids }, evictedRosterId: { not: null } }, select: { leagueId: true, evictedRosterId: true } }).catch(() => []),
    prisma.survivorPlayer.findMany({ where: { leagueId: { in: ids } }, select: { leagueId: true, userId: true, playerState: true } }).catch(() => []),
    prisma.tournamentLeagueParticipant.findMany({ where: { userId, league: { leagueId: { in: ids } } }, select: { advancementStatus: true, league: { select: { leagueId: true } } } }).catch(() => []),
    readSleeperStructures(ids),
    leaguesRead.then((rows) => readOdds(rows, now)),
  ])
  const rows: Row[] = leagues.map((l) => ({ ...l, settings: settings.get(l.id) ?? null }))
  const teamsOf = groupBy(teams, (t) => t.leagueId)
  const nativeOf = new Map(natives.map((s) => [s.leagueId, s]))

  /* The weeks and stored brackets the leagues need: only from the first playoff week on, except a chop race. */
  const imported = rows.filter((l) => !runsHere(l) && l.platformLeagueId)
  const windows = new Map(imported.flatMap((l) => {
    const w = hasImportedBracket(l) ? playoffWindow(l, structures.get(l.id) ?? {}, teamsOf.get(l.id)?.length ?? 0) : null
    return w ? [[l.id, w] as const] : []
  }))
  const reached = imported.filter((l) => {
    const w = windows.get(l.id)
    const week = leagueWeekProgress(l).currentWeek
    return w != null && (COMPLETE.test(l.status ?? '') || (week != null && week >= w.startWeek))
  })
  const chops = imported.filter((l) => ELIMINATION.has(formatOf(l)) && !NOT_STARTED.test(l.status ?? ''))
  const [weekly, finished] = await Promise.all([
    readWeeks(reached.map((l) => ({ league: l, from: windows.get(l.id)!.startWeek })).concat(chops.map((l) => ({ league: l, from: 1 })))),
    loadFinishedNflWeeks(reached.flatMap((l) => {
      const week = leagueWeekProgress(l).currentWeek
      return leagueSportKey(l.sport) === 'NFL' && week != null ? [{ season: l.season, week }] : []
    })).catch(() => undefined),
  ])
  const weeksOf = groupBy(weekly, (w) => `${w.leagueId}:${w.seasonYear}`)
  const oddsOf = groupBy(odds, (o) => o.scope)

  const standings = rows.map((l): LeagueStanding => {
    const base: LeagueStanding = {
      id: l.id, sport: leagueSportKey(l.sport), season: l.season,
      keeps: isDynastyLeague(l) ? 'dynasty' : resolveLeagueCardTypeKey({ ...l, settings: record(l.settings) }) === 'keeper' ? 'keeper' : 'none',
      stage: 'unknown', bracketed: false, alive: null, qualified: false, titlePct: null, playoffPct: null, winsToTitle: null,
      field: null, place: null, pick: null, pickSeason: null,
    }
    const league = teamsOf.get(l.id) ?? []
    const oddsRows = oddsOf.get(weeklyScopeKey(l)) ?? []
    const facts = runsHere(l)
      ? nativeStanding({ league: l, season: nativeOf.get(l.id) ?? null, userId, odds: oddsRows, evicted: bigBrother, survivors })
      : importedStanding({ league: l, teams: league, userId, odds: oddsRows, weeks: weeksOf.get(`${l.platformLeagueId}:${l.season}`) ?? [], structure: structures.get(l.id) ?? {}, finished })
    const entry = tournaments.find((t) => t.league.leagueId === l.id)?.advancementStatus
    return {
      ...base, ...facts, unplayed: unplayed(l, league, nativeOf.get(l.id) ?? null, now),
      ...(entry === 'eliminated' ? { alive: false } : entry === 'champion' ? { stage: 'over' as const, qualified: true, place: { best: 1, worst: 1, final: true } } : {}),
    }
  })

  const ranks = rankLeagueList(standings)
  if (ranks.started.length === 0) return ranks
  /* Picks only for the leagues that are ordered by them: a second, smaller round of reads. */
  const wanted = rows.filter((l) => ranks.byLeague[l.id]?.group === 'picks')
  if (wanted.length === 0) return ranks
  const picks = await readNextPicks({ leagues: wanted, teamsOf, nativeOf, windows, userId }).catch(() => new Map<string, Pick<LeagueStanding, 'pick' | 'pickSeason'>>())
  return rankLeagueList(standings.map((s) => ({ ...s, ...picks.get(s.id) })))
}

/**
 * Nobody has a result in it. Football of a given year starts that August, so from then on its status is believed
 * and a new season's first week is not mistaken for a league made early.
 */
function unplayed(l: Row, teams: readonly TeamRow[], native: NativeSeason | null, now: Date): boolean {
  const played = (t: { wins: number; losses: number; ties: number; pointsFor: number }) => t.wins + t.losses + t.ties > 0 || t.pointsFor > 0
  if (teams.some(played) || native?.rosters.some(played)) return false
  const sport = leagueSportKey(l.sport)
  return !((sport === 'NFL' || sport === 'NCAAF') && l.season != null && now.getTime() >= Date.UTC(l.season, 7, 1))
}

/** A league played on AllFantasy: created here, or an import that made it official. */
function runsHere(l: { platform: string; platformLeagueId: string; settings: unknown }): boolean {
  return nativeWeeklyLeague(l) || isOfficialOnAllFantasy(l.settings)
}

type Facts = Partial<LeagueStanding>

/** The best of several: a league where you hold two teams is ordered by the one that is further along. */
function furthest(all: Facts[]): Facts {
  const depth = (f: Facts) => (f.alive ? 2_000 + (f.titlePct ?? 0) : f.qualified ? 1_000 - (f.place?.best ?? 500) : 0)
  return [...all].sort((a, b) => depth(b) - depth(a))[0] ?? {}
}

/* ── Imported leagues ─────────────────────────────────────────────────── */

function importedStanding(args: {
  league: Row
  teams: TeamRow[]
  userId: string
  odds: OddsRow[]
  weeks: WeekRow[]
  structure: Record<string, unknown>
  finished: Awaited<ReturnType<typeof loadFinishedNflWeeks>> | undefined
}): Facts {
  const { league: l, teams } = args
  const weeks = rowsUnderTeamIds(args.weeks, teams.map((t) => t.externalId))
  const mine = teams.filter((t) => t.claimedByUserId === args.userId)
  if (NOT_STARTED.test(l.status ?? '')) return { stage: 'before' }
  const over = COMPLETE.test(l.status ?? '')
  const week = leagueWeekProgress(l).currentWeek

  if (ELIMINATION.has(formatOf(l))) return furthest(mine.map((me) => eliminationStanding(l, teams, me, weeks, week, over)))

  const seasonTable = weeklyFormat(l) === 'roto' || weeklyFormat(l) === 'season-points'
  if (seasonTable) return furthest(mine.map((me) => tableStanding(teams, me, over)))

  if (playoffsOff(l, args.structure)) return furthest(mine.map((me) => firstPlaceStanding(teams, me, over, leagueSportKey(l.sport) === 'NFL' ? week : null)))

  const window = hasImportedBracket(l) ? playoffWindow(l, args.structure, teams.length) : null
  const started = window != null && week != null && week >= window.startWeek
  const titleOdds = new Map(args.odds.map((o) => [o.team, o.title]))
  const playoffOdds = new Map(args.odds.map((o) => [o.team, o.playoff]))
  if (!over && !started) {
    return furthest(mine.map((me) => {
      const playoffPct = playoffOdds.get(me.externalId) ?? null
      return { stage: 'season' as const, bracketed: window != null, playoffPct, titlePct: titleOdds.get(me.externalId) ?? null, alive: playoffPct === 0 ? false : true }
    }))
  }
  const stage = over ? ('over' as const) : ('playoffs' as const)
  if (!window) return { stage, bracketed: false }
  return furthest(mine.map((me) => {
    const board = playoffBoardFrom({ league: l, mine: me.externalId, teamRows: teams.map((t) => ({ ...t, teamName: null, ownerName: null, avatarUrl: null })), weekly: weeks, structure: args.structure, finished: args.finished })
    if (!board?.you) {
      // No bracket on file: the standings say who made it, and nothing says who is still in it.
      const inside = me.currentRank != null && me.currentRank > 0 && me.currentRank <= window.spots
      return { stage, bracketed: true, qualified: inside, alive: over ? false : inside ? true : false }
    }
    const { you, championship } = board
    if (you.in !== 'championship') return { stage: board.state === 'complete' ? ('over' as const) : stage, bracketed: true, alive: false }
    return {
      stage: board.state === 'complete' ? ('over' as const) : stage,
      bracketed: true,
      ...bracketStanding(championship, me.externalId, board.teamCount, you.winsToTitle, titleOdds),
    }
  }))
}

/**
 * Sleeper's "no playoffs": it states week 0 for their start. A league that says nothing about it is not one.
 * Its season odds are run with a bracket it will never play, so they said "100% to make the playoffs" of a
 * league that has none (production, 2026-12-26).
 */
export function playoffsOff(l: { platform: string; settings: unknown }, structure: Record<string, unknown>): boolean {
  if (l.platform.toLowerCase() !== 'sleeper') return false
  const s = record(l.settings)
  const stated = [structure.playoffWeekStart, s.playoff_start_week, s.playoff_week_start].filter((v) => v != null && v !== '')
  return stated.length > 0 && stated.every((v) => Number(v) === 0)
}

/** The last week an NFL league can still play. */
const LAST_NFL_WEEK = 18

/**
 * A league with no playoffs: whoever is first when the season ends wins it. You are in the hunt while first can
 * still be caught in the games left. The chance only orders the list and is never shown: every win behind halves
 * a team's share.
 */
export function firstPlaceStanding(teams: readonly TeamRow[], me: TeamRow, over: boolean, week: number | null): Facts {
  const won = (t: TeamRow) => t.wins + t.ties / 2
  const games = (t: TeamRow) => t.wins + t.losses + t.ties
  const table = [...teams].sort((a, b) => won(b) - won(a) || b.pointsFor - a.pointsFor)
  const rank = table.indexOf(me) + 1
  if (over) return { stage: 'over', alive: false, qualified: true, place: { best: rank, worst: rank, final: true } }
  const best = won(table[0]!)
  const behind = (t: TeamRow) => best - won(t)
  // Some leagues play two games a week (one of them against the league's middle score).
  const perWeek = week != null && week > 1 ? Math.max(1, Math.round(Math.max(...teams.map(games)) / week)) : 1
  const left = week == null ? Infinity : Math.max(0, LAST_NFL_WEEK - week + 1) * perWeek
  if (behind(me) > left) return { stage: 'season', alive: false }
  const share = (t: TeamRow) => (behind(t) > left ? 0 : 2 ** -behind(t))
  return {
    stage: 'season', alive: true,
    first: { behind: Math.ceil(behind(me)), tied: behind(me) === 0 && rank > 1 },
    titlePct: (share(me) / teams.reduce((sum, t) => sum + share(t), 0)) * 100,
  }
}

/** You are in the championship bracket: still alive with a chance, or out of it with a place. */
function bracketStanding(bracket: Bracket, team: string, field: number, winsToTitle: number | null, odds: ReadonlyMap<string, number>): Facts {
  const place = finalPlaceIn(bracket, team, field)
  const alive = !place && winsToTitle != null
  return { qualified: true, alive, place, winsToTitle: alive ? winsToTitle : null, titlePct: alive ? titleChance(aliveForTitle(bracket), team, odds) : null }
}

function eliminationStanding(l: Row, teams: TeamRow[], me: TeamRow, weeks: WeekRow[], week: number | null, over: boolean): Facts {
  const espn = record(record(l.settings).espn_settings)
  const scoring = record(espn.scoringSettings)
  const size = espnAllPlayEliminationSize({ scoringType: scoring.scoringType, enhancement: scoring.scoringEnhancementType, size: espn.size })
  const stage = over ? ('over' as const) : ('season' as const)
  if (size != null) {
    const out = (t: TeamRow) => espnKnockoutWeek({ size, me: t, league: teams }) != null
    return lastStanding(stage, teams.map((t) => ({ id: t.externalId, out: out(t) })), me.externalId)
  }
  const chopped = week != null ? choppedBefore(weeks, week) : new Set<string>()
  return lastStanding(stage, teams.map((t) => ({ id: t.externalId, out: t.eliminatedAt != null || chopped.has(t.externalId) })), me.externalId)
}

/** An elimination race: every team left has one share of it, and the last one left has won. */
function lastStanding(stage: 'season' | 'over' | 'playoffs', teams: Array<{ id: string; out: boolean }>, me: string): Facts {
  const left = teams.filter((t) => !t.out)
  const alive = left.some((t) => t.id === me)
  if (alive && left.length === 1) return { stage: 'over', alive: false, qualified: true, place: { best: 1, worst: 1, final: true } }
  return { stage, alive: stage === 'over' ? false : alive, field: alive ? left.length : null }
}

/** No bracket: the season table decides it, so only the top of the table is still in the hunt. */
function tableStanding(teams: TeamRow[], me: TeamRow, over: boolean): Facts {
  const ranked = [...teams].sort((a, b) => b.pointsFor - a.pointsFor)
  const rank = me.currentRank != null && me.currentRank > 0 ? me.currentRank : ranked.indexOf(me) + 1
  if (over) return { stage: 'over', alive: false, qualified: true, place: { best: rank, worst: rank, final: true } }
  return { stage: 'season', alive: rank > 0 && rank <= 3 ? true : false, field: null }
}

/* ── Leagues played here ──────────────────────────────────────────────── */

function readNativeSeasons(ids: string[]) {
  return prisma.redraftSeason.findMany({
    where: { leagueId: { in: ids } },
    orderBy: [{ season: 'desc' }, { createdAt: 'desc' }],
    distinct: ['leagueId'],
    select: {
      leagueId: true, season: true, status: true, currentWeek: true, playoffStartWeek: true,
      rosters: { select: { id: true, ownerId: true, managerUserId: true, wins: true, losses: true, ties: true, pointsFor: true, isEliminated: true } },
      playoffSeeds: { select: { rosterId: true, seed: true } },
      playoffMatchups: { select: { id: true, homeRosterId: true, awayRosterId: true, winnerRosterId: true, nextMatchupId: true, status: true, metadata: true, round: { select: { roundNumber: true } } } },
    },
  })
}
type NativeSeason = Awaited<ReturnType<typeof readNativeSeasons>>[number]

/** AllFantasy's own championship bracket as the shared model draws it. A bye is a game its team has already won. */
export function nativeBracketGames(rows: NativeSeason['playoffMatchups']): BoardGameInput[] {
  const type = (m: unknown) => String(record(m).bracketType ?? '').toLowerCase()
  const games = rows.filter((r) => r.status !== 'cancelled' && r.round.roundNumber < CONSOLATION_ROUND_OFFSET && type(r.metadata) !== 'consolation')
  const main = games.filter((r) => !type(r.metadata).includes('third'))
  const finals = main.filter((r) => r.nextMatchupId == null)
  return games.map((r) => {
    const third = type(r.metadata).includes('third')
    const feeders = main.filter((f) => f.nextMatchupId === r.id)
    // The slot a feeder fills is not stored: a filled side keeps its team, and the open ones take the rest.
    const open = feeders.filter((f) => !f.winnerRosterId || (f.winnerRosterId !== r.homeRosterId && f.winnerRosterId !== r.awayRosterId))
    const from = (side: string | null) => (side ? null : open.length ? { kind: 'winner' as const, game: open.shift()!.id } : null)
    return {
      key: r.id, round: r.round.roundNumber, weeks: [], a: r.homeRosterId, b: r.awayRosterId,
      winner: r.status === 'bye' ? r.homeRosterId ?? r.awayRosterId : r.status === 'final' ? r.winnerRosterId : null,
      place: third ? 3 : finals.length === 1 && finals[0]!.id === r.id ? 1 : null,
      fromA: from(r.homeRosterId), fromB: from(r.awayRosterId),
    }
  })
}

function nativeStanding(args: {
  league: Row
  season: NativeSeason | null
  userId: string
  odds: OddsRow[]
  evicted: ReadonlyArray<{ leagueId: string; evictedRosterId: string | null }>
  survivors: ReadonlyArray<{ leagueId: string; userId: string; playerState: string }>
}): Facts {
  const { league: l, season: s, userId } = args
  const format = formatOf(l)
  if (format === 'survivor') {
    // Nobody can be voted out of a season that has not started: "1 of 16 still alive" said nothing.
    if (NOT_STARTED.test(l.status ?? '') || (s && (s.status === 'setup' || s.currentWeek < 1))) return { stage: 'before' }
    const players = args.survivors.filter((p) => p.leagueId === l.id)
    const out = (p: { playerState: string }) => /^(eliminated|jury|voted_out|exile)$/i.test(p.playerState)
    if (players.some((p) => p.userId === userId && /winner/i.test(p.playerState))) return { stage: 'over', qualified: true, place: { best: 1, worst: 1, final: true } }
    if (players.length) return lastStanding(s?.status === 'complete' ? 'over' : 'season', players.map((p) => ({ id: p.userId, out: out(p) })), userId)
  }
  if (!s) return { stage: 'before' }
  const mine = s.rosters.filter((r) => r.ownerId === userId || r.managerUserId === userId)
  if (mine.length === 0) return { stage: 'unknown' }
  if (s.status === 'setup' || s.currentWeek < 1) return { stage: 'before' }
  const over = s.status === 'complete'
  if (format === 'guillotine' || format === 'survivor_guillotine' || format === 'big_brother') {
    const evicted = new Set(args.evicted.filter((c) => c.leagueId === l.id).map((c) => c.evictedRosterId))
    return furthest(mine.map((me) => lastStanding(over ? 'over' : 'season', s.rosters.map((r) => ({ id: r.id, out: r.isEliminated || evicted.has(r.id) })), me.id)))
  }
  const odds = new Map(args.odds.map((o) => [o.team, o]))
  const games = nativeBracketGames(s.playoffMatchups)
  if (games.length === 0) {
    if (over) return { stage: 'over' }
    return furthest(mine.map((me) => {
      const o = odds.get(me.id)
      return { stage: 'season' as const, bracketed: s.playoffStartWeek > 0, titlePct: o?.title ?? null, playoffPct: o?.playoff ?? null, alive: o?.playoff === 0 ? false : true }
    }))
  }
  const seeds = new Map(s.playoffSeeds.map((p) => [p.rosterId, p.seed]))
  return furthest(mine.map((me) => {
    const teams = new Map<string, BoardTeam>(s.rosters.map((r) => [r.id, { id: r.id, name: r.id, avatarUrl: null, record: null, seed: seeds.get(r.id) ?? null, isYou: r.id === me.id }]))
    const bracket = assembleBracket({ games, teams, weekState: () => 'upcoming', scoreOf: () => null, advanceFromScores: false })
    const done = over || bracket?.winner != null
    const path = bracket ? yourPathIn({ championship: bracket, consolation: null, you: teams.get(me.id)! }) : null
    if (!bracket || path?.in !== 'championship') return { stage: done ? ('over' as const) : ('playoffs' as const), bracketed: true, alive: !done && seeds.has(me.id), qualified: seeds.has(me.id) }
    return {
      stage: done ? ('over' as const) : ('playoffs' as const), bracketed: true,
      ...bracketStanding(bracket, me.id, seeds.size || 2, path.winsToTitle, new Map([...odds].map(([id, o]) => [id, o.title]))),
    }
  }))
}

/* ── Reads ────────────────────────────────────────────────────────────── */

/** `metadata.playoffStructure` of each Sleeper league's current season: the bracket only, never the match history beside it. */
async function readSleeperStructures(ids: string[]): Promise<Map<string, Record<string, unknown>>> {
  if (ids.length === 0) return new Map()
  const rows = await prisma.$queryRaw<Array<{ leagueId: string; ps: unknown }>>(Prisma.sql`
    SELECT l.id AS "leagueId", s.metadata->'playoffStructure' AS ps
    FROM leagues l
    JOIN league_dynasty_seasons s ON s."leagueId" = l.id AND s."platformLeagueId" = l."platformLeagueId"
      AND s.season = l.season AND lower(s.provider) = 'sleeper'
    WHERE l.id = ANY(${ids}::text[]) AND lower(l.platform) = 'sleeper'`).catch(() => [])
  return new Map(rows.map((r) => [r.leagueId, record(r.ps)]))
}

async function readWeeks(wanted: Array<{ league: Row; from: number }>): Promise<WeekRow[]> {
  if (wanted.length === 0) return []
  const groups = groupBy(wanted, (w) => `${w.league.season}:${w.from}`)
  return prisma.weeklyMatchup.findMany({
    where: { OR: [...groups.values()].map((g) => ({ leagueId: { in: g.map((w) => w.league.platformLeagueId) }, seasonYear: g[0]!.league.season, week: { gte: g[0]!.from } })) },
    select: { leagueId: true, seasonYear: true, week: true, rosterId: true, matchupId: true, pointsFor: true },
  }).catch(() => [])
}

/** Every team's newest stored Season Outlook odds, from the last week. Reads runs that exist; never starts one. */
async function readOdds(rows: ReadonlyArray<Omit<Row, 'settings'>>, now: Date): Promise<OddsRow[]> {
  const keys = rows.map((l) => Prisma.sql`(${weeklyScopeKey(l)}::text, ${l.season}::int)`)
  if (keys.length === 0) return []
  const cutoff = new Date(now.getTime() - 7 * 86_400_000)
  return prisma.$queryRaw<OddsRow[]>(Prisma.sql`
    SELECT DISTINCT ON (s.league_id, s.team_external_id)
      s.league_id AS scope, s.team_external_id AS team, s.title_pct::float8 AS title, s.playoff_pct::float8 AS playoff
    FROM (VALUES ${Prisma.join(keys)}) AS c(scope, season)
    JOIN league_odds_snapshots s ON s.league_id = c.scope AND s.season = c.season
    WHERE s.computed_at BETWEEN ${cutoff} AND ${now} AND s.week > 0
    ORDER BY s.league_id, s.team_external_id, s.week DESC, s.computed_at DESC`).catch(() => [])
}

type PickFacts = Pick<LeagueStanding, 'pick' | 'pickSeason'>

async function readNextPicks(args: {
  leagues: Row[]
  teamsOf: ReadonlyMap<string, TeamRow[]>
  nativeOf: ReadonlyMap<string, NativeSeason>
  windows: ReadonlyMap<string, { spots: number }>
  userId: string
}): Promise<Map<string, PickFacts>> {
  const out = new Map<string, PickFacts>()
  const native = args.leagues.filter((l) => isNativeFuturePickLeague(l))
  const synced = args.leagues.filter((l) => !isNativeFuturePickLeague(l) && hasSyncedProviderPicks(l.platform))
  const syncedIds = synced.map((l) => l.id)
  const nativeIds = native.map((l) => l.id)
  const [stored, history, rosters, nativePicks] = await Promise.all([
    syncedIds.length
      ? prisma.futureDraftPick.findMany({
          where: { leagueId: { in: syncedIds }, status: 'active' },
          select: { leagueId: true, pickSeason: true, round: true, originalRosterId: true, currentOwnerId: true },
        })
      : [],
    syncedIds.length
      ? prisma.draftFact.groupBy({ by: ['leagueId', 'season'], where: { leagueId: { in: syncedIds }, season: { not: null } }, _max: { round: true }, _count: { _all: true } })
      : [],
    nativeIds.length
      ? prisma.roster.findMany({ where: { leagueId: { in: nativeIds } }, select: { id: true, leagueId: true, platformUserId: true, managerUserId: true, redraftRosterId: true } })
      : [],
    eachOf(nativeIds, 4, async (id) => [id, await loadNativeFuturePicks(id).catch(() => null)] as const),
  ])

  for (const l of synced) {
    const teams = args.teamsOf.get(l.id) ?? []
    const me = teams.find((t) => t.claimedByUserId === args.userId)
    if (!me) continue
    const whole = l.platform.toLowerCase() === 'fantrax'
    const rows = stored.filter((p) => p.leagueId === l.id && p.pickSeason >= l.season)
    const status = effectiveDraftStatus({ platform: l.platform, providerStatus: l.status, settings: l.settings, leagueSeason: l.season })
    const seasons = whole ? [...new Set(rows.map((p) => p.pickSeason))].sort((a, b) => a - b).slice(0, 1) : upcomingDraftSeasons({ leagueSeason: l.season, status, years: 1 })
    const season = seasons[0]
    if (season == null) continue
    const rounds = whole ? null : rookieRoundsFromDraftHistory(
      history.filter((h) => h.leagueId === l.id).map((h) => ({ season: h.season ?? 0, maxRound: h._max.round ?? 0, picks: h._count._all })),
      teams.length,
    )
    /* The round count can be unknown, but a rookie draft always has a first round: your own 1st is yours unless a trade moved it. */
    const picks = futurePickInventory({ teamIds: whole ? [] : teams.map((t) => t.externalId), seasons, rounds: whole ? null : rounds ?? 1, stored: rows })
    const slots = estimatedDraftSlots(teams.map((t) => ({ ...t, id: t.externalId })), topOfTable(teams, args.windows.get(l.id)?.spots ?? 0))
    out.set(l.id, { pickSeason: season, pick: bestNextPick({ picks, season, teamId: me.externalId, slots, complete: whole || rounds != null }) })
  }

  for (const [id, inventory] of nativePicks) {
    const seats = rosters.filter((r) => r.leagueId === id)
    const me = seats.find((r) => r.managerUserId === args.userId || r.platformUserId === args.userId)
    const season = inventory?.seasons[0]
    if (!inventory || !me || season == null) continue
    const s = args.nativeOf.get(id)
    const table: SlotTeam[] = seats.flatMap((r) => {
      const row = s?.rosters.find((x) => x.id === r.redraftRosterId || x.ownerId === r.platformUserId)
      return row ? [{ id: r.id, wins: row.wins, losses: row.losses, ties: row.ties, pointsFor: row.pointsFor }] : []
    })
    const seeded = new Set(s?.playoffSeeds.map((p) => p.rosterId))
    const qualified = new Set(seats.filter((r) => r.redraftRosterId && seeded.has(r.redraftRosterId)).map((r) => r.id))
    const slots = table.length === seats.length ? estimatedDraftSlots(table, qualified) : new Map<string, number>()
    out.set(id, { pickSeason: season, pick: bestNextPick({ picks: inventory.picks, season, teamId: me.id, slots, complete: true }) })
  }
  return out
}

/** The teams in the playoffs as the standings have it. */
function topOfTable(teams: readonly TeamRow[], spots: number): Set<string> {
  if (spots <= 0 || spots >= teams.length) return new Set()
  const best = [...teams].sort((a, b) => b.wins + b.ties / 2 - (a.wins + a.ties / 2) || b.pointsFor - a.pointsFor)
  return new Set(best.slice(0, spots).map((t) => t.externalId))
}

function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const row of rows) {
    const k = key(row)
    const list = out.get(k)
    if (list) list.push(row)
    else out.set(k, [row])
  }
  return out
}

/** Each item in turn, at most `width` at once. */
async function eachOf<T, R>(items: readonly T[], width: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await run(items[i]!)
    }
  }))
  return out
}
