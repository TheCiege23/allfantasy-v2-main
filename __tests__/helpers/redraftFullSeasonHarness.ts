/**
 * A full redraft season, draft to renewal, driven through the REAL engines on the in-memory Prisma
 * (`./inMemoryPrisma`). Shared by the NFL, MLB, NBA, NHL, soccer, NCAAF and NCAAB full-season suites.
 *
 * 🛑 THE TEST FILE MUST `vi.mock('@/lib/prisma', () => ({ prisma: inMemoryPrisma.client }))`. Every
 * engine below writes through `@/lib/prisma`; without the mock they would reach whatever database the
 * environment names (the vitest guard pins that to 127.0.0.1:1, so they would fail, not write).
 *
 * Engines exercised, none reimplemented:
 *   - creation defaults: `buildRedraftSettingsSnapshot` / `buildDailyRedraftSettingsSnapshot`,
 *     `getDefaultLeagueSettings`, `redraftPlayoffShapeFor` + `applyPlayoffShapeToSettings`,
 *     `defaultMedianGameFor`;
 *   - draft order: `getDraftOrderEntry` (snake); the schedule: `generateSchedule`, persisted the way
 *     `finalizeDraftToRedraftSeason` does (median rows dropped, byes kept);
 *   - every week: `recalculateMatchupsForSeasonWeek` (weekly lineups for NFL, daily lineups and daily
 *     stats for MLB, NBA and NHL, bye rows for median / the extra matchup), `updateStandings`;
 *   - once, between two regular-season weeks (`MOVE_AFTER_WEEK`), a manager's waiver claim and a trade:
 *       waivers — two teams claim the same free agent, each dropping a bench player, filed through
 *       `createClaim` (the claim API's service) and settled by `processLeagueWaiversJob`, the cron's
 *       per-league runner, which runs `processWaiverClaimsForLeague` (FAAB / rolling / reverse
 *       standings ordering, the redraft roster write, the FAAB mirror);
 *       trade — a 1-for-1 swap of bench players offered through `createRedraftTradeProposal`, accepted
 *       through `acceptRedraftTrade` and, under the league's default review mode (commissioner), settled
 *       when the review window lapses by `processDueTradeReviews` → `finalizeRedraftTrade`;
 *     the league carries what creation writes for both: its `LeagueWaiverSettings` row, the
 *     `RedraftLeagueExtendedSettings` review type, and the FAAB balances `finalizeDraftToRedraftSeason`
 *     seeds (`seedNullFaabBalances`). The clock is pinned to the moment between the two weeks while
 *     the moves are made, so every `addedAt` / `droppedAt` the engines stamp lands there. The week
 *     before the moves is then re-scored (a late stat correction) and recorded before and after;
 *   - playoffs: `generateNflRedraftPlayoffRuntimeBracket` (rules from `resolveCanonicalLeagueRules`),
 *     `scoreActivePlayoffRound`, `advanceNflRedraftPlayoffRuntimeRound`,
 *     `finalizeNflRedraftPlayoffRuntimeSeason`;
 *   - rollover: `renewRedraftLeague`, or for a dynasty league (`dynasty: true`, phase 8, 2026-10-29)
 *     `ensureDynastyNextSeason` (next season's shell + every roster carried) and the rookie draft
 *     order (`computeRookieDraftOrder`, worst to first).
 *
 * The only stand-ins: stat lines are generated (seeded, deterministic) instead of ingested, the player
 * pool is a `SportsPlayer` row per free agent, and the week finalizer's seal is granted (it needs a live
 * game slate) — `finalizeWeek` is the one injected dep.
 */
