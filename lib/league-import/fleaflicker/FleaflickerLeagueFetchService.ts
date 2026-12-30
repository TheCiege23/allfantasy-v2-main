import type {
  FleaflickerImportPayload,
  FleaflickerSport,
  FleaflickerStandingsResponse,
  FleaflickerRostersResponse,
  FleaflickerScoreboardResponse,
  FleaflickerScoreboardGame,
  FleaflickerRulesResponse,
  FleaflickerDraftBoardResponse,
  FleaflickerTransactionsResponse,
  FleaflickerRosterResponse,
} from '@/lib/league-import/fleaflicker/types'

import { nflImportSeason } from '@/lib/league-import/nflImportSeason'

const API_BASE = 'https://www.fleaflicker.com/api'

/** Lightweight, season-verified standings read for category and historical questions. */
export async function fetchFleaflickerStandings(sport: FleaflickerSport, leagueId: number,
  season: number): Promise<FleaflickerStandingsResponse> {
  const body = await fetchJson<FleaflickerStandingsResponse>(
    `${API_BASE}/FetchLeagueStandings?sport=${encodeURIComponent(sport)}&league_id=${leagueId}&season=${season}`)
  if (body.season !== season) throw new FleaflickerSeasonMismatchError(season, body.season ?? null)
  return body
}

export class FleaflickerImportLeagueNotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FleaflickerImportLeagueNotFoundError'
  }
}

/**
 * The provider was reachable-in-principle but did not answer — a rate limit, a 5xx, or a
 * network failure.
 *
 * 🛑 DISTINCT FROM "NOT FOUND", AND THE COLLECTOR ACTS ON THE DIFFERENCE. Every non-404
 * HTTP status used to be raised as `FleaflickerImportLeagueNotFoundError`, which the
 * pipeline maps to `LEAGUE_NOT_FOUND` — and the collector treats that as "the league is
 * gone: stop, skip, note it" rather than "retry later". So a Fleaflicker throttle or a
 * five-minute outage read as a deleted league. This mirrors `SleeperImportUnavailableError`,
 * which exists in this repo for exactly the same misdiagnosis.
 */
export class FleaflickerImportUnavailableError extends Error {
  readonly status: number | null

  constructor(message: string, status: number | null = null) {
    super(message)
    this.name = 'FleaflickerImportUnavailableError'
    this.status = status
  }
}

const SPORT_SET = new Set<string>(['NFL', 'MLB', 'NBA', 'NHL'])

/**
 * `sourceId` forms:
 * - `206154` — defaults to NFL, current calendar year as season
 * - `NFL:206154` — explicit sport + league id
 * - `NFL:206154:2024` — explicit season year
 */
export function parseFleaflickerSourceId(sourceId: string): {
  sport: FleaflickerSport
  leagueId: number
  season: number
} {
  const raw = sourceId.trim()
  const parts = raw.split(':').map((p) => p.trim()).filter(Boolean)
  let sport: FleaflickerSport = 'NFL'
  let leagueIdNum: number
  let season = nflImportSeason()

  if (parts.length >= 2 && SPORT_SET.has(parts[0]!.toUpperCase())) {
    sport = parts[0]!.toUpperCase() as FleaflickerSport
    if (sport !== 'NFL') season = new Date().getFullYear()
    leagueIdNum = Number(parts[1])
    if (parts[2]) season = Math.max(2000, Math.min(2100, Number(parts[2]) || season))
  } else {
    leagueIdNum = Number(raw.replace(/[^\d]/g, '') || raw)
  }

  if (!Number.isFinite(leagueIdNum) || leagueIdNum <= 0) {
    throw new FleaflickerImportLeagueNotFoundError('Invalid Fleaflicker league id.')
  }

  return { sport, leagueId: leagueIdNum, season }
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  })
  if (res.status === 404) {
    throw new FleaflickerImportLeagueNotFoundError('Fleaflicker league not found (404).')
  }
  if (!res.ok) {
    /*
     * ⚠ ONLY 404 MEANS THE LEAGUE IS NOT THERE. A 429 or 5xx is a transient provider
     * condition and must stay retryable; reporting it as "not found" retires a live league.
     */
    throw new FleaflickerImportUnavailableError(
      `Fleaflicker API error (${res.status}).`,
      res.status,
    )
  }
  return res.json() as Promise<T>
}

