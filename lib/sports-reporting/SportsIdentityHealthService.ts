import "server-only"

import { prisma } from "@/lib/prisma"
import { normalizePlayerName } from "@/lib/player-assets/resolvePlayerHeadshot"

export type SportsIdentityHealthStatus = "ready" | "partial" | "missing"

export type SportsIdentityHealthRow = {
  id: string
  sport: string
  label: string
  playerCount: number
  teamCount: number
  canonicalIdentityCount: number
  playersMissingProviderIds: number
  playersMissingTeam: number
  playersMissingPosition: number
  playersMissingStatus: number
  duplicatePlayerNameGroups: number
  duplicateTeamIdentityGroups: number
  duplicateProviderMappingGroups: number
  unmappedProviderPlayers: number
  unmappedProviderTeams: number
  inactiveOrUnknownPlayers: number
  activeStatusTeamMismatches: number
  teamMappingMismatches: number
  status: SportsIdentityHealthStatus
  topProblems: string[]
}

export type SportsImageHealthRow = {
  id: string
  sport: string
  label: string
  playersMissingHeadshots: number
  /** Denominator for playersMissingHeadshots: people when measured per person, else rows. */
  playersAudited: number
  teamsMissingLogos: number
  duplicateHeadshotGroups: number
  duplicateLogoGroups: number
  invalidHeadshotUrlPatterns: number
  invalidLogoUrlPatterns: number
  status: SportsIdentityHealthStatus
  topProblems: string[]
}

export type SportsDataQualityProblem = {
  id: string
  sport: string
  label: string
  severity: "high" | "medium" | "low"
  category: "identity" | "image" | "provider"
  message: string
  count: number
  recommendation: string
}

export type SportsProviderMappingHealthRow = {
  id: string
  sport: string
  label: string
  provider: string
  providerPlayerRows: number
  mappedPlayerIds: number
  unmappedProviderPlayers: number
  providerTeamRows: number
  mappedTeamRows: number
  unmappedProviderTeams: number
  /**
   * False when there is no team reference to compare against (team_assets is empty for the
   * sport). The team columns are then NOT a measurement, and must render as such rather than
   * as "every team unmapped".
   */
  teamMappingMeasured: boolean
  duplicatePlayerMappingGroups: number
  duplicateTeamMappingGroups: number
  /**
   * `not_applicable`: this provider holds nothing for this sport and never has (no player rows,
   * no team rows, no mapped ids) — e.g. CFBD×NFL, Sleeper×MLB. That is coverage, not a defect.
   */
  status: SportsIdentityHealthStatus | "not_applicable"
}

export type SportsIdentityHealthSnapshot = {
  generatedAt: string
  summary: {
    sportsAudited: number
    totalPlayers: number
    totalTeams: number
    identityProblems: number
    imageProblems: number
    providerMappingProblems: number
    readySports: number
    partialSports: number
    missingSports: number
  }
  rows: SportsIdentityHealthRow[]
  imageRows: SportsImageHealthRow[]
  providerRows: SportsProviderMappingHealthRow[]
  topProblems: SportsDataQualityProblem[]
}

export type SportsProviderMappingAggregate = {
  provider: string
  providerPlayerRows?: number | null
  mappedPlayerIds?: number | null
  unmappedProviderPlayers?: number | null
  providerTeamRows?: number | null
  mappedTeamRows?: number | null
  unmappedProviderTeams?: number | null
  /** See SportsProviderMappingHealthRow.teamMappingMeasured. Absent means measured. */
  teamMappingMeasured?: boolean
  duplicatePlayerMappingGroups?: number | null
  duplicateTeamMappingGroups?: number | null
}

export type SportsIdentityHealthAggregate = {
  id: string
  sport: string
  label: string
  playerCount?: number | null
  sportsPlayerRecordCount?: number | null
  teamCount?: number | null
  teamAssetCount?: number | null
  canonicalIdentityCount?: number | null
  playersMissingProviderIds?: number | null
  playersMissingTeam?: number | null
  playerRecordsMissingTeam?: number | null
  playersMissingPosition?: number | null
  playerRecordsMissingPosition?: number | null
  playersMissingStatus?: number | null
  duplicatePlayerNameGroups?: number | null
  duplicateTeamIdentityGroups?: number | null
  duplicateProviderMappingGroups?: number | null
  unmappedProviderPlayers?: number | null
  unmappedProviderTeams?: number | null
  inactiveOrUnknownPlayers?: number | null
  activeStatusTeamMismatches?: number | null
  teamMappingMismatches?: number | null
  playersMissingHeadshots?: number | null
  playerRecordsMissingHeadshots?: number | null
  /**
   * PEOPLE with no photo source anywhere, grouped by normalized name across every provider row
   * and sports_players. When present it replaces the two per-row counts above, which counted a
   * Rolling Insights row as "missing" even when TheSportsDB or Sleeper held that player's photo.
   */
  peopleMissingHeadshots?: number | null
  /** People audited for the headshot count — its denominator. */
  peopleCount?: number | null
  teamsMissingLogos?: number | null
  teamAssetsMissingLogos?: number | null
  duplicateHeadshotGroups?: number | null
  duplicateLogoGroups?: number | null
  invalidHeadshotUrlPatterns?: number | null
  invalidLogoUrlPatterns?: number | null
  providerMappings?: SportsProviderMappingAggregate[]
}

const PROVIDER_MAPPINGS = [
  { provider: "Sleeper", playerField: "sleeperId", aliases: ["sleeper"] },
  { provider: "FantasyCalc", playerField: "fantasyCalcId", aliases: ["fantasycalc", "fantasy_calc"] },
  { provider: "Rolling Insights", playerField: "rollingInsightsId", aliases: ["rollinginsights", "rolling_insights"] },
  { provider: "API-Sports", playerField: "apiSportsId", aliases: ["api_sports", "apisports", "api-football", "api_football"] },
  { provider: "ESPN", playerField: "espnId", aliases: ["espn"] },
  { provider: "ClearSports", playerField: "clearSportsId", aliases: ["clearsports", "clear_sports"] },
  { provider: "MFL", playerField: "mflId", aliases: ["mfl"] },
  { provider: "Fleaflicker", playerField: "fleaflickerId", aliases: ["fleaflicker"] },
  // ⚠ Both columns exist on PlayerIdentityMap and were left out here and from the
  // missing-provider-id check below, so every CFBD-only college identity (written by
  // lib/sports-data/cfbdIdentityBridge.ts) counted as having NO provider id at all.
  { provider: "CFBD", playerField: "cfbdId", aliases: ["cfbd", "collegefootballdata"] },
  { provider: "Fantrax", playerField: "fantraxId", aliases: ["fantrax"] },
] as const

