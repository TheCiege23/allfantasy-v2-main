import {
  loadYahooCredential,
  refreshYahooCredential,
  YahooImportConnectionError,
} from '@/lib/yahoo/yahooCredentialStore'
import type {
  YahooImportDraftPick,
  YahooImportLeague,
  YahooImportPayload,
  YahooImportScheduleWeek,
  YahooImportSettings,
  YahooImportTeam,
  YahooImportTransaction,
} from '@/lib/league-import/adapters/yahoo/types'
import { proTeamCode } from '@/lib/player-identity/proFantraxIdentityPlan'
import { resolveYahooConnectedPlayerIds } from './snapshot/yahooSnapshotPlayerIdResolver'
import { yahooProSport } from './yahooProSports'
import {
  isYahooTeamOwnedByCurrentLogin,
  realYahooValue,
  resolveYahooViewerTeam,
  yahooManagerKey,
  yahooOwnTeamKeyInLeague,
  yahooOwnTeamKeysInLeague,
  type YahooViewerSignal,
} from './yahooManagerIdentity'

const YAHOO_API_BASE = 'https://fantasysports.yahooapis.com/fantasy/v2' // db-first-exception: ingestion service endpoint
const YAHOO_LEAGUE_LIST_URL =
  `${YAHOO_API_BASE}/users;use_login=1/games;game_keys=nfl,nba,mlb,nhl/leagues?format=json`
/**
 * Yahoo's `selected_position` slots that are not a starting slot.
 *
 * 🛑 THE BENCH AND INJURED RESERVE ARE DIFFERENT SECTIONS. `reserve_ids` renders
 * as "Injured Reserve" on every surface and the bench is derived as
 * `players − starters − reserve − taxi`, so filing `BN` here empties the bench and
 * reports healthy players as hurt. Same defect ESPN carried; see
 * `EspnLeagueFetchService`'s slot constants for the measurement.
 */
const YAHOO_BENCH_POSITIONS = new Set(['BN', 'BE'])
const YAHOO_IR_POSITIONS = new Set(['IR', 'IL', 'NA', 'DL'])
/**
 * Yahoo baseball/hockey `NA` — "not active", the minor-league stash. It is in `YAHOO_IR_POSITIONS`
 * (it is not a starting slot), but it is not an injury: for MLB/NHL the adapter carries it as the
 * taxi squad. No Yahoo capture exists in `contracts/` to confirm the spelling, so only the exact
 * documented `NA` is read; anything else stays where it was.
 */
const YAHOO_MINORS_POSITION = 'NA'

/**
 * True for Yahoo's injured-reserve family, including the suffixed spellings
 * (`IR+`, `IR-R`, `IL10`, `IL60`) that a bare set membership test misses.
 */
function isYahooReserveSlot(slot: string, sport: string | null): boolean {
  if (!slot) return false
  const s = slot.toUpperCase()
  if (s === 'DL' && sport?.toUpperCase() === 'NFL') return false
  if (YAHOO_IR_POSITIONS.has(s)) return true
  return s.startsWith('IR') || s.startsWith('IL')
}

/**
 * The player's real club, as this importer stores it.
 *
 * NFL keeps Yahoo's abbreviation exactly as before. Basketball, baseball and hockey are written as our own
 * team code, read from the club's full name first: Yahoo's abbreviations are its own ("Anh", "Mon", "Cls"),
 * and a club our registry cannot recognise means the player is never matched to our record of him.
 */
function yahooClubLabel(player: Record<string, any>, sport: string | null | undefined): string | null {
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null)
  const abbreviation = text(player.editorial_team_abbr)
  const pro = yahooProSport(sport)
  const code = pro ? proTeamCode(pro, text(player.editorial_team_full_name)) ?? proTeamCode(pro, abbreviation) : null
  return code ?? abbreviation
}

type YahooApiFetchContext = {
  userId: string
  accessToken: string
  refreshToken: string | null
}

type YahooLeagueLookup = {
  leagueKey: string
  season: number | null
  sport: string | null
  name: string | null
  numTeams: number | null
}

type YahooStandingDetails = {
  playoffSeed?: number | null
  wins: number
  losses: number
  ties: number
  rank: number | null
  pointsFor: number
  pointsAgainst: number | null
  faabBalance: number | null
  clinchedPlayoffs: boolean
  managerId: string
  managerGuid: string | null
  managerName: string
  managerAvatarUrl: string | null
  teamName: string
  logoUrl: string | null
  /** Yahoo marked this team as the signed-in account's. See `yahooManagerIdentity.ts`. */
  isOwnedByCurrentLogin: boolean
}

type YahooTeamMetadata = {
  teamName: string
  logoUrl: string | null
  waiverPriority: number | null
  managerId: string
  managerGuid: string | null
  managerName: string
  managerAvatarUrl: string | null
  isCommissioner: boolean
  /** Strictly Yahoo's own `is_commissioner` — see `isYahooHeadCommissionerManager`. */
  isHeadCommissioner: boolean
  /** Yahoo marked this team as the signed-in account's. See `yahooManagerIdentity.ts`. */
  isOwnedByCurrentLogin: boolean
}

export class YahooApiResponseError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/*
 * Re-exported, not re-declared. It now lives in `lib/yahoo/yahooCredentialStore.ts`
 * beside the credential it describes, and `app/api/leagues/import/discover/route.ts`
 * and `lib/import-os/collector/externalMatchupParity.ts` both branch on
 * `instanceof` — which a second class of the same name fails silently, message
 * intact and connect button never rendered. One class, imported everywhere.
 */
export { YahooImportConnectionError }

export class YahooImportLeagueNotFoundError extends Error {}

function isRecord(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function parseNumber(value: unknown, fallback: number | null = null): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return fallback
}

function parseBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') return value === '1' || value.toLowerCase() === 'true'
  return false
}

/*
 * YAHOO'S JSON NESTING, which every parser below goes through these helpers to read. No live capture
 * exists yet (contracts/yahoo/GAPS.md); the shapes are the ones two published clients read
 * (npm `yahoo-fantasy`, PyPI `yahoo_fantasy_api`):
 *   - an entity with subresources is `[[...metadata], { subresource }, ...]`: a roster player's
 *     `selected_position` and a transaction player's `transaction_data` sit OUTSIDE the inner array;
 *   - `roster`, `scoreboard` and `matchup` hold their collection one level down, under the key "0",
 *     beside their own fields: `roster: { "0": { players }, coverage_type, ... }`;
 *   - settings lists (`roster_positions`, `stats`) are plain arrays, not `{ "0": ..., count }`.
 */
function getYahooProperty(source: unknown, key: string): any {
  if (!source) return undefined
  if (Array.isArray(source)) {
    for (const item of source) {
      if (isRecord(item) && key in item) return item[key]
    }
    return undefined
  }
  if (isRecord(source)) {
    if (key in source) return source[key]
    if (isRecord(source['0']) && key in source['0']) return source['0'][key]
  }
  return undefined
}

function getYahooCollectionItems(source: unknown): any[] {
  if (Array.isArray(source)) return source.filter(Boolean)
  if (!isRecord(source)) return []
  return Object.keys(source)
    .filter((key) => key !== 'count')
    .map((key) => source[key])
    .filter(Boolean)
}

function mergeYahooEntityFragments(wrapper: unknown, entityKey: string): Record<string, any> {
  const entity = isRecord(wrapper) ? wrapper[entityKey] : wrapper
  if (Array.isArray(entity)) {
    const fragments = Array.isArray(entity[0]) ? [...entity[0], ...entity.slice(1)] : entity
    const merged: Record<string, any> = {}
    for (const fragment of fragments) {
      if (isRecord(fragment)) Object.assign(merged, fragment)
    }
    return merged
  }
  if (isRecord(entity)) return { ...entity }
  return {}
}

function getYahooManagers(source: unknown): Array<Record<string, any>> {
  const managers = getYahooProperty(source, 'managers')
  if (Array.isArray(managers)) {
    return managers.flatMap((item) => {
      if (isRecord(item) && Array.isArray(item.manager)) {
        return item.manager.filter(isRecord)
      }
      if (isRecord(item) && isRecord(item.manager)) {
        return [item.manager]
      }
      return isRecord(item) ? [item] : []
    })
  }
  if (isRecord(managers) && Array.isArray(managers.manager)) {
    return managers.manager.filter(isRecord)
  }
  if (isRecord(managers) && isRecord(managers.manager)) {
    return [managers.manager]
  }
  return []
}

function isTruthyProviderFlag(value: unknown): boolean {
  if (value === true) return true
  const normalized = String(value ?? '').trim().toLowerCase()
  return normalized === '1' || normalized === 'true' || normalized === 'yes'
}

function isYahooCommissionerManager(manager: Record<string, any>): boolean {
  return [
    manager.is_commissioner,
    manager.isCommissioner,
    manager.is_co_commissioner,
    manager.isCoCommissioner,
    manager.is_co_manager,
    manager.isCoManager,
    manager.co_manager,
  ].some(isTruthyProviderFlag)
}

/**
 * ⚠ NARROWER THAN `isYahooCommissionerManager` ON PURPOSE. That one also counts co-commissioner
 * and team CO-MANAGER flags, which is fine for the import gate (it only decides whether to ask
 * for an attestation) and wrong for `LeagueTeam.isCommissioner`, which is a permission: a
 * co-manager of one team is not the league's commissioner.
 */
function isYahooHeadCommissionerManager(manager: Record<string, any>): boolean {
  return [manager.is_commissioner, manager.isCommissioner].some(isTruthyProviderFlag)
}

function getYahooLogoUrl(source: unknown): string | null {
  const logos = getYahooProperty(source, 'team_logos')
  if (Array.isArray(logos)) {
    for (const item of logos) {
      if (isRecord(item) && Array.isArray(item.team_logo) && isRecord(item.team_logo[0])) {
        return item.team_logo[0].url ?? null
      }
      if (isRecord(item) && isRecord(item.team_logo)) {
        return item.team_logo.url ?? null
      }
    }
  }
  if (isRecord(logos) && Array.isArray(logos.team_logo) && isRecord(logos.team_logo[0])) {
    return logos.team_logo[0].url ?? null
  }
  if (isRecord(logos) && isRecord(logos.team_logo)) {
    return logos.team_logo.url ?? null
  }
  return null
}

function inferSportFromYahooUrl(url: string | null | undefined): string | null {
  const normalized = (url ?? '').toLowerCase()
  if (normalized.includes('football.')) return 'NFL'
  if (normalized.includes('basketball.')) return 'NBA'
  if (normalized.includes('baseball.')) return 'MLB'
  if (normalized.includes('hockey.')) return 'NHL'
  return null
}

