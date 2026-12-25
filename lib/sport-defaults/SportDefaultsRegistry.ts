/**
 * Central registry of per-sport defaults: league, roster, scoring, draft, waiver.
 * Single source of truth for backend and shared config; league creation loads from here.
 */
import type {
  SportType,
  LeagueDefaults,
  RosterDefaults,
  ScoringDefaults,
  DraftDefaults,
  WaiverDefaults,
  TeamMetadataDefaults,
} from './types'
import { SPORT_TYPES } from './types'
import { getRosterOverlayForVariant } from './LeagueVariantRegistry'
import { getTeamMetadataForSport } from '@/lib/sport-teams/SportTeamMetadataRegistry'
import { supportsIdpLeagueSport } from '@/lib/sport-scope'
import { DAILY_SPORT_SEASON_SHAPE } from '@/lib/sportConfig/dailySportSeasonShape'
import { getCanonicalRedraftStarterSlots, redraftTeamDefenseEnabled } from '@/lib/league-concepts/redraftDefaults'
import { NBA_SLOT_MAP, resolveNbaRosterTemplate } from '@/lib/nba-roster/NbaRosterTemplates'
import {
  DAILY_REDRAFT_ROSTER_LAYOUTS,
  DAILY_REDRAFT_WAIVER_PROCESSING_DAYS,
  dailyRedraftDraftableRosterSize,
  dailyRedraftFlexDefinitions,
  dailyRedraftReserveCount,
  dailyRedraftStarterSlots,
  type DailyRedraftSport,
} from '@/lib/sportConfig/dailySportRedraftRoster'

export const SPORT_DEFAULTS_CORE_REGISTRY_VERSION = '2026-03-20.1'

export function getSupportedSportDefaultsSports(): SportType[] {
  return [...SPORT_TYPES]
}

const LEAGUE_DEFAULTS: Record<SportType, LeagueDefaults> = {
  NFL: {
    sport_type: 'NFL',
    default_league_name_pattern: 'My NFL League',
    default_team_count: 12,
    default_playoff_team_count: 6,
    default_regular_season_length: 18,
    default_matchup_unit: 'week',
    default_trade_deadline_logic: 'week_based',
  },
  NBA: {
    sport_type: 'NBA',
    default_league_name_pattern: 'My NBA League',
    default_team_count: 12,
    default_playoff_team_count: 6,
    default_regular_season_length: DAILY_SPORT_SEASON_SHAPE.NBA.totalWeeks,
    default_matchup_unit: 'week',
    default_trade_deadline_logic: 'week_based',
  },
  MLB: {
    sport_type: 'MLB',
    default_league_name_pattern: 'My MLB League',
    default_team_count: 12,
    default_playoff_team_count: 6,
    default_regular_season_length: DAILY_SPORT_SEASON_SHAPE.MLB.totalWeeks,
    default_matchup_unit: 'week',
    default_trade_deadline_logic: 'week_based',
  },
  NHL: {
    sport_type: 'NHL',
    default_league_name_pattern: 'My NHL League',
    default_team_count: 12,
    default_playoff_team_count: 6,
    default_regular_season_length: DAILY_SPORT_SEASON_SHAPE.NHL.totalWeeks,
    default_matchup_unit: 'week',
    default_trade_deadline_logic: 'week_based',
  },
  NCAAF: {
    sport_type: 'NCAAF',
    default_league_name_pattern: 'My NCAA Football League',
    default_team_count: 12,
    default_playoff_team_count: 6,
    default_regular_season_length: 15,
    default_matchup_unit: 'week',
    default_trade_deadline_logic: 'week_based',
  },
  NCAAB: {
    sport_type: 'NCAAB',
    default_league_name_pattern: 'My NCAA Basketball League',
    default_team_count: 12,
    default_playoff_team_count: 6,
    default_regular_season_length: 18,
    default_matchup_unit: 'week',
    default_trade_deadline_logic: 'week_based',
  },
  SOCCER: {
    sport_type: 'SOCCER',
    default_league_name_pattern: 'My Soccer League',
    default_team_count: 12,
    default_playoff_team_count: 6,
    default_regular_season_length: 38,
    default_matchup_unit: 'week',
    default_trade_deadline_logic: 'week_based',
  },
}

/**
 * NFL/NCAAF default starters are DERIVED from the redraft contract
 * (`lib/league-concepts/redraftDefaults.ts`), never restated here: QB, RB×2, WR×2, TE, FLEX, K, DST —
 * and no team defense for NCAAF (see `redraftTeamDefenseEnabled`). This registry and every consumer of
 * it (RosterDefaultsRegistry, RosterTemplateService, SportRulesEngine, league/roster-defaults) speak
 * the FLEX / DST vocabulary, so the contract's FLX / DEF keys are respelled on the way in.
 *
 * ffb371161 restated a cut lineup (QB, RB, WR×2, TE, DEF) here while redraftDefaults went back to the
 * full one, and the two disagreed for four months. Deriving is what stops that recurring.
 */
