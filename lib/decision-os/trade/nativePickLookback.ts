import 'server-only'

import { prisma } from '@/lib/prisma'
import type { LoadedTrade, LoadedTradeAsset } from './tradeRecord'
import { offseasonReviewFor, type OffseasonPick } from './offseasonReview'
import type { TradeGradeView } from './tradeGrade'

/** Value the player a native future pick actually selected when the receiving franchise used it. */
export async function loadNativePickLookback(args: {
  trade: LoadedTrade
  viewerSide: 'A' | 'B'
  grade: (give: LoadedTradeAsset[], get: LoadedTradeAsset[]) => Promise<TradeGradeView>
  now?: Date
}) {
  const { trade } = args
  const [mine, theirs] = args.viewerSide === 'B' ? [trade.sideB, trade.sideA] : [trade.sideA, trade.sideB]
  const now = args.now ?? new Date()
  const hasPick = [...mine.gives, ...theirs.gives].some(({ kind }) => kind === 'pick')
  if (!hasPick) return { grade: await args.grade(mine.gives, theirs.gives), lookback: null }
  const league = await prisma.league.findUnique({ where: { id: trade.leagueId }, select: { season: true } })
  const season = league?.season ?? now.getUTCFullYear()
  const picks: OffseasonPick[] = []
  const outcomes = await Promise.all((['give', 'get'] as const).map(async (side) => {
    const receive = side === 'give' ? theirs : mine
    const sent = side === 'give' ? mine.gives : theirs.gives
    return Promise.all(sent.map(async (asset): Promise<{ asset: LoadedTradeAsset; pick?: OffseasonPick }> => {
      if (asset.kind !== 'pick') return { asset }
      const pick: OffseasonPick = { side, label: asset.label, player: null, status: asset.season >= season ? 'future' : 'unavailable' }
      if (trade.origin.platform === 'native' && !asset.pool && !asset.draftSide && asset.originalTeamId && receive.rosterId) {
        const record = await prisma.futureDraftPick.findFirst({
          where: { leagueId: trade.leagueId, pickSeason: asset.season, round: asset.round, originalRosterId: asset.originalTeamId },
          select: { sourceTradeId: true, currentOwnerId: true, status: true, usedInDraftSessionId: true },
        })
        if (record && record.currentOwnerId !== receive.rosterId) pick.status = 'rerouted'
        if (record?.status === 'active' && record.currentOwnerId === receive.rosterId) pick.status = 'future'
        if (record?.status === 'used' && record.sourceTradeId === trade.id && record.currentOwnerId === receive.rosterId && record.usedInDraftSessionId) {
          pick.status = 'unavailable'
          const selections = await prisma.draftPick.findMany({
            where: { sessionId: record.usedInDraftSessionId, rosterId: receive.rosterId, round: asset.round,
              originalRosterId: asset.originalTeamId, playerId: { not: null }, session: { leagueId: trade.leagueId } },
            select: { playerId: true, playerName: true, position: true }, take: 2,
          })
          const selected = selections.length === 1 ? selections[0] : null
          if (selected?.playerId && selected.playerName.trim()) {
            pick.player = selected.playerName
            pick.status = 'drafted'
            return { pick, asset: { kind: 'player', playerId: selected.playerId, name: selected.playerName, position: selected.position } }
          }
        }
      }
      return { asset, pick }
    }))
  }))
  for (const outcome of outcomes.flat()) if (outcome.pick) picks.push(outcome.pick)
  const grade = await args.grade(outcomes[0]!.map(({ asset }) => asset), outcomes[1]!.map(({ asset }) => asset))
  const lookback = offseasonReviewFor({ season, now, grade, picks })
  return { grade: lookback.reason && picks.some(({ status }) => status === 'rerouted' || status === 'unavailable')
    ? { graded: false, reason: lookback.reason, basis: grade.basis } as const : grade, lookback }
}
