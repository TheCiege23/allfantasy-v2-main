/**
 * At renewal, an EXISTING season-total Best Ball league switches to no playoffs: the team with the most
 * points over the whole season wins (owner, 2026-12-04, "Yes, at renewal" — decision 1 of the best ball
 * season-end audit, docs/audits/best-ball-season-end-audit-2026-12-04.md).
 *
 * New leagues get this as their default (`getDefaultBestBallSettings`, lib/bestball/rules.ts). A league
 * created before that still carries the old `'advancement'` bracket, which a league that never plays
 * head-to-head cannot use meaningfully (audit finding 6). It changes here, between seasons, and nowhere
 * else: a season already being played was built with playoff weeks, and a no-playoff finish would wait
 * on weeks that have no games.
 *
 * Switched together, because every reader picks a different one of them:
 * - `best_ball_settings`: no playoffs, the sport's whole season (`isBestBallNoPlayoffLeague` reads this).
 * - `League.playoffTeams` 0 and `League.playoffStartWeek` null, with every settings-JSON copy of the
 *   playoff week (lib/playoff-settings/playoffStartWeekCopies.ts), as creation writes a no-playoff league.
 * - next season, while unplayed: the whole season long, its playoff week after the last week, and a
 *   schedule through the last week, which the no-playoff finish waits on (lib/bestball/noPlayoffSeason.ts).
 *
 * Head-to-head leagues and tournaments are never touched, and a league already without playoffs is left
 * exactly as it is, including a commissioner's own season length.
 */
import type { Prisma } from '@prisma/client'
import { bestBallFullSeasonWeeks } from '@/lib/bestball/rules'
import { bestBallSettingsHaveNoPlayoffs } from '@/lib/bestball/noPlayoffSeason'
import { withPlayoffStartWeekCopies } from '@/lib/playoff-settings/playoffStartWeekCopies'
import { writeSeasonRoundRobin, type ShellDb } from '@/lib/redraft/offseason/ensureNextRedraftSeasonShell'

type Obj = Record<string, unknown>

function record(value: unknown): Obj | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : null
}

export type SeasonTotalLeagueLike = {
  sport?: string | null
  leagueType?: string | null
  bestBallMode?: boolean | null
  settings?: unknown
}

/** A season-total (cumulative) Best Ball league that is not a tournament. */
export function isSeasonTotalBestBallLeague(league: SeasonTotalLeagueLike | null | undefined): boolean {
  const settings = record(league?.settings)
  const bb = record(settings?.best_ball_settings)
  if (!league || !settings || !bb) return false
  const isBestBall =
    league.bestBallMode === true ||
    league.leagueType === 'best_ball' ||
    settings.league_type === 'best_ball' ||
    settings.leagueType === 'best_ball'
  if (!isBestBall) return false
  if (bb.contestStructure === 'tournament' || bb.tournamentEnabled === true) return false
  // As `normalizeBestBallSettings` reads it: a stated format wins; otherwise cumulative scoring decides.
  return bb.matchupFormat === 'cumulative' || (bb.matchupFormat !== 'h2h' && bb.cumulativeScoring === true)
}

export type NoPlayoffRenewalSwitch = {
  /** The league's settings with no playoffs, every playoff-week copy cleared. */
  settings: Obj
  /** The season the league now plays: the sport's whole season. */
  weeks: number
}

/**
 * The switch for a season-total league that still has playoffs, or null when there is nothing to switch.
 * Pure: every renewal path applies it to the settings it is about to write.
 */
export function seasonTotalNoPlayoffsAtRenewal(league: SeasonTotalLeagueLike | null | undefined): NoPlayoffRenewalSwitch | null {
  if (!isSeasonTotalBestBallLeague(league)) return null
  const settings = record(league!.settings)!
  const bb = record(settings.best_ball_settings)!
  if (bestBallSettingsHaveNoPlayoffs(bb)) return null
  const weeks = bestBallFullSeasonWeeks(String(league!.sport ?? bb.sport ?? 'NFL'))
  const next = withPlayoffStartWeekCopies(
    {
      ...settings,
      best_ball_settings: { ...bb, playoffFormat: 'none', playoffTeams: 0, regularSeasonLength: weeks },
      playoff_team_count: 0,
    },
    null,
  )
  // As creation writes a no-playoff season-total league (createCanonicalLeagueInTransaction.ts).
  next.playoffSettings = {
    ...(record(next.playoffSettings) ?? {}),
    playoffTeams: 0,
    playoff_team_count: 0,
    playoffStartWeek: null,
    playoff_start_week: null,
    seedingRule: 'points_only',
  }
  return { settings: next, weeks }
}

/**
 * Writes the switch: the league row, then next season if it is already built and unplayed. Runs in the
 * caller's renewal transaction so it commits or rolls back with the renewal.
 */
export async function applyNoPlayoffRenewalSwitch(db: ShellDb, leagueId: string, change: NoPlayoffRenewalSwitch): Promise<void> {
  await db.league.update({
    where: { id: leagueId },
    data: { settings: change.settings as Prisma.InputJsonValue, playoffTeams: 0, playoffStartWeek: null },
  })
  await fitUnplayedSeasonToWholeSeason(db, leagueId, change.weeks)
}

/**
 * Next season, when it already exists (a keeper or dynasty league builds it the moment last season
 * closes): the whole season long, no playoff weeks, and its schedule rebuilt through the last week. A
 * season with any game played or scored is never touched.
 */
export async function fitUnplayedSeasonToWholeSeason(db: ShellDb, leagueId: string, weeks: number): Promise<boolean> {
  const season = await db.redraftSeason.findFirst({
    where: { leagueId, status: 'setup' },
    orderBy: { season: 'desc' },
    select: { id: true, season: true, sport: true, totalWeeks: true, playoffStartWeek: true, medianGame: true, currentWeek: true },
  })
  if (!season || (season.currentWeek ?? 0) > 1) return false
  if (season.totalWeeks === weeks && season.playoffStartWeek === weeks + 1) return false
  const played = await db.redraftMatchup.count({
    where: { seasonId: season.id, OR: [{ status: { not: 'scheduled' } }, { homeScore: { not: 0 } }, { awayScore: { not: 0 } }] },
  })
  if (played > 0) return false

  await db.redraftSeason.update({ where: { id: season.id }, data: { totalWeeks: weeks, playoffStartWeek: weeks + 1 } })
  // A season whose schedule is written when its draft finishes (an NBA renewal) has none yet: the
  // draft writes it from the weeks just set.
  const scheduled = await db.redraftMatchup.count({ where: { seasonId: season.id } })
  if (scheduled === 0) return true
  await db.redraftMatchup.deleteMany({ where: { seasonId: season.id } })
  const [league, rosters] = await Promise.all([
    db.league.findFirst({ where: { id: leagueId }, include: { teams: true } }),
    db.redraftRoster.findMany({ where: { seasonId: season.id }, orderBy: { id: 'asc' }, select: { id: true, ownerId: true } }),
  ])
  if (!league) return true
  await writeSeasonRoundRobin(db, {
    leagueId,
    seasonId: season.id,
    seasonYear: season.season,
    sport: season.sport,
    totalWeeks: weeks,
    playoffStartWeek: weeks + 1,
    medianGame: season.medianGame,
    leagueSettings: league.settings,
    leagueTeams: league.teams,
    rosters,
  })
  return true
}
