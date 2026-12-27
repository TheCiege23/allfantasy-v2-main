/**
 * Draft pool cache readiness helpers for resume/start paths.
 *
 * checkDraftPoolCacheFast — DB-only check, returns in <50 ms.
 *   Use on resume/start: if cold, return POOL_NOT_READY immediately and let
 *   the background build (already running via GET /draft/pool) finish first.
 *
 * ensureDraftPoolReady — full synchronous build + persist.
 *   Call as fire-and-forget background trigger, or from non-latency-sensitive paths.
 */

import { prisma } from '@/lib/prisma'
import { availableNflRookies } from './availableNflRookies'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { STARTUP_COLLEGE_DRAFT_LABEL, STARTUP_PRO_DRAFT_LABEL, yearlyCollegeDraftSeason } from '@/lib/draft-defaults/startupCollegeDraft'
import { createHash } from 'node:crypto'
import { extractScoringSettings } from '@/lib/projections/leagueScoring'
import { compactDraftPoolCacheKey } from './draftPoolCacheKey'
import { stripPoolEntriesFallbacks } from './stripPoolEntryFallbacks'
import { collegeScopeSignature, collegeScopeSportFor, readCollegeConferenceScope } from '@/lib/college/conferenceScope'
import {
  getEffectiveLeagueRosterTemplate,
  starterEligiblePlayerPositionsFromTemplate,
} from '@/lib/league/getEffectiveLeagueRosterTemplate'
import { rosterFingerprintFromEligible } from '@/lib/draft-room/draft-pool-eligible-positions'
import { getResolvedDraftPoolForLeague } from '@/lib/draft-room/getResolvedDraftPoolForLeague'
import { dbFirstMode } from '@/lib/db-first-mode'
import { getApiCached } from '@/lib/api-performance'
import { ANNUAL_C2C_DRAFT } from '@/lib/live-draft-engine/annualC2CDraft'

export type EnsureDraftPoolReadyResult =
  | { ok: true; source: 'db-cache' | 'memory-cache' | 'rebuilt' }
  | { ok: false; error: string }

type EffectiveLeagueTemplate = Awaited<ReturnType<typeof getEffectiveLeagueRosterTemplate>>
type DraftPoolReadinessSource = 'db-cache' | 'memory-cache' | 'cold' | 'missing'
export type DraftPoolReadiness = {
  warm: boolean
  ready: boolean
  source: DraftPoolReadinessSource
  entryCount: number
  syncedAt: string | null
  cacheKey: string | null
  sourceFingerprint: string | null
}

export type DraftPoolSnapshotPayload = {
  entries?: unknown[]
  sport?: string
  count?: number
  rosterConfigurationIncomplete?: boolean
  poolType?: string | null
  devyConfig?: unknown
  c2cConfig?: unknown
  isIdp?: boolean
  rookieFilterState?: string
  meta?: {
    source?: 'db-cache' | 'memory-cache'
    entryCount?: number
    elapsedMs?: number
    cacheKey?: string
    cachedAt?: string | null
  }
  [key: string]: unknown
}

export type WarmDraftPoolSnapshotFastResult =
  | {
      warm: true
      source: 'db-cache' | 'memory-cache'
      payload: DraftPoolSnapshotPayload
      entryCount: number
      syncedAt: string | null
      cacheKey: string
      /** Past its expiry: served while a background rebuild runs (`allowStale` callers only). */
      stale?: boolean
    }
  | {
      warm: false
      source: 'cold' | 'missing'
      entryCount: 0
      syncedAt: null
      cacheKey: string | null
    }

type DraftPoolCacheModel = {
  findFirst: (args: Record<string, unknown>) => Promise<{
    id?: string
    cacheKey?: string
    sourceFingerprint?: string | null
    entryCount?: number | null
    syncedAt?: Date | null
    payload?: unknown
  } | null>
  upsert: (args: {
    where: { cacheKey: string }
    create: Record<string, unknown>
    update: Record<string, unknown>
  }) => Promise<{ entryCount?: number; cacheKey?: string }>
}

