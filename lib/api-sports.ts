import { prisma } from './prisma';
import { normalizeTeamAbbrev, normalizePosition, normalizePlayerName } from './team-abbrev';
import { rateLimitManager } from '@/lib/workers/rate-limit-manager'
import {
  shouldIncludeInjuryInFanoutBatch,
  type InjurySyncFanoutRow,
} from '@/lib/realtime-events/injuryFanoutPolicy'
import { normalizeGameStatus, normalizeSeasonType } from '@/lib/scores/gameScoreProviders'
import { normalizeBookmakerOdds, retainPrimaryMarkets } from '@/lib/odds/normalizeApiSportsOdds'
import { isOddsRefreshDue, ODDS_HOURLY_SWEEP_CALLS, ODDS_NFL_RESERVE_CALLS } from '@/lib/odds/oddsRefreshPolicy'

const BASE_URL = 'https://v1.american-football.api-sports.io';

const APISPORTS_LEAGUE_IDS = {
  NFL: process.env.APISPORTS_NFL_LEAGUE_ID || '1',
  NCAAF: process.env.APISPORTS_NCAAF_LEAGUE_ID || '2',
} as const

function resolveLeagueId(sport?: 'NFL' | 'NCAAF'): string {
  return sport === 'NCAAF' ? APISPORTS_LEAGUE_IDS.NCAAF : APISPORTS_LEAGUE_IDS.NFL
}

function resolveDbSport(sport?: 'NFL' | 'NCAAF'): 'NFL' | 'NCAAF' {
  return sport === 'NCAAF' ? 'NCAAF' : 'NFL'
}

export interface ProviderCallDiagnostic {
  provider: 'api_sports'
  endpoint: string
  params: Record<string, string>
  url: string
  status: number | null
  ok: boolean
  error: string | null
  at: string
}

const apiSportsDiagnostics: ProviderCallDiagnostic[] = []
const MAX_DIAGNOSTIC_ROWS = 100

function pushApiSportsDiagnostic(row: ProviderCallDiagnostic) {
  apiSportsDiagnostics.push(row)
  if (apiSportsDiagnostics.length > MAX_DIAGNOSTIC_ROWS) {
    apiSportsDiagnostics.splice(0, apiSportsDiagnostics.length - MAX_DIAGNOSTIC_ROWS)
  }
}

export function clearAPISportsDiagnostics() {
  apiSportsDiagnostics.length = 0
}

export function getAPISportsDiagnostics(): ProviderCallDiagnostic[] {
  return apiSportsDiagnostics.map((row) => ({ ...row, params: { ...row.params } }))
}

const API_SPORTS_TEAM_MAP: Record<string, string> = {
  'Arizona Cardinals': 'ARI',
  'Atlanta Falcons': 'ATL',
  'Baltimore Ravens': 'BAL',
  'Buffalo Bills': 'BUF',
  'Carolina Panthers': 'CAR',
  'Chicago Bears': 'CHI',
  'Cincinnati Bengals': 'CIN',
  'Cleveland Browns': 'CLE',
  'Dallas Cowboys': 'DAL',
  'Denver Broncos': 'DEN',
  'Detroit Lions': 'DET',
  'Green Bay Packers': 'GB',
  'Houston Texans': 'HOU',
  'Indianapolis Colts': 'IND',
  'Jacksonville Jaguars': 'JAX',
  'Kansas City Chiefs': 'KC',
  'Las Vegas Raiders': 'LV',
  'Los Angeles Chargers': 'LAC',
  'Los Angeles Rams': 'LAR',
  'Miami Dolphins': 'MIA',
  'Minnesota Vikings': 'MIN',
  'New England Patriots': 'NE',
  'New Orleans Saints': 'NO',
  'New York Giants': 'NYG',
  'New York Jets': 'NYJ',
  'Philadelphia Eagles': 'PHI',
  'Pittsburgh Steelers': 'PIT',
  'San Francisco 49ers': 'SF',
  'Seattle Seahawks': 'SEA',
  'Tampa Bay Buccaneers': 'TB',
  'Tennessee Titans': 'TEN',
  'Washington Commanders': 'WAS',
};

export function teamNameToAbbrev(name: string | null): string | null {
  if (!name) return null;
  return normalizeTeamAbbrev(API_SPORTS_TEAM_MAP[name]) || normalizeTeamAbbrev(name) || null;
}

/**
 * The team string stored for an API-Sports row, by sport.
 *
 * 🛑 `teamNameToAbbrev` IS AN NFL SHORTENER AND MUST NOT SEE A COLLEGE NAME. It falls through to
 * `normalizeTeamAbbrev`, which matches NFL cities and nicknames, so college schools named after an
 * NFL city were stored as that NFL club's code. Measured 2026-11-22 on 2026 NCAAF `SportsGame` rows
 * (source api_sports): Cincinnati → CIN, Houston → HOU, Miami → MIA, Minnesota → MIN,
 * Pittsburgh → PIT, Tennessee → TEN, Washington → WAS, Arizona → ARI, Chicago → CHI,
 * Indianapolis → IND, New England → NE. Every other school was stored by name ("OHIO STATE"),
 * so the readers that dedupe and attach crests by name could not match these 11, and anything
 * that resolves a code to an NFL club would read the Bengals for the Bearcats.
 *
 * College rows now get the school name in capitals, the same form as every other school.
 * The NFL path is unchanged.
 */
export function apiSportsTeamKey(name: string | null | undefined, sport: string | null | undefined): string | null {
  if (!name) return null;
  if (String(sport ?? '').toUpperCase() === 'NFL') return teamNameToAbbrev(name);
  const upper = name.trim().toUpperCase();
  return upper || null;
}

let ipBlockedUntil = 0;
const IP_BLOCK_COOLDOWN_MS = 60 * 60 * 1000;

/**
 * A (sport, season) pair the current plan is not entitled to, and when to retry it.
 *
 * ⚠ THIS IS NOT AN OUTAGE AND RETRYING IT CANNOT HELP. The season-wide games query for
 * the CURRENT season is refused by the plan ("Free plans do not have access to this
 * season, try from 2022 to 2024"), and `getCurrentNFLSeasonForAPISports()` returns the
 * current year from August onward — so from every August the request is dead for a year.
 * `/api/cron/import-scores` runs on the fast tier, so before this it emitted an
 * error-level line roughly every two minutes, indefinitely, competing with real errors.
 *
 * ⚠ DELIBERATELY NOT A HARDCODED YEAR RANGE. "2022 to 2024" is the plan's wording today
 * and moves when the plan changes; pinning it here would rot silently and keep refusing
 * a season that had become available. Remembering the refusal and expiring it means an
 * upgraded plan heals on its own within one cooldown.
 *
 * ⚠ AND IT IS SCOPED PER (sport, season), NOT GLOBAL. Only the season-wide query is
 * blocked — date- and week-scoped calls still succeed and still write rows, which is why
 * `api_sports` remains a live source. A global pause would take those down too.
 */
const PLAN_BLOCK_COOLDOWN_MS = 6 * 60 * 60 * 1000;
const planBlockedUntil = new Map<string, number>();

const planBlockKey = (sport: string, season: string) => `${sport}:${season}`;

/** True while this sport/season is known to be outside the plan. */
export function isApiSportsPlanBlocked(sport: string, season: string): boolean {
  const until = planBlockedUntil.get(planBlockKey(sport, season));
  return until != null && Date.now() < until;
}

/** Records a plan refusal. Exported so a caller can report it without re-deriving it. */
export function markApiSportsPlanBlocked(sport: string, season: string): void {
  planBlockedUntil.set(planBlockKey(sport, season), Date.now() + PLAN_BLOCK_COOLDOWN_MS);
}

/** Test seam: the cooldown is module state and would otherwise leak between cases. */
export function resetApiSportsPlanBlocks(): void {
  planBlockedUntil.clear();
}

/**
 * Whether a thrown error is the plan refusing the request.
 *
 * ⚠ MATCHES THE SHAPE, NOT THE SENTENCE. API-Sports reports this as an `errors.plan`
 * KEY; the human text after it is vendor copy that can be reworded without notice. The
 * neighbouring IP-block check tests for the words "IP is not allowed" and would miss a
 * reworded message — do not copy that pattern here.
 */
export function isApiSportsPlanError(error: unknown): boolean {
  return (error as { apiSportsPlanBlocked?: unknown } | null)?.apiSportsPlanBlocked === true;
}

/**
 * The vendor's own daily allowance, as it last reported it. The plan sets the size (the free plan's is 100 a day), so
 * nothing here assumes a number: a bigger plan is never held back. It resets at 00:00 UTC.
 *
 * Without this, a spent allowance was discovered one refused request at a time. On 2026-12-16 the headshot job alone
 * sent about 885 requests after the day's allowance had run out.
 */
let dailyAllowance: { remaining: number; utcDay: string } | null = null;

const utcDay = () => new Date().toISOString().slice(0, 10);

/** Requests left today, or null when the vendor has not said since midnight UTC (or since this process started). */
export function apiSportsCallsLeftToday(): number | null {
  return dailyAllowance?.utcDay === utcDay() ? dailyAllowance.remaining : null;
}

function dailyLimitError(message: string): Error {
  return Object.assign(new Error(message), { apiSportsDailyLimit: true });
}

/** Whether a thrown error means today's allowance is spent (or reserved). Retrying before midnight UTC cannot help. */
export function isApiSportsDailyLimitError(error: unknown): boolean {
  return (error as { apiSportsDailyLimit?: unknown } | null)?.apiSportsDailyLimit === true;
}

let minuteRateLimitResetAt = 0;

/**
 * Refuses instead of waiting while the per-minute pause is on. For lookups that have another source: the NFL photo job
 * spent 186 of its 240 seconds waiting here on 2026-12-18, 19, 22 and 23, and finished no player on those nights.
 */
function refuseDuringMinutePause(): void {
  const waitMs = minuteRateLimitResetAt - Date.now();
  if (waitMs > 0) {
    throw new Error(`API-Sports per-minute limit reached: skipped, not waiting ${Math.ceil(waitMs / 1000)}s`);
  }
}

let requestQueue: Promise<unknown> = Promise.resolve();

function enqueueRequest<T>(fn: () => Promise<T>): Promise<T> {
  const queued = requestQueue.then(() => fn(), () => fn());
  requestQueue = queued.then(() => {}, () => {});
  return queued;
}

