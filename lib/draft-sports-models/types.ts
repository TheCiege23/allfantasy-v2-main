/**
 * Normalized internal models for draft ecosystem (live, mock, auction, slow, keeper, devy, C2C).
 * Sport-aware; do not assume one sport.
 * Supported: NFL, NHL, NBA, MLB, NCAAB, NCAAF, SOCCER.
 */

import type { LeagueSport } from '@prisma/client'
import type { NflDraftProjectionSplits } from '@/lib/draft/analytics/nfl-draft-pool-projection-splits'

export type ProjectionSourceTag =
  | 'rolling_insights'
  | 'adp_position_fallback'
  | 'kicker_adp_binned_fallback'
  | 'rookie_adp_position_fallback'
  | 'team_def_baseline_fallback'
  | 'sleeper_weekly_league_scored'

export type DraftSport = LeagueSport

/** Team display for logos and abbreviations (normalized from any provider). */
export interface TeamDisplayModel {
  teamId: string
  abbreviation: string
  displayName: string
  sport: DraftSport
  logoUrl: string | null
  /** Fallback used when logoUrl failed or missing */
  logoFallbackUsed?: boolean
}

/** Player assets (images) with fallbacks. */
export interface PlayerAssetModel {
  headshotUrl: string | null
  teamLogoUrl: string | null
  /** Optional explicit fallback URL when headshotUrl is missing. */
  headshotFallbackUrl?: string | null
  /** Optional explicit fallback URL when teamLogoUrl is missing. */
  teamLogoFallbackUrl?: string | null
  /** True when headshot is fallback (initial, placeholder) */
  headshotFallbackUsed?: boolean
  /** True when team logo is fallback */
  teamLogoFallbackUsed?: boolean
}

/** Key stat summary for draft panels (sport-appropriate). */
export interface PlayerStatSnapshotModel {
  /** Actual stored season, including a previous-season fallback. */
  seasonLabel?: string | null
  /** True when `seasonLabel` is the season BEFORE the one being drafted: no game played in it yet. */
  seasonIsPrevious?: boolean
  /** e.g. "ADP 12" or "PPG 22.1" */
  primaryStatLabel?: string | null
  primaryStatValue?: number | null
  /** Optional secondary (e.g. "Bye 7") */
  secondaryStatLabel?: string | null
  secondaryStatValue?: number | null
  /** Raw for tooltips/sort */
  adp?: number | null
  byeWeek?: number | null
  /** Prior-season or blended PPG from analytics when attached to pool rows */
  fantasyPointsPerGame?: number | null
  /** NBA season box-score rates; absent when the cached season lacks a reliable games count. */
  pointsPerGame?: number | null
  reboundsPerGame?: number | null
  minutesPerGame?: number | null
  assistsPerGame?: number | null
  stealsPerGame?: number | null
  blocksPerGame?: number | null
  threePointersMadePerGame?: number | null
  fieldGoalPercentage?: number | null
  freeThrowPercentage?: number | null
  gamesPlayed?: number | null
  /** Projected fantasy points PER GAME (MLB / NHL AF projection; college basketball under the league's scoring). */
  projectedPointsPerGame?: number | null
  lifetimeValue?: number | null
  /** Rolling Insights numbers when RI did not replace snapshot PPG (supplemental only). */
  rollingInsightsSupplemental?: {
    fantasyPointsPerGame?: number | null
    gamesPlayed?: number | null
    season?: string | null
  } | null
  /** Identifies how fantasyPointsPerGame was produced. */
  projectionSource?: ProjectionSourceTag | null
}

/** NFL pool row: where `yearsExp` attached during pool resolution came from (diagnostics). */
export type NflRookieYearsExpProvenance =
  | 'explicit_imported'
  | 'sleeper_live'
  | 'sleeper_db_cache'
  | 'analytics_veteran_inferred'

/** Draft-specific metadata (eligibility, injury, devy/C2C). */
export interface PlayerDraftMetadataModel {
  position: string
  /** Secondary positions if applicable (e.g. WR/TE) */
  secondaryPositions?: string[]
  /** Position eligibility tokens for roster-slot matching and filters. */
  positionEligibility?: string[]
  teamAbbreviation: string | null
  /** Team affiliation label (e.g. "KC", "Ohio State"). */
  teamAffiliation?: string | null
  byeWeek: number | null
  injuryStatus: string | null
  /** College or pipeline marker for devy/C2C */
  collegeOrPipeline?: string | null
  /** Eligibility note (e.g. "Rookie") */
  eligibilityNote?: string | null
  /** When known from SportsPlayer / pool row (NFL tab header chips). */
  age?: number | null
  classYearLabel?: string | null
  draftGrade?: string | null
  projectedLandingSpot?: string | null
  sport: DraftSport
  /** NFL: provenance for `yearsExp` when present (never inferred from undocumented RI fields). */
  rookieYearsExpSource?: NflRookieYearsExpProvenance | null
}

