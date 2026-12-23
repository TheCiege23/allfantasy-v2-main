import type { FormatValueModel } from './types'

const object = (v: unknown): Record<string, unknown> | null =>
  v != null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null
const probability = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1 ? v : null

export const kingOfTheHillModel: FormatValueModel = {
  formatId: 'king_of_the_hill', label: 'King of the Hill',
  adjust(input) {
    const giver = object(input.teamState)
    const asset = object(input.assetState)
    // Nobody told this model who holds the crown: say nothing, instead of telling the King "you do not hold it".
    if (giver == null || typeof giver.viewerIsKing !== 'boolean') return null
    if (giver.viewerIsKing !== true) return { multiplier: 1, reason: 'This roster does not hold the crown, so the dethroning penalty does not currently expose this asset.', reasonCode: 'kingOfTheHill.notKing' }
    const lose = probability(giver.weeklyLossProbability)
    const topThree = probability(asset?.topThreeScorerProbability)
    if (lose == null || topThree == null) return null
    const lossRisk = lose * topThree
    return {
      multiplier: 1 - lossRisk,
      reason: `As the current King, this roster has a ${(lossRisk * 100).toFixed(1)}% modeled chance of losing this player through the rule that sends a dethroned King's top scorers of that week to waivers.`,
      reasonCode: 'kingOfTheHill.lossRisk',
      reasonParams: { risk: (lossRisk * 100).toFixed(1) },
    }
  },
  canTrade(input) {
    // The crown runs through the playoffs (lib/king-of-the-hill/rules.ts), so the playoffs close nothing here:
    // the league's own trade deadline is the only close.
    const deadline = input.shape.deadlineWeek
    if (deadline != null && input.currentWeek != null && input.currentWeek > deadline) return { ok: false, reason: `Trades closed after week ${deadline}.`, reasonCode: 'closedAfter', reasonParams: { week: deadline } }
    return { ok: true }
  },
}
