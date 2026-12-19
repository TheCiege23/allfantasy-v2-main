import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { resolveLeagueMembership } from '@/lib/league-access'
import { createLeagueContext } from '@/lib/core-app/leagueContext'
import { getMatchupData } from '@/lib/core-app/matchup'
import { getLiveLeagueGames } from '@/lib/core-app/liveLeagueScoreboard'
import { getRailMatchups } from '@/lib/core-app/railMatchups'
import { getFirstStatedKickoff } from '@/lib/core-app/seasonPhase'
import { getLivePageData } from '@/lib/live/liveScoresPage'
import { buildMatchupStrip } from '@/lib/live/matchupStrip'
import { normalizeToLiveSport } from '@/lib/sport-scope'
import { resolveCoreDepth } from '@/lib/core-app/corePaywall'
import { afIntelligenceFor } from '@/lib/core-app/afIntelligenceWithhold'
import type { LiveScoresProps } from '@/components/core-app/screens/LiveScores'

const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(request: Request, { params }: { params: Promise<{ leagueId: string }> }) {
  const session = await getServerSession(authOptions as never) as { user?: { id?: string; email?: string } } | null
  const userId = session?.user?.id
  if (!userId) return new Response(null, { status: 401 })
  const { leagueId } = await params
  if (!(await resolveLeagueMembership(leagueId, userId)).ok) return new Response(null, { status: 403 })
  const ctx = createLeagueContext(leagueId, userId)
  const league = await ctx.league()
  if (!league) return new Response(null, { status: 404 })
  const query = new URL(request.url).searchParams
  const sport = normalizeToLiveSport(query.get('sport') || String(league.sport || 'NFL'))
  const poll = query.get('panel') === 'league'
  // League polls refresh both fantasy panels without pulling the cross-sport feed twice.
  async function scoreboard(viewer: string) {
    const matchup = await getMatchupData(leagueId, viewer, null, ctx)
    const week = matchup?.week.available ? matchup.week.data : null
    let failed = false
    const games = week ? await getLiveLeagueGames({ leagueId, userId: viewer, seasonYear: week.season, week: week.week })
      .catch(() => { failed = true; return null }) : null
    return { matchupStrip: buildMatchupStrip(matchup), leagueGames: failed ? undefined : games && week ? { ...games, weekFinal: week.isFinal } : null }
  }
  const accessRead = resolveCoreDepth(userId, 'af_intelligence', { email: session?.user?.email })
  const board = scoreboard(userId).catch(() => null)
  if (poll) {
    const [result, access] = await Promise.all([board, accessRead])
    return result ? Response.json(afIntelligenceFor(result, access), { headers }) : new Response(null, { status: 503, headers })
  }
  const [data, access, panels, next, rail] = await Promise.all([
    getLivePageData({ userId, sport, scope: query.get('scope') === 'all' ? 'all' : 'my',
      top25: query.get('t25') === 'off' ? 'off' : 'on' }),
    accessRead,
    board,
    getFirstStatedKickoff(sport).catch(() => null),
    getRailMatchups(userId, [{ id: leagueId, platformLeagueId: league.platformLeagueId,
      elimination: league.leagueType === 'guillotine' || league.guillotineMode === true }]).catch(() => null),
  ])
  return Response.json({
    data: afIntelligenceFor(data, access), selectedLeagueId: leagueId,
    matchupStrip: panels ? panels.matchupStrip : buildMatchupStrip(null, true),
    leagueGames: panels?.leagueGames ?? null,
    sportNextKickoff: next ? { sport: data.sport, at: next } : null,
    leagueWeek: { byLeague: rail?.byLeague ?? null, leagues: [] },
  } satisfies LiveScoresProps, { headers })
}
