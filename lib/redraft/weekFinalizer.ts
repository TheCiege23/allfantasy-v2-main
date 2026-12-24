import type { PrismaClient } from '@prisma/client'

import { prisma as defaultPrisma } from '@/lib/prisma'
import { freezeWeekPositions } from '@/lib/bestball/weekPositions'
import { easternCalendarDay } from '@/lib/sports-data/easternGameDay'
import { normalizeGameStatus } from '@/lib/sports/gameStatus'
import { normalizeSoccerGameStats } from '@/lib/scoring-runtime/soccerStatNormalization'
import { readScoringScheduleWindow } from '@/lib/sports-data/riScheduleCache'
import { resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'
import { ensureDailySportSeasonStart } from '@/lib/season-week/deriveDailySportSeasonStart'
import { DATE_WINDOWED_SPORTS, RI_SCHEDULE_SLATE_SPORTS, readWeekGames } from './weekGames'
import { countsTowardScore, leagueIsBestBall, recalculateMatchupsForSeasonWeek } from './scoringEngine'
import { seasonSportToLeagueSport } from '@/lib/season-week/standardSeasonScope'
import { enqueueTankingScan } from '@/lib/integrity/enqueueTankingScan'
import { loadWeekLineups, weekSlotType } from './weekLineupSlots'
import { dailySlotFor, daysInWindow, daysOnRoster, droppedInWindow, isDailyLineupScoringEnabled, loadDailyLineups } from './dailyLineups'
import { classifyCollegeWeek, type CollegeEvidenceCounts } from './ncaabWeekEvidence'
import { isSealedWeek } from './weekSealed'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { loadBestBallWeekRosterRows } from '@/lib/redraft/bestBallWeekRoster'
import { readExileRoster } from '@/lib/survivor/exileRosterRules'
import { PRE_LEAGUE_MATCHUP_TYPE } from '@/lib/redraft/preLeagueWeeksRules'
import {
  MISSING_STAT_BLOCKING_VERDICTS,
  classifyMissingStatPlayers,
  type MissingStatVerdict,
} from './weekStatEvidence'

/**
 * CLOSE A WEEK, SO THE SEASON CAN MOVE.
 *
 * 🛑 THE GAP THIS FILLS. A matchup becomes `final` only when every starter has a
 * `PlayerWeeklyScore` row AND every one of those rows carries `isFinalized`
 * (`scoringEngine.ts`, `scoreRosterStarters` → `updateMatchupScores`). Nothing on a
 * schedule ever set that flag: `syncPlayerWeeklyScoresForRedraftSeason` and the live
 * tick both write `isFinalized: false`, and the only other writers were the
 * commissioner's manual stat correction and the E2E seeds. So no matchup ever went
 * final, `advance_week` refused every hour with INCOMPLETE_WEEK, and every native
 * league sat at week 1 — measured in production 2026-09-22: 0 finalized native
 * matchups in season 2026, `currentWeek` = 1, in NFL week 3.
 *
 * This module is the missing step: once the week's games are genuinely over, it
 * finalizes that week's scores and re-scores its matchups.
 *
 * 🛑 THE DANGEROUS HALF IS THE ZERO. Finalizing means asserting "this is what the
 * player scored", and a starter with no stat row scores 0. That is TRUE for a bye,
 * an inactive, or a player nobody's box score mentions — and FALSE, in the worst
 * possible way, when our own ingest missed the week. Writing zeros during a stat
 * outage would silently settle every matchup in the league on fabricated data. So
 * the finalizer REFUSES unless it can show the week is done and the data is there:
 *
 *   1. every game on the slate is FINAL (an `unknown` status is never read as
 *      finished — see `lib/sports/gameStatus.ts`, sixteen vocabularies in one column);
 *   2. a grace period has passed since the last kickoff, so stat corrections land
 *      before the week is sealed;
 *   3. stat COVERAGE across the league's own starters clears a floor;
 *   4. EVERY STARTER STILL WITHOUT A ROW IS PROVABLY A NON-APPEARANCE (`weekStatEvidence.ts`). The
 *      floor is a league-wide ratio and cannot tell five scattered inactives from one whole game the
 *      feed never delivered — and in best ball, where the whole roster counts, that game is up to a
 *      fifth of a team. So a missing player is sealed at 0 only when his team's game is final AND the
 *      feed holds other stat lines for that game (or his team had no game: a bye). If a team played and
 *      the feed has NOTHING for its game, the week refuses with `game_stats_missing` and retries; once
 *      that has lasted {@link WEEK_STAT_GAP_ESCALATE_MS} past the grace period it refuses as
 *      `game_stats_missing_escalated` and writes ONE commissioner-visible league-log row
 *      (`week_stat_gap`) naming the teams — it keeps waiting, it never seals the gap as zeros, and it
 *      never waits silently. A player with no team to check (a free agent, an Exile pick) keeps the old
 *      tolerance under the floor but is reported in `unverifiedZeroPlayerIds`.
 *
 * Every refusal is named and returned, never swallowed — a week that cannot be
 * closed says why, which is the diagnostic the stuck-at-week-1 state never had.
 *
 * ⚠ A CORRECTION RE-OPENS THE WEEK ON PURPOSE. `syncPlayerWeeklyScoresForRedraftSeason`
 * upserts with `isFinalized: false`, so a later stat correction un-finalizes that row,
 * the matchup drops back to `active`, and the next sweep re-finalizes it with the
 * corrected number. That is the intended cycle, not a bug to design around.
 */

/** Hours after the last kickoff of the week before the week may be sealed. */
export const WEEK_FINALIZE_GRACE_MS = 12 * 60 * 60 * 1000

/**
 * Share of the league's starters that must already hold a stat row.
 *
 * ⚠ THIS IS THE FAKE-ZERO GUARD, AND THE NUMBER IS DELIBERATELY NOT 1.0. Real weeks
 * always leave a few starters with no row — byes, inactives, a defense whose game was
 * cancelled — so demanding every starter would mean never finalizing. 0.8 clears those
 * while still refusing the failure that matters: production week 2 of 2026 held rows
 * for team defenses ONLY (8 rows, no offensive players at all), which lands near 0.06
 * and is refused outright.
 */
export const WEEK_FINALIZE_COVERAGE_FLOOR = 0.8

/**
 * How long a week may refuse for a missing game box score, counted from the END of the grace period,
 * before the refusal escalates to the commissioner. A box score that is merely late lands well inside
 * a day; one still missing after that is a feed gap a human has to know about.
 */
export const WEEK_STAT_GAP_ESCALATE_MS = 24 * 60 * 60 * 1000

/** League-log action written once per season-week when a missing box score escalates. */
export const WEEK_STAT_GAP_ACTION = 'week_stat_gap'

/**
 * Native NCAAB uses school and box evidence instead of this timeout. An incomplete
 * college box remains a commissioner review item while the sweep retries it.
 * The hard cap on waiting, counted from the END of the grace period. A box score the provider never
 * delivers must not freeze a league: the sweep only looks back {@link WEEK_FINALIZE_LOOKBACK_WEEKS}
 * weeks, so an unsealed week past that would never close, its matchups would never go final and the
 * season would stall. After this long the week seals, the gap players' zeros are reported in
 * `unverifiedZeroPlayerIds`, and ONE commissioner log row ({@link WEEK_STAT_GAP_SEALED_ACTION}) says so.
 * A late box score is still applied afterwards by the stat-correction pass on the sealed week.
 */
export const WEEK_STAT_GAP_SEAL_MS = 72 * 60 * 60 * 1000

/** League-log action written once per season-week when a week is sealed despite a missing box score. */
export const WEEK_STAT_GAP_SEALED_ACTION = 'week_stat_gap_sealed'

/** How many completed weeks behind the current one a sweep will try to close. */
export const WEEK_FINALIZE_LOOKBACK_WEEKS = 3

/**
 * Sports whose `SportsGame.week` identifies a slate.
 *
 * ⚠ NBA AND NHL ARE ABSENT BECAUSE THEIR ROWS DO NOT CARRY A USABLE WEEK — measured again on
 * production 2026-09-24: NHL season 2026 holds 1,373 `thesportsdb` rows carrying 29 distinct
 * "weeks" ranging 1..500. That is not a week, it is a column the feed fills arbitrarily.
 * They are finalized through {@link DATE_WINDOWED_SPORTS} instead.
 */
export const WEEK_KEYED_SPORTS: readonly string[] = ['NFL', 'NCAAF']

// Defined in weekGames.ts (the lineup lock reads them too, without importing the scoring engine).
export { DATE_WINDOWED_SPORTS, RI_SCHEDULE_SLATE_SPORTS }

export type WeekFinalizeRefusal =
  | 'finalizer_disabled'
  | 'season_not_found'
  | 'sport_not_week_keyed'
  | 'no_games_on_slate'
  | 'games_not_final'
  | 'within_grace_period'
  | 'week_window_open'
  | 'no_starters'
  | 'stat_coverage_below_floor'
  | 'exile_roster_open'
  | 'exile_stat_missing'
  /**
   * A daily sport whose season opener is not recorded, so its week has no date window.
   *
   * ⚠ DISTINCT FROM `sport_not_week_keyed` BECAUSE THEY MEAN OPPOSITE THINGS. That one says
   * the finalizer does not handle this sport at all; this one says it does, and is missing
   * one dated fact — `REGULAR_SEASON_START_UTC` in `dailySportSeasonStarts.ts`, one line.
   * Collapsing them would send the reader to rewrite a subsystem when the fix is a date.
   */
  | 'season_start_unknown'
  /**
   * The backfill could not run because the provider's quota was spent.
   *
   * 🛑 WITHOUT THIS, THE SAME STATE REPORTS AS `stat_coverage_below_floor` — TRUE ABOUT THE
   * NUMBER AND WRONG ABOUT THE CAUSE. A rate-limited Sleeper call returns an EMPTY map
   * (`nflLiveStatsProvider.ts`, `if (!canCall) return out`), the sync reads that as "these
   * players have no stats", and the coverage figure that results points the next reader at the
   * roster. Measured 2026-09-24: week 1 refused at 0.721 while 19 of its 24 unscored starters
   * had real lines sitting in Sleeper's payload, unreachable only because the team-defense
   * fetch had already spent the hour's budget.
   */
  | 'provider_rate_limited'
  /**
   * A team on the slate PLAYED, its game is final, and the feed holds no stat line for that game
   * (`weekStatEvidence.ts`). Sealing would score every one of its players 0. Waits and retries.
   */
  | 'game_stats_missing'
  /** The same, still unresolved {@link WEEK_STAT_GAP_ESCALATE_MS} after the grace period: escalated. */
  | 'game_stats_missing_escalated'

export type WeekSlateSummary = {
  games: number
  final: number
  unfinished: number
  /** Cancelled games never get played, so they do not hold the week open. */
  cancelled: number
  lastStartTime: string | null
  /** Which feed answered, after ranked selection — the diagnostic for a stuck week. */
  source: string | null
}

export type WeekFinalizeResult = {
  seasonId: string
  leagueId: string
  sport: string
  season: number
  week: number
  finalized: boolean
  /** True when the week was already closed and nothing needed doing. */
  alreadyFinal: boolean
  refusal: WeekFinalizeRefusal | null
  slate: WeekSlateSummary | null
  starters: number
  startersWithStats: number
  coverage: number | null
  rowsFinalized: number
  zeroRowsWritten: number
  /** Who was sealed at zero — the audit trail for the paragraph above. */
  zeroedPlayerIds: string[]
  matchupsFinal: number
  matchupsConsidered: number
  /** Present only when non-empty: zeros sealed with no team to check them against (see the header). */
  unverifiedZeroPlayerIds?: string[]
  /** Present only on a `game_stats_missing*` refusal: the players and teams whose box score is absent. */
  statGapPlayerIds?: string[]
  statGapTeams?: string[]
  collegeEvidence?: CollegeEvidenceCounts
}

export type WeekFinalizerDeps = {
  enqueueTankingScan?: (leagueId: string, weekNumber: number, seasonId: string) => Promise<void>
  /**
   * The "week N final — you won" push (`nativeResultNotify.ts`), sent once every game is final.
   * Loaded on first use by default: the dispatcher's import graph is not this module's to carry.
   */
  notifyResults?: (args: { prisma: PrismaClient; seasonId: string; week: number }) => Promise<unknown>
  /** Writes the week's League-page storyline (lib/redraft/weeklyStoryline.ts); injected for tests. */
  writeStoryline?: (prisma: PrismaClient, seasonId: string, week: number) => Promise<unknown>
  /** Sends that storyline to the league chat, once per week; injected for tests. */
  postStoryline?: (prisma: PrismaClient, seasonId: string, week: number) => Promise<unknown>
  /**
   * "Your rebuild plan is ready" to a manager newly out of the race in a dynasty or keeper league
   * (lib/trade-intel/rebuildPlanNotice.ts), once a season. Loaded on first use.
   */
  notifyRebuildPlans?: (args: { prisma: PrismaClient; seasonId: string }) => Promise<unknown>
  /**
   * "You clinched a playoff spot" / "Your playoff race is over" (lib/redraft/playoffStatusNotify.ts), once
   * a season per manager. After the rebuild notice, which it does not repeat. Loaded on first use.
   */
  notifyPlayoffStatus?: (args: { prisma: PrismaClient; seasonId: string }) => Promise<unknown>
  /** Settles the league chat's prediction polls once the week is final. Loaded on first use. */
  resolvePredictions?: (args: { prisma: PrismaClient; leagueId: string }) => Promise<unknown>
  prisma?: PrismaClient
  now?: () => Date
  recalculateMatchups?: typeof recalculateMatchupsForSeasonWeek
  /**
   * Fill a PAST week's stat rows, so the sweep below can attempt it a second time.
   *
   * 🛑 WITHOUT THIS THE SWEEP RE-ATTEMPTS WEEKS IT CAN NEVER SATISFY. Score-sync reconciles
   * exactly one week — `resolveSeasonWeekForRedraftSeason`'s current one — so a week that
   * missed its window has whatever coverage it had then, forever, and the sweep refuses it
   * every five minutes on data nothing is refreshing.
   *
   * Injected rather than imported because `playerWeeklyScoreService` is what would fill them
   * and it already reaches this module's normalizers; a direct import would close the cycle.
   */
  syncWeekStats?: (args: {
    seasonId: string
    week: number
  }) => Promise<{ rateLimited?: boolean; providerRows?: number } | void>
}

export type FinalizeRedraftWeekParams = {
  seasonId: string
  week: number
  /** Regular-season slates include rows written before `seasonType` existed; postseason does not. */
  seasonType?: 'regular' | 'postseason'
  graceMs?: number
  coverageFloor?: number
  /** Override of {@link WEEK_STAT_GAP_ESCALATE_MS}. */
  statGapEscalateMs?: number
  /** Override of {@link WEEK_STAT_GAP_SEAL_MS}. */
  statGapSealMs?: number
  /** Measure and report without writing. */
  dryRun?: boolean
  /**
   * Seal only these rosters' players, and measure coverage over them alone.
   *
   * ⚠ FOR A WEEK THAT ONLY SOME TEAMS PLAY. A playoff week is scored for the teams still alive,
   * and an eliminated team's abandoned lineup — injured starters nobody benched — would otherwise
   * count toward the coverage floor and hold the bracket open. Omitted, every roster in the season
   * is sealed, exactly as before.
   */
  rosterIds?: string[]
  /**
   * Let a week under the coverage floor seal when EVERY starter still without a row is a proven
   * non-appearance (`did_not_play`, `no_game` or `inactive` in `weekStatEvidence.ts`).
   *
   * 🛑 SET ONLY BY {@link finalizeWeekWithRefresh}, AND ONLY RIGHT AFTER A BACKFILL THAT RETURNED
   * PROVIDER LINES. The floor guards two different failures. One is a feed outage, which the
   * evidence check catches by itself: a team whose game the feed never delivered is
   * `game_box_missing` and still blocks. The other is a past week whose stats nobody fetched — and
   * there the evidence check is fooled, because teammates on OTHER leagues' rosters hold rows, so a
   * player who played but was never fetched for THIS league reads as `did_not_play`. A fresh
   * backfill that just returned lines for this league's players removes that case: a starter still
   * without a row after it genuinely recorded nothing.
   *
   * Why it exists, measured 2026-11-14: a 12-team test league with one player per roster sat at
   * week 5 for six weeks — every tick refused at 9/12 = 75%, with the three missing starters on a
   * bye or inactive. The floor is a ratio, so a small league, or a real one with an inactive
   * manager starting injured and bye-week players, can sit under it forever with nothing missing.
   * NCAAF is untouched: its floor is 1.0 because the college sync writes explicit rows for a
   * verified non-appearance.
   */
  allowProvenNonAppearanceBelowFloor?: boolean
}

/** Verdicts that prove a starter recorded nothing this week, so a 0 is the truth (weekStatEvidence.ts). */
const PROVEN_NON_APPEARANCE: ReadonlySet<MissingStatVerdict> = new Set(['did_not_play', 'no_game', 'inactive'])

function emptyResult(
  base: Pick<WeekFinalizeResult, 'seasonId' | 'leagueId' | 'sport' | 'season' | 'week'>,
  refusal: WeekFinalizeRefusal | null,
  extra: Partial<WeekFinalizeResult> = {},
): WeekFinalizeResult {
  return {
    ...base,
    finalized: false,
    alreadyFinal: false,
    refusal,
    slate: null,
    starters: 0,
    startersWithStats: 0,
    coverage: null,
    rowsFinalized: 0,
    zeroRowsWritten: 0,
    zeroedPlayerIds: [],
    matchupsFinal: 0,
    matchupsConsidered: 0,
    ...extra,
  }
}

/**
 * Explicit opt-OUT, not opt-in.
 *
 * ⚠ A DEFAULT-OFF FLAG WOULD REPEAT A MISTAKE THIS REPO HAS ALREADY PAID FOR TWICE
 * (`ingestCFBDStats` had no scheduled caller for months; `DRAFT_TICK_CRON_ENABLED`
 * defaults off and nobody can tell from the code whether autopick runs). A job that
 * exists to unstick seasons must run by default; the escape hatch is for turning it
 * OFF in an incident, which is a deliberate act someone takes and then reverses.
 */
export function isWeekFinalizerDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env.REDRAFT_WEEK_FINALIZER_DISABLED ?? '').trim() === '1'
}

