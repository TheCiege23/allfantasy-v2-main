/**
 * Live draft engine types.
 * Supports NFL, NHL, NBA, MLB, NCAAB, NCAAF, SOCCER.
 */
import type { AuctionSeatSidesView } from './auction/auctionSeatSides'

export type DraftSessionStatus = 'pre_draft' | 'in_progress' | 'paused' | 'completed'

export type DraftType = 'snake' | 'linear' | 'auction'

/** Survivor: the seat's tribe, shown on the board once tribes are locked before the draft. */
export interface SlotOrderTribeBadge {
  id: string
  name: string
  colorHex: string | null
  markUrl: string | null
  crestUrl: string | null
}

export interface SlotOrderEntry {
  slot: number
  rosterId: string
  displayName: string
  platformUserId?: string
  /** Present only on Survivor leagues whose tribes exist and whose plan shows them on the board. */
  tribe?: SlotOrderTribeBadge | null
}

/** One traded pick: ownership change for (round, slot) from originalRosterId to newRosterId. */
export interface TradedPickRecord {
  round: number
  originalRosterId: string
  previousOwnerName: string
  newRosterId: string
  newOwnerName: string
  season?: string
}

export interface DraftSessionSnapshot {
  id: string
  leagueId: string
  status: DraftSessionStatus
  draftType: DraftType
  rounds: number
  teamCount: number
  playerCopies?: number
  dispersalAssets?: Array<{ id: string; name: string; nameEs?: string; sourceRosterId: string; originalRosterId?: string }>
  thirdRoundReversal: boolean
  /** Reversal at any round (step 4b); null = `thirdRoundReversal` decides (3 when true). */
  reversalRound: number | null
  /** Slice 1 — typed draft session flags surfaced to client for read-consistency.
   * Behavior wiring lands in later slices (6 trades, 8 custom rankings). */
  onClockTradeTimerBehavior: 'inherit_remaining' | 'reset_timer'
  inDraftPlayerTradesEnabled: boolean
  customRankingsEnabled: boolean
  /** Seconds on the clock for the CURRENT pick: the base clock, or the round's clock when a timer rule applies. */
  timerSeconds: number | null
  /** The clock by round (step 4b): the base clock every round starts from, and the rules that change it. */
  baseTimerSeconds?: number | null
  timerRules?: Array<{ fromRound: number; seconds: number }>
  timerEndAt: string | null
  pausedRemainingSeconds: number | null
  slotOrder: SlotOrderEntry[]
  /** Resolved pick ownership for display; used for future picks and current-on-clock. */
  tradedPicks: TradedPickRecord[]
  version: number
  picks: DraftPickSnapshot[]
  currentPick: CurrentOnTheClock | null
  timer: TimerState
  updatedAt: string
  /** Present when draftType === 'auction'. */
  auction?: AuctionSessionSnapshot
  /** True when long timer or overnight pause (slow draft). */
  isSlowDraft?: boolean
  /** Sleeper `draft_id` when this board mirrors an externally-hosted Sleeper draft.
   * The mirror never writes `timerEndAt`, so mirrored rooms have no pick clock. */
  sleeperDraftId?: string | null
  /** Keeper draft: config and locks for board. */
  keeper?: KeeperSessionSnapshot
  /** Devy draft: which rounds are devy-only. */
  devy?: DevySessionSnapshot
  /** Startup taxi rounds: taxi-eligible (rookie) picks only, placed on the taxi squad (lib/taxi/startupTaxiRounds.ts). */
  taxiRounds?: number[]
  /** C2C draft: college vs pro rounds. */
  c2c?: C2CSessionSnapshot
  /** rookie | startup | supplemental | dispersal | standard — from draft session. */
  draftModeLabel?: string | null
  /** Dispersal / specialty pool rules when configured on the session. */
  dispersalPool?: {
    eligibleRosterIds?: string[]
    protectedPlayerIds?: string[]
    allowedAssetTypes?: string[]
  } | null
  /** Whether any AI provider is currently available for orphan AI drafter mode. */
  orphanAiProviderAvailable?: boolean
  /** Effective orphan drafter mode after provider fallback ('cpu' when AI unavailable). */
  orphanDrafterEffectiveMode?: 'cpu' | 'ai'
  /** Commissioner-assigned AI teams + trade rules (when configured on draft session). */
  commissionerAiDraft?: {
    assignedAiTeams: Array<{
      teamId: string
      teamName: string
      aiStyle: string
      tradeAggression: string
      active: boolean
    }>
    tradeRules: {
      allowOutbound: boolean
      npcDraftTradingEnabled?: boolean
      allowCounteroffers?: boolean
      allowProactiveOffers?: boolean
      allowInbound: boolean
      blockAiToAi: boolean
      proposalCooldownSeconds: number
      maxProposalsPerRound: number
      acceptConfidenceMin: number
    }
  }
  /** Viewer-specific: wired from GET `/draft/session`, `POST /draft/pick`, `POST /draft/controls`. */
  currentUserRosterId?: string
  /** Viewer-specific: orphan roster ids (GET `/draft/session`). */
  orphanRosterIds?: string[]
  /** Viewer-specific: matches GET `/draft/session` orphan AI toggle. */
  aiManagerEnabled?: boolean
  /** Viewer-specific: commissioner orphan drafter mode (cpu vs ai). */
  orphanDrafterMode?: 'cpu' | 'ai'
  /** Weighted lottery / order metadata from league draft config. */
  draftOrderMode?: string
  lotteryLastRunAt?: string
  /** True when league has no persisted roster slots — room can load but picks/timer must be blocked. */
  rosterConfigurationIncomplete?: boolean
  /** User-facing banner copy when roster configuration blocks drafting (paired with rosterConfigurationIncomplete). Cleared as null when configuration is valid. */
  rosterConfigurationMessage?: string | null
  /** The userId who triggered a commissioner pause, or null. Only meaningful when status === 'paused'. */
  pausedByUserId?: string | null
  /** Whether picks are allowed during the overnight auto-pause window. Client uses this to show/hide the pick panel. Server enforcement added in Commit 4. */
  allowPicksDuringOvernightPause?: boolean
  /** Every roster that picks by itself right now (Chimmy-run, or "Auto-pick me" on). The board marks these AUTO. */
  autoDraftRosterIds?: string[]
  /** Viewer-specific auto-pick preference. Null when no authenticated viewer; populated from `LiveDraftAutopickPreference`. */
  viewerAutopick?: {
    enabled: boolean
    mode: 'standard' | 'ai_queue' | 'draft_as_me'
    isProEligible: boolean
    updatedAt: string | null
  } | null
}

