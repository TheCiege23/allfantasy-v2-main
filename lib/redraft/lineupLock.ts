/**
 * Redraft lineup-lock engine (NFL, and the daily sports whose slate is in `SportsGame` — NHL and
 * NBA — through their Eastern-day week window).
 *
 * Closes gap G1: players must lock when their real game kicks off so a manager
 * can't swap a player after their game has started. The lock is DERIVED from the
 * game schedule at request time (not a flag a cron must remember to set), so it
 * is always correct and impossible to "forget".
 *
 * Pure `computeLineupLock` (no DB) is the contract-tested core. `hydrateRedraft
 * LineupLocks` joins the schedule (`SportsGame`, UTC kickoffs, NFL abbreviations)
 * and stamps `isLocked` onto roster players; `lineupValidation` already rejects
 * moving a locked player, so hydrating before validation enforces the lock.
 *
 * Commissioner lock modes (`League.settings.sportConfig.lineupLockType`):
 *   - per_player_kickoff (default) — each player locks at THEIR game's kickoff.
 *   - first_game_of_week          — whole lineup locks at the week's first kickoff.
 *   - manual                      — locked only when the commissioner locks the week.
 *   - daily (OPT-IN, NBA/NHL/MLB) — each player locks at his own game start on the CURRENT US
 *                                   Eastern day and is movable again the next day. Honoured only
 *                                   with `sportConfig.dailyLineupsEnabled === true`; see
 *                                   `readLineupLockSettings` and docs/DAILY_LINEUPS_DESIGN.md.
 * A LOCK-IN league (lib/redraft/lineupModeSwitch.ts) uses `daily` and adds one lock of its own: a player whose
 * game his manager locked in stays where he is until the week ends, because that game fills his spot
 * (`loadLockedInPlayers`). He cannot be benched, dropped or traded away from it.
 * Emergency commissioner unlocks (postponements/data errors) always win.
 */