function getDraftPoolCacheModel(): DraftPoolCacheModel | null {
  return (prisma as unknown as { draftPoolCache?: DraftPoolCacheModel }).draftPoolCache ?? null
}

/** A rookies-only draft found nobody who meets the league's rookie rule (lib/draft-room/dynastyRookieRule.ts). */
export const ROOKIE_BOARD_EMPTY_MESSAGE =
  'No eligible rookies found for this rookies-only draft. Only proven rookies and players inside the rookie age rule can be drafted (MLB 24 and under, NHL 22 and under, soccer 21 and under, college first-year players).'

export const DRAFT_POOL_CACHE_VERSION = 'dbmerge_v4:nflproj_v2:nflfoundation_v1:nba_roster_v1'

export function buildDraftPoolCacheKey(leagueId: string, rosterFp: string, apiCacheKey: string): string {
  return compactDraftPoolCacheKey(leagueId, rosterFp, DRAFT_POOL_CACHE_VERSION, apiCacheKey)
}

function buildStandardPoolApiCacheKey(leagueId: string): string {
  return `api:GET:/api/leagues/${leagueId}/draft/pool`
}

function resolveRosterFingerprint(effectiveLeagueTemplate: EffectiveLeagueTemplate): string {
  const starterEligible = starterEligiblePlayerPositionsFromTemplate(effectiveLeagueTemplate.template)
  return `${effectiveLeagueTemplate.sport === 'NBA' ? 'nba-current-roster-v2:' : ''}${effectiveLeagueTemplate.hasPersistedRosterSchema ? 'cfg' : 'nocfg'}:starters:${rosterFingerprintFromEligible(
    starterEligible.size > 0 ? starterEligible : new Set(effectiveLeagueTemplate.allowedPositions),
  )}`
}

function startupDraftPhaseSuffix(session?: { draftModeLabel: string | null; playerPool: string | null } | null) {
  const label = String(session?.draftModeLabel ?? '').toLowerCase()
  const phase = label === STARTUP_PRO_DRAFT_LABEL || label === STARTUP_COLLEGE_DRAFT_LABEL ? `:phase-${label}` : ''
  const pool = String(session?.playerPool ?? '').toLowerCase()
  return phase + (pool === 'rookies_only' || pool === 'veterans_only' ? `:pool-${pool}` : '')
}

async function leagueScopeCacheSuffix(leagueId: string, rookie: boolean): Promise<string> {
  if (!prisma.league?.findUnique) return ''
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true, season: true, settings: true } })
  const scope = readCollegeConferenceScope(league?.settings, collegeScopeSportFor(league?.sport))
  const college = scope ? `:college-${collegeScopeSignature(scope)}` : ''
  if (league?.sport !== 'NFL') return college
  // Both exact and fallback reads must distinguish boards scored with different league rules.
  const scoring = Object.entries(extractScoringSettings(league.settings) ?? {}).sort(([a], [b]) => a.localeCompare(b))
  const digest = createHash('sha256').update(JSON.stringify([league.season, scoring, ...(rookie ? [[...await availableNflRookies(leagueId, league.season, league.settings)].sort()] : [])])).digest('hex').slice(0, 16)
  return college + ':specialists1-' + digest
}

