import { getServerSession } from 'next-auth'
import { NextResponse } from 'next/server'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getTournamentStandingsBoard } from '@/lib/tournament/standingsBoard'

/**
 * GET — the tournament rules a league of a tournament plays under, for the shared Settings page (2026-12-02).
 *
 * A tournament league's rules belong to the TOURNAMENT (how many advance, the bubble, conference names), and were only
 * editable on the tournament hub's own board. The league page's Commissioner Hub opens them in place
 * (hub/TournamentRulesEditor) through this read and the existing PATCH /api/tournament/[id]/settings.
 *
 * The tournament's commissioner gets the values; anyone else gets who runs them and where — never the values, which
 * the board itself only shows its owner (getTournamentStandingsBoard filters on commissionerId).
 */
export async function GET(_req: Request, ctx: { params: Promise<{ leagueId: string }> }) {
  const { leagueId } = await ctx.params
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Sign in required' }, { status: 401 })

  const link = await prisma.tournamentLeague.findUnique({ where: { leagueId }, select: { tournamentId: true } }).catch(() => null)
  if (!link) return NextResponse.json({ inTournament: false }, { headers: { 'Cache-Control': 'private, no-store' } })
  const shell = await prisma.tournamentShell
    .findUnique({ where: { id: link.tournamentId }, select: { id: true, name: true, commissionerId: true, status: true } })
    .catch(() => null)
  if (!shell) return NextResponse.json({ inTournament: false }, { headers: { 'Cache-Control': 'private, no-store' } })

  const hubHref = `/tournament-hub/${encodeURIComponent(shell.id)}`
  const base = { inTournament: true, tournamentId: shell.id, name: shell.name, hubHref }
  if (shell.commissionerId !== userId) {
    return NextResponse.json({ ...base, owner: false }, { headers: { 'Cache-Control': 'private, no-store' } })
  }
  const board = await getTournamentStandingsBoard(shell.id, userId).catch(() => null)
  if (!board) return NextResponse.json({ ...base, owner: true, rules: null }, { headers: { 'Cache-Control': 'private, no-store' } })
  return NextResponse.json(
    {
      ...base,
      owner: true,
      // Published rules are frozen until the planner opens them (lib/tournament/updateTournamentSettings).
      frozen: ['blueprint', 'rules_published'].includes(shell.status),
      rules: {
        name: board.name,
        advancersPerLeague: board.advancersPerLeague,
        wildcardCount: board.wildcardCount,
        bubbleEnabled: board.bubbleEnabled,
        bubbleSize: board.bubbleSize,
        conferences: board.conferences.map((c) => ({ id: c.id, name: c.name })),
      },
    },
    { headers: { 'Cache-Control': 'private, no-store' } },
  )
}