const SPORTS_TO_AUDIT = [
  { id: "nfl", sport: "NFL", label: "NFL" },
  { id: "mlb", sport: "MLB", label: "MLB" },
  { id: "nba", sport: "NBA", label: "NBA" },
  { id: "nhl", sport: "NHL", label: "NHL" },
  { id: "ncaaf", sport: "NCAAF", label: "NCAAF" },
  { id: "ncaab", sport: "NCAAB", label: "NCAAB" },
  { id: "soccer", sport: "SOCCER", label: "Soccer" },
  { id: "world-cup", sport: "WC_SOCCER", label: "World Cup" },
]

function n(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0
}

function statusFor(playerCount: number, problemCount: number): SportsIdentityHealthStatus {
  if (playerCount <= 0) return "missing"
  if (problemCount <= 0) return "ready"
  return "partial"
}

function pushProblem(
  target: string[],
  label: string,
  count: number,
  limit = 4
) {
  if (count > 0 && target.length < limit) target.push(`${label}: ${count}`)
}

function problemSeverity(count: number, total: number): SportsDataQualityProblem["severity"] {
  if (count >= 100 || (total > 0 && count / total >= 0.2)) return "high"
  if (count >= 10 || (total > 0 && count / total >= 0.05)) return "medium"
  return "low"
}

function topProblem(input: {
  id: string
  sport: string
  label: string
  category: SportsDataQualityProblem["category"]
  count: number
  total: number
  message: string
  recommendation: string
}): SportsDataQualityProblem | null {
  if (input.count <= 0) return null
  return {
    id: input.id,
    sport: input.sport,
    label: input.label,
    category: input.category,
    count: input.count,
    severity: problemSeverity(input.count, input.total),
    message: input.message,
    recommendation: input.recommendation,
  }
}

/**
 * The identity DEFECTS in a row — what the per-sport status and the headline both count.
 *
 * ⚠ DELIBERATELY NARROWER THAN THE COLUMNS THE PANEL SHOWS. Four of them are displayed but are
 * not defects, and summing them is how the headline reached 194,318:
 *  - `playersMissingTeam` spans every cached row, so free agents, retired and historical players
 *    all count. `activeStatusTeamMismatches` — an ACTIVE player with no team — is the defect.
 *  - `inactiveOrUnknownPlayers` is a status, not an error: a retired player is correctly retired.
 *  - `duplicatePlayerNameGroups` groups raw names across SOURCE rows, so one person carried by
 *    two providers is a "duplicate". It measures multi-source coverage, not collisions.
 *  - `unmappedProviderPlayers` / `unmappedProviderTeams` are the provider-mapping headline's own
 *    numbers; adding them here counted every unmapped row in two headlines at once.
 */
export function identityDefectCount(row: {
  playersMissingProviderIds: number
  playersMissingPosition: number
  playersMissingStatus: number
  activeStatusTeamMismatches: number
  duplicateTeamIdentityGroups: number
  duplicateProviderMappingGroups: number
  teamMappingMismatches: number
}): number {
  return (
    row.playersMissingProviderIds +
    row.playersMissingPosition +
    row.playersMissingStatus +
    row.activeStatusTeamMismatches +
    row.duplicateTeamIdentityGroups +
    row.duplicateProviderMappingGroups +
    row.teamMappingMismatches
  )
}