/**
 * Public JSON API — no user OAuth required.
 */
export async function fetchFleaflickerLeagueForImport(sourceId: string): Promise<FleaflickerImportPayload> {
  const { sport, leagueId, season: requestedSeason } = parseFleaflickerSourceId(sourceId)

  /*
   * The three SEASON-BOUND reads. Rules and transactions take no season (rules 400 on one — see
   * `common_query_params.season` in contracts/fleaflicker/ENDPOINTS.yaml), so they are fetched once
   * below and never re-run.
   */
  const fetchSeasonBound = (season: number) => {
    const standingsUrl = `${API_BASE}/FetchLeagueStandings?sport=${encodeURIComponent(sport)}&league_id=${leagueId}&season=${season}`
    const rostersUrl = `${API_BASE}/FetchLeagueRosters?sport=${encodeURIComponent(sport)}&league_id=${leagueId}&season=${season}`
    /*
     * Same request plus `external_id_type=SPORTRADAR`, which adds `proPlayer.externalIds` —
     * a Sportradar UUID per player that joins `Player.provider_ids.sportradar` by exact id
     * (693/761 = 91.1% measured in production; G-11 in contracts/fleaflicker).
     */
    const rostersWithIdsUrl = `${rostersUrl}&external_id_type=SPORTRADAR`

    return Promise.all([
      fetchJson<FleaflickerStandingsResponse>(standingsUrl),
      /*
       * 🛑 THE SPORTRADAR IDS ARE AN ENRICHMENT OF THE ROSTERS, SO THEY MUST NEVER COST THE
       * ROSTERS. If the parameter is ever rejected, fall back to the plain request before
       * falling back to no rosters at all. Without the middle step, a vendor change to one
       * optional parameter would import every league with zero players — and an empty
       * roster list looks like a league that has not drafted, not like a failure.
       */
      fetchJson<FleaflickerRostersResponse>(rostersWithIdsUrl)
        .catch(() => fetchJson<FleaflickerRostersResponse>(rostersUrl))
        .catch(() => ({ rosters: [] })),
      /*
       * ⚠ THE DRAFT BOARD FAILS SOFT TO `null`, AND `null` IS NOT THE SAME AS THE `{}`
       * THE ENDPOINT ITSELF RETURNS. `null` here means the call did not succeed; `{}`
       * means it succeeded and there is no board for this season. Collapsing them would
       * turn "we could not ask" into "this league never drafted", which is the more
       * confident and more wrong of the two.
       */
      fetchFleaflickerDraftBoard(sport, leagueId, season).catch(() => null),
    ])
  }

  /*
   * ⚠ RULES FAIL SOFT, LIKE ROSTERS AND UNLIKE STANDINGS. Standings carry the
   * league identity this import is built on; rosters and rules are enrichments.
   * An import that can name the league and its teams must not die because the
   * scoring endpoint had a bad minute.
   *
   * The season probe runs in the same batch so a league whose season checks out pays no extra
   * round trip in latency — only the clamped case re-runs the season-bound reads.
   */
  const [probe, firstRead, rules, transactions] = await Promise.all([
    resolveFleaflickerServedSeason(sport, leagueId, requestedSeason),
    fetchSeasonBound(requestedSeason),
    fetchFleaflickerRules(sport, leagueId).catch(() => null),
    fetchFleaflickerTransactions(sport, leagueId).catch(() => null),
  ])

  /*
   * 🛑 A SEASON PAST THE LEAGUE'S LAST IS SILENTLY CLAMPED, AND THE STANDINGS ECHO THE REQUEST.
   * This returned `season: standings.season ?? season`, and `standings.season` reads back whatever
   * was asked — so league 206154 (last season 2021) imported 2021's 13-game standings labelled
   * 2026. When the scoreboard says the body is another season, re-read the season-bound endpoints
   * FOR that season (so all three describe the same one) and label the payload with it.
   */
  const season = probe.season
  const [standings, rosters, draftBoard] =
    season === requestedSeason ? firstRead : await fetchSeasonBound(season)

  if (!standings?.league?.id) {
    throw new FleaflickerImportLeagueNotFoundError('Fleaflicker response missing league object.')
  }

  /*
   * Lineups last, because they need the team ids and the SERVED season: a lineup read for a
   * clamped season would describe a different year from the rosters beside it.
   */
  const teamIds = (standings.divisions ?? []).flatMap((d) => (d.teams ?? []).map((t) => t.id))
  const lineups = await fetchFleaflickerLineups(sport, leagueId, season, teamIds)

  return {
    sport,
    season,
    ...(probe.final ? { finalWeekComplete: true } : {}),
    standings,
    rosters,
    rules,
    draftBoard,
    transactions,
    lineups,
  }
}

