/**
 * Canonical types for external league import mapping. Normalized output maps to AF entities
 * with source tracking for sync and history.
 */

import type { SettingsSnapshot } from '@/lib/league-contract/types'

export const IMPORT_PROVIDERS = ['sleeper', 'espn', 'yahoo', 'fantrax', 'mfl', 'fleaflicker'] as const
export type ImportProvider = (typeof IMPORT_PROVIDERS)[number]

/** Which side of a C2C import a source covers. */
export type C2CImportSide = 'pro' | 'college'

/** One source in a multi-source (e.g. C2C) import job. */
export interface C2CImportSource {
  side: C2CImportSide
  provider: ImportProvider
  sourceId: string
  /** Commissioner depth: 'all' imports full rosters; a number caps per-team spots. */
  rosterDepth: number | 'all'
}

export interface SourceTracking {
  source_provider: ImportProvider
  source_league_id: string
  source_season_id?: string | null
  import_batch_id?: string | null
  imported_at: string
}

/** Normalized league settings shape (maps to League.settings + League fields). */
export interface NormalizedLeagueSettings {
  name: string
  sport: string
  season: number | null
  leagueSize: number
  rosterSize: number | null
  scoring: string | null
  isDynasty: boolean
  /** Phase OS-C5: the provider's own real league status (e.g. Sleeper's `pre_draft`/`drafting`/
   * `in_season`/`complete`), when the provider's API supplies one. `null`/absent when the provider
   * genuinely doesn't report a status — never a fabricated default. See
   * `docs/os/SLEEPER_IMPORT_VISIBILITY_AUDIT.md` for why this field's previous absence (dropped by
   * every provider mapper despite `League.status` existing in the schema) silently hid real leagues
   * from `lib/leagues/leagueListFilter.ts`'s "no status" exclusion heuristic. */
  status?: string | null
  /** Provider-reported current matchup period, persisted for live/final score boundaries. */
  current_week?: number
  playoff_team_count?: number
  regular_season_length?: number
  schedule_unit?: string
  matchup_frequency?: string
  /**
   * Waiver type canonicalized to AF vocabulary ('faab' | 'rolling' | 'off').
   * Producers map from provider-native enums (Sleeper `settings.waiver_type` int → string).
   */
  waiver_type?: string
  faab_budget?: number | null
  /**
   * Tier 0 fields — populated by provider mappers when the source exposes them,
   * consumed by the canonical normalizer + persistence layer. All optional; `undefined`
   * leaves the corresponding League column at its Prisma default. Types match the
   * eventual column types (int / bool) so the persistence layer can pass them through
   * without additional coercion.
   */
  waiver_bid_min?: number
  playoff_start_week?: number
  playoff_teams?: number
  playoff_round_type?: number
  playoff_seed_type?: number
  playoff_reseed?: boolean
  division_count?: number
  trade_deadline_week?: number
  trade_review_days?: number
  pick_trading?: boolean
  reserve_slots?: number
  taxi_slots?: number
  taxi_years?: number
  taxi_allow_vets?: boolean
  taxi_deadline_week?: number
  max_keepers?: number
  /**
   * True only for a league the PROVIDER reports as keeper (Sleeper `settings.type === 1`).
   *
   * ⚠ NOT DERIVABLE FROM `max_keepers`. That field is >= 1 on every imported Sleeper league in
   * production — dynasty, redraft, guillotine and survivor alike — so it cannot separate a
   * keeper league from any other. This flag exists because the provider's own type code is the
   * only thing that can, and it is otherwise discarded at import.
   */
  is_keeper?: boolean
  /** Sleeper's raw `settings.type` (0 redraft, 1 keeper, 2 dynasty, 3 Chopped/guillotine); absent when Sleeper sent none. */
  sleeper_league_type?: number
  sleeper_keeper_window?: { previousLeagueId: string | null; deadline: string | number | null; draftStartsAt: number | null }
  /**
   * The first NFL week the league scores (Sleeper `settings.start_week`). A league that starts after
   * week 1 — a mid-season or tournament-stage redraft — scores only part of the season, which the
   * draft engine uses as its scoring window (lib/shared-services/draft/DraftContextAssembler.ts).
   */
  start_week?: number
  /** ESPN's raw keeper count, only when ESPN sent a number (see EspnAdapter `espnKeeperCount`). */
  espn_keeper_count?: number
  /**
   * Sleeper's own waiver-schedule settings, exactly as Sleeper sent them — present only for a
   * Sleeper import that carried at least one. `daily_waivers_hour` is the Pacific run hour
   * (measured, contracts/sleeper/GAPS.md S-06); ⚠ `waiver_day_of_week`'s weekday is UNRESOLVED
   * (S-05) except the measured `2` = Wednesday — never convert it by arithmetic. Read `lib/waivers/sleeperWaiverSchedule.ts` for a schedule a screen
   * can show.
   */
  sleeper_waiver_schedule?: {
    waiver_day_of_week?: number
    daily_waivers?: number
    daily_waivers_hour?: number
    waiver_clear_days?: number
  }
  /**
   * The provider's own best-ball flag (Sleeper `settings.best_ball`). The Sleeper mapper writes
   * 1 or 0 (#1371); read it with `lineupMode.isBestBallSettings`, never by truthiness of a name.
   *
   * ⚠ DROPPED AT IMPORT UNTIL 2026-09-27: 0 of 344 Sleeper 2026 NFL leagues carried it while
   * 43 NFL leagues were named best ball, so every lineup surface treated them as set-your-own
   * lineups. Persisted into `League.settings.best_ball` by the settings spread and onto
   * `League.bestBallMode` by `buildTier0LeagueColumnPatch`.
   *
   * Absent leaves existing settings intact (#1372). ⚠ ONE declaration: #1372 and #1373 each added
   * this field (`boolean` and `0 | 1 | boolean`) and a clean merge kept both — a duplicate
   * identifier. The wider type stands; `boolean` is a subset of it.
   */
  best_ball?: 0 | 1 | boolean
  reserve_allow_cov?: boolean
  reserve_allow_sus?: boolean
  reserve_allow_out?: boolean
  reserve_allow_na?: boolean
  reserve_allow_dnr?: boolean
  reserve_allow_doubtful?: boolean
  [key: string]: unknown
}

