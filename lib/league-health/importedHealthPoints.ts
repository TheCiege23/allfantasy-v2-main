import 'server-only'

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { NATIVE_PLATFORMS } from '@/lib/league/isNativeLeague'
import { IN_SEASON_STAGES } from '@/lib/commissioner-hub/activityRules'
import { ACTIVITY_STALE_AFTER_MS } from '@/lib/core-app/commissioner/activity'
import { HEALTH_HISTORY_KEY, HEALTH_POINT_EVERY_MS, HEALTH_SCORE_RULES } from '@/lib/league-health/healthMeter'
import { buildLeagueHealthSummary } from '@/lib/league-health/leagueHealthSummary'

/**
 * A weekly health score for imported leagues (2026-12-25), so the My Leagues badge does not wait for the commissioner
 * to open the Commissioner Hub. Until this, only AllFantasy leagues were scored on a schedule (./healthAlerts), so
 * someone who runs ten Sleeper leagues saw a badge on none of them.
 *
 * It rides the daily commissioner-workspace cron, after everything else there. It ONLY saves the score: no
 * notifications, because an imported league's managers are read from its sync and a late sync must not send anyone an
 * alarm.
 *
 * A league is due when its newest score is 6 days old, so each one is scored about once a week. Only leagues whose
 * importer runs them (nobody else sees the badge), in season, with rosters on file and a sync fresh enough to judge
 * people by: the same rule the meter follows (./importedScoreGate), asked here in SQL so a run never loads a league
 * it cannot score. One league at a time, and it stops at `budgetMs`: what is left is due again tomorrow.
 */
export type ImportedHealthRun = { due: number; scored: number; withheld: number; failed: number; ranOut: boolean }

export async function dueImportedLeagues(opts: { now: Date; limit: number; leagueId?: string }): Promise<Array<{ id: string; userId: string }>> {
  const { now, limit, leagueId } = opts
  const syncedSince = new Date(now.getTime() - ACTIVITY_STALE_AFTER_MS)
  // Both sides are `toISOString()` text, which sorts by time.
  const scoredBefore = new Date(now.getTime() - HEALTH_POINT_EVERY_MS).toISOString()
  return prisma.$queryRaw<Array<{ id: string; userId: string }>>`
    WITH candidate AS (
      SELECT l.id, l."userId",
        CASE WHEN l.settings -> ${HEALTH_HISTORY_KEY} -> -1 ->> 'rules' = ${String(HEALTH_SCORE_RULES)}
          THEN l.settings -> ${HEALTH_HISTORY_KEY} -> -1 ->> 'at' END AS scored_at
      FROM leagues l
      WHERE lower(l.platform) NOT IN (${Prisma.join([...NATIVE_PLATFORMS])})
        AND l."lastSyncedAt" >= ${syncedSince}
        AND translate(lower(btrim(coalesce(l.status, l."lifecycleState"::text, ''))), '- ', '__') IN (${Prisma.join([...IN_SEASON_STAGES])})
        ${leagueId ? Prisma.sql`AND l.id = ${leagueId}` : Prisma.empty}
        AND (l."isCommissioner" OR EXISTS (
          SELECT 1 FROM league_teams t
          WHERE t."leagueId" = l.id AND t."claimedByUserId" = l."userId" AND (t."isCommissioner" OR t."isCoCommissioner")
        ))
        AND EXISTS (SELECT 1 FROM rosters r WHERE r."leagueId" = l.id)
    )
    SELECT id, "userId" FROM candidate
    WHERE scored_at IS NULL OR scored_at COLLATE "C" < ${scoredBefore}
    ORDER BY scored_at COLLATE "C" ASC NULLS FIRST, random()
    LIMIT ${limit}
  `
}

export async function recordImportedHealthPoints(
  opts: { leagueId?: string; limit?: number; budgetMs?: number; now?: Date } = {},
): Promise<ImportedHealthRun> {
  const startedAt = Date.now()
  const budgetMs = opts.budgetMs ?? 60_000
  const out: ImportedHealthRun = { due: 0, scored: 0, withheld: 0, failed: 0, ranOut: false }
  if (budgetMs <= 0) return { ...out, ranOut: true }
  const leagues = await dueImportedLeagues({
    now: opts.now ?? new Date(),
    limit: Math.max(1, Math.min(500, opts.limit ?? 200)),
    leagueId: opts.leagueId,
  })
  out.due = leagues.length
  for (const league of leagues) {
    if (Date.now() - startedAt > budgetMs) return { ...out, ranOut: true }
    try {
      // The read saves the week's point itself, under the league's row lock.
      const summary = await buildLeagueHealthSummary(league.id, league.userId)
      if (summary?.score.available) out.scored++
      else out.withheld++
    } catch (e) {
      out.failed++
      console.warn('[imported-league-health]', league.id, e instanceof Error ? e.message : e)
    }
  }
  return out
}
