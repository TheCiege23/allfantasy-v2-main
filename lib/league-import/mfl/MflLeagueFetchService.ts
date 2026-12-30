import { XMLParser } from 'fast-xml-parser'

import { prisma } from '@/lib/prisma'
import { getDecryptedAuth } from '@/lib/league-sync-core'
import type {
  MflImportDraftPick,
  MflImportLeague,
  MflImportPayload,
  MflImportScheduleWeek,
  MflImportSettings,
  MflImportTeam,
  MflImportTransaction,
} from '@/lib/league-import/adapters/mfl/types'

import { nflImportSeason } from '@/lib/league-import/nflImportSeason'

const MFL_XML_PARSER = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '' })

type MflApiContext = {
  apiKey: string
}

interface MflFetchOptions {
  includePreviousSeasons?: boolean
  maxPreviousSeasons?: number
  minSeason?: number
}

type MflFranchiseProfile = {
  franchiseId: string
  managerId: string
  managerName: string
  teamName: string
  logoUrl: string | null
  wins: number
  losses: number
  ties: number
  rank: number | null
  pointsFor: number
  pointsAgainst: number | null
  faabRemaining: number | null
  waiverPriority: number | null
}

type ParsedMflRoster = {
  franchiseId: string
  playerIds: string[]
  starterIds: string[]
  /** Injured reserve ONLY — never the bench, never the taxi squad. */
  reserveIds: string[]
  taxiIds: string[]
  lineupBreakdownAvailable: boolean
}

class MflApiResponseError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export class MflImportConnectionError extends Error {}

export class MflImportLeagueNotFoundError extends Error {}

/**
 * MFL was reachable in principle but did not answer with data — a throttle, a 5xx, a
 * request timeout, or a network failure.
 *
 * 🛑 DISTINCT FROM "NOT FOUND", AND THE DIFFERENCE IS LOAD-BEARING. Every MFL failure that
 * was not worded as an auth or missing-league error reached `fetchMflLeagueForImport`'s
 * catch as an `MflApiResponseError` and was re-thrown as `MflImportLeagueNotFoundError`.
 * So a 429 or a five-minute MFL outage told the importing user their league id was wrong,
 * and told the scheduled collector the league was GONE rather than that the provider was
 * busy — `lib/import-os/collector/normalizedLoader.ts` acts on exactly that distinction
 * (`LEAGUE_NOT_FOUND` → stop and skip; `PROVIDER_UNAVAILABLE` → retry later).
 *
 * Sleeper (`SleeperImportUnavailableError`) and Fleaflicker
 * (`FleaflickerImportUnavailableError`) both carry this already, each added after the same
 * misdiagnosis. MFL was the last provider without it.
 */
export class MflImportUnavailableError extends Error {
  /** HTTP status when MFL answered; `null` for a timeout or network error. */
  readonly status: number | null

  constructor(message: string, status: number | null = null) {
    super(message)
    this.name = 'MflImportUnavailableError'
    this.status = status
  }
}

/** Bounded: three attempts is enough to ride out a blip without prolonging an outage. */
const MFL_FETCH_RETRIES = 3
const MFL_FETCH_TIMEOUT_MS = 15_000

/**
 * 408/429/5xx are "ask again shortly". Everything else is a settled answer from MFL and
 * retrying it only spends the request budget the 429 is asking us to conserve.
 */
function isTransientMflStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}

function describeTransientMflStatus(status: number): string {
  if (status === 429) {
    return 'MyFantasyLeague is rate-limiting us right now — your league is fine. Wait about a minute and try again.'
  }
  return `MyFantasyLeague's API is having trouble (HTTP ${status}). That is on their side — try again shortly.`
}

function mflRetryDelay(attempt: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 300 * 2 ** attempt))
}

const DEFAULT_FETCH_OPTIONS: Required<MflFetchOptions> = {
  includePreviousSeasons: true,
  maxPreviousSeasons: 8,
  minSeason: 2010,
}

function isRecord(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function toArray<T>(value: T | T[] | undefined | null): T[] {
  if (!value) return []
  return Array.isArray(value) ? value : [value]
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
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    return normalized === '1' || normalized === 'true' || normalized === 'yes'
  }
  return false
}

function parseIsoDate(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const timestamp = value > 2_000_000_000 ? value : value * 1000
    return new Date(timestamp).toISOString()
  }
  if (typeof value === 'string' && value.trim()) {
    const numeric = Number(value)
    if (Number.isFinite(numeric)) {
      const timestamp = numeric > 2_000_000_000 ? numeric : numeric * 1000
      return new Date(timestamp).toISOString()
    }
    const parsed = new Date(value)
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString()
    }
  }
  return null
}

function readMflValue(record: Record<string, any>, keys: string[]): unknown {
  for (const key of keys) {
    if (key in record && record[key] != null && record[key] !== '') {
      return record[key]
    }
  }
  return undefined
}

function stringifyMflValue(record: Record<string, any>, keys: string[], fallback = ''): string {
  const value = readMflValue(record, keys)
  if (value == null) return fallback
  return String(value).trim() || fallback
}

function numberFromMflValue(record: Record<string, any>, keys: string[], fallback: number | null = null): number | null {
  return parseNumber(readMflValue(record, keys), fallback)
}

function normalizeMflPositionLabel(value: string): string {
  return value
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^A-Z0-9_/-]/gi, '')
    .toUpperCase()
}

export function parseMflSourceInput(sourceInput: string): { leagueId: string; season: number } {
  const trimmed = sourceInput.trim()
  if (!trimmed) {
    throw new MflImportLeagueNotFoundError('MFL league ID is required.')
  }

  let leagueId = ''
  let season = nflImportSeason()

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      const url = new URL(trimmed)
      const leagueParam = url.searchParams.get('L') ?? url.searchParams.get('leagueId')
      const seasonParam = url.searchParams.get('YEAR') ?? url.searchParams.get('year')
      if (leagueParam) {
        leagueId = leagueParam.replace(/\D/g, '')
      }
      if (seasonParam) {
        season = parseNumber(seasonParam, season) ?? season
      }
      if (!seasonParam) {
        const pathSeason = url.pathname.match(/\/(\d{4})\//)
        if (pathSeason) {
          season = parseNumber(pathSeason[1], season) ?? season
        }
      }
    } catch {
      // Fall through to shorthand parsing.
    }
  }

  if (!leagueId) {
    const seasonFirst = trimmed.match(/^(\d{4})[:/](\d+)$/)
    const leagueFirst = trimmed.match(/^(\d+)[@:](\d{4})$/)
    const leagueIdMatch = trimmed.match(/[?&]L=(\d+)/i)

    if (seasonFirst) {
      season = parseNumber(seasonFirst[1], season) ?? season
      leagueId = seasonFirst[2]
    } else if (leagueFirst) {
      leagueId = leagueFirst[1]
      season = parseNumber(leagueFirst[2], season) ?? season
    } else if (leagueIdMatch) {
      leagueId = leagueIdMatch[1]
    } else if (/^\d+$/.test(trimmed)) {
      leagueId = trimmed
    }
  }

  if (!leagueId) {
    throw new MflImportLeagueNotFoundError(
      'Enter an MFL league ID, a full MFL league URL, or a season-prefixed value like 2026:12345.'
    )
  }

  return { leagueId, season }
}