export function buildSportsIdentityHealthSnapshot(input: {
  rows: SportsIdentityHealthAggregate[]
  now?: Date
}): SportsIdentityHealthSnapshot {
  const rows: SportsIdentityHealthRow[] = input.rows.map((row) => {
    const playerCount = n(row.playerCount) + n(row.sportsPlayerRecordCount)
    const teamCount = n(row.teamCount) + n(row.teamAssetCount)
    const playersMissingTeam = n(row.playersMissingTeam) + n(row.playerRecordsMissingTeam)
    const playersMissingPosition = n(row.playersMissingPosition) + n(row.playerRecordsMissingPosition)
    const problemCount = identityDefectCount({
      playersMissingProviderIds: n(row.playersMissingProviderIds),
      playersMissingPosition,
      playersMissingStatus: n(row.playersMissingStatus),
      activeStatusTeamMismatches: n(row.activeStatusTeamMismatches),
      duplicateTeamIdentityGroups: n(row.duplicateTeamIdentityGroups),
      duplicateProviderMappingGroups: n(row.duplicateProviderMappingGroups),
      teamMappingMismatches: n(row.teamMappingMismatches),
    })
    const topProblems: string[] = []
    pushProblem(topProblems, "Missing provider ids", n(row.playersMissingProviderIds))
    pushProblem(topProblems, "Active without team", n(row.activeStatusTeamMismatches))
    pushProblem(topProblems, "Missing position", playersMissingPosition)
    pushProblem(topProblems, "Duplicate team identity", n(row.duplicateTeamIdentityGroups))
    pushProblem(topProblems, "Duplicate provider mappings", n(row.duplicateProviderMappingGroups))
    pushProblem(topProblems, "Team mapping mismatch", n(row.teamMappingMismatches))
    return {
      id: row.id,
      sport: row.sport,
      label: row.label,
      playerCount,
      teamCount,
      canonicalIdentityCount: n(row.canonicalIdentityCount),
      playersMissingProviderIds: n(row.playersMissingProviderIds),
      playersMissingTeam,
      playersMissingPosition,
      playersMissingStatus: n(row.playersMissingStatus),
      duplicatePlayerNameGroups: n(row.duplicatePlayerNameGroups),
      duplicateTeamIdentityGroups: n(row.duplicateTeamIdentityGroups),
      duplicateProviderMappingGroups: n(row.duplicateProviderMappingGroups),
      unmappedProviderPlayers: n(row.unmappedProviderPlayers),
      unmappedProviderTeams: n(row.unmappedProviderTeams),
      inactiveOrUnknownPlayers: n(row.inactiveOrUnknownPlayers),
      activeStatusTeamMismatches: n(row.activeStatusTeamMismatches),
      teamMappingMismatches: n(row.teamMappingMismatches),
      status: statusFor(playerCount, problemCount),
      topProblems,
    }
  })

  const imageRows: SportsImageHealthRow[] = input.rows.map((row) => {
    const playerCount = n(row.playerCount) + n(row.sportsPlayerRecordCount)
    /*
     * ⚠ PER PERSON, NOT PER PROVIDER ROW. The per-row sum reported 24,894 NFL players without a
     * headshot on 2026-09-22; grouped by person across every source it is 28. Rolling Insights
     * publishes almost no images, so every RI row read as "missing" even when TheSportsDB or
     * Sleeper held that player's photo — which is exactly where the headshot resolver finds it.
     */
    const playersMissingHeadshots =
      row.peopleMissingHeadshots != null
        ? n(row.peopleMissingHeadshots)
        : n(row.playersMissingHeadshots) + n(row.playerRecordsMissingHeadshots)
    const teamsMissingLogos = n(row.teamsMissingLogos) + n(row.teamAssetsMissingLogos)
    const problemCount =
      playersMissingHeadshots +
      teamsMissingLogos +
      n(row.duplicateHeadshotGroups) +
      n(row.duplicateLogoGroups) +
      n(row.invalidHeadshotUrlPatterns) +
      n(row.invalidLogoUrlPatterns)
    const topProblems: string[] = []
    pushProblem(topProblems, "Missing headshots", playersMissingHeadshots)
    pushProblem(topProblems, "Missing logos", teamsMissingLogos)
    pushProblem(topProblems, "Duplicate headshot URLs", n(row.duplicateHeadshotGroups))
    pushProblem(topProblems, "Duplicate logo URLs", n(row.duplicateLogoGroups))
    pushProblem(topProblems, "Invalid headshot URL patterns", n(row.invalidHeadshotUrlPatterns))
    pushProblem(topProblems, "Invalid logo URL patterns", n(row.invalidLogoUrlPatterns))
    return {
      id: row.id,
      sport: row.sport,
      label: row.label,
      playersMissingHeadshots,
      playersAudited: row.peopleMissingHeadshots != null ? n(row.peopleCount) : playerCount,
      teamsMissingLogos,
      duplicateHeadshotGroups: n(row.duplicateHeadshotGroups),
      duplicateLogoGroups: n(row.duplicateLogoGroups),
      invalidHeadshotUrlPatterns: n(row.invalidHeadshotUrlPatterns),
      invalidLogoUrlPatterns: n(row.invalidLogoUrlPatterns),
      status: statusFor(playerCount, problemCount),
      topProblems,
    }
  })

  const providerRows: SportsProviderMappingHealthRow[] = input.rows.flatMap((row) => {
    const providerMappings = row.providerMappings ?? []
    return providerMappings.map((provider) => {
      /*
       * ⚠ `??`, NOT `||`. With `||` a MEASURED zero ("every row maps") fell through to the
       * rows-minus-mapped estimate, so a provider that was fully mapped could still report
       * unmapped rows. The estimate is only for a caller that did not measure at all.
       */
      const unmappedProviderPlayers =
        provider.unmappedProviderPlayers ??
        Math.max(0, n(provider.providerPlayerRows) - n(provider.mappedPlayerIds))
      const teamMappingMeasured = provider.teamMappingMeasured !== false
      const unmappedProviderTeams = teamMappingMeasured
        ? (provider.unmappedProviderTeams ??
          Math.max(0, n(provider.providerTeamRows) - n(provider.mappedTeamRows)))
        : 0
      const problemCount =
        unmappedProviderPlayers +
        unmappedProviderTeams +
        n(provider.duplicatePlayerMappingGroups) +
        n(provider.duplicateTeamMappingGroups)
      const holdsNothing =
        n(provider.providerPlayerRows) === 0 &&
        n(provider.providerTeamRows) === 0 &&
        n(provider.mappedPlayerIds) === 0

      return {
        id: `${row.id}:${provider.provider.toLowerCase().replace(/\s+/g, "-")}`,
        sport: row.sport,
        label: row.label,
        provider: provider.provider,
        providerPlayerRows: n(provider.providerPlayerRows),
        mappedPlayerIds: n(provider.mappedPlayerIds),
        unmappedProviderPlayers,
        providerTeamRows: n(provider.providerTeamRows),
        mappedTeamRows: n(provider.mappedTeamRows),
        unmappedProviderTeams,
        teamMappingMeasured,
        duplicatePlayerMappingGroups: n(provider.duplicatePlayerMappingGroups),
        duplicateTeamMappingGroups: n(provider.duplicateTeamMappingGroups),
        status: holdsNothing
          ? ("not_applicable" as const)
          : statusFor(n(provider.providerPlayerRows) + n(provider.providerTeamRows), problemCount),
      }
    })
  })

  const topProblems = rows
    .flatMap((row) => [
      topProblem({
        id: `${row.id}:missing-provider-ids`,
        sport: row.sport,
        label: row.label,
        category: "identity" as const,
        count: row.playersMissingProviderIds,
        total: Math.max(row.canonicalIdentityCount, row.playerCount),
        message: "Players missing every tracked provider id.",
        recommendation: "Backfill PlayerIdentityMap provider ids before cross-provider AI comparisons.",
      }),
      topProblem({
        id: `${row.id}:active-without-team`,
        sport: row.sport,
        label: row.label,
        category: "identity" as const,
        count: row.activeStatusTeamMismatches,
        total: row.playerCount,
        message: "Players whose status is active but who carry no team.",
        recommendation: "Refresh rosters for these players before lineup or trade answers cite their team.",
      }),
      topProblem({
        id: `${row.id}:duplicate-team-identities`,
        sport: row.sport,
        label: row.label,
        category: "identity" as const,
        count: row.duplicateTeamIdentityGroups,
        total: row.teamCount,
        message: "Duplicate team names or team assets within the same sport.",
        recommendation: "Resolve duplicate team identity rows before logos, schedules, and live score joins render.",
      }),
      topProblem({
        id: `${row.id}:team-mismatch`,
        sport: row.sport,
        label: row.label,
        category: "identity" as const,
        count: row.teamMappingMismatches,
        total: row.playerCount,
        message: "Player team values do not match known team codes/names.",
        recommendation: "Backfill team aliases and normalize provider team abbreviations before live launch.",
      }),
    ])
    .concat(
      providerRows.flatMap((row) => [
        topProblem({
          id: `${row.id}:unmapped-provider-players`,
          sport: row.sport,
          label: `${row.label} ${row.provider}`,
          category: "provider" as const,
          count: row.unmappedProviderPlayers,
          total: row.providerPlayerRows,
          message: "Provider player rows are not mapped to canonical player identities.",
          recommendation: "Backfill provider ids in PlayerIdentityMap before using this provider for AI grounding.",
        }),
        topProblem({
          id: `${row.id}:duplicate-provider-player-maps`,
          sport: row.sport,
          label: `${row.label} ${row.provider}`,
          category: "provider" as const,
          count: row.duplicatePlayerMappingGroups,
          total: row.mappedPlayerIds,
          message: "Multiple canonical identities share the same provider player id.",
          recommendation: "Resolve duplicate provider ids before using cross-provider stat or injury facts.",
        }),
      ])
    )
    .concat(
      imageRows.flatMap((row) => [
        topProblem({
          id: `${row.id}:missing-headshots`,
          sport: row.sport,
          label: row.label,
          category: "image" as const,
          count: row.playersMissingHeadshots,
          // Per-person count → per-person denominator, or severity is judged on the wrong base.
          total:
            input.rows.find((aggregate) => aggregate.id === row.id)?.peopleCount ??
            rows.find((identity) => identity.id === row.id)?.playerCount ??
            0,
          message: "Players with no photo from any provider (initials fallback shown).",
          recommendation:
            "Mostly players only Rolling Insights carries, which publishes almost no images. Add a media source for them, or accept the initials fallback.",
        }),
        topProblem({
          id: `${row.id}:missing-logos`,
          sport: row.sport,
          label: row.label,
          category: "image" as const,
          count: row.teamsMissingLogos,
          total: rows.find((identity) => identity.id === row.id)?.teamCount ?? 0,
          message: "Teams missing logo URLs.",
          recommendation: "Backfill TeamAsset/SportsTeam logo fields before premium UI demos.",
        }),
        topProblem({
          id: `${row.id}:duplicate-headshots`,
          sport: row.sport,
          label: row.label,
          category: "image" as const,
          count: row.duplicateHeadshotGroups,
          total: rows.find((identity) => identity.id === row.id)?.playerCount ?? 0,
          message: "The same headshot URL is shared by multiple players.",
          recommendation: "Audit duplicated media values before exposing player images in draft/trade tools.",
        }),
      ])
    )
    .filter((problem): problem is SportsDataQualityProblem => Boolean(problem))
    .sort((a, b) => {
      const severityScore = { high: 3, medium: 2, low: 1 }
      return severityScore[b.severity] - severityScore[a.severity] || b.count - a.count
    })
    .slice(0, 12)

  const summaryStatuses = rows.map((row) => row.status)
  return {
    generatedAt: (input.now ?? new Date()).toISOString(),
    summary: {
      sportsAudited: rows.length,
      totalPlayers: rows.reduce((sum, row) => sum + row.playerCount, 0),
      totalTeams: rows.reduce((sum, row) => sum + row.teamCount, 0),
      identityProblems: rows.reduce((sum, row) => sum + identityDefectCount(row), 0),
      imageProblems: imageRows.reduce(
        (sum, row) =>
          sum +
          row.playersMissingHeadshots +
          row.teamsMissingLogos +
          row.duplicateHeadshotGroups +
          row.duplicateLogoGroups +
          row.invalidHeadshotUrlPatterns +
          row.invalidLogoUrlPatterns,
        0
      ),
      providerMappingProblems: providerRows.reduce(
        (sum, row) =>
          sum +
          row.unmappedProviderPlayers +
          row.unmappedProviderTeams +
          row.duplicatePlayerMappingGroups +
          row.duplicateTeamMappingGroups,
        0
      ),
      readySports: summaryStatuses.filter((status) => status === "ready").length,
      partialSports: summaryStatuses.filter((status) => status === "partial").length,
      missingSports: summaryStatuses.filter((status) => status === "missing").length,
    },
    rows,
    imageRows,
    providerRows,
    topProblems,
  }
}