function footballStarterSlots(sport: 'NFL' | 'NCAAF'): Record<string, number> {
  const canonical = getCanonicalRedraftStarterSlots({ defenseEnabled: redraftTeamDefenseEnabled(sport) })
  const out: Record<string, number> = {}
  for (const [slot, count] of Object.entries(canonical)) {
    out[slot === 'FLX' ? 'FLEX' : slot === 'DEF' ? 'DST' : slot] = count
  }
  return out
}

const FOOTBALL_FLEX_DEFINITIONS: RosterDefaults['flex_definitions'] = [
  { slotName: 'FLEX', allowedPositions: ['RB', 'WR', 'TE'] },
  { slotName: 'SUPERFLEX', allowedPositions: ['QB', 'RB', 'WR', 'TE'] },
]

/** A daily sport's base roster IS its redraft layout — derived, never restated. */
function dailyRosterDefaults(sport: DailyRedraftSport): RosterDefaults {
  const layout = DAILY_REDRAFT_ROSTER_LAYOUTS[sport]
  return {
    sport_type: sport,
    starter_slots: dailyRedraftStarterSlots(layout),
    bench_slots: layout.benchSlots,
    IR_slots: dailyRedraftReserveCount(layout),
    taxi_slots: 0,
    devy_slots: 0,
    flex_definitions: dailyRedraftFlexDefinitions(layout),
  }
}

const ROSTER_DEFAULTS: Record<SportType, RosterDefaults> = {
  NFL: {
    sport_type: 'NFL',
    starter_slots: footballStarterSlots('NFL'),
    bench_slots: 6,
    IR_slots: 1,
    taxi_slots: 0,
    devy_slots: 0,
    flex_definitions: FOOTBALL_FLEX_DEFINITIONS,
  },
  // NBA / MLB / NHL: the one redraft layout per sport (lib/sportConfig/dailySportRedraftRoster.ts).
  NBA: dailyRosterDefaults('NBA'),
  MLB: dailyRosterDefaults('MLB'),
  NHL: dailyRosterDefaults('NHL'),
  NCAAF: {
    sport_type: 'NCAAF',
    starter_slots: footballStarterSlots('NCAAF'),
    bench_slots: 8,
    IR_slots: 1,
    taxi_slots: 0,
    devy_slots: 0,
    flex_definitions: FOOTBALL_FLEX_DEFINITIONS,
  },
  NCAAB: {
    sport_type: 'NCAAB',
    // The roster editor's NCAAB redraft template (resolveNcaabRosterTemplate('redraft')): what Settings
    // shows as the default and what the lineup rules enforce. Creation used to write 1 UTIL, 4 BN, 1 IR.
    starter_slots: { G: 2, F: 2, C: 1, UTIL: 3 },
    bench_slots: 5,
    IR_slots: 2,
    taxi_slots: 0,
    devy_slots: 0,
    flex_definitions: [{ slotName: 'UTIL', allowedPositions: ['G', 'F', 'C', 'PG', 'SG', 'SF', 'PF'] }],
  },
  SOCCER: {
    sport_type: 'SOCCER',
    // The roster editor's soccer redraft template (resolveSoccerRosterTemplate('redraft')): a 3-4-3 XI.
    // Creation used to write 4-4-2 plus a UTIL, which neither Settings nor the lineup rules knew.
    starter_slots: { GKP: 1, DEF: 3, MID: 4, FWD: 3 },
    bench_slots: 4,
    IR_slots: 1,
    taxi_slots: 0,
    devy_slots: 0,
    // No UTIL by default; this is what a UTIL the commissioner adds in Settings accepts.
    flex_definitions: [{ slotName: 'UTIL', allowedPositions: ['GKP', 'DEF', 'MID', 'FWD'] }],
  },
}

/**
 * NBA Devy, read from the template a new league SAVES (`<sport>_roster_config`), which its draft room, lineups,
 * waivers and roster limit all use. This file listed its own shape until 2026-12-24 (7 starters, 10 bench, 5 devy
 * against a saved 11, 6 and 8), so a league was drafted on one shape and played on the other.
 */
function nbaDevyRosterDefaults(): RosterDefaults {
  const slots = resolveNbaRosterTemplate('devy').slots
  const starters = Object.entries(slots).filter(([key, count]) => count > 0 && ['offense', 'flex'].includes(NBA_SLOT_MAP.get(key)?.category ?? ''))
  return {
    sport_type: 'NBA',
    starter_slots: Object.fromEntries(starters),
    bench_slots: slots.BN ?? 0,
    IR_slots: slots.IL ?? 0,
    taxi_slots: slots.TAXI ?? 0,
    devy_slots: slots.DEVY ?? 0,
    flex_definitions: starters
      .filter(([key]) => NBA_SLOT_MAP.get(key)?.category === 'flex')
      .map(([slotName]) => ({ slotName, allowedPositions: [...NBA_SLOT_MAP.get(slotName)!.eligiblePositions] })),
  }
}

