import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { commissionerAccessResponse } from '@/lib/league/commissionerAccess'
import { nativeSwitchRefusal, readNativeSwitchAccess } from '@/lib/league/nativeSwitchAccess'
import { checkNativeReadiness } from '@/lib/league/nativeReadiness'
import { checkedReview, reviewCandidates, ReviewError, type ReviewInput } from '@/lib/league/nativeSwitchReview'
import { asRecord } from '@/lib/league-creation/canonical/importedIdentityPlan'
import type { Prisma } from '@prisma/client'

export const dynamic = 'force-dynamic'

/**
 * GET — could this imported league switch to running on AllFantasy, and what is in the way?
 *
 * Read-only: it runs the switchover's checks and writes nothing
 * (docs/league-import/IN_PLACE_NATIVE_CONVERSION_PLAN.md §7 step 1). Head commissioner only, the same
 * bar the switch itself will have — a co-commissioner cannot turn a league native, so they are not
 * shown a checklist for it. Whoever imported the league is refused too when its platform names someone else as the
 * commissioner (403 `not_host_commissioner`, with the names). When the import stored no commissioner, the report carries
 * `confirmCommissioner: true` and the card asks (lib/league/nativeSwitchAccess.ts).
 */
export async function GET(_req: Request, ctx: { params: Promise<{ leagueId: string }> }) {
  const { leagueId } = await ctx.params
  if (!leagueId) return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })

  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  // The one commissioner rule (lib/league/commissionerAccess.ts), head only: the switch is not a co-commissioner's call.
  const refused = await commissionerAccessResponse(leagueId, userId, 'head')
  if (refused) return refused

  try {
    const access = await readNativeSwitchAccess(leagueId, userId, 'switch')
    if (access.kind === 'refused') return nativeSwitchRefusal(access)!
    const query = new URL(_req.url).searchParams.get('search')
    if (query !== null) {
      const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true } })
      if (league?.sport !== 'NFL') return NextResponse.json({ error: 'NFL league required.' }, { status: 400 })
      return NextResponse.json({ players: await reviewCandidates(prisma, query) }, { headers: { 'Cache-Control': 'no-store' } })
    }
    const report = await checkNativeReadiness(prisma, leagueId)
    if (!report) return NextResponse.json({ error: 'League not found' }, { status: 404 })
    return NextResponse.json(access.kind === 'confirm' ? { ...report, confirmCommissioner: true } : report, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('[native-readiness] check failed', JSON.stringify({ leagueId, error: error instanceof Error ? error.message : String(error) }))
    return NextResponse.json({ error: 'Could not check this league right now.' }, { status: 500 })
  }
}

/** Store the commissioner's decisions separately from live settings. Only conversion applies them. */
export async function POST(req: Request, ctx: { params: Promise<{ leagueId: string }> }) {
  const { leagueId } = await ctx.params
  if (!leagueId) return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const denied = await commissionerAccessResponse(leagueId, userId, 'head')
  if (denied) return denied
  const input = await req.json().catch(() => null) as (ReviewInput & { confirmCommissioner?: boolean }) | null
  if (!input || typeof input.version !== 'string') return NextResponse.json({ error: 'Invalid review.' }, { status: 400 })
  try {
    const access = await readNativeSwitchAccess(leagueId, userId, 'switch')
    const refused = nativeSwitchRefusal(access, { confirmed: input.confirmCommissioner === true })
    if (refused) return refused
    const report = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "leagues" WHERE "id" = ${leagueId} FOR UPDATE`
      const current = await checkNativeReadiness(tx, leagueId)
      if (!current?.review) throw new ReviewError('This league has changed. Check again before saving.')
      const review = checkedReview(input, current.review, userId)
      const league = await tx.league.findUniqueOrThrow({ where: { id: leagueId }, select: { settings: true } })
      await tx.league.update({ where: { id: leagueId }, data: {
        settings: { ...asRecord(league.settings), nativeSwitchReview: review } as Prisma.InputJsonValue,
      } })
      const after = await checkNativeReadiness(tx, leagueId)
      if (!after?.review || after.review.players.filter(row => row.selected).length !== review.matches.length) {
        throw new ReviewError('A selected player is unavailable. Check the import and choose again.')
      }
      if (after.review.players.some(row => row.conflict)) throw new ReviewError('That player already has a roster spot. Choose another player.')
      return after
    }, { timeout: 30000 })
    return NextResponse.json({ ...report, confirmCommissioner: access.kind === 'confirm' }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (error instanceof ReviewError) return NextResponse.json({ error: error.message }, { status: 409 })
    console.error('[native-readiness] Could not save review', leagueId)
    return NextResponse.json({ error: 'Could not save your review. Check again and retry.' }, { status: 500 })
  }
}
