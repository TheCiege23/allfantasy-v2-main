import { getLeagueDrafts, getDraftPicks, type SleeperTransaction } from '@/lib/sleeper-client'

type Selection = { roster_id?: number; draft_slot?: number; picked_by?: string }

// Never equate a draft slot with a roster ID. Require repeated self-selections
// at the manager's assigned slot AND independent activity on the same roster.
export function corroboratedOwners(owners: Map<string, string>, moves: SleeperTransaction[],
  selections: Array<{ order: Record<string, number>; picks: Selection[] }>) {
  const evidence = new Map<string, Map<string, Set<string>>>()
  for (const move of moves) {
    if (!['waiver', 'free_agent'].includes(move.type) || move.status !== 'complete' ||
        !move.creator || !move.transaction_id || move.roster_ids?.length !== 1) continue
    const slot = String(move.roster_ids[0])
    const users = evidence.get(slot) ?? new Map<string, Set<string>>()
    users.set(move.creator, (users.get(move.creator) ?? new Set<string>()).add(move.transaction_id))
    evidence.set(slot, users)
  }
  const result = new Map(owners)
  for (const [slot, users] of evidence) {
    if (owners.has(slot) || users.size !== 1) continue
    const [[user, actions]] = users
    if (actions.size < 2 || [...owners.values()].includes(user) ||
        [...evidence].some(([other, ids]) => other !== slot && ids.has(user))) continue
    const matches = selections.flatMap(({ order, picks }) => picks.filter(p =>
      String(p.roster_id) === slot && p.picked_by && p.draft_slot && order[p.picked_by] === p.draft_slot))
    if (matches.length >= 2 && matches.every(p => p.picked_by === user)) result.set(slot, user)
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
  return corroboratedOwners(owners, moves, selections)
}
