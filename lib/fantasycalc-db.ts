import { prisma } from '@/lib/prisma'
import type { FantasyCalcPlayer, FantasyCalcPlayerIdentity, FantasyCalcSettings, PlayerValueLookup } from '@/lib/fantasycalc'
import { buildPlayerValuesForNames } from '@/lib/fantasycalc'
import { fetchFantasyCalcValues } from '@/lib/fantasycalc-fetch'
import {
  buildFantasyCalcCacheKey,
  packProfileCapture,
  profileCaptureDay,
  profileCaptureKey,
  PROFILE_CAPTURE_EXPIRES_AT,
  PROFILE_CAPTURE_PREFIX,
} from '@/lib/fantasycalc-profile-capture'
import { FANTASYCALC_MIN_REFRESH_MS } from '@/lib/fantasycalc-refresh-rule'
import { toPrismaJsonInput } from '@/lib/prisma-json'

const KEY_PREFIX = 'fantasycalc:values:'

type CachedFantasyCalcPayload = {
  players: FantasyCalcPlayer[]
  settings: FantasyCalcSettings
  syncedAt: string
}

// The key format lives with the profile capture, which needs it without importing this module.
export { buildFantasyCalcCacheKey }

function parseCachedPayload(data: unknown): CachedFantasyCalcPayload | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const payload = data as Partial<CachedFantasyCalcPayload>
  if (!Array.isArray(payload.players)) return null
  if (!payload.settings || typeof payload.settings !== 'object') return null
  if (typeof payload.syncedAt !== 'string') return null
  return payload as CachedFantasyCalcPayload
}

/**
 * Every player identity held in ANY cached FantasyCalc profile — one Postgres read, never a fetch.
 *
 * FantasyCalc hands us each player's id on several platforms at once (`sleeperId`, `mflId`,
 * `fleaflickerId`, `espnId`). That makes the cache the cheapest honest bridge from those platforms'
 * roster ids to Sleeper ids (`lib/player-identity/fantasyCalcIdentityBridge.ts`). A stale row is as
 * good as a fresh one for this: a player's ids do not change when his value does.
 */
export async function readCachedFantasyCalcIdentities(): Promise<FantasyCalcPlayerIdentity[]> {
  const rows = await prisma.sportsDataCache.findMany({
    where: { cacheKey: { startsWith: KEY_PREFIX } },
    select: { data: true },
  })
  const out: FantasyCalcPlayerIdentity[] = []
  for (const row of rows) {
    const payload = parseCachedPayload(row.data)
    if (!payload) continue
    for (const v of payload.players) if (v?.player) out.push(v.player)
  }
  return out
}

export async function writeFantasyCalcValuesToDb(
  settings: FantasyCalcSettings,
  players: FantasyCalcPlayer[],
  options?: { ttlMs?: number; syncedAt?: Date }
): Promise<{ cacheKey: string; expiresAt: Date; count: number }> {
  const now = new Date()
  const ttlMs = options?.ttlMs ?? 1000 * 60 * 60 * 6
  const syncedAt = options?.syncedAt ?? now
  const expiresAt = new Date(now.getTime() + ttlMs)
  const cacheKey = buildFantasyCalcCacheKey(settings)

  const payload: CachedFantasyCalcPayload = {
    players,
    settings,
    syncedAt: syncedAt.toISOString(),
  }

  await prisma.sportsDataCache.upsert({
    where: { cacheKey },
    update: {
      data: toPrismaJsonInput(payload),
      expiresAt,
      createdAt: syncedAt,
    },
    create: {
      cacheKey,
      data: toPrismaJsonInput(payload),
      expiresAt,
      createdAt: syncedAt,
    },
  })

  return {
    cacheKey,
    expiresAt,
    count: players.length,
  }
}