/**
 * Read the week's slate and say whether it is over.
 *
 * 🛑 ONE FIXTURE IS SEVERAL ROWS, AND READING THEM ALL GETS THE ANSWER WRONG IN BOTH
 * DIRECTIONS. `SportsGame` is unique on `[sport, externalId, source]`, so every feed holds
 * its own copy of the same game. Measured on production 2026-09-22, NFL 2026:
 *
 *   week 2 — espn 32/32 final (fresh) · espn_live 14/16 final, last fetched a day earlier
 *   week 3 — NOT YET PLAYED: rolling_insights, thesportsdb and api_sports all 0/16 final,
 *            while espn_live holds 16 rows marked FINAL from a fetch on 2026-08-24
 *
 * Counting every row would therefore have blocked week 2 forever on a stale feed's two
 * unfinished rows, and — far worse — judged the UNPLAYED week 3 complete off a month-old
 * feed, sealing a whole league's matchups at zero.
 *
 * So the slate goes through `pickFreshestSourceRows`, the same ranked selection every other
 * live-score read uses (fresh feeds outrank stale ones, a feed silent for six hours is dead),
 * and only the winning feed's rows are counted. Writing a second dedupe rule here is exactly
 * what that module exists to prevent.
 */
export async function readWeekSlate(
  prisma: PrismaClient,
  args: {
    sport: string
    season: number
    week: number
    seasonType: 'regular' | 'postseason'
    now?: Date
    /**
     * A daily sport's slate, selected by DATE instead of by `week`.
     *
     * 🛑 `SportsGame.week` IS NOISE FOR NHL AND NBA, NOT A WEEK. Measured on production
     * 2026-09-24: NHL season 2026 holds 1,373 `thesportsdb` rows carrying 29 distinct
     * "weeks" ranging 1..500. The sport has no week, so the feed writes whatever it likes,
     * and querying `week: N` against that picks an arbitrary handful of games and calls it
     * a slate.
     *
     * A daily sport's week IS a date window — the same one
     * `syncPlayerWeeklyScoresForRedraftSeason` already aggregates its stats over, from the
     * same `resolveDailySportWeekWindow` resolver. Passing it keeps both halves reading the
     * same seven days.
     */
    dateWindow?: { start: Date; end: Date } | null
  },
): Promise<WeekSlateSummary> {
  const windowed = args.dateWindow ?? null

  if (windowed && RI_SCHEDULE_SLATE_SPORTS.includes(args.sport.toUpperCase())) {
    const schedule = await readScoringScheduleWindow(prisma as never, { sport: args.sport, season: args.season, window: windowed })
    if (schedule == null) {
      return { games: 0, final: 0, unfinished: 0, cancelled: 0, lastStartTime: null, source: 'rolling_insights_schedule (not synced)' }
    }
    // Same discriminator as below: the regular slate takes unlabelled games too, never postseason.
    const slateGames = schedule.games.filter((g) =>
      args.seasonType === 'regular' ? g.seasonType === 'regular' || g.seasonType == null : g.seasonType === 'post',
    )
    /*
     * ⚠ SOCCER: A POSTPONED FIXTURE IS A BLANK, NOT AN OPEN GAME. Rolling Insights reschedules a
     * soccer match as a NEW game id and marks the old one `replaced` — but a match called off with
     * no new date yet stays `postponed` (La Liga's Levante v Athletic, 16 Sep 2026, in the captured
     * schedule). Counted as unfinished, its gameweek could never seal. It carries no stats, and when
     * it is played it lands in a later gameweek under its new id, so it is off this slate — the FPL
     * convention.
     */
    // MLB's original postponed fixture is also a blank: RI keeps it under the old date,
    // then lists the makeup separately. Measured 2026: all 27 postponed originals have only
    // zero placeholder boxes, and all 2,429 completed regular games have ingested stat lines.
    const postponedIsBlank = ['SOCCER', 'MLB'].includes(args.sport.toUpperCase())
    /*
     * 🛑 A GAME THAT WAS NEVER PLAYED HELD ITS WEEK OPEN FOR GOOD (2026-12-20). Measured on production NCAAB: three
     * games postponed on 14-15 Nov were still `postponed`, and UL Lafayette v LSU New Orleans (9 Nov) still
     * `scheduled`, in a schedule synced on 20 Dec. Counted as unfinished, no league's week containing them could
     * ever seal or chop.
     *
     * A game still `scheduled` or `postponed` three days after its start was not played: the schedule is re-synced
     * daily, a played game turns `completed` within hours, and a rescheduled one comes back under a new id. It has
     * no box score to wait for, so it is a blank. Inside the three days it still holds the week open, as before:
     * a college game postponed yesterday can be made up tomorrow, in the same week.
     *
     * 🛑 MEASURED FROM THE SCHEDULE'S OWN LAST SYNC, NOT FROM THE CLOCK. An old `scheduled` row can also be a feed
     * that stopped syncing, and then the game may well have been played: sealing on it would chop a team on points
     * it never got. So the game is a blank only when the schedule was re-read more than three days AFTER its start
     * and still called it `scheduled`. No recorded sync time means "cannot tell", and the game holds the week open.
     */
    const NEVER_PLAYED_AFTER_MS = 72 * 3_600_000
    const scheduleMeta = schedule.source === 'rolling_insights_schedule'
      ? await prisma.sportsDataCache.findUnique({ where: { cacheKey: `${args.sport.toUpperCase()}:rischedule:${args.season}:meta` }, select: { data: true } }).catch(() => null)
      : null
    const syncedMs = Date.parse(String((scheduleMeta?.data as { syncedAt?: unknown } | null)?.syncedAt ?? ''))
    const neverPlayed = (g: { startTime: string | null; day: string }): boolean => {
      const startMs = Date.parse(g.startTime ?? g.day + 'T23:59:59Z')
      return Number.isFinite(startMs) && Number.isFinite(syncedMs) && syncedMs - startMs > NEVER_PLAYED_AFTER_MS
    }
    let final = 0
    let cancelled = 0
    let unfinished = 0
    let lastStart: string | null = null
    for (const g of slateGames) {
      const status = normalizeGameStatus(g.status)
      if (status === 'final' && g.resultSource) {
        // A match report can restore the schedule while the provider box score is still missing.
        const lines = await prisma.playerGameStat.findMany({
          where: { sportType: 'SOCCER', season: args.season, providerGameId: g.gameId, gameDate: new Date(g.day + 'T00:00:00Z') },
          select: { playerId: true, team: true, normalizedStatMap: true },
        })
        const byTeam = new Map<string, Set<string>>()
        for (const line of lines) {
          if (!line.team || !(normalizeSoccerGameStats(line.normalizedStatMap).stats.minutes_played > 0)) continue
          const players = byTeam.get(line.team) ?? new Set<string>()
          players.add(line.playerId)
          byTeam.set(line.team, players)
        }
        if (byTeam.size === 2 && [...byTeam.values()].every((players) => players.size >= 11)) final += 1
        else unfinished += 1
      } else if (status === 'final') final += 1
      else if (status === 'cancelled' || (postponedIsBlank && status === 'postponed')) cancelled += 1
      else if ((status === 'scheduled' || status === 'postponed') && neverPlayed(g)) cancelled += 1
      else unfinished += 1
      if (g.startTime && (lastStart == null || g.startTime > lastStart)) lastStart = g.startTime
    }
    return { games: slateGames.length, final, unfinished, cancelled, lastStartTime: lastStart, source: schedule.source }
  }
  // The games themselves: freshest feed, Eastern-day window for a daily sport. See weekGames.ts,
  // which the lineup lock reads too, so a lock and a seal never disagree about the slate.
  const rows = await readWeekGames(prisma, args)

  let final = 0
  let cancelled = 0
  let unfinished = 0
  let lastStart: Date | null = null

  for (const row of rows) {
    const status = normalizeGameStatus(row.status)
    if (status === 'final') final += 1
    else if (status === 'cancelled') cancelled += 1
    else unfinished += 1

    if (row.startTime && (lastStart == null || row.startTime > lastStart)) lastStart = row.startTime
  }

  return {
    games: rows.length,
    final,
    unfinished,
    cancelled,
    lastStartTime: lastStart ? lastStart.toISOString() : null,
    source: rows[0]?.source ?? null,
  }
}

