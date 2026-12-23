/**
 * /api/user/personal-skin — a manager's own skin ("My skin", lib/league/personalSkin.ts).
 *
 * GET  → `{ skin: "cyberpunk" | null }`
 * POST `{ skin: "standard" | "cyberpunk" }` → saves it.
 *
 * Picking a skin is AF Pro, checked here on the server. Going back to Standard is always free, so
 * an account whose plan lapsed can still clear its skin. A skin name outside the list is refused,
 * so the saved value is never a caller-chosen string.
 */
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/auth-guard'
import { getUserAfProStatus } from '@/lib/entitlements/afAccess'
import { isLeagueCustomSkin, type LeagueCustomSkin } from '@/lib/league/leagueCustomSkin'
import { getPersonalSkin, setPersonalSkin } from '@/lib/league/personalSkinStore'
import { buildRateLimit429, consumeRateLimit } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

export async function GET() {
  const auth = await requireAuth()
  if (!auth.ok) return auth.response
  return NextResponse.json(
    { skin: await getPersonalSkin(auth.userId) },
    { headers: { 'Cache-Control': 'private, no-store, max-age=0' } },
  )
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth()
  if (!auth.ok) return auth.response

  const rl = consumeRateLimit({
    scope: 'core',
    action: 'personal_skin',
    sleeperUsername: auth.userId,
    maxRequests: 30,
    windowMs: 60_000,
  })
  if (!rl.success) {
    return NextResponse.json(buildRateLimit429({ message: 'Too many changes — try again in a moment.', rl }), {
      status: 429,
      headers: { 'Retry-After': String(rl.retryAfterSec) },
    })
  }

  const body = (await req.json().catch(() => null)) as { skin?: unknown } | null
  const raw = body?.skin
  // Only the word "standard" clears it: a missing or null `skin` is a malformed request, not a clear.
  let skin: LeagueCustomSkin | null
  if (raw === 'standard') skin = null
  else if (isLeagueCustomSkin(raw)) skin = raw
  else return NextResponse.json({ error: 'Send skin: "standard" or a skin name.' }, { status: 400 })

  if (skin !== null) {
    let hasPro = false
    try {
      hasPro = await getUserAfProStatus(auth.userId)
    } catch {
      return NextResponse.json({ error: 'Your skin could not be saved. Please try again.' }, { status: 503 })
    }
    if (!hasPro) {
      return NextResponse.json(
        { error: 'Personal skins are part of AF Pro.', code: 'PERSONAL_SKIN_REQUIRES_AF_PRO' },
        { status: 403 },
      )
    }
  }

  try {
    await setPersonalSkin(auth.userId, skin)
    return NextResponse.json({ ok: true, skin })
  } catch {
    return NextResponse.json({ error: 'Your skin could not be saved. Please try again.' }, { status: 503 })
  }
}