import type { PrismaClient } from '@prisma/client'
import { getAllCanonicalTeams } from '@/lib/team-abbrev'
import { easternCalendarDay } from '@/lib/sports-data/easternGameDay'
import { resolveDailySportSeasonStart, resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'
// Client-safe: takes the client as an argument and imports Prisma for types only.
import { ensureDailySportSeasonStart } from '@/lib/season-week/deriveDailySportSeasonStart'
import { weekWindowFromSeasonStart } from '@/lib/scoring-runtime/dailySportStatNormalization'
import { DATE_WINDOWED_SPORTS, RI_SCHEDULE_SLATE_SPORTS, readWeekGames } from './weekGames'
import { cfbdScheduleTeamKeys } from '@/lib/sports-data/collegeTeamNames'
// The pure cache reader, NOT riSeasonSchedule.ts: that module imports the server-only RI client, and
// this file is in client bundles (teamDefenseIdentity -> the league Team tab).
import { readRiScheduleWindow } from '@/lib/sports-data/riScheduleCache'
import { readGamesCountSetting } from './gamesCount'

/** `RedraftSeason.sport` stores the config key `NCAAFB`; every other layer says `NCAAF`. */
function isNcaafLockSport(sport: string): boolean {
  const s = String(sport).toUpperCase()
  return s === 'NCAAF' || s === 'NCAAFB'
}

/**
 * The keys a player's team is looked up under in `WeekKickoffs.byTeam`, best first. One key for
 * every sport but NCAAF, which tries the exact school (`x:`) before the loose form (`l:`) — see the
 * NCAAF branch of `buildWeekKickoffMap` for why the loose form is not always present.
 */
export function lockTeamLookupKeys(sport: string, team: string | null | undefined): string[] {
  if (!isNcaafLockSport(sport)) return [normalizeLockTeam(sport, team)]
  const { exact, loose } = cfbdScheduleTeamKeys(team)
  return [exact ? `x:${exact}` : '', loose ? `l:${loose}` : ''].filter(Boolean)
}

export type LineupLockMode = 'per_player_kickoff' | 'first_game_of_week' | 'manual' | 'daily'

/**
 * Sports whose leagues may opt into the `daily` lock. A daily sport plays most days, so a per-day lock
 * is meaningful; NFL/NCAAF play weekly and are never put on it. SOCCER is left out because its
 * matchday is scored as one lineup.
 *
 * NCAAB joined 2026-11-29 (owner: college basketball lineups go daily, like NBA's). College basketball
 * plays most days of a week, and its sync already keeps per-day stat rows (`isDailyStatSport`,
 * `normalizeNcaabGameStats`); this list was the one gate between it and a daily lineup. Like every sport
 * here, a league opts in (`lineupModeSwitch.ts`); creation does not set it.
 */
export const DAILY_LINEUP_LOCK_SPORTS: readonly string[] = ['NBA', 'NHL', 'MLB', 'NCAAB']

/**
 * The stored setting, without the opt-in check. ⚠ 'daily' deliberately still resolves to
 * `per_player_kickoff` HERE: league settings and the sport configs (`lib/sportConfig/configs/*.ts`)
 * can carry `lineupLockType: 'daily'` already, and every one of those leagues has been locking per
 * player at the week's first game. Only `readLineupLockSettings`, given the sport AND the league's
 * explicit `dailyLineupsEnabled` flag, turns it into the real daily mode.
 */
export function resolveLineupLockMode(raw: unknown): Exclude<LineupLockMode, 'daily'> {
  const v = String(raw ?? '').trim().toLowerCase()
  if (v === 'first_game_of_week' || v === 'first_game' || v === 'weekly' || v === 'weekly_first_game') {
    return 'first_game_of_week'
  }
  if (v === 'manual' || v === 'commissioner' || v === 'commissioner_manual') return 'manual'
  return 'per_player_kickoff'
}

export type LockComputeInput = {
  mode: LineupLockMode
  now: Date
  /** This player's game kickoff (UTC). null = bye / no game / unresolved team. */
  playerKickoffUtc?: Date | null
  /** Earliest kickoff of the fantasy week (UTC) — used by first_game_of_week. */
  firstKickoffUtc?: Date | null
  /**
   * daily mode only: this player's earliest game start on the US Eastern day of `now` (UTC).
   * null = his team does not play today (or the team is unresolved) — not locked.
   */
  playerKickoffTodayUtc?: Date | null
  /** Commissioner has manually locked this week (manual mode). */
  manualLocked?: boolean
  /** Commissioner emergency-unlocked this player/roster for the week. */
  emergencyUnlocked?: boolean
}

/**
 * Pure lock decision. Emergency unlock always wins. A null player kickoff (bye /
 * no game / unresolved) is treated as NOT locked (fail-open) so a legitimate
 * lineup edit is never blocked by missing schedule data.
 */
export function computeLineupLock(input: LockComputeInput): boolean {
  if (input.emergencyUnlocked) return false
  switch (input.mode) {
    case 'manual':
      return Boolean(input.manualLocked)
    case 'first_game_of_week': {
      const k = input.firstKickoffUtc
      return k != null && input.now.getTime() >= k.getTime()
    }
    case 'daily': {
      // Only TODAY's game decides. A game he played yesterday does not hold him; a game tomorrow
      // has not started. The day boundary is midnight US Eastern (see `easternDayKey`).
      const k = input.playerKickoffTodayUtc
      if (k == null) return false
      return input.now.getTime() >= k.getTime()
    }
    case 'per_player_kickoff':
    default: {
      const k = input.playerKickoffUtc
      if (k == null) return false
      return input.now.getTime() >= k.getTime()
    }
  }
}

/** NFL abbreviation variants → canonical, so player.team matches SportsGame team. */
const NFL_TEAM_ALIASES: Record<string, string> = {
  JAC: 'JAX',
  WSH: 'WAS',
  WFT: 'WAS',
  LA: 'LAR',
  STL: 'LAR',
  SD: 'LAC',
  OAK: 'LV',
  LVR: 'LV',
  ARZ: 'ARI',
  KCC: 'KC',
  TBB: 'TB',
  NOR: 'NO',
  GBP: 'GB',
  SFO: 'SF',
  NEP: 'NE',
}

const NFL_FULL_TEAM_NAMES = new Map(getAllCanonicalTeams().map(team => [team.fullName.toUpperCase(), team.abbrev]))

export function normalizeNflTeam(team: string | null | undefined): string {
  const u = String(team ?? '').trim().toUpperCase()
  return NFL_TEAM_ALIASES[u] ?? NFL_FULL_TEAM_NAMES.get(u) ?? u
}

/**
 * The key a player's team and a game's team are matched on. NFL keeps its abbreviation aliases;
 * any other sport compares the name itself — the NFL table would turn an NHL "LA" into "LAR".
 * A team that matches no game fails open (not locked), exactly as a bye does.
 */
export function normalizeLockTeam(sport: string, team: string | null | undefined): string {
  if (String(sport).toUpperCase() === 'NFL') return normalizeNflTeam(team)
  // Full names from two feeds (Rolling Insights rosters, TheSportsDB games): drop accents and
  // punctuation so "Montréal Canadiens" / "St. Louis Blues" match "Montreal Canadiens" / "St Louis Blues".
  const name = String(team ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 ]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase()
  // ESPN's full display name differs from RI's player/schedule identity.
  return String(sport).toUpperCase() === 'NBA' && name === 'LA CLIPPERS' ? 'LOS ANGELES CLIPPERS' : name
}

export type WeekKickoffs = {
  /** Normalized team abbreviation → earliest kickoff (UTC) that week. */
  byTeam: Map<string, Date>
  /** Earliest kickoff across all games that week (UTC), or null. */
  firstKickoff: Date | null
  /**
   * Daily sports only: normalized team → US Eastern day ('YYYY-MM-DD') → earliest start that day.
   * Read by the opt-in `daily` mode; every other mode ignores it. Absent for NFL/NCAAF.
   */
  byTeamDay?: Map<string, Map<string, Date>>
  /**
   * Daily sports only: normalized team → Eastern day → that day's opponent (the schedule's own team
   * name) and whether the team is at home. Read by the AF projection to name a selected day's opponent
   * (lib/projections/dailySportOutlook.ts); the lock itself ignores it. On a doubleheader, the first.
   */
  opponentsByTeamDay?: Map<string, Map<string, { opponent: string; home: boolean }>>
  warnings: string[]
}

/** The US Eastern calendar day of an instant as 'YYYY-MM-DD' — the same rule `game_date` is written by. */
export function easternDayKey(instant: Date): string | null {
  const day = easternCalendarDay(instant)
  return day ? day.toISOString().slice(0, 10) : null
}

function setOpponentForDay(
  opponents: Map<string, Map<string, { opponent: string; home: boolean }>>,
  team: string,
  day: string,
  opponent: string | null | undefined,
  home: boolean,
): void {
  if (!opponent) return
  const days = opponents.get(team) ?? new Map<string, { opponent: string; home: boolean }>()
  if (!days.has(day)) days.set(day, { opponent, home })
  opponents.set(team, days)
}

function setEarliestForDay(byTeamDay: Map<string, Map<string, Date>>, team: string, day: string, kickoff: Date): void {
  const days = byTeamDay.get(team) ?? new Map<string, Date>()
  const existing = days.get(day)
  if (!existing || kickoff.getTime() < existing.getTime()) days.set(day, kickoff)
  byTeamDay.set(team, days)
}

/**
 * Build the per-team kickoff map for one NFL week from `SportsGame`. Prefers rows
 * whose `week` is populated (the espn_live source carries it; api_sports does
 * not), dedups duplicate provider rows to the earliest kickoff per team.
 */
export async function buildWeekKickoffMap(
  prisma: PrismaClient,
  args: { sport: string; season: number; week: number; scoringWindow?: { start: Date; end: Date } },
): Promise<WeekKickoffs> {
  const warnings: string[] = []
  const byTeam = new Map<string, Date>()
  let firstKickoff: Date | null = null
  const sport = String(args.sport).toUpperCase()

  /*
   * 🛑 NHL PLAYERS NEVER LOCKED. This returned "NFL only" for every other sport, and a daily
   * sport's matchup scores the WHOLE WEEK's games for whoever sits in a starter slot at scoring
   * time — so a manager could start a player after his games were played, or bench one after a
   * bad night. A daily sport now locks from the same games the week is closed on (`readWeekGames`,
   * the Eastern-day window): each player at his team's FIRST game of the week under the default
   * mode, or the whole lineup at the week's first game. Once his first game starts, the week he
   * is scored for is fixed.
   *
   * The branch keys on the lists, not on a sport name, so NBA locked the moment it joined
   * `DATE_WINDOWED_SPORTS`. Its roster teams are Rolling Insights full names ("Oklahoma City
   * Thunder", fixtures/live.NBA.json) and its games are TheSportsDB's `strHomeTeam`/`strAwayTeam`.
   * ⚠ No NBA TheSportsDB fixture is committed, so the two spellings have not been compared: a team
   * the feeds name differently ("LA Clippers" / "Los Angeles Clippers") fails open, as a bye does.
   *
   * ⚠ NCAAB IS NOT HERE — it has its own branch below. Its `SportsGame` schedule is incomplete (see
   * RI_SCHEDULE_SLATE_SPORTS), and a lock read from a partial slate would leave some teams unlocked
   * with no warning.
   */
  /*
   * 🛑 NCAAF PLAYERS NEVER LOCKED — a college lineup stayed editable all week, after kickoff.
   *
   * NCAAF carries a real week, so kickoffs come from that week's games, like NFL. Two things differ:
   *
   *   - THE SOURCE IS CFBD's schedule rows (`source: 'cfbd'`), not the ranked live-score feeds
   *     `readWeekGames` reads. Measured on the test DB (2026 week 4): CFBD 285 games, TheSportsDB 123
   *     — a lock read from the partial feed would leave most teams unlocked with no warning. And
   *     CFBD's school spellings are the ones the pool's own crosswalk is built on; ESPN's carry
   *     mascots ("Vanderbilt Commodores") that match nothing.
   *   - THE TEAM NAMES DIFFER IN KIND. A drafted player's team is Rolling Insights' formal name
   *     ("University of Mississippi"); CFBD says "Ole Miss". Both sides go through the crosswalk the
   *     draft-pool logos already use (`cfbdScheduleTeamKeys`), which keeps "Miami University" (Ohio)
   *     apart from "University of Miami". A team it cannot place fails open, as a bye does.
   *
   * ⚠ THE LOOSE KEY IS DROPPED WHEREVER TWO SCHOOLS SHARE IT, AND THAT IS JUDGED OVER THE WHOLE
   * SEASON, NOT THIS WEEK. "Illinois" and D-III "Illinois College" are both "illinois" loosely.
   * Judged per week, the week Illinois is on a bye would leave the loose key to Illinois College
   * alone — and every Illinois player would lock at the wrong school's kickoff. Exact names are
   * always kept; an Illinois player ("University of Illinois" -> "Illinois") matches exactly.
   *
   * ⚠ A KICKOFF TIME CFBD HAS NOT ANNOUNCED IS STORED AS MIDNIGHT EASTERN ON GAME DAY. Measured on the
   * test DB's schedule (fetched 2026-09-03): about 40 games a week in weeks 4-9 still carried it. Those
   * players lock at the start of game day — early, never late — until the schedule refresh brings the
   * real time. Failing a TBD game open instead would let a lineup change after the real kickoff.
   */
  if (isNcaafLockSport(sport)) {
    const [games, seasonTeams] = await Promise.all([
      prisma.sportsGame.findMany({
        where: { sport: 'NCAAF', source: 'cfbd', season: args.season, week: args.week, seasonType: 'regular', startTime: { not: null } },
        select: { homeTeam: true, awayTeam: true, startTime: true },
      }) as Promise<Array<{ homeTeam: string; awayTeam: string; startTime: Date | null }>>,
      prisma.sportsGame.findMany({
        where: { sport: 'NCAAF', source: 'cfbd', season: args.season },
        select: { homeTeam: true, awayTeam: true },
        distinct: ['homeTeam', 'awayTeam'],
      }) as Promise<Array<{ homeTeam: string; awayTeam: string }>>,
    ])
    const schoolsByLoose = new Map<string, Set<string>>()
    for (const g of seasonTeams) {
      for (const team of [g.homeTeam, g.awayTeam]) {
        const { exact, loose } = cfbdScheduleTeamKeys(team)
        if (!loose) continue
        schoolsByLoose.set(loose, (schoolsByLoose.get(loose) ?? new Set()).add(exact))
      }
    }
    const setEarliest = (key: string, kickoff: Date) => {
      const existing = byTeam.get(key)
      if (!existing || kickoff.getTime() < existing.getTime()) byTeam.set(key, kickoff)
    }
    for (const g of games) {
      if (!g.startTime) continue
      const kickoff = g.startTime
      if (!firstKickoff || kickoff.getTime() < firstKickoff.getTime()) firstKickoff = kickoff
      for (const team of [g.homeTeam, g.awayTeam]) {
        const { exact, loose } = cfbdScheduleTeamKeys(team)
        if (exact) setEarliest(`x:${exact}`, kickoff)
        if (loose && (schoolsByLoose.get(loose)?.size ?? 0) <= 1) setEarliest(`l:${loose}`, kickoff)
      }
    }
    if (games.length === 0) {
      warnings.push(`No NCAAF (CFBD) games found for season ${args.season} week ${args.week}; lineup locks fall open (no player locked).`)
    }
    return { byTeam, firstKickoff, warnings }
  }

  /*
   * 🛑 NCAAB PLAYERS NEVER LOCKED. Its only complete slate is the Rolling Insights season schedule
   * (see RI_SCHEDULE_SLATE_SPORTS — `SportsGame` holds 243 of a week's 310 games), and that schedule
   * was parsed without its teams, so there was nothing to match a player against.
   *
   * It now keeps `home_team` / `away_team`, and those are Rolling Insights' formal names — the SAME
   * vendor, and the same spelling, as the NCAAB player pool. Measured (2025-26 fixture against the
   * test DB pool): 366 of 369 pool teams match on `normalizeLockTeam`, 18,155 of 18,209 players, no
   * two schools sharing a key. The three misses (Hartford, St. Francis Brooklyn, Savannah State) play
   * no Division I schedule, so failing open is correct for them.
   *
   * The lock reads the SAME slate the finalizer seals the week on (`readRiScheduleWindow`, the
   * Eastern-day window), so a lock and a seal cannot disagree about which games exist.
   *
   * ⚠ Rows synced before the teams were kept carry none: those games cannot lock anyone, and that is
   * said in a warning rather than read as "no game". The next schedule sync writes them.
   * ⚠ A game with no start time locks at the start of its Eastern day — early, never late.
   */
  if (DATE_WINDOWED_SPORTS.includes(sport) && RI_SCHEDULE_SLATE_SPORTS.includes(sport)) {
    // Prime a schedule-derived opener for a season past the curated table (dynasty year 2+).
    if (!args.scoringWindow) await ensureDailySportSeasonStart(sport, args.season, { db: prisma })
    const window = args.scoringWindow ?? resolveDailySportWeekWindow(sport, args.season, args.week)
    if (!window) {
      warnings.push(`${sport} season ${args.season} has no recorded opener; lineup locks fall open (no player locked).`)
      return { byTeam, firstKickoff, warnings }
    }
    const games = await readRiScheduleWindow(prisma as never, {
      sport,
      season: args.season,
      window,
    })
    if (games == null) {
      warnings.push(`${sport} ${args.season} schedule is not synced yet; lineup locks fall open (no player locked).`)
      return { byTeam, firstKickoff, warnings }
    }
    let teamless = 0
    const byTeamDay = new Map<string, Map<string, Date>>()
    const opponentsByTeamDay = new Map<string, Map<string, { opponent: string; home: boolean }>>()
    for (const g of games) {
      // The finalizer's regular slate: labelled regular, or unlabelled. A replaced game's replacement is its own row.
      if (g.seasonType != null && g.seasonType !== 'regular') continue
      if (g.replacedBy || String(g.status ?? '').toLowerCase() === 'replaced') continue
      // A postponed MLB original does not start a scoring game; the makeup locks on its own date.
      if (sport === 'MLB' && String(g.status ?? '').toLowerCase() === 'postponed') continue
      if (sport === 'SOCCER' ? (!g.homeTeamId && !g.awayTeamId) : (!g.homeTeam && !g.awayTeam)) {
        teamless += 1
        continue
      }
      const kickoff = g.startTime ? new Date(g.startTime) : new Date(`${g.day}T04:00:00.000Z`)
      if (Number.isNaN(kickoff.getTime())) continue
      if (!firstKickoff || kickoff.getTime() < firstKickoff.getTime()) firstKickoff = kickoff
      for (const [team, teamId, opponent, home] of [
        [g.homeTeam, g.homeTeamId, g.awayTeam, true],
        [g.awayTeam, g.awayTeamId, g.homeTeam, false],
      ] as const) {
        // The RI soccer player pool stores club IDs (e.g. "7"), while the schedule's
        // display fields contain club names. Both feeds carry the same stable numeric IDs.
        const key = normalizeLockTeam(sport, sport === 'SOCCER' ? teamId : team)
        if (!key) continue
        const existing = byTeam.get(key)
        if (!existing || kickoff.getTime() < existing.getTime()) byTeam.set(key, kickoff)
        // `g.day` IS the Eastern day (the schedule is keyed on it), so a no-time game's placeholder
        // instant — which falls on the PREVIOUS Eastern day in winter — never decides the day.
        if (g.day) {
          setEarliestForDay(byTeamDay, key, g.day, kickoff)
          setOpponentForDay(opponentsByTeamDay, key, g.day, opponent, home)
        }
      }
    }
    if (teamless > 0) {
      warnings.push(sport === 'SOCCER'
        ? `${teamless} SOCCER game(s) this week have no club IDs; their players are not locked until the next schedule sync.`
        : `${teamless} ${sport} game(s) this week were synced before team names were kept; their players are not locked until the next schedule sync.`)
    }
    if (games.length === 0) {
      warnings.push(`No ${sport} games in the schedule for season ${args.season} week ${args.week}; lineup locks fall open (no player locked).`)
    }
    return { byTeam, firstKickoff, byTeamDay, opponentsByTeamDay, warnings }
  }

  if (
    sport !== 'NFL' &&
    DATE_WINDOWED_SPORTS.includes(sport) &&
    !RI_SCHEDULE_SLATE_SPORTS.includes(sport)
  ) {
    // Prime a schedule-derived opener for a season past the curated table (dynasty year 2+).
    if (!args.scoringWindow) await ensureDailySportSeasonStart(sport, args.season, { db: prisma })
    const seasonStart = resolveDailySportSeasonStart(sport, args.season)
    const window = args.scoringWindow ?? (seasonStart ? weekWindowFromSeasonStart(seasonStart, args.week) : null)
    if (!window) {
      warnings.push(`${sport} season ${args.season} has no recorded opener; lineup locks fall open (no player locked).`)
      return { byTeam, firstKickoff, warnings }
    }
    const games = await readWeekGames(prisma, {
      sport,
      season: args.season,
      week: args.week,
      seasonType: 'regular',
      dateWindow: { start: new Date(window.start), end: new Date(window.end) },
    })
    const byTeamDay = new Map<string, Map<string, Date>>()
    const opponentsByTeamDay = new Map<string, Map<string, { opponent: string; home: boolean }>>()
    for (const g of games) {
      if (!g.startTime) continue
      const kickoff = g.startTime
      if (!firstKickoff || kickoff.getTime() < firstKickoff.getTime()) firstKickoff = kickoff
      // A 10pm Eastern tip is that Eastern day's game even though its UTC date is the next day.
      const day = easternDayKey(kickoff)
      for (const team of [g.homeTeam, g.awayTeam]) {
        const key = normalizeLockTeam(sport, team)
        if (!key) continue
        const existing = byTeam.get(key)
        if (!existing || kickoff.getTime() < existing.getTime()) byTeam.set(key, kickoff)
        if (day) {
          setEarliestForDay(byTeamDay, key, day, kickoff)
          const home = team === g.homeTeam
          setOpponentForDay(opponentsByTeamDay, key, day, home ? g.awayTeam : g.homeTeam, home)
        }
      }
    }
    if (games.length === 0) {
      warnings.push(`No ${sport} games found for season ${args.season} week ${args.week}; lineup locks fall open (no player locked).`)
    }
    return { byTeam, firstKickoff, byTeamDay, opponentsByTeamDay, warnings }
  }

  if (sport !== 'NFL') {
    // Named from the lists, so this cannot go stale again when the next sport joins.
    const lockable = ['NFL', 'NCAAF', ...DATE_WINDOWED_SPORTS]
    warnings.push(`Lineup lock schedule lookup is wired for ${lockable.join(', ')} only; ${args.sport} players are not locked.`)
    return { byTeam, firstKickoff, warnings }
  }

  const rows = (await prisma.sportsGame.findMany({
    where: { sport: 'NFL', season: args.season, week: args.week, startTime: { not: null } },
    select: { homeTeam: true, awayTeam: true, startTime: true, seasonType: true, source: true, fetchedAt: true },
  })) as NflKickoffRow[]
  const regular = nflRegularSlate(rows)
  if (regular.length < rows.length) {
    warnings.push(`Ignored ${rows.length - regular.length} NFL preseason/postseason row(s) filed under season ${args.season} week ${args.week}.`)
  }
  const games = nflConsensusKickoffs(regular)
  const outvoted = regular.filter((r) => !games.some((g) => sameNflFixture(g, r) && g.startTime?.getTime() === r.startTime?.getTime()))
  if (outvoted.length > 0) {
    warnings.push(`${outvoted.length} NFL schedule row(s) for season ${args.season} week ${args.week} disagreed with the other feeds' kickoff and were not used.`)
  }

  for (const g of games) {
    if (!g.startTime) continue
    const kickoff = g.startTime
    if (!firstKickoff || kickoff.getTime() < firstKickoff.getTime()) firstKickoff = kickoff
    for (const team of [g.homeTeam, g.awayTeam]) {
      const key = normalizeNflTeam(team)
      if (!key) continue
      const existing = byTeam.get(key)
      if (!existing || kickoff.getTime() < existing.getTime()) byTeam.set(key, kickoff)
    }
  }

  if (games.length === 0) {
    warnings.push(`No NFL games found for season ${args.season} week ${args.week}; lineup locks fall open (no player locked).`)
  }
  return { byTeam, firstKickoff, warnings }
}

/**
 * How far an untagged game may sit from the week's tagged regular-season games and still count. A full
 * week: a source may tag only PART of a slate (one Thursday game), and every Thursday-to-Monday game
 * must still survive. The leaks it removes sit four weeks away (preseason) or months away (postseason).
 */
const NFL_SLATE_MARGIN_MS = 7 * 86_400_000

/**
 * One NFL week's REGULAR-SEASON games out of everything filed under that week number. Pure.
 *
 * 🛑 PRESEASON GAMES LOCKED THE FIRST WEEKS OF THE SEASON IN AUGUST. Several schedule sources file
 * preseason (and postseason) games under the same `season` and `week` numbers as the regular season,
 * and some leave `seasonType` null. Measured on production 2026-11-09: 2026 weeks 1–4 each carried 16–32
 * August preseason rows (`api_sports`/`rolling_insights` tagged `pre`; `espn` week 2 and `espn_live`
 * weeks 3–4 untagged), and 2025 weeks 1–3 carried 16 untagged August rows each. A team's lock is its
 * EARLIEST game that week, so every team in those weeks "kicked off" in August — players locked the
 * whole week, and `firstKickoff` (the trade deadline) read as long past.
 *
 * So: rows tagged `pre`/`post` are dropped, and when the week has tagged `regular` rows, an untagged row
 * counts only within a week of them — the same week's games from a source that does not tag (in-season
 * the untagged sources carry the same kickoffs, so nothing real is lost). Two days was tried first and
 * dropped Sunday and Monday games whenever only Thursday's game was tagged (e2e zombie rehearsal). A week with NO tagged regular row
 * keeps every untagged row: there is nothing to judge them against, and dropping the whole slate would
 * leave every player unlocked.
 */
export function nflRegularSlate<T extends { startTime: Date | null; seasonType?: string | null }>(rows: readonly T[]): T[] {
  const typed = (t: string | null | undefined) => String(t ?? '').trim().toLowerCase()
  const kept = rows.filter((r) => r.startTime && typed(r.seasonType) !== 'pre' && typed(r.seasonType) !== 'post')
  const regular = kept.filter((r) => typed(r.seasonType) === 'regular').map((r) => r.startTime!.getTime())
  if (regular.length === 0) return kept
  const from = Math.min(...regular) - NFL_SLATE_MARGIN_MS
  const to = Math.max(...regular) + NFL_SLATE_MARGIN_MS
  return kept.filter((r) => typed(r.seasonType) === 'regular' || (r.startTime!.getTime() >= from && r.startTime!.getTime() <= to))
}

type NflKickoffRow = {
  homeTeam: string
  awayTeam: string
  startTime: Date | null
  seasonType?: string | null
  source?: string | null
  fetchedAt?: Date | null
}

/** A row this much older than the newest row for its game is a feed that has stopped updating it. */
const NFL_KICKOFF_STALE_MS = 24 * 60 * 60 * 1000

function nflFixtureKey(row: { homeTeam: string | null; awayTeam: string | null }): string {
  return [normalizeNflTeam(row.homeTeam), normalizeNflTeam(row.awayTeam)].sort().join('|')
}

function sameNflFixture(a: NflKickoffRow, b: NflKickoffRow): boolean {
  return nflFixtureKey(a) === nflFixtureKey(b)
}

/**
 * ONE kickoff per NFL game when the feeds disagree about it. Pure.
 *
 * 🛑 A FLEXED GAME LOCKED ITS PLAYERS SEVEN HOURS EARLY (2026-11-25). Every feed keeps its own row per
 * game and a team locks at its EARLIEST row, so one feed that missed a schedule change decided the lock
 * for both teams. Measured on production for 2026 week 12: CLE–LV was flexed to Sunday night, and
 * Rolling Insights (refreshed 19:57 UTC) and TheSportsDB (18:12) both say 8:20 PM ET, while API-Sports
 * (07:01, the same day) still says 1:00 PM — so every Browns and Raiders player locked at 1:00 PM.
 * JAX–TEN and LAC–NE were swapped in the same flex, and API-Sports has each of them in the other slot.
 *
 * The rule, per game:
 *   1. Rows more than a day older than that game's newest row are a feed that stopped updating it, and
 *      are dropped (`NFL_KICKOFF_STALE_MS`). A row with no `fetchedAt` is never dropped.
 *   2. Of the rest, the kickoff MOST rows carry wins — one feed lagging is outvoted by two that agree.
 *   3. A tie takes the EARLIEST kickoff: when nothing settles it, locking a player early only costs a
 *      swap, while locking him late lets him be moved after his game started.
 *
 * So the old earliest-row rule is still what happens whenever the feeds cannot outvote each other.
 * Every row carrying the winning kickoff is kept (same input order), so `nflRegularSlate`'s callers see
 * the same shape; rows with a losing kickoff are dropped.
 */
export function nflConsensusKickoffs<T extends NflKickoffRow>(rows: readonly T[]): T[] {
  const byGame = new Map<string, T[]>()
  for (const row of rows) {
    if (!row.startTime) continue
    const key = nflFixtureKey(row)
    const list = byGame.get(key)
    if (list) list.push(row)
    else byGame.set(key, [row])
  }
  const keep = new Set<T>()
  for (const list of byGame.values()) {
    const stamps = list.map((r) => (r.fetchedAt ? r.fetchedAt.getTime() : null))
    const newest = Math.max(...stamps.map((s) => s ?? -Infinity))
    const current = list.filter((r, i) => stamps[i] == null || !Number.isFinite(newest) || stamps[i]! >= newest - NFL_KICKOFF_STALE_MS)
    const votes = new Map<number, number>()
    for (const r of current) {
      const t = r.startTime!.getTime()
      votes.set(t, (votes.get(t) ?? 0) + 1)
    }
    let winner: number | null = null
    for (const [t, n] of votes) {
      if (winner == null || n > votes.get(winner)! || (n === votes.get(winner)! && t < winner)) winner = t
    }
    for (const r of current) if (r.startTime!.getTime() === winner) keep.add(r)
  }
  return rows.filter((r) => keep.has(r))
}

type LockOverride = { week?: number; rosterId?: string; playerId?: string }

/**
 * Read lock mode + manual-lock weeks + emergency overrides from league settings.
 *
 * The `daily` mode needs THREE things, and anything less keeps the mode every existing league has:
 *   1. `sportConfig.lineupLockType === 'daily'`,
 *   2. `sportConfig.dailyLineupsEnabled === true` — the explicit per-league opt-in, default off, and
 *   3. `sport` passed and in `DAILY_LINEUP_LOCK_SPORTS` (never NFL/NCAAF).
 * Callers that pass no sport (the commissioner route, survivor scoring) therefore see exactly what they
 * saw before. When 'daily' is requested but not in effect, `warnings` says so instead of falling back
 * silently.
 */
export function readLineupLockSettings(
  leagueSettings: unknown,
  sport?: string | null,
): {
  mode: LineupLockMode
  manualLockedWeeks: Set<number>
  overrides: LockOverride[]
  warnings: string[]
} {
  const settings = (leagueSettings ?? {}) as Record<string, unknown>
  const sc = (settings.sportConfig ?? {}) as Record<string, unknown>
  const warnings: string[] = []
  let mode: LineupLockMode = resolveLineupLockMode(sc.lineupLockType)
  const requestedDaily = String(sc.lineupLockType ?? '').trim().toLowerCase() === 'daily'
  if (requestedDaily && sport != null) {
    const sportKey = String(sport).trim().toUpperCase()
    if (!DAILY_LINEUP_LOCK_SPORTS.includes(sportKey)) {
      warnings.push(`lineupLockType 'daily' is not supported for ${sportKey}; locking per_player_kickoff.`)
    } else if (sc.dailyLineupsEnabled !== true) {
      warnings.push(
        "lineupLockType 'daily' is set but dailyLineupsEnabled is not; locking per_player_kickoff " +
          "(each player at his team's first game of the week). See docs/DAILY_LINEUPS_DESIGN.md.",
      )
    } else {
      mode = 'daily'
      warnings.push(
        'Daily lineup lock is active: players lock at their own game start each day and unlock the next day; ' +
          'each day is scored on that day\'s starters (lib/redraft/dailyLineups.ts). See docs/DAILY_LINEUPS_DESIGN.md.',
      )
    }
  }
  const manualLockedWeeks = new Set<number>(
    Array.isArray(sc.lineupLockManualWeeks)
      ? (sc.lineupLockManualWeeks as unknown[]).map((w) => Number(w)).filter((w) => Number.isFinite(w))
      : [],
  )
  const overrides: LockOverride[] = Array.isArray(sc.lineupLockOverrides)
    ? (sc.lineupLockOverrides as LockOverride[])
    : []
  return { mode, manualLockedWeeks, overrides, warnings }
}

export type LockablePlayer = {
  playerId: string
  team?: string | null
  isLocked?: boolean | null
}

type LockContext = {
  sport: string
  mode: LineupLockMode
  manualLocked: boolean
  overrides: LockOverride[]
  kickoffs: WeekKickoffs
  /** Roster id → the club he is on now (null = none); see `currentTeamByPlayerId` on the hydrators. */
  currentTeamByPlayerId?: ReadonlyMap<string, string | null>
}

async function loadLockContext(
  prisma: PrismaClient,
  args: {
    sport: string
    season: number
    week: number
    leagueSettings: unknown
    currentTeamByPlayerId?: ReadonlyMap<string, string | null>
  },
): Promise<LockContext> {
  const settings = readLineupLockSettings(args.leagueSettings, args.sport)
  const { mode, manualLockedWeeks, overrides } = settings
  const leagueSettings = args.leagueSettings as { survivorGuillotine?: { scoringWindow?: { period?: number; startsAt?: string; endsAt?: string } } } | null
  const configured = leagueSettings?.survivorGuillotine?.scoringWindow
  const startsAt = configured?.startsAt ? new Date(configured.startsAt) : null
  const endsAt = configured?.endsAt ? new Date(configured.endsAt) : null
  const start = startsAt && Number.isFinite(startsAt.getTime()) ? easternCalendarDay(startsAt) : null
  const end = endsAt && Number.isFinite(endsAt.getTime()) ? easternCalendarDay(new Date(endsAt.getTime() - 1)) : null
  const scoringWindow = configured?.period === args.week && start && end && end >= start ? { start, end: new Date(end.getTime() + 86400000) } : undefined
  // manual mode needs no schedule; kickoff-based modes do.
  const schedule: WeekKickoffs =
    mode === 'manual'
      ? { byTeam: new Map<string, Date>(), firstKickoff: null as Date | null, warnings: [] as string[] }
      : await buildWeekKickoffMap(prisma, { sport: args.sport, season: args.season, week: args.week, scoringWindow })
  const kickoffs: WeekKickoffs = settings.warnings.length
    ? { ...schedule, warnings: [...settings.warnings, ...schedule.warnings] }
    : schedule
  return {
    sport: args.sport,
    mode,
    manualLocked: manualLockedWeeks.has(args.week),
    overrides,
    kickoffs,
    currentTeamByPlayerId: args.currentTeamByPlayerId,
  }
}

/**
 * `rosterId|playerId` for every player locked in this week, or an empty set outside a Lock-In league — without
 * a query, so no other league touches the table. Read through the client the caller passed (this file is in
 * client bundles and must not import one).
 */
async function loadLockedInPlayers(
  prisma: PrismaClient,
  args: { sport: string; season: number; week: number; leagueSettings: unknown; rosterIds: readonly string[] },
): Promise<ReadonlySet<string>> {
  if (args.rosterIds.length === 0 || readGamesCountSetting(args.leagueSettings, args.sport).mode !== 'lock_in') return new Set()
  const rows = await prisma.redraftGamesCountChoice.findMany({
    where: { rosterId: { in: [...args.rosterIds] }, season: args.season, week: args.week, lockedGameId: { not: null } },
    select: { rosterId: true, playerId: true },
  })
  return new Set(rows.map((r) => `${r.rosterId}|${r.playerId}`))
}

function stampLineupLock<T extends LockablePlayer>(
  player: T,
  ctx: LockContext,
  scope: { week: number; rosterId: string; now: Date; lockedIn: ReadonlySet<string> },
): T {
  const emergencyUnlocked = ctx.overrides.some(
    (o) =>
      (o.week == null || Number(o.week) === scope.week) &&
      (o.rosterId == null || o.rosterId === scope.rosterId) &&
      (o.playerId == null || o.playerId === player.playerId),
  )
  // The club he plays for NOW, not the `team` snapshot stored when he was added — a traded player
  // otherwise locks at his old club's kickoff. No entry = keep the stored team (see the resolver).
  const lockTeam = ctx.currentTeamByPlayerId?.has(player.playerId)
    ? ctx.currentTeamByPlayerId.get(player.playerId)
    : player.team
  const playerKickoffUtc =
    lockTeamLookupKeys(ctx.sport, lockTeam)
      .map((key) => ctx.kickoffs.byTeam.get(key))
      .find((kickoff): kickoff is Date => kickoff != null) ?? null
  // daily mode: his earliest start on TODAY's Eastern day, looked up under the same team keys.
  const today = ctx.mode === 'daily' ? easternDayKey(scope.now) : null
  const playerKickoffTodayUtc =
    today == null
      ? null
      : (lockTeamLookupKeys(ctx.sport, lockTeam)
          .map((key) => ctx.kickoffs.byTeamDay?.get(key)?.get(today))
          .find((kickoff): kickoff is Date => kickoff != null) ?? null)
  const isLocked = computeLineupLock({
    mode: ctx.mode,
    now: scope.now,
    playerKickoffUtc,
    playerKickoffTodayUtc,
    firstKickoffUtc: ctx.kickoffs.firstKickoff,
    manualLocked: ctx.manualLocked,
    emergencyUnlocked,
  })
  const lockedIn = !emergencyUnlocked && scope.lockedIn.has(`${scope.rosterId}|${player.playerId}`)
  return { ...player, isLocked: isLocked || lockedIn }
}

/**
 * Stamp derived `isLocked` onto each roster player for the given week. Reuses the
 * pure `computeLineupLock` so what we test is what enforces. Returns the players
 * with `isLocked` set (other fields untouched) plus any schedule data warnings.
 */
export async function hydrateRedraftLineupLocks<T extends LockablePlayer>(
  prisma: PrismaClient,
  args: {
    sport: string
    season: number
    week: number
    rosterId: string
    leagueSettings: unknown
    players: T[]
    now?: Date
    /**
     * Roster id → current team, from `resolveCurrentLockTeams` (lineupLockCurrentTeam.ts, server-only).
     * Used for the kickoff lookup only; the returned players keep their own `team`.
     */
    currentTeamByPlayerId?: ReadonlyMap<string, string | null>
  },
): Promise<{ players: T[]; warnings: string[] }> {
  const now = args.now ?? new Date()
  const ctx = await loadLockContext(prisma, args)
  const lockedIn = await loadLockedInPlayers(prisma, { ...args, rosterIds: [args.rosterId] })
  const players = args.players.map((p) => stampLineupLock(p, ctx, { week: args.week, rosterId: args.rosterId, now, lockedIn }))
  return { players, warnings: ctx.kickoffs.warnings }
}

/**
 * The same derivation for every roster in a league at once: ONE schedule read, not
 * one per roster. Each player carries its own `rosterId`, which scopes emergency
 * overrides exactly as `hydrateRedraftLineupLocks` does for a single roster.
 */
export async function hydrateRedraftLineupLocksForRosters<T extends LockablePlayer & { rosterId: string }>(
  prisma: PrismaClient,
  args: {
    sport: string
    season: number
    week: number
    leagueSettings: unknown
    players: T[]
    now?: Date
    /** As on `hydrateRedraftLineupLocks`. */
    currentTeamByPlayerId?: ReadonlyMap<string, string | null>
  },
): Promise<{ players: T[]; warnings: string[] }> {
  if (args.players.length === 0) return { players: [], warnings: [] }
  const now = args.now ?? new Date()
  const ctx = await loadLockContext(prisma, args)
  const lockedIn = await loadLockedInPlayers(prisma, { ...args, rosterIds: [...new Set(args.players.map((p) => p.rosterId))] })
  const players = args.players.map((p) => stampLineupLock(p, ctx, { week: args.week, rosterId: p.rosterId, now, lockedIn }))
  return { players, warnings: ctx.kickoffs.warnings }
}
