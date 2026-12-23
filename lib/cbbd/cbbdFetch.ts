import { cfbdGet, type CfbdResult } from '@/lib/cfbd-fetch'
import { getCfbdApiKey } from '@/lib/cfbd-env'

/**
 * CollegeBasketballData (CBBD) — the ADAPTER. Every export is a live call.
 *
 * CBBD is CFBD's sister API: the same key, the same monthly call quota, the same failure modes. So
 * the request itself goes through `cfbdGet` (lib/cfbd-fetch.ts), which sends the key as a Bearer
 * header, classifies a 429 as quota or throttle, and counts the shared quota off every response.
 *
 * Shapes are the committed captures in contracts/cbbd (ENDPOINTS.yaml, fixtures/), not the Python
 * client's docs: the wire is camelCase.
 *
 * DB-first: `CBBD_BASE_URL` is a monitored identifier in scripts/check-db-first-api-boundary.mjs and
 * this file is allowlisted by exact path. Its only runtime importers are the four ingestion modules:
 * lib/devy/cbbdDraftPicksStore.ts, lib/devy/cbbdDraftHistoryIngest.ts, lib/devy/cbbdRecruitsIngest.ts and
 * lib/devy/cbbdAthleteEspnLinkIngest.ts. Keep it that way — a request path that needs any of it reads
 * the stored row, never this.
 */

export const CBBD_BASE_URL = 'https://api.collegebasketballdata.com'

/** One pick from `/draft/picks` (contracts/cbbd/fixtures/draft-picks-2025.json). */
export type CbbdDraftPick = {
  /** CBBD's athlete id — the same id as the draft-year roster's `players[].id`. Null for non-college picks, and occasionally for a college one. */
  athleteId: number | null
  draftTeam: string
  sourceTeamLocation: string | null
  sourceTeamName: string | null
  /** Null for a non-college pick (an international club). */
  sourceTeamCollegeId: number | null
  sourceTeamLeagueAffiliation: string | null
  year: number
  overall: number
  round: number
  pick: number
  name: string
  position: string | null
  /** Pre-draft rank among this draft's prospects (fixture: 58 of 59 set). Drafted players only, so no denominator. */
  overallRank?: number | null
  positionRank?: number | null
}

/** One team from `/teams/roster` (contracts/cbbd/fixtures/roster-*.json). */
export type CbbdRosterTeam = {
  teamId: number
  /** ESPN's team id, as a string. */
  teamSourceId: string | null
  team: string
  season: number
  players: Array<{ id: number; sourceId: string | null; name: string }>
}

/**
 * One recruit from `/recruiting/players` (contracts/cbbd/fixtures/recruiting-2019.json, 534 rows). Only the
 * fields the ingestion reads are typed; the capture also carries school, hometown, committedTo, height, weight.
 */
export type CbbdRecruit = {
  /** CBBD's recruit row id. NOT the athlete id. */
  id: number
  /** CBBD's athlete id, the one `/draft/picks` uses. Null for a recruit CBBD never linked (fixture: 102 of 534). */
  athleteId: number | null
  /** The high-school class year the row was asked for. */
  year: number
  name: string
  /** Fixture vocabulary: PG, SG, CG, SF, PF, C. */
  position: string | null
  stars: number | null
  rating: number | null
  /** National rank in the class, 1 = best. Unique through 150 in the fixture; tied ratings share a rank below that. */
  ranking: number | null
  /** The school he committed to, an object on the wire (fixture: `{ id: 163, name: "Memphis", conference: "American" }`). Null when uncommitted (70 of 534). */
  committedTo?: { id: number; name: string; conference?: string | null } | null
}

export function getCbbdRecruits(year: number): Promise<CfbdResult<CbbdRecruit[]>> {
  return cfbdGet<CbbdRecruit[]>(`/recruiting/players?year=${year}`, getCfbdApiKey(), CBBD_BASE_URL)
}

export function getCbbdDraftPicks(year: number): Promise<CfbdResult<CbbdDraftPick[]>> {
  return cfbdGet<CbbdDraftPick[]>(`/draft/picks?year=${year}`, getCfbdApiKey(), CBBD_BASE_URL)
}

/** `season` is the season's END year: 2025 is 2024-25. */
export function getCbbdTeamRoster(season: number, team: string): Promise<CfbdResult<CbbdRosterTeam[]>> {
  return cfbdGet<CbbdRosterTeam[]>(
    `/teams/roster?season=${season}&team=${encodeURIComponent(team)}`,
    getCfbdApiKey(),
    CBBD_BASE_URL,
  )
}