/**
 * Every settings profile this deployment has actually been asked for, newest sync first.
 *
 * 🛑 THE WARM LIST IS DERIVED FROM DEMAND, NOT HARDCODED. `scripts/sync-fantasycalc-valuations.ts`
 * warms three fixed profiles; production holds **22** (measured 2026-09-06), spanning teams
 * 8/10/12/14/16/32 and ppr 0.5/1 — so a fixed list covers ~14% and every other league shape still
 * pays a live fetch. The analyze path requests `{ isDynasty: true, numQbs, numTeams: leagueSize,
 * ppr: pprNfl }`, i.e. two of the four fields vary per league; no fixed list can keep up with that.
 *
 * ⚠ THE SETTINGS COME FROM THE ROW, NOT FROM PARSING THE KEY. `CachedFantasyCalcPayload` already
 * stores `settings`, so there is no need for an inverse of `buildFantasyCalcCacheKey` — and
 * therefore no second implementation of the key format to drift out of sync with the first. If you
 * are tempted to parse `cacheKey`, read the payload instead.
 */
export async function listCachedFantasyCalcProfiles(
  options?: { limit?: number }
): Promise<Array<{ cacheKey: string; settings: FantasyCalcSettings; syncedAt: string }>> {
  const rows = await prisma.sportsDataCache.findMany({
    where: { cacheKey: { startsWith: KEY_PREFIX } },
    orderBy: { createdAt: 'desc' },
    take: options?.limit ?? 60,
    select: { cacheKey: true, data: true },
  })

  const out: Array<{ cacheKey: string; settings: FantasyCalcSettings; syncedAt: string }> = []
  for (const row of rows) {
    const payload = parseCachedPayload(row.data)
    // A row whose payload will not parse is skipped rather than guessed at: warming a profile we
    // cannot describe would write under a key derived from invented settings.
    if (!payload) continue
    out.push({ cacheKey: row.cacheKey, settings: payload.settings, syncedAt: payload.syncedAt })
  }
  return out
}

/**
 * Store today's board for one profile — ONCE per profile per UTC day, never overwritten. The first
 * successful warm of the day is the capture, with its real time recorded (`capturedAt`); every later
 * warm that day is a no-op here. See `lib/fantasycalc-profile-capture.ts` for the key and payload,
 * and `lib/decision-os/trade/datedMarket.ts` for the reader (a completed trade graded more than a day
 * after it happened is priced on its league's own profile from the trade date).
 *
 * `createMany` + `skipDuplicates` is `INSERT … ON CONFLICT DO NOTHING`: two overlapping warms cannot
 * both write, and neither can replace the other's row. Ingestion only — the warm cron is its caller.
 *
 * Resolves `true` when this call wrote the day's capture, `false` when one already existed.
 */
export async function captureFantasyCalcProfileDaily(
  settings: FantasyCalcSettings,
  players: FantasyCalcPlayer[],
  capturedAt: Date,
): Promise<boolean> {
  // An empty board is a vendor hiccup, not a market: it must not take the day's only slot.
  if (players.length === 0) return false
  const payload = packProfileCapture(settings, players, capturedAt)
  const written = await prisma.sportsDataCache.createMany({
    data: [{
      cacheKey: profileCaptureKey(settings, profileCaptureDay(capturedAt)),
      data: toPrismaJsonInput(payload),
      expiresAt: PROFILE_CAPTURE_EXPIRES_AT,
      createdAt: capturedAt,
    }],
    skipDuplicates: true,
  })
  return written.count > 0
}

/** When this profile's saved board was last read from FantasyCalc (`createdAt` is written as `syncedAt`). */
async function savedAtMs(cacheKey: string): Promise<number | null> {
  const row = await prisma.sportsDataCache.findUnique({ where: { cacheKey }, select: { createdAt: true } })
  const ms = row?.createdAt?.getTime()
  return ms != null && Number.isFinite(ms) ? ms : null
}

export type FantasyCalcWarmResult = {
  attempted: number
  refreshed: number
  failed: number
  skippedFresh: number
  timedOut: boolean
  /** Profiles whose daily capture this run wrote (the first successful warm of the UTC day). */
  captured: number
  /** Capture writes that FAILED — the warm itself still succeeded. */
  captureFailed: number
  profiles: Array<{ cacheKey: string; ok: boolean; count?: number; error?: string; captured?: boolean; captureError?: string }>
}