/** Devy Dynasty roster defaults by sport (PROMPT 2/6). Football devy uses NCAAF prospect pools. */
const DEVY_DYNASTY_ROSTER_DEFAULTS: Record<'NFL' | 'NCAAF' | 'NBA', RosterDefaults> = {
  NFL: {
    sport_type: 'NFL',
    starter_slots: { QB: 1, RB: 2, WR: 3, TE: 1, FLEX: 2, SUPER_FLEX: 1 },
    bench_slots: 12,
    IR_slots: 3,
    taxi_slots: 6,
    devy_slots: 6,
    flex_definitions: [
      { slotName: 'FLEX', allowedPositions: ['RB', 'WR', 'TE'] },
      { slotName: 'SUPER_FLEX', allowedPositions: ['QB', 'RB', 'WR', 'TE'] },
    ],
  },
  NCAAF: {
    sport_type: 'NCAAF',
    starter_slots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DEF: 1 },
    bench_slots: 12,
    IR_slots: 2,
    taxi_slots: 6,
    devy_slots: 6,
    flex_definitions: [
      { slotName: 'FLEX', allowedPositions: ['RB', 'WR', 'TE'] },
    ],
  },
  NBA: nbaDevyRosterDefaults(),
}

const SCORING_DEFAULTS: Record<SportType, ScoringDefaults> = {
  NFL: { sport_type: 'NFL', scoring_template_id: 'default-NFL-HALF_PPR', scoring_format: 'Half PPR', category_type: 'points' },
  NBA: { sport_type: 'NBA', scoring_template_id: 'default-NBA-points', scoring_format: 'points', category_type: 'points' },
  MLB: { sport_type: 'MLB', scoring_template_id: 'default-MLB-standard', scoring_format: 'standard', category_type: 'points' },
  NHL: { sport_type: 'NHL', scoring_template_id: 'default-NHL-standard', scoring_format: 'standard', category_type: 'points' },
  NCAAF: { sport_type: 'NCAAF', scoring_template_id: 'default-NCAAF-HALF_PPR', scoring_format: 'Half PPR College', category_type: 'points' },
  NCAAB: { sport_type: 'NCAAB', scoring_template_id: 'default-NCAAB-points', scoring_format: 'points', category_type: 'points' },
  SOCCER: { sport_type: 'SOCCER', scoring_template_id: 'default-SOCCER-standard', scoring_format: 'standard', category_type: 'points' },
}

/** Base draft defaults per sport; NFL IDP overlay applied in getDraftDefaults when formatType is IDP. */
const DRAFT_DEFAULTS: Record<SportType, DraftDefaults> = {
  NFL: {
    sport_type: 'NFL',
    draft_type: 'snake',
    // Draftable default roster: starters from the redraft contract + bench (redraftDefaults fallbackRounds).
    rounds_default: 15,
    timer_seconds_default: 90,
    pick_order_rules: 'snake',
    timer_defaults: { per_pick_seconds: 90, auto_pick_enabled: false },
    snake_or_linear_behavior: 'snake',
    third_round_reversal: false,
    autopick_behavior: 'queue-first',
    queue_size_limit: 50,
    draft_order_rules: 'snake',
    pre_draft_ranking_source: 'adp',
    roster_fill_order: 'starter_first',
    position_filter_behavior: 'by_eligibility',
    keeper_dynasty_carryover_supported: true,
  },
  NBA: {
    sport_type: 'NBA',
    draft_type: 'snake',
    // Starters + bench of the one redraft layout.
    rounds_default: dailyRedraftDraftableRosterSize(DAILY_REDRAFT_ROSTER_LAYOUTS.NBA),
    timer_seconds_default: 90,
    pick_order_rules: 'snake',
    timer_defaults: { per_pick_seconds: 90, auto_pick_enabled: false },
    snake_or_linear_behavior: 'snake',
    third_round_reversal: false,
    autopick_behavior: 'queue-first',
    queue_size_limit: 40,
    draft_order_rules: 'snake',
    pre_draft_ranking_source: 'adp',
    roster_fill_order: 'starter_first',
    position_filter_behavior: 'by_eligibility',
    keeper_dynasty_carryover_supported: true,
  },
  MLB: {
    sport_type: 'MLB',
    draft_type: 'snake',
    // Starters + bench of the one redraft layout.
    rounds_default: dailyRedraftDraftableRosterSize(DAILY_REDRAFT_ROSTER_LAYOUTS.MLB),
    timer_seconds_default: 90,
    pick_order_rules: 'snake',
    timer_defaults: { per_pick_seconds: 90, auto_pick_enabled: false },
    snake_or_linear_behavior: 'snake',
    third_round_reversal: false,
    autopick_behavior: 'queue-first',
    queue_size_limit: 60,
    draft_order_rules: 'snake',
    pre_draft_ranking_source: 'projections',
    roster_fill_order: 'position_scarcity',
    position_filter_behavior: 'by_eligibility',
    keeper_dynasty_carryover_supported: true,
  },
  NHL: {
    sport_type: 'NHL',
    draft_type: 'snake',
    // Starters + bench of the one redraft layout.
    rounds_default: dailyRedraftDraftableRosterSize(DAILY_REDRAFT_ROSTER_LAYOUTS.NHL),
    timer_seconds_default: 90,
    pick_order_rules: 'snake',
    timer_defaults: { per_pick_seconds: 90, auto_pick_enabled: false },
    snake_or_linear_behavior: 'snake',
    third_round_reversal: false,
    autopick_behavior: 'queue-first',
    queue_size_limit: 50,
    draft_order_rules: 'snake',
    pre_draft_ranking_source: 'adp',
    roster_fill_order: 'starter_first',
    position_filter_behavior: 'by_eligibility',
    keeper_dynasty_carryover_supported: true,
  },
  NCAAF: {
    sport_type: 'NCAAF',
    draft_type: 'snake',
    // Draftable default roster: starters from the redraft contract + bench (redraftDefaults fallbackRounds).
    rounds_default: 16,
    timer_seconds_default: 90,
    pick_order_rules: 'snake',
    timer_defaults: { per_pick_seconds: 90, auto_pick_enabled: false },
    snake_or_linear_behavior: 'snake',
    third_round_reversal: false,
    autopick_behavior: 'queue-first',
    queue_size_limit: 70,
    draft_order_rules: 'snake',
    pre_draft_ranking_source: 'adp',
    roster_fill_order: 'position_scarcity',
    position_filter_behavior: 'by_eligibility',
    keeper_dynasty_carryover_supported: true,
  },
  NCAAB: {
    sport_type: 'NCAAB',
    draft_type: 'snake',
    // One round per draftable spot: 8 starters + 5 bench.
    rounds_default: 13,
    timer_seconds_default: 90,
    pick_order_rules: 'snake',
    timer_defaults: { per_pick_seconds: 90, auto_pick_enabled: false },
    snake_or_linear_behavior: 'snake',
    third_round_reversal: false,
    autopick_behavior: 'queue-first',
    queue_size_limit: 40,
    draft_order_rules: 'snake',
    pre_draft_ranking_source: 'adp',
    roster_fill_order: 'starter_first',
    position_filter_behavior: 'by_eligibility',
    keeper_dynasty_carryover_supported: false,
  },
  SOCCER: {
    sport_type: 'SOCCER',
    draft_type: 'snake',
    rounds_default: 15,
    timer_seconds_default: 90,
    pick_order_rules: 'snake',
    timer_defaults: { per_pick_seconds: 90, auto_pick_enabled: false },
    snake_or_linear_behavior: 'snake',
    third_round_reversal: false,
    autopick_behavior: 'queue-first',
    queue_size_limit: 40,
    draft_order_rules: 'snake',
    pre_draft_ranking_source: 'sport_default',
    roster_fill_order: 'position_scarcity',
    position_filter_behavior: 'by_eligibility',
    keeper_dynasty_carryover_supported: true,
  },
}

