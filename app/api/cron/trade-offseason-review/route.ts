import { NextResponse, type NextRequest } from 'next/server'
import { requireCronAuth } from '@/app/api/cron/_auth'
import { captureOffseasonTradeReviews } from '@/lib/decision-os/trade/offseasonReviewStore'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(request: NextRequest) {
  if (!requireCronAuth(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const result = await captureOffseasonTradeReviews()
  return NextResponse.json({ ok: true, ...result })
}
