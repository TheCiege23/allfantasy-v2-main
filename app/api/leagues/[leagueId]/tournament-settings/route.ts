import { getServerSession } from 'next-auth'
import { NextResponse } from 'next/server'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { commissionerAccess } from '@/lib/league/commissionerAccess'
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
 *
 * Two tournament systems answer here (2026-12-02): `system: 'shell'` (TournamentShell, /tournament-hub/[id]) and
 * `system: 'legacy'` (LegacyTournament, /tournament/[id], what Create League → Tournament makes). A legacy tournament's
 * own rules are its name, description, advancement, elimination bench, FAAB and bubble, and draft type; they save
 * through PATCH /api/tournament/[id]/settings/update, its creator only, exactly as its pop-up did.
 */
type Json = Record<string, unknown>
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

async function legacyRead(leagueId: string, userId: string) {
  const link = await prisma.legacyTournamentLeague.findUnique({ where: { leagueId }, select: { tournamentId: true } }).catch(() => null)
  if (!link) return null
  const t = await prisma.legacyTournament
    .findUnique({ where: { id: link.tournamentId }, select: { id: true, name: true, creatorId: true, status: true, settings: true, hubSettings: true } })
    .catch(() => null)
  if (!t) return null
  const base = { inTournament: true, system: 'legacy' as const, tournamentId: t.id, name: t.name, hubHref: `/tournament/${encodeURIComponent(t.id)}` }
  if (t.creatorId !== userId) {
    const access = await commissionerAccess(leagueId, userId, 'view')
    return access.ok ? { ...base, owner: false } : null
  }
  const settings = obj(t.settings)
  const hub = obj(t.hubSettings)
  return {
    ...base,
    owner: true,
    // Mirrors the update route: name and description read-only once locked; draft type and the bubble once elimination is live.
    locked: Boolean(settings.locked),
    live: ['elimination', 'finals'].includes(String(t.status ?? '')),
    rules: {
      name: t.name,
      description: typeof hub.description === 'string' ? hub.description : '',
      advancementPerLeague: num(settings.advancementPerLeague, 4),
      benchSpotsElimination: num(settings.benchSpotsElimination, 2),
      faabBudgetDefault: num(settings.faabBudgetDefault, 100),
      faabResetByRound: settings.faabResetByRound === undefined ? true : Boolean(settings.faabResetByRound),
      bubbleEnabled: Boolean(settings.bubbleEnabled),
      bubbleSize: num(settings.bubbleSize, 0),
      draftType: settings.draftType === 'auction' ? 'auction' : 'snake',
    },
  }
}

export async function GET(_req: Request, ctx: { params: Promise<{ leagueId: string }> }) {
  const { leagueId } = await ctx.params
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Sign in required' }, { status: 401 })

  const link = await prisma.tournamentLeague.findUnique({ where: { leagueId }, select: { tournamentId: true } }).catch(() => null)
  if (!link) {
    const legacy = await legacyRead(leagueId, userId)
    return NextResponse.json(legacy ?? { inTournament: false }, { headers: { 'Cache-Control': 'private, no-store' } })
  }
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