/** Yahoo's game codes for the four sports this importer's discovery asks for. */
const YAHOO_GAME_CODE_SPORT: Record<string, string> = { nfl: 'NFL', nba: 'NBA', mlb: 'MLB', nhl: 'NHL' }

function sportFromYahooGameCode(code: unknown): string | null {
  if (typeof code !== 'string') return null
  return YAHOO_GAME_CODE_SPORT[code.trim().toLowerCase()] ?? null
}

/** The sport a league response names itself with. Used only to write clubs consistently; `null` is fine. */
function sportOfYahooLeagueResponse(leagueNode: unknown): string | null {
  return sportFromYahooGameCode(getYahooProperty(leagueNode, 'game_code'))
}

/**
 * The league's sport, from the first source that names one — or `null`.
 *
 * 🛑 THIS USED TO END IN `?? 'NFL'`. A league whose sport could not be read was
 * imported as football: a basketball league with a key we were handed directly
 * (`418.l.123`, which skips the league list) and a URL we did not recognise became
 * an NFL league with NBA players in it. `null` lets the caller refuse instead.
 *
 * Sources, most to least direct:
 *   1. the account's league list (`games;game_keys=…`, game `code`) — only present when
 *      the input was resolved through that list;
 *   2. the league resource's own `game_code` — relied on from Yahoo's documented league
 *      metadata, NOT from a captured response (there is no Yahoo contract or fixture);
 *   3. a league key whose game part is a code (`nfl.l.123`) rather than a numeric game id;
 *   4. the league URL's subdomain (`football.fantasysports.yahoo.com`).
 */
export function resolveYahooLeagueSport(args: {
  listedSport: string | null
  leagueNode: Record<string, any> | null | undefined
  leagueKey: string
}): string | null {
  const listed = args.listedSport?.trim().toUpperCase()
  if (listed) return listed
  const fromGameCode = sportFromYahooGameCode(args.leagueNode?.game_code)
  if (fromGameCode) return fromGameCode
  const fromKey = sportFromYahooGameCode(String(args.leagueKey ?? '').split('.l.')[0])
  if (fromKey) return fromKey
  return inferSportFromYahooUrl(typeof args.leagueNode?.url === 'string' ? args.leagueNode.url : null)
}

/** Thrown when a Yahoo league's sport cannot be read from anything Yahoo returned. */
export class YahooImportUnknownSportError extends Error {}

/** Yahoo's `count` per transactions page. */
const YAHOO_TRANSACTIONS_PAGE_SIZE = 100
/** Hard stop: 20 pages × 100 = 2,000 transactions, far beyond a normal season's log. */
export const YAHOO_TRANSACTIONS_MAX_PAGES = 20

type YahooTransactionPagesResult = {
  transactions: YahooImportTransaction[]
  pagesFetched: number
  /** True when the page bound was reached on a full page, so more may exist. */
  truncatedAtBound: boolean
  /** True when a page after the first failed; the earlier pages are kept. */
  stoppedOnError: boolean
}

/**
 * Read a Yahoo transactions collection page by page with `;start=N;count=M`.
 *
 * ⚠ IT USED TO BE ONE `count=100` REQUEST, so a league with 101+ transactions kept only
 * the first page — no warning, and the missing trades were simply never graded.
 *
 * Stops at the first SHORT page (fewer than `pageSize` items), which is how a Yahoo
 * collection signals its end, and never fetches more than `maxPages` pages.
 * ⚠ Unproven against real Yahoo data: if Yahoo caps `count` below the requested size,
 * the first page is short and paging stops there — no worse than the single request it
 * replaces, but not a full read either.
 *
 * Pure apart from `fetchPage`, so it is unit-tested with stubbed pages. The first page's
 * error propagates (the caller already treats a failed transactions read as "none"); a
 * later page's error stops paging and keeps what was read, flagged `stoppedOnError`.
 * Transactions are de-duplicated by id, because a transaction landing between two page
 * reads shifts every later offset by one.
 */
export async function fetchYahooTransactionPages(
  fetchPage: (start: number, count: number) => Promise<unknown>,
  options: { pageSize?: number; maxPages?: number } = {},
): Promise<YahooTransactionPagesResult> {
  const pageSize = Math.max(1, Math.floor(options.pageSize ?? YAHOO_TRANSACTIONS_PAGE_SIZE))
  const maxPages = Math.max(1, Math.floor(options.maxPages ?? YAHOO_TRANSACTIONS_MAX_PAGES))
  const seen = new Set<string>()
  const transactions: YahooImportTransaction[] = []
  let pagesFetched = 0
  let truncatedAtBound = false
  let stoppedOnError = false

  for (let page = 0; page < maxPages; page++) {
    let data: unknown
    try {
      data = await fetchPage(page * pageSize, pageSize)
    } catch (error) {
      if (page === 0) throw error
      stoppedOnError = true
      break
    }
    pagesFetched++
    const items = parseYahooTransactions(data)
    for (const t of items) {
      if (seen.has(t.transactionId)) continue
      seen.add(t.transactionId)
      transactions.push(t)
    }
    if (items.length < pageSize) break
    if (page === maxPages - 1) truncatedAtBound = true
  }

  return { transactions, pagesFetched, truncatedAtBound, stoppedOnError }
}

function yahooTransactionsUrl(leagueKey: string, filters: string, start: number, count: number): string {
  return `${YAHOO_API_BASE}/league/${leagueKey}/transactions;${filters};start=${start};count=${count}?format=json`
}

async function fetchAllYahooTransactions(
  leagueKey: string,
  filters: string,
  context: YahooApiFetchContext,
): Promise<YahooImportTransaction[]> {
  const result = await fetchYahooTransactionPages((start, count) =>
    yahooApiFetchJson(yahooTransactionsUrl(leagueKey, filters, start, count), context),
  )
  if (result.truncatedAtBound || result.stoppedOnError) {
    /* Counts only — league keys are the user's data. */
    console.warn(
      '[Yahoo transactions] incomplete read: pages=%d kept=%d truncated=%s stoppedOnError=%s',
      result.pagesFetched,
      result.transactions.length,
      result.truncatedAtBound,
      result.stoppedOnError,
    )
  }
  return result.transactions
}

function buildManagerIdentity(source: unknown, fallback: string): {
  managerId: string
  managerGuid: string | null
  managerName: string
  managerAvatarUrl: string | null
} {
  const manager = getYahooManagers(source)[0] ?? {}
  /*
   * 🛑 `--hidden--` IS NOT A GUID AND NOT A NAME. Yahoo writes that one string for every manager
   * whose guid or nickname it does not share, so it was ten people's "id" in one league and the
   * importer became the manager of all ten teams (production, 2026-12-23; `yahooManagerIdentity.ts`).
   * A hidden guid is no guid; a hidden nickname falls back to the team's own name.
   */
  const managerGuid = realYahooValue(manager.guid)
  const leagueManagerId = manager.manager_id == null ? '' : String(manager.manager_id).trim()
  const managerId = leagueManagerId || managerGuid || fallback
  const managerName =
    realYahooValue(manager.nickname) ??
    realYahooValue(getYahooProperty(source, 'name')) ??
    managerGuid ??
    fallback
  const image = typeof manager.image_url === 'string' ? manager.image_url.trim() : ''
  const managerAvatarUrl = image.startsWith('https://') ? image : null
  return { managerId, managerGuid, managerName, managerAvatarUrl }
}

function createImportTeam(
  teamKey: string,
  standing: YahooStandingDetails | undefined,
  metadata: YahooTeamMetadata | undefined,
  roster: ReturnType<typeof parseYahooRoster>,
  rosterFetchStatus: YahooImportTeam['rosterFetchStatus'] = 'fetched'
): YahooImportTeam {
  const manager = metadata ?? standing
  return {
    teamKey,
    teamId: teamKey.split('.t.')[1] ?? teamKey,
    managerId: manager?.managerId ?? teamKey,
    managerAvatarUrl: manager?.managerAvatarUrl ?? (
      metadata?.managerGuid && metadata.managerGuid === standing?.managerGuid ? standing.managerAvatarUrl : null
    ),
    managerGuid: manager?.managerGuid ?? null,
    managerName: manager?.managerName ?? standing?.teamName ?? metadata?.teamName ?? teamKey,
    teamName: standing?.teamName ?? metadata?.teamName ?? teamKey,
    logoUrl: metadata?.logoUrl ?? standing?.logoUrl ?? null,
    wins: standing?.wins ?? 0,
    losses: standing?.losses ?? 0,
    ties: standing?.ties ?? 0,
    rank: standing?.rank ?? null,
    pointsFor: standing?.pointsFor ?? 0,
    pointsAgainst: standing?.pointsAgainst ?? null,
    faabBalance: standing?.faabBalance ?? null,
    waiverPriority: metadata?.waiverPriority ?? null,
    clinchedPlayoffs: standing?.clinchedPlayoffs ?? false,
    playoffSeed: standing?.playoffSeed ?? null,
    rosterPlayerIds: roster.playerIds,
    starterPlayerIds: roster.starterIds,
    reservePlayerIds: roster.reserveIds,
    minorsPlayerIds: roster.minorsIds ?? [],
    ...(roster.starterSlotById ? { starterSlotById: roster.starterSlotById } : {}),
    playerMap: roster.playerMap,
    rosterFetchStatus,
  }
}

function buildYahooWeekRange(startWeek: number | null, endWeek: number | null): number[] {
  if (startWeek == null || endWeek == null || endWeek < startWeek) return []
  const weeks: number[] = []
  for (let week = startWeek; week <= endWeek; week += 1) {
    weeks.push(week)
  }
  return weeks
}

/**
 * Pending (proposed, not yet accepted) trades in one Yahoo league.
 *
 * ⚠ EXPORTED FROM HERE RATHER THAN LIFTING THE INTERNALS OUT. The auth context,
 * the 401-refresh wrapper and the transaction parser are all private to this
 * module and belong together; exporting three internals so a caller could
 * reassemble them would leave four places to keep in step instead of one.
 *
 * ⚠ READ-ONLY. Yahoo's API can accept and reject trades, but this product does
 * not hold the scopes to do it and has never asked for them. Callers must not
 * render accept/reject controls off the back of this — link the manager to
 * Yahoo, the same see-and-advise boundary the Sleeper path uses.
 *
 * Never throws for a missing connection: an unconnected account is a fact to
 * report, not an error to raise.
 */
/**
 * The activity the trade windows read, for the Decision OS activity ingest
 * (app/api/cron/decision-os-activity-ingest): every team's manager key — the
 * guid when Yahoo grants it, else the importer's manager id, else the team key,
 * the same precedence the adapter uses for `LeagueTeam.platformUserId` — and
 * the league's add/drop/trade transactions, dated by Yahoo. Two reads, on the
 * importing user's stored credential; rosters are not what the ingest needs.
 */
