import 'server-only'

import { createLeagueTradeGrader, gradeDeal } from './leagueTradeGrader'
import { pickLabel } from './sportDynastyValue'
import type { TradeAssetInput } from '@/lib/trade-value-console/types'

export async function reviewPickScenarios(input: { leagueId: string; give: TradeAssetInput[]; get: TradeAssetInput[] }) {
  const isUnsettledPick = (asset: TradeAssetInput) => asset.kind === 'pick' &&
    asset.overall == null && asset.roundPick == null && asset.liveBoardOverall == null && !asset.redraftPickId && asset.tier == null
  const side = input.get.some(isUnsettledPick) ? 'get' : 'give'
  const index = input[side].findIndex(isUnsettledPick)
  const pick = input[side][index]
  if (!pick || pick.kind !== 'pick') return null
  const grader = await createLeagueTradeGrader({ leagueId: input.leagueId })
  if (!grader) return null
  const prices = await Promise.all((['early', 'mid', 'late'] as const).map(async (tier) => {
    const assets = input[side].map((asset, i) => i === index ? { ...pick, tier } : asset)
    const give = side === 'give' ? assets : input.give
    const get = side === 'get' ? assets : input.get
    const grade = await gradeDeal(grader, { give: { assets: give, unpriceable: [] }, get: { assets: get, unpriceable: [] }, viewerSide: false })
    return grade.graded ? { tier, letter: grade.market?.letter ?? grade.letter,
      leagueValuePct: grade.market?.percentDiff ?? grade.percentDiff } : null
  }))
  const scenarios = prices.filter((entry): entry is NonNullable<typeof entry> => entry != null)
  if (scenarios.length < 2 || new Set(scenarios.map(({ leagueValuePct }) => leagueValuePct)).size < 2) return null
  const pool = pick.pool === 'devy' ? 'Devy' : pick.draftSide
  return { name: pick.label?.trim() || [pool, pickLabel(pick)].filter(Boolean).join(' '), scenarios }
}
