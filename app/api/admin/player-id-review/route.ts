import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/adminAuth'
import { listReviewItems, type ReviewStatus } from '@/lib/player-identity/playerIdReviewService'

export const dynamic = 'force-dynamic'

const STATUSES = new Set<ReviewStatus>(['open', 'linked', 'ignored'])

/** GET: the player ids the matcher could not tie to a player, with counts per platform and sport. Read-only. */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin()
  if (!auth.ok) return auth.res
  const params = req.nextUrl.searchParams
  const status = params.get('status') as ReviewStatus | null
  try {
    const result = await listReviewItems({
      status: status && STATUSES.has(status) ? status : 'open',
      platform: params.get('platform'),
      sport: params.get('sport'),
      q: params.get('q'),
    })
    return NextResponse.json({ ok: true, ...result })
  } catch {
    return NextResponse.json({ ok: false, error: 'Could not read the review queue.' }, { status: 500 })
  }
}
