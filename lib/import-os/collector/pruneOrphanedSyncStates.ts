/**
 * Fantasy OS — delete `league_sync_state` rows whose league no longer exists.
 *
 * 🛑 NOTHING DELETED THESE, AND THEY READ AS STALE LEAGUES. `league_sync_state` has no foreign key
 * to `leagues` (see the header of `./enumerate`), so a league that was deleted or disconnected left
 * its state rows behind. They are never enumerated again, so their last successful sync only gets
 * older — and every reader that counts state rows (the admin Trade OS health block counts them as
 * "connections with no successful sync in six hours") reported them as leagues that had stopped
 * updating. Measured on production 2026-12-04: 128 such rows (52 Sleeper and 13 Fantrax leagues,
 * each with a full-lane and an active-lane row), last attempted between 2026-08-24 and
 * 2026-11-22, while every one of the 1,036 current Sleeper leagues had synced within 24 hours.
 *
 * Safe by construction:
 *   - a row is removed only when NO `leagues` row has its provider, external id and season, the
 *     same key the enumerator builds run keys from, so a league that is still imported keeps it;
 *   - and only once it has been untouched for {@link ORPHAN_MIN_AGE_DAYS}, so a league deleted and
 *     re-imported the same day keeps its checkpoints;
 *   - a league imported again later simply gets a new row from its next sync (the store upserts).
 *
 * Bounded per call; the hourly maintenance job finishes any backlog over a few runs.
 */
import { prisma } from '@/lib/prisma'

export const ORPHAN_MIN_AGE_DAYS = 7
export const ORPHAN_PRUNE_BATCH = 500

export type PruneOrphanedSyncStatesResult =
  | { ran: true; deleted: number; cutoff: string }
  | { ran: false; reason: string }

export async function pruneOrphanedLeagueSyncStates(input?: {
  now?: Date
  batch?: number
}): Promise<PruneOrphanedSyncStatesResult> {
  const now = input?.now ?? new Date()
  const batch = Math.max(1, Math.min(input?.batch ?? ORPHAN_PRUNE_BATCH, ORPHAN_PRUNE_BATCH))
  const cutoff = new Date(now.getTime() - ORPHAN_MIN_AGE_DAYS * 24 * 60 * 60_000)
  try {
    /*
     * `lower(platform)` and `btrim(platformLeagueId)` because the enumerator lowercases the
     * platform and trims the id when it builds a run key; matching more loosely than it does can
     * only keep a row, never delete one that is in use.
     */
    const deleted = await prisma.$executeRaw`
      DELETE FROM league_sync_state
       WHERE id IN (
         SELECT s.id
           FROM league_sync_state s
          WHERE coalesce(s."lastAttemptedSyncAt", s."updatedAt") < ${cutoff}
            AND NOT EXISTS (
              SELECT 1 FROM leagues l
               WHERE lower(l.platform) = s.provider
                 AND btrim(l."platformLeagueId") = s."externalLeagueId"
                 AND l.season = s.season
            )
          LIMIT ${batch}
       )`
    return { ran: true, deleted: Number(deleted), cutoff: cutoff.toISOString() }
  } catch (error) {
    return { ran: false, reason: error instanceof Error ? error.message.slice(0, 160) : 'prune failed' }
  }
}
