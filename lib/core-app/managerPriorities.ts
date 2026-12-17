import type { GlanceRow } from './homeGlance'

/** The same urgency and impact comparison for Home and Chimmy. A kickoff is
 * evidence of urgency, never a promise that the host still accepts edits. */
export type Priority = {
  kind: 'lineup' | 'draft' | 'waiver' | 'trade' | 'check'
  impact: number
  kickoff: number | null
  /** Processing for waivers, earliest expiry for incoming trades. */
  at?: number | null
}

export function nextKickoff(iso: string | null | undefined, nowMs: number) {
  const at = iso ? Date.parse(iso) : NaN
  return Number.isFinite(at) && at > nowMs ? at : null
}

const order = { lineup: 0, draft: 1, waiver: 2, trade: 2, check: 3 }

export function comparePriorities(a: Priority, b: Priority): number {
  const left = a.at ?? a.kickoff ?? Infinity
  const right = b.at ?? b.kickoff ?? Infinity
  return order[a.kind] - order[b.kind] ||
    (left === right ? 0 : left - right) ||
    (a.kind === b.kind ? 0 : a.kind === 'waiver' ? -1 : 1) ||
    b.impact - a.impact
}

export function rowPriorities(row: GlanceRow, nowMs: number): Priority[] {
  const choices: Priority[] = []
  let out = 0, empty = 0, flags = 0
  for (const reason of row.reasons) {
    if (reason.kind === 'out') out = reason.count
    if (reason.kind === 'empty') empty = reason.count
    if (reason.kind === 'questionable') flags = reason.count
    if (reason.kind === 'trade') choices.push({ kind: 'trade', impact: reason.count, kickoff: null, at: reason.at })
    if (reason.kind === 'waiver' || reason.kind === 'claims') {
      if (!choices.some(p => p.kind === 'waiver')) choices.push({
        kind: 'waiver', impact: reason.kind === 'waiver' ? reason.missing.length : reason.count,
        kickoff: null, at: row.runAt ?? null,
      })
    }
  }
  if (out || empty) choices.push({ kind: 'lineup', impact: out + empty, kickoff: out ? nextKickoff(row.kickoff, nowMs) : null })
  if (row.reasons.some(r => r.kind === 'drafting')) choices.push({ kind: 'draft', impact: 1, kickoff: null })
  if (flags) choices.push({ kind: 'check', impact: flags, kickoff: null })
  return choices.sort(comparePriorities)
}

export function rowPriority(row: GlanceRow, nowMs: number): Priority {
  return rowPriorities(row, nowMs)[0] ?? { kind: 'check', impact: 0, kickoff: null }
}
