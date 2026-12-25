import { readAuctionKeepers } from '@/lib/keeper/auctionKeeperCost'
import { currentSGNflPool, enforceCurrentSGNflEntries } from '@/lib/survivor-guillotine/currentNflPool'
import { ffcObservationIsFresh } from '@/lib/adp/ffcObservation'
import { buildObservedAdpIdentityIndex, observedAdpCanonicalId, observedAdpForPlayer } from './observedAdpIdentity'
import { nflDraftSeasonLine } from './nflDraftSeasonLine'
import { byeWeekForTeam, loadDraftPoolByeWeekMap } from './draftPoolByeWeeks'
import { collegeByeWeekFor, loadCollegeByeIndex, type CollegeByeIndex } from './collegeByeWeeks'
import { observedAdpSeason } from './observedAdpSeason'
import { reconcileCurrentDraftSeeds } from './reconcileCurrentDraftSeeds'
import { loadStoredDraftSeasonStats } from './storedDraftSeasonStats'
import { buildNcaabDraftSeasonLine, buildNcaabLeagueScorer, loadNcaabSeasonBoxes, pickNcaabDraftBox, type NcaabSeasonBoxes } from './ncaabDraftSeason'
import { loadNcaabEspnHeadshotsByRiId, resolveNcaabDraftHeadshot } from './ncaabDraftHeadshots'
import { attachTeamDefenseStats, loadNflTeamDefenseSeason, type TeamDefenseByTeam } from './nflTeamDefenseSeason'
/**
 * Single server source for normalized draft pool rows (same enrichment as GET /draft/pool).
 * Use from API route, DraftWorker, autopick fallback, and tests.
 */

import { toImageUrl } from '@/lib/media/imageUrl'
import { prisma } from '@/lib/prisma'
import { sharedRead } from '@/lib/af-projections/sharedReadCache'
import { listInjuryFacts } from '@/lib/injuries/injuryReadPort'
import { classifyAvatarSource } from '@/lib/draft-room/classify-avatar-source'
import { getPlayerPoolForLeague } from '@/lib/sport-teams/SportPlayerPoolResolver'
import { normalizePlayer, type NormalizedDraftEntry } from '@/lib/draft-asset-pipeline'
import { cooperativeMap } from '@/lib/async-cooperative-map'
import { ANNUAL_C2C_DRAFT } from '@/lib/live-draft-engine/annualC2CDraft'
import { entryRookieVerdict, hasRookieVerdicts, resolveRookieFilterState, type RookieFilterState } from '@/lib/draft-room/rookieFilterState'
import { availableNflRookies } from '@/lib/draft-room/availableNflRookies'
import { isClassMember, testNflClass } from '@/lib/draft-room/nflDraftClass'
import { isRookieDraftEligible, type RookieRuleEntry } from '@/lib/draft-room/dynastyRookieRule'
import { resolveDraftIdProvenance, type DraftIdProvenance } from './draftIdProvenance'
import {
  applySoccerClubNames,
  applyStoredTeamLogos,
  isCollegeDraftEntry,
  loadCollegeSchoolLogoResolver,
  loadDraftPoolTeamLogoResolver,
  loadSoccerClubNames,
} from '@/lib/draft-room/draftPoolTeamLogos'
import { getLeagueDraftTemplatePayload } from '@/lib/league/league-draft-template-payload'
import { draftRoundSide, poolTypeForStartupDraftLabel } from '@/lib/draft-defaults/startupCollegeDraft'
import { isDevyLeague } from '@/lib/devy'
import { readCollegeConferenceScope } from '@/lib/college/conferenceScope'
import { describeCollegeTransfer, portalYearFor } from '@/lib/devy/portalMoves'
import { usageDepthNote } from '@/lib/college/usageDepth'
import { loadUsageDepthIndex, usageForSchool } from '@/lib/college/usageDepthStore'
import { devySchoolsInScope, loadDevySchoolConferences } from '@/lib/college/devySchoolConferences'
import { currentNcaabRosterEvidence } from '@/lib/devy/ncaabRosterPool'
import { ncaabBoardOutlook } from '@/lib/devy/ncaabProspectProfile'
import { getPromotedProPlayerIdsExcludedFromRookiePool } from '@/lib/devy'
import { isC2CLeague, getC2CPromotedProPlayerIdsExcludedFromRookiePool } from '@/lib/merged-devy-c2c'
import type { LeagueSport } from '@prisma/client'
import {
  getEffectiveLeagueRosterTemplate,
  starterEligiblePlayerPositionsFromTemplate,
} from '@/lib/league/getEffectiveLeagueRosterTemplate'
import { DEFAULT_SPORT } from '@/lib/sport-scope'
import {
  draftPoolRowMatchesEligiblePositions,
} from '@/lib/draft-room/draft-pool-eligible-positions'
import {
  defaultNflPlayerStatsSeason,
  loadRollingInsightsSeasonByDraftPoolKey,
  loadRollingInsightsStatsDetailByPlayerIds,
  loadPlayerSeasonStatsFallback,
  resolveNflDraftPoolAnalytics,
  type RollingInsightsSeasonSlice,
  type RollingInsightsStatsDetailRow,
} from '@/lib/draft/analytics/nfl-rolling-insights-draft-analytics'
import {
  buildNflDraftProjectionSplits,
  emptyNflDraftProjectionSplits,
  type NflDraftProjectionSplits,
} from '@/lib/draft/analytics/nfl-draft-pool-projection-splits'
import {
  loadNflRookieLookup,
  lookupYearsExp,
  type NflRookieFetchSource,
  type NflRookieLookup,
} from '@/lib/draft-room/nflRookieLookup'
import { devyPoolSportForDraftSport, resolveNonNflRookieFields } from '@/lib/draft-room/nonNflRookieFields'
import {
  canonicalName,
  canonicalPosition,
  canonicalTeam,
  isFreeAgentTeam,
  looksLikeSleeperNumericId,
  providerIdIsUsableForPlayer,
  strictIdentityKey,
  strictIdentityKeyWithTeam,
  suffixlessCanonicalName,
} from '@/lib/draft-room/player-canonical-identity'
import { normalizeDraftPoolInjuryStatus } from '@/lib/draft-room/injury-status-normalization'
import { compareDraftEntriesByStableRank, resolvePreferredAdp } from '@/lib/draft-room/adp-ordering'
import { dbFirstMode } from '@/lib/db-first-mode'
import { DraftPoolMergeIndex } from './DraftPoolMergeIndex'
import { draftPoolBuildKey, shareDraftPoolBuild } from './shareDraftPoolBuild'
import { applyPositionAwareProjectionFallbacks, type ProjectionFallbackDiagnostics } from '@/lib/draft-room/position-aware-projection-fallback'
import {
  loadSportsPlayerRecordMapsForDraftPool,
  lookupSportsPlayerRecordAugmentDetailed,
  type DraftSeasonStatLine,
} from '@/lib/draft-room/sportsPlayerRecordDraftEnrichment'
import {
  loadAfBaselineProjectionsByCfbdIds,
  loadAfBaselineProjectionsByRollingInsightsIds,
  type AfBaselineProjection,
} from '@/lib/af-projections/readAfProjections'

/** The CFBD athlete id a CFBD pool row carries, or null: the key college football projections are filed under. */
export function cfbdIdOfPoolRow(
  row: { external_source_id?: string | null; metadata?: Record<string, unknown> | null } | null | undefined,
): string | null {
  if (!row || String(row.metadata?.source ?? '').trim().toLowerCase() !== 'cfbd') return null
  const id = String(row.external_source_id ?? '').trim()
  return /^\d+$/.test(id) ? id : null
}
import { PlayerMismatchCollector } from '@/lib/player-identity/playerMismatchLogger'
import { isFreeAgentTeam as isNormalizedFreeAgentTeam } from '@/lib/player-identity/playerIdentityResolution'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import {
  isSeasonStatsRookieSport,
  loadSeasonStatsRookieVerdicts,
  rollingInsightsIdOfPoolRow,
  type RookieVerdict,
} from '@/lib/draft-room/seasonStatsRookieStatus'
import { rookieClassYear } from '@/lib/draft-room/rookieFilterPredicate'
import { foldInjuryTeam } from '@/lib/injuries/matchInjuryRows'
import { buildPlayerKey } from '@/lib/adp/computeAllFantasyAdp'
import { computeAfAdp } from '@/lib/adp/afAdp'
import type { AdpCorpusSplit } from '@/lib/adp/loadAdpBoard'
import { loadNhlFantraxProspects } from '@/lib/player-identity/nhlFantraxProspects'
import { identityNameKey } from '@/lib/redraft/rosterGameLogIdBridge'
import { isTeamlessExemptProspect, nhlProspectRawRows, shouldOfferNhlFantraxProspects } from '@/lib/draft-room/nhlProspectPoolRows'
import { loadMlbFantraxProspects } from '@/lib/player-identity/mlbFantraxProspects'
import { mlbProspectRawRows, shouldOfferMlbFantraxProspects } from '@/lib/draft-room/mlbProspectPoolRows'
import { linkedProIdsForRosteredProspects } from '@/lib/devy/prospectCallUps'
import { heldNbaRookies } from '@/lib/devy/nbaProLink'
import { formatCountsTaxiAndDevy } from '@/lib/draft/draftSettingsPolicy'
import { loadSoccerYouthProspects } from '@/lib/player-identity/soccerYouthProspects'
import { shouldOfferSoccerYouthProspects, soccerYouthRawRows } from '@/lib/draft-room/soccerYouthPoolRows'
import { shouldVerifyCurrentNbaRoster, loadNbaSurvivorRosterEligibility, nbaSurvivorPlayerIdMatches, nbaSurvivorPlayerIsEligible, type NbaRosterEligibility } from '@/lib/draft-room/nbaSurvivorRosterEligibility'

const DEFAULT_LIMIT = 300
const DEVY_POOL_LIMIT = 200
/** College players left on the board when a draft's last college round ends. */
const DEVY_POOL_SPARE = 100

/**
 * How many college players the board reads: enough for every college round of the draft, with some to spare. A 12-team C2C
 * league drafts 228 (football) or 288 (basketball), past the fixed 200, so its last college rounds had nobody to pick.
 */
export function collegePoolSize(session: { rounds?: number | null; teamCount?: number | null; draftModeLabel?: string | null; devyConfig?: unknown; c2cConfig?: unknown } | null | undefined): number {
  const rounds = Math.max(0, Number(session?.rounds) || 0)
  const collegeRounds = Array.from({ length: rounds }, (_, i) => i + 1).filter((round) => draftRoundSide(session, round) === 'college').length
  return Math.max(DEVY_POOL_LIMIT, collegeRounds * (Number(session?.teamCount) || 0) + DEVY_POOL_SPARE)
}

/**
 * Which college players fill the pool, best first. Football has a real devy ADP (Fantrax). Basketball has none:
 * every NCAAB row's `devyAdp` is null, so ordering by it returned an arbitrary 200 of about 5,500 players. There
 * the order is national recruiting rank (`lib/devy/ncaabProspectProfile.ts`), nulls last, then id so the page is
 * the same on every load.
 */
function devyPoolOrderBy(devySport: string | null | undefined) {
  return devySport === 'NCAAB' ? [{ recruitingRanking: 'asc' as const }, { id: 'asc' as const }] : { devyAdp: 'asc' as const }
}
const IDP_POOL_LIMIT = 200
const IDP_POSITIONS = ['DE', 'DT', 'LB', 'CB', 'S']
const ADP_IMPORT_SOURCES_EXCLUDED = ['ai_adp', 'allfantasy_app', 'custom', 'consensus']

export type PoolType =
  | 'startup_vet'
  | 'rookie'
  | 'devy'
  | 'startup_pro'
  | 'startup_college'
  | 'startup_merged'
  | 'college'
  | 'merged_rookie_college'

export type DraftPoolRawRow = {
  name?: string
  playerName?: string
  full_name?: string
  position?: string
  pos?: string
  team?: string | null
  teamAbbr?: string | null
  playerId?: string | null
  sleeperId?: string | null
  id?: string | null
  adp?: number | null
  bye?: number | null
  byeWeek?: number | null
  injuryStatus?: string | null
  status?: string | null
  secondaryPositions?: string[]
  college?: string | null
  isDevy?: boolean
  school?: string | null
  classYearLabel?: string | null
  /** A college player's transfer-portal move, as one line for his card (lib/devy/portalMoves.ts). */
  transferNote?: string | null
  /** A college football player's place at his school by usage (lib/college/usageDepth.ts). */
  depthNote?: string | null
  draftGrade?: string | null
  projectedLandingSpot?: string | null
  draftEligibleYear?: number | null
  recruitingRank?: number | null
  /** A college basketball prospect's chance of being drafted in the drafts he has left, 0-100 (ncaabBoardOutlook). */
  draftOutlookPct?: number | null
  /** True when that figure is a lower rank band's: he is at least this likely. */
  draftOutlookFloor?: boolean
  graduatedToNFL?: boolean
  poolType?: 'college' | 'pro'
  imageUrl?: string | null
  age?: number | null
  fantasyPointsPerGame?: number | null
  statSeason?: string | null
  nbaDraftStats?: { pointsPerGame: number | null; reboundsPerGame: number | null; minutesPerGame: number | null } | null
  /** MLB / NHL season line (`extractMlbDraftSeasonStats` / `extractNhlDraftSeasonStats`). */
  seasonStatLine?: DraftSeasonStatLine | null
  /** MLB / NHL: AF projection, PER GAME (DraftKings-style), from `AFProjectionSnapshot`. */
  afProjectionPerGame?: number | null
  lifetimeValue?: number | null
  nflDraftProjectionSplits?: NflDraftProjectionSplits
  /** D.7 â Sleeper years_exp; 0 = rookie. Only attached for NFL pools. */
  yearsExp?: number | null
  isRookie?: boolean | null
  /** Block B.2-A â rookie inference metadata for non-NFL sports.
   * Sport propagated so the predicate can branch on per-sport rules.
   * Year fields normalized to camelCase here; pool rows may surface either
   * snake_case or camelCase from upstream sources. */
  sport?: string
  draftYear?: number | string | null
  rookieYear?: number | string | null
  debutYear?: number | string | null
  firstSeasonYear?: number | string | null
  classYear?: string | null
  /** Internal: preserve source IDs before any backfill or reconciliation. */
  sourcePlayerId?: string | null
  sourceSleeperId?: string | null
  draftIdProvenance?: DraftIdProvenance
  /** NHL / MLB rookie drafts: a Fantrax-only prospect (`lib/draft-room/nhlProspectPoolRows.ts`, `mlbProspectPoolRows.ts`). */
  prospectSource?: 'fantrax'
}

export type GetResolvedDraftPoolOptions = {
  limit?: number
  poolType?: PoolType | null
  /** Normalized lowercase trimmed names â excludes rows matching drafted picks by name. */
  excludeDraftedNames?: ReadonlySet<string>
  excludeDraftedPlayerIds?: ReadonlySet<string>
  /**
   * When provided, skips getEffectiveLeagueRosterTemplate (caller already loaded for cache keys).
   */
  effectiveLeagueTemplate?: Awaited<ReturnType<typeof getEffectiveLeagueRosterTemplate>>
  /**
   * Build the board for THIS mode instead of the league's current draft session's. A supplemental draft
   * (lib/dispersal-draft/supplementalPool.ts) runs beside the league's real draft, at any time, so it
   * asks for `{ draftModeLabel: 'supplemental', playerPool: 'rookies_only' }`: nobody already rostered,
   * rookies only. Part of the build key, so it never shares a cached build with the real board.
   */
  modeOverride?: { draftModeLabel: string; playerPool: string }
}

export type GetResolvedDraftPoolResult = {
  entries: NormalizedDraftEntry[]
  sport: LeagueSport
  count: number
  rosterConfigurationIncomplete: boolean
  projectionDiagnostics?: ProjectionFallbackDiagnostics
  poolType?: PoolType
  /*
   * ⚠ `enabled: boolean`, NOT `enabled: true`. The literal type encoded a bug: a
   * disabled league sent NO config at all, so every consumer lost the distinction
   * between "this league has no devy/C2C concept" and "it has one, currently off".
   * The commissioner control center gates its enable toggle on this object, so the
   * toggle that turns the feature ON was unreachable whenever it was off — a one-way
   * switch. See the emission site below.
   */
  devyConfig?: { enabled: boolean; devyRounds: number[] }
  c2cConfig?: { enabled: boolean; collegeRounds: number[] }
  isIdp?: boolean
  /**
   * Whether a "rookies only" session's filter actually narrowed the board. See
   * `resolveRookieFilterState` — `fallback_no_rookie_data` means the full pool is being
   * shown on a rookies-only board, and the draft room says so.
   */
  rookieFilterState?: RookieFilterState
  /**
   * Players a rookies-only verdict pool removed as proven non-rookies. Stored with the warm
   * snapshot so the pick check can still refuse them (`serverRookieStatus.ts`).
   */
  provenNonRookies?: ProvenNonRookie[]
  /** Rookies-only board holding exactly the eligible rookies: anyone absent is refused at pick time. */
  strictRookieBoard?: boolean
}

export type SportPoolRow = {
  full_name: string
  position: string
  team_abbreviation: string | null
  external_source_id: string | null
  /**
   * The Sleeper id when this row has one. NOT interchangeable with
   * `external_source_id`, which is `sleeperId ?? externalId` and so can carry a
   * Rolling Insights number that looks identical to a Sleeper one.
   */
  sleeper_id?: string | null
  metadata?: Record<string, unknown>
  injury_status: string | null
  secondary_positions?: string[]
  image_url?: string | null
  status?: string | null
  player_id?: string | null
  age?: number | null
  /** Block B.2-A â rookie inference inputs surfaced from SportsPlayer when
   * available. Both snake_case (DB) and camelCase (already-normalized) are
   * accepted so the resolver can read either shape without a refactor. */
  draft_year?: number | string | null
  draftYear?: number | string | null
  rookie_year?: number | string | null
  rookieYear?: number | string | null
  debut_year?: number | string | null
  debutYear?: number | string | null
  first_season_year?: number | string | null
  firstSeasonYear?: number | string | null
  class_year?: string | null
  classYear?: string | null
  class_year_label?: string | null
  classYearLabel?: string | null
}

type InjuryLookupRow = {
  playerId: string
  playerName: string
  team: string
  status: string
  bodyPart: string | null
  notes: string | null
  gameStatus: string | null
  reportDate: Date
  week: number | null
}

function injuryNameTeamKey(name: string | null | undefined, team: string | null | undefined): string {
  return `${canonicalName(name)}|${canonicalTeam(team)}`
}

function injuryNameKey(name: string | null | undefined): string {
  return canonicalName(name)
}

/**
 * Identity key for player name dedupe.
 *
 * Phase 2 (Player Pool Identity Cleanup): delegates to the shared
 * `canonicalName` helper which strips apostrophes, dots, suffixes (Jr/Sr/III)
 * and collapses single-letter token pairs. The previous body (`.trim().toLowerCase()`)
 * left Ja'Marr/Jamarr, A.J./AJ, MHJ/MH-Jr as different keys â every SportsPlayer
 * cache lookup MISSED, which is why the audit reported `missing sleeperId: 1963/1963`.
 *
 * Both the cache build and the lookup go through this function, so equality
 * is preserved automatically across all 20+ call sites.
 */
export function normalizeDraftPoolNameForDedupe(name: string): string {
  return canonicalName(name)
}

function normalizeKeyPart(value: string | null | undefined): string {
  return String(value ?? '').trim().toLowerCase()
}

/**
 * Map-build only: TheSportsDB stores full English position names ("Wide Receiver",
 * "Running Back") while every other source and all pool rows use abbreviations
 * ("WR", "RB"). Without this normalization, the sportsPlayer maps get keyed on
 * "wide receiver" while pool lookups use "wr" â they never match and the
 * TheSportsDB high-quality cutout images are silently skipped.
 *
 * Called only when building the sportsPlayer maps; the lookup side uses the
 * pool row's native (already-abbreviated) position, so no lookup-side changes
 * are needed.
 */
const POSITION_FULL_TO_ABBREV: Record<string, string> = {
  'wide receiver': 'wr',
  'running back': 'rb',
  'quarterback': 'qb',
  'tight end': 'te',
  'kicker': 'k',
  'punter': 'p',
  'fullback': 'fb',
  'full-back': 'fb',
  'linebacker': 'lb',
  'outside linebacker': 'olb',
  'inside linebacker': 'ilb',
  'middle linebacker': 'mlb',
  'cornerback': 'cb',
  'safety': 's',
  'defensive end': 'de',
  'defensive tackle': 'dt',
  'defensive back': 'db',
  'defensive lineman': 'dl',
  'offensive tackle': 'ot',
  'offensive guard': 'og',
  'offensive lineman': 'ol',
  'guard': 'g',
  'center': 'c',
  'long snapper': 'ls',
  'nose tackle': 'nt',
  'right tackle': 'rt',
}

/** True when the league's lineup starts two quarterbacks — a superflex slot or two QB slots. */

/**
 * Every SportsPlayer row for a sport that carries a headshot or a Sleeper id — the draft pool's image and
 * id-bridge source.
 *
 * ⚠ THIS WAS THE #4 READ BY ROWS RETURNED (pg_stat_statements, 2026-12-02): ~7,800 rows per call, ~2,500
 * calls a day, re-read on every pool build for data the headshot backfill and player syncs change a few
 * times a day. Shared for 10 minutes per sport per process through `sharedRead`, so the pool builds that
 * arrive together (a draft room, its prewarm cron, the mock lobby) read it once. A failed read is not
 * cached; each caller gets its own array (the rows are only read). Off under Vitest unless a test turns
 * the cache on, so a suite mocking `sportsPlayer.findMany` per test still sees its own rows.
 */
