import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { resolveLeagueAccess } from '@/lib/league-access'
import { getCareerScreen } from '@/lib/core-app/careerScreen'
import { getRankingsData } from '@/lib/core-app/rankings'
import { normalizeCareerSport } from '@/lib/core-app/careerModel'

export const dynamic = 'force-dynamic'

/**
 * GET /api/leagues/[leagueId]/my-record — the league page's "Your career" and "Rankings", for THIS league only
 * (owner, 2026-11-28: "when I click career, it takes me to a different screen. it should just load the career for
 * that league … the same goes for rankings"). The whole-career and global views stay on the core page.
 *
 * Same loaders as /core/career and /core/rankings (getCareerScreen with this league as the filter, getRankingsData
 * on the league scope), so the numbers here are the numbers there. Postgres only.
 */
export type LeagueRecordPayload = {
  career: {
    seasonsPlayed: number
    wins: number
    losses: number
    ties: number
    winRate: number | null
    championships: number
    playoffAppearances: number
    seasons: Array<{ season: number; wins: number; losses: number; ties: number; championships: number; playoffAppearances: number; pointsFor: number | null }>
  } | null
  rankings: {
    available: boolean
    reason: string | null
    week: number | null
    rows: Array<{ rosterId: string; rank: number; name: string; record: string; pointsFor: number; movement: number | null; isYou: boolean }>
  } | null
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const { leagueId } = await ctx.params
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if ((await resolveLeagueAccess(leagueId, userId)) == null) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const league = await prisma.league
    .findUnique({ where: { id: leagueId }, select: { name: true, platform: true, platformLeagueId: true, sport: true } })
    .catch(() => null)
  if (!league) return NextResponse.json({ error: 'League not found' }, { status: 404 })

  const sport = normalizeCareerSport(league.sport)
  // A league name shared by two of your leagues is keyed `platform:providerId` (lib/core-app/career.ts); try that first.
  const keyed = `${league.platform}:${league.platformLeagueId ?? leagueId}`.toLowerCase()
  const byName = String(league.name ?? '').trim().toLowerCase()
  const careerFor = async (key: string) =>
    getCareerScreen(userId, { platform: null, sport, league: key, fromSeason: null, toSeason: null }, 'overview').then((s) => s.data)
  const [career, rankings] = await Promise.all([
    (async () => {
      const first = await careerFor(keyed).catch(() => null)
      if (first && first.seasons.length) return first
      return byName ? careerFor(byName).catch(() => null) : first
    })(),
    getRankingsData(userId, leagueId, { scope: 'league' }).catch(() => null),
  ])

  const board = rankings?.league?.board ?? null
  const payload: LeagueRecordPayload = {
    career: career
      ? {
          seasonsPlayed: career.seasons.length,
          wins: career.wins,
          losses: career.losses,
          ties: career.ties,
          winRate: career.winRate,
          championships: career.championships,
          playoffAppearances: career.playoffAppearances,
          seasons: career.seasons
            .map((s) => ({ season: s.season, wins: s.wins, losses: s.losses, ties: s.ties, championships: s.championships, playoffAppearances: s.playoffAppearances, pointsFor: s.pointsFor }))
            .sort((a, b) => b.season - a.season),
        }
      : null,
    rankings: board
      ? {
          available: board.available,
          reason: board.reason,
          week: board.week,
          rows: board.rows.map((r) => ({ rosterId: r.rosterId, rank: r.rank, name: r.name, record: r.record, pointsFor: r.pointsFor, movement: r.movement, isYou: r.isYou })),
        }
      : null,
  }
  return NextResponse.json(payload)
}
