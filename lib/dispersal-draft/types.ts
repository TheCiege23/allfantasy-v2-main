/**
 * Dispersal draft — orphaned / dissolved team asset pool and live draft state.
 */

/**
 * `supplemental` (owner, 2026-11-30): an extra draft from free agents, rookies and prospects by default, at any time.
 * `reentry` (owner, 2026-12-02): a Guilly league's Redemption — the returning chopped team(s) draft a new roster from
 * free agents (lib/guillotine/reentryDraftRun.ts). Runs exactly like a supplemental draft, and may have ONE team.
 */
export type DispersalScenario = 'orphan_teams' | 'league_downsizing' | 'supplemental' | 'reentry'

/** A draft whose pool is free agents the route built (not an orphaned team's assets). */
export function isFreeAgentDraftScenario(scenario: string | null | undefined): boolean {
  return scenario === 'supplemental' || scenario === 'reentry'
}

export function isReplacementDispersal(
  scenario: string,
  sourceRosterIds: readonly string[],
  participantRosterIds: readonly string[],
): boolean {
  return scenario === 'orphan_teams' && sourceRosterIds.length > 0 &&
    sourceRosterIds.length === participantRosterIds.length &&
    sourceRosterIds.every((id) => participantRosterIds.includes(id))
}

export const DISPERSAL_ORDER_MODES = ['worst_first', 'randomized', 'commissioner_set'] as const
export type DispersalOrderMode = (typeof DISPERSAL_ORDER_MODES)[number]

/** A pick that cannot be made as asked. `code` lets the route and the auto-pick tell the cases apart. */
export type DispersalDropOption = { playerId: string; name: string; position: string | null }

export class DispersalPickError extends Error {
  constructor(
    readonly code: 'DROP_REQUIRED' | 'INVALID_DROP' | 'PLAYER_GONE' | 'PICK_GONE' | 'ROSTER_FULL' | 'FAAB_CHANGED',
    message: string,
    /** DROP_REQUIRED: the players this team may release, so the room can ask at once. */
    readonly dropOptions: DispersalDropOption[] = [],
  ) {
    super(message)
    this.name = 'DispersalPickError'
  }
}

type DispersalAssetType = 'player' | 'draft_pick' | 'faab'

export type DispersalAsset = {
  id: string
  assetType: DispersalAssetType
  sourceRosterId: string

  playerId?: string
  playerName?: string
  playerPosition?: string
  playerTeam?: string

  pickId?: string
  pickRound?: number
  pickYear?: number
  originalOwnerRosterId?: string
  tradedToRosterId?: string
  pickLabel?: string
  isTradedPick?: boolean

  faabAmount?: number

  claimedByRosterId?: string | null
  claimedAt?: string | null
  /**
   * In a native league the claim was applied AT THE PICK (owner, 2026-11-30): the player or pick already
   * sits with the claiming team, so completion must not move it again.
   */
  settled?: boolean
  /** A free agent in a supplemental draft: claimed by ADDING a roster row, not moving one from a source team. */
  freeAgent?: boolean
  /** The player the claiming team released to make room for this one, at the pick. */
  droppedPlayerId?: string | null
  isAvailable: boolean
}

export type DispersalDraftConfig = {
  leagueId: string
  scenario: DispersalScenario
  sourceRosterIds: string[]
  participantRosterIds: string[]
  /** `worst_first` (the default, owner 2026-11-30): worst record picks first, as in a rookie draft. */
  orderMode: DispersalOrderMode
  manualOrder?: string[]
  pickTimeSeconds: number
  autoPickOnTimeout: boolean
  /** The draft's pick order. Existing drafts without a value use linear order. */
  draftType?: string
  /** Supplemental only: the free-agent pool the route built, and the rounds the commissioner chose. */
  assets?: DispersalAsset[]
  rounds?: number
  /** Supplemental only: an expansion draft (lib/redraft/offseason/dynastyExpansion.ts), which may run up to 30 rounds. */
  expansion?: boolean
}

export type DispersalDraftState = {
  id: string
  leagueId: string
  scenario: DispersalScenario
  status: 'pending' | 'configuring' | 'in_progress' | 'completed' | 'cancelled'
  participantRosterIds: string[]
  passedRosterIds: string[]
  draftOrder: string[]
  currentPickIndex: number
  totalRounds: number
  picksPerRound: number
  assetPool: DispersalAsset[]
  sourceRosterIds: string[]
  picks: {
    pickNumber: number
    round: number
    pickInRound: number
    rosterId: string
    assetType?: string
    assetId?: string
    assetDisplayName?: string
    isPassed: boolean
    pickedAt?: string
    isAutoPick?: boolean
  }[]
  currentRosterId: string | null
  currentPickNumber: number
  isComplete: boolean
  startedAt: string | null
  completedAt: string | null
  pickTimeSeconds: number
  autoPickOnTimeout: boolean
  /**
   * When the current pick's clock runs out (`pickDeadlineFor`), the same instant for every viewer and for
   * the server's sweep. Null when no clock runs: not in progress, or no pick timer.
   */
  pickDeadlineAt: string | null
}

/** An expansion draft fills a whole roster from free agents, so it may run longer than a supplemental draft's 10 rounds. */
export const EXPANSION_DRAFT_MAX_ROUNDS = 30