export async function fetchYahooActivityForSync(
  userId: string,
  leagueKeyOrId: string,
): Promise<{
  leagueKey: string
  teams: Array<{ teamKey: string; managerKey: string }>
  transactions: YahooImportTransaction[]
}> {
  const context = await loadYahooCredential(userId)
  const resolved = await resolveYahooLeagueLookup(leagueKeyOrId, context)
  const leagueKey = resolved.leagueKey
  const [teamsData, transactions] = await Promise.all([
    yahooApiFetchJson(`${YAHOO_API_BASE}/league/${leagueKey}/teams?format=json`, context),
    fetchAllYahooTransactions(leagueKey, 'types=add,drop,trade', context),
  ])
  // The same key the import stores on each team (`LeagueTeam.platformUserId`), so a move is
  // attributed to the team that made it and never to a placeholder ten teams share.
  const teams = [...parseYahooTeamsMetadata(teamsData).entries()].map(([teamKey, meta]) => ({
    teamKey,
    managerKey: yahooManagerKey({ teamKey, managerGuid: meta.managerGuid }),
  }))
  return { leagueKey, teams, transactions }
}

export async function fetchYahooPendingTrades(
  userId: string,
  leagueKey: string,
  teamKey: string,
): Promise<
  | { ok: true; trades: YahooImportTransaction[]; teamKey: string }
  | { ok: false; reason: string }
> {
  if (!userId?.trim() || !leagueKey?.trim() || !teamKey?.trim()) {
    return { ok: false, reason: 'we do not know which Yahoo league this is' }
  }

  let context: YahooApiFetchContext
  try {
    context = await loadYahooCredential(userId)
  } catch {
    return { ok: false, reason: 'connect your Yahoo account in League Sync to read offers waiting there' }
  }

  try {
    /*
     * ⚠ `League.platformLeagueId` IS NOT GUARANTEED TO BE A LEAGUE KEY. The
     * importer accepts a bare id, a full key, or a pasted URL, and
     * `fetchYahooLeagueForImport` resolves whatever it was given through this
     * same lookup before using it. Skipping that here meant a league stored as
     * `1361311` built the URL `/league/1361311/transactions`, which Yahoo
     * rejects — and the catch below would have reported "Yahoo did not answer",
     * blaming the provider for our own malformed request.
     */
    const resolved = await resolveYahooLeagueLookup(leagueKey, context)
    const ownTeamKey = /^\d{1,6}$/.test(teamKey) ? `${resolved.leagueKey}.t.${teamKey}` : teamKey
    if (!ownTeamKey.startsWith(`${resolved.leagueKey}.t.`) || !/^\d{1,6}$/.test(ownTeamKey.slice(resolved.leagueKey.length + 3))) {
      return { ok: false, reason: 'the saved team does not match the connected Yahoo league' }
    }
    const all = await fetchAllYahooTransactions(
      resolved.leagueKey,
      `types=pending_trade;team_key=${encodeURIComponent(ownTeamKey)}`,
      context,
    )
    /*
     * Yahoo's own vocabulary for an open offer. Matched case-insensitively and
     * against every spelling seen, because a status we do not recognise must
     * not be silently treated as settled.
     */
    const pending = all.filter(
      (t) => ['trade', 'pending_trade'].includes(t.type) && ['pending', 'proposed'].includes(t.status),
    )
    return { ok: true, trades: pending, teamKey: ownTeamKey }
  } catch {
    return { ok: false, reason: 'Yahoo did not answer for this league' }
  }
}

async function fetchYahooLoggedInUserGuid(context: YahooApiFetchContext): Promise<string | null> {
  const data = await yahooApiFetchJson(`${YAHOO_API_BASE}/users;use_login=1?format=json`, context)
  const usersWrapper = data?.fantasy_content?.users
  if (!isRecord(usersWrapper)) return null
  for (const key of Object.keys(usersWrapper)) {
    if (key === 'count') continue
    const block = usersWrapper[key]
    if (!isRecord(block)) continue
    const userArr = block.user
    if (Array.isArray(userArr) && userArr[0]) {
      const merged = mergeYahooEntityFragments({ user: userArr[0] }, 'user')
      // Yahoo can hide the account's own guid too; a placeholder must never be compared with a team's.
      const guid = realYahooValue(merged.guid)
      if (guid) return guid
    }
  }
  return null
}

const YAHOO_FETCH_RETRIES = 3
const YAHOO_FETCH_TIMEOUT_MS = 12000

const yahooFetchDelay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Resilient Yahoo GET: per-request timeout plus bounded retries with exponential
 * backoff on TRANSIENT failures only (network error / timeout / 5xx / 429).
 * Definitive statuses (401/403/404/other 4xx) return immediately so auth and
 * not-found semantics stay exact. Exhausted retries surface as a
 * YahooApiResponseError with status 0 and an honest attempt count — never a
 * silent null. The token-refresh POST is intentionally NOT retried here; it has
 * its own single-shot path in refreshYahooCredential.
 */
async function yahooRequestWithResilience(url: string, accessToken: string): Promise<Response> {
  let lastError: unknown = null
  for (let attempt = 0; attempt < YAHOO_FETCH_RETRIES; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), YAHOO_FETCH_TIMEOUT_MS)
    try {
      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        signal: controller.signal,
      })
      clearTimeout(timer)
      if ((response.status >= 500 || response.status === 429) && attempt < YAHOO_FETCH_RETRIES - 1) {
        await yahooFetchDelay(300 * 2 ** attempt)
        continue
      }
      return response
    } catch (err) {
      clearTimeout(timer)
      lastError = err
      if (attempt < YAHOO_FETCH_RETRIES - 1) {
        await yahooFetchDelay(300 * 2 ** attempt)
        continue
      }
    }
  }
  throw new YahooApiResponseError(
    0,
    `Yahoo request failed after ${YAHOO_FETCH_RETRIES} attempts (${
      lastError instanceof Error ? lastError.message : 'network error'
    }).`,
  )
}

async function yahooApiFetchJson(url: string, context: YahooApiFetchContext): Promise<any> {
  let response = await yahooRequestWithResilience(url, context.accessToken)
  if (response.status === 401 && context.refreshToken) {
    const refreshedToken = await refreshYahooCredential(context)
    response = await yahooRequestWithResilience(url, refreshedToken)
  }

  if (!response.ok) {
    const body = await response.text()
    throw new YahooApiResponseError(response.status, body || response.statusText)
  }

  return response.json()
}

async function listYahooLeaguesForUser(context: YahooApiFetchContext): Promise<YahooLeagueLookup[]> {
  const leaguesData = await yahooApiFetchJson(YAHOO_LEAGUE_LIST_URL, context)
  const games = leaguesData?.fantasy_content?.users?.[0]?.user?.[1]?.games
  const leagues: YahooLeagueLookup[] = []

  if (isRecord(games)) {
    for (const gameKey of Object.keys(games)) {
      if (gameKey === 'count') continue
      const game = games[gameKey]?.game
      const gameInfo = game?.[0]
      const gameLeagues = game?.[1]?.leagues
      if (!isRecord(gameLeagues)) continue

      for (const leagueKey of Object.keys(gameLeagues)) {
        if (leagueKey === 'count') continue
        const leagueData = gameLeagues[leagueKey]?.league?.[0]
        if (!leagueData?.league_key) continue
        leagues.push({
          leagueKey: String(leagueData.league_key),
          season: parseNumber(leagueData.season, null),
          sport: typeof gameInfo?.code === 'string' ? gameInfo.code.toUpperCase() : null,
          name: typeof leagueData?.name === 'string' ? leagueData.name : null,
          numTeams: parseNumber(leagueData?.num_teams, null),
        })
      }
    }
  }

  return leagues
}

/**
 * Public discovery entry: list every fantasy league on the user's CONNECTED
 * Yahoo account (`users;use_login=1` — no account identifier is needed, and
 * none is accepted, because Yahoo scopes the list to the OAuth session).
 *
 * Throws `YahooImportConnectionError` when Yahoo isn't connected in League
 * Sync, and `YahooApiResponseError` when the Yahoo API rejects the call.
 */
export async function listYahooLeaguesForAccount(userId: string): Promise<YahooLeagueLookup[]> {
  const context = await loadYahooCredential(userId)
  return listYahooLeaguesForUser(context)
}

async function resolveYahooLeagueLookup(
  sourceInput: string,
  context: YahooApiFetchContext
): Promise<{ leagueKey: string; season: number | null; sport: string | null; resolvedFromLeagueList: boolean }> {
  const trimmed = sourceInput.trim()
  if (!trimmed) {
    throw new YahooImportLeagueNotFoundError('Yahoo league key is required.')
  }

  if (trimmed.includes('.l.')) {
    return { leagueKey: trimmed, season: null, sport: null, resolvedFromLeagueList: false }
  }

  const candidates = (await listYahooLeaguesForUser(context))
    .filter((league) => league.leagueKey === trimmed || league.leagueKey.endsWith(`.l.${trimmed}`))
    .sort((a, b) => (b.season ?? 0) - (a.season ?? 0))

  const match = candidates[0]
  if (!match) {
    throw new YahooImportLeagueNotFoundError(
      `Yahoo league "${trimmed}" was not found in your connected Yahoo account. Use the full league key if needed.`
    )
  }

  return {
    leagueKey: match.leagueKey,
    season: match.season,
    sport: match.sport,
    resolvedFromLeagueList: true,
  }
}

async function discoverYahooPreviousSeasons(
  currentLeague: YahooImportLeague,
  context: YahooApiFetchContext
): Promise<Array<{ season: string; sourceLeagueId: string }>> {
  const currentName = currentLeague.name.trim().toLowerCase()
  if (!currentName) return []

  const candidates = await listYahooLeaguesForUser(context)
  const previousSeasons = candidates
    .filter((league) => {
      if (!league.leagueKey || league.leagueKey === currentLeague.leagueKey) return false
      if ((league.sport ?? '').toUpperCase() !== currentLeague.sport.toUpperCase()) return false
      if ((league.name ?? '').trim().toLowerCase() !== currentName) return false
      if (league.season == null || currentLeague.season == null) return true
      return league.season < currentLeague.season
    })
    .filter((league) => {
      if (currentLeague.numTeams <= 0 || league.numTeams == null) return true
      return league.numTeams === currentLeague.numTeams
    })
    .sort((a, b) => (b.season ?? 0) - (a.season ?? 0))
    .map((league) => ({
      season: String(league.season ?? 'unknown'),
      sourceLeagueId: league.leagueKey,
    }))

  return previousSeasons
}

