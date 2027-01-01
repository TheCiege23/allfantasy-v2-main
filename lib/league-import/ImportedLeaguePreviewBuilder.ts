import { upcomingDraftSeasons } from '@/lib/league-trade-engine/futurePickInventory'
/**
 * Builds a user-facing import preview from NormalizedImportResult.
 * Aligns with AF Legacy league transfer preview expectations (managers, data quality, settings).
 */

import type {
  ImportCoverageKey,
  ImportCoverageState,
  NormalizedImportResult,
} from './types'
import {
  summarizeImportCoverage,
  type ImportCoverageSummary,
} from './importCoverageSummary'
import { normalizeToSupportedSport } from '@/lib/sport-scope'
import type { ImportReviewFacts } from '@/lib/league-import/review/types'
import { getPrimaryLogoUrlForTeam, getTeamByAbbreviation } from '@/lib/sport-teams/SportTeamMetadataRegistry'
import { receptionScoringLabel } from './receptionScoringLabel'
import {
  getFormatIntroMetadata,
  mapImportedLeagueToFormat,
  resolveLeagueFormat,
} from '@/lib/league/format-engine'
import { expandProviderRosterPositions, footballSlotSpec, importedLineupTemplateSlots } from '@/lib/league/importedLineupTemplate'

interface ImportPreviewLeague {
  id: string
  name: string
  sport: string
  season: number | null
  type: string
  teamCount: number
  playoffTeams: number | undefined
  avatar: string | null
  seasonPhase?: 'pre_draft' | 'offseason' | null
  settings: {
    ppr?: boolean
    /** "PPR", "Half PPR", "0.25 PPR" or "Standard" — the reception rate, as the Sleeper mapper labels it. */
    scoringLabel?: string
    superflex?: boolean
    tep?: boolean
    rosterPositions?: string[]
  }
}

interface ImportPreviewManager {
  rosterId: string
  ownerId: string
  username: string
  displayName: string
  teamName: string
  teamAbbreviation: string | null
  teamLogo: string | null
  managerAvatar: string | null
  /**
   * The provider flags this team as the league's commissioner or co-commissioner. A team picked from
   * a list without proof may not be one of these (see `espn/espnPublicMemberImport.ts`), so the
   * picker shows it as needing a connected account. Absent = not flagged.
   */
  isCommissionerTeam?: boolean
  /** Backward-compatible avatar field; mirrors managerAvatar. */
  avatar: string | null
  wins: number
  losses: number
  ties: number
  pointsFor: string
  rosterSize: number
  starters: string[]
  players: string[]
  reserve: string[]
  taxi: string[]
}

function inferTeamAbbreviationForSport(sport: string, teamName: string): string | null {
  const normalizedSport = normalizeToSupportedSport(sport)
  const raw = teamName.trim()
  if (!raw) return null

  const candidates: string[] = []
  const compact = raw.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (compact.length >= 2 && compact.length <= 5) candidates.push(compact)
  for (const token of raw.split(/\s+/)) {
    const t = token.toUpperCase().replace(/[^A-Z0-9]/g, '')
    if (t.length >= 2 && t.length <= 5) candidates.push(t)
  }

  for (const candidate of candidates) {
    if (getTeamByAbbreviation(normalizedSport, candidate)) return candidate
  }
  return null
}

function resolveImportTeamIdentity(
  sport: string,
  teamName: string,
  providerLogo: string | null | undefined
): { teamAbbreviation: string | null; teamLogo: string | null } {
  const explicitLogo = providerLogo ?? null
  if (explicitLogo) {
    const inferredAbbr = inferTeamAbbreviationForSport(sport, teamName)
    return { teamAbbreviation: inferredAbbr, teamLogo: explicitLogo }
  }

  const inferredAbbr = inferTeamAbbreviationForSport(sport, teamName)
  if (!inferredAbbr) return { teamAbbreviation: null, teamLogo: null }
  return {
    teamAbbreviation: inferredAbbr,
    teamLogo: getPrimaryLogoUrlForTeam(normalizeToSupportedSport(sport), inferredAbbr),
  }
}