function buildMflEndpointUrl(args: {
  season: number
  leagueId: string
  type: string
  apiKey: string
}): string {
  const params = new URLSearchParams({
    TYPE: args.type,
    L: args.leagueId,
    APIKEY: args.apiKey,
    JSON: '1',
  })
  return `https://api.myfantasyleague.com/${args.season}/export?${params.toString()}`
}

async function getMflAuthForUser(userId: string): Promise<MflApiContext> {
  const auth = await getDecryptedAuth(userId, 'mfl')
  if (!auth?.apiKey) {
    throw new MflImportConnectionError(
      'Save your MFL API key under Settings → Connected Accounts before importing from MyFantasyLeague.'
    )
  }
  return { apiKey: auth.apiKey }
}

function parseMflApiBody(body: string): any {
  try {
    return JSON.parse(body)
  } catch {
    return MFL_XML_PARSER.parse(body)
  }
}

function resolveMflErrorMessage(parsed: any, rawBody: string): string | null {
  if (typeof parsed?.error === 'string' && parsed.error.trim()) return parsed.error.trim()
  if (typeof parsed?.error?.message === 'string' && parsed.error.message.trim()) return parsed.error.message.trim()
  if (typeof parsed?.status?.error === 'string' && parsed.status.error.trim()) return parsed.status.error.trim()
  const textMatch = rawBody.match(/<error>([^<]+)<\/error>/i)
  if (textMatch?.[1]) return textMatch[1].trim()
  return null
}

function throwMflApiFailure(status: number, message: string): never {
  /*
   * ⚠ STATUS BEFORE WORDING, DELIBERATELY. A throttle or an outage can answer with an HTML
   * error page whose prose happens to contain "not found", and classifying that by wording
   * retires a live league on a transient failure. A league that genuinely is not there
   * answers 200-with-error or 404 — neither is transient — so every case the wording tests
   * below exist for still reaches them.
   */
  if (isTransientMflStatus(status)) {
    throw new MflImportUnavailableError(describeTransientMflStatus(status), status)
  }
  const normalized = message.toLowerCase()
  if (
    normalized.includes('league not found') ||
    normalized.includes('unknown league') ||
    normalized.includes('invalid league') ||
    normalized.includes('not found')
  ) {
    throw new MflImportLeagueNotFoundError(message)
  }
  if (
    normalized.includes('api key') ||
    normalized.includes('authentication') ||
    normalized.includes('authorized') ||
    normalized.includes('access denied') ||
    normalized.includes('permission')
  ) {
    throw new MflImportConnectionError(message)
  }
  throw new MflApiResponseError(status, message)
}

/**
 * One MFL export request, with a per-request timeout and bounded retry on transient
 * conditions (network error, timeout, 408/429/5xx).
 *
 * 🛑 NEVER LOG `url`, AND NEVER PUT IT IN A THROWN MESSAGE. `buildMflEndpointUrl` carries
 * `APIKEY` in the query string, so a logged MFL request URL publishes a long-lived
 * credential — the same defect CLAUDE.md records for Rolling Insights' `RSC_token`.
 *
 * ⚠ THE TIMEOUT IS PER ATTEMPT, NOT PER CALL. Each attempt gets its own controller, so a
 * request that hangs is abandoned and retried rather than holding the whole import open
 * until the serverless function is killed — which is what happened before, because there
 * was no timeout at all.
 */
async function requestMflJson(url: string): Promise<any> {
  for (let attempt = 0; attempt < MFL_FETCH_RETRIES; attempt++) {
    const isLastAttempt = attempt === MFL_FETCH_RETRIES - 1
    let response: Response
    let body: string

    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), MFL_FETCH_TIMEOUT_MS)
      try {
        response = await fetch(url, {
          cache: 'no-store',
          signal: controller.signal,
          headers: {
            Accept: 'application/json, text/xml;q=0.9, */*;q=0.8',
            'User-Agent': 'Mozilla/5.0 (compatible; AllFantasy/1.0)',
          },
        })
        body = await response.text()
      } finally {
        clearTimeout(timer)
      }
    } catch (error) {
      /* A network error or an abort — transient by nature, and never carries a status. */
      if (!isLastAttempt) {
        await mflRetryDelay(attempt)
        continue
      }
      const detail = error instanceof Error ? error.message : 'network error'
      throw new MflImportUnavailableError(
        `Could not reach MyFantasyLeague after ${MFL_FETCH_RETRIES} attempts (${detail}). Try again shortly.`,
        null,
      )
    }

    if (!response.ok && isTransientMflStatus(response.status) && !isLastAttempt) {
      await mflRetryDelay(attempt)
      continue
    }

    const parsed = parseMflApiBody(body)
    const message = resolveMflErrorMessage(parsed, body)

    if (!response.ok) {
      throwMflApiFailure(response.status, message || body || response.statusText)
    }

    /*
     * An error worded into a 200 body is MFL's settled answer, not a transient one — it is
     * how it reports a bad key or a missing league. Retrying it would be three requests for
     * the same "no".
     */
    if (message) {
      throwMflApiFailure(response.status, message)
    }

    return parsed
  }

  /* Unreachable: the loop either returns or throws on its last attempt. */
  throw new MflImportUnavailableError('MyFantasyLeague request did not complete.', null)
}

async function fetchMflEndpoint(args: {
  season: number
  leagueId: string
  type: string
  apiKey: string
}): Promise<any> {
  return requestMflJson(buildMflEndpointUrl(args))
}

/**
 * Import Security Closure phase — real membership verification. MFL's real
 * `TYPE=myleagues` export (confirmed live via a direct, unauthenticated
 * call: `{"leagues":{}}` for no key, a real structured envelope, not a 404)
 * returns exactly the leagues+franchise the API key's own owner is
 * associated with — the only real signal MFL exposes for "is this key
 * actually linked to a member of this league." It does NOT expose a
 * commissioner/admin flag (confirmed absent from every real MFL response
 * shape this codebase's own franchise parser already handles) — that
 * remains a user-attested claim, handled by `commissionerGate.ts`'s
 * existing attestation mechanism, not fabricated as provider-verified here.
 */