const SPORTS_PLAYER_IMAGE_ROWS_TTL_MS = 10 * 60_000

async function loadSportsPlayerImageRows(sport: string) {
  const rows = await sharedRead('draft-pool-sportsplayer-images', sport, SPORTS_PLAYER_IMAGE_ROWS_TTL_MS, () =>
    prisma.sportsPlayer.findMany({
      where: {
        sport: sport as any,
        OR: [{ imageUrl: { not: null } }, { sleeperId: { not: null } }],
      },
      select: { name: true, position: true, team: true, imageUrl: true, source: true, sleeperId: true },
      take: 10000,
      orderBy: [{ source: 'desc' }],
      // Source priority (desc alphabetical, first-wins): thesportsdb > sleeper > rolling_insights > backfill
      // TheSportsDB transparent-cutout images are highest quality; Sleeper CDN fills gaps.
    }),
  )
  return [...rows]
}

export async function leagueStartsTwoQuarterbacks(leagueId: string): Promise<boolean> {
  const payload = await getLeagueDraftTemplatePayload(leagueId).catch(() => null)
  const slots = payload?.template?.slots ?? []
  let qbStarters = 0
  for (const slot of slots) {
    const name = String(slot.slotName ?? '').trim().toUpperCase()
    const starters = Math.max(0, Number(slot.starterCount ?? 0))
    if (starters === 0) continue
    // Our templates spell it three ways (`SUPERFLEX`, `SUPER_FLEX`, `SF`).
    if (name === 'SUPERFLEX' || name === 'SUPER_FLEX' || name === 'SF') return true
    if (name === 'QB') qbStarters += starters
  }
  return qbStarters >= 2
}

/** TheSportsDB lists staff beside players ("Assistant Coach", "Owner", "General Manager"). */
export function isNonPlayerRosterRole(position: string | null | undefined): boolean {
  return /coach|owner|president|manager|chairman|ceo|director|scout|trainer|\bhc\b/i.test(String(position ?? ''))
}

/** Photo sources, best first — the same order the SportsPlayer query ranks them in. */
const NON_NFL_PHOTO_SOURCE_ORDER = ['thesportsdb', 'api_football', 'cfbd', 'sleeper', 'rolling_insights', 'backfill']

/**
 * The photo for a name only when exactly ONE person carries it in the best source that has the
 * name at all. Two people with the name in that source is ambiguous and yields nothing — a lower
 * source is not consulted, because it cannot say which of the two the pool row is.
 */
export function uniqueNamePhoto(bySource: Map<string, string[]> | undefined): string | null {
  if (!bySource) return null
  const ordered = [
    ...NON_NFL_PHOTO_SOURCE_ORDER.filter((src) => bySource.has(src)),
    ...[...bySource.keys()].filter((src) => !NON_NFL_PHOTO_SOURCE_ORDER.includes(src)),
  ]
  for (const src of ordered) {
    const urls = [...new Set(bySource.get(src) ?? [])]
    if (urls.length === 0) continue
    return urls.length === 1 ? urls[0]! : null
  }
  return null
}

function normalizePositionForMapKey(pos: string | null | undefined): string {
  const lower = String(pos ?? '').trim().toLowerCase()
  return POSITION_FULL_TO_ABBREV[lower] ?? lower
}

/**
 * Phase 2 â delegated to shared `canonicalName`. The previous body turned
 * apostrophes into spaces and special-cased only `de von â devon`, missing
 * Ja'Marr / D'Andre / O'Donnell etc. `canonicalName` strips apostrophes outright
 * and applies the same rule to every name. The `LOOSE_NAME_ALIASES` map (`cam â cameron`)
 * is no longer applied; if a Cam vs. Cameron alias is needed it should be a
 * documented player-mapping table, not a generic substitution.
 */
function normalizeLooseName(name: string | null | undefined): string {
  return canonicalName(name)
}

function loosePlayerTeamKey(name: string, position: string, team?: string | null): string {
  return `${normalizeLooseName(name)}|${normalizeKeyPart(position)}|${normalizeKeyPart(team)}`
}

function poolMergeCap(limit: number): number {
  // Must exceed ADP seed + essentially all SportsPlayer rows for NFL; otherwise
  // merge stops early and deep roster + K/DST never surface in the draft room.
  return Math.min(25_000, Math.max(limit * 14, 6000))
}

/**
 * A college basketball draft offers EVERY current Division I player (owner decision, 2026-11-28).
 * The sized-by-limit fetch below (300 x 8 = 2,400) kept the top ~2,400 of ~5,500 by this season's
 * production, so a manager could not find a bench player such as Duke's Cameron Williams. The
 * NCAAB pool is already only current-roster players (ncaabPlayerPoolRules.ts), so "every row it
 * returns" is the whole of Division I. The ceiling is a guard, not a size: above the ~5,500 ESPN
 * roster athletes, below the 22,000 raw NCAAB rows across every source and season.
 */
export const NCAAB_EVERY_PLAYER_POOL_LIMIT = 12_000

/** How many distinct pool rows to read for a sport before ranking and merging. */
export function draftPoolFetchLimit(sport: string, limit: number): number {
  if (sport === 'NFL') return Math.min(50_000, Math.max(limit * 12, 16_000))
  if (sport === 'NCAAB') return NCAAB_EVERY_PLAYER_POOL_LIMIT
  return Math.min(Math.max(limit * 8, 1600), 4500)
}

/** The merge must not stop before the fetch does, or the extra rows read are dropped again. */
export function draftPoolMergeCap(sport: string, limit: number): number {
  const cap = poolMergeCap(limit)
  return sport === 'NCAAB' ? Math.max(cap, NCAAB_EVERY_PLAYER_POOL_LIMIT) : cap
}

function adpLookupKey(name: string, position: string, team?: string | null): string {
  return `${normalizeDraftPoolNameForDedupe(name)}|${normalizeKeyPart(position)}|${normalizeKeyPart(team)}`
}

function adpLookupKeyLoose(name: string, position: string): string {
  return `${normalizeDraftPoolNameForDedupe(name)}|${normalizeKeyPart(position)}`
}

type AveragedAdpRow = {
  canonicalPlayerIds?: string[]
  name: string
  position: string
  team: string | null
  adp: number
}

/**
 * ADP boards for two-quarterback lineups. A superflex/2QB board and a 1QB board are different
 * markets: Josh Allen is ~18.7 on Sleeper's 1QB board and ~1.2 on its 2QB board, and averaging the
 * two put every QB ~10 picks early in a 1QB league (and late in a superflex one).
 */
const QB_HEAVY_ADP_SCORINGS = ['2qb', 'superflex']

export async function loadLatestAveragedAdpRowsFromDb(
  sport: LeagueSport,
  format: 'redraft' | 'dynasty',
  twoQuarterbacks = false,
  context?: { season: number; scoring: string | null },
  options: { allowLiveImport?: boolean } = {},
): Promise<AveragedAdpRow[]> {
  if (twoQuarterbacks) {
    const qbHeavy = await loadLatestAveragedAdpRowsForScorings(sport, format, { in: QB_HEAVY_ADP_SCORINGS }, context?.season, options.allowLiveImport !== false)
    // No 2QB board for this format is better answered by the 1QB board than by nothing.
    if (qbHeavy.length > 0) return qbHeavy
  }
  const token = context?.scoring?.trim().toLowerCase().replace(/[-_\s]/g, '')
  const aliases = token === 'ppr' || token === 'fbppr' || token === 'ncaafppr' ? ['ppr']
    : ['halfppr', 'fbhalfppr', 'ncaafhalfppr'].includes(token ?? '') ? ['halfPPR', 'half-ppr', 'half_ppr', 'halfppr']
    : ['standard', 'nonppr', 'fbstandard', 'ncaafstandard'].includes(token ?? '') ? ['standard', 'non-ppr', 'nonppr']
    : context?.scoring ? [context.scoring] : null
  const scoped = await loadLatestAveragedAdpRowsForScorings(sport, format, aliases ? { in: aliases } : { notIn: QB_HEAVY_ADP_SCORINGS }, context?.season, options.allowLiveImport !== false)
  /*
   * Outside football the board is one market, not one per scoring system: Fantrax publishes a single
   * NBA board (stored as `standard`), while a league's `scoring` is its own preset id. Requiring the
   * two to be equal would leave every NBA league that did not happen to be named `standard` on
   * alphabetical order. Football keeps the strict match — its PPR and standard boards genuinely differ.
   */
  if (scoped.length === 0 && aliases && sport !== 'NFL' && sport !== 'NCAAF') {
    return loadLatestAveragedAdpRowsForScorings(sport, format, { notIn: QB_HEAVY_ADP_SCORINGS }, context?.season, options.allowLiveImport !== false)
  }
  return scoped
}

async function loadLatestAveragedAdpRowsForScorings(
  sport: LeagueSport,
  format: 'redraft' | 'dynasty',
  scoring: { in: string[] } | { notIn: string[] },
  season?: number,
  allowLiveImport = true,
): Promise<AveragedAdpRow[]> {
  // The importer records current market observations. Forward-season drafts read that
  // current board; historical drafts retain their own year and the seven-day freshness gate.
  const marketSeason = observedAdpSeason(season)
  const sourceExclusions = sport === 'NFL' && season != null && !('in' in scoring && scoring.in.some(value => QB_HEAVY_ADP_SCORINGS.includes(value)))
    ? [...ADP_IMPORT_SOURCES_EXCLUDED, 'fantrax', 'sleeper', 'espn', 'mfl', 'nffc']
    : ADP_IMPORT_SOURCES_EXCLUDED
  const observedSince = season != null ? new Date(Date.now() - 7 * 86400000) : null
  // FFC can re-serve the same September draft sample in October. Inspect its stored
  // observation date, not adp_data's former ingestion timestamp. No provider I/O here.
  let ffcScope: { OR: Array<{ source: { not: string } } | { source: string; scoring: { in: string[] } }> } | undefined
  if (sport === 'NFL' && season != null) {
    const formats = format === 'dynasty'
      ? [['dynasty', 'standard']]
      : [['standard', 'standard'], ['ppr', 'ppr'], ['half-ppr', 'halfPPR'], ['2qb', '2qb']]
    const keys = formats.map(([name]) => 'ffc-adp-' + name + '-12-' + marketSeason)
    const caches = await prisma.sportsDataCache.findMany({
      where: { cacheKey: { in: keys } }, select: { cacheKey: true, data: true },
    }).catch(() => [])
    const fresh = formats.filter(([name]) => {
      const cached = caches.find(c => c.cacheKey === 'ffc-adp-' + name + '-12-' + marketSeason)
      const data = cached?.data as { meta?: unknown } | null
      return ffcObservationIsFresh(data?.meta)
    }).map(([, scoring]) => scoring)
    ffcScope = { OR: [{ source: { not: 'ffc' } }, { source: 'ffc', scoring: { in: fresh } }] }
  }
  const findLatest = () =>
    prisma.adpDataRecord.findFirst({
      where: {
        sport,
        format,
        ...(marketSeason != null ? { season: marketSeason } : {}),
        ...(observedSince ? { createdAt: { gte: observedSince } } : {}),
        scoring,
        source: { notIn: sourceExclusions },
        ...(ffcScope ? { AND: [ffcScope] } : {}),
      },
      orderBy: [{ season: 'desc' }, { week: 'desc' }, { createdAt: 'desc' }],
      select: { season: true, week: true },
    })

  let latest = await findLatest()
  if (!latest) {
    if (
      allowLiveImport &&
      !dbFirstMode.useDbCacheOnly &&
      !dbFirstMode.disableLiveApiOnPageLoad &&
      !dbFirstMode.disableAdpLiveMergeOnPageLoad
    ) {
      try {
        const { runAdpImporter } = await import('@/lib/workers/adp-importer')
        await runAdpImporter({ sports: [sport] })
        latest = await findLatest()
      } catch {
        // Keep degraded path; caller will continue without ADP if import fails.
      }
    }
  }
  if (!latest) return []

  const rows = await prisma.adpDataRecord.findMany({
    where: {
      sport,
      format,
      scoring,
      season: latest.season,
      week: latest.week,
      ...(observedSince ? { createdAt: { gte: observedSince } } : {}),
      source: { notIn: sourceExclusions },
        ...(ffcScope ? { AND: [ffcScope] } : {}),
    },
    select: {
      playerId: true,
      playerName: true,
      position: true,
      team: true,
      source: true,
      adp: true,
    },
    take: 30000,
  })

  const perPlayerSource = new Map<string, { name: string; position: string; team: string | null; canonicalPlayerIds: Set<string>; perSource: Map<string, number[]> }>()
  for (const row of rows) {
    const name = String(row.playerName ?? '').trim()
    const position = String(row.position ?? '').trim().toUpperCase()
    if (!name || !position || typeof row.adp !== 'number' || !Number.isFinite(row.adp) || row.adp <= 0) continue
    const team = row.team ? String(row.team).trim().toUpperCase() : null
    const key = adpLookupKey(name, position, team)
    if (!perPlayerSource.has(key)) {
      perPlayerSource.set(key, {
        name,
        position,
        team,
        canonicalPlayerIds: new Set<string>(),
        perSource: new Map<string, number[]>(),
      })
    }
    const bucket = perPlayerSource.get(key)!
    if (observedAdpCanonicalId(sport, String(row.playerId ?? ''))) bucket.canonicalPlayerIds.add(row.playerId)
    const sourceKey = String(row.source ?? '').trim().toLowerCase() || 'unknown'
    const sourceValues = bucket.perSource.get(sourceKey) ?? []
    sourceValues.push(Number(row.adp))
    bucket.perSource.set(sourceKey, sourceValues)
  }

  const out: AveragedAdpRow[] = []
  for (const item of perPlayerSource.values()) {
    const sourceMeans: number[] = []
    for (const values of item.perSource.values()) {
      if (!values.length) continue
      const sum = values.reduce((acc, v) => acc + v, 0)
      sourceMeans.push(sum / values.length)
    }
    if (!sourceMeans.length) continue
    const avg = sourceMeans.reduce((acc, v) => acc + v, 0) / sourceMeans.length
    out.push({
      ...(item.canonicalPlayerIds.size ? { canonicalPlayerIds: [...item.canonicalPlayerIds] } : {}),
      name: item.name,
      position: item.position,
      team: item.team,
      adp: Number(avg.toFixed(2)),
    })
  }

  out.sort((a, b) => a.adp - b.adp)
  return out
}

/** The provider id a DB pool row contributes to a raw pool row. See `nflPoolRowIdResolver`. */
type PoolRowIdFor = (p: SportPoolRow) => string | null

const externalSourceIdAsIs: PoolRowIdFor = (p) => p.external_source_id ?? null

/**
 * NFL: the provider id a DB pool row may put on a draft pool row.
 *
 * 🛑 NOT `external_source_id` AS-IS. That field is `sleeperId ?? externalId`, so a Rolling
 * Insights row with no Sleeper id carries its RI number. Measured on production 2026-10-06, in
 * every NFL pool synced that fortnight: Marquise Goodwin (RI 19) and Joe Flacco (Sleeper 19)
 * were both drafted as "19", and Cardale Jones (RI 23) and Jason Witten (Sleeper 23) as "23".
 * Drafting one marked the other taken, and a roster slot holding "19" is scored as Flacco.
 * The 3+-digit guards elsewhere in this file (`looksLikeSleeperNumericId`) never see a one- or
 * two-digit RI id, which is how these got through.
 *
 * So, in order:
 *   1. the row's own Sleeper id;
 *   2. else the Sleeper id of another pool row for the same name and position, only when
 *      exactly ONE Sleeper id exists for that pair (Goodwin's RI row borrows 1346 from his
 *      Sleeper row). Two Sleeper ids for one name and position means two men, so refuse;
 *   3. else a NUMERIC external id is refused, because numbers are what the NFL scoring path
 *      reads as Sleeper ids, and the row's internal `player_id` is used instead;
 *   4. else a non-numeric external id is kept, as before.
 */
function nflPoolRowIdResolver(poolRows: SportPoolRow[]): PoolRowIdFor {
  const keyOf = (p: SportPoolRow) =>
    `${normalizeDraftPoolNameForDedupe(p.full_name ?? '')}|${normalizeKeyPart(p.position ?? '')}`
  const sleeperIdsByKey = new Map<string, Set<string>>()
  for (const row of poolRows) {
    const sid = poolRowSleeperId(row)
    if (!sid) continue
    const key = keyOf(row)
    const ids = sleeperIdsByKey.get(key) ?? new Set<string>()
    ids.add(sid)
    sleeperIdsByKey.set(key, ids)
  }
  return (p) => {
    const own = poolRowSleeperId(p)
    if (own) return own
    const siblings = sleeperIdsByKey.get(keyOf(p))
    if (siblings && siblings.size === 1) return [...siblings][0]!
    const ext = String(p.external_source_id ?? '').trim()
    if (/^\d+$/.test(ext)) return p.player_id ?? null
    return ext === '' ? null : ext
  }
}

function enrichRawRowFromDbPool(existing: DraftPoolRawRow, p: SportPoolRow, idFor: PoolRowIdFor): void {
  const extId = idFor(p)
  const legacyPlayerId = p.player_id ?? null
  existing.playerId ??= extId ?? legacyPlayerId ?? undefined
  existing.sleeperId ??= extId ?? undefined
  existing.id ??= extId ?? legacyPlayerId ?? undefined
  existing.imageUrl ??= p.image_url ?? undefined
  existing.team ??= p.team_abbreviation ?? undefined
  existing.injuryStatus ??= p.injury_status ?? undefined
  existing.status ??= p.status ?? undefined
  existing.age ??= p.age ?? undefined
  if (
    (!existing.secondaryPositions || existing.secondaryPositions.length === 0) &&
    Array.isArray(p.secondary_positions) &&
    p.secondary_positions.length > 0
  ) {
    existing.secondaryPositions = [...p.secondary_positions]
  }
}

function rawRowName(r: DraftPoolRawRow): string {
  return r.name ?? r.playerName ?? r.full_name ?? ''
}

/**
 * Folds DB pool rows into `rawList`: a row that matches an existing entry enriches it, anything
 * else is appended (up to `mergeCap`).
 *
 * ⚠ INDEXED BY CANONICAL NAME, NOT SCANNED. This used `rawList.findIndex` per pool row and
 * re-ran `canonicalName` (NFKD + five regexes) on every comparison: O(pool × list) with no
 * yield, ~2,400 × ~2,400 for an NHL pool, and it ran in two concurrent builds on a new league's
 * first open (reported as 30s+ to load, 2026-10-28). A match requires equal canonical names
 * (`normalizeDraftPoolNameForDedupe` and `normalizeLooseName` are both `canonicalName`), so only
 * same-name rows can match. Candidates are checked in insertion order, which returns the same
 * row `findIndex` did. Position and team are still read from the row at match time because
 * `enrichRawRowFromDbPool` can fill in a row's team mid-loop.
 */
/** Exported for the equivalence test only. */
export function mergeDbPoolIntoRawList(
  rawList: DraftPoolRawRow[],
  poolRows: SportPoolRow[],
  mergeCap: number,
  useMixedPoolTypeMarkers: boolean,
  seenNames: Set<string>,
  idFor: PoolRowIdFor = externalSourceIdAsIs,
): void {
  const perfMerge = perfStart(`5b. indexed pool merge (raw=${rawList.length}, pool=${poolRows.length})`)
  const identityOf = (row: DraftPoolRawRow) => {
    const name = rawRowName(row)
    return {
      name: normalizeDraftPoolNameForDedupe(name),
      looseName: normalizeLooseName(name),
      position: normalizeKeyPart(row.position ?? row.pos ?? ''),
      team: normalizeKeyPart(row.team ?? row.teamAbbr ?? ''),
    }
  }
  const index = new DraftPoolMergeIndex()
  rawList.forEach((row, ordinal) => index.upsert(ordinal, identityOf(row)))
  for (const p of poolRows) {
    const norm = normalizeDraftPoolNameForDedupe(p.full_name ?? '')
    const looseNorm = normalizeLooseName(p.full_name ?? '')
    const poolPos = normalizeKeyPart(p.position ?? '')
    const poolTeam = normalizeKeyPart(p.team_abbreviation ?? '')
    if (!norm) continue

    const existingIdx = index.find({ name: norm, looseName: looseNorm, position: poolPos, team: poolTeam })
    if (existingIdx >= 0) {
      enrichRawRowFromDbPool(rawList[existingIdx], p, idFor)
      index.upsert(existingIdx, identityOf(rawList[existingIdx]))
      seenNames.add(norm)
      continue
    }

    if (rawList.length >= mergeCap) continue
    if (seenNames.has(norm)) continue
    seenNames.add(norm)
    rawList.push({
      name: p.full_name,
      position: p.position ?? 'â',
      team: p.team_abbreviation ?? null,
      playerId: idFor(p) ?? p.player_id ?? null,
      adp: null,
      bye: null,
      injuryStatus: p.injury_status ?? null,
      status: p.status ?? null,
      secondaryPositions: Array.isArray(p.secondary_positions) ? p.secondary_positions : undefined,
      imageUrl: p.image_url ?? null,
      age: p.age ?? null,
      ...(useMixedPoolTypeMarkers ? { poolType: 'pro' as const } : {}),
    })
    index.upsert(rawList.length - 1, identityOf(rawList[rawList.length - 1]))
  }
  perfMerge()
}

function hasHttpHeadshot(url: string | null | undefined): boolean {
  return /^https?:\/\//i.test(String(url ?? '').trim())
}