export interface C2CSessionSnapshot {
  enabled: boolean
  /** 1-based round numbers that are college-only; all other rounds are pro-only. */
  collegeRounds: number[]
}

export interface DevySessionSnapshot {
  enabled: boolean
  /** 1-based round numbers that are devy-only (e.g. [14, 15]). */
  devyRounds: number[]
}

export interface KeeperSessionSnapshot {
  config: { maxKeepers: number; deadline?: string | null; maxKeepersPerPosition?: Record<string, number> }
  selections: Array<{ rosterId: string; roundCost: number; playerName: string; position: string; team: string | null; playerId: string | null; commissionerOverride?: boolean; placementNote?: string; autoPlaced?: true; pickSlot?: number }>
  locks: Array<{ round: number; slot: number; overall: number; rosterId: string; displayName: string | null; playerName: string; position: string; team: string | null; playerId: string | null; isKeeper: true; placementNote?: string }>
  /** Set when AF placed the locked keepers (lib/keeper/keeperAutoBoard.ts): when, and who it could not place. */
  autoPlacement?: KeeperAutoPlacementSummary
}

export interface KeeperAutoPlacementSummary {
  at: string
  placed: number
  moved: number
  flagged: Array<{ rosterId: string; playerId: string | null; playerName: string; costRound: number; message: string }>
}

export interface DraftPickSnapshot {
  id: string
  overall: number
  round: number
  slot: number
  rosterId: string
  displayName: string | null
  playerName: string
  position: string
  team: string | null
  byeWeek: number | null
  playerId: string | null
  /** Resolved at pick time (e.g. DB headshot URL) — keeps board/history working without re-resolving assets. */
  playerImageUrl?: string | null
  /**
   * A drafted college prospect's stored school crest (`lib/draft-room/draftPickSchoolCrests.ts`).
   * Absent on a pro pick, whose club crest the room resolves itself.
   */
  teamLogoUrl?: string | null
  /** Commissioner pick editor cleared this cell; no player is assigned until reassigned. */
  pickEditorEmpty?: boolean
  tradedPickMeta: TradedPickMeta | null
  source: string
  assetType?: string | null
  pickLabel: string
  /** Auction: winning bid amount. */
  amount?: number | null
  /** Market ADP when the pick was made (`pickMetadata.adpAtPick`); absent on older picks. */
  adpAtPick?: number | null
  /** Why the clock picked this player (`pickMetadata.autopick.reason`); absent on a pick a person made. */
  autoPickReason?: string | null
  createdAt: string
}