export async function fetchMflUserLeagues(
  apiKey: string,
  season: number,
): Promise<Array<{ leagueId: string; franchiseId: string | null }>> {
  const params = new URLSearchParams({ TYPE: 'myleagues', APIKEY: apiKey, JSON: '1' })
  const url = `https://api.myfantasyleague.com/${season}/export?${params.toString()}`
  /*
   * Same resilient path as every other MFL export — it had its own hand-rolled copy of the
   * fetch, so it retried nothing and timed out never. This one backs `commissionerGate`'s
   * membership check, where a single throttled request failed the gate outright.
   */
  const parsed = await requestMflJson(url)
  const entries = toArray(parsed?.leagues?.league)
  return entries
    .map((entry) => ({
      leagueId: stringifyMflValue(entry, ['league_id', 'id']),
      franchiseId: stringifyMflValue(entry, ['franchise_id', 'franchiseId']) || null,
    }))
    .filter((entry) => entry.leagueId)
}

async function discoverMflPreviousSeasons(args: {
  leagueId: string
  season: number
  apiKey: string
  maxPreviousSeasons: number
  minSeason: number
}): Promise<Array<{ season: string; sourceLeagueId: string }>> {
  const previousSeasons: Array<{ season: string; sourceLeagueId: string }> = []

  for (
    let candidateSeason = args.season - 1;
    candidateSeason >= args.minSeason && previousSeasons.length < args.maxPreviousSeasons;
    candidateSeason -= 1
  ) {
    try {
      await fetchMflEndpoint({
        season: candidateSeason,
        leagueId: args.leagueId,
        type: 'league',
        apiKey: args.apiKey,
      })
      previousSeasons.push({
        season: String(candidateSeason),
        sourceLeagueId: args.leagueId,
      })
    } catch (error) {
      if (error instanceof MflImportLeagueNotFoundError) {
        break
      }
      if (error instanceof MflImportConnectionError) {
        break
      }
      throw error
    }
  }

  return previousSeasons
}

export function parseMflSettings(leagueRaw: any): MflImportSettings | null {
  const league = isRecord(leagueRaw?.league) ? leagueRaw.league : isRecord(leagueRaw) ? leagueRaw : null
  if (!league) return null

  const startersRoot = isRecord(league.starters) ? league.starters : {}
  const starterPositions = toArray(startersRoot.position)
    .map((position) => (isRecord(position) ? position : null))
    .filter(Boolean)
    .map((position) => ({
      position: normalizeMflPositionLabel(stringifyMflValue(position!, ['name', 'position', 'id'], 'STARTER')),
      count: numberFromMflValue(position!, ['count', 'limit', 'qty'], 0) ?? 0,
    }))
    .filter((slot) => slot.count > 0)

  // Only infer bench from a complete, fixed starting lineup and an explicit
  // active roster limit. A missing or ranged position needs commissioner review.
  const total = numberFromMflValue(league, ['rosterSize', 'roster_size'])
  const starters = starterPositions.reduce((sum, slot) => sum + slot.count, 0)
  const declared = numberFromMflValue(startersRoot, ['count', 'total'])
  if (total != null && Number.isSafeInteger(total) && starters > 0 && total >= starters &&
      starterPositions.length === toArray(startersRoot.position).length &&
      starterPositions.every(slot => Number.isSafeInteger(slot.count) && !['BN', 'BE', 'IR', 'TAXI'].includes(slot.position)) &&
      (declared == null || declared === starters)) {
    starterPositions.push({ position: 'BN', count: total - starters })
  }
  const ir = numberFromMflValue(league, ['injuredReserve', 'injured_reserve'])
  if (ir != null && ir > 0 && Number.isSafeInteger(ir)) starterPositions.push({ position: 'IR', count: ir })

  const taxiCount =
    numberFromMflValue(league, ['taxi_squad', 'taxiSquad', 'taxi_limit', 'taxiLimit'], null) ?? 0
  if (taxiCount > 0) {
    starterPositions.push({ position: 'TAXI', count: taxiCount })
  }

  return {
    scoringType: stringifyMflValue(league, ['scoring_type', 'scoringType'], '') || null,
    draftType: stringifyMflValue(league, ['draft_type', 'draftType'], '') || null,
    rosterPositions: starterPositions,
    usesFaab:
      readMflValue(league, ['uses_faab', 'usesFaab', 'faab']) != null
        ? parseBoolean(readMflValue(league, ['uses_faab', 'usesFaab', 'faab']))
        : null,
    acquisitionBudget: numberFromMflValue(league, ['faab_budget', 'faabBudget', 'salary_cap_amount'], null),
    waiverType: stringifyMflValue(league, ['waiver_type', 'waiverType', 'currentWaiverType'], '') || null,
    usesTaxi: taxiCount > 0 ? true : null,
    raw: league,
  }
}

function parseMflLeague(
  leagueRaw: any,
  source: { leagueId: string; season: number },
  settings: MflImportSettings | null
): MflImportLeague {
  const league = isRecord(leagueRaw?.league) ? leagueRaw.league : isRecord(leagueRaw) ? leagueRaw : {}
  const franchises = toArray(league?.franchises?.franchise)
  const currentWeek = numberFromMflValue(league, ['current_week', 'currentWeek', 'week'], null)
  const finalWeek = numberFromMflValue(league, ['lastWeek', 'last_week'])
  const regularSeasonLength =
    numberFromMflValue(league, ['lastRegularSeasonWeek', 'last_regular_season_week', 'regularSeasonLength'], null)
  const playoffTeamCount =
    numberFromMflValue(league, ['playoff_teams', 'playoffTeams', 'playoff_team_count'], null)

  return {
    leagueId: source.leagueId,
    name: stringifyMflValue(league, ['name'], `MFL League ${source.leagueId}`),
    sport: 'NFL',
    season: source.season,
    size: franchises.length || numberFromMflValue(league, ['franchise_count', 'count'], 0) || 0,
    currentWeek,
    isFinished: source.season < nflImportSeason() ||
      (finalWeek != null && finalWeek > 0 && currentWeek != null && currentWeek > finalWeek),
    playoffTeamCount,
    regularSeasonLength,
    url: stringifyMflValue(league, ['url', 'baseURL', 'baseUrl'], '') || null,
  }
}