function hasVeteranEvidenceFromAnalytics(input: {
  analytics: {
    fantasyPointsPerGame: number | null
    lifetimeValue: number | null
  } | null | undefined
  riSlice: RollingInsightsSeasonSlice | null | undefined
  resolvedSupplemental:
    | {
        fantasyPointsPerGame?: number | null
        gamesPlayed?: number | null
      }
    | null
    | undefined
}): boolean {
  const gamesFromSupplemental = input.resolvedSupplemental?.gamesPlayed
  if (typeof gamesFromSupplemental === 'number' && Number.isFinite(gamesFromSupplemental) && gamesFromSupplemental > 0) {
    return true
  }

  const gamesFromRi = input.riSlice?.gamesPlayed
  if (typeof gamesFromRi === 'number' && Number.isFinite(gamesFromRi) && gamesFromRi > 0) {
    return true
  }

  const fantasySeason = input.riSlice?.fantasyPointsSeason
  if (typeof fantasySeason === 'number' && Number.isFinite(fantasySeason) && fantasySeason > 0) {
    return true
  }

  const fppg = input.analytics?.fantasyPointsPerGame
  if (typeof fppg === 'number' && Number.isFinite(fppg) && fppg > 0) {
    return true
  }

  const ltv = input.analytics?.lifetimeValue
  if (typeof ltv === 'number' && Number.isFinite(ltv) && ltv > 0) {
    return true
  }

  return false
}

function hasJrSuffix(name: string | null | undefined): boolean {
  return /(^|\s)jr$/.test(canonicalName(name))
}

/**
 * The Sleeper id a pool row genuinely carries, or `null`.
 *
 * 🛑 DO NOT SUBSTITUTE `external_source_id` FOR THIS. That field is
 * `sleeperId ?? externalId`, so a Rolling Insights player number lands in it looking
 * exactly like a Sleeper one — measured 2026-09-23: `SportsPlayer` holds
 * `Clay Johnston ext=5850 src=rolling_insights` while 5850 is Josh Jacobs' SLEEPER id,
 * and `Tyjon Lindsey ext=7564` against Ja'Marr Chase's 7564. Reading the coalesced
 * field to decide identity is how a roster slot ends up scored from another man's week.
 */
function poolRowSleeperId(row: SportPoolRow): string | null {
  const raw = String(row.sleeper_id ?? '').trim()
  return raw === '' ? null : raw
}

function jrAliasBaseKey(name: string, position: string, team: string | null | undefined): string {
  const n = canonicalName(name).replace(/(^|\s)jr$/, '').trim()
  return `${n}|${canonicalPosition(position)}|${canonicalTeam(team)}`
}

/**
 * Phase 2 â strict identity dedupe.
 *
 * Primary key is `strictIdentityKey(name, position)` (canonicalName + canonicalPos),
 * deliberately team-AGNOSTIC. The audit revealed 33 duplicate identity groups
 * caused by FFC ADP keeping a stale team (e.g. "Russell Wilson QB/FA") while the
 * DB pool has the current team ("Russell Wilson QB/NYG"). Including team in the
 * dedupe key kept both rows; collapsing on (name, position) merges them.
 *
 * Best-row scoring (per Phase 2 spec):
 *   +200  has a real http(s) headshot URL (not data:, not team logo)
 *   +120  has a non-FA, non-blank team
 *   +120  has a valid sleeperId
 *   +60   has a valid ADP
 *   +20   ADP is in the realistic range (â¤ 400)
 *   +5    longer display name (tiebreaker â prefers "A.J. Brown" over "AJ Brown")
 */
/**
 * A resolved row's Sleeper id, or `null`.
 *
 * Only a value that LOOKS like a Sleeper id counts: every other sport's ids are UUIDs, so
 * this returns null for them and callers fall back to the name key they used before.
 */
function rawRowSleeperId(row: DraftPoolRawRow): string | null {
  const id = String(row.playerId ?? row.sleeperId ?? '').trim()
  return looksLikeSleeperNumericId(id) ? id : null
}

/**
 * Who a row is about, by NAME alone — base name with the generational suffix removed,
 * plus canonical position.
 *
 * 🛑 DELIBERATELY IGNORES THE ROW'S ID, AND THAT IS NOT AN OVERSIGHT. Its one caller
 * groups rows that ALREADY share an id, so a key that consulted the id would return the
 * same value for every member and the guard could never fire — a check that cannot fail.
 *
 * ⚠ `strictIdentityKey` answers a different question: it keeps the suffix on purpose, so
 * it separates a father from a son, and equally separates one man from himself when two
 * feeds disagree about his suffix. Measured 2026-09-23, the ADP list carries "James Cook
 * III" (Rolling Insights' spelling) and "James Cook" (Sleeper's), both correctly resolved
 * to sleeper 8138, and the suffix-preserving key read them as two claimants.
 */
function suffixlessPersonNameKey(row: DraftPoolRawRow): string {
  const name = row.name ?? row.playerName ?? row.full_name ?? ''
  const pos = row.position ?? row.pos ?? ''
  return `${suffixlessCanonicalName(name)}|${canonicalPosition(pos)}`
}

export function dedupeEnrichedRawRows(rows: DraftPoolRawRow[], sport?: LeagueSport): DraftPoolRawRow[] {
  const bestByKey = new Map<string, DraftPoolRawRow>()
  for (const row of rows) {
    const name = row.name ?? row.playerName ?? row.full_name ?? ''
    const pos = row.position ?? row.pos ?? ''
    /*
     * Two rows that resolved to the SAME Sleeper id are one player, whatever the feeds call
     * him — merging them here is what stops "James Cook III" and "James Cook" both reaching
     * the board as separately draftable entries carrying one id. Without a Sleeper id the
     * key is unchanged, suffix and all, so no father is merged into his son.
     */
    const sleeperId = rawRowSleeperId(row)
    // NBA feeds disagree on a player's primary position (C versus PF, for example).
    // A name on the same club is one draftable athlete, even when those labels differ.
    // Keep the club in the key so namesakes on different teams remain separate.
    const nbaTeam = canonicalTeam(row.team ?? row.teamAbbr ?? null)
    const key = sport === 'NBA' && nbaTeam && !isFreeAgentTeam(nbaTeam)
      ? `nba:${canonicalName(name)}|${nbaTeam}`
      : sleeperId ? `sleeper:${sleeperId}` : strictIdentityKey(name, pos)
    if (!key || key === '|') continue

    const current = bestByKey.get(key)
    if (!current) {
      bestByKey.set(key, row)
      continue
    }

    const preferred = scoreDraftPoolRow(row) > scoreDraftPoolRow(current) ? row : current
    if (sport === 'NBA' && key.startsWith('nba:')) {
      const other = preferred === row ? current : row
      bestByKey.set(key, {
        ...preferred,
        adp: preferred.adp ?? other.adp,
        nbaDraftStats: preferred.nbaDraftStats ?? other.nbaDraftStats,
        imageUrl: preferred.imageUrl ?? other.imageUrl,
        secondaryPositions: [...new Set([
          ...(preferred.secondaryPositions ?? []),
          ...(other.secondaryPositions ?? []),
          other.position ?? other.pos ?? '',
        ].filter(Boolean))],
      })
    } else {
      bestByKey.set(key, preferred)
    }
  }

  return [...bestByKey.values()]
}

function scoreDraftPoolRow(row: DraftPoolRawRow): number {
  const name = row.name ?? row.playerName ?? row.full_name ?? ''
  const team = row.team ?? row.teamAbbr ?? null
  const sleeperId = (row as { sleeperId?: string | null }).sleeperId ?? null
  const adp = typeof row.adp === 'number' && Number.isFinite(row.adp) ? row.adp : null

  let score = 0
  if (hasHttpHeadshot((row as DraftPoolRawRow).imageUrl)) score += 200
  if (!isFreeAgentTeam(team)) score += 120
  if (sleeperId && String(sleeperId).trim().length >= 3) score += 120
  if (adp != null) score += 60
  if (row.nbaDraftStats && Object.values(row.nbaDraftStats).some((value) => value != null)) score += 45
  if (adp != null && adp <= 400) score += 20
  score += Math.min(String(name).length, 40) // small bias toward fuller display names
  return score
}

/**
 * Enforce single-owner semantics for external IDs inside one pool snapshot.
 * If one playerId/sleeperId resolves to multiple canonical identities, keep the
 * id only on the highest-confidence row and clear it on the others.
 */
function resolveConflictingExternalIds(
  rows: DraftPoolRawRow[],
  /**
   * ⚠ REQUIRED, AND THE REASON IS THE ORDER THIS RUNS IN. The loser of a conflict has its
   * id reset to `sourcePlayerId` — the raw id the ranking feed supplied — which is exactly
   * the Rolling Insights number the enrichment above already refused. Without re-checking
   * it here, a rejected id is quietly restored after the check that rejected it.
   */
  isUsableId: (row: DraftPoolRawRow, id: string) => boolean,
): DraftPoolRawRow[] {
  const byExternal = new Map<string, DraftPoolRawRow[]>()
  const keyFor = (r: DraftPoolRawRow) => {
    const id = String(r.playerId ?? r.sleeperId ?? '').trim()
    return looksLikeSleeperNumericId(id) ? id : null
  }

  for (const row of rows) {
    const key = keyFor(row)
    if (!key) continue
    const list = byExternal.get(key) ?? []
    list.push(row)
    byExternal.set(key, list)
  }

  const chooseBest = (id: string, candidates: DraftPoolRawRow[]): DraftPoolRawRow => {
    const score = (r: DraftPoolRawRow): number => {
      let s = scoreDraftPoolRow(r)
      const sourcePlayer = String(r.sourcePlayerId ?? '').trim()
      const sourceSleeper = String(r.sourceSleeperId ?? '').trim()
      if (sourcePlayer === id) s += 220
      if (sourceSleeper === id) s += 220
      if (r.yearsExp != null) s += 15
      return s
    }
    return [...candidates].sort((a, b) => score(b) - score(a))[0]!
  }

  for (const [id, group] of byExternal.entries()) {
    /*
     * ⚠ COUNT PEOPLE. This guard exists to stop two DIFFERENT players sharing one provider
     * id, and it read a suffix disagreement as exactly that — "James Cook III" and
     * "James Cook", both correctly resolved to sleeper 8138, looked like two claimants, so
     * it stripped the id from one and the draft wrote `name:James Cook III:RB:BUF` onto a
     * roster instead. The suffixless base name plus canonical position still separates
     * genuinely different names, which is the case this was written for.
     */
    const identityCount = new Set(group.map(suffixlessPersonNameKey)).size
    if (identityCount <= 1) continue
    const winner = chooseBest(id, group)
    for (const row of group) {
      if (row === winner) continue
      const restore = (value: unknown): string | null => {
        const v = String(value ?? '').trim()
        return v && v !== id && isUsableId(row, v) ? v : null
      }
      row.playerId = restore(row.sourcePlayerId)
      row.sleeperId = restore(row.sourceSleeperId)
      if (String(row.id ?? '').trim() === id) row.id = null
    }
  }

  return rows
}

// `college`: a Devy / C2C league's second startup draft (lib/draft-defaults/startupCollegeDraft.ts).
const FOLLOW_UP_DRAFT_MODES = new Set(['rookie', 'supplemental', 'dispersal', 'college', ANNUAL_C2C_DRAFT])

export function isFollowUpDraftMode(draftModeLabel: string | null | undefined): boolean {
  return FOLLOW_UP_DRAFT_MODES.has(String(draftModeLabel ?? '').toLowerCase())
}

/**
 * What a draft's own mode takes out of the pool.
 *
 * - A league's SECOND draft (rookie, supplemental, dispersal) picks from players nobody holds.
 *   Rosters carry over into it — a rookie draft ADDS to standing rosters — so without this the
 *   pool offered every starter already on a team.
 * - "Rookies only" / "Veterans only" were enforced at pick time but never applied to the board,
 *   so a rookie draft listed every veteran and refused them one by one. When no entry carries a
 *   rookie flag at all, "rookies only" keeps the full pool rather than an empty board.
 */
export function applyDraftModePoolFilters(
  entries: NormalizedDraftEntry[],
  session: { draftModeLabel?: string | null; playerPool?: string | null } | null | undefined,
  rostered: ReadonlyArray<{ playerId: string | null; playerName: string | null }>,
): NormalizedDraftEntry[] {
  return applyDraftModePoolFiltersWithState(entries, session, rostered).entries
}

export { resolveRookieFilterState, type RookieFilterState }

/** A player the rookies-only filter took off the board because stored stats prove he is no rookie. */
export type ProvenNonRookie = { playerId: string | null; name: string }

/**
 * `applyDraftModePoolFilters`, also reporting whether a rookies-only filter could be applied
 * (`fallback_no_rookie_data` = the full pool is kept; the draft room must say so, or veterans
 * appear on a "rookies only" board unexplained).
 *
 * `provenNonRookies` lists the entries a verdict pool (MLB/NBA/NHL, `seasonStatsRookieStatus.ts`)
 * removed as `not_rookie`. The board is the warm snapshot the pick check reads
 * (`serverRookieStatus.ts`), and on a `partial_rookie_data` board a player's absence cannot mean
 * "not a rookie" — unknowns stay on it — so without this list a removed veteran picked by a stale
 * board or a direct API call would read as unknown and be accepted.
 */
export function applyDraftModePoolFiltersWithState(
  entries: NormalizedDraftEntry[],
  session: { draftModeLabel?: string | null; playerPool?: string | null } | null | undefined,
  rostered: ReadonlyArray<{ playerId: string | null; playerName: string | null }>,
  leagueSport?: string | null,
): {
  entries: NormalizedDraftEntry[]
  rookieFilterState: RookieFilterState
  provenNonRookies: ProvenNonRookie[]
  /** True when the board holds every eligible rookie and nobody else (`dynastyRookieRule.ts`). */
  strictRookieBoard?: boolean
} {
  let out = entries
  if (isFollowUpDraftMode(session?.draftModeLabel) && rostered.length > 0) {
    out = filterExcludedDraftEntries(
      out,
      new Set(rostered.map((r) => normalizeDraftPoolNameForDedupe(r.playerName ?? '')).filter(Boolean)),
      new Set(rostered.map((r) => String(r.playerId ?? '').trim()).filter(Boolean)),
    )
  }
  if (session?.draftModeLabel === ANNUAL_C2C_DRAFT) {
    return {
      entries: out.filter(entry => entry.poolType === 'college' || entryRookieVerdict(entry) === 'rookie'),
      rookieFilterState: 'not_requested',
      provenNonRookies: [],
    }
  }
  /*
   * Rookies only means rookies only (owner 2026-11-30): proof first, then the sport's age rule, and
   * anyone still unknown is OFF the board (`dynastyRookieRule.ts`). The board is then exactly the
   * eligible set, so the pick check can refuse anyone not on it (`serverRookieStatus.ts`).
   */
  if (String(session?.playerPool ?? '').toLowerCase() === 'rookies_only') {
    const eligible: NormalizedDraftEntry[] = []
    const proven: ProvenNonRookie[] = []
    for (const e of out) {
      if (isRookieDraftEligible(e as RookieRuleEntry, leagueSport)) eligible.push({ ...e, isRookie: true, rookieVerdict: 'rookie' })
      // Still listed, so a pick check reading a board saved without the strict flag refuses them too.
      else if (entryRookieVerdict(e) === 'not_rookie') proven.push({ playerId: String(e.playerId ?? '').trim() || null, name: String(e.name ?? '') })
    }
    return { entries: eligible, rookieFilterState: 'applied', provenNonRookies: proven, strictRookieBoard: true }
  }
  // The board matches what pick validation (`validateSpecialtyDraftPools`) already enforces.
  // ⚠ Not in the `fallback_no_rookie_data` case: validation refuses a rookies-only pick only when
  // its metadata says `isRookie: false`, and the draft room sends `true` or nothing — so with no
  // rookie data every pick is accepted. The banner copy says exactly that.
  const pool = String(session?.playerPool ?? '').toLowerCase()
  const rookieFilterState = resolveRookieFilterState(out, session)
  const provenNonRookies: ProvenNonRookie[] = []
  if (hasRookieVerdicts(out) && (rookieFilterState === 'applied' || rookieFilterState === 'partial_rookie_data')) {
    // A verdict pool: `unknown` is not "veteran". Applied keeps proven rookies only (there are no
    // unknowns); partial drops only the proven non-rookies and leaves everyone unknown unchecked.
    const keep = rookieFilterState === 'applied' ? (e: NormalizedDraftEntry) => entryRookieVerdict(e) === 'rookie'
      : (e: NormalizedDraftEntry) => entryRookieVerdict(e) !== 'not_rookie'
    out = out.filter((e) => {
      if (keep(e)) return true
      if (entryRookieVerdict(e) === 'not_rookie') {
        provenNonRookies.push({ playerId: String(e.playerId ?? '').trim() || null, name: String(e.name ?? '') })
      }
      return false
    })
  } else if (rookieFilterState === 'applied') {
    out = out.filter((e) => e.isRookie === true)
  } else if (pool === 'veterans_only') {
    out = out.filter((e) => e.isRookie !== true)
  }
  return { entries: out, rookieFilterState, provenNonRookies }
}

function filterExcludedDraftEntries(
  entries: NormalizedDraftEntry[],
  excludeDraftedNames?: ReadonlySet<string>,
  excludeDraftedPlayerIds?: ReadonlySet<string>,
): NormalizedDraftEntry[] {
  if (
    (!excludeDraftedNames || excludeDraftedNames.size === 0) &&
    (!excludeDraftedPlayerIds || excludeDraftedPlayerIds.size === 0)
  ) {
    return entries
  }
  return entries.filter((e) => {
    const nk = normalizeDraftPoolNameForDedupe(e.name)
    if (excludeDraftedNames?.size && excludeDraftedNames.has(nk)) return false
    const pid = String(e.display?.playerId ?? e.playerId ?? '').trim()
    if (pid && excludeDraftedPlayerIds?.size && excludeDraftedPlayerIds.has(pid)) return false
    return true
  })
}

/**
 * Phase 3b â perf instrumentation. Set `AF_DRAFT_POOL_PERF=1` (env) or
 * `process.env.AF_DRAFT_POOL_PERF` to log per-step timings to stderr. Off by
 * default so we don't spam in production.
 */
const PERF_LOG = (() => {
  const v = (process.env.AF_DRAFT_POOL_PERF ?? '').trim().toLowerCase()
  return v === '1' || v === 'true'
})()
function perfStart(label: string): () => void {
  if (!PERF_LOG) return () => {}
  const t0 = Date.now()
  return () => {
    const ms = Date.now() - t0
    if (ms >= 50 || ms < 0) {
      console.log(`[draft-pool perf] ${label.padEnd(48, ' ')} ${ms}ms`)
    }
  }
}

/**
 * Builds the same normalized draft pool as GET `/api/leagues/[leagueId]/draft/pool`.
 */
export function getResolvedDraftPoolForLeague(
  leagueId: string,
  options: GetResolvedDraftPoolOptions = {},
): Promise<GetResolvedDraftPoolResult> {
  const normalizedOptions = { ...options, limit: options.limit ?? 300, poolType: options.poolType ?? null }
  return shareDraftPoolBuild(
    draftPoolBuildKey(leagueId, normalizedOptions),
    () => buildResolvedDraftPoolForLeague(leagueId, normalizedOptions),
  )
}