/**
 * The season Fleaflicker will actually serve for `requestedSeason` — the requested one unless the
 * scoreboard proves otherwise.
 *
 * Relies on `fetchFleaflickerScoreboard`'s own `schedulePeriod.low.season` assertion (see
 * `FleaflickerSeasonMismatchError` below) and on two committed fixtures:
 *   - `scoreboard.NFL.2021.week1.json` (league 206154) carries `schedulePeriod.low.season: 2021`;
 *     the ENDPOINTS.yaml `season` note records 2024/2025/2026/2099 returning that same body.
 *   - `scoreboard.NFL.json` (league 356670, PRE-DRAFT) and `scoreboard.NFL.2026.live.json` (league
 *     344624, in season) carry NO `season` key. Such a body passes when its first period starts in
 *     the requested year, and otherwise mismatches with `returnedSeason === null`.
 *
 * ⚠ ONLY A NON-NULL MISMATCH MOVES THE SEASON. A null one is the pre-draft shape above, and every
 * other failure (network, 5xx, 404) keeps the requested season — the import must not start
 * depending on the scoreboard being up; standings remains the call that decides whether it fails.
 */
async function resolveFleaflickerServedSeason(
  sport: FleaflickerSport,
  leagueId: number,
  requestedSeason: number,
): Promise<{ season: number; final?: boolean }> {
  try {
    const { week, periods, currentPeriod } = await fetchFleaflickerScoreboard(sport, leagueId, requestedSeason)
    // A finished game (or even an entire playoff week) is insufficient. Require the
    // last scheduled week, a nonempty slate and a final score for every game.
    const final = sport === 'NFL' && currentPeriod != null && periods.length > 0 &&
      currentPeriod === Math.max(...periods) && !!week?.games.length &&
      week.games.every(game => game.isFinalScore === true && !game.isInProgress)
    return { season: requestedSeason, final }
  } catch (error) {
    if (error instanceof FleaflickerSeasonMismatchError && error.returnedSeason != null) {
      return { season: error.returnedSeason }
    }
    return { season: requestedSeason }
  }
}

/**
 * Fetch every page Fleaflicker exposes. The cursor is provider-owned and a
 * repeated import simply sees the same trade IDs again; persistence dedupes
 * those IDs instead of deleting and rebuilding the league ledger.
 */
async function fetchFleaflickerTransactions(
  sport: FleaflickerSport,
  leagueId: number,
  options: { maxPages?: number } = {},
): Promise<FleaflickerTransactionsResponse> {
  const items: NonNullable<FleaflickerTransactionsResponse['items']> = []
  const seenOffsets = new Set<number>()
  let offset = 0
  let total: number | null = null
  const maxPages = Math.max(1, Math.min(options.maxPages ?? 100, 250))

  for (let page = 0; page < maxPages && !seenOffsets.has(offset); page++) {
    seenOffsets.add(offset)
    const url = `${API_BASE}/FetchLeagueTransactions?sport=${encodeURIComponent(sport)}&league_id=${leagueId}&result_offset=${offset}`
    const body = await fetchJson<FleaflickerTransactionsResponse>(url)
    items.push(...(body.items ?? []))
    total = typeof body.resultTotal === 'number' ? body.resultTotal : total
    const next = body.resultOffsetNext
    if (typeof next !== 'number' || next <= offset || (total != null && items.length >= total)) break
    offset = next
  }

  return { items, resultOffsetNext: offset, resultTotal: total ?? items.length }
}

