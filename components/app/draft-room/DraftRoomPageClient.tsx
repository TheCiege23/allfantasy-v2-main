'use client'

import { TournamentTools } from './TournamentTools'
import { TournamentPickStrip } from './TournamentPickStrip'

import { COMMS_OPEN_EVENT } from '@/components/core-app/comms/commsEvents'
import CommsDock from '@/components/core-app/comms/CommsDock'
import { getTokenSpendRuleMatrixEntry } from '@/lib/tokens/pricing-matrix'
import { queueEntryFromPlayer } from '@/lib/draft-queue-engine/queueEntryFromPlayer'
import { tradeDraftStateFingerprint as buildTradeDraftStateFingerprint } from '@/components/app/draft-room/tradeDraftStateFingerprint'
import { ActiveTeamSwitcher } from '@/components/league/ActiveTeamSwitcher'
import { useState, useCallback, useEffect, useLayoutEffect, useRef, useMemo } from 'react'
import type { ComponentProps } from 'react'
import {
  isAllFantasyAdpEnabled,
  resolveAllFantasyAdpDraftMode,
  buildAllFantasyAdpUrl,
} from '@/lib/adp/allFantasyAdpFlag'
import { useSession } from 'next-auth/react'
import Link from 'next/link'
import dynamic from 'next/dynamic'
const KeeperPanel = dynamic(() => import('@/components/app/draft-room/KeeperPanel'), { ssr: false })
import { DraftRoomShell, type MobileDraftTab } from '@/components/app/draft-room/DraftRoomShell'
import { DraftTopBar } from '@/components/app/draft-room/DraftTopBar'
import { scheduledDraftAutoStarts } from '@/lib/draft/scheduledStartCountdown'
import { AutopickMeToggle, type ViewerAutopickData } from '@/components/app/draft-room/AutopickMeToggle'
import DraftRoomMusicBar, { MUSIC_ROW_ANCHOR_ID } from './DraftRoomMusicBar'
import { readLivePlaylist, type DraftPlaylist } from '@/lib/draft-room/draftPlaylist'
import { useLiveDraftSync } from '@/hooks/useLiveDraftSync'
import { useCommissionerActions } from '@/hooks/useCommissionerActions'
import { useOfflineAuctionSale } from '@/hooks/useOfflineAuctionSale'
import { offlineAuctionMessages } from '@/lib/core-app/messages/offlineAuction'
import { isPlayerDraftedEntry } from '@/components/app/draft-room/PlayerPanel'
const DraftRoomSettingsModal = dynamic(() => import('@/components/app/draft-room/DraftRoomSettingsModal').then(m => m.DraftRoomSettingsModal), { ssr: false })
import { queueNameKey } from '@/components/app/draft-room/QueuePanel'
import { DraftBoard } from '@/components/app/draft-room/DraftBoard'
import type { DraftTeamStripTeamMeta } from '@/components/app/draft-room/DraftTeamStrip'
const PickTradeHistoryModal = dynamic(() => import('@/components/app/draft-room/PickTradeHistoryModal').then(m => m.PickTradeHistoryModal), { ssr: false })
import { useEntitlements } from '@/hooks/useEntitlements'
import { useTokenBalance } from '@/hooks/useTokenBalance'
import { SportAwareDraftRoom } from '@/components/app/draft-room/SportAwareDraftRoom'
import { parseRookieFilterState, type RookieFilterState } from '@/lib/draft-room/rookieFilterState'
import { QueuePanel } from '@/components/app/draft-room/QueuePanel'
import { DraftIntelQueuePanel } from '@/components/app/draft-room/DraftIntelQueuePanel'
import { type DraftChatMessage, type DraftChatSendPayload } from '@/components/app/draft-room/DraftChatPanel'
import { DraftChatDock } from '@/components/app/draft-room/DraftChatDock'
import { DraftHelperPanel } from '@/components/app/draft-room/DraftHelperPanel'
import { currentChimmySurface } from '@/lib/draft-room/chimmySurface'
import { DraftDecisionOsCard } from '@/components/app/draft-room/DraftDecisionOsCard'
import { DraftHelperFloatingWindow } from '@/components/app/draft-room/DraftHelperFloatingWindow'
import { calculateDraftHelperBadgeCount, hasDraftHelperContent } from '@/lib/draft-helper/calculateBadgeCount'
import { useDraftHelperFloatingState } from '@/hooks/useDraftHelperFloatingState'
import { DraftTeamPanel } from '@/components/app/draft-room/DraftTeamPanel'
import { DraftRightDockTabs, type DraftRightDockTab } from '@/components/app/draft-room/DraftRightDockTabs'
import { DraftCenterDockTabBar, type CenterDockTab } from '@/components/app/draft-room/DraftCenterDockTabBar'
import { CHIMMY_PICK_DELAY_MS } from '@/lib/commissioner-ai-draft-manager/chimmyPickTiming'
import {
  ResultsRosterPanel,
  type ResultsRosterPanelTeam,
  type ResultsRosterPanelPick,
} from '@/components/app/draft-room/ResultsRosterPanel'
import { useWeekGames } from '@/components/app/draft-room/useWeekGames'
import { DraftRosterStrip } from '@/components/app/draft-room/DraftRosterStrip'
import { DraftRoundOneAnnouncementOverlay } from '@/components/app/draft-room/DraftRoundOneAnnouncementOverlay'
import { DraftLastPickToast } from '@/components/app/draft-room/DraftLastPickToast'
import { useYourTurnSignals } from '@/components/app/draft-room/useYourTurnSignals'
import { DraftDayShow } from '@/components/draft-day/DraftDayShow'
import { DraftIntroGate } from '@/components/draft/DraftIntroGate'
import type { AuctionPoolSides, DraftAiOverlaySignal, PlayerEntry } from '@/components/app/draft-room/PlayerPanel'
import type { AuctionSpotlightPanelProps } from '@/components/app/draft-room/AuctionSpotlightPanel'
import { buildAuctionTeamLines } from '@/lib/draft-room/auctionTeamLines'
import { pickIsCollege, poolPlayerSide } from '@/lib/draft-room/draftSides'
import { useContractTerms } from '@/components/salary-cap/ContractYearsPicker'
import { defaultAuctionYears } from '@/lib/salary-cap/contractTerms'
import { isSalaryCapWorkspaceLeague } from '@/lib/salary-cap/workspaceTabs'
import type { RoundOneAnnouncementQueueItem } from '@/lib/draft-room/resolvePickAnnouncementAssets'
import { resolvePickAnnouncementAssets, roundOneAnnouncementKey } from '@/lib/draft-room/resolvePickAnnouncementAssets'
import { fillPickHeadshotsFromPool } from '@/lib/draft-room/fillPickHeadshotsFromPool'
import { tileSignatureChipsByOverall } from '@/lib/draft-room/leagueSignature'
import type { DraftRoomLeagueFacts } from '@/lib/draft-room/leagueNote'
import type { DraftWarRoomSnapshot } from '@/components/draft/ai/DraftWarRoom'
import { DraftModeBanner, resolveDraftRoomMode } from '@/components/app/draft-room/DraftModeBanner'
import { KeeperRollCall } from '@/components/app/draft-room/KeeperRollCall'
import { PickClockPlanner } from '@/components/app/draft-room/PickClockPlanner'
import { isLongPickClock, nextPickLabel, normalizeQuietWindow } from '@/lib/draft-room/pickClockPlanning'
import { tradeForPickDraftEligible } from '@/lib/draft-room/tradeForPick'
import { useMessages } from '@/components/i18n/useMessages'
import { draftRoomRedesignMessages } from '@/lib/core-app/messages/draftRoomRedesign'
import { draftRoomHeaderMessages } from '@/lib/core-app/messages/draftRoomHeader'

const DraftPickTradePanel = dynamic(() => import('@/components/app/draft-room/DraftPickTradePanel'), { ssr: false })
const CommissionerControlCenterModal = dynamic(
  () => import('@/components/app/draft-room/CommissionerControlCenterModal'),
  { ssr: false }
)
const PostDraftView = dynamic(() => import('@/components/app/draft-room/PostDraftView'), { ssr: false })
const AuctionSpotlightPanel = dynamic(() => import('@/components/app/draft-room/AuctionSpotlightPanel'), { ssr: false })
const AuctionTeamsPanel = dynamic(() => import('@/components/app/draft-room/AuctionSpotlightPanel').then((mod) => mod.AuctionTeamsPanel), { ssr: false })
const AuctionBidDock = dynamic(() => import('@/components/app/draft-room/AuctionSpotlightPanel').then((mod) => mod.AuctionBidDock), { ssr: false })
const OfflineAuctionPanel = dynamic(() => import('@/components/app/draft-room/OfflineAuctionPanel'), { ssr: false })
const PreDraftWizard = dynamic(
  () => import('@/components/commissioner/PreDraftWizard').then((m) => m.PreDraftWizard),
  { ssr: false },
)
import type { DraftSessionSnapshot, QueueEntry } from '@/lib/live-draft-engine/types'
import {
  buildDraftRoomCoreState,
  resolveEffectiveCurrentPick,
  isPickCommitAllowed,
  isPickCommitAllowedByName,
} from '@/lib/live-draft-engine'
import { formatPickLabel, getUpcomingPickOwners } from '@/lib/live-draft-engine/DraftOrderService'
import type { DraftIntelState, DraftIntelQueueEntry } from '@/lib/draft-intelligence'
import type { DraftUISettings } from '@/lib/draft-defaults/DraftUISettingsResolver'
import { normalizeDraftQueueSizeLimit, trimDraftQueue } from '@/lib/draft-defaults/DraftQueueLimitResolver'
import type { NormalizedDraftEntry } from '@/lib/draft-sports-models/types'
import {
  buildAiAdpLookupMaps,
  expandAiAdpKeysForLookup,
  lookupAiAdpMatch,
} from '@/lib/draft-room/ai-adp-lookup'
import { buildDraftSummaryForAI, buildLiveDraftBrainPayload, canAddToQueue, getDefaultRosterSlotsForSport } from '@/lib/draft-room'
import { computeTeamNeeds, detectByeWeekClusters } from '@/lib/draft-room/teamNeeds'
import type { LiveDraftBrainEnvelope } from '@/lib/live-draft-brain/schemas'
import { IdpDraftExplainerCard } from '@/components/idp/IdpDraftExplainerCard'
import { paidToolFetch, approvePaidToolQuote } from '@/lib/tokens/paidToolClient'
import { tokenConfirmationMessage } from '@/lib/tokens/clientTokenConfirm'
import { DRAFT_ROOM } from '@/lib/analytics/eventNames'
import { sendProductAnalyticsBeacon } from '@/lib/analytics/client'
import { computePicksUntilViewerTurn } from '@/lib/draft-room/computePicksUntilViewer'
import { mergeDraftSessionSnapshot } from '@/lib/draft-room/mergeDraftSessionSnapshot'
import { CommissionerPickEditorPanel, type CommissionerPickEditorPlayerOption } from '@/components/app/draft-room/CommissionerPickEditorPanel'
import { CommissionerAuditLogList } from '@/components/app/draft-room/CommissionerAuditLogList'
import { PreDraftSlotSetupCard } from '@/components/app/draft-room/PreDraftSlotSetupCard'
import { isDraftPickRowEmptyFromSnapshot } from '@/lib/live-draft-engine/draftPickEmpty'
import { draftRoomPickTrace, draftRoomWarn } from '@/lib/draft-room/draftRoomDevLog'
import { buildDraftRoomPageDerivedState } from '@/lib/draft-room/buildDraftRoomPageDerivedState'
import { getPlayerImage, preloadPlayerImage } from '@/lib/players/getPlayerImage'
import { LEAGUE_DRAFT_ROOM_REVALIDATE } from '@/lib/draft-room/emitLeagueDraftRoomRevalidate'
import { DRAFT_QUEUE_CHANGED_EVENT, type DraftQueueChangedDetail } from '@/lib/draft-room/draftQueueChangedEvent'
import { filterPlayersAvailableForDraftAi } from '@/lib/draft-room/availableForDraftAi'
import { buildDraftRoomClientDiagnostics } from '@/lib/draft-room/player-pool-audit'
import type { DraftCopilotInsight } from '@/lib/draft-room/draft-copilot-types'
import { computeRedraftStarterHints } from '@/lib/draft-room/redraftPlanningHints'
import { DraftIntelPanel } from '@/components/app/draft-room/DraftIntelPanel'
import { buildDraftLookahead } from '@/lib/draft-room/draftIntelLookahead'
import type { ManagerHistorySummary } from '@/lib/draft-room/managerDraftHistory'
import { buildPlayerDraftOutlook, pickYoureUpSuggestion } from '@/lib/draft-room/playerDraftOutlook'
import { YoureUpAlert } from '@/components/app/draft-room/YoureUpAlert'
import { DispersalChoices } from './DraftInventorySettings'
import { DraftPreparation } from './DraftPreparation'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { positionLimitText } from '@/lib/core-app/messages/positionLimits'
import {
  formatDynastyDraftKindLabel,
  formatRookieAuctionPolicyNote,
  normalizeDraftSeasonYear,
  readRookieAuctionPolicyNote,
  resolveDynastyDraftKind,
  roomAnnouncesRoundOne,
  shouldDefaultRookiesOnly,
} from '@/lib/draft-room/dynastyDraftIdentity'
import { buildAdpDeltaByOverall, buildAdpLookup, buildSurvivalEstimator } from '@/lib/draft-room/draftPulse'
import {
  buildAssistantFeedByPlayerName,
  getAssistantFeedForPlayer,
} from '@/lib/draft-room/assistantFeedLookup'
import { buildDraftChatPlayerContextFromDisplay } from '@/lib/draft-room/draft-chat-player-context'
import { draftChatMessages } from '@/lib/draft-room/draftChatMessages'
import { draftTipText, recommendationReasonText } from '@/lib/draft-room/draftChatText'
import { messagesFor } from '@/lib/i18n/messages'
import { leagueAccentFor } from '@/lib/draft-room/leagueAccent'
import type { DraftAssistantRoomContext } from '@/components/app/draft-room/PlayerDetailModal'
const PlayerDetailModal = dynamic(() => import('@/components/app/draft-room/PlayerDetailModal').then(m => m.PlayerDetailModal), { ssr: false })
import { readPlanRefusal } from '@/lib/monetization/planRefusal'
import { AfAdpLockContext, afAdpLockOf } from './afAdpLock'
import { readDraftPoolResponse } from '@/lib/draft-room/readDraftPoolResponse'
import { canRetainDraftPool, isSameCachedDraftPool } from '@/lib/draft-room/draftPoolRenderHelpers'
import type { BestBallDraftNotes } from '@/lib/bestball/ai/draftAssistant'

type DraftRoomPageClientProps = {
  /** Draft session id from URL (`/draft/[draftId]/snake`) — used for telemetry / deep links only. */
  draftId?: string
  leagueId: string
  leagueName: string
  /** League avatar/logo. Surfaced in draft-room chrome (top bar). */
  leagueLogoUrl?: string | null
  sport: string
  isDynasty?: boolean
  isCommissioner: boolean
  /** When IDP league, pass 'IDP' for position filters and roster template. */
  formatType?: string
  /** The league's concept (`draftRoomLeagueConceptRaw`); the room's league-type accent (room v2). */
  leagueType?: string | null
  /** League note for the header and snake salary-cap slot salaries (`loadDraftRoomLeagueFacts`). */
  leagueFacts?: DraftRoomLeagueFacts | null
  /** Premium chrome for live snake redraft route. */
  presentationVariant?: 'default' | 'redraft_snake'
  /** The session's draft type as the route resolved it (`snake`, `linear`, `auction`). Picks the simple auction room. */
  draftType?: string | null
  /**
   * Server-rendered snapshot used to seed initial state and avoid the empty
   * flash. Live-sync polling still runs as designed; this only primes the
   * first render. Omit for the legacy client-fetch flow.
   */
  initialSnapshot?: DraftSessionSnapshot | null
  initialPoolJson?: string | null
  initialPoolReadiness?: DraftPoolReadinessClientState | null
}

type DraftRoomChromeTeam = {
  id: string
  externalId?: string | null
  teamName: string
  ownerName: string
  avatarUrl?: string | null
  role?: string | null
  claimedByUserId?: string | null
  isCommissioner?: boolean
  isCoCommissioner?: boolean
}

export type DraftPoolReadinessClientState = {
  ready: boolean
  entryCount: number
  source: 'db-cache' | 'memory-cache' | 'cold' | 'missing'
  syncedAt: string | null
}

export type DraftPoolClientPayload = {
  entries: NormalizedDraftEntry[]
  sport: string
  devyConfig?: { enabled: boolean; devyRounds: number[] }
  c2cConfig?: { enabled: boolean; collegeRounds: number[] }
  isIdp?: boolean
  count?: number
  rosterConfigurationIncomplete?: boolean
  poolType?: string | null
  /** `fallback_no_rookie_data`: a rookies-only session is showing the full pool (no rookie flags). */
  rookieFilterState?: RookieFilterState
  meta?: {
    source?: string
    entryCount?: number
    elapsedMs?: number
    cacheKey?: string
    cachedAt?: string | null
  }
}

function normalizeManagerKey(value: string | null | undefined): string {
  return String(value ?? '').trim().toLowerCase()
}

/** Match `pickCommitFlow` / pool filters — session pick names are compared case-insensitively. */
function normalizeDraftedPlayerName(name: string | null | undefined): string {
  return String(name ?? '').trim().toLowerCase()
}

function resolveInviteLink(payload: { inviteLink?: string | null; inviteCode?: string | null } | null | undefined): string | null {
  const direct = typeof payload?.inviteLink === 'string' ? payload.inviteLink.trim() : ''
  if (direct) return direct
  const inviteCode = typeof payload?.inviteCode === 'string' ? payload.inviteCode.trim() : ''
  if (!inviteCode || typeof window === 'undefined') return null
  return `${window.location.origin}/join?code=${encodeURIComponent(inviteCode)}`
}

function resolveManagerChromeTeam(
  manager: { rosterId: string; displayName: string },
  teams: DraftRoomChromeTeam[],
): DraftRoomChromeTeam | null {
  const rosterId = manager.rosterId.trim()
  const displayName = normalizeManagerKey(manager.displayName)
  return (
    teams.find((team) => team.id === rosterId) ??
    teams.find((team) => String(team.externalId ?? '').trim() === rosterId) ??
    teams.find((team) => normalizeManagerKey(team.teamName) === displayName) ??
    teams.find((team) => normalizeManagerKey(team.ownerName) === displayName) ??
    null
  )
}

function normalizePoolReadiness(
  value: unknown,
): DraftPoolReadinessClientState | null {
  if (!value || typeof value !== 'object') return null
  const source = String((value as { source?: unknown }).source ?? '').trim()
  if (!['db-cache', 'memory-cache', 'cold', 'missing'].includes(source)) return null
  return {
    ready: Boolean((value as { ready?: unknown }).ready),
    entryCount: Number((value as { entryCount?: unknown }).entryCount ?? 0),
    source: source as DraftPoolReadinessClientState['source'],
    syncedAt:
      typeof (value as { syncedAt?: unknown }).syncedAt === 'string'
        ? ((value as { syncedAt: string }).syncedAt ?? null)
        : null,
  }
}

const DRAFT_ROOM_LOCAL_PREFS_KEY_PREFIX = 'af:draft-room-prefs:'
/** One shared empty roster: a new `[]` each render defeated the player pool's memo and React.memo(PlayerPanel). */
const EMPTY_CURRENT_ROSTER: Array<{ playerName: string; position: string; team: string | null }> = []

function mergeDraftChatWire(
  prev: DraftChatMessage[],
  incoming: DraftChatMessage[],
): DraftChatMessage[] {
  const map = new Map<string, DraftChatMessage>()
  for (const m of prev) map.set(m.id, m)
  for (const m of incoming) map.set(m.id, m)
  return Array.from(map.values()).sort(
    (a, b) => new Date(a.at).getTime() - new Date(b.at).getTime(),
  )
}