/** Full normalized player for draft UIs (live, mock, auction, slow, keeper, devy, C2C). */
export interface PlayerDisplayModel {
  playerId: string
  displayName: string
  sport: DraftSport
  assets: PlayerAssetModel
  team: TeamDisplayModel | null
  stats: PlayerStatSnapshotModel
  metadata: PlayerDraftMetadataModel
}

/** Normalized draft pool entry: display model + draft-specific fields (ADP, etc.). */
export interface NormalizedDraftEntry {
  display: PlayerDisplayModel
  /** For compatibility with existing PlayerEntry-style consumers */
  name: string
  position: string
  team: string | null
  adp?: number | null
  byeWeek?: number | null
  playerId?: string | null
  /** Stored pool row that supplied the draft ID; never a verified player match by itself. */
  draftIdProvenance?: { namespace: 'sleeper' | 'rolling_insights' | 'unknown'; sourceRecordId: string | null }
  /** AI ADP when available */
  aiAdp?: number | null
  aiAdpSampleSize?: number
  aiAdpLowSample?: boolean
  /*
   * Where the AI ADP number came from. 'cross_size' means it was PROJECTED from drafts at
   * other league sizes (see lib/adp/crossSizeAdp.ts), not measured at this one - the UI marks it
   * so an estimate is not read with the authority of an observation.
   */
  aiAdpSource?: 'exact' | 'cross_size' | null
  /** Cross-size only: the league sizes the projection drew on. */
  aiAdpTeamCounts?: number[] | null
  /**
   * AF ADP: market + imported real-league drafts + AllFantasy drafts, each drafted input shrunk by
   * its sample size (lib/adp/afAdp.ts). Null when no input exists for the player.
   */
  afAdp?: number | null
  /** Share each input contributed to `afAdp`, summing to 1 — lets a surface explain the number. */
  afAdpContributions?: { market: number; imported: number; af: number } | null
  afAdpImportedSampleSize?: number | null
  afAdpOwnSampleSize?: number | null
  injuryStatus?: string | null
  collegeOrPipeline?: string | null
  /** Devy: true when player is from devy/college pool */
  isDevy?: boolean
  /** Devy: school (e.g. "Ohio State") */
  school?: string | null
  classYearLabel?: string | null
  /** A college player's transfer-portal move, one line (lib/devy/portalMoves.ts). */
  transferNote?: string | null
  /** A college football player's place at his school by usage (lib/college/usageDepth.ts). */
  depthNote?: string | null
  draftGrade?: string | null
  projectedLandingSpot?: string | null
  /** Devy: draft-eligible year */
  draftEligibleYear?: number | null
  /** A college prospect's national recruiting rank (1 is best). Orders a devy board that has no ADP. */
  recruitingRank?: number | null
  /** College basketball: chance of being drafted in the drafts he has left, 0-100. A devy board lists it before rank. */
  draftOutlookPct?: number | null
  /** True when that figure is a lower rank band's, so he is at least this likely. */
  draftOutlookFloor?: boolean
  /** Devy: true when player has graduated to NFL (promotion pipeline) */
  graduatedToNFL?: boolean
  /** C2C: explicit pool for Campus-to-Canton (college vs pro) */
  poolType?: 'college' | 'pro'
  /** NFL: season projections + splits for draft grid (optional). */
  nflDraftProjectionSplits?: NflDraftProjectionSplits | null
  /** D.7 — NFL years of pro experience (from Sleeper). 0 = rookie. null/undefined when unknown. */
  yearsExp?: number | null
  /** D.7 — convenience flag derived during normalization (yearsExp === 0 || explicit upstream rookie marker). */
  isRookie?: boolean
  /**
   * MLB/NBA/NHL: the pool's rookie verdict from our stored season stats
   * (`lib/draft-room/seasonStatsRookieStatus.ts`). When ANY entry carries one, an entry without a
   * rookie flag is `unknown` rather than a veteran (`lib/draft-room/rookieFilterState.ts`).
   */
  rookieVerdict?: 'rookie' | 'not_rookie' | 'unknown'
  /**
   * NHL rookie drafts: a Fantrax-only prospect — on no NHL roster in our data
   * (`lib/player-identity/nhlFantraxProspects.ts`). `team` is his NHL org, or null when unsigned.
   */
  prospectSource?: 'fantrax'
  /** Identifies how fantasyPointsPerGame was produced. */
  projectionSource?: ProjectionSourceTag | null
  /** Block B.2-C — rookie inference inputs surfaced from the resolver so the
   * client predicate can branch per sport without reaching into display.metadata.
   * All optional / string|number tolerant — upstream sources may use either shape. */
  age?: number | string | null
  draftYear?: number | string | null
  rookieYear?: number | string | null
  debutYear?: number | string | null
  firstSeasonYear?: number | string | null
  classYear?: string | null
}
