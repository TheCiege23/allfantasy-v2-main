/**
 * The games of one fantasy week, from `SportsGame`, as the week finalizer and the lineup lock both
 * need them: one row per fixture from the freshest feed, and — for a daily sport — selected by the
 * week's EASTERN-DAY date window rather than the feed's `week` column.
 *
 * Extracted from `readWeekSlate` (weekFinalizer.ts) so the lineup lock reads EXACTLY the games the
 * finalizer closes a week on; a lock that saw a different slate could leave a player movable after
 * a game the week is scored on. Kept free of the scoring engine so the lock can import it.
 */
import type { PrismaClient } from '@prisma/client'
import { LIVE_SCORE_SOURCES, pickFreshestSourceRows } from '@/lib/scores/liveSourceSelection'
import { easternCalendarDay } from '@/lib/sports-data/easternGameDay'
import { ncaafWeekOneStart } from '@/lib/season-week/ncaafWeekOneStart'
import { readVerifiedNcaafWeek13 } from '@/lib/sports-data/officialSurvivorScoringSchedule'

/**
 * Sports whose week is a DATE WINDOW, closed by the same seven days the stat sync aggregates.
 *
 * 🛑 THE WINDOW COMES FROM A RECORDED SEASON OPENER, NEVER A GUESS. `resolveDailySportSeasonStart`
 * returns null for a season nobody has written down, and this refuses with
 * `season_start_unknown` rather than anchoring on January 1 — a guessed anchor does not fail
 * loudly, it assigns every game to the wrong week and seals confidently wrong scores.
 *
 * ⚠ NBA JOINED 2026-09-25, BEFORE ITS OPENER, BECAUSE WAITING IS NOT SAFE. Without it every NBA
 * week refused `sport_not_week_keyed`, so no NBA league could ever leave week 1. It is added ahead
 * of 2026-10-20 because the sweep only looks back `WEEK_FINALIZE_LOOKBACK_WEEKS`: added after
 * calendar week 4, week 1 is outside every sweep, never seals, and the roller never moves off it.
 * NBA runs exactly NHL's path: TheSportsDB rows in `SportsGame` (a ranked feed; `split` season
 * style, so the whole 2026-27 season files under 2026), `FT`/`AOT` read as final, and a Tuesday
 * opener in `dailySportSeasonStarts.ts`. What it has NOT had is a real NBA slate, because the
 * season has not started. A WHOLESALE failure refuses by name (`no_games_on_slate`,
 * `stat_coverage_below_floor`) rather than sealing zeros; a partial one below the 20% the
 * coverage floor tolerates would not, which is why the first NBA weeks deserve a read.
 *
 * MLB stats are Rolling Insights box scores, normalized per game by `mlbStatNormalization.ts`.
 * Its regular-season opener is recorded for 2026 and 2027. Its complete season slate is read
 * from the RI cache below; TheSportsDB continues to provide live game scores in SportsGame.
 *
 * ⚠ SOCCER JOINED 2026-09-28, mid-season, with GAMEWEEKS rather than seven-day arithmetic: its
 * windows skip the international breaks, which hold no game and would otherwise never seal
 * (`resolveDailySportWeekWindow` in dailySportSeasonStarts.ts). Its slate is the Rolling Insights
 * schedule (below), because its pool is EPL + La Liga + Serie A and `SportsGame` holds only the EPL
 * (TheSportsDB) plus stale MLS rows (espn_live).
 */
export const DATE_WINDOWED_SPORTS: readonly string[] = ['NHL', 'NBA', 'NCAAB', 'MLB', 'SOCCER']

/**
 * Date-windowed sports whose slate comes from the Rolling Insights season schedule
 * (lib/sports-data/riSeasonSchedule.ts), because every schedule in `SportsGame` is INCOMPLETE for
 * them. NCAAB, measured 2026-09-24: thesportsdb 2025-26 stops at a 3,000-game cap on 02-04, and
 * week 1 lists 243 games against 310 in our game logs; RI's schedule matches the logs exactly.
 * A slate short a game can seal a week whose stats miss that game — so for these sports an
 * unsynced schedule is an EMPTY slate, which refuses, never a fallback to the partial feeds.
 *
 * MLB only stores an RI slate with at least 2,430 distinct regular games, so a partial response
 * cannot seal a week early. An unpublished next season stays unsynced and refuses finalization.
 *
 * SOCCER, measured 2026-09-28: every one of the 133 games with stat lines is `completed` in the
 * Rolling Insights schedules for EPL, La Liga and Serie A, and every game completed since stats began
 * (25 Aug) has lines. `SportsGame` carries only the EPL, so a La Liga or Serie A game would be missed.
 */