/**
 * The configured API-Sports key, or null when there is none.
 *
 * ⚠ ONE DEFINITION OF THE ALIAS LIST, ON PURPOSE. Four spellings are accepted, and a caller that
 * wants to ask "can we reach this provider at all" needs the same answer this module uses. A
 * second copy of the list in a caller fails SILENTLY when the two drift: the caller checks
 * `APISPORTS_API_KEY`, finds nothing, and reports the provider unavailable while every fetch
 * through this module works fine. Env-var names have already drifted repo-wide once.
 */
/**
 * Map an API-Sports designation onto the vocabulary the rest of AF speaks.
 *
 * 🛑 WHY THIS IS NOT OPTIONAL. The vendor uses NFL roster-list notation, not the
 * Out/Doubtful/Questionable set every consumer switches on. Measured over a full 32-team sweep,
 * 2026-09-08 — 430 injuries, 430 distinct players:
 *
 *     204  Questionable      already shared vocabulary
 *     177  I.L.              injured list
 *      30  PUP               physically unable to perform
 *       8  NFI               non-football injury
 *       8  Suspension
 *       1  Personal / Sidelined / Undisclosed
 *
 * 226 of 430 — 53% — would have landed as a status nothing downstream recognises. A player on
 * I.L. reads as having no designation, which is not "unavailable", and `playerUrgency` escalates
 * on `Out`. That is the confidently-wrong failure this whole subsystem exists to prevent, and it
 * would have been invisible: the rows write fine and the route returns 200.
 *
 * Mirrors `resolveStatus` in `lib/injuries/espnInjuries.ts`, including its closing decision —
 * an unrecognised designation is PRESERVED VERBATIM rather than nulled, because the vendor did
 * publish something and dropping it invents an absence.
 *
 * ⚠ NO BODY-PART EXTRACTION, DELIBERATELY. `description` reads "Knee - Questionable for Week 1 at
 * Seattle" on one row and "I.L. - Ankle" on the next, so the body part sits on OPPOSITE sides of
 * the dash depending on the designation. A split rule would be right most of the time and
 * silently wrong the rest, which is how the RI prose parser earned its "refuse rather than guess"
 * note. `type` therefore stays null here and the full description is preserved.
 */
export function normalizeApiSportsInjuryStatus(raw: string | null | undefined): string | null {
  const s = String(raw ?? '').trim()
  if (!s) return null
  const t = s.toLowerCase().replace(/\./g, '')

  if (t === 'il' || t.includes('injured list') || t.includes('injured reserve') || t === 'ir') return 'IR'
  if (t === 'pup' || t.includes('physically unable')) return 'Out'
  if (t === 'nfi' || t.includes('non-football') || t.includes('non football')) return 'Out'
  if (t.includes('suspend') || t.includes('suspension')) return 'Suspended'
  if (t.includes('doubtful')) return 'Doubtful'
  if (t.includes('questionable')) return 'Questionable'
  if (t.includes('probable')) return 'Probable'
  if (t.includes('day-to-day') || t.includes('day to day') || t === 'dtd') return 'Day-To-Day'
  // Checked AFTER the specific designations so "out for season" cannot shadow them.
  if (t.includes('out')) return 'Out'
  if (t === 'active') return 'Active'

  return s
}

export function getApiSportsKey(): string | null {
  return (
    process.env.APISPORTS_API_KEY ||
    process.env.APISPORTS_KEY ||
    process.env.API_SPORTS_KEY ||
    process.env.SPORTS_API_KEY ||
    null
  );
}

interface ApiSportsFetchOptions {
  bypassRateGuard?: boolean;
  /** Fail at once during the per-minute pause instead of waiting it out. */
  skipDuringMinutePause?: boolean;
}

async function apiSportsFetchInternal<T>(endpoint: string, params?: Record<string, string>, opts?: ApiSportsFetchOptions): Promise<T> {
  const apiKey = getApiSportsKey();
  if (!apiKey) {
    throw new Error('APISPORTS_API_KEY not configured (accepted aliases: APISPORTS_KEY, API_SPORTS_KEY, SPORTS_API_KEY)');
  }

  if (apiSportsCallsLeftToday() === 0) {
    throw dailyLimitError('API-Sports daily request limit reached — skipping until 00:00 UTC');
  }

  if (!opts?.bypassRateGuard && !(await rateLimitManager.canCall('api_sports', endpoint))) {
    await rateLimitManager.recordCall('api_sports', endpoint, 429, 0, { cached: true, error: 'rate_limit_guard' })
    const fallbackType = endpoint.includes('injur')
      ? 'injuries'
      : endpoint.includes('game')
        ? 'schedule'
        : endpoint.includes('player')
          ? 'players'
          : 'players'
    return await rateLimitManager.getFallback('api_sports', fallbackType) as T
  }

  if (Date.now() < ipBlockedUntil) {
    throw new Error('API-Sports IP blocked — skipping until cooldown expires');
  }

  // Again here: the pause may have begun while this request was in line.
  if (opts?.skipDuringMinutePause) refuseDuringMinutePause();
  if (Date.now() < minuteRateLimitResetAt) {
    const waitMs = minuteRateLimitResetAt - Date.now();
    console.log(`[API-Sports] Rate limit active, waiting ${Math.ceil(waitMs / 1000)}s`);
    await new Promise(r => setTimeout(r, waitMs));
  }

  const url = new URL(`${BASE_URL}/${endpoint}`);
  const paramCopy: Record<string, string> = {}
  if (params) {
    Object.entries(params).forEach(([k, v]) => {
      url.searchParams.set(k, v)
      paramCopy[k] = v
    });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  // One request is one row of usage. The catch below also recorded it, so every refused call was counted twice.
  let recorded = false;

  try {
    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'x-apisports-key': apiKey,
      },
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (!response.ok) {
      recorded = true
      await rateLimitManager.recordCall('api_sports', endpoint, response.status, 0, { error: response.statusText })
      pushApiSportsDiagnostic({
        provider: 'api_sports',
        endpoint,
        params: paramCopy,
        url: url.toString(),
        status: response.status,
        ok: false,
        error: `HTTP ${response.status} ${response.statusText}`,
        at: new Date().toISOString(),
      })
      throw new Error(`API-Sports request failed: ${response.status} ${response.statusText}`);
    }

    const remaining = response.headers.get('x-ratelimit-requests-remaining');
    const remainingToday = remaining ? parseInt(remaining, 10) : NaN;
    if (Number.isFinite(remainingToday)) {
      dailyAllowance = { remaining: Math.max(0, remainingToday), utcDay: utcDay() };
      if (remainingToday < 5) console.warn(`[API-Sports] Low daily quota: ${remaining} requests remaining`);
    }

    const minuteRemaining = response.headers.get('X-RateLimit-Remaining');
    if (minuteRemaining) {
      const rem = parseInt(minuteRemaining);
      if (rem < 2) {
        minuteRateLimitResetAt = Date.now() + 62_000;
        console.warn(`[API-Sports] Per-minute rate limit nearly hit: ${rem} remaining, pausing new requests for 62s`);
      } else if (rem < 5) {
        await new Promise(r => setTimeout(r, 3000));
      }
    }

    const result = await response.json();
    recorded = true
    await rateLimitManager.recordCall('api_sports', endpoint, response.status, 0)

    if (result.errors && Object.keys(result.errors).length > 0) {
      const errStr = JSON.stringify(result.errors);
      pushApiSportsDiagnostic({
        provider: 'api_sports',
        endpoint,
        params: paramCopy,
        url: url.toString(),
        status: response.status,
        ok: false,
        error: errStr,
        at: new Date().toISOString(),
      })
      if (errStr.includes('IP is not allowed')) {
        console.warn('[API-Sports] IP blocked by API-Sports. Pausing requests for 1 hour.');
        ipBlockedUntil = Date.now() + IP_BLOCK_COOLDOWN_MS;
      }
      const apiError = new Error(`API-Sports error: ${errStr}`);
      /*
       * Tag a plan refusal on the ERROR OBJECT so callers classify it without re-parsing
       * vendor prose. Keyed on the `plan` KEY in the vendor's own `errors` object — the
       * message beside it is copy that can change; the key is the contract. Note the
       * IP-block branch above matches on words, which is the pattern this avoids.
       */
      if (result.errors && typeof result.errors === 'object' && 'plan' in result.errors) {
        Object.assign(apiError, { apiSportsPlanBlocked: true });
      }
      /*
       * The daily limit arrives as HTTP 200 with an `errors.requests` KEY, observed in production 2026-12-16 ("You have
       * reached the request limit for the day"). Keyed on that key, not the sentence, like the plan refusal above.
       */
      if (result.errors && typeof result.errors === 'object' && 'requests' in result.errors) {
        dailyAllowance = { remaining: 0, utcDay: utcDay() };
        Object.assign(apiError, { apiSportsDailyLimit: true });
      }
      throw apiError;
    }

    pushApiSportsDiagnostic({
      provider: 'api_sports',
      endpoint,
      params: paramCopy,
      url: url.toString(),
      status: response.status,
      ok: true,
      error: null,
      at: new Date().toISOString(),
    })

    return result.response as T;
  } catch (error) {
    clearTimeout(timeout);
    pushApiSportsDiagnostic({
      provider: 'api_sports',
      endpoint,
      params: paramCopy,
      url: url.toString(),
      status: null,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      at: new Date().toISOString(),
    })
    if (!recorded) await rateLimitManager.recordCall('api_sports', endpoint, 500, 0, {
      error: error instanceof Error ? error.message : String(error),
    })
    throw error;
  }
}

async function apiSportsFetch<T>(endpoint: string, params?: Record<string, string>, opts?: ApiSportsFetchOptions): Promise<T> {
  // Before joining the line, or it would wait behind a request that is sitting the pause out.
  if (opts?.skipDuringMinutePause) refuseDuringMinutePause();
  return enqueueRequest(() => apiSportsFetchInternal<T>(endpoint, params, opts));
}

export interface APISportsTeam {
  id: number;
  name: string;
  logo: string | null;
  city: string | null;
  coach: string | null;
  owner: string | null;
  stadium: string | null;
  established: number | null;
}

export interface APISportsPlayer {
  id: number;
  name: string;
  age: number | null;
  height: string | null;
  weight: string | null;
  college: string | null;
  group: string | null;
  position: string | null;
  number: number | null;
  salary: string | null;
  experience: string | null;
  image: string | null;
  team?: {
    id: number;
    name: string;
    logo: string | null;
  } | null;
}

