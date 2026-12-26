import 'server-only'
import { Prisma, type PrismaClient } from '@prisma/client'
import { buildNextGameMap } from '@/lib/core-app/nextGameMap'
import { rosterIdSpaceOf } from '@/lib/core-app/rosterIdSpace'
import { teamLogoUrl } from '@/lib/core-app/teamLogo'
import { loadMatchupAfProjections } from '@/lib/matchup-center/afProjections'
import { lookupProjections } from '@/lib/core-app/playerProjections'
import { loadNflSpecialistRates } from '@/lib/af-projections/nflSpecialistRates'
import type { SpecialistRate } from '@/lib/af-projections/nflSpecialistRatesModel'
import { scoreTeamDefenseRate } from '@/lib/projections/leagueScoring'
import { buildHeadshotUrl } from '@/lib/player-media-urls'
import { getTeamInfo, normalizeTeamAbbrev } from '@/lib/team-abbrev'
import { getGameWeather } from '@/lib/core-app/gameWeather'
import { resolveEffectiveRedraftWeek } from '@/lib/season-week/effectiveRedraftWeek'
import { byeWeeksFromSchedule, rankDefensesVsPosition, type AllowedRow, type NflPlayerOutlook, type OpponentRank, type RosterGameWeather, type SeasonFixture } from './nflRosterOutlookModel'

/**
 * The week's outlook for the NFL players on a roster, read from what is already stored. No provider
 * is called: projections from `fantasy_projections` (the AF engine, in this league's scoring), the
 * fixture from `SportsGame`, defense-versus-position from `player_game_stats`.
 *
 * Returns an empty map, never throws, for any league that is not NFL in Sleeper's id space, and for
 * any part that fails: a roster with no outlook is the screen as it was.
 */

type Db = Pick<PrismaClient, 'redraftSeason' | 'sportsGame' | 'sportsPlayerRecord' | '$queryRaw'>

export type NflRosterOutlookArgs = {
  league: { id: string; sport: string | null; season: number | null; platform: string | null; settings: unknown }
  players: ReadonlyArray<{ id: string; team: string | null; position: string | null }>
  /** The week to show. Defaults to the week the league's own season is on. */
  week?: number | null
}

const RANKS_TTL_MS = 30 * 60_000
const OFF_SEASON_TYPES = ['pre', 'preseason', 'post', 'postseason']
const ranksCache = new Map<string, { at: number; ranks: Promise<Map<string, OpponentRank>> }>()

/**
 * Every defense's rank against every position, from the season's games before `week`. Cached 30 min.
 *
 * 🛑 THE READ IS SHARED WHILE IT RUNS, NOT ONLY ONCE IT HAS FINISHED (2026-12-26). The home page prices four matchups
 * at once, and with only finished answers kept, all four ran this query together: 2.4 s each on average in production
 * and 7.5 s at worst, on the first visit after a restart or a quiet half hour. A failed read is dropped at once.
 */
export function loadDefenseVsPositionRanks(db: Pick<Db, '$queryRaw'>, season: number, week: number, now = Date.now()): Promise<Map<string, OpponentRank>> {
  const key = `${season}:${week}`
  const hit = ranksCache.get(key)
  if (hit && now - hit.at < RANKS_TTL_MS) return hit.ranks
  const ranks = readDefenseVsPositionRanks(db, season, week).catch((error: unknown) => {
    if (ranksCache.get(key)?.ranks === ranks) ranksCache.delete(key)
    throw error
  })
  ranksCache.set(key, { at: now, ranks })
  return ranks
}

/**
 * ⚠ ONE WEEK AT A TIME, SO THE INDEX IS USED — the same reason as `nflSpecialistRates.ts`: asked for the season in one
 * go, Postgres reads the whole 1 GB table (111,000 pages from disk) for these 33,000 rows.
 */
export function pointsAllowedSql(season: number, week: number): Prisma.Sql {
  // A stored player row is keyed "NFL:<id>"; a game line carries the bare id.
  return Prisma.sql`
    select upper(g.opponent) as defense, upper(p.position) as position, g."weekOrRound" as week, sum(g."fantasyPoints")::float8 as points
    from generate_series(
      (select min("weekOrRound") from player_game_stats where "sportType" = 'NFL' and season = ${season}),
      ${week - 1}::int
    ) as season_week(week)
    cross join lateral (
      select "playerId", opponent, "weekOrRound", "fantasyPoints"
      from player_game_stats
      where "sportType" = 'NFL' and season = ${season} and "weekOrRound" = season_week.week and opponent is not null
      offset 0
    ) g
    join sports_players p on p.id = 'NFL:' || g."playerId" and p.sport = 'NFL'
    where upper(p.position) in ('QB', 'RB', 'WR', 'TE', 'K')
    group by 1, 2, 3`
}