function parseYahooSettings(settingsData: any): YahooImportSettings | null {
  const leagueNode = settingsData?.fantasy_content?.league
  const rawSettings = getYahooProperty(leagueNode, 'settings')
  const settings = Array.isArray(rawSettings) ? Object.assign({}, ...rawSettings.filter(isRecord)) : rawSettings
  if (!isRecord(settings)) return null

  const rosterPositions = getYahooCollectionItems(getYahooProperty(settings, 'roster_positions'))
    .map((wrapper) => mergeYahooEntityFragments(wrapper, 'roster_position'))
    .filter((slot) => slot.position)
    .map((slot) => ({
      position: String(slot.position).trim(),
      count: parseNumber(slot.count, 0) ?? 0,
    }))

  const statCategories = getYahooCollectionItems(
    getYahooProperty(getYahooProperty(settings, 'stat_categories'), 'stats')
  )
    .map((wrapper) => mergeYahooEntityFragments(wrapper, 'stat'))
    .filter((stat) => stat.stat_id)
    .map((stat) => ({
      statId: String(stat.stat_id),
      name: typeof stat.name === 'string' ? stat.name : null,
      displayName: typeof stat.display_name === 'string' ? stat.display_name : null,
      enabled: stat.enabled != null ? parseBoolean(stat.enabled) : null,
      positionType: typeof stat.position_type === 'string' ? stat.position_type : null,
    }))

  const statModifiers = getYahooCollectionItems(
    getYahooProperty(getYahooProperty(settings, 'stat_modifiers'), 'stats')
  )
    .map((wrapper) => mergeYahooEntityFragments(wrapper, 'stat'))
    .filter((stat) => stat.stat_id)
    .map((stat) => ({
      statId: String(stat.stat_id),
      value: parseNumber(stat.value, 0) ?? 0,
      ...(stat.bonuses ? { bonuses: getYahooCollectionItems(stat.bonuses)
        .map(wrapper => mergeYahooEntityFragments(wrapper, 'bonus'))
        .flatMap(bonus => {
          const target = parseNumber(bonus.target, null)
          const points = parseNumber(bonus.points, null)
          return target == null || points == null ? [] : [{ target, points }]
        }) } : {}),
    }))

  return {
    draftType: typeof settings.draft_type === 'string' ? settings.draft_type : null,
    scoringType: typeof settings.scoring_type === 'string' ? settings.scoring_type : null,
    usesPlayoff: settings.uses_playoff != null ? parseBoolean(settings.uses_playoff) : null,
    playoffStartWeek: parseNumber(settings.playoff_start_week, null),
    playoffTeamCount: parseNumber(settings.num_playoff_teams, null),
    usesPlayoffReseeding:
      settings.uses_playoff_reseeding != null ? parseBoolean(settings.uses_playoff_reseeding) : null,
    usesLockEliminatedTeams:
      settings.uses_lock_eliminated_teams != null ? parseBoolean(settings.uses_lock_eliminated_teams) : null,
    usesFaab: settings.uses_faab != null ? parseBoolean(settings.uses_faab) : null,
    tradeEndDate: typeof settings.trade_end_date === 'string' ? settings.trade_end_date : null,
    tradeRatifyType: typeof settings.trade_ratify_type === 'string' ? settings.trade_ratify_type : null,
    rosterPositions,
    statCategories,
    statModifiers,
    raw: settings,
  }
}

function parseYahooStandings(standingsData: any): Map<string, YahooStandingDetails> {
  const leagueNode = standingsData?.fantasy_content?.league
  const standings = getYahooProperty(leagueNode, 'standings')
  const teams = getYahooCollectionItems(getYahooProperty(standings, 'teams'))
  const standingsByTeamKey = new Map<string, YahooStandingDetails>()

  for (const wrapper of teams) {
    const team = mergeYahooEntityFragments(wrapper, 'team')
    const teamKey = String(team.team_key ?? '')
    if (!teamKey) continue
    const outcomeTotals = getYahooProperty(getYahooProperty(team, 'team_standings'), 'outcome_totals')
    const managerIdentity = buildManagerIdentity(team, teamKey)
    standingsByTeamKey.set(teamKey, {
      wins: parseNumber(outcomeTotals?.wins, 0) ?? 0,
      losses: parseNumber(outcomeTotals?.losses, 0) ?? 0,
      ties: parseNumber(outcomeTotals?.ties, 0) ?? 0,
      rank: parseNumber(getYahooProperty(team, 'team_standings')?.rank, null),
      playoffSeed: parseNumber(getYahooProperty(getYahooProperty(team, 'team_standings'), 'playoff_seed') ?? team.playoff_seed, null),
      pointsFor: parseNumber(getYahooProperty(team, 'team_points')?.total, 0) ?? 0,
      pointsAgainst: null,
      faabBalance: parseNumber(team.faab_balance, null),
      clinchedPlayoffs: parseBoolean(team.clinched_playoffs),
      managerId: managerIdentity.managerId,
      managerGuid: managerIdentity.managerGuid,
      managerName: managerIdentity.managerName,
      managerAvatarUrl: managerIdentity.managerAvatarUrl,
      teamName: typeof team.name === 'string' ? team.name : managerIdentity.managerName,
      logoUrl: getYahooLogoUrl(team),
      isOwnedByCurrentLogin: isYahooTeamOwnedByCurrentLogin(team, getYahooManagers(team)),
    })
  }

  return standingsByTeamKey
}

function parseYahooTeamsMetadata(teamsData: any): Map<string, YahooTeamMetadata> {
  const leagueNode = teamsData?.fantasy_content?.league
  const teams = getYahooCollectionItems(getYahooProperty(leagueNode, 'teams'))
  const metadataByTeamKey = new Map<string, YahooTeamMetadata>()

  for (const wrapper of teams) {
    const team = mergeYahooEntityFragments(wrapper, 'team')
    const teamKey = String(team.team_key ?? '')
    if (!teamKey) continue
    const managerIdentity = buildManagerIdentity(team, teamKey)
    const isCommissioner = getYahooManagers(team).some(isYahooCommissionerManager)
    const isHeadCommissioner = getYahooManagers(team).some(isYahooHeadCommissionerManager)
    metadataByTeamKey.set(teamKey, {
      teamName: typeof team.name === 'string' ? team.name : managerIdentity.managerName,
      logoUrl: getYahooLogoUrl(team),
      waiverPriority: parseNumber(team.waiver_priority, null),
      managerId: managerIdentity.managerId,
      managerGuid: managerIdentity.managerGuid,
      managerName: managerIdentity.managerName,
      managerAvatarUrl: managerIdentity.managerAvatarUrl,
      isCommissioner,
      isHeadCommissioner,
      isOwnedByCurrentLogin: isYahooTeamOwnedByCurrentLogin(team, getYahooManagers(team)),
    })
  }

  return metadataByTeamKey
}

function parseYahooRoster(rosterData: any, sport: string | null = null): {
  playerIds: string[]
  starterIds: string[]
  /** The slot each starter is in, as Yahoo names it (`PG`, `Util`, `SP`). Not recorded for football. */
  starterSlotById?: Record<string, string>
  reserveIds: string[]
  /** Players in Yahoo's `NA` (not active / minor league) slot. Still in `reserveIds` too; the adapter decides. */
  minorsIds?: string[]
  playerMap: YahooImportTeam['playerMap']
} {
  const teamNode = rosterData?.fantasy_content?.team
  const roster = getYahooProperty(teamNode, 'roster')
  const playersNode = getYahooProperty(roster, 'players')
  // An empty roster still carries `players`. Without it we did not read the roster, and saying
  // "nobody" would clear a real one, so the caller records this team as failed instead.
  if (playersNode === undefined) throw new Error('Yahoo roster response had no players list')
  const players = getYahooCollectionItems(playersNode)

  const playerIds: string[] = []
  const starterIds: string[] = []
  const reserveIds: string[] = []
  const minorsIds: string[] = []
  const starterSlotById: Record<string, string> = {}
  const playerMap: YahooImportTeam['playerMap'] = {}

  for (const wrapper of players) {
    const player = mergeYahooEntityFragments(wrapper, 'player')
    const playerId = String(player.player_key ?? player.player_id ?? '')
    if (!playerId) continue

    /*
     * ⚠ BOTH OF THESE ARRIVE AS AN ARRAY OF FRAGMENTS, NOT AS AN OBJECT. Yahoo
     * sends `selected_position: [{ coverage_type }, { position: 'BN' }]`, and a
     * direct `selectedPosition?.position` on an array is `undefined` — so the slot
     * read as empty for every player, `isStarting` fell to its `false` branch, and
     * the whole roster came through as non-starting. `getYahooProperty` is the
     * file's own array-tolerant accessor and already handles both shapes.
     */
    const selectedPosition = getYahooProperty(player, 'selected_position')
    const startingStatus = getYahooProperty(player, 'starting_status')
    const selectedPositionValue = getYahooProperty(selectedPosition, 'position')
    const startingStatusValue = getYahooProperty(startingStatus, 'is_starting')
    const selectedSlot = typeof selectedPositionValue === 'string' ? selectedPositionValue : ''
    /*
     * 🛑 THE SLOT SAYS WHO THE MANAGER STARTED; `is_starting` SAYS WHO HIS REAL TEAM STARTED. Yahoo sends
     * `starting_status` beside `batting_order`: it is tonight's real lineup card, not the fantasy one. Read
     * first, it benched a hitter in the manager's C slot whose club rested him, and started a benched one
     * whose club played him. It decides only when Yahoo names no slot at all.
     */
    const isStarting = selectedSlot
      ? !YAHOO_BENCH_POSITIONS.has(selectedSlot.toUpperCase()) && !isYahooReserveSlot(selectedSlot, sport)
      : startingStatusValue != null
        ? parseBoolean(startingStatusValue)
        : false

    const fullName =
      typeof getYahooProperty(player, 'name')?.full === 'string'
        ? getYahooProperty(player, 'name').full
        : playerId
    const position =
      typeof player.display_position === 'string'
        ? player.display_position
        : typeof selectedSlot === 'string' && selectedSlot
          ? selectedSlot
          : 'N/A'
    const teamAbbr =
      yahooClubLabel(player, sport) ??
      (typeof player.editorial_team_key === 'string' ? player.editorial_team_key : 'N/A')

    playerIds.push(playerId)
    /*
     * Reserve is tested FIRST because Yahoo does not let an IR slot start; a row
     * carrying both `is_starting` and an `IR` slot is an IR row. Anything left —
     * the bench — is pushed to neither list and derived downstream.
     */
    if (isYahooReserveSlot(selectedSlot, sport)) reserveIds.push(playerId)
    else if (isStarting) {
      starterIds.push(playerId)
      if (selectedSlot && yahooProSport(sport)) starterSlotById[playerId] = selectedSlot
    }
    if (selectedSlot.toUpperCase() === YAHOO_MINORS_POSITION) minorsIds.push(playerId)
    const rawEligibility = getYahooProperty(player, 'eligible_positions')
    const entries = Array.isArray(rawEligibility) ? rawEligibility : getYahooCollectionItems(rawEligibility)
    const eligiblePositions = entries.flatMap((row) => {
      const position = getYahooProperty(row, 'position')
      /* `IL+` and `IR+` are listed as eligible positions too, and nobody plays them. */
      return typeof position === 'string' && !YAHOO_BENCH_POSITIONS.has(position.toUpperCase()) && !isYahooReserveSlot(position, sport)
        ? [position]
        : []
    })
    playerMap[playerId] = {
      ...(eligiblePositions.length ? { eligiblePositions } : {}),
      name: fullName,
      position,
      team: teamAbbr,
    }
  }

  return {
    playerIds,
    starterIds,
    ...(Object.keys(starterSlotById).length > 0 ? { starterSlotById } : {}),
    reserveIds,
    minorsIds,
    playerMap,
  }
}

