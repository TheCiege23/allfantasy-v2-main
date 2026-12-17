import type { TradeAssetInput } from './types'
import type { OfferMarket } from './tradeReviewMarket'

type RecordRow = { platformUserId: string | null; claimedByUserId: string | null; wins: number; losses: number; ties: number }

// Standings describe a possible time horizon, never a manager's intent. Ambiguous joins get no label.
export function teamFocus(rows: RecordRow[], owner: string, dynasty: boolean) {
  const matches = rows.filter(r => owner && (r.platformUserId === owner || r.claimedByUserId === owner))
  if (matches.length !== 1) return null
  const { wins, losses, ties } = matches[0]
  const games = wins + losses + ties
  if (![wins, losses, ties].every(v => Number.isInteger(v) && v >= 0) || games < 4) return null
  const rate = (wins + 0.5 * ties) / games
  const focus: 'contend' | 'rebuild' | 'balanced' | 'current' = rate >= 2 / 3 ? 'contend' : dynasty && rate <= 1 / 3 ? 'rebuild' : dynasty ? 'balanced' : 'current'
  return { wins, losses, ties, focus } as const
}

type Team = { id: string; players: string[]; reserves: Set<string> }
type Edit = { from: number; add: string | null; remove: string | null; assets: TradeAssetInput[] }
type Gains = { delta: number; uncovered: string[] }[]

/** Consider simple one-player changes only. Keep the other legs, including any budget amounts, intact. */
function changes(teams: Team[], assets: TradeAssetInput[], smaller: number): Edit[] {
  const larger = 1 - smaller
  const edits: Edit[] = []
  const other = teams[larger]
  const team = teams[smaller]
  const sent = assets.filter(a => a.fromRosterId === other.id)
  if (sent.length > 1) {
    for (const a of sent) {
      if (a.itemType === 'player' && a.itemReference) edits.push({
        from: larger, add: null, remove: a.itemReference, assets: assets.filter(item => item !== a),
      })
    }
  }
  const outgoing = assets.filter(a => a.fromRosterId === team.id && a.itemType === 'player')
  for (const id of team.players) {
    if (team.reserves.has(id) || outgoing.some(a => a.itemReference === id)) continue
    const player: TradeAssetInput = { itemType: 'player', itemReference: id, fromRosterId: team.id, toRosterId: other.id }
    if (assets.length < 60) edits.push({ from: smaller, add: id, remove: null, assets: [...assets, player] })
    for (const a of outgoing) edits.push({ from: smaller, add: id, remove: a.itemReference!,
      assets: assets.map(item => item === a ? player : item) })
  }
  return edits
}

export async function findCounter(input: {
  market: OfferMarket
  teams: Team[]
  assets: TradeAssetInput[]
  project: (assets: TradeAssetInput[]) => Gains | null
  allowed: (assets: TradeAssetInput[]) => Promise<boolean>
}) {
  const { market, assets, teams } = input
  const base = market.grade
  if (base.sideAdvantage === 'even' || assets.length > 12 || teams.some(t => t.players.length > 48)) return null
  const baseline = Math.abs(base.giveValue - base.getValue)
  const candidates = changes(teams, assets, base.giveValue < base.getValue ? 0 : 1).flatMap(edit => {
    const add = edit.add && market.names(edit.add)
    const remove = edit.remove && market.names(edit.remove)
    if ((edit.add && !add) || (edit.remove && !remove) || add === remove) return []
    const points = input.project(edit.assets)
    if (!points || points.length !== 2 || points.some(p => p.delta < 0 || p.uncovered.length || !Number.isFinite(p.delta))
        || !points.some(p => p.delta >= 0.1)) return []
    const gains = points.map(p => p.delta)
    return [{ edit, add, remove, gains, floor: Math.min(...gains), total: gains[0] + gains[1] }]
  })
  // Prefer gains for the worse-off side. Bound both chart work and repeat database checks.
  candidates.sort((a, b) => b.floor - a.floor || b.total - a.total)
  const priced = await Promise.all(candidates.slice(0, 6).map(async c => {
    const grade = await market.quote(c.edit.assets).catch(() => null)
    if (!grade || grade.sideAdvantage !== 'even' ||
        Math.abs(grade.percentDiff) >= Math.abs(base.percentDiff)) return null
    const gap = Math.abs(grade.giveValue - grade.getValue)
    if (gap >= baseline) return null
    return { ...c, gap, give: grade.giveValue, get: grade.getValue }
  }))
  const ranked = priced.filter(c => c != null).sort((a, b) => b.floor - a.floor || a.gap - b.gap || b.total - a.total)
  for (const c of ranked.slice(0, 2)) {
    if (await input.allowed(c.edit.assets).catch(() => false)) {
      return { from: c.edit.from, add: c.add, remove: c.remove,
        edit: { from: c.edit.from as 0 | 1, addId: c.edit.add, removeId: c.edit.remove },
        give: c.give, get: c.get, gains: c.gains }
    }
  }
  return null
}