/**
 * Refresh every demanded profile so a request never pays the vendor fetch itself.
 *
 * ⚠ ONE VENDOR CALL PER PROFILE, SEQUENTIAL, UNDER A DEADLINE. Sequential because 22 parallel
 * fetches at an unauthenticated public endpoint is the shape that gets an IP throttled, and the
 * whole point is that nobody is waiting on this. The deadline is checked BEFORE each fetch so a
 * slow vendor truncates the run instead of overrunning the cron budget; `timedOut` reports it
 * rather than letting a partial run look complete.
 *
 * 🛑 `minAgeMs` IS THE VENDOR'S LIMIT (`FANTASYCALC_MIN_REFRESH_MS`, three hours), and only a test
 * passes another value. The job still runs hourly, because each profile has its own clock: one that
 * was read at 01:00 is due at 04:00 whatever the others are doing. So most runs refresh few profiles
 * or none, and that is correct. The age is read again right before each fetch — a long run, a retried
 * run on the other worker copy, or a person's read-through may have refreshed the profile since the
 * list was read.
 */
export async function warmFantasyCalcCache(options?: {
  limit?: number
  ttlMs?: number
  deadlineMs?: number
  minAgeMs?: number
}): Promise<FantasyCalcWarmResult> {
  const startedAt = Date.now()
  const deadlineMs = options?.deadlineMs ?? 120_000
  const minAgeMs = options?.minAgeMs ?? FANTASYCALC_MIN_REFRESH_MS
  const profiles = await listCachedFantasyCalcProfiles({ limit: options?.limit })

  const result: FantasyCalcWarmResult = {
    attempted: 0, refreshed: 0, failed: 0, skippedFresh: 0, timedOut: false, captured: 0, captureFailed: 0, profiles: [],
  }

  for (const profile of profiles) {
    const syncedMs = Date.parse(profile.syncedAt)
    if (Number.isFinite(syncedMs) && Date.now() - syncedMs < minAgeMs) {
      result.skippedFresh += 1
      continue
    }
    if (Date.now() - startedAt > deadlineMs) {
      result.timedOut = true
      break
    }
    const savedAt = await savedAtMs(profile.cacheKey)
    if (savedAt != null && Date.now() - savedAt < minAgeMs) {
      result.skippedFresh += 1
      continue
    }
    result.attempted += 1
    try {
      const players = await fetchFantasyCalcValues(profile.settings)
      const syncedAt = new Date()
      const written = await writeFantasyCalcValuesToDb(profile.settings, players, {
        ttlMs: options?.ttlMs,
        syncedAt,
      })
      result.refreshed += 1
      const entry: FantasyCalcWarmResult['profiles'][number] = { cacheKey: written.cacheKey, ok: true, count: written.count }
      // After the warm landed, and contained: a failed capture must not mark a good warm as failed.
      try {
        entry.captured = await captureFantasyCalcProfileDaily(profile.settings, players, syncedAt)
        if (entry.captured) result.captured += 1
      } catch (error) {
        result.captureFailed += 1
        entry.captureError = error instanceof Error ? error.message : 'unknown error'
      }
      result.profiles.push(entry)
    } catch (error) {
      // One vendor failure must not abandon the remaining profiles.
      result.failed += 1
      result.profiles.push({
        cacheKey: profile.cacheKey,
        ok: false,
        error: error instanceof Error ? error.message : 'unknown error',
      })
    }
  }

  return result
}

export type FantasyCalcCaptureCatchUpResult = {
  /** The UTC day caught up. */
  day: string
  /** Live profiles in the table (every one, no warm limit). */
  profiles: number
  /** Already had today's capture — untouched. */
  alreadyCaptured: number
  /** Captured from the cached row, synced today — no vendor call. */
  capturedFromCache: number
  /** Fetched (cached row older than today, or empty), then captured. */
  fetched: number
  /** Still uncaptured: the per-run fetch cap or the deadline was reached, or its board is under three hours old. The next run continues. */
  deferred: number
  /** A row whose payload will not parse, or whose settings do not build its own key — never guessed at. */
  skippedUnreadable: number
  fetchFailed: number
  captureFailed: number
  errors: string[]
}

/** Per-run vendor-call cap for the catch-up. Steady state needs ~0–13 a day; this bounds a bad day. */
export const CAPTURE_CATCH_UP_MAX_FETCHES = 20

