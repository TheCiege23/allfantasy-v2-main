/**
 * The weekly storyline for a native league (owner, 2026-11-29: built here, free for every member).
 *
 * 🛑 NOTHING WROTE ONE. `generateWeeklyLeagueArtifacts` (lib/league/format-artifact-service.ts) had no caller and read
 * the generic LeagueTeam / TeamPerformance tables, which a native season does not keep its results in. Every active
 * native league in production carried exactly one storyline, the creation-time constitution, while its weeks were
 * final. This builds the week's story from the season's own final matchups and standings, after the week finalizer
 * has closed every game (lib/redraft/weekFinalizer.ts), and stores it as `weekly_storyline`.
 *
 * Facts only: every line is a reading of a stored score or record, and nothing here calls a model. Scores carry no
 * unit, so the same sentence is true in a points league and a categories one, in every sport.
 */
import type { PrismaClient } from '@prisma/client'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { isPointsOnlySeeding, resolveConfiguredPlayoffSeedingRule } from '@/lib/playoff-defaults/seedingRule'
import {
  buildWeeklyStoryline,
  storyTeamName,
  type StoryGame,
  type StoryStanding,
} from './weeklyStorylineBuild'

// The pure builder lives in ./weeklyStorylineBuild (import-free, so client code can use it). Re-exported for server callers.
export { buildWeeklyStoryline, storyTeamName } from './weeklyStorylineBuild'
export type { StoryGame, StoryStanding, WeeklyStoryline } from './weeklyStorylineBuild'

const teamName = storyTeamName

/**
 * Write the storyline for one finalized week of a native season. Idempotent per (league, season, week): a re-run of
 * the finalizer rewrites the same row. Returns whether one was written.
 */
export async function writeNativeWeeklyStoryline(prisma: PrismaClient, seasonId: string, week: number): Promise<boolean> {
  const season = await prisma.redraftSeason.findUnique({
    where: { id: seasonId },
    select: { leagueId: true, season: true, league: { select: { name: true, platform: true, settings: true, playoffSeedingRule: true } } },
  })
  // An import's results are its provider's story.
  if (!season?.league || !isNativePlatform(season.league.platform)) return false

  const rows = await prisma.redraftMatchup.findMany({
    // The season's own games: a pre-league week (played before the draft) is not part of its story.
    where: { seasonId, week, status: 'final', isMedianMatchup: false, awayRosterId: { not: null }, NOT: { type: 'pre_league' } },
    select: {
      homeRosterId: true, awayRosterId: true,
      type: true, homeScore: true, awayScore: true, homeWinPct: true, awayWinPct: true,
      homeRoster: { select: { teamName: true, ownerName: true } },
      awayRoster: { select: { teamName: true, ownerName: true } },
    },
  })
  const rosters = await prisma.redraftRoster.findMany({
    where: { seasonId },
    select: { id: true, teamName: true, ownerName: true, wins: true, losses: true, ties: true, pointsFor: true, streak: true },
  })
  const winsNow = new Map(rosters.map((r) => [r.id, r.wins ?? 0]))
  // Wins going into the week: the standings now, less this week's own result.
  const winsBefore = (rosterId: string | null, won: boolean) => {
    const w = rosterId ? winsNow.get(rosterId) : undefined
    return w == null ? null : Math.max(0, w - (won ? 1 : 0))
  }
  const games: StoryGame[] = rows.map((r) => ({
    home: teamName(r.homeRoster),
    away: teamName(r.awayRoster),
    homeScore: Number(r.homeScore ?? 0),
    awayScore: Number(r.awayScore ?? 0),
    homeWinPct: typeof r.homeWinPct === 'number' ? (r.homeWinPct > 1 ? r.homeWinPct / 100 : r.homeWinPct) : null,
    awayWinPct: typeof r.awayWinPct === 'number' ? (r.awayWinPct > 1 ? r.awayWinPct / 100 : r.awayWinPct) : null,
    playoff: String(r.type ?? '').toLowerCase().includes('playoff'),
    homeWinsBefore: winsBefore(r.homeRosterId, Number(r.homeScore ?? 0) > Number(r.awayScore ?? 0)),
    awayWinsBefore: winsBefore(r.awayRosterId, Number(r.awayScore ?? 0) > Number(r.homeScore ?? 0)),
  }))
  const standings: StoryStanding[] = rosters.map((r) => ({
    team: teamName(r), wins: r.wins ?? 0, losses: r.losses ?? 0, ties: r.ties ?? 0, pointsFor: Number(r.pointsFor ?? 0), streak: r.streak,
  }))

  // A season-total league (best ball "most points wins") is ranked by points, as the standings engine ranks it.
  const rankBy = isPointsOnlySeeding(resolveConfiguredPlayoffSeedingRule(season.league)) ? 'points' as const : 'record' as const
  const story = buildWeeklyStoryline({ leagueName: season.league.name ?? 'the league', week, games, standings, rankBy })
  if (!story) return false

  const where = { leagueId: season.leagueId, season: season.season, week, storyType: 'weekly_storyline' }
  const existing = await prisma.leagueStoryline.findFirst({ where, select: { id: true } })
  const data = { title: story.title, summary: story.summary, body: story.body, metadata: story.metadata as never, source: 'deterministic' }
  if (existing) await prisma.leagueStoryline.update({ where: { id: existing.id }, data })
  else await prisma.leagueStoryline.create({ data: { ...where, ...data } })
  return true
}