export interface TradedPickMeta {
  originalRosterId?: string
  previousOwnerName?: string
  newOwnerName?: string
  showNewOwnerInRed?: boolean
  tintColor?: string
}

export interface CurrentOnTheClock {
  overall: number
  round: number
  slot: number
  rosterId: string
  displayName: string
  pickLabel: string
}

/** Alias for pick rows in {@link DraftRoomCoreState} (same shape as API snapshots). */
export type DraftRoomPick = DraftPickSnapshot

/**
 * Minimal normalized draft room state (UI reducers, tests, fixtures).
 * Maps cleanly from {@link DraftSessionSnapshot} via `buildDraftRoomCoreState`.
 */
export interface DraftRoomCoreState {
  draftStarted: boolean
  currentOverall: number
  currentRound: number
  currentPickInRound: number
  /** Roster id of the manager on the clock (fantasy team slot). */
  currentTeamId: string
  /** ISO 8601 UTC end time for the active pick timer, or empty string when none. */
  timerEndAt: string
  picks: DraftRoomPick[]
}

/**
 * Payload recorded when a pick is committed (client log, optimistic updates, audits).
 * `teamId` is the roster that made the pick; `slot` is the draft board column (1…teamCount).
 */
export interface CommitPickPayload {
  playerId: string | null
  teamId: string
  overall: number
  round: number
  slot: number
  /** ISO 8601 UTC when the pick was committed */
  timestamp: string
}

export interface TimerState {
  status: 'running' | 'paused' | 'expired' | 'none'
  remainingSeconds: number | null
  timerEndAt: string | null
  /**
   * Commissioner pause (the draft is paused too) vs a clock that is stopped while the draft stays in_progress:
   * the overnight window, or Soft pause.
   */
  pauseReason?: 'commissioner' | 'overnight_window' | 'soft_pause' | null
  /** When pauseReason is overnight_window: next instant the pause window ends (ISO UTC). */
  overnightResumeAt?: string | null
}

export interface QueueEntry {
  playerName: string
  position: string
  team?: string | null
  playerId?: string | null
  /** User pinned this row; AI reorder must not move it from its slot. */
  lockedByUser?: boolean
  /** Populated when queue row was written by AF Pro AI reorder persist path. */
  isAiAdjusted?: boolean
  /** 1-based rank before the last AI reorder (persist path). */
  aiOriginalRank?: number | null
  aiReason?: string | null
}

// ————— Auction draft (deterministic) —————

export interface AuctionNomination {
  playerName: string
  position: string
  team: string | null
  playerId: string | null
  byeWeek?: number | null
  /** Set by the engine in a Devy or C2C startup auction: `player`, `devy_pick` or `c2c_college` (auction/auctionSeatSides.ts). */
  assetType?: string | null
}

export interface AuctionState {
  /** One-time transferred nomination turns followed by the ordinary repeating rotation. */
  nominationOrder?: SlotOrderEntry[]
  nominationFallbackStart?: number
  rookieAuction?: unknown
  /** Index into slotOrder for who nominates next (0-based). */
  nominationOrderIndex: number
  /** Currently nominated player (on the block). */
  currentNomination: AuctionNomination | null
  /** Current high bid amount. */
  currentBid: number
  /** RosterId of current high bidder. */
  currentBidderRosterId: string | null
  /** When bid timer expires (UTC ISO). */
  bidTimerEndAt: string | null
  /** Minimum next bid (currentBid + minIncrement). */
  minNextBid: number
  /** Salary Cap startup auction: seasons the high bid offers. Absent = the league's default term. */
  currentBidYears?: number
}

/** Per-roster remaining budget. */
export type AuctionBudgets = Record<string, number>

export interface AuctionSessionSnapshot {
  draftType: 'auction'
  budgetPerTeam: number
  budgets: AuctionBudgets
  auctionState: AuctionState
  /** Minimum bid increment (e.g. 1). */
  minBidIncrement: number
  /** Nomination order (same as slotOrder for auction). */
  nominationOrder: SlotOrderEntry[]
  /** Roster spots each team's auction keepers fill (they hold no pick). Absent: none. */
  keeperSpots?: Record<string, number>
  /** A Devy or C2C auction that fills pro spots AND college seats: what each team has left of each. Absent in every other auction. */
  seatSides?: AuctionSeatSidesView
}