function parseYahooMatchupCategories(team: Record<string, any>): Record<string, number> | undefined {
  const raw = getYahooProperty(getYahooProperty(team, 'team_stats'), 'stats')
  const stats = Array.isArray(raw) ? raw : getYahooCollectionItems(raw)
  const values: Record<string, number> = {}
  for (const wrapper of stats) {
    const stat = mergeYahooEntityFragments(wrapper, 'stat')
    const id = String(stat.stat_id ?? '').trim()
    const value = parseNumber(stat.value, null)
    if (!/^\d{1,4}$/.test(id)) continue
    if (value != null) values[id] = value
    else if (typeof stat.value === 'string') {
      const ratio = /^(\d+)\s*\/\s*(\d+)$/.exec(stat.value.trim())
      if (ratio) {
        values[id + '.made'] = Number(ratio[1])
        values[id + '.attempts'] = Number(ratio[2])
      }
    }
  }
  return Object.keys(values).length ? values : undefined
}

export function parseYahooSeasonCategoryTotals(data: unknown, teamKey: string) {
  const content = isRecord(data) && isRecord(data.fantasy_content) ? data.fantasy_content : {}
  const team = mergeYahooEntityFragments({ team: content.team }, 'team')
  if (team.team_key !== teamKey || getYahooProperty(getYahooProperty(team, 'team_stats'), 'coverage_type') !== 'season') return undefined
  return parseYahooMatchupCategories(team)
}

function yahooChampionshipMatchup(matchup: Record<string, unknown>) {
  const championship = parseBoolean(matchup.is_playoffs) && [0, '0', false].includes(matchup.is_consolation as never)
  return championship ? { championship, final: matchup.status === 'postevent',
    ...(typeof matchup.winner_team_key === 'string' ? { winnerTeamKey: matchup.winner_team_key } : {}) } : {}
}

function parseYahooScoreboard(scoreboardData: any, season: number): YahooImportScheduleWeek[] {
  const leagueNode = scoreboardData?.fantasy_content?.league
  const scoreboard = getYahooProperty(leagueNode, 'scoreboard')
  const week = parseNumber(getYahooProperty(scoreboard, 'week'), null)
  const matchupWrappers = getYahooCollectionItems(getYahooProperty(scoreboard, 'matchups'))
  if (!week || matchupWrappers.length === 0) return []

  const matchups = matchupWrappers
    .map((wrapper) => {
      const matchup = mergeYahooEntityFragments(wrapper, 'matchup')
      const teams = getYahooCollectionItems(getYahooProperty(matchup, 'teams'))
        .map((teamWrapper) => mergeYahooEntityFragments(teamWrapper, 'team'))
        .filter((team) => team.team_key)

      if (teams.length !== 2) return null
      const points1 = parseNumber(getYahooProperty(teams[0], 'team_points')?.total, null)
      const points2 = parseNumber(getYahooProperty(teams[1], 'team_points')?.total, null)
      return {
        teamKey1: String(teams[0].team_key),
        teamKey2: String(teams[1].team_key),
        points1: points1 ?? undefined,
        points2: points2 ?? undefined,
        categories1: parseYahooMatchupCategories(teams[0]),
        categories2: parseYahooMatchupCategories(teams[1]),
        ...yahooChampionshipMatchup(matchup),
      }
    })
    .filter(Boolean) as YahooImportScheduleWeek['matchups']

  if (matchups.length === 0) return []
  const days = matchupWrappers.map((wrapper) => yahooMatchupDates(mergeYahooEntityFragments(wrapper, 'matchup')))
  const first = days[0]
  return [{ week, season, matchups, ...(days.every((day) => day?.startDay === first?.startDay && day?.endDay === first?.endDay) ? first : {}) }]
}

function yahooMatchupDates(matchup: Record<string, unknown>) {
  const startDay = matchup.week_start
  const endDay = matchup.week_end
  return typeof startDay === 'string' && typeof endDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(startDay) &&
    /^\d{4}-\d{2}-\d{2}$/.test(endDay) && startDay <= endDay ? { startDay, endDay } : null
}

function parseYahooTeamMatchups(matchupsData: any, season: number): YahooImportScheduleWeek[] {
  const teamNode = matchupsData?.fantasy_content?.team
  const matchupWrappers = getYahooCollectionItems(getYahooProperty(teamNode, 'matchups'))
  const weeks = new Map<number, YahooImportScheduleWeek['matchups']>()
  const dates = new Map<number, ReturnType<typeof yahooMatchupDates>>()

  for (const wrapper of matchupWrappers) {
    const matchup = mergeYahooEntityFragments(wrapper, 'matchup')
    const week = parseNumber(matchup.week, null)
    if (week == null) continue
    const days = yahooMatchupDates(matchup)
    const previous = dates.get(week)
    dates.set(week, dates.has(week) && (previous?.startDay !== days?.startDay || previous?.endDay !== days?.endDay) ? null : days)

    const teams = getYahooCollectionItems(getYahooProperty(matchup, 'teams'))
      .map((teamWrapper) => mergeYahooEntityFragments(teamWrapper, 'team'))
      .filter((team) => team.team_key)

    if (teams.length !== 2) continue
    const points1 = parseNumber(getYahooProperty(teams[0], 'team_points')?.total, null)
    const points2 = parseNumber(getYahooProperty(teams[1], 'team_points')?.total, null)

    if (!weeks.has(week)) {
      weeks.set(week, [])
    }
    weeks.get(week)!.push({
      teamKey1: String(teams[0].team_key),
      teamKey2: String(teams[1].team_key),
      points1: points1 ?? undefined,
      points2: points2 ?? undefined,
      categories1: parseYahooMatchupCategories(teams[0]),
      categories2: parseYahooMatchupCategories(teams[1]),
      ...yahooChampionshipMatchup(matchup),
    })
  }

  return Array.from(weeks.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([week, matchups]) => ({
      week,
      season,
      matchups,
      ...dates.get(week),
    }))
}

export function parseYahooTransactions(transactionsData: any): YahooImportTransaction[] {
  const leagueNode = transactionsData?.fantasy_content?.league
  const transactionWrappers = getYahooCollectionItems(getYahooProperty(leagueNode, 'transactions'))
  const sport = sportOfYahooLeagueResponse(leagueNode)

  return transactionWrappers
    .map((wrapper) => {
      const transaction = mergeYahooEntityFragments(wrapper, 'transaction')
      const transactionId = String(transaction.transaction_key ?? transaction.transaction_id ?? '')
      if (!transactionId) return null

      const teamKeys = new Set<string>()
      const adds: Record<string, string> = {}
      const drops: Record<string, string> = {}
      const players: NonNullable<YahooImportTransaction['players']> = {}
      const playerWrappers = getYahooCollectionItems(getYahooProperty(transaction, 'players'))

      for (const playerWrapper of playerWrappers) {
        const player = mergeYahooEntityFragments(playerWrapper, 'player')
        const playerId = String(player.player_key ?? player.player_id ?? '')
        const fullName = getYahooProperty(player, 'name')?.full
        if (playerId && typeof fullName === 'string' && fullName.trim()) {
          players[playerId] = {
            name: fullName.trim(),
            position: typeof player.display_position === 'string' ? player.display_position : null,
            team: yahooClubLabel(player, sport),
          }
        }
        // An array of one for an add or trade leg, a bare object for a drop.
        const rawTransactionData = getYahooProperty(player, 'transaction_data')
        const transactionData = Array.isArray(rawTransactionData)
          ? mergeYahooEntityFragments(rawTransactionData, 'transaction_data')
          : rawTransactionData
        const actionType = String(transactionData?.type ?? '').toLowerCase()
        const destinationTeamKey = String(transactionData?.destination_team_key ?? '')
        const sourceTeamKey = String(transactionData?.source_team_key ?? '')

        if (destinationTeamKey) teamKeys.add(destinationTeamKey)
        if (sourceTeamKey) teamKeys.add(sourceTeamKey)
        if (playerId && destinationTeamKey && actionType.includes('add')) adds[playerId] = destinationTeamKey
        if (playerId && sourceTeamKey && actionType === 'drop') drops[playerId] = sourceTeamKey

        /*
         * ⚠ A TRADE MOVED NOBODY UNTIL THIS LINE. The two rules above match
         * Yahoo's waiver vocabulary — `add`, `drop`, `add/drop` — and a trade
         * leg carries `type: "trade"`, which contains neither. So every trade
         * this importer has ever read arrived with `adds` and `drops` empty:
         * the two team keys were recorded and WHICH PLAYER WENT WHICH WAY was
         * dropped on the floor.
         *
         * Keyed on the pair of team keys rather than on the type string, so it
         * holds however Yahoo spells the leg. A movement with a source AND a
         * destination is a transfer between two rosters by construction; a
         * waiver add has no source team and a drop has no destination, so
         * neither can reach this branch and the rules above stay authoritative.
         */
        if (playerId && sourceTeamKey && destinationTeamKey) {
          adds[playerId] = destinationTeamKey
          drops[playerId] = sourceTeamKey
        }
      }

      return {
        transactionId,
        type: String(transaction.type ?? 'trade').toLowerCase(),
        status: String(transaction.status ?? 'completed').toLowerCase(),
        createdAt:
          typeof transaction.timestamp === 'string' && transaction.timestamp
            ? new Date(Number(transaction.timestamp) * 1000).toISOString()
            : typeof transaction.timestamp === 'number'
              ? new Date(transaction.timestamp * 1000).toISOString()
              : null,
        teamKeys: Array.from(teamKeys),
        adds,
        drops,
        players,
      }
    })
    .filter(Boolean) as YahooImportTransaction[]
}