export const RI_SCHEDULE_SLATE_SPORTS: readonly string[] = ['NCAAB', 'SOCCER', 'MLB']

export type WeekGameRow = {
  status: string | null
  startTime: Date | null
  source: string | null
  fetchedAt: Date | null
  season: number | null
  week: number | null
  homeTeam: string | null
  awayTeam: string | null
  seasonType?: string | null
}

/**
 * How far before a week's earliest labelled regular-season game an UNLABELLED row may start and still
 * be taken as that week's game. A regular week spans at most about six days (Wednesday to Monday);
 * a preseason game that carries the same week number is about a month earlier (NFL 2026: preseason
 * week 3 was Aug 21-24, regular week 3 Sep 24-29).
 */
const UNLABELLED_ROW_LEAD_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Drop unlabelled rows that belong to a different part of the season than the week's labelled games.
 *
 * 🛑 A STALE FEED WON A SEALED WEEK ON ROWS THAT WERE NOT IN IT. `NULL` joins the regular slate by
 * design (rows predating the column are overwhelmingly regular season), but `espn_live` — written
 * only while a human has /live open — stores EVERY row unlabelled, preseason included, and the
 * preseason reuses week numbers. Measured on production 2026-09-29: for NFL week 3 it held 32 rows
 * (16 preseason + 16 regular) while each fresh feed held its 16 regular rows. Coverage-before-rank
 * in `pickFreshestSourceRows` then disqualified every fresh feed (16 < 0.8 × 32) and handed the week
 * to `espn_live`, whose Monday game was three hours stale and still `in_progress` — so a week whose
 * games were all final refused `games_not_final` until that feed aged out six hours later. The same
 * read decides the lineup lock.
 *
 * The anchor comes from the rows themselves: the earliest game any feed LABELS regular this week.
 * An unlabelled row more than `UNLABELLED_ROW_LEAD_MS` before it is another part of the season. With
 * no labelled row at all there is nothing to measure against, and every row is kept, as before.
 */
export function dropUnlabelledRowsFromAnotherPhase<T extends { seasonType?: string | null; startTime: Date | null }>(
  rows: T[],
): T[] {
  let anchor: number | null = null
  for (const row of rows) {
    if (row.seasonType !== 'regular' || !row.startTime) continue
    const t = row.startTime.getTime()
    if (anchor == null || t < anchor) anchor = t
  }
  if (anchor == null) return rows
  const earliestAllowed = anchor - UNLABELLED_ROW_LEAD_MS
  return rows.filter((row) => row.seasonType != null || !row.startTime || row.startTime.getTime() >= earliestAllowed)
}

