import type { LineupImpactSummary } from '@/lib/decision-os/trade/rosterImpactSummary'
import type { PublicTradeDecisionReceipt } from '@/lib/league-trade-engine/tradeDecisionReceipt'
import type { TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'

export type LeagueTopTab = 'DRAFT' | 'TEAM' | 'PLAYERS' | 'LEAGUE'

type LeagueVariantMode = 'standard' | 'devy' | 'c2c'

type LeagueRecord = {
  wins: number
  losses: number
  ties: number
}

type LeagueLifecycleSnapshot = {
  state: string
  locked: boolean
  emergencyPaused: boolean
  allowedActions: string[]
}

type LeagueHeaderInfo = {
  id: string
  name: string
  sport: string
  season: number | null
  leagueSize: number | null
  avatarUrl: string | null
  leagueVariant: string | null
  leagueType: string | null
  isDynasty: boolean
  /** Sleeper-style scoring week when present in league settings JSON (e.g. `settings.leg`). */
  currentWeek?: number | null
  /** Canonical lifecycle + permission hints for League Status Bar / commissioner UI. */
  lifecycle?: LeagueLifecycleSnapshot
}

export type LeagueTeamRow = {
  id: string
  externalId: string
  rank: number
  name: string
  handle: string | null
  avatarUrl: string | null
  faab: number | null
  waiverPriority: number | null
  draftPosition: number | null
  record: LeagueRecord
  pointsFor: number
  pointsAgainst: number
  isCurrentUser: boolean
}

type LeagueScoringRow = {
  id: string
  label: string
  value: string
  numericValue: number
  isPositive: boolean
  isNegative: boolean
  isHighlighted: boolean
}

export type LeagueScoringSection = {
  id: string
  title: string
  rows: LeagueScoringRow[]
}

export type LeagueSettingsItem = {
  id: string
  label: string
  value: string
  badge?: string | null
}

export type ResolvedLeaguePlayer = {
  id: string
  name: string
  position: string
  team: string | null
  headshotUrl: string | null
  teamLogoUrl: string | null
  injuryStatus: string | null
  rosterPercent: number | null
  startPercent: number | null
  score: number | null
  trendValue: number | null
  adp: number | null
  ownerLabel?: string | null
  source?: 'pro' | 'college'
  collegeSport?: string | null
  school?: string | null
  conference?: string | null
  classYearLabel?: string | null
  draftGrade?: string | null
  draftYear?: number | null
  projectedLandingSpot?: string | null
  nextGameLabel?: string | null
  badges?: string[]
  stats: Array<{ label: string; value: string }>
}

export type LeagueRosterSlot = {
  id: string
  slot: string
  slotLabel: string
  pill: string
  player: ResolvedLeaguePlayer
}

export type LeagueRosterSection = {
  id: string
  title: string
  emptyLabel: string
  items: LeagueRosterSlot[]
}

export type LeagueRosterCard = {
  rosterId: string
  sourceTeamId: string | null
  teamId: string | null
  teamName: string
  ownerName: string | null
  avatarUrl: string | null
  record: LeagueRecord
  faabRemaining: number | null
  waiverPriority: number | null
  overRosterLimitBy: number
  sections: LeagueRosterSection[]
  collegeSections?: LeagueRosterSection[]
  draftPicks: string[]
}

export type LeagueActivityLine = {
  type: 'add' | 'drop' | 'note'
  label: string
  playerName?: string | null
  playerMeta?: string | null
  headshotUrl?: string | null
}

export type LeagueActivityItem = {
  id: string
  type: 'waiver' | 'trade' | 'message'
  managerName: string
  badge: string
  badgeTone: 'neutral' | 'teal' | 'green'
  /** Display string. Not sortable — use `occurredAt`. */
  timestamp: string
  /** ISO time the move happened, so callers can merge this list with other activity in order. */
  occurredAt?: string | null
  amountLabel?: string | null
  summary?: string | null
  lines: LeagueActivityLine[]
}

export type LeagueTradeAsset = {
  keeperCost?: import('@/lib/pirate/tradeViewTypes').PirateKeeperCost | null
  id: string
  label: string
  sublabel: string | null
  headshotUrl: string | null
  playerId?: string | null
  team?: string | null
  teamLogoUrl?: string | null
  seasonStatsSummary?: string[]
  accent: 'teal' | 'blue' | 'orange' | 'slate'
  /**
   * A draft pick's year, round and original team, read from the pick's own id
   * (`lib/dynasty-core/dynastyDetails.ts`). Absent on every non-pick asset, and on a pick whose row
   * names no round. The dynasty trade screen draws it as a pick chip; `label` is unchanged.
   */
  pick?: { season: number | null; round: number; originalRosterId: string | null; fromRosterId: string | null }
  /** Waiver money in the deal. Absent on every other asset. */
  faabAmount?: number
  /** A draft pick that has since been used: the player drafted with it. Absent on a pick not yet used. */
  drafted?: string | null
  /**
   * Survivor: this player holds a player-bound idol that moves with him in the trade
   * (lib/survivor/playerBoundIdolTransfer.ts). Set only when the idol is public, or the viewer holds it —
   * a secret idol is never revealed to the other side by a trade card.
   */
  idol?: boolean
}

export type LeagueTradeHistoryItem = {
  impactRef?: import('@/components/core-app/screens/ImpactNowReview').ImpactNowRef
  id: string
  /**
   * The saved `evaluateTrade()` receipt for the letter this row shows NOW (Trade OS, design step 5). Null
   * until the receipts migration is applied, and whenever a save fails — the letter is still shown.
   */
  receiptId?: string | null
  direction: 'incoming' | 'outgoing' | 'complete'
  partnerName: string
  partnerAvatarUrl?: string | null
  viewerAvatarUrl?: string | null
  proposerAvatarUrl?: string | null
  receiverAvatarUrl?: string | null
  timestamp: string
  sent: LeagueTradeAsset[]
  received: LeagueTradeAsset[]
  /** Every manager in the deal, in proposal order. Used for accurate multi-team cards. */
  participantSides?: Array<{
    rosterId: string
    name: string
    avatarUrl: string | null
    isViewer: boolean
    /** What this manager SENT (items leaving their roster). */
    assets: LeagueTradeAsset[]
    /**
     * What this manager RECEIVED (items arriving on their roster) — what a trade card lists under
     * their name and letter. Optional only for rows built before it existed.
     */
    received?: LeagueTradeAsset[]
    grade: string | null
    reason: string | null
  }>
  /** Real `AfLeagueTrade.status` (e.g. 'pending', 'awaiting_commissioner', 'accepted').
   *  Optional so pre-existing Sleeper-sourced rows (which never set this) keep working. */
  status?: string
  /** True when the viewer is this league's commissioner and can approve/veto. */
  viewerIsCommissioner?: boolean
  /** True when the viewer is the receiving roster on this trade (can accept/reject). */
  viewerIsReceiver?: boolean
  /** True when the viewer is the proposing roster on this trade (can cancel). */
  viewerIsProposer?: boolean
  /** Viewer belongs to any side of a multi-team trade. Display-only; it grants no action. */
  viewerIsParticipant?: boolean
  /** The roster that proposed the trade — the team a detail pane marks as "Proposed". */
  proposerRosterId?: string
  /** The viewer's roster in this league, or null when they hold none (a commissioner-only view). */
  viewerRosterId?: string | null
  /** When an open offer lapses on its own (`AfLeagueTrade.expiresAt`). Null: no expiry recorded. */
  expiresAt?: string | null
  /** Rosters that have accepted so far (`metadata.acceptedRosterIds`) — the per-team status in a multi-team deal. */
  acceptedRosterIds?: string[]
  /**
   * The league veto vote, for a trade in `awaiting_votes`: tallies, how many veto votes end it (the
   * rule stored with the trade, as `castAfTradeVetoVote` reads it), and the viewer's own vote.
   */
  votes?: { veto: number; allow: number; needed: number; viewerVote: 'veto' | 'allow' | null } | null
  /** The viewer holds a roster, is not a trading party, and the trade is in its veto window. */
  viewerCanVote?: boolean
  decisionAction?: 'accept' | 'counter' | 'decline' | 'review'
  decisionRecommendation?: string | null
  decisionCoveragePct?: number | null
  /** Set on EXECUTED trades, where the commissioner view names both sides rather than a "partner". */
  proposerName?: string
  receiverName?: string
    /** When the trade executed (`processedAt`), for executed-trade rows. */
    executedAt?: string
    /** Proposal-time model snapshot, when live capture existed for this native offer. */
    proposalGrade?: string | null
    proposalGradeReason?: string | null
    proposalValueGiven?: number | null
    proposalValueReceived?: number | null
    proposalCapturedAt?: string | null
    proposalModelVersion?: string | null
    /** Immutable proposal-time evidence receipt. The same payload feeds desktop and mobile. */
    decisionReceipt?: PublicTradeDecisionReceipt | null
    /** Current-market regrade; null when a historical asset cannot be resolved honestly. */
    currentGrade?: string | null
    currentValueGiven?: number | null
    currentValueReceived?: number | null
    currentPricedAt?: string | null
    currentPricingComplete?: boolean
    currentUnresolvedAssets?: string[]
    /**
     * The viewer's lineup effect, on OPEN offers they are a party to. Absent: not computed for this
     * row. `null`: asked for and could not be produced. Render with `lineupImpactLine`.
     */
    rosterImpact?: LineupImpactSummary | null
    /**
     * THE grade for an OPEN offer — the one every trade surface shows for this deal
     * (`lib/decision-os/trade/tradeGrade.ts`). Seen from the viewer's side when they are a party
     * (`leagueGradeSide: 'viewer'`, roster need included), otherwise from the proposer's, without
     * need. Absent on completed rows, whose letters are a different question.
     */
    leagueGrade?: TradeGradeView | null
    leagueGradeSide?: 'viewer' | 'proposer'
    /** Every team's own letter on an OPEN offer, 2 to 5 teams (`lib/trades/teamGrades.ts`). */
    dealGrades?: import('@/lib/trades/teamGrades').DealGrades | null
    /** An ESPN offer's conditional drop, already worded ("and they drop Marvin Harrison Jr."). */
    dropNote?: string | null
  }

export type LeagueTradeBlockItem = {
  id: string
  name: string
  sublabel: string
  headshotUrl: string | null
  accent: 'teal' | 'blue' | 'orange' | 'slate'
}

/** Trade block row for league Trades tab (DB + owner display). */
export type LeagueTradeBlockPanelItem = {
  id: string
  playerId: string
  name: string
  position: string
  team: string | null
  ownerName: string
  /** Stored photo or a verified NFL Sleeper headshot. */
  headshotUrl?: string | null
  /** His club's crest for the league's sport, or null for a club the registry and stored logos do not know. */
  teamLogoUrl?: string | null
  seasonStatsSummary?: string[]
}

export type LeagueTradesData = {
  tradeBlock: LeagueTradeBlockItem[]
  activeTrades: LeagueTradeHistoryItem[]
  history: LeagueTradeHistoryItem[]
}

type LeagueSearchDefenseItem = {
  id: string
  name: string
  teamCode: string | null
  logoUrl: string | null
  watchLabel: string
}

export type LeaguePlayersData = {
  search: LeagueSearchDefenseItem[]
  trend: ResolvedLeaguePlayer[]
  available: ResolvedLeaguePlayer[]
  leaders: ResolvedLeaguePlayer[]
  /**
   * No `trend` list: no college trend is measured (see `lib/devy/devyTrend.ts`), and the one that
   * used to be here ranked a LEVEL (`DevyPlayer.stockTrendDelta`) as if it were a change.
   */
  college: {
    available: ResolvedLeaguePlayer[]
    leaders: ResolvedLeaguePlayer[]
    availablePositions: string[]
    availableSports: string[]
  } | null
}

export type LeagueVariantSummary = {
  mode: LeagueVariantMode
  collegeSports: string[]
  devy: {
    slotCount: number
    irSlots: number
    taxiSlots: number
    scoringEnabled: boolean
  } | null
  c2c: {
    rosterSize: number
    scoringSystem: string
    standingsModel: string
    mixProPlayers: boolean
  } | null
}

export type LeagueDraftSummaryCard = {
  id: string
  title: string
  description: string
  values: Array<{ label: string; value: string }>
}

export type LeagueIntroVideoData = {
  title: string
  subtitle: string
  introVideo: string
  thumbnail: string
  fallbackCopy: string
  shouldAutoOpen: boolean
}

export type LeagueStorylineCardData = {
  title: string
  summary: string
  body?: string | null
  createdAtLabel: string
}

export type LeagueMatchupPreviewCardData = {
  headline: string
  summary: string
  confidenceLabel: string | null
}

export type LeagueKeeperDeclarationItem = {
  id: string
  playerName: string
  status: string
  costLabel: string
}

export type LeaguePowerRankingItem = {
  id: string
  rank: number
  name: string
  record: string
  pointsFor: string
}

export type LeagueBracketMatchupTeam = {
  seed: number | null
  name: string
  avatarUrl: string | null
  score: number | null
  isCurrentUser: boolean
}

export type LeagueBracketMatchup = {
  id: string
  label: string
  teamA: LeagueBracketMatchupTeam | null
  teamB: LeagueBracketMatchupTeam | null
}

export type LeagueBracketRound = {
  id: string
  title: string
  subtitle: string
  matchups: LeagueBracketMatchup[]
}

type LeaguePlayoffBracketData = {
  rounds: LeagueBracketRound[]
}

export type LeagueChatPreview = {
  href: string
  preview: string
  senderName: string | null
}

export type LeagueHomeData = {
  league: LeagueHeaderInfo
  variant: LeagueVariantSummary
  introVideo: LeagueIntroVideoData | null
  currentUserId: string
  isCommissioner: boolean
  /** Resolved role for permission gating in the shell. */
  leagueRole: 'commissioner' | 'co_commissioner' | 'member' | 'viewer' | null
  activeTab: LeagueTopTab
  teamsInDraftOrder: LeagueTeamRow[]
  standings: LeagueTeamRow[]
  settingsItems: LeagueSettingsItem[]
  scoringSections: LeagueScoringSection[]
  roster: LeagueRosterCard
  activity: LeagueActivityItem[]
  trades: LeagueTradesData
  players: LeaguePlayersData
  draftSummaryCards: LeagueDraftSummaryCard[]
  storyline: LeagueStorylineCardData | null
  matchupPreview: LeagueMatchupPreviewCardData | null
  draftRecap: LeagueStorylineCardData | null
  constitution: LeagueStorylineCardData | null
  keeperDeclarations: LeagueKeeperDeclarationItem[]
  powerRankings: LeaguePowerRankingItem[]
  bracket: LeaguePlayoffBracketData
  chat: LeagueChatPreview
}