function parseYahooDraftResults(draftResultsData: any): YahooImportDraftPick[] {
  const leagueNode = draftResultsData?.fantasy_content?.league
  const draftResultWrappers = getYahooCollectionItems(getYahooProperty(leagueNode, 'draft_results'))
  const sport = sportOfYahooLeagueResponse(leagueNode)

  return draftResultWrappers
    .map((wrapper) => {
      const draftResult = mergeYahooEntityFragments(wrapper, 'draft_result')
      const player = mergeYahooEntityFragments(getYahooProperty(draftResult, 'player'), 'player')
      const playerNameData = getYahooProperty(player, 'name')
      const playerId = String(
        draftResult.player_key ??
          draftResult.player_id ??
          player.player_key ??
          player.player_id ??
          ''
      )
      const teamKey = String(
        draftResult.team_key ??
          draftResult.destination_team_key ??
          draftResult.owner_team_key ??
          ''
      )
      const round = parseNumber(draftResult.round, null)
      const pickNumber =
        parseNumber(draftResult.pick, null) ??
        parseNumber(draftResult.pick_number, null) ??
        parseNumber(draftResult.overall_pick, null)

      if (!playerId || !teamKey || round == null || pickNumber == null) return null

      return {
        round,
        pickNumber,
        teamKey,
        playerId,
        playerName:
          typeof playerNameData?.full === 'string'
            ? playerNameData.full
            : typeof player.full_name === 'string'
              ? player.full_name
              : null,
        position:
          typeof player.display_position === 'string'
            ? player.display_position
            : typeof player.primary_position === 'string'
              ? player.primary_position
              : null,
        team:
          yahooClubLabel(player, sport) ??
          (typeof player.editorial_team_key === 'string' ? player.editorial_team_key : null),
      }
    })
    .filter(Boolean) as YahooImportDraftPick[]
}

/**
 * Which team in this league belongs to the signed-in Yahoo account.
 *
 * Yahoo's own markers and a real guid are read from responses the import already has, so the
 * common case costs nothing. Only when they name no single team is the account's own team list
 * asked for (one extra request, two at most). That list is scoped by Yahoo to the signed-in
 * account, so a team of this league in it is theirs by construction.
 *
 * ⚠ `null` IS AN ANSWER. It means the account's team could not be named, and the import gate then
 * refuses rather than claim a team for someone who may not hold it. Never the first team.
 */
async function resolveYahooViewer(args: {
  leagueKey: string
  teamKeys: readonly string[]
  markedTeamKeys: ReadonlySet<string>
  loggedInGuid: string | null
  guidByTeamKey: ReadonlyMap<string, string | null>
  context: YahooApiFetchContext
}): Promise<{ teamKey: string; signal: YahooViewerSignal } | null> {
  const known = resolveYahooViewerTeam(args)
  if (known) return known

  /*
   * The account's own team list, asked two ways. Neither form is captured (GAPS.md Y-04). The first
   * is the form this importer's league list already uses, narrowed to the league's game. The second
   * is the one a published client reads. One request in the common case; the second only when the
   * first names no team here, because an import refused for a real member is the cost of being wrong.
   *
   * `ownTeamList` is how each answered, for the log below: it is the only evidence there will be of
   * WHY nothing matched, and reading a real response to find out is not allowed.
   */
  type OwnTeamListOutcome = 'request_failed' | 'team_not_in_this_league_read' | number
  const ownTeamList: { byGame: OwnTeamListOutcome | 'not_asked'; allGames: OwnTeamListOutcome | 'not_asked' } = {
    byGame: 'not_asked',
    allGames: 'not_asked',
  }
  const gameKey = args.leagueKey.split('.l.')[0]?.trim()
  const forms: Array<{ as: 'byGame' | 'allGames'; signal: YahooViewerSignal; path: string }> = [
    ...(gameKey
      ? [{ as: 'byGame' as const, signal: 'user_team_list' as const, path: `users;use_login=1/games;game_keys=${encodeURIComponent(gameKey)}/teams` }]
      : []),
    { as: 'allGames', signal: 'user_team_list_all_games', path: 'users;use_login=1/games/teams' },
  ]
  for (const form of forms) {
    const ownTeams = await yahooApiFetchJson(`${YAHOO_API_BASE}/${form.path}?format=json`, args.context).catch(() => null)
    if (!ownTeams) {
      ownTeamList[form.as] = 'request_failed'
      continue
    }
    const teamKey = yahooOwnTeamKeyInLeague(ownTeams, args.leagueKey)
    if (teamKey && args.teamKeys.includes(teamKey)) return { teamKey, signal: form.signal }
    // A count: how many of the account's own teams are in this league (0, or 2 and more).
    ownTeamList[form.as] = teamKey ? 'team_not_in_this_league_read' : yahooOwnTeamKeysInLeague(ownTeams, args.leagueKey).length
  }

  // Counts only: nothing here names a person or a team.
  console.warn('[yahoo-import] the signed-in account\'s team could not be identified', {
    teams: args.teamKeys.length,
    markedTeams: args.markedTeamKeys.size,
    accountGuidKnown: Boolean(realYahooValue(args.loggedInGuid)),
    teamsWithGuid: [...args.guidByTeamKey.values()].filter((guid) => realYahooValue(guid)).length,
    ownTeamList,
  })
  return null
}

