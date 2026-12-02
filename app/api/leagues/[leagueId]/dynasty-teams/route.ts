/**
 * A dynasty league's team count in the offseason (lib/redraft/offseason/dynastyExpansion.ts and
 * dynastyContraction.ts, owner's decisions 2026-12-02). Adding teams goes through League settings › General
 * (`leagueSize`); REMOVING them needs the commissioner to say which, so it is here.
 *
 *   GET   whether the team count can change now, the teams that could be removed, and a removal still waiting on
 *         its dispersal draft
 *   POST  { rosterIds: string[], divisionMoves?: { [leagueTeamId]: divisionIndex } } — remove those teams: their seats are released, a dispersal draft of their
 *         players and picks is created for the remaining teams, and they leave next season when it ends
 *
 * Commissioner or co-commissioner; free.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { dynastyTeamCountWindow } from '@/lib/redraft/offseason/dynastyExpansion'
import { readDivisionConfig } from '@/lib/league/divisions/leagueDivisions'
import {
  DynastyContractionError,
  contractDynastyLeague,
  contractedRosterIds,
  pendingContraction,
} from '@/lib/redraft/offseason/dynastyContraction'

export const dynamic = 'force-dynamic'

async function commissioner(leagueId: string): Promise<{ ok: true; userId: string } | { ok: false; response: NextResponse }> {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  if (!(await canCommissionerAct(leagueId, userId, 'league'))) {
    return { ok: false, response: NextResponse.json({ error: 'Only the commissioner or co-commissioner can change the teams.' }, { status: 403 }) }
  }
  return { ok: true, userId }
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const { leagueId } = await ctx.params
  const gate = await commissioner(leagueId)
  if (!gate.ok) return gate.response
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { id: true, platform: true, leagueType: true, isDynasty: true, leagueSize: true, settings: true },
  })
  if (!league) return NextResponse.json({ error: 'League not found' }, { status: 404 })
  const window = await dynastyTeamCountWindow(league)
  const removed = contractedRosterIds(league.settings)
  const [rosters, teams] = await Promise.all([
    prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true } }),
    prisma.leagueTeam.findMany({ where: { leagueId }, select: { id: true, externalId: true, teamName: true, ownerName: true, claimedByUserId: true } }),
  ])
  const pending = pendingContraction(league.settings)
  const divisions = readDivisionConfig(league.settings)
  return NextResponse.json({
    // A league with divisions: the names, so the screen can offer moves when removing teams unbalances them.
    divisionNames: divisions.count >= 2 && Object.keys(divisions.teamAssignments).length
      ? Array.from({ length: divisions.count }, (_, i) => divisions.names[i]?.trim() || `Division ${i + 1}`)
      : [],
    canChange: window.ok,
    reason: window.ok ? null : window.reason,
    teamCount: window.ok ? window.teamCount : league.leagueSize,
    teams: rosters
      .filter((r) => !removed.has(r.id))
      .map((r) => {
        const t = teams.find((x) => x.externalId === r.id)
        return {
          rosterId: r.id,
          teamId: t?.id ?? null,
          teamName: t?.teamName ?? 'Team',
          ownerName: t?.ownerName ?? null,
          hasManager: Boolean(t?.claimedByUserId),
          division: t ? divisions.teamAssignments[t.id] ?? null : null,
        }
      }),
    pending: pending ? { rosterIds: pending.rosterIds, dispersalDraftId: pending.dispersalDraftId } : null,
  })
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const { leagueId } = await ctx.params
  const gate = await commissioner(leagueId)
  if (!gate.ok) return gate.response
  const body = (await req.json().catch(() => ({}))) as { rosterIds?: unknown; divisionMoves?: unknown }
  const rosterIds = Array.isArray(body.rosterIds) ? body.rosterIds.filter((x): x is string => typeof x === 'string') : []
  const divisionMoves: Record<string, number> = {}
  if (body.divisionMoves && typeof body.divisionMoves === 'object' && !Array.isArray(body.divisionMoves)) {
    for (const [teamId, idx] of Object.entries(body.divisionMoves as Record<string, unknown>)) {
      if (Number.isInteger(idx)) divisionMoves[teamId] = idx as number
    }
  }
  try {
    const out = await contractDynastyLeague({ leagueId, rosterIds, actorUserId: gate.userId, ...(Object.keys(divisionMoves).length ? { divisionMoves } : {}) })
    return NextResponse.json({ ok: true, ...out })
  } catch (e) {
    if (e instanceof DynastyContractionError) return NextResponse.json({ error: e.message, code: e.code }, { status: 409 })
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not remove the teams.' }, { status: 400 })
  }
}