/** Normalized roster/team (maps to Roster + LeagueTeam). */
export interface NormalizedRoster {
  source_team_id: string
  source_manager_id: string
  /** Provider manager ids that share this team with its owner (Sleeper `co_owners`). */
  co_owner_ids?: string[]
  owner_name: string
  team_name: string
  avatar_url: string | null
  is_commissioner?: boolean
  is_co_commissioner?: boolean
  is_orphan?: boolean
  wins: number
  losses: number
  ties: number
  points_for: number
  points_against?: number
  player_ids: string[]
  starter_ids: string[]
  /**
   * The slot each starter is in, keyed by player id, for a provider whose league template cannot
   * be aligned to `starter_ids` (ESPN — see `startingSlotTemplate`). Stored as
   * `playerData.starter_slot_by_id`; read by `storedStarterSlotLabels`. Omit when unknown.
   */
  starter_slot_by_id?: Record<string, string>
  /**
   * INJURED RESERVE ONLY — never the bench.
   *
   * 🛑 THERE IS NO `bench_ids`, AND THAT IS WHY THIS KEEPS GOING WRONG. The bench
   * is DERIVED everywhere it is shown — `players − starters − reserve − taxi`, in
   * `SleeperLeagueCreationBootstrapService`, `lib/core-app/myTeam.ts` and
   * `lib/data/league-home.ts` alike — and `reserve_ids` is rendered as the
   * "Injured Reserve" section. So an adapter that files bench players here does
   * not just mislabel a list: it empties the bench and tells a manager his
   * healthy players are hurt.
   *
   * Every non-Sleeper adapter had done exactly that. Measured on production
   * 2026-09-04: ESPN rosters averaged 4.2 of 9.3 players in `reserve` (45%) with
   * `lineup_sections.bench` empty on every sampled roster, Fantrax 29 of 39;
   * Sleeper, which reports real IR, averaged 0.4 of 22.3.
   *
   * A provider that cannot distinguish IR from the bench must send `[]` here, not
   * its non-starters.
   */
  reserve_ids?: string[]
  taxi_ids?: string[]
  devy_ids?: string[]
  faab_remaining?: number | null
  waiver_priority?: number | null
  /**
   * The week the PROVIDER chopped this team in a chopped (guillotine) league — Sleeper's
   * `roster.settings.eliminated`. Absent while the team is alive, and on every provider that does not
   * report one. The sync mirrors it onto `RedraftRoster.isEliminated` (lib/import-os/collector/
   * importedChops.ts); AllFantasy never decides an imported league's chop itself.
   */
  eliminated_week?: number | null
  /**
   * Whether this team's player lists are an OBSERVATION or a PLACEHOLDER — IMP-04.
   *
   * 🛑 AN EMPTY ARRAY ANSWERS TWO COMPLETELY DIFFERENT QUESTIONS AND THE WRITER CANNOT
   * TELL THEM APART WITHOUT THIS. `fetched` means the provider was asked and answered:
   * an empty `player_ids` is then a real, empty roster and may replace stored rows.
   * `failed` means the request rejected and these arrays are filler — the team's
   * last-good roster must be preserved and the league must not be called fully current.
   *
   * ⚠ OPTIONAL, AND ABSENT MEANS `fetched`. Adapters that have no partial-failure mode
   * do not set it, and defaulting the other way would make every one of them look
   * unreliable — which would train readers to ignore the field.
   */
  fetch_status?: 'fetched' | 'failed'
}