export async function readWeekGames(
  prisma: PrismaClient,
  args: {
    sport: string
    season: number
    week: number
    seasonType: 'regular' | 'postseason'
    now?: Date
    /** A daily sport's week, as the Eastern-day window the stat sync aggregates over. */
    dateWindow?: { start: Date; end: Date } | null
  },
): Promise<WeekGameRow[]> {
  const windowed = args.dateWindow ?? null
  if (!windowed && args.sport === 'NCAAF' && args.seasonType === 'regular' && args.season === 2026 && args.week === 13) {
    const verified = await readVerifiedNcaafWeek13(prisma as never)
    if (verified) return verified.map(game => ({
      status: game.status, startTime: game.startTime ? new Date(game.startTime) : null,
      source: 'espn_fbs_scoreboard', fetchedAt: null, season: args.season, week: args.week, seasonType: 'regular',
      homeTeam: game.homeTeam ?? null, awayTeam: game.awayTeam ?? null,
    }))
  }
  /*
   * 🛑 THE WINDOW IS EASTERN DAYS, AND `startTime` IS A UTC INSTANT — SELECTING ON THE INSTANT
   * PUTS A THIRD OF THE SEASON IN THE WRONG WEEK.
   *
   * `player_game_stats.game_date` stores the EASTERN calendar day a game was played (#1194),
   * and the stat sync buckets by it. A slate that filtered `startTime` against the same bounds
   * would bucket by UTC instead, and the two halves would disagree about which games belong to
   * the week. Measured on production 2026-09-24: 957 of 1,415 NHL 2026 games — 67.6% — start
   * after UTC midnight, because a 7-10pm Eastern puck drop is the NEXT UTC day. Week 1 holds
   * 42 games by UTC instant against 43 by Eastern day.
   *
   * ⚠ THE UTC WINDOW MISSES GAMES RATHER THAN OVER-COUNTING THEM, WHICH IS THE WORSE
   * DIRECTION: a slate short one game can report itself complete and SEAL a week whose stats
   * include a game it never checked. (An earlier note here said 39, from a SQL check that
   * converted the wrong way — `startTime` is `timestamp without time zone`, so
   * `AT TIME ZONE 'America/New_York'` INTERPRETS it as Eastern and shifts it TO UTC. Declare
   * the column UTC first: `(x AT TIME ZONE 'UTC') AT TIME ZONE 'America/New_York'`.)
   *
   * So the query over-selects by six hours and the exact membership test happens below, on
   * `easternCalendarDay` — the same helper, and therefore the same DST handling, that wrote
   * those `game_date` values.
   */
  const EASTERN_OVERSELECT_MS = 6 * 60 * 60 * 1000
  const weekOneStart = args.sport === 'NCAAF' && args.seasonType === 'regular' && args.week === 1
    ? ncaafWeekOneStart(args.season)
    : null
  const rawRows = (await prisma.sportsGame.findMany({
    where: {
      sport: args.sport,
      season: args.season,
      ...(windowed
        ? { startTime: { gte: windowed.start, lt: new Date(windowed.end.getTime() + EASTERN_OVERSELECT_MS) } }
        : { week: args.week }),
      // Only ranked feeds may answer: an unranked one (cfbd donates kickoff times and has no
      // live status at all) would contribute permanent "unfinished" rows.
      source: { in: [...LIVE_SCORE_SOURCES] },
      /*
       * Same discriminator the live provider uses: preseason week 1 and regular week 1
       * share a number, and rows predating the column are overwhelmingly regular season,
       * so NULL joins the regular slate and never the postseason one.
       */
      ...(args.seasonType === 'regular'
        ? { OR: [{ seasonType: 'regular' }, { seasonType: null }] }
        : { seasonType: args.seasonType }),
    },
    select: {
      status: true,
      startTime: true,
      source: true,
      fetchedAt: true,
      season: true,
      week: true,
      homeTeam: true,
      awayTeam: true,
      seasonType: true,
      ...(windowed && ['NBA', 'NHL'].includes(args.sport) ? { raw: true } : {}),
    },
  })) as WeekGameRow[]

  /*
   * ⚠ A WINDOWED READ MUST DROP `week` BEFORE SELECTION, OR THE NOISE BECOMES THE GROUPING.
   * `pickFreshestSourceRows` slices on `season:week` and picks one source PER SLICE. NHL rows
   * inside one seven-day window carry several of those junk week values, so the selection
   * would split the window into arbitrary groups. Rows with a null week share a single slice —
   * which that module documents as the original whole-call behaviour, and is exactly right for
   * a caller that did not group by week in the first place.
   */
  // A date-windowed read cannot pick up another phase's games by week number, so only a week-keyed
  // regular read needs the phase check (a postseason read selects its own label and no NULLs).
  // Apply the verified NCAAF cutoff before feed selection so mislabeled August games cannot inflate a feed's coverage.
  const inScoringWeek = weekOneStart
    ? rawRows.filter((row) => !row.startTime || row.startTime >= weekOneStart)
    : rawRows
  const inWindow = windowed
    ? inScoringWeek.filter((row) => {
        const day = easternCalendarDay(row.startTime)
        return day != null && day >= windowed.start && day < windowed.end
      })
    : args.seasonType === 'regular'
      ? dropUnlabelledRowsFromAnotherPhase(inScoringWeek)
      : inScoringWeek
  const selectable: WeekGameRow[] = windowed ? inWindow.map((row) => {
    // The scoreboard keeps abbreviations for cached UI filters. Its original
    // full names match the RI roster identities used by NBA/NHL lineup locks.
    const { raw, ...base } = row as WeekGameRow & { raw?: { homeTeamFull?: unknown; awayTeamFull?: unknown } | null }
    const fullNames = row.source === 'espn_live' && ['NBA', 'NHL'].includes(args.sport)
    return { ...base, week: null,
      homeTeam: fullNames && typeof raw?.homeTeamFull === 'string' && raw.homeTeamFull.trim() ? raw.homeTeamFull : row.homeTeam,
      awayTeam: fullNames && typeof raw?.awayTeamFull === 'string' && raw.awayTeamFull.trim() ? raw.awayTeamFull : row.awayTeam }
  }) : inWindow
  // A week read wants the whole slate, not the freshest partial one — see `coverageBarIncludesStale`.
  return pickFreshestSourceRows(selectable, (args.now ?? new Date()).getTime(), 'week', { coverageBarIncludesStale: true })
}