async function readDefenseVsPositionRanks(db: Pick<Db, '$queryRaw'>, season: number, week: number): Promise<Map<string, OpponentRank>> {
  const rows = await db.$queryRaw<Array<{ defense: string | null; position: string | null; week: number; points: number | null }>>(pointsAllowedSql(season, week))
  const allowed: AllowedRow[] = []
  for (const r of rows) {
    const defense = normalizeTeamAbbrev(r.defense)
    if (!defense || !getTeamInfo(defense) || !r.position || r.points == null) continue
    allowed.push({ defense, position: r.position, week: Number(r.week), points: Number(r.points) })
  }
  return rankDefensesVsPosition(allowed)
}

const byeCache = new Map<number, { at: number; byes: Map<string, number> }>()

/** Each club's bye week this season, from the stored regular-season schedule. Cached 30 min. */
export async function loadNflByeWeeks(db: Pick<Db, 'sportsGame'>, season: number, now = Date.now()): Promise<Map<string, number>> {
  const hit = byeCache.get(season)
  if (hit && now - hit.at < RANKS_TTL_MS) return hit.byes
  const rows = await db.sportsGame.findMany({
    where: { sport: 'NFL', season, week: { gte: 1, lte: 18 }, OR: [{ seasonType: null }, { seasonType: { notIn: OFF_SEASON_TYPES } }] },
    select: { homeTeam: true, awayTeam: true, week: true },
  })
  const fixtures: SeasonFixture[] = []
  for (const r of rows) {
    const home = normalizeTeamAbbrev(r.homeTeam)
    const away = normalizeTeamAbbrev(r.awayTeam)
    if (r.week == null || !home || !away || !getTeamInfo(home) || !getTeamInfo(away)) continue
    fixtures.push({ week: r.week, home, away })
  }
  const byes = byeWeeksFromSchedule(fixtures)
  // An empty answer is not kept: the schedule may simply not be stored yet.
  if (byes.size > 0) byeCache.set(season, { at: now, byes })
  return byes
}

export function clearNflRosterOutlookCache(): void {
  ranksCache.clear()
  byeCache.clear()
}

