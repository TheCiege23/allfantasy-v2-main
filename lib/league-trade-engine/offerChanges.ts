import 'server-only'

/**
 * THE ONE COUNTER PLANNER, ASKED ABOUT AN OFFER IN THIS ENGINE.
 *
 * Every trade screen plans its changes with `lib/decision-os/trade/buildCounterPlan.ts`. This turns an offer's items
 * into the planner's question, and each idea back into the whole changed offer, for the two callers that need items
 * rather than words: the check before sending (`./tradeOfferReview.ts`) and a team Chimmy plays
 * (`lib/inactive-manager/chimmyCounter.ts`).
 *
 * ⚠ THE CALLER HAS ALREADY CHECKED that the user may act for `rosterId`, and still runs its own rule check on what
 * comes back: an idea is a suggestion, never permission.
 */
import { gradeInputsFromNativeItems } from '@/lib/decision-os/trade/tradeGradeInputs'
import type { TradeCounterAsset, TradeCounterIdea, TradeCounterPlan } from '@/lib/decision-os/trade/tradeAdvice'
import type { TradeAssetInput } from './types'

export type OfferChange = { idea: TradeCounterIdea; items: TradeAssetInput[] }
type Names = Parameters<typeof gradeInputsFromNativeItems>[1]

const bareId = (id: string | null | undefined) => String(id ?? '').replace(/^sleeper:/, '')
const reading = (item: TradeAssetInput, names?: Names) =>
  gradeInputsFromNativeItems([{ itemType: item.itemType, itemReference: item.itemReference ?? null, faabAmount: item.faabAmount ?? null, metadata: item.metadata }], names).assets[0]

function isSameAsset(item: TradeAssetInput, asset: TradeCounterAsset): boolean {
  if (asset.kind === 'player') return item.itemType === 'player' && bareId(item.itemReference) === bareId(asset.id)
  if (asset.kind === 'faab') return item.itemType === 'faab'
  if (!item.itemType.endsWith('_pick')) return false
  if (asset.id && item.itemReference === asset.id) return true
  const pick = reading(item)
  return pick?.kind === 'pick' && !pick.redraftPickId && pick.year === asset.season && pick.round === asset.round &&
    pick.originalRosterId != null && pick.originalRosterId === asset.originalRosterId
}

/**
 * The whole changed offer. Items that stay keep their own row, so pick terms survive. Null when the idea does not
 * line up with the offer as one thing added, one thing taken out, or both: nothing is ever sent on a guess.
 */
export function itemsForIdea(args: {
  items: readonly TradeAssetInput[]
  idea: Pick<TradeCounterIdea, 'give' | 'get'>
  /** The team whose side is `give`. */
  rosterId: string
  otherRosterId: string
  /** The league's season: a pick from a later one is a future pick. */
  season: number | null
}): TradeAssetInput[] | null {
  let added = 0
  let removed = 0
  const side = (assets: readonly TradeCounterAsset[], from: string, to: string): TradeAssetInput[] | null => {
    const left = args.items.filter((item) => item.fromRosterId === from)
    const out: TradeAssetInput[] = []
    for (const asset of assets) {
      const at = left.findIndex((item) => isSameAsset(item, asset))
      const kept = at < 0 ? null : left.splice(at, 1)[0]!
      if (asset.kind === 'faab') {
        if (!Number.isInteger(asset.amount) || asset.amount <= 0) return null
        if (kept?.faabAmount !== asset.amount) added += 1
        out.push(kept?.faabAmount === asset.amount ? kept
          : { itemType: 'faab', itemReference: null, fromRosterId: from, toRosterId: to, faabAmount: asset.amount, metadata: { ...kept?.metadata, amount: asset.amount } })
      } else if (kept) {
        out.push(kept)
      } else {
        added += 1
        if (!asset.id) return null
        out.push(asset.kind === 'player'
          ? { itemType: 'player', itemReference: asset.id, fromRosterId: from, toRosterId: to, faabAmount: null, metadata: { playerName: asset.name } }
          : { itemType: args.season != null && asset.season > args.season ? 'future_pick' : 'rookie_pick', itemReference: asset.id, fromRosterId: from, toRosterId: to,
              faabAmount: null, metadata: { label: asset.name, pickSeason: asset.season, pickRound: asset.round } })
      }
    }
    removed += left.length
    return out
  }
  const give = side(args.idea.give, args.rosterId, args.otherRosterId)
  const get = side(args.idea.get, args.otherRosterId, args.rosterId)
  if (!give?.length || !get?.length || added > 1 || removed > 1 || added + removed === 0) return null
  return [...give, ...get]
}

export async function planOfferChanges(args: {
  leagueId: string
  userId: string
  rosterId: string
  otherRosterId: string
  season: number | null
  items: readonly TradeAssetInput[]
  /** `loadNativePlayerNames` for these items, when the caller has it. */
  names?: Names
  /** `build`: a deal not sent yet, so it can also be what this team adds. `answer`: an offer this team received. */
  mode: 'build' | 'answer'
  /** A team Chimmy plays, held to its own limits (`loadTradeAdvice`). */
  chimmy?: { margin: number }
}): Promise<{ plan: TradeCounterPlan; changes: OfferChange[] } | null> {
  // A pick that may not be delivered has no one value to plan around.
  if (args.items.some((item) => item.metadata?.pickTerms != null)) return null
  const names = args.names ?? await import('@/lib/decision-os/trade/leagueTradeGrader').then(({ loadNativePlayerNames }) =>
    loadNativePlayerNames(args.items.map((item) => ({ itemType: item.itemType, itemReference: item.itemReference ?? null, metadata: item.metadata })), args.leagueId))
  // An item's reference IS the roster id, so the planner finds the player by it and never by name.
  const sent = (from: string) => {
    const inputs = args.items.filter((item) => item.fromRosterId === from).map((item) => {
      const input = reading(item, names)
      return input?.kind === 'player' && item.itemReference ? { ...input, rosterPlayerId: item.itemReference } : input
    })
    return inputs.length && inputs.every((input) => input != null) ? inputs : null
  }
  const give = sent(args.rosterId)
  const get = sent(args.otherRosterId)
  if (!give || !get) return null
  // Loaded only here: it pulls in the whole trade evaluation engine.
  const { loadTradeChanges } = await import('@/lib/decision-os/trade/loadTradeAdvice')
  const plan = await loadTradeChanges({
    leagueId: args.leagueId, userId: args.userId, give, get,
    actingRosterId: args.rosterId, opponentRosterId: args.otherRosterId, counters: args.mode, ...(args.chimmy ? { chimmy: args.chimmy } : {}),
  })
  if (!plan) return null
  return { plan, changes: plan.counters.flatMap((idea) => {
    const items = itemsForIdea({ items: args.items, idea, rosterId: args.rosterId, otherRosterId: args.otherRosterId, season: args.season })
    if (!items) return []
    // The idea names each asset exactly as the offer does, so a screen can put it in the draft without matching by name.
    const exact = (assets: TradeCounterAsset[], from: number) => assets.map((asset, i): TradeCounterAsset =>
      asset.kind === 'faab' ? asset : { ...asset, id: items[from + i]!.itemReference! })
    return [{ idea: { ...idea, give: exact(idea.give, 0), get: exact(idea.get, idea.give.length) }, items }]
  }) }
}
