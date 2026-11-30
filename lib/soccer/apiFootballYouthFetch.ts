/**
 * The ONE place the soccer youth prospect pool calls API-Football (`v3.football.api-sports.io`).
 *
 * Adapter only: one `/players` page per call, no caching and no storage. Its sole runtime importer is the
 * scheduled writer `lib/player-identity/ingestSoccerYouthProspects.ts`, reached from the
 * `/api/cron/import-players?intel=1` tick. That importer set is what earns this file its exact-path entry in
 * `scripts/check-db-first-api-boundary.mjs`; re-run the census (all four import forms) before adding a caller.
 *
 * The key goes in the `x-apisports-key` header, never the URL, and nothing here logs the URL, the key or the
 * provider's error text verbatim. Response shape: `contracts/api-sports/fixtures/football-players-premier-league-2-2024-p1.json`.
 */
const BASE_URL = 'https://v3.football.api-sports.io'
const TIMEOUT_MS = 20_000

export type ApiFootballPlayersPage = {
  /** HTTP status; 0 when the request never completed. */
  status: number
  response: unknown[]
  paging: { current: number; total: number } | null
  /** API-Football answers HTTP 200 with a populated `errors` object for plan and quota refusals. */
  errorKeys: string[]
  /** `x-ratelimit-requests-remaining` (requests left today on the key), or null when absent. */
  remainingToday: number | null
}

export function apiFootballKey(): string | null {
  const key = process.env.API_FOOTBALL_KEY || process.env.APISPORTS_FOOTBALL_KEY || process.env.API_SPORTS_KEY
  return key?.trim() || null
}

function errorKeysOf(errors: unknown): string[] {
  if (!errors) return []
  if (Array.isArray(errors)) return errors.length ? ['errors'] : []
  if (typeof errors === 'object') return Object.keys(errors as Record<string, unknown>)
  return ['errors']
}

export async function fetchApiFootballPlayersPage(
  args: { league: number; season: number; page: number },
  fetchImpl: typeof fetch = fetch,
): Promise<ApiFootballPlayersPage> {
  const key = apiFootballKey()
  if (!key) return { status: 0, response: [], paging: null, errorKeys: ['no_key'], remainingToday: null }
  const qs = new URLSearchParams({ league: String(args.league), season: String(args.season), page: String(args.page) })
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetchImpl(`${BASE_URL}/players?${qs}`, {
      headers: { 'x-apisports-key': key, accept: 'application/json' },
      signal: controller.signal,
      cache: 'no-store',
    })
    const remainingRaw = res.headers.get('x-ratelimit-requests-remaining')
    const remainingToday = remainingRaw != null && remainingRaw.trim() !== '' && Number.isFinite(Number(remainingRaw)) ? Number(remainingRaw) : null
    const body = (await res.json().catch(() => null)) as { response?: unknown; paging?: { current?: unknown; total?: unknown }; errors?: unknown } | null
    const paging =
      body?.paging && Number.isFinite(Number(body.paging.current)) && Number.isFinite(Number(body.paging.total))
        ? { current: Number(body.paging.current), total: Number(body.paging.total) }
        : null
    return {
      status: res.status,
      response: Array.isArray(body?.response) ? body!.response : [],
      paging,
      errorKeys: res.ok ? errorKeysOf(body?.errors) : ['http'],
      remainingToday,
    }
  } catch {
    return { status: 0, response: [], paging: null, errorKeys: ['network'], remainingToday: null }
  } finally {
    clearTimeout(timer)
  }
}
