import type { GlanceRow } from './homeGlance'

/** The same urgency and impact comparison for Home and Chimmy. A kickoff is
 * evidence of urgency, never a promise that the host still accepts edits. */
export type Priority = {
  kind: 'lineup' | 'draft' | 'waiver' | 'check'
  impact: number
  kickoff: number | null
}

export function nextKickoff(iso: string | null | undefined, nowMs: number) {
  const at = iso ? Date.parse(iso) : NaN
  return Number.isFinite(at) && at > nowMs ? at : null
}

const order = { lineup: 0, draft: 1, waiver: 2, check: 3 }

export function comparePriorities(a: Priority, b: Priority): number {
  return order[a.kind] - order[b.kind] ||
    (a.kickoff === b.kickoff ? 0 : (a.kickoff ?? Infinity) - (b.kickoff ?? Infinity)) ||
    b.impact - a.impact
}

export function rowPriority(row: GlanceRow, nowMs: number): Priority {
  let out = 0, empty = 0, flags = 0
  for (const reason of row.reasons) {
    if (reason.kind === 'out') out = reason.count
    if (reason.kind === 'empty') empty = reason.count
    if (reason.kind === 'questionable') flags = reason.count
    if (reason.kind === 'waiver') return { kind: 'waiver', impact: reason.missing.length, kickoff: null }
  }
  if (out || empty) {
    return { kind: 'lineup', impact: out + empty, kickoff: out ? nextKickoff(row.kickoff, nowMs) : null }
  }
  if (row.reasons.some(r => r.kind === 'drafting')) return { kind: 'draft', impact: 1, kickoff: null }
  return { kind: 'check', impact: flags, kickoff: null }
}
