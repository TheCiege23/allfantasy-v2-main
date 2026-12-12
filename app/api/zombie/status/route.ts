import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { resolveWhispererViewer } from '@/lib/zombie/whispererViewer'
import { redactZombieTeam } from '@/lib/zombie/whispererRedaction'
import { resolveLeagueAccess } from '@/lib/league-access'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { searchParams } = new URL(req.url)
  const leagueId = searchParams?.get('leagueId')
  const filterUserId = searchParams?.get('userId')
  if (!leagueId) return NextResponse.json({ error: 'leagueId required' }, { status: 400 })

  // Team statuses are league information: members only, checked before the league is read.
  const access = await resolveLeagueAccess(leagueId, session.user.id)
  if (!access) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const z = await prisma.zombieLeague.findUnique({
    where: { leagueId },
    include: {
      teams: { include: { items: true } },
    },
  })
  if (!z) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  // A viewer who may not know the Whisperer sees its team disguised as a Survivor.
  const viewer = await resolveWhispererViewer(leagueId, session.user.id)
  const shown = <T extends { rosterId: string; status?: string | null }>(team: T): T =>
    viewer.canSee ? team : redactZombieTeam(team, viewer.identity)

  if (filterUserId) {
    const roster = await prisma.roster.findFirst({
      where: { leagueId, platformUserId: filterUserId },
    })
    if (!roster) return NextResponse.json({ team: null })
    const team = z.teams.find((t) => t.rosterId === roster.id)
    return NextResponse.json({ team: team ? shown(team) : team })
  }

  return NextResponse.json({
    teams: z.teams.map(shown).map((t) => ({
      id: t.id,
      rosterId: t.rosterId,
      status: t.status,
      isWhisperer: t.isWhisperer,
      infectionCount: t.infectionCount,
      itemCount: t.items.length,
    })),
  })
}

// No PATCH here (removed 2026-12-12). It wrote any status string to a team with none of the guards the
// commissioner override has (stat-correction hold, week mid-settlement, NFL Whisperer seat), and nothing
// called it. Status changes go through POST /api/zombie/commissioner { action: 'override_status' }.
