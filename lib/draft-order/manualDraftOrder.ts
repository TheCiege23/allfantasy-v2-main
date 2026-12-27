/**
 * The draft order a commissioner sets by hand (2026-12-27). Until now the only ways to set one were Randomize, a
 * lottery, or last season's finish: a league whose managers had agreed an order had no screen to enter it on.
 *
 * Pure and dependency-free: the editor (components/league-settings/DraftOrderEditor.tsx) and the server
 * (app/api/leagues/[leagueId]/draft/order) read the same rules.
 */

export type SeatEntry = { slot: number; rosterId: string; displayName: string }

/** Draft statuses in which the order may still change. Same list as NOT_STARTED_DRAFT_STATUSES on the server. */
const ORDER_OPEN_STATUSES = new Set(['pre_draft', 'configuring', 'configured'])

export function draftOrderCanChange(status: string | null | undefined): boolean {
  return status == null || status === '' || ORDER_OPEN_STATUSES.has(status)
}

/** `list` with the item at `from` moved to `to`; everything between shifts by one. Out of range changes nothing. */
export function moveTeam<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list]
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return next
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item!)
  return next
}

/** True when `ids` names every one of `expected` exactly once and nothing else. */
export function isSameSetOfTeams(ids: readonly string[], expected: readonly string[]): boolean {
  if (ids.length !== expected.length) return false
  const want = new Set(expected)
  return want.size === expected.length && new Set(ids).size === ids.length && ids.every((id) => want.has(id))
}

const isPlaceholder = (rosterId: string) => rosterId.startsWith('placeholder-')

/** The seats of a stored `DraftSession.slotOrder`, by slot. Rows without a slot or a roster are dropped. */
export function readSeats(slotOrder: unknown): SeatEntry[] {
  if (!Array.isArray(slotOrder)) return []
  return (slotOrder as Array<Partial<SeatEntry> | null>)
    .filter((e): e is SeatEntry => Boolean(e) && Number.isInteger(e!.slot) && typeof e!.rosterId === 'string' && e!.rosterId !== '')
    .sort((a, b) => a.slot - b.slot)
}

/**
 * The board's seats with the teams in the commissioner's order.
 *
 * The teams trade places among the seats they already hold. A seat that is not one of the league's teams keeps its
 * place: an open seat, or the slot of a removed team whose pick another team holds
 * (lib/live-draft-engine/createNextLeagueDraft.ts). Writing 1..N over the board would have dropped those picks.
 *
 * A board with no usable order yet is built from scratch: the teams first, then open seats. Null when there are more
 * teams than seats.
 */
export function seatTeamsByHand(
  current: unknown,
  teamCount: number,
  ordered: ReadonlyArray<{ rosterId: string; displayName: string }>,
): SeatEntry[] | null {
  const seats = readSeats(current)
  const ids = new Set(ordered.map((t) => t.rosterId))
  const byRoster = new Map(seats.map((s) => [s.rosterId, s]))
  const complete = seats.length === teamCount && seats.every((s, i) => s.slot === i + 1) && byRoster.size === seats.length
  if (complete && [...ids].every((id) => byRoster.has(id))) {
    let next = 0
    return seats.map((seat) => {
      if (!ids.has(seat.rosterId)) return seat
      const team = ordered[next++]!
      // The entry travels whole, so the name on the board does not change with its place.
      return { ...byRoster.get(team.rosterId)!, slot: seat.slot }
    })
  }
  if (ordered.length > teamCount) return null
  return Array.from({ length: teamCount }, (_, i) => {
    const team = ordered[i]
    return team
      ? { slot: i + 1, rosterId: team.rosterId, displayName: team.displayName }
      : { slot: i + 1, rosterId: `placeholder-${i + 1}`, displayName: `Team ${i + 1}` }
  })
}

/** The league chat message: numbered as on the board, open seats left out. */
export function manualOrderChatMessage(seats: readonly SeatEntry[], nameOf: (rosterId: string) => string | null): string {
  const lines = seats
    .filter((s) => !isPlaceholder(s.rosterId))
    .map((s) => `${s.slot}. ${nameOf(s.rosterId) ?? s.displayName}`)
  return `📋 The commissioner set the draft order:\n${lines.join('\n')}`
}
