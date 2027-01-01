/**
 * AF Projections — write computed projections into `AFProjectionSnapshot`.
 *
 * All arithmetic and every honesty rule lives in the pure core; this file resolves ids and loads
 * inputs, and `./saveProjectionRows` saves the rows a batch at a time.
 *
 * SCHEMA CONSTRAINT, read before extending. `AFProjectionSnapshot` has NO scoringPresetId and
 * its unique key is `playerId|season|week|eventId`, so it physically holds ONE scoring format
 * per player per week. Writing a second format would collide rather than coexist. So the row
 * stores a canonical PPR (+ balanced IDP) projection, and `adjustmentFactors` carries the
 * per-game component rates, basis, and IDP breakdown so a league can rescore from components
 * without re-running the engine. Adding true multi-format storage needs a migration, not a
 * second write.
 */

import { createInjuryRowMatcher } from '@/lib/injuries/matchInjuryRows'
import { selectCurrentDepthRows } from '@/lib/depthChartRows'
import type { Prisma } from '@prisma/client'

import { prisma } from '@/lib/prisma'

import {
  buildAfProjection,
  type BuildProjectionInput,
  type WeeklyRawStats,
} from './buildAfProjection'
import {
  computeDefenseVsPositionAdjustment,
  computeOpponentAdjustment,
} from '@/lib/projections/opponentAdjustment'
import { extractSeasonAggregate, perGameRatesFor, toWeeklyObservation } from './core'
import { BLEND_GAMES, BLEND_SPORTS, blendSeasonStats, readSeasonBlend } from './seasonBlend'
import { soccerSeasonLines } from './soccerSeasonLines'
import { pickCollegeFootballSeasonLines } from './collegeBoxSeasonLines'
import { pickNbaVerifiedSeasonLines, readVerifiedNbaInactiveSince, readVerifiedNbaTeam } from './nbaVerifiedSeasonLines'
import { rosFromPerGame, weeksRemaining } from './restOfSeason'
import { impossibleStatLine } from './impossibleStatLine'
import { playsByDate } from './dateSports'
import { loadClubGamesLeft, roleShares, type ClubGamesLeft } from './dateSportGamesLeft'
import { latestSeasonOnCalendar, seasonOfGameDate } from './targetSeason'
import { KICKER_CANONICAL_RULES } from './kickerScoring'
import { IDP_PBP_SOURCE } from '@/lib/idp/realStatLines'
import { AF_SNAPSHOT_SCORING_FORMAT, type ProjectionOutcome, type ScoringFormat, type WeeklyObservation } from './types'
import { loadProjectionCalibrationMap } from './accuracyCalibration'
import { PROJECTION_BATCH_SIZE, saveProjectedPlayers, type ProjectedPlayer } from './saveProjectionRows'

export interface WriteSnapshotsResult {
  sport: string
  /** Season the projections apply TO. */
  targetSeason: number
  /** Season the production data came FROM. */
  sourceSeason: number
  scoringFormat: ScoringFormat
  idpPreset: string
  statLinesRead: number
  written: number
  refused: number
  refusalsByReason: Record<string, number>
  basisCounts: Record<string, number>
  confidenceCounts: Record<string, number>
  /** Projections carrying the measured (estimated) tackle split. */
  usedTackleSplitEstimate: number
  /** Projections whose baseline came from Sleeper's forward-looking week projection. */
  fromForwardProjection: number
  /** Players whose weekly logs were unreachable because no sleeperId is mapped. */
  withoutWeeklyData: number
  /** Week-scoped snapshot rows written alongside the week-null season baseline. */
  weeklyWritten: number
  /** The week those rows were written for; null when weekly writing was off. */
  weeklyWeek: number | null
  /** Stated reason weekly rows were skipped; null when they were written. */
  weeklySkippedReason: string | null
  /** AF weekly numbers mirrored into FantasyProjection as source='allfantasy'. */
  mirroredProjections: number
  /** Weekly rows not mirrored because no sleeperId is mapped for the player. */
  mirrorSkippedNoSleeperId: number
  /**
   * True when a season OLDER than `sourceSeason` exists in `fantasy_stat_lines`.
   *
   * 🛑 THIS IS WHAT MAKES THE ROUTE'S OFFSEASON CARVE-OUT HONEST. That carve-out treats a run that
   * refuses every player with `no_games_played` as healthy, because in a true preseason that is the
   * calendar rather than a fault. But "the NEWEST season has no games" and "NO season has games"
   * are different claims, and only the second justifies the exemption. Without this flag the
   * carve-out cannot tell them apart — and on 2026-08-20 it stopped telling them apart for NFL,
   * marking thirteen consecutive zero-write runs as successes.
   */
  olderSeasonAvailable: boolean
  /** Set when the source season was rolled back after a total `no_games_played` refusal. */
  sourceSeasonFallback: { from: number; to: number; reason: string } | null
  /**
   * Set when `targetSeason` was pulled back because the sport has no game scheduled in the season
   * the fallback picked. Null on the normal path, including when a caller passed `targetSeason`.
   */
  targetSeasonClamp: { from: number; to: number; reason: string } | null
  /** Written season rows by the season their production came from, e.g. `{ "2025": 1480, "2026": 96 }`. */
  basisSeasonCounts: Record<string, number>
  /**
   * Set when the season being played was blended with the prior one, player by player: a player
   * with fewer than `minCurrentSeasonGames` games this season is projected from `season`.
   * `players` counts the prior-season lines in the plan. Null when no blend happened.
   */
  priorSeasonBasis: { season: number; minCurrentSeasonGames: number; players: number } | null
  /**
   * Set when this season's and last season's lines were BLENDED per player (./seasonBlend.ts, NBA first):
   * `players` lines carry w = g / (g + blendGames) of this season. Null when no blend happened.
   */
  seasonBlend: { season: number; blendGames: number; players: number } | null
  /** Stat lines set aside because no player could have them (./impossibleStatLine.ts), with a few examples. */
  impossibleStatLines: { count: number; examples: string[] }
  /** Stored season rows removed because their player's only stat line was one of those. */
  impossibleRowsRemoved: number
  /** Season rows written without a rest-of-season total: the club's games left could not be counted. */
  withoutRestOfSeason: number
  /**
   * Time spent saving, and the rows that had to be saved by themselves because their batch was refused
   * (./saveProjectionRows.ts). Rows above 0 on a slow night is the first thing to look at.
   */
  saving: { ms: number; rowsSavedOneByOne: number }
  errors: string[]
}

export interface WriteSnapshotsOptions {
  sport?: string
  /** Restrict a stat-line backfill to verified athletes. */
  playerIds?: string[]
  /** Season to read production from. Defaults to the newest season present. */
  sourceSeason?: number
  /** Season the projection applies to. Defaults to sourceSeason + 1. */
  targetSeason?: number
  scoringFormat?: ScoringFormat
  idpPreset?: string
  /**
   * Week the projection applies to. Defaults to the CURRENT regular-season week per
   * Sleeper's season state, falling back to 1 (preseason baseline) outside it.
   */
  targetWeek?: number
  /**
   * Also write week-scoped AFProjectionSnapshot rows (week = targetWeek) and mirror them
   * into FantasyProjection as source='allfantasy'. Defaults to on exactly when the Sleeper
   * season state says the regular season is underway; pass true with targetWeek to backfill.
   */
  writeWeeklySnapshots?: boolean
  /** Compute and report without writing. */
  dryRun?: boolean
  now?: Date
}

