import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { readProductivity } from '@/lib/commissioner-hub/productivityService'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const session = await getServerSession(authOptions as never) as { user?: { id?: string } } | null
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const params = new URL(req.url).searchParams
  const leagueId = params.get('league')
  const period = params.get('period') ?? 'current'
  if (!leagueId || !['current', 'previous'].includes(period)) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }
  const report = await readProductivity(leagueId, session.user.id, period === 'previous')
  if (!report) return NextResponse.json({ error: 'Unavailable' }, { status: 403 })
  return NextResponse.json(report, { headers: { 'Cache-Control': 'private, no-store' } })
}