export function DraftRoomPageClient({
  draftId,
  leagueId,
  leagueName,
  leagueLogoUrl,
  sport,
  isDynasty = false,
  isCommissioner,
  formatType,
  leagueType = null,
  leagueFacts = null,
  presentationVariant = 'default',
  draftType = null,
  initialSnapshot,
  initialPoolReadiness = null,
  initialPoolJson = null,
}: DraftRoomPageClientProps) {
  const leagueAccent = useMemo(() => leagueAccentFor(leagueType, { isDynasty }), [leagueType, isDynasty])
  /*
   * 🛑 THE SIMPLE ROOM: a plain REDRAFT league's snake, linear or auction draft, nothing else (owner, 2026-11-28:
   * "start with snake for redraft", then "now simplify the linear and auction draft rooms too"). Linear runs on the
   * snake route (`routeType 'snake'`), so it arrives as `redraft_snake`; an auction arrives from its own route with
   * `draftType 'auction'` and keeps its nomination stage, bid dock and budgets. Keeper, best ball, dynasty, devy and
   * every specialty room keep what they had. Read from the league, never from a setting, so a league created
   * tomorrow gets it the same as one created today.
   */
  const simpleRoom =
    !isDynasty &&
    String(leagueType ?? '').trim().toLowerCase() === 'redraft' &&
    (presentationVariant === 'redraft_snake' || String(draftType ?? initialSnapshot?.draftType ?? '').toLowerCase() === 'auction')
  const focusedDynastyRoom = isDynasty && String(leagueType ?? '').trim().toLowerCase() === 'dynasty'
  const { data: authSession } = useSession()
  const viewerAppUserId = (authSession?.user as { id?: string } | undefined)?.id ?? null
  const [session, setSession] = useState<DraftSessionSnapshot | null>(initialSnapshot ?? null)
  const sessionRef = useRef<DraftSessionSnapshot | null>(initialSnapshot ?? null)
  useEffect(() => {
    sessionRef.current = session
  }, [session])
  const [queue, setQueue] = useState<QueueEntry[]>([])
  const [draftIntel, setDraftIntel] = useState<DraftIntelState | null>(null)
  const [draftIntelLoading, setDraftIntelLoading] = useState(true)
  const [chatMessages, setChatMessages] = useState<DraftChatMessage[]>([])
  const [chatSyncActive, setChatSyncActive] = useState(false)
  const [loading, setLoading] = useState(initialSnapshot ? false : true)
  /** Set when GET draft/session returns 401/403 so we don't show the misleading "no draft session" copy. */
  const [draftSessionAccess, setDraftSessionAccess] = useState<"ok" | "unauthorized" | "forbidden" | null>(initialSnapshot ? "ok" : null)
  /** True only after repeated failed draft session polls — not routine background sync (avoids top-bar flicker). */
  const [connectionDegraded, setConnectionDegraded] = useState(false)
  /**
   * Pre-draft validation wizard. Opened in-place when `handleStartDraft` runs
   * the validation route and the report comes back with `canStartDraft: false`.
   * Renders as an overlay above the existing DraftRoomShell — never replaces
   * the shell, never navigates, never redirects. The unified-state contract
   * locked by `__tests__/nfl-redraft-snake-draft-board-state.test.ts` (Commit
   * E) is preserved.
   */
  const [showPreDraftValidationWizard, setShowPreDraftValidationWizard] = useState(false)
  /**
   * Slice J: in-place recovery state for `DRAFT_SESSION_MISMATCH` 409
   * responses from the session route. When the server tells the client its
   * view of the draft session is stale, we DO NOT navigate (no
   * `router.push`, `router.replace`, or `window.location.replace`) — that
   * would violate the unified-state contract locked by Commit E. Instead we
   * flip this banner on, schedule a single in-place refetch via
   * `fetchSession`, and clear the flag once the next response is 2xx.
   * After 3 consecutive 409s the banner exposes an inline "Try again" button
   * so the user can retry without leaving the room.
   */
  const [sessionMismatchRecovering, setSessionMismatchRecovering] = useState(false)
  const sessionMismatchRetryTimerRef = useRef<number | null>(null)
  const sessionMismatchAttemptsRef = useRef(0)
  const pollSessionFailStreakRef = useRef(0)
  /** Browser timers are numeric IDs; avoids NodeJS.Timeout vs DOM mismatch in `tsc`. */
  const connectionDegradedTimerRef = useRef<number | null>(null)
  /**
   * Canonical draft state from the last successful `/draft/session` response.
   * Stored in a ref (not state) — never drives renders, only used for dev-mode
   * divergence logging and future migration comparisons.
   */
  const canonicalDraftStateRef = useRef<{
    status: string
    currentPickNumber: number | null
    picksMade: number
    currentTeamId: string | null
    timerEndAt: string | null
  } | null>(null)
  const [commissionerLoading, setCommissionerLoading] = useState(false)
  /** Slice C.1: while a commissioner control or settings PATCH is in flight, the periodic
   * live-sync poll must not overwrite our optimistic patch with the server's pre-action
   * snapshot. Polling continues for queue/chat freshness — only the session/settings merges
   * are skipped while the ref is > 0. */
  const controlActionInflightRef = useRef(0)
  const [governanceBanner, setGovernanceBanner] = useState<{
    variant: 'success' | 'error' | 'info'
    message: string
  } | null>(null)
  const [poolReadiness, setPoolReadiness] = useState<DraftPoolReadinessClientState | null>(initialPoolReadiness)
  const governanceSuccessTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [pickSubmitting, setPickSubmitting] = useState(false)
  const [draftUISettings, setDraftUISettings] = useState<DraftUISettings | null>(null)
  const [onlineRosterIds, setOnlineRosterIds] = useState<string[]>([])
  const [skipPickAllowed, setSkipPickAllowed] = useState(false)
  const [orphanAiStatus, setOrphanAiStatus] = useState<{
    orphanRosterIds: string[]
    recentActions: Array<{ action: string; createdAt: string; reason: string | null; rosterId?: string }>
  } | null>(null)
  const [commissionerAiDraft, setCommissionerAiDraft] = useState<{
    assignedAiTeams: Array<{ teamId: string; teamName: string; aiStyle: string; tradeAggression: string; active: boolean }>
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
  } | null>(null)
  /** Teams a commissioner handed to Chimmy (active Chimmy manager assignments), for every member's room. */
  const [chimmyManagedRosterIds, setChimmyManagedRosterIds] = useState<string[]>([])
  /** The commissioner's draft playlist from the settings poll, so a change reaches this room; undefined until read. */
  const [livePlaylist, setLivePlaylist] = useState<DraftPlaylist | null | undefined>(undefined)
  /** The league's scheduled draft time, from the same settings poll: the top bar counts down to it before the draft. */
  const [scheduledStart, setScheduledStart] = useState<{ iso: string | null; autoStarts: boolean }>({ iso: null, autoStarts: false })
  /** Prisma Chimmy opponent assignments — draft roster ids (see `/api/league/ai-opponents/summary`). */
  const [aiOpponentRosterIds, setAiOpponentRosterIds] = useState<string[]>([])
  /** Draft roster id → Chimmy archetype label for manager strip badges. */
  const [aiArchetypeByRoster, setAiArchetypeByRoster] = useState<Record<string, string>>({})
  const [orphanAiProviderAvailableState, setOrphanAiProviderAvailableState] = useState<boolean>(true)
  const [draftQueueSizeLimit, setDraftQueueSizeLimit] = useState<number>(normalizeDraftQueueSizeLimit(null))
  const [leagueAiAdp, setLeagueAiAdp] = useState<{
    enabled: boolean
    entries: Array<{ playerName: string; position: string; team: string | null; adp: number; sampleSize: number; lowSample?: boolean }>
    totalDrafts: number
    computedAt: string | null
    stale?: boolean
    ageHours?: number | null
    message?: string | null
  } | null>(null)
  const aiAdpLookupMaps = useMemo(
    () => buildAiAdpLookupMaps(leagueAiAdp?.entries ?? null),
    [leagueAiAdp?.entries],
  )
  /**
   * D.5-proper — feature flag + dev-only draft-mode toggle for AllFantasy AI ADP.
   *
   * When `NEXT_PUBLIC_USE_ALLFANTASY_ADP=true`, the draft room hits the new
   * `/api/.../ai-adp?source=allfantasy&draftMode=<mode>` endpoint and bypasses
   * the legacy `lookupAiAdpMatch` client overlay so the resolver-provided
   * `e.aiAdp` value is the single source of truth for the AI ADP column.
   *
   * `?adpMode=test` (URL) or `NEXT_PUBLIC_ALLFANTASY_ADP_DRAFT_MODE=test` (env)
   * lets dev surface seeded harness data without polluting production.
   */
  const useAllFantasyAdp = useMemo(() => isAllFantasyAdpEnabled(), [])
  const allFantasyAdpDraftMode = useMemo(() => {
    const sp =
      typeof window !== 'undefined' && window.location
        ? new URLSearchParams(window.location.search)
        : null
    return resolveAllFantasyAdpDraftMode({ searchParams: sp })
  }, [])
  const [autoPickFromQueue, setAutoPickFromQueue] = useState(false)
  const [awayMode, setAwayMode] = useState(false)
  const [aiQueueReorderEnabled, setAiQueueReorderEnabled] = useState(true)
  const [draftAiExplanationEnabled, setDraftAiExplanationEnabled] = useState(false)
  const [showAiOverlays, setShowAiOverlays] = useState(true)
  const [mobileTab, setMobileTabState] = useState<MobileDraftTab>('board')
  const [centerDockTab, setCenterDockTabState] = useState<CenterDockTab>('queue')
  /*
   * Room v2 (2026-11): on a tablet in portrait (768–1023px) the player pool and the dock take
   * turns at full width under one tab bar. Any dock tab change (a tap, Ask Chimmy, the commissioner
   * pick editor) brings the dock forward; the Players tab brings the pool back. 1024px+ ignores it.
   */
  const [tabletPanel, setTabletPanel] = useState<'players' | 'dock'>('players')
  const setCenterDockTab = useCallback((tab: CenterDockTab) => {
    setCenterDockTabState(tab)
    setTabletPanel('dock')
  }, [])
  const [commissionerEditOverall, setCommissionerEditOverall] = useState<number | null>(null)
  const [commissionerEditModalOpen, setCommissionerEditModalOpen] = useState(false)
  const openCommissionerPickEditor = useCallback((overall: number) => {
    if (!Number.isFinite(overall) || overall < 1) return
    setCommissionerEditOverall(Math.floor(overall))
    setCenterDockTab('commish')
    setCommissionerEditModalOpen(true)
  }, [])
  const floatingHelperState = useDraftHelperFloatingState()
  const setMobileTab = useCallback((tab: MobileDraftTab) => {
    sendProductAnalyticsBeacon(DRAFT_ROOM.MOBILE_TAB, { tab, leagueId })
    setMobileTabState(tab)
  }, [leagueId])
  /*
   * Chimmy lives in a different place at each breakpoint: the phone tray's AI tab, the AI tab of
   * the bottom dock below xl, and the right dock's Chimmy tab at xl+. Every "Ask Chimmy" button
   * opens the ONE that is on screen: both layouts are always mounted and hidden by CSS, so opening
   * all three mounted two invisible chats beside the visible one (see lib/draft-room/chimmySurface).
   * These buttons used to call setMobileTab('helper') alone while no helper panel was mounted, so
   * they did nothing anywhere.
   */
  const [rightDockOpenRequest, setRightDockOpenRequest] =
    useState<{ tab: DraftRightDockTab; key: number } | null>(null)
  const [dockChimmyOpen, setDockChimmyOpen] = useState(false)
  const openChimmy = useCallback(() => {
    const surface = currentChimmySurface()
    if (surface === 'right_dock') {
      setRightDockOpenRequest((prev) => ({ tab: 'chimmy', key: (prev?.key ?? 0) + 1 }))
    } else if (surface === 'bottom_dock') {
      setCenterDockTab('ai')
      setDockChimmyOpen(true)
    } else {
      setMobileTab('helper')
    }
  }, [setMobileTab])
  /*
   * Warm the commissioner control center's chunk once the room is up. It is a lazy client chunk, so
   * its first open waited on the network — behind whatever else the room had in flight. Opening the
   * draft assistant fires about a dozen requests (Chimmy chat, entitlements, providers), and in the
   * mobile Draft Room Regression run the control center then never finished loading. Warming it
   * here makes the commissioner's first open instant and independent of that burst.
   */
  useEffect(() => {
    if (!isCommissioner) return
    void import('@/components/app/draft-room/CommissionerControlCenterModal').catch(() => {})
  }, [isCommissioner])
  const [aiReorderLoading, setAiReorderLoading] = useState(false)
  const [aiReorderExplanation, setAiReorderExplanation] = useState<string | null>(null)
  const [aiReorderExecutionMode, setAiReorderExecutionMode] = useState<string | null>(null)
  const [showBroadcastModal, setShowBroadcastModal] = useState(false)
  const [commissionerLeagues, setCommissionerLeagues] = useState<Array<{ id: string; name: string | null }>>([])
  const [broadcastMessage, setBroadcastMessage] = useState('')
  const [broadcastSelectedIds, setBroadcastSelectedIds] = useState<Set<string>>(new Set())
  const [broadcastSending, setBroadcastSending] = useState(false)
  const [recommendationResult, setRecommendationResult] = useState<{
    recommendation: { player: { name: string; position: string; team?: string | null; adp?: number | null }; reason: string; confidence: number } | null
    alternatives: Array<{ player: { name: string; position: string; team?: string | null }; reason: string; confidence: number }>
    reachWarning: string | null
    valueWarning: string | null
    scarcityInsight: string | null
    stackInsight: string | null
    correlationInsight: string | null
    formatInsight: string | null
    byeNote: string | null
    /** Best ball leagues only: depth targets still short, and a position that must be taken now (audit item F). */
    bestBallNotes?: BestBallDraftNotes | null
    explanation: string
    evidence: string[]
    caveats: string[]
    uncertainty: string | null
    execution?: { mode?: string; lane?: string } | null
  } | null>(null)
  const [recommendationLoading, setRecommendationLoading] = useState(false)
  const [recommendationError, setRecommendationError] = useState<string | null>(null)
  const recommendationRequestKeyRef = useRef('')
  const warRoomDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const warRoomCacheRef = useRef<Map<string, DraftWarRoomSnapshot>>(new Map())
  const [warRoomData, setWarRoomData] = useState<DraftWarRoomSnapshot | null>(null)
  const [warRoomLoading, setWarRoomLoading] = useState(false)
  const [, setWarRoomError] = useState<string | null>(null)
  const [liveBrainEnvelope, setLiveBrainEnvelope] = useState<LiveDraftBrainEnvelope | null>(null)
  const [runAiPickLoading, setRunAiPickLoading] = useState(false)
  const [resyncLoading, setResyncLoading] = useState(false)
  const [showCommissionerModal, setShowCommissionerModal] = useState(false)
  const [draftRoomSettingsOpen, setDraftRoomSettingsOpen] = useState(false)
  /** The simple room's "…" menu additions: what the top bar no longer draws as its own buttons. */
  const simpleRoomMenuItems = useMemo(
    () => [
      { id: 'draft-settings', label: 'Draft settings', testId: 'draft-menu-draft-settings', onSelect: () => setDraftRoomSettingsOpen(true) },
      {
        id: 'music',
        label: 'Music',
        testId: 'draft-menu-music',
        onSelect: () => window.dispatchEvent(new CustomEvent(COMMS_OPEN_EVENT, { detail: { tab: 'music' } })),
      },
    ],
    [],
  )
  const [showTradePanel, setShowTradePanel] = useState(false)
  const [tradePanelGeneration, setTradePanelGeneration] = useState(0)
  const [tradeInitialDraft, setTradeInitialDraft] = useState<{
    giveRound?: number
    receiveRound?: number
    receiverRosterId?: string
    targetPick?: { round: number; slot: number; overall: number } | null
  } | null>(null)
  const [pendingTradesCount, setPendingTradesCount] = useState(0)
  const [roundOneAnnouncementQueue, setRoundOneAnnouncementQueue] = useState<RoundOneAnnouncementQueueItem[]>([])
  const roundOneSeenPickIdsRef = useRef(new Set<string>())
  const roundOneBootstrapRef = useRef(false)
  const [pickError, setPickError] = useState<string | null>(null)
  const [draftPool, setDraftPool] = useState<DraftPoolClientPayload | null>(() =>
    initialPoolJson && initialSnapshot ? JSON.parse(initialPoolJson) : null,
  )
  // AF ADP's lock for a viewer whose plan does not include it (./afAdpLock.tsx), read off the pool response.
  const [afAdpLock, setAfAdpLock] = useState<ReturnType<typeof afAdpLockOf>>(() => afAdpLockOf(draftPool))
  const [poolFetching, setPoolFetching] = useState(true)
  const [poolError, setPoolError] = useState(false)
  const [draftAssistantContext, setDraftAssistantContext] = useState<{
    sport: string
    headlines: Array<{
      id: string
      title: string
      playerName?: string | null
      team?: string | null
      publishedAt?: string | null
      source?: string | null
    }>
    injuries: Array<{
      playerName: string
      team?: string | null
      status?: string | null
      note?: string | null
      reportedAt?: string | null
      source?: string | null
    }>
    sportsFeed: {
      available: boolean
      updatedAt?: string | null
      sourceKeys?: string[]
      digest?: string | null
    }
  } | null>(null)
  const [leagueTeams, setLeagueTeams] = useState<DraftRoomChromeTeam[]>([])
  /** `League.season` from /api/league/settings — the rookie class year of a dynasty rookie draft. */
  const [leagueSeasonYear, setLeagueSeasonYear] = useState<number | null>(null)
  const [rosterConfig, setRosterConfig] = useState<{
    starterSlots: Record<string, number>
    benchSlots: number
    taxiSlots: number
    devySlots: number
    orderedSlotLabels?: string[]
  } | null>(null)
  const [inviteLink, setInviteLink] = useState<string | null>(null)
  const [, setClaimableRosterIds] = useState<string[]>([])
  const [tradeHistoryOpen, setTradeHistoryOpen] = useState(false)
  const [tradeHistoryFocus, setTradeHistoryFocus] = useState<{
    round: number
    originalRosterId: string
  } | null>(null)
  const entitlements = useEntitlements()
  const tokenBalance = useTokenBalance()
  const hasAiSubscription =
    entitlements.hasPro || entitlements.hasSupreme || entitlements.hasCommissioner
  /**
   * Token-balance fallback: free-tier users who've bought AF token packs still
   * get to use AI features, spending one token per request. Gate is true when
   * EITHER a qualifying subscription is active OR balance > 0.
   */
  const hasAiAccess = hasAiSubscription || (tokenBalance.balance != null && tokenBalance.balance > 0)
  const resolvedOrphanAiProviderAvailable =
    (session as { orphanAiProviderAvailable?: boolean } | null)?.orphanAiProviderAvailable ??
    orphanAiProviderAvailableState ??
    true
  const [auctionNominateLoading, setAuctionNominateLoading] = useState(false)
  const [auctionBidLoading, setAuctionBidLoading] = useState(false)
  const [auctionResolveLoading, setAuctionResolveLoading] = useState(false)
  const [autopickExpiredLoading, setAutopickExpiredLoading] = useState(false)
  const [helperSelectedPlayer] = useState<{ name: string; position: string; team?: string | null } | null>(null)
  /** Board tile tapped — its overall; the card reads the live pick so a commissioner edit shows through. */
  const [boardCardOverall, setBoardCardOverall] = useState<number | null>(null)

  const localPrefsKey = `${DRAFT_ROOM_LOCAL_PREFS_KEY_PREFIX}${leagueId}`

  /** Draft room uses normalized pool from fetchDraftPool only; skip useLeagueSectionData to avoid duplicate /api/mock-draft/adp. */
  const draftData = null as { entries?: PlayerEntry[] } | null
  const poolLoading = poolFetching && draftPool === null
  const poolLoadingMessage =
    draftPool === null && poolReadiness?.ready === false
      ? 'Preparing player pool...'
      : 'Loading player pool...'
  const effectiveDraftSport = draftPool?.sport ?? sport

  /*
   * A kept player is taken from the first pick, not from the round his keeper slot comes up. He is on
   * his team's roster already and the server refuses him to anyone else, but until his slot was
   * reached he sat in the available list, the queue and the pick suggestions like any free player
   * (walked locally 2026-11-20: keepers costing rounds 5 and 10 listed as available in round 1).
   */
  const keeperLocks = (session as DraftSessionSnapshot | null)?.keeper?.locks
  const { draftedNames, draftedPlayerIds } = useMemo(() => {
    const holder = session?.currentPick?.rosterId ?? (session as { currentUserRosterId?: string } | null)?.currentUserRosterId
    const copies = session?.playerCopies ?? 1
    const picks = session?.picks ?? []
    const owners = new Map<string, Set<string>>()
    for (const pick of picks) {
      const id = pick.playerId?.trim()
      if (!id) continue
      const teams = owners.get(id) ?? new Set<string>()
      teams.add(pick.rosterId)
      owners.set(id, teams)
    }
    const draftedNames = new Set<string>()
    const draftedPlayerIds = new Set<string>()
    for (const pick of [...picks, ...(keeperLocks ?? [])]) {
      const id = pick.playerId?.trim()
      const teams = id && owners.get(id)
      if (copies > 1 && teams && teams.size < copies && !teams.has(holder ?? '') && !('isKeeper' in pick)) continue
      if (id) draftedPlayerIds.add(id)
      const name = normalizeDraftedPlayerName(pick.playerName)
      if (name) draftedNames.add(name)
    }
    return { draftedNames, draftedPlayerIds }
  }, [session, keeperLocks])
  /** Single source for on-clock team, overall, and timer anchor — derived only from `session`. */
  const draftCore = useMemo(
    () => (session ? buildDraftRoomCoreState(session) : null),
    [session],
  )
  /** On-clock pick — uses resolver when session.currentPick is briefly null (poll/reconnect races). */
  const currentPick = useMemo(
    () => (session ? resolveEffectiveCurrentPick(session) : null),
    [session],
  )
  /** Board-only on purpose: see tradeDraftStateFingerprint for why `updatedAt` is not in it. */
  const tradeDraftStateFingerprint = useMemo(
    () => buildTradeDraftStateFingerprint(session, currentPick?.overall),
    [session, currentPick],
  )
  /** An auction held in person: nobody nominates or bids here, and the commissioner enters each sale. */
  const offlineAuction = session?.draftType === 'auction' && draftUISettings?.executionMode === 'offline'

  /** Fallback when Chimmy SSE has not emitted (no roster yet) or intel is idle: picks until the viewer's turn. */
  /**
   * 🛑 The LIVE session decides "You're up next", never the Chimmy intel copy. Intel only
   * refreshes when Chimmy emits an event, so its count went stale between picks and the top
   * bar kept telling a manager "You're up next" after the board had moved past them. The
   * session updates on every pick and knows whose seat this viewer holds; a viewer with no
   * seat (commissioner watching, spectator) gets nothing. Intel is used only when it describes
   * the same pick the session is on.
   */
  const ribbonPicksUntilUser = useMemo(() => {
    // The room calls the players out in its own order, so nobody here has a next turn.
    if (offlineAuction) return null
    if (!session || (session.status !== 'in_progress' && session.status !== 'paused')) return null
    const rid = (session as DraftSessionSnapshot & { currentUserRosterId?: string }).currentUserRosterId
    if (!rid) return null
    const live = computePicksUntilViewerTurn(session as DraftSessionSnapshot, rid)
    if (live != null) return live
    const onClockOverall = resolveEffectiveCurrentPick(session)?.overall ?? null
    if (
      draftIntel?.picksUntilUser != null &&
      draftIntel.rosterId === rid &&
      onClockOverall != null &&
      draftIntel.currentOverall === onClockOverall
    ) {
      return draftIntel.picksUntilUser
    }
    return null
  }, [draftIntel?.picksUntilUser, draftIntel?.rosterId, draftIntel?.currentOverall, session, offlineAuction])
  const players: PlayerEntry[] = useMemo(() => {
    const rawEntries = Array.isArray(draftPool?.entries)
      ? draftPool.entries
      : Array.isArray((draftData as any)?.entries)
        ? (draftData as any).entries
        : []
    const useNormalizedPool = Array.isArray(draftPool?.entries) && draftPool.entries.length > 0
    return useNormalizedPool
      ? (rawEntries as NormalizedDraftEntry[]).map((e) => {
          const name = e.name ?? e.display?.displayName ?? ''
          const position = e.position ?? e.display?.metadata?.position ?? ''
          const team = e.team ?? e.display?.metadata?.teamAbbreviation ?? null
          const age = Number(e.age)
          // D.5-proper — when the AllFantasy snapshot flag is on, the resolver-provided
          // `e.aiAdp` is the single source of truth. Skip the legacy lookup so we never
          // overwrite resolver values with cross-context data.
          /*
           * The AllFantasy board is now PRIMARY and the legacy overlay only fills gaps.
           *
           * Before this, the flag was a hard either/or and its default (off) let the legacy
           * client overlay OVERRIDE the resolver value wherever it had a match - so the fixed
           * board was being shadowed by the old engine on the one screen that matters. Flipping
           * the flag on fixed that but discarded legacy coverage for players our board lacks.
           * Neither branch was right: one shadowed the good data, the other threw away the
           * fallback.
           *
           * Default now: `e.aiAdp` wins, legacy fills only where we have nothing. Strictly
           * additive - no league loses a value it had. NEXT_PUBLIC_USE_ALLFANTASY_ADP=true keeps
           * its documented meaning as STRICT mode: AllFantasy only, no legacy fill.
           */
          const ai =
            draftUISettings?.aiAdpEnabled && !useAllFantasyAdp
              ? lookupAiAdpMatch(aiAdpLookupMaps, name, position, team)
              : null
          return {
            id: e.playerId ?? e.display?.playerId ?? name,
            name,
            position,
            team,
            adp: e.adp ?? e.display?.stats?.adp ?? null,
            byeWeek: e.byeWeek ?? e.display?.metadata?.byeWeek ?? null,
            aiAdp: e.aiAdp ?? (ai ? ai.adp : null),
            aiAdpSampleSize: e.aiAdp != null ? e.aiAdpSampleSize : ai?.sampleSize,
            aiAdpLowSample: e.aiAdp != null ? e.aiAdpLowSample : ai?.lowSample,
            /* Provenance travels with the value so the cell can say projected vs measured. */
            aiAdpSource: e.aiAdp != null ? e.aiAdpSource ?? null : null,
            aiAdpTeamCounts: e.aiAdp != null ? e.aiAdpTeamCounts ?? null : null,
            afAdp: e.afAdp ?? null,
            afAdpContributions: e.afAdpContributions ?? null,
            afAdpImportedSampleSize: e.afAdpImportedSampleSize ?? null,
            afAdpOwnSampleSize: e.afAdpOwnSampleSize ?? null,
            display: e.display ?? null,
            sport: effectiveDraftSport,
            yearsExp: e.yearsExp,
            isRookie: e.isRookie,
            rookieVerdict: e.rookieVerdict,
            age: Number.isFinite(age) && age > 0 ? age : null,
            draftYear: e.draftYear,
            rookieYear: e.rookieYear,
            debutYear: e.debutYear,
            firstSeasonYear: e.firstSeasonYear,
            classYear: e.classYear,
            isDevy: e.isDevy,
            school: e.school ?? null,
            classYearLabel: e.classYearLabel ?? e.display?.metadata?.classYearLabel ?? null,
            recruitingRank: typeof e.recruitingRank === 'number' ? e.recruitingRank : null,
            draftOutlookPct: typeof e.draftOutlookPct === 'number' ? e.draftOutlookPct : null,
            draftOutlookFloor: e.draftOutlookFloor === true,
            transferNote: e.transferNote ?? null,
            depthNote: e.depthNote ?? null,
            draftGrade: e.draftGrade ?? e.display?.metadata?.draftGrade ?? null,
            projectedLandingSpot: e.projectedLandingSpot ?? e.display?.metadata?.projectedLandingSpot ?? null,
            graduatedToNFL: e.graduatedToNFL,
            poolType: e.poolType,
            nflDraftProjectionSplits: e.nflDraftProjectionSplits ?? null,
            ...(e.prospectSource === 'fantrax' ? { prospectSource: 'fantrax' as const } : {}),
          }
        })
      : rawEntries.map((e: any) => {
          const name = e.name ?? e.playerName ?? ''
          const position = e.position ?? ''
          const team = e.team ?? null
          // D.5-proper — see note above; flag bypasses legacy lookup.
          /* See the note on the first branch: board first, legacy fills gaps. */
          const ai =
            draftUISettings?.aiAdpEnabled && !useAllFantasyAdp
              ? lookupAiAdpMatch(aiAdpLookupMaps, name, position, team)
              : null
          return {
            id: e.id ?? e.playerId ?? name,
            name,
            position,
            team,
            adp: e.adp ?? e.rank ?? null,
            byeWeek: e.byeWeek ?? null,
            aiAdp: e.aiAdp ?? (ai ? ai.adp : null),
            aiAdpSampleSize: e.aiAdp != null ? e.aiAdpSampleSize : ai?.sampleSize,
            aiAdpLowSample: e.aiAdp != null ? e.aiAdpLowSample : ai?.lowSample,
            /* Provenance travels with the value so the cell can say projected vs measured. */
            aiAdpSource: e.aiAdp != null ? e.aiAdpSource ?? null : null,
            aiAdpTeamCounts: e.aiAdp != null ? e.aiAdpTeamCounts ?? null : null,
            afAdp: e.afAdp ?? null,
            afAdpContributions: e.afAdpContributions ?? null,
            afAdpImportedSampleSize: e.afAdpImportedSampleSize ?? null,
            afAdpOwnSampleSize: e.afAdpOwnSampleSize ?? null,
          }
        })
  }, [draftPool, draftData, aiAdpLookupMaps, draftUISettings?.aiAdpEnabled, useAllFantasyAdp, effectiveDraftSport])

  /** Draft pulse strip + board steal/reach badges — market ADP only (see lib/draft-room/draftPulse). */
  const pulseAvailablePlayers = useMemo(
    () => draftedNames.size || draftedPlayerIds.size
      ? filterPlayersAvailableForDraftAi(players, draftedNames, draftedPlayerIds)
      : players,
    [players, draftedNames, draftedPlayerIds],
  )
  // One pool index for the board and lookahead, even as the clock and picks change.
  const poolAdpLookup = useMemo(() => buildAdpLookup(players), [players])
  const boardAdpDeltaByOverall = useMemo(
    () => session?.picks?.length ? buildAdpDeltaByOverall(session.picks, poolAdpLookup) : {},
    [session?.picks, poolAdpLookup],
  )
  // Picks saved without a photo (auto / AI picks outside the NFL) take the pool's headshot.
  const boardPicks = useMemo(
    () => fillPickHeadshotsFromPool(session?.picks ?? [], players),
    [session?.picks, players],
  )
  /** League signature (room v2): age, or a college pick's class, for the concepts that draft on it. */
  const boardSignatureByOverall = useMemo(
    () =>
      tileSignatureChipsByOverall(
        leagueAccent.concept,
        session?.picks ?? [],
        Array.isArray(draftPool?.entries) ? (draftPool.entries as NormalizedDraftEntry[]) : [],
      ),
    [leagueAccent.concept, session?.picks, draftPool?.entries],
  )

  const playerAuditFingerprintRef = useRef('')
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_DRAFT_PLAYER_AUDIT !== 'true') return
    if (players.length === 0) return

    const diagnostics = buildDraftRoomClientDiagnostics(
      players.map((player) => ({
        id: player.playerId ?? player.id ?? null,
        name: player.name,
        position: player.position,
        team: player.team,
        imageUrl: player.display?.assets?.headshotUrl ?? null,
      })),
    )

    if (!diagnostics.hasIssues) return

    const fingerprint = JSON.stringify({
      totalPlayers: diagnostics.totalPlayers,
      duplicatePlayerIds: diagnostics.duplicatePlayerIds,
      duplicateNormalizedNames: diagnostics.duplicateNormalizedNames,
      missingImages: diagnostics.missingImages,
      malformedNameExamples: diagnostics.malformedNameExamples,
      missingTeamOrPosition: diagnostics.missingTeamOrPosition,
    })
    if (playerAuditFingerprintRef.current === fingerprint) return

    playerAuditFingerprintRef.current = fingerprint
    console.warn('[draft-room/player-audit]', {
      leagueId,
      diagnostics,
    })
  }, [leagueId, players])

  const commissionerPickEditorPlayers: CommissionerPickEditorPlayerOption[] = useMemo(() => {
    const filledPicks = (session?.picks ?? []).filter(
      (p) =>
        !isDraftPickRowEmptyFromSnapshot({
          playerName: p.playerName,
          position: p.position,
          pickMetadata: (p as { pickMetadata?: unknown }).pickMetadata,
          pickEditorEmpty: p.pickEditorEmpty,
        }),
    )
    const draftedNameSet = new Set(filledPicks.map((p) => p.playerName.trim().toLowerCase()).filter(Boolean))
    const draftedIdSet = new Set(
      filledPicks.map((p) => String(p.playerId ?? '').trim()).filter(Boolean),
    )
    return players
      .filter((p) => {
        if (!p.name || !p.position) return false
        const pid = String(p.playerId ?? p.id ?? '').trim()
        if (pid && draftedIdSet.has(pid)) return false
        return !draftedNameSet.has(p.name.trim().toLowerCase())
      })
      .slice(0, 500)
      .map((p) => ({
        id: p.playerId ?? p.id ?? p.name,
        name: p.name,
        position: p.position,
        team: p.team ?? null,
        byeWeek: p.byeWeek ?? null,
        imageUrl: p.display?.assets?.headshotUrl ?? null,
      }))
  }, [players, session?.picks])

  const boardCardPick = useMemo(
    () => (boardCardOverall == null ? null : (session?.picks ?? []).find((p) => p.overall === boardCardOverall && p.playerName?.trim()) ?? null),
    [boardCardOverall, session?.picks],
  )
  const boardCardPool = useMemo(() => {
    if (!boardCardPick) return null
    const name = boardCardPick.playerName.trim().toLowerCase()
    return (
      (boardCardPick.playerId ? players.find((p) => p.id === boardCardPick.playerId || p.playerId === boardCardPick.playerId) : undefined) ??
      players.find((p) => p.name.trim().toLowerCase() === name) ??
      null
    )
  }, [boardCardPick, players])

  useEffect(() => {
    roundOneSeenPickIdsRef.current.clear()
    roundOneBootstrapRef.current = false
    setRoundOneAnnouncementQueue([])
  }, [leagueId])

  const dismissRoundOneAnnouncement = useCallback(() => {
    setRoundOneAnnouncementQueue((q) => q.slice(1))
  }, [])

  useEffect(() => {
    if (!session?.picks || session.status !== 'in_progress') return

    const picks = session.picks ?? []
    if (!roundOneBootstrapRef.current) {
      for (const p of picks) roundOneSeenPickIdsRef.current.add(roundOneAnnouncementKey(p))
      roundOneBootstrapRef.current = true
      return
    }

    // Redraft snake rooms and every non-auction dynasty room announce round 1 (see
    // `roomAnnouncesRoundOne` for why dynasty lost it and gets it back).
    const rsRoom = roomAnnouncesRoundOne({ presentationVariant, isDynasty, draftType: session.draftType })
    const visualsOn = draftUISettings?.roundOnePickAnnouncementEnabled !== false

    for (const p of picks) {
      const seenKey = roundOneAnnouncementKey(p)
      if (roundOneSeenPickIdsRef.current.has(seenKey)) continue
      roundOneSeenPickIdsRef.current.add(seenKey)
      if (!rsRoom || !visualsOn || p.round !== 1 || p.pickEditorEmpty || p.source === 'keeper' || !p.playerName?.trim()) continue

      const assets = resolvePickAnnouncementAssets(p, players)
      setRoundOneAnnouncementQueue((prev) =>
        [...prev, { id: p.id, pick: p, ...assets }].slice(-4),
      )
    }
  }, [
    session?.picks,
    session?.status,
    session?.version,
    players,
    presentationVariant,
    isDynasty,
    session?.draftType,
    draftUISettings?.roundOnePickAnnouncementEnabled,
  ])

  const assistantFeedByName = useMemo(
    () =>
      buildAssistantFeedByPlayerName(draftAssistantContext?.headlines ?? [], draftAssistantContext?.injuries ?? []),
    [draftAssistantContext],
  )

  const assistantFeedBriefForRecommend = useMemo(() => {
    const ctx = draftAssistantContext
    if (!ctx) return ''
    const chunks: string[] = []
    for (const h of ctx.headlines.slice(0, 5)) {
      const t = typeof h.title === 'string' ? h.title.trim() : ''
      if (!t) continue
      chunks.push(h.playerName ? `${h.playerName}: ${t}` : t)
    }
    for (const inj of ctx.injuries.slice(0, 5)) {
      const bits = [inj.playerName, inj.team, inj.status, inj.note].filter(
        (x): x is string => typeof x === 'string' && x.trim().length > 0,
      )
      if (bits.length) chunks.push(bits.join(' '))
    }
    const digest = ctx.sportsFeed?.digest?.trim()
    if (digest) chunks.push(digest)
    return chunks.join(' | ').slice(0, 600)
  }, [draftAssistantContext])

  const resolvePlayerFromPool = useCallback(
    (name: string, position: string) =>
      players.find(
        (p) =>
          p.name.trim().toLowerCase() === name.trim().toLowerCase() &&
          p.position.trim().toLowerCase() === position.trim().toLowerCase(),
      ) ?? null,
    [players],
  )

  /** Chimmy layers must never surface players who are already drafted or missing from the live pool. */
  const isAiRecommendationPlayerAvailable = useCallback(
    (name: string, position: string): boolean => {
      const resolved = resolvePlayerFromPool(name, position)
      if (!resolved) return false
      if (
        !isPickCommitAllowedByName({
          canDraft: true,
          playerName: resolved.name,
          draftedNames,
        })
      ) {
        return false
      }
      const pidRaw = resolved.display?.playerId ?? resolved.id ?? null
      const pid =
        pidRaw != null &&
        String(pidRaw).trim() !== '' &&
        !String(pidRaw).startsWith('name:')
          ? String(pidRaw).trim()
          : null
      if (
        pid &&
        !isPickCommitAllowed({
          canDraft: true,
          playerId: pid,
          draftedPlayerIds,
        })
      ) {
        return false
      }
      return true
    },
    [resolvePlayerFromPool, draftedNames, draftedPlayerIds],
  )

  const getAssistantRoomContext = useCallback(
    (player: PlayerEntry): DraftAssistantRoomContext | null => {
      const snap = getAssistantFeedForPlayer(assistantFeedByName, player.name, player.team)
      const digestRaw = draftAssistantContext?.sportsFeed?.digest?.trim()
      const digestPreview =
        digestRaw && digestRaw.length > 280 ? `${digestRaw.slice(0, 277)}…` : digestRaw ?? null
      const headline = snap?.headlineTitle?.trim() || null
      const injuryLine =
        snap?.injuryStatus || snap?.injuryNote
          ? [snap.injuryStatus, snap.injuryNote].filter(Boolean).join(' · ')
          : null
      if (!headline && !injuryLine && !digestPreview) return null
      return { headline, injuryLine, digestPreview }
    },
    [assistantFeedByName, draftAssistantContext?.sportsFeed?.digest],
  )

  const currentUserRosterId = (session as any)?.currentUserRosterId as string | undefined
  const rosterConfigBlocked = Boolean(session?.rosterConfigurationIncomplete || draftPool?.rosterConfigurationIncomplete)

  const commissionerOfflinePick = Boolean(draftUISettings?.executionMode === 'offline' && isCommissioner)
  /**
   * Auto draft: the server makes every pick, for every team. Nobody is on a clock, so the room shows
   * no countdown, no "You're up" alert and no pick planner (reported from a live auto draft,
   * 2026-11-25: "the timer is still showing").
   */
  const isAutoDraft = draftUISettings?.executionMode === 'auto'
  const draftRoomMode = resolveDraftRoomMode({
    executionMode: draftUISettings?.executionMode ?? null,
    // The full-width "Auto-pick is on" banner is gone from the live room (2026-11-19): the seat's
    // AUTO badge and the checked switch in the Queue tab say the same thing without a row of board.
    viewerAutopickEnabled: false,
  })
  const isCurrentUserOnClock = Boolean(
    !offlineAuction &&
      currentUserRosterId &&
      draftCore?.draftStarted &&
      draftCore.currentOverall > 0 &&
      draftCore.currentTeamId === currentUserRosterId,
  )
  // Tab title, chime and a background notification when the clock reaches this seat (useYourTurnSignals).
  useYourTurnSignals({
    active: session?.status === 'in_progress' && !isAutoDraft && session?.draftType !== 'auction' && !!currentUserRosterId,
    onClock: isCurrentUserOnClock,
    picksUntil: ribbonPicksUntilUser,
    pickLabel:
      currentPick?.overall != null ? formatPickLabel(currentPick.overall, Math.max(1, session?.teamCount ?? 1)) : null,
  })
  // Commissioner quiet hours, if set — the same window the server freezes the clock for.
  const pickClockQuietWindow = useMemo(
    () => normalizeQuietWindow(draftUISettings?.slowDraftPauseWindow),
    [draftUISettings?.slowDraftPauseWindow],
  )
  const pickTimesMs = useMemo(
    () => (session?.picks ?? []).map((pick) => Date.parse(String(pick.createdAt ?? ''))).filter((t) => Number.isFinite(t)),
    [session?.picks],
  )
  const overnightBlocksUserPicks = Boolean(
    session?.status === 'in_progress' &&
      session.timer?.pauseReason === 'overnight_window' &&
      draftUISettings?.allowPicksDuringOvernightPause !== true,
  )
  const snakeCanDraftRaw = useMemo(
    () =>
      session != null &&
      session.status === 'in_progress' &&
      !overnightBlocksUserPicks &&
      !commissionerLoading &&
      draftCore?.draftStarted === true &&
      draftCore.currentOverall > 0 &&
      pickSubmitting === false &&
      (commissionerOfflinePick || isCurrentUserOnClock),
    [session, draftCore, pickSubmitting, commissionerOfflinePick, isCurrentUserOnClock, overnightBlocksUserPicks, commissionerLoading],
  )

  useEffect(() => {
    if (snakeCanDraftRaw || session?.status !== 'in_progress') return
    console.warn('[draft-gate] picks blocked', {
      draftStarted: draftCore?.draftStarted,
      currentOverall: draftCore?.currentOverall,
      onClockTeam: draftCore?.currentTeamId,
      viewerRosterId: currentUserRosterId,
      rosterMatch: draftCore?.currentTeamId === currentUserRosterId,
      commissionerLoading,
      pickSubmitting,
      overnightBlocked: overnightBlocksUserPicks,
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snakeCanDraftRaw, session?.status])

  const isAuctionDraft = session?.draftType === 'auction'
  const auctionNom = session?.auction
  const auctionNominator = auctionNom?.nominationOrder?.[auctionNom?.auctionState?.nominationOrderIndex ?? 0]
  const isMyTurnToNominateDraft = Boolean(
    isAuctionDraft && !offlineAuction && currentUserRosterId != null && auctionNominator?.rosterId === currentUserRosterId,
  )
  const auctionCanBidRaw = Boolean(
    isAuctionDraft &&
      session?.status === 'in_progress' &&
      Boolean(currentUserRosterId) &&
      auctionNom?.auctionState?.currentNomination != null,
  )

  const draftRoomState = useMemo(
    () =>
      buildDraftRoomPageDerivedState({
        session,
        draftCore,
        currentPick,
        players,
        draftedNames,
        draftedPlayerIds,
        isCommissioner,
        rosterConfigurationIncomplete: rosterConfigBlocked,
        rosterConfigurationMessage: session?.rosterConfigurationMessage ?? null,
        snakeCanDraft: snakeCanDraftRaw,
        auctionCanNominate: isMyTurnToNominateDraft,
        auctionCanBid: auctionCanBidRaw,
      }),
    [
      session,
      draftCore,
      currentPick,
      players,
      draftedNames,
      draftedPlayerIds,
      isCommissioner,
      rosterConfigBlocked,
      session?.rosterConfigurationMessage,
      snakeCanDraftRaw,
      isMyTurnToNominateDraft,
      auctionCanBidRaw,
    ],
  )

  // An auto draft takes no pick by hand: the Draft buttons go, and the banner above the board says why.
  // The server refuses the pick too (lib/live-draft-engine/autoDraftPickRule.ts).
  const canDraft = draftRoomState.canDraft && !isAutoDraft

  // Relocated below draftRoomState: this render-time const reads draftRoomState.canStart,
  // so it must be evaluated after the useMemo above to avoid a temporal-dead-zone crash
  // ("Cannot access 'draftRoomState' before initialization"). Consumers are far below.
  const startDraftBlocked =
    draftRoomState.canStart &&
    (poolReadiness?.ready === false || poolFetching || !draftPool || draftPool.entries.length === 0)

  useEffect(() => {
    if (!session) return
    draftRoomPickTrace({
      event: 'draft-gate',
      sessionStatus: session.status,
      sessionCurrentPickOverall: session.currentPick?.overall ?? null,
      effectivePickOverall: currentPick?.overall ?? null,
      draftStarted: draftCore?.draftStarted,
      currentOverall: draftCore?.currentOverall,
      currentUserRosterId,
      currentTeamId: draftCore?.currentTeamId,
      slotOrderLen: session.slotOrder?.length ?? 0,
      rounds: session.rounds,
      teamCount: session.teamCount,
      isCurrentUserOnClock,
      canDraft,
      pickSubmitting,
      timerMode: draftRoomState.timerMode,
      timerStatus: session.timer?.status,
      timerEndAt: session.timer?.timerEndAt ?? session.timerEndAt ?? null,
      sessionVersion: session.version,
      updatedAt: session.updatedAt,
    })
  }, [
    session,
    currentPick?.overall,
    draftCore?.draftStarted,
    draftCore?.currentOverall,
    draftCore?.currentTeamId,
    currentUserRosterId,
    isCurrentUserOnClock,
    canDraft,
    draftRoomState.timerMode,
    pickSubmitting,
  ])

  const poolRequest = useRef(0)
  const fetchDraftPool = useCallback(async () => {
    // A slow response from before a settings change must not undo its revalidation.
    const request = ++poolRequest.current
    if (!leagueId) {
      setPoolFetching(false)
      return
    }
    setPoolFetching(true)
    setPoolError(false)
    const endpoint = `/api/leagues/${encodeURIComponent(leagueId)}/draft/pool`
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
    try {
      const response = await readDraftPoolResponse(
        () => fetch(endpoint, { cache: 'no-store', signal: AbortSignal.timeout(60000) }),
        () => request === poolRequest.current,
      )
      const elapsedMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt)
      if (request !== poolRequest.current) return
      if (!response?.data) {
        setPoolError(true)
        return
      }
      const { res, data } = response
      if (process.env.NODE_ENV !== 'production') {
        const rowCount = Array.isArray(data?.entries) ? data.entries.length : 0
        const source = typeof data?.meta?.source === 'string' ? data.meta.source : null
        console.info('[draft-room] draft pool loaded', {
          endpoint,
          leagueId,
          rowCount,
          elapsedMs,
          source,
          cacheHit: source === 'db-cache',
        })
      }
      if (res.ok && Array.isArray(data.entries)) {
        setAfAdpLock(afAdpLockOf(data))
        const nextPool: DraftPoolClientPayload = {
          entries: data.entries,
          sport: data.sport ?? sport,
          devyConfig: data.devyConfig,
          c2cConfig: data.c2cConfig,
          isIdp: data.isIdp,
          count: typeof data.count === 'number' ? data.count : Array.isArray(data.entries) ? data.entries.length : undefined,
          rosterConfigurationIncomplete: data.rosterConfigurationIncomplete === true,
          poolType: typeof data.poolType === 'string' ? data.poolType : null,
          rookieFilterState: parseRookieFilterState(data.rookieFilterState),
          meta:
            data.meta && typeof data.meta === 'object'
              ? {
                  source: typeof data.meta.source === 'string' ? data.meta.source : undefined,
                  entryCount: typeof data.meta.entryCount === 'number' ? data.meta.entryCount : undefined,
                  elapsedMs: typeof data.meta.elapsedMs === 'number' ? data.meta.elapsedMs : undefined,
                  cacheKey: typeof data.meta.cacheKey === 'string' ? data.meta.cacheKey : undefined,
                  cachedAt: typeof data.meta.cachedAt === 'string' ? data.meta.cachedAt : null,
                }
              : undefined,
        }
        const nextEntryCount = nextPool.entries.length
        const retainOnEmpty = canRetainDraftPool(nextPool)
        setDraftPool((prev) => {
          if (retainOnEmpty && prev && prev.entries.length > 0) {
            return prev
          }
          // The live-sync refetch usually returns the copy the room already holds; keeping the old
          // object stops every pool-derived list from being rebuilt for identical data.
          if (isSameCachedDraftPool(prev, nextPool)) return prev
          return nextPool
        })
        setPoolReadiness((prev) => {
          if (retainOnEmpty && prev?.ready) return prev
          return {
            ready: nextEntryCount > 0,
            entryCount: nextEntryCount,
            source: data?.meta?.source === 'db-cache' ? 'db-cache' : 'memory-cache',
            syncedAt: typeof data?.meta?.cachedAt === 'string' ? data.meta.cachedAt : null,
          }
        })
        if (process.env.NODE_ENV !== 'production') {
          console.info('[draft-room] pool revalidated', {
            leagueId,
            rowCount: nextEntryCount,
            source: nextPool.meta?.source ?? null,
          })
        }
        // Preload headshots for first 20 rows so browser cache is warm when
        // IntersectionObserver fires for visible rows (P2 CDN latency mitigation).
        const poolSport = data.sport ?? sport
        for (const entry of (data.entries as Array<Record<string, unknown>>).slice(0, 20)) {
          const url =
            getPlayerImage(
              { imageUrl: (entry.display as Record<string, unknown> | undefined)?.assets ? ((entry.display as Record<string, unknown>).assets as Record<string, unknown>).headshotUrl as string | null : null, name: String(entry.name ?? ''), id: String(entry.playerId ?? entry.id ?? '') },
              poolSport,
            ) ?? ((entry.display as Record<string, unknown> | undefined)?.assets as Record<string, unknown> | undefined)?.headshotUrl as string | null | undefined
          preloadPlayerImage(url as string | null | undefined)
        }
      } else {
        setPoolError(true)
      }
    } catch {
      if (process.env.NODE_ENV !== 'production') {
        const elapsedMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt)
        console.warn('[draft-room] draft pool load failed', {
          endpoint,
          leagueId,
          elapsedMs,
        })
      }
      if (request === poolRequest.current) setPoolError(true)
    } finally {
      if (request === poolRequest.current) setPoolFetching(false)
    }
  }, [leagueId, sport])

  const fetchRosterConfig = useCallback(async () => {
    if (!leagueId) return
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/roster-config`, {
        cache: 'no-store',
      })
      if (!res.ok) return
      const data = await res.json().catch(() => null)
      if (!data || typeof data !== 'object') return
      const starterSlots =
        data.starterSlots && typeof data.starterSlots === 'object'
          ? (data.starterSlots as Record<string, number>)
          : {}
      const ordered =
        Array.isArray(data.orderedSlotLabels) &&
        data.orderedSlotLabels.every((x: unknown) => typeof x === 'string')
          ? (data.orderedSlotLabels as string[])
          : undefined
      setRosterConfig({
        starterSlots,
        benchSlots: typeof data.benchSlots === 'number' ? data.benchSlots : 0,
        taxiSlots: typeof data.taxiSlots === 'number' ? data.taxiSlots : 0,
        devySlots: typeof data.devySlots === 'number' ? data.devySlots : 0,
        ...(ordered && ordered.length > 0 ? { orderedSlotLabels: ordered } : {}),
      })
    } catch {
      /* keep null → strip falls back */
    }
  }, [leagueId])

  useEffect(() => {
    void fetchRosterConfig()
  }, [fetchRosterConfig])

  const [idpRosterSummary, setIdpRosterSummary] = useState<{ starterSlots: Record<string, number>; benchSlots: number } | null>(null)
  const [idpScoringPreset] = useState<string>('balanced')
  const [idpPositionMode] = useState<string>('standard')
  const effectiveRosterSlots = useMemo(() => {
    if (formatType === 'IDP' && idpRosterSummary) {
      const slots: string[] = []
      for (const [slotName, count] of Object.entries(idpRosterSummary.starterSlots)) {
        for (let i = 0; i < count; i += 1) slots.push(slotName)
      }
      for (let i = 0; i < (idpRosterSummary.benchSlots ?? 0); i += 1) {
        slots.push('BENCH')
      }
      return slots
    }

    const labels = rosterConfig?.orderedSlotLabels
    if (Array.isArray(labels) && labels.length > 0) return labels

    /** Last resort when `/roster-config` failed — matches `getRosterSlotLabelsForLeagueDraft` server fallback (sport defaults). */
    return getDefaultRosterSlotsForSport(effectiveDraftSport)
  }, [effectiveDraftSport, formatType, idpRosterSummary, rosterConfig?.orderedSlotLabels])
  const isSuperflexFormat = useMemo(() => {
    const normalizedSlots = effectiveRosterSlots.map((slot) => String(slot || '').toUpperCase())
    return (
      normalizedSlots.includes('SUPER_FLEX') ||
      normalizedSlots.includes('SUPERFLEX') ||
      normalizedSlots.includes('OP') ||
      normalizedSlots.filter((slot) => slot === 'QB').length >= 2
    )
  }, [effectiveRosterSlots])

  const fetchDraftSettings = useCallback(async () => {
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/settings`, { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        // Don't clobber an optimistic toggle while a PATCH is still in flight.
        if (data.draftUISettings && controlActionInflightRef.current === 0) setDraftUISettings(data.draftUISettings)
        if (typeof data.orphanAiProviderAvailable === 'boolean') {
          setOrphanAiProviderAvailableState(data.orphanAiProviderAvailable)
        }
        setSkipPickAllowed(String(data?.config?.autopick_behavior ?? '').toLowerCase() === 'skip')
        if (data.orphanStatus && typeof data.orphanStatus === 'object') {
          setOrphanAiStatus(data.orphanStatus)
        } else {
          setOrphanAiStatus(null)
        }
        if (data.commissionerAiDraft && typeof data.commissionerAiDraft === 'object') {
          setCommissionerAiDraft(data.commissionerAiDraft)
        } else {
          setCommissionerAiDraft(null)
        }
        setChimmyManagedRosterIds(
          Array.isArray(data.chimmyManagedRosterIds)
            ? data.chimmyManagedRosterIds.filter((id: unknown): id is string => typeof id === 'string')
            : [],
        )
        // `draftDate` is LeagueSettings.draftDateUtc; whether the server starts the draft at that time
        // depends on the league (lib/draft/scheduledStartCountdown.ts mirrors the draft tick's starters).
        const nextScheduledIso = typeof data.draftDate === 'string' && data.draftDate ? data.draftDate : null
        const nextAutoStarts = scheduledDraftAutoStarts(data.autostartEnabled === true, data.scheduledStartLeague ?? null)
        setScheduledStart((prev) =>
          prev.iso === nextScheduledIso && prev.autoStarts === nextAutoStarts ? prev : { iso: nextScheduledIso, autoStarts: nextAutoStarts },
        )
        const nextPlaylist = readLivePlaylist(data.draftPlaylist)
        if (nextPlaylist !== undefined) {
          setLivePlaylist((prev) => (prev !== undefined && (prev?.stationId ?? null) === (nextPlaylist?.stationId ?? null) ? prev : nextPlaylist))
        }
        // Phase 3b — perf: ai-opponents/summary takes ~70s on cold load
        // (calls AI provider). DON'T await it — fire-and-forget and let the
        // panel re-render when it lands. Initialize to empty so consumers
        // don't see undefined.
        setAiOpponentRosterIds([])
        setAiArchetypeByRoster({})
        void (async () => {
          try {
            const aiSum = await fetch(`/api/league/ai-opponents/summary?leagueId=${encodeURIComponent(leagueId)}`, {
              cache: 'no-store',
              credentials: 'include',
            })
            const sumJson = await aiSum.json().catch(() => ({}))
            if (aiSum.ok && Array.isArray(sumJson.aiManagedDraftRosterIds)) {
              setAiOpponentRosterIds(sumJson.aiManagedDraftRosterIds.filter((x: unknown) => typeof x === 'string'))
            }
            const arch: Record<string, string> = {}
            if (aiSum.ok && Array.isArray(sumJson.assignments)) {
              for (const a of sumJson.assignments as { draftRosterId?: string | null; archetypeLabel?: string | null }[]) {
                if (a.draftRosterId && typeof a.archetypeLabel === 'string' && a.archetypeLabel.trim()) {
                  arch[a.draftRosterId] = a.archetypeLabel.trim()
                }
              }
              setAiArchetypeByRoster(arch)
            }
          } catch {
            /* keep empty defaults — no panic on Chimmy failure */
          }
        })()
        setDraftQueueSizeLimit(normalizeDraftQueueSizeLimit(data?.config?.queue_size_limit))
        setIdpRosterSummary(data.idpRosterSummary ?? null)
      }
    } catch {
      // Keep the last good settings on a failed refetch: nulling them reads as "every league
      // option off" for a moment, which is exactly what used to switch auto-draft off.
      setDraftUISettings((prev) => prev ?? null)
      setSkipPickAllowed(false)
      setOrphanAiStatus(null)
      setCommissionerAiDraft(null)
      setAiOpponentRosterIds([])
      setAiArchetypeByRoster({})
      setDraftQueueSizeLimit(normalizeDraftQueueSizeLimit(null))
      setIdpRosterSummary(null)
    }
  }, [leagueId])

  const fetchDraftAssistantContext = useCallback(async () => {
    if (!leagueId) return
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/assistant-context`, {
        cache: 'no-store',
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        setDraftAssistantContext({
          sport: typeof data.sport === 'string' ? data.sport : sport,
          headlines: Array.isArray(data.headlines) ? data.headlines : [],
          injuries: Array.isArray(data.injuries) ? data.injuries : [],
          sportsFeed: data.sportsFeed && typeof data.sportsFeed === 'object'
            ? {
                available: Boolean(data.sportsFeed.available),
                updatedAt: typeof data.sportsFeed.updatedAt === 'string' ? data.sportsFeed.updatedAt : null,
                sourceKeys: Array.isArray(data.sportsFeed.sourceKeys)
                  ? data.sportsFeed.sourceKeys.filter((value: unknown): value is string => typeof value === 'string')
                  : [],
                digest: typeof data.sportsFeed.digest === 'string' ? data.sportsFeed.digest : null,
              }
            : {
                available: false,
                updatedAt: null,
                sourceKeys: [],
                digest: null,
              },
        })
      }
    } catch {
      setDraftAssistantContext(null)
    }
  }, [leagueId, sport])

  const fetchDraftChromeData = useCallback(async () => {
    try {
      const [settingsRes, privacyRes] = await Promise.all([
        fetch(`/api/league/settings?leagueId=${encodeURIComponent(leagueId)}`, { cache: 'no-store' }),
        fetch(`/api/leagues/${encodeURIComponent(leagueId)}/privacy`, { cache: 'no-store' }),
      ])

      const settingsJson = await settingsRes.json().catch(() => ({}))
      const privacyJson = await privacyRes.json().catch(() => ({}))

      if (settingsRes.ok && Array.isArray(settingsJson?.league?.teams)) {
        setLeagueTeams(settingsJson.league.teams as DraftRoomChromeTeam[])
      } else {
        setLeagueTeams([])
      }
      setLeagueSeasonYear(settingsRes.ok ? normalizeDraftSeasonYear(settingsJson?.league?.season) : null)

      if (privacyRes.ok) {
        setInviteLink(resolveInviteLink(privacyJson))
      } else {
        setInviteLink(null)
      }
    } catch {
      setLeagueTeams([])
      setInviteLink(null)
    }
  }, [leagueId])

  const fetchClaimableRosters = useCallback(async () => {
    if (!leagueId) return
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/claim-roster`, { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || data.alreadyClaimed) {
        setClaimableRosterIds([])
        return
      }
      const rows = Array.isArray(data.rosters) ? data.rosters : []
      setClaimableRosterIds(
        rows
          .map((r: { rosterId?: string }) => (typeof r?.rosterId === 'string' ? r.rosterId : ''))
          .filter(Boolean),
      )
    } catch {
      setClaimableRosterIds([])
    }
  }, [leagueId])

  useEffect(() => {
    if (!session?.id) return
    if (currentUserRosterId) {
      setClaimableRosterIds([])
      return
    }
    void fetchClaimableRosters()
  }, [session?.id, currentUserRosterId, fetchClaimableRosters])

  useEffect(() => {
    if (typeof window === 'undefined' || !leagueId) return
    try {
      const raw = window.localStorage.getItem(localPrefsKey)
      if (!raw) return
      const parsed = JSON.parse(raw) as {
        autoPickFromQueue?: boolean
        awayMode?: boolean
        aiQueueReorderEnabled?: boolean
        draftAiExplanationEnabled?: boolean
        showAiOverlays?: boolean
      }
      if (typeof parsed.autoPickFromQueue === 'boolean') setAutoPickFromQueue(parsed.autoPickFromQueue)
      if (typeof parsed.awayMode === 'boolean') setAwayMode(parsed.awayMode)
      if (typeof parsed.aiQueueReorderEnabled === 'boolean') {
        setAiQueueReorderEnabled(parsed.aiQueueReorderEnabled)
      }
      if (typeof parsed.draftAiExplanationEnabled === 'boolean') {
        setDraftAiExplanationEnabled(parsed.draftAiExplanationEnabled)
      }
      if (typeof parsed.showAiOverlays === 'boolean') {
        setShowAiOverlays(parsed.showAiOverlays)
      }
    } catch {
      // Ignore malformed local preferences.
    }
  }, [leagueId, localPrefsKey])

  useEffect(() => {
    if (typeof window === 'undefined' || !leagueId) return
    try {
      window.localStorage.setItem(
        localPrefsKey,
        JSON.stringify({
          autoPickFromQueue,
          awayMode,
          aiQueueReorderEnabled,
          draftAiExplanationEnabled,
          showAiOverlays,
        })
      )
    } catch {
      // Ignore storage failures.
    }
  }, [
    leagueId,
    localPrefsKey,
    autoPickFromQueue,
    awayMode,
    aiQueueReorderEnabled,
    draftAiExplanationEnabled,
    showAiOverlays,
  ])

  const fetchLeagueAiAdp = useCallback(async () => {
    if (!draftUISettings?.aiAdpEnabled) {
      setLeagueAiAdp(null)
      return
    }
    try {
      // D.5-proper — when the feature flag is on, hit the AllFantasy snapshot path.
      // When off, keep the legacy URL so existing production traffic is unchanged.
      const url = useAllFantasyAdp
        ? buildAllFantasyAdpUrl(leagueId, { draftMode: allFantasyAdpDraftMode })
        : `/api/leagues/${encodeURIComponent(leagueId)}/ai-adp`
      const res = await fetch(url, { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        setLeagueAiAdp({
          enabled: data.enabled ?? false,
          entries: Array.isArray(data.entries) ? data.entries : [],
          totalDrafts: data.totalDrafts ?? 0,
          computedAt: data.computedAt ?? null,
          stale: data.stale ?? false,
          ageHours: data.ageHours ?? null,
          message: data.message ?? null,
        })
      } else {
        setLeagueAiAdp({ enabled: true, entries: [], totalDrafts: 0, computedAt: null, stale: true, ageHours: null, message: 'Chimmy ADP unavailable' })
      }
    } catch {
      setLeagueAiAdp(draftUISettings?.aiAdpEnabled ? { enabled: true, entries: [], totalDrafts: 0, computedAt: null, stale: true, ageHours: null, message: 'Chimmy ADP unavailable' } : null)
    }
  }, [leagueId, draftUISettings?.aiAdpEnabled, useAllFantasyAdp, allFantasyAdpDraftMode])

  const fetchSession = useCallback(async (): Promise<boolean> => {
    const hadSessionBeforeRequest = Boolean(sessionRef.current)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/session`, { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (res.status === 401) {
        setDraftSessionAccess("unauthorized")
        setSession(null)
        return false
      }
      if (res.status === 403) {
        setDraftSessionAccess("forbidden")
        setSession(null)
        return false
      }
      // Slice J — 409 / DRAFT_SESSION_MISMATCH: the server has detected the
      // client is reading a stale or non-canonical draft session for this
      // league. Recover IN-PLACE: keep the same DraftRoomShell + DraftBoard
      // mounted, show an inline banner, and schedule a single refetch.
      // Never `router.push` / `router.replace` / `window.location` here —
      // navigation breaks the unified-state contract locked by Commit E.
      if (res.status === 409 && (data as { code?: unknown })?.code === 'DRAFT_SESSION_MISMATCH') {
        setSessionMismatchRecovering(true)
        sessionMismatchAttemptsRef.current += 1
        if (sessionMismatchRetryTimerRef.current && typeof window !== 'undefined') {
          window.clearTimeout(sessionMismatchRetryTimerRef.current)
        }
        // Cap at 3 retries — past that, the banner exposes an inline retry
        // button instead of looping forever.
        if (sessionMismatchAttemptsRef.current <= 3 && typeof window !== 'undefined') {
          sessionMismatchRetryTimerRef.current = window.setTimeout(() => {
            sessionMismatchRetryTimerRef.current = null
            void fetchSession()
          }, 800)
        }
        return false
      }
      if (res.ok && data.session) {
        setDraftSessionAccess("ok")
        // Recovered (idempotent — safe even if no prior mismatch was observed).
        setSessionMismatchRecovering(false)
        sessionMismatchAttemptsRef.current = 0
        setSession((prev) => mergeDraftSessionSnapshot(prev, data.session as DraftSessionSnapshot))
        const nextPoolReadiness = normalizePoolReadiness((data as { poolReadiness?: unknown }).poolReadiness)
        if (nextPoolReadiness) {
          setPoolReadiness(nextPoolReadiness)
        }
        // Store canonical state from the response for dev-mode divergence logging.
        if (data.canonicalDraftState && typeof data.canonicalDraftState === 'object') {
          const c = data.canonicalDraftState as {
            status?: unknown
            currentPickNumber?: unknown
            picksMade?: unknown
            currentTeamId?: unknown
            timerEndAt?: unknown
          }
          canonicalDraftStateRef.current = {
            status: typeof c.status === 'string' ? c.status : '',
            currentPickNumber: typeof c.currentPickNumber === 'number' ? c.currentPickNumber : null,
            picksMade: typeof c.picksMade === 'number' ? c.picksMade : 0,
            currentTeamId: typeof c.currentTeamId === 'string' ? c.currentTeamId : null,
            timerEndAt: typeof c.timerEndAt === 'string' ? c.timerEndAt : null,
          }
          if (process.env.NODE_ENV !== 'production' && data.canonicalDraftStateParity) {
            const parity = data.canonicalDraftStateParity as {
              statusMatches?: boolean
              currentPickMatches?: boolean
              picksMadeMatches?: boolean
            }
            if (parity.statusMatches === false || parity.currentPickMatches === false || parity.picksMadeMatches === false) {
              console.warn('[draft-room/canonical-parity] client-visible drift', {
                leagueId,
                parity,
                canonical: canonicalDraftStateRef.current,
              })
            }
          }
        }
        return true
      }
      if (res.ok) {
        setDraftSessionAccess("ok")
        if (!hadSessionBeforeRequest) {
          setSession(null)
        }
        return true
      }
      setDraftSessionAccess(null)
      if (!hadSessionBeforeRequest) {
        setSession(null)
      }
      return hadSessionBeforeRequest
    } catch {
      setDraftSessionAccess(null)
      if (!hadSessionBeforeRequest) {
        setSession(null)
      }
      return hadSessionBeforeRequest
    }
  }, [leagueId])

  useEffect(() => {
    if (typeof window === 'undefined' || !leagueId) return
    const handler = (ev: Event) => {
      const d = (ev as CustomEvent<{ leagueId?: string }>).detail
      if (d?.leagueId !== leagueId) return
      void fetchRosterConfig()
      void fetchSession()
      void fetchDraftPool()
    }
    window.addEventListener(LEAGUE_DRAFT_ROOM_REVALIDATE, handler as EventListener)
    return () => window.removeEventListener(LEAGUE_DRAFT_ROOM_REVALIDATE, handler as EventListener)
  }, [leagueId, fetchDraftPool, fetchRosterConfig, fetchSession])

  const fetchQueue = useCallback(async () => {
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/queue`, { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (res.ok && Array.isArray(data.queue)) {
        const next = data.queue as QueueEntry[]
        setQueue((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
      }
    } catch {
      setQueue([])
    }
  }, [leagueId])

  /*
   * A queue Chimmy saved (a confirmed queue card) is reloaded at once — otherwise the next drag here
   * would save this page's stale copy over it. See lib/draft-room/draftQueueChangedEvent.ts.
   */
  useEffect(() => {
    if (typeof window === 'undefined' || !leagueId) return
    const handler = (ev: Event) => {
      if ((ev as CustomEvent<DraftQueueChangedDetail>).detail?.leagueId !== leagueId) return
      void fetchQueue()
    }
    window.addEventListener(DRAFT_QUEUE_CHANGED_EVENT, handler as EventListener)
    return () => window.removeEventListener(DRAFT_QUEUE_CHANGED_EVENT, handler as EventListener)
  }, [leagueId, fetchQueue])

  const fetchChat = useCallback(async () => {
    if (!leagueId) return
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/chat`, { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (res.ok && Array.isArray(data.messages)) {
        const incoming = data.messages as DraftChatMessage[]
        setChatMessages((prev) => {
          const merged = mergeDraftChatWire(prev, incoming)
          return JSON.stringify(prev) === JSON.stringify(merged) ? prev : merged
        })
        setChatSyncActive(Boolean(data.syncActive))
      }
    } catch {
      /* Keep last good messages — blanking chat on a flaky network reads like data loss */
      setChatSyncActive(false)
    }
  }, [leagueId])

  const handleChatReconnect = useCallback(() => {
    setChatSendError(null)
    fetchSession()
    fetchQueue()
    fetchDraftSettings()
    fetchDraftAssistantContext()
    fetchChat()
  }, [fetchSession, fetchQueue, fetchDraftSettings, fetchDraftAssistantContext, fetchChat])

  /*
   * Reactions, votes, edits and deletes are the chat panel's own now (the league-room routes,
   * then `onRefreshChat`). The handler that lived here decided add-vs-remove inside a React
   * state UPDATER, which React may run after the request had already been chosen — so taking a
   * reaction back could POST it again instead of DELETE-ing it.
   */

  const [chatSending, setChatSending] = useState(false)
  const [chatSendError, setChatSendError] = useState<string | null>(null)
  const [pickSuccessFlash, setPickSuccessFlash] = useState<string | null>(null)

  /*
   * 🛑 THIS MUST REJECT ON FAILURE. The chat composer clears the box before it awaits this and
   * only puts the message back when it rejects — a swallowed error is a lost message. It
   * resolves with the new row's id so the panel can announce @mentions.
   */
  const handleSendChat = useCallback(
    async (payload: DraftChatSendPayload): Promise<{ id: string }> => {
      const text = payload.text.trim()
      const hasMeta = Boolean(payload.metadata && Object.keys(payload.metadata).length > 0)
      if (!text && !hasMeta) throw new Error('nothing to send')
      if (chatSending) throw new Error('still sending the previous message')
      setChatSending(true)
      try {
        let res: Response
        try {
          res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text,
              ...(hasMeta ? { metadata: payload.metadata } : {}),
              ...(payload.parentMessageId ? { parentMessageId: payload.parentMessageId } : {}),
            }),
          })
        } catch (err) {
          draftRoomWarn('chat-send', err)
          const offline = 'Could not send message. Check your connection and try again.'
          setChatSendError(offline)
          throw new Error(offline)
        }
        const data = await res.json().catch(() => ({}))
        if (!res.ok || !data?.message) {
          const why = typeof data?.error === 'string' ? data.error : 'Message could not be sent. Try again.'
          setChatSendError(why)
          throw new Error(why)
        }
        setChatSendError(null)
        sendProductAnalyticsBeacon(DRAFT_ROOM.CHAT_SEND, {
          leagueId,
          len: text.length,
          leagueSync: typeof data.syncActive === 'boolean' ? data.syncActive : undefined,
        })
        const msg = data.message as DraftChatMessage
        setChatMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev
          return [...prev, msg].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())
        })
        if (typeof data.syncActive === 'boolean') {
          setChatSyncActive(data.syncActive)
        }
        return { id: msg.id }
      } finally {
        setChatSending(false)
      }
    },
    [leagueId, chatSending],
  )

  const fetchCommissionerLeagues = useCallback(async () => {
    try {
      const res = await fetch('/api/commissioner/leagues', { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      /*
       * Only leagues the broadcast route accepts: it refuses imported leagues
       * (`isNative: false`), so offering one here would be a send that
       * silently reaches nobody there. The league this room opened with is
       * pre-ticked before the list arrives, so it is dropped again if the list
       * does not carry it.
       */
      const sendable: Array<{ id: string; name: string | null }> =
        res.ok && Array.isArray(data.leagues)
          ? data.leagues.filter((l: { isNative?: boolean }) => l.isNative !== false)
          : []
      setCommissionerLeagues(sendable)
      const ids = new Set(sendable.map((l) => l.id))
      setBroadcastSelectedIds((prev) => new Set([...prev].filter((id) => ids.has(id))))
    } catch {
      setCommissionerLeagues([])
      setBroadcastSelectedIds(new Set())
    }
  }, [])

  const handleBroadcastOpen = useCallback(() => {
    setShowBroadcastModal(true)
    setBroadcastSelectedIds(new Set([leagueId]))
    setBroadcastMessage('')
    fetchCommissionerLeagues()
  }, [leagueId, fetchCommissionerLeagues])

  const handleBroadcastSubmit = useCallback(async () => {
    if (broadcastSelectedIds.size === 0 || !broadcastMessage.trim() || broadcastSending) return
    setBroadcastSending(true)
    try {
      const res = await fetch('/api/commissioner/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leagueIds: Array.from(broadcastSelectedIds),
          message: broadcastMessage.trim(),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data.ok) {
        setShowBroadcastModal(false)
        setBroadcastMessage('')
        if (broadcastSelectedIds.has(leagueId)) fetchChat()
      }
    } finally {
      setBroadcastSending(false)
    }
  }, [broadcastSelectedIds, broadcastMessage, broadcastSending, leagueId, fetchChat])

  const fetchRecommendation = useCallback(async () => {
    if (!session || !currentPick || !session.teamCount) return
    const myRoster = session.picks?.filter((p) => p.rosterId === currentUserRosterId).map((p) => ({
      position: p.position,
      team: p.team ?? null,
      byeWeek: p.byeWeek ?? null,
    })) ?? []
    const availablePool = filterPlayersAvailableForDraftAi(players, draftedNames, draftedPlayerIds)
    const available = availablePool.map((p) => ({
      name: p.name,
      position: p.position,
      team: p.team ?? null,
      /*
       * 🛑 THE MARKET ADP ONLY. Do not substitute the AI board into this field.
       *
       * This used to send `aiAdpEnabled && p.aiAdp != null ? p.aiAdp : p.adp`, which handed
       * the engine an AllFantasy-computed number wearing the market's field name. The engine's
       * honesty guard (`hasRealAdp`) inspects exactly this field, so it returned true and every
       * market claim fired on it — "typically drafted later (ADP ~N)", "usually goes before
       * pick N", "Market edge: +N picks vs ADP". `aiAdpEnabled` defaults TRUE, so the guard was
       * defeated by default rather than in an edge case.
       *
       * The AI number is NOT lost: it already travels in `aiAdpByKey` on this same payload
       * (below), which is the channel the engine treats as an ordering fallback and refuses to
       * narrate. Sending it here as well was redundant and was the only thing laundering it.
       */
      adp: p.adp ?? null,
      byeWeek: p.byeWeek ?? null,
      // Season points already scored (nflDraftSeasonLine.ts), used as replacement-value evidence.
      projectedPoints: p.nflDraftProjectionSplits?.projectedPoints ?? null,
    }))
    if (available.length === 0) {
      setLiveBrainEnvelope(null)
      setRecommendationResult({
        recommendation: null,
        alternatives: [],
        reachWarning: null,
        valueWarning: null,
        scarcityInsight: null,
        stackInsight: null,
        correlationInsight: null,
        formatInsight: null,
        byeNote: null,
        explanation: '',
        evidence: [],
        caveats: ['No available players.'],
        uncertainty: 'High uncertainty: no available players in pool.',
      })
      return
    }
    setRecommendationLoading(true)
    setRecommendationError(null)
    let brainPromise: Promise<LiveDraftBrainEnvelope | null> = Promise.resolve(null)
    try {
      const aiAdpByKey =
        draftUISettings?.aiAdpEnabled && leagueAiAdp?.entries?.length
          ? expandAiAdpKeysForLookup(leagueAiAdp.entries)
          : {}
      brainPromise = (async (): Promise<LiveDraftBrainEnvelope | null> => {
        try {
          if (!session) return null
          const payload = buildLiveDraftBrainPayload({
            session,
            effectiveDraftSport,
            isDynasty,
            formatType,
            isIdpLeague: Boolean(draftPool?.isIdp),
            isSuperflexFormat,
            isTePremium: effectiveRosterSlots.some((s) => /TE\+|PREM|PREMIUM|TE\s*PREM/i.test(String(s))),
            leagueSiteDraftCount: leagueAiAdp?.totalDrafts,
            currentUserRosterId,
            players,
            draftedNames,
            effectiveRosterSlots,
            aiAdpByKey: Object.keys(aiAdpByKey).length ? aiAdpByKey : undefined,
          })
          if (!payload) return null
          const res = await fetch('/api/draft/live-brain', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ leagueId, ...payload }),
          })
          const data = await res.json().catch(() => ({}))
          if (res.ok && data.ok && data.envelope) return data.envelope as LiveDraftBrainEnvelope
        } catch {
          /* non-fatal */
        }
        return null
      })()
      const requestRecommendation = async (confirmTokenSpendForFallback: boolean) => {
        const res = await paidToolFetch('/api/draft/recommend', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            available,
            teamRoster: myRoster,
            rosterSlots: effectiveRosterSlots,
            round: currentPick.round,
            pick: currentPick.slot,
            totalTeams: session.teamCount,
            totalRounds: session.rounds,
            sport: effectiveDraftSport,
            isDynasty,
            isSF: isSuperflexFormat,
            mode: 'needs',
            includeAIExplanation: draftAiExplanationEnabled,
            leagueId,
            leagueName,
            confirmTokenSpend: confirmTokenSpendForFallback,
            aiAdpByKey: Object.keys(aiAdpByKey).length ? aiAdpByKey : undefined,
            ...(assistantFeedBriefForRecommend.trim()
              ? { assistantFeedBrief: assistantFeedBriefForRecommend }
              : {}),
          }),
        })
        const data = await res.json().catch(() => ({}))
        return { res, data }
      }

      let { res, data } = await requestRecommendation(false)
      if (
        !res.ok &&
        data?.code === 'token_confirmation_required' &&
        typeof data?.preview?.ruleCode === 'string'
      ) {
        const confirmation = { confirmed: window.confirm(tokenConfirmationMessage(data)) && approvePaidToolQuote(data) }
        if (!confirmation.confirmed) {
          setLiveBrainEnvelope(await brainPromise)
          setRecommendationError('Token confirmation cancelled. Draft Chimmy explanation was not unlocked.')
          return
        }
        ;({ res, data } = await requestRecommendation(true))
      }

      setLiveBrainEnvelope(await brainPromise)
      if (res.ok && data.ok) {
        let recommendation = data.recommendation ?? null
        let alternatives = Array.isArray(data.alternatives) ? data.alternatives : []
        const caveatsBase = Array.isArray(data.caveats) ? [...data.caveats] : []

        if (
          recommendation &&
          !isAiRecommendationPlayerAvailable(recommendation.player.name, recommendation.player.position)
        ) {
          caveatsBase.push('Copilot pick is no longer available on the board — opponent may have just drafted them.')
          recommendation = null
        }
        alternatives = alternatives.filter((alt: { player?: { name?: string; position?: string } }) =>
          alt?.player?.name && alt?.player?.position
            ? isAiRecommendationPlayerAvailable(alt.player.name, alt.player.position)
            : false,
        )

        setRecommendationResult({
          recommendation,
          alternatives,
          reachWarning: data.reachWarning ?? null,
          valueWarning: data.valueWarning ?? null,
          scarcityInsight: data.scarcityInsight ?? null,
          stackInsight: data.stackInsight ?? null,
          correlationInsight: data.correlationInsight ?? null,
          formatInsight: data.formatInsight ?? null,
          byeNote: data.byeNote ?? null,
          bestBallNotes: data.bestBallNotes ?? null,
          explanation: data.explanation ?? '',
          evidence: Array.isArray(data.evidence) ? data.evidence : [],
          caveats: caveatsBase,
          uncertainty: data.uncertainty ?? null,
          execution: data.execution ?? null,
        })
      } else {
        setRecommendationError(data.error || 'Failed to get recommendation')
      }
    } catch (e: any) {
      setRecommendationError(e?.message || 'Request failed')
      try {
        setLiveBrainEnvelope(await brainPromise)
      } catch {
        setLiveBrainEnvelope(null)
      }
    } finally {
      setRecommendationLoading(false)
    }
  }, [
    currentPick,
    session?.teamCount,
    session?.picks,
    session,
    draftPool,
    draftData,
    draftUISettings?.aiAdpEnabled,
    leagueAiAdp,
    effectiveDraftSport,
    effectiveRosterSlots,
    isSuperflexFormat,
    isDynasty,
    draftAiExplanationEnabled,
    currentUserRosterId,
    leagueId,
    players,
    draftedNames,
    formatType,
    draftedPlayerIds,
    assistantFeedBriefForRecommend,
    leagueName,
    resolvePlayerFromPool,
    isAiRecommendationPlayerAvailable,
  ])

  /** Off-the-clock: clear pick-specific Chimmy so we never show another team's on-clock plan as yours. */
  useEffect(() => {
    if (!session || !currentUserRosterId || !currentPick) return
    if (currentPick.rosterId === currentUserRosterId) return
    setRecommendationResult({
      recommendation: null,
      alternatives: [],
      reachWarning: null,
      valueWarning: null,
      scarcityInsight: null,
      stackInsight: null,
      correlationInsight: null,
      formatInsight: null,
      byeNote: null,
      explanation: '',
      evidence: [],
      caveats: [],
      uncertainty: null,
      execution: null,
    })
    setRecommendationError(null)
    recommendationRequestKeyRef.current = ''
  }, [currentPick?.rosterId, currentUserRosterId, session])

  useEffect(() => {
    if (!session?.teamCount || !currentPick || players.length === 0) return
    if (!currentUserRosterId || currentPick.rosterId !== currentUserRosterId) {
      recommendationRequestKeyRef.current = ''
      return
    }
    const recommendationKey = [
      currentPick.overall ?? 0,
      currentPick.rosterId ?? '',
      session.picks?.length ?? 0,
      players.length,
      draftedPlayerIds.size,
      draftUISettings?.aiAdpEnabled ? 'ai' : 'deterministic',
      draftAiExplanationEnabled ? 'ai-explain-on' : 'ai-explain-off',
      leagueAiAdp?.computedAt ?? 'no-ai-adp',
    ].join('|')
    if (recommendationRequestKeyRef.current === recommendationKey) return
    recommendationRequestKeyRef.current = recommendationKey
    fetchRecommendation()
  }, [
    currentPick?.overall,
    currentPick?.rosterId,
    session?.picks?.length,
    session?.teamCount,
    players.length,
    draftedPlayerIds.size,
    draftUISettings?.aiAdpEnabled,
    draftAiExplanationEnabled,
    leagueAiAdp?.computedAt,
    fetchRecommendation,
    currentUserRosterId,
  ])

  /** Drop copilot picks/alts that were taken while Chimmy was in flight or before the next refresh. */
  useEffect(() => {
    setRecommendationResult((prev) => {
      if (!prev) return prev
      let recommendation = prev.recommendation
      if (recommendation) {
        const rp = recommendation.player
        if (!isAiRecommendationPlayerAvailable(rp.name, rp.position)) {
          recommendationRequestKeyRef.current = ''
          recommendation = null
        }
      }
      const filteredAlts = (prev.alternatives ?? []).filter((a) =>
        isAiRecommendationPlayerAvailable(a.player.name, a.player.position),
      )
      const caveats =
        recommendation !== prev.recommendation && prev.recommendation
          ? [...(prev.caveats ?? []), 'Recommended player is off the board — sync refreshed.'].slice(0, 14)
          : prev.caveats ?? []
      if (
        recommendation === prev.recommendation &&
        filteredAlts.length === (prev.alternatives ?? []).length
      ) {
        return prev
      }
      return { ...prev, recommendation, alternatives: filteredAlts, caveats }
    })
  }, [isAiRecommendationPlayerAvailable])

  // Issue the authoritative read at commit, before passive effects can
  // block on cookie or audio APIs. No extra GET on ancillary callback changes.
  // A seeded room can still be stale after in-app navigation.
  useLayoutEffect(() => {
    if (!leagueId) return
    if (initialSnapshot) {
      setDraftSessionAccess('ok')
      void fetchSession()
    }
  }, [leagueId, initialSnapshot, fetchSession])

  useEffect(() => {
    if (!leagueId) return
    let cancelled = false

    const bootstrapDraftRoom = async () => {
      if (initialSnapshot) {
        // The layout effect is already reconciling the server snapshot.
        setLoading(false)
      } else {
        setLoading(true)

        const canAccessDraftRoom = await fetchSession()
        if (cancelled) return

        // Show expired-session / forbidden states as soon as the authoritative
        // draft-session check resolves instead of waiting on slower ancillary
        // draft endpoints that may also 401/403.
        if (!canAccessDraftRoom) {
          setLoading(false)
          return
        }
      }

      // Start the pool independently before waiting on queue/settings/chat.
      // A slow ancillary request must not leave an already-cached player pool
      // showing its loading skeleton indefinitely.
      void fetchDraftPool()
      await Promise.allSettled([
        fetchQueue(),
        fetchDraftSettings(),
        fetchDraftChromeData(),
        fetchChat(),
      ])

      if (!cancelled) {
        setLoading(false)
      }

      // Deferred — let panels populate after the room is interactive.
      void fetchDraftAssistantContext()
    }

    void bootstrapDraftRoom()

    return () => {
      cancelled = true
      poolRequest.current++
    }
  }, [leagueId, initialSnapshot, fetchSession, fetchQueue, fetchDraftSettings, fetchDraftChromeData, fetchChat, fetchDraftPool, fetchDraftAssistantContext])

  useEffect(() => {
    if (!leagueId || !draftUISettings?.aiAdpEnabled) return
    fetchLeagueAiAdp()
  }, [leagueId, draftUISettings?.aiAdpEnabled, fetchLeagueAiAdp])

  useEffect(() => {
    if (!leagueId || !currentUserRosterId) return
    setDraftIntelLoading(true)
    const stream = new EventSource(
      `/api/draft/intel/stream?leagueId=${encodeURIComponent(leagueId)}`
    )

    const handleStateEvent = (event: MessageEvent<string>) => {
      try {
        const next = JSON.parse(event.data) as DraftIntelState
        setDraftIntel(next)
      } catch {
        // Ignore malformed SSE payloads.
      } finally {
        setDraftIntelLoading(false)
      }
    }

    stream.addEventListener('snapshot', handleStateEvent as EventListener)
    stream.addEventListener('queue_update', handleStateEvent as EventListener)
    stream.addEventListener('on_clock', handleStateEvent as EventListener)
    stream.addEventListener('recap', handleStateEvent as EventListener)
    stream.onerror = () => {
      setDraftIntelLoading(false)
      draftRoomWarn('intel-sse-disconnect', { leagueId })
      void fetchSession()
    }

    return () => {
      stream.close()
    }
  }, [leagueId, currentUserRosterId, fetchSession])

  /** Prevents double POST before React state catches up with rapid Draft clicks. */
  const pickInflightRef = useRef(false)

  useLiveDraftSync({
    leagueId,
    sessionRef,
    controlActionInflightRef,
    pollSessionFailStreakRef,
    connectionDegradedTimerRef,
    currentUserRosterId,
    showCommissionerModal,
    chatSyncActive,
    aiAdpEnabled: draftUISettings?.aiAdpEnabled,
    aiAdpComputedAt: leagueAiAdp?.computedAt ? new Date(leagueAiAdp.computedAt).getTime() : 0,
    sessionStatus: session?.status,
    timerStatus: session?.timer?.status,
    setSession,
    setQueue,
    setChatMessages,
    setChatSyncActive,
    setConnectionDegraded,
    fetchSession,
    fetchDraftSettings,
    fetchDraftAssistantContext,
    fetchDraftPool,
    fetchLeagueAiAdp,
    setOnlineRosterIds,
  })

  // ── Supabase realtime: draft-room presence ────────────────────────────────
  // Who is in the room: returned by every live-sync poll (lib/draft-room/draftPresence.ts). Presence
  // went away with Supabase and this was hard-coded to 0.
  const onlineCount = onlineRosterIds.length

  useEffect(() => {
    return () => {
      if (governanceSuccessTimeoutRef.current) clearTimeout(governanceSuccessTimeoutRef.current)
      if (connectionDegradedTimerRef.current) clearTimeout(connectionDegradedTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (governanceBanner?.variant !== 'success') return
    if (governanceSuccessTimeoutRef.current) clearTimeout(governanceSuccessTimeoutRef.current)
    governanceSuccessTimeoutRef.current = setTimeout(() => {
      setGovernanceBanner(null)
      governanceSuccessTimeoutRef.current = null
    }, 7000)
    return () => {
      if (governanceSuccessTimeoutRef.current) clearTimeout(governanceSuccessTimeoutRef.current)
    }
  }, [governanceBanner])

  const { handleCommissionerAction, handleCommissionerUndoPick, handleCommissionerResetTimer } =
    useCommissionerActions({
      leagueId,
      controlActionInflightRef,
      setSession,
      setCommissionerLoading,
      setGovernanceBanner,
      fetchSession,
      fetchQueue,
      fetchChat,
      fetchDraftPool,
      fetchDraftAssistantContext,
      fetchDraftSettings,
    })

  const fetchPendingTradesCount = useCallback(async () => {
    if (!leagueId || !currentUserRosterId) return
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/trade-proposals`, { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (res.ok && Array.isArray(data.proposals)) {
        const pending = data.proposals.filter((p: any) => p.status === 'pending' && p.receiverRosterId === currentUserRosterId)
        setPendingTradesCount(pending.length)
      }
    } catch {
      setPendingTradesCount(0)
    }
  }, [leagueId, currentUserRosterId])

  useEffect(() => {
    if (session?.status === 'in_progress' && currentUserRosterId) fetchPendingTradesCount()
  }, [session?.status, currentUserRosterId, fetchPendingTradesCount])

  /**
   * Slice F: pre-flight pre-draft validation. When `draftId` is set and the
   * validation route returns `canStartDraft: false`, the wizard overlay
   * opens above the same shell. Failed validation never moves the user.
   *
   * Slice A — lifecycle: start updates `session` in place via `/draft/controls`
   * (no router navigation; same `DraftBoard` mount).
   */
  const handleStartDraft = useCallback(async () => {
    try {
      setPickError(null)
      // Pre-flight validation. Never blocks the start path on transient
      // failures (network error / 5xx) — fails open to the existing
      // commissioner-action path so a flaky route can't strand the draft.
      if (draftId) {
        try {
          const validationRes = await fetch(
            `/api/leagues/${encodeURIComponent(leagueId)}/draft/${encodeURIComponent(draftId)}/validate-pre-draft`,
            { credentials: 'include' },
          )
          if (validationRes.ok) {
            const validationReport = (await validationRes.json().catch(() => null)) as {
              canStartDraft?: boolean
            } | null
            if (validationReport && validationReport.canStartDraft === false) {
              setShowPreDraftValidationWizard(true)
              return
            }
          }
        } catch {
          // Swallow — fail open to the existing start path. The wizard
          // can still be opened on demand, but a broken validation route
          // must not strand the commissioner.
        }
      }
      const result = await handleCommissionerAction('start')
      if (result.ok) {
        draftRoomPickTrace({ event: 'start-draft', leagueId, via: 'controls' })
        sendProductAnalyticsBeacon(DRAFT_ROOM.START_DRAFT, { leagueId, ok: true })
      } else if (!result.cancelled) {
        sendProductAnalyticsBeacon(DRAFT_ROOM.START_DRAFT, { leagueId, ok: false })
        if (typeof result.error === 'string') setPickError(result.error)
      }
    } catch (_) {
      sendProductAnalyticsBeacon(DRAFT_ROOM.START_DRAFT, { leagueId, ok: false, error: true })
      setPickError('Could not start the draft. Try again.')
    }
  }, [handleCommissionerAction, leagueId, draftId])

  const handleSettingsPatch = useCallback(
    async (patch: Partial<DraftUISettings>) => {
      /** Slice C.1: optimistic toggle. Without this, the commissioner control center toggles
       * stay in their old position until the PATCH (slow in dev: cold Neon, AI side-effects)
       * returns. Apply locally first, then bump the in-flight ref so a 2-second poll's
       * fetchDraftSettings can't clobber the optimistic value mid-flight. Roll back on failure. */
      let priorSettings: DraftUISettings | null = null
      controlActionInflightRef.current += 1
      setDraftUISettings((prev) => {
        priorSettings = prev
        if (!prev) return prev
        return { ...prev, ...patch } as DraftUISettings
      })
      try {
        const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/settings`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        })
        const data = await res.json().catch(() => ({}))
        if (res.ok && data.draftUISettings) {
          setDraftUISettings(data.draftUISettings)
          // The timer mode moves the clock itself (Soft pause stops it): show that now, not at the next poll.
          if (patch.timerMode !== undefined) await fetchSession()
        } else if (!res.ok) {
          if (priorSettings) setDraftUISettings(priorSettings)
          const msg =
            (typeof data?.error === 'string' && data.error) || `Failed to save draft setting (${res.status}).`
          setGovernanceBanner({ variant: 'error', message: msg })
        }
      } catch {
        if (priorSettings) setDraftUISettings(priorSettings)
        setGovernanceBanner({ variant: 'error', message: 'Network error — try the toggle again.' })
      } finally {
        controlActionInflightRef.current = Math.max(0, controlActionInflightRef.current - 1)
      }
    },
    [leagueId, fetchSession]
  )

  /** The banner's one button while Soft pause is on: back to a clock per pick, from the seconds it had left. */
  const [startingClock, setStartingClock] = useState(false)
  const handleStartClock = useCallback(async () => {
    setStartingClock(true)
    try {
      await handleSettingsPatch({ timerMode: 'per_pick' })
    } finally {
      setStartingClock(false)
    }
  }, [handleSettingsPatch])

  const handleToggleAutoPick = useCallback(() => {
    handleSettingsPatch({ autoPickEnabled: !(draftUISettings?.autoPickEnabled ?? false) })
  }, [draftUISettings?.autoPickEnabled, handleSettingsPatch])

  const handleAutopickMeUpdate = useCallback((updated: ViewerAutopickData) => {
    // Show the AUTO badge on this manager's column at once, not a poll later.
    setSession((prev) => {
      if (!prev) return prev
      const rid = (prev as DraftSessionSnapshot & { currentUserRosterId?: string }).currentUserRosterId
      const ids = new Set(prev.autoDraftRosterIds ?? [])
      if (rid) {
        if (updated.enabled) ids.add(rid)
        else ids.delete(rid)
      }
      return { ...prev, viewerAutopick: updated, autoDraftRosterIds: [...ids] }
    })
  }, [])

  const handleSaveCommissionerAiDraft = useCallback(
    async (payload: {
      assignedAiTeams: Array<{ teamId: string; aiStyle: string; tradeAggression: string; active: boolean }>
      tradeRules: Record<string, unknown>
    }) => {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/commissioner-ai-managers`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data.assignedAiTeams && data.tradeRules) {
        setCommissionerAiDraft({
          assignedAiTeams: data.assignedAiTeams,
          tradeRules: data.tradeRules,
        })
        await fetchSession()
      }
      return data
    },
    [leagueId, fetchSession]
  )

  const handleSaveDevyConfig = useCallback(
    async (input: { enabled: boolean; devyRounds: number[] }) => {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/devy/config`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: Boolean(input.enabled),
          devyRounds: Array.isArray(input.devyRounds) ? input.devyRounds : [],
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data.session) {
        setSession((prev) => mergeDraftSessionSnapshot(prev, data.session as DraftSessionSnapshot))
        await fetchDraftPool()
      }
      return data
    },
    [leagueId, fetchDraftPool]
  )

  const handleSaveC2CConfig = useCallback(
    async (input: { enabled: boolean; collegeRounds: number[] }) => {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/c2c/config`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: Boolean(input.enabled),
          collegeRounds: Array.isArray(input.collegeRounds) ? input.collegeRounds : [],
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data.session) {
        setSession((prev) => mergeDraftSessionSnapshot(prev, data.session as DraftSessionSnapshot))
        await fetchDraftPool()
      }
      return data
    },
    [leagueId, fetchDraftPool]
  )

  const handleCopyInvite = useCallback(
    async (source: 'inline' | 'menu' = 'menu') => {
      if (typeof navigator === 'undefined' || !navigator.clipboard) return

      try {
        if (inviteLink) {
          await navigator.clipboard.writeText(inviteLink)
          sendProductAnalyticsBeacon(DRAFT_ROOM.INVITE_COPY, { leagueId, source })
          return
        }

        const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/privacy`, { cache: 'no-store' })
        const data = await res.json().catch(() => ({}))
        const resolved = res.ok ? resolveInviteLink(data) : null
        if (!resolved) return
        setInviteLink(resolved)
        await navigator.clipboard.writeText(resolved)
        sendProductAnalyticsBeacon(DRAFT_ROOM.INVITE_COPY, { leagueId, source })
      } catch {
        // Ignore invite copy failures in the shell.
      }
    },
    [inviteLink, leagueId],
  )

  const openPickTradePanel = useCallback(() => {
    setTradeInitialDraft(null)
    setTradePanelGeneration((g) => g + 1)
    setShowTradePanel(true)
  }, [])

  const openPickTradeFromBoard = useCallback(
    (ctx: { round: number; ownerSlot: number; ownerRosterId: string; overall: number }) => {
      if (!currentUserRosterId || !session) return
      const roundsMax = Math.max(1, session.rounds)
      const r = Math.min(Math.max(1, ctx.round), roundsMax)
      const isMine = ctx.ownerRosterId === currentUserRosterId
      setTradeInitialDraft(
        isMine
          ? { giveRound: r, receiveRound: r, receiverRosterId: '' }
          : { giveRound: r, receiveRound: r, receiverRosterId: ctx.ownerRosterId },
      )
      setTradePanelGeneration((g) => g + 1)
      setShowTradePanel(true)
      sendProductAnalyticsBeacon(DRAFT_ROOM.TRADE_OPEN_FROM_BOARD, {
        leagueId,
        round: ctx.round,
        ownerSlot: ctx.ownerSlot,
        overall: ctx.overall,
        targetIsMine: isMine,
      })
    },
    [currentUserRosterId, leagueId, session],
  )

  /*
   * "Trade for this pick" (owner's rule, 2026-11-26 — `lib/draft-room/tradeForPick.ts`): slow drafts only (a
   * pick clock of 5 minutes or more), never an auction, only while live with pick trades on. The composer opens
   * with that pick on their side and suggests offers from the viewer's picks; sending is the existing route.
   */
  const tradeForPickOn = Boolean(
    currentUserRosterId &&
      session &&
      tradeForPickDraftEligible({
        timerSeconds: session.timerSeconds ?? null,
        draftType: session.draftType,
        status: session.status,
        pickTradeEnabled: draftUISettings?.pickTradeEnabled ?? true,
      }),
  )
  const openTradeForPick = useCallback(
    (ctx: { round: number; slot: number; overall: number; ownerRosterId: string }) => {
      if (!currentUserRosterId || !session || ctx.ownerRosterId === currentUserRosterId) return
      setTradeInitialDraft({
        receiveRound: ctx.round,
        receiverRosterId: ctx.ownerRosterId,
        targetPick: { round: ctx.round, slot: ctx.slot, overall: ctx.overall },
      })
      setTradePanelGeneration((g) => g + 1)
      setShowTradePanel(true)
      sendProductAnalyticsBeacon(DRAFT_ROOM.TRADE_OPEN_FROM_BOARD, {
        leagueId,
        round: ctx.round,
        ownerSlot: ctx.slot,
        overall: ctx.overall,
        targetIsMine: false,
        tradeForPick: true,
      })
    },
    [currentUserRosterId, leagueId, session],
  )

  const handleResync = useCallback(() => {
    setResyncLoading(true)
    Promise.all([
      fetchSession(),
      fetchDraftSettings(),
      fetchDraftChromeData(),
      fetchQueue(),
      fetchChat(),
      fetchDraftPool(),
      fetchDraftAssistantContext(),
      draftUISettings?.aiAdpEnabled ? fetchLeagueAiAdp() : Promise.resolve(),
      fetchPendingTradesCount(),
      fetchClaimableRosters(),
    ]).finally(() => {
      setResyncLoading(false)
      pollSessionFailStreakRef.current = 0
      if (connectionDegradedTimerRef.current != null) {
        clearTimeout(connectionDegradedTimerRef.current)
        connectionDegradedTimerRef.current = null
      }
      setConnectionDegraded(false)
    })
  }, [
    fetchSession,
    fetchDraftSettings,
    fetchDraftChromeData,
    fetchQueue,
    fetchChat,
    fetchDraftPool,
    fetchDraftAssistantContext,
    fetchLeagueAiAdp,
    draftUISettings?.aiAdpEnabled,
    fetchPendingTradesCount,
    fetchClaimableRosters,
  ])

  const handleRunAiPick = useCallback(async () => {
    setRunAiPickLoading(true)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/ai-pick`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data.session) {
        setSession((prev) => mergeDraftSessionSnapshot(prev, data.session as DraftSessionSnapshot))
        await fetchDraftPool()
        if (data.usedFallback) {
          setPickError('Chimmy mode used deterministic CPU fallback for this pick.')
        }
      } else {
        setPickError(typeof data?.error === 'string' ? data.error : 'Automated orphan pick failed.')
      }
      await fetchDraftSettings()
    } finally {
      setRunAiPickLoading(false)
    }
  }, [leagueId, fetchDraftSettings, fetchDraftPool])

  const handleMakePick = useCallback(
    async (player: PlayerEntry) => {
      setPickError(null)
      const offlineCommissioner = draftUISettings?.executionMode === 'offline' && isCommissioner
      if (!canDraft) {
        draftRoomPickTrace({
          event: 'pick-blocked',
          reason: 'canDraft_false',
          sessionStatus: session?.status,
          draftStarted: draftCore?.draftStarted,
          currentOverall: draftCore?.currentOverall,
          currentUserRosterId,
          currentTeamId: draftCore?.currentTeamId,
          isCurrentUserOnClock,
          pickSubmitting,
        })
        setPickError('You cannot draft right now.')
        return
      }
      if (!offlineCommissioner) {
        const cp = currentPick
        if (!cp || !currentUserRosterId || cp.rosterId !== currentUserRosterId) {
          draftRoomPickTrace({
            event: 'pick-blocked',
            reason: 'not_on_clock',
            currentPickRosterId: cp?.rosterId,
            currentUserRosterId,
          })
          setPickError('You can only draft when your team is on the clock.')
          return
        }
      }
      const rawDisplayPid = player.display?.playerId?.trim()
      const rawEntryPid = player.playerId?.trim()
      const stablePlayerId =
        rawDisplayPid && !rawDisplayPid.includes(':')
          ? rawDisplayPid
          : rawEntryPid && !rawEntryPid.includes(':')
            ? rawEntryPid
            : rawDisplayPid ?? rawEntryPid ?? null
      const playerImageUrl = player.display?.assets?.headshotUrl?.trim() || null
      if (!player.name?.trim()) {
        console.warn('[draft-pick-debug] handleMakePick blocked: playerName missing', {
          playerNamePresent: false,
          playerId: stablePlayerId,
          position: player.position,
          rosterId: currentUserRosterId,
          currentOverall: draftCore?.currentOverall,
        })
        setPickError('Player name is missing — refresh the page and try again.')
        return
      }
      if (!isPickCommitAllowedByName({ canDraft: true, playerName: player.name, draftedNames })) {
        setPickError('That player is already drafted.')
        return
      }
      if (!isPickCommitAllowed({ canDraft: true, playerId: stablePlayerId, draftedPlayerIds })) {
        setPickError('That player is already drafted.')
        return
      }
      if (pickInflightRef.current) return
      pickInflightRef.current = true
      setPickSubmitting(true)
      const _pickPerfStart = typeof performance !== 'undefined' ? performance.now() : Date.now()
      try {
        draftRoomPickTrace({
          event: 'pick-submit',
          playerNamePresent: Boolean(player.name?.trim()),
          playerIdPresent: Boolean(stablePlayerId),
          position: player.position,
          rosterId: currentUserRosterId,
          currentOverall: draftCore?.currentOverall,
          leagueId,
        })
        const note = player.display?.metadata?.eligibilityNote?.toLowerCase() ?? ''
        const postPick = (rookieOverride: boolean) => fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/pick`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(rookieOverride ? { rookieOverride: true } : {}),
            // Bind this click (including an override retry) to the displayed snake turn.
            expectedOverall: currentPick?.overall ?? draftCore?.currentOverall,
            // A commissioner entering an offline pick is picking for the team on the clock, not their own
            // (the server enforces it too — draft/pick/route.ts).
            rosterId: draftUISettings?.executionMode === 'offline' && isCommissioner ? undefined : (currentUserRosterId ?? undefined),
            playerName: player.name,
            position: player.position,
            team: player.team ?? null,
            byeWeek: player.byeWeek ?? null,
            playerId: stablePlayerId,
            playerImageUrl,
            pickMetadata: {
              isRookie: note.includes('rookie') ? true : undefined,
            },
            source:
              draftUISettings?.executionMode === 'offline' && isCommissioner
                ? 'commissioner'
                : player.graduatedToNFL
                  ? 'promoted_devy'
                  : player.poolType === 'college'
                    ? 'college'
                    : player.isDevy
                      ? 'devy'
                      : 'user',
          }),
        })
        let res = await postPick(false)
        let data = await res.json().catch(() => ({}))
        // A commissioner entering a non-rookie in a rookies-only draft: the server refuses unless the
        // commissioner confirms the override, which is recorded on the pick (owner 2026-11-30).
        if (res.status === 409 && data?.code === 'DRAFT_PICK_ROOKIE_OVERRIDE_REQUIRED' && isCommissioner &&
            typeof window !== 'undefined' && window.confirm(`${String(data.error ?? 'This player is not a rookie.')}\n\nEnter him anyway?`)) {
          res = await postPick(true)
          data = await res.json().catch(() => ({}))
        }
        if (res.ok && data.session) {
          sendProductAnalyticsBeacon(DRAFT_ROOM.PICK, {
            leagueId,
            position: player.position,
            ok: true,
          })
          setPickSuccessFlash(player.name)
          setSession((prev) => mergeDraftSessionSnapshot(prev, data.session as DraftSessionSnapshot))
          setQueue((prev) =>
            prev.filter(
              (e) => normalizeDraftedPlayerName(e.playerName) !== normalizeDraftedPlayerName(player.name),
            ),
          )
          // draftedNames derives from session.picks — player is already marked drafted above.
          // Pool + queue revalidations are background-only; they must not block setPickSubmitting(false).
          void fetchQueue()
          void fetchDraftPool()
          void fetchDraftAssistantContext()
          if (process.env.NODE_ENV !== 'production') {
            console.info('[draft-perf] pick round-trip', {
              playerName: player.name,
              ms: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - _pickPerfStart),
            })
          }
          pollSessionFailStreakRef.current = 0
          if (connectionDegradedTimerRef.current != null) {
            clearTimeout(connectionDegradedTimerRef.current)
            connectionDegradedTimerRef.current = null
          }
          setConnectionDegraded(false)
        } else if (res.ok) {
          sendProductAnalyticsBeacon(DRAFT_ROOM.PICK, { leagueId, position: player.position, ok: false })
          draftRoomWarn('pick-missing-session', { status: res.status })
          await fetchSession()
          void fetchQueue()
          void fetchDraftPool()
          setPickError('Pick response was incomplete — draft state was refreshed.')
        } else {
          sendProductAnalyticsBeacon(DRAFT_ROOM.PICK, { leagueId, position: player.position, ok: false })
          const errText = typeof data?.error === 'string' ? data.error : null
          const codeText = typeof (data as { code?: unknown }).code === 'string' ? String((data as { code: string }).code) : null
          const detail =
            errText && codeText ? `${errText} (${codeText})` : errText ?? codeText ?? 'Pick failed. Try again.'
          draftRoomPickTrace({ event: 'pick-error', status: res.status, error: errText, code: codeText })
          setPickError(detail)
          if (res.status === 409) void fetchSession()
        }
      } catch (err) {
        draftRoomWarn('pick-network', err)
        setPickError('Network error while submitting your pick. Check your connection and try again.')
        await fetchSession()
      } finally {
        pickInflightRef.current = false
        setPickSubmitting(false)
      }
    },
    [
      leagueId,
      canDraft,
      draftedNames,
      draftedPlayerIds,
      draftUISettings?.executionMode,
      isCommissioner,
      currentPick,
      session?.status,
      draftCore?.draftStarted,
      draftCore?.currentOverall,
      draftCore?.currentTeamId,
      currentUserRosterId,
      isCurrentUserOnClock,
      pickSubmitting,
      fetchQueue,
      fetchDraftPool,
      fetchSession,
      fetchDraftAssistantContext,
    ],
  )

  const handleDraftIntelPick = useCallback(() => {
    const top = draftIntel?.queue.find(
      (entry) => !draftedNames.has(normalizeDraftedPlayerName(entry.playerName)),
    )
    if (!top) return
    const player = players.find(
      (candidate) =>
        candidate.name === top.playerName &&
        candidate.position === top.position &&
        (candidate.team ?? null) === (top.team ?? null)
    )
    if (player) {
      void handleMakePick(player)
    }
  }, [draftIntel?.queue, draftedNames, players, handleMakePick])

  const handleAuctionNominate = useCallback(
    async (player: PlayerEntry) => {
      setPickError(null)
      setAuctionNominateLoading(true)
      try {
        const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/auction/nominate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            playerName: player.name,
            position: player.position,
            team: player.team ?? null,
            playerId: player.display?.playerId ?? null,
            byeWeek: player.byeWeek ?? null,
          }),
        })
        const data = await res.json().catch(() => ({}))
        if (res.ok && data.session) {
          sendProductAnalyticsBeacon(DRAFT_ROOM.NOMINATE, { leagueId, ok: true })
          setSession((prev) => mergeDraftSessionSnapshot(prev, data.session as DraftSessionSnapshot))
        } else {
          sendProductAnalyticsBeacon(DRAFT_ROOM.NOMINATE, { leagueId, ok: false })
          setPickError(typeof data?.error === 'string' ? data.error : 'Nominate failed.')
        }
      } finally {
        setAuctionNominateLoading(false)
      }
    },
    [leagueId],
  )

  // A Salary Cap startup bid also offers a contract length; it starts at the league's default term.
  const startupContractAuction = session?.draftType === 'auction' &&
    !['rookie', 'dispersal', 'supplemental'].includes(session.draftModeLabel ?? '') && isSalaryCapWorkspaceLeague({ leagueType })
  const contractTerms = useContractTerms(leagueId, startupContractAuction)
  const [chosenYears, setChosenYears] = useState<number | null>(null)
  const nominatedPlayer = session?.auction?.auctionState?.currentNomination?.playerName ?? null
  useEffect(() => setChosenYears(null), [nominatedPlayer])
  const contractYears = contractTerms ? chosenYears ?? defaultAuctionYears(contractTerms) : null
  const handleAuctionBid = useCallback(
    async (amount: number) => {
      setPickError(null)
      setAuctionBidLoading(true)
      try {
        const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/auction/bid`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ amount, ...(contractTerms && chosenYears != null ? { contractYears: chosenYears } : {}) }),
        })
        const data = await res.json().catch(() => ({}))
        if (res.ok && data.session)
          setSession((prev) => mergeDraftSessionSnapshot(prev, data.session as DraftSessionSnapshot))
        else setPickError(typeof data?.error === 'string' ? data.error : 'Bid failed.')
      } finally {
        setAuctionBidLoading(false)
      }
    },
    [leagueId, contractTerms, chosenYears],
  )

  const handleAuctionResolve = useCallback(async () => {
    setPickError(null)
    setAuctionResolveLoading(true)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/auction/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data.session)
        setSession((prev) => mergeDraftSessionSnapshot(prev, data.session as DraftSessionSnapshot))
      else setPickError(typeof data?.error === 'string' ? data.error : 'Resolve failed.')
    } finally {
      setAuctionResolveLoading(false)
    }
  }, [leagueId])

  // An offline auction: the sale the commissioner is entering. "Sell" in the player list fills in the player.
  const saleCopy = useMessages(offlineAuctionMessages)
  const offlineSale = useOfflineAuctionSale({
    leagueId,
    onSession: useCallback((next: DraftSessionSnapshot) => setSession((prev) => mergeDraftSessionSnapshot(prev, next)), []),
    onSaved: useCallback(() => {
      void fetchQueue()
      void fetchDraftPool()
      void fetchDraftAssistantContext()
    }, [fetchQueue, fetchDraftPool, fetchDraftAssistantContext]),
  })
  const entersSales = offlineAuction && isCommissioner
  const chooseSalePlayer = offlineSale.choose
  const handleSellPlayer = useCallback(
    (player: PlayerEntry) => {
      chooseSalePlayer(player)
      // Phone: the list covers the form; closing it brings the form back.
      setMobileTab('board')
    },
    [chooseSalePlayer],
  )
  const sellablePlayers = useMemo(
    () => (entersSales ? players.filter((player) => !isPlayerDraftedEntry(player, draftedNames, draftedPlayerIds)) : []),
    [entersSales, players, draftedNames, draftedPlayerIds],
  )

  const handleAutopickExpired = useCallback(async () => {
    setPickError(null)
    setAutopickExpiredLoading(true)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/autopick-expired`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data.session) {
        setSession((prev) => mergeDraftSessionSnapshot(prev, data.session as DraftSessionSnapshot))
        const name = data.submittedPlayerName ?? data.pick?.playerName
        if (name)
          setQueue((prev) =>
            prev.filter(
              (e) => normalizeDraftedPlayerName(e.playerName) !== normalizeDraftedPlayerName(String(name)),
            ),
          )
        await fetchQueue()
        await fetchDraftPool()
      } else {
        setPickError(typeof data?.error === 'string' ? data.error : 'Use queue failed.')
      }
    } catch (err) {
      draftRoomWarn('autopick-expired', err)
      setPickError('Network error while using your queue. Try again.')
      await fetchSession()
      await fetchQueue()
    } finally {
      setAutopickExpiredLoading(false)
    }
  }, [leagueId, fetchQueue, fetchDraftPool, fetchSession])

  const handleQueueSave = useCallback(
    async (newOrder: QueueEntry[]) => {
      const limitedQueue = trimDraftQueue(newOrder, draftQueueSizeLimit)
      try {
        const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/queue`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ queue: limitedQueue }),
        })
        const data = await res.json().catch(() => ({}))
        if (res.ok && Array.isArray(data.queue)) {
          setQueue(data.queue)
          return
        }
        draftRoomWarn('queue-save', { status: res.status, body: data })
      } catch (err) {
        draftRoomWarn('queue-save-network', err)
      }
      await fetchQueue()
    },
    [leagueId, draftQueueSizeLimit, fetchQueue],
  )

  const handleRemoveFromQueue = useCallback(
    (index: number) => {
      const drafted = new Set(session?.picks?.map((p) => normalizeDraftedPlayerName(p.playerName)) ?? [])
      const filtered = queue.filter((e) => !drafted.has(normalizeDraftedPlayerName(e.playerName)))
      const entry = filtered[index]
      if (!entry) return
      const idxInQueue = queue.findIndex((e) => e.playerName === entry.playerName && e.position === entry.position)
      if (idxInQueue < 0) return
      const next = queue.filter((_, i) => i !== idxInQueue)
      setQueue(next)
      handleQueueSave(next)
    },
    [queue, session?.picks, handleQueueSave],
  )

  const handleClearQueue = useCallback(() => {
    setQueue([])
    void handleQueueSave([])
  }, [handleQueueSave])

  const handleReorderQueue = useCallback(
    (fromIndex: number, toIndex: number) => {
      const drafted = new Set(session?.picks?.map((p) => normalizeDraftedPlayerName(p.playerName)) ?? [])
      const filtered = queue.filter((e) => !drafted.has(normalizeDraftedPlayerName(e.playerName)))
      if (fromIndex < 0 || fromIndex >= filtered.length) return
      // Reorder within the visible (non-drafted) sub-list
      const reordered = [...filtered]
      const [item] = reordered.splice(fromIndex, 1)
      if (item === undefined) return
      reordered.splice(toIndex, 0, item)
      // Rebuild full queue: keep drafted entries in-place, replace non-drafted with reordered order
      let reorderedIdx = 0
      const next = queue
        .map((e) => {
          if (drafted.has(normalizeDraftedPlayerName(e.playerName))) return e
          if (reorderedIdx >= reordered.length) return undefined
          return reordered[reorderedIdx++]
        })
        .filter((e): e is NonNullable<typeof e> => e !== undefined)
      setQueue(next)
      handleQueueSave(next)
    },
    [queue, session?.picks, handleQueueSave],
  )

  const handleAiReorderQueue = useCallback(async () => {
    const requestAiExplanation = Boolean(draftUISettings?.aiQueueReorderEnabled && aiQueueReorderEnabled)
    const drafted = new Set(session?.picks?.map((p) => normalizeDraftedPlayerName(p.playerName)) ?? [])
    const filtered = queue.filter((e) => !drafted.has(normalizeDraftedPlayerName(e.playerName)))
    if (filtered.length < 2) return
    setAiReorderLoading(true)
    setAiReorderExplanation(null)
    setAiReorderExecutionMode(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/queue/ai-reorder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ queue: filtered, aiExplanation: requestAiExplanation }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && Array.isArray(data.reordered)) {
        setQueue(data.reordered)
        await handleQueueSave(data.reordered)
        setAiReorderExplanation(data.explanation ?? null)
        setAiReorderExecutionMode(typeof data?.execution?.mode === 'string' ? data.execution.mode : 'rules_engine')
      } else {
        setAiReorderExplanation(typeof data?.error === 'string' ? data.error : 'Chimmy reorder unavailable.')
        setAiReorderExecutionMode(null)
      }
    } finally {
      setAiReorderLoading(false)
    }
  }, [
    leagueId,
    queue,
    session?.picks,
    handleQueueSave,
    draftUISettings?.aiQueueReorderEnabled,
    aiQueueReorderEnabled,
  ])

  const handleAddToQueue = useCallback(
    (player: PlayerEntry) => {
      if (
        !canAddToQueue(
          queue.map((entry) => ({ name: entry.playerName, position: entry.position, team: entry.team ?? null })),
          { name: player.name, position: player.position, team: player.team ?? null }
        )
      ) {
        return
      }
      // With his id: autopick drafts from this row, and a pick with no id scores zero all season.
      const entry: QueueEntry = queueEntryFromPlayer(player)
      const next = trimDraftQueue([...queue, entry], draftQueueSizeLimit)
      sendProductAnalyticsBeacon(DRAFT_ROOM.QUEUE_ADD, {
        leagueId,
        position: player.position,
      })
      setQueue(next)
      handleQueueSave(next)
    },
    [queue, handleQueueSave, draftQueueSizeLimit, leagueId],
  )

  const handleDraftFromQueue = useCallback(
    (entry: QueueEntry) => {
      handleMakePick({ name: entry.playerName, position: entry.position, team: entry.team ?? null })
    },
    [handleMakePick],
  )

  const queueFiltered = useMemo(
    () => queue.filter((e) => !draftedNames.has(normalizeDraftedPlayerName(e.playerName))),
    [queue, draftedNames],
  )
  const slotOrder = session?.slotOrder ?? []
  const aiManagedRosterIds = useMemo(() => {
    const fromComm = commissionerAiDraft?.assignedAiTeams?.filter((t) => t.active).map((t) => t.teamId) ?? []
    return [...new Set([...fromComm, ...aiOpponentRosterIds])]
  }, [commissionerAiDraft?.assignedAiTeams, aiOpponentRosterIds])
  /** Intel tab — picks other managers make before the viewer's next turn (lib/draft-room/draftIntelLookahead). */
  /**
   * Each roster's tendency across its manager's past drafts. Fetched once per league and
   * draft type, not per poll: it only changes when another draft completes. On any failure
   * the Intel tab simply reads this draft alone.
   */
  const [managerHistoryByRoster, setManagerHistoryByRoster] = useState<
    Record<string, ManagerHistorySummary | null>
  >({})
  const intelHistoryEnabled = Boolean(leagueId) && session != null && session.draftType !== 'auction'
  useEffect(() => {
    if (!intelHistoryEnabled) return
    let cancelled = false
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/manager-history`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (cancelled || !body || typeof body.historyByRoster !== 'object' || body.historyByRoster == null) return
        setManagerHistoryByRoster(body.historyByRoster as Record<string, ManagerHistorySummary | null>)
      })
      .catch(() => null)
    return () => {
      cancelled = true
    }
  }, [leagueId, intelHistoryEnabled])

  const intelLookahead = useMemo(() => {
    if (!session || session.draftType === 'auction') return null
    if (session.status !== 'in_progress' && session.status !== 'paused') return null
    if (currentPick?.overall == null) return null
    const teamCount = Math.max(1, session.teamCount ?? 1)
    return buildDraftLookahead({
      picks: session.picks ?? [],
      available: pulseAvailablePlayers,
      lookup: poolAdpLookup,
      slotOrder: session.slotOrder ?? [],
      tradedPicks: session.tradedPicks ?? [],
      teamCount,
      rounds: Math.max(1, session.rounds ?? 1),
      draftType: session.draftType,
      thirdRoundReversal: session.thirdRoundReversal, reversalRound: session?.reversalRound ?? null,
      currentOverall: currentPick.overall,
      viewerRosterId: (session as DraftSessionSnapshot).currentUserRosterId ?? null,
      starterSlots: rosterConfig?.starterSlots ?? null,
      autoRosterIds: new Set([...aiManagedRosterIds, ...((session as DraftSessionSnapshot).orphanRosterIds ?? [])]),
      historyByRoster: managerHistoryByRoster,
    })
  }, [session, currentPick?.overall, pulseAvailablePlayers, poolAdpLookup, rosterConfig?.starterSlots, aiManagedRosterIds, managerHistoryByRoster])
  /** Player table LEFT @ column — the viewer's next pick after any picks they make now. */
  const leftAtPick = useMemo(() => {
    const overall = intelLookahead?.viewerNextOverall
    if (overall == null) return null
    return {
      overall,
      label: formatPickLabel(overall, Math.max(1, session?.teamCount ?? 1)),
      survival: buildSurvivalEstimator(pulseAvailablePlayers, {
        startOverall: intelLookahead?.startOverall ?? overall,
        picksBefore: intelLookahead?.windowSize ?? 0,
      }),
    }
  }, [intelLookahead?.viewerNextOverall, intelLookahead?.startOverall, intelLookahead?.windowSize, pulseAvailablePlayers, session?.teamCount])
  const draftIntelQueue = useMemo(
    () =>
      (draftIntel?.queue ?? []).map((entry) => ({
        ...entry,
        // The pool's photo and crest for the face beside each suggestion (by id, then name + position).
        ...(auctionNominationMedia(entry, players) ?? {}),
        // The same estimate the player list shows, so one player never has two different chances.
        survival: leftAtPick?.survival(poolEntryFor(entry, players)?.adp) ?? null,
        isTaken: draftedNames.has(normalizeDraftedPlayerName(entry.playerName)),
      })),
    [draftIntel?.queue, draftedNames, players, leftAtPick]
  )
  /**
   * The line in the player list at the viewer's next pick ("there is no line in the player pool that
   * tells me when my next pick is", 2026-11-25). From the live session, never the Chimmy intel copy.
   */
  const draftRoomHeaderCopy = useMessages(draftRoomHeaderMessages)
  const nextPickLine = useMemo(() => {
    const overall = session?.currentPick?.overall
    if (ribbonPicksUntilUser == null || ribbonPicksUntilUser < 1 || overall == null) return null
    const label = nextPickLabel(overall, ribbonPicksUntilUser, Math.max(1, session?.teamCount ?? 1))
    if (!label) return null
    return {
      picksAway: ribbonPicksUntilUser,
      text: draftRoomHeaderCopy.nextPickLine(label, ribbonPicksUntilUser),
      title: draftRoomHeaderCopy.nextPickLineTitle,
    }
  }, [ribbonPicksUntilUser, session?.currentPick?.overall, session?.teamCount, draftRoomHeaderCopy])
  /** Player card "draft outlook" — survival to the next pick, falling, who's circling. */
  const getDraftOutlook = useCallback(
    (player: PlayerEntry) =>
      intelLookahead
        ? buildPlayerDraftOutlook({
            player: { name: player.name, position: player.position, adp: player.adp ?? null },
            lookahead: intelLookahead,
            currentOverall: currentPick?.overall ?? null,
            leftAtPick,
          })
        : null,
    [intelLookahead, currentPick?.overall, leftAtPick],
  )
  /** "You're up" alert — shown once per pick when the clock reaches the viewer. */
  const [youreUpDismissedOverall, setYoureUpDismissedOverall] = useState<number | null>(null)
  const youreUpSuggestion = useMemo(() => {
    if (!isCurrentUserOnClock) return null
    const byKey = new Map((queue?.length ? players : []).map((p) => [`${normalizeDraftedPlayerName(p.name)}|${p.position.trim().toUpperCase()}`, p]))
    const queuedPlayers = (queue ?? [])
      .map((q) => byKey.get(`${normalizeDraftedPlayerName(q.playerName)}|${String(q.position).trim().toUpperCase()}`))
      .filter((p): p is PlayerEntry => Boolean(p))
    return pickYoureUpSuggestion({
      queue: queuedPlayers,
      available: pulseAvailablePlayers,
      isAvailable: (p) => pulseAvailablePlayers.includes(p),
    })
  }, [isCurrentUserOnClock, players, queue, pulseAvailablePlayers])
  const intelPanelNode = (
    <DraftIntelPanel
      lookahead={intelLookahead}
      idle={!intelLookahead}
      sport={effectiveDraftSport}
      formatPickLabel={(overall) => formatPickLabel(overall, Math.max(1, session?.teamCount ?? 1))}
    />
  )
  const draftTeamPanelProps = useMemo(() => {
    const collegeRounds = [
      ...((session as DraftSessionSnapshot | null)?.c2c?.enabled ? [] : (session as DraftSessionSnapshot | null)?.devy?.devyRounds ?? []),
      ...((session as DraftSessionSnapshot | null)?.c2c?.collegeRounds ?? []),
    ]
    const showRosterStrip =
      isDynasty ||
      collegeRounds.length > 0 ||
      presentationVariant === 'redraft_snake'
    return {
      leagueName,
      sport: effectiveDraftSport,
      slotOrder,
      currentUserRosterId: currentUserRosterId ?? null,
      draftedPicks: (session?.picks ?? []).map((p) => ({
        playerName: p.playerName,
        position: p.position,
        overall: p.overall,
        rosterId: p.rosterId,
        team: p.team ?? null,
        headshotUrl: p.playerImageUrl ?? null,
        // A drafted college prospect's school crest, put on the pick by the server.
        teamLogoUrl: p.teamLogoUrl ?? null,
        // Commit S — flow byeWeek through so the war room can detect
        // bye-week clusters in the focus team's drafted starters.
        byeWeek: (p as { byeWeek?: number | null }).byeWeek ?? null,
        isDevy: pickIsCollege(p, collegeRounds, session?.draftType),
        isTaxi: session?.taxiRounds?.includes(p.round) ?? false,
      })),
      teamCount: session?.teamCount ?? 0,
      rounds: session?.rounds ?? 0,
      leaguePicksMade: session?.picks?.length ?? 0,
      commissionerAiTeams: commissionerAiDraft?.assignedAiTeams,
      showRosterStrip,
      isDynasty,
      // Real sport-aware slot config from /api/leagues/{id}/roster-config.
      // Falls back to the DraftRosterStrip's NFL defaults when the fetch
      // hasn't completed or failed.
      starterSlots: rosterConfig?.starterSlots ?? null,
      benchSlots: rosterConfig?.benchSlots ?? null,
      taxiSlots: rosterConfig?.taxiSlots ?? null,
      devySlots: rosterConfig?.devySlots ?? null,
    }
  }, [
    leagueName,
    effectiveDraftSport,
    slotOrder,
    currentUserRosterId,
    session,
    commissionerAiDraft?.assignedAiTeams,
    isDynasty,
    rosterConfig,
    presentationVariant,
  ])
  const aiAdpUnavailable = Boolean(draftUISettings?.aiAdpEnabled && !poolLoading && (!leagueAiAdp?.entries?.length && leagueAiAdp?.message))
  const aiAdpStaleWarning = Boolean(draftUISettings?.aiAdpEnabled && leagueAiAdp?.stale)
  const aiAdpLowSampleWarning = Boolean(leagueAiAdp?.entries?.some((e) => e.lowSample))

  /**
   * D.6 — Results / Roster panel data. Read-only view of every team's roster;
   * defaults to the current user's team. Reuses session.slotOrder for team list
   * + session.picks for drafted players.
   */
  const resultsRosterTeams = useMemo<ResultsRosterPanelTeam[]>(() => {
    const order = session?.slotOrder ?? []
    return order.map((s) => ({
      rosterId: s.rosterId,
      displayName: s.displayName?.trim() ? s.displayName : `Slot ${s.slot}`,
      isCurrentUser: s.rosterId === (currentUserRosterId ?? null),
      isAi: aiManagedRosterIds.includes(s.rosterId),
    }))
  }, [session?.slotOrder, currentUserRosterId, aiManagedRosterIds])

  /** NBA / NHL / MLB: games this week per team, shown in "My team" where football shows BYE. */
  const rosterWeekGames = useWeekGames(effectiveDraftSport)

  const resultsRosterPicks = useMemo<ResultsRosterPanelPick[]>(() => {
    return (session?.picks ?? []).map((p) => ({
      rosterId: p.rosterId,
      playerName: p.playerName,
      position: p.position,
      team: p.team ?? null,
      overall: p.overall,
      byeWeek: p.byeWeek ?? null,
      pickLabel: p.pickLabel ?? null,
      imageUrl: p.playerImageUrl ?? null,
      teamLogoUrl: p.teamLogoUrl ?? null,
      isTaxi: session?.taxiRounds?.includes(p.round) ?? false,
    }))
  }, [session?.picks, session?.taxiRounds])

  /**
   * D.6 — War Room popup notification badge. Lights up when a fresh AI
   * recommendation is available and the user hasn't opened the popup yet.
   */

  const viewerDraftedPicks = useMemo(
    () => (session?.picks ?? []).filter((p) => p.rosterId === currentUserRosterId),
    [session?.picks, currentUserRosterId],
  )

  const { t: tRoom, language: roomLanguage } = useOptionalLanguage()
  const spanishRoom = roomLanguage === 'es'
  const draftRoomCopy = useMessages(draftRoomRedesignMessages)
  // A Devy or C2C auction: the pool opens on the side the viewer fills next, and says which side they may not nominate.
  const seatSides = session?.auction?.seatSides
  const auctionPoolSides = useMemo<AuctionPoolSides | null>(() => {
    if (!seatSides) return null
    const blocked: AuctionPoolSides['blocked'] = {}
    for (const side of ['pro', 'college'] as const) {
      // Held in person: a player is sold to any team, so only a side that every team has filled is out.
      const why = !offlineAuction ? seatSides.nominate[side] : Object.values(seatSides.teams).every((team) => team[side] <= 0) ? 'all_full' : null
      if (why) blocked[side] = { label: draftRoomCopy.sideFullShort(side), reason: why === 'all_full' ? draftRoomCopy.everySideFull(side) : draftRoomCopy.sideFull(side) }
    }
    return { next: entersSales ? null : seatSides.teams[currentUserRosterId ?? '']?.next ?? null, blocked }
  }, [seatSides, currentUserRosterId, draftRoomCopy, offlineAuction, entersSales])
  /*
   * Dynasty identity for the top bar and the pool. Dynasty rooms stay OFF the `redraft_snake`
   * variant on purpose: that variant also switches on this-season-only behaviour — redraft
   * starter hints, the copilot insight card, and a Chimmy scope line that says "not dynasty
   * stash, devy, or multi-year planning". Dynasty gets a skin instead, never those semantics.
   */
  const dynastyDraftKind = resolveDynastyDraftKind(session?.draftModeLabel, isDynasty, Boolean(session?.c2c?.enabled))
  const dynastyDraftKindLabel = useMemo(
    () => formatDynastyDraftKindLabel(dynastyDraftKind, leagueSeasonYear, tRoom),
    [dynastyDraftKind, leagueSeasonYear, tRoom],
  )
  const rookieAuctionNote = useMemo(
    () => (isDynasty ? formatRookieAuctionPolicyNote(readRookieAuctionPolicyNote(session), tRoom) : null),
    [isDynasty, session, tRoom],
  )
  const defaultRookiesOnly = isDynasty && shouldDefaultRookiesOnly(session?.draftModeLabel)

  const redraftStarterHints = useMemo(
    () =>
      presentationVariant === 'redraft_snake' && !isDynasty
        ? computeRedraftStarterHints(
            effectiveDraftSport,
            viewerDraftedPicks.map((p) => ({ position: p.position })),
            formatType,
          )
        : undefined,
    [presentationVariant, isDynasty, effectiveDraftSport, viewerDraftedPicks, formatType],
  )

  useEffect(() => {
    if (!pickSuccessFlash) return
    const id = window.setTimeout(() => setPickSuccessFlash(null), 4200)
    return () => window.clearTimeout(id)
  }, [pickSuccessFlash])

  const orphanRosterIds = (session as any)?.orphanRosterIds as string[] | undefined
  const aiManagerEnabled = (session as any)?.aiManagerEnabled as boolean | undefined
  // Never in an auction: Chimmy bids for these teams on the server, and the pick requested below would be a free player.
  const isOrphanOnClock = Boolean(
    !isAuctionDraft && currentPick?.rosterId && Array.isArray(orphanRosterIds) && orphanRosterIds.includes(currentPick.rosterId) && aiManagerEnabled
  )
  /*
   * Chimmy AI manager slot on the clock. Every open room asks the server for Chimmy's pick after
   * CHIMMY_PICK_DELAY_MS; the server re-checks the assignment and the pick number, so exactly one
   * request lands and the rest come back as stale. Before this, a Chimmy-managed team only picked
   * when the commissioner pressed "Run AI pick" or its whole timer ran out.
   */
  const chimmyOnClock = Boolean(
    isOrphanOnClock &&
      session?.status === 'in_progress' &&
      currentPick?.rosterId &&
      chimmyManagedRosterIds.includes(currentPick.rosterId),
  )
  const chimmyOnClockOverall = chimmyOnClock ? currentPick?.overall ?? null : null
  useEffect(() => {
    if (chimmyOnClockOverall == null) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const requestPick = async (attempt: number) => {
      if (cancelled) return
      try {
        const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/chimmy-manager-pick`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ expectedOverall: chimmyOnClockOverall }),
        })
        const data = await res.json().catch(() => ({}))
        if (cancelled) return
        if (res.ok && data.session) {
          setSession((prev) => mergeDraftSessionSnapshot(prev, data.session as DraftSessionSnapshot))
          void fetchDraftPool()
        } else if (data?.retry && attempt < 2) {
          // This room's clock ran ahead of the server's; ask again shortly.
          timer = setTimeout(() => void requestPick(attempt + 1), 1500)
        }
        // Any other refusal (another room's request won, or Chimmy no longer manages the team) is
        // expected; the board updates through the normal session refresh.
      } catch {
        /* network blip — the pick timer remains the backstop */
      }
    }
    // A little jitter so a full room does not hit the server in the same millisecond.
    timer = setTimeout(() => void requestPick(0), CHIMMY_PICK_DELAY_MS + Math.floor(Math.random() * 600))
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [chimmyOnClockOverall, leagueId, fetchDraftPool])
  const autoPickEnabled = draftUISettings?.autoPickEnabled ?? false
  const chimmyHeadlineSummary = (draftAssistantContext?.headlines ?? [])
    .slice(0, 2)
    .map((item) => item.playerName ? `${item.playerName}: ${item.title}` : item.title)
  const chimmyInjurySummary = (draftAssistantContext?.injuries ?? [])
    .slice(0, 2)
    .map((item) => `${item.playerName}${item.team ? ` (${item.team})` : ''} ${item.status ?? 'watch'}`.trim())
  const chimmyDraftPrompt = [
    buildDraftSummaryForAI({
      sport: effectiveDraftSport,
      round: currentPick?.round,
      pick: currentPick?.slot,
      queueLength: queueFiltered.length,
      queueTopPlayers: queueFiltered.slice(0, 3).map((entry) => entry.playerName),
      currentOnClockManager: currentPick?.displayName,
      rosterPositions: effectiveRosterSlots,
      leagueName,
    }),
    session?.draftType ? `Draft type: ${session.draftType}.` : '',
    presentationVariant === 'redraft_snake' && !isDynasty
      ? 'Scope: live redraft for this season only — prioritize best available, roster holes, and positional scarcity for this draft room (not dynasty stash, devy, or multi-year planning unless the current round explicitly requires it).'
      : '',
    chimmyHeadlineSummary.length ? `Recent news: ${chimmyHeadlineSummary.join(' | ')}.` : '',
    chimmyInjurySummary.length ? `Recent injuries: ${chimmyInjurySummary.join(' | ')}.` : '',
  ].filter(Boolean).join(' ')
  const chimmyToolSummary = [
    session?.draftType ? `${session.draftType} draft` : 'live draft',
    draftAssistantContext?.sportsFeed?.available
      ? `${draftAssistantContext.headlines.length} headlines`
      : 'sports feed standing by',
    draftAssistantContext?.injuries?.length
      ? `${draftAssistantContext.injuries.length} injury notes`
      : null,
    draftUISettings?.aiAdpEnabled ? 'Chimmy ADP ready' : null,
    draftUISettings?.aiQueueReorderEnabled ? 'Chimmy queue ready' : null,
  ].filter(Boolean).join(' • ')
  const chatMessagesWithAi = useMemo(() => {
    const base = [...chatMessages]
    const injected: typeof base = []
    const aiCopilotWire = {
      messageCategory: 'AI_MESSAGE' as const,
      sourceContext: 'draft_room' as const,
      syncToLeagueChat: false as const,
    }
    const rs = presentationVariant === 'redraft_snake'
    const words = messagesFor(draftChatMessages, roomLanguage)

    const onClockId = `ai-copilot-onclock-${currentPick?.overall ?? 'na'}-${recommendationResult?.recommendation?.player.name ?? 'na'}`
    if (isCurrentUserOnClock && recommendationResult?.recommendation) {
      const rec = recommendationResult.recommendation
      // The engine writes these in English: a reader in another language gets their translation, or not at all.
      const why = recommendationReasonText(rec.reason, roomLanguage)
      const scarcity = recommendationResult.scarcityInsight?.trim()
      const extra = scarcity ? draftTipText(scarcity, roomLanguage) : null
      if (!base.some((m) => m.id === onClockId)) {
        const poolRow = players.find(
          (p) =>
            p.name.trim().toLowerCase() === rec.player.name.trim().toLowerCase() &&
            p.position.trim().toLowerCase() === rec.player.position.trim().toLowerCase(),
        )
        const feedSnap = getAssistantFeedForPlayer(assistantFeedByName, rec.player.name, poolRow?.team)
        const playerContext = poolRow
          ? buildDraftChatPlayerContextFromDisplay(poolRow, {
              headlineSnippet: feedSnap?.headlineTitle ?? null,
            })
          : undefined
        injected.push({
          ...aiCopilotWire,
          id: onClockId,
          from: words.copilot,
          text: words.onTheClock(
            `${rec.player.name} (${rec.player.position}${rec.player.team ? `, ${rec.player.team}` : ''})`,
            why ? ` ${why}.` : '',
            extra ? ` ${extra}` : '',
          ),
          at: new Date().toISOString(),
          isAiSuggestion: true,
          messageType: 'copilot_on_clock',
          ...(playerContext ? { playerContext } : {}),
        })
      }
    }

    const prepId = `ai-copilot-prep-${currentPick?.overall ?? 'x'}-${ribbonPicksUntilUser ?? 'n'}-${warRoomData?.bestPick?.name ?? 'na'}`
    if (
      rs &&
      !isCurrentUserOnClock &&
      warRoomData?.bestPick &&
      ribbonPicksUntilUser != null &&
      ribbonPicksUntilUser > 0 &&
      ribbonPicksUntilUser <= 4
    ) {
      const w = warRoomData.bestPick
      const written = warRoomData.strategyTip?.trim() || warRoomData.reasoning?.[0]?.trim()
      const tip = (written && draftTipText(written, roomLanguage)) || words.prepareTip
      if (!base.some((m) => m.id === prepId) && !injected.some((m) => m.id === prepId)) {
        const poolRow = players.find(
          (p) =>
            p.name.trim().toLowerCase() === w.name.trim().toLowerCase() &&
            p.position.trim().toLowerCase() === w.position.trim().toLowerCase(),
        )
        const feedSnap = getAssistantFeedForPlayer(assistantFeedByName, w.name, poolRow?.team)
        const playerContext = poolRow
          ? buildDraftChatPlayerContextFromDisplay(poolRow, {
              headlineSnippet: feedSnap?.headlineTitle ?? null,
            })
          : undefined
        injected.push({
          ...aiCopilotWire,
          id: prepId,
          from: words.copilot,
          text: words.prepare(ribbonPicksUntilUser, `${w.name} (${w.position})`, tip),
          at: new Date().toISOString(),
          isAiSuggestion: true,
          messageType: 'copilot_prepare',
          ...(playerContext ? { playerContext } : {}),
        })
      }
    }

    if (rs && queueFiltered.length > 0) {
      const top = queueFiltered[0]
      if (draftedNames.has(normalizeDraftedPlayerName(top.playerName))) {
        const qid = `ai-copilot-queue-taken-${currentPick?.overall ?? 'o'}-${normalizeDraftedPlayerName(top.playerName)}`
        if (!base.some((m) => m.id === qid) && !injected.some((m) => m.id === qid)) {
          const poolRow =
            players.find(
              (p) => normalizeDraftedPlayerName(p.name) === normalizeDraftedPlayerName(top.playerName),
            ) ?? null
          const feedSnap = poolRow ? getAssistantFeedForPlayer(assistantFeedByName, poolRow.name, poolRow.team) : null
          const playerContext = poolRow
            ? buildDraftChatPlayerContextFromDisplay(poolRow, {
                headlineSnippet: feedSnap?.headlineTitle ?? null,
              })
            : undefined
          injected.push({
            ...aiCopilotWire,
            id: qid,
            from: words.copilot,
            text: words.queueTaken(top.playerName),
            at: new Date().toISOString(),
            isAiSuggestion: true,
            messageType: 'queue_conflict',
            ...(playerContext ? { playerContext } : {}),
          })
        }
      }
    }

    if (injected.length === 0) return base
    return [...base, ...injected]
  }, [
    chatMessages,
    isCurrentUserOnClock,
    recommendationResult,
    currentPick?.overall,
    presentationVariant,
    warRoomData,
    ribbonPicksUntilUser,
    queueFiltered,
    draftedNames,
    assistantFeedByName,
    players,
    roomLanguage,
  ])
  const currentRoster = EMPTY_CURRENT_ROSTER
  const nextQueuedAvailable = queueFiltered.length > 0 && canDraft ? queueFiltered[0] : null

  const aiRowBadges = useMemo(() => {
    if (!warRoomData?.bestPick) return undefined
    const out: Record<string, 'ai_pick' | 'value' | 'risky'> = {}
    const key = (n: string, pos: string) => `${n.trim().toLowerCase()}|${pos.trim().toLowerCase()}`
    out[key(warRoomData.bestPick.name, warRoomData.bestPick.position)] =
      warRoomData.risk === 'high' ? 'risky' : 'ai_pick'
    for (const alt of warRoomData.alternatives ?? []) {
      const k = key(alt.name, alt.position)
      if (!out[k]) out[k] = 'value'
    }
    return out
  }, [warRoomData])

  const aiOverlaySignals = useMemo(() => {
    const out: Record<string, DraftAiOverlaySignal> = {}
    const keyOf = (n: string, pos: string) => `${n.trim().toLowerCase()}|${pos.trim().toLowerCase()}`
    const resolveValueDelta = (name: string, position: string): number | null => {
      const match = players.find(
        (p) =>
          p.name.trim().toLowerCase() === name.trim().toLowerCase() &&
          p.position.trim().toLowerCase() === position.trim().toLowerCase(),
      )
      if (!match) return null
      if (
        match.adp == null ||
        match.aiAdp == null ||
        !Number.isFinite(Number(match.adp)) ||
        !Number.isFinite(Number(match.aiAdp))
      ) {
        return null
      }
      return Number((Number(match.adp) - Number(match.aiAdp)).toFixed(1))
    }
    const upsert = (name: string, position: string, patch: Partial<DraftAiOverlaySignal>) => {
      const key = keyOf(name, position)
      const base: DraftAiOverlaySignal = out[key] ?? { badge: 'value' }
      out[key] = { ...base, ...patch }
    }

    if (warRoomData?.bestPick) {
      upsert(warRoomData.bestPick.name, warRoomData.bestPick.position, {
        badge: warRoomData.risk === 'high' ? 'risky' : 'ai_pick',
        confidencePct: Math.max(0, Math.min(100, Math.round((warRoomData.confidence || 0) * 100))),
        valueDelta: resolveValueDelta(warRoomData.bestPick.name, warRoomData.bestPick.position),
        strategyNote: warRoomData.strategyTip || null,
        reason: warRoomData.reasoning?.[0] ?? null,
        boomBust: warRoomData.risk === 'high' ? 'boom' : null,
      })
      for (const alt of warRoomData.alternatives ?? []) {
        upsert(alt.name, alt.position, { badge: 'value' })
      }
    }

    const rr = recommendationResult
    if (rr?.recommendation) {
      const rec = rr.recommendation
      upsert(rec.player.name, rec.player.position, {
        badge: 'ai_pick',
        confidencePct: Math.max(0, Math.min(100, Math.round((rec.confidence || 0) * 100))),
        valueDelta: resolveValueDelta(rec.player.name, rec.player.position),
        reason: rec.reason,
      })
      if (rr.scarcityInsight?.trim()) {
        upsert(rec.player.name, rec.player.position, {
          scarcityLevel: /urgent|run|thin|drying|scarce|drop/i.test(rr.scarcityInsight) ? 'high' : 'medium',
          strategyNote: rr.scarcityInsight.trim(),
        })
      }
      if (rr.reachWarning?.trim()) {
        upsert(rec.player.name, rec.player.position, {
          tierDropAlert: /tier|drop|window|run/i.test(rr.reachWarning),
          safetyLevel: 'upside',
          boomBust: 'bust',
        })
      }
      if (rr.valueWarning?.trim()) {
        upsert(rec.player.name, rec.player.position, {
          tierDropAlert: /tier|drop|window|run/i.test(rr.valueWarning) ? true : undefined,
          safetyLevel: 'safe',
          strategyNote: rr.valueWarning.trim(),
        })
      }
      if (rr.stackInsight?.trim()) {
        upsert(rec.player.name, rec.player.position, {
          stackAvailable: true,
          strategyNote: rr.stackInsight.trim(),
        })
      }
      if (rr.byeNote?.trim()) {
        upsert(rec.player.name, rec.player.position, {
          byeWeekConflict: /conflict|collision|same bye|bye/i.test(rr.byeNote),
          strategyNote: rr.byeNote.trim(),
        })
      }
    }

    for (const alt of recommendationResult?.alternatives ?? []) {
      if (!alt?.player?.name || !alt?.player?.position) continue
      upsert(alt.player.name, alt.player.position, {
        badge: out[keyOf(alt.player.name, alt.player.position)]?.badge ?? 'value',
        confidencePct: Math.max(0, Math.min(100, Math.round((alt.confidence || 0) * 100))),
        valueDelta: resolveValueDelta(alt.player.name, alt.player.position),
        safetyLevel: /safe|floor|stable/i.test(alt.reason)
          ? 'safe'
          : /upside|ceiling|swing|boom/i.test(alt.reason)
            ? 'upside'
            : null,
        reason: alt.reason,
      })
    }

    return Object.keys(out).length > 0 ? out : undefined
  }, [players, recommendationResult, warRoomData])

  const recommendationOverlaySummary = useMemo(() => {
    const rec = recommendationResult?.recommendation
    if (!rec || !aiOverlaySignals) return null
    const key = `${rec.player.name.trim().toLowerCase()}|${rec.player.position.trim().toLowerCase()}`
    const signal = aiOverlaySignals[key]
    if (!signal) return null
    return {
      label: signal.badge === 'ai_pick' ? 'Best pick' : signal.badge === 'risky' ? 'Upside' : 'Value',
      playerName: rec.player.name,
      position: rec.player.position,
      team: rec.player.team ?? null,
      confidencePct: signal.confidencePct ?? null,
      valueDelta: signal.valueDelta ?? null,
      stackAvailable: signal.stackAvailable ?? false,
      byeWeekConflict: signal.byeWeekConflict ?? false,
      safetyLevel: signal.safetyLevel ?? null,
      note: signal.reason ?? signal.strategyNote ?? null,
    }
  }, [aiOverlaySignals, recommendationResult?.recommendation])

  const handleAddIntelQueueSuggestion = useCallback(
    (entry: DraftIntelQueueEntry) => {
      if (entry.isTaken) return
      const pid = entry.playerId?.trim()
      let pool: PlayerEntry | null = null
      if (pid) {
        pool =
          players.find((p) => String(p.display?.playerId ?? p.id ?? '').trim() === pid) ?? null
      }
      pool =
        pool ??
        players.find(
          (p) =>
            normalizeDraftedPlayerName(p.name) === normalizeDraftedPlayerName(entry.playerName) &&
            p.position.trim().toLowerCase() === entry.position.trim().toLowerCase(),
        ) ??
        null
      if (!pool || draftedNames.has(normalizeDraftedPlayerName(pool.name))) return
      handleAddToQueue(pool)
    },
    [players, draftedNames, handleAddToQueue],
  )

  const getDraftCopilotInsight = useCallback(
    (p: PlayerEntry): DraftCopilotInsight | null => {
      if (presentationVariant !== 'redraft_snake' || isDynasty) return null

      const keyOf = (name: string, pos: string) =>
        `${name.trim().toLowerCase()}|${pos.trim().toLowerCase()}`
      const pk = keyOf(p.name, p.position)
      const bullets: string[] = []

      const rec = recommendationResult?.recommendation
      const isTopRec = Boolean(rec && keyOf(rec.player.name, rec.player.position) === pk)

      if (isTopRec && rec) {
        bullets.push(rec.reason)
        const rr = recommendationResult
        if (rr?.scarcityInsight?.trim()) bullets.push(rr.scarcityInsight.trim())
        if (rr?.reachWarning?.trim()) bullets.push(`Reach note: ${rr.reachWarning.trim()}`)
        if (rr?.valueWarning?.trim()) bullets.push(`Value note: ${rr.valueWarning.trim()}`)
      }

      const altMatch = recommendationResult?.alternatives?.find(
        (a) => keyOf(a.player.name, a.player.position) === pk,
      )
      if (altMatch) bullets.push(altMatch.reason)

      const wr = warRoomData
      if (wr?.bestPick && keyOf(wr.bestPick.name, wr.bestPick.position) === pk) {
        bullets.push(...(wr.reasoning ?? []).slice(0, 2))
        if (wr.teamNeedSummary?.trim()) bullets.push(wr.teamNeedSummary.trim())
        if (wr.riskNote?.trim()) bullets.push(`Risk: ${wr.riskNote.trim()}`)
      }

      const filtered = bullets.filter(Boolean).slice(0, 8)
      if (filtered.length === 0) return null

      let stance: DraftCopilotInsight['stance'] | undefined
      if (wr?.bestPick && keyOf(wr.bestPick.name, wr.bestPick.position) === pk) {
        const risk = wr.risk
        if (risk === 'high') stance = 'upside'
        else if (risk === 'low') stance = 'safer'
        else stance = 'balanced'
      }

      let headline = 'Draft context'
      if (isTopRec) headline = 'Copilot recommendation'
      else if (altMatch) headline = 'Copilot alternative'
      else if (wr?.bestPick && keyOf(wr.bestPick.name, wr.bestPick.position) === pk) headline = 'AF Legacy focus'

      return { headline, bullets: filtered, stance }
    },
    [presentationVariant, isDynasty, recommendationResult, warRoomData],
  )

  const fetchWarRoom = useCallback(
    async (force?: boolean) => {
      if (!session || !currentPick || !session.teamCount || players.length === 0) return
      if (session.status !== 'in_progress') return
      if (session.draftType === 'auction' && !isMyTurnToNominateDraft) return

      const cacheKey = `${currentPick.overall}|${session.picks?.length ?? 0}|${draftedPlayerIds.size}|${currentUserRosterId ?? ''}`
      if (force) warRoomCacheRef.current.delete(cacheKey)
      if (!force && warRoomCacheRef.current.has(cacheKey)) {
        setWarRoomData(warRoomCacheRef.current.get(cacheKey)!)
        setWarRoomLoading(false)
        return
      }

      setWarRoomLoading(true)
      setWarRoomError(null)
      try {
        const myRoster =
          session.picks?.filter((p) => p.rosterId === currentUserRosterId).map((p) => ({
            position: p.position,
            team: p.team ?? null,
            byeWeek: p.byeWeek ?? null,
          })) ?? []
        const availablePool = filterPlayersAvailableForDraftAi(players, draftedNames, draftedPlayerIds)
        const available = availablePool.map((p) => ({
            name: p.name,
            position: p.position,
            team: p.team ?? null,
            /*
             * 🛑 MARKET ADP ONLY — never the AI board. Same rule, and same reason, as the
             * War Room payload above: `hasRealAdp` inspects this exact field, so substituting
             * `p.aiAdp` here made every market claim fire on an in-house number. The AI value
             * still reaches the engine through `aiAdpByKey` below, where it orders but does
             * not speak.
             */
            adp: p.adp ?? null,
            // Season points already scored (nflDraftSeasonLine.ts), used as replacement-value evidence.
            projectedPoints: p.nflDraftProjectionSplits?.projectedPoints ?? null,
          }))
        if (available.length === 0) {
          setWarRoomData(null)
          setWarRoomError(null)
          setWarRoomLoading(false)
          return
        }
        const recentPicks = (session.picks ?? []).slice(-14).map((p) => ({
          playerName: p.playerName,
          position: p.position,
          team: p.team ?? null,
          pickLabel: p.pickLabel,
        }))
        const totalPicks = session.rounds * session.teamCount
        const upcoming = getUpcomingPickOwners(
          currentPick.overall + 1,
          8,
          session.teamCount,
          session.draftType,
          session.thirdRoundReversal,
          session.slotOrder,
          totalPicks, session.reversalRound ?? null
        )
        const aiAdpByKey =
          draftUISettings?.aiAdpEnabled && leagueAiAdp?.entries?.length
            ? expandAiAdpKeysForLookup(leagueAiAdp.entries)
            : {}
        const res = await fetch('/api/ai/draft/recommend', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            leagueId,
            availablePlayers: available,
            userRoster: myRoster,
            recentPicks,
            nextTeams: upcoming.map((u) => u.displayName),
            round: currentPick.round,
            pick: currentPick.slot,
            pickInRound: currentPick.slot,
            totalTeams: session.teamCount,
            sport: effectiveDraftSport,
            draftType: session.draftType,
            isDynasty,
            isSuperflex: isSuperflexFormat,
            isSF: isSuperflexFormat,
            rosterSlots: effectiveRosterSlots,
            aiAdpByKey: Object.keys(aiAdpByKey).length ? aiAdpByKey : undefined,
            mode: 'needs',
            currentPick: {
              overall: currentPick.overall,
              round: currentPick.round,
              slot: currentPick.slot,
              rosterId: currentPick.rosterId,
            },
            // Commit U — forward Commit-S team-needs context so the AI
            // helper can prompt against rule-correct positional gaps
            // (driven by the league's actual starterSlots map, not a
            // hardcoded NFL skill heuristic). Pure additive — the
            // recommend route currently doesn't read this field, so
            // older AI helpers continue to function unchanged. Bye-
            // week clusters are surfaced for the same reason: helps the
            // AI avoid recommending another player on an already-stacked
            // bye week.
            teamNeeds: computeTeamNeeds({
              picks: myRoster.map((r) => ({ position: r.position })),
              starterSlots: rosterConfig?.starterSlots ?? null,
            }),
            byeWeekClusters: detectByeWeekClusters(
              myRoster.map((r) => ({ position: r.position, byeWeek: r.byeWeek })),
            ),
          }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok || !data.ok) {
          setWarRoomError(readPlanRefusal(res.status, data)?.message ?? (typeof data.error === 'string' ? data.error : 'War room unavailable'))
          setWarRoomData(null)
          return
        }
        const riskRaw = String(data.risk ?? '').toLowerCase()
        const risk: DraftWarRoomSnapshot['risk'] =
          riskRaw === 'low' || riskRaw === 'medium' || riskRaw === 'high' ? riskRaw : 'medium'
        const snap: DraftWarRoomSnapshot = {
          bestPick: data.bestPick,
          confidence: Number(data.confidence) || 0,
          reasoning: Array.isArray(data.reasoning) ? data.reasoning : [],
          strategyTip: String(data.strategyTip ?? ''),
          risk,
          riskNote: String(data.riskNote ?? ''),
          alternatives: Array.isArray(data.alternatives) ? data.alternatives : [],
          teamNeedSummary: typeof data.teamNeedSummary === 'string' ? data.teamNeedSummary : undefined,
          fallback: Boolean(data.fallback),
        }
        warRoomCacheRef.current.set(cacheKey, snap)
        setWarRoomData(snap)
      } catch (e) {
        setWarRoomError(e instanceof Error ? e.message : 'War room failed')
        setWarRoomData(null)
      } finally {
        setWarRoomLoading(false)
      }
    },
    [
      session,
      currentPick,
      players,
      draftedNames,
      draftedPlayerIds,
      draftUISettings?.aiAdpEnabled,
      leagueAiAdp,
      effectiveDraftSport,
      effectiveRosterSlots,
      isSuperflexFormat,
      isDynasty,
      currentUserRosterId,
      leagueId,
      isMyTurnToNominateDraft,
    ],
  )

  const scheduleWarRoomFetch = useCallback(
    (force?: boolean) => {
      if (warRoomDebounceRef.current) clearTimeout(warRoomDebounceRef.current)
      warRoomDebounceRef.current = setTimeout(() => {
        warRoomDebounceRef.current = null
        void fetchWarRoom(force)
      }, 420)
    },
    [fetchWarRoom],
  )

  useEffect(() => {
    if (!session?.teamCount || !currentPick || players.length === 0) return
    if (session.status !== 'in_progress') return
    scheduleWarRoomFetch(false)
    return () => {
      if (warRoomDebounceRef.current) clearTimeout(warRoomDebounceRef.current)
    }
  }, [
    currentPick?.overall,
    session?.picks?.length,
    session?.status,
    session?.draftType,
    session?.teamCount,
    players.length,
    currentUserRosterId,
    isMyTurnToNominateDraft,
    scheduleWarRoomFetch,
  ])

  const playerPoolNode = useMemo(
    () => (
      <SportAwareDraftRoom
        players={players}
        draftedNames={draftedNames}
        draftedPlayerIds={draftedPlayerIds}
        presentationVariant={presentationVariant === 'redraft_snake' ? 'redraft_snake' : 'default'}
        simpleRoom={simpleRoom}
        sport={effectiveDraftSport}
        canDraft={!draftRoomState.isAuction && canDraft}
        onAddToQueue={handleAddToQueue}
        onMakePick={handleMakePick}
        currentRoster={currentRoster}
        loading={poolLoading}
        loadingMessage={poolLoadingMessage}
        poolError={poolError}
        rookieFilterState={draftPool?.rookieFilterState}
        isDynasty={isDynasty}
        defaultRookiesOnly={defaultRookiesOnly}
        useAiAdp={draftUISettings?.aiAdpEnabled ?? false}
        aiAdpUnavailable={aiAdpUnavailable}
        aiAdpUnavailableMessage={leagueAiAdp?.message ?? null}
        aiAdpStaleWarning={aiAdpStaleWarning}
        aiAdpLowSampleWarning={aiAdpLowSampleWarning}
        canNominate={entersSales ? session?.status === 'in_progress' : draftRoomState.isAuction && draftRoomState.canNominate}
        onNominate={entersSales ? handleSellPlayer : draftRoomState.isAuction ? handleAuctionNominate : undefined}
        sellLabel={entersSales ? saleCopy.sell : undefined}
        auctionSides={auctionPoolSides}
        /*
         * ⚠ FALL BACK ON THE SESSION CONFIG'S PRESENCE, NOT ON ITS `enabled`.
         *
         * These read `session.devy?.enabled ? {...} : undefined`, which is the same
         * conflation fixed in getResolvedDraftPoolForLeague and the control center: a
         * config that exists but is switched OFF was reported as no config at all, so
         * the modal never rendered the section holding its enable toggle.
         *
         * This path matters on its own because a PRE-DRAFT room does not always fetch
         * the pool, so `draftPool` is null and the session is the only source. That is
         * exactly the state a commissioner is in when setting devy/C2C up.
         */
        taxiRounds={(session as DraftSessionSnapshot | null)?.taxiRounds}
        devyConfig={
          draftPool?.devyConfig ??
          ((session as DraftSessionSnapshot | null)?.devy
            ? {
                enabled: Boolean((session as DraftSessionSnapshot).devy?.enabled),
                devyRounds: (session as DraftSessionSnapshot).devy?.devyRounds ?? [],
              }
            : undefined)
        }
        c2cConfig={
          draftPool?.c2cConfig ??
          ((session as DraftSessionSnapshot | null)?.c2c
            ? {
                enabled: Boolean((session as DraftSessionSnapshot).c2c?.enabled),
                collegeRounds: (session as DraftSessionSnapshot).c2c?.collegeRounds ?? [],
              }
            : undefined)
        }
        combinedAnnualDraft={dynastyDraftKind === 'combined'}
        currentRound={currentPick?.round}
        formatType={formatType === 'IDP' || Boolean((draftPool as { isIdp?: boolean } | null)?.isIdp) ? 'IDP' : undefined}
        selectedPlayerTarget={helperSelectedPlayer}
        leagueId={leagueId}
        aiRowBadges={aiRowBadges}
        aiOverlaySignals={aiOverlaySignals}
        leftAtPick={leftAtPick}
        nextPickLine={nextPickLine}
        getDraftOutlook={getDraftOutlook}
        showAiOverlays={showAiOverlays}
        onShowAiOverlaysChange={setShowAiOverlays}
        getDraftCopilotInsight={presentationVariant === 'redraft_snake' ? getDraftCopilotInsight : undefined}
        getAssistantRoomContext={
          presentationVariant === 'redraft_snake' ? getAssistantRoomContext : undefined
        }
        isPlayerQueued={(p) =>
          queue.some(
            (q) =>
              normalizeDraftedPlayerName(q.playerName) === normalizeDraftedPlayerName(p.name) &&
              String(q.position).trim().toLowerCase() === String(p.position).trim().toLowerCase(),
          )
        }
      />
    ),
    [
      players,
      draftedNames,
      draftedPlayerIds,
      queue,
      leftAtPick,
      nextPickLine,
      getDraftOutlook,
      effectiveDraftSport,
      draftRoomState.isAuction,
      draftRoomState.canNominate,
      auctionPoolSides,
      canDraft,
      handleAddToQueue,
      handleMakePick,
      currentRoster,
      poolLoading,
      poolLoadingMessage,
      poolError,
      draftPool?.rookieFilterState,
      isDynasty,
      defaultRookiesOnly,
      draftUISettings?.aiAdpEnabled,
      aiAdpUnavailable,
      leagueAiAdp?.message,
      aiAdpStaleWarning,
      aiAdpLowSampleWarning,
      handleAuctionNominate,
      entersSales,
      handleSellPlayer,
      saleCopy,
      draftPool?.devyConfig,
      draftPool?.c2cConfig,
      dynastyDraftKind,
      session,
      draftRoomState.isAuction,
      formatType,
      helperSelectedPlayer,
      leagueId,
      aiRowBadges,
      aiOverlaySignals,
      showAiOverlays,
      presentationVariant,
      getDraftCopilotInsight,
      getAssistantRoomContext,
    ]
  )

  const draftHelperBadgeCount = useMemo(
    () =>
      calculateDraftHelperBadgeCount({
        recommendation: recommendationResult?.recommendation ?? null,
        warRoom: warRoomData ? { snapshot: warRoomData } : null,
        aiFeatureStatus: {
          chimmyReady: hasAiAccess && resolvedOrphanAiProviderAvailable,
          liveBrainReady: Boolean(liveBrainEnvelope),
          aiAdpEnabled: Boolean(draftUISettings?.aiAdpEnabled),
          queueReorderEnabled: Boolean(draftUISettings?.aiQueueReorderEnabled),
          draftExplanationEnabled: draftAiExplanationEnabled,
          orphanAiEnabled: Boolean(draftUISettings?.orphanTeamAiManagerEnabled),
          commissionerAiManagersCount: (commissionerAiDraft?.assignedAiTeams ?? []).filter((team) => team.active)
            .length,
        },
        sportsFeed: draftAssistantContext
          ? {
              available: Boolean(draftAssistantContext.sportsFeed?.available),
              headlines: draftAssistantContext.headlines,
              injuries: draftAssistantContext.injuries,
            }
          : null,
      }),
    [
      recommendationResult?.recommendation,
      warRoomData,
      hasAiAccess,
      resolvedOrphanAiProviderAvailable,
      liveBrainEnvelope,
      draftUISettings?.aiAdpEnabled,
      draftUISettings?.aiQueueReorderEnabled,
      draftAiExplanationEnabled,
      draftUISettings?.orphanTeamAiManagerEnabled,
      commissionerAiDraft?.assignedAiTeams,
      draftAssistantContext,
    ]
  )

  const hasDraftHelperData = useMemo(
    () =>
      hasDraftHelperContent({
        recommendation: recommendationResult?.recommendation ?? null,
        warRoom: warRoomData ? { snapshot: warRoomData } : null,
        aiFeatureStatus: {
          chimmyReady: hasAiAccess && resolvedOrphanAiProviderAvailable,
          liveBrainReady: Boolean(liveBrainEnvelope),
          aiAdpEnabled: Boolean(draftUISettings?.aiAdpEnabled),
          queueReorderEnabled: Boolean(draftUISettings?.aiQueueReorderEnabled),
          draftExplanationEnabled: draftAiExplanationEnabled,
          orphanAiEnabled: Boolean(draftUISettings?.orphanTeamAiManagerEnabled),
          commissionerAiManagersCount: (commissionerAiDraft?.assignedAiTeams ?? []).filter((team) => team.active)
            .length,
        },
        sportsFeed: draftAssistantContext
          ? {
              available: Boolean(draftAssistantContext.sportsFeed?.available),
              headlines: draftAssistantContext.headlines,
              injuries: draftAssistantContext.injuries,
            }
          : null,
      }),
    [
      recommendationResult?.recommendation,
      warRoomData,
      hasAiAccess,
      resolvedOrphanAiProviderAvailable,
      liveBrainEnvelope,
      draftUISettings?.aiAdpEnabled,
      draftUISettings?.aiQueueReorderEnabled,
      draftAiExplanationEnabled,
      draftUISettings?.orphanTeamAiManagerEnabled,
      commissionerAiDraft?.assignedAiTeams,
      draftAssistantContext,
    ]
  )

  const queueStackNode = useMemo(
    () => {
      const queuePlayerMetaById = players.reduce<Record<string, { headshotUrl?: string | null; teamLogoUrl?: string | null; adp?: number | null; rank?: number | null }>>((acc, player, idx) => {
        const pid = String(player.playerId ?? player.display?.playerId ?? player.id ?? '').trim()
        const meta = {
          headshotUrl: player.display?.assets?.headshotUrl ?? player.display?.assets?.headshotFallbackUrl ?? null,
          teamLogoUrl: player.display?.assets?.teamLogoUrl ?? player.display?.assets?.teamLogoFallbackUrl ?? null,
          adp: player.adp ?? null,
          rank: Number.isFinite(player.aiAdp ?? NaN) ? (player.aiAdp ?? null) : idx + 1,
        }
        if (pid) acc[pid] = meta
        // Also by name + position: a queue entry often carries another id (or none), and then the
        // queue showed initials where the pool had a photo (reported 2026-11-19).
        const nameKey = queueNameKey(player.name, player.position)
        if (nameKey && !acc[nameKey]) acc[nameKey] = meta
        return acc
      }, {})

      return <div className={`space-y-1.5 p-1 ${presentationVariant === 'redraft_snake' ? 'rounded-lg border border-white/[0.06] bg-[linear-gradient(180deg,rgba(13,20,40,0.95),rgba(8,14,28,0.95))] p-1.5' : ''}`}>
        <QueuePanel
          queue={queueFiltered}
          sport={effectiveDraftSport}
          playerMetaById={queuePlayerMetaById}
          canDraft={canDraft}
          onRemove={handleRemoveFromQueue}
          onClear={handleClearQueue}
          onReorder={handleReorderQueue}
          onDraftFromQueue={canDraft && queueFiltered.length > 0 ? handleDraftFromQueue : undefined}
          onAiReorder={handleAiReorderQueue}
          aiReorderLoading={aiReorderLoading}
          aiReorderEnabled={aiQueueReorderEnabled}
          onAiReorderEnabledChange={draftUISettings?.aiQueueReorderEnabled ? setAiQueueReorderEnabled : undefined}
          autoPickFromQueue={autoPickFromQueue}
          onAutoPickFromQueueChange={setAutoPickFromQueue}
          awayMode={awayMode}
          onAwayModeChange={setAwayMode}
          autoPickEnabled={autoPickEnabled}
          autopickSlot={
            session?.viewerAutopick && leagueId ? (
              <AutopickMeToggle
                viewerAutopick={session.viewerAutopick}
                leagueId={leagueId}
                onUpdate={handleAutopickMeUpdate}
              />
            ) : undefined
          }
          nextQueuedAvailable={nextQueuedAvailable}
          aiReorderExplanation={aiReorderExplanation}
          aiReorderExecutionMode={aiReorderExecutionMode}
          analyticsLeagueId={leagueId}
          aiOverlaySignals={aiOverlaySignals}
          showAiOverlays={showAiOverlays}
          presentationVariant={presentationVariant === 'redraft_snake' ? 'redraft_snake' : 'default'}
          leftAtPick={leftAtPick}
          mirroredFromSleeper={Boolean(session?.sleeperDraftId)}
          autoDraft={isAutoDraft}
        />
      </div>
    },
    [
      players,
      effectiveDraftSport,
      leftAtPick,
      isAutoDraft,
      session?.sleeperDraftId,
      presentationVariant,
      draftIntelLoading,
      session?.status,
      draftIntel?.headline,
      ribbonPicksUntilUser,
      draftIntel?.status,
      draftIntelQueue,
      handleAddIntelQueueSuggestion,
      canDraft,
      isCurrentUserOnClock,
      handleDraftIntelPick,
      queueFiltered,
      draftHelperBadgeCount,
      handleRemoveFromQueue,
      handleClearQueue,
      handleReorderQueue,
      handleDraftFromQueue,
      handleAiReorderQueue,
      aiReorderLoading,
      aiQueueReorderEnabled,
      draftUISettings?.aiQueueReorderEnabled,
      autoPickFromQueue,
      awayMode,
      autoPickEnabled,
      nextQueuedAvailable,
      aiReorderExplanation,
      aiReorderExecutionMode,
      aiOverlaySignals,
      showAiOverlays,
      floatingHelperState,
      hasDraftHelperData,
      leagueId,
    ]
  )

  const chatPanelNode = useMemo(
    () => (
      <DraftChatDock
        collapsible={false}
        messages={chatMessagesWithAi}
        sport={effectiveDraftSport}
        onSend={handleSendChat}
        sending={chatSending}
        leagueChatSync={chatSyncActive}
        isCommissioner={isCommissioner}
        onBroadcast={isCommissioner ? handleBroadcastOpen : undefined}
        onAiSuggestionClick={openChimmy}
        onReconnect={handleChatReconnect}
        onRefreshChat={fetchChat}
        currentUserId={viewerAppUserId}
        presentationVariant={presentationVariant === 'redraft_snake' ? 'redraft_snake' : 'default'}
        sendError={chatSendError}
        onDismissSendError={() => setChatSendError(null)}
        leagueId={leagueId}
        leagueName={leagueName}
        unreadCount={chatMessagesWithAi.filter((m) => m.unread).length}
      />
    ),
    [
      chatMessagesWithAi,
      effectiveDraftSport,
      handleSendChat,
      chatSending,
      chatSendError,
      chatSyncActive,
      isCommissioner,
      handleBroadcastOpen,
      setMobileTab,
      handleChatReconnect,
      fetchChat,
      viewerAppUserId,
      presentationVariant,
      leagueId,
      leagueName,
    ]
  )

  const lastPrunedQueueRef = useRef<string>('')
  /*
   * 🛑 A manager's auto-draft stays on until THAT MANAGER turns it off.
   *
   * An effect here used to clear `autoPickFromQueue` and `awayMode` whenever the league's
   * `autoPickEnabled` read false — and it reads false whenever `draftUISettings` is null, which
   * is every failed settings refetch (the catch below nulls it, and settings refetch on pick
   * events). So auto-draft switched itself off a pick or two after being set, and the off state
   * was then saved to localStorage. Firing is still gated on the league setting below; the
   * manager's choice is never rewritten by it.
   */

  useEffect(() => {
    if (draftUISettings?.aiQueueReorderEnabled !== false) return
    if (!aiQueueReorderEnabled) return
    setAiQueueReorderEnabled(false)
  }, [draftUISettings?.aiQueueReorderEnabled, aiQueueReorderEnabled])

  useEffect(() => {
    if (!session?.picks?.length || queue.length === 0) return
    const drafted = new Set(session.picks.map((p) => normalizeDraftedPlayerName(p.playerName)))
    const filtered = queue.filter((e) => !drafted.has(normalizeDraftedPlayerName(e.playerName)))
    if (filtered.length >= queue.length) return
    const key = filtered.map((e) => e.playerName).join(',')
    if (lastPrunedQueueRef.current === key) return
    lastPrunedQueueRef.current = key
    setQueue(filtered)
    handleQueueSave(filtered)
  }, [session?.picks?.length, queue, handleQueueSave])

  const autoPickFiredRef = useRef<string>('')
  useEffect(() => {
    if (!canDraft || !isCurrentUserOnClock || pickSubmitting) return
    if (!autoPickEnabled) return
    if (!autoPickFromQueue && !awayMode) return
    if ((session?.timer?.status ?? 'none') !== 'expired') return
    const key = `${currentPick?.overall ?? 0}-expired`
    if (autoPickFiredRef.current === key) return
    autoPickFiredRef.current = key
    const t = setTimeout(() => {
      handleAutopickExpired()
    }, 600)
    return () => clearTimeout(t)
  }, [canDraft, isCurrentUserOnClock, pickSubmitting, autoPickEnabled, autoPickFromQueue, awayMode, currentPick?.overall, handleAutopickExpired, session?.timer?.status])
  const tradedPickColorMode = draftUISettings?.tradedPickColorModeEnabled ?? false
  const showNewOwnerInRed = draftUISettings?.tradedPickOwnerNameRedEnabled ?? false
  const teamMetaByRoster = useMemo<Record<string, DraftTeamStripTeamMeta>>(() => {
    const map: Record<string, DraftTeamStripTeamMeta> = {}
    for (const entry of slotOrder) {
      const team = resolveManagerChromeTeam(entry, leagueTeams)
      map[entry.rosterId] = {
        rosterId: entry.rosterId,
        teamName: team?.teamName ?? null,
        ownerName: team?.ownerName ?? entry.displayName ?? null,
        avatarUrl: team?.avatarUrl ?? null,
        isOrphan: Array.isArray(orphanRosterIds) && orphanRosterIds.includes(entry.rosterId),
        aiArchetypeLabel: aiArchetypeByRoster[entry.rosterId] ?? null,
      }
    }
    return map
  }, [slotOrder, leagueTeams, orphanRosterIds, aiArchetypeByRoster])

  if (loading && !session) {
    return (
      <div
        className={`flex min-h-[50vh] flex-col items-center justify-center px-4 ${presentationVariant === 'redraft_snake' ? 'bg-[linear-gradient(180deg,rgba(8,18,36,0.35),transparent)]' : ''}`}
        data-testid="draft-room-loading-state"
        aria-busy="true"
        aria-live="polite"
      >
        <div
          className={`mb-4 h-12 w-12 animate-pulse rounded-2xl border ${presentationVariant === 'redraft_snake' ? 'border-cyan-400/25 bg-cyan-500/10' : 'border-white/15 bg-white/5'}`}
          aria-hidden
        />
        <p className="text-center text-white/75">Loading draft room…</p>
        <p className="mt-1 max-w-sm text-center text-xs text-white/45">
          Hang tight while we sync your league session and player pool.
        </p>
      </div>
    )
  }

  if (!session) {
    if (draftSessionAccess === "forbidden") {
      return (
        <div className="container mx-auto max-w-md px-4 py-12 text-center" data-testid="draft-room-access-denied">
          <p className="text-white/80">You don&apos;t have access to this draft room.</p>
          <p className="mt-2 text-sm text-white/50">
            Only league members and commissioners can open the live draft. Ask the commissioner for an invite or join the league first.
          </p>
          <Link href={`/league/${leagueId}?view=draft`} className="mt-4 inline-block text-cyan-400 hover:underline">
            Back to league
          </Link>
          <Link href="/core" className="mt-2 block text-sm text-white/40 hover:text-white/60">
            Dashboard
          </Link>
        </div>
      )
    }
    if (draftSessionAccess === "unauthorized") {
      return (
        <div className="container mx-auto max-w-md px-4 py-12 text-center" data-testid="draft-room-session-expired">
          <p className="text-white/80">Sign in to load this draft.</p>
          <p className="mt-2 text-sm text-white/50">Your session may have expired.</p>
          <Link
            href={
              typeof window !== "undefined"
                ? `/login?callbackUrl=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`
                : "/login"
            }
            className="mt-4 inline-block text-cyan-400 hover:underline"
          >
            Sign in
          </Link>
        </div>
      )
    }
    return (
      <div className="container mx-auto max-w-md px-4 py-12 text-center" data-testid="draft-room-empty-state">
        <p className="text-white/80">No draft session for this league.</p>
        <p className="mt-2 text-sm text-white/50">
          Commissioner can create and start a draft from league settings or the draft tab.
        </p>
        <Link href={`/league/${leagueId}?view=draft`} className="mt-4 inline-block text-cyan-400 hover:underline">
          Back to league
        </Link>
      </div>
    )
  }

  const auctionSnapshot = (session as any).auction
  // The board's column headers read the same budget / max-bid maths as the bid box.
  const auctionBoardTeamLines =
    draftRoomState.isAuction && auctionSnapshot
      ? buildAuctionTeamLines({ auction: auctionSnapshot, rosterSize: session.rounds ?? null, picks: session.picks ?? null })
      : null
  const isDraftCompleted = draftRoomState.isDraftCompleted
  // One props object for the auction stage, its Teams tab and the phone bid dock, so the three can
  // never disagree about budgets, max bid or whether the viewer may bid.
  const auctionPanelProps: AuctionSpotlightPanelProps | null =
    draftRoomState.isAuction && auctionSnapshot
      ? {
          auction: auctionSnapshot,
          simple: simpleRoom,
          currentUserRosterId: currentUserRosterId ?? null,
          isCommissioner,
          onNominate: (player) => handleAuctionNominate({ name: player.playerName, position: player.position, team: player.team ?? null } as PlayerEntry),
          onBid: handleAuctionBid,
          onResolve: handleAuctionResolve,
          contract: contractTerms && contractYears != null ? { terms: contractTerms, years: contractYears, onYears: setChosenYears } : null,
          timerRemainingSeconds: draftRoomState.timerMode === 'blocked' ? null : (session.timer?.remainingSeconds ?? null),
          timerStatus: draftRoomState.timerMode === 'blocked' ? 'none' : (session.timer?.status ?? 'none'),
          nominateLoading: auctionNominateLoading,
          bidLoading: auctionBidLoading,
          resolveLoading: auctionResolveLoading,
          rosterGateBlocksAuctionActions: draftRoomState.rosterConfigurationIncomplete,
          rosterSize: session.rounds ?? null,
          picks: session.picks ?? null,
          leagueId,
          queue: queue.map((q) => {
            const inPool = seatSides ? poolEntryFor(q, players) : undefined
            return { playerName: q.playerName, position: q.position, team: q.team ?? null, ...(inPool ? { side: poolPlayerSide(inPool) } : {}) }
          }),
          nominationMedia: auctionNominationMedia(auctionSnapshot?.state?.currentNomination ?? null, players),
          sport: typeof effectiveDraftSport === 'string' ? effectiveDraftSport : String(sport),
        }
      : null
  const postDraftViewNode = isDraftCompleted ? (
    <PostDraftView
      leagueId={leagueId}
      leagueName={leagueName}
      sport={effectiveDraftSport}
      session={session}
      currentUserRosterId={currentUserRosterId ?? null}
      slotOrder={slotOrder}
    />
  ) : null
  /** Prevent blank board loop when corrupted API rows have rounds/teamCount = 0 */
  const safeBoardRounds = Math.max(1, session.rounds ?? 1)
  const safeBoardTeamCount = Math.max(1, session.teamCount ?? 1)
  const totalBoardPicksPlanned = safeBoardRounds * safeBoardTeamCount
  const boardHasOpenPicks = (session.picks?.length ?? 0) < totalBoardPicksPlanned
  /** Sleeper owns this draft — we only mirror picks. The mirror never writes timerEndAt, so a blank clock is correct, not broken. */
  const isMirroredFromSleeper = Boolean((session as DraftSessionSnapshot).sleeperDraftId)
  /** Sleeper's sync rewrites the board, so a commissioner edit here would be undone — and the server refuses it. */
  const commissionerCanEditBoard = isCommissioner && !isMirroredFromSleeper
  /** DB row occasionally missing timerEndAt — TopBar shows "—"; nudge user to resync rather than implying a dead room. */
  const showPickClockAnchorWarning =
    !isMirroredFromSleeper &&
    // An offline draft has no pick clock to resync.
    draftUISettings?.executionMode !== 'offline' &&
    session.status === 'in_progress' &&
    boardHasOpenPicks &&
    session.timer?.status === 'none' &&
    !(session.timer?.timerEndAt || session.timerEndAt)

  const myDraftedPicks = viewerDraftedPicks
  const myDevyAssetCount = myDraftedPicks.filter((p) => {
    const source = String((p as { source?: string | null }).source ?? '').toLowerCase()
    if (p.assetType === 'c2c_college' || source === 'devy' || source === 'college') return true
    if ((session as DraftSessionSnapshot).devy?.enabled && pickIsCollege(p, (session as DraftSessionSnapshot).devy?.devyRounds ?? [], session.draftType)) return true
    if ((session as DraftSessionSnapshot).c2c?.enabled && pickIsCollege(p, (session as DraftSessionSnapshot).c2c?.collegeRounds ?? [], session.draftType)) return true
    return false
  }).length
  const myPromotedAssetCount = myDraftedPicks.filter((p) => {
    const source = String((p as { source?: string | null }).source ?? '').toLowerCase()
    return source === 'promoted_devy'
  }).length
  const devySlotTotal = (session as DraftSessionSnapshot).devy?.enabled
    ? ((session as DraftSessionSnapshot).devy?.devyRounds?.length ?? 0)
    : 0
  const sportAccent = {
    NFL: '34, 211, 238',
    NHL: '129, 140, 248',
    NBA: '251, 146, 60',
    MLB: '52, 211, 153',
    NCAAB: '244, 114, 182',
    NCAAF: '167, 139, 250',
    SOCCER: '56, 189, 248',
  }[(effectiveDraftSport || 'NFL').toUpperCase()] ?? '34, 211, 238'
  const draftBoardSurfaceStyle =
    presentationVariant === 'redraft_snake'
      ? ({
          backgroundImage: [
            `radial-gradient(ellipse 80% 60% at 80% 20%, rgba(${sportAccent},0.22), transparent 55%)`,
            `radial-gradient(ellipse 50% 40% at 10% 90%, rgba(167,139,250,0.08), transparent 50%)`,
            `linear-gradient(175deg, rgba(4,9,21,0.55) 0%, rgba(6,15,28,0.92) 100%)`,
          ].join(', '),
          backgroundSize: 'cover',
          backgroundPosition: 'center',
          backgroundRepeat: 'no-repeat',
        } as const)
      : ({
          backgroundImage: `linear-gradient(180deg, rgba(${sportAccent},0.1), rgba(4,9,21,0.75)), url('/brand/allfantasy-wordmark-transparent.png')`,
          backgroundSize: 'cover, min(60%, 340px)',
          backgroundPosition: 'center, right 16px bottom 16px',
          backgroundRepeat: 'no-repeat, no-repeat',
        } as const)
  const boardOrderSourceLabel =
    (session as { draftOrderMode?: string; lotteryLastRunAt?: string } | null)?.draftOrderMode === 'weighted_lottery' &&
    (session as { lotteryLastRunAt?: string } | null)?.lotteryLastRunAt
      ? 'Weighted Lottery Order'
      : undefined
  const openMobilePlayerSearch = () => {
    setMobileTab('players')
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        window.dispatchEvent(new Event('af:draft-player-search-focus'))
      }, 40)
    }
  }

  // Product decision (Phase 3 Slice 4): mobile draft clock/header stays visible
  // across Board, Players, Queue, Roster, and Chat tabs at all times.
  // Except while the "You're up · 2.04" alert is showing (polish pass, 2026-12-02): then the bar held only the pick
  // number the alert already says. Dismiss the alert and the bar comes back, so the pick is always on screen.
  const youreUpAlertShown =
    isCurrentUserOnClock &&
    !isAutoDraft &&
    !draftRoomState.isAuction &&
    session?.status === 'in_progress' &&
    currentPick?.overall != null &&
    youreUpDismissedOverall !== currentPick.overall
  // An auction held in person: nobody is on the clock and nobody bids here. The middle of the top bar counts the sales,
  // and Undo sits beside the last one.
  const inPerson: {
    topBar?: Partial<ComponentProps<typeof DraftTopBar>>
    board?: Partial<ComponentProps<typeof DraftBoard>>
    shell?: Partial<ComponentProps<typeof DraftRoomShell>>
  } = offlineAuction
    ? {
        topBar: {
          currentManagerOnClock: null, pickLabel: null, timerSeconds: null, onResetTimer: undefined, onUndoPick: undefined,
          idleClockLabel:
            session.status === 'paused' ? saleCopy.pausedShort
              : session.status === 'in_progress' && currentPick ? saleCopy.saleNumber(currentPick.overall) : null,
        },
        board: { auctionOnClockRosterId: null },
        shell: { mobileBidDock: undefined },
      }
    : {}
  // An offline auction's sale number is in the header, and there is nothing else for this bar to say.
  const showMobileStickyBar = !youreUpAlertShown && !offlineAuction && !(session?.status === 'pre_draft' && !currentPick && !draftRoomState.isAuction)

  const mobileStickyBar =
    showMobileStickyBar ? (
      <div className="af-core af-dr af-dr-clockbar" role="region" aria-label={draftRoomCopy.clockBarAria} data-testid="draft-mobile-sticky-bar">
        <div className="af-dr-clockbar-top">
          <span className="af-dr-clockbar-pick" data-testid="draft-mobile-current-pick">
            {/* An auction has no pick numbers; the simple auction room says "Draft room" here instead. */}
            {currentPick != null && !(simpleRoom && draftRoomState.isAuction) ? currentPick.pickLabel : draftRoomCopy.clockBarDraftRoom}
            {currentPick?.overall != null && !(simpleRoom && draftRoomState.isAuction) ? <small>#{currentPick.overall}</small> : null}
          </span>
          {/* Who is on the clock and the live timer are in the header, which never scrolls
              away on phones; this bar only adds what the header leaves out. So no "You are on the
              clock" here (2026-11-25, the simplify pass): the header's "You · On the clock" chip, the
              board's own tile and the You're-up card already said it three times. An auto draft (no
              pick clock, nothing for a manager to do) still gets the picks-until line, as before. */}
          {(!isCurrentUserOnClock || isAutoDraft) && (presentationVariant === 'redraft_snake' || isAutoDraft) && ribbonPicksUntilUser != null && ribbonPicksUntilUser > 0 ? (
            <span className="af-dr-clockbar-status" data-testid="draft-mobile-picks-until-you">
              ~{draftRoomCopy.clockBarPicksUntil(ribbonPicksUntilUser)}
            </span>
          ) : null}
        </div>
        {/* Room v2 (2026-11): the Search / Queue / Roster / Chat / AI helper chips are gone. The tray's
            tab bar right under the board already opens every one of them (and Ask Chimmy is in the
            header), so the row only cost the board a row of tiles. */}
      </div>
    ) : null

  const OFFENSE_POS = new Set(['QB', 'RB', 'WR', 'TE', 'K'])
  const IDP_POS = new Set(['DE', 'DT', 'LB', 'CB', 'S', 'SS', 'FS'])
  const idpNeeds = formatType === 'IDP' && idpRosterSummary && (() => {
    const slots = idpRosterSummary.starterSlots
    let offenseNeed = 0
    let idpNeed = 0
    for (const [name, count] of Object.entries(slots)) {
      if (name === 'FLEX' || OFFENSE_POS.has(name)) offenseNeed += count
      else if (name === 'DL' || name === 'DB' || name === 'IDP_FLEX' || IDP_POS.has(name)) idpNeed += count
    }
    const benchNeed = idpRosterSummary.benchSlots ?? 0
    const myOffense = myDraftedPicks.filter((p) => OFFENSE_POS.has(p.position ?? '') || p.position === 'FLEX').length
    const myIdp = myDraftedPicks.filter((p) => IDP_POS.has(p.position ?? '')).length
    const myBench = Math.max(0, myDraftedPicks.length - myOffense - myIdp)
    return { offenseNeed, idpNeed, benchNeed, myOffense, myIdp, myBench }
  })()

  /*
   * Phone "My team" (2026-11-19): the same view as the desktop dock — plain slot names, bye week and
   * draft pick per player — for ordinary leagues. Devy, C2C and IDP leagues keep the detailed panel
   * below, which carries their college/pro markers and slot summaries.
   */
  const usePlainMyTeam =
    formatType !== 'IDP' && devySlotTotal === 0 && !(session as DraftSessionSnapshot).c2c?.enabled
  const rosterPanel = usePlainMyTeam ? (
    <div className="flex h-full min-h-[60dvh] flex-col">
      <ResultsRosterPanel
        teams={resultsRosterTeams}
        picks={resultsRosterPicks}
        currentUserRosterId={currentUserRosterId ?? null}
        starterSlots={rosterConfig?.starterSlots ?? null}
        benchSlots={rosterConfig?.benchSlots ?? null}
        taxiSlots={isDynasty ? rosterConfig?.taxiSlots : undefined}
        collapseReserves={focusedDynastyRoom}
        idpEnabled={Boolean(idpRosterSummary)}
        sport={effectiveDraftSport}
        weekGames={rosterWeekGames}
      />
    </div>
  ) : (
    <div className="space-y-2 p-2">
      <div className="md:hidden">
        <DraftTeamPanel {...draftTeamPanelProps} redraftStarterHints={redraftStarterHints} />
      </div>
      <h3 className="text-xs font-semibold uppercase tracking-wider text-white/50">My roster</h3>
      {draftTeamPanelProps.showRosterStrip ? (
        <DraftRosterStrip
          picks={myDraftedPicks.map((p) => ({
            playerName: p.playerName,
            position: p.position,
            overall: p.overall,
            isDevy: pickIsCollege(
              p,
              [
                ...((session as DraftSessionSnapshot).c2c?.enabled ? [] : (session as DraftSessionSnapshot).devy?.devyRounds ?? []),
                ...((session as DraftSessionSnapshot).c2c?.collegeRounds ?? []),
              ],
              session.draftType,
            ),
            isTaxi: session.taxiRounds?.includes(p.round) ?? false,
          }))}
          starterSlots={draftTeamPanelProps.starterSlots ?? null}
          benchSlots={draftTeamPanelProps.benchSlots ?? null}
          taxiSlots={draftTeamPanelProps.taxiSlots ?? null}
          devySlots={draftTeamPanelProps.devySlots ?? null}
          isDynasty={isDynasty}
          teamLabel={slotOrder.find((s) => s.rosterId === currentUserRosterId)?.displayName ?? null}
          sport={effectiveDraftSport}
        />
      ) : null}
      {formatType === 'IDP' && (
        <IdpDraftExplainerCard
          scoringPreset={idpScoringPreset}
          positionMode={idpPositionMode}
          className="mb-2"
        />
      )}
      {formatType === 'IDP' && idpNeeds && (
        <div className="rounded-lg border border-cyan-500/20 bg-cyan-950/20 px-2 py-1.5 text-xs text-cyan-200">
          <div className="font-medium text-cyan-100 mb-1">Starters remaining</div>
          <div>Offense: {idpNeeds.myOffense} / {idpNeeds.offenseNeed}</div>
          <div>IDP: {idpNeeds.myIdp} / {idpNeeds.idpNeed}</div>
          <div>Bench: {idpNeeds.myBench} / {idpNeeds.benchNeed}</div>
        </div>
      )}
      {devySlotTotal > 0 && (
        <div className="rounded-lg border border-violet-400/25 bg-violet-500/10 px-2 py-1.5 text-xs text-violet-100" data-testid="draft-devy-slot-summary">
          <div className="font-medium mb-1">Devy slots</div>
          <div>Filled: {myDevyAssetCount} / {devySlotTotal}</div>
          <div>Promoted markers: {myPromotedAssetCount}</div>
        </div>
      )}
      {myDraftedPicks.length > 0 ? (
        <ul className="space-y-1.5">
          {myDraftedPicks.map((p) => {
            const source = String((p as { source?: string | null }).source ?? '').toLowerCase()
            const c2cCollegeRounds = (session as DraftSessionSnapshot).c2c?.collegeRounds ?? []
            const combined = dynastyDraftKind === 'combined'
            const c2c = Boolean((session as DraftSessionSnapshot).c2c?.enabled)
            const isCollegeAsset = combined ? p.assetType === 'c2c_college' : c2c && (source === 'college' || pickIsCollege(p, c2cCollegeRounds, session.draftType))
            const isProAsset = (combined || c2c) && !isCollegeAsset
            return (
              <li
                key={p.id}
                className="flex items-center justify-between rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm"
              >
                <span className="font-medium text-white/90 truncate">
                  {p.playerName}
                  {isCollegeAsset && (
                    <span className="ml-1 rounded bg-violet-500/20 px-1 py-0.5 text-[11px] font-medium text-violet-100">College</span>
                  )}
                  {isProAsset && (
                    <span className="ml-1 rounded bg-cyan-500/20 px-1 py-0.5 text-[11px] font-medium text-cyan-100">Pro</span>
                  )}
                </span>
                <span className="text-white/50 shrink-0 ml-2">{p.position}</span>
                <span className="text-[11px] text-white/40">#{p.overall}</span>
              </li>
            )
          })}
        </ul>
      ) : draftTeamPanelProps.showRosterStrip ? (
        <p className="text-[11px] text-white/40">Starter and bench slots above fill as you draft.</p>
      ) : (
        <p className="text-white/50 text-sm">No picks yet.</p>
      )}
    </div>
  )

  const hasKeeperConfig =
    (session as DraftSessionSnapshot).keeper?.config != null &&
    ((session as DraftSessionSnapshot).keeper?.config?.maxKeepers ?? 0) > 0
  // Keepers only where the league uses them — or before the draft, when a commissioner may set them
  // up. It was offered to every commissioner, which put a "More" tab in every phone draft room.
  const showKeeperPanel = hasKeeperConfig || (isCommissioner && session?.status === 'pre_draft')
  const requestedOrphanDrafterMode =
    draftUISettings?.orphanDrafterMode
    ?? (session as { orphanDrafterMode?: 'cpu' | 'ai' }).orphanDrafterMode
    ?? 'cpu'
  const sessionRequestedOrphanMode =
    (session as { orphanDrafterMode?: 'cpu' | 'ai' }).orphanDrafterMode ?? requestedOrphanDrafterMode
  const effectiveOrphanDrafterMode =
    sessionRequestedOrphanMode === requestedOrphanDrafterMode
      ? (
        (session as { orphanDrafterEffectiveMode?: 'cpu' | 'ai' }).orphanDrafterEffectiveMode
        ?? (requestedOrphanDrafterMode === 'ai' && !resolvedOrphanAiProviderAvailable ? 'cpu' : requestedOrphanDrafterMode)
      )
      : (requestedOrphanDrafterMode === 'ai' && !resolvedOrphanAiProviderAvailable ? 'cpu' : requestedOrphanDrafterMode)
  const orphanDrafterFallbackActive =
    requestedOrphanDrafterMode === 'ai' && effectiveOrphanDrafterMode === 'cpu'
  /*
   * The draft assistant: the room's recommendation (from /api/draft/recommend), its reasoning, and
   * Chimmy chat pre-filled with this draft's context. DraftHelperPanel was built for exactly this
   * and imported here, but never rendered — so the phone's AI tab was hidden and every "Ask Chimmy"
   * button opened nothing.
   */
  /*
   * Decision OS sits on top of the assistant: the `manager.draft.pick` decision — the same engine's
   * top choice, checked against the live pick rules — refetched as the board moves.
   */
  /**
   * Chimmy's read on the draft, in ONE place (2026-11-19). These pieces were spread over the
   * Intel tab, a "Draft intelligence" fold inside Queue, the Chimmy tab and the AF Legacy tab.
   */
  const draftIntelSuggestionsNode = (
    <div className="space-y-1.5" data-testid="draft-chimmy-suggestions">

        {hasDraftHelperData ? (
          <button
            type="button"
            onClick={() => floatingHelperState.setVisible(true)}
            data-testid="draft-helper-docked-trigger"
            className="flex w-full items-center justify-between rounded-lg border border-white/[0.06] bg-[#151b2e] px-2.5 py-1.5 text-left text-xs text-white hover:bg-[#1d2236]"
          >
            <span>
              <span className="block text-[11px] font-semibold uppercase tracking-[0.12em] text-[#8b91a7]">Draft intelligence</span>
              <span className="block text-[11px] text-white/72">Open Copilot, AF Legacy, and Chimmy context</span>
            </span>
            {draftHelperBadgeCount > 0 ? (
              <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-[#14172a]">
                {draftHelperBadgeCount}
              </span>
            ) : null}
          </button>
        ) : null}
        <DraftIntelQueuePanel
          loading={draftIntelLoading}
          headline={draftIntel?.headline ?? null}
          picksUntilUser={ribbonPicksUntilUser}
          onClock={session?.status === 'in_progress' && (draftIntel?.status === 'on_clock' || isCurrentUserOnClock)}
          queue={draftIntelQueue}
          leftAtLabel={leftAtPick?.label ?? null}
          canDraft={Boolean(canDraft && (draftIntel?.status === 'on_clock' || isCurrentUserOnClock))}
          onDraftTopChoice={
            canDraft && (draftIntel?.status === 'on_clock' || isCurrentUserOnClock) ? handleDraftIntelPick : undefined
          }
          presentationVariant={presentationVariant === 'redraft_snake' ? 'redraft_snake' : 'default'}
          onAddIntelSuggestion={presentationVariant === 'redraft_snake' ? handleAddIntelQueueSuggestion : undefined}
          sport={typeof effectiveDraftSport === 'string' ? effectiveDraftSport : String(sport)}
        />
    </div>
  )
  const helperPanelNode = (
    <>
    <DraftDecisionOsCard
      leagueId={leagueId}
      refreshKey={`${currentPick?.overall ?? 'none'}:${session.status}:${session.picks?.length ?? 0}`}
    />
    <DraftHelperPanel
      loading={recommendationLoading}
      error={recommendationError}
      recommendation={recommendationResult?.recommendation ?? null}
      alternatives={recommendationResult?.alternatives ?? []}
      reachWarning={recommendationResult?.reachWarning ?? null}
      valueWarning={recommendationResult?.valueWarning ?? null}
      scarcityInsight={recommendationResult?.scarcityInsight ?? null}
      stackInsight={recommendationResult?.stackInsight ?? null}
      correlationInsight={recommendationResult?.correlationInsight ?? null}
      formatInsight={recommendationResult?.formatInsight ?? null}
      byeNote={recommendationResult?.byeNote ?? null}
      bestBallNotes={recommendationResult?.bestBallNotes ?? null}
      explanation={recommendationResult?.explanation ?? ''}
      evidence={recommendationResult?.evidence ?? []}
      caveats={recommendationResult?.caveats ?? []}
      uncertainty={recommendationResult?.uncertainty ?? null}
      executionMode={recommendationResult?.execution?.mode ?? null}
      sport={effectiveDraftSport}
      round={currentPick?.round ?? 1}
      pick={currentPick?.slot ?? 1}
      leagueId={leagueId}
      leagueName={leagueName}
      rosterSlots={effectiveRosterSlots}
      queueLength={queueFiltered.length}
      onRefresh={fetchRecommendation}
      liveBrain={liveBrainEnvelope}
      draftSessionId={session.id}
      chimmyInitialPrompt={chimmyDraftPrompt}
      chimmyToolSummary={chimmyToolSummary}
      aiFeatureStatus={{
        chimmyReady: hasAiAccess && resolvedOrphanAiProviderAvailable,
        liveBrainReady: Boolean(liveBrainEnvelope),
        aiAdpEnabled: Boolean(draftUISettings?.aiAdpEnabled),
        queueReorderEnabled: Boolean(draftUISettings?.aiQueueReorderEnabled),
        draftExplanationEnabled: draftAiExplanationEnabled,
        orphanAiEnabled: Boolean(draftUISettings?.orphanTeamAiManagerEnabled),
        commissionerAiManagersCount: (commissionerAiDraft?.assignedAiTeams ?? []).filter((team) => team.active)
          .length,
      }}
      presentationVariant={presentationVariant}
      userOnTheClock={isCurrentUserOnClock}
    />
    </>
  )
  /*
   * The simple room's Chimmy tab (Sleeper pass 5, owner-approved 2026-11-28): one card, Chimmy's pick for your next
   * turn with its reason and a Draft button, then Ask Chimmy and the overlays switch (moved out of the player
   * Filters). Everything else Chimmy offers (intel queue, Decision OS, Draft Helper and its plan cards, Board read)
   * is still here, folded under "More from Chimmy".
   */
  const simpleChimmyTabNode = (
    <div className="space-y-2" data-testid="draft-chimmy-simple">
      {session.draftType !== 'auction' ? intelPanelNode : focusedDynastyRoom ? helperPanelNode : null}
      {simpleRoom ? (
        <div className="flex flex-wrap items-center gap-2 px-1">
          <button
            type="button"
            onClick={() =>
              window.dispatchEvent(new CustomEvent(COMMS_OPEN_EVENT, { detail: { tab: 'chimmy', leagueId, prefill: chimmyDraftPrompt ?? undefined } }))
            }
            className="inline-flex min-h-[40px] items-center rounded-xl border border-cyan-400/35 bg-cyan-500/10 px-3 text-[13px] font-semibold text-cyan-100"
            data-testid="draft-chimmy-ask"
          >
            Ask Chimmy
          </button>
          <label className="ml-auto inline-flex min-h-[40px] items-center gap-2 text-[12px] text-white/70">
            <input
              type="checkbox"
              checked={showAiOverlays}
              onChange={(e) => setShowAiOverlays(e.target.checked)}
              className="h-4 w-4 rounded border-white/20"
              data-testid="draft-chimmy-overlays-toggle"
            />
            Chimmy tips on players
          </label>
        </div>
      ) : null}
      <details className="rounded-xl border border-white/10 bg-[#0a1425]" data-testid="draft-chimmy-more">
        <summary className="cursor-pointer px-3 py-2.5 text-sm font-medium text-cyan-100">More from Chimmy</summary>
        <div className="space-y-2 px-1 pb-1">
          {draftIntelSuggestionsNode}
          {(!focusedDynastyRoom || session.draftType !== 'auction') ? helperPanelNode : null}
          <DraftTeamPanel {...draftTeamPanelProps} />
        </div>
      </details>
    </div>
  )
  const chimmyTabNode = (
    <div className="space-y-2" data-testid="draft-chimmy-merged">
      {session.draftType !== 'auction' ? (
        <section data-testid="draft-chimmy-next-pick">{intelPanelNode}</section>
      ) : null}
      {draftIntelSuggestionsNode}
      {helperPanelNode}
      {/* The former AF Legacy tab: needs, roster strip and Chimmy's notes on your team. */}
      <details className="rounded-xl border border-white/10 bg-[#0a1425]" data-testid="draft-chimmy-board-read">
        <summary className="cursor-pointer px-3 py-2.5 text-sm font-medium text-cyan-100">Board read</summary>
        <div className="px-1 pb-1">
          <DraftTeamPanel {...draftTeamPanelProps} />
        </div>
      </details>
    </div>
  )
  const draftChimmyTab = focusedDynastyRoom ? simpleChimmyTabNode : chimmyTabNode
  const dockToolsLabel = focusedDynastyRoom ? tRoom('draftRoom.shell.mobile.more') : undefined
  const keeperPanel = showKeeperPanel ? (
    <KeeperPanel
      leagueId={leagueId}
      isCommissioner={isCommissioner}
      slotOrder={slotOrder}
      currentUserRosterId={currentUserRosterId ?? null}
      rounds={session.rounds}
      onSessionUpdate={fetchSession}
      sport={typeof effectiveDraftSport === 'string' ? effectiveDraftSport : String(sport)}
    />
  ) : undefined

  return (
    <AfAdpLockContext.Provider value={afAdpLock}>
    {/*
      The room is dark in every mode, and so is every window it opens. Most of those render beside DraftRoomShell,
      outside its `af-draft-dark`, so light mode turned their text dark on dark (commissioner controls, pick editor,
      broadcast, the round-one pick card). `contents`: this adds the class and no box, and `text-white` is what a
      window with no text colour of its own inherits. A window sent to <body> needs the class itself.
    */}
    <div className="af-draft-dark contents text-white" data-testid="draft-room-dark-scope">
    <DraftIntroGate
      leagueId={leagueId}
      draftSessionId={session.id}
      shouldPlayIntro={true}
    />
    {showPreDraftValidationWizard && draftId ? (
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-[2px] p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pre-draft-validation-wizard-title"
        data-testid="pre-draft-validation-wizard"
      >
        <div className="w-full max-w-xl rounded-2xl border border-white/[0.08] bg-[#0d1117] p-6 shadow-2xl">
          <PreDraftWizard
            leagueId={leagueId}
            draftId={draftId}
            onClose={() => setShowPreDraftValidationWizard(false)}
            onValidationComplete={(canStart) => {
              if (canStart) {
                setShowPreDraftValidationWizard(false)
                void handleCommissionerAction('start')
              }
            }}
            onFixAction={(action) => {
              // Slice G — Target A: the draft route does NOT host
              // `LeagueSettingsModal` (that modal lives on the league
              // dashboard `/league/[id]` route via `LeagueShell`). Auto-
              // opening it from here would require either a navigation
              // call (forbidden by the unified-state contract locked in
              // Commit E) or mounting the league shell inside the draft
              // room (a separate refactor).
              //
              // For now we forward the canonical action key to the
              // settings-fix-action event bus and close the wizard. The
              // commissioner closes the draft tab and walks to League →
              // Settings → {panel} themselves. Phase 2 will pick up
              // `af-pre-draft-fix-action` on the dashboard side and deep-
              // link into the right panel automatically.
              const panelByAction: Record<string, string> = {
                invite_managers: 'invite',
                set_draft_order: 'draft',
                configure_roster: 'roster',
                configure_scoring: 'scoring',
                fix_duplicate_managers: 'members-commish',
                configure_draft_type: 'draft',
              }
              const panel = panelByAction[action] ?? null
              if (typeof window !== 'undefined') {
                window.dispatchEvent(
                  new CustomEvent('af-pre-draft-fix-action', {
                    detail: { leagueId, action, panel },
                  }),
                )
              }
              setShowPreDraftValidationWizard(false)
            }}
          />
        </div>
      </div>
    ) : null}
    {leagueId && !isMirroredFromSleeper ? <DraftDayShow leagueId={leagueId} sessionStatus={session?.status} viewerRosterId={currentUserRosterId} /> : null}
    {boardCardPick ? (
      <PlayerDetailModal
        open
        scoringLeagueId={leagueId ?? null}
        onClose={() => setBoardCardOverall(null)}
        sport={typeof effectiveDraftSport === 'string' ? effectiveDraftSport : String(sport)}
        presentationVariant={presentationVariant === 'redraft_snake' ? 'redraft_snake' : 'default'}
        player={{
          id: boardCardPick.playerId ?? boardCardPool?.id ?? null,
          name: boardCardPick.playerName,
          position: boardCardPick.position ?? null,
          team: boardCardPick.team ?? null,
          byeWeek: boardCardPick.byeWeek ?? null,
          adp: boardCardPool?.adp ?? null,
          headshotUrl: boardCardPick.playerImageUrl ?? boardCardPool?.display?.assets?.headshotUrl ?? null,
          teamLogoUrl: boardCardPick.teamLogoUrl ?? boardCardPool?.display?.assets?.teamLogoUrl ?? null,
        }}
        leagueContext={{
          draftedPickLabel: boardCardPick.pickLabel,
          rosteredByTeamName: boardCardPick.displayName ?? null,
          autoPickReason: boardCardPick.autoPickReason ?? null,
        }}
        canDraft={false}
        draftUnavailableReason="already_drafted"
      />
    ) : null}
    {roomAnnouncesRoundOne({ presentationVariant, isDynasty, draftType: session?.draftType }) ? (
      <DraftRoundOneAnnouncementOverlay
        presentationVariant={presentationVariant === 'redraft_snake' && !isDynasty ? 'redraft_snake' : 'default'}
        dynastySkin={isDynasty}
        leagueName={leagueName}
        sportLabel={typeof sport === 'string' ? sport.toUpperCase() : ''}
        formatType={formatType}
        queue={roundOneAnnouncementQueue}
        onDismissFront={dismissRoundOneAnnouncement}
      />
    ) : null}
    {!draftRoomState.isAuction ? (
      <DraftLastPickToast
        picks={session?.picks ?? []}
        slotOrder={slotOrder}
        active={session?.status === 'in_progress'}
        skipRoundOne={
          roomAnnouncesRoundOne({ presentationVariant, isDynasty, draftType: session?.draftType }) &&
          draftUISettings?.roundOnePickAnnouncementEnabled !== false
        }
      />
    ) : null}
    {youreUpAlertShown && currentPick?.overall != null ? (
      <YoureUpAlert
        pickLabel={formatPickLabel(currentPick.overall, Math.max(1, session.teamCount ?? 1))}
        timed={session.timer?.status === 'running'}
        suggestion={
          youreUpSuggestion
            ? {
                name: youreUpSuggestion.player.name,
                position: youreUpSuggestion.player.position,
                source: youreUpSuggestion.source,
              }
            : null
        }
        backToBackLabel={
          intelLookahead && intelLookahead.startOverall > currentPick.overall + 1
            ? formatPickLabel(currentPick.overall + 1, Math.max(1, session.teamCount ?? 1))
            : null
        }
        drafting={pickSubmitting}
        canDraft={canDraft}
        onDraftSuggestion={() => {
          if (!youreUpSuggestion) return
          setYoureUpDismissedOverall(currentPick.overall)
          void handleMakePick(youreUpSuggestion.player)
        }}
        onSeePlayers={() => {
          setYoureUpDismissedOverall(currentPick.overall)
          openMobilePlayerSearch()
        }}
        playersOnScreen={mobileTab === 'players'}
        onDismiss={() => setYoureUpDismissedOverall(currentPick.overall)}
      />
    ) : null}
    <DraftRoomShell
      layout="premium"
      leagueAccent={leagueAccent}
      roomTools={expand => (
        <TournamentTools sport={String(effectiveDraftSport)} queued={queueFiltered.length}
          commissioner={isCommissioner ? {
            name: leagueName,
            format: session.draftType,
            status: session.status,
            busy: Boolean(commissionerLoading),
            changeClock: !isMirroredFromSleeper && draftUISettings?.commissionerPauseControlsEnabled !== false
              ? action => { void handleCommissionerAction(action) } : undefined,
            announce: handleBroadcastOpen,
            preferences: () => setDraftRoomSettingsOpen(true),
            advanced: () => setShowCommissionerModal(true),
          } : undefined}
          unread={chatMessagesWithAi.filter(message=>message.unread).length}
          open={tool=>{
            const surface = currentChimmySurface()
            if (surface !== 'mobile_tray') expand()
            if (tool === 'chimmy') openChimmy()
            else if (surface === 'right_dock') setRightDockOpenRequest(prev=>({tab:tool,key:(prev?.key ?? 0)+1}))
            else if (surface === 'bottom_dock') setCenterDockTab(tool)
            else setMobileTab(tool)
          }}/>
      )}
      pickStrip={session.status === 'in_progress' && session.draftType !== 'auction' && (
        <TournamentPickStrip picks={boardPicks} turn={currentPick ?? null}
          mine={Boolean(isCurrentUserOnClock) && !isMirroredFromSleeper} inspect={setBoardCardOverall}
          animate={draftUISettings?.roundOnePickAnnouncementEnabled !== false && !roundOneAnnouncementQueue.length}/>
      )}
      playerSpacePriority={session.draftType !== 'auction'}
      focusDraftActions={focusedDynastyRoom}
      surfaceVariant={presentationVariant === 'redraft_snake' ? 'redraft_snake' : isDynasty ? 'dynasty' : 'default'}
      // D.6 — War Room moved out of the left aside. teamPanel=null collapses the
      // aside; the WarRoomPopup below renders the same DraftTeamPanel content as
      // a floating bottom-right popup with notification badge.
      teamPanel={null}
      centerColumn={
        <div
          className={
            presentationVariant === 'redraft_snake'
              ? 'flex h-full min-h-0 flex-col bg-[radial-gradient(ellipse_100%_80%_at_50%_-10%,rgba(34,211,238,0.06),transparent),linear-gradient(180deg,#071826_0%,#050c18_50%,#040a14_100%)]'
              : isDynasty
                ? 'flex h-full min-h-0 flex-col bg-[var(--dyn-ink,#0B0F17)]'
                : 'flex h-full min-h-0 flex-col bg-[#060d1e]'
          }
        >
          <div className="shrink-0 lg:hidden" data-testid="draft-tablet-panel-tabs">
            <DraftCenterDockTabBar
              active={centerDockTab}
              onSelect={setCenterDockTab}
              showIntel={session.draftType !== 'auction'}
              showCommish={isCommissioner}
              redraftSnake={presentationVariant === 'redraft_snake'}
              playersTab={{ label: 'Players', selected: tabletPanel === 'players', onSelect: () => setTabletPanel('players') }}
              toolsLabel={dockToolsLabel}
              testIdBase="draft-tablet"
            />
          </div>
          <div className="flex min-h-0 flex-1 flex-row overflow-hidden">
            <div
              className={`flex min-h-0 min-w-0 flex-1 basis-0 flex-col overflow-hidden border-r xl:flex-[13] ${
                presentationVariant === 'redraft_snake' ? 'border-cyan-500/10' : 'border-white/8'
              } ${tabletPanel === 'players' ? 'max-lg:border-r-0' : 'max-lg:hidden'}`}
              data-testid="draft-bottom-dock-pool"
            >
              {!isDraftCompleted ? (
                <div className="min-h-0 flex-1 overflow-hidden">{playerPoolNode}</div>
              ) : (
                <>
                  <div className="shrink-0 border-b border-emerald-500/20 bg-emerald-950/25 px-4 py-3 text-center text-sm text-emerald-100/90">
                    Draft is complete — browse the recap below. The live board stays visible above.
                  </div>
                  <div className="min-h-0 flex-1 overflow-auto">
                    {postDraftViewNode}
                  </div>
                </>
              )}
            </div>

            {/* D.6 — at xl+ widths, render the 3-column dock (Queue | Results | Chat)
                directly instead of the tab system. The tab system below stays for
                narrower viewports as a graceful fallback. */}
            {/* D.6.1 — single shared right-dock with QUEUE / ROSTER / CHAT tabs.
                Only the active tab body is visible; inactive bodies stay mounted
                (display:none) so Roster keeps updating in real-time when picks
                land while you're looking at Queue, and Chat scroll position
                survives a tab switch. */}
            <div
              className="hidden min-h-0 min-w-0 basis-0 flex-col overflow-hidden xl:flex xl:flex-[7]"
              data-testid="draft-right-dock"
            >
              <DraftRightDockTabs
                queueBody={<div className="flex h-full min-h-0 flex-col overflow-auto bg-[linear-gradient(180deg,rgba(7,14,28,0.65),rgba(6,12,24,0.88))] px-1 py-1">{queueStackNode}</div>}
                rosterBody={
                  <ResultsRosterPanel
                    teams={resultsRosterTeams}
                    picks={resultsRosterPicks}
                    currentUserRosterId={currentUserRosterId ?? null}
                    starterSlots={rosterConfig?.starterSlots ?? null}
                    benchSlots={rosterConfig?.benchSlots ?? null}
                    taxiSlots={isDynasty ? rosterConfig?.taxiSlots : undefined}
                    collapseReserves={focusedDynastyRoom}
                    idpEnabled={Boolean(idpRosterSummary)}
                    sport={effectiveDraftSport}
                    weekGames={rosterWeekGames}
                  />
                }
                chimmyBody={
                  <div className="h-full min-h-0 overflow-auto px-1 py-1" data-testid="draft-right-dock-chimmy-body">
                    {draftChimmyTab}
                  </div>
                }
                teamsBody={auctionPanelProps ? <AuctionTeamsPanel {...auctionPanelProps} /> : undefined}
                teamsLabel={draftRoomCopy.teamsTab}
                openTabRequest={rightDockOpenRequest}
                chatBody={<div className="flex h-full min-h-0 flex-col overflow-hidden">{chatPanelNode}</div>}
                queueCount={queueFiltered.length}
                defaultTab="queue"
                toolsLabel={dockToolsLabel}
              />
            </div>

            <div className={`flex min-h-0 min-w-0 flex-1 basis-0 flex-col overflow-hidden xl:hidden ${tabletPanel === 'dock' ? '' : 'max-lg:hidden'}`}>
              <div className="flex h-full min-h-0 w-full flex-col" data-testid="draft-bottom-dock-tabs">
                <div className="max-lg:hidden">
                  <DraftCenterDockTabBar
                    active={centerDockTab}
                    onSelect={setCenterDockTab}
                    showIntel={session.draftType !== 'auction'}
                    showCommish={isCommissioner}
                    redraftSnake={presentationVariant === 'redraft_snake'}
                    toolsLabel={dockToolsLabel}
                  />
                </div>

                <div className="min-h-0 flex-1 overflow-hidden">
                  {centerDockTab === 'queue' ? (
                    <div className="h-full overflow-auto px-1.5 py-1">{queueStackNode}</div>
                  ) : null}

                  {centerDockTab === 'chat' ? (
                    <div className="h-full overflow-hidden">{chatPanelNode}</div>
                  ) : null}

                  {centerDockTab === 'ai' ? (
                    /* Tablet "Chimmy" tab = the same merged Chimmy as the desktop dock and the phone (2026-11-19).
                       It was "AF Legacy": a recommendation card, with Intel in a tab of its own. */
                    <div className="h-full overflow-auto p-2" data-testid="draft-bottom-ai-panel">{draftChimmyTab}</div>
                  ) : null}

                  {centerDockTab === 'commish' && isCommissioner ? (
                    <div className="flex h-full flex-col gap-2 overflow-auto px-1.5 py-1" data-testid="draft-bottom-commish-panel">
                      <PreDraftSlotSetupCard
                        leagueId={leagueId}
                        session={session}
                        onSlotOrderUpdated={(nextSlotOrder) => {
                          setSession((prev) => (prev ? { ...prev, slotOrder: nextSlotOrder } : prev))
                          setGovernanceBanner({
                            variant: 'success',
                            message: 'Placeholder slots replaced with real rosters.',
                          })
                        }}
                      />
                      {commissionerCanEditBoard ? (
                      <CommissionerPickEditorPanel
                        leagueId={leagueId}
                        session={session}
                        players={commissionerPickEditorPlayers}
                        selectedOverall={commissionerEditOverall}
                        onSelectedOverallConsumed={() => setCommissionerEditOverall(null)}
                        onSnapshotUpdated={(next) => {
                          setSession((prev) => mergeDraftSessionSnapshot(prev, next))
                          setGovernanceBanner({ variant: 'success', message: 'Pick updated. Draft remains paused.' })
                        }}
                      />
                      ) : (
                        <p data-testid="draft-sleeper-mirror-commish-note" className="rounded-lg border border-cyan-400/25 bg-cyan-950/25 px-3 py-2 text-xs text-cyan-50/90">
                          This draft runs on Sleeper. Edit picks, the order and the clock there — they sync here.
                        </p>
                      )}
                      <CommissionerAuditLogList
                        leagueId={leagueId}
                        slotOrder={session?.slotOrder}
                        refreshKey={session?.version}
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </div>
      }
      topBar={
        <>
          {pickError && (
          <div className="flex items-center justify-between gap-2 border-b border-red-400/30 bg-red-500/10 px-3 py-1.5 text-xs text-red-100">
              <span>{positionLimitText(roomLanguage, pickError)}</span>
              <button type="button" onClick={() => setPickError(null)} className="rounded px-2 py-1 text-red-200 hover:bg-red-500/20" aria-label="Dismiss">×</button>
            </div>
          )}
          {pickSuccessFlash ? (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center justify-between gap-2 border-b border-emerald-400/35 bg-[linear-gradient(90deg,rgba(52,211,153,0.14),rgba(15,23,42,0.85))] px-3 py-1.5 text-xs text-emerald-50 shadow-[0_8px_32px_rgba(52,211,153,0.12)]"
              data-testid="draft-pick-success-banner"
            >
              <span className="font-medium">
                Pick locked in: <span className="text-white">{pickSuccessFlash}</span>
              </span>
              <button
                type="button"
                onClick={() => setPickSuccessFlash(null)}
                className="rounded px-2 py-1 text-emerald-200/90 hover:bg-emerald-500/15"
                aria-label="Dismiss confirmation"
              >
                ×
              </button>
            </div>
          ) : null}
          {!isMirroredFromSleeper && session?.status === 'in_progress' && !!session.dispersalAssets?.length && (
            <DispersalChoices leagueId={leagueId} session={session} canDraft={canDraft}
              offline={draftUISettings?.executionMode === 'offline' && isCommissioner}
              refresh={fetchSession} />
          )}
          {!isMirroredFromSleeper && session?.status === 'completed' && (
            <DraftPreparation key={session.id} leagueId={leagueId} sessionId={session.id} commissioner={isCommissioner} />
          )}
          {isMirroredFromSleeper && session?.status !== 'completed' ? (
            <div
              role="status"
              aria-live="polite"
              data-testid="draft-sleeper-mirror-banner"
              className="flex flex-wrap items-center gap-2 border-b border-cyan-400/30 bg-cyan-950/30 px-3 py-1.5 text-xs text-cyan-50"
            >
              <span className="font-semibold uppercase tracking-[0.12em] text-cyan-200/95">Mirrored from Sleeper</span>
              <span className="text-cyan-100/90">Picks appear as they happen — the pick clock runs on Sleeper.</span>
            </div>
          ) : draftRoomState.rosterConfigurationIncomplete ? (
            <div
              role="alert"
              aria-live="assertive"
              data-testid="draft-roster-config-incomplete-banner"
              className="flex flex-wrap items-center gap-2 border-b border-rose-400/35 bg-rose-950/45 px-3 py-1.5 text-xs text-rose-50"
            >
              <span className="font-semibold text-rose-100">{spanishRoom ? 'Configuración de plantilla incompleta.' : 'Roster configuration incomplete.'}</span>
              <span className="text-rose-100/90">
                {spanishRoom
                  ? 'El comisionado debe guardar las posiciones de la plantilla en los ajustes de la liga para habilitar el reloj y las selecciones.'
                  : draftRoomState.rosterConfigurationMessage ??
                  'The commissioner must save roster slots in league settings before drafting. The pick clock and player picks stay disabled until this is fixed.'}
              </span>
              <button type="button" className="underline disabled:opacity-50" disabled={poolFetching}
                onClick={() => { void fetchSession(); void fetchDraftPool() }}>
                {spanishRoom ? 'Volver a comprobar la plantilla' : 'Recheck roster settings'}
              </button>
            </div>
          ) : governanceBanner ? (
            <div
              role={governanceBanner.variant === 'error' ? 'alert' : 'status'}
              aria-live={governanceBanner.variant === 'error' ? 'assertive' : 'polite'}
              data-testid="draft-governance-banner"
              className={`draft-live-governance-banner flex items-center justify-between gap-2 border-b px-3 py-1.5 text-xs ${
                governanceBanner.variant === 'success'
                  ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-50'
                  : governanceBanner.variant === 'error'
                    ? 'border-rose-400/35 bg-rose-500/12 text-rose-50'
                    : 'border-amber-400/35 bg-amber-500/12 text-amber-50'
              }`}
            >
              <span className="font-medium">{governanceBanner.message}</span>
              <button
                type="button"
                onClick={() => setGovernanceBanner(null)}
                className="rounded px-2 py-1 opacity-90 hover:bg-white/10"
                aria-label="Dismiss notice"
              >
                ×
              </button>
            </div>
          ) : session?.status === 'paused' && !entersSales ? (
            <div
              role="status"
              aria-live="polite"
              data-testid="draft-paused-room-banner"
              className="draft-live-pause-banner flex items-center gap-2 border-b border-amber-400/35 bg-[linear-gradient(90deg,rgba(251,191,36,0.12),rgba(15,23,42,0.92))] px-3 py-1.5 text-xs text-amber-50"
            >
              <span className="font-semibold uppercase tracking-[0.12em] text-amber-200/95">Paused</span>
              <span className="text-amber-50/95">
                {offlineAuction ? saleCopy.pausedMember : 'Pick clock is frozen until the commissioner resumes the draft.'}
              </span>
            </div>
          ) : session?.status === 'in_progress' && session.timer?.pauseReason === 'soft_pause' ? (
            <div
              role="status"
              aria-live="polite"
              data-testid="draft-soft-pause-banner"
              className="draft-live-pause-banner flex items-center gap-3 border-b border-amber-400/35 bg-[linear-gradient(90deg,rgba(251,191,36,0.12),rgba(15,23,42,0.92))] px-3 py-1.5 text-xs text-amber-50"
            >
              <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-semibold uppercase tracking-[0.12em] text-amber-200/95">
                  {spanishRoom ? 'Reloj detenido' : 'Clock stopped'}
                </span>
                <span className="text-amber-50/95">
                  {spanishRoom
                    ? 'Los managers pueden seguir eligiendo. No hay picks automáticos.'
                    : 'Managers can still pick. Nobody is auto-picked.'}
                </span>
              </span>
              {isCommissioner ? (
                <button
                  type="button"
                  disabled={startingClock}
                  onClick={() => void handleStartClock()}
                  data-testid="draft-soft-pause-start-clock"
                  className="inline-flex min-h-[44px] shrink-0 items-center rounded-lg border border-amber-300/50 bg-amber-400/20 px-3.5 text-sm font-semibold text-amber-50 hover:bg-amber-400/30 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200/70"
                >
                  {startingClock ? (spanishRoom ? 'Iniciando…' : 'Starting…') : spanishRoom ? 'Iniciar el reloj' : 'Start the clock'}
                </button>
              ) : null}
            </div>
          ) : session?.status === 'in_progress' && session.timer?.pauseReason === 'overnight_window' ? (
            <div
              role="status"
              aria-live="polite"
              data-testid="draft-overnight-pause-banner"
              className="flex flex-wrap items-center gap-2 border-b border-slate-400/35 bg-slate-900/80 px-3 py-1.5 text-xs text-slate-100"
            >
              <span className="font-semibold uppercase tracking-[0.12em] text-slate-200/95">Overnight pause</span>
              <span className="text-slate-100/90">
                Pick clock is frozen for the quiet window.
                {draftUISettings?.allowPicksDuringOvernightPause
                  ? ' Picks are still allowed if your league permits them.'
                  : ' Picks are disabled until the window ends.'}
              </span>
            </div>
          ) : showPickClockAnchorWarning ? (
            <div
              role="status"
              data-testid="draft-clock-anchor-warning"
              className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-400/30 bg-cyan-950/30 px-3 py-1.5 text-xs text-cyan-50"
            >
              <span className="text-cyan-100/95">
                Pick timer is syncing — tap <span className="font-semibold">Resync</span> if the clock stays blank.
              </span>
              <button
                type="button"
                className="shrink-0 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-3 py-1 text-xs font-semibold uppercase tracking-[0.1em] text-cyan-50 hover:bg-cyan-500/25"
                onClick={() => void handleResync()}
              >
                Resync
              </button>
            </div>
          ) : session?.status === 'in_progress' && !currentUserRosterId ? (
            <div
              role="status"
              data-testid="draft-room-no-roster-banner"
              className="border-b border-amber-400/40 bg-amber-950/35 px-3 py-1.5 text-xs text-amber-50"
            >
              <span className="font-semibold text-amber-100">No roster linked to your account in this league.</span>{' '}
              <span className="text-amber-100/85">
                Claim your team from the league page to submit picks when you&apos;re on the clock.
              </span>
            </div>
          ) : null}
          {session.draftModeLabel === 'imported_rosters' ? (
            <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/10 px-3 py-2 text-sm text-cyan-100">
              Imported roster snapshot. No new draft was run. Historical drafts remain in league history.
            </div>
          ) : null}
          <DraftTopBar
            leagueName={leagueName}
            leagueAccent={leagueAccent}
            leagueNote={leagueFacts?.note ?? null}
            leagueLogoUrl={leagueLogoUrl ?? null}
            sport={effectiveDraftSport}
            draftType={session.draftType}
            teamCount={session.teamCount}
            rounds={session.rounds}
            currentManagerOnClock={currentPick?.displayName ?? null}
            // An auction has no rounds: "2.04 #14" read as a snake pick. It is the 14th player up for bid (NFL auction
            // pass, 2026-11-29); the on-the-clock manager is the one nominating.
            pickLabel={currentPick ? (String(session.draftType).toLowerCase() === 'auction' ? `Nomination ${currentPick.overall}` : currentPick.pickLabel ?? null) : null}
            overallPickNumber={String(session.draftType).toLowerCase() === 'auction' ? null : (currentPick?.overall ?? null)}
            timerStatus={draftRoomState.timerMode === 'blocked' || isMirroredFromSleeper ? 'none' : (session.timer?.status ?? 'none')}
            timerRemainingSeconds={draftRoomState.timerMode === 'blocked' || isMirroredFromSleeper ? null : (session.timer?.remainingSeconds ?? null)}
            timerEndAtIso={draftRoomState.timerEndAt}
            timerSeconds={session.timerSeconds ?? null}
            timerPauseReason={session.timer?.pauseReason ?? null}
            overnightResumeAtIso={session.timer?.overnightResumeAt ?? null}
            quietWindow={pickClockQuietWindow}
            timerMode={draftUISettings?.timerMode ?? 'per_pick'}
            autoPickEnabled={autoPickEnabled}
            isCommissioner={isCommissioner}
            draftStatus={session.status}
            inviteLink={inviteLink}
            onCopyInvite={(source) => {
              void handleCopyInvite(source)
            }}
            onStartDraft={draftRoomState.canStart ? () => void handleStartDraft() : undefined}
            startDraftDisabled={startDraftBlocked}
            onPause={() => void handleCommissionerAction('pause')}
            onResume={() => void handleCommissionerAction('resume')}
            onResetTimer={() => void handleCommissionerResetTimer()}
            onUndoPick={(reason) => handleCommissionerUndoPick(reason)}
            commissionerPauseControlsEnabled={draftUISettings?.commissionerPauseControlsEnabled ?? true}
            commissionerLoading={commissionerLoading}
            isReconnecting={connectionDegraded}
            isOrphanOnClock={isOrphanOnClock}
            chimmyManagerOnClock={chimmyOnClock}
            orphanDrafterMode={effectiveOrphanDrafterMode}
            orphanDrafterRequestedMode={requestedOrphanDrafterMode}
            orphanFallbackActive={orphanDrafterFallbackActive}
            onRunAiPick={isCommissioner && isOrphanOnClock ? handleRunAiPick : undefined}
            runAiPickLoading={runAiPickLoading}
            onCommissionerOpen={isCommissioner ? () => setShowCommissionerModal(true) : undefined}
            // An auction has no picks to trade; the simple auction room drops "Trades" from the … menu.
            onTradesClick={simpleRoom && draftRoomState.isAuction ? undefined : openPickTradePanel}
            pendingTradesCount={pendingTradesCount}
            showUseQueue={
              !draftRoomState.isAuction &&
              autoPickEnabled &&
              session.timer?.status === 'expired' &&
              isCurrentUserOnClock &&
              queueFiltered.length > 0
            }
            onUseQueue={handleAutopickExpired}
            useQueueLoading={autopickExpiredLoading}
            onResync={handleResync}
            resyncLoading={resyncLoading}
            // Back lands on Draft, where the room was opened from, not on League home.
            backHref={`/league/${leagueId}?view=draft`}
            onOpenDraftRoomSettings={() => setDraftRoomSettingsOpen(true)}
            onlineCount={onlineCount > 0 ? onlineCount : undefined}
            draftRoomPresentation={presentationVariant}
            onToggleAutoPick={handleToggleAutoPick}
            thirdRoundReversal={Boolean(session.thirdRoundReversal)}
            reversalRound={session.reversalRound ?? null}
            aiRecommendationOverlay={showAiOverlays && !simpleRoom ? recommendationOverlaySummary : null}
            simpleRoom={simpleRoom}
            extraMenuItems={simpleRoom ? simpleRoomMenuItems : undefined}
            showAiOverlays={showAiOverlays}
            poolReadiness={poolReadiness}
            poolIssue={!rosterConfigBlocked && !poolFetching && !draftPool?.entries.length
              ? poolError ? (spanishRoom ? 'No se pudo cargar la lista de jugadores.' : 'Could not load the player pool.')
                : session.draftModeLabel === 'rookie'
                  ? leagueSeasonYear
                    ? (spanishRoom ? 'Aún no hay novatos verificados de ' + leagueSeasonYear + '.' : 'No verified ' + leagueSeasonYear + ' rookies available yet.')
                    : (spanishRoom ? 'Aún no hay novatos elegibles.' : 'No eligible rookies available yet.')
                  : (spanishRoom ? 'Aún no hay jugadores elegibles.' : 'No eligible players available yet.')
              : undefined}
            onRetryPool={fetchDraftPool}
            dynastySkin={isDynasty}
            dynastyDraftKindLabel={dynastyDraftKindLabel}
            rookieAuctionNote={rookieAuctionNote}
            picksUntilUser={ribbonPicksUntilUser}
            scheduledStartIso={scheduledStart.iso}
            scheduledStartAutoStarts={scheduledStart.autoStarts}
            autoDraft={isAutoDraft}
            controlsSlot={
              leagueId ? <DraftRoomMusicBar compact leagueId={leagueId} draftStatus={session.status} livePlaylist={livePlaylist} /> : null
            }
            {...inPerson.topBar}
          />
          {/* Space & duplicates (2026-11-19): "Auto-pick me" moved into the Queue tab, and music is a
              button in the top bar. The playing YouTube player (200x200 minimum) is portalled here. */}
          <div id={MUSIC_ROW_ANCHOR_ID} />
          {/*
            The simple room's chat (owner, 2026-11-28: "chat should not be a tab, it should remain in the chat
            bubble"). The draft room never had the bubble, so it is mounted here, phone only: the desktop dock keeps
            its Chat tab, as Sleeper's desktop room does. Draft-room posts show in league chat while the draft is live.
          */}
          {simpleRoom && leagueId ? (
            <div className="md:hidden" data-testid="draft-room-chat-bubble">
              <CommsDock
                leagues={[{ id: leagueId, name: leagueName ?? 'League', platform: 'allfantasy', platformLeagueId: null, isCommissioner }]}
                pageLeagueId={leagueId}
                chimmyTokenCost={getTokenSpendRuleMatrixEntry('ai_chimmy_chat_message')?.tokenCost ?? null}
              />
            </div>
          ) : null}
        </>
      }
      managerStrip={null}
      draftBoard={
        <div
          className="flex min-h-0 flex-col gap-1.5 p-1.5 lg:gap-2.5 lg:p-2.5"
          style={draftBoardSurfaceStyle}
        >
          {/* Two strips used to sit above the board: "Your pick in ~N / Next up" (RedraftPlanningRibbon)
              and Recent picks / Position run / Your picks vs ADP (DraftPulseStrip). Both removed at the
              user's request (2026-10-29) to match Sleeper, which shows nothing between the top bar and
              the board. The top bar already shows the pick on the clock.
              The offline / auto-pick banner lives in the shell's `modeBanner` slot, above the board's
              scroll zone — inside it, the board's scroll-to-current-pick hid it on desktop. */}
          {isDraftCompleted ? (
            <div
              className="w-full shrink-0 rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-4 py-3 text-center text-sm text-emerald-50 shadow-[0_8px_32px_rgba(16,185,129,0.12)]"
              role="status"
              data-testid="draft-complete-board-banner"
            >
              <span className="font-semibold uppercase tracking-[0.12em] text-emerald-200/95">Draft complete</span>
              <span className="mt-1 block text-[13px] font-normal text-emerald-50/90">
                Final board is below — open the player column for recap & export.
              </span>
            </div>
          ) : null}
          {!isDraftCompleted &&
          (session.status === 'in_progress' || session.status === 'paused') &&
          (!Array.isArray(session.slotOrder) || session.slotOrder.length < safeBoardTeamCount) ? (
            <div
              role="status"
              data-testid="draft-board-order-incomplete-banner"
              className="w-full shrink-0 rounded-lg border border-amber-400/40 bg-amber-950/35 px-3 py-2 text-[11px] text-amber-50"
            >
              Draft order is still syncing — board cells stay open below. Use <span className="font-semibold">Resync</span>{' '}
              in the header if this message persists.
            </div>
          ) : null}
          {sessionMismatchRecovering ? (
            <div
              role="status"
              data-testid="draft-session-mismatch-banner"
              className="flex w-full shrink-0 items-center justify-between gap-3 rounded-lg border border-cyan-400/40 bg-cyan-950/35 px-3 py-2 text-[11px] text-cyan-50"
            >
              <span>Draft status changed. Refreshing room state…</span>
              {sessionMismatchAttemptsRef.current > 3 ? (
                <button
                  type="button"
                  onClick={() => {
                    sessionMismatchAttemptsRef.current = 0
                    void fetchSession()
                  }}
                  data-testid="draft-session-mismatch-retry"
                  className="rounded-md border border-cyan-400/50 bg-cyan-500/15 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-cyan-100 hover:bg-cyan-500/25"
                >
                  Try again
                </button>
              ) : null}
            </div>
          ) : null}
          {/* D.6.2 — LiveDraftStatusColumn removed from the live snake layout.
              The status column produced a side-by-side split with the board that
              cramped horizontal real estate. The clock pill in DraftTopBar and
              the on-the-clock cell in DraftBoard now carry that information. */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-1.5">
            <div className="flex min-h-[120px] min-w-0 flex-1 flex-col overflow-hidden lg:min-h-0">
              {/* No team strip above the board: every board now carries its managers in its own column header —
                  snake and linear in the sticky header, auction with money left, max bid and who is nominating. */}
              {/*
                🛑 NO `overscroll-contain` HERE (owner + a member report, 2026-11-24: "couldn't scroll the
                draft board on phone or PC"). This box sits INSIDE the real scroller, the shell's
                `draft-premium-board-zone`, and is exactly as tall as the board, so it never scrolls itself.
                With `overscroll-contain` it still caught every wheel and swipe that started on the board
                and refused to pass it up, so the zone never moved and rounds past the fold were
                unreachable. Measured on production: 5 wheel ticks left the zone at scrollTop 0; with this
                box's overscroll set to auto the same ticks scrolled it 404px, to round 9. The zone keeps
                its own `overscroll-contain`, which is correct there because it does scroll.
              */}
              <div data-testid="draft-board-scroll-passthrough" className="min-h-0 flex-1 overflow-auto [overflow-anchor:none]">
                <DraftBoard
                  picks={boardPicks}
                  slotOrder={slotOrder}
                  auctionTeamLines={auctionBoardTeamLines}
                  auctionOnClockRosterId={currentPick?.rosterId ?? null}
                  tradedPicks={(session as any).tradedPicks ?? []}
                  teamCount={safeBoardTeamCount}
                  rounds={safeBoardRounds}
                  draftType={session.draftType}
                  thirdRoundReversal={session.thirdRoundReversal}
                  reversalRound={session.reversalRound ?? null}
                  tradedPickColorMode={tradedPickColorMode}
                  showNewOwnerInRed={showNewOwnerInRed}
                  keeperLocks={(session as DraftSessionSnapshot).keeper?.locks}
                  devyRounds={(session as DraftSessionSnapshot).c2c?.enabled ? [] : ((session as DraftSessionSnapshot).devy?.devyRounds ?? [])}
                  c2cCollegeRounds={(session as DraftSessionSnapshot).c2c?.collegeRounds ?? []}
                  currentOverallPick={currentPick?.overall ?? null}
                  sport={effectiveDraftSport}
                  currentUserRosterId={currentUserRosterId ?? null}
                  aiManagedRosterIds={aiManagedRosterIds}
                  autoDraftRosterIds={session.autoDraftRosterIds ?? []}
                  onlineRosterIds={onlineRosterIds}
                  autoDraft={isAutoDraft}
                  orderSourceLabel={boardOrderSourceLabel}
                  presentationVariant={presentationVariant === 'redraft_snake' ? 'redraft_snake' : 'default'}
                  onCellTrade={currentUserRosterId ? openPickTradeFromBoard : undefined}
                  onTradeForPick={tradeForPickOn ? openTradeForPick : undefined}
                  onOpenTradeHistory={() => {
                    setTradeHistoryFocus(null)
                    setTradeHistoryOpen(true)
                  }}
                  onViewCellTradeHistory={(ctx) => {
                    setTradeHistoryFocus({
                      round: ctx.round,
                      originalRosterId: ctx.originalRosterId,
                    })
                    setTradeHistoryOpen(true)
                  }}
                  canCommissionerEditPicks={
                    commissionerCanEditBoard && session?.status === 'paused' && session?.draftType !== 'auction'
                  }
                  onCommissionerEditPick={commissionerCanEditBoard ? openCommissionerPickEditor : undefined}
                  onOpenPlayer={setBoardCardOverall}
                  adpDeltaByOverall={boardAdpDeltaByOverall}
                  signatureByOverall={boardSignatureByOverall}
                  slotSalaryByOverall={leagueFacts?.slotSalaryByOverall ?? undefined}
                  seedByRosterId={leagueFacts?.seedByRosterId ?? null}
                  keeperYearsByPlayer={leagueFacts?.keeperYearsByPlayer ?? null}
                  teamMetaByRoster={teamMetaByRoster}
                  {...inPerson.board}
                />
              </div>
            </div>
          </div>
        </div>
      }
      modeBanner={
        // An offline auction explains itself in its own panel once it is running.
        draftRoomMode && !(offlineAuction && session.status !== 'pre_draft')
          ? <DraftModeBanner mode={draftRoomMode} isCommissioner={isCommissioner} auction={offlineAuction} />
          : null
      }
      pickClockStrip={
        // Gate here, not only inside the planner: the shell wraps any non-null node in a padded,
        // bordered strip, so an element that renders nothing still costs ~17px of height — enough
        // to push the player list off a 1280x720 screen (e2e draft-room-visual pool-height test).
        !isDraftCompleted &&
        !isAutoDraft &&
        (session.status === 'in_progress' || session.status === 'paused') &&
        (isLongPickClock(session.timerSeconds) || pickClockQuietWindow) ? (
          <PickClockPlanner
            timerSeconds={session.timerSeconds ?? null}
            timerEndAtIso={draftRoomState.timerEndAt}
            isOnClock={isCurrentUserOnClock}
            picksAway={ribbonPicksUntilUser}
            nextLabel={
              ribbonPicksUntilUser != null && session.currentPick
                ? nextPickLabel(session.currentPick.overall, ribbonPicksUntilUser, safeBoardTeamCount)
                : null
            }
            pickTimesMs={pickTimesMs}
            quietWindow={pickClockQuietWindow}
            allowPicksDuringPause={draftUISettings?.allowPicksDuringOvernightPause === true}
            pausedForQuietHours={session.timer?.pauseReason === 'overnight_window'}
            queueTop={queue[0] ? { name: queue[0].playerName, position: queue[0].position ?? null } : null}
          />
        ) : null
      }
      keeperStrip={
        !isDraftCompleted && ((session as DraftSessionSnapshot).keeper?.locks?.length || (session as DraftSessionSnapshot).keeper?.autoPlacement?.flagged?.length) ? (
          <KeeperRollCall
            locks={(session as DraftSessionSnapshot).keeper!.locks}
            autoPlacement={(session as DraftSessionSnapshot).keeper!.autoPlacement ?? null}
            teamCount={safeBoardTeamCount}
            currentUserRosterId={currentUserRosterId ?? null}
            teamNameByRosterId={Object.fromEntries(
              Object.entries(teamMetaByRoster).map(([rosterId, meta]) => [rosterId, meta.teamName ?? meta.ownerName ?? null]),
            )}
          />
        ) : null
      }
      auctionStrip={offlineAuction ? (
        auctionPanelProps && (session.status === 'in_progress' || session.status === 'paused') ? (
          <OfflineAuctionPanel
            panel={auctionPanelProps}
            paused={session.status === 'paused'}
            sale={entersSales ? offlineSale : null}
            players={sellablePlayers}
            contractTerms={contractTerms}
            errorText={(error) => positionLimitText(roomLanguage, error)}
          />
        ) : undefined
      ) : auctionPanelProps ? (
        <>
          {/* Shown only to a manager who runs several teams here: which team the bids are for. */}
          <ActiveTeamSwitcher leagueId={leagueId} variant="auction" onSwitched={() => { void fetchSession() }} />
          <AuctionSpotlightPanel {...auctionPanelProps} />
        </>
      ) : undefined}
      mobileBidDock={auctionPanelProps ? <AuctionBidDock {...auctionPanelProps} /> : undefined}
      {...inPerson.shell}
      // A finished draft has no pool to pick from; the phone Players tab (and the
      // non-premium desktop layout) shows the recap, report card and share instead.
      playerPanel={isDraftCompleted ? <div className="min-h-[70vh]">{postDraftViewNode}</div> : playerPoolNode}
      queuePanel={queueStackNode}
      helperPanel={simpleRoom ? simpleChimmyTabNode : draftChimmyTab}
      /* No separate Intel tab on phones: "Before your next pick" is inside the Chimmy tab. */
      chatPanel={chatPanelNode}
      hidePhoneChatTab={simpleRoom}
      rosterPanel={rosterPanel}
      keeperPanel={keeperPanel}
      mobileStickyBar={mobileStickyBar}
      /* No floating Draft Helper bubble on phones (2026-11-19): it sat over the board and the player
         list, and the Chimmy tab opens the same helper ("Draft intelligence"). */
      mobileTab={mobileTab}
      onMobileTabChange={setMobileTab}
    />
    {/* The floating "AF" War Room bubble is gone (2026-11-19): the same DraftTeamPanel is the
        Chimmy tab's "Board read", and the bubble sat over the chat box and the Draft buttons. */}
    {draftRoomSettingsOpen && (<DraftRoomSettingsModal
      open={draftRoomSettingsOpen}
      onClose={() => setDraftRoomSettingsOpen(false)}
      leagueId={leagueId}
      leagueName={leagueName}
      draftSessionStatus={session?.status ?? 'pre_draft'}
      isCommissioner={isCommissioner}
      presentationVariant={presentationVariant}
      draftIsAuction={session?.draftType === 'auction'}
      onSaved={() => {
        void fetchDraftSettings()
      }}
    />)}
    {commissionerEditModalOpen && commissionerCanEditBoard && (
      <div
        className="fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-black/60 p-4 sm:items-center"
        role="dialog"
        aria-label="Commissioner pick editor"
        data-testid="draft-commish-edit-overlay"
        onClick={(e) => { if (e.target === e.currentTarget) setCommissionerEditModalOpen(false) }}
      >
        <div className="w-full max-w-2xl max-h-[90vh] overflow-auto rounded-lg border border-white/10 bg-[#0b1426] shadow-2xl">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-2">
            <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-amber-100">Commissioner Pick Editor</h2>
            <button
              type="button"
              onClick={() => setCommissionerEditModalOpen(false)}
              className="-mr-2 flex h-11 w-11 items-center justify-center rounded text-white/70 hover:bg-white/10 hover:text-white"
              aria-label="Close commissioner pick editor"
              data-testid="draft-commish-edit-overlay-close"
            >
              ×
            </button>
          </div>
          <div className="p-3">
            <CommissionerPickEditorPanel
              leagueId={leagueId}
              session={session}
              players={commissionerPickEditorPlayers}
              selectedOverall={commissionerEditOverall}
              onSelectedOverallConsumed={() => setCommissionerEditOverall(null)}
              onSnapshotUpdated={(next) => {
                setSession((prev) => mergeDraftSessionSnapshot(prev, next))
                setGovernanceBanner({ variant: 'success', message: 'Pick updated. Draft remains paused.' })
              }}
            />
          </div>
        </div>
      </div>
    )}
    {showCommissionerModal && isCommissioner && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-4" role="dialog" aria-label="Commissioner control center" data-testid="draft-commissioner-overlay">
        {/* No overflow here: the modal's own body is the one scroll container. */}
        <div className="w-full max-w-2xl">
          <CommissionerControlCenterModal
            onInventorySaved={() => { void fetchSession() }}
            leagueId={leagueId}
            draftStatus={session?.status ?? 'pre_draft'}
            draftType={session?.draftType}
            draftUISettings={draftUISettings}
            skipPickAllowed={skipPickAllowed}
            orphanStatus={orphanAiStatus}
            isOrphanOnClock={isOrphanOnClock}
            orphanDrafterMode={requestedOrphanDrafterMode}
            orphanDrafterEffectiveMode={effectiveOrphanDrafterMode}
            orphanAiProviderAvailable={resolvedOrphanAiProviderAvailable}
            timerSeconds={session?.timerSeconds ?? null}
            rounds={session?.rounds ?? 15}
            devyConfig={(session as DraftSessionSnapshot)?.devy ?? null}
            c2cConfig={(session as DraftSessionSnapshot)?.c2c ?? null}
            poolReadiness={poolReadiness}
            onClose={() => setShowCommissionerModal(false)}
            onAction={handleCommissionerAction}
            onSettingsPatch={handleSettingsPatch}
            onSaveDevyConfig={handleSaveDevyConfig}
            onSaveC2CConfig={handleSaveC2CConfig}
            onStartDraft={draftRoomState.canStart ? handleStartDraft : undefined}
            startDraftDisabled={startDraftBlocked}
            onRunAiPick={isCommissioner && isOrphanOnClock ? handleRunAiPick : undefined}
            runAiPickLoading={runAiPickLoading}
            onBroadcast={() => { setShowCommissionerModal(false); setShowBroadcastModal(true) }}
            onOpenDraftRoomSettings={() => {
              setShowCommissionerModal(false)
              setDraftRoomSettingsOpen(true)
            }}
            onResync={handleResync}
            loading={commissionerLoading}
            commissionerAiDraft={commissionerAiDraft ?? undefined}
            onSaveCommissionerAiDraft={handleSaveCommissionerAiDraft}
            teamNameByRosterId={Object.fromEntries(
              (session?.slotOrder ?? []).map((entry) => [entry.rosterId, `${entry.displayName} (slot ${entry.slot})`]),
            )}
            leagueType={leagueType}
            teamCount={session?.teamCount ?? 0}
            onTheClock={currentPick ? { teamName: currentPick.displayName, pickLabel: currentPick.pickLabel } : null}
            seats={(session?.slotOrder ?? []).map((entry) => ({
              slot: entry.slot,
              rosterId: entry.rosterId,
              displayName: entry.displayName,
              status: aiManagedRosterIds.includes(entry.rosterId)
                ? ('chimmy' as const)
                : (session?.autoDraftRosterIds ?? []).includes(entry.rosterId)
                  ? ('auto' as const)
                  : (orphanAiStatus?.orphanRosterIds ?? []).includes(entry.rosterId)
                    ? ('empty' as const)
                    : ('human' as const),
            }))}
            onOpenPickEditor={
              commissionerCanEditBoard
                ? (overall) => {
                    setShowCommissionerModal(false)
                    openCommissionerPickEditor(overall)
                  }
                : undefined
            }
          />
        </div>
      </div>
    )}
    {showTradePanel && session && (
      // `af-draft-dark`: this opens beside DraftRoomShell, not inside it, and light mode recoloured the text of an
      // always-dark window.
      <div
        className="af-draft-dark fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-3 backdrop-blur-md sm:p-4"
        role="dialog"
        aria-label="Draft pick trades"
        data-testid="draft-trade-panel-overlay"
        onClick={(e) => {
          if (e.target === e.currentTarget) setShowTradePanel(false)
        }}
      >
        <div
          className="max-h-[min(92vh,960px)] w-full max-w-6xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <DraftPickTradePanel
            leagueId={leagueId}
            leagueName={leagueName}
            sport={sport}
            draftSessionStatus={session.status}
            pickTradeEnabled={draftUISettings?.pickTradeEnabled ?? true}
            presentationVariant={presentationVariant}
            sessionId={session.id}
            draftStateFingerprint={tradeDraftStateFingerprint}
            slotOrder={slotOrder}
            teamCount={session.teamCount}
            draftOrder={session}
            rounds={session.rounds}
            currentUserRosterId={currentUserRosterId ?? null}
            tradePanelGeneration={tradePanelGeneration}
            initialTradeDraft={tradeInitialDraft}
            onClose={() => setShowTradePanel(false)}
            onOfferClosed={fetchPendingTradesCount}
            onTradeAccepted={(updatedSession?: unknown) => {
              if (updatedSession != null)
                setSession((prev) =>
                  mergeDraftSessionSnapshot(prev, updatedSession as DraftSessionSnapshot),
                )
              fetchPendingTradesCount()
            }}
          />
        </div>
      </div>
    )}
    {showBroadcastModal && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-label="Broadcast to leagues" data-testid="draft-broadcast-overlay">
        <div className="w-full max-w-md rounded-xl border border-white/12 bg-[#070f21] p-4 shadow-xl" data-testid="draft-broadcast-modal">
          <h3 className="mb-3 text-sm font-semibold text-white">@everyone Broadcast</h3>
          <p className="mb-2 text-[11px] text-white/60">Select leagues to send the message to.</p>
          <div className="mb-3 max-h-40 overflow-y-auto rounded border border-white/12 bg-black/20 p-2">
            {commissionerLeagues.map((l) => (
              <label key={l.id} className="flex cursor-pointer items-center gap-2 py-1 text-xs text-white">
                <input
                  type="checkbox"
                  checked={broadcastSelectedIds.has(l.id)}
                  onChange={(e) => {
                    setBroadcastSelectedIds((prev) => {
                      const next = new Set(prev)
                      if (e.target.checked) next.add(l.id)
                      else next.delete(l.id)
                      return next
                    })
                  }}
                  className="rounded border-white/20"
                  data-testid={`draft-broadcast-league-${l.id}`}
                />
                {l.name || l.id}
              </label>
            ))}
          </div>
          <textarea
            value={broadcastMessage}
            onChange={(e) => setBroadcastMessage(e.target.value)}
            placeholder="Message to send as @everyone"
            className="mb-3 w-full rounded border border-white/12 bg-black/30 px-2 py-1.5 text-xs text-white placeholder:text-white/40"
            rows={3}
            data-testid="draft-broadcast-message-input"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowBroadcastModal(false)}
              data-testid="draft-broadcast-cancel"
              className="min-h-[44px] rounded border border-white/15 bg-black/20 px-4 text-sm text-white/80 hover:bg-white/10"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleBroadcastSubmit}
              disabled={broadcastSending || broadcastSelectedIds.size === 0 || !broadcastMessage.trim()}
              data-testid="draft-broadcast-send"
              className="min-h-[44px] rounded border border-amber-400/35 bg-amber-500/10 px-4 text-sm text-amber-100 hover:bg-amber-500/20 disabled:opacity-50"
            >
              {broadcastSending ? 'Sending…' : 'Send'}
            </button>
          </div>
        </div>
      </div>
    )}
    {tradeHistoryOpen && (<PickTradeHistoryModal
      open={tradeHistoryOpen}
      onClose={() => setTradeHistoryOpen(false)}
      tradedPicks={((session as DraftSessionSnapshot | null)?.tradedPicks) ?? []}
      focusRound={tradeHistoryFocus?.round ?? null}
      focusOriginalRosterId={tradeHistoryFocus?.originalRosterId ?? null}
    />)}

    {/* The tablet Draft Helper bubble is gone too (2026-11-19): the Chimmy tab opens the helper. */}

    {/* Draft Helper Floating Window */}
    {hasDraftHelperData && (
      <DraftHelperFloatingWindow
        visible={floatingHelperState.state.visible}
        onClose={() => floatingHelperState.setVisible(false)}
        state={floatingHelperState.state}
        onPositionChange={floatingHelperState.setPosition}
        onSizeChange={floatingHelperState.setSize}
        onToggleSection={floatingHelperState.toggleSection}
        badgeCount={draftHelperBadgeCount}
        copilotProps={{
          loading: recommendationLoading,
          recommendation: recommendationResult?.recommendation ?? null,
          alternatives: recommendationResult?.alternatives ?? [],
          onRefresh: fetchRecommendation,
          explanation: recommendationResult?.explanation ?? '',
          evidence: recommendationResult?.evidence ?? [],
          caveats: recommendationResult?.caveats ?? [],
          round: currentPick?.round ?? 1,
          pick: currentPick?.slot ?? 1,
          sport: effectiveDraftSport,
          showAiOverlays,
          recommendationOverlay: recommendationOverlaySummary,
        }}
        intelligenceProps={{
          aiFeatureStatus: {
            chimmyReady: hasAiAccess && resolvedOrphanAiProviderAvailable,
            liveBrainReady: Boolean(liveBrainEnvelope),
            aiAdpEnabled: Boolean(draftUISettings?.aiAdpEnabled),
            queueReorderEnabled: Boolean(draftUISettings?.aiQueueReorderEnabled),
            draftExplanationEnabled: draftAiExplanationEnabled,
            orphanAiEnabled: Boolean(draftUISettings?.orphanTeamAiManagerEnabled),
            commissionerAiManagersCount: (commissionerAiDraft?.assignedAiTeams ?? []).filter((team) => team.active)
              .length,
          },
          sportsFeed: draftAssistantContext
            ? {
                available: Boolean(draftAssistantContext.sportsFeed?.available),
                updatedAt: draftAssistantContext.sportsFeed?.updatedAt ?? null,
                sourceKeys: draftAssistantContext.sportsFeed?.sourceKeys ?? [],
                headlines: draftAssistantContext.headlines,
                injuries: draftAssistantContext.injuries,
              }
            : null,
          showAiOverlays,
          recommendationOverlay: recommendationOverlaySummary
            ? {
                label: recommendationOverlaySummary.label,
                confidencePct: recommendationOverlaySummary.confidencePct,
                stackAvailable: recommendationOverlaySummary.stackAvailable,
                byeWeekConflict: recommendationOverlaySummary.byeWeekConflict,
                safetyLevel: recommendationOverlaySummary.safetyLevel,
              }
            : null,
        }}
      />
    )}
    </div>
  </AfAdpLockContext.Provider>
  )
}