export async function resolveDraftPoolCacheContext(
  leagueId: string,
  options?: { effectiveLeagueTemplate?: EffectiveLeagueTemplate },
): Promise<{
  effectiveLeagueTemplate: EffectiveLeagueTemplate
  rosterFp: string
  standardCacheKey: string
}> {
  const effectiveLeagueTemplate =
    options?.effectiveLeagueTemplate ?? (await getEffectiveLeagueRosterTemplate(leagueId))
  const draft = await prisma.draftSession?.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    select: { id: true, draftModeLabel: true, playerPool: true, devyConfig: true, c2cConfig: true },
  })
  // An annual combined C2C draft and a yearly devy or college draft get their own pool per session, because each leaves
  // out the players the teams hold that year; a two-draft Devy / C2C startup offers a
  // different pool in each draft, and this cache is per league: the college draft must not be served the
  // pro draft's board (lib/draft-defaults/startupCollegeDraft.ts).
  const scope = draft && (draft.draftModeLabel === ANNUAL_C2C_DRAFT || yearlyCollegeDraftSeason(draft) !== null) ? `:${draft.id}`
    : draft?.playerPool === 'rookies_only' ? `:rookie-v3:${draft.id}` : ''
  // A college league's conference scope changes which players the board holds, so it is part of the
  // key: changing it must never serve the board cached for the old one.
  const suffix = await leagueScopeCacheSuffix(leagueId, draft?.playerPool === 'rookies_only' || draft?.draftModeLabel === 'rookie')
  const fingerprint = resolveRosterFingerprint(effectiveLeagueTemplate) + scope + suffix + startupDraftPhaseSuffix(draft)
  const rosterFp = fingerprint.length <= 191 ? fingerprint : 'sha256:' + createHash('sha256').update(fingerprint).digest('hex')
  return {
    effectiveLeagueTemplate,
    rosterFp,
    standardCacheKey: buildDraftPoolCacheKey(leagueId, rosterFp, buildStandardPoolApiCacheKey(leagueId)),
  }
}

/**
 * 🛑 A DRAFT OUTLIVES ITS POOL CACHE BY HOURS. Rows expire after `AF_DRAFT_POOL_CACHE_TTL_SECONDS`
 * (300 s by default) and a draft runs for hours, so without this every expiry handed the next
 * autopick, room load or lookahead a full cold build — 60–90 s on a quiet container, 522 s
 * logged on a loaded one — while the pick clock ran. The full-season Survivor rehearsal showed it as
 * the pool being rebuilt from scratch over and over through one draft.
 *
 * Readers that opt in (`allowStale`) now take the last good row, up to this old, and start ONE
 * background rebuild (`ensureDraftPoolReady` is single-flight per league). Readiness checks stay
 * fresh-only, so the rebuild still happens; nobody waits for it.
 */
export const DRAFT_POOL_MAX_STALE_MS = 6 * 60 * 60 * 1000

type StaleDraftPoolRow = { payload: DraftPoolSnapshotPayload; entryCount: number; syncedAt: string | null; cacheKey: string }

/** The newest expired-but-recent row for this pool: the exact key first, then any row of the same roster fingerprint. */
export async function readStaleDraftPoolRow(
  leagueId: string,
  context: { cacheKey: string; rosterFp: string },
  now: Date = new Date(),
): Promise<StaleDraftPoolRow | null> {
  const model = getDraftPoolCacheModel()
  if (!model) return null
  const floor = new Date(now.getTime() - DRAFT_POOL_MAX_STALE_MS)
  const select = { payload: true, entryCount: true, syncedAt: true, cacheKey: true }
  const exact = await model.findFirst({ where: { cacheKey: context.cacheKey, expiresAt: { gt: floor } }, select })
  const row = hasDraftableEntries(exact?.payload)
    ? exact
    : await model.findFirst({
      where: { leagueId, sourceFingerprint: context.rosterFp, expiresAt: { gt: floor } },
      orderBy: { syncedAt: 'desc' },
      select,
    })
  if (!row || !hasDraftableEntries(row.payload)) return null
  return {
    payload: row.payload,
    entryCount: Number(row.entryCount ?? inferEntryCountFromPayload(row.payload)),
    syncedAt: row.syncedAt instanceof Date ? row.syncedAt.toISOString() : null,
    cacheKey: typeof row.cacheKey === 'string' ? row.cacheKey : context.cacheKey,
  }
}

