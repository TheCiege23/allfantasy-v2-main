import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { canCommissionerAct, commissionerAccessResponse } from '@/lib/league/commissionerAccess'
import { loadSleeperBoard } from '@/lib/rookie-order/loadSleeperBoard'

export const dynamic = 'force-dynamic'

type Context = {params:Promise<{leagueId:string}>}
export function GET(req:Request, ctx:Context) { return handle(req,ctx,false) }
export function POST(req:Request, ctx:Context) { return handle(req,ctx,true) }

async function handle(req:Request, {params}:Context, write:boolean) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await params
  const refused = await commissionerAccessResponse(leagueId, userId, write ? 'league' : 'view')
  if (refused) return refused
  try {
    const board = await loadSleeperBoard(leagueId,userId,write || await canCommissionerAct(leagueId,userId,'league'))
    if (!write) return NextResponse.json(board,{headers:{'Cache-Control':'private, no-store'}})
    const body = await req.json().catch(()=>null)
    if (!board.share || body?.version !== board.share.version || body?.season !== board.season || typeof body?.shared !== 'boolean') {
      return NextResponse.json({error:'Refresh and check the latest final order before confirming.'},{status:409})
    }
    const state = JSON.stringify({season:board.season,sharedAt:body.shared ? new Date().toISOString() : null})
    // Update just the sharing receipt. A concurrent settings edit must survive.
    const updated = await prisma.$executeRaw`
      UPDATE leagues SET settings=jsonb_set(COALESCE(settings,'{}'::jsonb),'{sleeperRookieShare}',${state}::jsonb)
      WHERE id=${leagueId} AND season=${board.season} AND platform='sleeper'`
    if (!updated) return NextResponse.json({error:'League season changed. Refresh to continue.'},{status:409})
    return NextResponse.json({shared:body.shared})
  } catch(e) {
    const msg=e instanceof Error ? e.message : ''
    const status=msg==='League unavailable'?404:msg.startsWith('This league uses')?409:503
    return NextResponse.json({error:status!==503||msg.startsWith('Waiting') ? msg : 'Waiting for complete standings.'},{status})
  }
}