export async function fetchYahooLeagueForImport(
  userId: string,
  sourceInput: string
): Promise<YahooImportPayload> {
  const context = await loadYahooCredential(userId)
  const loggedInGuid = await fetchYahooLoggedInUserGuid(context).catch(() => null)
  const resolvedLeague = await resolveYahooLeagueLookup(sourceInput, context)
  const leagueKey = resolvedLeague.leagueKey

  let metadataData: any
  try {
    metadataData = await yahooApiFetchJson(`${YAHOO_API_BASE}/league/${leagueKey}?format=json`, context)
  } catch (error) {
    if (error instanceof YahooApiResponseError && (error.status === 401 || error.status === 404)) {
      throw new YahooImportLeagueNotFoundError(
        `Yahoo league "${leagueKey}" was not found or is not available to your connected Yahoo account.`
      )
    }
    throw error
  }

  const leagueNode = mergeYahooEntityFragments({ league: metadataData?.fantasy_content?.league }, 'league')
  const sport = resolveYahooLeagueSport({
    listedSport: resolvedLeague.sport,
    leagueNode,
    leagueKey: String(leagueNode?.league_key ?? leagueKey),
  })
  /* Resolved BEFORE the six reads below, so a league we will refuse costs no further Yahoo calls. */
  if (!sport) {
    throw new YahooImportUnknownSportError(
      'Yahoo did not say which sport this league is, so it was not imported rather than guessed. Nothing was saved.'
    )
  }

  const [settingsResult, standingsResult, teamsResult, scoreboardResult, transactionsResult, draftResultsResult] =
    await Promise.allSettled([
      yahooApiFetchJson(`${YAHOO_API_BASE}/league/${leagueKey}/settings?format=json`, context),
      yahooApiFetchJson(`${YAHOO_API_BASE}/league/${leagueKey}/standings?format=json`, context),
      yahooApiFetchJson(`${YAHOO_API_BASE}/league/${leagueKey}/teams?format=json`, context),
      yahooApiFetchJson(`${YAHOO_API_BASE}/league/${leagueKey}/scoreboard?format=json`, context),
      fetchAllYahooTransactions(leagueKey, 'types=add,drop,trade', context),
      yahooApiFetchJson(`${YAHOO_API_BASE}/league/${leagueKey}/draftresults?format=json`, context),
    ])

  const league: YahooImportLeague = {
    leagueKey: String(leagueNode?.league_key ?? leagueKey),
    leagueId: String(leagueNode?.league_id ?? leagueKey.split('.l.')[1] ?? leagueKey),
    name: String(leagueNode?.name ?? 'Yahoo League'),
    sport,
    season: parseNumber(leagueNode?.season, resolvedLeague.season),
    numTeams: parseNumber(leagueNode?.num_teams, 0) ?? 0,
    draftStatus: typeof leagueNode?.draft_status === 'string' ? leagueNode.draft_status : null,
    currentWeek: parseNumber(leagueNode?.current_week, null),
    startWeek: parseNumber(leagueNode?.start_week, null),
    endWeek: parseNumber(leagueNode?.end_week, null),
    weeklyDeadline: typeof leagueNode?.weekly_deadline === 'string' ? leagueNode.weekly_deadline : null,
    isFinished: parseBoolean(leagueNode?.is_finished),
    url: typeof leagueNode?.url === 'string' ? leagueNode.url : null,
  }

  const settings =
    settingsResult.status === 'fulfilled' ? parseYahooSettings(settingsResult.value) : null
  const standingsByTeamKey =
    standingsResult.status === 'fulfilled'
      ? parseYahooStandings(standingsResult.value)
      : new Map<string, YahooStandingDetails>()
  const metadataByTeamKey =
    teamsResult.status === 'fulfilled'
      ? parseYahooTeamsMetadata(teamsResult.value)
      : new Map<string, YahooTeamMetadata>()

  const teamKeys = Array.from(
    new Set<string>([
      ...Array.from(standingsByTeamKey.keys()),
      ...Array.from(metadataByTeamKey.keys()),
    ])
  )

  if (teamKeys.length === 0) {
    throw new YahooImportLeagueNotFoundError(
      `Yahoo league "${leagueKey}" was found, but no team data was available for import.`
    )
  }

  const expectedScheduleWeeks = buildYahooWeekRange(
    league.startWeek,
    league.isFinished || ['roto', 'head', 'headone', 'headpoint'].includes(settings?.scoringType ?? '')
      ? league.endWeek ?? league.currentWeek
      : (league.currentWeek ?? league.endWeek)
  )

  const rosterResults = await Promise.allSettled(
    teamKeys.map(async (teamKey) => {
      const rosterData = await yahooApiFetchJson(`${YAHOO_API_BASE}/team/${teamKey}/roster/players?format=json`, context)
      return [teamKey, parseYahooRoster(rosterData, sport)] as const
    })
  )
  const rostersByTeamKey = new Map<string, ReturnType<typeof parseYahooRoster>>()
  for (const result of rosterResults) {
    if (result.status === 'fulfilled') {
      rostersByTeamKey.set(result.value[0], result.value[1])
    }
  }

  /*
   * 🛑 IMP-04 — A REJECTED ROSTER FETCH IS NOT AN EMPTY ROSTER.
   *
   * `Promise.allSettled` above deliberately keeps one team's failure from sinking the
   * whole import, which is right. What was wrong is what happened next: the missing entry
   * fell through to an empty-arrays placeholder, and every consumer downstream — including
   * the writer that replaces `Roster` rows — read that as "this team has nobody". One
   * timed-out request out of twelve could therefore clear a real roster, and the league
   * still reported itself fully current.
   *
   * The placeholder is still supplied so the shape is uniform, but the team now carries
   * the reason, and league-level roster coverage below degrades to `partial`.
   */
  const failedRosterTeamKeys = teamKeys.filter((teamKey) => !rostersByTeamKey.has(teamKey))

  const seasonStats = new Map<string, Record<string, number>>()
  if (settings?.scoringType === 'roto') {
    const results = await Promise.allSettled(teamKeys.map(async (teamKey) => {
      const data = await yahooApiFetchJson(`${YAHOO_API_BASE}/team/${teamKey}/stats?format=json`, context)
      const totals = parseYahooSeasonCategoryTotals(data, teamKey)
      if (totals) seasonStats.set(teamKey, totals)
    }))
    if (results.some((result) => result.status === 'rejected')) seasonStats.clear()
  }
  const seasonUsage = new Map<string, Record<string, { played: number; max: number }>>()
  if (settings?.scoringType === 'roto' && league.season != null && !league.isFinished &&
    [settings.raw.max_games_played, settings.raw.max_innings_pitched].some((limit) => Number(limit) > 0)) {
    const { fetchPublicYahooRotoUsage } = await import('./yahooRotoUsage')
    const season = league.season
    for (let start = 0; start < teamKeys.length; start += 6) {
      await Promise.all(teamKeys.slice(start, start + 6).map(async (key) => {
        const teamId = key.split('.t.')[1]
        if (!teamId) return
        const usage = await fetchPublicYahooRotoUsage({ ...league, leagueUrl: league.url, teamId, season })
        if (usage) seasonUsage.set(key, usage)
      }))
    }
  }
  const teams: YahooImportTeam[] = teamKeys.map((teamKey) => {
    const roster = rostersByTeamKey.get(teamKey)
    return { ...createImportTeam(
      teamKey,
      standingsByTeamKey.get(teamKey),
      metadataByTeamKey.get(teamKey),
      roster ?? { playerIds: [], starterIds: [], reserveIds: [], playerMap: {} },
      roster ? 'fetched' : 'failed'
    ), seasonCategoryTotals: seasonStats.get(teamKey), seasonCategoryUsage: seasonUsage.get(teamKey) }
  })

  const scheduleByWeek = new Map<number, YahooImportScheduleWeek['matchups']>()
  const scheduleDates = new Map<number, { startDay?: string; endDay?: string }>()
  if (['roto', 'head', 'headone', 'headpoint'].includes(settings?.scoringType ?? '') && league.startWeek != null && league.endWeek != null) {
    const gameKey = league.leagueKey.split('.l.')[0]
    if (/^\d+$/.test(gameKey)) {
      const game = await yahooApiFetchJson(`${YAHOO_API_BASE}/game/${gameKey}/game_weeks?format=json`, context).catch(() => null)
      const gameNode = game?.fantasy_content?.game
      const gameWeeks = getYahooProperty(gameNode, 'game_weeks')
      for (const wrapper of Array.isArray(gameWeeks) ? gameWeeks : getYahooCollectionItems(gameWeeks)) {
        const row = mergeYahooEntityFragments(wrapper, 'game_week')
        const week = parseNumber(row.week, null)
        const dates = yahooMatchupDates({ week_start: row.start, week_end: row.end })
        if (week != null && week >= league.startWeek && week <= league.endWeek && dates) scheduleDates.set(week, dates)
      }
    }
  }
  if (expectedScheduleWeeks.length > 0 && settings?.scoringType !== 'roto') {
    const weekParam = expectedScheduleWeeks.join(',')
    const matchupResults = await Promise.allSettled(
      teamKeys.map(async (teamKey) => {
        const matchupData = await yahooApiFetchJson(
          `${YAHOO_API_BASE}/team/${teamKey}/matchups;weeks=${weekParam}?format=json`,
          context
        )
        return parseYahooTeamMatchups(matchupData, league.season ?? new Date().getFullYear())
      })
    )

    for (const result of matchupResults) {
      if (result.status !== 'fulfilled') continue
      for (const week of result.value) {
        if (week.startDay && week.endDay) scheduleDates.set(week.week, { startDay: week.startDay, endDay: week.endDay })
        if (!scheduleByWeek.has(week.week)) {
          scheduleByWeek.set(week.week, [])
        }
        const weekEntries = scheduleByWeek.get(week.week)!
        for (const matchup of week.matchups) {
          const matchupKey = [matchup.teamKey1, matchup.teamKey2].sort().join('::')
          const exists = weekEntries.some((existing) => {
            const existingKey = [existing.teamKey1, existing.teamKey2].sort().join('::')
            return existingKey === matchupKey
          })
          if (!exists) {
            weekEntries.push(matchup)
          }
        }
      }
    }
  }

  if (scheduleByWeek.size === 0 && scoreboardResult.status === 'fulfilled') {
    for (const week of parseYahooScoreboard(scoreboardResult.value, league.season ?? new Date().getFullYear())) {
      scheduleByWeek.set(week.week, week.matchups)
      if (week.startDay && week.endDay) scheduleDates.set(week.week, { startDay: week.startDay, endDay: week.endDay })
    }
  }

  if (settings?.scoringType === 'roto') for (const week of scheduleDates.keys()) {
    if (!scheduleByWeek.has(week)) scheduleByWeek.set(week, [])
  }
  const schedule = Array.from(scheduleByWeek.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([week, matchups]) => ({
      week,
      season: league.season ?? new Date().getFullYear(),
      matchups,
      ...scheduleDates.get(week),
    }))

  const pointsAgainstByTeam = new Map<string, number>()
  for (const week of schedule) {
    for (const matchup of week.matchups) {
      if (typeof matchup.points2 === 'number') {
        pointsAgainstByTeam.set(
          matchup.teamKey1,
          (pointsAgainstByTeam.get(matchup.teamKey1) ?? 0) + matchup.points2
        )
      }
      if (typeof matchup.points1 === 'number') {
        pointsAgainstByTeam.set(
          matchup.teamKey2,
          (pointsAgainstByTeam.get(matchup.teamKey2) ?? 0) + matchup.points1
        )
      }
    }
  }
  for (const team of teams) {
    const pointsAgainst = pointsAgainstByTeam.get(team.teamKey)
    if (typeof pointsAgainst === 'number') {
      team.pointsAgainst = pointsAgainst
    }
  }

  const viewer = await resolveYahooViewer({
    leagueKey: league.leagueKey,
    teamKeys,
    markedTeamKeys: new Set(
      teamKeys.filter(
        (teamKey) =>
          metadataByTeamKey.get(teamKey)?.isOwnedByCurrentLogin || standingsByTeamKey.get(teamKey)?.isOwnedByCurrentLogin,
      ),
    ),
    loggedInGuid,
    guidByTeamKey: new Map(teams.map((team) => [team.teamKey, team.managerGuid ?? null])),
    context,
  })
  const viewerTeamKey = viewer?.teamKey ?? null
  const commissionerTeamKeys = teamKeys.filter((teamKey) => metadataByTeamKey.get(teamKey)?.isCommissioner)
  const headCommissionerTeamKeys = teamKeys.filter(
    (teamKey) => metadataByTeamKey.get(teamKey)?.isHeadCommissioner,
  )

  const transactions =
    transactionsResult.status === 'fulfilled' ? transactionsResult.value : []
  const draftPicks =
    draftResultsResult.status === 'fulfilled' ? parseYahooDraftResults(draftResultsResult.value) : []
  const previousSeasons = await discoverYahooPreviousSeasons(league, context)

  /*
   * Yahoo's player keys become our own ids HERE, so the import, every later sync and the season history
   * all store the same id for a player. Resolved in one caller only, the next sync would write Yahoo's
   * keys back over the rosters, and nearly every league screen drops those (`rosterIdSpace.ts`).
   */
  const { payload } = await resolveYahooConnectedPlayerIds({
    sourceInput,
    resolvedFromLeagueList: resolvedLeague.resolvedFromLeagueList,
    league,
    settings,
    teams,
    schedule,
    scheduleWeeksExpected: expectedScheduleWeeks.length > 0 ? expectedScheduleWeeks.length : null,
    scheduleWeeksCovered: schedule.length,
    transactions,
    draftPicks,
    previousSeasons,
    viewerTeamKey,
    viewerSignal: viewer?.signal ?? null,
    commissionerTeamKeys,
    headCommissionerTeamKeys,
    failedRosterTeamKeys,
  })
  return payload
}

/**
 * Lean per-league weekly matchup read for the parity sync. Fetches league
 * metadata (start/current/end week + season) and team keys, then each team's
 * matchups — the same verified endpoints the import uses — WITHOUT the
 * import's rosters, transactions, draft results or previous-season discovery.
 * Throws `YahooImportConnectionError` when the stored OAuth tokens are absent
 * or no longer refresh, so the caller can skip the league with an honest note.
 */
export async function fetchYahooWeeklyMatchupsForSync(
  userId: string,
  leagueKey: string
): Promise<{ season: number | null; schedule: YahooImportScheduleWeek[] }> {
  const context = await loadYahooCredential(userId)

  let metadataData: any
  try {
    metadataData = await yahooApiFetchJson(`${YAHOO_API_BASE}/league/${leagueKey}?format=json`, context)
  } catch (error) {
    if (error instanceof YahooApiResponseError && (error.status === 401 || error.status === 404)) {
      throw new YahooImportLeagueNotFoundError(
        `Yahoo league "${leagueKey}" was not found or is not available to your connected Yahoo account.`
      )
    }
    throw error
  }

  const leagueNode = mergeYahooEntityFragments({ league: metadataData?.fantasy_content?.league }, 'league')
  const season = parseNumber(leagueNode?.season, null)
  const startWeek = parseNumber(leagueNode?.start_week, null)
  const endWeek = parseNumber(leagueNode?.end_week, null)
  const currentWeek = parseNumber(leagueNode?.current_week, null)
  const isFinished = parseBoolean(leagueNode?.is_finished)
  const fullSchedule = ['head', 'headone', 'headpoint'].includes(String(leagueNode.scoring_type ?? ''))
  const weeks = buildYahooWeekRange(startWeek, isFinished || fullSchedule ? endWeek ?? currentWeek : currentWeek ?? endWeek)
  if (weeks.length === 0) return { season, schedule: [] }

  const teamsData = await yahooApiFetchJson(`${YAHOO_API_BASE}/league/${leagueKey}/teams?format=json`, context)
  const teamKeys = Array.from(parseYahooTeamsMetadata(teamsData).keys())
  if (teamKeys.length === 0) return { season, schedule: [] }

  const weekParam = weeks.join(',')
  const seasonYear = season ?? new Date().getFullYear()
  const scheduleByWeek = new Map<number, YahooImportScheduleWeek['matchups']>()
  const matchupResults = await Promise.allSettled(
    teamKeys.map(async (teamKey) => {
      const matchupData = await yahooApiFetchJson(
        `${YAHOO_API_BASE}/team/${teamKey}/matchups;weeks=${weekParam}?format=json`,
        context
      )
      return parseYahooTeamMatchups(matchupData, seasonYear)
    })
  )
  for (const result of matchupResults) {
    if (result.status !== 'fulfilled') continue
    for (const week of result.value) {
      if (!scheduleByWeek.has(week.week)) {
        scheduleByWeek.set(week.week, [])
      }
      const weekEntries = scheduleByWeek.get(week.week)!
      for (const matchup of week.matchups) {
        const matchupKey = [matchup.teamKey1, matchup.teamKey2].sort().join('::')
        const index = weekEntries.findIndex(
          (existing) => [existing.teamKey1, existing.teamKey2].sort().join('::') === matchupKey
        )
        if (index < 0) weekEntries.push(matchup)
        else if ((!weekEntries[index]!.categories1 || !weekEntries[index]!.categories2) &&
          matchup.categories1 && matchup.categories2) weekEntries[index] = matchup
      }
    }
  }

  return {
    season,
    schedule: Array.from(scheduleByWeek.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([week, matchups]) => ({ week, season: seasonYear, matchups })),
  }
}