function inferEntryCountFromPayload(payload: unknown): number {
  if (!payload || typeof payload !== 'object') return 0
  const record = payload as { meta?: unknown; count?: unknown; entries?: unknown }
  if (record.meta && typeof record.meta === 'object') {
    const metaCount = Number((record.meta as { entryCount?: unknown }).entryCount ?? NaN)
    if (Number.isFinite(metaCount) && metaCount >= 0) return metaCount
  }
  const payloadCount = Number(record.count ?? NaN)
  if (Number.isFinite(payloadCount) && payloadCount >= 0) return payloadCount
  return Array.isArray(record.entries) ? record.entries.length : 0
}

function hasDraftableEntries(payload: unknown): payload is DraftPoolSnapshotPayload {
  const entries = payload && typeof payload === 'object'
    ? (payload as DraftPoolSnapshotPayload).entries
    : null
  return Array.isArray(entries) && entries.length > 0
}

function withWarmSnapshotMeta(
  payload: unknown,
  meta: {
    source: 'db-cache' | 'memory-cache'
    entryCount: number
    cacheKey: string
    cachedAt: string | null
  },
): DraftPoolSnapshotPayload {
  const base = payload && typeof payload === 'object' ? { ...(payload as DraftPoolSnapshotPayload) } : {}
  const currentMeta = base.meta && typeof base.meta === 'object' ? base.meta : {}
  return {
    ...base,
    meta: {
      ...currentMeta,
      source: meta.source,
      entryCount: meta.entryCount,
      elapsedMs: 0,
      cacheKey: meta.cacheKey,
      cachedAt: meta.cachedAt,
    },
  }
}