/** Normalized scoring (maps to AF scoring template or settings). */
export interface NormalizedScoring {
  /**
   * The league's scoring format, or `null` when the provider did not say and it cannot be
   * derived from the rules.
   *
   * ⚠ NULLABLE ON PURPOSE. It was `string`, and the only way to satisfy that for a provider
   * that stays silent is to invent a value — which MFL did, assigning "standard" to every
   * NFL league that did not describe itself. A null flows into the import coverage block as
   * missing scoring and the dashboard says so; a fabricated "standard" is indistinguishable
   * from a measured one.
   */
  scoring_format: string | null
  /**
   * ⚠ `positions` IS WHAT KEEPS A POSITION-DEPENDENT RULE FROM COLLAPSING. MFL prices the
   * same stat differently by position (a reception is 0.5 for RB, 1.0 for WR, 1.5 for TE),
   * and a rule list keyed only on `stat_key` cannot express that — the canonical normalizer
   * had no choice but to let the last rule win, silently repricing every RB and WR.
   * Absent or empty means the rule applies to every position, which is the common case.
   */
  rules: Array<{
    stat_key: string
    points_value: number
    multiplier?: number
    positions?: string[]
    /**
     * The provider's own human-readable name for this rule, when it ships one.
     *
     * 🛑 THIS IS THE ONLY THING THAT CAN RESOLVE AN MFL RULE, AND IT WAS BEING DROPPED.
     * `ScoringKeyAliasResolver` maps MFL deliberately by NAME rather than by code — there is no
     * evidence base for an MFL code table and guessing one "silently mis-scores every player in
     * the league" (see `MFL_STAT_NAME_TO_SLEEPER_KEY`). `MflScoringRuleRaw` parses the name; the
     * adapter then discarded it, so `resolveProviderScoringStatKey` was never given the one input
     * it needs and every `mfl_stat_<code>` fell through unresolved. The careful map could not fire.
     *
     * ⚠ OPTIONAL, AND ABSENT MUST STAY UNRESOLVED. A rule with no name resolves to null and keeps
     * its provider key — visibly unmatched rather than guessed. That is the same bar the resolver
     * sets and this field must not be used to relax it.
     */
    stat_name?: string | null
  }>
  raw?: Record<string, unknown>
}