/**
 * THE DAILY CATCH-UP: every cached profile gets today's capture, not only the ones the warm reached.
 *
 * The warm reads at most `limit` (60) profiles, newest sync first; production holds 73 (measured
 * 2026-10-04), and the extras are kept fresh by the on-demand read-through (`getFantasyCalcChartDbFirst`),
 * which writes no capture. Owner's ruling (2026-10-04): those get the DAILY COPY only — not an hourly
 * warm. So, after the warm, for each live profile with no capture for today's UTC day:
 *
 *   - its cached row was synced TODAY and is non-empty → capture FROM THAT ROW, `capturedAt` = its real
 *     `syncedAt`. No vendor call, and the capture-time rule still holds: the capture says when the board
 *     was really read.
 *   - synced before midnight but under three hours ago → wait. FantasyCalc allows one refresh per profile
 *     every three hours, so a later run captures it, by about 03:00 UTC.
 *   - otherwise → ONE fetch for that profile (the same fetch + write the warm does), then capture.
 *     At most `maxFetches` per run, and never past the deadline; the rest wait for the next hourly run.
 *
 * Idempotent per day by capture existence: once every profile has today's capture, a run is two
 * key-only reads. ⚠ Which profiles are missing is decided by KEYS — a capture key is the values key plus
 * the day — so the boards themselves are read only for the profiles that need one.
 */
export async function catchUpFantasyCalcProfileCaptures(options?: {
  now?: Date
  maxFetches?: number
  deadlineMs?: number
}): Promise<FantasyCalcCaptureCatchUpResult> {
  const startedAt = Date.now()
  const now = options?.now ?? new Date()
  const day = profileCaptureDay(now)
  const maxFetches = options?.maxFetches ?? CAPTURE_CATCH_UP_MAX_FETCHES
  const deadlineMs = options?.deadlineMs ?? 60_000
  const result: FantasyCalcCaptureCatchUpResult = {
    day, profiles: 0, alreadyCaptured: 0, capturedFromCache: 0, fetched: 0, deferred: 0,
    skippedUnreadable: 0, fetchFailed: 0, captureFailed: 0, errors: [],
  }

  const [valueKeys, capturedRows] = await Promise.all([
    prisma.sportsDataCache.findMany({ where: { cacheKey: { startsWith: KEY_PREFIX } }, select: { cacheKey: true } }),
    prisma.sportsDataCache.findMany({
      where: { cacheKey: { startsWith: PROFILE_CAPTURE_PREFIX, endsWith: `:${day}` } },
      select: { cacheKey: true },
    }),
  ])
  result.profiles = valueKeys.length
  const captured = new Set(capturedRows.map((r) => r.cacheKey))
  const missing = valueKeys.map((r) => r.cacheKey).filter((k) => !captured.has(`${PROFILE_CAPTURE_PREFIX}${k}:${day}`))
  result.alreadyCaptured = valueKeys.length - missing.length
  if (missing.length === 0) return result

  const rows = await prisma.sportsDataCache.findMany({
    where: { cacheKey: { in: missing } },
    select: { cacheKey: true, data: true },
  })
  for (const row of rows) {
    const payload = parseCachedPayload(row.data)
    // The settings come from the payload (see `listCachedFantasyCalcProfiles`), and must build this
    // row's own key — otherwise the capture would land under another profile's name.
    if (!payload || buildFantasyCalcCacheKey(payload.settings) !== row.cacheKey) {
      result.skippedUnreadable += 1
      continue
    }
    const syncedMs = Date.parse(payload.syncedAt)
    const syncedToday = Number.isFinite(syncedMs) && profileCaptureDay(new Date(syncedMs)) === day && syncedMs <= now.getTime()
    if (syncedToday && payload.players.length > 0) {
      try {
        if (await captureFantasyCalcProfileDaily(payload.settings, payload.players, new Date(syncedMs))) result.capturedFromCache += 1
        else result.alreadyCaptured += 1 // a concurrent run got there first
      } catch (error) {
        result.captureFailed += 1
        result.errors.push(`${row.cacheKey} (daily capture): ${error instanceof Error ? error.message : 'unknown error'}`)
      }
      continue
    }
    // An empty board is not a copy worth waiting on; a real one inside the vendor's limit is.
    const insideLimit = payload.players.length > 0 && Number.isFinite(syncedMs) && now.getTime() - syncedMs < FANTASYCALC_MIN_REFRESH_MS
    if (insideLimit || result.fetched + result.fetchFailed >= maxFetches || Date.now() - startedAt > deadlineMs) {
      result.deferred += 1
      continue
    }
    let players: FantasyCalcPlayer[]
    const fetchedAt = new Date()
    try {
      players = await fetchFantasyCalcValues(payload.settings)
      await writeFantasyCalcValuesToDb(payload.settings, players, { syncedAt: fetchedAt })
      result.fetched += 1
    } catch (error) {
      result.fetchFailed += 1
      result.errors.push(`${row.cacheKey}: ${error instanceof Error ? error.message : 'unknown error'}`)
      continue
    }
    try {
      await captureFantasyCalcProfileDaily(payload.settings, players, fetchedAt)
    } catch (error) {
      result.captureFailed += 1
      result.errors.push(`${row.cacheKey} (daily capture): ${error instanceof Error ? error.message : 'unknown error'}`)
    }
  }
  return result
}