/**
 * Raised when the provider answered 200 with a body describing a DIFFERENT
 * SEASON from the one requested.
 *
 * 🛑 THIS IS NOT A HYPOTHETICAL, AND IT IS WHY THIS ERROR EXISTS AT ALL.
 * Fleaflicker silently CLAMPS a `season` past the league's last to the last
 * season it has, and returns that season's complete, played data under HTTP
 * 200 — no 404, no empty envelope, no warning. Measured 2026-09-11 against
 * league 206154, whose final season is 2021: `season=` 2021, 2024, 2025, 2026
 * and even 2099 returned byte-identical games, the same eight ids and the same
 * final scores. Within range the parameter IS honoured (2019, 2020 and 2021
 * each differ), so this only fires past the end of a league's life.
 *
 * ⚠ AND YOU CANNOT DETECT IT FROM THE FIELD THAT LOOKS LIKE IT SHOULD.
 * `FetchLeagueStandings` returns a top-level `season` that reads back whatever
 * you asked for. `schedulePeriod.low.season` on the SCOREBOARD is the only
 * authority, which is why this check lives here and not in the standings path.
 *
 * Without this refusal a weekly sync of any dormant Fleaflicker league would
 * persist five-year-old finals as the current season's results, and every
 * downstream surface would render them as this week's scores. Nothing else in
 * the stack could tell.
 */
export class FleaflickerSeasonMismatchError extends Error {
  readonly requestedSeason: number
  readonly returnedSeason: number | null

  constructor(requestedSeason: number, returnedSeason: number | null) {
    super(
      `Fleaflicker returned season ${returnedSeason ?? 'unknown'} for a request for ${requestedSeason} ` +
        `(a season past the league's last is silently clamped) — refusing the payload.`,
    )
    this.name = 'FleaflickerSeasonMismatchError'
    this.requestedSeason = requestedSeason
    this.returnedSeason = returnedSeason
  }
}

/**
 * The calendar year (UTC) in which the body's EARLIEST schedule period starts, or null when the
 * body carries no usable date.
 *
 * 🛑 WHY THIS EXISTS. A league that is in its CURRENT season sends no `season` key at all — not on
 * `schedulePeriod.low`, not on any `eligibleSchedulePeriods[].low`. Observed 2026-11-21 on league
 * 344624 mid-week-11 (`contracts/fleaflicker/fixtures/scoreboard.NFL.2026.live.json`), and on the
 * pre-draft league 356670 (`scoreboard.NFL.json`). Requiring the key refused every live league as
 * "season unknown (silently clamped)", so the one live Fleaflicker league in production never got a
 * `WeeklyMatchup` row.
 *
 * ⚠ ABSENCE ALONE IS NOT ACCEPTED, AND THAT IS THE WHOLE POINT. A request for NEXT year on a live
 * league would be clamped onto this same key-less body, so "no key means it is what you asked for"
 * reopens the clamp. The dates are independent of the request: the live body's first period starts
 * 2026-09-08, the clamped league 206154's starts 2021-09-07. A body is taken as the requested
 * season only when that year matches.
 *
 * ⚠ THE EARLIEST period, never `schedulePeriod` itself: a late-season week starts in January of the
 * following year (2021 period 16 already starts 2021-12-22).
 *
 * ⚠ CONFIRMED FOR NFL ONLY. Whether Fleaflicker labels an NBA/NHL season by its start or end year
 * is unobserved; if it is the end year this returns the other one and the guard refuses, which is
 * the behaviour before this function existed. It fails closed.
 */