function buildMflFranchiseProfiles(leagueRaw: any, standingsRaw: any): Map<string, MflFranchiseProfile> {
  const profiles = new Map<string, MflFranchiseProfile>()

  const mergeFranchise = (franchiseRecord: Record<string, any>) => {
    const franchiseId = stringifyMflValue(franchiseRecord, ['id', 'franchise_id', 'franchiseId'])
    if (!franchiseId) return

    const current = profiles.get(franchiseId) ?? {
      franchiseId,
      managerId: franchiseId,
      managerName: `Manager ${franchiseId}`,
      teamName: `Franchise ${franchiseId}`,
      logoUrl: null,
      wins: 0,
      losses: 0,
      ties: 0,
      rank: null,
      pointsFor: 0,
      pointsAgainst: null,
      faabRemaining: null,
      waiverPriority: null,
    }

    const managerName =
      stringifyMflValue(franchiseRecord, ['owner_name', 'ownerName', 'owner_names'], '') ||
      stringifyMflValue(franchiseRecord, ['username', 'user_name', 'userName'], '') ||
      current.managerName
    const managerId =
      stringifyMflValue(franchiseRecord, ['owner_id', 'ownerId', 'user_id', 'userId'], '') ||
      stringifyMflValue(franchiseRecord, ['id'], current.managerId)

    profiles.set(franchiseId, {
      franchiseId,
      managerId,
      managerName,
      teamName: stringifyMflValue(franchiseRecord, ['name', 'franchise_name', 'franchiseName'], current.teamName),
      logoUrl:
        stringifyMflValue(franchiseRecord, ['icon', 'logo', 'logo_url', 'logoUrl'], '') || current.logoUrl,
      wins: numberFromMflValue(franchiseRecord, ['wins', 'h2hw'], current.wins) ?? current.wins,
      losses: numberFromMflValue(franchiseRecord, ['losses', 'h2hl'], current.losses) ?? current.losses,
      ties: numberFromMflValue(franchiseRecord, ['ties', 'h2ht'], current.ties) ?? current.ties,
      rank: numberFromMflValue(franchiseRecord, ['rank', 'standing', 'overall_rank'], current.rank),
      pointsFor:
        numberFromMflValue(franchiseRecord, ['pf', 'points_for', 'pointsFor'], current.pointsFor) ??
        current.pointsFor,
      pointsAgainst: numberFromMflValue(franchiseRecord, ['pa', 'points_against', 'pointsAgainst'], current.pointsAgainst),
      faabRemaining: numberFromMflValue(
        franchiseRecord,
        ['faab_balance', 'faabBalance', 'bbid_balance', 'bbidBalance'],
        current.faabRemaining
      ),
      waiverPriority: numberFromMflValue(
        franchiseRecord,
        ['waiverpriority', 'waiver_priority', 'waiverPriority', 'waiver_order'],
        current.waiverPriority
      ),
    })
  }

  const leagueFranchises = toArray(leagueRaw?.league?.franchises?.franchise)
  for (const franchise of leagueFranchises) {
    if (isRecord(franchise)) mergeFranchise(franchise)
  }

  const standingFranchises = toArray(standingsRaw?.standings?.franchise ?? standingsRaw?.league?.standings?.franchise)
  for (const franchise of standingFranchises) {
    if (isRecord(franchise)) mergeFranchise(franchise)
  }

  return profiles
}

function parseMflRosters(rostersRaw: any): ParsedMflRoster[] {
  const franchises = toArray(rostersRaw?.rosters?.franchise ?? rostersRaw?.league?.rosters?.franchise)
  return franchises
    .map((franchise) => {
      if (!isRecord(franchise)) return null
      const franchiseId = stringifyMflValue(franchise, ['id', 'franchise_id', 'franchiseId'])
      if (!franchiseId) return null

      const playerEntries = toArray(franchise.player)
      const playerIds: string[] = []
      const starterIds: string[] = []
      const reserveIds: string[] = []
      const taxiIds: string[] = []
      let lineupBreakdownAvailable = false

      for (const playerEntry of playerEntries) {
        if (isRecord(playerEntry)) {
          const playerId = stringifyMflValue(playerEntry, ['id', 'player_id', 'playerId'])
          if (!playerId) continue

          const rosterStatus = stringifyMflValue(playerEntry, ['status', 'type', 'lineup_status', 'lineupStatus', 'slot']).toLowerCase()
          const normalizedStatus = rosterStatus.replace(/\s+/g, '_')
          const isStarter =
            normalizedStatus.includes('starter') ||
            normalizedStatus.includes('starting') ||
            normalizedStatus.includes('lineup')
          /*
           * 🛑 BENCH, TAXI AND INJURED RESERVE WERE ONE BUCKET, AND THAT BUCKET IS
           * RENDERED AS "INJURED RESERVE". `reserve_ids` is the IR section on every
           * surface, and the bench is derived as `players − starters − reserve − taxi`
           * — so `TAXI_SQUAD` and MFL's plain `ROSTER` bench both arrived as injuries.
           * `myTeam.ts` already carries the note that a taxi rookie shown on IR sends a
           * manager to fix something that is not broken; this is where it was coming
           * from for MFL.
           */
          const isTaxi = normalizedStatus.includes('taxi')
          const isReserve =
            !isTaxi && (normalizedStatus.includes('reserve') || normalizedStatus.includes('injured') || normalizedStatus === 'ir')
          playerIds.push(playerId)
          /*
           * ⚠ ONLY A STARTER PROVES THE BREAKDOWN. `lineupBreakdownAvailable`
           * drives the adapter's `currentRosters` coverage claim, whose own note
           * says "starter versus bench status" — so a payload that classifies a
           * taxi or IR player but names no starter has not exposed a lineup, and
           * reporting `full` there is a claim we cannot back. Bench is derived
           * downstream, so it is pushed nowhere.
           */
          if (isStarter) {
            starterIds.push(playerId)
            lineupBreakdownAvailable = true
          } else if (isTaxi) {
            taxiIds.push(playerId)
          } else if (isReserve) {
            reserveIds.push(playerId)
          }
          continue
        }

        const playerId = String(playerEntry ?? '').trim()
        if (playerId) {
          playerIds.push(playerId)
        }
      }

      /*
       * 🛑 THE OLD FALLBACK PUT THE WHOLE ROSTER ON INJURED RESERVE. When MFL
       * returned no per-player status, every id was pushed into `reserveIds` — the
       * IR section — so a franchise we knew nothing about was rendered as an
       * entirely injured squad. Not knowing the lineup is honestly "everyone is on
       * the bench", which is what an empty starters/reserve/taxi set derives to,
       * and `lineupBreakdownAvailable` already reports the gap to the caller.
       */

      return {
        franchiseId,
        playerIds,
        starterIds,
        reserveIds,
        taxiIds,
        lineupBreakdownAvailable,
      }
    })
    .filter(Boolean) as ParsedMflRoster[]
}

function extractMflMatchupSides(matchup: Record<string, any>): Array<{ franchiseId: string; score?: number }> {
  const franchiseItems = toArray(matchup.franchise)
    .map((franchise) => {
      if (!isRecord(franchise)) return null
      const franchiseId = stringifyMflValue(franchise, ['id', 'franchise_id', 'franchiseId'])
      if (!franchiseId) return null
      return {
        franchiseId,
        score: numberFromMflValue(franchise, ['score', 'points', 'pf'], null) ?? undefined,
      }
    })
    .filter(Boolean) as Array<{ franchiseId: string; score?: number }>

  if (franchiseItems.length >= 2) {
    return franchiseItems.slice(0, 2)
  }

  const directFirst = stringifyMflValue(matchup, ['franchise1', 'team1', 'home'], '')
  const directSecond = stringifyMflValue(matchup, ['franchise2', 'team2', 'away'], '')
  if (directFirst && directSecond) {
    return [
      {
        franchiseId: directFirst,
        score: numberFromMflValue(matchup, ['score1', 'points1', 'homeScore'], null) ?? undefined,
      },
      {
        franchiseId: directSecond,
        score: numberFromMflValue(matchup, ['score2', 'points2', 'awayScore'], null) ?? undefined,
      },
    ]
  }

  return []
}

