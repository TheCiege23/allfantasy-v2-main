import {
  compactSoccerYouthPage,
  parseSoccerYouthSnapshot,
  SOCCER_YOUTH_CACHE_KEY,
  SOCCER_YOUTH_LEAGUE_ID,
  SOCCER_YOUTH_SEASON,
  type SoccerYouthRow,
  type SoccerYouthSnapshot,
} from './soccerYouthProspects'
import type { ApiFootballPlayersPage } from '@/lib/soccer/apiFootballYouthFetch'

/**
 * The scheduled writer for the soccer youth prospect pool (`soccerYouthProspects.ts` has the rule). Runs on the
 * `/api/cron/import-players?intel=1` tick, every 6 hours. Scheduled ingestion only — the one place a provider call
 * is made on behalf of this pool — and its only provider access is `lib/soccer/apiFootballYouthFetch.ts`.
 *
 * 🛑 THE KEY IS SHARED AND SMALL. API-Football's Free plan allows 100 requests a day, and the World Cup sync uses
 * the same key (`lib/world-cup/*` read the same env names). So a tick reads at most MAX_PAGES_PER_RUN pages and
 * stops as soon as the provider reports fewer than QUOTA_FLOOR requests left today. Premier League 2 2024 is 70
 * pages (measured in the capture), so the pool fills over about three days and then costs nothing.
 *
 * RESUMABLE. Every page is merged into the stored snapshot as it arrives (by player id), with `pagesDone`, so a
 * tick that stops early continues from the next page. A finished season is a finished season: once `complete`,
 * nothing is asked again until the row expires (~13 months) or the season constant changes (it is in the key).
 *
 * FAILURES. A refusal (`errors` populated — plan, quota, no key), a non-200 or a network error stops the tick
 * and records `lastError` plus `lastAttemptAt`; the next tick within FAILURE_BACKOFF_MS does nothing. A failure
 * never marks the pool complete and never deletes rows already stored. Nothing here logs a URL, a key or the
 * provider's error text.
 */
export const SOCCER_YOUTH_MAX_PAGES_PER_RUN = 6
export const SOCCER_YOUTH_QUOTA_FLOOR = 40
const FAILURE_BACKOFF_MS = 12 * 3_600_000
const SNAPSHOT_TTL_MS = 400 * 86_400_000

type StoredSnapshot = SoccerYouthSnapshot & { lastAttemptAt?: string | null; lastError?: string | null }

export type SoccerYouthIngestDeps = {
  read(): Promise<unknown>
  write(snapshot: StoredSnapshot, expiresAt: Date): Promise<void>
  fetchPage(args: { league: number; season: number; page: number }): Promise<ApiFootballPlayersPage>
  now?: () => Date
}

export type SoccerYouthIngestResult =
  | { skipped: 'complete' | 'retry backoff'; rows: number; pagesDone: number }
  | { pagesRead: number; rows: number; pagesDone: number; totalPages: number | null; complete: boolean; stopped: 'complete' | 'page cap' | 'quota floor' | 'deadline' | 'error'; error: string | null }

function mergeRows(existing: readonly SoccerYouthRow[], incoming: readonly SoccerYouthRow[]): SoccerYouthRow[] {
  const byId = new Map<string, SoccerYouthRow>()
  for (const r of existing) byId.set(r[0], r)
  for (const r of incoming) byId.set(r[0], r)
  return [...byId.values()]
}