export async function readFantasyCalcValuesFromDb(
  settings: FantasyCalcSettings,
  options?: { allowStale?: boolean }
): Promise<{
  players: FantasyCalcPlayer[]
  stale: boolean
  syncedAt: string | null
  expiresAt: string | null
}> {
  const allowStale = options?.allowStale ?? true
  const cacheKey = buildFantasyCalcCacheKey(settings)
  const row = await prisma.sportsDataCache.findUnique({ where: { cacheKey } })

  if (!row) {
    return { players: [], stale: false, syncedAt: null, expiresAt: null }
  }

  const parsed = parseCachedPayload(row.data)
  if (!parsed) {
    return { players: [], stale: false, syncedAt: null, expiresAt: row.expiresAt.toISOString() }
  }

  const stale = row.expiresAt.getTime() <= Date.now()
  if (stale && !allowStale) {
    return {
      players: [],
      stale: true,
      syncedAt: parsed.syncedAt,
      expiresAt: row.expiresAt.toISOString(),
    }
  }

  return {
    players: parsed.players,
    stale,
    syncedAt: parsed.syncedAt,
    expiresAt: row.expiresAt.toISOString(),
  }
}

/**
 * Server-only path: read FantasyCalc valuations from `sportsDataCache` when fresh or tolerably stale;
 * otherwise fetch from FantasyCalc API once, persist, then return. Use this instead of calling
 * `fetchFantasyCalcValues` directly from API routes so calculations are DB-backed.
 */
export async function getFantasyCalcValuesDbFirst(
  settings: FantasyCalcSettings,
  options?: { maxStaleMs?: number }
): Promise<FantasyCalcPlayer[]> {
  return (await getFantasyCalcChartDbFirst(settings, options)).players
}

/**
 * `getFantasyCalcValuesDbFirst`, plus WHEN the chart was synced from FantasyCalc — so a trade grade
 * can record the age of every market value it was taken on (2026-09-28).
 *
 * 🛑 `maxStaleMs` IS AN AGE LIMIT, AND UNTIL 2026-09-28 IT WAS NOT ONE. The old test was
 * `!stale || age <= maxStale`, and a row is only `stale` once past its 6 h expiry — so any unexpired
 * row was served whatever its age, and the trade chart's 2 h limit never applied: the real bound was
 * 6 h (trade price coverage audit). Now a row older than the limit IS refetched.
 *
 * 🛑 AND IT CANNOT BE SET BELOW THREE HOURS. FantasyCalc allows one refresh per set of query parameters
 * every three hours, so a smaller number is raised to that here, for every caller at once
 * (`lib/fantasycalc-refresh-rule.ts`). Trade screens pass `FANTASYCALC_CHART_MAX_AGE_MS`.
 *
 * ⚠ AN OUTAGE STILL SERVES THE RECENT CHART. If that live fetch fails, a row still inside its own
 * expiry is returned with its TRUE sync time (every grade line now records it) rather than failing
 * a request the old code would have answered. Only a row past its expiry, or none, rethrows.
 */