function parseMflSchedule(scheduleRaw: any, season: number): MflImportScheduleWeek[] {
  const weeks = toArray(scheduleRaw?.schedule?.week ?? scheduleRaw?.league?.schedule?.week)
  return weeks
    .map((weekRecord) => {
      if (!isRecord(weekRecord)) return null
      const week = numberFromMflValue(weekRecord, ['week', 'id'], null)
      if (week == null || week < 1) return null
      const matchups = toArray(weekRecord.matchup)
        .map((matchup) => {
          if (!isRecord(matchup)) return null
          const sides = extractMflMatchupSides(matchup)
          if (sides.length < 2) return null
          return {
            franchiseId1: sides[0].franchiseId,
            franchiseId2: sides[1].franchiseId,
            points1: sides[0].score,
            points2: sides[1].score,
          }
        })
        .filter(Boolean) as MflImportScheduleWeek['matchups']

      if (matchups.length === 0) return null
      return {
        week,
        season,
        matchups,
      }
    })
    .filter(Boolean) as MflImportScheduleWeek[]
}

function parseMflTransactions(transactionsRaw: any): MflImportTransaction[] {
  const transactions = toArray(
    transactionsRaw?.transactions?.transaction ?? transactionsRaw?.league?.transactions?.transaction
  )

  return transactions
    .map((transaction) => {
      if (!isRecord(transaction)) return null
      const transactionId = stringifyMflValue(transaction, ['id', 'transaction_id', 'transactionId'])
      if (!transactionId) return null

      const franchiseIds = new Set<string>()
      for (const franchise of toArray(transaction.franchise)) {
        if (!isRecord(franchise)) continue
        const franchiseId = stringifyMflValue(franchise, ['id', 'franchise_id', 'franchiseId'])
        if (franchiseId) franchiseIds.add(franchiseId)
      }
      for (const key of ['franchise1', 'franchise2', 'from_franchise', 'to_franchise']) {
        const franchiseId = stringifyMflValue(transaction, [key], '')
        if (franchiseId) franchiseIds.add(franchiseId)
      }

      const adds: Record<string, string> = {}
      const drops: Record<string, string> = {}
      for (const player of toArray(transaction.player)) {
        if (!isRecord(player)) continue
        const playerId = stringifyMflValue(player, ['id', 'player_id', 'playerId'])
        if (!playerId) continue
        const action = stringifyMflValue(player, ['action', 'type', 'status']).toLowerCase()
        const toFranchise = stringifyMflValue(player, ['to_franchise', 'franchise_id', 'destination_franchise'], '')
        const fromFranchise = stringifyMflValue(player, ['from_franchise', 'source_franchise'], '')
        if (toFranchise) franchiseIds.add(toFranchise)
        if (fromFranchise) franchiseIds.add(fromFranchise)
        if (toFranchise && (action.includes('add') || action.includes('waiver') || action.includes('claim'))) {
          adds[playerId] = toFranchise
        }
        if (fromFranchise && action.includes('drop')) {
          drops[playerId] = fromFranchise
        }
      }

      return {
        transactionId,
        type: stringifyMflValue(transaction, ['type', 'transaction_type', 'transactionType'], 'trade').toLowerCase(),
        status: stringifyMflValue(transaction, ['status'], 'completed').toLowerCase(),
        createdAt:
          parseIsoDate(readMflValue(transaction, ['timestamp', 'created', 'date', 'time'])) ?? null,
        franchiseIds: Array.from(franchiseIds),
        adds,
        drops,
      }
    })
    .filter(Boolean) as MflImportTransaction[]
}

function parseMflDraftResults(draftRaw: any): Array<{
  round: number
  pickNumber: number
  franchiseId: string
  playerId: string
}> {
  const directPicks = toArray(
    draftRaw?.draftResults?.draftUnit ??
      draftRaw?.draftResults?.draftPick ??
      draftRaw?.draftResults?.pick ??
      draftRaw?.draft?.draftUnit
  )

  const nestedRoundPicks = toArray(draftRaw?.draftResults?.round)
    .filter(isRecord)
    .flatMap((round) => toArray(round.pick ?? round.draftUnit ?? round.selection))

  const picks = [...directPicks, ...nestedRoundPicks]

  return picks
    .map((pick) => {
      if (!isRecord(pick)) return null
      const round = numberFromMflValue(pick, ['round', 'roundNumber'], null)
      const pickNumber = numberFromMflValue(pick, ['pick', 'pickNumber', 'overall_pick', 'overallPick'], null)
      const franchiseId = stringifyMflValue(pick, ['franchise', 'franchise_id', 'franchiseId', 'team'])
      const playerId = stringifyMflValue(pick, ['player', 'player_id', 'playerId', 'id'])
      if (round == null || pickNumber == null || !franchiseId || !playerId) return null
      return { round, pickNumber, franchiseId, playerId }
    })
    .filter(Boolean) as Array<{
      round: number
      pickNumber: number
      franchiseId: string
      playerId: string
    }>
}

async function loadMflPlayerMap(playerIds: string[]): Promise<Record<string, { name: string; position: string; team: string }>> {
  const uniqueIds = Array.from(new Set(playerIds.filter(Boolean)))
  if (uniqueIds.length === 0) return {}

  const identities = (await (prisma as any).playerIdentityMap.findMany({
    where: {
      mflId: { in: uniqueIds },
    },
    select: {
      mflId: true,
      canonicalName: true,
      position: true,
      currentTeam: true,
    },
  })) as Array<{
    mflId: string | null
    canonicalName: string | null
    position: string | null
    currentTeam: string | null
  }>

  return identities.reduce((acc: Record<string, { name: string; position: string; team: string }>, identity) => {
    if (!identity?.mflId) return acc
    acc[String(identity.mflId)] = {
      name: identity.canonicalName ?? String(identity.mflId),
      position: identity.position ?? 'N/A',
      team: identity.currentTeam ?? '',
    }
    return acc
  }, {})
}

