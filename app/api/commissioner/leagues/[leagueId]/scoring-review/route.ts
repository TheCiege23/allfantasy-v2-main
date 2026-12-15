import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { confirmScoringReview } from '@/lib/core-app/commissioner/confirmScoringReview'

export async function POST(req: NextRequest, { params }: { params: Promise<{ leagueId: string }> }) {
  const session = await getServerSession(authOptions as never) as { user?: { id?: string } } | null
  if (!session?.user?.id) return NextResponse.json({ code: 'denied' }, { status: 401 })
  if (req.headers.get('content-type')?.split(';')[0].trim() !== 'application/json' ||
    req.headers.get('sec-fetch-site') === 'cross-site') {
    return NextResponse.json({ code: 'invalid' }, { status: 400 })
  }
  const { leagueId } = await params
  const result = await confirmScoringReview(leagueId, session.user.id, await req.json().catch(() => null))
  return NextResponse.json(result, { status: result.status })
}