export async function ingestSoccerYouthProspects(
  deps: SoccerYouthIngestDeps,
  opts: { deadlineAt?: number; maxPages?: number } = {},
): Promise<SoccerYouthIngestResult> {
  const now = deps.now ?? (() => new Date())
  const raw = await deps.read()
  const parsed = parseSoccerYouthSnapshot(raw)
  const prev = (raw && typeof raw === 'object' ? (raw as Partial<StoredSnapshot>) : {}) as Partial<StoredSnapshot>
  const fresh = !parsed || parsed.league !== SOCCER_YOUTH_LEAGUE_ID || parsed.season !== SOCCER_YOUTH_SEASON
  const base: StoredSnapshot = fresh
    ? { league: SOCCER_YOUTH_LEAGUE_ID, season: SOCCER_YOUTH_SEASON, at: '', pagesDone: 0, totalPages: null, complete: false, rows: [] }
    : { ...parsed!, lastAttemptAt: prev.lastAttemptAt ?? null, lastError: prev.lastError ?? null }

  if (base.complete) return { skipped: 'complete', rows: base.rows.length, pagesDone: base.pagesDone }
  const lastAttempt = base.lastError && base.lastAttemptAt ? Date.parse(base.lastAttemptAt) : NaN
  if (Number.isFinite(lastAttempt) && now().getTime() - lastAttempt < FAILURE_BACKOFF_MS) {
    return { skipped: 'retry backoff', rows: base.rows.length, pagesDone: base.pagesDone }
  }

  const maxPages = Math.max(0, Math.floor(opts.maxPages ?? SOCCER_YOUTH_MAX_PAGES_PER_RUN))
  let snapshot: StoredSnapshot = { ...base, lastError: null }
  let pagesRead = 0
  let stopped: Extract<SoccerYouthIngestResult, { pagesRead: number }>['stopped'] = 'page cap'
  let error: string | null = null

  while (pagesRead < maxPages) {
    if (opts.deadlineAt != null && Date.now() >= opts.deadlineAt) { stopped = 'deadline'; break }
    const page = snapshot.pagesDone + 1
    const res = await deps.fetchPage({ league: SOCCER_YOUTH_LEAGUE_ID, season: SOCCER_YOUTH_SEASON, page })
    pagesRead++
    if (res.status !== 200 || res.errorKeys.length > 0 || !res.paging) {
      error = res.errorKeys.length ? `provider refused: ${res.errorKeys.join(',')}` : `http ${res.status || 'failed'}`
      stopped = 'error'
      break
    }
    snapshot = {
      ...snapshot,
      rows: mergeRows(snapshot.rows, compactSoccerYouthPage(res.response)),
      pagesDone: page,
      totalPages: res.paging.total,
      complete: page >= res.paging.total,
      at: now().toISOString(),
    }
    if (snapshot.complete) { stopped = 'complete'; break }
    if (res.remainingToday != null && res.remainingToday < SOCCER_YOUTH_QUOTA_FLOOR) { stopped = 'quota floor'; break }
  }

  snapshot = { ...snapshot, lastAttemptAt: now().toISOString(), lastError: error }
  if (pagesRead > 0) await deps.write(snapshot, new Date(now().getTime() + SNAPSHOT_TTL_MS))
  return { pagesRead, rows: snapshot.rows.length, pagesDone: snapshot.pagesDone, totalPages: snapshot.totalPages, complete: snapshot.complete, stopped, error }
}

/** Production wiring: the stored row in `sportsDataCache`, and the adapter. */
export async function ingestSoccerYouthProspectsFromProvider(opts: { deadlineAt?: number } = {}): Promise<SoccerYouthIngestResult> {
  const [{ prisma }, { toPrismaJsonInput }, { fetchApiFootballPlayersPage }] = await Promise.all([
    import('@/lib/prisma'),
    import('@/lib/prisma-json'),
    import('@/lib/soccer/apiFootballYouthFetch'),
  ])
  return ingestSoccerYouthProspects(
    {
      read: async () => (await prisma.sportsDataCache.findUnique({ where: { cacheKey: SOCCER_YOUTH_CACHE_KEY }, select: { data: true } }))?.data ?? null,
      write: async (snapshot, expiresAt) => {
        const data = toPrismaJsonInput(snapshot)
        await prisma.sportsDataCache.upsert({
          where: { cacheKey: SOCCER_YOUTH_CACHE_KEY },
          create: { cacheKey: SOCCER_YOUTH_CACHE_KEY, data, expiresAt },
          update: { data, expiresAt },
        })
      },
      fetchPage: (args) => fetchApiFootballPlayersPage(args),
    },
    opts,
  )
}