/**
 * Waiver defaults per sport (STANDARD preset). Variant overlays are applied in getWaiverDefaults.
 * Modes covered: standard, rolling, reverse_standings, faab, fcfs.
 */
const WAIVER_DEFAULTS: Record<SportType, WaiverDefaults> = {
  NFL: {
    sport_type: 'NFL',
    waiver_type: 'faab',
    processing_days: [2],
    FAAB_budget_default: 100,
    processing_time_utc: '10:00',
    faab_enabled: true,
    faab_reset_rules: 'never',
    claim_priority_behavior: 'faab_highest',
    continuous_waivers_behavior: false,
    free_agent_unlock_behavior: 'after_waiver_run',
    game_lock_behavior: 'game_time',
    drop_lock_behavior: 'lock_with_game',
    same_day_add_drop_rules: 'allow_if_not_played',
    max_claims_per_period: 10,
  },
  NBA: {
    sport_type: 'NBA',
    waiver_type: 'rolling',
    processing_days: [...DAILY_REDRAFT_WAIVER_PROCESSING_DAYS],
    FAAB_budget_default: null,
    processing_time_utc: '12:00',
    faab_enabled: false,
    faab_reset_rules: 'never',
    claim_priority_behavior: 'priority_lowest_first',
    continuous_waivers_behavior: true,
    free_agent_unlock_behavior: 'daily',
    game_lock_behavior: 'first_game',
    drop_lock_behavior: 'lock_with_game',
    same_day_add_drop_rules: 'allow_if_not_played',
    max_claims_per_period: 14,
  },
  MLB: {
    sport_type: 'MLB',
    waiver_type: 'faab',
    processing_days: [...DAILY_REDRAFT_WAIVER_PROCESSING_DAYS],
    FAAB_budget_default: 100,
    processing_time_utc: '12:00',
    faab_enabled: true,
    faab_reset_rules: 'never',
    claim_priority_behavior: 'faab_highest',
    continuous_waivers_behavior: true,
    free_agent_unlock_behavior: 'daily',
    game_lock_behavior: 'first_game',
    drop_lock_behavior: 'always_allow_drop',
    same_day_add_drop_rules: 'allow_if_not_played',
    max_claims_per_period: 14,
  },
  NHL: {
    sport_type: 'NHL',
    waiver_type: 'reverse_standings',
    processing_days: [...DAILY_REDRAFT_WAIVER_PROCESSING_DAYS],
    FAAB_budget_default: null,
    processing_time_utc: '12:00',
    faab_enabled: false,
    faab_reset_rules: 'never',
    claim_priority_behavior: 'reverse_standings',
    continuous_waivers_behavior: true,
    free_agent_unlock_behavior: 'daily',
    game_lock_behavior: 'game_time',
    drop_lock_behavior: 'lock_with_game',
    same_day_add_drop_rules: 'allow_if_not_played',
    max_claims_per_period: 12,
  },
  NCAAF: {
    sport_type: 'NCAAF',
    waiver_type: 'faab',
    processing_days: [2],
    FAAB_budget_default: 100,
    processing_time_utc: '10:00',
    faab_enabled: true,
    faab_reset_rules: 'never',
    claim_priority_behavior: 'faab_highest',
    continuous_waivers_behavior: false,
    free_agent_unlock_behavior: 'after_waiver_run',
    game_lock_behavior: 'game_time',
    drop_lock_behavior: 'lock_with_game',
    same_day_add_drop_rules: 'allow_if_not_played',
    max_claims_per_period: 10,
  },
  NCAAB: {
    sport_type: 'NCAAB',
    waiver_type: 'rolling',
    processing_days: [1, 4],
    FAAB_budget_default: null,
    processing_time_utc: '12:00',
    faab_enabled: false,
    faab_reset_rules: 'never',
    claim_priority_behavior: 'priority_lowest_first',
    continuous_waivers_behavior: true,
    free_agent_unlock_behavior: 'daily',
    game_lock_behavior: 'first_game',
    drop_lock_behavior: 'lock_with_game',
    same_day_add_drop_rules: 'allow_if_not_played',
    max_claims_per_period: 12,
  },
  SOCCER: {
    sport_type: 'SOCCER',
    waiver_type: 'fcfs',
    processing_days: [],
    FAAB_budget_default: null,
    processing_time_utc: null,
    faab_enabled: false,
    faab_reset_rules: 'never',
    claim_priority_behavior: 'earliest_claim',
    continuous_waivers_behavior: true,
    free_agent_unlock_behavior: 'instant',
    game_lock_behavior: 'slate_lock',
    drop_lock_behavior: 'always_allow_drop',
    same_day_add_drop_rules: 'allow_if_not_played',
    max_claims_per_period: null,
  },
}

