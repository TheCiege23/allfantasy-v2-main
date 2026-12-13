/**
 * May this signed-in user see the "Play in other leagues?" card? `?leagueId=` scopes it to a league
 * (members who do not own it); without it, the League Hub's empty state. Answers only `{ eligible }`
 * and never says whether a league exists or whether the user is in it. Rules: lib/import-nudge.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { isImportNudgeEligible } from '@/lib/import-nudge/eligibility'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ eligible: false })
  const raw = req.nextUrl.searchParams.get('leagueId')?.trim() ?? ''
  const leagueId = raw && raw.length <= 128 ? raw : null
  try {
    const eligible = await isImportNudgeEligible(userId, leagueId)
    return NextResponse.json({ eligible }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch {
    // A card that cannot decide stays hidden; it is never worth an error on the page.
    return NextResponse.json({ eligible: false })
  }
}