type CountDelegate = {
  count: (args?: Record<string, unknown>) => Promise<number>
}

type FindManyDelegate = {
  findMany: (args?: Record<string, unknown>) => Promise<Array<Record<string, unknown>>>
}

type GroupByDelegate = {
  groupBy: (args: Record<string, unknown>) => Promise<Array<Record<string, unknown>>>
}

function delegate<T>(name: string): T | null {
  return ((prisma as unknown as Record<string, unknown>)[name] as T | undefined) ?? null
}

async function safeCount(modelName: string, args?: Record<string, unknown>): Promise<number> {
  const model = delegate<CountDelegate>(modelName)
  if (!model?.count) return 0
  try {
    return await model.count(args)
  } catch {
    return 0
  }
}

async function safeFindMany(modelName: string, args?: Record<string, unknown>): Promise<Array<Record<string, unknown>>> {
  const model = delegate<FindManyDelegate>(modelName)
  if (!model?.findMany) return []
  try {
    return await model.findMany(args)
  } catch {
    return []
  }
}

/**
 * Rows fetched at a time when paging through a population larger than one query should return.
 *
 * ⚠ SMALL ON PURPOSE (was 25,000). Each page passes through the Prisma engine's native memory, and
 * on 2026-12-04 one run of this audit left a web process at 6,491 MB RSS with 226 MB of JS heap.
 * The audit now folds every page into its counts before fetching the next one (forEachRowPage), so
 * the peak is one page, not one table.
 */
const IDENTITY_HEALTH_PAGE_SIZE = 5_000

/**
 * A cap-free counterpart to safeFindMany, for reads whose CALLER counts every row rather than
 * sampling some of them. It hands each page to `onPage` and keeps none of them, and returns how
 * many rows it saw (fewer than `totalRows` means a page failed).
 *
 * 🛑 WITHOUT THIS, buildProviderMappingAggregate's mapped/unmapped figures were an ARBITRARY
 * SLICE, NOT A COUNT. Its player/team fetches were `take: 10_000` / `take: 5_000`, unordered, with
 * no relationship to the row's own true population size (which a SEPARATE, uncapped `safeCount`
 * already computed correctly for `providerPlayerRows`/`providerTeamRows` -- proving the true count
 * was available all along, just never used to size the fetch that actually got compared).
 *
 * MEASURED IN PRODUCTION 2026-09-03: NFL/Sleeper's true player count is 11,960; the capped fetch
 * examined only 10,000 of them, and the displayed "unmapped" figure landed on EXACTLY 10,000 --
 * the tell that it was reporting the query limit, not a count. NCAAF/Rolling Insights is worse:
 * 68,641 true rows, only 14.6% ever examined. The dashboard's headline "435,003 identity/image
 * issues" is a floor for every sport whose population exceeds these old caps, which is most of
 * them -- NFL alone has 45,742 players, NCAAF 154,532.
 *
 * Paginates with a STABLE `orderBy: { id: "asc" }` (every model here has a uuid/cuid primary key)
 * so offset pagination cannot skip or duplicate rows across pages -- these fetches never specified
 * an orderBy before, which single-page reads could get away with but multi-page ones cannot.
 * Bounded by `totalRows`, which the caller already has from its own `safeCount` -- a population
 * under one page costs exactly the single query it always did; only the combinations that
 * actually exceed the old caps pay for more.
 */
async function forEachRowPage(
  modelName: string,
  args: Record<string, unknown>,
  totalRows: number,
  onPage: (rows: Array<Record<string, unknown>>) => void,
  pageSize = IDENTITY_HEALTH_PAGE_SIZE
): Promise<number> {
  const model = delegate<FindManyDelegate>(modelName)
  if (!model?.findMany) return 0
  let seen = 0
  const pages = Math.max(1, Math.ceil(totalRows / pageSize))
  for (let page = 0; page < pages; page += 1) {
    let rows: Array<Record<string, unknown>>
    try {
      rows = await model.findMany({ ...args, orderBy: { id: "asc" }, take: pageSize, skip: page * pageSize })
    } catch {
      break // matches safeFindMany's fail-soft behaviour: keep whatever pages already succeeded
    }
    // Folded into the caller's counts here and then dropped: no page outlives this iteration.
    onPage(rows)
    seen += rows.length
    if (rows.length < pageSize) break // fewer than a full page -- there is nothing more to fetch
  }
  return seen
}