/**
 * Redraft leagues default to FAAB blind bidding with a $100 budget in NFL, NBA, NHL and MLB
 * (owner's decision, 2026-10-20). Keyed on the `redraft` format id, which is what the canonical
 * create path passes (`resolveLeagueFormat` -> `getWaiverDefaults(sport, format.id)`). The
 * sport's STANDARD base is deliberately untouched: `settings-service` falls back to it for an
 * existing league with no waiver row (a redraft league's `leagueVariant` is null), so changing the
 * base would silently flip existing NBA/NHL leagues from rolling/reverse standings to FAAB.
 * Every other waiver type stays a commissioner choice in league settings.
 */
const REDRAFT_FAAB_WAIVER_OVERRIDE: Partial<WaiverDefaults> = {
  waiver_type: 'faab',
  faab_enabled: true,
  FAAB_budget_default: 100,
  claim_priority_behavior: 'faab_highest',
}

const WAIVER_VARIANT_OVERRIDES: Partial<Record<SportType, Record<string, Partial<WaiverDefaults>>>> = {
  NFL: {
    STANDARD: {},
    REDRAFT: REDRAFT_FAAB_WAIVER_OVERRIDE,
    PPR: { max_claims_per_period: 12 },
    HALF_PPR: { max_claims_per_period: 12 },
    /*
     * Superflex is a redraft roster shape, so it takes the redraft FAAB $100 default. Creation never
     * stores `leagueVariant: 'SUPERFLEX'` (normalizeCreateLeaguePayload strips it); this row is what
     * the wizard preview and LeagueCreationDefaultsLoader read. Measured 2026-10-25: no production
     * league carries that variant, so no row-less league's fallback changes.
     */
    SUPERFLEX: {
      ...REDRAFT_FAAB_WAIVER_OVERRIDE,
      free_agent_unlock_behavior: 'after_waiver_run',
      max_claims_per_period: 12,
    },
    IDP: {
      waiver_type: 'faab',
      faab_enabled: true,
      FAAB_budget_default: 100,
      claim_priority_behavior: 'faab_highest',
      game_lock_behavior: 'game_time',
      drop_lock_behavior: 'lock_with_game',
      same_day_add_drop_rules: 'allow_if_not_played',
      max_claims_per_period: 14,
    },
    DYNASTY_IDP: {
      waiver_type: 'faab',
      processing_days: [1, 3, 5],
      processing_time_utc: '12:00',
      faab_enabled: true,
      FAAB_budget_default: 100,
      claim_priority_behavior: 'faab_highest',
      continuous_waivers_behavior: true,
      free_agent_unlock_behavior: 'daily',
      game_lock_behavior: 'game_time',
      drop_lock_behavior: 'lock_with_game',
      same_day_add_drop_rules: 'allow_if_not_played',
      max_claims_per_period: null,
    },
    DEVY_DYNASTY: {
      waiver_type: 'rolling',
      processing_days: [1, 3, 5],
      faab_enabled: false,
      FAAB_budget_default: null,
      claim_priority_behavior: 'priority_lowest_first',
      continuous_waivers_behavior: true,
      free_agent_unlock_behavior: 'daily',
      max_claims_per_period: null,
    },
    MERGED_DEVY_C2C: {
      waiver_type: 'rolling',
      processing_days: [1, 3, 5],
      faab_enabled: false,
      FAAB_budget_default: null,
      claim_priority_behavior: 'priority_lowest_first',
      continuous_waivers_behavior: true,
      free_agent_unlock_behavior: 'daily',
      max_claims_per_period: null,
    },
  },
  NBA: { REDRAFT: REDRAFT_FAAB_WAIVER_OVERRIDE },
  NHL: { REDRAFT: REDRAFT_FAAB_WAIVER_OVERRIDE },
  MLB: { REDRAFT: REDRAFT_FAAB_WAIVER_OVERRIDE },
  /*
   * 2026-11-29: a new NCAAB or soccer redraft league was the only one created without FAAB (rolling and
   * first-come), while the same sport's keeper and guillotine leagues already got FAAB $100. Same rule as
   * the other five. Soccer's base has no waiver run, and a bid needs one to process, so it gets the
   * football week's Tuesday run.
   */
  NCAAB: { REDRAFT: REDRAFT_FAAB_WAIVER_OVERRIDE },
  SOCCER: {
    REDRAFT: {
      ...REDRAFT_FAAB_WAIVER_OVERRIDE,
      processing_days: [2],
      processing_time_utc: '10:00',
      continuous_waivers_behavior: false,
      free_agent_unlock_behavior: 'after_waiver_run',
    },
  },
  NCAAF: {
    IDP: {
      waiver_type: 'faab',
      faab_enabled: true,
      FAAB_budget_default: 100,
      claim_priority_behavior: 'faab_highest',
      game_lock_behavior: 'game_time',
      drop_lock_behavior: 'lock_with_game',
      same_day_add_drop_rules: 'allow_if_not_played',
      max_claims_per_period: 14,
    },
    DYNASTY_IDP: {
      waiver_type: 'faab',
      processing_days: [1, 3, 5],
      processing_time_utc: '12:00',
      faab_enabled: true,
      FAAB_budget_default: 100,
      claim_priority_behavior: 'faab_highest',
      continuous_waivers_behavior: true,
      free_agent_unlock_behavior: 'daily',
      game_lock_behavior: 'game_time',
      drop_lock_behavior: 'lock_with_game',
      same_day_add_drop_rules: 'allow_if_not_played',
      max_claims_per_period: null,
    },
  },
}