export async function getWarmDraftPoolSnapshotFast(
  leagueId: string,
  options?: {
    effectiveLeagueTemplate?: EffectiveLeagueTemplate
    /** Serve an expired row (see `DRAFT_POOL_MAX_STALE_MS`) and rebuild in the background instead of reporting cold. */
    allowStale?: boolean
  },
): Promise<WarmDraftPoolSnapshotFastResult> {
  const model = getDraftPoolCacheModel()
  if (!model) {
    return { warm: false, source: 'missing', entryCount: 0, syncedAt: null, cacheKey: null }
  }

  try {
    const cacheContext = await resolveDraftPoolCacheContext(leagueId, options)
    const cached = getApiCached(cacheContext.standardCacheKey)
    if (cached && hasDraftableEntries(cached.body)) {
      const syncedAt =
        cached.body &&
        typeof cached.body === 'object' &&
        typeof (cached.body as DraftPoolSnapshotPayload).meta?.cachedAt === 'string'
          ? ((cached.body as DraftPoolSnapshotPayload).meta?.cachedAt ?? null)
          : null
      const entryCount = inferEntryCountFromPayload(cached.body)
      return {
        warm: true,
        source: 'memory-cache',
        payload: withWarmSnapshotMeta(cached.body, {
          source: 'memory-cache',
          entryCount,
          cacheKey: cacheContext.standardCacheKey,
          cachedAt: syncedAt,
        }),
        entryCount,
        syncedAt,
        cacheKey: cacheContext.standardCacheKey,
      }
    }

    const now = new Date()
    const exactFresh = await model.findFirst({
      where: { cacheKey: cacheContext.standardCacheKey, expiresAt: { gt: now } },
      select: { payload: true, entryCount: true, syncedAt: true },
    })
    if (hasDraftableEntries(exactFresh?.payload)) {
      const syncedAt = exactFresh.syncedAt instanceof Date ? exactFresh.syncedAt.toISOString() : null
      const entryCount = Number(exactFresh.entryCount ?? inferEntryCountFromPayload(exactFresh.payload))
      return {
        warm: true,
        source: 'db-cache',
        payload: withWarmSnapshotMeta(exactFresh.payload, {
          source: 'db-cache',
          entryCount,
          cacheKey: cacheContext.standardCacheKey,
          cachedAt: syncedAt,
        }),
        entryCount,
        syncedAt,
        cacheKey: cacheContext.standardCacheKey,
      }
    }

    const fallbackFresh = await model.findFirst({
      where: {
        leagueId,
        sourceFingerprint: cacheContext.rosterFp,
        expiresAt: { gt: now },
      },
      orderBy: { syncedAt: 'desc' },
      select: { payload: true, entryCount: true, syncedAt: true, cacheKey: true },
    })
    if (hasDraftableEntries(fallbackFresh?.payload)) {
      const syncedAt = fallbackFresh.syncedAt instanceof Date ? fallbackFresh.syncedAt.toISOString() : null
      const effectiveCacheKey =
        typeof fallbackFresh.cacheKey === 'string' ? fallbackFresh.cacheKey : cacheContext.standardCacheKey
      const entryCount = Number(fallbackFresh.entryCount ?? inferEntryCountFromPayload(fallbackFresh.payload))
      return {
        warm: true,
        source: 'db-cache',
        payload: withWarmSnapshotMeta(fallbackFresh.payload, {
          source: 'db-cache',
          entryCount,
          cacheKey: effectiveCacheKey,
          cachedAt: syncedAt,
        }),
        entryCount,
        syncedAt,
        cacheKey: effectiveCacheKey,
      }
    }

    if (options?.allowStale) {
      const stale = await readStaleDraftPoolRow(leagueId, { cacheKey: cacheContext.standardCacheKey, rosterFp: cacheContext.rosterFp }, now)
      if (stale) {
        triggerDraftPoolPrewarmBackground(leagueId)
        return {
          warm: true,
          source: 'db-cache',
          stale: true,
          payload: withWarmSnapshotMeta(stale.payload, {
            source: 'db-cache',
            entryCount: stale.entryCount,
            cacheKey: stale.cacheKey,
            cachedAt: stale.syncedAt,
          }),
          entryCount: stale.entryCount,
          syncedAt: stale.syncedAt,
          cacheKey: stale.cacheKey,
        }
      }
    }

    return {
      warm: false,
      source: 'cold',
      entryCount: 0,
      syncedAt: null,
      cacheKey: cacheContext.standardCacheKey,
    }
  } catch (err) {
    console.warn('[draft-perf] warm snapshot fast-check error (non-fatal):', (err as Error)?.message)
    return { warm: false, source: 'missing', entryCount: 0, syncedAt: null, cacheKey: null }
  }
}

export async function getDraftPoolReadiness(
  leagueId: string,
  options?: { effectiveLeagueTemplate?: EffectiveLeagueTemplate },
): Promise<DraftPoolReadiness> {
  const snapshot = await getWarmDraftPoolSnapshotFast(leagueId, options)
  if (!snapshot.warm) {
    return {
      warm: false,
      ready: false,
      source: snapshot.source,
      entryCount: snapshot.entryCount,
      syncedAt: snapshot.syncedAt,
      cacheKey: snapshot.cacheKey,
      sourceFingerprint: null,
    }
  }
  return {
    warm: true,
    ready: true,
    source: snapshot.source,
    entryCount: snapshot.entryCount,
    syncedAt: snapshot.syncedAt,
    cacheKey: snapshot.cacheKey,
    sourceFingerprint: null,
  }
}

/**
 * Fast cache-only check: queries DB in <50 ms, never triggers a cold build.
 * Returns { warm: true } when a non-expired row exists for the league so the
 * resume/start path can proceed immediately without blocking on a pool build.
 */
export async function checkDraftPoolCacheFast(leagueId: string): Promise<DraftPoolReadiness> {
  const t = Date.now()
  const readiness = await getDraftPoolReadiness(leagueId)
  console.info('[draft-perf] pool fast-check', {
    leagueId,
    warm: readiness.warm,
    source: readiness.source,
    entryCount: readiness.entryCount,
    ms: Date.now() - t,
  })
  return readiness
}

