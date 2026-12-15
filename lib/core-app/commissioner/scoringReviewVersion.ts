import 'server-only'
import { createHash } from 'node:crypto'
import { object, nflScoringDifferences } from '@/lib/core/forecast/scoringDifferences'

export const reviewAction = 'nfl_scoring_review'
export const latestReview = {
  where: { actionType: reviewAction },
  orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }],
  take: 1,
  select: { id: true, entityId: true, metadata: true },
}

export type ReviewLog = { id: string; entityId: string | null; metadata: unknown }

// JSON objects can return from PostgreSQL in a different key order.
export function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v,
  )).digest('hex')
}

export function ruleVersion(row: { id: string; season: number; settings: unknown }) {
  const s = object(row.settings)
  return digest([row.id, row.season, s.scoringSettings, s.nfl_scoring_config, object(s.sportConfig).categoryPoints,
    nflScoringDifferences(row.settings, row.season)])
}

export function keptScoring(row: { id: string; season: number; settings: unknown; auditLogs?: ReviewLog[] }) {
  const last = row.auditLogs?.[0]
  return !!last && object(last.metadata).choice === 'keep' && last.entityId === ruleVersion(row)
}