async function duplicateGroupCount(modelName: string, field: string, where: Record<string, unknown>): Promise<number> {
  const model = delegate<GroupByDelegate>(modelName)
  if (!model?.groupBy) return 0
  try {
    const rows = await model.groupBy({
      by: [field],
      where,
      _count: { _all: true },
    })
    return rows.filter((row) => {
      const value = row[field]
      const count = (row._count as { _all?: number } | undefined)?._all ?? 0
      return value != null && String(value).trim().length > 0 && count > 1
    }).length
  } catch {
    return 0
  }
}

async function duplicateProviderMappingGroups(sport: string): Promise<number> {
  const fields = [
    "sleeperId",
    "fantasyCalcId",
    "rollingInsightsId",
    "apiSportsId",
    "espnId",
    "clearSportsId",
    "mflId",
    "fleaflickerId",
  ]
  const counts = await Promise.all(
    fields.map((field) =>
      duplicateGroupCount("playerIdentityMap", field, {
        sport,
        [field]: { not: null },
      })
    )
  )
  return counts.reduce((sum, count) => sum + count, 0)
}

function providerSourceWhere(sport: string, aliases: readonly string[]) {
  return {
    sport,
    OR: aliases.map((alias) => ({
      source: { equals: alias, mode: "insensitive" },
    })),
  }
}

export async function buildProviderMappingAggregate(
  sport: string,
  mapping: (typeof PROVIDER_MAPPINGS)[number]
): Promise<SportsProviderMappingAggregate> {
  const where = providerSourceWhere(sport, mapping.aliases)
  const identityWhere = { sport, [mapping.playerField]: { not: null } }
  const teamAssetWhere = { sport }

  /*
   * TRUE counts first, for every population this function reads -- not just the two
   * (providerPlayerRows/providerTeamRows) the original code already counted. identityRows and
   * teamAssetRows were fetched with the SAME `take` cap but no matching safeCount ever existed
   * for their own populations, so there was no way to even notice they could be truncated too.
   */
  const [providerPlayerRows, identityRowCount, providerTeamRows, teamAssetRowCount] = await Promise.all([
    safeCount("sportsPlayer", { where }),
    safeCount("playerIdentityMap", { where: identityWhere }),
    safeCount("sportsTeam", { where }),
    safeCount("teamAsset", { where: teamAssetWhere }),
  ])

  /*
   * One table at a time, each folded page by page: the reference sets first (mapped ids, known
   * team keys), then the provider rows are counted against them. Only the sets are kept, never
   * the rows. See IDENTITY_HEALTH_PAGE_SIZE.
   */
  const duplicatePlayerMappingGroups = await duplicateGroupCount("playerIdentityMap", mapping.playerField, identityWhere)
  const duplicateTeamMappingGroups = await duplicateGroupCount("sportsTeam", "name", where)

  const mappedPlayerIds = new Set<string>()
  await forEachRowPage(
    "playerIdentityMap",
    { where: identityWhere, select: { [mapping.playerField]: true } },
    identityRowCount,
    (rows) => {
      for (const row of rows) {
        const value = row[mapping.playerField]
        if (typeof value === "string" && value.trim().length > 0) mappedPlayerIds.add(value.trim().toLowerCase())
      }
    }
  )

  let unmappedProviderPlayers = 0
  await forEachRowPage("sportsPlayer", { where, select: { externalId: true } }, providerPlayerRows, (rows) => {
    for (const row of rows) {
      const externalId = providerLocalId(row.externalId, mapping.aliases)
      if (externalId && !mappedPlayerIds.has(externalId)) unmappedProviderPlayers++
    }
  })

  const knownTeamKeys = new Set<string>()
  await forEachRowPage(
    "teamAsset",
    { where: teamAssetWhere, select: { teamCode: true, teamName: true } },
    teamAssetRowCount,
    (rows) => {
      for (const row of rows) {
        for (const key of ["teamCode", "teamName"]) {
          const value = row[key]
          if (typeof value === "string" && value.trim()) knownTeamKeys.add(value.trim().toLowerCase())
        }
      }
    }
  )

  let mappedTeamRows = 0
  await forEachRowPage(
    "sportsTeam",
    { where, select: { externalId: true, name: true, shortName: true } },
    providerTeamRows,
    (rows) => {
      if (knownTeamKeys.size === 0) return
      for (const row of rows) {
        const mapped = ["externalId", "name", "shortName"].some((key) => {
          const value = row[key]
          return typeof value === "string" && knownTeamKeys.has(value.trim().toLowerCase())
        })
        if (mapped) mappedTeamRows++
      }
    }
  )

  return {
    provider: mapping.provider,
    providerPlayerRows,
    mappedPlayerIds: mappedPlayerIds.size,
    unmappedProviderPlayers,
    providerTeamRows,
    mappedTeamRows,
    unmappedProviderTeams: Math.max(0, providerTeamRows - mappedTeamRows),
    /*
     * ⚠ NO REFERENCE, NO MEASUREMENT. team_assets held zero rows for every sport on 2026-09-22,
     * so knownTeamKeys was empty and EVERY provider team read as unmapped — 32 NFL teams from
     * Rolling Insights, 900 soccer teams from ClearSports. That is the reference table being
     * empty, not the teams being wrong.
     */
    teamMappingMeasured: teamAssetRowCount > 0,
    duplicatePlayerMappingGroups,
    duplicateTeamMappingGroups,
  }
}

/**
 * The provider's own id for a SportsPlayer row, as PlayerIdentityMap stores it.
 *
 * ⚠ SLEEPER ROWS ARE WRITTEN AS `sleeper:3694`; PlayerIdentityMap.sleeperId holds `3694`.
 * Compared raw, not one NFL Sleeper player ever matched: the panel reported all 11,960 as
 * unmapped while 8,964 of them were mapped (measured 2026-09-22). Only a prefix that names
 * THIS provider is stripped — `name:` fallback ids stay as they are and stay unmatched.
 */
export function providerLocalId(externalId: unknown, aliases: readonly string[]): string {
  const value = typeof externalId === "string" ? externalId.trim().toLowerCase() : ""
  const colon = value.indexOf(":")
  if (colon <= 0) return value
  const prefix = value.slice(0, colon)
  return aliases.includes(prefix) ? value.slice(colon + 1) : value
}

async function teamMappingMismatchCount(sport: string): Promise<number> {
  const [teamRows, assetRows, playerTeams, recordTeams] = await Promise.all([
    safeFindMany("sportsTeam", {
      where: { sport },
      select: { externalId: true, name: true, shortName: true, city: true },
      take: 2000,
    }),
    safeFindMany("teamAsset", {
      where: { sport },
      select: { teamCode: true, teamName: true },
      take: 2000,
    }),
    safeFindMany("sportsPlayer", {
      where: { sport },
      select: { team: true },
      distinct: ["team"],
      take: 2000,
    }),
    safeFindMany("sportsPlayerRecord", {
      where: { sport },
      select: { team: true },
      distinct: ["team"],
      take: 2000,
    }),
  ])
  const known = new Set<string>()
  for (const row of teamRows) {
    for (const key of ["externalId", "name", "shortName", "city"]) {
      const value = row[key]
      if (typeof value === "string" && value.trim()) known.add(value.trim().toLowerCase())
    }
  }
  for (const row of assetRows) {
    for (const key of ["teamCode", "teamName"]) {
      const value = row[key]
      if (typeof value === "string" && value.trim()) known.add(value.trim().toLowerCase())
    }
  }
  if (known.size === 0) return 0
  return [...playerTeams, ...recordTeams].filter((row) => {
    const team = typeof row.team === "string" ? row.team.trim().toLowerCase() : ""
    return Boolean(team) && !known.has(team)
  }).length
}

