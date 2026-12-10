/**
 * Whisperer Ambush schedule picker — pure helpers shared by the modal (inline validation) and the
 * server (audit record + league chat announcement). The authoritative server check is
 * `planBetaAmbush` in ./beta2025CombatPolicy.
 */
export type AmbushRole = 'Whisperer' | 'Zombie' | 'Survivor'
export type AmbushSlotPair = { homeRosterId: string; awayRosterId: string }
export type AmbushTeamLabel = { name: string; role: AmbushRole | null }

export function ambushRole(status: string | null | undefined): AmbushRole | null {
  const s = (status ?? '').trim().toLowerCase()
  if (s === 'whisperer') return 'Whisperer'
  if (s === 'zombie') return 'Zombie'
  if (s.includes('survivor') || s === 'revived') return 'Survivor'
  return null
}

export type AmbushPairingCheck = {
  ok: boolean
  /** Per slot (row * 2 + side) inline error. */
  slotErrors: Record<number, string>
  /** Teams that are not in any matchup yet. */
  unpaired: string[]
  /** Form-level error, if any. */
  error: string | null
  changed: boolean
}

/**
 * Any team may face any team (zombie vs zombie, survivor vs survivor). Every team must appear exactly
 * once, nobody plays themselves, locked matchups stay as they are and at least one matchup changes.
 */
export function checkAmbushPairing(input: {
  teamIds: readonly string[]
  current: readonly AmbushSlotPair[]
  proposed: ReadonlyArray<{ homeRosterId: string | null | undefined; awayRosterId: string | null | undefined }>
  lockedRows?: ReadonlySet<number>
}): AmbushPairingCheck {
  const slotErrors: Record<number, string> = {}
  const firstSeen = new Map<string, number>()
  const known = new Set(input.teamIds)
  input.proposed.forEach((pair, row) => {
    ;[pair.homeRosterId, pair.awayRosterId].forEach((id, side) => {
      const slot = row * 2 + side
      if (!id) { slotErrors[slot] = 'Pick a team'; return }
      if (!known.has(id)) { slotErrors[slot] = 'Unknown team'; return }
      const seen = firstSeen.get(id)
      if (seen != null) slotErrors[slot] = seen >> 1 === row ? 'A team cannot play itself' : `Already in Matchup ${(seen >> 1) + 1}`
      else firstSeen.set(id, slot)
    })
  })
  input.lockedRows?.forEach(row => {
    const was = input.current[row], now = input.proposed[row]
    if (was && now && !samePair(was, now)) slotErrors[row * 2] = 'This matchup is locked'
  })
  const unpaired = input.teamIds.filter(id => !firstSeen.has(id))
  const complete = input.proposed.length === input.current.length && input.proposed.length * 2 === input.teamIds.length
  const changed = input.proposed.some((pair, row) => !input.current[row] || !samePair(input.current[row]!, pair))
  const error = !complete ? 'Every team needs exactly one opponent.'
    : Object.keys(slotErrors).length || unpaired.length ? 'Fix the highlighted matchups.'
    : !changed ? 'Change at least one matchup.' : null
  return { ok: error == null, slotErrors, unpaired, error, changed }
}

function samePair(a: { homeRosterId?: string | null; awayRosterId?: string | null }, b: { homeRosterId?: string | null; awayRosterId?: string | null }) {
  return (a.homeRosterId === b.homeRosterId && a.awayRosterId === b.awayRosterId) ||
    (a.homeRosterId === b.awayRosterId && a.awayRosterId === b.homeRosterId)
}

const ROLE_ICON: Record<AmbushRole, string> = { Whisperer: '🧙', Zombie: '🧟', Survivor: '🛡️' }

export function namedPairs(pairs: readonly AmbushSlotPair[], labels: ReadonlyMap<string, AmbushTeamLabel>) {
  const label = (id: string) => labels.get(id) ?? { name: 'Team', role: null }
  return pairs.map(p => ({ homeRosterId: p.homeRosterId, awayRosterId: p.awayRosterId,
    homeName: label(p.homeRosterId).name, awayName: label(p.awayRosterId).name,
    homeRole: label(p.homeRosterId).role, awayRole: label(p.awayRosterId).role }))
}

/** League chat announcement: short, visual, lists every new pairing. */
export function formatAmbushAnnouncement(week: number, pairs: readonly AmbushSlotPair[], labels: ReadonlyMap<string, AmbushTeamLabel>, periodLabel: string = 'Week'): string {
  const side = (name: string, role: AmbushRole | null) => `${role ? ROLE_ICON[role] + ' ' : ''}${name}`
  const lines = namedPairs(pairs, labels).map(p => `• ${side(p.homeName, p.homeRole)} vs ${side(p.awayName, p.awayRole)}`)
  return [`🧟 AMBUSH! The Whisperer has rewritten ${periodLabel} ${week} matchups`, ...lines].join('\n')
}
