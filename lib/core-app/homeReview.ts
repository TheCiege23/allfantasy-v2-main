import type { CoreIssue } from './outstandingIssues'
import type { GlanceRow } from './homeGlance'
import { isStale } from '@/lib/sports-data/freshnessPolicy'

export type RunSignal = { id: string; kind: 'draft'; at: number } | { id: string; kind: 'unknown' | 'stale' }

// Home already derived these facts for the viewer. Never pass personal issues,
// external actions or a portfolio-wide sync warning through as league work.
export function runSignals(issues: readonly CoreIssue[], leagues: readonly { id: string; isCommissioner?: boolean }[]): RunSignal[] {
  const run = new Set(leagues.filter(l => l.isCommissioner).map(l => l.id))
  const signals: RunSignal[] = []
  for (const { leagueId: id, parts } of issues) {
    if (!id || !run.has(id)) continue
    if (parts?.kind === 'draft-upcoming') {
      const at = Date.parse(parts.at)
      if (Number.isFinite(at)) signals.push({ id, kind: 'draft', at })
    } else if (parts?.kind === 'stale') {
      signals.push({ id, kind: parts.lastReadAgo ? 'stale' : 'unknown' })
    }
  }
  return signals
}

export function nextRunSignal(signals: readonly RunSignal[], rows: readonly GlanceRow[], now: number) {
  const run = new Map(rows.filter(r => r.isCommissioner).map(r => [r.id, r]))
  const candidates = signals.filter(s => run.has(s.id))
  const sync = candidates.find(s => s.kind !== 'draft')
  const draft = candidates.filter((s): s is Extract<RunSignal, { kind: 'draft' }> => s.kind === 'draft' && s.at > now)
    .sort((a, b) => a.at - b.at)[0]
  const first = draft?.kind === 'draft' && draft.at <= now + 86_400_000 ? draft : sync ?? draft
  return first && { signal: first, name: run.get(first.id)!.name }
}

export function weeklyCheck(row: GlanceRow, now: number) {
  const check = row.lineupCheck
  if (!check || !Number.isInteger(check.week) || !check.week || check.week < 1 || check.week > 53 || !now) return null
  if (typeof check.checkedAt !== 'string' || !check.checkedAt.trim()) return null
  const date = new Date(check.checkedAt)
  if (!Number.isFinite(date.getTime()) || date.getTime() > now + 60_000) return null
  return { week: check.week, date, stale: isStale('roster', date, new Date(now)) }
}