/*
 * 🛑 ONE PROVIDER AT A TIME, AND (BELOW) ONE SPORT AT A TIME. buildProviderMappingAggregate pages
 * through EVERY matching row of four tables, uncapped on purpose so its counts are true counts.
 * Run as 8 sports x 10 providers all at once, every one of those row sets was held in memory
 * together. Measured on production 2026-12-04: the web service idles near 4 GB, and each of the
 * five SIGKILLs in the preceding 24 hours (02:01, 02:03, 02:06, 03:17, 05:42 UTC) came on an
 * /admin load with a cold snapshot cache, with memory peaking at 8.7 GB against an 8 GB limit. Every
 * one took the WHOLE site down with a 502, not just /admin. In series, the peak is one provider
 * slice of one sport. The numbers are unchanged; only the order is.
 */
async function providerMappingAggregatesInSeries(sport: string): Promise<SportsProviderMappingAggregate[]> {
  const out: SportsProviderMappingAggregate[] = []
  for (const mapping of PROVIDER_MAPPINGS) out.push(await buildProviderMappingAggregate(sport, mapping))
  return out
}

async function buildAggregateForSport(row: (typeof SPORTS_TO_AUDIT)[number]): Promise<SportsIdentityHealthAggregate> {
  const sport = row.sport
  const missingProviderWhere = {
    sport,
    AND: [
      { OR: [{ sleeperId: null }, { sleeperId: "" }] },
      { OR: [{ fantasyCalcId: null }, { fantasyCalcId: "" }] },
      { OR: [{ rollingInsightsId: null }, { rollingInsightsId: "" }] },
      { OR: [{ apiSportsId: null }, { apiSportsId: "" }] },
      { OR: [{ espnId: null }, { espnId: "" }] },
      { OR: [{ clearSportsId: null }, { clearSportsId: "" }] },
      { OR: [{ mflId: null }, { mflId: "" }] },
      { OR: [{ fleaflickerId: null }, { fleaflickerId: "" }] },
      { OR: [{ cfbdId: null }, { cfbdId: "" }] },
      { OR: [{ fantraxId: null }, { fantraxId: "" }] },
    ],
  }
  const invalidUrl = (field: string) => ({
    AND: [
      { [field]: { not: null } },
      { [field]: { not: "" } },
      {
        NOT: [
          { [field]: { startsWith: "http" } },
          { [field]: { startsWith: "/" } },
          { [field]: { startsWith: "data:image/" } },
        ],
      },
    ],
  })
  const [
    playerCount,
    sportsPlayerRecordCount,
    teamCount,
    teamAssetCount,
    canonicalIdentityCount,
    playersMissingProviderIds,
    playersMissingTeam,
    playerRecordsMissingTeam,
    playersMissingPosition,
    playerRecordsMissingPosition,
    playersMissingStatus,
    duplicateSportsPlayerNames,
    duplicateSportsPlayerRecordNames,
    duplicateSportsTeamNames,
    duplicateTeamAssetNames,
    duplicateProviderMappings,
    providerMappings,
    inactiveOrUnknownPlayers,
    activeStatusTeamMismatches,
    teamMappingMismatches,
    playersMissingHeadshots,
    playerRecordsMissingHeadshots,
    teamsMissingLogos,
    teamAssetsMissingLogos,
    duplicateSportsPlayerHeadshots,
    duplicateSportsPlayerRecordHeadshots,
    duplicateSportsTeamLogos,
    duplicateTeamAssetLogos,
    invalidSportsPlayerHeadshots,
    invalidSportsPlayerRecordHeadshots,
    invalidSportsTeamLogos,
    invalidTeamAssetLogos,
  ] = await Promise.all([
    safeCount("sportsPlayer", { where: { sport } }),
    safeCount("sportsPlayerRecord", { where: { sport } }),
    safeCount("sportsTeam", { where: { sport } }),
    safeCount("teamAsset", { where: { sport } }),
    safeCount("playerIdentityMap", { where: { sport } }),
    safeCount("playerIdentityMap", { where: missingProviderWhere }),
    safeCount("sportsPlayer", { where: { sport, OR: [{ team: null }, { team: "" }] } }),
    safeCount("sportsPlayerRecord", { where: { sport, team: "" } }),
    safeCount("sportsPlayer", { where: { sport, OR: [{ position: null }, { position: "" }] } }),
    safeCount("sportsPlayerRecord", { where: { sport, position: "" } }),
    safeCount("sportsPlayer", { where: { sport, OR: [{ status: null }, { status: "" }] } }),
    duplicateGroupCount("sportsPlayer", "name", { sport }),
    duplicateGroupCount("sportsPlayerRecord", "name", { sport }),
    duplicateGroupCount("sportsTeam", "name", { sport }),
    duplicateGroupCount("teamAsset", "teamName", { sport }),
    duplicateProviderMappingGroups(sport),
    providerMappingAggregatesInSeries(sport),
    safeCount("sportsPlayer", {
      where: {
        sport,
        OR: [
          { status: { contains: "inactive", mode: "insensitive" } },
          { status: { contains: "retired", mode: "insensitive" } },
          { status: { contains: "unknown", mode: "insensitive" } },
        ],
      },
    }),
    safeCount("sportsPlayer", {
      where: {
        sport,
        status: { contains: "active", mode: "insensitive" },
        // ⚠ `contains: "active"` also matches "inactive", which counted every inactive
        // player without a team as an ACTIVE one missing its team.
        // ⚠ AND SLEEPER'S "Active" WITH NO TEAM IS A FREE AGENT — that is Sleeper's model of
        // an unsigned player, not a missing value. 5,295 of the 5,296 NFL rows this reported on
        // 2026-09-22 were exactly that, under a "refresh rosters" recommendation that no roster
        // refresh could ever satisfy.
        AND: [
          { NOT: { status: { contains: "inactive", mode: "insensitive" } } },
          { NOT: { source: { equals: "sleeper", mode: "insensitive" } } },
        ],
        OR: [{ team: null }, { team: "" }],
      },
    }),
    teamMappingMismatchCount(sport),
    safeCount("sportsPlayer", { where: { sport, OR: [{ imageUrl: null }, { imageUrl: "" }] } }),
    safeCount("sportsPlayerRecord", {
      where: {
        sport,
        AND: [
          { OR: [{ headshotUrl: null }, { headshotUrl: "" }] },
          { OR: [{ headshotUrlSm: null }, { headshotUrlSm: "" }] },
          { OR: [{ headshotUrlLg: null }, { headshotUrlLg: "" }] },
        ],
      },
    }),
    safeCount("sportsTeam", { where: { sport, OR: [{ logo: null }, { logo: "" }] } }),
    safeCount("teamAsset", {
      where: {
        sport,
        AND: [
          { OR: [{ logoUrl: null }, { logoUrl: "" }] },
          { OR: [{ logoUrlSm: null }, { logoUrlSm: "" }] },
          { OR: [{ logoUrlLg: null }, { logoUrlLg: "" }] },
        ],
      },
    }),
    duplicateGroupCount("sportsPlayer", "imageUrl", { sport, imageUrl: { not: null } }),
    duplicateGroupCount("sportsPlayerRecord", "headshotUrl", { sport, headshotUrl: { not: null } }),
    duplicateGroupCount("sportsTeam", "logo", { sport, logo: { not: null } }),
    duplicateGroupCount("teamAsset", "logoUrl", { sport, logoUrl: { not: null } }),
    safeCount("sportsPlayer", { where: { sport, ...invalidUrl("imageUrl") } }),
    safeCount("sportsPlayerRecord", { where: { sport, ...invalidUrl("headshotUrl") } }),
    safeCount("sportsTeam", { where: { sport, ...invalidUrl("logo") } }),
    safeCount("teamAsset", { where: { sport, ...invalidUrl("logoUrl") } }),
  ])
  // Not overlapped with the batch above: it reads every player and record row for the sport, and
  // holding those beside the provider-mapping reads is the peak that killed the web server.
  const people = await peopleHeadshotCoverage(sport)

  return {
    ...row,
    peopleCount: people?.people ?? null,
    peopleMissingHeadshots: people?.missing ?? null,
    playerCount,
    sportsPlayerRecordCount,
    teamCount,
    teamAssetCount,
    canonicalIdentityCount,
    playersMissingProviderIds,
    playersMissingTeam,
    playerRecordsMissingTeam,
    playersMissingPosition,
    playerRecordsMissingPosition,
    playersMissingStatus,
    duplicatePlayerNameGroups: duplicateSportsPlayerNames + duplicateSportsPlayerRecordNames,
    duplicateTeamIdentityGroups: duplicateSportsTeamNames + duplicateTeamAssetNames,
    duplicateProviderMappingGroups: duplicateProviderMappings,
    unmappedProviderPlayers: providerMappings.reduce((sum, provider) => sum + n(provider.unmappedProviderPlayers), 0),
    unmappedProviderTeams: providerMappings.reduce((sum, provider) => sum + n(provider.unmappedProviderTeams), 0),
    inactiveOrUnknownPlayers,
    activeStatusTeamMismatches,
    teamMappingMismatches,
    playersMissingHeadshots,
    playerRecordsMissingHeadshots,
    teamsMissingLogos,
    teamAssetsMissingLogos,
    duplicateHeadshotGroups: duplicateSportsPlayerHeadshots + duplicateSportsPlayerRecordHeadshots,
    duplicateLogoGroups: duplicateSportsTeamLogos + duplicateTeamAssetLogos,
    invalidHeadshotUrlPatterns: invalidSportsPlayerHeadshots + invalidSportsPlayerRecordHeadshots,
    invalidLogoUrlPatterns: invalidSportsTeamLogos + invalidTeamAssetLogos,
    providerMappings,
  }
}

