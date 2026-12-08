import { createHash } from 'node:crypto'
import type { IntegrityTransfer, PatternMatch } from './transactionPatterns'

function hash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 27)
}

export function patternScope(leagueId: string, season: number, pattern: PatternMatch) {
  return 'pattern_' + createHash('sha256').update([leagueId, season, pattern.kind, pattern.from, pattern.to].join(':')).digest('hex').slice(0, 27)
}

export type IncidentWatermark = { at: number; ids: string[] }

export function incidentWatermark(events: readonly IntegrityTransfer[], previous?: IncidentWatermark): IncidentWatermark {
  const at = Math.max(previous?.at ?? 0, ...events.map((event) => event.at))
  const ids = new Set(previous?.ids ?? [])
  for (const event of events) ids.add(event.id)
  return { at, ids: [...ids].sort() }
}

export function newPatternEvents(events: readonly IntegrityTransfer[], previous: IncidentWatermark | null, closed: boolean) {
  const seen = new Set(previous?.ids ?? [])
  return events.filter((event) => !seen.has(event.id) && (!closed || event.at > (previous?.at ?? 0)))
}

export function patternIncidentId(scope: string, evidence: IncidentWatermark) {
  return 'pattern_' + hash([scope, evidence.at, evidence.ids])
}