function buildMflTeams(args: {
  profiles: Map<string, MflFranchiseProfile>
  parsedRosters: ParsedMflRoster[]
  playerMap: Record<string, { name: string; position: string; team: string }>
}): {
  teams: MflImportTeam[]
  lineupBreakdownAvailable: boolean
} {
  const rosterByFranchise = new Map(args.parsedRosters.map((roster) => [roster.franchiseId, roster]))
  const franchiseIds = Array.from(
    new Set<string>([...Array.from(args.profiles.keys()), ...Array.from(rosterByFranchise.keys())])
  )

  let lineupBreakdownAvailable = false
  const teams = franchiseIds.map((franchiseId) => {
    const profile = args.profiles.get(franchiseId) ?? {
      franchiseId,
      managerId: franchiseId,
      managerName: `Manager ${franchiseId}`,
      teamName: `Franchise ${franchiseId}`,
      logoUrl: null,
      wins: 0,
      losses: 0,
      ties: 0,
      rank: null,
      pointsFor: 0,
      pointsAgainst: null,
      faabRemaining: null,
      waiverPriority: null,
    }
    const roster = rosterByFranchise.get(franchiseId) ?? {
      franchiseId,
      playerIds: [],
      starterIds: [],
      reserveIds: [],
      taxiIds: [],
      lineupBreakdownAvailable: false,
    }
    lineupBreakdownAvailable ||= roster.lineupBreakdownAvailable

    const teamPlayerMap = roster.playerIds.reduce<Record<string, { name: string; position: string; team: string }>>(
      (acc, playerId) => {
        if (args.playerMap[playerId]) {
          acc[playerId] = args.playerMap[playerId]
        }
        return acc
      },
      {}
    )

    return {
      franchiseId,
      managerId: profile.managerId,
      managerName: profile.managerName,
      teamName: profile.teamName,
      logoUrl: profile.logoUrl,
      wins: profile.wins,
      losses: profile.losses,
      ties: profile.ties,
      rank: profile.rank,
      pointsFor: profile.pointsFor,
      pointsAgainst: profile.pointsAgainst,
      faabRemaining: profile.faabRemaining,
      waiverPriority: profile.waiverPriority,
      rosterPlayerIds: roster.playerIds,
      starterPlayerIds: roster.starterIds,
      reservePlayerIds: roster.reserveIds,
      taxiPlayerIds: roster.taxiIds,
      playerMap: teamPlayerMap,
    }
  })

  return { teams, lineupBreakdownAvailable }
}

function fillMflPointsAgainst(teams: MflImportTeam[], schedule: MflImportScheduleWeek[]) {
  const pointsAgainstByFranchise = new Map<string, number>()

  for (const week of schedule) {
    for (const matchup of week.matchups) {
      if (typeof matchup.points2 === 'number') {
        pointsAgainstByFranchise.set(
          matchup.franchiseId1,
          (pointsAgainstByFranchise.get(matchup.franchiseId1) ?? 0) + matchup.points2
        )
      }
      if (typeof matchup.points1 === 'number') {
        pointsAgainstByFranchise.set(
          matchup.franchiseId2,
          (pointsAgainstByFranchise.get(matchup.franchiseId2) ?? 0) + matchup.points1
        )
      }
    }
  }

  for (const team of teams) {
    if (team.pointsAgainst == null && pointsAgainstByFranchise.has(team.franchiseId)) {
      team.pointsAgainst = pointsAgainstByFranchise.get(team.franchiseId) ?? null
    }
  }
}

function attachMflPlayerDetailsToDraftPicks(args: {
  picks: Array<{ round: number; pickNumber: number; franchiseId: string; playerId: string }>
  playerMap: Record<string, { name: string; position: string; team: string }>
}): MflImportDraftPick[] {
  return args.picks.map((pick) => ({
    round: pick.round,
    pickNumber: pick.pickNumber,
    franchiseId: pick.franchiseId,
    playerId: pick.playerId,
    playerName: args.playerMap[pick.playerId]?.name ?? null,
    position: args.playerMap[pick.playerId]?.position ?? null,
    team: args.playerMap[pick.playerId]?.team ?? null,
  }))
}

/**
 * One scoring rule as MFL states it.
 *
 * `code` is MFL's own event abbreviation (its `TYPE=rules` payload names events by short
 * code). `name` is any human-readable text travelling with the rule — MFL is inconsistent
 * about supplying one, so it is optional and is the ONLY thing resolution is allowed to key
 * on. See the resolver's honesty contract.
 */
export interface MflScoringRuleRaw {
  code: string
  name: string | null
  /** Positions the rule applies to, as MFL spells them. Empty = all. */
  positions: string[]
  points: number
}

/** MFL collapses single-element arrays to objects and wraps text in `$t`. */
function mflList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (value && typeof value === 'object') return [value]
  return []
}

function mflText(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (typeof value === 'object') {
    const t = (value as Record<string, unknown>)['$t']
    if (typeof t === 'string' || typeof t === 'number') return String(t)
  }
  return ''
}

/**
 * Parse `TYPE=rules` into real scoring rules.
 *
 * ⚠ SHAPE-AGNOSTIC ON PURPOSE. MFL is not one of the providers with a committed contract
 * under `contracts/`, and this repo forbids probing a vendor to discover a response shape.
 * So this reads defensively rather than asserting a layout: it accepts the rule list under
 * any of the wrappers MFL is known to use, tolerates single-element collapse, and tolerates
 * `$t` text nodes. Anything it cannot read yields NO rule rather than a malformed one.
 *
 * ⚠ IT DOES NOT TRANSLATE CODES TO CANONICAL KEYS, AND THAT IS DELIBERATE. A guessed
 * scoring key silently mis-scores every player in the league — the failure
 * `ScoringKeyAliasResolver` documents, where unmatched keys fell through to `pts_ppr` and
 * understated defenders ~14x. Codes are carried through namespaced and resolved (or not)
 * by that one resolver, which only accepts mappings it can justify.
 */
export function parseMflScoringRules(raw: unknown): MflScoringRuleRaw[] {
  if (!raw || typeof raw !== 'object') return []
  const root = raw as Record<string, unknown>
  const container = (root.rules ?? root) as Record<string, unknown>
  const entries = mflList(
    (container as Record<string, unknown>)?.rule ?? (container as Record<string, unknown>)?.rules,
  )

  const out: MflScoringRuleRaw[] = []
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue
    const rule = entry as Record<string, unknown>

    const points = Number(mflText(rule.points))
    if (!Number.isFinite(points)) continue

    const positions = mflText(rule.positions)
      .split(/[,|\s]+/)
      .map((p) => p.trim().toUpperCase())
      .filter(Boolean)

    /* The event carries the code. It may be a bare string, an object with `$t`, or a list
       of either — a rule can name several events that share one value. */
    const events = mflList(rule.event ?? rule.events)
    const codes = (events.length > 0 ? events.map(mflText) : [mflText(rule.event ?? rule.code)])
      .map((c) => c.trim())
      .filter(Boolean)

    const name =
      [rule.name, rule.description, rule.shortDescription, rule.detailedDescription]
        .map(mflText)
        .find((n) => n.trim().length > 0) ?? null

    for (const code of codes) {
      out.push({ code: code.toUpperCase(), name: name || null, positions, points })
    }
  }
  return out
}

