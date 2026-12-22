import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { commissionerAccessResponse } from '@/lib/league/commissionerAccess'
import { refuseIfSleeperMirrored } from '@/lib/draft-room/commissionerDraftActions'
import { isSeasonTournamentDraft } from '@/lib/tournament/seasonDraftMutationGate'
import { commissionerInventory, InventoryConflict } from '@/lib/live-draft-engine/commissionerInventory'

type Context = { params: Promise<{ leagueId: string }> }

async function inventory(req: Request, ctx: Context, save: boolean) {
  const { leagueId } = await ctx.params
  const actor = (await getServerSession(authOptions))?.user?.id
  if (!actor) return NextResponse.json({ error: 'Sign in required.' }, { status: 401 })
  const denied = await commissionerAccessResponse(leagueId, actor, 'league')
  if (denied) return denied
  if (await refuseIfSleeperMirrored(leagueId) || await isSeasonTournamentDraft(leagueId)) {
    return NextResponse.json({ error: 'This board manages its own inventory.' }, { status: 409 })
  }
  const change = save ? await req.json().catch(() => null) : undefined
  if (save && (!change || !Array.isArray(change.selections))) {
    return NextResponse.json({ error: 'Invalid inventory request.' }, { status: 400 })
  }
  try {
    const result = await commissionerInventory(leagueId, actor, change)
    return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (err) {
    if (err instanceof InventoryConflict || (err as { code?: string })?.code === 'P2034') {
      return NextResponse.json({ error: err instanceof InventoryConflict ? err.message : 'Reload inventory and retry.' }, { status: 409 })
    }
    return NextResponse.json({ error: 'Inventory unavailable. Please retry.' }, { status: 503 })
  }
}

export function GET(req: Request, ctx: Context) { return inventory(req, ctx, false) }
export function PUT(req: Request, ctx: Context) { return inventory(req, ctx, true) }