/**
 * Finalize one week of one season, or say why it cannot be.
 */
export async function finalizeRedraftWeek(
  params: FinalizeRedraftWeekParams,
  deps: WeekFinalizerDeps = {},
): Promise<WeekFinalizeResult> {
  const prisma = deps.prisma ?? (defaultPrisma as unknown as PrismaClient)
  const now = deps.now?.() ?? new Date()
  const recalc = deps.recalculateMatchups ?? recalculateMatchupsForSeasonWeek
  const graceMs = params.graceMs ?? WEEK_FINALIZE_GRACE_MS
  const coverageFloor = params.coverageFloor ?? WEEK_FINALIZE_COVERAGE_FLOOR
  const seasonType = params.seasonType ?? 'regular'

  const season = await prisma.redraftSeason.findFirst({
    where: { id: params.seasonId },
    select: { id: true, leagueId: true, sport: true, season: true },
  })
  if (!season) {
    return emptyResult(
      { seasonId: params.seasonId, leagueId: '', sport: '', season: 0, week: params.week },
      'season_not_found',
    )
  }

  // `RedraftSeason.sport` holds config keys ("NCAAFB"), while the slate lists and `SportsGame.sport`
  // speak LeagueSport ("NCAAF") — a college football season was refused as not week-keyed.
  const sport = seasonSportToLeagueSport(season.sport ?? 'NFL') || 'NFL'
  const base = {
    seasonId: season.id,
    leagueId: season.leagueId,
    sport,
    season: season.season,
    week: params.week,
  }

  if (isWeekFinalizerDisabled()) return emptyResult(base, 'finalizer_disabled')

  const isDateWindowed = DATE_WINDOWED_SPORTS.includes(sport)
  if (!WEEK_KEYED_SPORTS.includes(sport) && !isDateWindowed) {
    return emptyResult(base, 'sport_not_week_keyed')
  }

  /*
   * A daily sport's week is seven days from its recorded opener — the SAME anchor and helper
   * the stat sync uses, so the slate and the stats cover the same dates. Resolved before the
   * already-final short circuit so a season with no recorded opener says which fact is
   * missing instead of silently reading an empty slate.
   */
  let dateWindow: { start: Date; end: Date } | null = null
  if (isDateWindowed) {
    // Prime a schedule-derived opener for a season past the curated table (dynasty year 2+).
    await ensureDailySportSeasonStart(sport, season.season, { db: prisma })
    // The stat sync's own resolver, so slate and stats cover the same days — gameweeks for soccer.
    const window = resolveDailySportWeekWindow(sport, season.season, params.week)
    if (!window) return emptyResult(base, 'season_start_unknown')
    dateWindow = { start: new Date(window.start), end: new Date(window.end) }
  }

  const matchups = await prisma.redraftMatchup.findMany({
    where: { seasonId: season.id, week: params.week },
    select: { id: true, status: true, awayRosterId: true },
  })
  const matchupsConsidered = matchups.length
  /*
   * ⚠ A BYE NEVER GOES FINAL. It has no opponent, so `updateMatchupScores` returns before writing
   * it and its status stays 'scheduled' for good. Counting it kept a finished week "not final"
   * forever: the sweep re-sealed it every tick while it sat in the lookback, and reported each
   * re-seal as a week finalized. `advance_week` already judges a week on its non-bye matchups
   * ("All non-bye matchups must be finalized"); this agrees with it.
   *
   * Only an explicit null is a bye. Anything else counts as a real matchup, because the costly
   * mistake runs one way: misreading a bye re-seals a finished week, misreading a real matchup as
   * a bye would skip sealing a week that is not done.
   */
  const contested = matchups.filter((m) => m.awayRosterId !== null)
  // The rule lives in weekSealed.ts, which score-sync also reads, so the two cannot disagree.
  if (isSealedWeek(matchups)) {
    return emptyResult(base, null, {
      alreadyFinal: true,
      matchupsConsidered: contested.length,
      matchupsFinal: contested.length,
    })
  }

  const slate = await readWeekSlate(prisma, {
    sport,
    season: season.season,
    week: params.week,
    seasonType,
    now,
    dateWindow,
  })
  if (slate.games === 0) return emptyResult(base, 'no_games_on_slate', { slate, matchupsConsidered })
  if (slate.unfinished > 0) return emptyResult(base, 'games_not_final', { slate, matchupsConsidered })

  // A partial feed must never close an active date window, even if all known games are final.
  // Window bounds represent Eastern calendar days, while now is an instant.
  const today = easternCalendarDay(now)
  if (dateWindow && today && today < dateWindow.end) {
    return emptyResult(base, 'week_window_open', { slate, matchupsConsidered })
  }

  const lastStart = slate.lastStartTime ? new Date(slate.lastStartTime) : null
  if (lastStart && now.getTime() < lastStart.getTime() + graceMs) {
    return emptyResult(base, 'within_grace_period', { slate, matchupsConsidered })
  }

  const rosters = await prisma.redraftRoster.findMany({
    where: { seasonId: season.id, ...(params.rosterIds ? { id: { in: params.rosterIds } } : {}) },
    select: { id: true },
  })
  const rosterIds = rosters.map((r) => r.id)
  const rosterPlayers = rosterIds.length
    ? await prisma.redraftRosterPlayer.findMany({
        where: { rosterId: { in: rosterIds }, droppedAt: null },
        select: { rosterId: true, playerId: true, playerName: true, position: true, sport: true, slotType: true, team: true },
      })
    : []
  /*
   * ⚠ SEAL THE LINEUP THAT WAS SET FOR THIS WEEK. `slotType` is current state, and this runs
   * twelve hours after the last kickoff — long enough for a manager to have set NEXT week's lineup.
   * `weekLineupSlots.ts` reads the week's own saved lineup and falls back to `slotType`.
   */
  const weekLineups = await loadWeekLineups(prisma, {
    redraftRosterIds: rosterIds,
    season: season.season,
    week: params.week,
  })

  /*
   * ⚠ IN BEST BALL THE BENCH SCORES TOO. The matchup starts each team's best lineup from every
   * active player, so every one of them needs a sealed row — sealing starters only left bench
   * players without a row and the matchup could never go final.
   */
  const league = await prisma.league.findFirst({
      where: { id: season.leagueId },
      select: { bestBallMode: true, leagueVariant: true, leagueType: true, survivorMode: true, platform: true, guillotineMode: true, settings: true },
    })
  const bestBall = leagueIsBestBall(league)

  /*
   * One row per (playerId, sport): the score table is keyed that way, and two managers
   * starting the same player must not be counted as two starters to cover.
   */
  const starters = new Map<string, { playerId: string; playerName?: string | null; sport: string; team: string | null; position: string | null }>()
  const exileStarterKeys = new Set<string>()
  /*
   * 🛑 A DAILY-LINEUP LEAGUE'S STARTERS ARE EVERYONE WHO STARTED ON ANY DAY OF THE WEEK. The daily
   * scorer (`scoreRosterDaily`) needs a sealed weekly row for each of them, so sealing only whoever
   * holds a starter slot now left a player started on Tuesday and benched on Wednesday unsealed — and
   * the matchup never went final. A player dropped this week counts for the days he was here.
   */
  const dailySettings =
    !bestBall && dateWindow && rosterIds.length
      ? await prisma.league.findUnique?.({ where: { id: season.leagueId }, select: { settings: true } })
      : null
  if (dateWindow && dailySettings && isDailyLineupScoringEnabled(dailySettings.settings, sport)) {
    const days = daysInWindow(dateWindow)
    const dailyLineups = await loadDailyLineups(prisma, { redraftRosterIds: rosterIds, window: dateWindow })
    const weekPlayers = await prisma.redraftRosterPlayer.findMany({
      where: { rosterId: { in: rosterIds }, ...droppedInWindow(dateWindow) },
      select: { rosterId: true, playerId: true, playerName: true, position: true, sport: true, slotType: true, team: true, addedAt: true, droppedAt: true },
    })
    for (const p of weekPlayers) {
      const started = daysOnRoster(p, days).some((day) =>
        countsTowardScore(dailySlotFor(dailyLineups, p.rosterId, p.playerId, day) ?? weekSlotType(p, weekLineups), false),
      )
      if (started) starters.set(`${p.sport}::${p.playerId}`, { playerId: p.playerId, playerName: p.playerName, sport: p.sport, team: p.team ?? null, position: p.position ?? null })
    }
  } else {
    /*
     * ⚠ THE SEAL COVERS THE ROSTER THAT IS SCORED: the week's roster as of each player's lock
     * (`bestBallWeekRoster.ts`), which keeps a player dropped after his game. Sealing the current roster
     * instead left the dropped player's row unsealed — and the matchup, which scores him, could never go
     * final. Best ball seals exactly those rows. A weekly-lineup league scores by the same rule
     * (`loadWeekRosterRows`, 2026-11-30), so his row is added to the current starters: without it, one
     * starter released after his game held the week open for good and the season stopped there (2026-12-24).
     */
    const heldRows = rosterIds.length
      ? await loadBestBallWeekRosterRows(prisma, {
          rosterIds,
          sport,
          season: season.season,
          week: params.week,
          platform: league?.platform ?? null,
          settings: league?.settings ?? null,
        })
      : []
    const sealRows = bestBall ? heldRows : [...rosterPlayers, ...heldRows.filter((p) => p.droppedAt != null)]
    for (const p of sealRows) {
      if (!countsTowardScore(weekSlotType(p, weekLineups), bestBall)) continue
      const row = p as { playerName?: string | null; team?: string | null; position?: string | null }
      starters.set(`${p.sport}::${p.playerId}`, { playerId: p.playerId, playerName: row.playerName, sport: p.sport, team: row.team ?? null, position: row.position ?? null })
    }
  }
  // Closed Exile lineups are separate from the main league roster. They must
  // participate in the same slate and coverage proof before their score can
  // be finalized; otherwise an Exile manager could be stranded indefinitely.
  if (league?.survivorMode && isNativePlatform(league.platform)) {
    const entries = await prisma.exileWeeklyEntry.findMany({
      where: { leagueId: season.leagueId, week: params.week },
      select: { submittedLineup: true },
    })
    for (const entry of entries) {
      const roster = readExileRoster(entry.submittedLineup)
      if (!roster) continue
      // The Exile rollover can lag the common score-sync cron. Never seal the
      // week before that saved lineup becomes immutable.
      if (!roster.closedAt && roster.players.some(player => player.slot !== 'BENCH')) {
        return emptyResult(base, 'exile_roster_open', { slate, matchupsConsidered })
      }
      if (!roster.closedAt) continue
      for (const player of roster.players) {
        if (player.slot === 'BENCH') continue
        const key = `${sport}::${player.id}`
        starters.set(key, { playerId: player.id, sport, team: null, position: null })
        exileStarterKeys.add(key)
      }
    }
  }
  if (starters.size === 0) {
    return emptyResult(base, 'no_starters', { slate, matchupsConsidered })
  }

  const bySport = new Map<string, string[]>()
  for (const s of starters.values()) {
    const list = bySport.get(s.sport) ?? []
    list.push(s.playerId)
    bySport.set(s.sport, list)
  }

  const existing = new Set<string>()
  let sealedRows = 0
  for (const [playerSport, playerIds] of bySport) {
    const rows = await prisma.playerWeeklyScore.findMany({
      where: {
        week: params.week,
        season: season.season,
        sport: playerSport,
        playerId: { in: playerIds },
      },
      select: { playerId: true, sport: true, isFinalized: true },
    })
    for (const row of rows) {
      existing.add(`${row.sport}::${row.playerId}`)
      if (row.isFinalized) sealedRows++
    }
  }

  const startersWithStats = existing.size
  const coverage = startersWithStats / starters.size
  // With no head-to-head rows there is no matchup status to mark a prior
  // seal. Do not refresh an elapsed Survivor week again on every tick.
  if (sport === 'NBA' && league?.survivorMode && isNativePlatform(league.platform) &&
      matchupsConsidered === 0 && sealedRows === starters.size && startersWithStats === starters.size) {
    return emptyResult(base, null, { alreadyFinal: true, slate, starters: starters.size, startersWithStats, coverage })
  }
  // The ordinary 80% floor permits verified league starters with no box row
  // to be recorded as DNP zeroes. Exile has a smaller pool and no independent
  // participation proof yet; missing rows must remain pending, never be
  // converted into a token-deciding zero by the main-league coverage ratio.
  if ([...exileStarterKeys].some(key => !existing.has(key))) {
    return emptyResult(base, 'exile_stat_missing', {
      slate, matchupsConsidered, starters: starters.size, startersWithStats, coverage,
    })
  }
  const missing = [...starters.values()].filter((s) => !existing.has(`${s.sport}::${s.playerId}`))

  /*
   * 🛑 THE FLOOR FORGIVES A SHARE, NOT A GAME. Before any zero is written, every missing player must be
   * a provable non-appearance — see `weekStatEvidence.ts` and the header's fourth condition. Run on a
   * dry run too: `finalizeWeekWithRefresh` asks a dry run whether the week is ready.
   *
   * Asked BEFORE the floor only when `allowProvenNonAppearanceBelowFloor` could use the answer; the
   * ordinary below-floor refusal stays the cheap one it always was.
   */
  // College sync writes explicit rows for verified byes/non-appearances. A missing college
  // row therefore means missing identity or ingestion evidence, never a zero to invent.
  const belowFloor = coverage < (sport === 'NCAAF' ? 1 : coverageFloor)
  const mayExcuseFloor = belowFloor && params.allowProvenNonAppearanceBelowFloor === true && sport !== 'NCAAF' && missing.length > 0
  if (belowFloor && !mayExcuseFloor) {
    return emptyResult(base, 'stat_coverage_below_floor', {
      slate,
      matchupsConsidered,
      starters: starters.size,
      startersWithStats,
      coverage,
    })
  }
  // A college team can play multiple times or have finals week off. A teammate's
  // weekly score alone cannot distinguish either case from a partial box.
  const college = sport === 'NCAAB' && dateWindow && missing.length && league && isNativePlatform(league.platform)
    ? await classifyCollegeWeek(prisma, season.season, dateWindow, missing, now)
    : null
  const evidence = college ? { collegeEvidence: college.counts } : {}
  const { verdicts, gapTeams } = college ?? await classifyMissingStatPlayers(prisma as never, {
    sport,
    season: season.season,
    week: params.week,
    dateWindow,
    missing,
    now,
  })
  if (mayExcuseFloor && !missing.every((m) => PROVEN_NON_APPEARANCE.has(verdicts.get(`${m.sport}::${m.playerId}`) as MissingStatVerdict))) {
    return emptyResult(base, 'stat_coverage_below_floor', {
      slate,
      matchupsConsidered,
      starters: starters.size,
      startersWithStats,
      coverage,
    })
  }
  const verdictOf = (m: { sport: string; playerId: string }): MissingStatVerdict | undefined => verdicts.get(`${m.sport}::${m.playerId}`)
  const gapPlayers = missing.filter((m) => {
    const v = verdictOf(m)
    return v != null && MISSING_STAT_BLOCKING_VERDICTS.has(v)
  })
  // Measured from the end of the grace period: before it, waiting is the ordinary state.
  const gapAnchor = lastStart ? lastStart.getTime() + graceMs : dateWindow ? dateWindow.end.getTime() : null
  const gapCapReached =
    !college && gapPlayers.length > 0 && gapAnchor != null && now.getTime() >= gapAnchor + (params.statGapSealMs ?? WEEK_STAT_GAP_SEAL_MS)
  if (gapCapReached && !params.dryRun) {
    await recordStatGapEscalation(
      prisma,
      {
        leagueId: season.leagueId,
        seasonId: season.id,
        season: season.season,
        week: params.week,
        sport,
        teams: [...gapTeams].sort(),
        playerIds: gapPlayers.map((m) => m.playerId),
      },
      WEEK_STAT_GAP_SEALED_ACTION,
    )
  }
  if (gapPlayers.length > 0 && !gapCapReached) {
    const escalateMs = params.statGapEscalateMs ?? WEEK_STAT_GAP_ESCALATE_MS
    const escalated = gapAnchor != null && now.getTime() >= gapAnchor + escalateMs
    const statGapTeams = [...gapTeams].sort()
    const statGapPlayerIds = gapPlayers.map((m) => m.playerId)
    if (escalated && !params.dryRun) {
      await recordStatGapEscalation(prisma, {
        leagueId: season.leagueId,
        seasonId: season.id,
        season: season.season,
        week: params.week,
        sport,
        teams: statGapTeams,
        playerIds: statGapPlayerIds,
      })
    }
    return emptyResult(base, escalated ? 'game_stats_missing_escalated' : 'game_stats_missing', {
      slate,
      matchupsConsidered,
      starters: starters.size,
      startersWithStats,
      coverage,
      statGapPlayerIds,
      statGapTeams,
      ...evidence,
    })
  }
  // Past the cap the gap players seal at 0 too — reported here, never folded silently into the zeros.
  const unverifiedZeroPlayerIds = missing
    .filter((m) => {
      const v = verdictOf(m)
      return v === 'unplaced' || (gapCapReached && v != null && MISSING_STAT_BLOCKING_VERDICTS.has(v))
    })
    .map((m) => m.playerId)
  const unverified = unverifiedZeroPlayerIds.length > 0 ? { unverifiedZeroPlayerIds } : {}

  if (params.dryRun) {
    return {
      ...base,
      finalized: false,
      alreadyFinal: false,
      refusal: null,
      slate,
      starters: starters.size,
      startersWithStats,
      coverage,
      rowsFinalized: 0,
      zeroRowsWritten: 0,
      zeroedPlayerIds: missing.map((m) => m.playerId),
      matchupsFinal: 0,
      matchupsConsidered,
      ...evidence,
      ...unverified,
    }
  }

  /*
   * The zero row is written EMPTY (`stats: {}`), not as a fabricated stat line: it records
   * "the week closed and this starter has no box score", which scores 0 through the same
   * engine every other row goes through. An empty map is also how a human tells a sealed
   * non-appearance apart from a real 0.0 performance later.
   */
  let zeroRowsWritten = 0
  if (missing.length > 0) {
    const created = await prisma.playerWeeklyScore.createMany({
      data: missing.map((m) => ({
        playerId: m.playerId,
        sport: m.sport,
        week: params.week,
        season: season.season,
        stats: {},
        fantasyPts: 0,
        isFinalized: true,
      })),
      skipDuplicates: true,
    })
    zeroRowsWritten = created.count
  }

  let rowsFinalized = 0
  for (const [playerSport, playerIds] of bySport) {
    const updated = await prisma.playerWeeklyScore.updateMany({
      where: {
        week: params.week,
        season: season.season,
        sport: playerSport,
        playerId: { in: playerIds },
        isFinalized: false,
      },
      data: { isFinalized: true },
    })
    rowsFinalized += updated.count
    // The week's recorded positions freeze with its scores (lib/bestball/weekPositions.ts).
    await freezeWeekPositions(prisma as never, { sport: playerSport, season: season.season, week: params.week }, playerIds)
  }

  await recalc(season.id, params.week)

  const after = await prisma.redraftMatchup.findMany({
    where: { seasonId: season.id, week: params.week },
    select: { status: true },
  })
  const matchupsFinal = after.filter((m) => m.status === 'final').length

  if (matchupsFinal > 0 && matchupsFinal === after.length) {
    try {
      await (deps.enqueueTankingScan ?? enqueueTankingScan)(season.leagueId, params.week, season.id)
    } catch (error) {
      // A failed scan must not undo a completed scoring week; it releases its marker and the next run retries.
      console.error('[weekFinalizer] Tanking scan failed', { leagueId: season.leagueId, week: params.week, error })
    }
    /*
     * The result push, on the same gate: every game final, so a week this function refused (or
     * only partly scored) never announces a score. The notifier dedupes per person per week, so the
     * scheduled re-runs of an already-closed week cannot repeat it.
     */
    try {
      const notify =
        deps.notifyResults ?? (await import('./nativeResultNotify')).notifyNativeWeekResults
      await notify({ prisma, seasonId: season.id, week: params.week })
    } catch (error) {
      console.error('[weekFinalizer] Unable to send result push', {
        leagueId: season.leagueId,
        week: params.week,
        error: error instanceof Error ? error.message : String(error),
      })
    }
    /*
     * The week's storyline on the League page (lib/redraft/weeklyStoryline.ts), on the same all-final gate, so it is
     * written from settled results only. Idempotent per week: a re-run rewrites the same row.
     */
    try {
      const write = deps.writeStoryline ?? (await import('./weeklyStoryline')).writeNativeWeeklyStoryline
      const written = await write(prisma, season.id, params.week)
      // And to the league chat, once, the moment the week is final (./weeklyStoryline.ts). Not when a test
      // supplied its own writer and no poster: the real poster reads the database.
      const post = deps.postStoryline ?? (deps.writeStoryline ? null : (await import('./weeklyStorylineChat')).postNativeWeeklyStorylineToChat)
      if (written && post) await post(prisma, season.id, params.week)
    } catch (error) {
      console.error('[weekFinalizer] Unable to write the weekly storyline', {
        leagueId: season.leagueId,
        week: params.week,
        error: error instanceof Error ? error.message : String(error),
      })
    }
    /*
     * The healthy alternative to tanking: a manager whose team is now mathematically out of the race
     * hears once a season that a rebuild plan is waiting. Same all-final gate as the result push, so
     * standings are settled before anyone is called out of it.
     */
    try {
      const notify =
        deps.notifyRebuildPlans ?? (await import('@/lib/trade-intel/rebuildPlanNotice')).notifyRebuildPlans
      await notify({ prisma, seasonId: season.id })
    } catch (error) {
      console.error('[weekFinalizer] Unable to send rebuild plan notices', {
        leagueId: season.leagueId,
        week: params.week,
        error: error instanceof Error ? error.message : String(error),
      })
    }
    /*
     * Clinched or eliminated, by Season Outlook's own arithmetic, once a season per manager. Same all-final
     * gate, and after the rebuild notice so a manager already told they are out is not told twice.
     */
    try {
      const notify =
        deps.notifyPlayoffStatus ?? (await import('./playoffStatusNotify')).notifyNativePlayoffStatus
      await notify({ prisma, seasonId: season.id })
    } catch (error) {
      console.error('[weekFinalizer] Unable to send playoff status notices', {
        leagueId: season.leagueId,
        week: params.week,
        error: error instanceof Error ? error.message : String(error),
      })
    }
    /*
     * Settle the league chat's prediction polls on this week's matchups (lib/league-chat/
     * predictionPolls.ts). Idempotent and never throws; the leaderboard read re-runs it anyway.
     */
    try {
      const resolve =
        deps.resolvePredictions ??
        (await import('@/lib/league-chat/predictionPolls')).resolvePredictionPollsForLeague
      await resolve({ prisma, leagueId: season.leagueId })
    } catch (error) {
      console.error('[weekFinalizer] Unable to resolve prediction polls', {
        leagueId: season.leagueId,
        week: params.week,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  return {
    ...base,
    finalized: true,
    alreadyFinal: false,
    refusal: null,
    slate,
    starters: starters.size,
    startersWithStats,
    coverage,
    rowsFinalized,
    zeroRowsWritten,
    zeroedPlayerIds: missing.map((m) => m.playerId),
    matchupsFinal,
    matchupsConsidered: after.length,
    ...evidence,
    ...unverified,
  }
}

/**
 * The escalation's commissioner-visible half: one league-log row per season-week (`week_stat_gap`,
 * commissioner-only in `lib/league-log/leagueLog.ts`). Deduped on its entity id, so the five-minute
 * sweep re-refusing the same week cannot spam the log. Never throws: telemetry failing must not turn a
 * refusal into a crash, and the refusal reason itself already carries the escalation.
 */
async function recordStatGapEscalation(
  prisma: PrismaClient,
  args: { leagueId: string; seasonId: string; season: number; week: number; sport: string; teams: string[]; playerIds: string[] },
  actionType: string = WEEK_STAT_GAP_ACTION,
): Promise<void> {
  try {
    const entityId = `${args.seasonId}:${args.week}`
    const already = await prisma.leagueAuditLog.findFirst({
      where: { leagueId: args.leagueId, actionType, entityId },
      select: { id: true },
    })
    if (already) return
    await prisma.leagueAuditLog.create({
      data: {
        leagueId: args.leagueId,
        userId: null,
        actionType,
        entityType: 'redraft_week',
        entityId,
        afterState: { teams: args.teams, playerIds: args.playerIds.slice(0, 100) },
        metadata: { season: args.season, week: args.week, sport: args.sport, teams: args.teams.length, players: args.playerIds.length },
      },
    })
  } catch (error) {
    console.error('[weekFinalizer] Unable to record the stat-gap escalation', {
      leagueId: args.leagueId,
      week: args.week,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

export type FinalizeCompletedWeeksParams = {
  seasonId: string
  /** The week the schedule says is current; weeks at or before it are candidates. */
  throughWeek: number
  lookbackWeeks?: number
  seasonType?: 'regular' | 'postseason'
  graceMs?: number
  coverageFloor?: number
  dryRun?: boolean
}

/**
 * Seal one week, the way the sweep does it: refresh a ready date-windowed week's stats once before
 * sealing, and retry once after a backfill when coverage is the only thing short.
 *
 * Extracted from `finalizeCompletedWeeksForSeason` so the playoff scorer seals its weeks by the
 * same rules. A playoff week has no `RedraftMatchup` rows, so the sweep — which finds its weeks
 * from open matchups — never reached one, and a second copy of this logic would drift.
 */
export async function finalizeWeekWithRefresh(
  params: FinalizeRedraftWeekParams,
  deps: WeekFinalizerDeps = {},
): Promise<WeekFinalizeResult> {
  const attempt = (dryRun = params.dryRun) => finalizeRedraftWeek({ ...params, dryRun }, deps)

  /*
   * 🛑 A DAILY-SPORT WEEK WAS SEALED WITHOUT ITS LAST DAY. Its stats arrive only from the daily
   * ingest (07:00 UTC, "yesterday and the day before"), and score-sync refreshes only the week the
   * calendar calls current. A Monday puck at or after 00:00 UTC moves the calendar on, so the
   * Tuesday ingest that brings Monday's box scores never reached that week — and coverage was
   * already above the floor from Tuesday–Sunday, so it sealed with Monday's players at zero.
   * Every week from November, when an 8pm ET puck is past midnight UTC.
   *
   * So a date-windowed week that is READY to seal is refreshed once, first. The seal waits out a
   * grace period after its last game, which is past that morning's ingest. A dry run answers
   * "ready?" with the same checks a real attempt makes; on a refusal it IS the answer, so a week
   * that is not ready costs no extra reads. NFL is untouched: its last game is scored live.
   */
  let result: WeekFinalizeResult
  if (deps.syncWeekStats && !params.dryRun) {
    const probe = await attempt(true)
    const readyToSeal = probe.refusal === null && !probe.alreadyFinal
    if (readyToSeal && DATE_WINDOWED_SPORTS.includes(probe.sport)) {
      try {
        await deps.syncWeekStats({ seasonId: params.seasonId, week: params.week })
      } catch {
        // A failed refresh seals on the stats already held, as it did before this pass existed.
      }
    }
    result = readyToSeal ? await attempt() : probe
  } else {
    result = await attempt()
  }

  /*
   * 🛑 ONE RETRY, AND ONLY FOR THE ONE REFUSAL A BACKFILL CAN ANSWER.
   *
   * `stat_coverage_below_floor` on a PAST week is the signature of stats nobody has
   * fetched, not of a week that should stay open — score-sync only ever reconciles the
   * current week, so an older one keeps whatever coverage it had when it was current.
   * Measured in production 2026-09-24 on the one native league that has played: week 2
   * sat at 86/90 (95.6%) while week 1 sat at 62/90 (69%), and because the roller advances
   * from `currentWeek`, that week 1 held the whole season on week 1.
   *
   * ⚠ FETCHING FIRST AND ASKING AFTERWARDS WOULD BE THE EXPENSIVE VERSION. The other
   * refusals — unfinished slate, inside the grace period, no starters — are not about
   * missing rows, and a week that seals on the first attempt costs nothing extra. A week
   * that can never reach the floor costs one backfill per tick until it falls out of the
   * lookback window, which is what bounds this.
   */
  // A missing game box score is exactly what a backfill can answer too.
  const backfillable =
    result.refusal === 'stat_coverage_below_floor' ||
    result.refusal === 'game_stats_missing' ||
    result.refusal === 'game_stats_missing_escalated'
  if (backfillable && deps.syncWeekStats && !params.dryRun) {
    try {
      const backfill = await deps.syncWeekStats({ seasonId: params.seasonId, week: params.week })
      /*
       * The fresh fetch is what makes a below-floor seal safe (see `allowProvenNonAppearanceBelowFloor`):
       * only when it returned provider lines for this league's players may a starter still without a
       * row be read as a proven non-appearance. A refused or empty fetch keeps the floor absolute.
       */
      const freshLines = (backfill && typeof backfill.providerRows === 'number' ? backfill.providerRows : 0) > 0
      result = await finalizeRedraftWeek(
        { ...params, allowProvenNonAppearanceBelowFloor: freshLines && !backfill?.rateLimited },
        deps,
      )
      /*
       * ⚠ REPORT THE CAUSE THAT IS TRUE. A spent quota makes the provider hand back an empty
       * payload, so the retry's coverage is the same number for a completely different
       * reason — and `stat_coverage_below_floor` sends the next reader to the roster. Only
       * relabel when the week is still refusing for coverage: a week that sealed anyway, or
       * one blocked on its slate, is not a quota story.
       */
      if (backfill?.rateLimited && result.refusal === 'stat_coverage_below_floor') {
        result = { ...result, refusal: 'provider_rate_limited' }
      }
    } catch {
      // A provider gap leaves the original refusal standing rather than inventing coverage.
    }
  }

  return result
}

/**
 * Sweep the weeks that should already be closed.
 *
 * ⚠ IT LOOKS BACKWARD ON PURPOSE. Score-sync only ever reconciles the week the schedule
 * calls current, so a week that missed its window stayed open forever — and one open week
 * blocks `advance_week` for the rest of the season. The lookback is bounded so a long-dead
 * league cannot turn one tick into a full-season replay.
 */
export async function finalizeCompletedWeeksForSeason(
  params: FinalizeCompletedWeeksParams,
  deps: WeekFinalizerDeps = {},
): Promise<{ results: WeekFinalizeResult[]; finalized: number; refusals: Record<string, number> }> {
  const prisma = deps.prisma ?? (defaultPrisma as unknown as PrismaClient)
  const lookback = params.lookbackWeeks ?? WEEK_FINALIZE_LOOKBACK_WEEKS
  const earliest = Math.max(1, params.throughWeek - lookback)

  const open = await prisma.redraftMatchup.findMany({
    where: {
      seasonId: params.seasonId,
      week: { gte: earliest, lte: params.throughWeek },
      status: { not: 'final' },
      // A bye never goes final (see `finalizeRedraftWeek`), so it must not hold its week open.
      awayRosterId: { not: null },
      // Weeks before a late-starting league existed are sealed when they load, never this sweep's to
      // settle (lib/redraft/preLeagueWeeks.ts).
      type: { not: PRE_LEAGUE_MATCHUP_TYPE },
    },
    select: { week: true },
  })

  /*
   * 🛑 PLUS THE OLDEST OPEN WEEK BEHIND THE WINDOW — ONE, NOT ALL. A week that was still refusing when
   * it aged out of the lookback was never looked at again, and one open week blocks `advance_week` for
   * the rest of the season. Measured 2026-10-25: the live NHL season's week 1 had refused for coverage
   * every tick since it ended, and would leave the window on 27 Oct with `currentWeek` still 1. Taking
   * the single oldest keeps the bound: a long-dead league costs one extra week per tick, never a replay.
   */
  if (earliest > 1) {
    const stale = await prisma.redraftMatchup.findFirst({
      where: { seasonId: params.seasonId, week: { lt: earliest }, status: { not: 'final' }, awayRosterId: { not: null }, type: { not: PRE_LEAGUE_MATCHUP_TYPE } },
      orderBy: { week: 'asc' },
      select: { week: true },
    })
    if (stale) open.push(stale)
  }

  const weeks = [...new Set(open.map((m) => m.week))].sort((a, b) => a - b)

  const results: WeekFinalizeResult[] = []
  const refusals: Record<string, number> = {}
  let finalized = 0

  for (const week of weeks) {
    const result = await finalizeWeekWithRefresh(
      {
        seasonId: params.seasonId,
        week,
        seasonType: params.seasonType,
        graceMs: params.graceMs,
        coverageFloor: params.coverageFloor,
        dryRun: params.dryRun,
      },
      deps,
    )

    results.push(result)
    if (result.finalized) finalized += 1
    if (result.refusal) refusals[result.refusal] = (refusals[result.refusal] ?? 0) + 1
  }

  return { results, finalized, refusals }
}