/** Mirrors the schema's documented key: `${playerId}|${season}|${week ?? 'w'}|${eventId ?? 'none'}`. */
function snapshotKey(playerId: string, season: number, week: number | null, eventId: string | null): string {
  return `${playerId}|${season}|${week ?? 'w'}|${eventId ?? 'none'}`
}

/**
 * 🛑 THE SEASON LINES ARE NOT THE WHOLE TABLE.
 *
 * `persistIdpLines` writes per-game IDP rows into `fantasy_stat_lines` under `rolling_insights_pbp`:
 * keyed by Rolling Insights id or `name:…`, carrying one game's defensive counts and no season
 * aggregate, preseason games included. Read as season lines, every one refuses
 * `no_games_played`. Measured 2026-09-11 to 09-13: the NFL run read 1,321 rows, refused 1,197 of
 * them for no games — the 1,197 IDP rows exactly — and 124 for `insufficient_sample`, and wrote
 * nothing for three days. The same rows made 2026 look like the newest season with 1,273 players.
 * Every read of season lines here excludes that source.
 */
const SEASON_LINE_SOURCE_FILTER = { not: IDP_PBP_SOURCE }

/**
 * Games a player needs in the season being played before his projection moves off last season.
 *
 * 🛑 WITHOUT THIS THE WRITER STALLS AGAIN AFTER EVERY WEEK 1. Once week 1 is played nearly every
 * player has ONE game and refuses `insufficient_sample`; the season-level fallback needs
 * no-games refusals and never fires; nothing is written until week 2 ends, and then projections
 * rest on two games. So while a season is being played the basis is chosen PER PLAYER: three
 * games or more uses this season, fewer uses the prior season when he has one. Above the
 * engine's own two-game floor on purpose — a projection built from two games is not yet better
 * than a full season.
 */
export const MIN_CURRENT_SEASON_GAMES = 3

/**
 * The most stored rows one run may remove for impossible stat lines. The fault this answers left 38 bad lines
 * and 15 bad rows. Hundreds at once would mean the feed changed a unit and the limits no longer fit it, and
 * then the stored rows are the good ones: they stay, and the run says so.
 */
export const MAX_IMPOSSIBLE_ROWS_REMOVED = 100

function gamesPlayedOf(stats: unknown): number {
  return stats && typeof stats === 'object'
    ? extractSeasonAggregate(stats as Record<string, unknown>)?.gamesPlayed ?? 0
    : 0
}

/** One player's season line, whatever it was read from: a vendor stat line, or built from match rows. */
type SeasonLine = { playerId: string; stats: unknown }

/*
 * ── SOCCER'S SEASON LINES COME FROM ITS MATCH ROWS ───────────────────────────────────────
 * The vendor serves no soccer season stat lines, so this writer threw on every soccer run (15 of 15 in
 * the fortnight to 2026-10-09). The per-match rows exist; `soccerSeasonLines` builds the same shape from
 * them and everything below — refusals, confidence, rates, the upsert — is unchanged. The seasons are
 * the match rows' seasons, so the prior-season blend works for soccer exactly as for every other sport.
 */
async function soccerSeasonWithRows(where: { lt?: number } = {}): Promise<{ season: string } | null> {
  const row = await prisma.playerGameStat.findFirst({
    where: { sportType: 'SOCCER', ...(where.lt != null ? { season: { lt: where.lt } } : {}) },
    orderBy: { season: 'desc' },
    select: { season: true },
  })
  return row ? { season: String(row.season) } : null
}

async function loadSoccerSeasonLines(season: number, playerIds?: string[]): Promise<SeasonLine[]> {
  const rows = await prisma.playerGameStat.findMany({
    where: { sportType: 'SOCCER', season, ...(playerIds ? { playerId: { in: playerIds } } : {}) },
    select: { playerId: true, team: true, gameDate: true, normalizedStatMap: true },
  })
  const ids = [...new Set(rows.map((r) => r.playerId))]
  const names = ids.length
    ? await prisma.playerIdentityMap.findMany({ where: { id: { in: ids } }, select: { id: true, canonicalName: true } })
    : []
  return soccerSeasonLines(rows, new Map(names.map((n) => [n.id, n.canonicalName])), season)
}

/**
 * One pass at ONE source season. Exported for tests; production callers use
 * {@link writeAfProjectionSnapshots}, which adds the fallback described there.
 */