/**
 * One row of `GET /injuries` on `v1.american-football.api-sports.io`.
 *
 * ⚠ `id` AND `type` ARE NOT IN THE DOCUMENTED RESPONSE, and declaring them required was not
 * harmless. The vendor returns exactly player / team / date / status / description:
 *
 *   { "player": { "id": 53, "name": "Nate Hobbs", "image": "..." },
 *     "team":   { "id": 1, "name": "Las Vegas Raiders", "logo": "..." },
 *     "date": "2022-09-26", "status": "Questionable", "description": "Concussion" }
 *
 * A required `id` made `row.id != null` read as a live discriminator when it was always false,
 * which is what sent every row down the array-index key path — see the note on `externalId` in
 * `syncAPISportsInjuriesToDb`. They stay declared but OPTIONAL: other endpoints and plan tiers
 * may include them, and the readers below already fall back.
 *
 * NOTE ON `description`: it holds the BODY PART ("Concussion"), not prose — the opposite of the
 * Rolling Insights writer, where `type` is the body part and `description` is the return
 * timeline. The mapping below puts it in both so `type` is populated consistently across sources.
 */
export interface APISportsInjury {
  id?: number;
  player: {
    id: number;
    name: string;
    image: string | null;
  };
  team: {
    id: number;
    name: string;
    logo: string | null;
  };
  status: string | null;
  date: string | null;
  description: string | null;
  type?: string | null;
}

export interface APISportsGame {
  game: {
    id: number;
    stage: string | null;
    week: string | null;
    date: {
      date: string | null;
      time: string | null;
      timestamp: number | null;
    };
    venue: {
      name: string | null;
      city: string | null;
    } | null;
    status: {
      short: string | null;
      long: string | null;
    };
  };
  league: {
    id: number;
    name: string;
    season: string | null;
  };
  teams: {
    home: { id: number; name: string; logo: string | null };
    away: { id: number; name: string; logo: string | null };
  };
  scores: {
    home: { total: number | null };
    away: { total: number | null };
  };
}

export interface APISportsStanding {
  team: {
    id: number;
    name: string;
    logo: string | null;
  };
  position: number;
  won: number;
  lost: number;
  tied: number;
  points: { for: number; against: number };
  group: {
    name: string;
    conference: string | null;
  };
}

export async function fetchAPISportsTeams(season?: string, opts?: { sport?: 'NFL' | 'NCAAF' }): Promise<APISportsTeam[]> {
  const currentSeason = season || getCurrentNFLSeasonForAPISports()
  const leagueId = resolveLeagueId(opts?.sport)
  const data = await apiSportsFetch<APISportsTeam[]>('teams', {
    league: leagueId,
    season: currentSeason,
  });
  return data || [];
}

export async function fetchAPISportsPlayers(teamId: string, season: string): Promise<APISportsPlayer[]> {
  const data = await apiSportsFetch<APISportsPlayer[]>('players', {
    team: teamId,
    season,
  });
  return data || [];
}

/**
 * E.1.6 — API-Sports `/players?search=NAME` for NFL.
 *
 * Bug fixes vs. the previous implementation:
 *   - Removed `league: '1'` — the NFL endpoint rejects this param ("The League
 *     field do not exist.").
 *   - Removed `season` — passing season silently makes API-Sports require a
 *     `team` numeric id, which we don't have at this call site. The bare
 *     `?search=NAME` form returns up to 9 candidates without that constraint.
 *   - Sanitizes the search string to alphanumeric + space before sending —
 *     the API rejects apostrophes/periods ("The Search field may only contain
 *     alpha-numeric characters and spaces."), which was causing every
 *     punctuation-outlier lookup (Ja'Marr Chase, A.J. Brown, …) to 400-error.
 *
 * The `season` parameter is accepted for backward compatibility but ignored.
 */
export async function fetchAPISportsPlayerBySearch(
  search: string,
  _season?: string,
  opts?: { sport?: 'NFL' | 'NCAAF' }
): Promise<APISportsPlayer[]> {
  const sanitized = (search ?? '')
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!sanitized) return [];
  // Headshots have other sources; the NFL betting lines do not. Leave those their share of the day's requests.
  const callsLeft = apiSportsCallsLeftToday();
  if (callsLeft != null && callsLeft < ODDS_NFL_RESERVE_CALLS) {
    throw dailyLimitError(`API-Sports player search skipped: ${callsLeft} requests left today are kept for game odds`);
  }
  // E.1.6 — bypass the rate-limit fallback (which returns synthetic "Juan Cabada"
  // test rows) so headshot lookups always hit the real API. Headshot backfills
  // are low-volume by nature — at most a few hundred lookups per run — so the
  // budget impact is negligible and a synthetic fallback would silently corrupt
  // every player's resolved image.
  const data = await apiSportsFetch<APISportsPlayer[]>(
    'players',
    { search: sanitized },
    { bypassRateGuard: true, skipDuringMinutePause: true },
  );
  const rows = data || []
  if (rows.length === 0) return []

  const dbSport = resolveDbSport(opts?.sport)
  const ids = rows
    .map((p) => String((p as APISportsPlayer & { player?: { id?: number } }).id ?? (p as APISportsPlayer & { player?: { id?: number } }).player?.id ?? ''))
    .filter(Boolean)
  const names = rows
    .map((p) => normalizePlayerName(String((p as APISportsPlayer & { player?: { name?: string } }).name ?? (p as APISportsPlayer & { player?: { name?: string } }).player?.name ?? '')))
    .filter(Boolean)

  const [byIdRows, byNameRows] = await Promise.all([
    ids.length > 0
      ? prisma.playerIdentityMap.findMany({
          where: { sport: dbSport, apiSportsId: { in: ids } },
          select: { apiSportsId: true, currentTeam: true },
        })
      : Promise.resolve([]),
    names.length > 0
      ? prisma.playerIdentityMap.findMany({
          where: { sport: dbSport, normalizedName: { in: names } },
          select: { normalizedName: true, currentTeam: true },
        })
      : Promise.resolve([]),
  ])

  const teamById = new Map<string, string>()
  for (const row of byIdRows) {
    if (row.apiSportsId && row.currentTeam) teamById.set(String(row.apiSportsId), row.currentTeam)
  }
  /*
   * ⚠ NAME IS NOT A KEY HERE, AND THE COLLISIONS ARE MEASURED. Within a single sport (which is
   * what the query above filters to), `PlayerIdentityMap` normalizedNames that map to MORE THAN
   * ONE currentTeam, on production 2026-08-28:
   *
   *     NCAAB 2,811   NCAAF 1,227   NFL 117   MLB 63   SOCCER 18   NHL 12   NBA 6
   *
   * Real people, not junk rows: `mike hughes` -> ATL | JAX, `spencer brown` -> BUF | ATL,
   * `jordan phillips` -> BUF | MIA. Last-write-wins handed one man the other's team.
   *
   * A name that resolves to exactly one team is still used — this is a fallback after the id
   * lookup and it earns its place. A name that resolves to two is dropped, because the caller
   * below already treats a miss as "leave the row alone", and no team beats a wrong team.
   */
  const teamsByName = new Map<string, Set<string>>()
  for (const row of byNameRows) {
    if (!row.normalizedName || !row.currentTeam) continue
    const s = teamsByName.get(row.normalizedName) ?? new Set<string>()
    s.add(row.currentTeam)
    teamsByName.set(row.normalizedName, s)
  }
  const teamByName = new Map<string, string>()
  for (const [name, teams] of teamsByName) {
    if (teams.size === 1) teamByName.set(name, [...teams][0])
  }

  return rows.map((p) => {
    if (p.team?.name) return p
    const id = String((p as APISportsPlayer & { player?: { id?: number } }).id ?? (p as APISportsPlayer & { player?: { id?: number } }).player?.id ?? '')
    const normalizedName = normalizePlayerName(String((p as APISportsPlayer & { player?: { name?: string } }).name ?? (p as APISportsPlayer & { player?: { name?: string } }).player?.name ?? ''))
    const mappedTeam = teamById.get(id) || teamByName.get(normalizedName) || null
    if (!mappedTeam) return p
    return {
      ...p,
      team: {
        id: 0,
        name: mappedTeam,
        logo: null,
      },
    }
  })
}