export async function getFantasyCalcChartDbFirst(
  settings: FantasyCalcSettings,
  options?: { maxStaleMs?: number }
): Promise<{ players: FantasyCalcPlayer[]; syncedAt: string | null }> {
  const fromDb = await readFantasyCalcValuesFromDb(settings, { allowStale: true })
  const maxStale = Math.max(options?.maxStaleMs ?? 1000 * 60 * 60 * 6, FANTASYCALC_MIN_REFRESH_MS)
  const cached = fromDb.players.length > 0 ? { players: fromDb.players, syncedAt: fromDb.syncedAt } : null
  // No sync time means an unknown age, which is not "fresh enough".
  const ageMs = fromDb.syncedAt ? Date.now() - new Date(fromDb.syncedAt).getTime() : Infinity

  if (cached && ageMs <= maxStale) return cached

  let fresh: FantasyCalcPlayer[]
  try {
    fresh = await fetchFantasyCalcValues(settings)
  } catch (error) {
    // Only the VENDOR call falls back; a failed write below behaves exactly as it always has.
    if (cached && !fromDb.stale) return cached
    throw error
  }
  const syncedAt = new Date()
  await writeFantasyCalcValuesToDb(settings, fresh, { syncedAt })
  return { players: fresh, syncedAt: syncedAt.toISOString() }
}

/**
 * DB-first equivalent of `getPlayerValuesForNames`.
 *
 * Same shape, same empty-map-on-failure contract, but the values come through
 * `getFantasyCalcValuesDbFirst` instead of a live vendor call on the request
 * path. The name lookup itself is the adapter's own pure helper, so the two
 * paths cannot drift in how they shape a `PlayerValueLookup`.
 */
export async function getPlayerValuesForNamesDbFirst(
  names: string[],
  settings: FantasyCalcSettings = { isDynasty: true, numQbs: 2, numTeams: 12, ppr: 1 },
  options?: { maxStaleMs?: number }
): Promise<Map<string, PlayerValueLookup>> {
  try {
    const players = await getFantasyCalcValuesDbFirst(settings, options)
    return buildPlayerValuesForNames(players, names)
  } catch (error) {
    console.error('[fantasycalc-db] getPlayerValuesForNamesDbFirst failed:', error)
    return new Map<string, PlayerValueLookup>()
  }
}

/**
 * Age of the DB-backed valuation snapshot, or null when nothing is cached.
 *
 * The DB-first counterpart to `getValuationCacheAgeMs`, which reads the
 * adapter's in-process Map. Any surface that has moved to
 * `getFantasyCalcValuesDbFirst` MUST use this one instead: the in-process Map is
 * no longer populated on that path, so the old accessor silently answers null —
 * a freshness readout that reports "unknown" for data that is actually fresh.
 */
export async function getFantasyCalcCacheAgeMs(
  settings: FantasyCalcSettings
): Promise<number | null> {
  const { syncedAt } = await readFantasyCalcValuesFromDb(settings, { allowStale: true })
  if (!syncedAt) return null
  const ms = Date.now() - new Date(syncedAt).getTime()
  return Number.isFinite(ms) ? ms : null
}

export async function getFantasyCalcCacheHealth(): Promise<{
  totalKeys: number
  freshKeys: number
  latestSyncedAt: string | null
}> {
  const now = new Date()
  const [totalKeys, freshKeys, latest] = await Promise.all([
    prisma.sportsDataCache.count({ where: { cacheKey: { startsWith: KEY_PREFIX } } }),
    prisma.sportsDataCache.count({ where: { cacheKey: { startsWith: KEY_PREFIX }, expiresAt: { gt: now } } }),
    prisma.sportsDataCache.findFirst({
      where: { cacheKey: { startsWith: KEY_PREFIX } },
      orderBy: { createdAt: 'desc' },
      select: { data: true },
    }),
  ])

  const latestParsed = latest ? parseCachedPayload(latest.data) : null

  return {
    totalKeys,
    freshKeys,
    latestSyncedAt: latestParsed?.syncedAt ?? null,
  }
}
