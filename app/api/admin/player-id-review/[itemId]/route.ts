import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/adminAuth'
import {
  findLinkCandidates,
  linkReviewItem,
  setReviewItemStatus,
} from '@/lib/player-identity/playerIdReviewService'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ itemId: string }> }

/** GET: players this id could belong to (`?q=` to search another name). Read-only. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin()
  if (!auth.ok) return auth.res
  const { itemId } = await params
  try {
    const candidates = await findLinkCandidates(itemId, req.nextUrl.searchParams.get('q'))
    return NextResponse.json({ ok: true, candidates })
  } catch {
    return NextResponse.json({ ok: false, error: 'Could not search players.' }, { status: 500 })
  }
}

/** POST `{ action: 'link', identityId }` · `{ action: 'ignore', note? }` · `{ action: 'reopen' }`. */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin()
  if (!auth.ok) return auth.res
  const { itemId } = await params
  const body = (await req.json().catch(() => null)) as { action?: string; identityId?: string; note?: string } | null
  const adminUserId = auth.user.id ?? null
  try {
    const result =
      body?.action === 'link' && typeof body.identityId === 'string' && body.identityId
        ? await linkReviewItem(itemId, body.identityId, adminUserId)
        : body?.action === 'ignore'
          ? await setReviewItemStatus(itemId, 'ignored', adminUserId, body.note)
          : body?.action === 'reopen'
            ? await setReviewItemStatus(itemId, 'open', adminUserId)
            : ({ ok: false, status: 400, error: 'Unknown action.' } as const)
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status })
    return NextResponse.json({ ok: true, item: result.item })
  } catch {
    return NextResponse.json({ ok: false, error: 'Could not save that change.' }, { status: 500 })
  }
}