/**
 * Fire-and-forget: triggers ensureDraftPoolReady in background so the caller
 * can return immediately. Logs duration when the build finishes.
 */
export function triggerDraftPoolPrewarmBackground(leagueId: string): void {
  const t = Date.now()
  ensureDraftPoolReady(leagueId)
    .then((result) => {
      console.info('[draft-perf] background prewarm done', {
        leagueId,
        ok: result.ok,
        source: result.ok ? result.source : undefined,
        ms: Date.now() - t,
      })
    })
    .catch((err) => {
      console.warn('[draft-perf] background prewarm failed', { leagueId, ms: Date.now() - t, err: (err as Error)?.message })
    })
}

/**
 * 🛑 ONE COLD BUILD PER LEAGUE PER PROCESS, SHARED BY EVERY CALLER.
 *
 * The cron, the draft-room open (`triggerDraftPoolPrewarmBackground`) and autopick all call this,
 * and its only race guard was a DB read — which sees nothing until a build FINISHES. Meanwhile a
 * cold build is 60-90s on a quiet container and was logged at `{ ms: 522060 }` on a loaded one,
 * and `draft-pool-prewarm` abandons its wait at 120s (`withTimeout` races; it does not cancel). So
 * an overrunning build stayed alive and the next caller — the next 30-minute tick, a second user,
 * autopick — started ANOTHER full build of the same league beside it. Measured on production
 * `sync_job_runs` 2026-10-11..17: `cron-draft-pool-prewarm` ran past 5 minutes 46 times, and 115 of
 * 587 stalls of normally sub-second crons began while it was running. Piling identical builds onto
 * one thread is how a slow container becomes a stalled one.
 *
 * Callers that arrive while a build is in flight now await THAT build. Per process only: with two
 * worker replicas, each can still run one — bounded, rather than one per caller per tick.
 */
const inFlightPoolBuilds = new Map<string, Promise<EnsureDraftPoolReadyResult>>()

export function ensureDraftPoolReady(leagueId: string): Promise<EnsureDraftPoolReadyResult> {
  const existing = inFlightPoolBuilds.get(leagueId)
  if (existing) return existing
  const build = ensureDraftPoolReadyOnce(leagueId).finally(() => {
    if (inFlightPoolBuilds.get(leagueId) === build) inFlightPoolBuilds.delete(leagueId)
  })
  inFlightPoolBuilds.set(leagueId, build)
  return build
}

/**
 * Waits for a pool build this process is already running for `leagueId`, if any, so a caller
 * that is about to build the same pool can read the row that build writes instead.
 *
 * ⚠ The draft-room page fires `triggerDraftPoolPrewarmBackground` and the room's first
 * `GET /draft/pool` arrives a moment later. The GET had its own in-flight map, so a brand-new
 * league ran two full builds of the same pool at once on one thread (part of the 30s+ first load
 * reported 2026-10-28). Capped at `maxWaitMs` so a stuck build cannot hang the request; on timeout
 * or failure the caller simply falls through to building it itself, as before.
 */
export async function waitForInFlightDraftPoolBuild(leagueId: string, maxWaitMs = 60_000): Promise<boolean> {
  const build = inFlightPoolBuilds.get(leagueId)
  if (!build) return false
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      build.catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, maxWaitMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
  return true
}

/** Test seam: how many league builds this process is running right now. */
export function inFlightDraftPoolBuildCount(): number {
  return inFlightPoolBuilds.size
}

