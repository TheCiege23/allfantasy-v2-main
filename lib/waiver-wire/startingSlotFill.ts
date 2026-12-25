import { allowedPositionsForSlot, normalizeToken } from '@/lib/redraft/lineupValidation'

/**
 * Pure: how many starting slots these players can fill at once, and which are left empty.
 * Kuhn's augmenting paths; slots are tried most-restrictive first so the names left over are the
 * ones a manager would recognise (the `C`, not the `UTIL`).
 */
export function startingSlotFill(args: {
  sport: string
  starterCapacities: ReadonlyMap<string, number>
  players: ReadonlyArray<{ id: string; positions: readonly string[] }>
}): { slots: number; filled: number; unfilledSlots: string[] } {
  const instances: Array<{ slot: string; accepts: Set<string> }> = []
  for (const [slot, count] of args.starterCapacities) {
    const accepts = new Set(allowedPositionsForSlot(args.sport, slot).map((p) => normalizeToken(p)))
    for (let i = 0; i < count; i += 1) instances.push({ slot, accepts })
  }
  const eligible = (slot: { accepts: Set<string> }, p: { positions: readonly string[] }) =>
    p.positions.some((pos) => slot.accepts.has(pos))
  const breadth = (slot: { accepts: Set<string> }) => args.players.filter((p) => eligible(slot, p)).length
  const order = instances.map((_, i) => i).sort((a, b) => breadth(instances[a]!) - breadth(instances[b]!))

  const slotOfPlayer = new Map<number, number>()
  const tryAssign = (slotIdx: number, seen: Set<number>): boolean => {
    for (let p = 0; p < args.players.length; p += 1) {
      if (seen.has(p) || !eligible(instances[slotIdx]!, args.players[p]!)) continue
      seen.add(p)
      const holder = slotOfPlayer.get(p)
      if (holder === undefined || tryAssign(holder, seen)) {
        slotOfPlayer.set(p, slotIdx)
        return true
      }
    }
    return false
  }
  const unfilledSlots: string[] = []
  let filled = 0
  for (const idx of order) {
    if (tryAssign(idx, new Set())) filled += 1
    else unfilledSlots.push(instances[idx]!.slot)
  }
  return { slots: instances.length, filled, unfilledSlots }
}