export async function writeAfProjectionSnapshotsForSeason(
  opts: WriteSnapshotsOptions = {},
): Promise<WriteSnapshotsResult> {
  const sport = (opts.sport ?? 'NFL').toUpperCase()
  const scoringFormat = opts.scoringFormat ?? AF_SNAPSHOT_SCORING_FORMAT
  const idpPreset = opts.idpPreset ?? 'balanced'
  const now = opts.now ?? new Date()
  const errors: string[] = []

  // --- resolve the source season ------------------------------------------------------
  const soccer = sport === 'SOCCER'
  const newest = soccer
    ? await soccerSeasonWithRows()
    : await prisma.fantasyStatLine.findFirst({
        where: { sport, source: SEASON_LINE_SOURCE_FILTER },
        orderBy: { season: 'desc' },
        select: { season: true },
      })
  const sourceSeason = opts.sourceSeason ?? (newest ? Number(newest.season) : NaN)
  if (!Number.isFinite(sourceSeason)) {
    throw new Error(
      soccer
        ? 'no player_game_stats found for sport=SOCCER; run import-player-game-stats (multiSport) first'
        : `no fantasy_stat_lines found for sport=${sport}; run import-stat-lines first`,
    )
  }

  /*
   * Is there anything OLDER to fall back to? Read once here so both the fallback in
   * `writeAfProjectionSnapshots` and the route's carve-out can ask the same question of the same
   * data, rather than each forming its own opinion.
   */
  const older = soccer
    ? await soccerSeasonWithRows({ lt: sourceSeason })
    : await prisma.fantasyStatLine.findFirst({
        where: { sport, season: { lt: String(sourceSeason) }, source: SEASON_LINE_SOURCE_FILTER },
        orderBy: { season: 'desc' },
        select: { season: true },
      })
  const olderSeasonAvailable = older != null
  /*
   * Current-week resolution (Sleeper season state). The Sleeper forward look and the weekly
   * snapshot rows must track the week actually being played — previously targetWeek was
   * effectively hardcoded to 1 and every snapshot was a week-null season baseline. Best
   * effort: on failure, or outside the regular season, the preseason behaviour is kept.
   */
  let inRegularSeason: { week: number; season: number } | null = null
  if (opts.targetWeek == null && sport === 'NFL') {
    try {
      const { getNflState } = await import('@/lib/sleeper-client')
      const state = await getNflState()
      const stateWeek = typeof state?.week === 'number' && Number.isInteger(state.week) ? state.week : null
      const stateSeason = Number(state?.season)
      const seasonType = typeof state?.season_type === 'string' ? state.season_type : null
      if (
        seasonType === 'regular' &&
        stateWeek != null && stateWeek >= 1 && stateWeek <= 18 &&
        Number.isFinite(stateSeason)
      ) {
        inRegularSeason = { week: stateWeek, season: stateSeason }
      }
    } catch (err) {
      errors.push(`Sleeper season state fetch failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  // In-season the projection applies to the season BEING PLAYED (Sleeper's own season id):
  // once current-season stat lines start landing, `sourceSeason + 1` would mislabel every
  // weekly row as next year's.
  const requestedTargetSeason = opts.targetSeason ?? inRegularSeason?.season ?? sourceSeason + 1

  /*
   * 🛑 NEVER STAMP A SEASON THE SPORT HAS NO GAME SCHEDULED FOR.
   *
   * The `sourceSeason + 1` fallback above is right in a true preseason and wrong the moment the
   * source season is the one being PLAYED — and the guard that catches that (`inRegularSeason`) is
   * scoped `sport === 'NFL'` thirty lines up, so it can NEVER fire for the other five sports.
   * Measured on prod 2026-09-07: 1,712 MLB rows stamped season 2027 while MLB's 2026 season was
   * still running, and NCAAF had just produced its first 2027 row the same way. `snapshotLookupKey`
   * contains the season, so such rows are not merely mislabelled — a reader asking for 2026 finds
   * none of them, and a corrected run writes NEW rows rather than updating them.
   *
   * ⚠ THIS IS A BOUND, NOT A SEASON AUTHORITY: it can only pull a season back, never push one forward.
   *
   * 🛑 FOR A SPORT PLAYED BY DATE, A GAME'S SEASON IS READ OFF ITS DATE, NEVER OFF `SportsGame.season`. One
   * feed numbers a winter season by the year it ENDS, so its 2027 agreed with the fallback's 2027 and the
   * bound stopped nothing: 1,050 hockey and 7,983 college basketball players were filed a year ahead
   * (./targetSeason.ts). Football and soccer keep the stored number here.
   *
   * ⚠ THE BOUND IS "HAS AN UNPLAYED GAME", NOT "HAS A GAME". A plain maximum would drag the target BACKWARDS
   * onto a finished season in an offseason whose next schedule has not loaded yet: MLB in January, where the
   * newest game is last year's. Requiring a future game means an unloaded schedule yields no bound.
   *
   * The calendar is a second, separate bound for the sports played by date and for soccer. It holds when the
   * schedule has no coming game at all, such as between a college season's last game and its tournament being
   * drawn, and when one early game from another league names the next season (soccer, 2027-01-01).
   */
  let targetSeason = requestedTargetSeason
  let targetSeasonClamp: WriteSnapshotsResult['targetSeasonClamp'] = null
  if (opts.targetSeason == null) {
    try {
      const scheduled = await prisma.sportsGame.aggregate({
        where: { sport, startTime: { gte: now } },
        _max: { startTime: true, season: true },
      })
      const lastGame = scheduled._max.startTime
      const bound = !playsByDate(sport) ? scheduled._max.season : lastGame ? seasonOfGameDate(sport, lastGame) : null
      if (bound != null && requestedTargetSeason > bound) {
        targetSeason = bound
        targetSeasonClamp = {
          from: requestedTargetSeason,
          to: bound,
          reason:
            `no ${sport} game is scheduled in season ${requestedTargetSeason}; ` +
            `the newest season with an unplayed game is ${bound}`,
        }
      }
    } catch (err) {
      /*
       * Best effort, deliberately. An unreadable schedule must not stop projections being written —
       * the pre-existing fallback is what ships, and the error is reported rather than swallowed.
       */
      errors.push(
        `target-season bound lookup failed: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
    const calendarBound = latestSeasonOnCalendar(sport, now)
    if (calendarBound != null && targetSeason > calendarBound) {
      targetSeason = calendarBound
      targetSeasonClamp = {
        from: requestedTargetSeason,
        to: calendarBound,
        reason: `the ${sport} season on the calendar is ${calendarBound}, not ${requestedTargetSeason}`,
      }
    }
  }

  const scope = opts.playerIds ? { playerId: { in: opts.playerIds } } : {}
  const loadedStatLines = soccer
    ? await loadSoccerSeasonLines(sourceSeason, opts.playerIds)
    : await prisma.fantasyStatLine.findMany({
        where: { sport, season: String(sourceSeason), source: SEASON_LINE_SOURCE_FILTER, ...(sport === 'NCAAF' ? { week: 0 } : {}), ...scope },
        // Only `playerId` and `stats` are read (see SeasonLine). Selecting them keeps the
        // per-preset points JSON and the rest of each row out of memory for a whole season.
        select: { playerId: true, stats: true, source: true, fetchedAt: true },
      })
  /*
   * Lines no player could have are set aside HERE, before a season is chosen or two are blended, so such a
   * player is projected from his other season when that one is real, and from nothing otherwise.
   */
  const impossible = new Map<string, string>()
  const possibleLines = (lines: SeasonLine[]): SeasonLine[] =>
    lines.filter((line) => {
      const why = impossibleStatLine(sport, line.stats)
      if (why) impossible.set(line.playerId, why)
      return !why
    })
  const statLines: SeasonLine[] = possibleLines(sport === 'NCAAF' ? pickCollegeFootballSeasonLines(loadedStatLines)
    : sport === 'NBA' ? pickNbaVerifiedSeasonLines(loadedStatLines) : loadedStatLines)

  /*
   * ── THE PER-PLAYER BASIS, WHILE A SEASON IS BEING PLAYED ────────────────────────────────
   * "Being played" means at least one player has a game in it. A season with NO games is a
   * preseason and stays with the season-level rollback in `writeAfProjectionSnapshots`, which
   * already handles it and is pinned by its own tests. An explicit `sourceSeason` is never
   * blended: a caller naming a season gets that season.
   *
   * The plan covers every player in EITHER season: this season's line when he has enough games
   * or no prior line, his prior line otherwise, and the prior line alone for a player with no
   * line this season yet. Both seasons key `fantasy_stat_lines` by canonical id, so the join is
   * exact.
   */
  const priorSeason = older ? Number(older.season) : null
  const seasonUnderway = statLines.some((l) => gamesPlayedOf(l.stats) >= 1)
  const blend = opts.sourceSeason == null && priorSeason != null && seasonUnderway
  const loadedPriorLines = !blend
    ? []
    : soccer
      ? await loadSoccerSeasonLines(priorSeason as number, opts.playerIds)
      : await prisma.fantasyStatLine.findMany({
          where: { sport, season: String(priorSeason), source: SEASON_LINE_SOURCE_FILTER, ...(sport === 'NCAAF' ? { week: 0 } : {}), ...scope },
          select: { playerId: true, stats: true, source: true, fetchedAt: true },
        })
  const priorLines: SeasonLine[] = possibleLines(sport === 'NCAAF' ? pickCollegeFootballSeasonLines(loadedPriorLines)
    : sport === 'NBA' ? pickNbaVerifiedSeasonLines(loadedPriorLines) : loadedPriorLines)
  const priorByPlayer = new Map(priorLines.map((l) => [l.playerId, l]))
  const plan: Array<{ line: (typeof statLines)[number]; season: number }> = []
  const planned = new Set<string>()
  /*
   * 🛑 NBA BLENDS INSTEAD OF SWITCHING (owner's decision, 2026-11-16 — ./seasonBlend.ts). A player with a
   * line in both seasons gets ONE line whose per-game rates are w × this season + (1 − w) × last, w =
   * g / (g + 20), and whose games are both seasons' — so his projection moves gradually, and the value
   * board's sample bar reads the games it really rests on. Everyone else, and every other sport, keeps
   * the switch below. The blended line is filed under this season, with this season's weekly evidence.
   */
  const blendSport = blend && BLEND_SPORTS.has(String(sport).toUpperCase())
  let blendedPlanned = 0
  for (const line of statLines) {
    const priorLine = blend ? priorByPlayer.get(line.playerId) : undefined
    if (blendSport && priorLine) {
      const mixed = blendSeasonStats(line.stats, priorLine.stats)
      if (mixed) {
        plan.push({ line: { playerId: line.playerId, stats: mixed.stats }, season: sourceSeason })
        planned.add(line.playerId)
        blendedPlanned += 1
        continue
      }
    }
    const prior = blend && gamesPlayedOf(line.stats) < MIN_CURRENT_SEASON_GAMES ? priorLine : undefined
    plan.push(prior ? { line: prior, season: priorSeason as number } : { line, season: sourceSeason })
    planned.add(line.playerId)
  }
  for (const line of priorLines) {
    if (!planned.has(line.playerId)) plan.push({ line, season: priorSeason as number })
  }
  const priorPlanned = plan.filter((p) => p.season !== sourceSeason).length

  // --- identity bridge ----------------------------------------------------------------
  // fantasyStatLine is keyed by canonical uuid; playerGameStat by Sleeper id. Only ~53% of
  // NFL players carry both, so weekly data is legitimately unavailable for the rest.
  const identity = await prisma.playerIdentityMap.findMany({
    where: { sport },
    select: { id: true, sleeperId: true, currentTeam: true },
  })
  const sleeperByCanonical = new Map(
    identity.filter((r) => r.sleeperId).map((r) => [r.id, r.sleeperId as string]),
  )

  const loadGames = (season: number) =>
    prisma.playerGameStat.findMany({
      where: { sportType: sport, season },
      select: { playerId: true, weekOrRound: true, normalizedStatMap: true, opponent: true },
    })
  const games = await loadGames(sourceSeason)
  /*
   * A player's weekly evidence comes from the SAME season as his basis line. A prior-season
   * projection weighted by this season's single game would be neither one thing nor the other.
   */
  const gamesBySeason = new Map<number, typeof games>([[sourceSeason, games]])
  if (blend && priorPlanned > 0) gamesBySeason.set(priorSeason as number, await loadGames(priorSeason as number))
  const obsBySeason = new Map<number, Map<string, WeeklyObservation[]>>()
  const rawBySeason = new Map<number, Map<string, WeeklyRawStats[]>>()
  for (const [season, seasonGames] of gamesBySeason) {
    const obsBySleeper = new Map<string, WeeklyObservation[]>()
    const rawBySleeper = new Map<string, WeeklyRawStats[]>()
    for (const g of seasonGames) {
      const obs = toWeeklyObservation(g.weekOrRound, g.normalizedStatMap)
      // Appended in place: copying the array per row was quadratic in a player's game count.
      if (obs) {
        const list = obsBySleeper.get(g.playerId)
        if (list) list.push(obs)
        else obsBySleeper.set(g.playerId, [obs])
      }
      const statMap = g.normalizedStatMap as Record<string, unknown> | null
      if (statMap && typeof statMap === 'object') {
        const entry = { week: g.weekOrRound, statMap }
        const list = rawBySleeper.get(g.playerId)
        if (list) list.push(entry)
        else rawBySleeper.set(g.playerId, [entry])
      }
    }
    obsBySeason.set(season, obsBySleeper)
    rawBySeason.set(season, rawBySleeper)
  }

  // --- depth-chart role, indexed by player name --------------------------------------
  // Depth charts are RI-keyed and carry names, not canonical ids; name is the only bridge
  // available here. A miss costs confidence, never correctness.
  // selectCurrentDepthRows: one row per team/position, the freshest. MLB/NBA/NHL carry a
  // second, months-old writer's rows beside the weekly REST ones, and with no order the first
  // name seen could come from either. Plain-string entries (that old writer's shape) are still
  // skipped below, as before.
  const depthRows = selectCurrentDepthRows(await prisma.depthChart.findMany({ where: { sport } }))
  const slotByName = new Map<string, string>()
  for (const row of depthRows) {
    const players = Array.isArray(row.players) ? row.players : []
    for (const entry of players as Array<Record<string, unknown>>) {
      const name = typeof entry?.player === 'string' ? entry.player.trim().toLowerCase() : null
      if (name && !slotByName.has(name)) slotByName.set(name, String(row.position))
    }
  }

  // --- injury designations ------------------------------------------------------------
  /*
   * 🛑 LIVE ROWS, NEWEST FIRST, BOUND BY VERIFIED NAME. This read took EVERY row for the sport —
   * expired ones included, in no order — and kept the first status seen per lower-cased name. So a
   * long-dead row could win, and two athletes sharing a name (WR vs LB Justin Jefferson) shared
   * whichever status the database happened to return first. Now: unexpired rows, newest first, and
   * a name shared by two athletes binds only when this player's team/position tells them apart.
   */
  const injuries = await prisma.sportsInjury.findMany({
    where: { sport, expiresAt: { gt: new Date() } },
    orderBy: { fetchedAt: 'desc' },
    select: { playerName: true, status: true, team: true, position: true, date: true, fetchedAt: true },
  })
  const matchInjury = createInjuryRowMatcher(
    injuries.filter((inj) => Boolean(inj.status)),
    sport,
  )

  const { getIdpPresetScoring } = await import('@/lib/idp/IDPScoringPresets')
  const idpRules = getIdpPresetScoring(idpPreset, sport)

  // --- Sleeper forward-looking projections for the target week ------------------------
  // Keyed by Sleeper player id, which the identity sync now supplies for 97.5% of NFL
  // players. Reuses the cached getWeekBoard (6h TTL) rather than re-fetching. A projection
  // FOR the week being played outranks anything inferred from completed games, so this is
  // the strongest input the engine has; failure is non-fatal and falls back to history.
  const targetWeek = opts.targetWeek ?? inRegularSeason?.week ?? 1
  // Feedback uses completed weeks strictly before the target week, so the forecast never
  // learns from the game it is being asked to predict. Non-NFL sports currently have no
  // canonical accuracy ruler and deliberately receive no correction.
  const accuracyCalibration = sport === 'NFL'
    ? await loadProjectionCalibrationMap(targetSeason, targetWeek)
    : {}

  /*
   * Games left in the season, computed ONCE here so every row this run writes shares one horizon.
   *
   * 🛑 THE ROS TOTAL IS A DIFFERENT UNIT FROM `afProjection`, WHICH IS PER GAME. Feeding a per-game
   * rate where a rest-of-season total is expected understates a player by roughly this number,
   * silently — every wrong value is still a plausible price. `rosFromPerGame` is the only place
   * that multiplication is allowed to happen; see ./restOfSeason.ts.
   *
   * ⚠ NO BYE-WEEK ADJUSTMENT HERE, AND THAT IS AN OMISSION, NOT A DECISION. `weeksRemaining`
   * accepts a `byeWeek` and subtracts one still ahead — worth ~7.7% over a 13-week window, applied
   * to exactly the players whose bye has not yet passed, so it does not cancel out across the
   * league. This writer has no bye data on hand. `rosWeeksRemaining` is persisted precisely so a
   * consumer that DOES know the bye can re-project rather than inherit this approximation.
   */
  const rosWeeks = weeksRemaining({ currentWeek: targetWeek })
  /*
   * 🛑 FOOTBALL'S HORIZON ONLY. A sport played by date counts the games each player's own club has left
   * (./dateSportGamesLeft.ts). When its schedule cannot be read the total is left out, never set to 17.
   */
  const byDate = playsByDate(sport)
  let clubGamesLeft: ClubGamesLeft | null = null
  if (byDate) {
    try {
      clubGamesLeft = await loadClubGamesLeft({ sport, season: targetSeason, now })
    } catch (err) {
      errors.push(`${sport} games left could not be read: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  const shares = byDate ? roleShares(sport, plan.map(({ line, season }) => ({ ...line, season }))) : new Map<string, number | null>()
  const currentTeamById = byDate ? new Map(identity.map((r) => [r.id, r.currentTeam])) : new Map<string, string | null>()
  let weekBoard: Record<
    string,
    { stats: Record<string, number>; position: string | null; opponent?: string | null }
  > | null = null
  if (sport === 'NFL') {
    try {
      const { getWeekBoard } = await import('@/lib/sports-data/sleeperMarketService')
      const board = await getWeekBoard(String(targetSeason), targetWeek)
      weekBoard = board?.players ?? null
      if (!board) errors.push(`Sleeper week board ${targetSeason}/${targetWeek} returned nothing.`)
    } catch (err) {
      errors.push(`Sleeper week board fetch failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  // Weekly snapshots only when a real regular-season week is being played (or the caller
  // explicitly asked). Preseason keeps today's behaviour: season baseline only.
  const writeWeekly = opts.writeWeeklySnapshots ?? inRegularSeason != null
  const weeklySkippedReason = writeWeekly
    ? null
    : 'regular season not underway per Sleeper season state — season baseline only'

  // --- opponent-history inputs (weekly snapshot only) ---------------------------------
  // Wires lib/projections/opponentAdjustment.ts (previously zero callers). All evidence is
  // the PlayerGameStat rows loaded above, read in the run's scoring format so the adjustment
  // shares the baseline's unit; the target-week opponent comes from the same Sleeper
  // projection rows the forward look fetched. The season baseline never carries a matchup
  // adjustment — it is not a week-specific forecast.
  const ptsKey = `pts_${scoringFormat}`
  const historyBySeason = new Map<number, Map<string, Array<{ opponent: string; points: number }>>>()
  const historyBySleeper = new Map<string, Array<{ opponent: string; points: number }>>()
  historyBySeason.set(sourceSeason, historyBySleeper)
  /** `${opponent}|${position}` -> weekOrRound -> points that position scored on that defense. */
  const allowedByDefensePos = new Map<string, Map<number, number>>()
  const leagueAvgAllowedByPos = new Map<string, number>()
  if (writeWeekly) {
    for (const g of games) {
      const m = g.normalizedStatMap as Record<string, unknown> | null
      const raw = m && typeof m === 'object' ? m[ptsKey] : null
      const points = typeof raw === 'number' && Number.isFinite(raw) ? raw : null
      if (points == null || !g.opponent) continue
      historyBySleeper.set(g.playerId, [
        ...(historyBySleeper.get(g.playerId) ?? []),
        { opponent: g.opponent, points },
      ])
      const pos = weekBoard?.[g.playerId]?.position ?? null
      if (!pos) continue
      const key = `${g.opponent}|${pos}`
      const perWeek = allowedByDefensePos.get(key) ?? new Map<number, number>()
      perWeek.set(g.weekOrRound, (perWeek.get(g.weekOrRound) ?? 0) + points)
      allowedByDefensePos.set(key, perWeek)
    }
    const sums = new Map<string, { total: number; games: number }>()
    for (const [key, perWeek] of allowedByDefensePos) {
      const pos = key.split('|')[1]
      const s = sums.get(pos) ?? { total: 0, games: 0 }
      for (const pts of perWeek.values()) {
        s.total += pts
        s.games += 1
      }
      sums.set(pos, s)
    }
    for (const [pos, s] of sums) {
      if (s.games > 0) leagueAvgAllowedByPos.set(pos, s.total / s.games)
    }
    for (const [season, seasonGames] of gamesBySeason) {
      if (season === sourceSeason) continue
      const byPlayer = new Map<string, Array<{ opponent: string; points: number }>>()
      for (const g of seasonGames) {
        const m = g.normalizedStatMap as Record<string, unknown> | null
        const raw = m && typeof m === 'object' ? m[ptsKey] : null
        const points = typeof raw === 'number' && Number.isFinite(raw) ? raw : null
        if (points == null || !g.opponent) continue
        byPlayer.set(g.playerId, [...(byPlayer.get(g.playerId) ?? []), { opponent: g.opponent, points }])
      }
      historyBySeason.set(season, byPlayer)
    }
  }

  const result: WriteSnapshotsResult = {
    sport,
    targetSeason,
    sourceSeason,
    scoringFormat,
    idpPreset,
    statLinesRead: statLines.length + priorLines.length,
    written: 0,
    refused: 0,
    refusalsByReason: {},
    basisCounts: {},
    confidenceCounts: {},
    usedTackleSplitEstimate: 0,
    fromForwardProjection: 0,
    withoutWeeklyData: 0,
    weeklyWritten: 0,
    weeklyWeek: writeWeekly ? targetWeek : null,
    weeklySkippedReason,
    mirroredProjections: 0,
    mirrorSkippedNoSleeperId: 0,
    olderSeasonAvailable,
    sourceSeasonFallback: null,
    targetSeasonClamp,
    basisSeasonCounts: {},
    priorSeasonBasis: blend
      ? { season: priorSeason as number, minCurrentSeasonGames: MIN_CURRENT_SEASON_GAMES, players: priorPlanned }
      : null,
    seasonBlend: blendedPlanned > 0 ? { season: priorSeason as number, blendGames: BLEND_GAMES, players: blendedPlanned } : null,
    impossibleStatLines: {
      count: impossible.size,
      examples: [...impossible].slice(0, 5).map(([playerId, why]) => `${playerId}: ${why}`),
    },
    impossibleRowsRemoved: 0,
    withoutRestOfSeason: 0,
    saving: { ms: 0, rowsSavedOneByOne: 0 },
    errors,
  }
  const plannedIds = new Set(plan.map((p) => p.line.playerId))
  for (const playerId of impossible.keys()) if (!plannedIds.has(playerId)) bumpRefusal(result, 'impossible_stat_line')
  const projectedIds = new Set<string>()

  const reportRowError = (who: string, err: unknown) => {
    const message = err instanceof Error ? err.message : String(err)
    if (errors.length < 20) errors.push(`${who}: ${message.slice(0, 160)}`)
  }
  const unsaved: ProjectedPlayer[] = []
  const saveBatch = async () => {
    if (unsaved.length === 0) return
    const batch = unsaved.splice(0)
    const startedAt = performance.now()
    const outcome = await saveProjectedPlayers(batch)
    result.saving.ms += Math.round(performance.now() - startedAt)
    result.saving.rowsSavedOneByOne += outcome.rowsSavedOneByOne
    outcome.players.forEach((saved, i) => {
      const { playerId, playerName } = batch[i].season
      if (saved.seasonError == null) {
        result.written++
        projectedIds.add(playerId)
      } else {
        reportRowError(playerName, saved.seasonError)
      }
      if (saved.weeklySaved) {
        result.weeklyWritten++
        if (!sleeperByCanonical.has(playerId)) result.mirrorSkippedNoSleeperId++
        else if (saved.mirrorSaved) result.mirroredProjections++
      }
      if (saved.weeklyError != null) reportRowError(`${playerName} (weekly)`, saved.weeklyError)
    })
  }

  for (const { line, season: lineSeason } of plan) {
    const stats = line.stats as Record<string, unknown> | null
    if (!stats) {
      bumpRefusal(result, 'no_stats_payload')
      continue
    }

    const aggregate = extractSeasonAggregate(stats)
    const playerName = aggregate?.playerName ?? null
    const sleeperIdForPos = sleeperByCanonical.get(line.playerId)
    // Prefer SLEEPER's position over RI's. RI's is demonstrably unreliable — it lists
    // Brian Thomas Jr. (a Jaguars WR) as DE and Corbin Bryant (a DT) as CB. A wrong
    // position pollutes every position-filtered surface and, before the IDP gate, decided
    // whether a player was scored on defensive components at all.
    const sleeperPosition = sleeperIdForPos ? weekBoard?.[sleeperIdForPos]?.position ?? null : null
    const position = sleeperPosition ?? aggregate?.position ?? null
    const nameKey = playerName?.toLowerCase() ?? ''

    const sleeperId = sleeperByCanonical.get(line.playerId)
    if (!sleeperId) result.withoutWeeklyData++

    const buildInput: BuildProjectionInput = {
      // Without this the category basis is unreachable and MLB/NBA/NHL keep refusing
      // `no_scoring_basis` no matter how many stat lines they have.
      sport,
      aggregate,
      weekly: sleeperId ? obsBySeason.get(lineSeason)?.get(sleeperId) ?? [] : [],
      weeklyRaw: sleeperId ? rawBySeason.get(lineSeason)?.get(sleeperId) ?? [] : [],
      sleeperProjection: sleeperId ? weekBoard?.[sleeperId]?.stats ?? null : null,
      position,
      depthSlot: slotByName.get(nameKey) ?? null,
      injuryStatus: (() => {
        if (!playerName) return null
        const hit = matchInjury({ name: playerName, team: aggregate?.team ?? null, position })
        return hit && 'rows' in hit ? hit.rows[0]?.status ?? null : null
      })(),
      scoringFormat,
      basisIsPriorSeason: lineSeason < targetSeason,
      idpRules,
      /*
       * The canonical kicker baseline. One stored snapshot serves every league; the league's own
       * rules are applied at READ time via `rescoreKickerForLeague`, exactly as IDP does.
       */
      kickerRules: KICKER_CANONICAL_RULES as Record<string, number>,
      accuracyCalibration,
    }
    const outcome: ProjectionOutcome = buildAfProjection(buildInput)

    if (!outcome.ok) {
      bumpRefusal(result, outcome.reason)
      continue
    }

    // `position` is NOT NULL in the schema. Refusing here rather than substituting 'UNK'
    // keeps an unidentifiable player out of position-filtered surfaces entirely.
    if (!position || !playerName) {
      bumpRefusal(result, 'missing_identity_fields')
      continue
    }

    result.basisCounts[outcome.basis] = (result.basisCounts[outcome.basis] ?? 0) + 1
    result.basisSeasonCounts[String(lineSeason)] = (result.basisSeasonCounts[String(lineSeason)] ?? 0) + 1
    result.confidenceCounts[outcome.confidence.level] =
      (result.confidenceCounts[outcome.confidence.level] ?? 0) + 1
    if (outcome.idp?.usedMeasuredTackleSplit) result.usedTackleSplitEstimate++
    if (outcome.basis.startsWith('sleeper_weekly')) result.fromForwardProjection++

    // Week is null on purpose: this is a season-level baseline computed from a completed
    // prior season, not a week-specific forecast. Claiming a week would be a false precision.
    const week: number | null = null
    const lookupKey = snapshotKey(line.playerId, targetSeason, week, null)

    const verifiedNbaInactiveSince = sport === 'NBA' ? readVerifiedNbaInactiveSince(stats) : undefined
    const verifiedNbaTeam = sport === 'NBA' ? readVerifiedNbaTeam(stats) : undefined
    const adjustmentFactors = {
      engine: 'af-projections/v1',
      basis: outcome.basis,
      scoringFormat,
      sourceSeason: lineSeason,
      ...(typeof stats.verifiedBoxVersion === 'string' ? { verifiedBoxVersion: stats.verifiedBoxVersion, verifiedGameIds: stats.verifiedGameIds } : {}),
      ...(verifiedNbaInactiveSince ? { verifiedNbaInactiveSince } : {}),
      ...(verifiedNbaTeam ? { verifiedNbaTeam } : {}),
      idpPreset: outcome.idp ? idpPreset : null,
      weeklyWeeksUsed: outcome.weeklyWeeksUsed,
      confidenceScore: outcome.confidence.score,
      confidenceReasons: outcome.confidence.reasons,
      // Component rates let a league rescore without re-running the engine — the Phase 4
      // lever, and the reason a single-format row is not a dead end. MLB's are in the engine's keys
      // and per APPEARANCE (see `mlbPerGameRates`).
      perGameRates: aggregate ? perGameRatesFor(sport, aggregate) : null,
      idp: outcome.idp ?? null,
      accuracyCalibration: outcome.calibration ?? null,
      /*
       * A blended line's two seasons, so a reader can tell its games apart: baseball's board scales a
       * pitcher by his share of TEAM games, and a blended line's games span two seasons (mlbTeamGame.ts).
       * Absent on every unblended row, which therefore stays byte-identical.
       */
      ...(readSeasonBlend(stats) ? { seasonBlend: readSeasonBlend(stats) } : {}),
    }
    // Round-trip through JSON so Prisma's InputJsonValue is satisfied (a bare `null` inside
    // an object literal is not assignable) and so anything non-serializable fails here,
    // loudly, rather than being silently dropped on write.
    const adjustmentFactorsJson = JSON.parse(JSON.stringify(adjustmentFactors)) as Prisma.InputJsonValue

    let rosGames: number | null = rosWeeks
    let rosProjection = rosFromPerGame(outcome.afProjection, rosWeeks)
    if (byDate) {
      const statTeam = aggregate?.team ?? null
      const currentTeam = currentTeamById.get(line.playerId) ?? null
      // Last season's line can name the club he has since left; this season's names the one he plays for.
      const clubs = lineSeason < targetSeason ? [currentTeam, statTeam] : [statTeam, currentTeam]
      rosGames = verifiedNbaInactiveSince ? null : clubGamesLeft?.([verifiedNbaTeam, ...clubs]) ?? null
      const share = shares.has(line.playerId) ? shares.get(line.playerId) ?? null : 1
      rosProjection = share == null ? null : rosFromPerGame(outcome.afProjection * share, rosGames)
      if (rosProjection == null) result.withoutRestOfSeason++
    }

    if (opts.dryRun) {
      result.written++
      if (writeWeekly) result.weeklyWritten++
      continue
    }

    const player: ProjectedPlayer = {
      season: {
        playerId: line.playerId,
        playerName,
        sport,
        position,
        week,
        season: targetSeason,
        baselineProjection: outcome.baselineProjection,
        // No weather layer yet. 0 here is the schema default meaning "no adjustment applied",
        // consistent with adjustmentReason staying null — not a stand-in for unknown weather.
        weatherAdjustment: 0,
        afProjection: outcome.afProjection,
        // Null when the horizon is unknown — NEVER 0, which the value engine would read as
        // "this player will score nothing" rather than "not computed".
        rosProjection,
        // Weeks for football; for a sport played by date, the games his club has left.
        rosWeeksRemaining: rosGames,
        adjustmentFactors: adjustmentFactorsJson,
        adjustmentReason: outcome.adjustmentReason,
        confidenceLevel: outcome.confidence.level,
        computedAt: now,
        snapshotLookupKey: lookupKey,
      },
      weekly: null,
      mirror: null,
    }

    /*
     * Week-scoped snapshot + FantasyProjection mirror (regular season only).
     *
     * The week row re-runs the pure build with the opponent-history layer so the WEEK number
     * can genuinely diverge from the pass-through; the week-null season baseline above stays
     * matchup-free on purpose. The mirror lands at the provider grain (Sleeper id, season
     * string, scoringPresetId 'ppr') — `source` is part of the model's unique key, so
     * 'allfantasy' rows coexist with 'sleeper' rows instead of colliding, and the accuracy
     * retro-scorer can join both to the same actuals by Sleeper id.
     */
    if (writeWeekly) {
      const opponent = sleeperId ? weekBoard?.[sleeperId]?.opponent ?? null : null
      let weeklyOutcome: ProjectionOutcome = outcome
      let opponentFactors: Record<string, unknown> | null = null
      if (opponent && sleeperId) {
        const history = historyBySeason.get(lineSeason)?.get(sleeperId) ?? []
        const vsThisDefense = history.filter((h) => h.opponent === opponent)
        // The player's own typical output — the value the opponent effect is measured against.
        const baselineAverage = history.length
          ? history.reduce((sum, h) => sum + h.points, 0) / history.length
          : outcome.baselineProjection
        const playerVsDefense = computeOpponentAdjustment({
          gamesVsOpponent: vsThisDefense.map((h) => ({ season: lineSeason, fantasyPoints: h.points })),
          baselineAverage,
          currentSeason: targetSeason,
          opponentLabel: opponent,
        })
        const allowedRows = allowedByDefensePos.get(`${opponent}|${position}`)
        const defenseVsPosition = computeDefenseVsPositionAdjustment({
          allowedToPosition: allowedRows ? [...allowedRows.values()] : [],
          leagueAverageAllowed: leagueAvgAllowedByPos.get(position) ?? 0,
          positionLabel: position,
          opponentLabel: opponent,
        })
        // Each component is shrunk and capped at ±4 by the module; the combined move is
        // capped at ±4 too, so two weak signals cannot stack past one strong one.
        const combined =
          Math.round(Math.max(-4, Math.min(4, playerVsDefense.points + defenseVsPosition.points)) * 100) / 100
        opponentFactors = {
          opponent,
          evidenceSeason: lineSeason,
          playerVsDefense,
          defenseVsPosition,
          combinedPoints: combined,
        }
        if (combined !== 0) {
          weeklyOutcome = buildAfProjection({
            ...buildInput,
            opponentAdjustment: {
              points: combined,
              reason: [
                playerVsDefense.points !== 0 ? playerVsDefense.reason : null,
                defenseVsPosition.points !== 0 ? defenseVsPosition.reason : null,
              ]
                .filter(Boolean)
                .join('; '),
            },
          })
        }
      }
      if (weeklyOutcome.ok) {
        const weeklyKey = snapshotKey(line.playerId, targetSeason, targetWeek, null)
        try {
          const weeklyFactors = JSON.parse(
            JSON.stringify({
              engine: 'af-projections/v1',
              basis: weeklyOutcome.basis,
              scoringFormat,
              sourceSeason: lineSeason,
              idpPreset: weeklyOutcome.idp ? idpPreset : null,
              weeklyWeeksUsed: weeklyOutcome.weeklyWeeksUsed,
              confidenceScore: weeklyOutcome.confidence.score,
              confidenceReasons: weeklyOutcome.confidence.reasons,
              adjustmentsApplied: weeklyOutcome.adjustmentsApplied,
              // Null when no opponent was on file for the target week — stated, not guessed.
              opponentAdjustment: opponentFactors,
              perGameRates: aggregate ? perGameRatesFor(sport, aggregate) : null,
              idp: weeklyOutcome.idp ?? null,
              accuracyCalibration: weeklyOutcome.calibration ?? null,
            }),
          ) as Prisma.InputJsonValue
          player.weekly = {
            playerId: line.playerId,
            playerName,
            sport,
            position,
            week: targetWeek,
            season: targetSeason,
            baselineProjection: weeklyOutcome.baselineProjection,
            weatherAdjustment: 0,
            afProjection: weeklyOutcome.afProjection,
            rosProjection: rosFromPerGame(weeklyOutcome.afProjection, rosWeeks),
            rosWeeksRemaining: rosWeeks,
            adjustmentFactors: weeklyFactors,
            adjustmentReason: weeklyOutcome.adjustmentReason,
            confidenceLevel: weeklyOutcome.confidence.level,
            computedAt: now,
            snapshotLookupKey: weeklyKey,
          }

          if (sleeperId && scoringFormat === 'ppr') {
            // Mirrored ONLY at the 'ppr' preset the provider rows are stored under; a
            // half_ppr/std run mirrored as 'ppr' would be a mislabeled number.
            const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)
            const mirrorStats = JSON.parse(
              JSON.stringify({
                name: playerName,
                position,
                week: targetWeek,
                projectedPoints: weeklyOutcome.afProjection,
                engine: 'af-projections/v1',
                basis: weeklyOutcome.basis,
                scoringFormat,
                canonicalPlayerId: line.playerId,
                adjustmentsApplied: weeklyOutcome.adjustmentsApplied,
                confidenceLevel: weeklyOutcome.confidence.level,
                note: 'AF engine scalar projection — no per-stat component line exists for this source.',
              }),
            ) as Prisma.InputJsonValue
            player.mirror = {
              playerId: sleeperId,
              sport,
              season: String(targetSeason),
              week: targetWeek,
              scoringPresetId: 'ppr',
              projectedPoints: weeklyOutcome.afProjection,
              stats: mirrorStats,
              source: 'allfantasy',
              fetchedAt: now,
              expiresAt,
            }
          }
        } catch (err) {
          reportRowError(`${playerName} (weekly)`, err)
        }
      }
    }

    unsaved.push(player)
    if (unsaved.length >= PROJECTION_BATCH_SIZE) await saveBatch()
  }
  await saveBatch()

  /*
   * 🛑 AN UPSERT NEVER REMOVES, SO A REFUSED PLAYER WOULD KEEP HIS BAD ROW. Whoever had an impossible line and
   * got no row from this run loses the season rows he already had. A run told which season to read leaves them
   * alone: it did not look at his other season, so it cannot say there is nothing to project him from.
   */
  const unprojected = [...impossible.keys()].filter((playerId) => !projectedIds.has(playerId))
  if (unprojected.length > 0 && !opts.dryRun && opts.sourceSeason == null) {
    if (unprojected.length > MAX_IMPOSSIBLE_ROWS_REMOVED) {
      errors.push(
        `${unprojected.length} ${sport} players have impossible stat lines, over the ${MAX_IMPOSSIBLE_ROWS_REMOVED} ` +
          `a run may clear, so their stored rows were kept. Check whether the feed changed a unit.`,
      )
    } else {
      try {
        const removed = await prisma.aFProjectionSnapshot.deleteMany({
          where: { sport, week: null, season: { gte: targetSeason }, playerId: { in: unprojected } },
        })
        result.impossibleRowsRemoved = removed.count
      } catch (err) {
        errors.push(`impossible rows could not be removed: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  }

  return result
}

function bumpRefusal(result: WriteSnapshotsResult, reason: string): void {
  result.refused++
  result.refusalsByReason[reason] = (result.refusalsByReason[reason] ?? 0) + 1
}

/**
 * Only refusals that mean "this season has not been played yet". A run refusing exclusively for
 * this reason has found rows for a season with no production in them.
 */
const NO_PRODUCTION_REFUSAL = 'no_games_played'

/**
 * Compute and persist projections, rolling back one season when the newest one has not been played.
 *
 * ── 🛑 THE BUG THIS FIXES, MEASURED ─────────────────────────────────────────────────────────
 * `sourceSeason` defaults to the NEWEST season present in `fantasy_stat_lines`, whether or not a
 * single game of it has been played. When `import-players` began writing NFL 2026 roster rows on
 * 2026-08-20, the source flipped 2025 -> 2026 and every player started refusing:
 *
 *     rows_read 1120 · rows_written 0 · refusalRate 1 · {"no_games_played": 1120}
 *
 * NFL 2025 sat right there with 1,938 complete rows — the very data that had produced 1,576
 * projections the day before. Ten consecutive runs wrote nothing, and every one reported SUCCESS
 * because the route's offseason carve-out cannot distinguish "the newest season has no games" from
 * "no season has games". Thirteen days of silence in the middle of draft season.
 *
 * ── WHY A FALLBACK RATHER THAN A SMARTER SEASON QUERY ───────────────────────────────────────
 * The root-cause fix is to pick the newest season that actually HAS production, but `games_played`
 * lives inside `stats.regular_season`, so that is a JSON predicate over every row rather than a
 * column filter. This achieves the same outcome using the extraction logic that already exists and
 * has already told us the answer: if a full pass refuses every player for exactly that reason, the
 * season is empty, and the next one down is the one to use.
 *
 * ⚠ IT RETRIES ONCE, NOT IN A LOOP. Two empty seasons in a row is a data problem, not something to
 * paper over by walking backwards until something sticks — and each attempt is a full table read.
 *
 * ⚠ AN EXPLICIT `sourceSeason` IS NEVER OVERRIDDEN. A caller naming a season means it; a backfill
 * asking for an empty season should get an honest empty answer, not a different season's numbers.
 */
export async function writeAfProjectionSnapshots(
  opts: WriteSnapshotsOptions = {},
): Promise<WriteSnapshotsResult> {
  const first = await writeAfProjectionSnapshotsForSeason(opts)

  if (opts.sourceSeason != null) return first
  if (first.written > 0 || first.refused === 0) return first
  if (!first.olderSeasonAvailable) return first

  const noProduction = first.refusalsByReason[NO_PRODUCTION_REFUSAL] ?? 0
  /*
   * The first Sunday boundary is not perfectly pure. After Thursday night,
   * current-season rows exist for the full player pool: most refuse because
   * they have not played (`no_games_played`), while a small tail refuses the
   * ordinary sample floor. Production on 2026-09-13 was 1,197 + 124 and wrote
   * zero, so the former "exactly one reason" guard blocked the fallback and
   * left Thursday's projections untouched for three days.
   *
   * Zero output is still required, an older season is still required, and at
   * least 80% of refusals must explicitly say the season has not been played.
   * That keeps genuine all-insufficient-sample failures loud while allowing
   * the normal Thursday-to-Sunday transition to use last year's full history.
   */
  const noProductionShare = first.refused > 0 ? noProduction / first.refused : 0
  if (noProductionShare < 0.8) return first

  const fallbackSeason = first.sourceSeason - 1
  const retry = await writeAfProjectionSnapshotsForSeason({ ...opts, sourceSeason: fallbackSeason })

  /*
   * Recorded, never silent. A projection built from a season older than the newest one available is
   * a different claim from one built on current data, and the telemetry has to say so — otherwise
   * this fix becomes its own quiet fiction, which is the failure it exists to end.
   */
  retry.sourceSeasonFallback = {
    from: first.sourceSeason,
    to: fallbackSeason,
    reason:
      `Season ${first.sourceSeason} wrote no projections and ${Math.round(noProductionShare * 100)}% ` +
      `of refusals were no games played; rolled back to ${fallbackSeason}.`,
  }
  /*
   * ⚠ AND IF THE ROLLBACK ALSO PRODUCED NOTHING, THE FIRST ATTEMPT IS THE HONEST ANSWER. Returning
   * the retry would report the OLDER season as the source of an empty run, which misdescribes what
   * happened and points anyone debugging it at the wrong season.
   */
  if (retry.written === 0) {
    first.sourceSeasonFallback = {
      ...retry.sourceSeasonFallback,
      reason: retry.sourceSeasonFallback.reason + ` That season produced nothing either.`,
    }
    return first
  }
  return retry
}