export async function loadNflRosterOutlook(db: Db, args: NflRosterOutlookArgs): Promise<Map<string, NflPlayerOutlook>> {
  const out = new Map<string, NflPlayerOutlook>()
  const sport = String(args.league.sport ?? '').toUpperCase()
  const season = Number(args.league.season)
  if (sport !== 'NFL' || !Number.isInteger(season) || args.players.length === 0) return out
  if (rosterIdSpaceOf(args.league.platform, sport) !== 'sleeper') return out

  let week = args.week ?? null
  if (week == null) {
    const own = await db.redraftSeason
      .findFirst({ where: { leagueId: args.league.id, season }, select: { id: true, currentWeek: true } })
      .catch(() => null)
    // 🛑 Only Sleeper-id leagues reach here, and those are IMPORTS, whose stored currentWeek is 1 forever:
    // read raw, every player showed his week-1 opponent, kickoff and projection. The effective week takes
    // an import's week from the schedule (and keeps a native season's own week).
    // A season that has not started (week 0) stays unstarted: the effective read floors every week at 1.
    week = own && Number(own.currentWeek) >= 1
      ? await resolveEffectiveRedraftWeek(own, args.league.platform).catch(() => own.currentWeek ?? null)
      : own?.currentWeek ?? null
  }
  if (week == null || !Number.isInteger(week) || week < 1) return out

  const ids = args.players.map((p) => p.id)
  // The stored row is the fresher word on a player's club and position (a traded player's roster row is not).
  const stored = await db.sportsPlayerRecord
    .findMany({ where: { sport: 'NFL', id: { in: ids.map((id) => `NFL:${id}`) } }, select: { id: true, team: true, position: true } })
    .catch(() => [] as Array<{ id: string; team: string | null; position: string | null }>)
  const storedById = new Map(stored.map((r) => [r.id.slice(4), r]))
  const facts = args.players.map((p) => {
    const s = storedById.get(p.id)
    // A team defense's id is its club code.
    const isDefense = /^[A-Z]{2,3}$/.test(p.id) && Boolean(getTeamInfo(p.id))
    const team = normalizeTeamAbbrev(isDefense ? p.id : s?.team ?? p.team)
    return { id: p.id, team: team && getTeamInfo(team) ? team : null, position: String(isDefense ? 'DEF' : s?.position ?? p.position ?? '').toUpperCase() }
  })

  const teams = new Set(facts.map((f) => f.team).filter((t): t is string => Boolean(t)))
  const [games, projections, ranks, byes] = await Promise.all([
    db.sportsGame
      .findMany({
        where: { sport: 'NFL', season, week, OR: [{ seasonType: null }, { seasonType: { notIn: OFF_SEASON_TYPES } }] },
        select: { homeTeam: true, awayTeam: true, startTime: true, seasonType: true, venue: true },
      })
      .catch(() => []),
    loadMatchupAfProjections({ leagueId: args.league.id, playerIds: ids, season, week, sport, platform: args.league.platform, leagueSettings: args.league.settings }),
    loadDefenseVsPositionRanks(db, season, week).catch(() => new Map<string, OpponentRank>()),
    loadNflByeWeeks(db, season).catch(() => new Map<string, number>()),
  ])
  /*
   * 🛑 A TEAM DEFENSE HAD NO PROJECTION AT ALL. The AF engine writes none for DEF (production,
   * 2026-11-19: 8 of 8 drafted defenses blank in a 120-pick league, with Sleeper's number stored for
   * each). The owner's decision: show Sleeper's, labelled as Sleeper's. It is carried with its source
   * and only where the AF engine has nothing; no skill player ever gets a provider number this way.
   */
  const defenseIds = facts.filter((f) => f.position === 'DEF' && !projections.has(f.id)).map((f) => f.id)
  const defenseProjections = defenseIds.length
    ? await lookupProjections(defenseIds, { season: String(season), week }, null, sport).catch((): Awaited<ReturnType<typeof lookupProjections>> => new Map())
    : new Map()
  /*
   * A team defense with no number from either source gets its own: this season's per-game rate
   * (sacks, takeaways, how often it holds a team to each points bracket) in this league's scoring.
   * Sleeper's number exists only for weeks already imported, so a league that starts next week had
   * none (owner report, 2026-11-22). A season average: it does not adjust for the opponent.
   */
  const unpricedDefenseIds = facts.filter((f) => f.position === 'DEF' && !projections.has(f.id) && !defenseProjections.has(f.id)).map((f) => f.id)
  const unpricedDefense = new Set(unpricedDefenseIds)
  const specialistRates = unpricedDefenseIds.length
    ? await loadNflSpecialistRates(season).catch(() => new Map<string, SpecialistRate>())
    : new Map<string, SpecialistRate>()
  const nextGame = buildNextGameMap(games, teams)
  // "Bye" is said only of a week whose schedule is stored; an empty week says nothing.
  const weekHasGames = games.some((g) => g.startTime)

  // Forecasts come from the weather cache only (a roofed stadium needs none); no provider is called.
  const hosts = new Map<string, { hostTeam: string | null; kickoff: Date | null }>()
  for (const f of facts) {
    const g = f.team ? nextGame.get(f.team) : undefined
    if (g) hosts.set(f.id, { hostTeam: g.home ? f.team : g.opponent, kickoff: g.at })
  }
  const weather: Map<string, RosterGameWeather> = await getGameWeather({ sport: 'NFL', games: hosts }).catch(() => new Map())

  for (const f of facts) {
    const game = f.team ? nextGame.get(f.team) : undefined
    // Only where neither source has a number, and only in a week the club plays.
    const rate = game && unpricedDefense.has(f.id) ? specialistRates.get(f.id) : undefined
    const ownDefense = rate?.kind === 'DEF' ? scoreTeamDefenseRate(rate.perGame, args.league.settings) : null
    const af = projections.get(f.id) ?? ownDefense ?? undefined
    const provider = af == null && f.position === 'DEF' ? defenseProjections.get(f.id) : undefined
    const sleeper = provider && String(provider.source ?? '').toLowerCase() === 'sleeper' && Number.isFinite(provider.projectedPoints) ? provider.projectedPoints : null
    const projected = af ?? sleeper
    out.set(f.id, {
      projectedPoints: projected != null && Number.isFinite(projected) ? Math.round(projected * 100) / 100 : null,
      projectionSource: af != null && Number.isFinite(af) ? 'allfantasy' : sleeper != null ? 'sleeper' : null,
      opponent: game ? game.opponent : f.team && weekHasGames ? 'BYE' : null,
      homeAway: game ? (game.home ? 'home' : 'away') : null,
      kickoffTimeIso: game ? game.at.toISOString() : null,
      opponentRank: game ? ranks.get(`${game.opponent}|${f.position}`) ?? null : null,
      headshotUrl: buildHeadshotUrl(f.id, 'nfl'),
      teamLogoUrl: teamLogoUrl('NFL', f.team),
      opponentLogoUrl: game ? teamLogoUrl('NFL', game.opponent) : null,
      byeWeek: f.team ? byes.get(f.team) ?? null : null,
      weather: weather.get(f.id) ?? null,
    })
  }
  return out
}