/** Normalized matchup (one week). */
export interface NormalizedMatchup {
  week: number
  season: number
  matchups: Array<{
    roster_id_1: string
    roster_id_2: string
    points_1?: number
    points_2?: number
  }>
}

/** Normalized draft pick. */
export interface NormalizedDraftPick {
  round: number
  pick_no: number
  source_roster_id: string
  source_player_id: string
  season?: number | null
  source_draft_id?: string | null
  player_name?: string | null
  position?: string | null
  team?: string | null
}

/** Normalized transaction (waiver/trade). */
export interface NormalizedTransaction {
  /** Preserve ESPN message type, direction and bid details for the shared transaction writer. */
  espn_transaction?: import('./adapters/espn/types').EspnImportTransaction
  /** Provider completion time, separate from proposal creation. */
  completed_at?: string
  source_transaction_id: string
  type: 'waiver' | 'trade' | 'free_agent' | 'drop' | 'commissioner'
  status: string
  created_at: string
  /** Provider-reported status change time; distinct from when a trade was proposed. */
  status_updated_at?: string
  adds?: Record<string, string>
  drops?: Record<string, string>
  roster_ids: string[]
  draft_picks?: unknown[]
  /**
   * FAAB moved between rosters in a TRADE, when the provider stated it (`sleeperTradeWaiverBudget`). Absent = not read.
   * Only Sleeper fills it today.
   */
  waiver_budget?: Array<{ sender: string; receiver: string; amount: number }>
  /**
   * Scoring week the transaction belongs to, stamped from the FETCH LOOP rather than read off the
   * payload. Sleeper's transactions endpoint is per-week (`/league/{id}/transactions/{week}`), so
   * the week is authoritative at the call site and needs no field on the provider's response.
   *
   * ⚠ IT IS OPTIONAL BECAUSE ONLY SLEEPER CARRIES IT TODAY. ESPN, Fantrax, MFL and Yahoo build
   * this type too, and none of them fetches per week; a required field would make them all lie by
   * defaulting to 0. `persistLiveTrades` treats an absent week as unknown and writes 0, which is
   * what the historical importer already stores for a trade whose week it could not establish.
   */
  week?: number
  /** Explicit provider lifecycle observations, when its feed exposes them. */
  lifecycle_events?: Array<{ stage: string; occurred_at: string; team_id?: string | null; description?: string | null }>
}

/**
 * Block F — normalized future traded draft pick.
 *
 * Maps to `future_draft_picks` (persistence). Field semantics preserve Sleeper's
 * ownership chain, which is the single most valuable dynasty asset outside of
 * players themselves.
 *
 * Roster IDs are provider-native strings (Sleeper "1".."12"), matching
 * `league_teams.externalId`. `previous_owner_roster_id` is optional because
 * `future_draft_picks` has no dedicated column for it (schema limitation) — the
 * persistence layer drops this field with a documented gap. Kept on the normalized
 * type so a future schema addition can wire it up without a mapper rewrite.
 */
export interface NormalizedTradedPick {
  season: number
  round: number
  original_roster_id: string
  current_owner_roster_id: string
  previous_owner_roster_id?: string
  /**
   * Whether the pick has changed hands. Absent means true: Sleeper and MFL list only moved picks.
   * Fantrax lists every pick with its holder, so its untraded picks carry `false` and are stored
   * as the team's own.
   */
  traded?: boolean
}

/**
 * A future pick the provider POSITIVELY reports as held by its original team.
 *
 * Exists for the traded-back case. `future_draft_picks` holds a row only for a
 * pick that has left its original roster, and nothing ever removed one — so a
 * pick traded away and later traded home kept showing its old holder forever.
 * A provider that lists every pick (Fantrax, MFL) can say "this one is home",
 * and that is what clears the stale row.
 */
export interface NormalizedReturnedPick {
  season: number
  round: number
  original_roster_id: string
}

