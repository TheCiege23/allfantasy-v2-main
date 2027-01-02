import { accumulateTeamTotals, resolveCategoryMatchup, type TeamStatTotals } from '@/lib/category-scoring'
import { readWeekPositions } from '@/lib/bestball/weekPositions'
import { resolveLeagueCategories, settingsForScoringWeek } from '@/lib/category-scoring/leagueScoringType'
import type { PrismaClient, SportConfig } from '@prisma/client'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import { prisma } from '@/lib/prisma'
import { isZombieLeagueLike } from '@/lib/zombie/isZombieLeagueLike'
import { getPlatformEvents, EVENT } from '@/lib/events'
import { calculateOfficialTeamScore, leagueUsesDevyEngine } from '@/lib/devy/scoringEligibilityEngine'
import { leagueUsesC2CEngine, updateC2CMatchupScores } from '@/lib/c2c/scoringEngine'
import { campusSport } from '@/lib/c2c/campusLineup'
import type { ScoringCategory } from '@/lib/sportConfig/types'
import { scoreStatsWithCategories } from '@/lib/scoring-runtime/categoryMath'
import { isNflRedraftScoringStarterSlot } from '@/lib/scoring-runtime'
import type { StatCategoryRow } from './types'
import { isSportsDataEnabled } from '@/lib/sports-evidence/gates'
import { CertifiedScoringIntegrationService } from '@/lib/sports-evidence/scoringIntegration'
import { lineupSetsItself } from '@/lib/guillotine/guillotineBestBall'
import { computeOptimalLineup, type LineupSlotSpec, type OptimalSlotAssignment } from '@/lib/lineup-optimizer/optimalLineup'
import { bestBallPlayerPositions, buildBestBallSlots, isBestBallCandidateSlot } from '@/lib/bestball/productionLineup'
import { applyScoringPresetToRecPoints, resolveLeagueScoringRules } from './leagueScoringRules'
import { applyPositionPremium } from '@/lib/scoring/positionPremium'
import { fantraxSoccerScoringPosition } from '@/lib/league-import/fantrax/fantraxScoring'
import { loadWeekLineups, weekSlotType } from './weekLineupSlots'
import { adjustmentFor, adjustedScore, readScoreAdjustments } from '@/lib/score-adjustments/scoreAdjustments'
import { isManuallyFinal, readManualFinals } from '@/lib/score-adjustments/manualFinal'
import { assignExtraMatchupForWeek } from '@/lib/redraft/oddTeamExtraMatchup'
import { readExtraMatchupRecord, readExtraMatchupSettings } from '@/lib/redraft/oddTeamExtraMatchupRules'
import {
  dailySlotFor,
  dayKey,
  daysInWindow,
  daysOnRoster,
  droppedInWindow,
  loadDailyLockStarts,
  lockStartOnFor,
  isDailyLineupScoringEnabled,
  loadDailyLineups,
  loadPlayerDailyStats,
  type PlayerDailyStats,
} from './dailyLineups'
import { gamesCountActive, lockInEligibleDays } from './gamesCount'
import { resolveDailySportSeasonStart, resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'
import { ensureDailySportSeasonStart } from '@/lib/season-week/deriveDailySportSeasonStart'
import { warnDailyBestBallWaitingForSchedule } from '@/lib/bestball/dailyScheduleStatus'
import { applyGamesLimits, pitcherStartsOverCap, readGamesLimits, slotSeats, type GamesLimitsSummary, type LimitLedgerEntry } from './gamesLimits'
import { MLB_PITCHING_STAT_KEYS } from '@/lib/scoring-runtime/mlbStatNormalization'
import { capSlotKey, loadDailyGamesPlayed, loadPriorSeasonLedger, positionTokens } from './gamesLimitsScoring'
import { loadGamesCountScoring, scoreCountedGames, type GamesCountScoring } from './gamesCountStore'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { runsOnAllFantasy } from '@/lib/league/switching/switchingLeague'
import { heldFromSeasonStart, loadBestBallWeekRosterRows, loadWeekKickoffsCached } from '@/lib/redraft/bestBallWeekRoster'
import { isPreLeagueMatchup } from '@/lib/redraft/preLeagueWeeksRules'
import { resolveBestBallScoringPeriod } from '@/lib/bestball/scoringPeriod'
import { computeDailyBestBall, type DailyBestBallCandidate, type DailyBestBallCounted, type DailyBestBallDay } from '@/lib/bestball/dailyBestBall'
import { writeNativePlayerWeeklyScores, type NativePlayerPoints } from './nativePlayerWeeklyScores'
import { guillotineByeDayKey } from '@/lib/guillotine/byeDayLoad'
import { withoutDefenderStatsForOffense } from '@/lib/idp/defenderScoring'
import { isKingOfTheHillLeague } from '@/lib/king-of-the-hill/rules'
import { kickoffsWithoutDay, subtractDayLine } from '@/lib/guillotine/byeDay'
import {
  frozenBestBallPositions,
  frozenBestBallSlots,
  nextBestBallRuleStamp,
  readBestBallRuleStamp,
  scoringRulesFingerprint,
  type BestBallRuleStamp,
} from '@/lib/bestball/resultRuleStamp'

export function calculateFantasyPoints(
  rawStats: Record<string, number>,
  statCategories: SportConfig['statCategories'],
  scoringOverrides?: Record<string, number>,
): number {
  const cats = statCategories as unknown as StatCategoryRow[]
  if (!Array.isArray(cats)) return 0
  let sum = 0
  for (const cat of cats) {
    const v = rawStats[cat.key] ?? 0
    const mult = scoringOverrides?.[cat.key] ?? cat.points
    sum += v * mult
  }
  return sum
}

export { pointsForCategory, scoreStatsWithCategories } from '@/lib/scoring-runtime/categoryMath'

export { applyScoringPresetToRecPoints }

/**
 * Slots that NEVER count toward a matchup score. Mirrors the non-starter set in
 * `lineupValidation` (BENCH/BN/IR/TAXI/DEVY/RESERVE) so scoring and lineup rules
 * agree: previously only bench/taxi/devy were excluded, which let an IR- or
 * reserve-slotted player's points leak into the starter total.
 */
/**
 * Scoring-side starter classification: only true starter slots count toward a
 * matchup score. Exported so the contract test can prove bench/IR/taxi/devy/
 * reserve players never contribute points.
 */
export function isScoringStarterSlot(slotType: string | null | undefined): boolean {
  return isNflRedraftScoringStarterSlot(slotType)
}

/*
 * 🛑 BEST BALL WAS SCORED LIKE A LINEUP LEAGUE. A best-ball team never sets a lineup — the
 * system starts its highest scorers each week — but matchups summed only the players sitting in
 * starter slots, which nothing ever changed after the draft auto-filled them. Bench points never
 * counted, so every best-ball matchup and standing was the score of a stale lineup.
 *
 * The optimal lineup is chosen HERE, inside matchup scoring, so the matchup, the standings and
 * the finalizer all agree without a separate job. It is never written back to `slotType`.
 */
// Who can be seated at all (`isBestBallCandidateSlot`) lives in lib/bestball/productionLineup.ts, so the
// Matchup tab reads the same rule without importing this module; re-exported for existing importers.
export { isBestBallCandidateSlot }

/** The players whose weekly stats decide a matchup: starters, or the whole active roster in best ball. */
export function countsTowardScore(slotType: string | null | undefined, bestBall: boolean): boolean {
  return bestBall ? isBestBallCandidateSlot(slotType) : isScoringStarterSlot(slotType)
}

/**
 * Lineups set themselves: a Best Ball league, or a Guilly league its commissioner made best ball
 * (lib/guillotine/guillotineBestBall.ts — `settings.best_ball`, which only a guillotine league's
 * scoring reads here, so an imported league carrying the provider's flag scores as before). A caller
 * that wants the Guilly half must select `settings` and `guillotineMode` too.
 */
export function leagueIsBestBall(
  league:
    | {
        bestBallMode?: boolean | null
        leagueVariant?: string | null
        leagueType?: string | null
        guillotineMode?: boolean | null
        settings?: unknown
      }
    | null
    | undefined,
): boolean {
  return lineupSetsItself(league)
}

/*
 * `buildBestBallSlots` and the roster-position split live in `lib/bestball/productionLineup.ts` (pure, so
 * the contest optimizer, the weekly processor, the scoring worker and the War Room seat the SAME slots
 * without importing Prisma). Re-exported so every existing importer of this module is unchanged.
 */
export { buildBestBallSlots }
const playerPositions = bestBallPlayerPositions

/** A league's own scoring, resolved once: raw stat line (and the player's position) to fantasy points. */
export type LeagueStatScorer = (rawStats: Record<string, number>, position?: string | null) => number

/**
 * Config-driven fantasy points from raw weekly stats — uses SportConfig + league `settings.sportConfig` overrides.
 */
export async function calculateScoreFromSportConfig(
  leagueId: string,
  _playerId: string,
  _week: number,
  rawStats: Record<string, number>,
  position?: string | null,
  season?: number,
): Promise<number> {
  const league = await prisma.league.findFirst({
    where: { id: leagueId },
    select: { sport: true, settings: true },
  })
  if (!league) return 0
  const scorer = buildLeagueStatScorer({ ...league, season })
  if (!scorer) return calculateFantasyPoints(rawStats, [] as unknown as SportConfig['statCategories'], undefined)
  return scorer(rawStats, position)
}

/**
 * The scoring `calculateScoreFromSportConfig` applies, resolved ONCE for a league so many stat lines can be
 * scored without re-reading the league per player — a trade grade scores a whole projection board. Null
 * when the sport has no config. `settings: null` scores on the sport's defaults (no league).
 *
 * Moved out of `calculateScoreFromSportConfig` unchanged (2026-10-09): the weekly matchup engine and the
 * trade grade must score a stat line the same way, so they share this rather than a copy.
 */
export function calculateScoreForLeague(league: Parameters<typeof resolveLeagueScoringRules>[0], rawStats: Record<string, number>, position?: string | null): number {
  const scorer = buildLeagueStatScorer(league)
  return scorer ? scorer(rawStats, position) : calculateFantasyPoints(rawStats, [] as unknown as SportConfig['statCategories'], undefined)
}

export function buildLeagueStatScorer(league: Parameters<typeof resolveLeagueScoringRules>[0]): LeagueStatScorer | null {
  const rules = resolveLeagueScoringRules(league)
  if (!rules) return null
  const { categories: resolved, overrides, fantraxSoccer } = rules
  if (fantraxSoccer) {
    const { positionWeights } = fantraxSoccer
    const groups = Object.values(positionWeights)
    const shared = Object.fromEntries(resolved.map(({ key }) => {
      const value = positionWeights.GK[key]
      return [key, value !== undefined && groups.every((weights) => weights[key] === value) ? value : 0]
    }))
    return (rawStats, position) => {
      const slot = fantraxSoccerScoringPosition(position)
      const weights = slot ? { ...overrides, ...positionWeights[slot] } : shared
      return scoreStatsWithCategories(resolved, rawStats, weights)
    }
  }
  // A position premium (NHL D, NBA/NCAAB C, MLB C, soccer DEF/GK — owner 2026-11-30) scales its stats first.
  const premium = rules.positionPremium ?? null
  const sport = String((league as { sport?: unknown }).sport ?? '')
  return (rawStats, position) => {
    const line = withoutDefenderStatsForOffense(resolved, rawStats, position)
    return scoreStatsWithCategories(resolved, applyTePremiumStat(resolved, applyPositionPremium(sport, premium, line, position), position), overrides, position)
  }
}

/**
 * TE Premium fix: the `te_premium` category scores off a `te_premium` count, but
 * the NFL stat normalizer never emits that key — so the toggle was inert. Inject
 * it (= receptions) for TEs ONLY, and only when the te_premium category is active
 * (TE_PREMIUM enabled). Non-TEs and TEP-off leagues are unaffected, so this is
 * backward-compatible. Position is supplied by the roster row at every call site.
 */
export function applyTePremiumStat(
  categories: ScoringCategory[],
  rawStats: Record<string, number>,
  position?: string | null,
): Record<string, number> {
  const isTe = String(position ?? '').trim().toUpperCase() === 'TE'
  if (!isTe) return 'te_premium' in rawStats ? { ...rawStats, te_premium: 0 } : rawStats
  if (!categories.some((c) => c.key === 'te_premium')) return rawStats
  const receptions = rawStats.rec ?? rawStats.receptions ?? 0
  return { ...rawStats, te_premium: receptions }
}

export type RosterScoreSummary = {
  rosterId: string
  starterCount: number
  scoredStarterCount: number
  points: number
  missingPlayerIds: string[]
  allFinal: boolean
  statTotals?: TeamStatTotals
  /**
   * Lineup leagues only: points the benched players scored (never IR/taxi/devy). Not part of `points`;
   * the guillotine tiebreak's `bench_points` step reads it.
   */
  benchPoints?: number
  /**
   * Best ball only: the lineup the system started this week, and any seat nobody could fill. A DAILY
   * best ball league (lib/bestball/scoringPeriod.ts) has no one weekly lineup: `assignments` is empty,
   * `days` holds each day's counted lineup and `counted` each player's points summed across his days.
   */
  bestBall?: {
    assignments: OptimalSlotAssignment[]
    unfilledSlots: { slot: string; seat: number }[]
    period?: 'daily'
    days?: DailyBestBallDay[]
    counted?: DailyBestBallCounted[]
    /**
     * playerId -> the position each SCORED player was seated and scored at. Feeds the result stamp's
     * `sealedPositions` (lib/bestball/resultRuleStamp.ts) on the write that seals the week.
     */
    positions?: Record<string, string | null>
  }
  /** Daily-lineup leagues with games limits on only (`gamesLimits.ts`): usage against each limit. */
  gamesLimits?: GamesLimitsSummary
  /**
   * Only with `collectPlayerPoints`: each player's points as this scoring counted them, starters and
   * bench (never IR/taxi/devy). Written to `league_player_weekly_scores` by `updateMatchupScores`
   * (`nativePlayerWeeklyScores.ts`) and stripped before the summary is stored in `lineupSnapshots`.
   * Absent for the devy engine, which scores a team without a per-player breakdown.
   */
  playerPoints?: NativePlayerPoints[]
  /**
   * Only with `collectDailyBestBallDetail`, and only when the week was scored as DAILY best ball: the
   * day keys the week ran over and, per scored player, the days he was on the roster and his points on
   * each day he played — exactly what `computeDailyBestBall` was given. A Guilly chop records it as the
   * baseline a later stat correction re-runs the same daily optimizer against (statCorrectionHandler.ts).
   */
  dailyBestBall?: DailyBestBallDetail
}

/** A daily best ball week's inputs, per scored player (see `RosterScoreSummary.dailyBestBall`). */
export type DailyBestBallDetail = {
  days: string[]
  players: Array<{
    playerId: string
    sport: string
    position: string | null
    onRosterDays: string[]
    pointsByDay: Record<string, number>
  }>
}

/**
 * `platform` decides whether the roster is read as of the week (`bestBallWeekRoster.ts`): a native
 * league is, an imported one keeps the current-roster read. Absent (an older caller) reads as before.
 */
type BestBallScoringContext = {
  sport: string
  slots: LineupSlotSpec[]
  platform?: string | null
  /** `League.settings`: an imported league made official on AllFantasy scores as-of-week like a native one. */
  settings?: unknown
  asOfWeek?: boolean
  /** Daily best ball (lib/bestball/scoringPeriod.ts). Absent for every weekly league. */
  daily?: boolean
  /**
   * A SEALED week's stored positions (`frozenBestBallPositions`): a player in it is seated and scored at
   * that position, not his current one. Absent for an open, unstamped or legacy week.
   */
  frozenPositions?: Record<string, string | null>
}

/**
 * The position a best ball player is seated and scored at: the sealed one when the week froze it, else
 * the position recorded for this week (lib/bestball/weekPositions.ts), else his current one.
 */
function bestBallPositionOf(
  ctx: BestBallScoringContext,
  p: { playerId: string; position?: string | null },
  weekPositions?: ReadonlyMap<string, string | null>,
): string | null {
  const frozen = ctx.frozenPositions
  if (frozen && Object.prototype.hasOwnProperty.call(frozen, p.playerId)) return frozen[p.playerId] ?? null
  if (weekPositions?.has(p.playerId)) return weekPositions.get(p.playerId) ?? null
  return p.position ?? null
}

/** This week's recorded positions for the candidates, per sport key (the weekly score's own key). */
async function loadCandidateWeekPositions(
  candidates: ReadonlyArray<{ playerId: string; sport: string }>,
  season: number,
  week: number,
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>()
  const bySport = new Map<string, string[]>()
  for (const c of candidates) bySport.set(c.sport, [...(bySport.get(c.sport) ?? []), c.playerId])
  for (const [sport, ids] of bySport) {
    for (const [id, position] of await readWeekPositions(prisma as never, { sport, season, week }, ids)) out.set(id, position)
  }
  return out
}

export type MatchupScoreUpdateSummary = {
  matchupId: string
  week: number
  homeScore: number
  awayScore: number
  isComplete: boolean
  missingPlayerIds: string[]
}

type WeekScoreRow = { playerId: string; sport: string; stats: unknown; isFinalized: boolean }

/**
 * A roster's stat rows for one week, all requested at once. Prisma batches `findUnique` calls made in the same
 * tick into a single query, so this is one round trip per roster rather than one per player in sequence, and
 * it asks exactly what it always asked (every test double that answers the single-row read still answers it).
 */
async function loadRosterWeekScoreRows(
  players: ReadonlyArray<{ playerId: string; sport: string }>,
  week: number,
  season: number,
  /** A Guilly bye day ('YYYY-MM-DD', lib/guillotine/byeDay.ts): that day's line is taken out of each week. */
  byeDay?: string | null,
): Promise<(p: { playerId: string; sport: string }) => Promise<WeekScoreRow | null>> {
  const key = (p: { playerId: string; sport: string }) => `${p.sport}|${p.playerId}`
  const pending = new Map<string, Promise<WeekScoreRow | null>>()
  for (const p of players) {
    if (pending.has(key(p))) continue
    pending.set(key(p), prisma.playerWeeklyScore.findUnique({ where: { playerId_week_season_sport: { playerId: p.playerId, week, season, sport: p.sport } } }) as Promise<WeekScoreRow | null>)
  }
  await Promise.all(pending.values())
  const plain = (p: { playerId: string; sport: string }) => pending.get(key(p)) ?? (prisma.playerWeeklyScore.findUnique({ where: { playerId_week_season_sport: { playerId: p.playerId, week, season, sport: p.sport } } }) as Promise<WeekScoreRow | null>)
  if (!byeDay) return plain
  /*
   * 🛑 THE BYE DAY COUNTS FOR NO ONE. The weekly line is the sum of the player's daily lines, so the bye day's line is
   * subtracted from it. The daily lines are what the stat sync writes for a bye-day league
   * (playerWeeklyScoreService); a weekly line with stats but NO daily line for the week means the sync has not
   * covered him since the setting was turned on, and he is missing until it does rather than scored with the bye.
   */
  const dayStart = new Date(`${byeDay}T00:00:00.000Z`)
  const byeWindow = { start: dayStart, end: new Date(dayStart.getTime() + 86_400_000) }
  const ids = [...new Set(players.map((p) => p.playerId))]
  const dailyRows = ids.length
    ? await prisma.playerDailyScore.findMany({
        where: { playerId: { in: ids }, season, week },
        select: { playerId: true, sport: true, scoringDay: true, stats: true },
      })
    : []
  const hasDaily = new Set(dailyRows.map((r: (typeof dailyRows)[number]) => `${r.sport}|${r.playerId}`))
  const byeLine = new Map(
    dailyRows
      .filter((r: (typeof dailyRows)[number]) => r.scoringDay >= byeWindow.start && r.scoringDay < byeWindow.end)
      .map((r: (typeof dailyRows)[number]) => [`${r.sport}|${r.playerId}`, (r.stats ?? {}) as Record<string, number>]),
  )
  return async (p) => {
    const row = await plain(p)
    if (!row) return null
    const stats = (row.stats ?? {}) as Record<string, number>
    const playedThisWeek = Object.values(stats).some((v) => typeof v === 'number' && v !== 0)
    if (playedThisWeek && !hasDaily.has(key(p))) return null
    return { ...row, stats: subtractDayLine(stats, byeLine.get(key(p))) }
  }
}

/** `calculateScoreFromSportConfig`, with the league read once instead of once per player. Same points. */
async function leagueStatScorerFor(leagueId: string, season: number): Promise<(rawStats: Record<string, number>, position?: string | null) => number> {
  const league = await prisma.league.findFirst({ where: { id: leagueId }, select: { sport: true, settings: true } })
  if (!league) return () => 0
  const scorer = buildLeagueStatScorer({ ...league, season })
  if (!scorer) return (rawStats) => calculateFantasyPoints(rawStats, [] as unknown as SportConfig['statCategories'], undefined)
  return (rawStats, position) => scorer(rawStats, position)
}

/** The league's Guilly bye day for this week, or null (lib/guillotine/byeDay.ts). One read, then the shared memo. */
async function leagueByeDayKey(leagueId: string, season: number, week: number): Promise<string | null> {
  try {
    const league = await prisma.league.findFirst({ where: { id: leagueId }, select: { sport: true, settings: true } })
    if (!league) return null
    return await guillotineByeDayKey({ leagueId, sport: league.sport, settings: league.settings, season, week })
  } catch {
    // Unreadable: no bye day, exactly as before the setting existed.
    return null
  }
}

/** The rows that played `week` for one roster (see the note in `scoreRosterStarters`). */
async function loadWeekRosterRows(args: {
  leagueId: string
  rosterId: string
  week: number
  seasonYear: number
  preLeague?: boolean
  /** A week already final: the instant it was first finalized (`weekRosterAsOf`). */
  rosterAsOf?: Date | null
}) {
  const current = () => prisma.redraftRosterPlayer.findMany({ where: { rosterId: args.rosterId, droppedAt: null } })
  // A pre-league week is scored on the drafted roster as a whole (`preLeagueWeeksRules.ts`).
  if (args.preLeague) return current()
  const league = await prisma.league.findFirst({ where: { id: args.leagueId }, select: { sport: true, platform: true, settings: true } })
  if (!league || resolveWriteAuthority({ platform: league.platform, settings: league.settings ?? null }) !== 'NATIVE') return current()
  const sport = String(league.sport ?? 'NFL')
  const allKickoffs = await loadWeekKickoffsCached(prisma as unknown as PrismaClient, { sport, season: args.seasonYear, week: args.week })
  // A Guilly bye day's games count for no one, so a player's lock is his first COUNTING game (lib/guillotine/byeDay.ts).
  const byeDay = await guillotineByeDayKey({ leagueId: args.leagueId, sport, settings: league.settings, season: args.seasonYear, week: args.week })
  const kickoffs = allKickoffs && byeDay ? kickoffsWithoutDay(allKickoffs, byeDay) : allKickoffs
  return loadBestBallWeekRosterRows(prisma, {
    rosterIds: [args.rosterId], sport, season: args.seasonYear, week: args.week,
    platform: league.platform, settings: league.settings ?? null, kickoffs: kickoffs ?? null, finalizedAt: args.rosterAsOf,
  })
}

/**
 * When a FINAL week's roster was fixed: the first time it was finalized, else (a week finalized before
 * that was stamped) its last scoring. Null while the week is still being played.
 */
export function weekRosterAsOf(m: { status?: string | null; lineupSnapshots?: unknown }): Date | null {
  if (String(m.status ?? '') !== 'final') return null
  const snap = m.lineupSnapshots
  const scoring = snap && typeof snap === 'object' && !Array.isArray(snap) ? (snap as { redraftScoring?: unknown }).redraftScoring : null
  const rs = scoring && typeof scoring === 'object' ? (scoring as { finalizedAt?: unknown; scoredAt?: unknown }) : null
  const raw = rs?.finalizedAt ?? rs?.scoredAt
  const at = typeof raw === 'string' ? new Date(raw) : null
  return at && Number.isFinite(at.getTime()) ? at : null
}

async function scoreRosterStarters(args: {
  leagueId: string
  rosterId: string
  week: number
  seasonYear: number
  useDevyEngine: boolean
  bestBall?: BestBallScoringContext | null
  includeBench?: boolean
  /** Also return `playerPoints` (and score the bench to fill it). `updateMatchupScores` only. */
  collectPlayerPoints?: boolean
  /** Also return `dailyBestBall` when the week scores as daily best ball (`scoreRosterForWeek`). */
  collectDailyBestBallDetail?: boolean
  /** A week played before the league existed (`preLeagueWeeksRules.ts`): see `scoreRosterStartersDaily`. */
  preLeague?: boolean
  /** A week already final: score the roster it was finalized with when no schedule can say (`weekRosterAsOf`). */
  rosterAsOf?: Date | null
}): Promise<RosterScoreSummary> {
  if (args.bestBall && !args.useDevyEngine) return scoreRosterBestBall({ ...args, bestBall: args.bestBall })
  if (args.useDevyEngine) {
    const r = await calculateOfficialTeamScore(args.leagueId, args.rosterId, args.week, args.seasonYear)
    return {
      rosterId: args.rosterId,
      starterCount: 1,
      scoredStarterCount: 1,
      points: r.officialScore,
      missingPlayerIds: [],
      allFinal: true,
    }
  }

  const daily = await scoreRosterStartersDaily(args)
  if (daily) return daily

  /*
   * 🛑 THE ROSTER THAT PLAYED THIS WEEK, NOT THE ONE THAT EXISTS NOW. This read `droppedAt: null`, so
   * re-scoring a past week (a stat correction, a commissioner recalc) after a trade or a waiver move
   * scored it with today's roster: a starter traded away took his points with him. Measured in the
   * full-season suites: an NFL team's week fell from 145.16 to 128.8 and its record changed.
   * A player counts for the team that held him at his first game lock of the week — the rule best ball
   * already scores by (`bestBallWeekRoster.ts`). No schedule, or an imported league: the current
   * roster, as before.
   */
  const starters = await loadWeekRosterRows(args)
  // The lineup saved for THIS week, not the current one — see `weekLineupSlots.ts`.
  const weekLineups = await loadWeekLineups(prisma, {
    redraftRosterIds: [args.rosterId],
    season: args.seasonYear,
    week: args.week,
  })
  const activeStarters = starters.filter((p: (typeof starters)[number]) =>
    isScoringStarterSlot(weekSlotType(p, weekLineups)),
  )
  // "Which games count" (lib/redraft/gamesCount.ts). Null — and no query against its tables — unless
  // the commissioner chose best-N or lock-in, so every other league scores exactly as before.
  const gamesCount = activeStarters.length > 0 ? await loadRosterGamesCount(args, activeStarters) : null

  let pts = 0
  const statMaps: TeamStatTotals[] = []
  let scoredStarterCount = 0
  let allFinal = true
  const missingPlayerIds: string[] = []
  const playerPoints: NativePlayerPoints[] = []

  /*
   * Scale (2026-11-24): this read every starter's stat row on its own, and re-read the league to score each
   * one — two queries a player, about 29,000 a pass for a 180-team league playing four games a week. The
   * week's rows for the roster are now read in one query and the league once; the points are the same.
   */
  const withBench = args.includeBench || args.collectPlayerPoints
  const byeDay = await leagueByeDayKey(args.leagueId, args.seasonYear, args.week)
  const rowFor = await loadRosterWeekScoreRows(withBench ? starters : activeStarters, args.week, args.seasonYear, byeDay)
  const scoreStats = await leagueStatScorerFor(args.leagueId, args.seasonYear)
  // MLB pitcher starts maximum with WEEKLY lineups (lib/redraft/gamesLimits.ts, rule 4). Null for every other league.
  const startsCap = await loadWeeklyPitcherStartsCap({ leagueId: args.leagueId, season: args.seasonYear, week: args.week, starters: activeStarters, byeDay })

  for (const p of activeStarters) {
    const rawRow = await rowFor(p)
    // A pitcher who started this week but has no day lines yet cannot be capped: missing until the sync covers him,
    // never scored with starts the cap would have taken away.
    if (rawRow && startsCap && startsCap.needsDaily(p, rawRow.stats as Record<string, number>)) {
      missingPlayerIds.push(p.playerId)
      allFinal = false
      continue
    }
    const row = rawRow && startsCap ? startsCap.apply(p, rawRow) : rawRow
    if (!row) {
      missingPlayerIds.push(p.playerId)
      allFinal = false
      continue
    }
    if (gamesCount) {
      const games = gamesCount.games.get(p.playerId)?.filter((g) => !byeDay || g.day !== byeDay)
      // A weekly row with no per-game rows: the sync has not covered him since the setting changed.
      // Scoring his whole week would silently ignore the rule, so he is missing until it does.
      if (!games?.length) {
        missingPlayerIds.push(p.playerId)
        allFinal = false
        continue
      }
      const counted = await scoreCountedGames({
        setting: gamesCount.setting,
        games,
        choice: gamesCount.choices.get(p.playerId),
        scoreStats: async (stats) => scoreStats(stats, p.position),
      })
      for (const stats of counted.countedStats) statMaps.push(stats as TeamStatTotals)
      pts += counted.points
      playerPoints.push({ playerId: p.playerId, points: counted.points, isStarter: true })
      scoredStarterCount += 1
      if (!row.isFinalized) allFinal = false
      continue
    }
    statMaps.push(row.stats as TeamStatTotals)
    const playerPts = scoreStats(row.stats as Record<string, number>, p.position)
    pts += playerPts
    playerPoints.push({ playerId: p.playerId, points: playerPts, isStarter: true })
    scoredStarterCount += 1
    if (!row.isFinalized) allFinal = false
  }

  let benchPts = 0
  for (const p of withBench ? starters : []) {
    const slot = weekSlotType(p, weekLineups)
    if (isScoringStarterSlot(slot) || NON_BENCH_RESERVE_SLOTS.has(String(slot ?? '').trim().toLowerCase())) continue
    const row = await rowFor(p)
    if (!row) continue
    const playerPts = scoreStats(row.stats as Record<string, number>, p.position)
    benchPts += playerPts
    playerPoints.push({ playerId: p.playerId, points: playerPts, isStarter: false })
  }

  return {
    rosterId: args.rosterId,
    starterCount: activeStarters.length,
    scoredStarterCount,
    points: Math.round(pts * 100) / 100,
    ...(args.includeBench ? { benchPoints: Math.round(benchPts * 100) / 100 } : {}),
    statTotals: accumulateTeamTotals(statMaps),
    missingPlayerIds,
    allFinal,
    ...(args.collectPlayerPoints ? { playerPoints } : {}),
  }
}

/**
 * The weekly pitcher-starts maximum for a WEEKLY-lineup MLB roster (lib/redraft/gamesLimits.ts, rule 4), or null when
 * the league has none. Reads the lineup pitchers' day lines (kept by the stat sync for such a league), finds the
 * starts past the cap with the same day-counts-in-full rule as every other limit, and takes those days' PITCHING out
 * of each player's week — a two-way player keeps his batting. The bye day, already taken out, is left out here too.
 */
async function loadWeeklyPitcherStartsCap(args: {
  leagueId: string
  season: number
  week: number
  starters: ReadonlyArray<{ playerId: string; sport: string }>
  byeDay: string | null
}): Promise<{
  needsDaily: (p: { playerId: string; sport: string }, weekStats: Record<string, number>) => boolean
  apply: <R extends { stats: unknown }>(p: { playerId: string; sport: string }, row: R) => R
} | null> {
  if (args.starters.length === 0) return null
  // A read that fails (or a test double without this delegate) means no cap: score the week as before.
  let league: { sport: string | null; settings: unknown } | null = null
  try {
    league = await prisma.league.findUnique({ where: { id: args.leagueId }, select: { sport: true, settings: true } })
  } catch {
    league = null
  }
  if (String(league?.sport ?? '').toUpperCase() !== 'MLB') return null
  const max = readGamesLimits(league?.settings ?? null, 'MLB')?.pitcherStartsMax
  if (max == null) return null
  const key = (p: { playerId: string; sport: string }) => `${p.sport}|${p.playerId}`
  const ids = [...new Set(args.starters.map((p) => p.playerId))]
  const rows = await prisma.playerDailyScore.findMany({
    where: { playerId: { in: ids }, season: args.season, week: args.week },
    select: { playerId: true, sport: true, scoringDay: true, stats: true },
  })
  const lines = rows
    .map((r: (typeof rows)[number]) => ({ key: `${r.sport}|${r.playerId}`, day: r.scoringDay.toISOString().slice(0, 10), stats: (r.stats ?? {}) as Record<string, number> }))
    .filter((l: { day: string }) => l.day !== args.byeDay)
  const hasDaily = new Set(lines.map((l: { key: string }) => l.key))
  const { drop } = pitcherStartsOverCap(lines, max)
  const takeOut = new Map<string, Record<string, number>>()
  for (const i of drop) {
    const l = lines[i]
    const acc = takeOut.get(l.key) ?? {}
    for (const [k, v] of Object.entries(l.stats)) if (MLB_PITCHING_STAT_KEYS.has(k) && typeof v === 'number') acc[k] = (acc[k] ?? 0) + v
    takeOut.set(l.key, acc)
  }
  return {
    needsDaily: (p, weekStats) => typeof weekStats.gs === 'number' && weekStats.gs > 0 && !hasDaily.has(key(p)),
    apply: (p, row) => {
      const out = takeOut.get(key(p))
      return out ? { ...row, stats: subtractDayLine((row.stats ?? {}) as Record<string, number>, out) } : row
    },
  }
}

/** The league's games-count rule for a weekly-lineup roster, or null when it counts every game. */
async function loadRosterGamesCount(
  args: { leagueId: string; rosterId: string; week: number; seasonYear: number },
  players: ReadonlyArray<{ playerId: string; sport: string }>,
): Promise<GamesCountScoring | null> {
  const league = await prisma.league.findFirst({ where: { id: args.leagueId }, select: { sport: true, settings: true } })
  if (!league) return null
  return loadGamesCountScoring({
    leagueId: args.leagueId,
    leagueSettings: league.settings,
    sport: String(league.sport ?? '').toUpperCase(),
    rosterId: args.rosterId,
    season: args.seasonYear,
    week: args.week,
    players,
  })
}

/**
 * DAILY-LINEUP LEAGUES (docs/DAILY_LINEUPS_DESIGN.md §4, lib/redraft/dailyLineups.ts): the week's score
 * is the sum over its Eastern days of each day's starters' points FOR THAT DAY. A player benched on a
 * day contributes nothing that day, however well he played. Returns `null` for every other league,
 * which then scores exactly as before.
 *
 * A player's slot on a day is that day's saved row, else his latest earlier row, else — no daily save
 * names him yet — his slot in the weekly lineup. Days before he joined the roster never count.
 * Completeness is still read from the weekly row the sync writes beside the daily ones: no weekly row
 * means the sync has not covered him (missing), and the finalizer's seal is on the weekly row.
 *
 * `inject` (the admin stat re-ingest PREVIEW, lib/admin/statReingest.ts): score the same way, but with
 * the week's per-day lines supplied in memory instead of read from `player_daily_scores` — which still
 * holds the OLD stats until the sync rewrites it. Every read then goes through `inject.db`, and nothing
 * here writes. Omitted (every production caller), the function behaves exactly as before. A player with
 * injected lines but no weekly row yet is scored, not missing: the sync that would write those lines
 * writes his weekly row in the same pass. Games-count and games-limits leagues are refused under
 * injection — both read further stored per-game state the preview cannot rebuild.
 */
export async function scoreRosterStartersDaily(
  args: {
    leagueId: string
    rosterId: string
    week: number
    seasonYear: number
    includeBench?: boolean
    collectPlayerPoints?: boolean
    /**
     * A pre-league week (`preLeagueWeeksRules.ts`): the drafted roster is scored on the WHOLE week.
     * 🛑 Without this every drafted player joined on draft day, after all of that week's games, so
     * `daysOnRoster` gave him no days and a daily-lineup league (NBA, NHL, MLB, NCAAB, soccer) showed
     * 0-0 for every week it loaded — measured 2026-11-29 on an NBA redraft league: six weeks, 0-0, over
     * ~8,000 points of real stats per week. Drafted/kept rows only (`heldFromSeasonStart`), the same
     * rule daily best ball already applies; a regular week still counts only the days he was held.
     */
    preLeague?: boolean
  },
  inject?: DailyScoringInjection,
): Promise<RosterScoreSummary | null> {
  const db = inject?.db ?? prisma
  const league = await db.league.findFirst({ where: { id: args.leagueId }, select: { sport: true, settings: true } })
  const sport = String(league?.sport ?? '').toUpperCase()
  if (!league || !isDailyLineupScoringEnabled(league.settings, sport)) return null
  const window = resolveDailySportWeekWindow(sport, args.seasonYear, args.week)
  if (!window) return null

  // Dropped this week too: the days he was here still count (`daysOnRoster`).
  const players = await db.redraftRosterPlayer.findMany({ where: { rosterId: args.rosterId, ...droppedInWindow(window) } })
  const weekLineups = await loadWeekLineups(db, { redraftRosterIds: [args.rosterId], season: args.seasonYear, week: args.week })
  const dailyLineups = await loadDailyLineups(db, { redraftRosterIds: [args.rosterId], window })
  // A drop or add day belongs to whoever held him at his game's lock (`daysOnRoster`).
  const lockStarts = await loadDailyLockStarts(db, { sport, season: args.seasonYear, week: args.week })
  // A Guilly bye day counts for no one (lib/guillotine/byeDay.ts): it is simply not one of the week's days here.
  const dailyByeDay = await guillotineByeDayKey({ leagueId: args.leagueId, sport, settings: league.settings, season: args.seasonYear, week: args.week })
  const days = daysInWindow(window).filter((d) => !dailyByeDay || dayKey(d) !== dailyByeDay)
  const playerIds = players.map((p: (typeof players)[number]) => p.playerId)
  if (inject && (gamesCountActive(league.settings, sport) || readGamesLimits(league.settings, sport))) {
    throw new Error('Daily scoring with injected stats does not model games-count or games-limits rules.')
  }
  // Under injection the league's scorer is resolved once from the row read above — what
  // `calculateScoreFromSportConfig` resolves per line — so no read reaches the shared client.
  const injectedScorer = inject ? buildLeagueStatScorer({ ...league, season: args.seasonYear }) : null
  // Without injection the scorer is still resolved once per roster, not once per player-day (scale, 2026-11-24).
  let sharedScorer: ReturnType<typeof leagueStatScorerFor> | undefined
  const scoreLine = async (_playerId: string, stats: Record<string, number>, position: string | null) =>
    inject
      ? injectedScorer ? injectedScorer(stats, position) : 0
      : (await (sharedScorer ??= leagueStatScorerFor(args.leagueId, args.seasonYear)))(stats, position)
  // "Which games count" applies across the days he STARTED: only those days' games are eligible.
  const gamesCount = await loadGamesCountScoring({
    leagueId: args.leagueId,
    leagueSettings: league.settings,
    sport,
    rosterId: args.rosterId,
    season: args.seasonYear,
    week: args.week,
    players,
  })
  const dailyStatsBySport = new Map<string, Awaited<ReturnType<typeof loadPlayerDailyStats>>>()
  for (const playerSport of new Set(players.map((p: (typeof players)[number]) => p.sport))) {
    dailyStatsBySport.set(
      playerSport,
      inject ? inject.dailyStats : await loadPlayerDailyStats(db, { playerIds, sport: playerSport, season: args.seasonYear, window }),
    )
  }
  // Games limits (off by default): every started day with a stat line is recorded here, then the
  // limits step runs AFTER the loop — see `applyDailyGamesLimits` below.
  const limits = readGamesLimits(league.settings, sport)
  const limitDays: { entry: LimitLedgerEntry; points: number; position: string | null }[] = []
  const gamesBySport = new Map<string, Awaited<ReturnType<typeof loadDailyGamesPlayed>>>()
  if (limits) {
    for (const playerSport of dailyStatsBySport.keys()) {
      gamesBySport.set(playerSport, await loadDailyGamesPlayed(prisma, { playerIds, sport: playerSport, season: args.seasonYear, window }))
    }
  }

  let pts = 0
  let benchPts = 0
  let starterCount = 0
  let scoredStarterCount = 0
  let allFinal = true
  const missingPlayerIds: string[] = []
  const statMaps: TeamStatTotals[] = []
  // Points the games-count rule already decided. The limits step re-sums only the days it was handed,
  // so these are carried past it rather than lost (the settings PATCH also refuses both rules at once).
  let gamesCountPts = 0
  const gamesCountStats: TeamStatTotals[] = []
  // Per player, for `playerPoints`: what his started days counted, and what he scored on bench days.
  const starterPtsByPlayer = new Map<string, number>()
  const benchPtsByPlayer = new Map<string, number>()
  const addTo = (m: Map<string, number>, id: string, v: number) => m.set(id, (m.get(id) ?? 0) + v)

  for (const p of players) {
    const rosterRow = args.preLeague && heldFromSeasonStart(p) ? { addedAt: null, droppedAt: p.droppedAt } : p
    const onRoster = daysOnRoster(rosterRow, days, lockStartOnFor(lockStarts, p))
    const slotOn = (day: Date) => dailySlotFor(dailyLineups, args.rosterId, p.playerId, day) ?? weekSlotType(p, weekLineups)
    let startedDays = onRoster.filter((d) => isScoringStarterSlot(slotOn(d)))
    if (gamesCount?.setting.mode === 'lock_in') {
      // One game per starting spot: a starter swapped out before he was locked in counts for nothing.
      const startedKeys = new Set(startedDays.map((d) => dayKey(d)))
      startedDays = lockInEligibleDays({
        days,
        started: (d) => startedKeys.has(dayKey(d)),
        lockedGameId: gamesCount.choices.get(p.playerId)?.lockedGameId,
      })
    }
    const benchDays = args.includeBench || args.collectPlayerPoints
      ? onRoster.filter((d) => {
          const slot = slotOn(d)
          return !isScoringStarterSlot(slot) && !NON_BENCH_RESERVE_SLOTS.has(String(slot ?? '').trim().toLowerCase())
        })
      : []
    if (startedDays.length === 0 && benchDays.length === 0) continue

    const byDay = dailyStatsBySport.get(p.sport)?.get(p.playerId)
    const pointsFor = async (day: Date) => {
      const line = byDay?.get(dayKey(day))
      if (!line) return { points: 0, stats: null }
      return {
        points: await scoreLine(p.playerId, line.stats, p.position),
        stats: line.stats,
      }
    }

    if (startedDays.length > 0) {
      starterCount += 1
      const stored = await db.playerWeeklyScore.findUnique({
        where: {
          playerId_week_season_sport: { playerId: p.playerId, week: args.week, season: args.seasonYear, sport: p.sport },
        },
        select: { isFinalized: true },
      })
      const weekly = stored ?? (inject && byDay?.size ? { isFinalized: false } : null)
      if (!weekly) {
        missingPlayerIds.push(p.playerId)
        allFinal = false
      } else if (gamesCount && !gamesCount.games.get(p.playerId)?.length) {
        // Opted in, but no per-game rows yet (see the weekly path): missing, never scored whole-week.
        missingPlayerIds.push(p.playerId)
        allFinal = false
      } else if (gamesCount) {
        scoredStarterCount += 1
        if (!weekly.isFinalized) allFinal = false
        const started = new Set(startedDays.map((d) => dayKey(d)))
        const counted = await scoreCountedGames({
          setting: gamesCount.setting,
          games: (gamesCount.games.get(p.playerId) ?? []).filter((g) => started.has(g.day)),
          choice: gamesCount.choices.get(p.playerId),
          scoreStats: (stats) => scoreLine(p.playerId, stats, p.position),
        })
        pts += counted.points
        gamesCountPts += counted.points
        addTo(starterPtsByPlayer, p.playerId, counted.points)
        for (const stats of counted.countedStats) {
          statMaps.push(stats as TeamStatTotals)
          gamesCountStats.push(stats as TeamStatTotals)
        }
      } else {
        scoredStarterCount += 1
        if (!weekly.isFinalized) allFinal = false
        for (const day of startedDays) {
          const r = await pointsFor(day)
          pts += r.points
          addTo(starterPtsByPlayer, p.playerId, r.points)
          if (r.stats) statMaps.push(r.stats as TeamStatTotals)
          if (limits && r.stats) {
            limitDays.push({
              entry: {
                day: dayKey(day),
                playerId: p.playerId,
                slot: capSlotKey(slotOn(day), p.position),
                positions: positionTokens(p.position),
                gamesPlayed: gamesBySport.get(p.sport)?.get(p.playerId)?.get(dayKey(day))?.gamesPlayed ?? 1,
                stats: r.stats,
              },
              points: r.points,
              position: p.position,
            })
          }
        }
      }
    }
    for (const day of benchDays) {
      const benchDayPts = (await pointsFor(day)).points
      benchPts += benchDayPts
      addTo(benchPtsByPlayer, p.playerId, benchDayPts)
    }
  }

  let gamesLimits: GamesLimitsSummary | undefined
  if (limits) {
    const limited = await applyDailyGamesLimits({ league, sport, rosterId: args.rosterId, seasonYear: args.seasonYear, week: args.week, limits, limitDays })
    pts = gamesCountPts + limited.points
    statMaps.splice(0, statMaps.length, ...gamesCountStats, ...limited.statMaps)
    gamesLimits = limited.summary
    // A capped day's points changed after the loop: re-attribute the limited days to their players.
    // Games-count points never pass through the limits step, so they are kept as computed.
    for (const d of limitDays) starterPtsByPlayer.set(d.entry.playerId, 0)
    limitDays.forEach((d, i) => addTo(starterPtsByPlayer, d.entry.playerId, limited.entryPoints[i] ?? 0))
  }

  return {
    rosterId: args.rosterId,
    starterCount,
    scoredStarterCount,
    points: Math.round(pts * 100) / 100,
    ...(args.includeBench ? { benchPoints: Math.round(benchPts * 100) / 100 } : {}),
    statTotals: accumulateTeamTotals(statMaps),
    missingPlayerIds,
    allFinal,
    ...(gamesLimits ? { gamesLimits } : {}),
    ...(args.collectPlayerPoints
      ? {
          playerPoints: [
            ...[...starterPtsByPlayer].map(([playerId, points]) => ({ playerId, points, isStarter: true })),
            ...[...benchPtsByPlayer]
              .filter(([playerId]) => !starterPtsByPlayer.has(playerId))
              .map(([playerId, points]) => ({ playerId, points, isStarter: false })),
          ],
        }
      : {}),
  }
}

/** What the re-ingest preview hands `scoreRosterStartersDaily` in place of stored daily rows. */
export type DailyScoringInjection = {
  /** Read-only client for the scorer's reads (default: the shared one). */
  db?: typeof prisma
  /** Each player's per-day lines, in place of `player_daily_scores` (one map for every sport on the roster). */
  dailyStats: PlayerDailyStats
}

/**
 * THE GAMES-LIMITS STEP (lib/redraft/gamesLimits.ts), kept apart from the daily loop on purpose: it takes
 * the started days whose points the loop already computed, applies the caps / goalie minimum / innings
 * limits, and re-sums. A day the limits leave alone keeps the exact points the loop computed, so a week no
 * limit touches totals byte for byte what it did before. Any other rule that decides which games count
 * (best N, lock-in) belongs BEFORE this step: caps should count only games that counted.
 */
async function applyDailyGamesLimits(args: {
  league: { sport: string; settings: unknown }
  sport: string
  rosterId: string
  seasonYear: number
  week: number
  limits: NonNullable<ReturnType<typeof readGamesLimits>>
  limitDays: { entry: LimitLedgerEntry; points: number; position: string | null }[]
}): Promise<{ points: number; statMaps: TeamStatTotals[]; summary: GamesLimitsSummary; entryPoints: number[] }> {
  const settings = args.league.settings as Record<string, any> | null
  const mode = settings?.scoring_mode ?? settings?.scoringSettings?.scoringMode ?? 'points'
  const prior = args.limits.gamesPlayedCaps
    ? await loadPriorSeasonLedger(prisma, { rosterId: args.rosterId, sport: args.sport, season: args.seasonYear, week: args.week })
    : []
  const { stats, summary } = applyGamesLimits({
    sport: args.sport,
    limits: args.limits,
    scoringMode: mode === 'h2h_category' || mode === 'roto' ? 'category' : 'points',
    seats: slotSeats(args.sport, args.league.settings),
    prior,
    week: args.limitDays.map((d) => d.entry),
  })
  const scorer = buildLeagueStatScorer({ ...args.league, season: args.seasonYear })
  let points = 0
  const statMaps: TeamStatTotals[] = []
  const entryPoints: number[] = []
  args.limitDays.forEach((d, i) => {
    const line = stats[i]
    const dayPoints = line === d.entry.stats ? d.points : scorer ? scorer(line, d.position) : 0
    points += dayPoints
    entryPoints.push(dayPoints)
    statMaps.push(line as TeamStatTotals)
  })
  return { points, statMaps, summary, entryPoints }
}

/** Reserve slots that are not the bench: their players count for neither the lineup nor bench points. */
const NON_BENCH_RESERVE_SLOTS = new Set(['ir', 'taxi', 'devy', 'reserve', 'injured_reserve'])

/**
 * Best ball: score every eligible player, then start the highest-scoring legal lineup
 * (`computeOptimalLineup`, exact — a superflex seat takes a second QB when that scores more).
 * Complete only when every candidate has a stat row, which the week finalizer guarantees by
 * sealing the whole best-ball roster, not just its starters.
 */
async function scoreRosterBestBall(args: {
  leagueId: string
  rosterId: string
  week: number
  seasonYear: number
  bestBall: BestBallScoringContext
  collectPlayerPoints?: boolean
  /** Also return `benchPoints`: the scored players the optimal lineup left out (the guillotine tiebreak). */
  includeBench?: boolean
  collectDailyBestBallDetail?: boolean
  /** A week already final: score the roster it was finalized with when no schedule can say (`weekRosterAsOf`). */
  rosterAsOf?: Date | null
}): Promise<RosterScoreSummary> {
  if (args.bestBall.daily) {
    const daily = await scoreRosterBestBallDaily(args)
    if (daily) return daily
  }
  // A Guilly bye day (lib/guillotine/byeDay.ts): its games count for no one, and a player's lock is his first counting game.
  const byeDay = await guillotineByeDayKey({ leagueId: args.leagueId, sport: args.bestBall.sport, settings: args.bestBall.settings ?? null, season: args.seasonYear, week: args.week })
  const byeKickoffs = byeDay
    ? await loadWeekKickoffsCached(prisma as unknown as PrismaClient, { sport: args.bestBall.sport, season: args.seasonYear, week: args.week })
        .then((k) => (k ? kickoffsWithoutDay(k, byeDay) : k))
    : undefined
  // The roster as it stood at each player's first game lock of THIS week, not as it is now.
  const players = args.bestBall.asOfWeek
    ? await loadBestBallWeekRosterRows(prisma, {
        rosterIds: [args.rosterId],
        sport: args.bestBall.sport,
        season: args.seasonYear,
        week: args.week,
        platform: args.bestBall.platform,
        settings: args.bestBall.settings ?? null,
        finalizedAt: args.rosterAsOf,
        ...(byeKickoffs !== undefined ? { kickoffs: byeKickoffs } : {}),
      })
    : await prisma.redraftRosterPlayer.findMany({ where: { rosterId: args.rosterId, droppedAt: null } })
  // Best ball still excludes whoever was on IR / taxi / devy in THIS week's saved lineup.
  const weekLineups = await loadWeekLineups(prisma, {
    redraftRosterIds: [args.rosterId],
    season: args.seasonYear,
    week: args.week,
  })
  const candidates = players.filter((p: (typeof players)[number]) =>
    isBestBallCandidateSlot(weekSlotType(p, weekLineups)),
  )

  let scored = 0
  let allFinal = true
  const missingPlayerIds: string[] = []
  const inputs: { playerId: string; positions: string[]; points: number; playerName: string | null }[] = []
  const statsOf = new Map<string, TeamStatTotals>()
  let weekScorer: ReturnType<typeof leagueStatScorerFor> | undefined
  const positionsUsed: Record<string, string | null> = {}
  const weekPositions = await loadCandidateWeekPositions(candidates, args.seasonYear, args.week)
  const bestBallRowFor = byeDay ? await loadRosterWeekScoreRows(candidates, args.week, args.seasonYear, byeDay) : null
  for (const p of candidates) {
    const row = bestBallRowFor
      ? await bestBallRowFor(p)
      : await prisma.playerWeeklyScore.findUnique({
          where: {
            playerId_week_season_sport: { playerId: p.playerId, week: args.week, season: args.seasonYear, sport: p.sport },
          },
        })
    if (!row) {
      missingPlayerIds.push(p.playerId)
      allFinal = false
      continue
    }
    const position = bestBallPositionOf(args.bestBall, p, weekPositions)
    positionsUsed[p.playerId] = position
    const points = (await (weekScorer ??= leagueStatScorerFor(args.leagueId, args.seasonYear)))(row.stats as Record<string, number>, position)
    inputs.push({ playerId: p.playerId, positions: playerPositions(position), points, playerName: p.playerName ?? null })
    statsOf.set(p.playerId, row.stats as TeamStatTotals)
    scored += 1
    if (!row.isFinalized) allFinal = false
  }

  const lineup = computeOptimalLineup({ players: inputs, slots: args.bestBall.slots })
  // Best ball's "starters" are the lineup the system started; everyone else scored on the bench.
  const started = new Set(lineup.assignments.map((a) => a.playerId))
  return {
    rosterId: args.rosterId,
    starterCount: candidates.length,
    scoredStarterCount: scored,
    points: Math.round(lineup.total * 100) / 100,
    /*
     * 🛑 THE STARTED LINEUP'S CATEGORY TOTALS. Without them a roto chop (lib/guillotine/rotoChop.ts, the MLB Guilly
     * default) ranked every best ball team level, so the tiebreak chose who went: in a simulated season the
     * strongest team was chopped first (2026-12-24).
     */
    statTotals: accumulateTeamTotals(lineup.assignments.map((a) => statsOf.get(a.playerId) ?? {})),
    /*
     * A best ball team's bench is everyone the optimal lineup left out. Without it a best ball Guilly
     * league's `bench_points` tiebreak compared nothing with nothing and fell straight through.
     */
    ...(args.includeBench
      ? { benchPoints: Math.round(inputs.filter((i) => !started.has(i.playerId)).reduce((sum, i) => sum + i.points, 0) * 100) / 100 }
      : {}),
    missingPlayerIds,
    allFinal,
    bestBall: { assignments: lineup.assignments, unfilledSlots: lineup.unfilledSlots, positions: positionsUsed },
    ...(args.collectPlayerPoints
      ? { playerPoints: inputs.map((i) => ({ playerId: i.playerId, points: i.points, isStarter: started.has(i.playerId) })) }
      : {}),
  }
}

/**
 * DAILY BEST BALL (lib/bestball/dailyBestBall.ts): the week's score is the sum over its Eastern days of
 * that day's optimal lineup from the players on the roster THAT day, on that day's stats
 * (`player_daily_scores`, which the stat sync writes for these leagues — playerWeeklyScoreService.ts).
 *
 * WHO CAN COUNT is the weekly best ball roster (`loadBestBallWeekRosterRows`) — the exact set the week
 * finalizer seals — narrowed per day by `daysOnRoster`: a player dropped mid-week stops counting after his
 * drop day (decided by his game's lock). Scoring anyone outside the sealed set would leave a row the
 * finalizer never seals, and the matchup could never go final; so a player added after his first lock of
 * the week counts from next week, exactly as in weekly best ball.
 *
 * Completeness is read from the WEEKLY row, as everywhere else: none -> missing; not sealed -> not final.
 * A weekly row with stats but no per-day rows means the sync has not written his days yet (the same rule
 * as games-count): he is missing until it does, never silently scored 0.
 *
 * Null when the week has no daily date window; the caller then scores the week weekly.
 *
 * 🛑 A SEASON PAST THE CURATED TABLE HAS NO WINDOW UNTIL SOMETHING PRIMES IT. Its opener is derived from
 * the stored schedule by `ensureDailySportSeasonStart`, which records it in-process. The stat sync primes
 * it, but scoring often runs in a different process (a cron, a request), where the synchronous resolver
 * returned null and every daily league silently scored weekly. So this primes it itself, and when there
 * is still no opener it says so (the commissioner panel and the Best Ball tab say it too —
 * lib/bestball/dailyScheduleStatus.ts).
 */
async function scoreRosterBestBallDaily(args: {
  leagueId: string
  rosterId: string
  week: number
  seasonYear: number
  bestBall: BestBallScoringContext
  collectPlayerPoints?: boolean
  includeBench?: boolean
  collectDailyBestBallDetail?: boolean
  rosterAsOf?: Date | null
}): Promise<RosterScoreSummary | null> {
  const sport = String(args.bestBall.sport).toUpperCase()
  let window = resolveDailySportWeekWindow(sport, args.seasonYear, args.week)
  if (!window && !resolveDailySportSeasonStart(sport, args.seasonYear)) {
    await ensureDailySportSeasonStart(sport, args.seasonYear, { db: prisma as never }).catch(() => null)
    window = resolveDailySportWeekWindow(sport, args.seasonYear, args.week)
    if (!resolveDailySportSeasonStart(sport, args.seasonYear)) warnDailyBestBallWaitingForSchedule(sport, args.seasonYear)
  }
  if (!window) return null
  const dailyBbBye = await guillotineByeDayKey({ leagueId: args.leagueId, sport, settings: args.bestBall.settings ?? null, season: args.seasonYear, week: args.week })
  const dailyBbKickoffs = dailyBbBye
    ? await loadWeekKickoffsCached(prisma as unknown as PrismaClient, { sport: args.bestBall.sport, season: args.seasonYear, week: args.week })
        .then((k) => (k ? kickoffsWithoutDay(k, dailyBbBye) : k))
    : undefined
  const players = await loadBestBallWeekRosterRows(prisma, {
    rosterIds: [args.rosterId],
    sport: args.bestBall.sport,
    season: args.seasonYear,
    week: args.week,
    platform: args.bestBall.platform,
    settings: args.bestBall.settings ?? null,
    finalizedAt: args.rosterAsOf,
    ...(dailyBbKickoffs !== undefined ? { kickoffs: dailyBbKickoffs } : {}),
  })
  const weekLineups = await loadWeekLineups(prisma, { redraftRosterIds: [args.rosterId], season: args.seasonYear, week: args.week })
  const candidates = players.filter((p: (typeof players)[number]) => isBestBallCandidateSlot(weekSlotType(p, weekLineups)))
  const days = daysInWindow(window).filter((d) => !dailyBbBye || dayKey(d) !== dailyBbBye)
  const lockStarts = await loadDailyLockStarts(prisma, { sport, season: args.seasonYear, week: args.week })
  const playerIds = candidates.map((p: (typeof candidates)[number]) => p.playerId)
  const dailyStatsBySport = new Map<string, PlayerDailyStats>()
  for (const playerSport of new Set(candidates.map((p: (typeof candidates)[number]) => p.sport))) {
    dailyStatsBySport.set(playerSport, await loadPlayerDailyStats(prisma, { playerIds, sport: playerSport, season: args.seasonYear, window }))
  }

  let scored = 0
  let allFinal = true
  const missingPlayerIds: string[] = []
  const inputs: DailyBestBallCandidate[] = []
  let dayScorer: ReturnType<typeof leagueStatScorerFor> | undefined
  const positionsUsed: Record<string, string | null> = {}
  const sportOf = new Map<string, string>()
  const statsOnDay = new Map<string, TeamStatTotals>()
  const weekPositions = await loadCandidateWeekPositions(candidates, args.seasonYear, args.week)
  for (const p of candidates) {
    const row = await prisma.playerWeeklyScore.findUnique({
      where: { playerId_week_season_sport: { playerId: p.playerId, week: args.week, season: args.seasonYear, sport: p.sport } },
    })
    const byDay = dailyStatsBySport.get(p.sport)?.get(p.playerId)
    const weeklyHasStats = Object.values((row?.stats ?? {}) as Record<string, unknown>).some((v) => typeof v === 'number' && v !== 0)
    if (!row || (!byDay?.size && weeklyHasStats)) {
      missingPlayerIds.push(p.playerId)
      allFinal = false
      continue
    }
    scored += 1
    if (!row.isFinalized) allFinal = false
    // A drafted or kept row is held from before the season, whatever its `addedAt` says.
    const rosterRow = heldFromSeasonStart(p) ? { addedAt: null, droppedAt: p.droppedAt } : p
    const onRosterDays = new Set(daysOnRoster(rosterRow, days, lockStartOnFor(lockStarts, p)).map((d) => dayKey(d)))
    const position = bestBallPositionOf(args.bestBall, p, weekPositions)
    positionsUsed[p.playerId] = position
    const pointsByDay = new Map<string, number>()
    for (const key of onRosterDays) {
      const line = byDay?.get(key)
      if (!line) continue
      pointsByDay.set(key, (await (dayScorer ??= leagueStatScorerFor(args.leagueId, args.seasonYear)))(line.stats, position))
      statsOnDay.set(`${p.playerId}:${key}`, line.stats as TeamStatTotals)
    }
    inputs.push({ playerId: p.playerId, positions: playerPositions(position), playerName: p.playerName ?? null, onRosterDays, pointsByDay })
    sportOf.set(p.playerId, p.sport)
  }

  const dayKeys = days.map((d) => dayKey(d))
  const result = computeDailyBestBall({ candidates: inputs, slots: args.bestBall.slots, days: dayKeys })
  const counted = new Set(result.counted.map((c) => c.playerId))
  return {
    rosterId: args.rosterId,
    starterCount: candidates.length,
    scoredStarterCount: scored,
    points: result.total,
    // The counted lineups' category totals, day by day (see the weekly path above).
    statTotals: accumulateTeamTotals(result.days.flatMap((d) => d.assignments.map((a) => statsOnDay.get(`${a.playerId}:${d.day}`) ?? {}))),
    ...(args.includeBench ? { benchPoints: result.benchPoints } : {}),
    missingPlayerIds,
    allFinal,
    bestBall: { assignments: [], unfilledSlots: [], period: 'daily', days: result.days, counted: result.counted, positions: positionsUsed },
    ...(args.collectPlayerPoints
      ? { playerPoints: [...result.pointsByPlayer].map(([playerId, points]) => ({ playerId, points, isStarter: counted.has(playerId) })) }
      : {}),
    ...(args.collectDailyBestBallDetail
      ? {
          dailyBestBall: {
            days: dayKeys,
            players: inputs.map((i) => ({
              playerId: i.playerId,
              sport: sportOf.get(i.playerId) ?? sport,
              position: positionsUsed[i.playerId] ?? null,
              onRosterDays: [...i.onRosterDays].sort(),
              pointsByDay: Object.fromEntries(i.pointsByDay),
            })),
          },
        }
      : {}),
  }
}

async function loadBestBallContext(leagueId: string): Promise<BestBallScoringContext | null> {
  const league = await prisma.league.findFirst({
    where: { id: leagueId },
    select: { sport: true, settings: true, bestBallMode: true, leagueVariant: true, leagueType: true, guillotineMode: true, platform: true },
  })
  if (!league || !leagueIsBestBall(league)) return null
  const sport = String(league.sport ?? 'NFL')
  // A weekly league gets exactly the context it always did; only a daily league carries the flag.
  const daily = resolveBestBallScoringPeriod({ sport, settings: league.settings }) === 'daily'
  return { sport, slots: buildBestBallSlots(sport, league.settings), platform: league.platform ?? null, settings: league.settings ?? null, asOfWeek: true, ...(daily ? { daily: true } : {}) }
}

/**
 * A stored result's best ball rules (lib/bestball/resultRuleStamp.ts). Once the result has been sealed
 * under a stamp, its rescore seats the STORED slots, never the league's current ones: a commissioner who
 * changes the roster seats mid-season must not silently rescore weeks that are already closed. A result
 * with no stamp (or a legacy one) scores on the current slots, exactly as before.
 */
function withStoredBestBallRules(
  bestBall: BestBallScoringContext | null,
  lineupSnapshots: unknown,
): { bestBall: BestBallScoringContext | null; stored: BestBallRuleStamp | null } {
  if (!bestBall) return { bestBall, stored: null }
  const stored = readBestBallRuleStamp(lineupSnapshots)
  const frozen = frozenBestBallSlots(stored)
  const frozenPositions = frozenBestBallPositions(stored)
  return {
    bestBall: {
      ...bestBall,
      ...(frozen ? { slots: frozen } : {}),
      ...(frozenPositions ? { frozenPositions } : {}),
    },
    stored,
  }
}

/**
 * One roster's score for one week, by the same rules a matchup uses (devy engine, best ball, or
 * starter slots). For formats scored outside a head-to-head matchup — a guillotine week is every
 * surviving team against the chop line, not against an opponent.
 */
export async function scoreRosterForWeek(args: {
  leagueId: string
  rosterId: string
  week: number
  seasonYear: number
  /** Also score the bench into `benchPoints` (the guillotine tiebreak). Off by default: extra reads. */
  includeBench?: boolean
  /** Also return `playerPoints` (scripts/backfill-native-player-weekly-scores.ts). */
  collectPlayerPoints?: boolean
  /** Also return `dailyBestBall` for a daily best ball week (the Guilly stat-correction baseline). */
  collectDailyBestBallDetail?: boolean
  /** A week already final: score the roster it was finalized with when no schedule can say (`weekRosterAsOf`). */
  rosterAsOf?: Date | null
}): Promise<RosterScoreSummary> {
  const useDevyEngine = await leagueUsesDevyEngine(args.leagueId)
  const bestBall = useDevyEngine ? null : await loadBestBallContext(args.leagueId)
  const result = await scoreRosterStarters({ ...args, useDevyEngine, bestBall })
  const league = await prisma.league.findFirst({ where: { id: args.leagueId }, select: { platform: true, sport: true, leagueVariant: true, leagueType: true, settings: true } })
  const sportOfCampus = league && isNativePlatform(league.platform) ? campusSport(league) : null
  if (!league || !sportOfCampus) return result
  const settings = settingsForScoringWeek(league.settings as Record<string, any> | null, args.seasonYear, args.week)
  const mode = settings?.scoring_mode ?? settings?.scoringSettings?.scoringMode ?? 'points'
  if (sportOfCampus === 'football') {
    // NFL C2C: the campus starters count here exactly as in a regular-season matchup (updateMatchupScores), so a
    // playoff round no longer drops the college lineup (2026-11-24 audit). Same gate: points, no best ball, no devy engine.
    if (mode !== 'points' || bestBall || useDevyEngine) return result
    const footballCampus = await loadCampusPoints(league, { leagueId: args.leagueId, season: args.seasonYear, week: args.week, homeRosterId: args.rosterId, awayRosterId: args.rosterId })
    if (!footballCampus) return result
    return { ...result, points: totalCampusScore(result.points, footballCampus.home.points, footballCampus.proWeight) }
  }
  if (mode !== 'points' || bestBall || useDevyEngine) throw new Error('NBA Campus to Canton currently requires points scoring and a manually selected lineup.')
  const campus = await loadBasketballCampusPoints(league, { leagueId: args.leagueId, season: args.seasonYear, week: args.week, homeRosterId: args.rosterId, awayRosterId: args.rosterId })
  if (!campus) return result
  return { ...result, points: Math.round((result.points + campus.home.points) * 100) / 100, missingPlayerIds: [...new Set([...result.missingPlayerIds, ...campus.home.missingPlayerIds])], allFinal: result.allFinal && campus.home.allFinal && campus.home.missingPlayerIds.length === 0 }
}

/**
 * C2C (Campus to Canton): each team's campus starters score on top of its pro lineup — one total
 * (lib/c2c/campusScoring.ts). Native C2C leagues: NFL from college football weeks, NBA from the college
 * basketball games inside the week's dates. Null when no one starts a college player, so a league
 * without a campus lineup scores exactly as before. Imported lazily: the campus scorer uses this
 * module's stat scorer.
 */
async function loadCampusPoints(
  league: { platform?: string | null; sport?: string | null; leagueVariant?: string | null; leagueType?: string | null } | null,
  args: { season: number; week: number; homeRosterId: string; awayRosterId: string; leagueId: string },
) {
  if (!league || !isNativePlatform(league.platform) || campusSport(league) !== 'football') return null
  // "separate" standings: the college lineup plays its own matchups (lib/c2c/campusSeason), so the pro
  // score is the pro lineup alone. Only a league that chose it; a league with no config stays combined.
  const { getC2CConfig } = await import('@/lib/merged-devy-c2c/C2CLeagueConfig')
  const config = await getC2CConfig(args.leagueId).catch(() => null)
  if (config?.standingsModel === 'separate') return null
  const proWeight = config?.standingsModel === 'hybrid' ? Math.max(0, Math.min(100, config.hybridProWeight ?? 60)) : null
  const { campusPointsForMatchup } = await import('@/lib/c2c/campusScoring')
  const points = await campusPointsForMatchup(prisma as never, { season: args.season, nflWeek: args.week, homeRosterId: args.homeRosterId, awayRosterId: args.awayRosterId })
  if (points) return { ...points, proWeight }
  if (proWeight === null) return null
  const empty = { points: 0, players: [] }
  return { cfbWeeks: [], home: empty, away: empty, proWeight }
}

export function totalCampusScore(pro: number, college: number, proWeight: number | null): number {
  const total = proWeight === null ? pro + college : (pro * proWeight + college * (100 - proWeight)) / 100
  return Math.round(total * 100) / 100
}

function matchCampusWeight(scoring: unknown, previousStatus: string | null | undefined, current: number | null): number | null {
  const stored = (scoring as { redraftScoring?: { campusProWeight?: unknown } } | null)?.redraftScoring?.campusProWeight
  if (stored === null || (typeof stored === 'number' && Number.isFinite(stored))) return stored
  // Existing sealed football matchups used unweighted totals. Continue to use
  // that formula if an official correction triggers a re-score.
  return previousStatus === 'final' ? null : current
}

async function loadBasketballCampusPoints(
  league: { platform?: string | null; sport?: string | null; leagueVariant?: string | null } | null,
  args: { leagueId: string; season: number; week: number; homeRosterId: string; awayRosterId: string },
) {
  if (!league || !isNativePlatform(league.platform) || campusSport(league) !== 'basketball') return null
  const { getC2CConfig } = await import('@/lib/merged-devy-c2c/C2CLeagueConfig')
  const config = await getC2CConfig(args.leagueId)
  if (config?.standingsModel === 'separate') return null
  if (!config || config.collegeScoringSystem !== 'points' || config.bestBallCollege || config.standingsModel !== 'unified') throw new Error('NBA Campus to Canton scoring requires standard college points and a manual college lineup.')
  const scorer = buildLeagueStatScorer({ sport: 'NCAAB', settings: null })
  if (!scorer) throw new Error('College basketball scoring rules are unavailable.')
  const { nbaCampusPointsForMatchup } = await import('@/lib/c2c/nbaCampusMatchupScoring')
  return nbaCampusPointsForMatchup(prisma, { ...args, now: new Date(), scorer })
}

export async function updateMatchupScores(matchupId: string): Promise<MatchupScoreUpdateSummary | null> {
  const m = await prisma.redraftMatchup.findFirst({
    where: { id: matchupId },
    include: {
      homeRoster: { include: { players: true } },
      awayRoster: { include: { players: true } },
      league: { select: { leagueVariant: true } },
    },
  })
  if (!m || !m.homeRoster || m.league?.leagueVariant === 'season_tournament') return null
  if (!m.awayRosterId) {
    await updateByeRowScore(m)
    return null
  }

  const leagueId = m.leagueId
  const week = m.week
  const homeRosterId = m.homeRosterId
  const awayRosterId = m.awayRosterId
  const seasonRowId = m.seasonId

  if (await leagueUsesC2CEngine(leagueId)) {
    await updateC2CMatchupScores(matchupId)
    return null
  }

  const season = await prisma.redraftSeason.findFirst({ where: { id: seasonRowId } })
  if (!season) return null
  const seasonYear = season.season

  const scoringLeague = await prisma.league.findFirst({ where: { id: leagueId }, select: { settings: true, platform: true, sport: true, leagueVariant: true, leagueType: true } })
  // A game the commissioner closed by hand (lib/score-adjustments/manualFinal.ts) is left exactly as it
  // stands: its status and its score. Without this the status below would go back to 'active'.
  if (isManuallyFinal(readManualFinals(scoringLeague?.settings), matchupId)) {
    return { matchupId, week, homeScore: m.homeScore, awayScore: m.awayScore, isComplete: true, missingPlayerIds: [] }
  }
  // The scoring type in force for THIS week: a mid-season switch never re-scores a week played before it.
  const scoringSettings = settingsForScoringWeek(scoringLeague?.settings as Record<string, any> | null, seasonYear, week)
  const scoringMode = scoringSettings?.scoring_mode ?? scoringSettings?.scoringSettings?.scoringMode ?? 'points'
  const categoryId = scoringSettings?.category_preset_id ?? scoringSettings?.scoringSettings?.categoryPresetId
  const categories = scoringMode === 'h2h_category' || scoringMode === 'roto' ? resolveLeagueCategories(scoringSettings, categoryId) : null
  if (scoringMode !== 'points' && !categories) throw new Error('Category scoring requires a supported native category preset.')
  const useDevyEngine = await leagueUsesDevyEngine(leagueId)
  const { bestBall, stored: storedBestBallRules } = withStoredBestBallRules(
    useDevyEngine ? null : await loadBestBallContext(leagueId),
    m.lineupSnapshots,
  )
  const { isBasketballC2CLeague } = await import('@/lib/c2c/campusLineup')
  if (scoringLeague && isNativePlatform(scoringLeague.platform) && isBasketballC2CLeague(scoringLeague) && (scoringMode !== 'points' || bestBall || useDevyEngine)) throw new Error('NBA Campus to Canton currently requires points scoring and a manually selected lineup.')

  // Per-player points are kept only for a points league we host (see `persistNativePlayerPoints`).
  const collectPlayerPoints = scoringMode === 'points' && runsOnAllFantasy(scoringLeague)
  // A re-score of a week already final keeps the roster it was finalized with (see `loadWeekRosterRows`).
  const rosterAsOf = weekRosterAsOf(m)
  // `playerPoints` is split off here so it never lands in `lineupSnapshots` below.
  const { playerPoints: homePlayerPoints, ...home } = await scoreRosterStarters({
    leagueId,
    rosterId: homeRosterId,
    week,
    seasonYear,
    useDevyEngine,
    bestBall,
    collectPlayerPoints,
    preLeague: isPreLeagueMatchup(m),
    rosterAsOf,
  })
  const { playerPoints: awayPlayerPoints, ...away } = await scoreRosterStarters({
    leagueId,
    rosterId: awayRosterId,
    week,
    seasonYear,
    useDevyEngine,
    bestBall,
    collectPlayerPoints,
    preLeague: isPreLeagueMatchup(m),
    rosterAsOf,
  })
  const categoryMatchup = categories ? resolveCategoryMatchup(home.statTotals ?? {}, away.statTotals ?? {}, categories) : null
  if (categoryMatchup) {
    if (bestBall || useDevyEngine) throw new Error('Category scoring is not supported for this concept.')
    home.points = categoryMatchup.aWins
    away.points = categoryMatchup.bWins
  }
  // Commissioner score adjustments (lib/score-adjustments): points leagues only, added on top of the
  // computed score on every rescore so a stat sync can never erase one.
  const adjustments = scoringMode === 'points' ? readScoreAdjustments(scoringSettings) : []
  const commissionerAdjustment = adjustments.length
    ? { home: adjustmentFor(adjustments, matchupId, homeRosterId), away: adjustmentFor(adjustments, matchupId, awayRosterId) }
    : null
  if (commissionerAdjustment) {
    home.points = adjustedScore(home.points, adjustments, matchupId, homeRosterId)
    away.points = adjustedScore(away.points, adjustments, matchupId, awayRosterId)
  }
  const campus =
    scoringMode === 'points' && !bestBall && !useDevyEngine
      ? await loadCampusPoints(scoringLeague, { leagueId, season: seasonYear, week, homeRosterId, awayRosterId })
      : null
  const basketballCampus = scoringMode === 'points' && !bestBall && !useDevyEngine
    ? await loadBasketballCampusPoints(scoringLeague, { leagueId, season: seasonYear, week, homeRosterId, awayRosterId })
    : null
  const campusProWeight = matchCampusWeight(m.lineupSnapshots, m.status, campus?.proWeight ?? null)
  if (campus || basketballCampus) {
    const points = campus ?? basketballCampus!
    home.points = totalCampusScore(home.points, points.home.points, campusProWeight)
    away.points = totalCampusScore(away.points, points.away.points, campusProWeight)
  }
  const zombieBaseScores = { home: home.points, away: away.points }
  let zombieItems: import('@/lib/zombie/beta2025Items').ItemScoreReceipt | null = null
  const zombieScoring = scoringMode === 'points' && isNativePlatform(scoringLeague?.platform) && scoringLeague && isZombieLeagueLike(scoringLeague)
  const missingPlayerIds = [...home.missingPlayerIds, ...away.missingPlayerIds, ...(basketballCampus?.home.missingPlayerIds ?? []), ...(basketballCampus?.away.missingPlayerIds ?? [])]
  const isComplete =
    missingPlayerIds.length === 0 &&
    home.starterCount > 0 &&
    away.starterCount > 0 &&
    home.scoredStarterCount === home.starterCount &&
    away.scoredStarterCount === away.starterCount

  // Existing, authoritative finalization decision — driven entirely by the existing stat inputs' own
  // per-player finalized flags. Certified game data NEVER supplies fantasy points and NEVER finalizes on its own.
  const existingFinal = isComplete && home.allFinal && away.allFinal && (basketballCampus?.home.allFinal ?? true) && (basketballCampus?.away.allFinal ?? true)

  // Gated (off by default), STRICTER-ONLY certified finality guard: if the existing engine would finalize but
  // TRUSTWORTHY certified game evidence says not every game is final, withhold finalization (keep 'active') so a
  // premature final can't lock in. It can only DELAY finalization, never cause it, never change scores. Fails
  // open (unavailable/stale certified data → existing decision unchanged). Corrections still re-run this fn and
  // re-finalize once conditions hold. Evidence emitted (console.info), not persisted (no migration).
  let isFinal = existingFinal
  if (existingFinal && isSportsDataEnabled('scoring') && String(season.sport ?? 'NFL').toUpperCase() === 'NFL') {
    try {
      const finality = await new CertifiedScoringIntegrationService().evaluateScoringFinalityEvidence({ season: String(seasonYear), week: String(week) })
      if (finality.trustworthy && !finality.certifiedAllGamesFinal) {
        isFinal = false
        console.info('[scoring][sports-data] finalization withheld by certified evidence', { matchupId, week, unresolvedGames: finality.unresolvedGames, snapshot: finality.snapshotVersion, reason: finality.reason })
      }
    } catch {
      isFinal = existingFinal // fail open — existing authority final
    }
  }

  const persistScores = async (db: Pick<typeof prisma, 'redraftMatchup'>) => {
    let previousSnapshots = m.lineupSnapshots
    home.points = zombieBaseScores.home
    away.points = zombieBaseScores.away
    if (zombieScoring) {
      const liveMatchup = await db.redraftMatchup.findUniqueOrThrow({ where: { id: matchupId }, select: { lineupSnapshots: true, homeRosterId: true, awayRosterId: true } })
      if (liveMatchup.homeRosterId !== homeRosterId || liveMatchup.awayRosterId !== awayRosterId) {
        throw new Error('ZOMBIE_MATCHUP_CHANGED_RETRY')
      }
      previousSnapshots = liveMatchup.lineupSnapshots
      zombieItems = await (await import('@/lib/zombie/beta2025ItemService')).loadBetaItemScoreReceipt({ leagueId, week, season: seasonYear, homeRosterId, awayRosterId, previousSnapshots }, db as never)
      if (zombieItems) {
        home.points = Math.round((home.points + zombieItems.home.bonus) * 100) / 100
        away.points = Math.round((away.points + zombieItems.away.bonus) * 100) / 100
      }
    }
    await db.redraftMatchup.update({
      where: { id: matchupId },
      data: {
        homeScore: scoringMode === 'roto' ? 0 : home.points,
        awayScore: scoringMode === 'roto' ? 0 : away.points,
        status: isFinal ? 'final' : 'active',
        lineupSnapshots: {
          ...(previousSnapshots && typeof previousSnapshots === 'object' && !Array.isArray(previousSnapshots) ? previousSnapshots : {}),
          ...(zombieItems ? { zombieItems: { ...zombieItems, homeBaseScore: zombieBaseScores.home, awayBaseScore: zombieBaseScores.away } } : {}),
          ...(categoryMatchup ? { categoryMatchup: JSON.parse(JSON.stringify(categoryMatchup)), categoryRecordMode: scoringMode === 'roto' ? 'roto' : scoringSettings?.category_record_mode ?? scoringSettings?.scoringSettings?.categoryRecordMode ?? 'most' } : {}),
          redraftScoring: {
            scoredAt: new Date().toISOString(),
            // The first time this week went final: the instant its roster is fixed at for a later re-score.
            ...(isFinal ? { finalizedAt: (rosterAsOf ?? new Date()).toISOString() } : {}),
            isComplete,
            ...(bestBall
              ? {
                  bestBallRules: nextBestBallRuleStamp({
                    previous: storedBestBallRules,
                    previousStatus: m.status,
                    slotsUsed: bestBall.slots,
                    scoringFingerprint: scoringLeague ? scoringRulesFingerprint(scoringLeague) : null,
                    isFinal,
                    now: new Date(),
                    positionsUsed: { ...home.bestBall?.positions, ...away.bestBall?.positions },
                  }),
                }
              : {}),
            ...(commissionerAdjustment ? { commissionerAdjustment } : {}),
            ...(campus ? { campus: { cfbWeeks: campus.cfbWeeks, home: campus.home, away: campus.away }, campusProWeight } : {}),
            ...(basketballCampus ? { campus: basketballCampus } : {}),
            home,
            away,
            missingPlayerIds,
          },
        },
      },
    })

  }
  if (zombieScoring) {
    const { itemTransaction, lockItemLeague } = await import('@/lib/zombie/beta2025ItemService')
    await itemTransaction(async tx => { await lockItemLeague(tx, leagueId); await persistScores(tx) })
  } else await persistScores(prisma)

  // G15.2b/G15.3 — best-effort, never throws.
  //  • matchup.finalized: once per matchup (deterministic key), on final result.
  //  • matchup.updated: only when the score actually CHANGED (compared to the prior
  //    persisted score) so high-frequency no-op recalcs don't flood the log. Safe to
  //    wire now that the G15.3 relay drains the outbox.
  //  • score.updated (per-player) stays DEFERRED — per-player-per-sync volume would grow
  //    the permanent domain_events log unbounded; needs coalescing/retention (G15.4+).
  if (scoringMode === 'roto') return {matchupId,week,homeScore:0,awayScore:0,isComplete,missingPlayerIds}
  const scoreChanged = home.points !== m.homeScore || away.points !== m.awayScore
  // Written when the week closes, when a score moved, and when a final week is reopened by a correction
  // (so its rows drop back to not-final) — never on the many no-op recalcs of a live sync.
  if (collectPlayerPoints && (isFinal || scoreChanged || m.status === 'final')) {
    await persistNativePlayerPoints({
      leagueId,
      seasonYear,
      week,
      isFinalized: isFinal,
      rosters: [
        { redraftRosterId: homeRosterId, players: homePlayerPoints },
        { redraftRosterId: awayRosterId, players: awayPlayerPoints },
      ],
    })
  }
  if (isFinal) {
    const winnerRosterId =
      home.points > away.points ? homeRosterId : away.points > home.points ? awayRosterId : null
    await getPlatformEvents().emit(EVENT.MATCHUP_FINALIZED, {
      leagueId,
      seasonId: seasonRowId,
      sport: season.sport ?? null,
      leagueConcept: 'redraft',
      actor: { type: 'system' },
      source: 'engine:scoring',
      period: { kind: 'week', index: week },
      idempotencyKey: `matchup.finalized:${matchupId}`,
      subjects: [{ kind: 'matchup', id: matchupId }],
      payload: { matchupId, homeScore: home.points, awayScore: away.points, winnerRosterId: winnerRosterId ?? undefined },
    })
  } else if (scoreChanged) {
    await getPlatformEvents().emit(EVENT.MATCHUP_UPDATED, {
      leagueId,
      seasonId: seasonRowId,
      sport: season.sport ?? null,
      leagueConcept: 'redraft',
      actor: { type: 'system' },
      source: 'engine:scoring',
      period: { kind: 'week', index: week },
      subjects: [{ kind: 'matchup', id: matchupId }],
      payload: { matchupId },
    })
  }

  return {
    matchupId,
    week,
    homeScore: home.points,
    awayScore: away.points,
    isComplete,
    missingPlayerIds,
  }
}

/**
 * Store a native matchup's per-player points (`nativePlayerWeeklyScores.ts`). Best-effort, like the
 * events beside it: the matchup score is already written, and a failed side table must not fail it.
 * A roster with no `players` (the devy engine) is left untouched rather than cleared.
 */
async function persistNativePlayerPoints(args: {
  leagueId: string
  seasonYear: number
  week: number
  isFinalized: boolean
  rosters: { redraftRosterId: string; players: NativePlayerPoints[] | undefined }[]
}): Promise<void> {
  for (const r of args.rosters) {
    if (!r.players) continue
    try {
      await writeNativePlayerWeeklyScores(prisma, {
        leagueId: args.leagueId,
        seasonYear: args.seasonYear,
        week: args.week,
        redraftRosterId: r.redraftRosterId,
        players: r.players,
        isFinalized: args.isFinalized,
      })
    } catch (error) {
      console.error('[scoring] native player weekly scores not written', {
        leagueId: args.leagueId,
        week: args.week,
        rosterId: r.redraftRosterId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
}

/**
 * Score the team on a bye, when its week still counts for something: league median, or the extra
 * matchup an odd-team league can play instead of the bye.
 *
 * 🛑 AN ODD-TEAM LEAGUE'S BYE TEAM LOST ITS MEDIAN GAME EVERY WEEK. A bye row has no opponent, so
 * scoring returned before writing it; `computeWeeklyMedianResults` then saw no completed score for the
 * bye team and sat it out of the median — exactly the result league median exists to give it. A bye row
 * is now scored on the home side alone, but only in a points league with league median or the extra
 * matchup on, or a King of the Hill league (lib/king-of-the-hill): anywhere else nothing reads the
 * number, and the rows stay as every other reader expects.
 *
 * Returns nothing to the week's summary: a bye is not a matchup, and the counters callers read
 * (`updated`, `incomplete`) keep meaning head-to-head games.
 */
async function updateByeRowScore(row: {
  id: string
  leagueId: string
  seasonId: string
  week: number
  homeRosterId: string
  lineupSnapshots: unknown
  status?: string | null
}): Promise<void> {
  let m = row
  const [league, season] = await Promise.all([
    prisma.league.findFirst({ where: { id: m.leagueId }, select: { settings: true, medianGame: true, platform: true, sport: true, leagueVariant: true, leagueType: true } }),
    prisma.redraftSeason.findFirst({ where: { id: m.seasonId }, select: { season: true, medianGame: true } }),
  ])
  if (!league || !season) return
  // The extra matchup (lib/redraft/oddTeamExtraMatchupRules.ts) is decided on this score too. Its pick is
  // fixed when the week opens; this is the fallback for a week no advance opened (week 1).
  let extraMatchup = readExtraMatchupRecord(m.lineupSnapshots) != null
  if (!extraMatchup && readExtraMatchupSettings(league.settings).enabled) {
    const assigned = await assignExtraMatchupForWeek({ seasonId: m.seasonId, week: m.week }).catch(() => null)
    if (assigned && assigned.status !== 'skipped') {
      extraMatchup = true
      m = { ...m, lineupSnapshots: { ...(m.lineupSnapshots && typeof m.lineupSnapshots === 'object' && !Array.isArray(m.lineupSnapshots) ? m.lineupSnapshots : {}), extraMatchup: assigned.record } }
    }
  }
  // A King of the Hill league reads the bye team's score too: it can take the crown as the week's top
  // scorer, and a King on a bye still has to outscore the league when that is the rule.
  if (!(league.medianGame ?? season.medianGame) && !extraMatchup && !isKingOfTheHillLeague(league)) return
  const scoringSettings = settingsForScoringWeek(league.settings as Record<string, any> | null, season.season, m.week)
  const scoringMode = scoringSettings?.scoring_mode ?? scoringSettings?.scoringSettings?.scoringMode ?? 'points'
  const { isBasketballC2CLeague } = await import('@/lib/c2c/campusLineup')
  if (isNativePlatform(league.platform) && isBasketballC2CLeague(league) && scoringMode !== 'points') throw new Error('NBA Campus to Canton currently requires points scoring and a manually selected lineup.')
  if (scoringMode !== 'points') return
  if (await leagueUsesC2CEngine(m.leagueId)) return

  const useDevyEngine = await leagueUsesDevyEngine(m.leagueId)
  const { bestBall, stored: storedBestBallRules } = withStoredBestBallRules(
    useDevyEngine ? null : await loadBestBallContext(m.leagueId),
    m.lineupSnapshots,
  )
  if (isNativePlatform(league.platform) && isBasketballC2CLeague(league) && (bestBall || useDevyEngine)) throw new Error('NBA Campus to Canton currently requires points scoring and a manually selected lineup.')
  // A King of the Hill trade grade reads every team's finished weeks player by player, the bye team's too
  // (lib/king-of-the-hill/tradeRiskLoader.ts). `playerPoints` is split off so it never lands in `lineupSnapshots`.
  // A re-score of a week already final keeps the roster it was finalized with, as a matchup's does.
  const rosterAsOf = weekRosterAsOf(m)
  const { playerPoints, ...home } = await scoreRosterStarters({
    leagueId: m.leagueId,
    rosterId: m.homeRosterId,
    week: m.week,
    seasonYear: season.season,
    useDevyEngine,
    bestBall,
    collectPlayerPoints: isKingOfTheHillLeague(league) && isNativePlatform(league.platform),
    rosterAsOf,
  })
  const adjustments = readScoreAdjustments(scoringSettings)
  if (adjustments.length) home.points = adjustedScore(home.points, adjustments, m.id, m.homeRosterId)
  // A C2C bye team's campus starters count toward its median / extra-game score too.
  const campus = !bestBall && !useDevyEngine
    ? await loadCampusPoints(league, { leagueId: m.leagueId, season: season.season, week: m.week, homeRosterId: m.homeRosterId, awayRosterId: m.homeRosterId })
    : null
  const basketballCampus = !bestBall && !useDevyEngine
    ? await loadBasketballCampusPoints(league, { leagueId: m.leagueId, season: season.season, week: m.week, homeRosterId: m.homeRosterId, awayRosterId: m.homeRosterId })
    : null
  const campusProWeight = matchCampusWeight(m.lineupSnapshots, m.status, campus?.proWeight ?? null)
  if (campus || basketballCampus) home.points = totalCampusScore(home.points, (campus ?? basketballCampus!).home.points, campusProWeight)
  const missingPlayerIds = [...home.missingPlayerIds, ...(basketballCampus?.home.missingPlayerIds ?? [])]
  const isComplete =
    missingPlayerIds.length === 0 && home.starterCount > 0 && home.scoredStarterCount === home.starterCount
  const isFinal = isComplete && home.allFinal && (basketballCampus?.home.allFinal ?? true)
  await prisma.redraftMatchup.update({
    where: { id: m.id },
    data: {
      homeScore: home.points,
      status: isFinal ? 'final' : 'active',
      lineupSnapshots: {
        ...(m.lineupSnapshots && typeof m.lineupSnapshots === 'object' && !Array.isArray(m.lineupSnapshots) ? m.lineupSnapshots : {}),
        redraftScoring: {
          scoredAt: new Date().toISOString(),
          ...(isFinal ? { finalizedAt: (rosterAsOf ?? new Date()).toISOString() } : {}),
          isComplete,
          bye: true,
          ...(campus ? { campusProWeight } : {}),
          ...(bestBall
            ? {
                bestBallRules: nextBestBallRuleStamp({
                  previous: storedBestBallRules,
                  previousStatus: m.status,
                  slotsUsed: bestBall.slots,
                  scoringFingerprint: scoringRulesFingerprint(league),
                  isFinal,
                  now: new Date(),
                  positionsUsed: { ...home.bestBall?.positions },
                }),
              }
            : {}),
          home,
          missingPlayerIds,
          ...(campus ? { campus: { cfbWeeks: campus.cfbWeeks, home: campus.home } } : {}),
          ...(basketballCampus ? { campus: { home: basketballCampus.home } } : {}),
        },
      },
    },
  })
  // Once the week closes, and again when a closed week is corrected.
  if (isFinal || m.status === 'final') {
    await persistNativePlayerPoints({
      leagueId: m.leagueId, seasonYear: season.season, week: m.week, isFinalized: isFinal,
      rosters: [{ redraftRosterId: m.homeRosterId, players: playerPoints }],
    })
  }
}

export async function recalculateMatchupsForSeasonWeek(
  seasonId: string,
  week: number,
): Promise<{ updated: number; incomplete: number; summaries: MatchupScoreUpdateSummary[] }> {
  const season = await prisma.redraftSeason.findUnique({where:{id:seasonId},include:{league:{select:{settings:true,platform:true,sport:true,leagueVariant:true}}}})
  const settings = settingsForScoringWeek(season?.league.settings as Record<string,any> | null, season?.season, week)
  if (settings?.scoring_mode === 'roto' && season) {
    const { isBasketballC2CLeague } = await import('@/lib/c2c/campusLineup')
    if (isNativePlatform(season.league.platform) && isBasketballC2CLeague(season.league)) throw new Error('NBA Campus to Canton currently requires points scoring and a manually selected lineup.')
    const categories=resolveLeagueCategories(settings, settings.category_preset_id)
    if(!categories) throw new Error('Rotisserie category preset is missing.')
    const rosters=await prisma.roster.findMany({where:{leagueId:season.leagueId,redraftRosterId:{not:null}},select:{id:true,redraftRosterId:true}})
    let incomplete=0
    for(const roster of rosters) {
      const result=await scoreRosterStarters({leagueId:season.leagueId,rosterId:roster.redraftRosterId!,week,seasonYear:season.season,useDevyEngine:false})
      const complete=!result.missingPlayerIds.length && result.starterCount>0 && result.allFinal
      if(!complete) incomplete++
      const data={totalPoints:0,opponentRosterId:null,winLoss:null,status:complete?'final':'active',categoryBreakdown:{teamStats:result.statTotals??{}}}
      await prisma.teamWeekResult.upsert({where:{leagueId_season_week_rosterId:{leagueId:season.leagueId,season:season.season,week,rosterId:roster.id}},create:{leagueId:season.leagueId,season:season.season,week,rosterId:roster.id,...data},update:data})
    }
    await prisma.redraftMatchup.updateMany({where:{seasonId,week},data:{homeScore:0,awayScore:0,status:incomplete?'active':'final'}})
    const {updateStandings}=await import('./standingsEngine')
    await updateStandings(seasonId,week)
    return {updated:rosters.length,incomplete,summaries:[]}
  }
  const matchups = await prisma.redraftMatchup.findMany({
    where: { seasonId, week },
    select: { id: true },
  })
  const summaries: MatchupScoreUpdateSummary[] = []
  let incomplete = 0
  for (const matchup of matchups) {
    const summary = await updateMatchupScores(matchup.id)
    if (!summary) continue
    summaries.push(summary)
    if (!summary.isComplete) incomplete += 1
  }
  return { updated: summaries.length, incomplete, summaries }
}

// Lineup locking now lives in `lib/redraft/lineupLock.ts`, derived from the real
// game schedule at request time (no flag-flipping job needed). The former
// `lockPlayersAtGameStart` no-op stub was removed when G1 was implemented.