/**
 * World Cup uses dedicated tables (worldCupTeam, worldCupOfficialFixture,
 * worldCupOfficialGroupStanding) rather than the generic sportsTeam/sportsPlayer
 * tables, so it needs its own aggregate builder.
 *
 * Status logic:
 *   - Missing  → 0 worldCupTeam rows
 *   - Partial  → teams exist but some are missing both flagUrl and logoUrl
 *   - Ready    → teams exist and all have at least one image URL
 *
 * We map teamCount into the aggregate's `playerCount` field so the shared
 * `statusFor(playerCount, problemCount)` helper works without modification:
 *   statusFor(teamCount, teamsWithNoLogo) → correct status
 */
async function buildAggregateForWorldCup(
  row: (typeof SPORTS_TO_AUDIT)[number]
): Promise<SportsIdentityHealthAggregate> {
  const [teamCount, teamsWithLogo, fixtureCount, standingCount] = await Promise.all([
    safeCount("worldCupTeam"),
    safeCount("worldCupTeam", {
      where: {
        OR: [{ flagUrl: { not: null } }, { logoUrl: { not: null } }],
      },
    }),
    safeCount("worldCupOfficialFixture"),
    safeCount("worldCupOfficialGroupStanding"),
  ])

  const teamsWithNoLogo = Math.max(0, teamCount - teamsWithLogo)

  return {
    ...row,
    // Use teamCount as the entity count so statusFor() returns "missing" when 0
    playerCount: teamCount,
    sportsPlayerRecordCount: 0,
    teamCount,
    teamAssetCount: 0,
    // canonicalIdentityCount repurposed to surface fixture + standing row totals
    canonicalIdentityCount: fixtureCount + standingCount,
    // No player-identity metrics apply to World Cup
    playersMissingProviderIds: 0,
    playersMissingTeam: 0,
    playerRecordsMissingTeam: 0,
    playersMissingPosition: 0,
    playerRecordsMissingPosition: 0,
    playersMissingStatus: 0,
    duplicatePlayerNameGroups: 0,
    duplicateTeamIdentityGroups: 0,
    duplicateProviderMappingGroups: 0,
    unmappedProviderPlayers: 0,
    unmappedProviderTeams: 0,
    inactiveOrUnknownPlayers: 0,
    activeStatusTeamMismatches: 0,
    teamMappingMismatches: 0,
    // Image health — only team logos are applicable; headshots do not exist
    playersMissingHeadshots: 0,
    playerRecordsMissingHeadshots: 0,
    teamsMissingLogos: teamsWithNoLogo,
    teamAssetsMissingLogos: 0,
    duplicateHeadshotGroups: 0,
    duplicateLogoGroups: 0,
    invalidHeadshotUrlPatterns: 0,
    invalidLogoUrlPatterns: 0,
    // No provider mappings for World Cup
    providerMappings: [],
  }
}

/**
 * People (not provider rows) with no photo source, for one sport.
 *
 * Every SportsPlayer and sports_players row is grouped by the headshot resolver's own
 * normalizePlayerName — the rule it uses to find a photo by name — so a person counts as
 * covered when ANY source holds an image for them. For NFL a Sleeper id is itself a photo
 * source: Sleeper's CDN serves a headshot for every player id, and the resolver uses it.
 *
 * ⚠ A GROUP IS A NAME, SO TWO DIFFERENT PEOPLE WHO SHARE ONE COUNT ONCE. That can only
 * UNDER-report, and only among namesakes; the per-row count it replaces over-reported by
 * three orders of magnitude for NFL. Team is deliberately not in the key: providers disagree
 * on team codes ("KC" vs "Kansas City Chiefs"), which would split one person into several.
 *
 * Returns null when either read fails, so the caller falls back to the per-row count
 * instead of presenting a partial read as a measurement.
 */
