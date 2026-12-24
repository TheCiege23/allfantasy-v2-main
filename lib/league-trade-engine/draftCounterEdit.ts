import type { TradeCounterAsset, TradeCounterIdea } from '@/lib/decision-os/trade/tradeAdvice'

/** What one team sends in a draft, by exact roster id. `faab` is 0 when it sends none. */
export type DraftSide = { players: readonly string[]; picks: readonly string[]; faab: number }
type DraftRoster = {
  players: readonly { id: string }[]
  picks?: readonly { pickId: string; proposable?: boolean }[]
  faabRemaining?: number | null
}
/** A suggested change is the whole deal after it (`lib/decision-os/trade/buildCounterPlan.ts`). Never a submission payload. */
export type DraftChange = Pick<TradeCounterIdea, 'give' | 'get'>

/**
 * The one side of a draft that a suggested change edits, and what it sends after the edit. Null when anything does
 * not line up by id: a player who left the roster, a pick that moved, two rows with one id, or a draft that is no
 * longer the deal the suggestion was made for. Nothing is matched by name.
 */
export function draftAfterChange(change: DraftChange, give: { now: DraftSide; roster: DraftRoster }, get: { now: DraftSide; roster: DraftRoster }):
  { side: 'give' | 'get'; next: { players: string[]; picks: string[]; faab: number } } | null {
  const read = (assets: readonly TradeCounterAsset[], { now, roster }: typeof give, other: DraftRoster) => {
    const next = { players: [] as string[], picks: [] as string[], faab: 0 }
    for (const asset of assets) {
      if (asset.kind === 'faab') {
        if (next.faab || !Number.isInteger(asset.amount) || asset.amount <= 0 || asset.amount > (roster.faabRemaining ?? 0)) return null
        next.faab = asset.amount
        continue
      }
      const list = asset.kind === 'player' ? next.players : next.picks
      const rows = asset.kind === 'player' ? roster.players.filter((player) => player.id === asset.id)
        : (roster.picks ?? []).filter((pick) => pick.pickId === asset.id && pick.proposable !== false)
      if (!asset.id || rows.length !== 1 || list.includes(asset.id)) return null
      if (asset.kind === 'player' && other.players.some((player) => player.id === asset.id)) return null
      list.push(asset.id)
    }
    if (!assets.length) return null
    const before = [...now.players, ...now.picks]
    const after = [...next.players, ...next.picks]
    return { next,
      added: after.filter((id) => !before.includes(id)).length + (next.faab > now.faab ? 1 : 0),
      removed: before.filter((id) => !after.includes(id)).length + (next.faab < now.faab ? 1 : 0) }
  }
  const sides = { give: read(change.give, give, get.roster), get: read(change.get, get, give.roster) }
  if (!sides.give || !sides.get) return null
  const edited = (['give', 'get'] as const).filter((side) => sides[side]!.added + sides[side]!.removed > 0)
  if (edited.length !== 1) return null
  const { next, added, removed } = sides[edited[0]!]!
  return added <= 1 && removed <= 1 ? { side: edited[0]!, next } : null
}