/** One authorized current-week read for a member asking Chimmy about category totals. */
export async function fetchYahooCategoryMatchupForWeek(
  userId: string,
  leagueKey: string,
  season: number,
  week: number,
): Promise<YahooImportScheduleWeek | null> {
  if (!Number.isInteger(week) || week < 1 || week > 60) return null
  const context = await loadYahooCredential(userId)
  const data = await yahooApiFetchJson(
    `${YAHOO_API_BASE}/league/${encodeURIComponent(leagueKey)}/scoreboard;week=${week}?format=json`, context,
  )
  return parseYahooScoreboard(data, season).find((entry) => entry.week === week) ?? null
}

/* ── Owner-only contract capture (admin tool, 2026-11-25) ──────────────────────────────────────
 *
 * The owner's decision: Yahoo's per-player weekly points shape and its pending-trade shape are
 * captured ONCE, from an admin page, on the owner's OWN stored Yahoo credential, and handed back
 * as a redacted JSON download (`lib/admin/contractCapture/`). Nothing is stored.
 *
 * The request set is a CLOSED allowlist. `buildYahooContractCapturePath` is the only way a path
 * is made, and every variable part is validated against Yahoo's key grammar first, so no caller
 * parameter can steer the request anywhere else. The base URL stays the single literal at the top
 * of this file; nothing here adds a host. See contracts/yahoo/ENDPOINTS.yaml.
 */
export const YAHOO_LEAGUE_KEY_PATTERN = /^\d{1,6}\.l\.\d{1,12}$/
export const YAHOO_TEAM_KEY_PATTERN = /^\d{1,6}\.l\.\d{1,12}\.t\.\d{1,3}$/

export type YahooContractCaptureRequest =
  | { resource: 'league_teams'; leagueKey: string }
  | { resource: 'team_roster_week_stats'; teamKey: string; week: number }
  | { resource: 'league_scoreboard_week'; leagueKey: string; week: number }
  | { resource: 'pending_trades_for_team'; leagueKey: string; teamKey: string }

export class YahooContractCaptureRequestError extends Error {}

function assertCaptureWeek(week: unknown): number {
  if (typeof week !== 'number' || !Number.isInteger(week) || week < 1 || week > 18) {
    throw new YahooContractCaptureRequestError('week must be an integer from 1 to 18')
  }
  return week
}

function assertLeagueKey(key: unknown): string {
  if (typeof key !== 'string' || !YAHOO_LEAGUE_KEY_PATTERN.test(key)) {
    throw new YahooContractCaptureRequestError('not a Yahoo league key')
  }
  return key
}

function assertTeamKey(key: unknown): string {
  if (typeof key !== 'string' || !YAHOO_TEAM_KEY_PATTERN.test(key)) {
    throw new YahooContractCaptureRequestError('not a Yahoo team key')
  }
  return key
}

/**
 * The path (after the API base, before `?format=json`) for one allowlisted capture resource.
 * Throws `YahooContractCaptureRequestError` for anything outside the four resources or for a key
 * or week that does not match Yahoo's grammar — the allowlist cannot be widened by a parameter.
 */
export function buildYahooContractCapturePath(request: YahooContractCaptureRequest): string {
  switch (request?.resource) {
    case 'league_teams':
      return `league/${assertLeagueKey(request.leagueKey)}/teams`
    case 'team_roster_week_stats': {
      const week = assertCaptureWeek(request.week)
      // The import's verified `team/{key}/roster/players`, narrowed to week N with each player's
      // stats for that week (Yahoo's documented `roster;week=N` and `stats;type=week;week=N`).
      return `team/${assertTeamKey(request.teamKey)}/roster;week=${week}/players/stats;type=week;week=${week}`
    }
    case 'league_scoreboard_week':
      // Same form as `fetchYahooCategoryMatchupForWeek` above.
      return `league/${assertLeagueKey(request.leagueKey)}/scoreboard;week=${assertCaptureWeek(request.week)}`
    case 'pending_trades_for_team': {
      const leagueKey = assertLeagueKey(request.leagueKey)
      const teamKey = assertTeamKey(request.teamKey)
      if (!teamKey.startsWith(`${leagueKey}.t.`)) {
        throw new YahooContractCaptureRequestError('team key is not in that league')
      }
      // Same filter `fetchYahooPendingTrades` sends, as one page.
      return `league/${leagueKey}/transactions;types=pending_trade;team_key=${teamKey}`
    }
    default:
      throw new YahooContractCaptureRequestError('resource is not on the capture allowlist')
  }
}

/** One captured request. `body` is the parsed JSON on a 2xx, else null — an error body is never kept. */
export type YahooContractCaptureResult = {
  resource: YahooContractCaptureRequest['resource']
  httpStatus: number
  body: unknown | null
}

/** A status-preserving GET: 0 when Yahoo could not be reached, never the URL or an error body. */
async function yahooCaptureGet(path: string, context: YahooApiFetchContext): Promise<{ httpStatus: number; body: unknown | null }> {
  const url = `${YAHOO_API_BASE}/${path}?format=json`
  let response: Response
  try {
    response = await yahooRequestWithResilience(url, context.accessToken)
    if (response.status === 401 && context.refreshToken) {
      // Mutates `context` (see refreshYahooCredential); a failed refresh throws the connection error.
      const refreshedToken = await refreshYahooCredential(context)
      response = await yahooRequestWithResilience(url, refreshedToken)
    }
  } catch (error) {
    if (error instanceof YahooApiResponseError) return { httpStatus: error.status, body: null }
    throw error
  }
  if (!response.ok) {
    await Promise.resolve(response.body?.cancel?.()).catch(() => {})
    return { httpStatus: response.status, body: null }
  }
  const text = await response.text().catch(() => null)
  if (text == null) return { httpStatus: response.status, body: null }
  try {
    return { httpStatus: response.status, body: JSON.parse(text) }
  } catch {
    return { httpStatus: response.status, body: null }
  }
}

/** The team in a `league/{key}/teams` body that Yahoo marks as owned by the signed-in account. */
export function findYahooOwnedTeamKey(teamsBody: unknown): string | null {
  const leagueNode = (teamsBody as any)?.fantasy_content?.league
  const teams = getYahooCollectionItems(getYahooProperty(leagueNode, 'teams'))
  for (const wrapper of teams) {
    const team = mergeYahooEntityFragments(wrapper, 'team')
    const teamKey = typeof team.team_key === 'string' ? team.team_key : ''
    if (teamKey && isYahooTeamOwnedByCurrentLogin(team, getYahooManagers(team))) return teamKey
  }
  return null
}

/**
 * Run the owner-only Yahoo contract capture on `userId`'s OWN stored credential: the league's
 * teams (only to find which team Yahoo says the signed-in account owns), that team's week-N roster
 * with each player's week stats, the week-N scoreboard, and the pending trades involving that team.
 *
 * Returns the raw bodies for the caller to REDACT before anything leaves the server, plus the
 * credential values the redactor must prove absent. Those values never leave this process.
 * Throws `YahooImportConnectionError` when Yahoo is not connected.
 */
export async function runYahooContractCapture(
  userId: string,
  leagueInput: string,
  week: number,
): Promise<{
  leagueKey: string
  ownerTeamKey: string | null
  results: YahooContractCaptureResult[]
  credentialValues: string[]
}> {
  assertCaptureWeek(week)
  const context = await loadYahooCredential(userId)
  // Every token value this capture holds, including the one it started with if a refresh replaces it.
  const seenCredentials = new Set([context.accessToken, context.refreshToken])
  const resolved = await resolveYahooLeagueLookup(leagueInput, context)
  seenCredentials.add(context.accessToken).add(context.refreshToken)
  const leagueKey = assertLeagueKey(resolved.leagueKey)
  const results: YahooContractCaptureResult[] = []

  const run = async (request: YahooContractCaptureRequest) => {
    const got = await yahooCaptureGet(buildYahooContractCapturePath(request), context)
    seenCredentials.add(context.accessToken).add(context.refreshToken)
    results.push({ resource: request.resource, ...got })
    return got
  }

  const teams = await run({ resource: 'league_teams', leagueKey })
  const ownerTeamKey = teams.body ? findYahooOwnedTeamKey(teams.body) : null
  if (ownerTeamKey && YAHOO_TEAM_KEY_PATTERN.test(ownerTeamKey)) {
    await run({ resource: 'team_roster_week_stats', teamKey: ownerTeamKey, week })
  }
  await run({ resource: 'league_scoreboard_week', leagueKey, week })
  if (ownerTeamKey && ownerTeamKey.startsWith(`${leagueKey}.t.`)) {
    await run({ resource: 'pending_trades_for_team', leagueKey, teamKey: ownerTeamKey })
  }

  const credentialValues = [...seenCredentials].filter(
    (v): v is string => typeof v === 'string' && v.length > 0,
  )
  return { leagueKey, ownerTeamKey, results, credentialValues }
}

/** Test seam for the roster split — see `parseEspnRosterEntriesForTest`. */
export { parseYahooRoster as parseYahooRosterForTest }
export { parseYahooTeamMatchups as parseYahooTeamMatchupsForTest }
export {
  isYahooCommissionerManager as isYahooCommissionerManagerForTest,
  isYahooHeadCommissionerManager as isYahooHeadCommissionerManagerForTest,
}
