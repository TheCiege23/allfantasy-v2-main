/**
 * Safe re-import: same external league + user → upsert league row + audit run.
 * Uses the same idempotency key as `persistImportWithCanonicalAudit`.
 * Idempotent: completed runs short-circuit in `persistImportWithCanonicalAudit` unless upstream forces refresh.
 */

import { runImportedLeagueNormalizationPipeline } from '@/lib/league-import/ImportedLeagueNormalizationPipeline'
import { buildCanonicalImportBundle } from '@/lib/league-import/canonicalImportNormalizer'
import { persistImportWithCanonicalAudit } from '@/lib/league-import/importPersistenceService'
import type { ImportProvider } from '@/lib/league-import/types'
import { OUTSIDER_RESYNC_ERROR, resolveLeagueCopyTarget } from '@/lib/league-import/existingLeagueCopy'
import { yahooAnsweredForAnotherLeague } from '@/lib/league-import/yahoo/pastedLeagueGoesLive'
import { ANOTHER_YAHOO_LEAGUE_MESSAGE } from '@/lib/league-import/yahoo/pastedYahooLeague'

/**
 * Honest, sanitized outcome of the durable read-model refresh — no provider payload,
 * credentials, or lock token. `kind:'sync'` carries the durable run outcome; `kind:'auth'` carries a
 * pre-run authorization / not-found / invalid-connection failure with its HTTP status; null = a
 * league whose platform the collector cannot refresh at all.
 */
type SleeperResyncRefresh =
  | { kind: 'sync'; status: string; advancedFreshness: boolean; executed: boolean }
  | { kind: 'auth'; httpStatus: 400 | 403 | 404; error: string }
  | null

export async function resyncImportedLeague(input: {
  userId: string
  provider: ImportProvider
  sourceId: string
}): Promise<
  | {
      ok: true
      leagueId: string
      runId: string
      warningCount: number
      reviewRequired: boolean
      /** Honest, sanitized outcome of the durable read-model refresh; null when unavailable. */
      refresh: SleeperResyncRefresh
    }
  | { ok: false; error: string; httpStatus?: 403 }
> {
  const result = await runImportedLeagueNormalizationPipeline({
    provider: input.provider,
    sourceId: input.sourceId,
    userId: input.userId,
    /* A re-sync of a league already imported: the import-time sport gate must not strand it. */
    refreshOfImportedLeague: true,
  })
  if (!result.success) {
    return { ok: false, error: result.error }
  }

  const canonical = buildCanonicalImportBundle(result.normalized)
  try {
    /*
     * Whose row this writes (lib/league-import/existingLeagueCopy.ts). The caller's own, or — for a
     * member of a league someone else imported, including a system-owned public ESPN league — THAT
     * league's row. Never a fresh copy owned by the member, and nothing at all for an outsider:
     * checked BEFORE the persist, because the persist writes whichever owner it is handed.
     */
    const season = result.normalized.league?.season
    const target = await resolveLeagueCopyTarget({
      userId: input.userId,
      platform: input.provider,
      platformLeagueId: String(result.normalized.source.source_league_id),
      season: typeof season === 'number' ? season : null,
      sport: result.normalized.league?.sport ?? null,
    })
    if (target.kind === 'outsider') return { ok: false, error: OUTSIDER_RESYNC_ERROR, httpStatus: 403 }
    // A pasted league's number was typed by a person. A sync must never write a stranger's league over it.
    if (
      typeof season === 'number' &&
      (await yahooAnsweredForAnotherLeague(
        { provider: input.provider, externalLeagueId: input.sourceId, season },
        result.normalized,
      ))
    ) {
      return { ok: false, error: ANOTHER_YAHOO_LEAGUE_MESSAGE }
    }
    const ownerUserId = target.kind === 'member' ? target.ownerUserId : input.userId
    const { persisted, runId } = await persistImportWithCanonicalAudit({
      userId: ownerUserId,
      provider: input.provider,
      normalized: result.normalized,
      canonical,
      allowUpdateExisting: true,
    })

    // Launch Batch 2 — durable read-model refresh. `persistImportWithCanonicalAudit` short-circuits an
    // already-`completed` ImportRun (its idempotency key has no payload hash), so on a re-sync it returns
    // the existing league WITHOUT re-persisting. For Sleeper we therefore drive the SAME durable collector
    // the scheduled cron uses — the distributed lock, LeagueSyncState checkpoints, SyncJobRun telemetry,
    // failure accounting, and certified freshness (League.lastSyncedAt advances only on completion) — over
    // the payload we already fetched (NO second Sleeper call). It keeps the same League.id, refreshes every
    // mirror, and preserves claims. The outcome is surfaced honestly, never a silently-swallowed failure.
    /*
     * 🛑 THIS WAS GATED TO SLEEPER, AND THE GATE IS WHAT MADE "SYNC NOW" A SLEEPER-ONLY FEATURE.
     *
     * The comment above already explains why the durable collector has to run here at all: a
     * completed ImportRun short-circuits the persist, so without this step a re-sync returns the
     * existing league untouched and reports success. That was true for every provider — but only
     * Sleeper got the step, so an ESPN or Fantrax "Sync now" did precisely nothing and said it
     * had worked.
     *
     * The collector is provider-neutral now, and the payload fetched above is reused, so this
     * costs no additional provider call for any of them.
     */
    let refresh: SleeperResyncRefresh = null
    if (persisted.league.id) {
      const { manualRefreshConnectedSleeperLeague } = await import('@/lib/import-os/collector')
      const out = await manualRefreshConnectedSleeperLeague({
        userId: input.userId,
        leagueId: persisted.league.id,
        fetchNormalized: async () => result.normalized, // reuse the payload already fetched above
      })
      refresh = out.ok
        ? {
            kind: 'sync',
            status: out.sync.status ?? out.sync.reason ?? 'unknown',
            advancedFreshness: Boolean(out.sync.advancedFreshness),
            executed: Boolean(out.sync.executed),
          }
        : { kind: 'auth', httpStatus: out.status, error: out.error }
    }

    return {
      ok: true,
      leagueId: persisted.league.id,
      runId,
      warningCount: canonical.warnings.length,
      reviewRequired: canonical.reviewRequired,
      refresh,
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