interface ImportPreviewDataQuality {
  fetchedAt: number
  sources: {
    users: boolean
    rosters: boolean
    matchups: boolean
    trades: boolean
    draftPicks: boolean
    playerMap: boolean
    history: boolean
  }
  rosterCoverage: number
  matchupWeeksCovered: number
  completenessScore: number
  tier: 'FULL' | 'PARTIAL' | 'MINIMAL'
  signals: string[]
  coverageSummary: Array<{
    key: ImportCoverageKey
    pendingHistory?: boolean
    label: string
    state: ImportCoverageState
    count?: number | null
    note?: string | null
  }>
  /**
   * The same summary the post-import banner shows, computed BEFORE the commit.
   *
   * 🛑 THIS EXISTS SO A PERSON CAN SEE WHAT THEY ARE ABOUT TO GET. Every field it needs was
   * already computed on every preview and then discarded: the import screen rendered the league
   * NAME and nothing else, so a ten-year Sleeper dynasty and a Fleaflicker league with no scoring,
   * no schedule, no draft and no history presented identically right up to the moment of import.
   *
   * ⚠ DERIVED BY `summarizeImportCoverage`, NOT BY REDUCING `coverageSummary` ABOVE — and that is
   * the whole point. The banner a user sees after importing comes from that same function, so
   * computing a second answer here is how "you'll get trade history" before the commit becomes
   * "trade history is missing" after it. See the note on `COVERAGE_LABELS`: the two vocabularies
   * in this file have already diverged once.
   */
  coverageNarrative: ImportCoverageSummary
}

export interface ImportPreviewResponse {
  dataQuality: ImportPreviewDataQuality
  league: ImportPreviewLeague
  managers: ImportPreviewManager[]
  rosterPositions: string[]
  formatSummary?: {
    detectedFormat: string
    modifiers: string[]
    mappedScoringSettingsCount: number
    mappedRosterSlotCount: number
    unsupportedPositions: string[]
    introVideo: string
    formatCardLabel: string
  }
  playerMap: Record<string, { name: string; position: string; team: string }>
  draftPickCount: number
  transactionCount: number
  matchupWeeks: number
  source: NormalizedImportResult['source']
  /**
   * Facts the "Review your import" screen needs that the preview already had in hand and used to
   * drop. Additive and optional — see `lib/league-import/review/types.ts`.
   */
  reviewFacts?: ImportReviewFacts
}

/**
 * ⚠ A SECOND COPY OF `IMPORT_COVERAGE_LABELS`, AND IT HAS ALREADY DRIFTED.
 *
 * `lib/league-import/importCoverageSummary.ts` holds the other one, deliberately as plain
 * lower-case nouns ("a person manages 'past seasons', not `previousSeasons`"). These are
 * title-case and in places internal — six of the eleven differ in substance:
 *
 *   currentRosters             "Current rosters"    vs  "rosters"
 *   historicalRosterSnapshots  "Historical rosters" vs  "past rosters"
 *   scoringSettings            "Scoring settings"   vs  "scoring rules"
 *   draftHistory               "Draft history"      vs  "draft results"
 *   previousSeasons            "Previous seasons"   vs  "past seasons"
 *   playerIdentityMap          "Player identity map" vs "player matching"
 *
 * 🛑 NOT UNIFIED HERE, AND THE REASON IS THAT IT IS CURRENTLY HARMLESS. These labels reach a
 * user through nothing: `coverageSummary[].label` and the `signals` built from it have no
 * renderer (checked across `components/`, `app/` and `lib/` — `DataFreshnessBanner` is fed from
 * `/api/legacy/transfer`, a different shape). The user-facing sentence comes from
 * `coverageNarrative` below, which is the SHARED derivation.
 *
 * So this is a trap rather than a bug: the moment someone renders `coverageSummary`, the import
 * preview and the post-import banner start describing the same league in two vocabularies. Delete
 * this map and use the shared one — a separate change, because it alters the API response body.
 */
const COVERAGE_LABELS: Record<ImportCoverageKey, string> = {
  leagueSettings: 'League settings',
  currentRosters: 'Current rosters',
  historicalRosterSnapshots: 'Historical rosters',
  scoringSettings: 'Scoring settings',
  playoffSettings: 'Playoff settings',
  currentStandings: 'Standings',
  currentSchedule: 'Schedule',
  draftHistory: 'Draft history',
  tradeHistory: 'Trade history',
  previousSeasons: 'Previous seasons',
  playerIdentityMap: 'Player identity map',
}

const COVERAGE_WEIGHTS: Record<ImportCoverageKey, number> = {
  leagueSettings: 10,
  currentRosters: 15,
  historicalRosterSnapshots: 10,
  scoringSettings: 10,
  playoffSettings: 10,
  currentStandings: 10,
  currentSchedule: 5,
  draftHistory: 10,
  tradeHistory: 10,
  previousSeasons: 5,
  playerIdentityMap: 5,
}

