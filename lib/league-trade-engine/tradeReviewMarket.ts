import 'server-only'
import { createLeagueTradeGrader, gradeDeal, loadNativePlayerNames } from '@/lib/decision-os/trade/leagueTradeGrader'
import { gradeInputsFromNativeItems } from '@/lib/decision-os/trade/tradeGradeInputs'
import { parseFuturePickRef, readPickTermsRecords, type PickTerms } from './pickTerms'
import type { TradeAssetInput } from './types'
import type { prepareTradeOffer } from './tradeService'

type Prepared = Awaited<ReturnType<typeof prepareTradeOffer>>
type Tier = 'early' | 'mid' | 'late'

// A settled protection can travel with a pick. Never send its manager or trade IDs to the client.
function publicTerms(terms: PickTerms | null) {
  if (!terms) return null
  if (terms.kind === 'protected') return { kind: terms.kind, top: terms.top, action: terms.ifProtected }
  return { kind: terms.kind, event: terms.event, action: terms.effect, round: terms.round }
}

export function offerPicks({ league, proposer, offerAssets, redraftPicks }: Prepared) {
  const records = readPickTermsRecords(league.settings)
  return offerAssets.flatMap((item, index) => {
    if (!item.itemType.endsWith('_pick')) return []
    const ref = item.itemReference ?? ''
    const board = redraftPicks?.picks.find(p => p.pickId === ref)
    const future = parseFuturePickRef(ref)
    const saved = records[ref]
    const terms = saved && !saved.result ? saved.terms : (item.metadata?.pickTerms as PickTerms | undefined) ?? null
    return [{
      index, sent: item.fromRosterId === proposer.id,
      year: board?.season ?? future?.season ?? null, round: board?.round ?? future?.round ?? null,
      overall: board?.overall ?? null, terms: publicTerms(terms),
    }]
  })
}

/** One league chart and one identity lookup for the offer, sensitivity checks and candidate edits.
 * Use the same native identity adapter and neutral league grade as proposalOneGrade. */
export async function reviewMarket(prepared: Prepared, players: string[]) {
  const { league, proposer, offerAssets } = prepared
  const [grader, names] = await Promise.all([
    createLeagueTradeGrader({ leagueId: league.id, userId: null }),
    loadNativePlayerNames(players.map(itemReference => ({ itemReference, itemType: 'player' })), league.id),
  ])
  if (!grader) return null

  async function quote(items: TradeAssetInput[], scenario?: { index: number; tier: Tier }) {
    const inputs = (sent: boolean) => {
      const side = items.filter(a => (a.fromRosterId === proposer.id) === sent)
      const group = gradeInputsFromNativeItems(side.map(a => ({ ...a, itemReference: a.itemReference ?? null })), names)
      if (scenario && group.assets.length === side.length) {
        const index = side.indexOf(items[scenario.index])
        const pick = group.assets[index]
        if (pick?.kind === 'pick') group.assets[index] = { ...pick, tier: scenario.tier }
      }
      return group
    }
    const grade = await gradeDeal(grader, { give: inputs(true), get: inputs(false), viewerSide: false })
    if (!grade.graded || ![grade.giveValue, grade.getValue, grade.percentDiff].every(Number.isFinite)) return null
    return grade
  }

  const grade = await quote(offerAssets)
  if (!grade) return null
  return { grade, quote, names }
}

export type OfferMarket = NonNullable<Awaited<ReturnType<typeof reviewMarket>>>

export async function pickComparisons(prepared: Prepared, picks: ReturnType<typeof offerPicks>, market: OfferMarket | null) {
  const { offerAssets } = prepared
  // Limit extra pricing work. Vary just one unsettled selection at a time, keeping the other assets fixed.
  const vary = picks.filter(p => p.year && !p.overall && !p.terms).slice(0, 2)
  return Promise.all(picks.map(async pick => {
    const side = pick.sent ? 'give' : 'get'
    const asset = offerAssets[pick.index]
    const index = offerAssets.filter(a => a.fromRosterId === asset.fromRosterId).indexOf(asset)
    const line = market?.grade.lines.filter(l => l.side === side)[index]
    const value = line?.assetKind === 'pick' ? line.leagueValue : null
    const base = { ...pick, value }
    if (!market || !vary.includes(pick) || picks.some(p => p.overall != null)) return { ...base, range: null }
    const prices = await Promise.all((['early', 'mid', 'late'] as const).map(async tier => {
      const alternative = await market.quote(offerAssets, { index: pick.index, tier }).catch(() => null)
      const result = alternative?.lines.filter(l => l.side === side)[index]
      return result?.assetKind === 'pick' ? result.leagueValue : null
    }))
    const [early, mid, late] = prices
    const range = early != null && mid != null && late != null && early >= mid && mid >= late && early > late
      ? { early, mid, late } : null
    return { ...base, range }
  }))
}
