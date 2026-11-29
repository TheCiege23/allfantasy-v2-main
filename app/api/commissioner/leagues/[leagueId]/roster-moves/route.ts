import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { commissionerAccessResponse, type CommissionerNeed } from '@/lib/league/commissionerAccess'
import { commissionerAddPlayer, commissionerDropPlayer, listTeamRosterPlayers } from '@/lib/commissioner/commissionerRosterMoves'

/**
 * Commissioner Tools › Member Settings › Add player(s) / Drop player(s) (owner, 2026-11-28).
 *
 * GET  ?teamId=   the team's players, for the drop list (commissioner view).
 * POST { teamId, addPlayerId, dropPlayerId? }   add one player (optionally dropping one) for that team.
 * POST { teamId, dropPlayerId }                 drop one player from that team.
 *
 * Head commissioner, or a co-commissioner granted rosters. All rules live in lib/commissioner/commissionerRosterMoves.ts.
 */
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ leagueId: string }> }

async function authorize(context: Context, need: CommissionerNeed) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const { leagueId } = await context.params
  const userId = session?.user?.id
  if (!userId) return { leagueId, userId: null, refused: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const refused = await commissionerAccessResponse(leagueId, userId, need)
  return { leagueId, userId, refused: refused ?? null }
}

export async function GET(req: Request, context: Context) {
  const access = await authorize(context, 'rosters')
  if (access.refused) return access.refused
  const teamId = new URL(req.url).searchParams.get('teamId')?.trim()
  if (!teamId) return NextResponse.json({ error: 'teamId required' }, { status: 400 })
  const players = await listTeamRosterPlayers(access.leagueId, teamId)
  if (!players) return NextResponse.json({ error: 'Team not found.' }, { status: 404 })
  return NextResponse.json({ players })
}

export async function POST(req: Request, context: Context) {
  const access = await authorize(context, 'rosters')
  if (access.refused) return access.refused
  const body = (await req.json().catch(() => null)) as { teamId?: unknown; addPlayerId?: unknown; dropPlayerId?: unknown } | null
  const teamId = typeof body?.teamId === 'string' ? body.teamId.trim() : ''
  const addPlayerId = typeof body?.addPlayerId === 'string' ? body.addPlayerId.trim() : ''
  const dropPlayerId = typeof body?.dropPlayerId === 'string' ? body.dropPlayerId.trim() : ''
  if (!teamId) return NextResponse.json({ error: 'teamId required' }, { status: 400 })
  if (!addPlayerId && !dropPlayerId) return NextResponse.json({ error: 'addPlayerId or dropPlayerId required' }, { status: 400 })
  const out = addPlayerId
    ? await commissionerAddPlayer({ leagueId: access.leagueId, teamId, actorUserId: access.userId!, addPlayerId, dropPlayerId: dropPlayerId || null })
    : await commissionerDropPlayer({ leagueId: access.leagueId, teamId, actorUserId: access.userId!, dropPlayerId })
  if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status })
  return NextResponse.json({ ok: true, rosterPlayerIds: out.rosterPlayerIds })
}