function getCoverageStateScore(state: ImportCoverageState): number {
  switch (state) {
    case 'full':
      return 1
    case 'partial':
      return 0.5
    default:
      return 0
  }
}

function buildDataQuality(normalized: NormalizedImportResult): ImportPreviewDataQuality {
  const rosters = normalized.rosters
  const hasRosters = rosters.length > 0
  const rostersWithPlayers = rosters.filter((r) => (r.player_ids?.length ?? 0) > 0).length
  const rosterCoverage = hasRosters ? Math.round((rostersWithPlayers / rosters.length) * 100) : 0
  const matchupWeeksCovered = normalized.schedule?.length ?? 0
  const coverageSummary = (Object.entries(normalized.coverage) as Array<
    [ImportCoverageKey, NormalizedImportResult['coverage'][ImportCoverageKey]]
  >).map(([key, value]) => ({
    key,
    label: COVERAGE_LABELS[key],
    state: value.state,
    count: value.count ?? null,
    note: value.note ?? null,
    ...(value.pendingHistory ? { pendingHistory: true } : {}),
  }))
  const weightedCoverage = coverageSummary.reduce(
    (total, item) => total + COVERAGE_WEIGHTS[item.key] * getCoverageStateScore(item.state),
    0
  )
  const completenessScore = Math.round(
    Math.max(0, Math.min(100, weightedCoverage))
  )
  const tier: 'FULL' | 'PARTIAL' | 'MINIMAL' =
    completenessScore >= 80 ? 'FULL' : completenessScore >= 50 ? 'PARTIAL' : 'MINIMAL'
  const signals: string[] = coverageSummary.flatMap((item) => {
    if (item.state === 'full' || item.pendingHistory) {
      return []
    }

    const base =
      item.state === 'partial'
        ? `${item.label} is partial`
        : `${item.label} is missing`
    return item.note ? [`${base}: ${item.note}`] : [base]
  })
  return {
    fetchedAt: Date.now(),
    sources: {
      users: rosters.some((r) => r.owner_name && r.owner_name !== 'Unknown'),
      rosters: normalized.coverage.currentRosters.state !== 'missing',
      matchups: normalized.coverage.currentSchedule.state !== 'missing',
      trades: normalized.coverage.tradeHistory.state !== 'missing',
      draftPicks: normalized.coverage.draftHistory.state !== 'missing',
      playerMap: normalized.coverage.playerIdentityMap.state !== 'missing',
      history:
        normalized.coverage.previousSeasons.state !== 'missing' ||
        normalized.coverage.historicalRosterSnapshots.state !== 'missing',
    },
    rosterCoverage,
    matchupWeeksCovered,
    completenessScore: Math.max(0, Math.min(100, completenessScore)),
    tier,
    signals,
    coverageSummary,
    /*
     * The provider comes off the payload rather than a parameter so this cannot be told a
     * different provider than the one that produced the coverage — the sentence names the
     * platform (for example, a provider may omit an older history category), and naming the wrong one would turn
     * an honest limitation into a false accusation about someone else's product.
     */
    coverageNarrative: summarizeImportCoverage(
      normalized.coverage,
      normalized.source.source_provider,
    ),
  }
}

/**
 * Build preview payload for UI from normalized import result.
 */