/** One future draft pick, as MFL states ownership of it. */
interface MflFutureDraftPickRaw {
  /** Franchise that HOLDS the pick now. */
  currentOwnerFranchiseId: string
  /** Franchise whose pick it originally is. */
  originalFranchiseId: string
  season: number
  round: number
}

/**
 * Parse `TYPE=futureDraftPicks` into pick ownership.
 *
 * 🛑 MFL LISTS EVERY FUTURE PICK A FRANCHISE HOLDS — NOT ONLY TRADED ONES, WHICH IS THE
 * OPPOSITE OF SLEEPER'S ENDPOINT AND THE ONE WAY THIS MAPPING GOES BADLY WRONG.
 * Sleeper's `/traded_picks` contains a row only once a pick has moved off its original
 * roster, which is why `persistTradedPicks` writes `traded: true` unconditionally. MFL's
 * export includes a franchise's OWN untouched picks alongside the ones it acquired. Passing
 * all of them through would mark every untraded pick in the league as traded — a league of
 * twelve managers who have never made a pick trade would import with a full board of them.
 *
 * The caller filters on `originalFranchiseId !== currentOwnerFranchiseId`; this parser
 * reports what MFL said and does not editorialise, so that rule lives in exactly one place
 * and is testable on its own.
 *
 * ⚠ SHAPE-AGNOSTIC, for the same reason `parseMflScoringRules` is: MFL has no committed
 * contract under `contracts/` and probing a vendor to learn a response shape is forbidden
 * here. Unreadable entries yield nothing rather than a half-built pick.
 */
export function parseMflFutureDraftPicks(raw: unknown): MflFutureDraftPickRaw[] {
  if (!raw || typeof raw !== 'object') return []
  const root = raw as Record<string, unknown>
  const container = (root.futureDraftPicks ?? root) as Record<string, unknown>
  const franchises = mflList(container?.franchise ?? container?.franchises)

  const out: MflFutureDraftPickRaw[] = []
  for (const f of franchises) {
    if (!f || typeof f !== 'object') continue
    const franchise = f as Record<string, unknown>
    const currentOwner = mflText(franchise.id ?? franchise.franchiseId).trim()
    if (!currentOwner) continue

    for (const p of mflList(franchise.futureDraftPick ?? franchise.futureDraftPicks)) {
      if (!p || typeof p !== 'object') continue
      const pick = p as Record<string, unknown>
      /*
       * ⚠ `Number('') === 0`, AND 0 IS FINITE. Checking `Number.isFinite` alone accepted a
       * pick whose year or round MFL left blank and silently gave it season 0 / round 0 —
       * a pick that exists, persists, and belongs to no draft. Caught by its own test.
       * The emptiness has to be rejected before the coercion, not after.
       */
      const seasonText = mflText(pick.year ?? pick.season).trim()
      const roundText = mflText(pick.round).trim()
      if (!seasonText || !roundText) continue
      const season = Number(seasonText)
      const round = Number(roundText)
      if (!Number.isFinite(season) || !Number.isFinite(round)) continue

      /* `originalPickFor` names whose pick it is. Absent means the holder's own pick —
         which is exactly the untraded case, and is preserved rather than dropped so the
         caller's filter (not this parser) decides. */
      const original =
        mflText(pick.originalPickFor ?? pick.original_pick_for ?? pick.originalFranchise).trim() ||
        currentOwner

      out.push({
        currentOwnerFranchiseId: currentOwner,
        originalFranchiseId: original,
        season: Math.trunc(season),
        round: Math.trunc(round),
      })
    }
  }
  return out
}

/**
 * The franchise → manager binding and the transaction feed for one MFL league, for the
 * Decision OS activity ingest. `fetchEspnActivityForSync` and `fetchYahooActivityForSync` are
 * the ESPN and Yahoo counterparts; this is the third.
 *
 * Deliberately NOT `fetchMflLeagueForImport`. That fetches eleven endpoints to build a whole
 * league; the ingest needs two, runs on a rotation under a shared budget, and asking for
 * rosters, rules, standings, schedule and draft results in order to read a transaction list
 * would spend a league's entire slice of that budget on data nothing here reads.
 *
 * ⚠ `transactionsFetched` EXISTS SO AN EMPTY LIST CANNOT BE READ AS "NOBODY MOVED".
 * A league with no activity and a league whose transaction export failed both parse to `[]`.
 * ESPN's fetcher carries the same flag for the same reason — the difference matters to a
 * caller deciding whether a quiet league is quiet or merely unread.
 *
 * 🛑 NEVER LOG THE URL THIS BUILDS. `buildMflEndpointUrl` puts `APIKEY` in the query string, so
 * a logged MFL request URL publishes a long-lived credential — the same defect CLAUDE.md
 * records for Rolling Insights' `RSC_token`. Log the league id and counts, never the request.
 */
export async function fetchMflActivityForSync(
  userId: string,
  leagueId: string,
  season: number,
): Promise<{
  teams: Array<{ franchiseId: string; managerKey: string }>
  transactions: MflImportTransaction[]
  transactionsFetched: boolean
}> {
  const auth = await getMflAuthForUser(userId)
  const source = { season, leagueId }

  /*
   * The league export carries the franchises; the transaction export carries the moves. Only
   * the second is allowed to fail softly: without franchises there is no manager to attribute
   * anything to, and activity bound to nobody is worse than no activity.
   */
  const [leagueRaw, transactionsResult] = await Promise.all([
    fetchMflEndpoint({ ...source, type: 'league', apiKey: auth.apiKey }),
    fetchMflEndpoint({ ...source, type: 'transactions', apiKey: auth.apiKey }).then(
      (value) => ({ ok: true as const, value }),
      () => ({ ok: false as const, value: null }),
    ),
  ])

  const profiles = buildMflFranchiseProfiles(leagueRaw, null)
  const teams = [...profiles.values()].map((profile) => ({
    franchiseId: profile.franchiseId,
    /*
     * `managerId` is MFL's `owner_id` when it supplies one and the FRANCHISE ID otherwise —
     * see `buildMflFranchiseProfiles`. Either way it is the value the importer writes to
     * `LeagueTeam.platformUserId`, which is the column the ingest resolves a claimed team
     * through, so this must stay that same expression rather than a second guess at identity.
     */
    managerKey: profile.managerId,
  }))

  return {
    teams,
    transactions: transactionsResult.ok ? parseMflTransactions(transactionsResult.value) : [],
    transactionsFetched: transactionsResult.ok,
  }
}

