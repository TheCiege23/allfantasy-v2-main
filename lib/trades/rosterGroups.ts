/**
 * How a trade screen lists a whole team: starters, bench, injured reserve, taxi squad, college players, then
 * pro draft picks and college draft picks. Pure and client-safe; the server reads each player's spot with
 * `lib/trades/rosterSlots.ts` and sends it as `slot`.
 */

export const ROSTER_SLOTS = ['starter', 'bench', 'ir', 'taxi', 'college'] as const
export type RosterSlot = (typeof ROSTER_SLOTS)[number]

/** `players`: a team whose lineup is not on file, listed without claiming anybody starts or sits. */
export type RosterGroupKey = RosterSlot | 'players' | 'proPicks' | 'collegePicks'

export type RosterGroup<P, K> =
  | { key: RosterSlot | 'players'; kind: 'players'; players: P[] }
  | { key: 'proPicks' | 'collegePicks'; kind: 'picks'; picks: K[] }

/** Whether a pick is for the college draft. Imported and native labels both say so in words. */
export function isCollegePick(pick: { label?: string | null; college?: boolean | null }): boolean {
  return pick.college ?? /\b(college|campus|devy|cfb)\b/i.test(pick.label ?? '')
}

/** Each non-empty group, in the order the screens print them. Order inside a group is the caller's. */
export function groupRoster<P extends { slot?: RosterSlot | null }, K extends { label?: string | null; college?: boolean | null }>(
  players: readonly P[],
  picks: readonly K[],
): Array<RosterGroup<P, K>> {
  const out: Array<RosterGroup<P, K>> = []
  for (const key of ROSTER_SLOTS) {
    const rows = players.filter((p) => p.slot === key)
    if (rows.length) out.push({ key, kind: 'players', players: rows })
  }
  // A player with no known spot is still listed: leaving one out would hide a tradeable player.
  const rest = players.filter((p) => !p.slot || !ROSTER_SLOTS.includes(p.slot))
  if (rest.length) out.unshift({ key: 'players', kind: 'players', players: rest })
  const college = picks.filter(isCollegePick)
  const pro = picks.filter((p) => !isCollegePick(p))
  if (pro.length) out.push({ key: 'proPicks', kind: 'picks', picks: pro })
  if (college.length) out.push({ key: 'collegePicks', kind: 'picks', picks: college })
  return out
}