/** Title-game result for one season, in the adapter's own team id space. */
interface NormalizedSeasonPlacement {
  champion_source_team_id: string | null
  runner_up_source_team_id: string | null
  /**
   * How the title game was identified — see `sleeper/bracketPlacements.ts`. `last_team_standing`: a Guilly league has
   * no title game, and the one team never chopped won (lib/guillotine/lastTeamStanding.ts).
   */
  source: 'placement' | 'inferred' | 'none' | 'last_team_standing'
}

/** Normalized standings entry. */
export interface NormalizedStandingsEntry {
  source_team_id: string
  rank: number
  wins: number
  losses: number
  ties: number
  points_for: number
  points_against?: number
}

export type ImportCoverageState = 'full' | 'partial' | 'missing'

export interface ImportCoverageBucket {
  /** Preview has current-season data only. Previous seasons load after confirmation. */
  pendingHistory?: boolean
  state: ImportCoverageState
  count?: number | null
  note?: string | null
}

export interface ImportCoverage {
  leagueSettings: ImportCoverageBucket
  currentRosters: ImportCoverageBucket
  historicalRosterSnapshots: ImportCoverageBucket
  scoringSettings: ImportCoverageBucket
  playoffSettings: ImportCoverageBucket
  currentStandings: ImportCoverageBucket
  currentSchedule: ImportCoverageBucket
  draftHistory: ImportCoverageBucket
  tradeHistory: ImportCoverageBucket
  previousSeasons: ImportCoverageBucket
  playerIdentityMap: ImportCoverageBucket
}

export type ImportCoverageKey = keyof ImportCoverage

/** Full normalized import result. */
export interface NormalizedImportResult {
  source: SourceTracking
  league: NormalizedLeagueSettings
  /**
   * When set, the importing user's team in this league (matches `NormalizedRoster.source_team_id`).
   * Used to populate `League.import_*` rank fields for non-Sleeper providers.
   */
  viewer_source_team_id?: string | null
  /**
   * The AllFantasy account whose stored credential this read used, stamped by
   * `runImportedLeagueNormalizationPipeline` and by nothing else.
   *
   * `viewer_source_team_id` is THAT account's team and nobody else's. A background sync reads a
   * league with one importing user's credential and applies the result to the league whoever is in
   * it, so "the viewer's team" means nothing without knowing whose read it was.
   */
  read_as_user_id?: string | null
  /** Yahoo only: which of Yahoo's signals named the viewer's team. Diagnostic; nothing decides on it. */
  viewer_signal?: string | null
  rosters: NormalizedRoster[]
  scoring: NormalizedScoring | null
  schedule: NormalizedMatchup[]
  draft_picks: NormalizedDraftPick[]
  /** Fresh draft lifecycle observations when the provider exposes them. */
  drafts?: Array<{ source_draft_id: string; status: string; start_time?: number }>
  /**
   * Block F — future traded draft picks (Sleeper `/league/{id}/traded_picks`).
   * Absent = provider does not expose traded picks; empty array = provider
   * exposes them but no picks are currently in a traded state.
   */
  traded_picks?: NormalizedTradedPick[]
  /**
   * Future picks the provider reports as back with (or never having left) their
   * original team. Absent = the provider cannot say — Sleeper's `/traded_picks`
   * lists moved picks only, so silence about a pick there proves nothing and no
   * stored row is ever cleared on its account.
   */
  returned_picks?: NormalizedReturnedPick[]
  /**
   * Who won the season's title and who lost it, from the provider's own playoff
   * result — NOT from `standings`. Absent = the adapter has no such result (season
   * not over, provider does not expose it, or the fetch failed); a present object
   * with null ids = the result exists and names nobody yet.
   */
  season_placement?: NormalizedSeasonPlacement | null
  transactions: NormalizedTransaction[]
  standings: NormalizedStandingsEntry[]
  /**
   * `external_ids` is OPTIONAL and additive — a provider that exposes a foreign player-id
   * space (today: Fleaflicker, via `external_id_type=SPORTRADAR`) records it here, and
   * `DefaultExternalIdentityMapper` copies it onto the player's identity mapping. Every
   * provider that does not set it is unaffected.
   */
  player_map: Record<
    string,
    { name: string; position: string; team: string; external_ids?: ExternalIdentityMapping['external_ids'] }
  >
  identity_mappings?: ExternalIdentityMapping[]
  league_branding?: { avatar_url?: string | null; name?: string }
  previous_seasons?: Array<{ season: string; source_league_id: string }>
  coverage: ImportCoverage
  /** Fetches that failed after exhausting retries during ingestion — distinct from ImportCoverage's "no data was returned" states. */
  fetch_warnings?: ImportWarningRecord[]
  /**
   * Phase 2.4 (§5) — non-fatal source-fetch failures forwarded from the provider
   * fetch layer (e.g. Sleeper `SleeperImportPayload.fetchWarnings`). The canonical
   * normalizer folds these into `CanonicalImportBundle.warnings`, which the commit
   * layer already persists as `ImportWarning` records — so an incomplete import is
   * surfaced, never silently marked complete. Absent = every resource fetched cleanly.
   */
  fetchWarnings?: string[]
}