/**
 * The league's schedule, for the weekly-matchup collector.
 *
 * One endpoint, unlike `fetchMflActivityForSync`'s two: a matchup row needs no
 * franchise profile, because `mflMatchupParity` resolves identity against
 * `LeagueTeam` rather than against anything MFL returns here.
 *
 * 🛑 THE FRANCHISE ID IS RETURNED VERBATIM, ZERO-PADDING INTACT ("0001", not "1"),
 * and that is the entire point. `LeagueTeam.externalId` holds MFL's own padded
 * form, so anything that normalises here stops matching the row it has to join
 * to. `WeeklyMatchup.rosterId` has been TEXT in production since 2026-09-03
 * precisely so the padded id survives the write — see
 * `lib/import-os/collector/index.ts`.
 *
 * ⚠ An unplayed week's sides carry `score: undefined`, not `0`
 * (`extractMflMatchupSides`). The collector depends on that to tell a future
 * fixture from a real nil-all result; do not "tidy" it into a zero.
 */
export async function fetchMflScheduleForSync(
  userId: string,
  leagueId: string,
  season: number,
): Promise<{ schedule: MflImportScheduleWeek[] }> {
  const auth = await getMflAuthForUser(userId)
  const scheduleRaw = await fetchMflEndpoint({
    season,
    leagueId,
    type: 'schedule',
    apiKey: auth.apiKey,
  })
  return { schedule: parseMflSchedule(scheduleRaw, season) }
}

export async function fetchMflLeagueForImport(
  userId: string,
  sourceInput: string,
  options: MflFetchOptions = {}
): Promise<MflImportPayload> {
  const opts = { ...DEFAULT_FETCH_OPTIONS, ...options }
  const source = parseMflSourceInput(sourceInput)
  const auth = await getMflAuthForUser(userId)

  let leagueRaw: any
  let rostersRaw: any
  try {
    ;[leagueRaw, rostersRaw] = await Promise.all([
      fetchMflEndpoint({ ...source, type: 'league', apiKey: auth.apiKey }),
      fetchMflEndpoint({ ...source, type: 'rosters', apiKey: auth.apiKey }),
    ])
  } catch (error) {
    if (
      error instanceof MflImportConnectionError ||
      error instanceof MflImportLeagueNotFoundError ||
      /*
       * ⚠ MUST NOT BECOME "NOT FOUND". A throttle, a 5xx or a timeout says nothing about
       * whether this league exists, and the branch below would tell the user their id was
       * wrong and tell the collector to stop refreshing a live league.
       */
      error instanceof MflImportUnavailableError
    ) {
      throw error
    }
    if (error instanceof MflApiResponseError) {
      throw new MflImportLeagueNotFoundError(
        `MFL league "${source.leagueId}" was not found for season ${source.season}.`
      )
    }
    throw error
  }

  const optionalResults = await Promise.allSettled([
    fetchMflEndpoint({ ...source, type: 'standings', apiKey: auth.apiKey }),
    fetchMflEndpoint({ ...source, type: 'schedule', apiKey: auth.apiKey }),
    fetchMflEndpoint({ ...source, type: 'transactions', apiKey: auth.apiKey }),
    fetchMflEndpoint({ ...source, type: 'draftResults', apiKey: auth.apiKey }),
    /*
     * 🛑 NEVER REQUESTED, WHICH IS WHY MFL SCORING WAS A GUESS FROM THE LEAGUE'S NAME.
     *
     * `detectMflScoringFormat` read `settings.scoringType ?? league.name`, lowercased it and
     * looked for "ppr" and "half" — so a league called "The Half Pint Dynasty" was assigned
     * half-PPR scoring, and any NFL league that did not describe itself was assigned
     * "standard" outright. The rules existed the whole time behind `TYPE=rules` and nothing
     * asked for them.
     *
     * Optional like its four neighbours: a league whose key cannot read rules still imports,
     * it simply reports scoring as missing rather than inventing a format.
     */
    fetchMflEndpoint({ ...source, type: 'rules', apiKey: auth.apiKey }),
    /*
     * Future draft picks — the dynasty asset MFL publishes and this importer never asked
     * for. Sleeper was the ONLY provider emitting `traded_picks`, and the canonical types
     * call these "the single most valuable dynasty asset outside of players themselves".
     * Optional like its neighbours: a redraft league returns nothing and imports fine.
     */
    fetchMflEndpoint({ ...source, type: 'futureDraftPicks', apiKey: auth.apiKey }),
  ])

  const standingsRaw = optionalResults[0].status === 'fulfilled' ? optionalResults[0].value : null
  const scheduleRaw = optionalResults[1].status === 'fulfilled' ? optionalResults[1].value : null
  const transactionsRaw = optionalResults[2].status === 'fulfilled' ? optionalResults[2].value : null
  const draftRaw = optionalResults[3].status === 'fulfilled' ? optionalResults[3].value : null
  const rulesRaw = optionalResults[4].status === 'fulfilled' ? optionalResults[4].value : null
  const futurePicksRaw = optionalResults[5].status === 'fulfilled' ? optionalResults[5].value : null

  const settings = parseMflSettings(leagueRaw)
  const league = parseMflLeague(leagueRaw, source, settings)
  const profiles = buildMflFranchiseProfiles(leagueRaw, standingsRaw)
  const parsedRosters = parseMflRosters(rostersRaw)

  const allReferencedPlayerIds = Array.from(
    new Set(
      parsedRosters.flatMap((roster) => roster.playerIds).concat(
        parseMflDraftResults(draftRaw).map((pick) => pick.playerId)
      )
    )
  )
  const playerMap = await loadMflPlayerMap(allReferencedPlayerIds)
  const { teams, lineupBreakdownAvailable } = buildMflTeams({
    profiles,
    parsedRosters,
    playerMap,
  })

  if (teams.length === 0) {
    throw new MflImportLeagueNotFoundError(
      `MFL league "${source.leagueId}" was found, but no franchise data was available for import.`
    )
  }

  const schedule = scheduleRaw ? parseMflSchedule(scheduleRaw, source.season) : []
  fillMflPointsAgainst(teams, schedule)

  const transactions = transactionsRaw ? parseMflTransactions(transactionsRaw) : []
  const draftPicks = attachMflPlayerDetailsToDraftPicks({
    picks: draftRaw ? parseMflDraftResults(draftRaw) : [],
    playerMap,
  })
  const previousSeasons = opts.includePreviousSeasons
    ? await discoverMflPreviousSeasons({
        leagueId: source.leagueId,
        season: source.season,
        apiKey: auth.apiKey,
        maxPreviousSeasons: opts.maxPreviousSeasons,
        minSeason: opts.minSeason,
      })
    : []

  return {
    sourceInput,
    league,
    settings,
    teams,
    schedule,
    transactions,
    draftPicks,
    playerMap,
    lineupBreakdownAvailable,
    previousSeasons,
    /* Real rules, or an empty list when the key could not read them — never a guess. */
    scoringRules: parseMflScoringRules(rulesRaw),
    futureDraftPicks: parseMflFutureDraftPicks(futurePicksRaw),
  }
}

/** Test seam for the roster split — see `parseEspnRosterEntriesForTest`. */
export { parseMflRosters as parseMflRostersForTest }