export function buildImportedLeaguePreview(normalized: NormalizedImportResult): ImportPreviewResponse {
  const leagueSettings = normalized.league as Record<string, unknown>
  const rosterPositions = (leagueSettings.roster_positions as string[]) ?? []
  /*
   * One token per seat. ESPN, Yahoo, MFL and Fantrax store `SLOT:COUNT` pairs ("QB:1", "RB:2"), so
   * every check below that compares slot NAMES must read these, never the raw entries. `rosterPositions`
   * itself is returned unchanged: the re-import diff compares it with what the league stored.
   */
  const isFootballLeague = ['NFL', 'NCAAF'].includes(String(normalized.league.sport ?? '').toUpperCase())
  const slotTokens = expandProviderRosterPositions(rosterPositions).map((token) =>
    // ESPN's superflex is `OP`, Yahoo's `Q/W/R/T`: one name, so superflex is detected for all of them.
    isFootballLeague && footballSlotSpec(token)?.name === 'SUPERFLEX' && token !== 'SUPERFLEX' ? 'SUPER_FLEX' : token,
  )
  /*
   * The reception RATE, not a yes/no: `'half'` used to read as 1, and the preview then showed a
   * half-PPR league as "PPR". `ppr` stays a boolean for existing readers; `scoringLabel` names the rate
   * with the Sleeper mapper's labels.
   */
  const rateOf = (format: unknown) => (format === 'ppr' ? 1 : format === 'half' ? 0.5 : null)
  const ppr =
    (leagueSettings.scoring_settings as Record<string, number>)?.rec ??
    rateOf(normalized.scoring?.scoring_format) ??
    rateOf(normalized.league.scoring) ??
    0
  const superflex = slotTokens.includes('SUPER_FLEX')
  const tep = (leagueSettings.scoring_settings as Record<string, number>)?.bonus_rec_te ?? 0

  const league: ImportPreviewLeague = {
    id: normalized.source.source_league_id,
    name: normalized.league.name,
    sport: normalized.league.sport,
    season: normalized.league.season,
    type: normalized.league.isDynasty ? 'Dynasty' : 'Redraft',
    teamCount: normalized.league.leagueSize,
    playoffTeams: normalized.league.playoff_team_count,
    avatar: normalized.league_branding?.avatar_url ?? null,
    seasonPhase: normalized.source.source_provider === 'fantrax'
      ? normalized.league.status === 'pre_draft'
        ? 'pre_draft'
        : normalized.league.status === 'off_season' ||
            (normalized.league as { fantrax_settings?: { seasonState?: string } }).fantrax_settings?.seasonState === 'complete'
          ? 'offseason'
          : null
      : null,
    settings: {
      ppr: ppr > 0,
      scoringLabel: receptionScoringLabel(ppr) ?? 'Standard',
      superflex,
      tep: tep > 0,
      rosterPositions: rosterPositions.length ? rosterPositions : undefined,
    },
  }
  const mappedFormat = mapImportedLeagueToFormat({
    sport: normalized.league.sport,
    isDynasty: normalized.league.isDynasty,
    scoring: normalized.league.scoring,
    rosterPositions: slotTokens,
    leagueType: typeof leagueSettings.league_type === 'string' ? leagueSettings.league_type : null,
  })
  const resolution = resolveLeagueFormat({
    sport: normalized.league.sport,
    leagueType: mappedFormat.formatId,
    requestedModifiers: mappedFormat.modifiers,
  })
  const intro = getFormatIntroMetadata({
    sport: normalized.league.sport,
    leagueType: mappedFormat.formatId,
    requestedModifiers: mappedFormat.modifiers,
  })
  /*
   * 🛑 AN IMPORTED FOOTBALL LEAGUE KEEPS ITS PROVIDER'S OWN LINEUP (2026-10-27,
   * `importedProviderTemplate` in lib/multi-sport/RosterTemplateService.ts) whenever
   * `importedLineupTemplateSlots` can read every slot. Comparing against the AF DEFAULT starter
   * slots instead told a Sleeper dynasty commissioner "AF does not support this lineup spot yet:
   * Flex (WR/TE)" (reported 2026-11-23) for a slot the imported league honours exactly. Only when the
   * provider lineup is unreadable does the AF default apply — and only then is a slot outside it a
   * real gap.
   */
  const providerLineupKept =
    isFootballLeague &&
    importedLineupTemplateSlots({
      sport: String(normalized.league.sport ?? 'NFL'),
      settings: { roster_positions: rosterPositions, reserve_slots: leagueSettings.reserve_slots, taxi_slots: leagueSettings.taxi_slots },
    }) != null
  const unsupportedPositions = [...new Set(slotTokens)].filter((upper) => {
    if (upper in resolution.roster.starterSlots) return false
    if (['BENCH', 'BN', 'IR', 'RES', 'TAXI', 'SUPER_FLEX', 'SUPERFLEX'].includes(upper)) return false
    // A football provider's own spelling of a slot AF has: ESPN `D/ST`, `BE`, `OP`, Yahoo `W/R/T`.
    const spec = isFootballLeague ? footballSlotSpec(upper) : null
    if (spec && (providerLineupKept || spec.kind !== 'starter' || spec.name in resolution.roster.starterSlots || spec.name === 'SUPERFLEX')) {
      return false
    }
    return true
  })

  const managers: ImportPreviewManager[] = normalized.rosters.map((r) => {
    const teamName = r.team_name?.trim() || r.owner_name
    const identity = resolveImportTeamIdentity(normalized.league.sport, teamName, r.avatar_url)
    return {
      teamName,
      teamAbbreviation: identity.teamAbbreviation,
      teamLogo: identity.teamLogo,
      rosterId: r.source_team_id,
      ownerId: r.source_manager_id,
      username: r.owner_name,
      displayName: r.owner_name,
      managerAvatar: r.avatar_url,
      avatar: r.avatar_url,
      wins: r.wins,
      losses: r.losses,
      ties: r.ties,
      pointsFor: r.points_for.toFixed(2),
      rosterSize: r.player_ids?.length ?? 0,
      starters: r.starter_ids ?? [],
      players: r.player_ids ?? [],
      reserve: r.reserve_ids ?? [],
      taxi: r.taxi_ids ?? [],
      ...(r.is_commissioner === true || r.is_co_commissioner === true ? { isCommissionerTeam: true } : {}),
    }
  })

  return {
    dataQuality: buildDataQuality(normalized),
    league,
    managers,
    rosterPositions,
    formatSummary: {
      detectedFormat: resolution.format.label,
      modifiers: mappedFormat.modifiers.map((modifier) => modifier.replace(/_/g, ' ')),
      mappedScoringSettingsCount: normalized.scoring?.rules.length ?? 0,
      mappedRosterSlotCount: rosterPositions.length,
      unsupportedPositions,
      introVideo: intro.introVideo,
      formatCardLabel: intro.title,
    },
    playerMap: normalized.player_map ?? {},
    draftPickCount: normalized.draft_picks?.length ?? 0,
    transactionCount: normalized.transactions?.length ?? 0,
    matchupWeeks: normalized.schedule?.length ?? 0,
    source: normalized.source,
    reviewFacts: buildImportReviewFacts(normalized),
  }
}

