import 'server-only'
import { prisma } from '@/lib/prisma'
import { STAT_CORRECTION_WINDOW_MS } from '@/lib/sports-data/statCoverage'
import type { Candidate } from './studyEvidence'

// The archive has no fetch timestamp. Expiry cannot establish finality.
// Only corroborate later observations of known participants from weeks
// with a full post-correction receipt, and only in the separate diagnostic.
export async function readStudyCandidates(season: number, week: number, scoreIds: string[], asOf: Date) {
  // Prisma DateTime columns here are UTC timestamps without a zone. The
  // coverage receipt is timestamptz. Avoid depending on the database session zone.
  const utc = asOf.toISOString()
  return prisma.$queryRaw<Candidate[]>`
    WITH pending AS (
      SELECT w.week, w.stats, regexp_replace(w."playerId", '^nfl:def:', '') AS id
      FROM player_weekly_scores w
      JOIN sports_stat_coverage c ON c.sport = w.sport AND c.season = w.season AND c.week = w.week
        AND c."periodId" = concat(w.season, ':', w.week)
        AND c.source = 'sleeper_weekly_stats' AND c.kind = 'week' AND c."identitySpace" = 'sleeper'
      WHERE w.sport = 'NFL' AND w.season = ${season} AND w.week BETWEEN 1 AND ${week - 1}
        AND w."playerId" = ANY(${scoreIds}::text[]) AND NOT w."isFinalized"
        AND w."updatedAt" > (c."recordedAt" AT TIME ZONE 'UTC') AND w."updatedAt" <= ${utc}::timestamp
        AND c."recordedAt" >= c."firstFinalObservedAt" + ${STAT_CORRECTION_WINDOW_MS} * interval '1 millisecond'
        AND regexp_replace(w."playerId", '^nfl:def:', '') = ANY(c."participantIds")
    )
    SELECT p.id, p.week, p.stats, b.data->'players'->p.id AS archive
    FROM pending p JOIN "SportsDataCache" b ON b.key = concat('stats:week:v1:', ${String(season)}::text, ':', p.week)
    WHERE b."expiresAt" > ${utc}::timestamp AND b."createdAt" <= ${utc}::timestamp
      AND b.data->>'season' = ${String(season)} AND b.data->>'version' = '1'
  `
}