import { vi } from 'vitest'
import { createClaim } from '@/lib/waiver-wire/claim-service'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import { getEffectiveLeagueWaiverSettings, seedNullFaabBalances } from '@/lib/waiver-wire/settings-service'
import { defaultProcessingDaysList } from '@/lib/waiver-wire/free-agent-unlock'
import { processLeagueWaiversJob } from '@/lib/automation/jobs/waivers/processLeagueWaiversJob'
import { getWaiverDefaults } from '@/lib/sport-defaults/SportDefaultsRegistry'
import { toSportType } from '@/lib/sport-defaults/sport-type-utils'
import { createRedraftTradeProposal } from '@/lib/redraft/createTradeProposal'
import { acceptRedraftTrade, type TradeDecisionResult } from '@/lib/redraft/tradeDecision'
import { processDueTradeReviews, type TradeReviewSweepResult } from '@/lib/redraft/tradeReviewWindowSweep'
import { getDraftOrderEntry, type DraftRuntimeSlot } from '@/lib/draft-runtime/canonicalDraftRuntime'
import { buildRedraftSettingsSnapshot } from '@/lib/league-concepts/redraftDefaults'
import { buildDailyRedraftSettingsSnapshot } from '@/lib/league-concepts/dailySportRedraftDefaults'
import { getDefaultLeagueSettings } from '@/lib/sport-defaults/LeagueDefaultSettingsService'
import { applyPlayoffShapeToSettings, redraftPlayoffShapeFor, type RedraftPlayoffShape } from '@/lib/league-defaults/redraftPlayoffFit'
import { firstRoundByesForTeams, playoffRoundsForTeams } from '@/lib/playoff-runtime/playoffFit'
import { defaultMedianGameFor } from '@/lib/league/oddTeamLeagues'
import { getRedraftSportConfig } from '@/lib/redraft/sportConfig'
import { allowedPositionsForSlot } from '@/lib/redraft/lineupValidation'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'
import { generateSchedule } from '@/lib/redraft/scheduleEngine'
import { buildLeagueStatScorer, isScoringStarterSlot, recalculateMatchupsForSeasonWeek } from '@/lib/redraft/scoringEngine'
import { updateStandings } from '@/lib/redraft/standingsEngine'
import { EXTRA_MATCHUP_SETTINGS_KEY, type ExtraMatchupSettings } from '@/lib/redraft/oddTeamExtraMatchupRules'
import { resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'
import { normalizeMlbGameStats } from '@/lib/scoring-runtime/mlbStatNormalization'
import { aggregateWeeklyStats, normalizeNbaGameStats, normalizeNcaabGameStats, normalizeNhlGameStats, type NormalizedGameStats } from '@/lib/scoring-runtime/dailySportStatNormalization'
import { aggregateNcaafWeek } from '@/lib/scoring-runtime/ncaafStatNormalization'
import {
  advanceNflRedraftPlayoffRuntimeRound,
  finalizeNflRedraftPlayoffRuntimeSeason,
  generateNflRedraftPlayoffRuntimeBracket,
} from '@/lib/playoff-runtime/resolveNflRedraftPlayoffRuntime'
import { scoreActivePlayoffRound } from '@/lib/playoff-runtime/playoffRoundScoring'
import { resolveNflRedraftScheduleRuntime } from '@/lib/schedule-runtime/resolveNflRedraftScheduleRuntime'
import { renewRedraftLeague } from '@/lib/redraft/offseason/renewRedraftLeague'
import { ensureDynastyNextSeason } from '@/lib/redraft/offseason/startDynastyNewSeason'
import { computeRookieDraftOrder } from '@/lib/league/rookieDraftOrder'
import type { InMemoryPrisma } from './inMemoryPrisma'

export type SimSport = 'NFL' | 'MLB' | 'NBA' | 'NHL' | 'SOCCER' | 'NCAAF' | 'NCAAB'

export type FullSeasonSimInput = {
  sport: SimSport
  teamCount: number
  /** Default: the creation default for the size (on for an odd count). */
  medianGame?: boolean
  /** The odd-team extra matchup (lib/redraft/oddTeamExtraMatchupRules.ts). Default: off. */
  extraMatchup?: ExtraMatchupSettings | null
  /**
   * A playoff field the commissioner chose instead of the size's default, an odd one included (creation only
   * ever fits an even field). It must play as many rounds as the default, so the season's weeks stand.
   */
  playoffTeams?: number
  seed?: number
  /** Regular-season weeks in which every team scores exactly the same (every game a tie). */
  tieWeeks?: number[]
  /** Every playoff week ties too, so each playoff game is settled by its tiebreak. */
  tiePlayoffs?: boolean
  /** A dynasty league: same season, but it rolls over by carrying every roster, not by a redraft. */
  dynasty?: boolean
  /**
   * The type the league row is STORED under, when it is not plain `redraft` (or `dynasty`). A Pirate League is
   * stored as `pirate` (Pirate Redraft) or `keeper` (Pirate Keeper) with the variant `pirate`, and code that
   * names league types reads this column: playing one as `redraft` proves nothing about those branches.
   */
  leagueType?: string
  /** A league variant on top of redraft (`pirate`), and settings merged over the creation defaults. */
  leagueVariant?: string | null
  extraSettings?: Record<string, unknown> | null
  /** Synthetic weekly football schedule, if supplied by a variant simulation. */
  footballKickoff?: (week: number) => Date
  /** Runs once the schedule exists, before week 1 is played. */
  beforeSeason?: (ctx: SimHookContext) => Promise<void>
  /** Runs after each regular-season week is scored and its standings written (and after that week's moves). */
  afterRegularWeek?: (ctx: SimHookContext & { week: number }) => Promise<void>
  /** Runs after each playoff week is scored and the bracket has advanced as far as it can. */
  afterPlayoffWeek?: (ctx: SimHookContext & { week: number }) => Promise<void>
  /** Runs once the playoff bracket is drawn, before its first week is played. */
  afterBracketDrawn?: (ctx: SimHookContext) => Promise<void>
  /** Runs once the season is finalized and its champion known, before the league is renewed. */
  afterSeasonFinalized?: (ctx: SimHookContext & { championRosterId: string | null }) => Promise<void>
  /**
   * A format with no fantasy playoffs (Zombie: `lib/zombie/zombieSeasonSchedule.ts`, `hasPlayoffs: false`).
   * The season is `seasonWeeks` regular weeks (default: the sport's fitted season length) and its
   * `playoffStartWeek` is one past the last week, as `finalizeDraftToRedraftSeason` writes it for such a
   * league. The playoff and rollover steps are skipped: `bracket`, `finalized`, `renewal` and
   * `playoffWeekStandings` come back as empty placeholders. Default: off (every existing caller).
   */
  noPlayoffs?: boolean
  seasonWeeks?: number
}

/** What a hook needs to act on the league between weeks. */
export type SimHookContext = {
  leagueId: string
  seasonId: string
  seasonYear: number
  rosterIds: string[]
  regularSeasonWeeks: number
  playoffStartWeek: number
}

type Row = Record<string, any>

export type SimWeekSnapshot = {
  week: number
  matchups: Row[]
  standings: Row[]
  /** Engine's matchup scores vs the harness's own sum over started slots (and days, for MLB). */
  scoreChecks: Array<{ matchupId: string; rosterId: string; engine: number; expected: number }>
}

export type FullSeasonSimResult = {
  input: Required<Omit<FullSeasonSimInput, 'extraMatchup' | 'playoffTeams' | 'tieWeeks' | 'tiePlayoffs' | 'dynasty' | 'leagueType' | 'leagueVariant' | 'extraSettings' | 'footballKickoff' | 'beforeSeason' | 'afterRegularWeek' | 'afterBracketDrawn' | 'afterPlayoffWeek' | 'afterSeasonFinalized' | 'noPlayoffs' | 'seasonWeeks'>> & {
    dynasty: boolean
    extraMatchup: ExtraMatchupSettings | null
    tieWeeks: number[]
    tiePlayoffs: boolean
  }
  leagueId: string
  seasonId: string
  seasonYear: number
  shape: RedraftPlayoffShape
  regularSeasonWeeks: number
  league: Row
  draft: {
    slotOrder: DraftRuntimeSlot[]
    picks: Array<{ overall: number; round: number; slot: number; rosterId: string; playerId: string }>
    rounds: number
  }
  rosterIds: string[]
  schedule: Row[]
  weeks: SimWeekSnapshot[]
  /** Roster rows (records, seeds) right after the last regular-season week. */
  regularSeasonFinal: Row[]
  /** `resolveNflRedraftScheduleRuntime` at the end of the regular season (the schedule tab's read). */
  scheduleRuntime: Awaited<ReturnType<typeof resolveNflRedraftScheduleRuntime>>
  /** Roster rows after `updateStandings` ran for each playoff week. */
  playoffWeekStandings: Array<{ week: number; rosters: Row[]; matchups: Row[] }>
  bracket: {
    generated: Awaited<ReturnType<typeof generateNflRedraftPlayoffRuntimeBracket>>
    roundsAtEnd: Row[]
    matchupsAtEnd: Row[]
    scoring: Array<{ week: number; outcome: string; lower?: string; advances: string[] }>
    /** `RedraftRoster.playoffSeed` as the bracket generator left it. */
    seedsAtBracket: Array<{ id: string; playoffSeed: number | null }>
    /** The regular-season result flipped after the bracket was drawn (scores swapped). */
    correction: { matchupId: string; before: { homeScore: number; awayScore: number } } | null
  }
  finalized: Awaited<ReturnType<typeof finalizeNflRedraftPlayoffRuntimeSeason>>
  seasonAtEnd: Row
  /** The redraft renewal; never run for a dynasty league (its value is then a refusal placeholder). */
  renewal: Awaited<ReturnType<typeof renewRedraftLeague>>
  /** A dynasty league's rollover: next season, every roster carried, and the rookie draft order. */
  dynastyRollover: {
    next: Awaited<ReturnType<typeof ensureDynastyNextSeason>>
    rookieOrder: Awaited<ReturnType<typeof computeRookieDraftOrder>>
  } | null
  previousDraftSlotOrder: DraftRuntimeSlot[]
  /** The waiver claim and the trade made between `moves.afterWeek` and the week after it. */
  moves: SimMoves
  db: InMemoryPrisma
}

/** A team's money and place in line, on both of a native league's stores. */
export type SimTeamWaiverState = { rosterId: string; genericRosterId: string; faabRemaining: number | null; faabBalance: number | null; waiverPriority: number | null }

export type SimMoves = {
  /** The last week played before the moves; they take effect from the week after. */
  afterWeek: number
  /** The instant the clock was pinned to while the moves were made. */
  at: Date
  /** Live roster size per redraft roster, right before the moves and right after them. */
  rosterSizesBefore: Record<string, number>
  rosterSizesAfter: Record<string, number>
  waiver: {
    /** The league's waiver type as the engine normalises it (`faab`, `rolling`, `reverse_standings`, `fcfs`…). */
    waiverType: string
    tiebreakRule: string | null
    addPlayerId: string
    /** Claims in the order they were filed. */
    claims: Array<{ claimId: string; rosterId: string; genericRosterId: string; dropPlayerId: string; faabBid: number | null; filedAt: Date }>
    /** Each team's standing (worst = highest) when the claims ran, for reverse standings. */
    rankByRoster: Record<string, number>
    before: SimTeamWaiverState[]
    after: SimTeamWaiverState[]
    job: Awaited<ReturnType<typeof processLeagueWaiversJob>>
    claimRowsAfter: Row[]
    /** Each claiming team's generic roster (`Roster.playerData`, what the waiver screen reads) after the run. */
    genericPlayersAfter: Record<string, string[]>
  }
  trade: {
    proposalId: string
    proposerRosterId: string
    receiverRosterId: string
    /** The player each side sends. */
    proposerSends: string
    receiverSends: string
    vetoMode: string
    accept: TradeDecisionResult
    /** The review-window sweep, when the league reviews trades (null under `no_veto`). */
    review: TradeReviewSweepResult | null
    proposalAfter: Row
  }
  /** The week before the moves, re-scored after them (a late stat correction): matchups and per-player rows. */
  rescore: { week: number; matchupsBefore: Row[]; matchupsAfter: Row[]; playerRowsBefore: Row[]; playerRowsAfter: Row[] }
}

const DAY_MS = 86_400_000

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function hash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

export function rngFor(seed: number, key: string): () => number {
  return mulberry32(hash(`${seed}:${key}`))
}

function int(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1))
}