function normalizeWaiverVariant(variant?: string | null): string {
  const upper = String(variant ?? '').trim().toUpperCase()
  if (!upper) return 'STANDARD'
  if (upper === 'DEVY') return 'DEVY_DYNASTY'
  if (upper === 'C2C') return 'MERGED_DEVY_C2C'
  return upper
}

/** Team metadata: empty by default; can be populated from external source or DB. */
const TEAM_METADATA_DEFAULTS: Record<SportType, TeamMetadataDefaults> = {
  NFL: { sport_type: 'NFL', teams: [] },
  NBA: { sport_type: 'NBA', teams: [] },
  MLB: { sport_type: 'MLB', teams: [] },
  NHL: { sport_type: 'NHL', teams: [] },
  NCAAF: { sport_type: 'NCAAF', teams: [] },
  NCAAB: { sport_type: 'NCAAB', teams: [] },
  SOCCER: { sport_type: 'SOCCER', teams: [] },
}

export function getLeagueDefaults(sportType: SportType): LeagueDefaults {
  return LEAGUE_DEFAULTS[sportType] ?? LEAGUE_DEFAULTS.NFL
}

/**
 * Get roster defaults for a sport. When formatType is IDP for supported sports, returns football + IDP slots.
 * When formatType is 'devy_dynasty', returns Devy Dynasty roster (devy slots, taxi, etc.).
 */
export function getRosterDefaults(sportType: SportType, formatType?: string): RosterDefaults {
  const base = ROSTER_DEFAULTS[sportType] ?? ROSTER_DEFAULTS.NFL
  if (formatType === 'devy_dynasty' && (sportType === 'NFL' || sportType === 'NCAAF' || sportType === 'NBA')) {
    return DEVY_DYNASTY_ROSTER_DEFAULTS[sportType]
  }
  if (supportsIdpLeagueSport(sportType) && (formatType === 'IDP' || formatType === 'idp' || formatType === 'DYNASTY_IDP')) {
    const overlay = getRosterOverlayForVariant(sportType, 'IDP')
    const starter_slots = { ...base.starter_slots, ...(overlay ?? {}) }
    delete starter_slots.DST
    starter_slots['DL'] = 1
    // LB comes from the overlay (LB: 2). ffb371161 set it to 1 here, silently overriding the overlay.
    starter_slots['DB'] = 1
    starter_slots['IDP_FLEX'] = 1
    const flex_definitions = [
      ...base.flex_definitions,
      { slotName: 'DL', allowedPositions: ['DE', 'DT'] },
      { slotName: 'LB', allowedPositions: ['LB', 'ILB', 'OLB'] },
      { slotName: 'DB', allowedPositions: ['CB', 'S'] },
      { slotName: 'IDP_FLEX', allowedPositions: ['DE', 'DT', 'DL', 'LB', 'ILB', 'OLB', 'CB', 'S', 'DB'] },
    ]
    return { ...base, starter_slots, flex_definitions }
  }
  return base
}