/** Identity mapping: source id -> AF canonical id or stable key. */
export interface ExternalIdentityMapping {
  source_provider: ImportProvider
  source_id: string
  entity_type: 'player' | 'manager' | 'team' | 'league'
  af_id?: string | null
  stable_key?: string
  /**
   * Foreign ids the provider supplied for this entity, keyed by id space. CARRIED, NOT
   * RESOLVED — persistence stores them in `ExternalEntityMapping.metadata` and does not
   * touch `af_id`/`internalId`.
   *
   * ⚠ WHY NOT RESOLVE `af_id` FROM `sportradar` HERE: nothing in `lib/` or `app/` reads
   * `ExternalEntityMapping` today (zero find/count sites, measured 2026-09-12), so a
   * resolved `internalId` has no consumer; the mapper interface says `internalId` links to
   * `PlayerIdentityMap`, a different id space from `Player.id`; and one Sportradar id is
   * known to sit on TWO `Player` rows (Ronald Jones RB), so "resolve" is ambiguous for at
   * least one player. Store the id; let a resolver with a real consumer decide.
   */
  external_ids?: { sportradar?: string }
}

type ImportWarningSeverity = 'info' | 'warn' | 'error'

export interface ImportWarningRecord {
  code: string
  message: string
  severity: ImportWarningSeverity
  metadata?: Record<string, unknown>
}

/**
 * Canonical AllFantasy bundle — aligns imported leagues with native `SettingsSnapshot` + `conceptRules`.
 */
/** Deterministic flags derived from normalized payload (for UI + downstream engines). */
export interface DerivedImportFlags {
  idp: boolean
  salaryCap: boolean
  devy: boolean
  c2c: boolean
  bestBall: boolean
  dynasty: boolean
  tournament: boolean
}

/** Canonical import provenance — mirrors league `platform` / `platformLeagueId` intent. */
export interface ImportMetadataBundle {
  importSource: ImportProvider
  externalLeagueId: string
  externalSeasonId?: string | null
  importBatchId?: string | null
  normalizedAt: string
  normalizationVersion: string
}

export interface CanonicalImportBundle {
  settingsSnapshot: SettingsSnapshot
  inferredConcept: string
  inferredLeagueType: string
  scoringPresetId: string
  draftType: string
  presetKey: string | null
  leagueTypeColumn: string | null
  /**
   * False when `leagueTypeColumn` is the "we could not tell" fallback rather than a
   * classification. Both update paths refuse to overwrite a stored `leagueType` with an
   * unconfident value — see `inferLeagueConceptFromNormalized`.
   */
  leagueTypeConfident: boolean
  derivedFlags: DerivedImportFlags
  importMetadata: ImportMetadataBundle
  warnings: ImportWarningRecord[]
  reviewRequired: boolean
  reviewReasons: string[]
  meta: {
    provider: ImportProvider
    sourceLeagueId: string
    confidence: Record<string, number>
  }
}
