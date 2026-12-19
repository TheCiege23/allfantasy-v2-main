import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/auth-guard'
import { prisma } from '@/lib/prisma'
import { consumeRateLimit } from '@/lib/rate-limit'
import { leagueViewPatch } from '@/lib/core-app/leagueView'

export const dynamic = 'force-dynamic'

export async function GET() {
  const auth = await requireAuth()
  if (!auth.ok) return auth.response
  const [row] = await prisma.$queryRaw<Array<{ view: unknown }>>`
    SELECT core_preferences->'leagueView' AS view FROM user_profiles WHERE "userId" = ${auth.userId}
  `
  return NextResponse.json({ viewerId: auth.userId, view: leagueViewPatch(row?.view) },
    { headers: { 'Cache-Control': 'private, no-store' } })
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth()
  if (!auth.ok) return auth.response
  const body = await req.json().catch(() => null)
  const patch = leagueViewPatch(body?.view)
  if (body?.viewerId !== auth.userId || !Object.keys(patch).length) {
    return NextResponse.json({ error: 'Invalid league view' }, { status: 400 })
  }
  const limit = consumeRateLimit({ scope: 'core', action: 'league_view', sleeperUsername: auth.userId, maxRequests: 90, windowMs: 60000 })
  if (!limit.success) return NextResponse.json({ error: 'Try again later' }, { status: 429 })
  // Merge just the changed fields, preserving other devices' choices and unrelated profile keys.
  await prisma.$executeRaw`
    INSERT INTO user_profiles ("userId", "updatedAt", core_preferences)
    VALUES (${auth.userId}, NOW(), jsonb_build_object('leagueView', ${JSON.stringify(patch)}::jsonb))
    ON CONFLICT ("userId") DO UPDATE SET
      core_preferences = jsonb_set(COALESCE(user_profiles.core_preferences, '{}'::jsonb), '{leagueView}',
        COALESCE(user_profiles.core_preferences->'leagueView', '{}'::jsonb) || (EXCLUDED.core_preferences->'leagueView')),
      "updatedAt" = NOW()
  `
  return NextResponse.json({ ok: true })
}