/** The position a generated player at this starter slot plays: the slot's first eligible position. */
function positionFor(sport: SimSport, slot: string): string {
  if ((sport === 'NFL' || sport === 'NCAAF') && slot === 'FLX') return 'RB'
  if (sport === 'MLB' && slot === 'UTIL') return 'OF'
  if (sport === 'MLB' && slot === 'P') return 'RP'
  return allowedPositionsForSlot(sport, slot)[0] ?? slot
}

const PITCHERS = new Set(['SP', 'RP', 'P'])
/** Positions a daily UTIL slot cannot take: pitchers, and NHL goalies. */
const NOT_UTIL = new Set([...PITCHERS, 'G'])

/** Only these sports use the opt-in daily lineup path in this harness. */
export function isDailySport(sport: SimSport): boolean {
  return sport === 'MLB' || sport === 'NBA' || sport === 'NHL' || sport === 'NCAAB'
}

/** The calendar day in New York of an instant, as the UTC-midnight date key the daily rows use. */
export function easternDayKey(t: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(t)
  const get = (type: string) => Number(parts.find((x) => x.type === type)?.value)
  return Date.UTC(get('year'), get('month') - 1, get('day'))
}

/** One generated NFL week for a player. `skill` shifts the mean. */
export function nflWeekStats(position: string, rng: () => number, skill: number): Record<string, number> {
  const s = skill
  switch (position) {
    case 'QB':
      return { pass_yds: int(rng, 150, 320) + s * 4, pass_td: int(rng, 0, 3), pass_int: int(rng, 0, 2), rush_yds: int(rng, 0, 40) }
    case 'RB':
      return { rush_yds: int(rng, 20, 120) + s * 2, rush_td: int(rng, 0, 2), rec: int(rng, 0, 6), rec_yds: int(rng, 0, 50) }
    case 'WR':
    case 'TE':
      return { rec: int(rng, 1, 9), rec_yds: int(rng, 10, 120) + s * 2, rec_td: int(rng, 0, 2) }
    case 'K':
      return { fg_0_39: int(rng, 0, 3), fg_40_49: int(rng, 0, 2), xp_made: int(rng, 0, 5) }
    case 'DEF':
      return { def_sack: int(rng, 0, 5), def_int: int(rng, 0, 2), def_fr: int(rng, 0, 1) }
    default:
      return { rec: int(rng, 0, 4) }
  }
}

/**
 * One generated college football game, as the CFBD ingest stores it (`player_game_stats.normalized_stat_map`,
 * `cfbdGameLogs.ts`: `category.STAT` keys). It reaches the scorer through the sync's own normalizer,
 * `aggregateNcaafWeek`, so a mapping break there (say `kicking.FGM` → `fg_made`) scores a kicker 0 here too.
 */
export function ncaafBoxLine(position: string, rng: () => number, skill: number): Record<string, number> {
  const s = skill
  switch (position) {
    case 'QB':
      return { 'passing.YDS': int(rng, 150, 320) + s * 4, 'passing.TD': int(rng, 0, 3), 'passing.INT': int(rng, 0, 2), 'passing.ATT': 30, 'rushing.YDS': int(rng, 0, 40), 'rushing.CAR': 5 }
    case 'RB':
      return { 'rushing.YDS': int(rng, 20, 120) + s * 2, 'rushing.TD': int(rng, 0, 2), 'rushing.CAR': 15, 'receiving.REC': int(rng, 0, 4), 'receiving.YDS': int(rng, 0, 40) }
    case 'WR':
    case 'TE':
      return { 'receiving.REC': int(rng, 1, 8), 'receiving.YDS': int(rng, 10, 110) + s * 2, 'receiving.TD': int(rng, 0, 2) }
    case 'K': {
      const fgm = int(rng, 0, 3)
      const xpm = int(rng, 1, 5)
      return { 'kicking.FGM': fgm, 'kicking.FGA': fgm + int(rng, 0, 1), 'kicking.XPM': xpm, 'kicking.XPA': xpm }
    }
    default:
      return { 'receiving.REC': int(rng, 0, 3), 'receiving.YDS': int(rng, 0, 30) }
  }
}

/** One generated MLB box line, as the Rolling Insights ingest stores it (`{ group, stats }`). */
function mlbBoxLine(position: string, rng: () => number, skill: number, dayIndex: number): { group: string; stats: Record<string, number> } | null {
  if (position === 'SP') {
    // Two starts a week: days 0 and 5. Innings in baseball notation.
    if (dayIndex !== 0 && dayIndex !== 5) return null
    const whole = int(rng, 4, 7)
    const outs = int(rng, 0, 2)
    const er = int(rng, 0, 5)
    return { group: 'pitching', stats: { IP: Number(`${whole}.${outs}`), ER: er, K: int(rng, 2, 10) + Math.floor(skill / 4), W: rng() < 0.4 ? 1 : 0, L: rng() < 0.3 ? 1 : 0, H: int(rng, 2, 9), BB: int(rng, 0, 4) } }
  }
  if (position === 'RP') {
    if (dayIndex % 2 === 1) return null
    return { group: 'pitching', stats: { IP: rng() < 0.5 ? 1 : 0.2, ER: rng() < 0.2 ? 1 : 0, K: int(rng, 0, 3), S: rng() < 0.25 ? 1 : 0, HLD: rng() < 0.25 ? 1 : 0 } }
  }
  if (dayIndex === 3) return null // off day
  const single = int(rng, 0, 2)
  const double = rng() < 0.25 ? 1 : 0
  const hr = rng() < 0.12 + skill / 200 ? 1 : 0
  return { group: 'batting', stats: { AB: 4, H: single + double + hr, '1B': single, '2B': double, '3B': 0, HR: hr, R: int(rng, 0, 2), RBI: int(rng, 0, 3), BB: int(rng, 0, 1), SO: int(rng, 0, 2), SB: rng() < 0.1 ? 1 : 0 } }
}

/** One generated NBA game line, in the feed's field names: four games a week, every other day. */
function nbaBoxLine(position: string, rng: () => number, skill: number, dayIndex: number): { stats: Record<string, number> } | null {
  if (dayIndex % 2 === 1) return null
  const big = position === 'C' || position === 'PF'
  const threes = big ? int(rng, 0, 1) : int(rng, 0, 5)
  const fgm = int(rng, 3, 11) + Math.floor(skill / 5)
  const ftm = int(rng, 0, 6)
  return {
    stats: {
      points: fgm * 2 + threes + ftm,
      total_rebounds: big ? int(rng, 5, 14) : int(rng, 1, 7),
      assists: big ? int(rng, 0, 4) : int(rng, 2, 11),
      steals: int(rng, 0, 3),
      blocks: big ? int(rng, 0, 4) : int(rng, 0, 1),
      turnovers: int(rng, 0, 5),
      three_points_made: threes,
      field_goals_made: fgm,
      field_goals_attempted: fgm + int(rng, 3, 10),
      free_throws_made: ftm,
      free_throws_attempted: ftm + int(rng, 0, 2),
    },
  }
}

/**
 * One generated NHL game line, as the ingest stores it (`{ group, stats }` plus the goalie context
 * `normalizedStatMapFor` adds). Skaters play three games a week; a goalie starts two.
 */
