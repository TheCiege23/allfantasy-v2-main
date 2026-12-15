import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { assertLeagueMember } from '@/lib/league/league-access'
import { rateLimit } from '@/lib/rate-limit'
import { reviewTradeOffer } from '@/lib/league-trade-engine/tradeOfferReview'

export const dynamic = 'force-dynamic'

const id = z.string().trim().min(1).max(160)
const direction = { fromRosterId: id, toRosterId: id }
const asset = z.discriminatedUnion('itemType', [
  z.object({ ...direction, itemType: z.literal('player'), itemReference: id }).strict(),
  z.object({ ...direction, itemType: z.literal('faab'), faabAmount: z.number().int().positive().safe() }).strict(),
  z.object({ ...direction, itemType: z.enum(['rookie_pick', 'future_pick', 'devy_pick']),
    itemReference: id, metadata: z.object({ pickTerms: z.unknown() }).strict().optional() }).strict(),
])
const offer = z.object({
  proposerRosterId: id, receiverRosterId: id, parentTradeId: id.nullish(), assets: z.array(asset).min(1).max(60),
}).strict().refine(body => {
  const pair = new Set([body.proposerRosterId, body.receiverRosterId])
  return pair.size === 2 && body.assets.every(a => pair.has(a.fromRosterId) &&
    pair.has(a.toRosterId) && a.fromRosterId !== a.toRosterId)
})

function reply(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

// Use public categories only. Raw rule exceptions can contain roster IDs or database details.
function refusal(error: unknown) {
  if (!(error instanceof Error)) return 'unavailable'
  const code = 'code' in error ? String(error.code) : ''
  if (/^PICK_TERMS_/.test(code) || /pirate|protected/i.test(error.message)) return 'protection'
  if (/^TRADE_DEADLINE/.test(code)) return 'deadline'
  if (/FAAB/.test(code)) return 'budget'
  if (/PLAYER|ASSET|PICK/i.test(code)) return 'assets'
  if (/LOCK|ELIMINATED|ILLEGAL_ROSTER|ZOMBIE|SURVIVOR|PAUSE|LIFECYCLE|TRADES_DISABLED|AUTOPILOT|SWITCHED/.test(code)) return 'eligibility'
  if (/counter|parent trade|trade expired/i.test(error.message)) return 'counter'
  if (/own teams|own the proposing roster|Roster not found|League not found/.test(error.message)) return 'access'
  return 'unavailable'
}

/** Validate an unsent two-team offer. No client prices, rule overrides or manager identity. */
export async function POST(req: Request, { params }: { params: Promise<{ leagueId: string }> }) {
  const session = await getServerSession(authOptions as never) as { user?: { id?: string } } | null
  const user = session?.user?.id
  if (!user) return reply({ issue: 'access' }, 401)
  if (!rateLimit('offer-review:' + user, 20, 60_000).success) return reply({ issue: 'busy' }, 429)
  if (req.headers.get('sec-fetch-site') === 'cross-site' || req.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return reply({ issue: 'assets' }, 400)
  }
  const { leagueId } = await params
  const gate = await assertLeagueMember(leagueId, user)
  if (!gate.ok) return reply({ issue: 'access' }, gate.status)
  const body = offer.safeParse(await req.json().catch(() => null))
  if (!body.success) return reply({ issue: 'assets' }, 400)
  try {
    return reply(await reviewTradeOffer({ ...body.data, leagueId, proposedByUserId: user }))
  } catch (error) {
    const issue = refusal(error)
    return reply({ issue }, issue === 'access' ? 403 : issue === 'unavailable' ? 503 : 409)
  }
}