export async function peopleHeadshotCoverage(sport: string): Promise<{ people: number; missing: number } | null> {
  const [playerTotal, recordTotal] = await Promise.all([
    safeCount("sportsPlayer", { where: { sport } }),
    safeCount("sportsPlayerRecord", { where: { sport } }),
  ])
  const hasText = (value: unknown) => typeof value === "string" && value.trim().length > 0
  const covered = new Map<string, boolean>()
  const mark = (name: unknown, hasImage: boolean) => {
    const key = normalizePlayerName(typeof name === "string" ? name : "")
    if (!key) return
    covered.set(key, (covered.get(key) ?? false) || hasImage)
  }
  // Folded page by page; only the per-person map is kept. See IDENTITY_HEALTH_PAGE_SIZE.
  const playersSeen = await forEachRowPage(
    "sportsPlayer",
    { where: { sport }, select: { name: true, imageUrl: true, sleeperId: true, source: true } },
    playerTotal,
    (rows) => {
      for (const row of rows) {
        const sleeperPhoto =
          sport === "NFL" && (hasText(row.sleeperId) || String(row.source ?? "").toLowerCase() === "sleeper")
        mark(row.name, hasText(row.imageUrl) || sleeperPhoto)
      }
    }
  )
  const recordsSeen = await forEachRowPage(
    "sportsPlayerRecord",
    { where: { sport }, select: { name: true, headshotUrl: true, headshotUrlSm: true, headshotUrlLg: true } },
    recordTotal,
    (rows) => {
      for (const row of rows) {
        mark(row.name, hasText(row.headshotUrl) || hasText(row.headshotUrlSm) || hasText(row.headshotUrlLg))
      }
    }
  )
  // A failed page means the coverage figure would be a slice, not a count: report nothing instead.
  if (playersSeen < playerTotal || recordsSeen < recordTotal) return null

  let missing = 0
  for (const hasImage of covered.values()) if (!hasImage) missing++
  return { people: covered.size, missing }
}

/*
 * ⚠ CACHED, BECAUSE /admin NOW REFRESHES EVERY MINUTE. This snapshot pages through every
 * provider's player rows for eight sports (hundreds of thousands of rows) and ran on every
 * render. It is a data-quality audit whose numbers move over hours; ten minutes of cache
 * cannot change a verdict, and without it an open /admin tab re-ran the whole audit sixty
 * times an hour.
 */
const SNAPSHOT_CACHE_MS = 10 * 60_000
let snapshotCache: { at: number; value: Promise<SportsIdentityHealthSnapshot> } | null = null

export async function getSportsIdentityHealthSnapshot(
  options: { fresh?: boolean } = {}
): Promise<SportsIdentityHealthSnapshot> {
  const now = Date.now()
  // `fresh` is for an operator's explicit "refresh identity health" action, which must not
  // answer with a number up to ten minutes old.
  if (!options.fresh && snapshotCache && now - snapshotCache.at < SNAPSHOT_CACHE_MS) return snapshotCache.value
  // The PROMISE is cached, so concurrent renders share one audit rather than each starting one.
  const value = computeSportsIdentityHealthSnapshot()
  snapshotCache = { at: now, value }
  // A failed audit is not kept: the next render retries instead of serving the failure for 10 min.
  value.catch(() => {
    if (snapshotCache?.value === value) snapshotCache = null
  })
  return value
}

/*
 * 🛑 THE WEB SERVER MUST NOT RUN THIS AUDIT TO RENDER /admin. Even run one slice at a time
 * (#4557) it pages hundreds of thousands of rows through the Prisma engine, and that native
 * memory is not handed back: on 2026-12-04 one /admin load left the web process at 6,491 MB
 * RSS with only 226 MB of JS heap, and the next few ordinary page loads SIGKILLed it (8 GB cap),
 * 502ing the whole site. So the audit runs on the WORKER (`/api/cron/sports-identity-health`),
 * the result is stored here, and /admin reads the stored copy.
 */
export const PERSISTED_SNAPSHOT_KEY = "admin:sports-identity-health:snapshot:v1"
/** Kept well past the 6-hour refresh, so a few missed runs show an old snapshot rather than none. */
const PERSISTED_SNAPSHOT_TTL_MS = 14 * 24 * 60 * 60_000

/** Runs the audit and stores it for /admin. Call from the worker (cron) only. */
export async function computeAndPersistSportsIdentityHealthSnapshot(): Promise<SportsIdentityHealthSnapshot> {
  const snapshot = await getSportsIdentityHealthSnapshot({ fresh: true })
  const expiresAt = new Date(Date.now() + PERSISTED_SNAPSHOT_TTL_MS)
  const data = JSON.parse(JSON.stringify(snapshot))
  await prisma.sportsDataCache.upsert({
    where: { cacheKey: PERSISTED_SNAPSHOT_KEY },
    create: { cacheKey: PERSISTED_SNAPSHOT_KEY, data, expiresAt },
    update: { data, expiresAt },
  })
  return snapshot
}

/** A snapshot with no rows, for when no stored audit exists yet. `generatedAt` is "" so the page can say so. */
export function emptySportsIdentityHealthSnapshot(): SportsIdentityHealthSnapshot {
  return { ...buildSportsIdentityHealthSnapshot({ rows: [] }), generatedAt: "" }
}

/**
 * What /admin shows: the audit the worker last stored. One small row read; never runs the audit.
 * Returns an empty snapshot (generatedAt "") when nothing is stored or the read fails.
 */
export async function readPersistedSportsIdentityHealthSnapshot(): Promise<SportsIdentityHealthSnapshot> {
  try {
    const row = await prisma.sportsDataCache.findUnique({ where: { cacheKey: PERSISTED_SNAPSHOT_KEY } })
    const data = row?.data as SportsIdentityHealthSnapshot | null | undefined
    if (data && typeof data === "object" && data.summary && Array.isArray(data.rows)) return data
  } catch {
    // Fall through: an unreadable cache must not take /admin down with it.
  }
  return emptySportsIdentityHealthSnapshot()
}

/** Test seam. */
export function resetSportsIdentityHealthSnapshotCache() {
  snapshotCache = null
}

async function computeSportsIdentityHealthSnapshot(): Promise<SportsIdentityHealthSnapshot> {
  // In series for memory, not speed: see providerMappingAggregatesInSeries.
  const rows: SportsIdentityHealthAggregate[] = []
  for (const row of SPORTS_TO_AUDIT) {
    rows.push(row.id === "world-cup" ? await buildAggregateForWorldCup(row) : await buildAggregateForSport(row))
  }
  return buildSportsIdentityHealthSnapshot({ rows })
}