async function buildResolvedDraftPoolForLeague(
  leagueId: string,
  options: GetResolvedDraftPoolOptions,
): Promise<GetResolvedDraftPoolResult> {
  const _coldBuildStartMs = Date.now()
  const perfTotal = perfStart(`TOTAL leagueId=${leagueId.slice(0, 8)}`)
  const perfTemplate = perfStart('1. effectiveLeagueTemplate')
  const effectiveLeagueTemplate =
    options.effectiveLeagueTemplate ?? (await getEffectiveLeagueRosterTemplate(leagueId))
  perfTemplate()

  if (!effectiveLeagueTemplate.hasPersistedRosterSchema) {
    return {
      entries: [],
      sport: effectiveLeagueTemplate.sport,
      count: 0,
      rosterConfigurationIncomplete: true,
      isIdp: effectiveLeagueTemplate.idpEnabled || undefined,
    }
  }

  const starterEligible = starterEligiblePlayerPositionsFromTemplate(effectiveLeagueTemplate.template)
  const eligiblePositions =
    starterEligible.size > 0
      ? starterEligible
      : effectiveLeagueTemplate.allowedPositions.size > 0
        ? new Set<string>(effectiveLeagueTemplate.allowedPositions)
        : null

  const perfLeagueDraft = perfStart('2. league + draftSession')
  const [league, storedDraftSession] = await Promise.all([
    prisma.league.findUnique({
      where: { id: leagueId },
      select: {
        sport: true,
        leagueVariant: true,
        settings: true,
        starters: true,
        season: true,
        scoring: true,
        isDynasty: true,
        leagueSize: true,
        // Best ball signals for the AF ADP board key (lib/adp/draftContextKey.ts `bestBallBoardType`).
        bestBallMode: true,
        leagueType: true,
        leagueSettings: { select: { draftType: true } },
      },
    }),
    prisma.draftSession.findFirst({
      where: { leagueId },
      orderBy: CURRENT_DRAFT_SESSION_ORDER,
      /* `teamCount` is here for the AI ADP context hash below - see the block comment there. */
      select: {
        devyConfig: true,
        c2cConfig: true,
        keeperSelections: true,
        keeperConfig: true,
        draftType: true,
        teamCount: true,
        rounds: true,
        draftModeLabel: true,
        playerPool: true,
      },
    }),
  ])
  perfLeagueDraft()
  const draftSession = (options.modeOverride
    ? {
        devyConfig: storedDraftSession?.devyConfig ?? null,
        c2cConfig: storedDraftSession?.c2cConfig ?? null,
        keeperSelections: storedDraftSession?.keeperSelections ?? null,
        keeperConfig: storedDraftSession?.keeperConfig ?? null,
        draftType: storedDraftSession?.draftType ?? null,
        teamCount: storedDraftSession?.teamCount ?? null,
        rounds: storedDraftSession?.rounds ?? null,
        ...options.modeOverride,
      }
    : storedDraftSession) as typeof storedDraftSession
  const sport = (league?.sport as LeagueSport) ?? DEFAULT_SPORT
  const settingsDraftType = String(league?.leagueSettings?.draftType ?? '').toLowerCase()
  const sessionDraftType = draftSession?.draftType ? String(draftSession.draftType).toLowerCase() : ''
  const isAuction = sessionDraftType === 'auction' || (!sessionDraftType && settingsDraftType === 'auction')
  const rawLimit = options.limit ?? DEFAULT_LIMIT
  const limit = Math.min(Math.max(Number(rawLimit) || DEFAULT_LIMIT, 1), 500)
  let poolType = options.poolType ?? null
  const perfDevyC2C = perfStart('3. isDevyLeague + isC2CLeague')
  const [isDevyDynasty, isC2C] = await Promise.all([isDevyLeague(leagueId), isC2CLeague(leagueId)])
  perfDevyC2C()
  const rawDevyConfig = draftSession?.devyConfig as { enabled?: boolean; devyRounds?: number[] } | null
  const rawC2cConfig = draftSession?.c2cConfig as { enabled?: boolean; collegeRounds?: number[] } | null
  const devyEnabled = Boolean(rawDevyConfig?.enabled)
  const annualCombined = draftSession?.draftModeLabel === ANNUAL_C2C_DRAFT
  if (annualCombined) poolType = ANNUAL_C2C_DRAFT
  const c2cEnabled = annualCombined || Boolean(rawC2cConfig?.enabled) || isC2C
  const liveDraftUsesDevyPools = devyEnabled || c2cEnabled
  /*
   * A devy / C2C league can limit its college players to chosen conferences, like a college league
   * (lib/college/conferenceScope.ts). Read as a `school: { in }` list so the DEVY_POOL_LIMIT take is
   * filled from in-scope players; null applies no filter (no scope, or schools could not be placed).
   */
  const devyCollegeSport = devyPoolSportForDraftSport(sport)
  const devyScope =
    devyCollegeSport && (isDevyDynasty || isC2C || devyEnabled || c2cEnabled)
      ? readCollegeConferenceScope(league?.settings, devyCollegeSport)
      : null
  const devySchoolsAllowed =
    devyCollegeSport && devyScope
      ? devySchoolsInScope(devyCollegeSport, devyScope, await loadDevySchoolConferences(devyCollegeSport).catch(() => new Map<string, string>()))
      : null
  const devySchoolWhere = devySchoolsAllowed ? { school: { in: devySchoolsAllowed } } : {}
  /*
   * College football has no published depth charts (lib/college/usageDepth.ts), so a college football
   * player's card gets his place at his school by usage. Read once, for a college football league or the
   * college side of an NFL devy / C2C league.
   */
  const usageDepth =
    sport === 'NCAAF' || (devyCollegeSport === 'NCAAF' && (isDevyDynasty || isC2C || devyEnabled || c2cEnabled))
      ? await loadUsageDepthIndex().catch(() => null)
      : null
  // A two-draft startup (lib/draft-defaults/startupCollegeDraft.ts): the pro draft offers pros only, the
  // college draft college players only, so the board and auto-pick match what each round accepts.
  if (poolType == null && (isDevyDynasty || isC2C) && draftSession?.draftModeLabel === 'rookie') {
    poolType = 'rookie'
  }
  if (poolType == null) poolType = poolTypeForStartupDraftLabel(draftSession?.draftModeLabel, { isC2C, isDevy: isDevyDynasty })
  if (isDevyDynasty && !isC2C && poolType == null && !liveDraftUsesDevyPools) poolType = 'startup_vet'
  if (isC2C && poolType == null && !liveDraftUsesDevyPools) poolType = 'startup_merged'
  const mergeCollegePool = (devyEnabled || c2cEnabled) && (sport === 'NFL' || sport === 'NBA')
  // Ordinary pro redraft uses the current roster reconciliation below. Survivor keeps its cast guard.
  const verifyCurrentNbaRoster = String(league?.leagueVariant ?? '').toLowerCase() === 'survivor' && shouldVerifyCurrentNbaRoster({
    sport, variant: league?.leagueVariant,
    isDynasty: Boolean(league?.isDynasty) || String(effectiveLeagueTemplate.formatType).toUpperCase().includes('DYNASTY'),
    isDevy: isDevyDynasty, isC2C, mergeCollegePool,
  })
  const currentRosterOnly = ['NFL', 'NBA', 'NHL', 'MLB'].includes(String(sport)) &&
      !league?.isDynasty && !String(effectiveLeagueTemplate.formatType).toUpperCase().includes('DYNASTY') &&
      !String(league?.leagueVariant ?? '').toLowerCase().includes('dynasty') && !isDevyDynasty && !isC2C && !mergeCollegePool
  const strictPoolSeparation = annualCombined || ((isDevyDynasty || isC2C) && poolType != null)
  const useMixedPoolTypeMarkers = mergeCollegePool || c2cEnabled || devyEnabled
  const adpFormat: 'redraft' | 'dynasty' =
    league?.isDynasty || String(league?.leagueVariant ?? '').toLowerCase().includes('dynasty')
      ? 'dynasty'
      : 'redraft'
  const perfAdpRows = perfStart('4. loadLatestAveragedAdpRowsFromDb')
  const twoQuarterbacks = sport === 'NFL' ? await leagueStartsTwoQuarterbacks(leagueId) : false
  const averagedAdpRows = await loadLatestAveragedAdpRowsFromDb(sport, adpFormat, twoQuarterbacks, league ? { season: league.season, scoring: league.scoring } : undefined, { allowLiveImport: false }).catch(
    () => [] as AveragedAdpRow[],
  )
  perfAdpRows()
  const canonicalAdpIds = [...new Set(averagedAdpRows.flatMap(row => (row.canonicalPlayerIds ?? [])
    .flatMap(value => { const id = observedAdpCanonicalId(sport, value); return id ? [id] : [] })))]
  const adpIdentities = canonicalAdpIds.length ? await prisma.playerIdentityMap.findMany({
    where: { sport, id: { in: canonicalAdpIds } },
    select: { id: true, sport: true, canonicalName: true, rollingInsightsId: true },
  }).catch(() => []) : []
  const observedAdpByRiId = buildObservedAdpIdentityIndex(sport, averagedAdpRows, adpIdentities)
  const averagedAdpStrict = new Map<string, number>()
  const averagedAdpLoose = new Map<string, number>()
  for (const row of averagedAdpRows) {
    const strictKey = adpLookupKey(row.name, row.position, row.team)
    if (!averagedAdpStrict.has(strictKey)) averagedAdpStrict.set(strictKey, row.adp)
    const looseKey = adpLookupKeyLoose(row.name, row.position)
    if (!averagedAdpLoose.has(looseKey)) averagedAdpLoose.set(looseKey, row.adp)
  }

  /**
   * Block A â multi-sport ADP seed.
   * Build a sport-agnostic raw-list seed from the averaged ADP rows so non-NFL
   * pools (NBA / NHL / MLB / NCAAB / SOCCER) can start from real ADP order
   * instead of falling through to a SportsPlayer-only slice. Caller decides
   * when to apply this seed; NFL keeps its own branch (with IDP + rookie
   * promoted-pro filtering).
   */
  function buildAdpSeedRowsForSport(
    seedSport: string,
    adpRows: AveragedAdpRow[],
    useMixed: boolean,
  ): DraftPoolRawRow[] {
    return adpRows
      .filter((row) => {
        const name = String(row.name ?? '').trim()
        const position = String(row.position ?? '').trim()
        return Boolean(name && position && Number.isFinite(Number(row.adp)))
      })
      .sort((a, b) => Number(a.adp) - Number(b.adp))
      .map<DraftPoolRawRow>((row) => ({
        name: String(row.name).trim(),
        position: String(row.position).trim().toUpperCase(),
        team: row.team ? String(row.team).trim().toUpperCase() : null,
        adp: Number(row.adp),
        bye: null,
        playerId: null,
        injuryStatus: null,
        status: null,
        imageUrl: null,
        sport: seedSport,
        ...(useMixed ? { poolType: 'pro' as const } : {}),
      }))
  }

  type RawRow = DraftPoolRawRow
  let rawList: RawRow[] = []
  const poolFetchLimit = draftPoolFetchLimit(sport, limit)
  const perfPlayerPool = perfStart(`5. getPlayerPoolForLeague (limit=${poolFetchLimit})`)
  const poolRows: SportPoolRow[] = await getPlayerPoolForLeague(leagueId, sport, {
    limit: poolFetchLimit,
    currentRosterOnly,
  }).catch(() => [] as SportPoolRow[])
  perfPlayerPool()
  const poolByStrictKey = new Map<string, (typeof poolRows)[number]>()
  const poolByLooseKey = new Map<string, (typeof poolRows)[number]>()
  /*
   * 🛑 THOSE TWO KEYS ARE RAW `trim().toLowerCase()`, AND THAT IS HOW A DRAFTED PLAYER ENDS UP
   * WITH AN ID NO FEED CAN EVER MATCH.
   *
   * An ADP-seeded pool row carries no provider id (`buildAdpSeedRowsForSport` sets
   * `playerId: null`), so its id comes from THIS match. When the match misses,
   * `normalizeDraftPlayer` mints `name:<Name>:<POS>:<TEAM>` — and the draft writes that
   * synthetic id onto the roster permanently. Measured on production 2026-09-22: 23 of the 90
   * starters in the one native league that has played carry such ids, including
   * `name:Aaron Jones Sr.:RB:MIN`, whose pool row holds `sleeperId 4199`. Those starters can
   * never be scored, which pinned the league's stat coverage at 60% and kept the week finalizer
   * refusing to close a week.
   *
   * The raw key misses on spelling alone — "Ja'Marr" vs "JaMarr", "A.J." vs "AJ", accents, and
   * a suffix the feeds disagree about. Every other identity path in this file already goes
   * through `canonicalName`, which handles all of that; the pool-id match simply never did.
   *
   * Two further tiers are indexed here, in descending confidence:
   *   - canonical (suffix-PRESERVING): fixes punctuation, accents and initials with no risk of
   *     merging father and son, because `canonicalName` keeps `jr`/`sr`/`iii`;
   *   - suffixless: the last bridge, and the only risky one, so it records how many DISTINCT
   *     identities share each base name. A key claimed by more than one is never used.
   *
   * 🛑 COUNTING SPELLINGS COUNTS ONE MAN TWICE, AND THAT IS WHY REAL STARTERS KEPT
   * SYNTHETIC IDS. Measured 2026-09-23 against `SportsPlayer` for NFL: the suffixed
   * spelling is what Rolling Insights and TheSportsDB write, the bare one is what Sleeper
   * writes, and only the Sleeper row carries a `sleeperId`:
   *
   *     James Cook       RB BUF            sleeper=8138   ext=sleeper:8138    sleeper
   *     James Cook III   RB Buffalo Bills  sleeper=-      ext=6572            rolling_insights
   *
   * One person, two rows, so the spelling count said 2 and the tier refused — leaving
   * `name:James Cook III:RB:BUF`, an id no feed can ever answer for. 9 of the 10
   * ambiguous base names sampled were this shape.
   *
   * So distinct SLEEPER IDS are counted as well, and a row without one is not evidence of
   * a second person: it carries no id the scoring path can address, so it can never be the
   * answer either. The tenth sample is why the count still has to happen — "Kenneth Walker"
   * really is two men (RB 8151 and WR 4634), and two ids under one base name still refuse.
   * The spelling count is kept as an OR so nothing that resolves today stops resolving.
   */
  const poolByCanonicalKey = new Map<string, (typeof poolRows)[number]>()
  const poolByCanonicalNamePos = new Map<string, (typeof poolRows)[number]>()
  const poolBySuffixlessKey = new Map<string, (typeof poolRows)[number]>()
  const suffixlessIdentities = new Map<string, Set<string>>()
  const suffixlessSleeperIds = new Map<string, Set<string>>()
  for (const row of poolRows) {
    const nameKey = normalizeKeyPart(row.full_name)
    const posKey = normalizeKeyPart(row.position)
    const teamKey = normalizeKeyPart(row.team_abbreviation)
    if (!nameKey || !posKey) continue
    const strict = `${nameKey}|${posKey}|${teamKey}`
    const loose = `${nameKey}|${posKey}`
    if (!poolByStrictKey.has(strict)) poolByStrictKey.set(strict, row)
    if (!poolByLooseKey.has(loose)) poolByLooseKey.set(loose, row)

    const canonicalStrict = strictIdentityKeyWithTeam(row.full_name, row.position, row.team_abbreviation)
    const canonicalLoose = strictIdentityKey(row.full_name, row.position)
    if (!poolByCanonicalKey.has(canonicalStrict)) poolByCanonicalKey.set(canonicalStrict, row)
    if (!poolByCanonicalNamePos.has(canonicalLoose)) poolByCanonicalNamePos.set(canonicalLoose, row)

    const baseName = suffixlessCanonicalName(row.full_name)
    if (baseName) {
      const suffixless = `${baseName}|${canonicalPosition(row.position)}`
      /*
       * Prefer the row that HAS a Sleeper id. First-wins otherwise picks by pool order,
       * and the suffixed spelling is the one that comes from Rolling Insights /
       * TheSportsDB — i.e. the row whose id the NFL scoring path cannot address.
       */
      const incumbent = poolBySuffixlessKey.get(suffixless)
      if (!incumbent || (!poolRowSleeperId(incumbent) && poolRowSleeperId(row))) {
        poolBySuffixlessKey.set(suffixless, row)
      }
      const identities = suffixlessIdentities.get(suffixless) ?? new Set<string>()
      // The suffix-PRESERVING identity is what is counted: "marvin harrison" and
      // "marvin harrison jr" are two entries under one base key, which disqualifies it.
      identities.add(strictIdentityKey(row.full_name, row.position))
      suffixlessIdentities.set(suffixless, identities)

      const sleeperId = poolRowSleeperId(row)
      if (sleeperId) {
        const ids = suffixlessSleeperIds.get(suffixless) ?? new Set<string>()
        ids.add(sleeperId)
        suffixlessSleeperIds.set(suffixless, ids)
      }
    }
  }

  /**
   * Which player each Sleeper id actually belongs to, by base name. NFL only — no other
   * sport's pool carries Sleeper ids, so the map stays empty and every check below is a
   * no-op for them.
   *
   * This is the evidence that lets a numeric id be REFUSED rather than merely doubted:
   * `looksLikeSleeperNumericId` says an id is Sleeper-SHAPED, which Rolling Insights ids
   * also are. Only the pool knows who actually owns one.
   */
  const nflBaseNameBySleeperId = new Map<string, string>()
  for (const row of poolRows) {
    const sleeperId = poolRowSleeperId(row)
    if (!sleeperId || nflBaseNameBySleeperId.has(sleeperId)) continue
    const baseName = suffixlessCanonicalName(row.full_name)
    if (baseName) nflBaseNameBySleeperId.set(sleeperId, baseName)
  }

  const injuryByPlayerId = new Map<string, InjuryLookupRow>()
  const injuryByNameTeam = new Map<string, InjuryLookupRow>()
  const injuryByName = new Map<string, InjuryLookupRow>()
  /** Names held by more than one distinct athlete â never bind these by name alone. */
  const injuryNameCollisions = new Set<string>()
  try {
    // Canonical injury read port â TTL-respected, ONE row per player, freshest
    // source wins. Replaces the InjuryReportRecord batch load (no scheduled
    // writer; measured 103.8 days stale in prod). Facts carry no provider
    // playerId, so the id tier below simply never populates and binding runs
    // on the verified name+team / collision-refusing name tiers â the tiers
    // that already carried the Slice 15 protections.
    const perfInjuries = perfStart(`5a. injury read port batch load (${sport})`)
    const factList = await listInjuryFacts({ sport, maxAgeHours: 21 * 24, limit: 1000 })
    perfInjuries()

    for (const f of factList.facts) {
      const injuryRow: InjuryLookupRow = {
        playerId: '',
        playerName: String(f.playerName ?? '').trim(),
        team: String(f.team ?? '').trim(),
        status: typeof f.status === 'string' ? f.status.trim() : '',
        bodyPart: f.type ?? null,
        notes: f.description ?? null,
        gameStatus: null,
        reportDate: f.fetchedAt,
        week: f.week ?? null,
      }
      if (!injuryRow.status || !injuryRow.playerName) continue

      if (injuryRow.playerId && !injuryByPlayerId.has(injuryRow.playerId)) {
        injuryByPlayerId.set(injuryRow.playerId, injuryRow)
      }

      // Folded to a code: the feeds write "Minnesota Vikings" and the pool says "MIN", so an unfolded
      // key never matched and every NFL badge fell through to the name-only tier below.
      const nameTeam = injuryNameTeamKey(injuryRow.playerName, foldInjuryTeam(injuryRow.team, sport))
      if (nameTeam && !injuryByNameTeam.has(nameTeam)) {
        injuryByNameTeam.set(nameTeam, injuryRow)
      }

      // Slice 15 (wrong-row joins): "first wins" silently bound one athlete's
      // injury to a same-named other (QB Josh Allen vs LB Josh Allen). Track
      // collisions so the name-ONLY fallback below can refuse them; the
      // name+team tier above is unaffected because it is already verified.
      const nameOnly = injuryNameKey(injuryRow.playerName)
      if (nameOnly) {
        const existing = injuryByName.get(nameOnly)
        if (!existing) {
          injuryByName.set(nameOnly, injuryRow)
        } else if ((foldInjuryTeam(existing.team, sport) ?? '') !== (foldInjuryTeam(injuryRow.team, sport) ?? '')) {
          injuryNameCollisions.add(nameOnly)
        }
      }
    }
  } catch (error) {
    console.warn('[draft-pool] injury read port batch lookup failed; falling back to existing injury fields', {
      leagueId,
      sport,
      error: error instanceof Error ? error.message : String(error),
    })
  }

  // The ESPN-backed basketball pool is eligible only while a fresh, unambiguous school
  // roster confirms the athlete. A failed read withholds the college pool rather than showing
  // old players. Other sports keep their existing pool rules.
  let ncaabCurrentIdsPromise: Promise<string[]> | null = null
  const currentNcaabIds = () => ncaabCurrentIdsPromise ??= currentNcaabRosterEvidence(prisma, new Date())
    .then((evidence) => evidence.athletes.map((athlete) => athlete.id))
    .catch(() => [])

  /*
   * A devy league's college draft is a draft of pro prospects, so its board follows national recruiting rank.
   * The query's ORDER BY only decides WHICH prospects are read: the final sort below re-orders every entry
   * (ADP, then projected scoring, then name), and a prospect has no ADP, so without this the best recruit
   * was listed by name. Not for C2C, whose college players score: that board stays on projected scoring.
   */
  const devyBoardRank = (p: { sport?: string | null; position?: string | null; classYear?: number | null; recruitingRanking?: number | null; draftProjectionScore?: number | null }) => {
    if (!isDevyDynasty || isC2C) return {}
    const rank = typeof p.recruitingRanking === 'number' ? p.recruitingRanking : null
    // College basketball has a measured draft outlook, and the board lists it before rank (ncaabBoardOutlook).
    const outlook = p.sport === 'NCAAB'
      ? ncaabBoardOutlook({ position: p.position ?? null, recruitingRanking: rank, collegeYear: p.classYear ?? null, draftProjectionScore: p.draftProjectionScore ?? null })
      : null
    return {
      ...(rank != null ? { recruitingRank: rank } : {}),
      ...(outlook ? { draftOutlookPct: outlook.pct, draftOutlookFloor: outlook.floor } : {}),
    }
  }

  if (strictPoolSeparation && (poolType === 'devy' || poolType === 'college' || poolType === 'startup_college')) {
    // Scoped to the league's college sport: unscoped, an NBA devy league drew NCAAF players and an
    // NFL one drew NCAAB players. Sports with no college layer (null) keep the old unscoped read.
    const devySport = devyPoolSportForDraftSport(sport)
    const devyPlayers = await (prisma as any).devyPlayer
      .findMany({
        where: { devyEligible: true, graduatedToNFL: false, ...devySchoolWhere, ...(devySport ? { sport: devySport } : {}), ...(devySport === 'NCAAB' ? { id: { in: await currentNcaabIds() }, source: 'espn_ncaab_roster' } : {}) },
        take: collegePoolSize(draftSession),
        orderBy: devyPoolOrderBy(devySport),
      })
      .catch(() => [] as any[])
    rawList = devyPlayers.map((p: any) => ({
      name: p.name,
      position: p.position ?? 'â',
      team: p.school ?? p.nflTeam ?? null,
      adp: p.devyAdp != null ? Number(p.devyAdp) : null,
      college: p.school ?? null,
      isDevy: true,
      school: p.school ?? null,
      classYearLabel: p.classYearLabel ?? null,
      transferNote: describeCollegeTransfer(p, portalYearFor()),
      draftGrade: p.draftGrade ?? null,
      projectedLandingSpot: p.nflTeam ?? null,
      draftEligibleYear: p.draftEligibleYear ?? null,
      ...devyBoardRank(p),
      graduatedToNFL: false,
      playerId: p.id ?? null,
      ...(isC2C || devyEnabled ? { poolType: 'college' as const } : {}),
    }))
  } else if (isAuction) {
    rawList = []
    const seenAuction = new Set<string>()
    mergeDbPoolIntoRawList(
      rawList,
      poolRows as SportPoolRow[],
      draftPoolMergeCap(sport, limit),
      useMixedPoolTypeMarkers,
      seenAuction,
      sport === 'NFL' ? nflPoolRowIdResolver(poolRows as SportPoolRow[]) : externalSourceIdAsIs,
    )
  } else if (sport === 'NFL') {
    const nflIdFor = nflPoolRowIdResolver(poolRows as SportPoolRow[])
    rawList = averagedAdpRows.map((e) => ({
      name: e.name,
      position: e.position,
      team: e.team,
      adp: e.adp,
      bye: null,
      ...(useMixedPoolTypeMarkers ? { poolType: 'pro' as const } : {}),
    }))
    if (effectiveLeagueTemplate.idpEnabled) {
      const idpFiltered = poolRows
        .filter((p) => IDP_POSITIONS.includes(p.position?.trim()?.toUpperCase() ?? ''))
        .slice(0, IDP_POOL_LIMIT)
      const seenNames = new Set(rawList.map((r) => normalizeDraftPoolNameForDedupe(r.name ?? r.playerName ?? r.full_name ?? '')))
      for (const p of idpFiltered) {
        const norm = normalizeDraftPoolNameForDedupe(p.full_name ?? '')
        if (norm && !seenNames.has(norm)) {
          seenNames.add(norm)
          rawList.push({
            name: p.full_name,
            position: p.position ?? 'â',
            team: p.team_abbreviation ?? null,
            playerId: nflIdFor(p as SportPoolRow) ?? (p as { player_id?: string | null }).player_id ?? null,
            adp: null,
            bye: null,
            ...(useMixedPoolTypeMarkers ? { poolType: 'pro' as const } : {}),
          })
        }
      }
    }
    const seenAfterRanked = new Set(
      rawList.map((r) => normalizeDraftPoolNameForDedupe(r.name ?? r.playerName ?? r.full_name ?? '')),
    )
    mergeDbPoolIntoRawList(
      rawList,
      poolRows as SportPoolRow[],
      draftPoolMergeCap(sport, limit),
      useMixedPoolTypeMarkers,
      seenAfterRanked,
      nflIdFor,
    )
    if (strictPoolSeparation && poolType === 'rookie') {
      const excludedProIds = isC2C
        ? await getC2CPromotedProPlayerIdsExcludedFromRookiePool(leagueId)
        : await getPromotedProPlayerIdsExcludedFromRookiePool(leagueId)
      if (excludedProIds.size > 0) {
        rawList = rawList.filter((r: RawRow) => {
          const id = r.playerId ?? r.id ?? (r as any).sleeperId
          return id == null || !excludedProIds.has(String(id))
        })
      }
    }
  } else {
    /**
     * Block A â non-NFL sports (NBA / NHL / MLB / NCAAB / SOCCER + NCAAF
     * non-redraft / specialty paths). Prefer the averaged-ADP seed when
     * present so the pool starts in real draft order; merge the SportsPlayer
     * pool rows behind it for breadth + image / age / injury / secondary-pos
     * enrichment. Falls back to the previous SportsPlayer-only behavior when
     * no ADP rows exist for this sport (keeps drafts unblocked instead of
     * empty).
     */
    const adpSeedRows = buildAdpSeedRowsForSport(sport, averagedAdpRows, useMixedPoolTypeMarkers)
    if (adpSeedRows.length > 0) {
      rawList = adpSeedRows
      const seenAfterAdpSeed = new Set(
        rawList.map((r) => normalizeDraftPoolNameForDedupe(r.name ?? r.playerName ?? r.full_name ?? '')),
      )
      mergeDbPoolIntoRawList(
        rawList,
        poolRows as SportPoolRow[],
        draftPoolMergeCap(sport, limit),
        useMixedPoolTypeMarkers,
        seenAfterAdpSeed,
      )
    } else {
      // An NBA Survivor cast can make hundreds of picks. Without an ADP feed,
      // the display limit is too small to supply a complete verified draft.
      const initialPoolRows = verifyCurrentNbaRoster ? poolRows : poolRows.slice(0, limit)
      rawList = initialPoolRows.map<DraftPoolRawRow>((p) => ({
        name: p.full_name,
        position: p.position,
        team: p.team_abbreviation,
        playerId: p.external_source_id ?? (p as { player_id?: string | null }).player_id ?? null,
        injuryStatus: p.injury_status,
        status: (p as { status?: string | null }).status ?? null,
        imageUrl: (p as { image_url?: string | null }).image_url ?? null,
        age: (p as { age?: number | null }).age ?? null,
        // Block B.2-A â surface rookie inference inputs from SportsPlayer when
        // available. Predicate (rookieFilterPredicate) reads sport + year/age
        // fields to classify rookies for non-NFL sports without changing
        // existing NFL behavior. Both snake_case + camelCase tolerated.
        sport,
        draftYear: p.draft_year ?? p.draftYear ?? null,
        rookieYear: p.rookie_year ?? p.rookieYear ?? null,
        debutYear: p.debut_year ?? p.debutYear ?? null,
        firstSeasonYear: p.first_season_year ?? p.firstSeasonYear ?? null,
        classYear: p.class_year ?? p.classYear ?? null,
        classYearLabel: p.class_year_label ?? p.classYearLabel ?? null,
        ...(useMixedPoolTypeMarkers ? { poolType: 'pro' as const } : {}),
      }))
      const seenNonNfl = new Set(
        rawList.map((r) => normalizeDraftPoolNameForDedupe(r.name ?? r.playerName ?? r.full_name ?? '')),
      )
      mergeDbPoolIntoRawList(
        rawList,
        poolRows as SportPoolRow[],
        draftPoolMergeCap(sport, limit),
        useMixedPoolTypeMarkers,
        seenNonNfl,
      )
    }
  }

  /*
   * NHL rookie drafts: Fantrax-only prospects (AHL / junior / unsigned), read from Postgres
   * (`lib/player-identity/nhlFantraxProspects.ts` has the rule and its limits). Every name already on
   * this board or in the sport's pool is excluded, so a pro is never listed twice. A failure leaves the
   * board as it was — the old behaviour — rather than failing the draft.
   */
  if (shouldOfferNhlFantraxProspects({ sport, playerPool: draftSession?.playerPool, draftModeLabel: draftSession?.draftModeLabel })) {
    const perfProspects = perfStart('5b. loadNhlFantraxProspects')
    const poolNames = new Set<string>()
    for (const p of poolRows) { const k = identityNameKey(p.full_name); if (k) poolNames.add(k) }
    for (const r of rawList) { const k = identityNameKey(r.name ?? r.playerName ?? r.full_name ?? ''); if (k) poolNames.add(k) }
    const loaded = await loadNhlFantraxProspects(prisma as never, { poolNames }).catch((err) => {
      console.warn('[draft-pool] NHL Fantrax prospects unavailable:', err instanceof Error ? err.message : String(err))
      return null
    })
    if (loaded && loaded.prospects.length > 0) rawList = [...rawList, ...nhlProspectRawRows(loaded.prospects, useMixedPoolTypeMarkers)]
    perfProspects()
  }

  /*
   * MLB rookie drafts: the same, for Fantrax-only minor leaguers and unsigned players
   * (`lib/player-identity/mlbFantraxProspects.ts`). About 4,500 MLB players we already track carry no
   * Fantrax id, so the reader excludes by name (and club + surname) against every MLB identity, and
   * this caller adds every name already on the board. A failure leaves the board as it was.
   */
  if (shouldOfferMlbFantraxProspects({ sport, playerPool: draftSession?.playerPool, draftModeLabel: draftSession?.draftModeLabel })) {
    const perfMlbProspects = perfStart('5c. loadMlbFantraxProspects')
    const poolNames = new Set<string>()
    for (const p of poolRows) { const k = identityNameKey(p.full_name); if (k) poolNames.add(k) }
    for (const r of rawList) { const k = identityNameKey(r.name ?? r.playerName ?? r.full_name ?? ''); if (k) poolNames.add(k) }
    const loaded = await loadMlbFantraxProspects(prisma as never, { poolNames }).catch((err) => {
      console.warn('[draft-pool] MLB Fantrax prospects unavailable:', err instanceof Error ? err.message : String(err))
      return null
    })
    if (loaded && loaded.prospects.length > 0) rawList = [...rawList, ...mlbProspectRawRows(loaded.prospects, useMixedPoolTypeMarkers)]
    perfMlbProspects()
  }

  /*
   * SOCCER rookie drafts: youth prospects from Premier League 2, season 2024-25 (owner, 2026-11-30: build on the
   * 2024 rosters for now; `lib/player-identity/soccerYouthProspects.ts` has the rule and its limits). Every name
   * already on this board is excluded. A failure leaves the board as it was.
   */
  if (shouldOfferSoccerYouthProspects({ sport, playerPool: draftSession?.playerPool, draftModeLabel: draftSession?.draftModeLabel })) {
    const perfSoccerYouth = perfStart('5d. loadSoccerYouthProspects')
    const poolNames = new Set<string>()
    for (const p of poolRows) { const k = identityNameKey(p.full_name); if (k) poolNames.add(k) }
    for (const r of rawList) { const k = identityNameKey(r.name ?? r.playerName ?? r.full_name ?? ''); if (k) poolNames.add(k) }
    const loaded = await loadSoccerYouthProspects(prisma as never, { poolNames }).catch((err) => {
      console.warn('[draft-pool] soccer youth prospects unavailable:', err instanceof Error ? err.message : String(err))
      return null
    })
    if (loaded && loaded.prospects.length > 0) rawList = [...rawList, ...soccerYouthRawRows(loaded.prospects, useMixedPoolTypeMarkers)]
    perfSoccerYouth()
  }

  const proNames = new Set(rawList.map((r) => normalizeDraftPoolNameForDedupe(r.name ?? r.playerName ?? r.full_name ?? '')))
  const includeCollegeInPool =
    mergeCollegePool && poolType !== 'rookie' && !(strictPoolSeparation && (poolType === 'startup_vet' || poolType === 'startup_pro'))

  if (includeCollegeInPool) {
    // Same sport scoping as the strict path above. `mergeCollegePool` is NFL/NBA only.
    const mergeDevySport = devyPoolSportForDraftSport(sport)
    const devyPlayers = await (prisma as any).devyPlayer
      .findMany({
        where: { devyEligible: true, graduatedToNFL: false, ...devySchoolWhere, ...(mergeDevySport ? { sport: mergeDevySport } : {}), ...(mergeDevySport === 'NCAAB' ? { id: { in: await currentNcaabIds() }, source: 'espn_ncaab_roster' } : {}) },
        take: collegePoolSize(draftSession),
        orderBy: devyPoolOrderBy(mergeDevySport),
      })
      .catch(() => [] as any[])
    for (const p of devyPlayers) {
      const norm = normalizeDraftPoolNameForDedupe(p.name ?? '')
      if (norm && !proNames.has(norm)) {
        proNames.add(norm)
        rawList.push({
          name: p.name,
          position: p.position ?? 'â',
          team: p.school ?? p.nflTeam ?? null,
          adp: p.devyAdp != null ? Number(p.devyAdp) : null,
          college: p.school ?? null,
          isDevy: true,
          school: p.school ?? null,
          classYearLabel: p.classYearLabel ?? null,
          transferNote: describeCollegeTransfer(p, portalYearFor()),
          draftGrade: p.draftGrade ?? null,
          projectedLandingSpot: p.nflTeam ?? null,
          draftEligibleYear: p.draftEligibleYear ?? null,
          ...devyBoardRank(p),
          graduatedToNFL: false,
          playerId: p.id ?? null,
          ...(c2cEnabled || devyEnabled ? { poolType: 'college' as const } : {}),
        })
      }
    }
  }

  const sgCurrentNfl = sport === 'NFL' && league?.leagueVariant === 'survivor_guillotine' ? await currentSGNflPool(rawList) : null
  let rawListFiltered = sgCurrentNfl ?? rawList
  // Type cast is widened to include `playerId` so keeper entries that carry an
  // external player-id (but no name) are also excluded from the pool.
  // An auction's keepers hold no pick, so they live on `keeperConfig.auctionKeepers` (lib/keeper/keeperAutoBoard.ts);
  // a kept player is out of the pool either way.
  const keeperSelections = [
    ...(Array.isArray(draftSession?.keeperSelections) ? (draftSession?.keeperSelections as Array<{ playerName?: string; playerId?: string | null }>) : []),
    ...readAuctionKeepers((draftSession as { keeperConfig?: unknown } | null)?.keeperConfig),
  ] as Array<{ playerName?: string; playerId?: string | null }>
  if (Array.isArray(keeperSelections) && keeperSelections.length > 0) {
    const keptNames = new Set(
      keeperSelections.map((k) => normalizeDraftPoolNameForDedupe(k.playerName ?? '')).filter(Boolean),
    )
    const keptPlayerIds = new Set(
      keeperSelections.map((k) => String(k.playerId ?? '').trim()).filter(Boolean),
    )
    if (keptNames.size > 0 || keptPlayerIds.size > 0) {
      rawListFiltered = rawList.filter((r: RawRow) => {
        if (keptNames.size > 0 && keptNames.has(normalizeDraftPoolNameForDedupe(r.name ?? r.playerName ?? r.full_name ?? ''))) return false
        if (keptPlayerIds.size > 0) {
          const pid = String(r.playerId ?? r.id ?? r.sleeperId ?? '').trim()
          if (pid && keptPlayerIds.has(pid)) return false
        }
        return true
      })
    }
  }

  if (eligiblePositions?.size) {
    rawListFiltered = rawListFiltered.filter((r: RawRow) =>
      draftPoolRowMatchesEligiblePositions(r.position ?? r.pos ?? '', eligiblePositions, sport),
    )
  }

  if (currentRosterOnly) {
    const idFor = sport === 'NFL' ? nflPoolRowIdResolver(poolRows) : externalSourceIdAsIs
    const currentPlayers = poolRows.filter(row => !eligiblePositions?.size || draftPoolRowMatchesEligiblePositions(row.position, eligiblePositions))
      .map(row => ({
        name: row.full_name, position: row.position, team: row.team_abbreviation ?? null,
        playerId: (idFor(row) ?? row.player_id)!, imageUrl: row.image_url ?? null,
        age: row.age ?? null, injuryStatus: row.injury_status ?? null, status: row.status ?? null,
      }))
    rawListFiltered = reconcileCurrentDraftSeeds(rawListFiltered, currentPlayers)
  }
  let nbaSurvivorRoster: NbaRosterEligibility | null = null
  if (verifyCurrentNbaRoster) {
    const requiredPlayers = (draftSession?.teamCount ?? league?.leagueSize ?? 20) * (draftSession?.rounds ?? 12)
    nbaSurvivorRoster = await loadNbaSurvivorRosterEligibility(requiredPlayers)
    if (!nbaSurvivorRoster.ready) throw new Error(nbaSurvivorRoster.reason ?? 'Current NBA roster unavailable')
    // ADP seed rows have no provider id until the later player-pool enrichment.
    // Keep verified names here, then require a verified provider id on the final entries.
    const activeRoster = nbaSurvivorRoster
    rawListFiltered = rawListFiltered.filter((row) =>
      nbaSurvivorPlayerIsEligible(activeRoster, row.name ?? row.playerName ?? row.full_name ?? ''),
    )
  }

  const analyticsByKey = new Map<
    string,
    {
      fantasyPointsPerGame: number | null
      lifetimeValue: number | null
      updatedAt: Date | null
      expectedFantasyPoints: number | null
    }
  >()
  let identityByPoolKey = new Map<string, { rollingInsightsPlayerId: string; confidence: 'high' }>()
  let riSeasonByPlayerId = new Map<string, RollingInsightsSeasonSlice>()

  if (sport === 'NFL' && rawListFiltered.length > 0) {
    const nameKeys = [
      ...new Set(
        rawListFiltered
          .map((r) => normalizeDraftPoolNameForDedupe(r.name ?? r.playerName ?? r.full_name ?? ''))
          .filter(Boolean),
      ),
    ].slice(0, 1200)
    if (nameKeys.length > 0) {
      const perfAnalytics = perfStart(`7. playerAnalyticsSnapshot.findMany (n=${nameKeys.length})`)
      const analyticsRows = await prisma.playerAnalyticsSnapshot
        .findMany({
          where: { normalizedName: { in: nameKeys } },
          select: {
            normalizedName: true,
            position: true,
            fantasyPointsPerGame: true,
            lifetimeValue: true,
            expectedFantasyPoints: true,
            updatedAt: true,
          },
        })
        .catch(
          () =>
            [] as Array<{
              normalizedName: string
              position: string | null
              fantasyPointsPerGame: number | null
              lifetimeValue: number | null
              expectedFantasyPoints: number | null
              updatedAt: Date
            }>,
        )
      perfAnalytics()
      for (const row of analyticsRows) {
        const nk = normalizeDraftPoolNameForDedupe(row.normalizedName ?? '')
        const pk = normalizeKeyPart(row.position ?? '')
        if (!nk || !pk) continue
        analyticsByKey.set(`${nk}|${pk}`, {
          fantasyPointsPerGame: row.fantasyPointsPerGame ?? null,
          lifetimeValue: row.lifetimeValue ?? null,
          updatedAt: row.updatedAt ?? null,
          expectedFantasyPoints: row.expectedFantasyPoints ?? null,
        })
      }
    }

    const riRows = rawListFiltered.map((r: RawRow) => {
      const nk = normalizeDraftPoolNameForDedupe(r.name ?? r.playerName ?? r.full_name ?? '')
      const pk = normalizeKeyPart(r.position ?? r.pos ?? '')
      const sid = r.playerId ?? r.sleeperId ?? r.id ?? null
      const sleeperCandidate = sid != null && String(sid).trim() !== '' ? String(sid).trim() : null
      return { nk, pk, sleeperCandidate }
    })
    const perfRiSeason = perfStart(`8. loadRollingInsightsSeasonByDraftPoolKey (n=${riRows.length})`)
    const loaded = await loadRollingInsightsSeasonByDraftPoolKey({ rows: riRows })
    perfRiSeason()
    identityByPoolKey = loaded.identityByPoolKey
    riSeasonByPlayerId = loaded.riSeasonByPlayerId
  }

  let riDetailByPlayerId = new Map<string, RollingInsightsStatsDetailRow>()
  if (sport === 'NFL' && identityByPoolKey.size > 0) {
    const riIds = [...new Set([...identityByPoolKey.values()].map((v) => v.rollingInsightsPlayerId))]
    const perfRiDetail = perfStart(`9. loadRollingInsightsStatsDetailByPlayerIds (n=${riIds.length})`)
    const statsYear = Number(defaultNflPlayerStatsSeason())
    riDetailByPlayerId = await loadRollingInsightsStatsDetailByPlayerIds(riIds, {
      candidateSeasons: [String(statsYear), String(statsYear - 1)],
    })
    perfRiDetail()
  }
  const nflByeWeeks =
    sport === 'NFL'
      ? await loadDraftPoolByeWeekMap(sport, Number.isInteger(league?.season) ? Number(league?.season) : null)
      : {}
  /*
   * College byes (collegeByeWeeks.ts): NCAAF pools, and the college players in an NFL devy / C2C
   * pool — whose school used to go through the NFL lookup, which matches by city ("Miami" -> MIA).
   */
  const leagueSeason = Number.isInteger(league?.season) ? Number(league?.season) : null
  const collegeByes: CollegeByeIndex | null =
    sport === 'NCAAF' || (sport === 'NFL' && (isDevyDynasty || isC2C || mergeCollegePool))
      ? await loadCollegeByeIndex(leagueSeason).catch(() => null)
      : null
  /** The one season every NFL stat column shows (see pickPoolStatSeason). */
  const nflPoolStatSeason: string | null =
    sport === 'NFL'
      ? ([...riDetailByPlayerId.values()].find((d) => d.season)?.season ?? defaultNflPlayerStatsSeason())
      : null

  // F.1: Fallback PlayerSeasonStats loader for rows without RI identity
  let fallbackSeasonByPoolKey = new Map<string, RollingInsightsSeasonSlice>()
  if (sport === 'NFL' && rawListFiltered.length > 0) {
    const fallbackRows = rawListFiltered.map((r: RawRow) => {
      const nk = normalizeDraftPoolNameForDedupe(r.name ?? r.playerName ?? r.full_name ?? '')
      const pk = normalizeKeyPart(r.position ?? r.pos ?? '')
      const poolKey = `${nk}|${pk}`
      const riId = identityByPoolKey.get(poolKey)?.rollingInsightsPlayerId ?? null
      const sid = r.playerId ?? r.sleeperId ?? r.id ?? null
      const sleeperCandidate = sid != null && String(sid).trim() !== '' ? String(sid).trim() : null
      return { poolKey, nk, pk, sleeperCandidate, existingRiId: riId }
    })

    const perfFallback = perfStart(
      `9b. loadPlayerSeasonStatsFallback (n=${rawListFiltered.length}, unidentified=${fallbackRows.filter((r) => !r.existingRiId).length})`,
    )
    const fallbackResult = await loadPlayerSeasonStatsFallback({ rows: fallbackRows })
    perfFallback()
    fallbackSeasonByPoolKey = fallbackResult.seasonByPoolKey
  }

  /*
   * MLB / NBA / NHL rookie verdicts from our own stored season stats (`seasonStatsRookieStatus.ts`,
   * docs/DYNASTY_PROSPECT_DATA_PLAN.md §4.3), for the league's season. One read of
   * `player_season_stats`; a failure leaves the pool without verdicts — the old behaviour, which
   * the board reports as "no rookie data" — rather than failing the draft.
   */
  let seasonStatsRookieVerdicts: Map<string, RookieVerdict> | null = null
  if (isSeasonStatsRookieSport(sport) && poolRows.length > 0) {
    const perfRookieVerdicts = perfStart('9c. loadSeasonStatsRookieVerdicts')
    seasonStatsRookieVerdicts = await loadSeasonStatsRookieVerdicts(prisma as never, {
      sport,
      // ⚠ The league's own season. A rookie draft held AFTER that season ends (league not yet rolled
      // forward) may want season + 1, so the season just played counts; as written it does not,
      // which errs lenient — fewer players proven non-rookies, none refused wrongly.
      season: Number.isInteger(league?.season) ? Number(league?.season) : rookieClassYear(sport),
      players: poolRows.flatMap((p) => {
        const riId = rollingInsightsIdOfPoolRow(p)
        return riId ? [{ riId, age: p.age ?? null }] : []
      }),
    }).catch((err) => {
      console.warn('[draft-pool] season-stats rookie verdicts unavailable:', err instanceof Error ? err.message : String(err))
      return null
    })
    perfRookieVerdicts()
  }

  const nflStatsSeason = sport === 'NFL' ? defaultNflPlayerStatsSeason() : ''

  const jrAliasPresence = new Map<string, { jr: boolean; base: boolean }>()
  for (const row of rawListFiltered) {
    const name = row.name ?? row.playerName ?? row.full_name ?? ''
    const pos = row.position ?? row.pos ?? ''
    const team = row.team ?? row.teamAbbr ?? null
    const key = jrAliasBaseKey(name, pos, team)
    const existing = jrAliasPresence.get(key) ?? { jr: false, base: false }
    if (hasJrSuffix(name)) existing.jr = true
    else existing.base = true
    jrAliasPresence.set(key, existing)
  }
  const jrAliasConflictKeys = new Set(
    [...jrAliasPresence.entries()]
      .filter(([, v]) => v.jr && v.base)
      .map(([k]) => k),
  )

  /** E.1.5: prefer real backfilled headshots when SportsPlayer has them.
   * The backfill script `npm run backfill:player-headshots` populates SportsPlayer rows with
   * imageUrl values from ClearSports / SportsDB. This map indexes them by (normalizedName,
   * normalizedPosition) so the per-row enrichment below can swap a synthesized AF data-URI
   * placeholder for a real photo. The query is no-op when SportsPlayer is empty (today). */
  const sportsPlayerImageByNameKey = new Map<string, string>()
  const sportsPlayerSleeperIdByNameKey = new Map<string, string>()
  const sportsPlayerImageByLooseTeamKey = new Map<string, string>()
  const sportsPlayerSleeperIdByLooseTeamKey = new Map<string, string>()
  const sportsPlayerImageByStrictTeamKey = new Map<string, string>()
  const sportsPlayerSleeperIdByStrictTeamKey = new Map<string, string>()
  /**
   * Non-NFL photos by NAME, per source — used only when the name is unambiguous on both sides.
   *
   * Outside NFL the pool rows come from Rolling Insights ("PG", "D", "Memphis Grizzlies") and the
   * photos from TheSportsDB / API-Football / CFBD ("Point Guard", "Defenceman", and a team that
   * is often a different one — measured on the test DB 2026-09-24, both sources disagree on team
   * and position for the same person). Every key above carries a position, so those photos never
   * attached: 601 NBA, 1,127 NHL, 1,106 MLB, ~1,400 soccer and ~5,100 college football photos sat
   * unused and the board showed initials (or, before the headshot fix, a stranger's face).
   */
  const nonNflImagesByName = new Map<string, Map<string, string[]>>()
  const poolNameCounts = new Map<string, number>()
  if (sport !== 'NFL') {
    for (const r of rawListFiltered as RawRow[]) {
      const nk = normalizeDraftPoolNameForDedupe(String(r.name ?? r.playerName ?? r.full_name ?? ''))
      if (nk) poolNameCounts.set(nk, (poolNameCounts.get(nk) ?? 0) + 1)
    }
  }
  if (rawListFiltered.length > 0) {
    try {
      /**
       * Bug fix (post-E.1.6): every NFL player has TWO SportsPlayer rows â one
       * `source='rolling_insights'` (from syncNFLPlayersToDb, sometimes carrying a
       * naked-filename URL like "ee4a97dd-...png" with no protocol) and one
       * `source='backfill'` (from scripts/backfill-player-headshots.ts, with a
       * real ClearSports/SportsDB/TheSportsAPI URL).
       *
       * Two corrections:
       *   1. Order by source DESC alphabetical so thesportsdb rows are seen first
       *      (priority: thesportsdb > sleeper > rolling_insights > backfill) â the
       *      first valid URL to be set for a (name, position) key wins; lower-quality
       *      sources only fill gaps.
       *   2. Validate the URL via classifyAvatarSource before caching â naked
       *      filenames (no `https://`) classify as `'null'` and are skipped, so
       *      they can never poison the map.
       */
      const perfSportsPlayer = perfStart(`6. sportsPlayer.findMany sport=${sport} (take=10000)`)
      const csPlayers = await loadSportsPlayerImageRows(sport)
      perfSportsPlayer()
      for (const row of csPlayers) {
        const nk = normalizeDraftPoolNameForDedupe(row.name ?? '')
        // normalizePositionForMapKey converts TheSportsDB full names ("Wide Receiver",
        // "Running Back") to the same abbreviations used by pool rows ("WR", "RB"),
        // so the map keys match the lookup keys constructed from pool row positions.
        const pk = normalizePositionForMapKey(row.position ?? '')
        const tk = normalizeKeyPart(row.team ?? '')
        const strictTeamKey = strictIdentityKeyWithTeam(row.name ?? '', row.position ?? '', row.team ?? null)
        // Use the already-normalized pk so the looseTeamKey matches pool row lookup keys.
        // loosePlayerTeamKey() would re-normalize from raw position, producing
        // "devon achane|running back|mia" instead of the correct "devon achane|rb|mia".
        const looseTeamKey = nk && pk && tk ? `${nk}|${pk}|${tk}` : ''
        if (!nk) continue
        const keyWithPos = `${nk}|${pk}`
        const keyNameOnly = `${nk}|`
        if (looksLikeSleeperNumericId(row.sleeperId)) {
          if (tk && strictTeamKey && !sportsPlayerSleeperIdByStrictTeamKey.has(strictTeamKey)) {
            sportsPlayerSleeperIdByStrictTeamKey.set(strictTeamKey, String(row.sleeperId).trim())
          }
          if (!sportsPlayerSleeperIdByNameKey.has(keyWithPos)) {
            sportsPlayerSleeperIdByNameKey.set(keyWithPos, String(row.sleeperId).trim())
          }
          if (!sportsPlayerSleeperIdByNameKey.has(keyNameOnly)) {
            sportsPlayerSleeperIdByNameKey.set(keyNameOnly, String(row.sleeperId).trim())
          }
          if (looseTeamKey && tk && !sportsPlayerSleeperIdByLooseTeamKey.has(looseTeamKey)) {
            sportsPlayerSleeperIdByLooseTeamKey.set(looseTeamKey, String(row.sleeperId).trim())
          }
        }
        if (!row.imageUrl) continue
        // Filter: must classify as a real headshot URL (https://, not data: URI,
        // not /teamLogos/ path, not a naked filename).
        if (classifyAvatarSource(row.imageUrl) !== 'headshot') continue
        if (sport !== 'NFL' && !isNonPlayerRosterRole(row.position)) {
          const bySource = nonNflImagesByName.get(nk) ?? new Map<string, string[]>()
          const urls = bySource.get(row.source) ?? []
          urls.push(row.imageUrl)
          bySource.set(row.source, urls)
          nonNflImagesByName.set(nk, bySource)
        }
        if (tk && strictTeamKey && !sportsPlayerImageByStrictTeamKey.has(strictTeamKey)) {
          sportsPlayerImageByStrictTeamKey.set(strictTeamKey, row.imageUrl)
        }
        // Prefer (name|position). Also store name-only as a fallback when position is missing.
        if (!sportsPlayerImageByNameKey.has(keyWithPos)) sportsPlayerImageByNameKey.set(keyWithPos, row.imageUrl)
        if (!sportsPlayerImageByNameKey.has(keyNameOnly)) sportsPlayerImageByNameKey.set(keyNameOnly, row.imageUrl)
        if (looseTeamKey && tk && !sportsPlayerImageByLooseTeamKey.has(looseTeamKey)) {
          sportsPlayerImageByLooseTeamKey.set(looseTeamKey, row.imageUrl)
        }
      }
    } catch {
      /* swallow â pool falls through to placeholder behavior */
    }
  }

  /**
   * D.5 â overlay AI ADP from `AllFantasyAdpSnapshot` keyed by the league's draft
   * context (sport / leagueType / draftType / scoring / rosterFormat / teamCount /
   * season). Default draftMode is 'real'. If no snapshot rows match, the map is
   * empty and downstream rows render em-dash for the AI ADP cell â by design,
   * the resolver does NOT fall back to external/market ADP and label it AI ADP
   * (per D.5 spec).
   *
   * `aiAdpByPlayerKey.get('<lowercased name>|<lowercased position>')` returns
   *   { adp, sampleSize, lowSample, sevenDayTrend, thirtyDayTrend, standardDeviation }
   */
  /** Own vs imported corpora per player key, for the three-factor AF ADP. See lib/adp/afAdp.ts. */
  let afAdpCorpora: Map<string, AdpCorpusSplit> = new Map()
  const aiAdpByPlayerKey = new Map<
    string,
    {
      adp: number
      sampleSize: number
      lowSample: boolean
      sevenDayTrend: number | null
      thirtyDayTrend: number | null
      standardDeviation: number | null
      /** 'exact' = measured at this league size; 'cross_size' = projected from other sizes. */
      source: 'exact' | 'cross_size'
      /** Cross-size only: the league sizes the projection drew on. */
      contributingTeamCounts: number[] | null
    }
  >()
  if (rawListFiltered.length > 0) {
    try {
      /*
       * 🛑 THE CONTEXT TUPLE IS BUILT BY `buildDraftContext`, NOT INLINE. DO NOT REINLINE IT.
       * This was the THIRD independent copy of this derivation, and it disagreed with the writer
       * on the two fields that matter:
       *
       *   draftType   read `settings.draft.type` FIRST and the session second - the opposite
       *               precedence from the recompute, which reads the session.
       *   teamCount   read `League.leagueSize` (the league TODAY) rather than
       *               `DraftSession.teamCount` (the draft the picks came from).
       *
       * `contextHash` is a sha256 over all seven fields, so either disagreement returns ZERO rows
       * - and the comment below is right that an empty map renders em-dashes by design, which is
       * exactly what a genuinely empty board renders. A mismatch here is invisible: the AI ADP
       * column simply looks like a feature with no data yet, on the one screen a manager is
       * actually staring at mid-draft.
       */
      const { buildDraftContext } = await import('@/lib/adp/draftContextKey')
      const { loadAdpBoard } = await import('@/lib/adp/loadAdpBoard')
      const ctx = buildDraftContext({
        league: {
          sport: String(sport ?? 'NFL'),
          season: Number(league?.season ?? new Date().getUTCFullYear()),
          scoring: league?.scoring ?? null,
          isDynasty: Boolean(league?.isDynasty),
          leagueVariant: league?.leagueVariant ?? null,
          leagueSize: league?.leagueSize ?? null,
          settings: league?.settings ?? null,
          bestBallMode: league?.bestBallMode ?? null,
          leagueType: league?.leagueType ?? null,
        },
        session: draftSession
          ? { draftType: draftSession.draftType ?? null, teamCount: draftSession.teamCount ?? null, playerPool: draftSession.playerPool ?? null }
          : null,
      })
      const perfAiAdp = perfStart('10. loadAdpBoard')
      const board = await loadAdpBoard(ctx, { draftMode: 'real' })
      perfAiAdp()
      const LOW_SAMPLE_THRESHOLD = 10
      afAdpCorpora = board.corpora
      for (const row of board.entries) {
        aiAdpByPlayerKey.set(row.playerKey, {
          adp: row.adp,
          sampleSize: row.sampleSize,
          lowSample: row.sampleSize < LOW_SAMPLE_THRESHOLD,
          sevenDayTrend: row.sevenDayTrend,
          thirtyDayTrend: row.thirtyDayTrend,
          standardDeviation: row.standardDeviation,
          source: row.source,
          contributingTeamCounts: row.contributingTeamCounts,
        })
      }
    } catch {
      /* swallow â pool renders em-dashes for the AI ADP column when snapshot is unavailable */
    }
  }

  const promotedMap = new Map<string, { school: string | null }>()
  if (devyEnabled || c2cEnabled || isDevyDynasty || isC2C) {
    const promotedRows = await (prisma as any).devyPlayer
      .findMany({
        where: { graduatedToNFL: true },
        select: { normalizedName: true, name: true, position: true, school: true },
        take: 3000,
      })
      .catch(() => [] as any[])
    for (const p of promotedRows) {
      const nameKey = normalizeDraftPoolNameForDedupe(p.name ?? '')
      const posKey = normalizeKeyPart(p.position ?? '')
      if (!nameKey || !posKey) continue
      promotedMap.set(`${nameKey}|${posKey}`, { school: p.school ?? null })
    }
  }

  /** D.7 â Sleeper-backed rookie lookup. Only built for NFL pools. The lookup is
   * `null` for non-NFL sports (no upstream years_exp available); UI surfaces a
   * "Rookie data unavailable" message in that case. Failures inside the helper
   * degrade silently to `hasData=false` rather than breaking the pool fetch. */
  let nflRookieLookup: NflRookieLookup | null = null
  let nflRookieFetchSource: NflRookieFetchSource | null = null
  if (sport === 'NFL') {
    // A draft read never waits for a provider. Ingestion/audit callers may still refresh
    // the compact map; missing or expired experience remains unknown here.
    const perfRookie = perfStart('11. loadNflRookieLookup (stored metadata only)')
    const rookieBundle = await loadNflRookieLookup({ allowLive: false }).catch(() => null)
    nflRookieLookup = rookieBundle?.lookup ?? null
    nflRookieFetchSource = rookieBundle?.fetchSource ?? null
    perfRookie()
  }

  /** Accumulates identity mismatches in memory for one batched write below â never per player. */
  const mismatchCollector = new PlayerMismatchCollector()

  const perfSprMaps = perfStart('11b. sportsPlayerRecord maps (cross-sport stats/images)')
  const sprRecordMaps = await loadSportsPlayerRecordMapsForDraftPool(
    leagueId,
    sport,
    rawListFiltered.map((r) => ({
      name: String(r.name ?? r.playerName ?? r.full_name ?? ''),
      position: String(r.position ?? r.pos ?? ''),
      team: r.team ?? r.teamAbbr ?? null,
    })),
    mismatchCollector,
  )
  perfSprMaps()
  const nflStatScorer = sport === 'NFL' && league
    ? (await import('@/lib/redraft/scoringEngine')).buildLeagueStatScorer(league)
    : null
  // NHL: last season's fantasy points per game on THIS league's scoring (FP/G column).
  const nhlSeasonScorer = sport === 'NHL' && league
    ? (await import('@/lib/redraft/scoringEngine')).buildLeagueStatScorer(league)
    : null
  const storedSeasonStats = await loadStoredDraftSeasonStats(String(sport),
    poolRows.flatMap((row) => { const id = rollingInsightsIdOfPoolRow(row); return id ? [id] : [] }),
    Number.isInteger(league?.season) ? Number(league?.season) : new Date().getUTCFullYear(),
    nhlSeasonScorer,
  )

  /*
   * MLB / NHL projections. `AFProjectionSnapshot` is written daily for both (compute-projections),
   * but nothing in the pool read it, so their Proj column was always empty. Joined by Rolling
   * Insights id only — a pool row without one gets no projection rather than a name guess. A
   * failure leaves the column empty, never the draft broken.
   */
  let afProjectionsByRiId: Map<string, AfBaselineProjection> | null = null
  /*
   * College football projections, by the CFBD id on a CFBD pool row (`loadAfBaselineProjectionsByCfbdIds`).
   * Without them nothing ranked a college football pool — no ADP feed, no AI ADP — so it listed and
   * auto-picked by name (2026-11-27).
   */
  let afProjectionsByCfbdId: Map<string, AfBaselineProjection> | null = null
  if (sport === 'NCAAF' && poolRows.length > 0) {
    afProjectionsByCfbdId = await loadAfBaselineProjectionsByCfbdIds({
      cfbdIds: poolRows.flatMap((p) => {
        const id = cfbdIdOfPoolRow(p)
        return id ? [id] : []
      }),
      season: Number.isInteger(league?.season) ? Number(league?.season) : null,
    }).catch((err) => {
      console.warn('[draft-pool] NCAAF AF projections unavailable:', err instanceof Error ? err.message : String(err))
      return null
    })
  }
  // Soccer too: its 1,965 season projections all reach a pool row through the Rolling Insights id (2026-11-27).
  // NBA too (2026-11-29): all 649 NBA season projections carry a Rolling Insights id, and the NBA pool is
  // keyed on them (141 of 144 drafted players in a live NBA redraft league) — it was simply never asked.
  if ((sport === 'MLB' || sport === 'NHL' || sport === 'SOCCER' || sport === 'NBA') && poolRows.length > 0) {
    const perfAfProj = perfStart('11c. AF projections (MLB/NHL/SOCCER/NBA)')
    afProjectionsByRiId = await loadAfBaselineProjectionsByRollingInsightsIds({
      sport,
      rollingInsightsIds: poolRows.flatMap((p) => {
        const riId = rollingInsightsIdOfPoolRow(p)
        return riId ? [riId] : []
      }),
      season: Number.isInteger(league?.season) ? Number(league?.season) : null,
    }).catch((err) => {
      console.warn('[draft-pool] AF projections unavailable:', err instanceof Error ? err.message : String(err))
      return null
    })
    perfAfProj()
  }

  /*
   * College basketball: the season line, this league's points per game and the ESPN headshot, all
   * joined by Rolling Insights id (ncaabDraftSeason.ts, ncaabDraftHeadshots.ts). A failed read
   * leaves the columns as dashes and the photo as initials, never the draft broken.
   */
  let ncaabBoxes: NcaabSeasonBoxes | null = null
  let ncaabEspnHeadshots: Map<string, string> | null = null
  const ncaabScorer = sport === 'NCAAB' ? buildNcaabLeagueScorer(league) : null
  if (sport === 'NCAAB' && poolRows.length > 0) {
    const perfNcaab = perfStart('11d. NCAAB season lines + ESPN headshots')
    ;[ncaabBoxes, ncaabEspnHeadshots] = await Promise.all([
      loadNcaabSeasonBoxes().catch((err) => {
        console.warn('[draft-pool] NCAAB season lines unavailable:', err instanceof Error ? err.message : String(err))
        return null
      }),
      loadNcaabEspnHeadshotsByRiId(poolRows.flatMap((p) => {
        const riId = rollingInsightsIdOfPoolRow(p)
        return riId ? [riId] : []
      })).catch((err) => {
        console.warn('[draft-pool] NCAAB ESPN headshots unavailable:', err instanceof Error ? err.message : String(err))
        return null
      }),
    ])
    perfNcaab()
  }

  const perfEnrichRows = perfStart('12. per-player enrichment')
  const enrichedList = await cooperativeMap(rawListFiltered, (row) => {
    const name = row.name ?? row.playerName ?? row.full_name ?? ''
    const position = row.position ?? row.pos ?? ''
    const team = row.team ?? row.teamAbbr ?? null
    const sourcePlayerId = row.playerId ?? row.id ?? null
    const sourceSleeperId =
      row.sleeperId ??
      (looksLikeSleeperNumericId(String(sourcePlayerId ?? '')) ? String(sourcePlayerId) : null)
    const jrAliasConflictKey = jrAliasBaseKey(name, position, team)
    const inJrAliasConflict = jrAliasConflictKeys.has(jrAliasConflictKey)
    const strict = `${normalizeKeyPart(name)}|${normalizeKeyPart(position)}|${normalizeKeyPart(team)}`
    const loose = `${normalizeKeyPart(name)}|${normalizeKeyPart(position)}`

    /*
     * Descending confidence, and the last tier refuses rather than guesses. A match here decides
     * the player's ID for the life of the league (see the note where these maps are built), so a
     * wrong one is worse than none: it would attribute another man's stats to this roster slot.
     */
    const suffixlessKey = `${suffixlessCanonicalName(name)}|${canonicalPosition(position)}`
    /*
     * Either count settles it, and they answer different questions. One distinct
     * SLEEPER ID means one addressable person however many ways the feeds spell him.
     * One distinct SPELLING is the older test, kept so nothing that resolves today
     * stops resolving when the pool has no Sleeper ids at all (every non-NFL sport).
     */
    const suffixlessIsUnambiguous =
      !inJrAliasConflict &&
      ((suffixlessSleeperIds.get(suffixlessKey)?.size ?? 0) === 1 ||
        (suffixlessIdentities.get(suffixlessKey)?.size ?? 0) === 1)
    const poolCandidates = [
      poolByStrictKey.get(strict),
      poolByLooseKey.get(loose),
      poolByCanonicalKey.get(strictIdentityKeyWithTeam(name, position, team)),
      poolByCanonicalNamePos.get(strictIdentityKey(name, position)),
      suffixlessIsUnambiguous ? poolBySuffixlessKey.get(suffixlessKey) : undefined,
    ].filter((c): c is SportPoolRow => Boolean(c))
    /*
     * 🛑 CONFIDENCE IN THE NAME IS NOT CONFIDENCE IN THE ID, AND TAKING THE FIRST TIER
     * TO HIT CONFLATES THEM.
     *
     * Every candidate here already agrees with this row on canonical position and on the
     * name down to its generational suffix, so they differ only in how the feeds spell the
     * team. What they do NOT share is whether their id is addressable: the suffixed
     * spelling comes from Rolling Insights, whose row carries an id from a DIFFERENT
     * numbering. Measured 2026-09-23, the strict/loose tiers hit that row and the run ended
     * with a synthetic id, because the id it offered is somebody else's Sleeper id:
     *
     *     ext=6572  James Cook III (RI)     AND  Aaron Monteiro OT (sleeper 6572)
     *     ext=8735  Ollie Gordon II (RI)    AND  Jairon McVea DB  (sleeper 8735)
     *     ext=6943  Kenneth Walker III (RI) AND  Gabe Davis WR    (sleeper 6943)
     *
     * So a candidate that carries a real Sleeper id wins over one that does not. The
     * ambiguity guard below still has the final say — this only changes WHICH row is
     * offered to it, never whether a colliding id may be assigned.
     */
    const poolMatch = poolCandidates.find((c) => poolRowSleeperId(c)) ?? poolCandidates[0]

    const poolMatchExternalId = poolMatch?.external_source_id ? String(poolMatch.external_source_id).trim() : null
    /*
     * 🛑 FOR NFL, A SLEEPER-SHAPED ID THAT IS NOT A SLEEPER ID IS ANOTHER MAN'S. REFUSE IT.
     *
     * `external_source_id` is `sleeperId ?? externalId`, so when a Rolling Insights or
     * TheSportsDB row wins the match its provider number lands here indistinguishable from a
     * Sleeper one — and the NFL scoring path reads this column AS a Sleeper id. Measured
     * 2026-09-23 on a 1,929-entry board: 443 of the 1,713 numeric ids resolved to a
     * DIFFERENT player when looked up in `SportsPlayer.sleeperId`.
     *
     *     A.J. Brown          assigned 4876 (his RI id)  -> sleeper 4876 is Bradley Northnagel, LS
     *     DK Metcalf          assigned 4843              -> sleeper 4843 is Willie Mays, LB
     *     Marvin Harrison Jr. assigned 8563              -> sleeper 8563 is Jordan Tucker, T
     *
     * A synthetic `name:` id scores zero and says so. A colliding id scores somebody else's
     * week and says nothing, which is the failure this file's own note calls worse than no
     * match at all. ⚠ Scoped to NUMERIC ids: `nfl:def:KC` and the UUID ids other sports use
     * are not in Sleeper's space and are left exactly as they were.
     */
    // ⚠ ANY all-digit id, not only `looksLikeSleeperNumericId` (3+ digits): Sleeper's space
    // starts at 1, and Marquise Goodwin's RI id 19 is Joe Flacco's Sleeper id. See
    // `nflPoolRowIdResolver`.
    const poolExternalId =
      sport === 'NFL' &&
      poolMatchExternalId &&
      /^\d+$/.test(poolMatchExternalId) &&
      !poolRowSleeperId(poolMatch!)
        ? null
        : poolMatchExternalId
    /*
     * ⚠ COUNT PEOPLE, NOT ROWS. `strictIdentityKeyWithTeam` alone counted one man twice
     * whenever two sources spelled his team or position differently — `James Cook RB BUF`
     * and `James Cook RUNNING BACK Buffalo Bills`, both carrying sleeper 8138, read as two
     * identities and disqualified an id that was never in doubt. Rows agreeing on a Sleeper
     * id are one person; a row without one still counts separately, which is what keeps the
     * genuine cross-space collisions above refused.
     */
    const poolExternalIdAmbiguous = Boolean(
      poolExternalId &&
      looksLikeSleeperNumericId(poolExternalId) &&
      new Set(
        poolRows
          .filter((p) => String(p.external_source_id ?? '').trim() === poolExternalId)
          .map((p) => {
            const sleeperId = poolRowSleeperId(p)
            return sleeperId
              ? `sleeper:${sleeperId}`
              : `name:${strictIdentityKeyWithTeam(p.full_name ?? '', p.position ?? '', p.team_abbreviation ?? null)}`
          })
          .filter((v) => v !== 'name:'),
      ).size > 1,
    )
    const poolExternalIdForAssign = poolExternalIdAmbiguous ? null : poolExternalId

    /** Prefer resolved pool external id so SPR stats/images join the same row as SportsPlayer / DB pool. */
    const sprPoolRecordId =
      String(poolExternalIdForAssign ?? row.playerId ?? row.sleeperId ?? row.id ?? '').trim() || null
    const sprLookup = lookupSportsPlayerRecordAugmentDetailed(
      sprRecordMaps,
      sport,
      name,
      position,
      team,
      sprPoolRecordId,
    )
    const storedSeason = storedSeasonStats.get(rollingInsightsIdOfPoolRow(poolMatch) ?? '')
    const ncaabRiId = sport === 'NCAAB' ? rollingInsightsIdOfPoolRow(poolMatch) : null
    const ncaabBox = ncaabRiId ? pickNcaabDraftBox(ncaabBoxes?.byRiId.get(ncaabRiId)) : null
    const ncaabLine = ncaabBox ? buildNcaabDraftSeasonLine(ncaabBox, position, ncaabScorer, ncaabBoxes?.season) : null
    const sprAug = sprLookup.augment
    const sprMeta = sprLookup.meta

    const poolPlayerIdForLog =
      String(row.playerId ?? row.id ?? row.sleeperId ?? '').trim() || null

    if (!sprAug) {
      mismatchCollector.record({
        leagueId,
        sport: String(sport),
        poolPlayerId: poolPlayerIdForLog,
        poolExternalId: sprPoolRecordId,
        sportsPlayerRecordId: null,
        playerName: name,
        position,
        team: team ?? null,
        attemptedMatchType: sprMeta.matchType,
        confidence: sprMeta.confidence,
        reason: 'NO_SPORT_PLAYER_RECORD_MATCH',
        details: {
          lookupReason: sprMeta.reason,
          idLookupAttempted: sprMeta.idLookupAttempted,
          idLookupHit: sprMeta.idLookupHit,
        },
      })
    } else {
      if (sprMeta.strictHitAfterIdMiss) {
        mismatchCollector.record({
          leagueId,
          sport: String(sport),
          poolPlayerId: poolPlayerIdForLog,
          poolExternalId: sprPoolRecordId,
          sportsPlayerRecordId: null,
          playerName: name,
          position,
          team: team ?? null,
          attemptedMatchType: 'strict',
          confidence: sprMeta.confidence,
          reason: 'ID_DRIFT_STRICT_MATCH_USED',
          details: {
            lookupReason: sprMeta.reason,
            poolExternalDidNotMatchSprById: sprMeta.idLookupAttempted && !sprMeta.idLookupHit,
          },
        })
      }
      if (
        sprMeta.confidence < 0.9 &&
        team != null &&
        String(team).trim() !== '' &&
        !isNormalizedFreeAgentTeam(team)
      ) {
        mismatchCollector.record({
          leagueId,
          sport: String(sport),
          poolPlayerId: poolPlayerIdForLog,
          poolExternalId: sprPoolRecordId,
          sportsPlayerRecordId: null,
          playerName: name,
          position,
          team: team ?? null,
          attemptedMatchType: sprMeta.matchType,
          confidence: sprMeta.confidence,
          reason: 'LOW_CONFIDENCE_MATCH',
          details: { lookupReason: sprMeta.reason },
        })
      }
    }

    const promoted = promotedMap.get(`${normalizeDraftPoolNameForDedupe(name)}|${normalizeKeyPart(position)}`)
    const poolAnalyticsKey = `${normalizeDraftPoolNameForDedupe(name)}|${normalizeKeyPart(position)}`
    const analytics = analyticsByKey.get(poolAnalyticsKey)
    const idn = identityByPoolKey.get(poolAnalyticsKey)
    const riSlice = idn ? riSeasonByPlayerId.get(idn.rollingInsightsPlayerId) ?? null : null
    // F.2: Fallback to PlayerSeasonStats if RI identity didn't resolve
    const fallbackRiSlice = !riSlice && sport === 'NFL' ? fallbackSeasonByPoolKey.get(poolAnalyticsKey) ?? null : null
    // Fallback matches are unambiguous name+position matches â treat with same confidence as RI
    const effectiveRiSlice = riSlice ?? fallbackRiSlice
    const effectiveConfidence: 'high' | 'none' = idn ? 'high' : effectiveRiSlice ? 'high' : 'none'
    const resolvedAnalytics =
      sport === 'NFL'
        ? resolveNflDraftPoolAnalytics({
            snapshot: analytics
              ? {
                  fantasyPointsPerGame: analytics.fantasyPointsPerGame,
                  lifetimeValue: analytics.lifetimeValue,
                  updatedAt: analytics.updatedAt,
                }
              : null,
            rollingInsights: effectiveRiSlice,
            identityMatchConfidence: effectiveConfidence,
            currentStatsSeason: nflStatsSeason,
          })
        : null

    // The box AND its games-played come from the same pool-season row. The season slice above
    // may be a different season (it is chosen for a usable PPG), so it must not supply the
    // games divisor for this box.
    const poolSeasonDetail = idn ? riDetailByPlayerId.get(idn.rollingInsightsPlayerId) ?? null : null
    const seasonLineRow = poolSeasonDetail
      ? {
          stats: poolSeasonDetail.stats,
          fantasyPointsPerGame: poolSeasonDetail.fantasyPointsPerGame,
          fantasyPointsSeason: poolSeasonDetail.fantasyPoints,
          gamesPlayed: poolSeasonDetail.gamesPlayed ?? null,
          season: poolSeasonDetail.season ?? null,
          updatedAt: poolSeasonDetail.updatedAt ?? new Date(0),
        }
      : idn ? null : fallbackRiSlice
    const observedNfl = sport === 'NFL' ? nflDraftSeasonLine(
      seasonLineRow,
      seasonLineRow?.stats,
      position, Number(nflPoolStatSeason ?? nflStatsSeason), nflStatScorer,
    ) : null
    const nflDraftProjectionSplits =
      observedNfl?.splits ?? (sport === 'NFL'
        ? (buildNflDraftProjectionSplits({
            position,
            statsJson: idn ? riDetailByPlayerId.get(idn.rollingInsightsPlayerId)?.stats ?? null : null,
            snapshotExpectedPoints: analytics?.expectedFantasyPoints ?? null,
            riSeasonFantasyPoints: idn
              ? (riDetailByPlayerId.get(idn.rollingInsightsPlayerId)?.fantasyPoints ??
                  riSlice?.fantasyPointsSeason ??
                  null)
              : null,
            projectedPointsPerGame:
              resolvedAnalytics?.fantasyPointsPerGame ?? analytics?.fantasyPointsPerGame ?? null,
          }) ?? emptyNflDraftProjectionSplits())
        : null)

    /** E.1.5: real headshot lookup from the backfilled SportsPlayer cache, keyed by
     * (normalizedName | normalizedPosition). Wins over synth/data-URI/team-logo URLs that the
     * upstream pool produced â but only when classifyAvatarSource flags the upstream as bogus.
     * If there's no cache hit, leave the upstream URL alone so the runtime PlayerAvatar's
     * classifier still rejects it and falls back to the silhouette. */
    let backfilledHeadshot: string | null = null
    if (!inJrAliasConflict) {
      /** Phase 2 â image confidence ladder
       *  1. Loose team key  (name + position + team)  â highest confidence when team is known.
       *  2. Name + position match                     â fills gaps when team differs between sources.
       *  3. Name-only match (no team on pool row)     â last resort; skipped when team is present
       *     to avoid mis-assigning a same-name player on a different roster (e.g., two Tyler Johnsons).
       */
      const lookupName = normalizeDraftPoolNameForDedupe(name)
      const lookupTeam = team && !isFreeAgentTeam(team)
      const looseTeamKey = loosePlayerTeamKey(name, position, team)
      const teamMatch = lookupTeam ? sportsPlayerImageByLooseTeamKey.get(looseTeamKey) : null
      const namePosMatch = sportsPlayerImageByNameKey.get(`${lookupName}|${normalizeKeyPart(position)}`) ?? null
      const nameOnlyMatch = !lookupTeam ? sportsPlayerImageByNameKey.get(`${lookupName}|`) : null
      backfilledHeadshot =
        teamMatch ??
        namePosMatch ??
        nameOnlyMatch ??
        (sport !== 'NFL' && poolNameCounts.get(lookupName) === 1
          ? uniqueNamePhoto(nonNflImagesByName.get(lookupName))
          : null) ??
        null
    }

    /** D.5 â AI ADP overlay from AllFantasyAdpSnapshot. The board is keyed by
     * `buildPlayerKey` (loadAdpBoard re-keys stored rows), so the lookup must be too. It used
     * `canonicalName`, which KEEPS suffixes and so cannot meet a suffix-insensitive key - and it
     * already missed every dotted stored key (`marvin harrison jr.|wr` vs `marvin harrison jr|wr`). */
    // College basketball takes no photo from the name ladder above: ESPN's, tied to this player, or none.
    const ncaabHeadshot = sport === 'NCAAB'
      ? resolveNcaabDraftHeadshot({
          byEspnId: ncaabRiId ? ncaabEspnHeadshots?.get(ncaabRiId) : null,
          own: [(row as RawRow).imageUrl, (poolMatch as { image_url?: string | null } | undefined)?.image_url],
          sameSchool: team && !isFreeAgentTeam(team) ? sportsPlayerImageByLooseTeamKey.get(loosePlayerTeamKey(name, position, team)) : null,
        })
      : null
    const aiAdpHit = aiAdpByPlayerKey.get(buildPlayerKey(name ?? '', position ?? ''))
    const averagedAdpHit =
      averagedAdpStrict.get(adpLookupKey(name ?? '', position ?? '', team ?? null)) ??
      averagedAdpLoose.get(adpLookupKeyLoose(name ?? '', position ?? '')) ??
      observedAdpForPlayer(observedAdpByRiId, rollingInsightsIdOfPoolRow(poolMatch), name ?? '') ??
      null
    const resolvedAdp =
      resolvePreferredAdp(row.adp ?? null, averagedAdpHit) ??
      (sprAug?.adp != null && Number.isFinite(Number(sprAug.adp)) && Number(sprAug.adp) > 0
        ? Number(sprAug.adp)
        : null)

    const sprSupplementFppg =
      sprAug?.fantasyPointsPerGame != null &&
      Number.isFinite(Number(sprAug.fantasyPointsPerGame)) &&
      Number(sprAug.fantasyPointsPerGame) > 0 &&
      (sport !== 'NFL' ||
        ((analytics?.fantasyPointsPerGame == null || !Number.isFinite(Number(analytics.fantasyPointsPerGame))) &&
          (resolvedAnalytics?.fantasyPointsPerGame == null ||
            !Number.isFinite(Number(resolvedAnalytics.fantasyPointsPerGame)))))
        ? Number(sprAug.fantasyPointsPerGame)
        : null

    const backfilledSleeperId = !inJrAliasConflict
        ? (() => {
            /** Phase 2 â sleeperId confidence ladder
             *  Same 3-tier structure as the image ladder above.
             */
            const lookupName = normalizeDraftPoolNameForDedupe(name)
            const lookupTeam = team && !isFreeAgentTeam(team)
            const looseTeamKey = loosePlayerTeamKey(name, position, team)
            const teamMatch = lookupTeam ? sportsPlayerSleeperIdByLooseTeamKey.get(looseTeamKey) : null
            const namePosMatch = sportsPlayerSleeperIdByNameKey.get(`${lookupName}|${normalizeKeyPart(position)}`) ?? null
            const nameOnlyMatch = !lookupTeam ? sportsPlayerSleeperIdByNameKey.get(`${lookupName}|`) : null
            return teamMatch ?? namePosMatch ?? nameOnlyMatch ?? null
          })()
        : null

    const sprHeadshotUrl =
      sprAug?.headshotUrl && classifyAvatarSource(sprAug.headshotUrl) === 'headshot'
        ? sprAug.headshotUrl
        : null

    const injuryIdCandidates = [
      sourcePlayerId,
      sourceSleeperId,
      row.playerId ? String(row.playerId).trim() : null,
      row.sleeperId ? String(row.sleeperId).trim() : null,
      row.id ? String(row.id).trim() : null,
      poolExternalIdForAssign,
      poolMatch?.player_id ? String(poolMatch.player_id).trim() : null,
    ]
      .filter((v): v is string => Boolean(v && String(v).trim()))
      .map((v) => v.trim())

    let dbInjuryHit: InjuryLookupRow | null = null
    for (const idCandidate of injuryIdCandidates) {
      const idHit = injuryByPlayerId.get(idCandidate)
      if (idHit) {
        dbInjuryHit = idHit
        break
      }
    }
    if (!dbInjuryHit) {
      const teamCandidate =
        row.team ?? row.teamAbbr ?? poolMatch?.team_abbreviation ?? null
      const byNameTeam = injuryByNameTeam.get(injuryNameTeamKey(name, foldInjuryTeam(teamCandidate, sport)))
      dbInjuryHit = byNameTeam ?? null
    }
    if (!dbInjuryHit) {
      // Name-only is the last resort and is REFUSED when that name is shared by
      // more than one athlete. A missing injury badge is a gap; the wrong
      // player's injury badge on a draft board is a false statement.
      //
      // 🛑 AND REFUSED WHEN THE ROW NAMES ANOTHER CLUB (2026-10-11). The collision set only fills
      // when BOTH namesakes have a row, so with only the Browns' LB Justin Jefferson on the report
      // the Vikings WR's board badge read the LB's status.
      const nameKey = injuryNameKey(name)
      const hit = nameKey && !injuryNameCollisions.has(nameKey) ? injuryByName.get(nameKey) ?? null : null
      const theirs = foldInjuryTeam(hit?.team, sport)
      const ours = foldInjuryTeam(row.team ?? row.teamAbbr ?? poolMatch?.team_abbreviation ?? null, sport)
      dbInjuryHit = hit && (!theirs || !ours || theirs === ours) ? hit : null
    }

    const resolvedRawInjuryStatus =
      dbInjuryHit?.status ?? row.injuryStatus ?? row.status ?? poolMatch?.injury_status ?? null
    const resolvedRawGameStatus =
      dbInjuryHit?.gameStatus ?? row.status ?? poolMatch?.status ?? null
    const normalizedInjuryStatus = normalizeDraftPoolInjuryStatus(
      resolvedRawInjuryStatus,
      resolvedRawGameStatus,
    )

    /**
     * 🛑 AN ID THE POOL SAYS BELONGS TO SOMEBODY ELSE IS NOT A FALLBACK, IT IS A WRONG
     * ANSWER — SKIP IT AND TRY THE NEXT CANDIDATE.
     *
     * The ranking sources hand us a `playerId` already, and for a Rolling Insights row that
     * id is from RI's numbering. It is Sleeper-SHAPED, so nothing downstream questions it,
     * and the NFL scoring path looks it up as a Sleeper id. Measured 2026-09-23 on a
     * 1,929-entry board: 443 of 1,713 numeric ids resolved to a DIFFERENT man —
     * A.J. Brown carried 4876 (sleeper 4876 is Bradley Northnagel, a long snapper),
     * DK Metcalf 4843 (Willie Mays, LB), Marvin Harrison Jr. 8563 (Jordan Tucker, T).
     *
     * ⚠ AND THE TEST IS POSITIVE, NOT NEGATIVE — "not provably somebody else's" was tried
     * first and left 168 wrong ids, because the pool cannot attribute an id whose owner is
     * outside it: `4822` reached the board as Deebo Samuel purely because Malik Foreman,
     * who holds sleeper 4822, is not a fantasy-relevant player and so is absent from the
     * 16,000 rows. Requiring the pool to CONFIRM an id is what closes that, and it costs
     * nothing real — an id the pool cannot vouch for is an id the scoring path could not
     * have used either.
     *
     * Scoped to NFL and to NUMERIC ids: `nfl:def:KC` and the UUIDs every other sport uses
     * are not in Sleeper's space, are never checked, and pass through untouched.
     */
    const firstUsableId = (candidates: unknown[]): string | null =>
      candidates
        .map((c) => (c == null ? null : String(c).trim() || null))
        .find(
          (c): c is string =>
            Boolean(c) &&
            providerIdIsUsableForPlayer({
              id: c as string,
              playerName: name,
              sport,
              baseNameBySleeperId: nflBaseNameBySleeperId,
            }),
        ) ?? null

    const base = poolMatch
      ? {
          ...row,
          team: row.team ?? row.teamAbbr ?? poolMatch.team_abbreviation ?? null,
          teamAbbr: row.teamAbbr ?? row.team ?? poolMatch.team_abbreviation ?? null,
          playerId: firstUsableId([row.playerId, row.sleeperId, row.id, poolExternalIdForAssign]),
          sleeperId: firstUsableId([
            row.sleeperId,
            looksLikeSleeperNumericId(poolExternalIdForAssign) ? poolExternalIdForAssign : null,
            backfilledSleeperId,
          ]),
          // ⚠ `id` HAS TO BE FILTERED TOO, OR THE REFUSAL ABOVE IS DECORATION.
          // `normalizeDraftPlayer` reads `playerId ?? sleeperId ?? id`, so clearing the first
          // two just hands the board the third — which is the same unvouched number.
          id: firstUsableId([row.id]),
          injuryStatus: normalizedInjuryStatus,
          status: dbInjuryHit?.gameStatus ?? row.status ?? poolMatch.status ?? null,
          secondaryPositions: Array.isArray(poolMatch.secondary_positions) ? poolMatch.secondary_positions : undefined,
          age: (row as RawRow).age ?? (poolMatch as { age?: number | null }).age ?? null,
          adp: resolvedAdp,
          imageUrl:
            sport === 'NCAAB' ? ncaabHeadshot : backfilledHeadshot ??
            sprHeadshotUrl ??
            toImageUrl((row as RawRow).imageUrl) ??
            toImageUrl((poolMatch as { image_url?: string | null }).image_url) ??
            null,
          sourcePlayerId,
          sourceSleeperId,
        }
      : {
          ...row,
          // Same refusal with no pool match to fall back on: a provably wrong id is worse
          // than none, and none becomes a `name:` id that scores zero visibly.
          playerId: firstUsableId([row.playerId]),
          sleeperId: firstUsableId([
            row.sleeperId,
            looksLikeSleeperNumericId(String(row.playerId ?? '')) ? String(row.playerId) : null,
            backfilledSleeperId,
          ]),
          id: firstUsableId([row.id]),
          injuryStatus: normalizedInjuryStatus,
          status: dbInjuryHit?.gameStatus ?? row.status ?? null,
          adp: resolvedAdp,
          imageUrl: sport === 'NCAAB' ? ncaabHeadshot : backfilledHeadshot ?? sprHeadshotUrl ?? toImageUrl((row as RawRow).imageUrl) ?? null,
          sourcePlayerId,
          sourceSleeperId,
        }
    const selectedDraftId = String(base.playerId ?? base.sleeperId ?? base.id ?? '').trim()
    return {
      ...base,
      draftIdProvenance: resolveDraftIdProvenance(sport, selectedDraftId, poolMatch),
      byeWeek:
        (row as RawRow).byeWeek ??
        (row as RawRow).bye ??
        (sport === 'NCAAF' || (row as RawRow).isDevy === true || (row as RawRow).poolType === 'college'
          ? collegeByes
            ? collegeByeWeekFor(collegeByes, (row as RawRow).school ?? team)
            : null
          : sport === 'NFL'
            ? byeWeekForTeam(nflByeWeeks, team)
            : null),
      graduatedToNFL: row.graduatedToNFL ?? (promoted ? true : undefined),
      school: row.school ?? promoted?.school ?? null,
      college: row.college ?? promoted?.school ?? null,
      depthNote: (() => {
        if (!usageDepth) return null
        const isCollegeRow = sport === 'NCAAF' || (row as RawRow).isDevy === true || (row as RawRow).poolType === 'college'
        if (!isCollegeRow) return null
        const found = usageForSchool(usageDepth, (row as RawRow).school ?? team)
        return found ? usageDepthNote({ position, name, schoolLabel: found.label, usage: found.usage }) : null
      })(),
      fantasyPointsPerGame:
        observedNfl?.fantasyPointsPerGame ??
        resolvedAnalytics?.fantasyPointsPerGame ??
        analytics?.fantasyPointsPerGame ??
        sprSupplementFppg ??
        (row as RawRow).fantasyPointsPerGame ??
        undefined,
      nbaDraftStats: sport === 'NBA' ? (storedSeason?.nbaDraftStats ?? sprAug?.nbaDraftStats ?? null) : (ncaabLine?.nbaDraftStats ?? null),
      statSeason: observedNfl?.season ?? storedSeason?.statSeason ?? ncaabLine?.statSeason ?? null,
      statSeasonIsPrevious: !observedNfl?.season && (storedSeason?.statSeasonIsPrevious === true || ncaabLine?.statSeasonIsPrevious === true),
      seasonStatLine: sport === 'MLB' || sport === 'NHL' ? (storedSeason?.seasonStatLine ?? sprAug?.seasonStatLine ?? null) : null,
      afProjectionPerGame: sport === 'NCAAB'
        ? (ncaabLine?.projectedPointsPerGame ?? null)
        : sport === 'NCAAF'
          ? (afProjectionsByCfbdId?.get(cfbdIdOfPoolRow(poolMatch) ?? '')?.afProjection ?? null)
          : (afProjectionsByRiId?.get(rollingInsightsIdOfPoolRow(poolMatch) ?? '')?.afProjection ?? null),
      lifetimeValue:
        resolvedAnalytics?.lifetimeValue ??
        analytics?.lifetimeValue ??
        (row as RawRow).lifetimeValue ??
        undefined,
      rollingInsightsSupplemental: resolvedAnalytics?.rollingInsightsSupplemental ?? undefined,
      ...(sport === 'NFL' && nflDraftProjectionSplits ? { nflDraftProjectionSplits } : {}),
      /** D.5 â AI ADP comes from AllFantasyAdpSnapshot ONLY. Empty when no snapshot
       * exists for this context â the table renders em-dashes (no external ADP fallback). */
      ...(aiAdpHit
        ? {
            aiAdp: aiAdpHit.adp,
            aiAdpSampleSize: aiAdpHit.sampleSize,
            aiAdpLowSample: aiAdpHit.lowSample,
            aiAdpSevenDayTrend: aiAdpHit.sevenDayTrend,
            aiAdpThirtyDayTrend: aiAdpHit.thirtyDayTrend,
            aiAdpStandardDeviation: aiAdpHit.standardDeviation,
            aiAdpSource: aiAdpHit.source,
            aiAdpTeamCounts: aiAdpHit.contributingTeamCounts,
          }
        : { aiAdp: null }),
      /**
       * AF ADP — market + imported real-league drafts + AllFantasy drafts, each AF-drafted input
       * shrunk by its own sample size (lib/adp/afAdp.ts). Additive: `adp` (market) and `aiAdp`
       * keep their meaning, so no existing column changes underneath a reader.
       */
      ...(() => {
        const af = computeAfAdp({
          marketAdp: resolvedAdp,
          split: afAdpCorpora.get(buildPlayerKey(name ?? '', position ?? '')),
        })
        return af
          ? {
              afAdp: af.afAdp,
              afAdpContributions: af.contributions,
              afAdpImportedSampleSize: af.importedSampleSize,
              afAdpOwnSampleSize: af.afSampleSize,
            }
          : { afAdp: null }
      })(),
      /** D.7 â attach Sleeper years_exp for NFL rows. Devy rows that have not
       * been promoted to the NFL retain `isRookie=true` regardless of yearsExp
       * (their Sleeper match is typically absent). Promoted rows fall through
       * to the Sleeper lookup so a former devy player who has played a season
       * is correctly excluded from "Rookies Only" in redraft. */
      ...(sport === 'NFL'
        ? (() => {
            // Preserve explicit source value first; only backfill when missing.
            const explicitYearsExp =
              row.yearsExp != null && Number.isFinite(Number(row.yearsExp))
                ? Number(row.yearsExp)
                : null
            if (explicitYearsExp != null) {
              return { yearsExp: explicitYearsExp, rookieYearsExpSource: 'explicit_imported' as const }
            }

            const sleeperIdCandidate =
              sourceSleeperId ??
              (looksLikeSleeperNumericId(String(base.sleeperId ?? base.playerId ?? ''))
                ? String(base.sleeperId ?? base.playerId)
                : null)

            const ye = nflRookieLookup
              ? lookupYearsExp(nflRookieLookup, name, position, sleeperIdCandidate)
              : null
            if (ye != null) {
              return {
                yearsExp: ye,
                rookieYearsExpSource:
                  nflRookieFetchSource === 'sportsdatacache_compact'
                    ? ('sleeper_db_cache' as const)
                    : ('sleeper_live' as const),
              }
            }

            // Conservative fallback: if existing DB-backed analytics prove prior
            // NFL game participation/value, mark as veteran experience=1+.
            // Never infer rookie from this path.
            if (
              !row.isDevy &&
              hasVeteranEvidenceFromAnalytics({
                analytics,
                riSlice,
                resolvedSupplemental: resolvedAnalytics?.rollingInsightsSupplemental,
              })
            ) {
              return { yearsExp: 1, rookieYearsExpSource: 'analytics_veteran_inferred' as const }
            }

            return {}
          })()
        : (() => {
            // Phase 3.2 (main): a known `SportsPlayer.yearsExp` wins, as on the NFL path.
            const fromExp = resolveNonNflRookieFields({
              rowYearsExp: row.yearsExp,
              poolExperience: (poolMatch as { experience?: number | null } | undefined)?.experience,
              // With season-stats verdicts the zero-games hint is replaced by the verdict below.
              rookieHint: seasonStatsRookieVerdicts ? false : sprAug?.rookieHint,
            })
            if (!seasonStatsRookieVerdicts) return fromExp
            if (fromExp.yearsExp != null) {
              // Every pro row of a verdict pool carries one, so the board can tell "unknown" from
              // "veteran"; a known experience settles it.
              const verdict: RookieVerdict = fromExp.yearsExp === 0 ? 'rookie' : 'not_rookie'
              return { ...fromExp, rookieVerdict: verdict }
            }
            // Experience unknown: the verdict from our stored season stats replaces the
            // `gamesPlayed === 0` hint for these sports.
            const verdict = seasonStatsRookieVerdicts.get(rollingInsightsIdOfPoolRow(poolMatch) ?? '') ?? 'unknown'
            return verdict === 'rookie' ? { isRookie: true, rookieVerdict: verdict } : { rookieVerdict: verdict }
          })()),
      ...(row.isDevy && !row.graduatedToNFL ? { isRookie: true } : {}),
    } as unknown as RawRow
  })
  perfEnrichRows()

  /**
   * One batched write for every mismatch seen above. Previously this path issued one un-awaited
   * `create()` per player from inside the map â a single league produced 512,840 inserts in a day.
   * `flush()` never throws (diagnostics must not fail a draft resolve) and logs its own failures,
   * so the result is intentionally unused here.
   */
  const perfMismatchFlush = perfStart('11c. player identity mismatch rollup')
  await mismatchCollector.flush()
  perfMismatchFlush()

  resolveConflictingExternalIds(enrichedList as DraftPoolRawRow[], (row, id) =>
    providerIdIsUsableForPlayer({
      id,
      playerName: row.name ?? row.playerName ?? row.full_name ?? '',
      sport,
      baseNameBySleeperId: nflBaseNameBySleeperId,
    }),
  )

  // Jr/non-Jr disambiguation guard: if both variants share the same team/pos and
  // currently point at the exact same non-Sleeper image URL, clear imageUrl so
  // normalize layer falls back to per-id Sleeper/template assets.
  const aliasBuckets = new Map<string, DraftPoolRawRow[]>()
  for (const row of enrichedList as DraftPoolRawRow[]) {
    const key = jrAliasBaseKey(row.name ?? row.playerName ?? row.full_name ?? '', row.position ?? row.pos ?? '', row.team ?? row.teamAbbr ?? null)
    const list = aliasBuckets.get(key) ?? []
    list.push(row)
    aliasBuckets.set(key, list)
  }
  for (const [key, group] of aliasBuckets.entries()) {
    if (!jrAliasConflictKeys.has(key) || group.length < 2) continue
    const jrRows = group.filter((r) => hasJrSuffix(r.name ?? r.playerName ?? r.full_name ?? ''))
    const baseRows = group.filter((r) => !hasJrSuffix(r.name ?? r.playerName ?? r.full_name ?? ''))
    for (const jrRow of jrRows) {
      for (const baseRow of baseRows) {
        const jrImg = String(jrRow.imageUrl ?? '').trim()
        const baseImg = String(baseRow.imageUrl ?? '').trim()
        const jrPid = String(jrRow.playerId ?? '').trim()
        const basePid = String(baseRow.playerId ?? '').trim()
        if (!jrImg || !baseImg || jrImg !== baseImg) continue
        if (jrPid && basePid && jrPid === basePid) continue
        if (/sleepercdn\.com\/content\/nfl\/players\/thumb\//i.test(jrImg)) continue
        jrRow.imageUrl = null
        baseRow.imageUrl = null
      }
    }
  }

  const perfNormalizeRows = perfStart('13. deduplicate + normalize player assets')
  const dedupedEnrichedList = dedupeEnrichedRawRows(enrichedList as DraftPoolRawRow[], sport)
  let entries: NormalizedDraftEntry[] = await cooperativeMap(dedupedEnrichedList, (row) => ({ ...normalizePlayer(row, sport), draftIdProvenance: row.draftIdProvenance }))
  perfNormalizeRows()
  if (nbaSurvivorRoster) {
    const activeRoster = nbaSurvivorRoster
    entries = entries.filter((entry) =>
      nbaSurvivorPlayerIdMatches(activeRoster, entry.name, entry.display?.playerId ?? entry.playerId),
    )
    const requiredPlayers = (draftSession?.teamCount ?? league?.leagueSize ?? 20) * (draftSession?.rounds ?? 12)
    if (entries.length < requiredPlayers) {
      throw new Error('The verified NBA draft pool has fewer players than the scheduled picks. Refresh player data before drafting.')
    }
  }
  // Stored crests over the static registry's guesses (see draftPoolTeamLogos.ts). A college prospect
  // in a devy or C2C league is also looked up under the league's COLLEGE sport: his school is not an
  // NBA or NFL club, so the draft sport's lookup alone left every prospect without a crest.
  entries = applyStoredTeamLogos(
    entries,
    await loadDraftPoolTeamLogoResolver(sport),
    devyCollegeSport && entries.some(isCollegeDraftEntry) ? await loadCollegeSchoolLogoResolver(devyCollegeSport) : null,
  )
  // Soccer shows the club, not Rolling Insights' numeric club id ("17" → Tottenham Hotspur). Display only.
  if (sport === 'SOCCER') entries = applySoccerClubNames(entries, await loadSoccerClubNames().catch(() => new Map()))
  entries = filterExcludedDraftEntries(
    entries,
    options.excludeDraftedNames,
    options.excludeDraftedPlayerIds,
  )

  if (annualCombined) {
    const rights = await prisma.devyRights.findMany({
      where: { leagueId },
      select: { devyPlayerId: true, promotedProPlayerId: true },
    })
    const reserved = new Set(rights.flatMap(right => [right.devyPlayerId, right.promotedProPlayerId]))
    entries = entries.filter(entry => entry.playerId && !reserved.has(entry.playerId))
  }
  let rookieFilterState: RookieFilterState = 'not_requested'
  let provenNonRookies: ProvenNonRookie[] = []
  let strictRookieBoard = false
  if (isFollowUpDraftMode(draftSession?.draftModeLabel)) {
    // The league's CURRENT rosters only: last season's rows are never marked dropped, so reading
    // every season would hide a player a team has since released.
    const latestSeason = await prisma.redraftSeason
      .findFirst({ where: { leagueId }, orderBy: { createdAt: 'desc' }, select: { id: true } })
      .catch(() => null)
    const rostered = latestSeason
      ? await prisma.redraftRosterPlayer
          .findMany({
            where: { droppedAt: null, roster: { leagueId, seasonId: latestSeason.id } },
            select: { playerId: true, playerName: true },
          })
          .catch(() => [] as Array<{ playerId: string; playerName: string }>)
      : []
    // NBA devy: a rookie a team already holds the college rights to is not on a roster yet, and is not up for grabs.
    // Asked only of a format with devy spots, the same rule waivers use (lib/waiver-wire/transaction-eligibility.ts).
    const canHoldRights = sport === 'NBA' && formatCountsTaxiAndDevy([league?.leagueVariant, league?.leagueType], league?.isDynasty)
    const heldRookies = canHoldRights ? [...(await heldNbaRookies(prisma, leagueId)).keys()] : []
    // A rostered prospect (`fantrax:` / `apifootball:`) since linked to a pro is that pro: keep his pro self off this board
    // too, by id, because his stored name can differ from the pool's ("JP" vs "Jean-Pierre"). A failed read adds nothing.
    const linkedPros = await linkedProIdsForRosteredProspects(prisma as never, sport, rostered.map((r) => r.playerId)).catch(() => new Set<string>())
    const filtered = applyDraftModePoolFiltersWithState(
      entries,
      draftSession,
      [...rostered, ...heldRookies.map((playerId) => ({ playerId, playerName: null })), ...[...linkedPros].map((playerId) => ({ playerId, playerName: null }))],
      sport,
    )
    entries = filtered.entries
    rookieFilterState = filtered.rookieFilterState
    provenNonRookies = filtered.provenNonRookies
    strictRookieBoard = filtered.strictRookieBoard === true
  } else {
    const filtered = applyDraftModePoolFiltersWithState(entries, draftSession, [], sport)
    entries = filtered.entries
    rookieFilterState = filtered.rookieFilterState
    provenNonRookies = filtered.provenNonRookies
    strictRookieBoard = filtered.strictRookieBoard === true
  }

  if (sport === 'NFL' && !annualCombined &&
      (draftSession?.playerPool === 'rookies_only' || draftSession?.draftModeLabel === 'rookie')) {
    const available = await availableNflRookies(leagueId, Number(league?.season), league?.settings)
    entries = entries.filter(e => e.draftIdProvenance?.namespace === 'sleeper' &&
      e.rookieVerdict !== 'not_rookie' && !(Number(e.yearsExp) > 0) &&
      isClassMember(available, e.playerId, e.name))
    for (const player of testNflClass(league?.settings, leagueId)) {
      if (!isClassMember(available, player.id, player.name)) continue
      entries.push(normalizePlayer({
        playerId: player.id, name: player.name, position: player.position, team: player.team,
        yearsExp: player.yearsExp, draftYear: player.year, isRookie: true, rookieVerdict: 'rookie',
      }, sport))
    }
    strictRookieBoard = true
    rookieFilterState = 'applied'
  }

  // Phase 2: filter out teamless (free-agent/released) players from the live pool.
  // DEF/DST units are exempt â they legitimately may not carry a team abbreviation.
  entries = entries.filter((e) => {
    const pos = canonicalPosition(e.position ?? '')
    if (pos === 'DEF' || pos === 'DST') return true
    // An unsigned NHL / MLB prospect has no club by definition; the board labels him "Unsigned".
    if (isTeamlessExemptProspect(e)) return true
    const team = e.team ?? null
    return team !== null && String(team).trim() !== '' && String(team).trim().toUpperCase() !== 'FA'
  })

  const perfProjectionFallbacks = perfStart('14. stored position projection fallbacks')
  const { entries: entriesWithProjectionFallbacks, diagnostics: projectionDiagnostics } =
    await applyPositionAwareProjectionFallbacks({
      sport,
      entries,
      leagueSeason: league?.season,
      leagueSettings: league?.settings,
    })
  entries = sgCurrentNfl ? enforceCurrentSGNflEntries(entriesWithProjectionFallbacks, sgCurrentNfl) : entriesWithProjectionFallbacks
  perfProjectionFallbacks()

  // NFL team defenses: SACK / INT / TD / PA/G from stored defender rows and scores
  // (nflTeamDefenseSeason.ts), for the same season every other NFL column shows. A failed read
  // leaves the DEF columns as dashes rather than failing the pool.
  if (sport === 'NFL' && nflPoolStatSeason) {
    const defenseByTeam = await loadNflTeamDefenseSeason(nflPoolStatSeason, nflStatScorer).catch((error) => {
      console.warn('[draft-pool] team defense stats unavailable', { leagueId, error: String(error) })
      return new Map() as TeamDefenseByTeam
    })
    entries = attachTeamDefenseStats(entries, defenseByTeam)
  }

  // Deterministic ranking: ADP-first when present, then AI ADP, then lexical tie-breakers.
  // This avoids visually jumbled boards when merged sources contribute mixed/null ADP values.
  entries = entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => compareDraftEntriesByStableRank(a.entry, b.entry, a.index, b.index))
    .map((item) => item.entry)

  if (sport === 'NFL') {
    console.info('[draft-pool projections] diagnostics', {
      leagueId,
      realProjectionCount: projectionDiagnostics.realProjectionCount,
      fallbackProjectionCount: projectionDiagnostics.fallbackProjectionCount,
      fallbackBySource: projectionDiagnostics.fallbackBySource,
      stillMissingProjectionCount: projectionDiagnostics.stillMissingProjectionCount,
    })
  }

  perfTotal()
  console.info('[draft-perf] pool cold build done', {
    leagueId,
    sport,
    entryCount: entries.length,
    totalMs: Date.now() - _coldBuildStartMs,
  })

  return {
    entries,
    sport,
    count: entries.length,
    rosterConfigurationIncomplete: false,
    projectionDiagnostics,
    poolType: strictPoolSeparation ? poolType ?? undefined : undefined,
    /*
     * ⚠ EMITTED WHENEVER A CONFIG EXISTS — not only when it is enabled.
     *
     * These used to be `enabled ? {...} : undefined`, which discarded a stored config
     * the moment someone switched the feature off. `draftSession.devyConfig` still held
     * `{ enabled: false, devyRounds: [...] }` in the database; the API simply refused to
     * report it. The commissioner control center renders its enable toggle only when it
     * receives this object (CommissionerControlCenterModal.tsx:171), so turning devy or
     * C2C off removed the only control that could turn it back on.
     *
     * `devyEnabled` / `c2cEnabled` are unchanged and still drive pool merging above —
     * only the REPORTED shape changes, so behaviour for enabled leagues is identical.
     * C2C also emits when `isC2C` is set by league type, which is where c2cEnabled can
     * come from without a stored config row.
     */
    devyConfig: rawDevyConfig
      ? { enabled: devyEnabled, devyRounds: rawDevyConfig.devyRounds ?? [] }
      : undefined,
    c2cConfig:
      rawC2cConfig || isC2C
        ? { enabled: c2cEnabled, collegeRounds: rawC2cConfig?.collegeRounds ?? [] }
        : undefined,
    isIdp: effectiveLeagueTemplate.idpEnabled || undefined,
    rookieFilterState,
    ...(provenNonRookies.length > 0 ? { provenNonRookies } : {}),
    ...(strictRookieBoard ? { strictRookieBoard } : {}),
  }
}