function nhlBoxLine(position: string, rng: () => number, skill: number, dayIndex: number): Record<string, unknown> | null {
  if (position === 'G') {
    if (dayIndex !== 1 && dayIndex !== 4) return null
    const shots = int(rng, 22, 38)
    const allowed = rng() < 0.12 ? 0 : int(rng, 1, 5)
    const won = rng() < 0.5 + skill / 100
    return {
      group: 'goalies',
      gameFinal: true,
      teamGoaliesUsed: 1,
      teamWon: won,
      stats: { saves: shots - allowed, goals_allowed: allowed, shots_against: shots, time_on_ice_minutes: 60, ...(won ? {} : { loss: 1 }) },
    }
  }
  if (dayIndex !== 0 && dayIndex !== 2 && dayIndex !== 5) return null
  const defense = position === 'D'
  return {
    group: 'skaters',
    stats: {
      goals: rng() < (defense ? 0.1 : 0.3) + skill / 200 ? 1 : 0,
      assists: int(rng, 0, defense ? 1 : 2),
      plus_minus: int(rng, -2, 2),
      shots_on_goal: int(rng, 0, defense ? 3 : 5),
      hits: int(rng, 0, 4),
      blocks: defense ? int(rng, 0, 4) : int(rng, 0, 1),
      penalty_minutes: rng() < 0.2 ? 2 : 0,
      power_play_goals: 0,
      power_play_assists: rng() < 0.15 ? 1 : 0,
    },
  }
}

/** A daily sport's generated line for one day, and the normalizer the ingest runs on it. */
export function dailyBoxLine(sport: SimSport, position: string, rng: () => number, skill: number, dayIndex: number): unknown | null {
  if (sport === 'MLB') return mlbBoxLine(position, rng, skill, dayIndex)
  // NCAAB's box has NBA's shape and field names (fixtures/live.NCAABB.json, GAPS G-03).
  if (sport === 'NBA' || sport === 'NCAAB') return nbaBoxLine(position, rng, skill, dayIndex)
  return nhlBoxLine(position, rng, skill, dayIndex)
}

export function dailyNormalizer(sport: SimSport): (raw: unknown) => NormalizedGameStats {
  if (sport === 'MLB') return normalizeMlbGameStats
  if (sport === 'NBA') return normalizeNbaGameStats
  if (sport === 'NCAAB') return normalizeNcaabGameStats
  return normalizeNhlGameStats
}

/** The week after which the waiver claim and the trade are made (well before any deadline or playoff). */
export const MOVE_AFTER_WEEK = 2
/** Bench players each team drafts. */
const BENCH_COUNT = 2

const DAILY_BENCH: Partial<Record<SimSport, string[]>> = { MLB: ['OF', 'SP'], NBA: ['PG', 'C'], NHL: ['C', 'G'], NCAAB: ['PG', 'C'] }
const FREE_AGENT_POSITION: Record<SimSport, string> = { NFL: 'WR', MLB: 'OF', NBA: 'PG', NHL: 'C', SOCCER: 'FWD', NCAAF: 'WR', NCAAB: 'PG' }

/** A playoff shape from a concept's own `playoffSettings` (NCAAF, whose bracket ends on week 13). */
function conceptPlayoffShape(concept: unknown): RedraftPlayoffShape | null {
  const ps = (concept as { playoffSettings?: Record<string, unknown> } | null)?.playoffSettings
  const n = (k: string) => (Number.isInteger(Number(ps?.[k])) ? Number(ps?.[k]) : null)
  const teams = n('playoffTeams'), start = n('playoffStartWeek'), champ = n('championshipWeek')
  if (teams == null || start == null || champ == null) return null
  return {
    playoffTeams: teams,
    firstRoundByes: n('firstRoundByes') ?? 0,
    totalRounds: n('totalRounds') ?? champ - start + 1,
    playoffStartWeek: start,
    regularSeasonEndWeek: start - 1,
    championshipWeek: champ,
    playoffWeeks: champ - start + 1,
    seasonWeeks: champ,
  }
}