async function ensureDraftPoolReadyOnce(leagueId: string): Promise<EnsureDraftPoolReadyResult> {
  const model = getDraftPoolCacheModel()

  const readiness = await getDraftPoolReadiness(leagueId)
  console.info('[draft-perf] ensureDraftPoolReady cache check', {
    leagueId,
    hit: readiness.warm,
    source: readiness.source,
    entryCount: readiness.entryCount,
  })
  if (readiness.warm) {
    return { ok: true, source: readiness.source === 'memory-cache' ? 'memory-cache' : 'db-cache' }
  }

  // Cold path: build the pool and write to DB cache
  try {
    let cacheContext: Awaited<ReturnType<typeof resolveDraftPoolCacheContext>>
    try {
      cacheContext = await resolveDraftPoolCacheContext(leagueId)
    } catch {
      return { ok: false, error: 'League not found — cannot warm draft pool.' }
    }
    const { effectiveLeagueTemplate, rosterFp, standardCacheKey: cacheKey } = cacheContext

    // Race guard: another request may have just built the cache
    if (model) {
      try {
        const exactFresh = await model.findFirst({
          where: { cacheKey, expiresAt: { gt: new Date() } },
          select: { payload: true },
        })
        if (hasDraftableEntries(exactFresh?.payload)) return { ok: true, source: 'db-cache' }
      } catch {
        // non-fatal
      }
    }

    const coldBuildStart = Date.now()
    const resolved = await getResolvedDraftPoolForLeague(leagueId, {
      limit: 300,
      poolType: null,
      effectiveLeagueTemplate,
    })
    console.info('[draft-perf] ensureDraftPoolReady cold build done', { leagueId, ms: Date.now() - coldBuildStart })

    if (!resolved.entries.length) {
      if (resolved.strictRookieBoard) {
        return {
          ok: false,
          error: ROOKIE_BOARD_EMPTY_MESSAGE,
        }
      }
      return { ok: false, error: 'Draft pool is empty. Check the player feed and try again.' }
    }

    if (model) {
      // Same slim entries the route writes and serves (stripPoolEntryFallbacks.ts).
      const storedEntries = stripPoolEntriesFallbacks(resolved.entries)
      const expiresAt = new Date(Date.now() + Math.max(1, dbFirstMode.draftPoolCacheTtlSeconds) * 1000)
      await model.upsert({
        where: { cacheKey },
        create: {
          leagueId,
          cacheKey,
          sport: resolved.sport,
          poolType: resolved.poolType ?? null,
          sourceFingerprint: rosterFp,
          entryCount: Number(resolved.count ?? resolved.entries.length),
          payload: {
            entries: storedEntries,
            sport: resolved.sport,
            count: resolved.count,
            rosterConfigurationIncomplete: resolved.rosterConfigurationIncomplete,
            poolType: resolved.poolType,
            devyConfig: resolved.devyConfig,
            c2cConfig: resolved.c2cConfig,
            isIdp: resolved.isIdp,
            rookieFilterState: resolved.rookieFilterState,
            provenNonRookies: resolved.provenNonRookies,
            strictRookieBoard: resolved.strictRookieBoard,
          } as unknown as object,
          expiresAt,
        },
        update: {
          sport: resolved.sport,
          poolType: resolved.poolType ?? null,
          sourceFingerprint: rosterFp,
          entryCount: Number(resolved.count ?? resolved.entries.length),
          payload: {
            entries: storedEntries,
            sport: resolved.sport,
            count: resolved.count,
            rosterConfigurationIncomplete: resolved.rosterConfigurationIncomplete,
            poolType: resolved.poolType,
            devyConfig: resolved.devyConfig,
            c2cConfig: resolved.c2cConfig,
            isIdp: resolved.isIdp,
            rookieFilterState: resolved.rookieFilterState,
            provenNonRookies: resolved.provenNonRookies,
            strictRookieBoard: resolved.strictRookieBoard,
          } as unknown as object,
          syncedAt: new Date(),
          expiresAt,
        },
      })
    }

    return { ok: true, source: 'rebuilt' }
  } catch (err) {
    return {
      ok: false,
      error: `Failed to warm draft pool: ${(err as Error)?.message ?? 'unknown error'}`,
    }
  }
}
