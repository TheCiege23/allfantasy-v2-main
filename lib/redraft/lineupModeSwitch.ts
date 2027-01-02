import type { PrismaClient } from '@prisma/client'

import { resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'
import { normalizeRedraftSeasonStatus, REDRAFT_SEASON_STATUS } from '@/lib/redraft/seasonStatus'
import { isDailyLineupScoringEnabled } from './dailyLineups'
import { DAILY_LINEUP_LOCK_SPORTS } from './lineupLock'
import { GAMES_COUNT_BEST_N_KEY, GAMES_COUNT_MODE_KEY, isGamesCountSport, readGamesCountSetting } from './gamesCount'

/**
 * The commissioner's "Lineups: Daily / Weekly / Lock-In" switch for NBA, NHL and MLB leagues (NCAAB: daily or
 * weekly) — docs/DAILY_LINEUPS_DESIGN.md, phase E.
 *
 * Daily is the three-part gate `isDailyLineupScoringEnabled` reads — `sportConfig.lineupLockType:
 * 'daily'` AND `sportConfig.dailyLineupsEnabled: true` AND a daily sport. The switch writes BOTH
 * fields together (`withLineupMode`), so a league is never left with one half of the gate. Weekly is
 * every other state. New leagues are created daily where `defaultsToDailyLineups` says so, unless the
 * commissioner picked another mode on the create screen; nothing switches an existing league on its own.
 *
 * LOCK-IN (owner, 2027-01-02: "the 'lock' system that Sleeper uses for NBA") is one game per starting spot per
 * week. It is the DAILY lineup plus `gamesCountMode: 'lock_in'` (lib/redraft/gamesCount.ts), written and removed
 * together here:
 *   - a starter's finished game can be locked in until his next game starts; a lock cannot be undone;
 *   - a locked-in player stays in his spot until the week ends (lineupLock.ts);
 *   - a starter who is NOT locked in can still be swapped out, and then none of his games count: only a
 *     locked-in player, or one still starting when the week ends, scores (`lockInEligibleDays`);
 *   - a starter nobody locks in gets his last game of the week.
 * The daily lineup is what makes the swap possible: a weekly lineup holds each player from his first game.
 *
 * Client-safe: the create screen and the settings control import it, so it must not import the Prisma client.
 *
 * 🛑 THE SWITCH IS REFUSED WHILE A SEASON IS UNDER WAY, NOT DEFERRED TO THE NEXT WEEK. Daily-sport
 * weeks are back to back (seven days from the opener), so "between weeks" is an instant, and a
 * week-effective switch would need the LOCK to honour the effective week too: it reads the two
 * fields directly (`readLineupLockSettings` in lineupLock.ts). Turning daily on mid-week would put
 * the daily lock — players movable again the next day — on a week still scored weekly, which is the
 * B5 exploit (a manager benches a player after his bad game and the game leaves his week). Refusing
 * keeps every week scored, locked and saved under ONE mode from its first day to its seal.
 * So the switch is open while no season is running: before the draft (`setup`), after the draft but
 * before week 1 starts, and once a season is `complete`.
 *
 * ⚠ DAILY ALSO NEEDS ITS TABLES. `redraft_daily_lineups` / `player_daily_scores` arrive with migration
 * `20261020120000_daily_lineups`; a daily league on a database without them fails every lineup save
 * and every score (P2021). Turning daily on is refused until both tables exist — checked by effect
 * with `to_regclass`, so it opens by itself once the migration is applied.
 */

export type LineupMode = 'daily' | 'weekly' | 'lock_in'

export const LINEUP_MODES: readonly LineupMode[] = ['daily', 'weekly', 'lock_in']

export function parseLineupMode(raw: unknown): LineupMode | null {
  const v = String(raw ?? '').trim().toLowerCase()
  return (LINEUP_MODES as readonly string[]).includes(v) ? (v as LineupMode) : null
}

/** What a commissioner may pick for a sport. Lock-In needs per-game stats, which NCAAB does not keep. Empty = no choice. */
export function lineupModesForSport(sport: string | null | undefined): readonly LineupMode[] {
  if (!supportsDailyLineups(sport)) return []
  return isGamesCountSport(sport) ? LINEUP_MODES : ['daily', 'weekly']
}

export function supportsDailyLineups(sport: string | null | undefined): boolean {
  return DAILY_LINEUP_LOCK_SPORTS.includes(String(sport ?? '').trim().toUpperCase())
}

/**
 * Sports whose NEW native leagues start in daily lineups (owner, 2026-10-27: NBA and NHL redraft points).
 * Category and roto leagues joined 2027-01-02 (owner: "default to daily"); until then they had one lineup a week.
 *
 * MLB and NCAAB joined 2026-11-29 (owner: "all 4 start daily"). ⚠ For MLB that REVERSES the 2026-10-27
 * call, which kept MLB weekly by default; the owner was shown it. NCAAB became a daily-lineup sport the
 * same day (DAILY_LINEUP_LOCK_SPORTS). A commissioner can still switch any of them before the season.
 */
export const DAILY_LINEUP_DEFAULT_SPORTS: readonly string[] = ['NBA', 'NHL', 'MLB', 'NCAAB']

/**
 * League types whose new daily-sport leagues start in daily lineups. Guillotine joined 2026-12-02 (owner): a
 * Chopped NBA/NHL/MLB league was created weekly, so each player locked at his first game and stayed locked all week,
 * and a manager could not swap in the players who had a game that night. Daily lineups are how those sports are
 * played everywhere else, and the Guilly scorer and bye day already score daily leagues
 * (lib/redraft/scoringEngine.ts `scoreRosterStartersDaily`, lib/guillotine/byeDay.ts).
 */
export const DAILY_LINEUP_DEFAULT_LEAGUE_TYPES: ReadonlySet<string> = new Set(['redraft', 'guillotine'])

/** Every league type a category or roto league can be created as (lib/league-creation-preset/scoring-presets.ts). */
export const DAILY_LINEUP_DEFAULT_CATEGORY_LEAGUE_TYPES: ReadonlySet<string> = new Set(['redraft', 'keeper', 'dynasty'])

/** League types whose commissioner picks the lineup mode on the create screen; the others keep their default. */
export const LINEUP_MODE_CREATE_LEAGUE_TYPES: ReadonlySet<string> = new Set(['redraft', 'keeper', 'dynasty'])

function isCategoryScoringMode(scoringMode: string | null | undefined): boolean {
  const mode = String(scoringMode ?? 'points').trim().toLowerCase()
  return mode === 'h2h_category' || mode === 'roto'
}

export function defaultsToDailyLineups(args: {
  sport: string | null | undefined
  leagueType: string | null | undefined
  scoringMode: string | null | undefined
}): boolean {
  return (
    DAILY_LINEUP_DEFAULT_SPORTS.includes(String(args.sport ?? '').trim().toUpperCase()) &&
    (isCategoryScoringMode(args.scoringMode) ? DAILY_LINEUP_DEFAULT_CATEGORY_LEAGUE_TYPES : DAILY_LINEUP_DEFAULT_LEAGUE_TYPES).has(
      String(args.leagueType ?? '').trim().toLowerCase(),
    )
  )
}

/** The mode a league is in now — exactly what the scorer and the lock read. */
export function readLineupMode(leagueSettings: unknown, sport: string | null | undefined): LineupMode {
  if (readGamesCountSetting(leagueSettings, sport).mode === 'lock_in') return 'lock_in'
  return isDailyLineupScoringEnabled(leagueSettings, sport) ? 'daily' : 'weekly'
}

/**
 * `sportConfig` with the mode written into BOTH gate fields. Weekly turns the opt-in off and, when the
 * stored lock type is `'daily'`, names the lock it has always behaved as (`per_player_kickoff`); any
 * other lock type (a category league's `first_game_of_week`, `manual`) is kept.
 * `weeklyLockType` lets the lock-mode route name the weekly lock the commissioner chose.
 *
 * Lock-In writes the daily gate AND the one-game rule. Daily and weekly take the one-game rule off again and
 * leave a best-N rule alone (that is the separate "which games count" setting).
 */
export function withLineupMode(
  sportConfig: Record<string, unknown>,
  mode: LineupMode,
  weeklyLockType?: string,
): Record<string, unknown> {
  const base: Record<string, unknown> = { ...sportConfig }
  if (mode === 'lock_in') {
    delete base[GAMES_COUNT_BEST_N_KEY]
    return { ...base, lineupLockType: 'daily', dailyLineupsEnabled: true, [GAMES_COUNT_MODE_KEY]: 'lock_in' }
  }
  if (base[GAMES_COUNT_MODE_KEY] === 'lock_in') base[GAMES_COUNT_MODE_KEY] = 'all'
  if (mode === 'daily') return { ...base, lineupLockType: 'daily', dailyLineupsEnabled: true }
  const stored = String(sportConfig.lineupLockType ?? '').trim().toLowerCase()
  const lineupLockType = weeklyLockType ?? (stored === 'daily' ? 'per_player_kickoff' : sportConfig.lineupLockType)
  const next: Record<string, unknown> = { ...base, dailyLineupsEnabled: false }
  if (lineupLockType === undefined) delete next.lineupLockType
  else next.lineupLockType = lineupLockType
  return next
}

/**
 * The lock a league gets when it LEAVES daily or Lock-In lineups for weekly ones. A category or roto week is one team
 * total, so the whole lineup locks at the week's first game, as a weekly category league has always been created.
 * Undefined keeps `withLineupMode`'s own rule (points leagues; a league that is weekly already).
 */
export function weeklyLockForLeague(leagueSettings: unknown, sport: string | null | undefined): string | undefined {
  const scoringMode = (leagueSettings as { scoring_mode?: string } | null | undefined)?.scoring_mode
  return readLineupMode(leagueSettings, sport) !== 'weekly' && isCategoryScoringMode(scoringMode) ? 'first_game_of_week' : undefined
}

/**
 * A `sportConfig` written wholesale (the settings PATCH's `sportConfig` key, which the sport-config
 * panel sends from its own possibly stale copy) keeps the stored daily/weekly state: only the switch
 * may change it, so it cannot be flipped mid-season, or half-flipped, by a blob save.
 */
export function keepLineupModeFields(
  storedSportConfig: Record<string, unknown>,
  incoming: Record<string, unknown> | null,
  sport: string | null | undefined,
): Record<string, unknown> | null {
  const storedMode = readLineupMode({ sportConfig: storedSportConfig }, sport)
  const incomingMode = readLineupMode({ sportConfig: incoming ?? {} }, sport)
  if (storedMode === incomingMode) return incoming
  return withLineupMode(incoming ?? {}, storedMode)
}

export type SeasonForLineupSwitch = { sport: string; season: number; status: string | null }

export type LineupModeRefusal = { status: number; code: string; message: string }

/**
 * Pure timing rule. Refused while any season of the league is running and its week 1 has begun —
 * `setup` and `complete` seasons never block. A running season whose week window is unknown is
 * refused too: the switch cannot tell whether a week is under way.
 */
export function lineupModeSwitchTimingRefusal(
  seasons: readonly SeasonForLineupSwitch[],
  now: Date,
): LineupModeRefusal | null {
  for (const s of seasons) {
    const status = normalizeRedraftSeasonStatus(s.status)
    if (status === REDRAFT_SEASON_STATUS.SETUP || status === REDRAFT_SEASON_STATUS.COMPLETE) continue
    const week1 = resolveDailySportWeekWindow(s.sport, s.season, 1)
    if (week1 && week1.start.getTime() > now.getTime()) continue
    return {
      status: 409,
      code: 'lineup_mode_season_in_progress',
      message:
        `How lineups work can change only before the season's first week starts or after the ` +
        `season ends. The ${s.season} season is under way, and a week must be scored under one mode.`,
    }
  }
  return null
}

type LineupSwitchDb = Pick<PrismaClient, 'redraftSeason' | '$queryRaw'>

/** True when both per-day tables exist. `to_regclass` never throws on a missing table. */
export async function dailyLineupTablesExist(db: Pick<LineupSwitchDb, '$queryRaw'>): Promise<boolean> {
  try {
    const rows = await db.$queryRaw<Array<{ ok: boolean }>>`SELECT (to_regclass(format('%I.%I', current_schema(), 'redraft_daily_lineups')) IS NOT NULL
        AND to_regclass(format('%I.%I', current_schema(), 'player_daily_scores')) IS NOT NULL) AS ok`
    return rows?.[0]?.ok === true
  } catch {
    return false
  }
}

/** True when both Lock-In tables exist (per-game stats and the managers' locks); the same check by effect. */
export async function lockInTablesExist(db: Pick<LineupSwitchDb, '$queryRaw'>): Promise<boolean> {
  try {
    const rows = await db.$queryRaw<Array<{ ok: boolean }>>`SELECT (to_regclass(format('%I.%I', current_schema(), 'player_week_game_scores')) IS NOT NULL
        AND to_regclass(format('%I.%I', current_schema(), 'redraft_games_count_choices')) IS NOT NULL) AS ok`
    return rows?.[0]?.ok === true
  } catch {
    return false
  }
}

/**
 * Whether the league may move from `from` to `to` now. `null` = allowed (including no change).
 * Refusals: 400 for a sport without that mode, 409 while the tables it needs are missing (turning daily or
 * Lock-In ON only) or while a season is under way.
 */
export async function lineupModeSwitchRefusal(
  db: LineupSwitchDb,
  args: { leagueId: string; sport: string | null | undefined; from: LineupMode; to: LineupMode; now?: Date },
): Promise<LineupModeRefusal | null> {
  if (!supportsDailyLineups(args.sport)) {
    return {
      status: 400,
      code: 'lineup_mode_sport_unsupported',
      message: 'Daily and weekly lineups can only be chosen in NBA, NHL, MLB and college basketball leagues.',
    }
  }
  if (!lineupModesForSport(args.sport).includes(args.to)) {
    return {
      status: 400,
      code: 'lineup_mode_lock_in_unsupported',
      message: 'Lock-In is only available in NBA, NHL and MLB leagues.',
    }
  }
  if (args.from === args.to) return null
  if (args.to === 'lock_in' && !(await lockInTablesExist(db))) {
    return {
      status: 409,
      code: 'lineup_mode_unavailable',
      message: 'Lock-In is not available yet on this server.',
    }
  }
  if (args.to !== 'weekly' && !(await dailyLineupTablesExist(db))) {
    return {
      status: 409,
      code: 'lineup_mode_unavailable',
      message: 'Daily lineups are not available yet on this server.',
    }
  }
  const seasons = await db.redraftSeason.findMany({
    where: { leagueId: args.leagueId },
    select: { sport: true, season: true, status: true },
  })
  return lineupModeSwitchTimingRefusal(seasons, args.now ?? new Date())
}