export async function runRedraftFullSeasonSimulation(db: InMemoryPrisma, input: FullSeasonSimInput): Promise<FullSeasonSimResult> {
  db.reset()
  const p = db.client
  const { sport, teamCount } = input
  const seed = input.seed ?? 7
  const medianGame = input.medianGame ?? defaultMedianGameFor(teamCount, null)
  const extraMatchup = input.extraMatchup ?? null
  const tieWeeks = input.tieWeeks ?? []
  const tiePlayoffs = input.tiePlayoffs ?? false
  const dynasty = input.dynasty ?? false
  const storedLeagueType = input.leagueType ?? (dynasty ? 'dynasty' : 'redraft')
  const daily = isDailySport(sport)
  // The first season each daily sport's opener is recorded for (dailySportSeasonStarts.ts).
  const seasonYear = sport === 'MLB' ? 2027 : 2026
  const leagueVariant = input.leagueVariant ?? null
  const leagueId = `sim-${sport.toLowerCase()}-${teamCount}${medianGame ? '-median' : ''}${extraMatchup?.enabled ? '-extra' : ''}${dynasty ? '-dynasty' : ''}${leagueVariant ? `-${leagueVariant}` : ''}${input.leagueType ? `-as-${input.leagueType}` : ''}`
  const commissionerId = 'user-1'

  // ─── League, created with the sport's real defaults. ───
  const concept =
    daily
      ? buildDailyRedraftSettingsSnapshot({ sport: sport as Parameters<typeof buildDailyRedraftSettingsSnapshot>[0]['sport'], teamCount })
      : sport === 'NCAAB'
        ? null // no redraft concept preset: the sport defaults and the fitted bracket are the whole league
        : buildRedraftSettingsSnapshot({ sport, teamCount } as Parameters<typeof buildRedraftSettingsSnapshot>[0])
  // NCAAF is not fitted by `redraftPlayoffShapeFor`: its bracket ends on week 13 by its own rule
  // (`ncaafPlayoffWindow.ts`), and the football concept carries that shape — read it from there.
  const defaultShape =
    redraftPlayoffShapeFor({ sport, leagueSize: teamCount, leagueType: dynasty ? 'dynasty' : 'redraft' }) ??
    (sport === 'NCAAF' ? conceptPlayoffShape(concept) : null)
  if (!defaultShape) throw new Error(`no playoff shape for ${sport} ${teamCount}`)
  const chosenField = input.playoffTeams
  if (chosenField != null && (playoffRoundsForTeams(chosenField) !== playoffRoundsForTeams(defaultShape.playoffTeams) || chosenField > teamCount)) {
    throw new Error(`a ${chosenField}-team bracket does not play the rounds ${sport} ${teamCount} is fitted to`)
  }
  const fittedShape: RedraftPlayoffShape = chosenField == null
    ? defaultShape
    : { ...defaultShape, playoffTeams: chosenField, firstRoundByes: firstRoundByesForTeams(chosenField) }
  // The season actually played. A no-playoffs format runs every week as a regular week and puts the
  // playoff start one past the last week (`finalizeDraftToRedraftSeason`); the league row keeps the
  // creation defaults it was made with.
  const noPlayoffs = input.noPlayoffs === true
  const noPlayoffWeeks = input.seasonWeeks ?? fittedShape.seasonWeeks
  const shape: RedraftPlayoffShape = noPlayoffs
    ? { ...fittedShape, seasonWeeks: noPlayoffWeeks, regularSeasonEndWeek: noPlayoffWeeks, playoffStartWeek: noPlayoffWeeks + 1, championshipWeek: noPlayoffWeeks, playoffWeeks: 0 }
    : fittedShape
  const defaults = getDefaultLeagueSettings(sport) as unknown as Row
  let settings: Row = {
    ...defaults,
    ...(concept as Row),
    playoff_structure: { ...(defaults.playoff_structure ?? {}) },
    standings_tiebreakers: defaults.standings_tiebreakers,
  }
  settings = applyPlayoffShapeToSettings(settings, fittedShape)
  if (daily) settings.sportConfig = { ...(settings.sportConfig ?? {}), lineupLockType: 'daily', dailyLineupsEnabled: true }
  // The bench the draft below fills. The creation defaults name the starter slots only, which would size
  // a roster at its starters alone and refuse every add-and-drop as over the limit (rosterLimit.ts).
  if (resolveRedraftRosterConfig(sport, settings).benchSlots < BENCH_COUNT) {
    settings.sportConfig = { ...(settings.sportConfig ?? {}), benchSlots: BENCH_COUNT }
  }
  if (extraMatchup) settings[EXTRA_MATCHUP_SETTINGS_KEY] = extraMatchup
  if (input.extraSettings) settings = { ...settings, ...input.extraSettings }

  const league = await p.league.create({
    data: {
      id: leagueId,
      name: `Sim ${sport} ${teamCount}`,
      userId: commissionerId,
      sport,
      season: seasonYear,
      leagueType: storedLeagueType,
      isDynasty: dynasty,
      ...(leagueVariant ? { leagueVariant } : {}),
      leagueSize: teamCount,
      platform: 'allfantasy',
      status: 'active',
      lifecycleState: 'in_season',
      medianGame,
      playoffTeams: fittedShape.playoffTeams,
      playoffStartWeek: fittedShape.playoffStartWeek,
      playoffWeeksPerRound: 1,
      waiverBudget: 100,
      settings,
    },
  })

  // ─── Draft: a snake over the league's seats. ───
  const cfg = getRedraftSportConfig(sport)
  const starterSlots = [...cfg.starterSlots]
  const benchCount = BENCH_COUNT
  const rounds = starterSlots.length + benchCount
  const slotOrder: DraftRuntimeSlot[] = Array.from({ length: teamCount }, (_, i) => ({
    slot: i + 1,
    rosterId: `seat-${i + 1}`,
    displayName: `Team ${i + 1}`,
    userId: `user-${i + 1}`,
  }))

  const season = await p.redraftSeason.create({
    data: {
      leagueId,
      sport,
      season: seasonYear,
      status: 'active',
      totalWeeks: shape.seasonWeeks,
      playoffStartWeek: shape.playoffStartWeek,
      currentWeek: 1,
      medianGame,
    },
  })
  const seasonId = season.id as string

  const rosterIdBySeat = new Map<string, string>()
  for (const seat of slotOrder) {
    const roster = await p.redraftRoster.create({
      data: {
        seasonId,
        leagueId,
        ownerId: seat.userId,
        ownerName: `Owner ${seat.slot}`,
        teamName: seat.displayName,
        faabBalance: 100,
        waiverPriority: seat.slot,
      },
    })
    rosterIdBySeat.set(seat.rosterId, roster.id)
    // The generic roster, team and entry seat a native league carries (renewal reads them).
    await p.roster.create({ data: { id: `generic-${seat.slot}`, leagueId, platformUserId: seat.userId, redraftRosterId: roster.id, playerData: {} } })
    await p.leagueTeam.create({ data: { leagueId, externalId: `generic-${seat.slot}`, ownerName: `Owner ${seat.slot}`, teamName: seat.displayName, claimedByUserId: seat.userId } })
    await p.leagueEntrySlot.create({ data: { leagueId, slotNumber: seat.slot, rosterId: `generic-${seat.slot}` } })
  }
  const rosterIds = slotOrder.map((s) => rosterIdBySeat.get(s.rosterId)!)

  // Each team's draft board: one player per starter slot, then the bench.
  const skillByRoster = new Map<string, number>()
  const boards = new Map<string, Array<{ playerId: string; position: string; slotType: string }>>()
  rosterIds.forEach((rosterId, i) => {
    skillByRoster.set(rosterId, int(rngFor(seed, `skill:${i}`), 0, 20))
    const board = starterSlots.map((slot, k) => ({ playerId: `${sport}-t${i + 1}-p${k + 1}`, position: positionFor(sport, slot), slotType: slot }))
    const benchPositions = DAILY_BENCH[sport] ?? ['WR', 'RB']
    benchPositions.slice(0, benchCount).forEach((position, k) =>
      board.push({ playerId: `${sport}-t${i + 1}-bn${k + 1}`, position, slotType: 'BN' }),
    )
    boards.set(rosterId, board)
  })

  // The draft happens before opening day. Left to the default (now), a daily sport whose season spans the
  // real calendar would have no players for the days before the test ran (NHL scored nothing for four weeks).
  // Soccer calculates weekly totals, but its Pirate ownership deadline uses dated gameweeks.
  const draftedAt = daily || sport === 'SOCCER' ? new Date(resolveDailySportWeekWindow(sport, seasonYear, 1)!.start.getTime() - 7 * DAY_MS) : undefined
  const picks: FullSeasonSimResult['draft']['picks'] = []
  const pickedByRoster = new Map<string, number>()
  for (let overall = 1; overall <= rounds * teamCount; overall++) {
    const entry = getDraftOrderEntry({ overall, teamCount, draftType: 'snake', thirdRoundReversal: false, slotOrder })
    const rosterId = rosterIdBySeat.get(entry.rosterId)!
    const index = pickedByRoster.get(rosterId) ?? 0
    pickedByRoster.set(rosterId, index + 1)
    const player = boards.get(rosterId)![index]!
    picks.push({ overall, round: entry.round, slot: entry.slot, rosterId, playerId: player.playerId })
    await p.redraftRosterPlayer.create({
      data: {
        rosterId,
        playerId: player.playerId,
        playerName: player.playerId,
        position: player.position,
        team: 'SIM',
        sport,
        slotType: player.slotType,
        acquisitionType: 'drafted',
        ...(draftedAt ? { addedAt: draftedAt } : {}),
      },
    })
  }
  await p.draftSession.create({
    data: {
      leagueId,
      status: 'completed',
      draftType: 'snake',
      rounds,
      teamCount,
      thirdRoundReversal: false,
      timerSeconds: 90,
      slotOrder: slotOrder.map((s) => ({ ...s, rosterId: `generic-${s.slot}` })),
      version: 1,
    },
  })
  await p.leagueSettings.create({ data: { leagueId } })

  // What the draft room and league creation leave behind for the waiver and trade engines: each team's
  // drafted players on its generic roster (`Roster.playerData`), the waiver settings row creation writes
  // from the format's defaults, the trade review type (creation's default, `commissioner`), and the FAAB
  // balances `finalizeDraftToRedraftSeason` seeds.
  for (const seat of slotOrder) {
    const redraftRosterId = rosterIdBySeat.get(seat.rosterId)!
    const board = boards.get(redraftRosterId)!
    await p.roster.update({
      where: { id: `generic-${seat.slot}` },
      data: { playerData: { players: board.map((b) => b.playerId), starters: board.filter((b) => b.slotType !== 'BN').map((b) => b.playerId) } },
    })
  }
  const waiverDefaults = getWaiverDefaults(toSportType(sport) as never, dynasty ? 'dynasty' : 'redraft') as Row
  const waiverDays = defaultProcessingDaysList(waiverDefaults.processing_days)
  await p.leagueWaiverSettings.create({
    data: {
      leagueId,
      waiverType: waiverDefaults.waiver_type,
      processingDayOfWeek: waiverDefaults.processing_days?.[0] ?? null,
      processingTimeUtc: waiverDefaults.processing_time_utc ?? null,
      claimLimitPerPeriod: waiverDefaults.max_claims_per_period ?? null,
      faabBudget: waiverDefaults.FAAB_budget_default ?? null,
      tiebreakRule: waiverDefaults.claim_priority_behavior ?? null,
      lockType: waiverDefaults.game_lock_behavior ?? null,
      instantFaAfterClear: waiverDefaults.free_agent_unlock_behavior === 'instant',
      ...(waiverDays ? { processingDays: waiverDays } : {}),
    },
  })
  await p.redraftLeagueExtendedSettings.create({ data: { leagueId, commissionerTradeReviewType: 'commissioner' } })
  for (const seat of slotOrder) await p.roster.update({ where: { id: `generic-${seat.slot}` }, data: { waiverPriority: seat.slot } })
  await seedNullFaabBalances(leagueId)

  // ─── Schedule, persisted as `finalizeDraftToRedraftSeason` writes it. ───
  const slots = generateSchedule(rosterIds.map((id) => ({ id })), shape.seasonWeeks, shape.playoffStartWeek, sport, { medianGame })
  for (const slot of slots) {
    if (slot.type === 'median') continue
    await p.redraftMatchup.create({
      data: { seasonId, leagueId, week: slot.week, type: 'regular', homeRosterId: slot.home, awayRosterId: slot.away, isMedianMatchup: false },
    })
  }
  const schedule = db.table('redraftMatchup').map((r) => ({ ...r }))
  const regularSeasonWeeks = shape.regularSeasonEndWeek

  const scorer = buildLeagueStatScorer({ sport, settings })
  if (!scorer) throw new Error(`no scorer for ${sport}`)
  const hookContext: SimHookContext = {
    leagueId, seasonId, seasonYear, rosterIds, regularSeasonWeeks, playoffStartWeek: shape.playoffStartWeek,
  }

  // Free agents for the waiver wire.
  const freeAgents = Array.from({ length: regularSeasonWeeks * 2 }, (_, i) => ({
    playerId: `${sport}-fa${i + 1}`,
    position: FREE_AGENT_POSITION[sport],
  }))
  // The player pool, as the roster ingest writes it: a waiver add takes its name and position from here
  // (redraftRosterMoveSync.ts), and an NBA redraft claim must name a player on a fresh, verified current
  // roster (current-nba-player-pool.ts: a Rolling Insights row, active, numeric provider id, a team).
  for (const [i, fa] of freeAgents.entries()) {
    await p.sportsPlayer.create({
      data: {
        id: fa.playerId,
        sport,
        externalId: String(900_000 + i),
        name: `Sim Free Agent ${sport} ${i + 1}`,
        position: fa.position,
        team: 'SIM',
        status: 'ACT',
        source: 'rolling_insights',
        expiresAt: new Date(Date.UTC(2100, 0, 1)),
      },
    })
  }

  /** Write a week of stats for every rostered player (and the free agents). */
  const writeWeekStats = async (week: number) => {
    const window = daily ? resolveDailySportWeekWindow(sport, seasonYear, week) : null
    // Everyone rostered at any point of the week: a player dropped mid-week still played his games.
    const players = db
      .table('redraftRosterPlayer')
      .filter((r) => r.droppedAt == null || (window != null && r.droppedAt.getTime() >= window.start.getTime()))
    const ids = new Map<string, { position: string; rosterId: string | null }>()
    for (const pl of players) ids.set(pl.playerId, { position: pl.position, rosterId: pl.rosterId })
    for (const fa of freeAgents) if (!ids.has(fa.playerId)) ids.set(fa.playerId, { position: fa.position, rosterId: null })
    if (daily && !window) throw new Error(`no ${sport} week window for week ${week}`)
    const tie = tieWeeks.includes(week) || (tiePlayoffs && week >= shape.playoffStartWeek)
    for (const [playerId, info] of ids) {
      // A tie week: the line depends on the position alone, so every team's lineup scores the same.
      const skill = tie ? 5 : info.rosterId ? skillByRoster.get(info.rosterId) ?? 5 : 5
      const rng = rngFor(seed, tie ? `stats:${info.position}:${week}` : `stats:${playerId}:${week}`)
      if (sport === 'NCAAF') {
        // Through the sync's own normalizer, from CFBD box keys (one game).
        const stats = aggregateNcaafWeek([ncaafBoxLine(info.position, rng, skill)]).stats
        await p.playerWeeklyScore.create({ data: { playerId, week, season: seasonYear, sport, stats, isFinalized: true } })
        continue
      }
      if (sport === 'NFL' || sport === 'SOCCER') {
        const stats = sport === 'NFL' ? nflWeekStats(info.position, rng, skill) : {
          appearance: 1, minutes_played: 90, goals: info.position === 'FWD' && rng() < 0.25 + skill / 200 ? 1 : 0,
          assists: rng() < 0.2 ? 1 : 0, shots: int(rng, 0, 4), shots_on_target: int(rng, 0, 2),
          clean_sheet_def: info.position === 'DEF' && rng() < 0.25 ? 1 : 0,
          clean_sheet_gk: info.position === 'GK' && rng() < 0.25 ? 1 : 0,
          saves: info.position === 'GK' ? int(rng, 1, 6) : 0,
        }
        await p.playerWeeklyScore.create({ data: { playerId, week, season: seasonYear, sport, stats, isFinalized: true } })
        continue
      }
      const normalize = dailyNormalizer(sport)
      const lines: unknown[] = []
      for (let d = 0; d < 7; d++) {
        const line = dailyBoxLine(sport, info.position, rng, skill, d)
        if (!line) continue
        lines.push(line)
        const normalized = normalize(line).stats
        await p.playerDailyScore.create({
          data: { playerId, sport, season: seasonYear, scoringDay: new Date(window!.start.getTime() + d * DAY_MS), stats: normalized, isFinalized: true },
        })
      }
      await p.playerWeeklyScore.create({
        data: { playerId, week, season: seasonYear, sport, stats: aggregateWeeklyStats(lines, normalize).stats, isFinalized: true },
      })
    }
  }

  const clearStats = () => {
    db.tables.set('playerWeeklyScore', [])
    db.tables.set('playerDailyScore', [])
  }

  /** The team's score by the league's rules, computed here rather than by the engine. */
  const expectedRosterScore = (rosterId: string, week: number): number => {
    const players = db.table('redraftRosterPlayer').filter((r) => r.rosterId === rosterId)
    let total = 0
    if (!daily) {
      for (const pl of players) {
        if (pl.droppedAt != null || !isScoringStarterSlot(pl.slotType)) continue
        const row = db.table('playerWeeklyScore').find((r) => r.playerId === pl.playerId && r.week === week)
        if (row) total += scorer(row.stats, pl.position)
      }
      return Math.round(total * 100) / 100
    }
    const window = resolveDailySportWeekWindow(sport, seasonYear, week)!
    const dailyRows = db.table('redraftDailyLineup').filter((r) => r.rosterId === rosterId)
    // The Eastern calendar day of an instant. NBA and NHL seasons cross both daylight-saving changes.
    const easternDay = easternDayKey
    for (const pl of players) {
      for (let d = 0; d < 7; d++) {
        const day = new Date(window.start.getTime() + d * DAY_MS)
        if (pl.addedAt && easternDay(pl.addedAt) > day.getTime()) continue
        if (pl.droppedAt && easternDay(pl.droppedAt) < day.getTime()) continue
        const saved = dailyRows
          .filter((r) => r.playerId === pl.playerId && r.scoringDay.getTime() <= day.getTime())
          .sort((a, b) => b.scoringDay.getTime() - a.scoringDay.getTime())[0]
        const slot = saved?.slotType ?? pl.slotType
        if (!isScoringStarterSlot(slot)) continue
        const line = db.table('playerDailyScore').find((r) => r.playerId === pl.playerId && r.scoringDay.getTime() === day.getTime())
        if (line) total += scorer(line.stats, pl.position)
      }
    }
    return Math.round(total * 100) / 100
  }

  // ─── The waiver claim and the trade, between two regular-season weeks. ───
  const liveRosterSizes = () =>
    Object.fromEntries(rosterIds.map((id) => [id, db.table('redraftRosterPlayer').filter((r) => r.rosterId === id && r.droppedAt == null).length]))
  const genericOf = (redraftRosterId: string) => db.table('roster').find((r) => r.redraftRosterId === redraftRosterId)!
  const redraftRosterOf = (id: string) => db.table('redraftRoster').find((r) => r.id === id)!
  const waiverState = (): SimTeamWaiverState[] =>
    rosterIds.map((id) => {
      const g = genericOf(id)
      return { rosterId: id, genericRosterId: g.id, faabRemaining: g.faabRemaining ?? null, faabBalance: redraftRosterOf(id).faabBalance ?? null, waiverPriority: g.waiverPriority ?? null }
    })
  const benchOf = (rosterId: string) => boards.get(rosterId)!.filter((b) => b.slotType === 'BN').map((b) => b.playerId)

  const makeMoves = async (): Promise<Omit<SimMoves, 'rescore'>> => {
    const nextWeek = MOVE_AFTER_WEEK + 1
    const window = daily || sport === 'SOCCER' ? resolveDailySportWeekWindow(sport, seasonYear, nextWeek) : null
    // Noon UTC on the first day of the next week: that same Eastern calendar day, so a daily sport's
    // added player is on the roster from the week's first day and not one day earlier.
    const kickoff = input.footballKickoff?.(MOVE_AFTER_WEEK)
    const at = window ? new Date(window.start.getTime() + 12 * 3_600_000)
      : kickoff ? new Date(kickoff.getTime() + 3 * DAY_MS) : new Date()
    const tick = (minutes: number) => vi.setSystemTime(new Date(at.getTime() + minutes * 60_000))
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      tick(0)
      // The day's roster sync has run: the pool is fresh at the moment of the moves.
      await p.sportsPlayer.updateMany({ where: { sport, source: 'rolling_insights' }, data: { fetchedAt: new Date() } })
      const rosterSizesBefore = liveRosterSizes()

      // Waivers: the best-placed team and the worst-placed team both claim the first free agent, each
      // dropping its first bench player. The best-placed team files first and, under FAAB, bids less.
      const effective = await getEffectiveLeagueWaiverSettings(leagueId)
      const waiverType = effective.normalizedWaiverType
      const addPlayerId = freeAgents[0]!.playerId
      const competitor = rosterIds[0]!
      const claimant = rosterIds[teamCount - 1]!
      const before = waiverState()
      const claims: SimMoves['waiver']['claims'] = []
      for (const [i, rosterId] of [competitor, claimant].entries()) {
        tick(1 + i)
        const generic = genericOf(rosterId)
        const dropPlayerId = benchOf(rosterId)[0]!
        const faabBid = waiverType === 'faab' ? (rosterId === claimant ? 30 : 10) : null
        const claim = await createClaim(leagueId, generic.id, { addPlayerId, dropPlayerId, faabBid, userId: redraftRosterOf(rosterId).ownerId })
        claims.push({ claimId: claim.id, rosterId, genericRosterId: generic.id, dropPlayerId, faabBid, filedAt: new Date() })
      }
      const rankByRoster = Object.fromEntries(
        rosterIds.map((id) => [id, db.table('leagueTeam').find((t) => t.externalId === genericOf(id).id)?.currentRank ?? null]),
      )
      tick(10)
      const job = await processLeagueWaiversJob({ leagueId, trigger: 'cron', scheduledFor: new Date() })
      const waiver: SimMoves['waiver'] = {
        waiverType,
        tiebreakRule: effective.tiebreakRule ?? null,
        addPlayerId,
        claims,
        rankByRoster,
        before,
        after: waiverState(),
        job,
        claimRowsAfter: db.table('waiverClaim').filter((c) => c.leagueId === leagueId).map((c) => ({ ...c })),
        genericPlayersAfter: Object.fromEntries(claims.map((c) => [c.genericRosterId, getRosterPlayerIds(genericOf(c.rosterId).playerData)])),
      }

      // The trade: the second and third teams swap their last bench players.
      tick(20)
      const proposerRosterId = rosterIds[1]!
      const receiverRosterId = rosterIds[2]!
      const proposer = redraftRosterOf(proposerRosterId)
      const receiver = redraftRosterOf(receiverRosterId)
      const proposerSends = benchOf(proposerRosterId).at(-1)!
      const receiverSends = benchOf(receiverRosterId).at(-1)!
      const made = await createRedraftTradeProposal({
        leagueId,
        seasonId,
        season: { sport, season: seasonYear, league: { leagueVariant: null } },
        proposer: { id: proposer.id, ownerId: proposer.ownerId, ownerName: proposer.ownerName, teamName: proposer.teamName },
        receiver: { id: receiver.id, ownerId: receiver.ownerId, ownerName: receiver.ownerName, teamName: receiver.teamName },
        additionalRosters: [],
        additionalRosterIds: [],
        actorUserId: proposer.ownerId,
        assets: [
          { fromRosterId: proposerRosterId, toRosterId: receiverRosterId, assetType: 'player', playerId: proposerSends, playerName: proposerSends },
          { fromRosterId: receiverRosterId, toRosterId: proposerRosterId, assetType: 'player', playerId: receiverSends, playerName: receiverSends },
        ],
      })
      if (!made.ok) throw new Error(`the trade offer was refused: ${made.status} ${JSON.stringify(made.body)}`)
      const proposalId = made.created!.id as string
      tick(30)
      const pending = await p.redraftTradeProposal.findFirst({ where: { id: proposalId }, include: { votes: true, assets: true } })
      const accept = await acceptRedraftTrade({
        proposal: pending,
        actorUserId: receiver.ownerId,
        proposerOwnerId: proposer.ownerId,
        receiverOwnerId: receiver.ownerId,
        multiTeam: false,
        actingPartyRosterIds: [],
        participantOwnerIds: [proposer.ownerId, receiver.ownerId],
      })
      // Commissioner review (the default) or a league vote: nobody vetoes, and the window lapses.
      let review: TradeReviewSweepResult | null = null
      if (made.vetoMode !== 'no_veto') {
        const awaiting = db.table('redraftTradeProposal').find((r) => r.id === proposalId)!
        if (awaiting.expiresAt) {
          vi.setSystemTime(new Date(awaiting.expiresAt.getTime() + 60_000))
          review = await processDueTradeReviews({ now: new Date() })
        }
      }
      const trade: SimMoves['trade'] = {
        proposalId,
        proposerRosterId,
        receiverRosterId,
        proposerSends,
        receiverSends,
        vetoMode: made.vetoMode,
        accept,
        review,
        proposalAfter: { ...db.table('redraftTradeProposal').find((r) => r.id === proposalId)! },
      }
      return { afterWeek: MOVE_AFTER_WEEK, at, rosterSizesBefore, rosterSizesAfter: liveRosterSizes(), waiver, trade }
    } finally {
      vi.useRealTimers()
    }
  }
  let moves: SimMoves | null = null
  /** The engine's per-player points for a week (`league_player_weekly_scores`, our own scoring). */
  const nativePlayerRows = (week: number) =>
    db.table('leaguePlayerWeeklyScore').filter((r) => r.leagueId === leagueId && r.seasonYear === seasonYear && r.week === week).map((r) => ({ ...r }))

  // ─── The regular season. ───
  if (input.beforeSeason) await input.beforeSeason(hookContext)
  const weeks: SimWeekSnapshot[] = []
  for (let week = 1; week <= regularSeasonWeeks; week++) {
    await p.redraftSeason.update({ where: { id: seasonId }, data: { currentWeek: week } })

    // Daily sports: a mid-week lineup change — a bench player starts at UTIL from day 4, the UTIL starter sits.
    if (daily) {
      const window = resolveDailySportWeekWindow(sport, seasonYear, week)!
      const rosterId = rosterIds[week % teamCount]!
      const roster = db.table('redraftRosterPlayer').filter((r) => r.rosterId === rosterId && r.droppedAt == null)
      const util = roster.find((r) => r.slotType === 'UTIL')
      const benchHitter = roster.find((r) => /^bn$|^bench$/i.test(String(r.slotType)) && !NOT_UTIL.has(String(r.position)))
      if (util && benchHitter) {
        const day = new Date(window.start.getTime() + 3 * DAY_MS)
        await p.redraftDailyLineup.createMany({
          data: [
            { rosterId, playerId: benchHitter.playerId, scoringDay: day, slotType: 'UTIL', leagueId, season: seasonYear, week },
            { rosterId, playerId: util.playerId, scoringDay: day, slotType: 'BN', leagueId, season: seasonYear, week },
          ],
        })
      }
    }

    await writeWeekStats(week)
    // Weekly soccer uses the finalization timestamp when a club has no schedule.
    // Date that snapshot inside the gameweek, before the next window's moves.
    const gameweek = sport === 'SOCCER' ? resolveDailySportWeekWindow(sport, seasonYear, week) : null
    const kickoff = input.footballKickoff?.(week)
    const finalizedAt = gameweek ? gameweek.start.getTime() + 4 * DAY_MS
      : kickoff ? kickoff.getTime() + 2 * DAY_MS : null
    if (finalizedAt !== null) {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(finalizedAt)
    }
    try {
      await recalculateMatchupsForSeasonWeek(seasonId, week)
      await updateStandings(seasonId, week)
    } finally {
      if (finalizedAt !== null) vi.useRealTimers()
    }

    const matchups = db.table('redraftMatchup').filter((r) => r.week === week).map((r) => ({ ...r }))
    const scoreChecks: SimWeekSnapshot['scoreChecks'] = []
    for (const m of matchups) {
      if (!m.awayRosterId) continue
      scoreChecks.push({ matchupId: m.id, rosterId: m.homeRosterId, engine: m.homeScore, expected: expectedRosterScore(m.homeRosterId, week) })
      scoreChecks.push({ matchupId: m.id, rosterId: m.awayRosterId, engine: m.awayScore, expected: expectedRosterScore(m.awayRosterId, week) })
    }
    weeks.push({
      week,
      matchups,
      standings: db.table('redraftRoster').filter((r) => r.seasonId === seasonId).map((r) => ({ ...r })),
      scoreChecks,
    })
    if (week === MOVE_AFTER_WEEK) {
      // The waiver claim and the trade land after this week is played. Then a late stat correction for
      // this week arrives (the same lines, re-scored): a week played before the moves must not change.
      const playerRowsBefore = nativePlayerRows(week)
      const made = await makeMoves()
      await recalculateMatchupsForSeasonWeek(seasonId, week)
      moves = {
        ...made,
        rescore: {
          week,
          matchupsBefore: matchups,
          matchupsAfter: db.table('redraftMatchup').filter((r) => r.week === week).map((r) => ({ ...r })),
          playerRowsBefore,
          playerRowsAfter: nativePlayerRows(week),
        },
      }
    }
    if (input.afterRegularWeek) await input.afterRegularWeek({ ...hookContext, week })
    clearStats()
  }
  const regularSeasonFinal = db.table('redraftRoster').filter((r) => r.seasonId === seasonId).map((r) => ({ ...r }))
  // The schedule tab's own read of the same season (its leader line and playoff picture).
  const scheduleRuntime = await resolveNflRedraftScheduleRuntime({ seasonId })

  if (noPlayoffs) {
    // No bracket and no rollover: the regular season was the whole season.
    return {
      input: { sport, teamCount, medianGame, extraMatchup, seed, tieWeeks, tiePlayoffs, dynasty },
      leagueId,
      seasonId,
      seasonYear,
      shape,
      regularSeasonWeeks,
      league,
      draft: { slotOrder, picks, rounds },
      rosterIds,
      schedule,
      weeks,
      regularSeasonFinal,
      scheduleRuntime,
      playoffWeekStandings: [],
      bracket: { generated: null as never, roundsAtEnd: [], matchupsAtEnd: [], scoring: [], seedsAtBracket: [], correction: null },
      finalized: null as never,
      seasonAtEnd: { ...db.table('redraftSeason').find((r) => r.id === seasonId)! },
      renewal: null as never,
      dynastyRollover: null,
      previousDraftSlotOrder: slotOrder.map((s) => ({ ...s, rosterId: `generic-${s.slot}` })),
      moves: moves!,
      db,
    }
  }

  // ─── Playoffs. ───
  await p.redraftSeason.update({ where: { id: seasonId }, data: { currentWeek: shape.playoffStartWeek } })
  const generated = await generateNflRedraftPlayoffRuntimeBracket({ seasonId, actorUserId: commissionerId, lockBracket: true })
  const seedsAtBracket = db.table('redraftRoster').filter((r) => r.seasonId === seasonId).map((r) => ({ id: r.id, playoffSeed: r.playoffSeed }))
  // A late stat correction to the last regular-season week, landing after the bracket: the top seed's
  // game flips. Records must take it; the seeds, settled at the playoff start, must not.
  const topSeedId = seedsAtBracket.find((r) => r.playoffSeed === 1)?.id
  const corrected = db
    .table('redraftMatchup')
    .find((r) => r.week === regularSeasonWeeks && r.awayRosterId && (r.homeRosterId === topSeedId || r.awayRosterId === topSeedId))
  const correction = corrected
    ? { matchupId: corrected.id as string, before: { homeScore: corrected.homeScore, awayScore: corrected.awayScore } }
    : null
  if (corrected) {
    await p.redraftMatchup.update({ where: { id: corrected.id }, data: { homeScore: corrected.awayScore, awayScore: corrected.homeScore } })
  }
  if (input.afterBracketDrawn) await input.afterBracketDrawn(hookContext)
  const scoring: FullSeasonSimResult['bracket']['scoring'] = []
  const playoffWeekStandings: FullSeasonSimResult['playoffWeekStandings'] = []
  for (let week = shape.playoffStartWeek; week <= shape.seasonWeeks; week++) {
    await writeWeekStats(week)
    await updateStandings(seasonId, week)
    playoffWeekStandings.push({
      week,
      rosters: db.table('redraftRoster').filter((r) => r.seasonId === seasonId).map((r) => ({ ...r })),
      matchups: db.table('redraftMatchup').filter((r) => r.week === week).map((r) => ({ ...r })),
    })
    const scored = await scoreActivePlayoffRound(
      { seasonId, calendarWeek: week },
      { finalizeWeek: (async () => ({ finalized: true, alreadyFinal: false })) as never },
    )
    const advances: string[] = []
    for (let guard = 0; guard < 4; guard++) {
      const advanced = await advanceNflRedraftPlayoffRuntimeRound({ seasonId, week, actorUserId: commissionerId })
      advances.push(advanced.ok ? advanced.status : advanced.code)
      if (!advanced.ok) break
    }
    scoring.push({ week, outcome: scored.outcome, lower: scored.lowerBracket?.outcome, advances })
    if (input.afterPlayoffWeek) await input.afterPlayoffWeek({ ...hookContext, week })
  }
  const finalized = await finalizeNflRedraftPlayoffRuntimeSeason({ seasonId, actorUserId: commissionerId })
  if (input.afterSeasonFinalized) {
    const championRosterId = finalized.ok && 'championRosterId' in finalized ? (finalized.championRosterId as string | null) ?? null : null
    await input.afterSeasonFinalized({ ...hookContext, championRosterId })
  }
  const seasonAtEnd = { ...db.table('redraftSeason').find((r) => r.id === seasonId)! }
  const roundsAtEnd = db.table('redraftPlayoffRound').filter((r) => r.seasonId === seasonId).map((r) => ({ ...r }))
  const matchupsAtEnd = db.table('redraftPlayoffMatchup').filter((r) => r.seasonId === seasonId).map((r) => ({ ...r }))

  // ─── Rollover. ───
  let renewal: Awaited<ReturnType<typeof renewRedraftLeague>>
  let dynastyRollover: FullSeasonSimResult['dynastyRollover'] = null
  if (dynasty) {
    renewal = { ok: false, status: 409, code: 'DYNASTY_LEAGUE', error: 'A dynasty league carries its rosters.' } as never
    // Order first: it reads the season just played, before a new season exists.
    const rookieOrder = await computeRookieDraftOrder(leagueId, 'worst_to_first')
    dynastyRollover = { next: await ensureDynastyNextSeason(leagueId, seasonId), rookieOrder }
  } else {
    renewal = await renewRedraftLeague(leagueId, commissionerId, { random: rngFor(seed, 'renew') })
  }

  return {
    input: { sport, teamCount, medianGame, extraMatchup, seed, tieWeeks, tiePlayoffs, dynasty },
    leagueId,
    seasonId,
    seasonYear,
    shape,
    regularSeasonWeeks,
    league,
    draft: { slotOrder, picks, rounds },
    rosterIds,
    schedule,
    weeks,
    regularSeasonFinal,
    scheduleRuntime,
    playoffWeekStandings,
    bracket: { generated, roundsAtEnd, matchupsAtEnd, scoring, seedsAtBracket, correction },
    finalized,
    seasonAtEnd,
    renewal,
    dynastyRollover,
    previousDraftSlotOrder: slotOrder.map((s) => ({ ...s, rosterId: `generic-${s.slot}` })),
    moves: moves!,
    db,
  }
}
