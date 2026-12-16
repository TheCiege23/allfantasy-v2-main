import { withSleeperHistoricalRequestLimit } from './SleeperFetchConcurrency'
import { getLeagueMatchups, getLeagueDrafts, getDraftPicks, type SleeperTransaction } from '@/lib/sleeper-client'

type Selection = { player_id?: string; roster_id?: number; draft_slot?: number; picked_by?: string }

// Never equate a draft slot with a roster ID. Require repeated self-selections
// at the manager's assigned slot AND independent activity on the same roster.
export function corroboratedOwners(owners: Map<string, string>, moves: SleeperTransaction[],
  selections: Array<{ order: Record<string, number>; picks: Selection[] }>,
  opening: Array<{ roster_id: number; players?: string[] | null }> = []) {
  const evidence = new Map<string, Map<string, Set<string>>>()
  for (const move of moves) {
    if (!['waiver', 'free_agent'].includes(move.type) || move.status !== 'complete' ||
        !move.creator || !move.transaction_id || move.roster_ids?.length !== 1) continue
    const slot = String(move.roster_ids[0])
    const users = evidence.get(slot) ?? new Map<string, Set<string>>()
    users.set(move.creator, (users.get(move.creator) ?? new Set<string>()).add(move.transaction_id))
    evidence.set(slot, users)
  }
  // Across trades with different partners, only the initiating manager's
  // roster should recur. A single trade never identifies which side proposed it.
  const proposals = new Map<string, Map<string, string[]>>()
  for (const move of moves) {
    if (move.type !== 'trade' || move.status !== 'complete' || !move.creator ||
        !move.transaction_id || !move.roster_ids || move.roster_ids.length < 2) continue
    const byUser = proposals.get(move.creator) ?? new Map<string, string[]>()
    byUser.set(move.transaction_id, move.roster_ids.map(String))
    proposals.set(move.creator, byUser)
  }
  for (const [user, trades] of proposals) {
    const [first, ...rest] = [...trades.values()]
    const common = first.filter(id => rest.every(ids => ids.includes(id)))
    if (!rest.length || common.length !== 1) continue
    const users = evidence.get(common[0]) ?? new Map<string, Set<string>>()
    users.set(user, new Set([...(users.get(user) ?? []), ...trades.keys()]))
    evidence.set(common[0], users)
  }
  const result = new Map(owners)
  for (const [slot, users] of evidence) {
    if (owners.has(slot) || users.size !== 1) continue
    const [[user, actions]] = users
    if ([...result.values()].includes(user) ||
        moves.some(m => m.status === 'complete' && m.type === 'trade' && m.creator === user &&
          m.roster_ids?.length && !m.roster_ids.map(String).includes(slot)) ||
        [...evidence].some(([other, ids]) => other !== slot && ids.has(user))) continue
    const matches = selections.flatMap(({ order, picks }) => picks.filter(p =>
      String(p.roster_id) === slot && p.picked_by && p.draft_slot && order[p.picked_by] === p.draft_slot))
    // Sleeper can reassign draft roster numbers after eliminations. Cross-check
    // actual player IDs in the opening lineup against the drafter's own picks.
    // Never infer a manager from a slot, commissioner action or lone trade.
    const roster = opening.filter(m => String(m.roster_id) === slot)
    const players = new Set((roster.length === 1 ? roster[0].players ?? [] : []).filter(id => id && id !== '0'))
    const claimed = moves.filter(m => m.creator === user && m.status === 'complete' &&
      ['free_agent', 'waiver'].includes(m.type) && m.roster_ids?.length === 1 &&
      String(m.roster_ids[0]) === slot && actions.has(m.transaction_id))
    const weeks = new Set(claimed.map(m => m.leg).filter(week => week > 0))
    const supported = claimed.length > 0 && selections.some(({ order, picks }) => {
      const overlap = new Set(picks.filter(p => p.player_id && players.has(p.player_id) &&
        p.picked_by === user && p.draft_slot && order[user] === p.draft_slot).map(p => p.player_id))
      return overlap.size >= 3 && (overlap.size > players.size / 2 || (weeks.size >= 2 && actions.size >= 3))
    })
    if (supported || (actions.size >= 2 && matches.length >= 2 && matches.every(p => p.picked_by === user))) {
      result.set(slot, user)
    }
  }
  return result
}

export async function recoverOwners(id: string, owners: Map<string, string>, moves: SleeperTransaction[]) {
  const selections = []
  for (const draft of await getLeagueDrafts(id)) {
    if (draft?.draft_order && draft.draft_id) {
      selections.push({ order: draft.draft_order, picks: await getDraftPicks(draft.draft_id) })
    }
  }
  const opening = selections.length
    ? await withSleeperHistoricalRequestLimit(() => getLeagueMatchups(id, 1)).catch(() => [])
    : []
  return corroboratedOwners(owners, moves, selections, opening)
}