/** A player's row in the pool, by id first and then name + position (the caller's id is often another provider's, or none). */
function poolEntryFor(
  player: { playerId?: string | null; playerName?: string | null; position?: string | null },
  pool: PlayerEntry[],
): PlayerEntry | undefined {
  const id = String(player.playerId ?? '').trim()
  const name = String(player.playerName ?? '').trim().toLowerCase()
  const pos = String(player.position ?? '').trim().toUpperCase()
  return (
    (id ? pool.find((p) => String(p.playerId ?? p.display?.playerId ?? p.id ?? '').trim() === id) : undefined) ??
    (name ? pool.find((p) => String(p.name ?? '').trim().toLowerCase() === name && (!pos || String(p.position ?? '').trim().toUpperCase() === pos)) : undefined)
  )
}

/**
 * The nominated player's photo and crest from the pool. Null when the pool has no match: the
 * stage's avatar then shows initials and the team abbreviation.
 */
function auctionNominationMedia(
  nomination: { playerId?: string | null; playerName?: string | null; position?: string | null } | null,
  pool: PlayerEntry[],
): { headshotUrl: string | null; teamLogoUrl: string | null } | null {
  const hit = nomination ? poolEntryFor(nomination, pool) : undefined
  if (!hit) return null
  return {
    headshotUrl: hit.display?.assets?.headshotUrl ?? hit.display?.assets?.headshotFallbackUrl ?? null,
    teamLogoUrl: hit.display?.assets?.teamLogoUrl ?? hit.display?.assets?.teamLogoFallbackUrl ?? null,
  }
}