function finiteOrNull(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

/** Pure projection of the normalized league onto the fields the review screen shows. */
export function countTradedPicks(normalized: Pick<NormalizedImportResult, 'league' | 'source' | 'traded_picks'>) {
  const picks = normalized.traded_picks ?? []
  if (normalized.source.source_provider !== 'sleeper') return picks.filter(p => p.traded !== false).length
  const years = upcomingDraftSeasons({ leagueSeason: Number(normalized.league.season), status: normalized.league.status })
  const owners = new Map<string, boolean>()
  for (const p of picks) {
    if (!years.includes(p.season)) continue
    owners.set([p.season, p.round, p.original_roster_id].join(':'), p.traded !== false && p.current_owner_roster_id !== p.original_roster_id)
  }
  return [...owners.values()].filter(Boolean).length
}

function buildImportReviewFacts(normalized: NormalizedImportResult): ImportReviewFacts {
  const l = normalized.league as NormalizedImportResult['league'] & Record<string, unknown>
  const rawType = l.league_type ?? l.sleeper_league_type
  return {
    rosterSize: finiteOrNull(l.rosterSize),
    regularSeasonLength: finiteOrNull(l.regular_season_length),
    playoffStartWeek: finiteOrNull(l.playoff_start_week),
    playoffTeamCount: finiteOrNull(l.playoff_team_count),
    isDynasty: Boolean(l.isDynasty),
    // Only the provider's own keeper flag. `max_keepers` is >= 1 on every imported Sleeper league
    // (see the note on `is_keeper` in types.ts), so it cannot say "keeper league".
    isKeeper: l.is_keeper === true,
    maxKeepers: l.is_keeper === true ? finiteOrNull(l.max_keepers) : null,
    rawLeagueType: rawType == null ? null : String(rawType),
    scoringFormat: normalized.scoring?.scoring_format ?? (typeof l.scoring === 'string' ? l.scoring : null),
    leagueScoring: typeof l.scoring === 'string' ? l.scoring : null,
    scoringRuleCount: normalized.scoring?.rules.length ?? 0,
    waiverType: typeof l.waiver_type === 'string' ? l.waiver_type : l.waiver_type == null ? null : String(l.waiver_type),
    faabBudget: finiteOrNull(l.faab_budget),
    tradeDeadlineWeek: finiteOrNull(l.trade_deadline_week),
    taxiSlots: finiteOrNull(l.taxi_slots),
    reserveSlots: finiteOrNull(l.reserve_slots),
    orphanTeamIds: normalized.rosters
      .filter((r) => r.is_orphan === true || !String(r.owner_name ?? '').trim())
      .map((r) => r.source_team_id),
    failedRosterTeamIds: normalized.rosters.filter((r) => r.fetch_status === 'failed').map((r) => r.source_team_id),
    // Fantrax lists untraded picks too (`traded: false`); only the moved ones are "traded picks".
    tradedPickCount: countTradedPicks(normalized),
    standingsCount: normalized.standings?.length ?? 0,
    providerStatus: typeof l.status === 'string' ? l.status : null,
  }
}