function seasonStartYearOf(body: FleaflickerScoreboardResponse): number | null {
  const starts = [...(body.eligibleSchedulePeriods ?? []), body.schedulePeriod]
    .map((p) => Number(p?.low?.startEpochMilli))
    .filter((ms) => Number.isFinite(ms) && ms > 0)
  if (starts.length === 0) return null
  return new Date(Math.min(...starts)).getUTCFullYear()
}

interface FleaflickerScoreboardWeek {
  /** The scoring period, 1-indexed. */
  week: number
  /**
   * The season the body was verified to describe: `schedulePeriod.low.season` when the provider
   * states one, otherwise the requested season confirmed against the body's dates.
   */
  season: number
  games: FleaflickerScoreboardGame[]
}

/**
 * One scoring period of a league's scoreboard.
 *
 * `scoringPeriod` omitted means "the league's current period" — confirmed
 * behaviour, not an assumption: omitting it and passing the current period's
 * own value returned byte-identical responses.
 *
 * ⚠ ASSERTS THE SEASON AND THROWS RATHER THAN RETURNING A BEST EFFORT. See
 * `FleaflickerSeasonMismatchError`, and `seasonStartYearOf` for a body that states no season. A caller that would rather skip than fail
 * should catch it — but it must not be silently swallowed, because the payload
 * underneath looks completely healthy.
 */
export async function fetchFleaflickerScoreboard(
  sport: FleaflickerSport,
  leagueId: number,
  season: number,
  scoringPeriod?: number,
): Promise<{ week: FleaflickerScoreboardWeek | null; periods: number[]; currentPeriod: number | null }> {
  let url =
    `${API_BASE}/FetchLeagueScoreboard?sport=${encodeURIComponent(sport)}` +
    `&league_id=${leagueId}&season=${season}`
  if (scoringPeriod != null) url += `&scoring_period=${scoringPeriod}`

  const body = await fetchJson<FleaflickerScoreboardResponse>(url)

  const statedSeason = body.schedulePeriod?.low?.season ?? null
  /*
   * The season the body describes. A stated season is the authority and must equal the request.
   * With none stated, the request stands only when the body's own first-period date falls in that
   * year (see `seasonStartYearOf`); the thrown error still reports `null`, because the dates
   * corroborate a request and never supply a label.
   */
  if (statedSeason != null ? statedSeason !== season : seasonStartYearOf(body) !== season) {
    throw new FleaflickerSeasonMismatchError(season, statedSeason)
  }
  const returnedSeason = season

  const periods = (body.eligibleSchedulePeriods ?? [])
    .map((p) => p.value ?? p.ordinal)
    .filter((n): n is number => Number.isInteger(n) && (n as number) > 0)
  const currentPeriod = body.schedulePeriod?.value ?? body.schedulePeriod?.ordinal ?? null

  /*
   * ⚠ NO `games` KEY IS A REAL, NON-ERROR STATE — a league that has not drafted
   * has no generated schedule and the key is ABSENT, not empty. Returning null
   * for the week (rather than an empty games array) keeps that distinguishable
   * from "this week exists and has no games", which is what a bye week might
   * look like if G-06 ever gets observed.
   */
  const games = body.games
  const week =
    games == null
      ? null
      : {
          week: scoringPeriod ?? currentPeriod ?? 0,
          season: returnedSeason,
          games,
        }

  return { week, periods, currentPeriod }
}

/**
 * The league's scoring rules and roster shape.
 *
 * ⚠ TAKES NO `season`, AND THAT IS THE MODEL RATHER THAN AN OVERSIGHT: rules
 * belong to the league, not to a year. Sending one would document a response to
 * a request nobody makes — see `contracts/fleaflicker/ENDPOINTS.yaml`.
 *
 * ⚠ SO THE SEASON-CLAMP GUARD THAT `fetchFleaflickerScoreboard` CARRIES DOES NOT
 * APPLY HERE, and its absence is deliberate rather than forgotten. There is no
 * season to be clamped and no `schedulePeriod` to check one against.
 */
