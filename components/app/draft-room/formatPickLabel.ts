/** A draft pick the way trade offers name it: round, then the draft slot it belongs to, e.g. 3.07. */
export function formatPickLabel(round: number, slot: number): string {
  return `${round}.${String(slot).padStart(2, '0')}`
}