function getScoringDefaultsWithVariant(
  sportType: SportType,
  variantOrFormat?: string | null
): ScoringDefaults {
  const base = SCORING_DEFAULTS[sportType] ?? SCORING_DEFAULTS.NFL
  const normalized = String(variantOrFormat ?? '').trim().toUpperCase()
  if (!normalized) return base
  if (supportsIdpLeagueSport(sportType) && (normalized === 'IDP' || normalized === 'DYNASTY_IDP')) {
    const scoringTemplateBase = sportType === 'NCAAF' ? 'default-NCAAF-IDP' : 'default-NFL-IDP'
    return {
      ...base,
      scoring_template_id: scoringTemplateBase,
      scoring_format: 'IDP',
    }
  }
  if (sportType !== 'NFL') return base
  if (normalized === 'HALF_PPR') {
    return {
      ...base,
      scoring_template_id: 'default-NFL-HALF_PPR',
      scoring_format: 'Half PPR',
    }
  }
  if (normalized === 'STANDARD') {
    return {
      ...base,
      scoring_template_id: 'default-NFL-standard',
      scoring_format: 'standard',
    }
  }
  if (normalized === 'TE_PREMIUM') {
    return {
      ...base,
      scoring_template_id: 'NFL_TE_PREMIUM',
      scoring_format: 'PPR',
    }
  }
  return base
}

export function getScoringDefaults(
  sportType: SportType,
  variantOrFormat?: string | null
): ScoringDefaults {
  return getScoringDefaultsWithVariant(sportType, variantOrFormat)
}

/**
 * Get draft defaults for a sport. When formatType is IDP (or DYNASTY_IDP) for supported football sports,
 * returns base sport defaults with IDP-specific rounds. When formatType is 'devy_dynasty',
 * returns rounds sufficient for startup vet (active + bench + taxi; NBA: active + bench, see below); rookie/devy rounds
 * come from DevyLeagueConfig.
 */
export function getDraftDefaults(sportType: SportType, formatType?: string | null): DraftDefaults {
  const base = DRAFT_DEFAULTS[sportType] ?? DRAFT_DEFAULTS.NFL
  const normalizedVariant = (formatType ?? '').trim().toUpperCase()
  const variantLower = (formatType ?? '').trim().toLowerCase()
  // Dynasty-specific defaults: deeper roster startup draft, dynasty ADP ranking
  if (normalizedVariant === 'DYNASTY' && (sportType === 'NFL' || sportType === 'NCAAF')) {
    // Startup draft covers starters(9) + bench(12) + taxi(4) = 25 rounds
    const startupRounds = sportType === 'NCAAF' ? 25 : 25
    const queueLimit = sportType === 'NCAAF' ? 80 : 60
    return {
      ...base,
      rounds_default: startupRounds,
      queue_size_limit: queueLimit,
      pre_draft_ranking_source: 'dynasty_adp',
      roster_fill_order: 'position_scarcity',
      draft_order_rules: 'snake',
      snake_or_linear_behavior: 'snake',
      keeper_dynasty_carryover_supported: true,
    }
  }

  if (normalizedVariant === 'KEEPER' && (sportType === 'NFL' || sportType === 'NCAAF')) {
    return {
      ...base,
      rounds_default: sportType === 'NCAAF' ? 17 : 16,
      queue_size_limit: sportType === 'NCAAF' ? 70 : 60,
      pre_draft_ranking_source: sportType === 'NCAAF' ? 'projections' : 'adp',
      roster_fill_order: 'position_scarcity',
      position_filter_behavior: 'by_eligibility',
      draft_order_rules: 'snake',
      snake_or_linear_behavior: 'snake',
      keeper_dynasty_carryover_supported: true,
    }
  }

  if (variantLower === 'devy_dynasty' && (sportType === 'NFL' || sportType === 'NCAAF' || sportType === 'NBA')) {
    const roster = DEVY_DYNASTY_ROSTER_DEFAULTS[sportType]
    // NBA leaves taxi out: a drafted player goes to the lineup or the bench, never to taxi, so four taxi rounds left
    // every team four over its limit. A real football league does not read this: its rounds come from the roster it
    // saves (startupDraftSeats, lib/draft/draftSettingsPolicy.ts).
    const taxiRounds = sportType === 'NBA' ? 0 : roster.taxi_slots
    const totalProSlots = Object.values(roster.starter_slots).reduce((a, b) => a + b, 0) + roster.bench_slots + taxiRounds
    return {
      ...base,
      rounds_default: totalProSlots,
      queue_size_limit: Math.max(base.queue_size_limit ?? 50, sportType === 'NCAAF' ? 80 : 60),
      pre_draft_ranking_source: sportType === 'NCAAF' ? 'adp_projection_rank_fallback' : 'adp',
      draft_order_rules: 'snake',
      snake_or_linear_behavior: 'snake',
      roster_fill_order: 'position_scarcity',
      position_filter_behavior: 'by_eligibility',
      keeper_dynasty_carryover_supported: true,
    }
  }
  if (supportsIdpLeagueSport(sportType) && (normalizedVariant === 'IDP' || normalizedVariant === 'DYNASTY_IDP')) {
    return {
      ...base,
      rounds_default: 18,
      queue_size_limit: 60,
      pre_draft_ranking_source: 'tiers',
      roster_fill_order: 'position_scarcity',
      position_filter_behavior: 'by_need',
      draft_order_rules: 'snake',
    }
  }
  if (sportType === 'NFL' && normalizedVariant === 'SUPERFLEX') {
    return {
      ...base,
      rounds_default: 16,
      queue_size_limit: 55,
      pre_draft_ranking_source: 'ecr',
      roster_fill_order: 'need_based',
      position_filter_behavior: 'by_need',
      draft_order_rules: 'snake',
    }
  }
  if (sportType === 'NFL' && normalizedVariant === 'PPR') {
    return {
      ...base,
      pre_draft_ranking_source: 'ecr',
      roster_fill_order: 'starter_first',
      position_filter_behavior: 'by_eligibility',
      draft_order_rules: 'snake',
    }
  }
  if (sportType === 'NFL' && normalizedVariant === 'HALF_PPR') {
    return {
      ...base,
      pre_draft_ranking_source: 'adp',
      roster_fill_order: 'starter_first',
      position_filter_behavior: 'by_eligibility',
      draft_order_rules: 'snake',
    }
  }
  return base
}