async function fetchFleaflickerRules(
  sport: FleaflickerSport,
  leagueId: number,
): Promise<FleaflickerRulesResponse> {
  const url =
    `${API_BASE}/FetchLeagueRules?sport=${encodeURIComponent(sport)}&league_id=${leagueId}`
  return fetchJson<FleaflickerRulesResponse>(url)
}

/**
 * The league's draft board for one season.
 *
 * ⚠ THIS ONE *DOES* TAKE A SEASON, UNLIKE `fetchFleaflickerRules` DIRECTLY ABOVE,
 * and the two sit together deliberately so the difference is visible. Fleaflicker's
 * endpoints split into a family that accepts `season` and a family that returns
 * HTTP 400 if you send one — see `common_query_params.season` in
 * `contracts/fleaflicker/ENDPOINTS.yaml`. One shared URL builder breaks both.
 *
 * 🛑 AND THE SEASON-CLAMP GUARD CANNOT BE APPLIED HERE, WHICH IS A GAP RATHER THAN
 * A DECISION. `fetchFleaflickerScoreboard` can verify what it got because a
 * scoreboard carries `schedulePeriod.low.season`. A draft board carries NO season
 * marker in either envelope — `{draftOrder, rows, rosters}` and
 * `{orderedSelections}` both lack one. So a request for a season past the league's
 * last is silently clamped exactly as elsewhere, and nothing in the response can
 * detect it. Callers get whatever season Fleaflicker decided to serve, and this
 * function cannot tell them which. Do not add a guard that reads back the requested
 * season and calls it verified — that is the circular check the standings note in
 * ENDPOINTS.yaml already retracts.
 *
 * `draft_number` defaults to 1. ⚠ Without it the endpoint still answers 200, so its
 * absence is not the cause of an empty board — measured both ways.
 */
export async function fetchFleaflickerDraftBoard(
  sport: FleaflickerSport,
  leagueId: number,
  season: number,
  draftNumber = 1,
): Promise<FleaflickerDraftBoardResponse> {
  const url =
    `${API_BASE}/FetchLeagueDraftBoard?sport=${encodeURIComponent(sport)}` +
    `&league_id=${leagueId}&season=${season}&draft_number=${draftNumber}`
  return fetchJson<FleaflickerDraftBoardResponse>(url)
}

/**
 * `FetchRoster` — one team's lineup (START / INJURED / TAXI groups; the bench group names no
 * `group`). Shape: contracts/fleaflicker/fixtures/roster.NFL.2021.week1.team1371776.json.
 *
 * No `scoring_period`: the endpoint then serves the current lineup period, which is the lineup an
 * import is for. The captured fixture pinned week 1 only because a finished season has no "current".
 */
async function fetchFleaflickerTeamRoster(
  sport: FleaflickerSport,
  leagueId: number,
  teamId: number,
  season: number,
): Promise<FleaflickerRosterResponse> {
  const url =
    `${API_BASE}/FetchRoster?sport=${encodeURIComponent(sport)}` +
    `&league_id=${leagueId}&team_id=${teamId}&season=${season}`
  return fetchJson<FleaflickerRosterResponse>(url)
}

/**
 * Every team's lineup, keyed by team id. ONE REQUEST PER TEAM — the endpoint takes a single
 * `team_id` — so a 12-team league costs 12 calls; they run a few at a time because the contract
 * records no rate limit ("be polite"). Each team fails soft to `null` on its own: a lineup is an
 * enrichment of the roster, and one team's bad response must not blank the other eleven.
 */
export async function fetchFleaflickerLineups(
  sport: FleaflickerSport,
  leagueId: number,
  season: number,
  teamIds: readonly number[],
  concurrency = 4,
): Promise<Record<string, FleaflickerRosterResponse | null>> {
  const out: Record<string, FleaflickerRosterResponse | null> = {}
  const queue = [...new Set(teamIds)]
  const worker = async () => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      out[String(id)] = await fetchFleaflickerTeamRoster(sport, leagueId, id, season).catch(() => null)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker))
  return out
}
