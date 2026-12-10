import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { commissionerAccessResponse } from '@/lib/league/commissionerAccess'
import { listAmbushHistory } from '@/lib/zombie/beta2025Ambush'

export const dynamic = 'force-dynamic'

/** Commissioner review of every Whisperer schedule-rewrite ambush (who, when, week, old/new pairings). */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions as never) as { user?: { id?: string } } | null
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const leagueId = new URL(req.url).searchParams.get('leagueId')
  if (!leagueId) return NextResponse.json({ error: 'leagueId required' }, { status: 400 })
  const refused = await commissionerAccessResponse(leagueId, session.user.id, 'view')
  if (refused) return refused
  return NextResponse.json({ ambushes: await listAmbushHistory(prisma, leagueId) })
}
