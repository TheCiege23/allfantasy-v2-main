import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { rateLimit } from '@/lib/rate-limit'
import { resolveLeagueMembership } from '@/lib/league-access'
import { resolveViewerLeagueRoster } from '@/lib/trade-intel/viewerLeagueRoster'
import { loadTrade } from '@/lib/decision-os/trade/loadTrade'
import { gradeInputsOf } from '@/lib/decision-os/trade/evaluateStoredTrade'
import { evaluateTrade } from '@/lib/decision-os/trade/evaluateTrade'
import { loadVisualImpact } from '@/lib/decision-os/trade/loadVisualImpact'
import { archiveLookback, archivedTradePlayerIds, archivedTradeReviewSelect, linkedTradeSeasonId, reviewArchivedTrades } from '@/lib/core-app/archivedTradeReview'
import { readOffseasonReviews } from '@/lib/decision-os/trade/offseasonReviewStore'
import type { OffseasonReview } from '@/lib/decision-os/trade/offseasonReview'
import { loadNativePickLookback } from '@/lib/decision-os/trade/nativePickLookback'
import type { TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import { loadRealizedReceipt } from '@/lib/decision-os/trade/loadRealizedReceipt'
import type { RealizedReceipt } from '@/lib/decision-os/trade/realizedReceipt'
export const dynamic = 'force-dynamic'
const Ref = z.discriminatedUnion('kind',[
  z.object({kind:z.literal('af'),tradeId:z.string().min(1).max(128)}),
  z.object({kind:z.literal('redraft'),proposalId:z.string().min(1).max(128)}),
  z.object({kind:z.literal('provider'),provider:z.enum(['sleeper','espn','yahoo']),providerTradeId:z.string().min(1).max(128)}),
  z.object({kind:z.literal('archive'),transactionId:z.string().min(1).max(128)}),
])
const Body = z.object({leagueId:z.string().min(1).max(64),trade:Ref})
export async function POST(req:Request) {
  const session = await getServerSession(authOptions as never) as {user?:{id?:string}}|null
  const userId=session?.user?.id
  if (!userId) return NextResponse.json({error:'Sign in required'},{status:401})
  if (!rateLimit(`trade-impact-now:${userId}`,10,60_000).success) return NextResponse.json({error:'Too many reviews; try again shortly.'},{status:429})
  const parsed = Body.safeParse(await req.json().catch(()=>null))
  if (!parsed.success) return NextResponse.json({error:'Invalid trade reference'},{status:400})
  const {leagueId,trade:ref}=parsed.data
  if (!(await resolveLeagueMembership(leagueId,userId)).ok) return NextResponse.json({error:'League access required'},{status:403})
  try {
    let sent:string[]=[],received:string[]=[],grade:TradeGradeView|null=null
    const names=new Map<string,string>()
    let nonPlayers=false
    let realized:RealizedReceipt|null=null
    let lookback: OffseasonReview | null = null
    let savedOriginal: TradeGradeView | undefined
    let offseasonReviews: OffseasonReview[] = []
    if (ref.kind==='archive') {
      const [league, viewer] = await Promise.all([
        prisma.league.findUnique({ where: { id: leagueId }, select: { platformLeagueId: true, platform: true, sport: true, season: true } }),
        resolveViewerLeagueRoster(leagueId, userId),
      ])
      const ownerId = viewer.ok ? viewer.team.platformUserId : null
      if (!ownerId || !league?.platformLeagueId) return NextResponse.json({ error: 'Claim your team in this imported league before reviewing its trades.' }, { status: 403 })
      const platform = league.platform.toLowerCase()
      // Only Sleeper's internal archive references carry a season league prefix. Yahoo's transaction ids contain punctuation.
      const source = platform === 'sleeper' ? await linkedTradeSeasonId(leagueId, league.platformLeagueId, ref.transactionId)
        : { platformLeagueId: league.platformLeagueId, transactionId: ref.transactionId }
      if (!source) return NextResponse.json({ error: 'This trade belongs to an unlinked league season.' }, { status: 404 })
      const row = await prisma.leagueTrade.findFirst({
        where: { transactionId: source.transactionId, platform, history: { sleeperLeagueId: source.platformLeagueId, sleeperUsername: ownerId } },
        select: archivedTradeReviewSelect,
      })
      if (!row) return NextResponse.json({ error: 'This completed trade was not found in your archived league history.' }, { status: 404 })
      const [result, production, reviews] = await Promise.all([
        reviewArchivedTrades({ leagueId, platformLeagueId: source.platformLeagueId, ledgerLeagueId: league.platformLeagueId, platform, sport: league.sport, rows: [row] }),
        // The league's newest season is named too: its ledger is where an earlier season's trade is recorded.
        platform === 'sleeper' ? loadRealizedReceipt({ leagueId: source.platformLeagueId, transactionId: source.transactionId, ownerId, currentLeagueId: league.platformLeagueId }).catch(() => null) : null,
        row.id ? readOffseasonReviews(leagueId, row.id).catch(() => []) : [],
      ])
      for (const [id, name] of result.names) names.set(id, name)
      realized = production
      offseasonReviews = reviews
      sent = archivedTradePlayerIds(row.playersGiven)
      received = archivedTradePlayerIds(row.playersReceived)
      const review = result.grades.get(row.transactionId)
      grade = review?.grade ?? null
      savedOriginal = review?.savedOriginal
      lookback = archiveLookback({ row, review, season: Math.max(row.season ?? 0, (league.season ?? new Date().getUTCFullYear()) - 1), now: new Date() })
      nonPlayers = lookback.picks.length > 0 || Boolean(row.budgetGiven || row.budgetReceived)
      if (lookback.picks.some(({ status }) => status === 'rerouted' || status === 'unavailable')) {
        grade = { graded: false, reason: lookback.reason ?? 'Draft outcome unavailable.', basis: grade?.basis ?? null }
      }
    } else {
      const loaded=await loadTrade({leagueId,ref,userId})
      if (!loaded.ok) return NextResponse.json({error:loaded.refusal.reason},{status:loaded.refusal.code==='not_found'?404:403})
      if (loaded.trade.status!=='completed' || loaded.viewer.side===null) return NextResponse.json({error:'Impact now is for your completed trades only.'},{status:400})
      const [me,them]=loaded.viewer.side==='B'?[loaded.trade.sideB,loaded.trade.sideA]:[loaded.trade.sideA,loaded.trade.sideB]
      sent=me.gives.flatMap(a=>a.kind==='player'?[a.playerId]:[])
      received=them.gives.flatMap(a=>a.kind==='player'?[a.playerId]:[])
      for (const a of [...me.gives,...them.gives]) if (a.kind==='player') names.set(a.playerId,a.name)
      nonPlayers=[...me.gives,...them.gives].some(a=>a.kind!=='player')
      if (ref.kind==='provider' && ref.provider==='sleeper' && loaded.trade.origin?.externalLeagueId) {
        const viewer=await resolveViewerLeagueRoster(leagueId,userId)
        if (viewer.ok && viewer.team.platformUserId) realized=await loadRealizedReceipt({leagueId:loaded.trade.origin.externalLeagueId,transactionId:ref.providerTradeId,ownerId:viewer.team.platformUserId}).catch(()=>null)
      }
      const result = await loadNativePickLookback({ trade: loaded.trade, viewerSide: loaded.viewer.side, grade: async (give, get) => {
        const receipt = await evaluateTrade({ surface: 'impact-now', leagueId, userId,
          give: gradeInputsOf(give), get: gradeInputsOf(get), viewerSide: false, canonical: null, persist: false })
        return receipt.grade
      } })
      grade = result.grade
      lookback = result.lookback
    }
    const result=await loadVisualImpact({leagueId,userId,sent,received,completed:true})
    return NextResponse.json({ok:true,grade,realized,lookback,offseasonReviews,savedOriginal,...result,moved:result.moved.map(id=>names.get(id)??id),returned:result.returned.map(id=>names.get(id)??id),nonPlayers,note:'Latest recorded prices and current roster fit. This hypothetical undo is separate from recorded tenure production and does not predict a championship. Original evaluations remain unchanged.'},{headers:{'Cache-Control':'private, no-store'}})
  } catch {return NextResponse.json({error:'Current impact is temporarily unavailable. Your original evaluation is unchanged.'},{status:503})}
}