export async function fetchAPISportsInjuries(season: string, opts?: { sport?: 'NFL' | 'NCAAF' }): Promise<APISportsInjury[]> {
  const leagueId = resolveLeagueId(opts?.sport)
  const attempts: Array<Record<string, string> | undefined> = [
    { season, league: leagueId },
    undefined,
  ]

  let lastError: unknown = null
  for (const params of attempts) {
    try {
      const data = await apiSportsFetch<APISportsInjury[]>('injuries', params)
      return data || []
    } catch (error) {
      lastError = error
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Failed to fetch API-Sports injuries')
}

/**
 * ⚠ `season` IS NOT A PARAMETER ON THIS ENDPOINT, AND SENDING IT COSTS A REQUEST.
 *
 * Probed 2026-09-08: `/injuries?team=1&season=2026` answers HTTP 200 with
 * `{"season":"The Season field do not exist."}` and zero results. `apiSportsFetch` throws on a
 * populated `errors` envelope, so the first attempt below ALWAYS failed and the retry did the
 * real work — quietly doubling a 33-request fanout to 65. `league` is rejected the same way, so
 * there is no league-wide sweep either, and a bare call answers "At least one parameter is
 * required". Per-team is genuinely the only bulk access.
 *
 * The parameter is kept in the signature because callers pass it and it still selects the season
 * elsewhere; it is simply not sent here.
 */
export async function fetchAPISportsInjuriesByTeam(teamId: string, _season?: string): Promise<APISportsInjury[]> {
  const attempts: Array<Record<string, string>> = [
    { team: teamId },
  ]

  let lastError: unknown = null
  for (const params of attempts) {
    try {
      const data = await apiSportsFetch<APISportsInjury[]>('injuries', params, { bypassRateGuard: true })
      return data || []
    } catch (error) {
      lastError = error
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Failed to fetch API-Sports injuries by team')
}

async function fetchAPISportsInjuriesViaTeamFanout(
  season: string,
  opts?: { sport?: 'NFL' | 'NCAAF' }
): Promise<APISportsInjury[]> {
  let teams: APISportsTeam[] = []
  try {
    teams = await fetchAPISportsTeams(season, opts)
  } catch {
    teams = await fetchAPISportsTeams(undefined, opts)
  }

  if (teams.length === 0) return []

  const byId = new Map<string, APISportsInjury>()
  for (const team of teams) {
    try {
      const injuries = await fetchAPISportsInjuriesByTeam(String(team.id), season)
      for (const injury of injuries) {
        const row = injury as APISportsInjury & Record<string, unknown>
        const playerId = row.player?.id ?? (row.player_id as number | string | undefined) ?? ''
        const playerName = row.player?.name ?? (row.player_name as string | undefined) ?? ''
        /*
         * Same stable identity the writer keys on. The old key ended in the array index, which
         * made it unique by construction — so this map de-duplicated nothing and a player listed
         * under two teams (a mid-season move) came through twice.
         */
        const dedupeKey = playerId
          ? `player:${String(playerId)}`
          : `name:${String(playerName).trim().toLowerCase()}`

        if (!byId.has(dedupeKey)) byId.set(dedupeKey, injury)
      }
    } catch {
      continue
    }
  }

  return [...byId.values()]
}

export async function fetchAPISportsGames(season: string, opts?: { sport?: 'NFL' | 'NCAAF' }): Promise<APISportsGame[]> {
  const leagueId = resolveLeagueId(opts?.sport)
  const data = await apiSportsFetch<APISportsGame[]>('games', {
    league: leagueId,
    season,
  });
  return data || [];
}

export async function fetchAPISportsGamesByWeek(season: string, week: string, opts?: { sport?: 'NFL' | 'NCAAF' }): Promise<APISportsGame[]> {
  const leagueId = resolveLeagueId(opts?.sport)
  const data = await apiSportsFetch<APISportsGame[]>('games', {
    league: leagueId,
    season,
    week,
  });
  return data || [];
}

export async function fetchAPISportsLiveGames(opts?: { sport?: 'NFL' | 'NCAAF' }): Promise<APISportsGame[]> {
  const leagueId = resolveLeagueId(opts?.sport)
  const data = await apiSportsFetch<APISportsGame[]>('games', {
    league: leagueId,
    live: 'all',
  });
  return data || [];
}

export async function fetchAPISportsStandings(
  season: string,
  opts?: { conference?: string; division?: string; sport?: 'NFL' | 'NCAAF' }
): Promise<APISportsStanding[]> {
  const params: Record<string, string> = { league: resolveLeagueId(opts?.sport), season };
  if (opts?.conference) params.conference = opts.conference;
  if (opts?.division) params.division = opts.division;
  const data = await apiSportsFetch<APISportsStanding[]>('standings', params);
  return data || [];
}

export interface APISportsConference {
  id: number;
  name: string;
  league: { id: number; name: string; season: string };
}

export interface APISportsDivision {
  id: number;
  name: string;
  conference: { id: number; name: string };
  league: { id: number; name: string; season: string };
}

export async function fetchAPISportsConferences(season: string, opts?: { sport?: 'NFL' | 'NCAAF' }): Promise<APISportsConference[]> {
  const data = await apiSportsFetch<APISportsConference[]>('standings/conferences', {
    league: resolveLeagueId(opts?.sport),
    season,
  });
  return data || [];
}

export async function fetchAPISportsDivisions(season: string, opts?: { sport?: 'NFL' | 'NCAAF' }): Promise<APISportsDivision[]> {
  const data = await apiSportsFetch<APISportsDivision[]>('standings/divisions', {
    league: resolveLeagueId(opts?.sport),
    season,
  });
  return data || [];
}

export interface APISportsPlayerStatistics {
  player: { id: number; name: string; image: string | null };
  teams: Array<{
    team: { id: number; name: string; logo: string | null };
    groups: Array<{
      name: string;
      statistics: Array<{ name: string; value: string | number | null }>;
    }>;
  }>;
}

export async function fetchAPISportsPlayerStatistics(playerId: string, season: string): Promise<APISportsPlayerStatistics[]> {
  const data = await apiSportsFetch<APISportsPlayerStatistics[]>('players/statistics', {
    id: playerId,
    season,
  });
  return data || [];
}

export interface APISportsGameEvent {
  quarter: number | null;
  minute: string | null;
  team: { id: number; name: string; logo: string | null } | null;
  player: { id: number; name: string } | null;
  type: string | null;
  comment: string | null;
}

export async function fetchAPISportsGameEvents(gameId: string): Promise<APISportsGameEvent[]> {
  const data = await apiSportsFetch<APISportsGameEvent[]>('games/events', {
    id: gameId,
  });
  return data || [];
}

export interface APISportsGameTeamStats {
  team: { id: number; name: string; logo: string | null };
  statistics: Array<{ name: string; value: string | number | null }>;
}

export async function fetchAPISportsGameTeamStats(gameId: string): Promise<APISportsGameTeamStats[]> {
  const data = await apiSportsFetch<APISportsGameTeamStats[]>('games/statistics/teams', {
    id: gameId,
  });
  return data || [];
}

export interface APISportsGamePlayerStats {
  team: { id: number; name: string; logo: string | null };
  groups: Array<{
    name: string;
    players: Array<{
      player: { id: number; name: string };
      statistics: Array<{ name: string; value: string | number | null }>;
    }>;
  }>;
}

export async function fetchAPISportsGamePlayerStats(gameId: string): Promise<APISportsGamePlayerStats[]> {
  const data = await apiSportsFetch<APISportsGamePlayerStats[]>('games/statistics/players', {
    id: gameId,
  });
  return data || [];
}

export interface APISportsOdds {
  league: { id: number; name: string; season: string };
  game: { id: number; date: string };
  bookmakers: Array<{
    id: number;
    name: string;
    bets: Array<{
      id: number;
      name: string;
      values: Array<{ value: string; odd: string }>;
    }>;
  }>;
}

export async function fetchAPISportsOdds(gameId: string): Promise<APISportsOdds[]> {
  const data = await apiSportsFetch<APISportsOdds[]>('odds', {
    game: gameId,
  });
  return data || [];
}

export async function fetchAPISportsOddsBySeasonWeek(
  season: string,
  opts?: { bookmaker?: string; sport?: 'NFL' | 'NCAAF' }
): Promise<APISportsOdds[]> {
  const params: Record<string, string> = { league: resolveLeagueId(opts?.sport), season };
  if (opts?.bookmaker) params.bookmaker = opts.bookmaker;
  const data = await apiSportsFetch<APISportsOdds[]>('odds', params);
  return data || [];
}

export interface APISportsBookmaker {
  id: number;
  name: string;
}

export async function fetchAPISportsBookmakers(): Promise<APISportsBookmaker[]> {
  const data = await apiSportsFetch<APISportsBookmaker[]>('odds/bookmakers');
  return data || [];
}

export interface APISportsBetType {
  id: number;
  name: string;
}

export async function fetchAPISportsBetTypes(): Promise<APISportsBetType[]> {
  const data = await apiSportsFetch<APISportsBetType[]>('odds/bets');
  return data || [];
}

export interface APISportsLeague {
  id: number;
  name: string;
  season: string | null;
  logo: string | null;
  country: { name: string; code: string | null; flag: string | null } | null;
}

export async function fetchAPISportsLeagues(): Promise<APISportsLeague[]> {
  const data = await apiSportsFetch<APISportsLeague[]>('leagues');
  return data || [];
}

export async function fetchAPISportsSeasons(): Promise<number[]> {
  const data = await apiSportsFetch<number[]>('seasons');
  return data || [];
}

export async function fetchAPISportsTimezones(): Promise<string[]> {
  const data = await apiSportsFetch<string[]>('timezone');
  return data || [];
}

export async function fetchAPISportsGamesByDate(date: string, opts?: { sport?: 'NFL' | 'NCAAF' }): Promise<APISportsGame[]> {
  const data = await apiSportsFetch<APISportsGame[]>('games', {
    league: resolveLeagueId(opts?.sport),
    date,
  });
  return data || [];
}

export async function fetchAPISportsH2H(team1Id: string, team2Id: string): Promise<APISportsGame[]> {
  const data = await apiSportsFetch<APISportsGame[]>('games', {
    h2h: `${team1Id}-${team2Id}`,
  });
  return data || [];
}

export async function fetchAPISportsGamesByTeam(teamId: string, season: string, opts?: { sport?: 'NFL' | 'NCAAF' }): Promise<APISportsGame[]> {
  const data = await apiSportsFetch<APISportsGame[]>('games', {
    league: resolveLeagueId(opts?.sport),
    season,
    team: teamId,
  });
  return data || [];
}

export function getCurrentNFLSeasonForAPISports(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  return month >= 8 ? String(year) : String(year - 1);
}

export async function syncAPISportsInjuriesToDb(opts?: { season?: string; sport?: 'NFL' | 'NCAAF' }): Promise<number> {
  const currentSeason = opts?.season || getCurrentNFLSeasonForAPISports();
  const dbSport = resolveDbSport(opts?.sport)
  let injuries: APISportsInjury[] = [];

  try {
    // The API-Sports NFL injuries endpoint is reliable only with team-based queries.
    injuries = await fetchAPISportsInjuriesViaTeamFanout(currentSeason, { sport: dbSport })
  } catch (error) {
    console.error('[API-Sports] Team-fanout injuries fetch failed:', error)
    return 0
  }

  let synced = 0;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 6 * 60 * 60 * 1000);
  const fanoutByPlayer = new Map<string, InjurySyncFanoutRow>();

  for (const injury of injuries) {
    const row = injury as APISportsInjury & Record<string, unknown>
    const playerIdRaw = row.player?.id ?? (row.player_id as number | string | undefined) ?? null
    const playerNameRaw = row.player?.name ?? (row.player_name as string | undefined) ?? (row.name as string | undefined) ?? null
    const teamIdRaw = row.team?.id ?? (row.team_id as number | string | undefined) ?? null
    const teamNameRaw = row.team?.name ?? (row.team_name as string | undefined) ?? null
    // The vendor ships no `type`; its `description` IS the body part ("Concussion"). Fall through
    // to it so `type` is populated the same way the RI and ESPN writers populate it.
    // No `description` fallback — see the body-part note on `normalizeApiSportsInjuryStatus`.
    const typeRaw = row.type ?? (row.injury as string | null | undefined) ?? null
    const statusRaw = normalizeApiSportsInjuryStatus(
      row.status ?? (row.state as string | null | undefined) ?? null
    )
    const descriptionRaw = row.description ?? (row.details as string | null | undefined) ?? null
    const dateRaw = row.date ?? (row.updated as string | null | undefined) ?? null

    if (!playerIdRaw && !playerNameRaw) {
      continue
    }

    const playerId = playerIdRaw != null ? String(playerIdRaw) : null
    const playerName = (playerNameRaw || '').trim() || `Unknown ${playerId || 'player'}`
    const teamId = teamIdRaw != null ? String(teamIdRaw) : null
    const team = apiSportsTeamKey(teamNameRaw || null, dbSport)
    /*
     * 🛑 KEYED ON THE PLAYER, NEVER ON ARRAY POSITION.
     *
     * The live payload carries NO top-level `id` — the documented response is player / team /
     * date / status / description and nothing else — so the old fallback fired on every row, and
     * it ended in `:${index}`, the row's position in that team's injury list. Position shifts
     * whenever a team-mate above you recovers, so the same player got a NEW externalId on the
     * next run and the upsert INSERTED instead of updating.
     *
     * MEASURED IN PRODUCTION 2026-09-08: 2,953 NFL `api_sports` rows across 450 distinct players
     * — 6.6 rows each, 21 for the worst — with keys reading `14653:1:2026-03-02:0`, `...:1`,
     * `...:2`. The unique key (sport, externalId, source) worked perfectly on a key that was
     * never stable, so nothing ever errored and the table just grew.
     *
     * The player id IS stable and IS present, and is what the Rolling Insights writer already
     * keys on for exactly this reason. Name is the fallback only when the vendor omits the id.
     *
     * ⚠ ONE ROW PER PLAYER PER SPORT, so a second simultaneous injury overwrites the first. That
     * matches the RI writer's behaviour and the read port's "freshest row per player" contract;
     * do not "fix" it by putting the body part or the date back in the key, which is how the
     * duplicates above happened.
     */
    const externalId = playerId ?? `name:${playerName.toLowerCase()}`
    const parsedDate = dateRaw ? new Date(String(dateRaw)) : null
    const safeDate = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null

    try {
      await prisma.sportsInjury.upsert({
        where: {
          sport_externalId_source: {
            sport: dbSport,
            externalId,
            source: 'api_sports',
          },
        },
        update: {
          playerName,
          playerId,
          team,
          teamId,
          type: typeRaw,
          status: statusRaw,
          description: descriptionRaw,
          date: safeDate,
          season: parseInt(currentSeason),
          fetchedAt: now,
          expiresAt,
        },
        create: {
          sport: dbSport,
          externalId,
          playerName,
          playerId,
          team,
          teamId,
          type: typeRaw,
          status: statusRaw,
          description: descriptionRaw,
          date: safeDate,
          season: parseInt(currentSeason),
          source: 'api_sports',
          fetchedAt: now,
          expiresAt,
        },
      });
      synced++;
      if (shouldIncludeInjuryInFanoutBatch(statusRaw)) {
        const k = playerName.trim().toLowerCase();
        if (k) {
          fanoutByPlayer.set(k, {
            playerName,
            team,
            status: statusRaw ?? '',
            type: typeRaw ?? null,
            description: descriptionRaw ?? null,
          });
        }
      }
    } catch (err) {
      console.error(`[API-Sports] Failed to sync injury for ${playerName}:`, err);
    }
  }

  console.log(`[API-Sports] Synced ${synced}/${injuries.length} injuries`);
  if (dbSport === 'NFL' && fanoutByPlayer.size > 0) {
    const injuriesPayload = [...fanoutByPlayer.values()];
    void import('@/lib/realtime-events/injurySyncFanout')
      .then((m) => m.fanoutInjurySyncBatch({ sport: 'NFL', injuries: injuriesPayload }))
      .catch(() => {});
  }
  return synced;
}

export async function syncAPISportsTeamsToDb(opts?: { season?: string; sport?: 'NFL' | 'NCAAF' }): Promise<number> {
  const currentSeason = opts?.season || getCurrentNFLSeasonForAPISports()
  const dbSport = resolveDbSport(opts?.sport)
  let teams: APISportsTeam[];

  try {
    teams = await fetchAPISportsTeams(currentSeason, { sport: dbSport });
  } catch (error) {
    console.error('[API-Sports] Failed to fetch teams:', error);
    return 0;
  }

  let synced = 0;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  for (const team of teams) {
    const abbrev = apiSportsTeamKey(team.name, dbSport);

    try {
      await prisma.sportsTeam.upsert({
        where: {
          sport_externalId_source: {
            sport: dbSport,
            externalId: String(team.id),
            source: 'api_sports',
          },
        },
        update: {
          name: team.name,
          shortName: abbrev,
          city: team.city,
          logo: team.logo,
          fetchedAt: now,
          expiresAt,
        },
        create: {
          sport: dbSport,
          externalId: String(team.id),
          name: team.name,
          shortName: abbrev,
          city: team.city,
          logo: team.logo,
          source: 'api_sports',
          fetchedAt: now,
          expiresAt,
        },
      });
      synced++;
    } catch (err) {
      console.error(`[API-Sports] Failed to sync team ${team.name}:`, err);
    }
  }

  console.log(`[API-Sports] Synced ${synced}/${teams.length} ${dbSport} teams`);
  return synced;
}

export async function syncAPISportsGamesToDb(opts?: { season?: string; sport?: 'NFL' | 'NCAAF' }): Promise<number> {
  const currentSeason = opts?.season || getCurrentNFLSeasonForAPISports();
  const dbSport = resolveDbSport(opts?.sport)
  let games: APISportsGame[];

  if (isApiSportsPlanBlocked(dbSport, currentSeason)) {
    /*
     * Silent on purpose. Once the plan has refused this season it refuses it every time,
     * and this runs on the fast tier — so a line here would reproduce the every-two-minutes
     * noise the cooldown exists to remove. The refusal is announced once, below.
     */
    return 0;
  }

  try {
    games = await fetchAPISportsGames(currentSeason, { sport: dbSport });
  } catch (error) {
    if (isApiSportsPlanError(error)) {
      markApiSportsPlanBlocked(dbSport, currentSeason);
      console.warn(
        `[API-Sports] ${dbSport} ${currentSeason} season-wide query is not on the current plan — ` +
          `pausing it for ${PLAN_BLOCK_COOLDOWN_MS / 3_600_000}h. ` +
          `Date- and week-scoped calls are unaffected and still write rows.`,
      );
      return 0;
    }
    console.error('[API-Sports] Failed to fetch games:', error);
    return 0;
  }

  let synced = 0;
  /*
   * ⚠ A PER-ROW FAILURE MUST NOT BE ABLE TO FLOOD THE LOG, WHATEVER CAUSES IT.
   *
   * Measured 2026-09-10: API-Sports returned NCAAF fixtures whose away team had an id
   * but no NAME, every one failed the non-null `awayTeam` column, and the handler below
   * passed the whole Prisma error to `console.error` — which embeds the ENTIRE upsert
   * invocation, `where` + `update` + `create`, per game. That saturated Railway's
   * 500 logs/sec replica limit and dropped 6,008 messages in a burst.
   *
   * 🛑 THE DROPPED MESSAGES ARE THE REAL DAMAGE, NOT THE FAILED ROWS. Everything else on
   * the replica went with them, so an absence in these logs stopped being evidence of
   * anything — three unrelated checks could not be cleared while this was running.
   *
   * So the cap is on the MECHANISM, not on this one cause: whatever fails next gets the
   * same first-N-then-count treatment, and only the error's first line is printed.
   */
  const MAX_LOGGED_FAILURES = 5;
  let failed = 0;
  let unwritable = 0;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 60 * 1000);

  for (const g of games) {
    const homeTeam = apiSportsTeamKey(g.teams.home.name, dbSport) || g.teams.home.name;
    const awayTeam = apiSportsTeamKey(g.teams.away.name, dbSport) || g.teams.away.name;

    // Guaranteed-to-fail rows are skipped, not attempted. See `isSyncableGameRow`.
    if (!isSyncableGameRow(g)) {
      unwritable++;
      continue;
    }
    const weekNum = g.game.week ? parseInt(g.game.week.replace(/\D/g, '')) || null : null;
    /*
     * ⚠ API-Sports' `status.long` IS A DIALECT NOTHING DOWNSTREAM SPEAKS. It emits
     * "Not Started", "First Quarter", "Finished", "After Over Time" — while the
     * live-scoring cadence engine and every "is this game over?" check read the
     * canonical vocabulary. An unrecognised value falls through to `scheduled`,
     * so a game that had kicked off, and a game that had ENDED, both read as
     * not-yet-started: the cadence never reaches live, and never stops.
     *
     * `short` is closer (NS/Q1/FT) but still a third dialect. Normalising at the
     * WRITE boundary means this table holds one vocabulary regardless of which
     * feed filled a row — the same contract gameScoreProviders already applies to
     * Rolling Insights, TheSportsDB and CFBD.
     *
     * `normalizeGameStatus` returns null for input it does not recognise rather
     * than guessing. A null status is legible as "we do not know"; "scheduled"
     * would be a claim.
     */
    const gameStatus =
      normalizeGameStatus(g.game.status.short) ?? normalizeGameStatus(g.game.status.long);

    /*
     * ⚠ `stage` WAS FETCHED AND THEN THROWN AWAY, WHICH IS WHY `week` LIED.
     * API-Sports labels the week "Pre Season - 1" and the line above strips it to
     * `1` — the same value regular-season week 1 gets. `stage` is the only thing
     * that tells them apart, and it was already in the payload the whole time.
     */
    const seasonType = normalizeSeasonType(g.game.stage) ?? normalizeSeasonType(g.game.week);

    try {
      await prisma.sportsGame.upsert({
        where: {
          sport_externalId_source: {
            sport: dbSport,
            externalId: String(g.game.id),
            source: 'api_sports',
          },
        },
        update: {
          homeTeam,
          awayTeam,
          homeTeamId: String(g.teams.home.id),
          awayTeamId: String(g.teams.away.id),
          homeScore: g.scores.home.total,
          awayScore: g.scores.away.total,
          status: gameStatus,
          startTime: g.game.date.timestamp ? new Date(g.game.date.timestamp * 1000) : null,
          venue: g.game.venue?.name || null,
          week: weekNum,
          seasonType,
          season: g.league.season ? parseInt(g.league.season) : null,
          fetchedAt: now,
          expiresAt,
        },
        create: {
          sport: dbSport,
          externalId: String(g.game.id),
          homeTeam,
          awayTeam,
          homeTeamId: String(g.teams.home.id),
          awayTeamId: String(g.teams.away.id),
          homeScore: g.scores.home.total,
          awayScore: g.scores.away.total,
          status: gameStatus,
          startTime: g.game.date.timestamp ? new Date(g.game.date.timestamp * 1000) : null,
          venue: g.game.venue?.name || null,
          week: weekNum,
          seasonType,
          season: g.league.season ? parseInt(g.league.season) : null,
          source: 'api_sports',
          fetchedAt: now,
          expiresAt,
        },
      });
      synced++;
    } catch (err) {
      failed++;
      // First line only. Passing the error object prints the whole Prisma invocation.
      if (failed <= MAX_LOGGED_FAILURES) {
        const reason = (err instanceof Error ? err.message : String(err)).split('\n')[0].slice(0, 200);
        console.error(`[API-Sports] Failed to sync game ${g.game.id}: ${reason}`);
      } else if (failed === MAX_LOGGED_FAILURES + 1) {
        console.error(`[API-Sports] Further game sync failures suppressed; total reported at the end.`);
      }
    }
  }

  console.log(
    `[API-Sports] Synced ${synced}/${games.length} ${dbSport} games` +
      (unwritable ? ` (${unwritable} skipped: missing team name)` : '') +
      (failed ? ` (${failed} failed)` : ''),
  );
  return synced;
}

export async function syncAPISportsPlayersToIdentityMap(opts?: { season?: string; sport?: 'NFL' | 'NCAAF' }): Promise<{ linked: number; created: number }> {
  const currentSeason = opts?.season || getCurrentNFLSeasonForAPISports();
  const dbSport = resolveDbSport(opts?.sport)
  let linked = 0;
  let created = 0;

  const teams = await prisma.sportsTeam.findMany({
    where: { sport: dbSport, source: 'api_sports' },
    select: { externalId: true, shortName: true, name: true },
  });

  const BATCH_SIZE = 4;
  for (let i = 0; i < teams.length; i += BATCH_SIZE) {
    const batch = teams.slice(i, i + BATCH_SIZE);

    const batchResults = await Promise.allSettled(
      batch.map(async (team) => {
        let players: APISportsPlayer[];
        try {
          players = await fetchAPISportsPlayers(team.externalId, currentSeason);
        } catch (err) {
          console.error(`[API-Sports] Failed to fetch players for ${team.name}:`, err);
          return { linked: 0, created: 0 };
        }

        let batchLinked = 0;
        let batchCreated = 0;

        for (const p of players) {
          const normalizedName = normalizePlayerName(p.name);
          const position = normalizePosition(p.position || p.group);
          const teamAbbrev = apiSportsTeamKey(p.team?.name || team.name, dbSport);

          const candidates = await prisma.playerIdentityMap.findMany({
            where: { normalizedName, sport: dbSport },
          });

          if (candidates.length === 1) {
            await prisma.playerIdentityMap.update({
              where: { id: candidates[0].id },
              data: {
                apiSportsId: String(p.id),
                currentTeam: teamAbbrev,
                lastSyncedAt: new Date(),
              },
            });
            batchLinked++;
          } else if (candidates.length > 1) {
            const match = candidates.find((c: { position: string | null; currentTeam: string | null }) => {
              const posMatch = !position || !c.position || normalizePosition(c.position) === position;
              const teamMatch = !teamAbbrev || !c.currentTeam || normalizeTeamAbbrev(c.currentTeam) === teamAbbrev;
              return posMatch && teamMatch;
            });
            if (match) {
              await prisma.playerIdentityMap.update({
                where: { id: match.id },
                data: {
                  apiSportsId: String(p.id),
                  currentTeam: teamAbbrev,
                  lastSyncedAt: new Date(),
                },
              });
              batchLinked++;
            }
          } else {
            await prisma.playerIdentityMap.create({
              data: {
                canonicalName: p.name,
                normalizedName,
                position,
                currentTeam: teamAbbrev,
                apiSportsId: String(p.id),
                sport: dbSport,
                lastSyncedAt: new Date(),
              },
            });
            batchCreated++;
          }
        }

        return { linked: batchLinked, created: batchCreated };
      })
    );

    for (const result of batchResults) {
      if (result.status === 'fulfilled') {
        linked += result.value.linked;
        created += result.value.created;
      }
    }
  }

  console.log(`[API-Sports] ${dbSport} identity sync: ${linked} linked, ${created} created`);
  return { linked, created };
}

export interface APISportsPlayerSeasonStatsSyncOptions {
  season?: string;
  sport?: 'NFL' | 'NCAAF';
  apply?: boolean;
  limitPlayers?: number;
  requireIdentity?: boolean;
}

export interface APISportsPlayerSeasonStatsSyncSample {
  playerId: string;
  playerName: string;
  team: string | null;
  position: string | null;
  hasIdentity: boolean;
  fantasyPoints: number | null;
  fantasyPointsPerGame: number | null;
  gamesPlayed: number | null;
}

export interface APISportsPlayerSeasonStatsSyncSummary {
  sport: 'NFL' | 'NCAAF';
  season: string;
  apply: boolean;
  requireIdentity: boolean;
  playersScanned: number;
  playerStatsFetched: number;
  statsRowsAvailable: number;
  rowsInserted: number;
  rowsUpdated: number;
  rowsSkippedMissingIdentity: number;
  rowsSkippedNoStats: number;
  rowsSkippedNoPlayerId: number;
  endpointSuccesses: number;
  endpointFailures: number;
  identityMapGapSamples: Array<{ playerId: string; playerName: string; team: string | null }>;
  sampleRecords: APISportsPlayerSeasonStatsSyncSample[];
}

function toStatKey(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function toStatValue(value: string | number | null): string | number | null {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const numeric = Number.parseFloat(trimmed.replace(/,/g, ''));
  if (Number.isFinite(numeric) && /^-?\d+(?:\.\d+)?$/.test(trimmed.replace(/,/g, ''))) {
    return numeric;
  }
  return trimmed;
}

function pickNumericFromMap(
  statsMap: Record<string, string | number | null>,
  aliases: string[]
): number | null {
  for (const alias of aliases) {
    const key = toStatKey(alias);
    const value = statsMap[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

function normalizeAPISportsPlayerStatistics(rows: APISportsPlayerStatistics[]) {
  const teams: Array<{
    teamId: string;
    teamName: string;
    groups: Record<string, Record<string, string | number | null>>;
  }> = [];
  const flattened: Record<string, string | number | null> = {};
  const flatByName: Record<string, string | number | null> = {};

  for (const row of rows) {
    for (const teamBlock of row.teams || []) {
      const groups: Record<string, Record<string, string | number | null>> = {};
      for (const group of teamBlock.groups || []) {
        const groupKey = toStatKey(group.name || 'unknown_group');
        const groupStats: Record<string, string | number | null> = {};
        for (const stat of group.statistics || []) {
          const statKey = toStatKey(stat.name || 'unknown_stat');
          const statValue = toStatValue(stat.value ?? null);
          groupStats[statKey] = statValue;
          flattened[`${groupKey}.${statKey}`] = statValue;
          flatByName[statKey] = statValue;
        }
        groups[groupKey] = groupStats;
      }

      teams.push({
        teamId: String(teamBlock.team?.id ?? ''),
        teamName: String(teamBlock.team?.name ?? '').trim(),
        groups,
      });
    }
  }

  const gamesPlayed = pickNumericFromMap(flatByName, ['games', 'games played', 'gp']);
  const fantasyPoints = pickNumericFromMap(flatByName, ['fantasy points', 'dk fantasy points', 'fanduel fantasy points']);
  const fantasyPointsPerGame = pickNumericFromMap(flatByName, ['fantasy points per game', 'dk fantasy points per game']);

  return {
    teams,
    flattened,
    gamesPlayed,
    fantasyPoints,
    fantasyPointsPerGame,
  };
}

export async function syncAPISportsPlayerSeasonStatsToDb(
  opts: APISportsPlayerSeasonStatsSyncOptions = {}
): Promise<APISportsPlayerSeasonStatsSyncSummary> {
  const season = opts.season || getCurrentNFLSeasonForAPISports();
  const sport = resolveDbSport(opts.sport);
  const apply = opts.apply === true;
  const requireIdentity = opts.requireIdentity !== false;
  const limitPlayers = opts.limitPlayers && opts.limitPlayers > 0 ? opts.limitPlayers : null;

  const summary: APISportsPlayerSeasonStatsSyncSummary = {
    sport,
    season,
    apply,
    requireIdentity,
    playersScanned: 0,
    playerStatsFetched: 0,
    statsRowsAvailable: 0,
    rowsInserted: 0,
    rowsUpdated: 0,
    rowsSkippedMissingIdentity: 0,
    rowsSkippedNoStats: 0,
    rowsSkippedNoPlayerId: 0,
    endpointSuccesses: 0,
    endpointFailures: 0,
    identityMapGapSamples: [],
    sampleRecords: [],
  };

  const [teamsFromDb, identityRows] = await Promise.all([
    prisma.sportsTeam.findMany({
      where: { sport, source: 'api_sports' },
      select: { externalId: true, name: true, shortName: true },
    }),
    prisma.playerIdentityMap.findMany({
      where: { sport },
      select: {
        apiSportsId: true,
        normalizedName: true,
        currentTeam: true,
        position: true,
      },
    }),
  ]);

  const identityByApiSportsId = new Map<string, (typeof identityRows)[number]>();
  const identityByNormalizedName = new Map<string, Array<(typeof identityRows)[number]>>();
  for (const row of identityRows) {
    if (row.apiSportsId) identityByApiSportsId.set(String(row.apiSportsId), row);
    const key = (row.normalizedName || '').trim();
    if (!key) continue;
    const list = identityByNormalizedName.get(key) || [];
    list.push(row);
    identityByNormalizedName.set(key, list);
  }

  let teams = teamsFromDb;
  if (teams.length === 0) {
    try {
      const fetchedTeams = await fetchAPISportsTeams(season, { sport });
      teams = fetchedTeams.map((team) => ({
        externalId: String(team.id),
        name: team.name,
        shortName: apiSportsTeamKey(team.name, sport),
      }));
    } catch {
      teams = [];
    }
  }

  if (teams.length === 0) {
    return summary;
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + 6 * 60 * 60 * 1000);

  outer: for (const team of teams) {
    let players: APISportsPlayer[] = [];
    try {
      players = await fetchAPISportsPlayers(String(team.externalId), season);
      summary.endpointSuccesses += 1;
    } catch {
      summary.endpointFailures += 1;
      continue;
    }

    for (const player of players) {
      if (limitPlayers != null && summary.playersScanned >= limitPlayers) break outer;

      const playerId = String(player.id ?? '').trim();
      const playerName = String(player.name ?? '').trim();
      const normalizedName = normalizePlayerName(playerName);
      const position = normalizePosition(player.position || player.group);
      const apiTeam = apiSportsTeamKey(player.team?.name || team.name, sport);

      summary.playersScanned += 1;
      if (!playerId || !playerName) {
        summary.rowsSkippedNoPlayerId += 1;
        continue;
      }

      let identity = identityByApiSportsId.get(playerId) || null;
      if (!identity && normalizedName) {
        const candidates = identityByNormalizedName.get(normalizedName) || [];
        if (candidates.length === 1) identity = candidates[0];
      }

      if (!identity && requireIdentity) {
        summary.rowsSkippedMissingIdentity += 1;
        if (summary.identityMapGapSamples.length < 25) {
          summary.identityMapGapSamples.push({
            playerId,
            playerName,
            team: apiTeam,
          });
        }
        continue;
      }

      let statRows: APISportsPlayerStatistics[] = [];
      try {
        statRows = await fetchAPISportsPlayerStatistics(playerId, season);
        summary.endpointSuccesses += 1;
      } catch {
        summary.endpointFailures += 1;
        continue;
      }

      if (!Array.isArray(statRows) || statRows.length === 0) {
        summary.rowsSkippedNoStats += 1;
        continue;
      }

      summary.playerStatsFetched += 1;
      summary.statsRowsAvailable += statRows.length;

      const normalized = normalizeAPISportsPlayerStatistics(statRows);
      const teamForRow = identity?.currentTeam || apiTeam;
      const positionForRow = position || identity?.position || null;
      const key = {
        sport_playerId_season_seasonType_source: {
          sport,
          playerId,
          season,
          seasonType: 'regular',
          source: 'api_sports',
        },
      } as const;

      const existing = await prisma.playerSeasonStats.findUnique({
        where: {
          sport_playerId_season_seasonType_source: key.sport_playerId_season_seasonType_source,
        },
        select: { id: true },
      });

      if (!apply) {
        if (existing) summary.rowsUpdated += 1;
        else summary.rowsInserted += 1;
      } else {
        await prisma.playerSeasonStats.upsert({
          where: key,
          update: {
            playerName,
            position: positionForRow,
            team: teamForRow,
            stats: {
              provider: 'api_sports',
              sport,
              season,
              fetchedAt: now.toISOString(),
              teams: normalized.teams,
              flattened: normalized.flattened,
            } as object,
            gamesPlayed: normalized.gamesPlayed != null ? Math.round(normalized.gamesPlayed) : null,
            fantasyPoints: normalized.fantasyPoints,
            fantasyPointsPerGame: normalized.fantasyPointsPerGame,
            fetchedAt: now,
            expiresAt,
          },
          create: {
            sport,
            playerId,
            playerName,
            season,
            seasonType: 'regular',
            position: positionForRow,
            team: teamForRow,
            stats: {
              provider: 'api_sports',
              sport,
              season,
              fetchedAt: now.toISOString(),
              teams: normalized.teams,
              flattened: normalized.flattened,
            } as object,
            gamesPlayed: normalized.gamesPlayed != null ? Math.round(normalized.gamesPlayed) : null,
            fantasyPoints: normalized.fantasyPoints,
            fantasyPointsPerGame: normalized.fantasyPointsPerGame,
            source: 'api_sports',
            fetchedAt: now,
            expiresAt,
          },
        });
        if (existing) summary.rowsUpdated += 1;
        else summary.rowsInserted += 1;
      }

      if (summary.sampleRecords.length < 20) {
        summary.sampleRecords.push({
          playerId,
          playerName,
          team: teamForRow,
          position: positionForRow,
          hasIdentity: Boolean(identity),
          fantasyPoints: normalized.fantasyPoints,
          fantasyPointsPerGame: normalized.fantasyPointsPerGame,
          gamesPlayed: normalized.gamesPlayed,
        });
      }
    }
  }

  return summary;
}

/**
 * A game row is syncable only if BOTH team names survive normalization, because `homeTeam` and
 * `awayTeam` are non-null columns — a fixture missing either can never be written, and attempting
 * it buys one guaranteed exception per game.
 *
 * ⚠ TEST THE NORMALIZED VALUE, NOT THE RAW FIELD. `teamNameToAbbrev(name) || name` is what the
 * upsert stores, so a row whose raw name is present but normalizes to empty is still unwritable.
 * Checking `g.teams.away.name` alone would pass a row the database then rejects.
 *
 * Observed 2026-09-10: API-Sports returned NCAAF fixtures whose away team carried an `id` (`902`)
 * and no `name`. Every one failed the column, and the old handler logged the entire Prisma
 * invocation per game — 6,008 log messages dropped to Railway's replica rate limit in one burst.
 * Same shape as `isSyncableStandingRow` below, and the same reason.
 */
export function isSyncableGameRow(g: APISportsGame | null | undefined): boolean {
  const home = g?.teams?.home?.name;
  const away = g?.teams?.away?.name;
  if (!home || !away) return false;
  return Boolean((teamNameToAbbrev(home) || home) && (teamNameToAbbrev(away) || away));
}

/**
 * A standings row is syncable only if it carries the two fields the upsert dereferences without
 * guarding: `team.name` (read outside the per-row try, so an undefined `team` crashed the whole
 * loop) and `points` (read as `points.for`/`points.against` inside). API-Sports has returned rows
 * missing either in production; those are skipped rather than crashing the sync.
 */
export function isSyncableStandingRow(s: APISportsStanding | null | undefined): boolean {
  return Boolean(s?.team?.name && s?.points);
}

export async function syncAPISportsStandingsToDb(opts?: { season?: string; sport?: 'NFL' | 'NCAAF' }): Promise<number> {
  const currentSeason = opts?.season || getCurrentNFLSeasonForAPISports();
  const dbSport = resolveDbSport(opts?.sport)
  let standings: APISportsStanding[];

  try {
    standings = await fetchAPISportsStandings(currentSeason, { sport: dbSport });
  } catch (error) {
    console.error('[API-Sports] Failed to fetch standings:', error);
    return 0;
  }

  let synced = 0;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 6 * 60 * 60 * 1000);

  let skipped = 0;
  for (const s of standings) {
    // The APISportsStanding type declares `team` and `points` as required, but production rows
    // from API-Sports have arrived without them (partial free-plan data / provider hiccups).
    // Two crashes resulted: `s.team.name` here is OUTSIDE the try below, so an undefined `team`
    // threw uncaught and aborted the ENTIRE loop (every remaining standing lost); `s.points.for`
    // inside threw per row (`Cannot read properties of undefined (reading 'for')`, ~100 in a
    // single import-standings run). Skip malformed rows so one bad row can't abort the sync.
    if (!isSyncableStandingRow(s)) {
      skipped++;
      continue;
    }
    const teamAbbrev = apiSportsTeamKey(s.team.name, dbSport) || s.team.name;

    try {
      const cacheKey = `${dbSport}:standings:${currentSeason}:${teamAbbrev}`;
      await (prisma.sportsDataCache as any).upsert({
        where: { cacheKey },
        update: {
          data: {
            team: teamAbbrev,
            teamName: s.team.name,
            logo: s.team.logo,
            position: s.position,
            won: s.won,
            lost: s.lost,
            tied: s.tied,
            pointsFor: s.points.for,
            pointsAgainst: s.points.against,
            conference: s.group?.conference || null,
            division: s.group?.name || null,
            season: currentSeason,
            sport: dbSport,
          } as object,
          expiresAt,
        },
        create: {
          cacheKey,
          data: {
            team: teamAbbrev,
            teamName: s.team.name,
            logo: s.team.logo,
            position: s.position,
            won: s.won,
            lost: s.lost,
            tied: s.tied,
            pointsFor: s.points.for,
            pointsAgainst: s.points.against,
            conference: s.group?.conference || null,
            division: s.group?.name || null,
            season: currentSeason,
            sport: dbSport,
          } as object,
          expiresAt,
        },
      });
      synced++;
    } catch (err) {
      console.error(`[API-Sports] Failed to sync standing for ${s.team.name}:`, err);
    }
  }

  console.log(
    `[API-Sports] Synced ${synced}/${standings.length} ${dbSport} standings` +
      (skipped > 0 ? ` (${skipped} malformed rows skipped)` : ''),
  );
  return synced;
}

export async function getAPISportsGameDetail(gameId: string): Promise<{
  events: APISportsGameEvent[];
  teamStats: APISportsGameTeamStats[];
  playerStats: APISportsGamePlayerStats[];
}> {
  const [events, teamStats, playerStats] = await Promise.all([
    fetchAPISportsGameEvents(gameId).catch(() => [] as APISportsGameEvent[]),
    fetchAPISportsGameTeamStats(gameId).catch(() => [] as APISportsGameTeamStats[]),
    fetchAPISportsGamePlayerStats(gameId).catch(() => [] as APISportsGamePlayerStats[]),
  ]);

  return { events, teamStats, playerStats };
}

export interface APISportsOddsSyncSummary {
  sport: 'NFL' | 'NCAAF';
  gamesConsidered: number;
  gamesFetched: number;
  rowsUpserted: number;
  endpointFailures: number;
  /** Games whose stored line is still recent enough that no request was spent. */
  gamesCurrent: number;
  /** Games that were due but not asked about, because the day's requests ran out or are kept for the NFL. */
  gamesWaiting: number;
  /** Union of every bet name no alias matched, deduped. Empty is the healthy state. */
  unrecognizedBets: string[];
}

/**
 * Sync betting markets for UPCOMING games into `game_odds`.
 *
 * 🛑 DRIVEN BY THE DATABASE, NOT BY A PROVIDER LISTING, AND THE VENDOR DOCS MAKE
 * THAT THE ONLY VALID SHAPE. `/odds` documents `game` as a REQUIRED parameter —
 * "This endpoint requires at least one of theses parameters : game". So a
 * season-wide odds pull is not merely expensive, it is not a supported request.
 *
 * ⚠ `fetchAPISportsOddsBySeasonWeek` (above) sends `league` + `season` and NO
 * `game`, so by that contract it cannot succeed. It has zero callers and is left
 * alone here rather than deleted in a change about something else — but do not
 * reach for it, and do not "fix" this function to use it.
 *
 * Bounded three ways, because this shares a 300/hr, 7500/day budget with the
 * schedule, score and standings crons that the product depends on far more:
 *   - only games starting inside `withinDays` — default 7, which is the vendor's
 *     own limit, not a guess: "We provide pre-match odds between 1 and 7 days
 *     before the game." A wider window spends calls on games that have no odds.
 *   - only games not already finished
 *   - a hard `maxGames` ceiling per run
 * A typical NFL week is ~16 games, so a run costs ~16 calls. That is the reason
 * odds got wired and `syncAPISportsPlayerSeasonStatsToDb` deliberately did not:
 * the latter is one call PER PLAYER (~1,700), which would starve this budget.
 *
 * Failures are per game and never abort the run — the same lesson
 * `syncAPISportsStandingsToDb` records after one malformed row lost an entire sync.
 */
/**
 * Default odds window per sport.
 *
 * NFL: 7 days is the vendor's documented pre-match odds window ("between 1 and 7 days before the
 * game"), and a full NFL week is ~16 games, so 24 covers the slate with room.
 *
 * NCAAF is SHORTER AND WIDER on purpose. API-Sports carries every college division: 177 NCAAF
 * games sat inside the 7-day window on 2026-11-22. With the NFL defaults only the first 24 by
 * kickoff would be fetched, so most of a Saturday slate would never get a line. 48 hours still
 * covers the one surface that shows college odds (the Today strip looks 24h ahead) and keeps a
 * Saturday to one bounded sweep an hour; the cap is sized to a full Saturday.
 *
 * These bound which games are CONSIDERED. How often each one is asked about is `lib/odds/oddsRefreshPolicy.ts`,
 * because the account allows about 100 requests a day, not the 300 an hour this note once assumed. College stops
 * first, so a full Saturday cannot take the NFL's share.
 */
export const API_SPORTS_ODDS_WINDOW = {
  NFL: { withinDays: 7, maxGames: 24 },
  NCAAF: { withinDays: 2, maxGames: 160 },
} as const;

/**
 * Sports the hourly `?odds=1` cron syncs. No `sport` param means both, NFL first so a tight run
 * budget cuts college rather than the NFL. An explicit param narrows it: `NFL`, `NCAAF`, or `all`.
 */
export function apiSportsOddsSportsFor(param: string | null | undefined): Array<'NFL' | 'NCAAF'> {
  const p = (param ?? '').trim().toUpperCase();
  if (p === '' || p === 'ALL') return ['NFL', 'NCAAF'];
  if (p === 'NCAAF') return ['NCAAF'];
  return ['NFL'];
}

/** In-process only: losing it on a restart costs one extra request per unpriced game. */
const emptyOddsCheckedAt = new Map<string, Date>();

export async function syncAPISportsGameOddsToDb(opts?: {
  season?: string;
  sport?: 'NFL' | 'NCAAF';
  withinDays?: number;
  maxGames?: number;
}): Promise<APISportsOddsSyncSummary> {
  const dbSport = resolveDbSport(opts?.sport);
  const season = opts?.season || getCurrentNFLSeasonForAPISports();
  const defaults = API_SPORTS_ODDS_WINDOW[dbSport === 'NCAAF' ? 'NCAAF' : 'NFL'];
  const withinDays = opts?.withinDays && opts.withinDays > 0 ? opts.withinDays : defaults.withinDays;
  const maxGames = opts?.maxGames && opts.maxGames > 0 ? opts.maxGames : defaults.maxGames;

  const summary: APISportsOddsSyncSummary = {
    sport: dbSport,
    gamesConsidered: 0,
    gamesFetched: 0,
    rowsUpserted: 0,
    endpointFailures: 0,
    gamesCurrent: 0,
    gamesWaiting: 0,
    unrecognizedBets: [],
  };

  const now = new Date();
  const horizon = new Date(now.getTime() + withinDays * 24 * 60 * 60 * 1000);

  /*
   * A small backward window as well as a forward one, and the vendor supports it:
   * "We keep a 7-day history", so a game that has already kicked off still returns
   * its last pre-match prices. That last quote IS the closing line — the number
   * every post-hoc accuracy check wants — and a cron that only looked forward
   * would drop each game the moment it started, permanently.
   */
  const lookback = new Date(now.getTime() - 12 * 60 * 60 * 1000);

  const games = await prisma.sportsGame.findMany({
    where: {
      sport: dbSport,
      source: 'api_sports',
      startTime: { gte: lookback, lte: horizon },
    },
    select: {
      externalId: true,
      homeTeam: true,
      awayTeam: true,
      season: true,
      week: true,
      seasonType: true,
      startTime: true,
      status: true,
    },
    orderBy: { startTime: 'asc' },
    take: maxGames,
  });

  summary.gamesConsidered = games.length;
  if (games.length === 0) return summary;

  // 1h TTL matches the cron cadence, so a row is never presented as fresh once a
  // fire has been missed.
  const expiresAt = new Date(now.getTime() + 60 * 60 * 1000);
  const unrecognized = new Set<string>();

  const stored = await prisma.gameOdds.groupBy({
    by: ['gameExternalId'],
    where: { sport: dbSport, source: 'api_sports', gameExternalId: { in: games.map((g) => String(g.externalId)) } },
    _max: { fetchedAt: true },
  });
  const lastFetched = new Map(stored.map((r) => [r.gameExternalId, r._max.fetchedAt]));
  const due = games.filter((game) => {
    const key = String(game.externalId);
    const times = [lastFetched.get(key), emptyOddsCheckedAt.get(`${dbSport}:${key}`)].filter((d): d is Date => d != null);
    return isOddsRefreshDue({
      startTime: game.startTime,
      lastFetchedAt: times.length ? new Date(Math.max(...times.map((d) => d.getTime()))) : null,
      now,
      hourly: (apiSportsCallsLeftToday() ?? 0) > ODDS_HOURLY_SWEEP_CALLS,
    });
  });
  summary.gamesCurrent = games.length - due.length;

  for (const [index, game] of due.entries()) {
    const callsLeft = apiSportsCallsLeftToday();
    if (dbSport === 'NCAAF' && callsLeft != null && callsLeft < ODDS_NFL_RESERVE_CALLS) {
      summary.gamesWaiting = due.length - index;
      break;
    }
    let payloads: APISportsOdds[];
    try {
      payloads = await fetchAPISportsOdds(String(game.externalId));
      summary.gamesFetched += 1;
    } catch (error) {
      // Every later game would be refused too, so stop and leave them for the next allowance.
      if (isApiSportsDailyLimitError(error)) {
        summary.gamesWaiting = due.length - index;
        break;
      }
      summary.endpointFailures += 1;
      console.error(`[API-Sports] odds fetch failed for game ${game.externalId}:`, error);
      continue;
    }

    // A game no book has priced writes no row, so remember that it was asked about.
    if (!(payloads || []).some((p) => p?.bookmakers?.length)) {
      emptyOddsCheckedAt.set(`${dbSport}:${game.externalId}`, now);
    }

    for (const payload of payloads || []) {
      for (const bookmaker of payload?.bookmakers || []) {
        let normalized;
        try {
          normalized = normalizeBookmakerOdds(bookmaker, {
            homeTeamName: game.homeTeam,
            awayTeamName: game.awayTeam,
          });
        } catch (error) {
          console.error(`[API-Sports] odds normalize failed for game ${game.externalId}:`, error);
          continue;
        }

        for (const name of normalized.unrecognizedBets) unrecognized.add(name);

        const data = {
          bookmakerName: normalized.bookmakerName,
          // Parenthesised deliberately: the game's own season wins, and the cron's
          // season string is the fallback only when it parses to a real year.
          season: game.season ?? (Number(season) || null),
          week: game.week ?? null,
          seasonType: game.seasonType ?? null,
          commenceTime: game.startTime ?? null,
          spreadHome: normalized.spreadHome,
          spreadHomeOdd: normalized.spreadHomeOdd,
          spreadAwayOdd: normalized.spreadAwayOdd,
          moneylineHome: normalized.moneylineHome,
          moneylineAway: normalized.moneylineAway,
          totalPoints: normalized.totalPoints,
          overOdd: normalized.overOdd,
          underOdd: normalized.underOdd,
          impliedHomeTotal: normalized.impliedHomeTotal,
          impliedAwayTotal: normalized.impliedAwayTotal,
          homeWinProbability: normalized.homeWinProbability,
          unrecognizedBets: normalized.unrecognizedBets as unknown as object,
          /*
           * Only the three markets we model. A book's payload also carries its prop
           * board — touchdown scorers, player interception lines, and the rest of the
           * 361 market types — and AllFantasy reads the betting market as a FORECAST
           * rather than as a betting product, so none of that is ever read and none of
           * it should be warehoused. See `retainPrimaryMarkets`.
           */
          raw: retainPrimaryMarkets(bookmaker) as unknown as object,
          fetchedAt: now,
          expiresAt,
        };

        try {
          await prisma.gameOdds.upsert({
            where: {
              uniq_game_odds_book: {
                sport: dbSport,
                gameExternalId: String(game.externalId),
                source: 'api_sports',
                bookmakerId: normalized.bookmakerId,
              },
            },
            update: data,
            create: {
              sport: dbSport,
              gameExternalId: String(game.externalId),
              source: 'api_sports',
              bookmakerId: normalized.bookmakerId,
              ...data,
            },
          });
          summary.rowsUpserted += 1;
        } catch (error) {
          console.error(`[API-Sports] odds upsert failed for game ${game.externalId}:`, error);
        }
      }
    }
  }

  summary.unrecognizedBets = [...unrecognized];

  console.log(
    `[API-Sports] Synced ${summary.rowsUpserted} ${dbSport} odds rows across ` +
      `${summary.gamesFetched}/${summary.gamesConsidered} games (${summary.gamesCurrent} still current)` +
      (summary.gamesWaiting > 0 ? ` (${summary.gamesWaiting} waiting on the next daily allowance)` : '') +
      (summary.endpointFailures > 0 ? ` (${summary.endpointFailures} fetch failures)` : '') +
      (summary.unrecognizedBets.length > 0
        ? ` — UNRECOGNIZED BET NAMES: ${summary.unrecognizedBets.join(', ')}`
        : ''),
  );

  return summary;
}
