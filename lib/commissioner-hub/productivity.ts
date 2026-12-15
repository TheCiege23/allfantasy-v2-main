import { RECAP_ACTIONS } from './weeklyAutomationRecap'

export type Kind = (typeof RECAP_ACTIONS)[string] | 'autoPicks'
export type Receipt = {
  id: string
  source: 'automation' | 'league' | 'draft'
  at: string
  kind: Kind
  week?: number
  pick?: number
}
export type EventRow = {
  id: string; source: 'automation' | 'league'; action: string; createdAt: Date
  entityId: string | null; metadata: unknown; jobId?: string | null
}
type PickRow = { id: string; sessionId: string; overall: number; createdAt: Date }
type Task = {
  id: string; sourceKey: string; title: string; status: string; dueAt: Date | null
  resolvedAt: Date | null; autoResolvedAt: Date | null
}

function object(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function kindOf(action: string) {
  // The recap includes a commissioner's manual confirmation alongside automated penalties.
  if (action === 'integrity.tanking_strike') return null
  return Object.prototype.hasOwnProperty.call(RECAP_ACTIONS, action) ? RECAP_ACTIONS[action] : null
}

// The same operation can be recorded by both loggers. Prefer explicit operation
// keys and lineup snapshots. A roster on its own can have many legitimate edits.
function identity(row: EventRow, m: Record<string, unknown>) {
  const undo = object(m.undo)
  const subject = [row.action, row.entityId]
  for (const key of ['idempotencyKey', 'eventId', 'requestId', 'claimId', 'flagId']) {
    if (typeof m[key] === 'string' && m[key]) return JSON.stringify([...subject, key, m[key]])
  }
  if (row.entityId && typeof undo.afterHash === 'string' && undo.afterHash) {
    return JSON.stringify([...subject, 'lineup', undo.season, undo.week, undo.afterHash])
  }
  if (row.jobId && row.entityId) return JSON.stringify([...subject, 'job', row.jobId])
  return JSON.stringify(['record', row.id])
}

export function completedReceipts(events: EventRow[], picks: PickRow[], undone: Set<string>): Receipt[] {
  const records = new Map<string, Receipt>()
  const reversed = new Set<string>()
  for (const row of events) {
    const kind = kindOf(row.action)
    if (!kind) continue
    const m = object(row.metadata)
    if (m.dryRun === true || m.preview === true || m.skipped === true || m.success === false ||
      ['failed', 'skipped', 'pending', 'preview', 'cancelled', 'retry'].includes(String(m.status).toLowerCase())) continue
    const key = identity(row, m)
    if (undone.has(row.id)) reversed.add(key)
    const week = m.week ?? object(m.undo).week
    const receipt = { id: row.id, at: row.createdAt.toISOString(), kind, source: row.source,
      ...(typeof week === 'number' && Number.isInteger(week) ? { week } : {}) }
    if (!records.has(key) || records.get(key)!.at > receipt.at) records.set(key, receipt)
  }
  for (const key of reversed) records.delete(key)
  for (const pick of picks) {
    const key = JSON.stringify(['pick', pick.sessionId, pick.overall])
    if (!records.has(key)) records.set(key, { id: pick.id, source: 'draft', kind: 'autoPicks',
      at: pick.createdAt.toISOString(), pick: pick.overall })
  }
  return [...records.values()].sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
}

export function trackerWork(tasks: Task[], start: Date, end: Date) {
  const seen = new Set<string>()
  const pending: { title: string; status: string; due: string | null }[] = []
  const completed: { title: string; at: string; id: string }[] = []
  for (const task of tasks) {
    if (!/^(weekly|operational):/.test(task.sourceKey) || seen.has(task.sourceKey)) continue
    seen.add(task.sourceKey)
    if (task.status === 'completed' && !task.autoResolvedAt && task.resolvedAt && task.resolvedAt >= start && task.resolvedAt < end) {
      completed.push({ title: task.title, at: task.resolvedAt.toISOString(), id: task.id })
    } else if (['open', 'in_progress', 'waiting_on_manager', 'waiting_on_league_vote'].includes(task.status)) {
      pending.push({ title: task.title, status: task.status, due: task.dueAt?.toISOString() ?? null })
    }
  }
  pending.sort((a, b) => (a.due ?? 'z').localeCompare(b.due ?? 'z'))
  completed.sort((a, b) => b.at.localeCompare(a.at))
  return { pending, completed }
}

export type Timing = { kind: Kind; manual: number; review: number }

export function readTimings(input: unknown): Timing[] {
  if (!Array.isArray(input)) return []
  const known = new Set<string>([...Object.values(RECAP_ACTIONS), 'autoPicks'])
  return input.filter((t): t is Timing => t && known.has(t.kind) && Number.isSafeInteger(t.manual) &&
    t.manual > 0 && t.manual <= 86400 && Number.isSafeInteger(t.review) && t.review >= 0 && t.review <= 86400)
    .map(({ kind, manual, review }) => ({ kind, manual, review }))
}

// A sample compares one manual action with the review time for the same
// automated task. Unmeasured kinds contribute neither seconds nor coverage.
export function productivity(receipts: Receipt[], timings: Timing[]) {
  const groups = new Map<Kind, Receipt[]>()
  for (const receipt of receipts) {
    const list = groups.get(receipt.kind) ?? []
    list.push(receipt)
    groups.set(receipt.kind, list)
  }
  let covered = 0
  let seconds = 0
  const rows = [...groups].map(([kind, items]) => {
    const samples = timings.filter(t => t.kind === kind)
    const avg = (field: 'manual' | 'review') => samples.reduce((n, t) => n + t[field], 0) / samples.length
    const estimate = samples.length ? (avg('manual') - avg('review')) * items.length : null
    if (estimate !== null) {
      covered += items.length
      seconds += estimate
    }
    return { kind, items, samples, estimate, manual: samples.length ? avg('manual') : null,
      review: samples.length ? avg('review') : null }
  })
  return { rows, covered, seconds: covered ? seconds : null }
}