/**
 * Get waiver defaults for a sport. Optionally pass formatType (e.g. IDP).
 */
export function getWaiverDefaults(sportType: SportType, _formatType?: string | null): WaiverDefaults {
  const base = WAIVER_DEFAULTS[sportType] ?? WAIVER_DEFAULTS.NFL
  const normalizedVariant = normalizeWaiverVariant(_formatType)
  const variantOverrides = WAIVER_VARIANT_OVERRIDES[sportType]?.[normalizedVariant] ?? {}
  if (String(_formatType ?? '').trim().toLowerCase() === 'zombie') {
    return { ...base, ...variantOverrides, sport_type: sportType, waiver_type: 'fcfs', processing_days: null, FAAB_budget_default: null, faab_enabled: false, continuous_waivers_behavior: false, free_agent_unlock_behavior: 'instant' }
  }
  /*
   * 🛑 A GUILLOTINE LEAGUE BIDS FOR THE CHOPPED TEAM'S PLAYERS, IN EVERY SPORT. The format had no row
   * here, so it took the sport's base: an NBA or NHL guillotine was created on rolling or reverse
   * standings with no budget (walked locally 2026-11-20: `waiverType: 'rolling'`, `faabBudget: null`),
   * and the blind auction and the FAAB split on a chop had nothing to work with. Redraft already takes
   * this same override. A sport whose base is FAAB is unchanged; a commissioner can still choose
   * another waiver type in settings.
   */
  /*
   * Keeper is redraft with keepers, and takes redraft's bidding default in every sport (owner's
   * decision, 2026-11-20). It had no row either: an NBA or NHL keeper league was created on rolling
   * or reverse standings while the same league as redraft got FAAB $100. NFL is unchanged.
   */
  /*
   * Dynasty takes redraft's waiver defaults in every sport (owner 2026-11-30: "all the waiver options
   * redraft has must work for dynasty"). It had no row: NBA / NCAAB were created on rolling, NHL on
   * reverse standings, and soccer on FAAB with NO waiver run day (the wizard sends FAAB $100, the run
   * days came from here). Measured that day: every existing dynasty league stores its own waiver row,
   * so only new leagues read this. NFL is unchanged (its base already matches).
   */
  if (normalizedVariant === 'DYNASTY') {
    return { ...getWaiverDefaults(sportType, 'redraft'), sport_type: sportType }
  }
  if (normalizedVariant === 'GUILLOTINE' || normalizedVariant === 'KEEPER') {
    const merged = { ...base, ...variantOverrides }
    const budget = typeof merged.FAAB_budget_default === 'number' && merged.FAAB_budget_default > 0 ? merged.FAAB_budget_default : 100
    return { ...merged, ...REDRAFT_FAAB_WAIVER_OVERRIDE, FAAB_budget_default: budget, sport_type: sportType }
  }
  return {
    ...base,
    ...variantOverrides,
    sport_type: sportType,
  }
}

export function getTeamMetadataDefaults(sportType: SportType): TeamMetadataDefaults {
  const teams = getTeamMetadataForSport(sportType).map((team) => ({
    team_id: team.team_id,
    team_name: team.team_name,
    city: team.city,
    abbreviation: team.abbreviation,
    primary_logo: team.primary_logo_url,
    alternate_logo: team.alternate_logo_url ?? null,
  }))

  if (teams.length > 0) {
    return {
      sport_type: sportType,
      teams,
    }
  }

  return TEAM_METADATA_DEFAULTS[sportType] ?? TEAM_METADATA_DEFAULTS.NFL
}
