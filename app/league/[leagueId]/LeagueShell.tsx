'use client'

import { ProgressPill, useLeagueProgress } from '@/components/core-app/LeagueProgress'
import { confirmLeaveFineTune } from '@/lib/league-settings-home/fineTuneUnsaved'
import { LeagueHomeActions } from '@/components/league-home/LeagueHomeActions'
import { homeRookieOrder } from '@/lib/rookie-order/homeRookieOrder'
import { LeagueFormatFaqLink } from '@/components/league/LeagueFormatFaqLink'
import { defineMessages, messagesFor } from '@/lib/i18n/messages'

import { isZombieLeagueLike } from '@/lib/zombie/isZombieLeagueLike'
import { usesDynastyBackground } from '@/lib/league-media/dynastyBackground'
import { resolveRedraftIdentity } from '@/lib/league-media/redraftIdentity'
import { isDynastyLeague } from '@/lib/league/isDynastyLeague'
import { getLeagueCrestUrlFor } from '@/lib/league-media/leagueCrest'
import { DEVY_TAB, DEVY_TAB_ALIASES, isDevyWorkspaceLeague } from '@/lib/devy/workspaceTab'
import { DevyHome } from '@/components/devy/DevyHome'
import { dynastySeasonClock, type DynastySeasonClock } from '@/lib/league-chat/dynastyChatSkin'
import { dynastySeasonClock as leagueSeasonClock } from '@/lib/league-media/dynastySeasonClock'

import '@/components/core-app/af-core.css'
import '@/components/league/league-workspace.css'
import '@/components/league/league-type-skin.css'
import '@/components/league/league-custom-skin.css'
import { LeagueTypeHero } from '@/components/league/LeagueTypeHero'
import { CompetitionTracker } from '@/components/league/CompetitionTracker'
import { LeagueActivityTab } from '@/components/league/LeagueActivityTab'
import { LeaguePlayerNewsTab } from '@/components/league/LeaguePlayerNewsTab'
import { redraftSkinSport, resolveLeagueSkin } from '@/lib/league/leagueTypeSkin'
import { LEAGUE_CUSTOM_SKIN_COPY, leagueConceptArtUrl, readLeagueCustomSkin, type LeagueCustomSkin } from '@/lib/league/leagueCustomSkin'
import { resolveShownSkin } from '@/lib/league/personalSkin'
import { useLeagueSkinsHidden } from '@/hooks/useLeagueSkinsHidden'
import { ImportedLeagueQuickActions } from '@/components/league/ImportedLeagueQuickActions'
import { DevyBucketCounts, IdpViewSwitch } from '@/components/league/native/ImportedLeagueExtras'

import { isIdpLeagueVariant } from '@/lib/core-app/idpLeagueVariant'
import { nativeScreenFor } from '@/lib/league/native/lineupScreenRouting'
import { lineupSetsItself } from '@/lib/guillotine/guillotineBestBall'
import { DefenseHubClient } from '@/app/idp/defense-hub/[leagueId]/DefenseHubClient'
import { KickerValuePanel } from '@/components/league/KickerValuePanel'
import { ValuesPageLink } from '@/components/values/ValuesPageLink'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { normalizeOpenChatQueryParam } from '@/lib/dashboard/open-chat-query'
import { COMMS_OPEN_EVENT } from '@/components/core-app/comms/commsEvents'
import { fetchRedraftSeason, type RedraftSeasonClient } from '@/lib/redraft/client'
import { readChosenPlayoffStartWeek } from '@/lib/playoff-settings/resolvePlayoffStartWeek'
import { resolveSportTab, resolveTeamViewTab, shouldApplyIncomingView, shouldMirrorActiveView } from '@/lib/league/leagueTabSync'
import { LeagueLiveStrip } from '@/components/sports/LeagueLiveStrip'
import { LeagueStoryCard } from '@/components/sports/LeagueStoryCard'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import Image from 'next/image'
import dynamic from 'next/dynamic'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { primeDeployBaseline, refreshInBackground } from '@/lib/core-app/deployGuard'
import { routeRefreshClaimed } from '@/components/core-app/routeRefreshClaim'
import type { LucideIcon } from 'lucide-react'
import {
  Anchor,
  ArrowLeftRight,
  Ban,
  BarChart3,
  CalendarDays,
  CalendarRange,
  ClipboardList,
  Crosshair,
  Crown,
  Eye,
  Flame,
  History,
  Home,
  LayoutDashboard,
  LayoutGrid,
  LineChart,
  ListOrdered,
  Lock,
  MessageSquare,
  Repeat2,
  RotateCcw,
  Scale,
  Scissors,
  Settings,
  ScrollText,
  Shield,
  ShieldCheck,
  ShieldPlus,
  Shirt,
  Skull,
  Sparkles,
  Table,
  Telescope,
  TreePalm,
  Trophy,
  House,
  Bot,
  X,
  User,
  Users,
  Vote,
  Wand2,
  Zap,
  Brain,
  Swords,
  Wallet,
  Landmark,
  CarTaxiFront,
  Ticket,
  Gauge,
  FileText,
  Hammer,
  Gavel,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { League, LeagueInvite, LeagueTeam } from '@prisma/client'
import type { SidebarLeague } from '@/lib/league/clientLeagueSettings'
import { DEFAULT_SPORT, normalizeToSupportedSport } from '@/lib/sport-scope'
import { mapLeagueTeamsToSlots } from '@/lib/league/map-league-teams-to-slots'
import { countAssignedManagers, leagueLifecycleLabel } from '@/lib/league/setup-readiness'
import type { LeagueSeasonSnapshot } from '@/lib/league/sort-teams-standings'
import type { LeagueDashboardView } from '@/app/league/[leagueId]/league-dashboard-types'
import { LeagueActionContext } from '@/components/core-app/LeagueActions'
import { PlayoffBracketLabel } from '@/components/core-app/PlayoffPositionLabel'
import type { PlayoffBracketStatus } from '@/lib/core-app/playoffBracketStatus'
import { NativeLeagueWorkspace } from '@/components/league/native/NativeLeagueWorkspace'
import { ActiveTeamSwitcher } from '@/components/league/ActiveTeamSwitcher'
import type { LeagueRailData } from '@/components/league/native/LeagueRail'
import { HubSetupDecisions } from '@/components/league-settings/home/HubSetupDecisions'
import { CommissionerOsRow, ImportedHostCard, ImportedLeagueHealth, ImportedSwitchSlot, NativeCommissionerExtras, NativeLeagueHealth } from '@/components/league-settings/hub/CommissionerHubExtras'
import { WeeklyJobs } from '@/components/league-settings/hub/WeeklyJobs'
import type { HubDirectEditor, HubTabId } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { hubTabForSubPage } from '@/components/league-settings/hub/hubEditorRouting'
import { SUB_PAGE_TITLES } from '@/components/league-settings/home/LeagueSettingsSubPageTitles'
import { resolveLegacySettingsPanel } from '@/lib/league-settings-home/settingsEntryRouting'
import type { SettingsSubPageId } from '@/lib/league-settings-home/buildLeagueSettingsHome'
import { LeagueRulesHomeHost } from '@/components/league/native/LeagueRulesHomeHost'
import { LeagueStakesCard, stakesFormatFor } from '@/components/league/native/LeagueStakesCard'
import { KingOfTheHillHomeCard } from '@/components/league/native/KingOfTheHillHomeCard'
import { isKingOfTheHillLeague } from '@/lib/king-of-the-hill/rules'
import { WhatsNextPanel } from '@/components/league/whats-next/WhatsNextPanel'
import type { ImportedLeagueLike } from '@/lib/league/whats-next/adapters'
import { switchOnlyByFor } from '@/lib/league/hostCommissioner'
import { NativeMatchupScreen } from '@/components/league/native/screens/NativeMatchupScreen'
import { NativeLineupScreen } from '@/components/league/native/screens/NativeLineupScreen'
import { DraftRecapCard } from '@/components/league/native/DraftRecapCard'
import { NativeWaiversScreen } from '@/components/league/native/screens/NativeWaiversScreen'
import { NativeTradesScreen } from '@/components/league/native/screens/NativeTradesScreen'
import { NativeLeaguePageScreen } from '@/components/league/native/screens/NativeLeaguePageScreen'
import { LeftChatPanel } from '@/app/dashboard/components/LeftChatPanel'
import LeagueChatSurface, { isAfHostedPlatform } from '@/components/chat/LeagueChatSurface'
import { RightControlPanel } from '@/app/dashboard/components/RightControlPanel'
import type { UserLeague, UserLeagueTeam } from '@/app/dashboard/types'
import {
  getLeagueTabsForViewer,
  leagueTabSportEmoji,
  localizeLeagueTabs,
  type TabDef,
} from './LeagueTabs'
import { isNflRedraftCoreDashboardFromUserLeague, isNflRedraftCoreDashboardLeague, isRedraftFormatUserLeague, leagueWeekIsOnSeasonRow } from '@/lib/league/is-nfl-redraft-core-dashboard'
import { DraftTab } from './tabs/DraftTab'
import { PredraftDraftHome } from '@/components/league/draft-home/PredraftDraftHome'
import { formatScoringMode } from '@/lib/league-settings-home/buildLeagueSettingsHome'
import { DynastyWaivers } from '@/components/core-app/screens/DynastyWaivers'
import { DynastyTeam } from '@/components/core-app/screens/DynastyTeam'
import { TeamTab } from './tabs/TeamTab'
import { LeagueTab } from './tabs/LeagueTab'
import { PlayersTab } from './tabs/PlayersTab'
import { TrendTab } from './tabs/TrendTab'
import { TradesTab } from './tabs/TradesTab'
import { DecideHome } from '@/components/decide/DecideHome'
import { TradeIdeasScreen } from '@/components/league/native/screens/TradeIdeasScreen'
import { LeagueRecordScreen } from '@/components/league/native/screens/LeagueRecordScreen'
import { LeagueInfoRail } from '@/components/decide/LeagueInfoRail'
import { leagueDeadlineWeek } from '@/lib/trade-deadline/leagueDeadlineWeek'
import { bestBallTradesClosed, withoutClosedTradeTabs } from '@/lib/bestball/bestBallTradeTabs'
import { ChimmyBubble } from '@/components/decide/ChimmyBubble'
import { buildLeagueTabGroups, groupForLeagueTab } from '@/components/decide/leagueTabGroups'
import { LegacyHome } from '@/components/decide/LegacyHome'
import { DraftIntelHome } from '@/components/decide/DraftIntelHome'
import { LiveRosterPanel } from '@/components/decide/LiveRosterPanel'
import { CollegeProRoster } from '@/components/league/college-pro/CollegeProRoster'
import {
  CollegeProChat,
  CollegeProFranchiseCard,
  HostedCollegeProCard,
  CollegeProOtherHalf,
  CollegeProPairChip,
  CollegeProStandings,
  CollegeProWeek,
} from '@/components/league/college-pro/CollegeProOneLeague'
import { CollegeProDraftPipeline } from '@/components/league/college-pro/CollegeProDraftPipeline'
import { isCollegeProLeague } from '@/lib/league/collegePro/format'
import { ScoresTab } from './tabs/ScoresTab'
import { WarRoomTab } from './tabs/WarRoomTab'
import { AICoachingTab } from './tabs/AICoachingTab'
// Deferred: tab content behind the "history" switch case below, pulls in recharts.
const HistoryTab = dynamic(() => import('./tabs/HistoryTab').then((m) => m.HistoryTab), { ssr: false })
import { CollegeSeasonPanel } from '@/components/c2c/CollegeSeasonPanel'
import { StandingsTab } from './tabs/StandingsTab'
import { normalizeBigBrotherShellLeague } from '@/lib/big-brother/shellLeague'
import { FixturesTab } from './tabs/FixturesTab'
import { TransfersTab } from './tabs/TransfersTab'
import { TableTab } from './tabs/TableTab'
import { LeaderboardTab } from './tabs/LeaderboardTab'
import { MyPicksTab } from './tabs/MyPicksTab'
import { ScheduleTab } from './tabs/ScheduleTab'
import { LeagueTabPlaceholder } from './tabs/LeagueTabPlaceholder'
import { PlayerStatCard } from './components/PlayerStatCard'
// Deferred, and carries LeagueSettingsControlCenter's whole commissioner-settings tree with it.
// 🛑 THIS COMMENT USED TO SAY "only rendered once `settingsOpen` is true" AND IT WAS NOT: the modal
// was mounted on every league page with `open={false}`, so this chunk downloaded on every view,
// and when that download failed — a 120 s webpack chunk timeout on a loaded dev server, measured
// 2026-09-26 at 136 s — the ChunkLoadError had no boundary nearer than the page and replaced the
// WHOLE league page with "League temporarily unavailable", for a window nobody had opened.
// It is now mounted on first open (see `settingsEverOpened`) inside its own ErrorBoundary.
// Loaded when a commissioner opens it: it carries the settings editors.
const FineTuneLeague = dynamic(
  () => import('@/components/league-settings/fine-tune/FineTuneLeague').then((m) => m.FineTuneLeague),
  { ssr: false },
)
const LeagueSettingsModal = dynamic(
  () => import('./components/LeagueSettingsModal').then((m) => m.LeagueSettingsModal),
  { ssr: false }
)
import { CommissionerSettingsModal } from './components/CommissionerSettingsModal'
import { ErrorBoundary } from '@/components/error-handling/ErrorBoundary'
import { toast } from 'sonner'
import { useIdpCapSummary, useRedraftRosterId } from '@/app/idp/hooks/useIdpTeamCap'
import { LeagueSettingsHubTab } from './tabs/LeagueSettingsHubTab'
import type { SubPanelContext } from './components/LeagueSettingsSubPanels'
import { RedraftTab } from './tabs/RedraftTab'
import { RedraftStandingsPlayoffsView } from './tabs/redraft/RedraftStandingsPlayoffsView'
import { CanonicalRedraftScheduleTab } from './tabs/redraft/CanonicalRedraftScheduleTab'
import { KeeperSelectionTab } from './tabs/KeeperSelectionTab'
import { BestBallTab } from './tabs/BestBallTab'
import { GuillotineTab } from './tabs/GuillotineTab'
import { ImportedGuillyTab } from './tabs/ImportedGuillyTab'
import { guillyTabKind } from '@/lib/guillotine/importedGuillyView'
import { isBestBallLeagueRow } from '@/lib/core-app/leagueBestBall'
import { leagueWithoutOpponentsTab, withoutScheduleTab, withZombieScheduleTab } from '@/lib/league/scheduleTabAvailability'
import { ImportedGuillyChopCard } from '@/components/league/ImportedGuillyChopCard'
import { DynastyHome } from './tabs/DynastyHome'
import { SurvivorHome } from '@/components/survivor/SurvivorHome'
import { PirateHome } from '@/components/pirate/PirateHome'
import { PirateActionLauncher } from '@/components/pirate/PirateActionLauncher'
import { hasPirateSurface } from '@/lib/pirate/surface'
import { PirateWeekSummary } from '@/components/pirate/PirateWeekSummary'
import { SurvivorLeagueDeepLinkPanel } from '@/components/survivor/SurvivorLeagueDeepLinkPanel'
import { SurvivorFirstEntryModal } from '@/components/survivor/SurvivorFirstEntryModal'
import { SurvivorIdolRevealModal } from '@/components/survivor/SurvivorIdolRevealModal'
import { BigBrotherFirstEntryModal } from '@/components/big-brother/BigBrotherFirstEntryModal'
import { IDPFirstEntryModal } from '@/components/idp/IDPFirstEntryModal'
import { BigBrotherHome } from '@/components/big-brother/BigBrotherHome'
import { BigBrotherCommandDashboard } from '@/components/big-brother/BigBrotherCommandDashboard'
import { SalaryCapHome } from '@/components/salary-cap/SalaryCapHome'
import { SALARY_CAP_TABS, SALARY_CAP_TAB_ALIASES, isSalaryCapWorkspaceLeague, salaryCapViewForTab } from '@/lib/salary-cap/workspaceTabs'
import IDPHome from '@/components/idp/IDPHome'
import { DevyFirstEntryModal } from '@/components/devy/DevyFirstEntryModal'
import { GuillotineFirstEntryModal } from '@/components/guillotine/GuillotineFirstEntryModal'
import { LeagueClipOverlayHost } from '@/components/league/LeagueClipOverlayHost'
import { useLanguage } from '@/components/i18n/LanguageProviderClient'
import { ZombieHome } from '@/components/zombie/ZombieHome'
import type { C2CConfigClient } from '@/lib/c2c/c2cUiLabels'
import { c2cScoreModeChip, c2cSportPairShort } from '@/lib/c2c/c2cUiLabels'
import { RenewLeagueBanner } from '@/components/league/RenewLeagueBanner'
import { ShadowLeagueBanner } from '@/components/league/ShadowLeagueBanner'
import { PostCreateSetupGuideBanner } from '@/components/league/PostCreateSetupGuideBanner'
import { CommissionerSetupChecklist } from '@/components/league/CommissionerSetupChecklist'
import { importedPlatformLabel, isNativePlatform } from '@/lib/dashboard/platform-label'
import { campusSport } from '@/lib/c2c/campusLineup'
import { LeagueConceptIntroGate } from '@/components/league/LeagueConceptIntroGate'
import {
  chooseWelcomeIntro,
  firstEntryIntroKinds,
  markFirstEntryIntrosSeen,
  shouldStartPostCreateWelcome,
  stripPostCreateHandoff,
  type FirstEntryIntroKind,
} from '@/lib/league/post-create-welcome'
import { leagueJoinUrl } from '@/lib/league/league-invite-link'
import { useMyLeaguesRailCollapse } from '@/hooks/useMyLeaguesRailCollapse'
import { SpecialtyLeagueAtmosphere } from '@/components/league-atmosphere/SpecialtyLeagueAtmosphere'
import { useGuillotineAtmosphere } from '@/components/league-atmosphere/useGuillotineAtmosphere'
import { isGuillotineAtmosphereLeague } from '@/lib/guillotine/guillotineAtmosphere'
import { GUILLY_MATCHUP_ALIASES, importedPlayoffStartWeek, nativeLeagueLandingTab, nativeLeaguePhase } from '@/lib/league/nativeLeagueNavigation'
import { TournamentIntroVideoOverlay } from '@/components/tournament/TournamentIntroVideoOverlay'
import {
  SpecialtyLeagueHomeHero,
  type TournamentHeroContext,
} from '@/components/league-home/SpecialtyLeagueHomeHero'
import { NflRedraftLeagueHomeDashboard } from '@/components/league-home/NflRedraftLeagueHomeDashboard'
import { DevyLeagueHomeHero } from '@/components/devy/DevyLeagueHomeHero'
import { applyMatchupPrimaryTab, shouldUseMatchupInsteadOfDraft } from '@/lib/matchup-center/tabTransition'
import { MatchupTabContainer } from '@/components/matchup-center/MatchupTabContainer'
import { FinanceTab } from '@/components/league-finance/FinanceTab'
import { SportAwareWaiverWire } from '@/components/waiver-wire/SportAwareWaiverWire'
import {
  buildLeagueSummaryLine,
  formatConceptLabel,
  draftTypeToShow,
  formatDraftTypeLabel,
  formatScoringPresetLabel,
  leagueAvatarSrc,
  readLeagueTimezone,
} from './components/league-settings-modal-utils'

const leagueShellNavMessages = defineMessages({
  en: {
    sections: "League sections",
  },
  es: {
    sections: "Secciones de la liga",
  },
})

export type SleeperMemberMap = Record<string, { display_name: string; avatar: string | null }>

export type LeagueShellLeague = League & {
  teams: LeagueTeam[]
  invites: LeagueInvite[]
  rosters?: { platformUserId: string; faabRemaining: number | null; waiverPriority: number | null }[]
}

function weekFromLeagueSettings(settings: unknown): number | null {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return null
  const o = settings as Record<string, unknown>
  const w = o.currentWeek ?? o.current_week ?? o.week
  if (typeof w === 'number' && Number.isFinite(w)) return w
  if (typeof w === 'string') {
    const n = parseInt(w, 10)
    return Number.isFinite(n) ? n : null
  }
  return null
}

function prismaLeagueToUserLeague(
  l: SidebarLeague<League>,
  extra?: { draftDate?: string | null; redraftCurrentWeek?: number | null; tradeDeadlineWeek?: number | null },
): UserLeague {
  const sport = normalizeToSupportedSport(String(l.sport)) ?? DEFAULT_SPORT
  const settings = (l.settings as Record<string, unknown> | undefined) ?? undefined
  return {
    id: l.id,
    name: l.name ?? 'League',
    platform: l.platform,
    sport,
    format: l.leagueVariant ?? (l.isDynasty ? 'dynasty' : 'redraft'),
    scoring: l.scoring ?? 'Standard',
    teamCount: l.leagueSize ?? 10,
    season: l.season ?? new Date().getFullYear(),
    status: l.status ?? undefined,
    lifecycleState: l.lifecycleState,
    // Only override when a real RedraftSeason.currentWeek was resolved by the
    // caller (nflRedraftCore leagues); otherwise preserve the exact prior
    // behavior (`undefined` when settings carry no week) so non-redraft
    // league types (zombie/survivor/etc.) are unaffected.
    currentWeek: extra?.redraftCurrentWeek ?? weekFromLeagueSettings(l.settings) ?? undefined,
    isDynasty: l.isDynasty,
    settings,
    avatarUrl: l.avatarUrl ?? undefined,
    logoUrl: l.logoUrl ?? undefined,
    sleeperLeagueId: l.platform === 'sleeper' ? l.platformLeagueId : undefined,
    draftDate: extra?.draftDate ?? undefined,
    leagueVariant: l.leagueVariant ?? undefined,
    leagueType: l.leagueType ?? undefined,
    bestBallMode: l.bestBallMode ?? undefined,
    guillotineMode: l.guillotineMode ?? undefined,
    keeperPhaseActive: l.keeperPhaseActive ?? undefined,
    // The lower bracket the bracket is built from; the standings "Playoff format" card reads it.
    playoffLowerBracket: l.playoffLowerBracket ?? null,
    // The open league only: the sidebar's slim rows do not carry it. Left out, every deadline on the page read "none".
    tradeDeadlineWeek: extra?.tradeDeadlineWeek,
    isCommissioner: Boolean(l.isCommissioner),
  }
}

export type LeagueShellProps = {
  league: LeagueShellLeague
  userTeam: LeagueTeam | null
  isOwner: boolean
  /** Head commissioner or co-commissioner - controls league settings. */
  isCommissioner: boolean
  /** Head commissioner only (reset draft, co-comm management). */
  isHeadCommissioner: boolean
  /** The viewer's leagues, slimmed to what the sidebar reads (`toSidebarLeague`). */
  allLeagues: SidebarLeague<League>[]
  /** /core's rail data (this week's matchup + crest) per league in `allLeagues`. Null draws names only. */
  leagueRail?: LeagueRailData | null
  /**
   * The id the header's "Open in <platform>" link is built from, resolved on the server
   * (`linkableSourceLeagueId`). Differs from `league.platformLeagueId` only for Fantrax, where that is
   * our snapshot uuid. Omitted (undefined) → `league.platformLeagueId`, as before.
   */
  sourceLinkLeagueId?: string | null
  /** An imported Fantrax league's week by its own period dates, for the War Room and Matchup tabs. Null for every other league. */
  calendarWeek?: number | null
  playoffBracket?: PlayoffBracketStatus
  competitionTrackerEnabled?: boolean
  userId: string
  userName: string
  userImage?: string | null
  draftDateIso: string | null
  draftSetupSession?: { rounds: number; draftType?: string | null; timerSeconds: number | null } | null
  keeperSelectionOpen?: boolean
  sleeperCommissionerId: string | null
  sleeperUsersByPlatformId: SleeperMemberMap
  currentSleeperUserId: string | null
  discordConnected?: boolean
  /** The viewer's own skin (AF Pro, already plan-checked on the server). Shown only where the commissioner picked none. */
  viewerPersonalSkin?: LeagueCustomSkin | null
  /** The commissioner's pick when it is on another importer's copy of this league (lib/league/leagueCustomSkinStore.ts). */
  pickedLeagueSkin?: LeagueCustomSkin | null
  /** Deep-link prefill for league chat composer (`?zombieChimmy=`). */
  zombieChimmyPrefill?: string | null
  /** Active dispersal draft - show join/setup banner on league home. */
  dispersalDraftInProgress?: { draftId: string; status: string } | null
  /** Season snapshot for post-season manager ordering (champion first). */
  seasonSnapshot?: LeagueSeasonSnapshot | null
  /** AF-native league settings copy + standings layout (divisions / guillotine / survivor). */
  leagueDashboard: LeagueDashboardView
  /** True when user arrived from successful Create League post-create redirect. */
  createdFromLeagueCreate?: boolean
  /** Open invite panel by default on first render when true. */
  defaultShowInvite?: boolean
  /** Initial league chat selection from handoff query. */
  defaultOpenChat?: 'league' | null
  /** Reserved intro playback intent for Step 11 overlay work. */
  shouldPlayIntro?: boolean
  /** Embedded league hub mode from page-level query handoff. */
  embedMode?: boolean
}

export function LeagueShell({
  league: storedLeague,
  userTeam,
  isOwner,
  isCommissioner,
  isHeadCommissioner,
  allLeagues,
  leagueRail = null,
  sourceLinkLeagueId,
  calendarWeek = null,
  playoffBracket,
  competitionTrackerEnabled = false,
  userId,
  userName,
  userImage = null,
  draftDateIso,
  draftSetupSession = null,
  keeperSelectionOpen = false,
  sleeperCommissionerId,
  sleeperUsersByPlatformId,
  currentSleeperUserId,
  discordConnected = false,
  viewerPersonalSkin = null,
  pickedLeagueSkin = null,
  zombieChimmyPrefill = null,
  dispersalDraftInProgress = null,
  seasonSnapshot = null,
  leagueDashboard,
  createdFromLeagueCreate = false,
  defaultShowInvite = false,
  defaultOpenChat = null,
  shouldPlayIntro = false,
  embedMode = false,
}: LeagueShellProps) {
  const league = useMemo(() => normalizeBigBrotherShellLeague(storedLeague), [storedLeague])
  const zombieLeague = isZombieLeagueLike(league)
  // Each league type wears its own colours on this page (lib/league/leagueTypeSkin.ts). Zombie is
  // decided by the page's own wider predicate, so a league it treats as zombie is never skinned as
  // something else.
  const leagueSkin = zombieLeague ? 'zombie' : resolveLeagueSkin(league)
  const leagueSkinSport = leagueSkin === 'redraft' ? redraftSkinSport(league.sport) : undefined
  // The look the commissioner picked, layered over the type's skin (lib/league/leagueCustomSkin.ts).
  // The concept's own art is handed to the stylesheet as --lcs-art so the skin restyles it, never swaps it.
  // A manager can turn picked skins off for themselves (hooks/useLeagueSkinsHidden.ts); the type's own look stays.
  const [leagueSkinsHidden] = useLeagueSkinsHidden()
  const leagueCustomSkin = resolveShownSkin({
    hidden: leagueSkinsHidden,
    leagueSkin: readLeagueCustomSkin(league.settings) ?? pickedLeagueSkin,
    personalSkin: viewerPersonalSkin,
  })
  const leagueCustomSkinFont = leagueCustomSkin ? LEAGUE_CUSTOM_SKIN_COPY[leagueCustomSkin].fontHref : null
  const leagueCustomSkinStyle = leagueCustomSkin
    ? ({ '--lcs-art': `url('${leagueConceptArtUrl(league)}')` } as CSSProperties)
    : undefined
  const router = useRouter()
  const pathname = usePathname()
  // Server props own the league name, format and joined seats. Refresh after saves and when
  // returning from an invite, rather than leaving the original page snapshot on screen.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let pendingSave = false
    let alive = true
    void primeDeployBaseline()
    const refresh = () => {
      if (document.visibilityState === 'hidden') return
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (document.querySelector('input:focus, textarea:focus, select:focus')) return
        // A save the reader just made refreshes unconditionally; focus, visibility and the
        // timer go through the deploy guard, because after a deploy a refresh is a full
        // page reload landing on the reader's next tap (lib/core-app/deployGuard).
        if (pendingSave) {
          pendingSave = false
          router.refresh()
          return
        }
        void refreshInBackground(() => {
          if (alive) router.refresh()
        })
      }, 600)
    }
    const backgroundRefresh = () => refresh()
    const saved = (event: Event) => {
      if ((event as CustomEvent<{ leagueId?: string }>).detail?.leagueId === league.id) { pendingSave = true; refresh() }
    }
    const onBlur = () => { if (pendingSave) refresh() }
    document.addEventListener('focusout', onBlur)
    window.addEventListener('af:league-settings-saved', saved)
    window.addEventListener('focus', backgroundRefresh)
    document.addEventListener('visibilitychange', backgroundRefresh)
    const interval = setInterval(() => {
      // 🛑 The matchup screens poll their own scores every 30s during a game. While one is polling it
      // claims the route (components/core-app/routeRefreshClaim), and this timer stands down: it
      // re-rendered the whole league page on the server on the same beat, for nothing the screen
      // showed (measured 2026-11-23 during MNF). Saves, focus and returning to the tab still refresh.
      if (routeRefreshClaimed()) return
      if (isNativePlatform(league.platform) && !document.querySelector('input:focus, textarea:focus, select:focus')) refresh()
    }, 30000)
    return () => {
      alive = false
      clearTimeout(timer)
      clearInterval(interval)
      window.removeEventListener('af:league-settings-saved', saved)
      window.removeEventListener('focus', backgroundRefresh)
      document.removeEventListener('visibilitychange', backgroundRefresh)
      document.removeEventListener('focusout', onBlur)
    }
  }, [league.id, league.platform, router])
  // Use a league-specific storage key so league and dashboard have independent collapse states.
  // Start with room for league controls; the league switcher remains one click away.
  const myLeaguesRail = useMyLeaguesRailCollapse({
    storageKey: 'af-league-myleagues-rail-collapsed',
    defaultCollapsed: true,
  })
  const searchParams = useSearchParams()
  const openChatQuery = searchParams?.get('openChat') ?? null
  const initialOpenChat = useMemo(
    () => defaultOpenChat ?? normalizeOpenChatQueryParam(openChatQuery) ?? 'league',
    [defaultOpenChat, openChatQuery],
  )
  // League details open on demand; chat remains available through Chimmy.
  const leagueProgress = useLeagueProgress(league.id)
  const [desktopChatOpen, setDesktopChatOpen] = useState<boolean>(false)
  useEffect(() => {
    if (openChatQuery != null) setDesktopChatOpen(true)
  }, [openChatQuery])
  const { rosterId: capRosterId } = useRedraftRosterId(league.id)
  const { summary: capSummary } = useIdpCapSummary(league.id, capRosterId)
  const idpCapEnabled = Boolean(capSummary)
  const { t } = useLanguage()
  const nativeWorkspace = isNativePlatform(league.platform)
  const nativePhase = nativeWorkspace ? nativeLeaguePhase(league) : null
  const nativeDraftDone = nativePhase !== null && nativePhase !== 'Setup' && nativePhase !== 'Draft'
  const shouldUseMatchupPrimary = nativeWorkspace ? nativeDraftDone : shouldUseMatchupInsteadOfDraft(league)
  const isPredraftLifecycle = useMemo(() => {
    const state = String(league.lifecycleState ?? '').trim().toLowerCase()
    return state === 'pre_draft' || state === 'predraft' || state === 'draft_setup' || state === 'setup'
  }, [league.lifecycleState])
  const nflRedraftCore = useMemo(
    () =>
      isNflRedraftCoreDashboardLeague({
        sport: league.sport,
        leagueType: league.leagueType,
        isDynasty: league.isDynasty,
        leagueVariant: league.leagueVariant,
        bestBallMode: league.bestBallMode,
        guillotineMode: league.guillotineMode,
        keeperPhaseActive: league.keeperPhaseActive,
      }),
    [
      league.sport,
      league.leagueType,
      league.isDynasty,
      league.leagueVariant,
      league.bestBallMode,
      league.guillotineMode,
      league.keeperPhaseActive,
    ],
  )

  // The real "current week" — and whether the league has actually completed
  // its draft — for an nflRedraftCore league lives on `RedraftSeason`, not
  // `League.settings`/`lifecycleState`. Fetch it once the league resolves as
  // redraft-core so Roster/Matchups/Standings default to the active week
  // instead of week 1, and so League Home can tell a genuinely pre-draft
  // league (no `RedraftSeason` row yet — `syncCompletedDraftToRedraftSeason`
  // only creates one after the draft finalizes) apart from an in-season one.
  // Every league that plays on AllFantasy keeps its week there too, in any sport or format
  // (`leagueWeekIsOnSeasonRow`): without it an NBA or dynasty league's home read "Week —".
  const weekOnSeasonRow = leagueWeekIsOnSeasonRow({
    sport: league.sport,
    leagueType: league.leagueType,
    isDynasty: league.isDynasty,
    leagueVariant: league.leagueVariant,
    bestBallMode: league.bestBallMode,
    guillotineMode: league.guillotineMode,
    keeperPhaseActive: league.keeperPhaseActive,
    platform: league.platform,
  })
  const [redraftSeason, setRedraftSeason] = useState<RedraftSeasonClient | null>(null)
  useEffect(() => {
    if (!weekOnSeasonRow) {
      setRedraftSeason(null)
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const season = await fetchRedraftSeason(league.id)
        if (!cancelled) setRedraftSeason(season)
      } catch {
        if (!cancelled) setRedraftSeason(null)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [weekOnSeasonRow, league.id])
  const redraftCurrentWeek = redraftSeason?.currentWeek ?? null
  const hasActiveRedraftSeason = redraftSeason != null
  // The redraft header's season track (NativeLeagueWorkspace → RedraftSeasonTrack). Only the league's
  // own numbers: the RedraftSeason row when one is loaded, else the commissioner's chosen playoff week
  // (never the sport default) and the trade-deadline column. A missing value drops its marker. ESPN and Fantrax
  // imports hold a playoff week of 14 that nobody chose, so theirs comes from the host's own settings.
  const hostPlayoffWeek = importedPlayoffStartWeek(league)
  const redraftSeasonFacts = useMemo(
    () => ({
      totalWeeks: redraftSeason?.totalWeeks ?? null,
      playoffStartWeek: hostPlayoffWeek !== undefined ? hostPlayoffWeek : redraftSeason?.playoffStartWeek ?? readChosenPlayoffStartWeek(league),
      tradeDeadlineWeek: leagueDeadlineWeek(league),
      // A RedraftSeason row is only created once the draft finalizes (see the note above).
      ...(redraftSeason ? { draftComplete: true } : {}),
    }),
    [redraftSeason, league, hostPlayoffWeek],
  )

  /*
   * Every league opens in the one workspace (NativeLeagueWorkspace) since 2026-11-22: native and imported leagues
   * looked like two different products. `nativeWorkspace` still means HOSTED ON AF and still gates the native-only
   * screens and settings; `workspaceShell` is about chrome only. An imported league embedded in the dashboard iframe
   * keeps the older shell, so /core's embed is unchanged.
   */
  const workspaceShell = nativeWorkspace || !embedMode
  // An imported Guilly league (lib/guillotine/importedGuillyView.ts): its tab reads the provider's scores, not
  // our chop engine. Most imports carry only `leagueType: 'guillotine'`, which the native gate below never read.
  const guillyTab = guillyTabKind(league, nativeWorkspace)
  // Guillotine and Survivor teams have no weekly opponent, so there is no schedule: this names the tab that shows
  // their week instead, and Schedule is left out (lib/league/scheduleTabAvailability.ts).
  const noOpponentsTab = leagueWithoutOpponentsTab(league, nativeWorkspace)
  const [nativeChimmyOpen, setNativeChimmyOpen] = useState(false)
  // Best ball audit item A (2026-12-03): a league whose best ball rules forbid trades (native Classic) shows no
  // Trades / Trade ideas tab — both opened onto a screen where nothing could be done. lib/bestball/bestBallTradeTabs.ts.
  const bestBallNoTrades = useMemo(() => bestBallTradesClosed(league), [league])
  const allTabDefs = useMemo(() => {
    if (nflRedraftCore) {
      const core: TabDef[] = [
        { id: 'home', label: 'Home' },
        // Decision OS + Live draft cockpit + Legacy engines were previously
        // only reachable on NON-core (general/imported) leagues — core NFL
        // redraft leagues had no path to them at all. Same render cases, same
        // engines (league-pulse, manager-intelligence, /api/league/history,
        // /api/draft/intel), now reachable per league here too.
        { id: 'decide', label: 'Decide' },
        ...(nativeWorkspace ? [{ id: 'trade_ideas', label: 'Trade ideas' }] : []),
        ...(workspaceShell ? [{ id: 'my_career', label: 'Your career' }, { id: 'league_rankings', label: 'Rankings' }] : []),
        { id: 'ai_coaching', label: 'Chimmy Coaching' },
        { id: 'draft', label: 'Draft' },
        { id: 'draft_intel', label: 'Live Intel' },
        { id: 'roster', label: 'My Team' },
        { id: 'matchups', label: 'Matchups' },
        ...(league.leagueType === 'pirate' || league.leagueVariant === 'pirate' ? [{ id: 'pirate', label: 'Pirate Deck' }] : []),
        { id: 'schedule', label: 'Schedule' },
        { id: 'players', label: 'Players' },
        { id: 'waivers', label: 'Waivers' },
        { id: 'trades', label: 'Trades' },
        { id: 'standings', label: 'Standings' },
        { id: 'legacy', label: 'Legacy' },
        { id: 'war_room', label: 'War Room' },
        { id: 'league_chat', label: 'League Chat' },
        // Sleeper's League → Activity and News (owner's page review, 2026-11-17). Both land in the
        // League group (components/decide/leagueTabGroups.ts sends unknown ids there).
        { id: 'activity', label: 'Activity' },
        { id: 'news', label: 'News' },
      ]
      if (isCommissioner) core.push({ id: 'commissioner', label: 'Commissioner' })
      // Native leagues: Settings is the Sleeper-style League Settings page (?view=settings), for
      // members too (read-only). Elsewhere redraft Settings stays modal-driven.
      if (isCommissioner) core.push({ id: 'settings', label: '⚙ Settings' })
      else if (nativeWorkspace) core.push({ id: 'settings', label: '⚙ Settings' })
      // League home leads every league in the workspace, imported ones too (2026-11-22): one Overview for all.
      if (workspaceShell) core.unshift({ id: 'native_home', label: 'League home' })
      return localizeLeagueTabs(core, t).filter((tab) => tab.id !== 'settings' || nativeWorkspace).map((tab) => {
        if (tab.id === 'roster') return { ...tab, label: 'My Team' }
        if (tab.id === 'players') return { ...tab, label: 'Players' }
        if (tab.id === 'trades') return { ...tab, label: 'Trades' }
        if (tab.id === 'league' && isCommissioner) return { ...tab, label: 'Commissioner Hub' }
        return tab
      })
    }

    let base = getLeagueTabsForViewer(String(league.sport), isCommissioner)
    if (nativeWorkspace && !base.some(tab => tab.id === 'draft')) base.push({ id: 'draft', label: 'Draft HQ' })
    if (league.bestBallMode) {
      const idx = base.findIndex((t) => t.id === 'redraft')
      const bb = { id: 'bestball', label: 'Best Ball' }
      base = idx >= 0 ? [...base.slice(0, idx + 1), bb, ...base.slice(idx + 1)] : [bb, ...base]
    }
    if (guillyTab) {
      const idx = base.findIndex((t) => t.id === 'redraft')
      const g = { id: 'guillotine', label: 'Chop' }
      base = idx >= 0 ? [...base.slice(0, idx + 1), g, ...base.slice(idx + 1)] : [g, ...base]
    }
    if (league.leagueType === 'pirate' || league.leagueVariant === 'pirate') {
      const idx = base.findIndex((tab) => tab.id === 'redraft')
      const pirate = { id: 'pirate', label: 'Pirate Deck' }
      base = idx >= 0 ? [...base.slice(0, idx + 1), pirate, ...base.slice(idx + 1)] : [pirate, ...base]
    }
    if (league.leagueVariant === 'survivor') {
      const idx = base.findIndex((t) => t.id === 'redraft')
      const core: TabDef[] = [
        { id: 'survivor', label: 'Island' },
        { id: 'survivor_tribal', label: 'Tribal' },
        { id: 'survivor_challenges', label: 'Challenges' },
        { id: 'survivor_chimmy', label: 'League Guide' },
        { id: 'survivor_exile', label: 'Exile' },
        { id: 'survivor_jury', label: 'Jury' },
      ]
      const command: TabDef[] = isCommissioner
        ? [{ id: 'survivor_command', label: 'Command' }]
        : []
      const block = [...core, ...command]
      base = idx >= 0 ? [...base.slice(0, idx + 1), ...block, ...base.slice(idx + 1)] : [...block, ...base]
    }
    if (zombieLeague) {
      const idx = base.findIndex((t) => t.id === 'redraft')
      const z = { id: 'zombie', label: 'Zombie' }
      base = idx >= 0 ? [...base.slice(0, idx + 1), z, ...base.slice(idx + 1)] : [z, ...base]
      // Only football's list has a Schedule tab; a Zombie league has opponents to list in every sport.
      base = withZombieScheduleTab(base)
    }
    if (league.leagueVariant === 'big_brother') {
      const idx = base.findIndex((t) => t.id === 'redraft')
      const core: TabDef[] = [
        { id: 'big_brother', label: 'Big Brother' },
        { id: 'bb_hoh', label: 'HOH' },
        { id: 'bb_veto', label: 'Veto' },
        { id: 'bb_voting', label: 'Voting' },
        { id: 'bb_jury', label: 'Jury' },
        { id: 'bb_twists', label: 'Twists' },
        { id: 'bb_history', label: 'History' },
      ]
      const command: TabDef[] = isCommissioner ? [{ id: 'bb_command', label: 'Command' }] : []
      const block = [...core, ...command]
      base = idx >= 0 ? [...base.slice(0, idx + 1), ...block, ...base.slice(idx + 1)] : [...block, ...base]
    }
    // Salary Cap had no tabs at all, so its screens were unreachable (lib/salary-cap/workspaceTabs.ts says why).
    if (isSalaryCapWorkspaceLeague(league)) {
      const idx = base.findIndex((t) => t.id === 'redraft')
      const block: TabDef[] = SALARY_CAP_TABS.map(({ id, label }) => ({ id, label }))
      base = idx >= 0 ? [...base.slice(0, idx + 1), ...block, ...base.slice(idx + 1)] : [...block, ...base]
    }
    if (isIdpLeagueVariant(league.leagueVariant)) {
      /*
       * Case-insensitive because production stores `DYNASTY_IDP`, and the exact-match comparison
       * this replaces (`=== 'dynasty_idp'`) never fired for any of the ten IDP leagues.
       *
       * Defense Hub rides the same predicate: it is only meaningful where the league prices
       * defenders, and on a league that does not roster them it would render an empty page with
       * a confident title.
       */
      const idx = base.findIndex((t) => t.id === 'redraft')
      const idp = { id: 'idp', label: 'IDP' }
      const hub = { id: 'defense_hub', label: 'Defense Hub' }
      base = idx >= 0 ? [...base.slice(0, idx + 1), idp, hub, ...base.slice(idx + 1)] : [idp, hub, ...base]
    }
    if (league.leagueType === 'keeper' && league.keeperPhaseActive) {
      base = [{ id: 'keeper', label: 'Keepers' }, ...base]
    }
    // One shared predicate (lib/league/isDynastyLeague.ts): this used to read `leagueType` only, exact case.
    if (isDynastyLeague(league)) {
      if (!base.some(tab => tab.id === 'waivers')) {
        const at = base.findIndex(tab => ['team', 'roster', 'squad'].includes(tab.id)) + 1
        base = [...base.slice(0, at), { id: 'waivers', label: 'Waivers' }, ...base.slice(at)]
      }
      // Football's compact tab list omits scores. Other sports may already have it.
      if (!base.some(tab => tab.id === 'scores')) {
        const at = base.findIndex(tab => tab.id === 'matchups' || tab.id === 'matchup') + 1
        base = [...base.slice(0, at), { id: 'scores', label: 'Live scores' }, ...base.slice(at)]
      }
      const idx = base.findIndex((t) => t.id === 'redraft')
      const dynastyTabs: TabDef[] = [
        { id: 'dynasty', label: 'Dynasty' },
        { id: 'dynasty_taxi', label: 'Taxi' },
        { id: 'dynasty_picks', label: 'Picks' },
        // The Devy home had no tab (lib/devy/workspaceTab.ts says why): a Devy league's pipeline sits with its dynasty tabs.
        ...(isDevyWorkspaceLeague(league) ? [{ ...DEVY_TAB }] : []),
      ]
      base = idx >= 0 ? [...base.slice(0, idx + 1), ...dynastyTabs, ...base.slice(idx + 1)] : [...dynastyTabs, ...base]
    }
    const withSettings = [...base, { id: 'settings', label: 'Settings' }]
    // Broadcast Deck redesign, slice 1: "Decide" — the Decision-OS-first landing
    // view — is prepended AFTER matchup-primary reordering so it is always the
    // first tab (and therefore the default landing) for general/imported leagues.
    // Deep links (?view=…) still land on their requested tab via leagueTabSync.
    return [
      ...(workspaceShell ? [{ id: 'native_home', label: 'League home' }] : []),
      { id: 'decide', label: 'Decide' },
      ...(nativeWorkspace ? [{ id: 'trade_ideas', label: 'Trade ideas' }] : []),
      ...(workspaceShell ? [{ id: 'my_career', label: 'Your career' }, { id: 'league_rankings', label: 'Rankings' }] : []),
      // Slice 4: live Sleeper draft cockpit. Grouped under Draft by the group
      // bar; renders honest unlinked/no-draft states when there's nothing live.
      { id: 'draft_intel', label: 'Live Intel' },
      ...localizeLeagueTabs(applyMatchupPrimaryTab(withSettings, shouldUseMatchupPrimary), t),
      // Slice 3: full-chain league history (LegacyHome). Appended for every
      // general/imported league; the group bar surfaces it as the Legacy group.
      { id: 'legacy', label: 'Legacy' },
      // Sleeper's League → Activity and News, for every general/imported league (League group).
      { id: 'activity', label: 'Activity' },
      { id: 'news', label: 'News' },
    ]
  }, [
    nativeWorkspace,
    workspaceShell,
    nflRedraftCore,
    league.sport,
    league.leagueType,
    zombieLeague,
    league.isDynasty,
    league.keeperPhaseActive,
    league.bestBallMode,
    league.guillotineMode,
    league.leagueVariant,
    guillyTab,
    isCommissioner,
    shouldUseMatchupPrimary,
    t,
  ])
  const historyRequested = (searchParams?.get('view') ?? searchParams?.get('tab'))?.trim().toLowerCase() === 'history'
  const tabDefs = useMemo(() => {
    const tabs = [...withoutScheduleTab(withoutClosedTradeTabs(allTabDefs, bestBallNoTrades), noOpponentsTab)]
    if (competitionTrackerEnabled && !tabs.some(tab => tab.id === 'tracker')) tabs.push({ id: 'tracker', label: 'Tracker' })
    if (!historyRequested || tabs.some((tab) => tab.id === 'history')) return tabs
    return [...tabs, { id: 'history', label: 'History' }]
  }, [allTabDefs, bestBallNoTrades, noOpponentsTab, historyRequested, competitionTrackerEnabled])
  const tabIdSet = useMemo(() => new Set(tabDefs.map((tab) => tab.id)), [tabDefs])
  const nativeEntryTab = nativeWorkspace ? nativeLeagueLandingTab(tabDefs, nativeDraftDone, keeperSelectionOpen) : null
  const defaultTab = nativeEntryTab ?? tabDefs[0]?.id ?? 'draft'
  const [activeTab, setActiveTab] = useState<string>(() => (historyRequested ? 'history' : defaultTab))
  // "Fine-tune your league" (Simplify Phase 2): opened from the Draft tab's door, shown in the Draft tab's place.
  const [fineTuneOpen, setFineTuneOpen] = useState(false)
  useEffect(() => {
    setFineTuneOpen(false)
  }, [activeTab, league.id])
  const [rosterLegalityIssueCount, setRosterLegalityIssueCount] = useState(0)
  const guillotineLandingApplied = useRef(false)
  const survivorLandingApplied = useRef(false)
  const pirateLandingApplied = useRef(false)
  const zombieLandingApplied = useRef(false)
  const bigBrotherLandingApplied = useRef(false)
  const predraftLandingApplied = useRef(false)
  // Set once the viewer explicitly picks a tab (click or deep-link). Auto-landing
  // defaults below must not clobber an explicit choice - otherwise a late
  // hydration/searchParams render can bounce the user off (e.g.) the War Room tab.
  const userPickedTabRef = useRef(false)
  // The ?view= value this shell itself last wrote from activeTab. The URL->tab effect ignores this
  // echo so it never fights the tab->URL effect (the Draft/League flicker). External deep-links /
  // back-forward carry a different value and are still honored. See lib/league/leagueTabSync.
  const lastSyncedViewRef = useRef<string | null>(null)
  const pendingIncomingTabRef = useRef<string | null>(null)

  useEffect(() => {
    guillotineLandingApplied.current = false
    survivorLandingApplied.current = false
    pirateLandingApplied.current = false
    zombieLandingApplied.current = false
    bigBrotherLandingApplied.current = false
    predraftLandingApplied.current = false
    userPickedTabRef.current = false
    lastSyncedViewRef.current = null
    pendingIncomingTabRef.current = null
  }, [league.id])

  /** Explicit tab selection (user click). Records the choice so auto-landing
   * defaults below stop firing, then updates the active tab. */
  /*
   * Chat is not a tab (owner, 2026-11-28: "chat should not be a tab, it should remain in the chat bubble").
   * Anything that asks for the `league_chat` tab — a League home row, the activity card, a deep link — opens
   * the chat bubble on this league instead, and the screen stays where it was.
   */
  const openLeagueChatBubble = useCallback(() => {
    window.dispatchEvent(new CustomEvent(COMMS_OPEN_EVENT, { detail: { tab: 'league', leagueId: league.id } }))
  }, [league.id])
  // Another tab unmounts Fine-tune: with an unsaved change open, ask first, as its own Back does.
  const selectScreenTab = useCallback(
    (t: string) => {
      if (t === 'league_chat' && workspaceShell) {
        openLeagueChatBubble()
        return
      }
      const tab = resolveSportTab(t, tabIdSet)
      if (tab !== activeTab && !confirmLeaveFineTune()) return
      setActiveTab(tab)
    },
    [workspaceShell, openLeagueChatBubble, activeTab, tabIdSet],
  )
  const handleUserTabChange = useCallback(
    (t: string) => {
      if (t === 'league_chat' && workspaceShell) {
        openLeagueChatBubble()
        return
      }
      const tab = resolveSportTab(t, tabIdSet)
      if (tab !== activeTab && !confirmLeaveFineTune()) return
      userPickedTabRef.current = true
      pendingIncomingTabRef.current = null
      setActiveTab(tab)
    },
    [workspaceShell, openLeagueChatBubble, activeTab, tabIdSet],
  )
  // A `?view=league_chat` link (or a remembered tab) lands on League home with the bubble open.
  useEffect(() => {
    if (activeTab !== 'league_chat' || !workspaceShell) return
    openLeagueChatBubble()
    setActiveTab(tabDefs.some((tab) => tab.id === 'native_home') ? 'native_home' : tabDefs[0]?.id ?? 'home')
  }, [activeTab, workspaceShell, openLeagueChatBubble, tabDefs])

  useEffect(() => {
    setRosterLegalityIssueCount(0)
  }, [league.id])

  useEffect(() => {
    const handler = (e: Event) => {
      const ce = e as CustomEvent<{ leagueId?: string; count?: number }>
      if (ce.detail?.leagueId !== league.id) return
      const n = ce.detail?.count
      setRosterLegalityIssueCount(typeof n === 'number' && n > 0 ? Math.min(99, n) : 0)
    }
    window.addEventListener('af-roster-legality', handler as EventListener)
    return () => window.removeEventListener('af-roster-legality', handler as EventListener)
  }, [league.id])

  useEffect(() => {
    const ids = new Set(tabDefs.map((t) => t.id))
    setActiveTab((prev) => (ids.has(prev) ? prev : defaultTab))
  }, [tabDefs, defaultTab])

  const nflMatchupLandingApplied = useRef(false)
  const nflMatchupLandingDeepLinkSeen = useRef(false)
  useEffect(() => {
    nflMatchupLandingApplied.current = false
    nflMatchupLandingDeepLinkSeen.current = false
  }, [league.id])

  /** NFL redraft in-season default: Matchups tab once per visit when no ?view= deep link. */
  useEffect(() => {
    const deepLink = searchParams?.get('view') ?? searchParams?.get('tab')
    if (deepLink?.trim()) nflMatchupLandingDeepLinkSeen.current = true
  }, [league.id, searchParams])

  useEffect(() => {
    const deepLink = searchParams?.get('view') ?? searchParams?.get('tab')
    if (userPickedTabRef.current) return
    if (deepLink?.trim() || nflMatchupLandingDeepLinkSeen.current) return
    if (tabDefs[0]?.id === 'native_home') return
    if (!nflRedraftCore || !shouldUseMatchupPrimary || nflMatchupLandingApplied.current) return
    const ids = new Set(tabDefs.map((t) => t.id))
    if (!ids.has('matchups')) return
    setActiveTab('matchups')
    nflMatchupLandingApplied.current = true
  }, [league.id, nflRedraftCore, shouldUseMatchupPrimary, tabDefs, searchParams])

  /** Non-G32 predraft leagues open on Draft/Draft Setup by default when no explicit deep link is provided. */
  useEffect(() => {
    const deepLink = searchParams?.get('view') ?? searchParams?.get('tab')
    if (userPickedTabRef.current) return
    if (deepLink?.trim()) return
    if (nflRedraftCore) return
    if (tabDefs[0]?.id === 'native_home') return
    if (!isPredraftLifecycle || predraftLandingApplied.current) return
    const ids = new Set(tabDefs.map((t) => t.id))
    if (ids.has('draft')) setActiveTab('draft')
    else if (ids.has('home')) setActiveTab('home')
    predraftLandingApplied.current = true
  }, [isPredraftLifecycle, nflRedraftCore, tabDefs, searchParams])

  /** First load per league navigation: guillotine leagues open on the Guillotine hub (once per visit). */
  useEffect(() => {
    const deepLink = searchParams?.get('view') ?? searchParams?.get('tab')
    if (deepLink?.trim()) return
    if (tabDefs[0]?.id === 'native_home') return
    if (shouldUseMatchupPrimary) return
    if (!league.guillotineMode || guillotineLandingApplied.current) return
    const ids = new Set(tabDefs.map((t) => t.id))
    if (!ids.has('guillotine')) return
    setActiveTab('guillotine')
    guillotineLandingApplied.current = true
  }, [league.id, league.guillotineMode, tabDefs, searchParams, shouldUseMatchupPrimary])

  /**
   * A Guilly league has one page for the week — Chop — and no Matchup tab (owner's decision, 2026-11-25). Anything
   * that opens the head-to-head tab there (a `?view=matchup` link, a "Matchup" tile, a remembered tab) lands on Chop.
   */
  useEffect(() => {
    if (!guillyTab || !GUILLY_MATCHUP_ALIASES.includes(activeTab)) return
    if (!tabDefs.some((tab) => tab.id === 'guillotine')) return
    setActiveTab('guillotine')
  }, [guillyTab, activeTab, tabDefs])

  /** Survivor leagues default to the Survivor hub (once per visit) when no deep link. */
  useEffect(() => {
    const deepLink = searchParams?.get('view') ?? searchParams?.get('tab')
    if (deepLink?.trim()) return
    if (tabDefs[0]?.id === 'native_home') return
    if (shouldUseMatchupPrimary) return
    if (league.guillotineMode) return
    if (league.leagueVariant !== 'survivor' || survivorLandingApplied.current) return
    const ids = new Set(tabDefs.map((t) => t.id))
    if (!ids.has('survivor')) return
    setActiveTab('survivor')
    survivorLandingApplied.current = true
  }, [league.id, league.leagueVariant, league.guillotineMode, tabDefs, searchParams, shouldUseMatchupPrimary])

  /** Pirate leagues open on their protection and claim deck. */
  useEffect(() => {
    const deepLink = searchParams?.get('view') ?? searchParams?.get('tab')
    if (nativeEntryTab || deepLink?.trim() || pirateLandingApplied.current || userPickedTabRef.current) return
    if (league.leagueType !== 'pirate' && league.leagueVariant !== 'pirate') return
    if (!tabDefs.some((tab) => tab.id === 'pirate')) return
    setActiveTab('pirate')
    pirateLandingApplied.current = true
  }, [league.id, league.leagueType, league.leagueVariant, tabDefs, searchParams, nativeEntryTab])

  /** Zombie leagues default to the Zombie hub (once per visit) when no deep link. */
  useEffect(() => {
    const deepLink = searchParams?.get('view') ?? searchParams?.get('tab')
    if (deepLink?.trim()) return
    if (tabDefs[0]?.id === 'native_home') return
    if (shouldUseMatchupPrimary) return
    if (league.guillotineMode) return
    if (!zombieLeague || zombieLandingApplied.current) return
    // An imported league has no outbreak board (lib/zombie/importedZombieNote.ts): open on its usual tab.
    if (!nativeWorkspace) return
    const ids = new Set(tabDefs.map((t) => t.id))
    if (!ids.has('zombie')) return
    setActiveTab('zombie')
    zombieLandingApplied.current = true
  }, [league.id, league.leagueVariant, league.guillotineMode, tabDefs, searchParams, shouldUseMatchupPrimary, zombieLeague, nativeWorkspace])

  /** Big Brother leagues default to the Big Brother hub. */
  useEffect(() => {
    const deepLink = searchParams?.get('view') ?? searchParams?.get('tab')
    if (deepLink?.trim()) return
    if (tabDefs[0]?.id === 'native_home') return
    if (shouldUseMatchupPrimary) return
    if (league.leagueVariant !== 'big_brother' || bigBrotherLandingApplied.current) return
    const ids = new Set(tabDefs.map((t) => t.id))
    if (!ids.has('big_brother')) return
    setActiveTab('big_brother')
    bigBrotherLandingApplied.current = true
  }, [league.id, league.leagueVariant, tabDefs, searchParams, shouldUseMatchupPrimary])

  /** IDP leagues default to the IDP hub. */
  const idpLandingApplied = useRef(false)
  useEffect(() => {
    const deepLink = searchParams?.get('view') ?? searchParams?.get('tab')
    if (deepLink?.trim()) return
    if (tabDefs[0]?.id === 'native_home') return
    if (shouldUseMatchupPrimary) return
    if (league.leagueVariant !== 'idp' && league.leagueVariant !== 'dynasty_idp') return
    if (idpLandingApplied.current) return
    const ids = new Set(tabDefs.map((t) => t.id))
    if (!ids.has('idp')) return
    setActiveTab('idp')
    idpLandingApplied.current = true
  }, [league.id, league.leagueVariant, tabDefs, searchParams, shouldUseMatchupPrimary])

  useEffect(() => {
    const view = searchParams?.get('view')
    const tabParam = searchParams?.get('tab')
    const raw = view ?? tabParam
    if (!raw?.trim()) {
      if (nativeEntryTab) {
        pendingIncomingTabRef.current = nativeEntryTab
        setActiveTab(nativeEntryTab)
      }
      return
    }
    const key = raw.trim().toLowerCase()
    // Ignore our own URL echo: if this ?view= is the value we just mirrored from activeTab,
    // re-applying it would swap activeTab<->URL every render (the Draft/League flicker). Only
    // external navigations / deep-links (a different value) drive a tab change here.
    if (!shouldApplyIncomingView(key, lastSyncedViewRef.current)) return
    const sportU = String(league.sport ?? '').toUpperCase()
    const intelligenceFallback = sportU === 'NFL' || sportU === 'NCAAF' ? 'trend' : 'players'
    const map: Record<string, string> = {
      native_home: 'native_home',
      // Broadcast Deck tabs — without these aliases, a remount or external
      // ?view=decide/legacy/… deep link silently fell through to nothing and
      // the shell snapped back to its default tab.
      decide: 'decide',
      draft_intel: 'draft_intel',
      live_intel: 'draft_intel',
      legacy: 'legacy',
      history: 'history',
      tracker: 'tracker',
      activity: 'activity',
      news: 'news',
      league_chat: 'league_chat',
      chat: 'league_chat',
      commissioner: 'commissioner',
      commish: 'commissioner',
      home: 'home',
      team: nflRedraftCore ? 'roster' : 'team',
      roster: nflRedraftCore ? 'roster' : 'team',
      squad: 'squad',
      matchup: nflRedraftCore ? 'matchups' : 'matchup',
      matchups: 'matchups',
      scores: nflRedraftCore ? 'matchups' : 'scores',
      war_room: 'war_room',
      warroom: 'war_room',
      af_war_room: 'war_room',
      ai_coaching: 'ai_coaching',
      coaching: 'ai_coaching',
      ai_coach: 'ai_coaching',
      draft: nflRedraftCore ? 'draft' : shouldUseMatchupPrimary ? 'matchup' : 'draft',
      redraft: 'redraft',
      trades: 'trades',
      league: 'league',
      players: 'players',
      waivers: 'waivers',
      settings: 'settings',
      guillotine: 'guillotine',
      pirate: 'pirate',
      guilly: 'guillotine',
      bestball: 'bestball',
      keeper: 'keeper',
      intelligence: nflRedraftCore ? 'players' : intelligenceFallback,
      trend: nflRedraftCore ? 'players' : 'trend',
      standings: 'standings',
      fixtures: 'fixtures',
      transfers: 'transfers',
      table: 'table',
      leaderboard: 'leaderboard',
      'my-picks': 'my-picks',
      schedule: 'schedule',
      survivor: 'survivor',
      island: 'survivor',
      tribal: 'survivor_tribal',
      survivor_tribal: 'survivor_tribal',
      challenges: 'survivor_challenges',
      survivor_challenges: 'survivor_challenges',
      chimmy: 'survivor_chimmy',
      survivor_chimmy: 'survivor_chimmy',
      exile: 'survivor_exile',
      survivor_exile: 'survivor_exile',
      jury: 'survivor_jury',
      survivor_jury: 'survivor_jury',
      command: 'survivor_command',
      survivor_command: 'survivor_command',
      zombie: 'zombie',
      horde: 'zombie',
      outbreak: 'zombie',
      big_brother: 'big_brother',
      bb: 'big_brother',
      bb_hoh: 'bb_hoh',
      hoh: 'bb_hoh',
      bb_veto: 'bb_veto',
      veto: 'bb_veto',
      bb_voting: 'bb_voting',
      eviction: 'bb_voting',
      bb_jury: 'bb_jury',
      bb_twists: 'bb_twists',
      twists: 'bb_twists',
      bb_history: 'bb_history',
      bb_command: 'bb_command',
      bb_commissioner: 'bb_command',
      ...SALARY_CAP_TAB_ALIASES,
      ...DEVY_TAB_ALIASES,
    }
    let target = map[key]
    if (!target) return

    // NFL/NCAAF redraft Settings opens the modal. Do not also make it the active tab,
    // or closing the modal can reintroduce ?view=settings and immediately reopen it.
    if (target === 'settings' && nflRedraftCore && !nativeWorkspace) return

    const ids = new Set(tabDefs.map((t) => t.id))
    if (key === 'team' || key === 'roster' || key === 'squad') target = resolveTeamViewTab(target, ids)
    /*
     * ⚠ WAIVERS GOES TO THE WAIVERS TAB WHERE ONE EXISTS. dc41cea0f (2026-06-23) mapped
     * `?view=waivers` to Players when it removed a Waivers tab; aed9b1977 (2026-07-02) put a Waivers
     * tab back in the core NFL redraft set, and LeagueTabs.tsx carries one per sport — but the alias
     * still pointed at Players, so every "waivers" deep link skipped the tab it named. Players (which
     * holds the waiver experience) is now only the fallback for a tab set without one.
     */
    if (target === 'waivers' && !ids.has('waivers')) target = 'players'
    // A schedule link into a league with no opponents opens the tab that shows its week (Chop, Island).
    if (target === 'schedule' && noOpponentsTab) target = noOpponentsTab
    // Soccer's Standings, Trades and Matchups are its Table, Transfers and Fixtures.
    target = resolveSportTab(target, ids)
    if (ids.has(target)) {
      userPickedTabRef.current = true
      pendingIncomingTabRef.current = target
      setActiveTab(target)
    } else {
      /*
       * ⚠ THE TAB MAY NOT EXIST *YET*. Settings and Commissioner tools join the tab list when the viewer's role
       * resolves, a render or two after mount. Without this hold the mirror effect below wrote the default tab over
       * `?view=` first, so the deep link was gone by the time its tab arrived, and the league opened on its home
       * (owner, 2026-11-19: "it resets to home"). Holding it keeps the URL; this effect re-runs on `tabDefs` and applies
       * it then. A click (handleUserTabChange) clears the hold.
       */
      pendingIncomingTabRef.current = target
    }
  }, [searchParams, tabDefs, league.sport, shouldUseMatchupPrimary, nflRedraftCore, nativeWorkspace, nativeEntryTab, noOpponentsTab])

  useEffect(() => {
    if (!searchParams) return
    const ids = new Set(tabDefs.map((t) => t.id))
    if (!ids.has(activeTab)) return
    // The incoming effect queues state; this effect still sees the previous tab in that commit.
    // Keep the requested URL intact until the queued tab is actually rendered.
    if (!shouldMirrorActiveView(activeTab, pendingIncomingTabRef.current)) return
    pendingIncomingTabRef.current = null

    // Redraft Settings is modal-driven. Do not persist it as ?view=settings,
    // because the settings deep-link effect treats that URL as "open modal".
    if (nflRedraftCore && !nativeWorkspace && activeTab === 'settings') return

    // activeTab is the single source of truth; mirror it into ?view= one-way and remember what we
    // wrote so the URL->tab effect ignores this echo (prevents the activeTab<->URL swap flicker).
    lastSyncedViewRef.current = activeTab

    const next = new URLSearchParams(searchParams?.toString() ?? '')
    if (next.get('view') === activeTab) return

    next.set('view', activeTab)
    // SHALLOW update (native history, Next 14.1+ keeps useSearchParams in sync).
    // router.replace on this force-dynamic page triggered a full RSC re-render +
    // loading.tsx remount on EVERY tab click — the shell's state (activeTab,
    // userPickedTabRef) reset mid-click and the landing/deep-link effects then
    // bounced the user to a different tab. Tab switching is pure client state;
    // the URL mirror is only for shareable deep links and back/forward.
    window.history.replaceState(null, '', `${pathname}?${next.toString()}`)
  }, [activeTab, nflRedraftCore, nativeWorkspace, pathname, searchParams, tabDefs])

  const [selectedPlayer, setSelectedPlayer] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsInitialPanel, setSettingsInitialPanel] = useState<string | null>(null)
  /*
   * Native leagues' Settings tab is the hub (LeagueSettingsHubTab), and every editor opens INSIDE it
   * (2026-12-01): a hub Edit button opens its editor in its own card; a request from outside the hub (the
   * header gear, an old `?settingsPanel=` link, the draft room's fix button, the settings modal) opens it in
   * a card at the top of the tab it belongs on (`hubDirectEditor`). The old full-screen settings center is
   * no longer mounted here.
   *
   * The Commissioner tab is the SAME hub opened on its Commissioner Hub tab (owner, 2026-12-01: the two
   * looked like different apps and repeated each other), so it shares all of this. `hubTabMemory` keeps
   * the hub tab each screen was on; leaving both screens resets it, so the next visit starts fresh.
   */
  const [hubTabMemory, setHubTabMemory] = useState<{ settings?: HubTabId; commissioner?: HubTabId }>({})
  const [hubDirectEditor, setHubDirectEditor] = useState<{ screen: 'settings' | 'commissioner'; editor: HubDirectEditor } | null>(null)
  const hubEditorNonce = useRef(0)
  const activeTabNow = useRef(activeTab)
  activeTabNow.current = activeTab
  useEffect(() => {
    if (activeTab === 'settings' || activeTab === 'commissioner') {
      // A direct editor belongs to the screen that asked for it; switching screens closes it.
      setHubDirectEditor((cur) => (cur && cur.screen !== activeTab ? null : cur))
      return
    }
    setHubTabMemory({})
    setHubDirectEditor(null)
  }, [activeTab])
  /*
   * The settings modal mounts on FIRST open and then stays mounted, so its code is fetched only
   * when someone asks for settings and its close animation still plays afterwards. Set during
   * render so the first open mounts it in the same pass. See the note on `LeagueSettingsModal`.
   */
  const settingsEverOpened = useRef(false)
  if (settingsOpen) settingsEverOpened.current = true
  /* Its code failed to load: every later open says so instead of silently doing nothing. */
  const [settingsLoadFailed, setSettingsLoadFailed] = useState(false)
  const [leaveLeagueHintOpen, setLeaveLeagueHintOpen] = useState(false)
  const [portalMounted, setPortalMounted] = useState(false)

  /*
   * Post-create welcome: ONE owner for what a commissioner sees right after creating a league —
   * one intro, then the "your league is ready" sheet (info, invite, next steps). See
   * lib/league/post-create-welcome.ts for why the old overlays could not be left to sort it out.
   * Latched on first render: the URL flags are cleared below, and that must not end the flow.
   */
  const [welcomeFlowUsed] = useState(() =>
    shouldStartPostCreateWelcome({ createdFromLeagueCreate, isCommissioner, defaultShowInvite, shouldPlayIntro, embedMode }),
  )
  const [welcomeStage, setWelcomeStage] = useState<'intro' | 'done'>(() => (welcomeFlowUsed ? 'intro' : 'done'))
  const firstEntryKinds = useMemo(
    () => firstEntryIntroKinds({ leagueVariant: league.leagueVariant, leagueType: league.leagueType, guillotineMode: league.guillotineMode }),
    [league.leagueVariant, league.leagueType, league.guillotineMode],
  )
  /** Which intro plays: a format intro (kind), the concept intro (null), or not decided yet. */
  const [welcomeIntroKind, setWelcomeIntroKind] = useState<FirstEntryIntroKind | null | undefined>(undefined)
  useEffect(() => {
    if (!welcomeFlowUsed) return
    setWelcomeIntroKind(chooseWelcomeIntro(firstEntryKinds, league.id, userId))
    // Decided once, on arrival: a modal marking itself seen mid-flow must not re-route the flow.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [welcomeFlowUsed])
  /*
   * The intro is the whole welcome now. The "your league is ready" share sheet that followed it is
   * gone for every league (owner, 2026-11-28: "that big rectangle with all that information is not
   * needed"): the league opens on its Draft tab, and the invite sits at the top of it.
   */
  const finishWelcomeRef = useRef<() => void>(() => {})
  const advanceWelcomeFromIntro = useCallback(() => {
    finishWelcomeRef.current()
  }, [])
  const finishWelcome = useCallback(() => {
    // Mark every format intro seen BEFORE they are re-enabled, so none pops up after the sheet.
    markFirstEntryIntrosSeen(firstEntryKinds, league.id, userId)
    setWelcomeStage('done')
  }, [firstEntryKinds, league.id, userId])
  finishWelcomeRef.current = finishWelcome
  const firstEntryIntroEnabled = (kind: FirstEntryIntroKind): boolean =>
    !welcomeFlowUsed || welcomeStage === 'done' || (welcomeStage === 'intro' && welcomeIntroKind === kind)

  /*
   * Clear the post-create flags once read. They were never cleared, so every refresh — and every
   * return from the draft board — reopened the invite and kept the tournament-redirect bypass on.
   * Shallow, like the tab sync: a router.replace remounts this force-dynamic page.
   */
  useEffect(() => {
    const next = stripPostCreateHandoff(window.location.search)
    if (next === null) return
    window.history.replaceState(null, '', next ? `${window.location.pathname}?${next}` : window.location.pathname)
  }, [])
  const [idpUi, setIdpUi] = useState<{ active: boolean; positionMode: string } | null>(null)

  /*
   * ⚠ THE CONFIG ROW THIS USED TO DEPEND ON DOES NOT EXIST FOR ANY LEAGUE. `idpUi.active` is set
   * only when `/api/leagues/{id}/idp/config` returns a config, which reads `idpLeagueConfig` —
   * a table with ZERO rows in production. So every IDP surface gated on it (the matchup view on
   * Scores, the team dashboard on My Team) has been dark for every league, including the ten
   * that genuinely roster defenders.
   *
   * The config row stays authoritative when present — it carries `positionMode` and is how a
   * commissioner opts in explicitly. The league's own variant is the fallback, and it agrees
   * exactly with the scoring predicate on production. See `idpLeagueVariant.ts`.
   */
  const idpLeagueActive = (idpUi?.active ?? false) || isIdpLeagueVariant(league.leagueVariant)
  const [idpViewMode, setIdpViewMode] = useState<'offense' | 'defense' | 'full'>('full')
  const [devyConfig, setDevyConfig] = useState<Record<string, unknown> | null | 'none'>(null)
  const [devyBucketStats, setDevyBucketStats] = useState({ active: 0, taxi: 0, devy: 0 })
  const [commissionerSettingsOpen, setCommissionerSettingsOpen] = useState(false)
  const [c2cConfig, setC2cConfig] = useState<C2CConfigClient | null>(null)
  const [c2cChecked, setC2cChecked] = useState(false)
  useEffect(() => {
    setPortalMounted(true)
  }, [])

  useEffect(() => {
    let cancelled = false
    fetch(`/api/c2c?leagueId=${encodeURIComponent(league.id)}`, { credentials: 'include' })
      .then((r) => {
        if (cancelled) return
        setC2cChecked(true)
        if (!r.ok) {
          setC2cConfig(null)
          return
        }
        return r.json().then((d: { c2c?: C2CConfigClient }) => {
          if (!cancelled) setC2cConfig(d.c2c ?? null)
        })
      })
      .catch(() => {
        if (!cancelled) {
          setC2cChecked(true)
          setC2cConfig(null)
        }
      })
    return () => {
      cancelled = true
    }
  }, [league.id])

  useEffect(() => {
    let cancelled = false
    fetch(`/api/leagues/${encodeURIComponent(league.id)}/idp/config`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { config?: { positionMode?: string } } | null) => {
        if (cancelled) return
        if (d?.config) {
          setIdpUi({ active: true, positionMode: d.config.positionMode ?? 'standard' })
        } else {
          setIdpUi({ active: false, positionMode: 'standard' })
        }
      })
      .catch(() => {
        if (!cancelled) setIdpUi({ active: false, positionMode: 'standard' })
      })
    return () => {
      cancelled = true
    }
  }, [league.id])

  useEffect(() => {
    let cancelled = false
    fetch(`/api/devy?leagueId=${encodeURIComponent(league.id)}`, { credentials: 'include' })
      .then((r) => {
        if (r.status === 404) return 'none' as const
        return r.ok ? r.json() : 'none' as const
      })
      .then((d) => {
        if (cancelled) return
        if (d === 'none') setDevyConfig('none')
        else if (d && typeof d === 'object' && 'config' in d && d.config)
          setDevyConfig(d.config as Record<string, unknown>)
        else setDevyConfig('none')
      })
      .catch(() => {
        if (!cancelled) setDevyConfig('none')
      })
    return () => {
      cancelled = true
    }
  }, [league.id])

  useEffect(() => {
    if (devyConfig === null || devyConfig === 'none') return
    let cancelled = false
    fetch(`/api/redraft/season?leagueId=${encodeURIComponent(league.id)}`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { season?: { rosters?: { id: string; ownerId: string | null }[] } } | null) => {
        const roster = data?.season?.rosters?.find((r) => r.ownerId === userId)
        if (!roster?.id) return null
        return fetch(
          `/api/devy/roster?leagueId=${encodeURIComponent(league.id)}&rosterId=${encodeURIComponent(roster.id)}`,
          { credentials: 'include' },
        )
      })
      .then((r) => (r && r.ok ? r.json() : null))
      .then(
        (d: {
          playerStates?: { bucketState: string }[]
          taxiSlots?: unknown[]
          devySlots?: unknown[]
        } | null) => {
          if (cancelled || !d) return
          const ps = d.playerStates ?? []
          const active = ps.filter((s) =>
            ['active_starter', 'active_bench', 'ir'].includes(s.bucketState),
          ).length
          setDevyBucketStats({
            active,
            taxi: (d.taxiSlots ?? []).length,
            devy: (d.devySlots ?? []).length,
          })
        },
      )
      .catch(() => {
        if (!cancelled) setDevyBucketStats({ active: 0, taxi: 0, devy: 0 })
      })
    return () => {
      cancelled = true
    }
  }, [devyConfig, league.id, userId])

  const selectedLeague = useMemo(
    () => prismaLeagueToUserLeague(league, { draftDate: draftDateIso, redraftCurrentWeek, tradeDeadlineWeek: leagueDeadlineWeek(league) }),
    [league, draftDateIso, redraftCurrentWeek],
  )
  /** The header names the calendar's week, as the tabs under it do (`calendarWeek`); the saved one can be behind. */
  const headerLeague = useMemo(
    () => (calendarWeek != null ? { ...selectedLeague, currentWeek: calendarWeek } : selectedLeague),
    [selectedLeague, calendarWeek],
  )
  /**
   * Settings edits IN PLACE (redraft 2026-11-28, every AllFantasy league 2026-12-01): the hub draws each editor
   * inside the card whose Edit was pressed, with the same context the separate editor page got. Redraft alone also
   * keeps its Sleeper layout (`settingsSleeperLayout`).
   */
  const settingsSleeperLayout = nativeWorkspace && isRedraftFormatUserLeague(selectedLeague) && guillyTabKind(selectedLeague, true) == null
  const settingsInlineCtx = useMemo<SubPanelContext | undefined>(() => {
    if (!nativeWorkspace || !selectedLeague) return undefined
    return {
      league,
      displayLeague: selectedLeague,
      userId,
      userTeam,
      sleeperLeagueId: null,
      platformLeagueId: league.platformLeagueId,
      isCommissioner,
      isHeadCommissioner,
      sleeperMemberMap: sleeperUsersByPlatformId,
      onGoToDraftTab: () => setActiveTab('draft'),
      commissionerToolsView: null,
    }
  }, [nativeWorkspace, selectedLeague, league, userId, userTeam, isCommissioner, isHeadCommissioner, sleeperUsersByPlatformId])
  /*
   * "Set up your league in 5 decisions" (2026-12-01): before the draft, the top of the Commissioner Hub.
   * It lived in the full settings list behind "Advanced settings", which the hub replaced. Built only in the
   * Setup phase, because it reads the settings it asks about.
   */
  const hubSetupPhase = nativeWorkspace && isCommissioner && nativeLeaguePhase(selectedLeague) === 'Setup'
  const hubSetupDecisions = useMemo(
    () =>
      hubSetupPhase ? (
        <HubSetupDecisions
          ctx={{
            league,
            displayLeague: selectedLeague,
            userId,
            userTeam,
            sleeperLeagueId: null,
            platformLeagueId: league.platformLeagueId,
            isCommissioner,
            isHeadCommissioner,
            sleeperMemberMap: sleeperUsersByPlatformId,
            onGoToDraftTab: () => setActiveTab('draft'),
            commissionerToolsView: null,
          }}
        />
      ) : null,
    [hubSetupPhase, league, selectedLeague, userId, userTeam, isCommissioner, isHeadCommissioner, sleeperUsersByPlatformId],
  )
  /** An imported league's "What's next?" source: where it is hosted, so the panel can send you there. Null when native. */
  const importedWhatsNext = nativeWorkspace
    ? null
    : {
        platform: String(league.platform ?? ''),
        sourceLeagueId: sourceLinkLeagueId !== undefined ? sourceLinkLeagueId : league.platformLeagueId ?? null,
        season: selectedLeague.season ?? null,
        sport: String(league.sport ?? ''),
        name: league.name ?? null,
        status: selectedLeague.status ?? null,
        settings: league.settings,
        bestBall: isBestBallLeagueRow(league),
        guillotine: guillyTab != null,
      }
  /** Set when the viewer could not switch this import to AllFantasy, so "What's next?" says who can instead. */
  const switchOnlyBy = importedWhatsNext
    ? switchOnlyByFor({ teams: league.teams, settings: league.settings, userId, isHeadCommissioner, platformLabel: importedPlatformLabel(league.platform) })
    : null
  /*
   * Dynasty Era chat header clock. Read from the raw row, not `selectedLeague`: the season there
   * falls back to the calendar year, and the first-season fallback needs `createdAt`.
   */
  const dynastyChatClock = useMemo(
    () => (usesDynastyBackground(selectedLeague) ? dynastySeasonClock(league) : null),
    [league, selectedLeague],
  )
  /* The header's clock, from the same raw row and the same rule (it shows the bare season when the
     year cannot be read, where chat shows nothing). */
  const dynastyHeaderClock = useMemo(
    () => (usesDynastyBackground(selectedLeague) ? leagueSeasonClock(league) : null),
    [league, selectedLeague],
  )

  const rosterWalletByPlatformUserId = useMemo(() => {
    const m = new Map<string, { faabRemaining: number | null; waiverPriority: number | null }>()
    for (const r of league.rosters ?? []) {
      m.set(r.platformUserId, {
        faabRemaining: r.faabRemaining ?? null,
        waiverPriority: r.waiverPriority ?? null,
      })
    }
    return m
  }, [league.rosters])

  const teamSlots = useMemo(() => {
    const base = mapLeagueTeamsToSlots(league.teams, league.settings, rosterWalletByPlatformUserId)
    if (league.platform !== 'sleeper') return base
    return base.map((slot) => {
      const pid = slot.platformUserId
      if (!pid) return slot
      const su = sleeperUsersByPlatformId[pid]
      if (!su?.avatar) return slot
      return { ...slot, avatarUrl: su.avatar }
    })
  }, [
    league.platform,
    league.teams,
    league.settings,
    rosterWalletByPlatformUserId,
    sleeperUsersByPlatformId,
  ])

  const leagueList: UserLeague[] = useMemo(
    () => allLeagues.map((l) => prismaLeagueToUserLeague(l)),
    [allLeagues],
  )

  const commissionerLeagues = useMemo(
    () =>
      leagueList
        .filter((l) => l.isCommissioner)
        .map((l) => ({ id: l.id, name: l.name, teamCount: l.teamCount ?? 0 })),
    [leagueList],
  )

  const [mobileLeftOpen, setMobileLeftOpen] = useState(false)
  const [mobileRightOpen, setMobileRightOpen] = useState(false)

  const settingsInviteCode =
    league.settings &&
    typeof league.settings === 'object' &&
    !Array.isArray(league.settings) &&
    typeof (league.settings as Record<string, unknown>).inviteCode === 'string'
      ? String((league.settings as Record<string, unknown>).inviteCode).trim()
      : ''
  const inviteToken = settingsInviteCode || league.invites[0]?.token || ''

  /** Sidebar rows navigate via `<Link>` (`getLeagueListDestinationHref`); avoid `router.push(/league/${id})` so tournament hub links work. */
  const handleLeagueSelect = (l: UserLeague | null) => {
    if (!l) {
      router.push('/core')
    }
  }

  const handleImport = () => {
    router.push('/import')
  }

  useEffect(() => {
    const openMobileLeft = () => {
      if (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches) {
        setMobileLeftOpen(true)
      }
    }
    window.addEventListener('af-dashboard-open-mobile-left', openMobileLeft)
    return () => window.removeEventListener('af-dashboard-open-mobile-left', openMobileLeft)
  }, [])

  const handlePlayerClick = (playerId: string) => setSelectedPlayer(playerId)
  const closePlayerCard = () => setSelectedPlayer(null)

  /**
   * An editor asked for from outside the hub: shown in a card at the top of the hub tab it belongs on. `panel` keeps
   * any `:<view>` suffix (`commissioner-tools:edit-schedule`). A viewer who cannot edit it gets that tab, read-only.
   */
  const openHubEditor = useCallback((target: SettingsSubPageId | null, panel: string | null) => {
    const screen = activeTabNow.current === 'commissioner' ? 'commissioner' : 'settings'
    const tab = hubTabForSubPage(target)
    setHubTabMemory((m) => ({ ...m, [screen]: tab }))
    if (!target || (!isCommissioner && target !== 'previous-leagues')) {
      setHubDirectEditor(null)
      return
    }
    hubEditorNonce.current += 1
    setHubDirectEditor({ screen, editor: { panel: panel ?? target, title: SUB_PAGE_TITLES[target], tab, nonce: hubEditorNonce.current } })
  }, [isCommissioner])

  const openLeagueSettingsModal = useCallback((initialPanel: string | null = null) => {
    setCommissionerSettingsOpen(false)
    // Native leagues: every settings entry (header gear, commissioner workspace, setup checklist,
    // ?settingsPanel= deep links, the draft-room fix event) lands on the ONE League Settings page.
    // Only panels that are not league settings (my team, invite sheet, notifications…) keep the modal.
    if (nativeWorkspace) {
      const target = resolveLegacySettingsPanel(initialPanel)
      if (target !== undefined) {
        setSettingsOpen(false)
        openHubEditor(target, initialPanel)
        // An editor opened from the Commissioner tab stays on it, not on League Setup.
        setActiveTab((prev) => (prev === 'commissioner' ? prev : 'settings'))
        return
      }
    }
    setSettingsInitialPanel(initialPanel)
    setSettingsOpen(true)
  }, [nativeWorkspace, openHubEditor])

  const inviteAutoOpenedForLeague = useRef<string | null>(null)
  useEffect(() => {
    // The welcome sheet carries the invite now; opening Settings on top of the intro was the bug.
    if (!defaultShowInvite || welcomeFlowUsed) return
    if (inviteAutoOpenedForLeague.current === league.id) return
    inviteAutoOpenedForLeague.current = league.id
    openLeagueSettingsModal('invite')
  }, [defaultShowInvite, welcomeFlowUsed, league.id, openLeagueSettingsModal])

  const closeLeagueSettingsModal = useCallback(() => {
    setSettingsOpen(false)
    setSettingsInitialPanel(null)
    setCommissionerSettingsOpen(false)

    // A native league's Settings tab is the League Settings page, not this modal: closing a personal
    // panel opened over it must not leave the page.
    if (activeTab === 'settings' && !nativeWorkspace) {
      const ids = new Set(tabDefs.map((tab) => tab.id))
      const fallback = nflRedraftCore
        ? ids.has('league')
          ? 'league'
          : ids.has('draft')
            ? 'draft'
            : tabDefs[0]?.id ?? 'draft'
        : tabDefs[0]?.id ?? 'league'

      setActiveTab(fallback)
    }

    const params = new URLSearchParams(searchParams?.toString() ?? '')
    let changed = false

    if (!nativeWorkspace && params.get('view')?.trim().toLowerCase() === 'settings') {
      params.delete('view')
      changed = true
    }

    if (!nativeWorkspace && params.get('tab')?.trim().toLowerCase() === 'settings') {
      params.delete('tab')
      changed = true
    }

    if (params.has('settingsPanel')) {
      params.delete('settingsPanel')
      changed = true
    }

    if (changed) {
      const q = params.toString()
      const base = pathname ?? `/league/${league.id}`
      // Shallow — a router.replace here remounts the force-dynamic page.
      window.history.replaceState(null, '', q ? `${base}?${q}` : base)
    }
  }, [activeTab, league.id, nflRedraftCore, nativeWorkspace, pathname, searchParams, tabDefs])

  /*
   * The settings code could not be fetched. The lazy loader caches its failure, so a retry needs a
   * reload; say that on every open rather than leave a Settings button that does nothing.
   */
  const settingsLoadFailedMessage = 'Settings didn’t load. Refresh the page to try again.'
  const onSettingsLoadError = useCallback(() => {
    setSettingsLoadFailed(true)
    closeLeagueSettingsModal()
    toast.error(settingsLoadFailedMessage)
  }, [closeLeagueSettingsModal])
  useEffect(() => {
    if (!settingsOpen || !settingsLoadFailed) return
    closeLeagueSettingsModal()
    toast.error(settingsLoadFailedMessage)
  }, [settingsOpen, settingsLoadFailed, closeLeagueSettingsModal])

  const blockConceptIntroForInvitePrefill =
    defaultShowInvite && inviteAutoOpenedForLeague.current !== league.id

  /**
   * `/league/[id]?view=settings` opens the modal (NFL redraft has no Settings tab) — except on a
   * native league, where it is the League Settings page.
   */
  useEffect(() => {
    if (!nflRedraftCore || nativeWorkspace) return
    const raw = (searchParams?.get('view') ?? searchParams?.get('tab') ?? '').trim().toLowerCase()
    if (raw !== 'settings') return
    openLeagueSettingsModal(null)
    const params = new URLSearchParams(searchParams?.toString() ?? '')
    params.delete('view')
    params.delete('tab')
    const q = params.toString()
    const base = pathname ?? `/league/${league.id}`
    // Shallow — a router.replace here remounted the page and wiped the modal state.
    window.history.replaceState(null, '', q ? `${base}?${q}` : base)
  }, [nflRedraftCore, nativeWorkspace, searchParams, pathname, league.id, openLeagueSettingsModal])

  const settingsPanelDeepLinkRef = useRef<string | null>(null)
  /** Deep-link from draft room gear: `/league/{id}?settingsPanel=draft` opens Draft settings panel. */
  useEffect(() => {
    const panel = searchParams?.get('settingsPanel')
    if (!panel) {
      settingsPanelDeepLinkRef.current = null
      return
    }
    if (settingsPanelDeepLinkRef.current === panel) return
    settingsPanelDeepLinkRef.current = panel
    openLeagueSettingsModal(panel)
    const params = new URLSearchParams(searchParams?.toString() ?? '')
    params.delete('settingsPanel')
    const q = params.toString()
    const base = pathname ?? `/league/${league.id}`
    // Shallow — a router.replace here remounted the page and wiped the modal state.
    window.history.replaceState(null, '', q ? `${base}?${q}` : base)
  }, [searchParams, pathname, league.id, openLeagueSettingsModal])

  /**
   * Slice H - listen for the navigation-free `af-pre-draft-fix-action`
   * CustomEvent the draft-room PreDraftWizard fires when a commissioner
   * clicks a "Fix" button. The wizard's host (`DraftRoomPageClient`) cannot
   * mount `LeagueSettingsModal` (a different route owns it), so it
   * dispatches the event and closes itself; this listener picks it up on
   * the dashboard side and opens the modal at the right panel.
   *
   * Scoped to this league only - a draft-room event from a different
   * league is ignored. No router navigation, no `window.location` -
   * Commit E's unified-state contract is preserved on both sides.
   */
  useEffect(() => {
    if (typeof window === 'undefined') return
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ leagueId?: string; panel?: string | null }>).detail
      if (!detail || detail.leagueId !== league.id) return
      const panel = typeof detail.panel === 'string' && detail.panel.trim().length > 0
        ? detail.panel.trim()
        : null
      openLeagueSettingsModal(panel)
    }
    window.addEventListener('af-pre-draft-fix-action', handler)
    return () => window.removeEventListener('af-pre-draft-fix-action', handler)
  }, [league.id, openLeagueSettingsModal])

  const specialtyAtmosphereMood = useMemo(() => {
    if (league.leagueVariant === 'survivor') {
      if (activeTab === 'survivor_tribal') return 'tribal'
      if (activeTab === 'survivor_exile') return 'exile'
      if (activeTab === 'survivor_jury') return 'jury'
      return 'default'
    }
    if (league.leagueVariant === 'big_brother') {
      if (activeTab === 'bb_hoh') return 'hoh'
      if (activeTab === 'bb_veto') return 'veto'
      if (activeTab === 'bb_voting') return 'eviction'
      if (activeTab === 'bb_jury') return 'jury'
      return 'default'
    }
    return 'default'
  }, [league.leagueVariant, activeTab])

  const [tournamentHeroContext, setTournamentHeroContext] = useState<TournamentHeroContext | null>(null)

  useEffect(() => {
    if (league.leagueVariant === 'survivor' || league.leagueVariant === 'big_brother') {
      setTournamentHeroContext(null)
      return
    }
    let cancelled = false
    fetch(`/api/leagues/${encodeURIComponent(league.id)}/tournament-context`, { cache: 'no-store' })
      .then((r) => r.json().catch(() => ({})))
      .then((data: { tournament?: TournamentHeroContext | null }) => {
        if (cancelled) return
        const t = data?.tournament
        if (t?.tournamentId && t.tournamentName) setTournamentHeroContext(t)
        else setTournamentHeroContext(null)
      })
      .catch(() => {
        if (!cancelled) setTournamentHeroContext(null)
      })
    return () => {
      cancelled = true
    }
  }, [league.id, league.leagueVariant])

  const specialtyHeroVariant = useMemo(() => {
    if (league.leagueVariant === 'survivor') return 'survivor' as const
    if (league.leagueVariant === 'big_brother') return 'big_brother' as const
    if (tournamentHeroContext) return 'tournament' as const
    return null
  }, [league.leagueVariant, tournamentHeroContext])

  const showSpecialtyHero = specialtyHeroVariant !== null

  // `specialtyImmersive` controls the global immersive atmosphere layer (full-viewport
  // background + AppShell padding tweaks). Tournament leagues opt in once their
  // tournament context resolves so the bracket-themed background reaches every tab.
  const specialtyImmersive = !nativeWorkspace && (
    league.leagueVariant === 'survivor' ||
    league.leagueVariant === 'big_brother' ||
    Boolean(tournamentHeroContext)
  )

  // Native guillotine leagues get the ember atmosphere and banner; the mood follows the chop
  // calendar and the viewer's survival (lib/guillotine/guillotineAtmosphere.ts).
  const guillotineAtmosphereEnabled = nativeWorkspace && isGuillotineAtmosphereLeague(league)
  const guillotineLeaguePhase = nativeLeaguePhase(selectedLeague)
  const guillotineAtmosphere = useGuillotineAtmosphere({
    leagueId: league.id,
    enabled: guillotineAtmosphereEnabled,
    predraft: guillotineLeaguePhase === 'Setup' || guillotineLeaguePhase === 'Draft',
    teamCount: league.leagueSize ?? selectedLeague.teamCount ?? null,
    leagueWeek: typeof selectedLeague.currentWeek === 'number' ? selectedLeague.currentWeek : null,
    settings: (league.settings as Record<string, unknown> | null | undefined) ?? null,
  })

  // Only the /api/devy config fetch (fail-closed in prod, where the /devy tree
  // is build-excluded) may enable the hero — `leagueType === 'devy'` alone let
  // API-created devy leagues render a hero whose surfaces 404.
  const showDevyHero = devyConfig !== null && devyConfig !== 'none'

  const draftTabForHero = useMemo(() => {
    const ids = new Set(tabDefs.map((x) => x.id))
    const prefer = nflRedraftCore
      ? (['matchups', 'home', 'roster', 'players'] as const)
      : (['matchup', 'draft', 'roster', 'squad', 'leaderboard', 'my-picks'] as const)
    for (const id of prefer) {
      if (ids.has(id)) return id
    }
    return tabDefs[0]?.id ?? 'draft'
  }, [tabDefs, nflRedraftCore])

  const standingsTabForHero = useMemo(() => {
    const ids = new Set(tabDefs.map((x) => x.id))
    const prefer = nflRedraftCore
      ? (['league', 'matchups', 'home'] as const)
      : (['standings', 'table', 'leaderboard'] as const)
    for (const id of prefer) {
      if (ids.has(id)) return id
    }
    return ids.has('scores') ? 'scores' : tabDefs[0]?.id ?? 'league'
  }, [tabDefs, nflRedraftCore])

  return (
    <>
      {specialtyImmersive ? (
        <SpecialtyLeagueAtmosphere
          variant={
            league.leagueVariant === 'survivor'
              ? 'survivor'
              : league.leagueVariant === 'big_brother'
                ? 'big_brother'
                : 'tournament'
          }
          mood={specialtyAtmosphereMood}
        />
      ) : guillotineAtmosphere ? (
        <SpecialtyLeagueAtmosphere variant="guillotine" mood={guillotineAtmosphere.mood} />
      ) : null}
      {tournamentHeroContext ? (
        <TournamentIntroVideoOverlay
          leagueId={league.id}
          tournamentId={tournamentHeroContext.tournamentId}
          tournamentName={tournamentHeroContext.tournamentName}
        />
      ) : null}
      <LeagueConceptIntroGate
        leagueId={league.id}
        shouldPlayIntro={
          welcomeFlowUsed
            ? welcomeStage === 'intro' && welcomeIntroKind === null
            : shouldPlayIntro && !blockConceptIntroForInvitePrefill
        }
        blockedByModal={settingsOpen}
        onSettled={advanceWelcomeFromIntro}
        leagueType={league.leagueType}
        sport={String(league.sport ?? '')}
        leagueVariant={league.leagueVariant}
        isDynasty={league.isDynasty}
        guillotineMode={league.guillotineMode}
        bestBallMode={league.bestBallMode}
        settings={league.settings}
      />
      <div
        className="contents"
        data-league-id={league.id}
        data-embed-mode={embedMode ? '1' : undefined}
        data-league-skin={leagueSkin}
        data-league-sport={leagueSkinSport}
        data-league-custom-skin={leagueCustomSkin ?? undefined}
        style={leagueCustomSkinStyle}
      >
        {leagueCustomSkinFont ? <link rel="stylesheet" href={leagueCustomSkinFont} /> : null}
        {!embedMode ? (
          <ChimmyBubble
            selectedLeague={selectedLeague}
            activeLeagueId={league.id}
            userId={userId}
            userDisplayName={userName}
            userImage={userImage}
            leagues={leagueList}
            discordConnected={discordConnected}
            commissionerLeagues={commissionerLeagues}
            zombieChimmyPrefill={zombieChimmyPrefill}
            initialOpenChat={defaultOpenChat}
              chatMessageId={searchParams?.get('message')}
          />
        ) : null}
        <NativeLeagueWorkspace
          viewerId={userId}
          native={nativeWorkspace}
          selectInitialTab={!nativeWorkspace}
          keeperSelectionOpen={keeperSelectionOpen}
          sourceLeagueId={sourceLinkLeagueId !== undefined ? sourceLinkLeagueId : league.platformLeagueId ?? null}
          lastSyncedAt={league.lastSyncedAt}
          leagueActions={
            (activeTab !== 'commissioner' || isDynastyLeague(league)) && (
              <LeagueHomeActions
                key={league.id}
                leagueId={league.id}
                name={selectedLeague.name ?? 'League'}
                commissioner={isCommissioner}
                // A Guilly league has no rookie draft: the order button would only open to say so.
                home={guillyTab === null && [defaultTab, tabDefs[0]?.id, 'native_home', 'home', 'league', 'dynasty', 'devy', 'c2c'].includes(activeTab)}
                dynasty={isDynastyLeague(league)}
                sleeperBoard={Boolean(league.isDynasty && league.platform?.toLowerCase() === 'sleeper' && String(league.sport ?? 'NFL').toUpperCase() === 'NFL')}
                order={homeRookieOrder(league.settings)}
              />
            )
          }
          headingBadges={isCollegeProPairable(league.platform) ? <CollegeProPairChip leagueId={league.id} variant="native" /> : null}
          playoffIndicator={leagueProgress && (!playoffBracket || leagueProgress.state !== 'active') ? <ProgressPill value={leagueProgress} /> : playoffBracket ? <PlayoffBracketLabel status={playoffBracket} /> : null}
          importActions={
            !isAfHostedPlatform(league.platform) ? (
              <ImportedLeagueQuickActions
                compact
                leagueId={league.id}
                leagueName={selectedLeague.name ?? 'League'}
                platform={league.platform}
                canRemove={isOwner}
              />
            ) : null
          }
          // The old league header's devy counts, for an imported devy league (2026-11-22). Native leagues never showed them.
          headingExtras={!nativeWorkspace && devyConfig !== null && devyConfig !== 'none' ? <DevyBucketCounts stats={devyBucketStats} /> : null}
          /*
            The old league header's member menu, for an imported league's non-commissioner members: the same four
            items and handlers it had (Edit team, Co-owners, Leave league, Previous leagues). A commissioner, and every
            native league, keep the gear going straight to settings.
          */
          memberMenu={
            !nativeWorkspace && !isCommissioner
              ? [
                  { id: 'edit-team', title: t('league.memberMenu.editTeam'), sub: t('league.memberMenu.editTeam.sub'), onSelect: () => openLeagueSettingsModal('my-team') },
                  { id: 'co-owners', title: t('league.memberMenu.coOwners'), sub: t('league.memberMenu.coOwners.sub'), onSelect: () => openLeagueSettingsModal('co-owners') },
                  { id: 'leave', title: t('league.memberMenu.leave'), sub: t('league.memberMenu.leave.sub'), onSelect: () => setLeaveLeagueHintOpen(true) },
                  { id: 'previous', title: t('league.memberMenu.previous'), sub: t('league.memberMenu.previous.sub'), onSelect: () => openLeagueSettingsModal('league-history') },
                ]
              : null
          }
          league={headerLeague}
          leagues={leagueList}
          tabs={tabDefs}
          activeTab={activeTab}
          isCommissioner={isCommissioner}
          onSelectTab={handleUserTabChange}
          onOpenSettings={() => (nativeWorkspace ? handleUserTabChange('settings') : openLeagueSettingsModal(null))}
          onOpenChimmy={() => { setNativeChimmyOpen(true); setMobileLeftOpen(true) }}
          rail={leagueRail}
          guillotineBanner={guillotineAtmosphere ? { line: guillotineAtmosphere.line, mood: guillotineAtmosphere.mood } : null}
          seasonFacts={redraftSeasonFacts}
          seasonClock={dynastyHeaderClock}
          layoutMode="balanced-three-panel"
          embedCenterOnly={embedMode}
          immersive={specialtyImmersive}
          // Global top nav + bottom tabs are hidden on /league/* (layout hideHeader),
          // so the shell owns the full viewport at every breakpoint.
          rootClassName={`${specialtyImmersive ? 'af-league-deck-ground' : 'af-core af-league-workspace'} h-[100dvh] min-h-0`}
          rightRailCollapsed={myLeaguesRail.collapsed}
          onRightRailExpand={() => myLeaguesRail.setCollapsed(false)}
          rightRailCollapsedHint={leagueList.length ? String(leagueList.length) : undefined}
          leftRailCollapsed={!desktopChatOpen}
          onLeftRailExpand={() => setDesktopChatOpen(true)}
          onLeftRailCollapse={() => setDesktopChatOpen(false)}
          leftPanel={
          /* Slice 2A: the desktop left column is league context now — chat
             moved into the floating ChimmyBubble (same engine, new housing).
             The mobile chat sheet below is unchanged. */
          <LeagueInfoRail
            league={selectedLeague}
            teams={teamSlots}
            userTeamId={userTeam?.id ?? null}
            isCommissioner={Boolean(isCommissioner)}
            onOpenTab={handleUserTabChange}
            tabIds={tabIdSet}
          />
        }
        rightPanel={
          <RightControlPanel
            leagues={leagueList}
            leaguesLoading={false}
            selectedId={league.id}
            activeLeagueId={league.id}
            onSelectLeague={handleLeagueSelect}
            userId={userId}
            userName={userName}
            userImage={userImage}
            onImport={handleImport}
            onRailCollapse={() => myLeaguesRail.setCollapsed(true)}
          />
        }
      >
        <main
          className={`relative z-[1] flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${
            // The immersive Survivor / Big Brother decks keep their see-through ground over the
            // atmosphere art; every other league takes its type's skin (league-type-skin.css).
            specialtyImmersive && league.leagueVariant === 'survivor'
              ? 'border-x border-emerald-500/12 bg-gradient-to-b from-black/50 via-emerald-950/15 to-black/55'
              : specialtyImmersive && league.leagueVariant === 'big_brother'
                ? 'border-x border-fuchsia-500/12 bg-gradient-to-b from-black/50 via-violet-950/20 to-black/58'
                : 'af-lsk-main'
          }`}
          data-testid="league-command-center-surface"
          data-league-variant={
            league.leagueVariant === 'survivor'
              ? 'survivor'
              : zombieLeague
                ? 'zombie'
                : league.leagueVariant === 'big_brother'
                  ? 'big_brother'
                  : undefined
          }
        >
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto [scrollbar-gutter:stable]">
            <div className={`shrink-0 border-b border-white/[0.08] bg-[#050814] px-3 py-2 md:hidden ${workspaceShell ? 'hidden' : ''}`}>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setMobileLeftOpen(true)}
                  className="touch-manipulation inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.04] text-white active:bg-white/[0.08]"
                  aria-label={t('dashboard.shell.openChat')}
                >
                  <Bot className="h-5 w-5" aria-hidden />
                </button>
                <p className="min-w-0 flex-1 truncate text-center text-sm font-semibold text-white/90">
                  {selectedLeague.name}
                </p>
                <button
                  type="button"
                  onClick={() => setMobileRightOpen(true)}
                  className="touch-manipulation inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.04] text-white active:bg-white/[0.08]"
                  aria-label={t('dashboard.shell.openMyLeagues')}
                >
                  <LayoutGrid className="h-5 w-5" aria-hidden />
                </button>
              </div>
            </div>
            {!workspaceShell && showSpecialtyHero && specialtyHeroVariant ? (
              <SpecialtyLeagueHomeHero
                leagueId={league.id}
                leagueName={selectedLeague.name ?? 'League'}
                sport={String(selectedLeague.sport)}
                season={Number(selectedLeague.season ?? new Date().getFullYear())}
                teamCount={league.leagueSize ?? selectedLeague.teamCount ?? 12}
                teamsFilled={countAssignedManagers(teamSlots)}
                variant={specialtyHeroVariant}
                tournamentContext={specialtyHeroVariant === 'tournament' ? tournamentHeroContext : null}
                draftDateIso={draftDateIso}
                rightRailCollapsed={myLeaguesRail.collapsed}
                isCommissioner={isCommissioner}
                isHeadCommissioner={isHeadCommissioner}
                onOpenDraftTab={() => setActiveTab(draftTabForHero)}
                onOpenStandingsTab={() => setActiveTab(standingsTabForHero)}
                onOpenChat={() => router.push(`/league/${league.id}?openChat=league`)}
                onOpenSettings={() => openLeagueSettingsModal(null)}
                onOpenCommissionerSettings={() => setCommissionerSettingsOpen(true)}
              />
            ) : null}
            <ActiveTeamSwitcher leagueId={league.id} />
            {!workspaceShell && showDevyHero ? (
              <DevyLeagueHomeHero
                leagueName={selectedLeague.name ?? 'League'}
                sport={String(selectedLeague.sport)}
                season={Number(selectedLeague.season ?? new Date().getFullYear())}
                isCommissioner={isCommissioner}
                onOpenChat={() => router.push(`/league/${league.id}?openChat=league`)}
                onOpenSettings={() =>
                  isCommissioner
                    ? openLeagueSettingsModal('devy-command-center')
                    : openLeagueSettingsModal(null)
                }
              />
            ) : null}
            {!workspaceShell && <LeagueHeader
              league={selectedLeague}
              leagueId={league.id}
              tabs={tabDefs}
              activeTab={activeTab}
              onTabChange={handleUserTabChange}
              rosterIssueCount={rosterLegalityIssueCount}
              compactTitleRow={showSpecialtyHero || showDevyHero}
              onOpenLeagueSettingsModal={() => openLeagueSettingsModal(null)}
              memberGearMenu={
                isCommissioner
                  ? null
                  : {
                      onEditTeam: () => openLeagueSettingsModal('my-team'),
                      onCoOwners: () => openLeagueSettingsModal('co-owners'),
                      onPreviousLeagues: () => openLeagueSettingsModal('league-history'),
                      onLeaveLeague: () => setLeaveLeagueHintOpen(true),
                    }
              }
              onGoHome={() => router.push('/core')}
              idpLeagueActive={idpLeagueActive}
              idpViewMode={idpViewMode}
              onIdpViewModeChange={setIdpViewMode}
              devyLeagueActive={devyConfig !== null && devyConfig !== 'none'}
              devyBucketStats={devyBucketStats}
              c2cLeagueActive={c2cConfig !== null}
              c2cConfig={c2cConfig}
              isCommissioner={isCommissioner}
              onOpenCommissionerSettings={() =>
                nflRedraftCore
                  ? openLeagueSettingsModal('commish-controls')
                  : setCommissionerSettingsOpen(true)
              }
              survivorLeagueActive={league.leagueVariant === 'survivor'}
              zombieLeagueActive={zombieLeague}
              idpCapEnabled={idpCapEnabled}
              capSummary={capSummary}
              capRosterId={capRosterId}
            />}

            {dispersalDraftInProgress ? (
              <div className="shrink-0 border-b border-[#ff3d81]/20 bg-[#081226] px-4 py-2.5">
                <Link
                  href={`/league/${league.id}/dispersal-draft/${dispersalDraftInProgress.draftId}`}
                  className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#ffd7e5]/95 hover:text-[#ffe9f1]"
                >
                  <span>
                    {dispersalDraftInProgress.status === 'in_progress'
                      ? 'Dispersal draft in progress - join the draft room to make picks.'
                      : 'Dispersal draft open - continue setup or open the draft room.'}
                  </span>
                  <span className="font-semibold text-[#ff9ec0] underline decoration-[#ff3d81]/40 underline-offset-2">
                    {dispersalDraftInProgress.status === 'in_progress' ? 'Join draft room ->' : 'Open ->'}
                  </span>
                </Link>
              </div>
            ) : null}

            {!nativeWorkspace && isCommissioner && isPredraftLifecycle && isNativePlatform(league.platform) ? (
              <CommissionerSetupChecklist key={league.id} leagueId={league.id} settingsOpen={settingsOpen} onOpenSettings={openLeagueSettingsModal} />
            ) : !nativeWorkspace && isCommissioner && createdFromLeagueCreate ? (
              <Suspense fallback={null}>
                <PostCreateSetupGuideBanner leagueId={league.id} isCommissioner={isCommissioner} />
              </Suspense>
            ) : null}

            {/*
              What's next? for an imported league, on its first tab only: the provider's status in
              plain English, and a button that opens the host — AllFantasy is read-only here, so the
              lineup, the draft and renewal all happen there.
            */}
            {/* The block only this league type has, on the first tab. Survivor, Big Brother,
                tournament and devy leagues already open with their own hero above the header. */}
            {!workspaceShell && !showSpecialtyHero && !showDevyHero && activeTab === tabDefs[0]?.id ? (
              <LeagueTypeHero
                skin={leagueSkin}
                sportLabel={String(league.sport ?? 'NFL').toUpperCase()}
                season={Number.isFinite(Number(selectedLeague.season)) ? Number(selectedLeague.season) : null}
                week={weekFromLeagueSettings(league.settings)}
                teamCount={league.leagueSize ?? selectedLeague.teamCount ?? null}
              />
            ) : null}
            {!workspaceShell && activeTab === tabDefs[0]?.id ? (
              <div className="mb-4">
                <WhatsNextPanel
                  league={selectedLeague}
                  userId={userId}
                  isCommissioner={isCommissioner}
                  hasTeam={userTeam != null}
                  draftDateIso={draftDateIso}
                  availableTabIds={tabDefs.map((item) => item.id)}
                  onSelectTab={selectScreenTab}
                  imported={importedWhatsNext}
                  switchOnlyBy={switchOnlyBy}
                />
              </div>
            ) : null}

            {/* Live scores strip */}
            {!workspaceShell && <LeagueLiveStrip sport={String(league.sport)} />}

            {/* League story card - shown on league tab */}
            {activeTab === 'league' && (
              <div className="px-4 pt-3">
                <LeagueStoryCard leagueId={league.id} sport={String(league.sport)} />
              </div>
            )}

            {/*
              Embedded views have no workspace navigation, so keep their hosting disclosure.
            */}
            <div className="px-4 pt-3 empty:hidden">
              {embedMode ? <ShadowLeagueBanner platform={league.platform} settings={league.settings} /> : null}
            </div>

            {/* Renew League banner - shown to commissioner when season ends */}
            {/*
              The old league header's IDP view switch, for an imported IDP league in the workspace (2026-11-22). It only
              changes the classic Team tab's view, so it sits above that tab instead of on every screen.
            */}
            {workspaceShell && !nativeWorkspace && idpLeagueActive && ['team', 'roster', 'squad'].includes(activeTab) ? (
              <div className="px-4 pt-3 lg:px-6">
                <IdpViewSwitch value={idpViewMode} onChange={setIdpViewMode} />
              </div>
            ) : null}

            <RenewLeagueBanner
              leagueId={league.id}
              currentSeason={Number(selectedLeague.season ?? new Date().getFullYear())}
              isCommissioner={isCommissioner}
              leagueStatus={league.status ?? undefined}
              seasonPhase={
                ((league.settings as Record<string, unknown> | undefined)?.dynastySeasonPhase as string)
                ?? ((league.settings as Record<string, unknown> | undefined)?.season_phase as string)
                ?? undefined
              }
              lifecycleState={league.lifecycleState}
              platform={league.platform}
            />

            {nativeWorkspace && hasPirateSurface(selectedLeague) && ['team', 'roster', 'squad', 'matchup', 'matchups'].includes(activeTab) ? (
              <div className="px-4 pt-3 lg:px-6"><PirateActionLauncher leagueId={league.id} live isCommissioner={isCommissioner}
                primary={activeTab === 'matchup' || activeTab === 'matchups' ? 'steal' : 'protections'} /></div>
            ) : null}
            <LeagueActionContext.Provider value={{ tabs: tabDefs, select: selectScreenTab, commissioner: Boolean(isCommissioner) }}>
            <LeagueTabRouter
              activeTab={activeTab}
              tabDefs={tabDefs}
              importedLeagueCount={leagueList.filter((l) => !isAfHostedPlatform(l.platform)).length}
              importedWhatsNext={importedWhatsNext}
              switchOnlyBy={switchOnlyBy}
              nativeScreens={workspaceShell}
              leagueRail={leagueRail}
              leagueId={league.id}
              selectedLeague={selectedLeague}
              calendarWeek={calendarWeek}
              dynastyChatClock={dynastyChatClock}
              userTeam={userTeam}
              teamSlots={teamSlots}
              inviteToken={inviteToken}
              inviteLinksDisabled={league.disableInviteLinks === true}
              isOwner={isOwner}
              isCommissioner={isCommissioner}
              isHeadCommissioner={isHeadCommissioner}
              onPlayerClick={handlePlayerClick}
              idpLeagueActive={idpLeagueActive}
              idpViewMode={idpViewMode}
              idpPositionMode={idpUi?.positionMode ?? 'standard'}
              seasonSnapshot={seasonSnapshot}
              leagueDashboard={leagueDashboard}
              onOpenLeagueSettingsModal={openLeagueSettingsModal}
              settingsOpen={settingsOpen}
              onSelectTab={selectScreenTab}
              isPredraftLifecycle={isPredraftLifecycle}
              draftDateIso={draftDateIso}
              draftSetupSession={draftSetupSession}
              hasActiveRedraftSeason={hasActiveRedraftSeason}
              viewerUserId={userId}
              onLeaveLeague={() => setLeaveLeagueHintOpen(true)}
              hubTabMemory={hubTabMemory}
              onHubTabChange={(screen, tab) => setHubTabMemory((m) => ({ ...m, [screen]: tab }))}
              hubSetupDecisions={hubSetupDecisions}
              hubDirectEditor={hubDirectEditor}
              settingsSleeperLayout={settingsSleeperLayout}
              settingsInlineCtx={settingsInlineCtx}
              fineTuneOpen={fineTuneOpen}
              onFineTune={setFineTuneOpen}
              // After the welcome sheet and any format intro, so the walkthrough never stacks on them.
              autoOpenFormatWalkthrough={isCommissioner && createdFromLeagueCreate && welcomeStage === 'done'}
            />
            </LeagueActionContext.Provider>
          </div>
        </main>
        </NativeLeagueWorkspace>
      </div>

      {mobileLeftOpen ? (
        <div
          className="fixed inset-0 z-[60] bg-black/60 md:hidden"
          role="presentation"
          onClick={() => setMobileLeftOpen(false)}
        >
          <div
            className="absolute inset-x-0 bottom-0 flex max-h-[85dvh] min-h-[50dvh] flex-col overflow-hidden rounded-t-[24px] border-t border-white/[0.07] bg-[#0a0a1f] pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-12px_48px_rgba(0,0,0,0.45)]"
            role="dialog"
            aria-modal="true"
            aria-label={t('dashboard.shell.chat')}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-center pt-2">
              <span className="h-1 w-10 shrink-0 rounded-full bg-white/20" aria-hidden />
            </div>
            <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3">
              <p className="text-[11px] uppercase tracking-[0.08em] text-white/30">{t('dashboard.shell.chat')}</p>
              <button
                type="button"
                onClick={() => setMobileLeftOpen(false)}
                className="touch-manipulation inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.07] bg-white/[0.04] text-white"
                aria-label={t('dashboard.shell.closeChat')}
              >
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              <LeftChatPanel
                selectedLeague={selectedLeague}
                activeLeagueId={league.id}
                userId={userId}
                userDisplayName={userName}
                userImage={userImage}
                rootId={null}
                leagues={leagueList}
                discordConnected={discordConnected}
                commissionerLeagues={commissionerLeagues}
                zombieChimmyPrefill={zombieChimmyPrefill}
                initialOpenChat={nativeChimmyOpen ? 'chimmy' : initialOpenChat}
              />
            </div>
          </div>
        </div>
      ) : null}

      {mobileRightOpen ? (
        <div
          className="fixed inset-0 z-[60] bg-black/60 md:hidden"
          role="presentation"
          onClick={() => setMobileRightOpen(false)}
        >
          <div
            className="absolute inset-x-0 bottom-0 flex max-h-[90dvh] min-h-[50dvh] flex-col overflow-hidden rounded-t-[24px] border-t border-white/[0.07] bg-[#0a0a1f] pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-12px_48px_rgba(0,0,0,0.45)]"
            role="dialog"
            aria-modal="true"
            aria-label={t('dashboard.right.myLeagues')}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-center pt-2">
              <span className="h-1 w-10 shrink-0 rounded-full bg-white/20" aria-hidden />
            </div>
            <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3">
              <p className="text-[11px] uppercase tracking-[0.08em] text-white/30">{t('dashboard.right.myLeagues')}</p>
              <button
                type="button"
                onClick={() => setMobileRightOpen(false)}
                className="touch-manipulation inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.07] bg-white/[0.04] text-white"
                aria-label={t('dashboard.shell.closePanel')}
              >
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              <div className="h-full w-full max-w-none">
                <RightControlPanel
                  leagues={leagueList}
                  leaguesLoading={false}
                  selectedId={league.id}
                  activeLeagueId={league.id}
                  onSelectLeague={handleLeagueSelect}
                  userId={userId}
                  userName={userName}
                  userImage={userImage}
                  onImport={handleImport}
                  onAfterLeagueNavigate={() => setMobileRightOpen(false)}
                  onSettingsNavigate={() => setMobileRightOpen(false)}
                  // Close THIS sheet — previously collapsed the desktop rail
                  // (sessionStorage), so the panel was mysteriously gone when
                  // the user next visited on desktop.
                  onRailCollapse={() => setMobileRightOpen(false)}
                />
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {selectedPlayer ? (
        <PlayerStatCard
          playerId={selectedPlayer}
          leagueId={league.id}
          sport={selectedLeague.sport}
          onClose={closePlayerCard}
        />
      ) : null}

      {portalMounted &&
      isCommissioner &&
      !nflRedraftCore &&
      ((devyConfig !== null && devyConfig !== 'none') ||
        (c2cChecked && c2cConfig !== null) ||
        league.leagueVariant === 'survivor')
        ? createPortal(
            <CommissionerSettingsModal
              leagueId={league.id}
              isOpen={commissionerSettingsOpen}
              onClose={() => setCommissionerSettingsOpen(false)}
            />,
            document.body,
          )
        : null}

      {portalMounted && league.leagueVariant === 'survivor'
        ? createPortal(
            <SurvivorFirstEntryModal leagueId={league.id} userId={userId} enabled={firstEntryIntroEnabled('survivor')} onClose={advanceWelcomeFromIntro} />,
            document.body,
          )
        : null}

      {portalMounted && league.leagueVariant === 'survivor' && userId
        ? createPortal(<SurvivorIdolRevealModal leagueId={league.id} />, document.body)
        : null}

      {portalMounted && league.leagueVariant === 'big_brother'
        ? createPortal(
            <BigBrotherFirstEntryModal leagueId={league.id} userId={userId} enabled={firstEntryIntroEnabled('big_brother')} onClose={advanceWelcomeFromIntro} />,
            document.body,
          )
        : null}

      {portalMounted && (league.leagueVariant === 'idp' || league.leagueVariant === 'dynasty_idp')
        ? createPortal(
            <IDPFirstEntryModal leagueId={league.id} userId={userId} enabled={firstEntryIntroEnabled('idp')} onClose={advanceWelcomeFromIntro} />,
            document.body,
          )
        : null}

      {portalMounted && league.leagueVariant === 'merged_devy_c2c'
        ? createPortal(
            <DevyFirstEntryModal
              leagueId={league.id}
              userId={userId}
              enabled={firstEntryIntroEnabled('c2c')}
              mode="c2c"
              videoSrc='/league-type-c2c-intro.mp4'
              onClose={advanceWelcomeFromIntro}
            />,
            document.body,
          )
        : null}

      {portalMounted &&
      (league.leagueType === 'devy' ||
        league.leagueVariant === 'devy_dynasty')
        ? createPortal(
            <DevyFirstEntryModal leagueId={league.id} userId={userId} enabled={firstEntryIntroEnabled('devy')} onClose={advanceWelcomeFromIntro} />,
            document.body,
          )
        : null}

      {portalMounted && league.guillotineMode
        ? createPortal(
            <GuillotineFirstEntryModal leagueId={league.id} show={firstEntryIntroEnabled('guillotine')} onClose={advanceWelcomeFromIntro} />,
            document.body,
          )
        : null}

      {portalMounted && (zombieLeague || league.leagueVariant === 'survivor')
        ? createPortal(
            <LeagueClipOverlayHost
              leagueId={league.id}
              variant={zombieLeague ? 'zombie' : 'survivor'}
              enabled
            />,
            document.body,
          )
        : null}

      {portalMounted && settingsEverOpened.current && !settingsLoadFailed
        ? createPortal(
            /* A failure here closes settings and says so — it must never take the league page down. */
            <ErrorBoundary fallback={null} onError={onSettingsLoadError}>
            <LeagueSettingsModal
              open={settingsOpen}
              onClose={closeLeagueSettingsModal}
              league={league}
              displayLeague={selectedLeague}
              userId={userId}
              userTeam={userTeam}
              sleeperLeagueId={league.platform === 'sleeper' ? league.platformLeagueId ?? null : null}
              isCommissioner={isCommissioner}
              isHeadCommissioner={isHeadCommissioner}
              sleeperMemberMap={sleeperUsersByPlatformId}
              initialActivePanel={settingsInitialPanel}
              onOpenSettingsHome={
                nativeWorkspace
                  ? (subPage) => {
                      closeLeagueSettingsModal()
                      openHubEditor(subPage, subPage)
                      setActiveTab('settings')
                    }
                  : undefined
              }
              onGoToDraftTab={() => {
                closeLeagueSettingsModal()
                setActiveTab(nflRedraftCore ? 'draft' : tabDefs[0]?.id ?? 'draft')
              }}
            />
            </ErrorBoundary>,
            document.body,
          )
        : null}

      {leaveLeagueHintOpen ? (
        <div
          className="fixed inset-0 z-[85] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="leave-league-hint-title"
          data-testid="leave-league-hint-dialog"
        >
          <button
            type="button"
            className="absolute inset-0 bg-black/75 backdrop-blur-[2px]"
            aria-label="Close"
            onClick={() => setLeaveLeagueHintOpen(false)}
          />
          <div className="relative z-10 w-full max-w-md rounded-2xl border border-white/[0.1] bg-[#0a1228] p-5 shadow-2xl">
            <h2 id="leave-league-hint-title" className="text-lg font-bold text-white">
              Leave league
            </h2>
            <p className="mt-3 text-[13px] leading-relaxed text-white/65">
              Leaving works through your host platform or your commissioner. AllFantasy will add self-serve leave where
              the platform API allows it.
            </p>
            {league.platform === 'sleeper' && league.platformLeagueId ? (
              <a
                href={`https://sleeper.com/leagues/${encodeURIComponent(league.platformLeagueId)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-4 inline-flex text-[13px] font-semibold text-[#ff3d81] hover:text-[#ff9ec0]"
              >
                Open league in Sleeper {'->'}
              </a>
            ) : null}
            <button
              type="button"
              onClick={() => setLeaveLeagueHintOpen(false)}
              className="mt-5 w-full rounded-xl border border-white/[0.12] bg-white/[0.06] py-2.5 text-[13px] font-semibold text-white/90 hover:bg-white/[0.1]"
            >
              Close
            </button>
          </div>
        </div>
      ) : null}
    </>
  )
}

/** A matchup link opened before the draft: the schedule is made when the draft ends, so say that instead of an empty week. */
function MatchupAfterDraftNote({ onGoToDraft }: { onGoToDraft: () => void }) {
  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-6" data-testid="matchup-after-draft">
      <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4">
        <h2 className="text-[17px] font-bold text-white">Matchups start after the draft</h2>
        <p className="mt-1 text-sm text-white/55">Your schedule is created automatically when the draft ends.</p>
        <button type="button" onClick={onGoToDraft} className="mt-4 flex min-h-12 w-full items-center justify-center rounded-xl bg-[#ff3d81] text-sm font-black uppercase tracking-[0.1em] text-[#ffffff]">
          Go to draft
        </button>
      </div>
    </div>
  )
}

/** Format tabs the simple League home lists as rows, one tap each (dynasty, keeper, specialty formats). */
const SIMPLE_HOME_FORMAT_TABS = new Set([
  'survivor', 'survivor_tribal', 'survivor_challenges', 'survivor_jury', 'survivor_command',
  'dynasty', 'dynasty_picks', 'dynasty_taxi', 'keeper', 'bestball', 'guillotine', 'zombie', 'pirate', 'big_brother', 'idp', 'defense_hub',
])

function LeagueTabRouter({
  activeTab,
  tabDefs,
  leagueId,
  selectedLeague,
  calendarWeek,
  dynastyChatClock = null,
  userTeam,
  teamSlots,
  inviteToken,
  inviteLinksDisabled,
  isOwner,
  isCommissioner,
  isHeadCommissioner,
  onPlayerClick,
  idpLeagueActive,
  idpViewMode,
  idpPositionMode,
  seasonSnapshot,
  leagueDashboard,
  onOpenLeagueSettingsModal,
  settingsOpen,
  onSelectTab,
  isPredraftLifecycle,
  draftDateIso,
  draftSetupSession,
  hasActiveRedraftSeason,
  importedLeagueCount,
  importedWhatsNext = null,
  switchOnlyBy = null,
  nativeScreens = false,
  leagueRail,
  viewerUserId,
  autoOpenFormatWalkthrough,
  onLeaveLeague,
  hubTabMemory,
  onHubTabChange,
  hubSetupDecisions,
  hubDirectEditor,
  settingsSleeperLayout = false,
  settingsInlineCtx,
  fineTuneOpen = false,
  onFineTune,
}: {
  /** The "Fine-tune your league" journey is open (it takes the Draft tab's place until closed). */
  fineTuneOpen?: boolean
  onFineTune?: (open: boolean) => void
  /** Native leagues: Settings edits in place with this context (see settingsInlineCtx in the shell). */
  settingsInlineCtx?: SubPanelContext
  /** An editor asked for from outside the hub, for the screen (Settings or Commissioner) that asked. */
  hubDirectEditor?: { screen: 'settings' | 'commissioner'; editor: HubDirectEditor } | null
  /** Redraft's Sleeper layout of the hub. */
  settingsSleeperLayout?: boolean
  activeTab: string
  tabDefs: TabDef[]
  leagueId: string
  selectedLeague: UserLeague
  /** See `LeagueShellProps.calendarWeek`. */
  calendarWeek: number | null
  /** "Year N · YYYY" for a dynasty league's chat header, from the raw league row (createdAt). */
  dynastyChatClock?: DynastySeasonClock | null
  userTeam: LeagueTeam | null
  teamSlots: UserLeagueTeam[]
  inviteToken: string | undefined
  /** "Disable League Invite Links" is on (the League column the join route also refuses on). */
  inviteLinksDisabled?: boolean
  isOwner: boolean
  isCommissioner: boolean
  isHeadCommissioner: boolean
  onPlayerClick: (playerId: string) => void
  idpLeagueActive: boolean
  idpViewMode: 'offense' | 'defense' | 'full'
  idpPositionMode: string
  seasonSnapshot: LeagueSeasonSnapshot | null
  leagueDashboard: LeagueDashboardView
  onOpenLeagueSettingsModal: (initialPanel?: string | null) => void
  settingsOpen: boolean
  onSelectTab: (tabId: string) => void
  isPredraftLifecycle: boolean
  draftDateIso: string | null
  draftSetupSession: { rounds: number; draftType?: string | null; timerSeconds: number | null } | null
  hasActiveRedraftSeason: boolean
  /** Imported (non AF-hosted) leagues this user has — 10a's "chat is AF-only" note. */
  importedLeagueCount: number
  /** Imported leagues: where the league is hosted, for League home's "What's next?". Null for a native league. */
  importedWhatsNext?: ImportedLeagueLike | null
  /** Imported leagues: who can switch it to AllFantasy, when that is not the viewer. */
  switchOnlyBy?: { names: string[]; platformLabel: string } | null
  /** The league is shown in the workspace (always for native; for an import, unless embedded): use the native screens. */
  nativeScreens?: boolean
  /** The rail's saved matchup summaries — the chat's pinned score card reads this league's entry. */
  leagueRail?: LeagueRailData | null
  /** The signed-in viewer, for the format walkthrough's per-user "seen" flag. */
  viewerUserId: string
  /** The commissioner just created this league and the post-create welcome has finished. */
  autoOpenFormatWalkthrough: boolean
  /** Opens the shell's leave-league dialog (Settings › My Settings › Leave League). */
  onLeaveLeague?: () => void
  /** The hub tab each screen was last on, so closing an editor reopens it there (see `hubTabMemory` in the shell). */
  hubTabMemory?: { settings?: HubTabId; commissioner?: HubTabId }
  onHubTabChange?: (screen: 'settings' | 'commissioner', tab: HubTabId) => void
  /** Before the draft, for a commissioner: the "5 decisions" card at the top of the Commissioner Hub. */
  hubSetupDecisions?: ReactNode
}) {
  const router = useRouter()
  const tab = tabDefs.find((t) => t.id === activeTab)
  const tabLabel = tab?.label ?? activeTab
  const sport = selectedLeague.sport
  const isZombieLeague = isZombieLeagueLike(selectedLeague)

  // Native leagues only (the journey edits through the settings context they carry), for a commissioner.
  const canFineTune = Boolean(isCommissioner && settingsInlineCtx && onFineTune)
  const renderPredraftDraftSetup = () => {
    const teamCount = selectedLeague.teamCount ?? teamSlots.length
    const settings =
      selectedLeague.settings && typeof selectedLeague.settings === 'object' && !Array.isArray(selectedLeague.settings)
        ? (selectedLeague.settings as Record<string, unknown>)
        : {}
    const foundationDefaults =
      settings.foundation_defaults && typeof settings.foundation_defaults === 'object' && !Array.isArray(settings.foundation_defaults)
        ? (settings.foundation_defaults as Record<string, unknown>)
        : {}
    const foundationDraft =
      foundationDefaults.draft && typeof foundationDefaults.draft === 'object' && !Array.isArray(foundationDefaults.draft)
        ? (foundationDefaults.draft as Record<string, unknown>)
        : {}
    const nestedDraftSettings =
      settings.draftSettings && typeof settings.draftSettings === 'object' && !Array.isArray(settings.draftSettings)
        ? (settings.draftSettings as Record<string, unknown>)
        : foundationDraft
    const readString = (...values: unknown[]): string | null => {
      for (const value of values) {
        if (typeof value === 'string' && value.trim().length > 0) return value.trim()
      }
      return null
    }
    const readNumber = (...values: unknown[]): number | null => {
      for (const value of values) {
        const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
        if (Number.isFinite(n) && n > 0) return Math.round(n)
      }
      return null
    }
    const draftType = draftTypeToShow(readString(
      settings.requested_draft_type,
      settings.canonical_draft_mode,
      settings.draft_type,
      nestedDraftSettings.draftType,
      nestedDraftSettings.engineCore,
    ), draftSetupSession?.draftType) ?? 'snake'
    const rounds = draftSetupSession?.rounds ?? readNumber(settings.draft_rounds, nestedDraftSettings.rounds) ?? (sport === 'NCAAF' ? 20 : 15)
    const allowInviteLink =
      typeof settings.league_allow_invite_link === 'boolean'
        ? settings.league_allow_invite_link
        : typeof settings.allow_invite_link === 'boolean'
          ? settings.allow_invite_link
          : true
    const inviteCode = (typeof settings.inviteCode === 'string' && settings.inviteCode.trim()) || inviteToken?.trim() || ''
    // "Disable League Invite Links" in settings writes the League column, which the join route also refuses on.
    // Reading only the settings key left the Draft tab offering a link that answers "disabled".
    const canInvite = (isOwner || isCommissioner) && allowInviteLink && !inviteLinksDisabled && inviteCode.length > 0
    const scoringMode = formatScoringMode(settings)
    const scoringName = typeof selectedLeague.scoring === 'string' ? selectedLeague.scoring.trim() : ''
    const scoringLabel =
      scoringMode === 'Points' && scoringName
        ? `${scoringName.charAt(0).toUpperCase()}${scoringName.slice(1)} points`
        : scoringMode

    // One Draft home for every pre-draft league, whatever the sport, size or draft type (owner, 2026-11-28).
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-5 lg:px-6">
        <PredraftDraftHome
          leagueId={leagueId}
          leagueName={selectedLeague.name}
          sport={String(sport)}
          teamCount={teamCount}
          teams={teamSlots.map((team) => ({
            id: team.id,
            teamName: team.teamName,
            ownerName: team.ownerName,
            avatarUrl: team.avatarUrl,
            draftPosition: team.draftPosition,
            filled: countAssignedManagers([team]) === 1,
          }))}
          draftTypeLabel={formatDraftTypeLabel(draftType) ?? 'Snake'}
          rounds={rounds}
          timerSeconds={draftSetupSession ? (draftSetupSession.timerSeconds ?? 0) : null}
          draftDateIso={draftDateIso}
          scoringLabel={scoringLabel}
          inviteUrl={canInvite ? leagueJoinUrl(inviteCode) : ''}
          isCommissioner={isCommissioner}
          onOpenSettings={onOpenLeagueSettingsModal}
          onFineTune={canFineTune ? () => onFineTune?.(true) : undefined}
          extra={
            isZombieLeague ? (
              <div className="nl-zombie-draft-links">
                {tabDefs.some((tab) => tab.id === 'zombie') && (
                  <button type="button" onClick={() => onSelectTab('zombie')}>
                    Explore Zombie rules <span aria-hidden>→</span>
                  </button>
                )}
                {tabDefs.some((tab) => tab.id === 'league_chat') && (
                  <button type="button" onClick={() => onSelectTab('league_chat')}>
                    Talk with your league <span aria-hidden>→</span>
                  </button>
                )}
              </div>
            ) : null
          }
        />
      </div>
    )
  }

  /*
   * Native league screens (handoff 2026-10-11 §3): AF-hosted leagues get the rebuilt Matchup, Lineup,
   * Waivers, Trades and Standings. Since 2026-11-22 an imported league in the workspace gets all of them too
   * (owner: one look for every league). The routes behind them already serve
   * imports: trades-panel and the trade actions are the Trades tab's own, the lineup save carries the
   * imported Write Authority, standings keep the platform's records, matchup-center reads the provider's
   * week, and the waiver routes are the classic waiver page's own (the screen says a claim on an import stays in
   * AllFantasy). An import keeps the classic Team tab when it has a college roster (C2C / devy: the two-lineup
   * roster lives there). An embedded import keeps every classic screen.
   * The variants whose tab renders something else entirely (Big Brother standings, IDP / Best Ball /
   * college team views) keep the components below.
   */
  // A best ball Guilly league keeps the classic tab like a Best Ball league: its lineup sets itself. The same
  // test the lineup saves refuse by (guillotineBestBall.ts `lineupSetsItself`), so no editor is shown for a
  // save that would be refused.
  // League home and the Matchup tab open on `league.currentWeek`: the week saved at the last sync, which a stalled sync leaves behind.
  const calendarLeague = calendarWeek != null ? { ...selectedLeague, currentWeek: calendarWeek } : selectedLeague
  const nativeScreen = nativeScreenFor(activeTab, {
    hosted: isNativePlatform(selectedLeague.platform),
    inWorkspace: nativeScreens,
    leagueVariant: selectedLeague.leagueVariant,
    idp: idpLeagueActive,
    bestBall: lineupSetsItself(selectedLeague),
    collegeRoster: isCollegeProLeague(selectedLeague),
  })
  /*
   * A paired college + pro league (C2C / Devy) reads as ONE league on every tab: the week across both
   * halves (Matchup), the franchise table (Standings), your franchise (Home), both leagues' moves
   * (Activity, inside LeagueActivityTab), and on Draft / Trades / Waivers — which act on this half only —
   * where the other half's are made. Each renders nothing extra for a league in no pair. Only imported
   * Sleeper / Fantrax halves can be paired today.
   */
  const pairable = isCollegeProPairable(selectedLeague.platform)
  const oneLeagueWeek = (screen: ReactNode) =>
    pairable ? <CollegeProWeek leagueId={leagueId}>{screen}</CollegeProWeek> : screen
  const oneLeagueStandings = (screen: ReactNode) =>
    pairable ? <CollegeProStandings leagueId={leagueId}>{screen}</CollegeProStandings>
      : isNativePlatform(selectedLeague.platform) && isCollegeProLeague(selectedLeague)
        ? <CollegeSeasonPanel leagueId={leagueId}>{screen}</CollegeSeasonPanel>
        : screen
  const oneLeagueHome = (screen: ReactNode) =>
    pairable ? <CollegeProFranchiseCard leagueId={leagueId}>{screen}</CollegeProFranchiseCard>
      : isNativePlatform(selectedLeague.platform) && isCollegeProLeague(selectedLeague)
        ? <HostedCollegeProCard league={selectedLeague} onSelectTab={onSelectTab}>{screen}</HostedCollegeProCard>
        : screen
  const otherHalf = (tab: 'draft' | 'trades' | 'waivers', screen: ReactNode) =>
    pairable ? <CollegeProOtherHalf leagueId={leagueId} tab={tab}>{screen}</CollegeProOtherHalf> : screen
  // Draft also carries the offseason pipeline: who moves up, the rookie pool, the commissioner's checklist.
  const oneLeagueDraft = (screen: ReactNode) =>
    otherHalf('draft', pairable ? <CollegeProDraftPipeline leagueId={leagueId}>{screen}</CollegeProDraftPipeline> : screen)
  if (activeTab === 'waivers' && isDynastyLeague(selectedLeague)) {
    return otherHalf('waivers', <DynastyWaivers key={leagueId} league={selectedLeague} />)
  }
  if (nativeScreen) {
    const firstTab = (...ids: string[]) => ids.find((id) => tabDefs.some((t) => t.id === id)) ?? ids[0]
    const goTo = (id: string) =>
      onSelectTab(
        id === 'roster' ? firstTab('roster', 'team', 'squad')
          : id === 'waivers' ? firstTab('waivers', 'players')
            : id === 'settings' ? firstTab('settings', 'commissioner', 'league')
              : id,
      )
    switch (nativeScreen) {
      case 'matchup':
        // No schedule exists until the draft ends (it is generated then), so there is no matchup to show.
        if (isPredraftLifecycle) return <MatchupAfterDraftNote onGoToDraft={() => onSelectTab('draft')} />
        return oneLeagueWeek(<NativeMatchupScreen league={calendarLeague} onSelectTab={goTo} />)
      case 'lineup':
        // Imported dynasty teams use the roster branch below. Their provider
        // roster may have no AF starter template for the native editor.
        if (isDynastyLeague(selectedLeague)) {
          if (!isNativePlatform(selectedLeague.platform)) break
          return <DynastyTeam key={leagueId} leagueId={leagueId} pirate={hasPirateSurface(selectedLeague)}
            manager={<NativeLineupScreen league={selectedLeague} userTeam={userTeam} onSelectTab={goTo} />} />
        }
        return <NativeLineupScreen league={selectedLeague} userTeam={userTeam} onSelectTab={goTo} />
      case 'waivers':
        return otherHalf('waivers', <NativeWaiversScreen league={selectedLeague} />)
      case 'trades':
        return otherHalf('trades', <NativeTradesScreen league={selectedLeague} teams={teamSlots} />)
      case 'standings':
        // The League page: this week's matchups, the standings, the activity (Sleeper's League tab).
        return oneLeagueStandings(<NativeLeaguePageScreen league={selectedLeague} isCommissioner={isCommissioner} onSelectTab={goTo} onOpenRecordBook={() => { onHubTabChange?.('settings', 'record'); goTo('settings') }} teams={teamSlots.map((team) => ({ id: team.id, teamName: team.teamName || team.ownerName || 'Open seat' }))} />)
    }
  }

  switch (activeTab) {
    case 'native_home': {
      /*
       * "What's next?" leads League Home for every format: the phase in plain English, act-or-wait,
       * who the league is waiting on and the deadline (components/league/whats-next/WhatsNextPanel).
       */
      const pirate = importedWhatsNext == null &&
        (selectedLeague.leagueType === 'pirate' || selectedLeague.leagueVariant === 'pirate')
      const whatsNext = pirate ? <PirateWeekSummary leagueId={leagueId} onSelectTab={onSelectTab} /> : (
        <WhatsNextPanel
          league={selectedLeague}
          userId={viewerUserId}
          isCommissioner={isCommissioner}
          hasTeam={userTeam != null}
          draftDateIso={draftDateIso}
          availableTabIds={tabDefs.map((item) => item.id)}
          onSelectTab={onSelectTab}
          autoOpenWalkthrough={autoOpenFormatWalkthrough}
          imported={importedWhatsNext}
          switchOnlyBy={switchOnlyBy}
        />
      )
      /*
       * Every league gets the one simple League home, whatever the sport, format or host
       * (owner, 2026-11-28: redraft first, then "simplify the dynasty and specialty league homes too").
       * Its next-up card does the "What's next?" job, so the panel is not stacked above it. A format
       * adds only its stakes card (Guillotine, Big Brother; King of the Hill's crown) and one row per format tab (Picks, Taxi,
       * Keepers, Chop…). Survivor too (owner, same day): its island — tribes, council, idols — is the
       * Island tab, so the home lists Island / Tribal / Challenges / Jury rows instead of the whole board.
       * Imported leagues too (owner, same day): their "What's next?" is the main card (it says where the
       * league lives and links there), and nothing that only a hosted league has (invites, announcements,
       * the rules popup, stakes) is shown.
       */
      const imported = importedWhatsNext != null
      const stakesFormat = imported ? null : stakesFormatFor(selectedLeague)
      const plainRedraft = isRedraftFormatUserLeague(selectedLeague) && guillyTabKind(selectedLeague, true) == null && !pirate
      return oneLeagueHome(
        <NflRedraftLeagueHomeDashboard
          league={calendarLeague}
          leagueId={leagueId}
          teamSlots={teamSlots}
          userTeamName={userTeam?.teamName ?? null}
          isCommissioner={isCommissioner}
          draftDateIso={draftDateIso}
          hasActiveRedraftSeason={hasActiveRedraftSeason}
          onOpenSettings={onOpenLeagueSettingsModal}
          onOpenTab={onSelectTab}
          availableTabIds={tabDefs.map((item) => item.id)}
          rulesSlot={imported ? undefined : <LeagueRulesHomeHost leagueId={leagueId} blocked={settingsOpen} />}
          imported={imported}
          formatRows={tabDefs.filter((item) => SIMPLE_HOME_FORMAT_TABS.has(item.id))}
          formatSlot={imported && hasPirateSurface(selectedLeague)
            ? <PirateActionLauncher home leagueId={leagueId} primary="protections" live={false} />
            : stakesFormat ? <LeagueStakesCard leagueId={leagueId} format={stakesFormat} onSelectTab={onSelectTab} />
            : !imported && isKingOfTheHillLeague(selectedLeague) ? <KingOfTheHillHomeCard leagueId={leagueId} /> : null}
          nextSlot={plainRedraft && !imported ? undefined : whatsNext}
        />,
      )
    }
    case 'home':
      return oneLeagueHome(
        <NflRedraftLeagueHomeDashboard
          league={calendarLeague}
          leagueId={leagueId}
          teamSlots={teamSlots}
          userTeamName={userTeam?.teamName ?? null}
          isCommissioner={isCommissioner}
          draftDateIso={draftDateIso}
          hasActiveRedraftSeason={hasActiveRedraftSeason}
          onOpenSettings={onOpenLeagueSettingsModal}
          onOpenTab={onSelectTab}
        />
      )
    case 'matchups':
    case 'matchup':
      // A Guilly league has no opponent, so it has no Matchup: the shell sends this tab to its Chop page
      // (GUILLY_MATCHUP_ALIASES). This is the frame before that lands — the same page, never a head-to-head card.
      if (guillyTabKind(selectedLeague, isNativePlatform(selectedLeague.platform)) === 'imported') return <ImportedGuillyTab leagueId={leagueId} sport={sport} />
      if (guillyTabKind(selectedLeague, isNativePlatform(selectedLeague.platform)) === 'native') {
        return <GuillotineTab leagueId={leagueId} sport={sport} leagueName={selectedLeague.name} />
      }
      return oneLeagueWeek(<MatchupTabContainer league={calendarLeague} />)
    case 'schedule':
      if (isNflRedraftCoreDashboardFromUserLeague(selectedLeague)) {
        return <CanonicalRedraftScheduleTab leagueId={leagueId} isCommissioner={isCommissioner} platform={selectedLeague.platform} />
      }
      return <ScheduleTab league={selectedLeague} tabLabel={tabLabel} isCommissioner={isCommissioner} />
    case 'draft':
      if (fineTuneOpen && canFineTune && settingsInlineCtx) {
        return oneLeagueDraft(
          // Not a scroll box: the page around it scrolls, and one here would hold an editor's Save bar at its end.
          <div className="flex min-w-0 flex-col px-4 py-5 lg:px-6">
            <FineTuneLeague ctx={settingsInlineCtx} onClose={() => onFineTune?.(false)} />
          </div>,
        )
      }
      if (isPredraftLifecycle) return oneLeagueDraft(renderPredraftDraftSetup())
      return oneLeagueDraft(
        <>
        <DraftRecapCard leagueId={leagueId} />
        <DraftTab
          league={selectedLeague}
          teams={teamSlots}
          isOwner={isOwner}
          isCommissioner={isCommissioner}
          inviteToken={inviteToken}
          idpLeagueUi={idpLeagueActive}
          seasonSnapshot={seasonSnapshot}
          standingsPresentation={leagueDashboard.standings}
          onOpenLeagueSettings={onOpenLeagueSettingsModal}
          onOpenFineTune={canFineTune ? () => onFineTune?.(true) : undefined}
        />
        </>,
      )
    case 'redraft':
      return <RedraftTab leagueId={leagueId} idpLeagueUi={idpLeagueActive} platform={selectedLeague.platform} />
    case 'bestball':
      return <BestBallTab leagueId={leagueId} sport={sport} onPlayerClick={onPlayerClick} />
    case 'guillotine':
      // An imported league is chopped by its provider: its tab reads the provider's scores, not our engine.
      if (guillyTabKind(selectedLeague, isNativePlatform(selectedLeague.platform)) === 'imported') return <ImportedGuillyTab leagueId={leagueId} sport={sport} />
      return (
        <GuillotineTab leagueId={leagueId} sport={sport} leagueName={selectedLeague.name} />
      )
    case 'pirate':
      return <PirateHome leagueId={leagueId} isCommissioner={isCommissioner} />
    case 'dynasty':
    case 'dynasty_taxi':
    case 'dynasty_picks': {
      const dynastyHome = <DynastyHome leagueId={leagueId} view={activeTab as 'dynasty' | 'dynasty_taxi' | 'dynasty_picks'} />
      // An imported league has no Draft tab in season (`?view=draft` falls back to Matchup), so the paired
      // college + pro draft pipeline also rides on Draft picks, where its managers already look.
      return activeTab === 'dynasty_picks' ? oneLeagueDraft(dynastyHome) : dynastyHome
    }
    case 'devy':
      return (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4 lg:px-6">
          <DevyHome leagueId={leagueId} isCommissioner={isCommissioner} />
        </div>
      )
    case 'survivor':
      return <SurvivorHome leagueId={leagueId} />
    case 'survivor_tribal':
      return <SurvivorLeagueDeepLinkPanel leagueId={leagueId} tabId="survivor_tribal" />
    case 'survivor_challenges':
      return <SurvivorLeagueDeepLinkPanel leagueId={leagueId} tabId="survivor_challenges" />
    case 'survivor_chimmy':
      return <SurvivorLeagueDeepLinkPanel leagueId={leagueId} tabId="survivor_chimmy" />
    case 'survivor_exile':
      return <SurvivorLeagueDeepLinkPanel leagueId={leagueId} tabId="survivor_exile" />
    case 'survivor_jury':
      return <SurvivorLeagueDeepLinkPanel leagueId={leagueId} tabId="survivor_jury" />
    case 'survivor_command':
      return <SurvivorLeagueDeepLinkPanel leagueId={leagueId} tabId="survivor_command" />
    case 'tracker':
      return <CompetitionTracker key={leagueId} leagueId={leagueId} />
    case 'zombie':
      return <ZombieHome leagueId={leagueId} />
    case 'big_brother':
    case 'bb_hoh':
    case 'bb_veto':
    case 'bb_voting':
    case 'bb_jury':
    case 'bb_twists':
    case 'bb_history': {
      const bbView =
        activeTab === 'bb_hoh'
          ? 'hoh'
          : activeTab === 'bb_veto'
            ? 'veto'
            : activeTab === 'bb_voting'
              ? 'voting'
              : activeTab === 'bb_jury'
                ? 'jury'
                : activeTab === 'bb_twists'
                  ? 'twists'
                  : activeTab === 'bb_history'
                    ? 'history'
                    : 'house'
      return (
        <BigBrotherHome leagueId={leagueId} initialView={bbView} isCommissioner={isCommissioner} shellNav />
      )
    }
    case 'salary_cap':
    case 'cap_dashboard':
    case 'cap_contracts':
    case 'cap_team_builder':
    case 'cap_auction':
    case 'cap_ai':
    case 'cap_rules':
      return (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4 lg:px-6">
          <SalaryCapHome leagueId={leagueId} initialView={salaryCapViewForTab(activeTab)} shellNav />
        </div>
      )
    case 'bb_command':
      return isCommissioner ? (
        <BigBrotherCommandDashboard leagueId={leagueId} />
      ) : (
        <div className="rounded-xl border border-white/[0.08] bg-[#0a1228]/80 p-6 text-center text-sm text-white/55">
          Commissioner tools only.
        </div>
      )
    case 'legacy':
      return (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4 lg:px-6">
          <LegacyHome league={selectedLeague} leagueId={leagueId} />
        </div>
      )
    case 'draft_intel':
      return (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4 lg:px-6">
          <DraftIntelHome league={selectedLeague} leagueId={leagueId} />
        </div>
      )
    case 'my_career':
      return <LeagueRecordScreen league={selectedLeague} mode="career" />
    case 'league_rankings':
      return <LeagueRecordScreen league={selectedLeague} mode="rankings" />
    case 'trade_ideas':
      return <TradeIdeasScreen league={selectedLeague} teams={teamSlots} onOpenTab={onSelectTab} />
    case 'decide':
      return (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4 lg:px-6">
          {/* An imported Guilly league's League home leads with where the viewer stands against the chop line. */}
          {guillyTabKind(selectedLeague, isNativePlatform(selectedLeague.platform)) === 'imported' ? (
            <ImportedGuillyChopCard
              leagueId={leagueId}
              platform={selectedLeague.platform}
              yourRosterId={userTeam?.externalId != null ? String(userTeam.externalId) : null}
              onOpenGuilly={() => onSelectTab('guillotine')}
            />
          ) : null}
          <DecideHome
            league={selectedLeague}
            teams={teamSlots}
            userTeamId={userTeam?.id ?? null}
            isCommissioner={Boolean(isCommissioner)}
            onOpenTab={onSelectTab}
          />
        </div>
      )
    case 'idp':
      return <IDPHome leagueId={leagueId} />
    case 'defense_hub':
      return <DefenseHubClient leagueId={leagueId} embedded />
    case 'keeper':
      return <KeeperSelectionTab leagueId={leagueId} />
    case 'team':
    case 'roster':
    case 'squad': {
      const standardRoster = (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {/* Draft-aware live roster (Sleeper leagues): current roster incl.
              in-progress draft picks; renders nothing for other platforms. */}
          <div className="px-4 pt-4 lg:px-6">
            <LiveRosterPanel leagueId={leagueId} />
          </div>
          {/*
            What a kicker is worth here — one number for every kicker, because kicker rank does
            not persist (see components/league/KickerValuePanel.tsx). Renders nothing at all in
            a league that starts no kicker, so this line is inert for the leagues it does not
            apply to rather than showing an empty box.
          */}
          <div className="px-4 pt-3 lg:px-6">
            <KickerValuePanel leagueId={leagueId} />
          </div>
          {/* Only renders when this league starts defenders or kickers. */}
          <div className="px-4 pt-3 lg:px-6">
            <ValuesPageLink leagueId={leagueId} />
          </div>
          <TeamTab
            league={selectedLeague}
            userTeam={userTeam}
            onPlayerClick={onPlayerClick}
            inviteToken={inviteToken}
            sport={sport}
            idpLeagueUi={idpLeagueActive}
            idpViewMode={idpViewMode}
            idpPositionMode={idpPositionMode}
            // returnTo brings Settings' Back button home to this league tab instead of /core (a click
            // handler, so window is defined).
            onUserSettingsClick={() =>
              router.push(`/settings?returnTo=${encodeURIComponent(window.location.pathname + window.location.search || `/league/${leagueId}`)}`)
            }
          />
        </div>
      )
      /*
        A college + pro league (C2C / Devy) shows both lineups on one page. Every other league,
        and any failure to read the two halves, keeps the standard roster view above.
      */
      if (isDynastyLeague(selectedLeague)) {
        return <DynastyTeam key={leagueId} leagueId={leagueId} pirate={hasPirateSurface(selectedLeague)} manager={standardRoster}
          campusToCanton={isNativePlatform(selectedLeague.platform) && campusSport(selectedLeague) !== null} />
      }
      // Sleeper is the pro half; Fantrax is the college half, which builds the same page from its pro league.
      if ((selectedLeague.platform !== 'sleeper' && selectedLeague.platform !== 'fantrax') || !isCollegeProLeague(selectedLeague)) {
        return standardRoster
      }
      return (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <CollegeProRoster leagueId={leagueId} onPlayerClick={onPlayerClick} fallback={standardRoster} />
        </div>
      )
    }
    case 'league':
      return (
        <LeagueTab
          league={selectedLeague}
          teams={teamSlots}
          seasonSnapshot={seasonSnapshot}
          leagueDashboard={leagueDashboard}
          isOwner={isOwner}
          isCommissioner={isCommissioner}
          inviteToken={inviteToken}
          idpLeagueUi={idpLeagueActive}
          userTeam={userTeam ? { id: userTeam.id, teamName: userTeam.teamName } : null}
        />
      )
    case 'activity':
      return <LeagueActivityTab leagueId={leagueId} />
    case 'news':
      return <LeaguePlayerNewsTab leagueId={leagueId} sport={String(selectedLeague.sport ?? 'NFL')} dynasty={isDynastyLeague(selectedLeague)} />
    case 'league_chat': {
      /*
       * 10a. This case used to render a card telling the reader that chat was
       * somewhere else — a tab that, when clicked, pointed at another control.
       * It now renders the real `LeagueChatPanel`, which already existed in full
       * and was reachable only through a component nothing imported. Imported
       * leagues get an explicit "chat lives on your source platform" state
       * rather than an empty room; see LeagueChatSurface for why.
       */
      const chatSurface = (
        <LeagueChatSurface
          leagueId={leagueId}
          leagueName={selectedLeague.name ?? 'League'}
          dynastyBackground={usesDynastyBackground(selectedLeague)}
          dynastyClock={dynastyChatClock}
          platform={selectedLeague.platform}
          isCommissioner={isCommissioner}
          teamCount={selectedLeague.teamCount ?? null}
          importedLeagueCount={importedLeagueCount}
          redraftSport={resolveRedraftIdentity(selectedLeague)?.sport ?? null}
          matchup={leagueRail?.matchups?.[leagueId] ?? null}
          // A native Guilly league adds #graveyard, the chopped managers' room.
          guillotine={Boolean(selectedLeague.guillotineMode)}
        />
      )
      return (
        <div className="flex min-h-0 flex-1 flex-col" data-testid="g32-league-chat-tab">
          {/* A paired college + pro import: one card naming where both halves talk (CollegeProChat). */}
          {pairable && !isAfHostedPlatform(selectedLeague.platform) ? <CollegeProChat leagueId={leagueId}>{chatSurface}</CollegeProChat> : chatSurface}
        </div>
      )
    }
    case 'commissioner':
      /*
       * Every league's Commissioner tab is the Settings hub opened on Commissioner Hub (native 2026-12-01, imported
       * 2026-12-02). An imported league's hub is read-only for its rules (they live on the host) and adds what its
       * old Commissioner screen had: the switch to AllFantasy, the host link, league health, Commissioner OS, the
       * league's tabs as rows, and "All settings" for the modal it keeps on the AllFantasy side.
       */
      return (
        <LeagueSettingsHubTab
          // Keyed apart from Settings so switching between the two lands on each one's own tab.
          key="hub-commissioner"
          initialTab={hubTabMemory?.commissioner ?? 'hub'}
          onTabChange={(tab) => onHubTabChange?.('commissioner', tab)}
          setupDecisions={hubSetupDecisions}
          sleeperLayout={settingsSleeperLayout}
          directEditor={hubDirectEditor?.screen === 'commissioner' ? hubDirectEditor.editor : null}
          league={selectedLeague}
          viewerUserId={viewerUserId}
          isCommissioner={isCommissioner}
          isHeadCommissioner={isHeadCommissioner}
          onOpenEditor={(panelId) => onOpenLeagueSettingsModal(panelId)}
          onLeaveLeague={onLeaveLeague}
          inlineCtx={settingsInlineCtx}
          onOpenTab={onSelectTab}
          extraSlots={
            importedWhatsNext
              ? {
                  importedCommish: <ImportedSwitchSlot leagueId={leagueId} />,
                  importedHost: (
                    <ImportedHostCard
                      leagueName={importedWhatsNext.name ?? null}
                      platform={importedWhatsNext.platform}
                      sourceLeagueId={importedWhatsNext.sourceLeagueId}
                      season={importedWhatsNext.season ?? null}
                      sport={importedWhatsNext.sport}
                    />
                  ),
                  leagueHealth: (
                    <ImportedLeagueHealth
                      leagueId={leagueId}
                      onOpenTab={onSelectTab}
                      platform={importedWhatsNext.platform}
                      sourceLeagueId={importedWhatsNext.sourceLeagueId}
                    />
                  ),
                  ...(isOwner ? { commissionerOs: <CommissionerOsRow leagueId={leagueId} /> } : {}),
                }
              : {
                  nativeUndo: <NativeCommissionerExtras leagueId={leagueId} />,
                  weeklyJobs: <WeeklyJobs leagueId={leagueId} currentWeek={selectedLeague?.currentWeek ?? null} />,
                  ...(isOwner ? { commissionerOs: <CommissionerOsRow leagueId={leagueId} /> } : {}),
                  leagueHealth: (
                    <NativeLeagueHealth
                      league={selectedLeague}
                      leagueId={leagueId}
                      onOpenTab={onSelectTab}
                      onOpenSettings={(panel) => onOpenLeagueSettingsModal(panel)}
                    />
                  ),
                }
          }
          allSettings={importedWhatsNext ? { onOpen: () => onOpenLeagueSettingsModal(null) } : undefined}
        />
      )
    case 'players':
      return (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4 lg:px-6">
          <PlayersTab league={selectedLeague} onPlayerClick={onPlayerClick} sport={sport} />
        </div>
      )
    case 'waivers':
      return otherHalf('waivers', <SportAwareWaiverWire leagueId={leagueId} />)
    case 'trend':
      return <TrendTab league={selectedLeague} onPlayerClick={onPlayerClick} sport={sport} />
    case 'trades':
      return otherHalf('trades', <TradesTab league={selectedLeague} teams={teamSlots} />)
    case 'scores':
      return (
        <ScoresTab league={selectedLeague} sport={sport} idpLeagueUi={idpLeagueActive} />
      )
    case 'finance':
      return <FinanceTab leagueId={leagueId} isCommissioner={isCommissioner} />
    case 'war_room':
      return <WarRoomTab league={selectedLeague} sport={sport} calendarWeek={calendarWeek} />
    case 'ai_coaching':
      return <AICoachingTab league={selectedLeague} userTeam={userTeam} sport={sport} />
    case 'history':
      return <HistoryTab league={selectedLeague} />
    case 'settings':
      return (
        <LeagueSettingsHubTab
          key="hub-settings"
          initialTab={hubTabMemory?.settings}
          onTabChange={(tab) => onHubTabChange?.('settings', tab)}
          setupDecisions={hubSetupDecisions}
          sleeperLayout={settingsSleeperLayout}
          directEditor={hubDirectEditor?.screen === 'settings' ? hubDirectEditor.editor : null}
          league={selectedLeague}
          viewerUserId={viewerUserId}
          isCommissioner={isCommissioner}
          isHeadCommissioner={isHeadCommissioner}
          onOpenEditor={(panelId) => onOpenLeagueSettingsModal(panelId)}
          onLeaveLeague={onLeaveLeague}
          inlineCtx={settingsInlineCtx}
        />
      )
    case 'standings':
      if (selectedLeague.leagueVariant === 'big_brother') return <StandingsTab league={selectedLeague} />
      if (isNflRedraftCoreDashboardFromUserLeague(selectedLeague)) {
        return <RedraftStandingsPlayoffsView leagueId={leagueId} isCommissioner={isCommissioner} />
      }
      return oneLeagueStandings(
        <StandingsTab league={selectedLeague} tabLabel={tabLabel} idpLeagueUi={idpLeagueActive} />,
      )
    case 'fixtures':
      return <FixturesTab league={selectedLeague} tabLabel={tabLabel} />
    case 'transfers':
      return <TransfersTab league={selectedLeague} tabLabel={tabLabel} />
    case 'table':
      return <TableTab league={selectedLeague} tabLabel={tabLabel} />
    case 'leaderboard':
      return <LeaderboardTab league={selectedLeague} tabLabel={tabLabel} />
    case 'my-picks':
      return <MyPicksTab league={selectedLeague} tabLabel={tabLabel} />
    default:
      return <LeagueTabPlaceholder league={selectedLeague} tabLabel={tabLabel} />
  }
}

const LEAGUE_TAB_NAV_ICONS: Record<string, LucideIcon> = {
  home: House,
  matchup: Swords,
  matchups: Swords,
  draft: LayoutGrid,
  redraft: RotateCcw,
  team: User,
  roster: ClipboardList,
  squad: Users,
  league: Shield,
  league_chat: MessageSquare,
  commissioner: ShieldCheck,
  players: Shirt,
  waivers: ClipboardList,
  trend: LineChart,
  trades: ArrowLeftRight,
  scores: BarChart3,
  finance: Wallet,
  war_room: Telescope,
  ai_coaching: Brain,
  history: History,
  standings: ListOrdered,
  fixtures: CalendarDays,
  transfers: Repeat2,
  table: Table,
  leaderboard: Trophy,
  'my-picks': Crosshair,
  schedule: CalendarRange,
  dynasty: Landmark,
  dynasty_taxi: CarTaxiFront,
  dynasty_picks: Ticket,
  bestball: Sparkles,
  guillotine: Scissors,
  pirate: Anchor,
  survivor: TreePalm,
  survivor_tribal: Flame,
  survivor_challenges: Zap,
  survivor_chimmy: Sparkles,
  survivor_exile: Ban,
  survivor_jury: Scale,
  survivor_command: LayoutDashboard,
  zombie: Skull,
  big_brother: Eye,
  bb_hoh: Crown,
  bb_veto: Shield,
  bb_voting: Vote,
  bb_jury: Scale,
  bb_twists: Wand2,
  bb_history: ScrollText,
  bb_command: LayoutDashboard,
  salary_cap: Wallet,
  cap_dashboard: Gauge,
  cap_contracts: FileText,
  cap_team_builder: Hammer,
  cap_auction: Gavel,
  cap_ai: Bot,
  cap_rules: ScrollText,
  idp: ShieldPlus,
  keeper: Lock,
  settings: Settings,
}

function LeagueTabNavGlyph({
  tabId,
  className,
  active,
}: {
  tabId: string
  className?: string
  active: boolean
}) {
  const Icon = LEAGUE_TAB_NAV_ICONS[tabId] ?? LayoutGrid
  return (
    <span className="relative inline-flex shrink-0">
      <Icon className={className} strokeWidth={2.25} aria-hidden />
      {tabId === 'trend' && !active ? (
        <span
          className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-[#ff3d81] ring-2 ring-[#0a1228]"
          aria-hidden
        />
      ) : null}
    </span>
  )
}

/** Exported for the DB-free skin harness at /e2e/league-type-skins; the page itself is the only real caller. */
export function LeagueHeader({
  league,
  leagueId,
  tabs,
  activeTab,
  onTabChange,
  rosterIssueCount = 0,
  compactTitleRow = false,
  onOpenLeagueSettingsModal,
  memberGearMenu,
  onGoHome,
  idpLeagueActive = false,
  idpViewMode = 'full',
  onIdpViewModeChange,
  devyLeagueActive = false,
  devyBucketStats = { active: 0, taxi: 0, devy: 0 },
  c2cLeagueActive = false,
  c2cConfig = null,
  isCommissioner = false,
  onOpenCommissionerSettings,
  survivorLeagueActive = false,
  zombieLeagueActive = false,
  idpCapEnabled = false,
  capSummary = null,
  capRosterId = null,
}: {
  league: UserLeague
  leagueId: string
  tabs: TabDef[]
  activeTab: string
  onTabChange: (t: string) => void
  /** Illegal roster / lineup issue count for Team / Roster / Squad tab badge. */
  rosterIssueCount?: number
  /** When true, title row is hidden (content lives in `SpecialtyLeagueHomeHero`). */
  compactTitleRow?: boolean
  /** Opens the full League Settings modal (commissioner / co-comm hub, or member card grid). */
  onOpenLeagueSettingsModal: () => void
  /** When set, header gear opens a compact menu (regular members) instead of the full modal. */
  memberGearMenu: null | {
    onEditTeam: () => void
    onCoOwners: () => void
    onPreviousLeagues: () => void
    onLeaveLeague: () => void
  }
  onGoHome: () => void
  idpLeagueActive?: boolean
  idpViewMode?: 'offense' | 'defense' | 'full'
  onIdpViewModeChange?: (m: 'offense' | 'defense' | 'full') => void
  devyLeagueActive?: boolean
  devyBucketStats?: { active: number; taxi: number; devy: number }
  c2cLeagueActive?: boolean
  c2cConfig?: C2CConfigClient | null
  isCommissioner?: boolean
  onOpenCommissionerSettings?: () => void
  /** Survivor format - show quick links + Commissioner entry (same pattern as Devy/C2C). */
  survivorLeagueActive?: boolean
  /** Zombie format - horde hub quick links + Commissioner. */
  zombieLeagueActive?: boolean
  idpCapEnabled?: boolean
  capSummary?: {
    totalCap: number
    availableCap: number
  } | null
  capRosterId?: string | null
}) {
  const { t, language } = useLanguage()
  const [memberGearOpen, setMemberGearOpen] = useState(false)
  const [headerAvatarFailed, setHeaderAvatarFailed] = useState(false)
  const memberGearWrapRef = useRef<HTMLDivElement>(null)
  const headerAvatarSrc = leagueAvatarSrc(league.logoUrl ?? league.avatarUrl)
  // No league image (or it failed to load): the AF crest for this league's sport and type.
  const headerCrestSrc = getLeagueCrestUrlFor(league)
  const headerImageSrc = headerAvatarSrc && !headerAvatarFailed ? headerAvatarSrc : headerCrestSrc
  const draftTypeRaw =
    (league.settings?.draftType as string | undefined) ?? (league.settings?.draft_type as string | undefined)
  const headerSummary = buildLeagueSummaryLine({
    sport: league.sport,
    teamCount: league.teamCount,
    concept: formatConceptLabel({
      leagueType: league.leagueType,
      leagueVariant: league.leagueVariant,
      isDynasty: league.isDynasty,
      guillotineMode: league.guillotineMode,
      bestBallMode: league.bestBallMode,
      fallbackFormat: league.format,
    }),
    draftType: formatDraftTypeLabel(draftTypeRaw),
    scoringPreset: formatScoringPresetLabel(league.scoring, league.settings),
    timezone: readLeagueTimezone(league.settings),
  })
  const headerSportLabel = String(league.sport ?? 'NFL').toUpperCase() === 'NCAAF' ? 'NCAAF' : String(league.sport ?? 'NFL').toUpperCase()
  const headerSeasonLabel = Number.isFinite(Number(league.season)) ? `${Number(league.season)} season` : 'Current season'
  const headerStatusLabel = leagueLifecycleLabel(league.lifecycleState, league.status)

  useEffect(() => {
    setHeaderAvatarFailed(false)
  }, [headerAvatarSrc])

  useEffect(() => {
    if (!memberGearOpen) return
    const close = () => setMemberGearOpen(false)
    const onDocDown = (e: MouseEvent) => {
      const el = memberGearWrapRef.current
      if (el && !el.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('mousedown', onDocDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDocDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [memberGearOpen])

  const capPct =
    capSummary && capSummary.totalCap > 0 ? capSummary.availableCap / capSummary.totalCap : 0
  // The af-lsk-tone-* classes re-colour these pale tints for light mode (league-type-skin.css).
  const capPillClass =
    capPct > 0.3
      ? 'af-lsk-tone-good border-cap-green/50 bg-cap-green/15 text-emerald-100'
      : capPct > 0.1
        ? 'af-lsk-tone-warn border-cap-amber/45 bg-cap-amber/15 text-amber-100'
        : 'af-lsk-tone-bad border-cap-red/45 bg-cap-red/15 text-red-100'
  return (
    <div
      className="af-lsk-header sticky top-0 z-[45] isolate flex-shrink-0 backdrop-blur-xl"
      data-testid="league-command-center-header"
    >
      {/* Tinted by the league type's skin (components/league/league-type-skin.css). */}
      <div aria-hidden className="af-lsk-header-glow pointer-events-none absolute inset-x-0 top-0 -z-10 h-24 opacity-70" />
      <div
        className={cn(
          'relative flex flex-wrap items-start gap-3 px-4 pb-2 sm:px-5',
          compactTitleRow ? 'pt-3' : 'pt-4',
        )}
      >
        <div
          className={cn(
            'flex h-10 w-10 flex-shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-white/[0.1] bg-white/[0.04] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]',
            compactTitleRow && 'hidden',
            !headerImageSrc ? 'bg-gradient-to-br from-fuchsia-500 via-rose-500 to-rose-700 text-lg' : '',
          )}
          aria-hidden
        >
          {headerImageSrc ? (
            <Image
              src={headerImageSrc}
              alt=""
              width={40}
              height={40}
              unoptimized
              className={cn('h-10 w-10 rounded-2xl', headerImageSrc === headerCrestSrc ? 'object-contain' : 'object-cover')}
              onError={() => {
                if (headerImageSrc === headerAvatarSrc) setHeaderAvatarFailed(true)
              }}
            />
          ) : (
            <span className="drop-shadow">{leagueTabSportEmoji(league.sport)}</span>
          )}
        </div>

        <div
          className={cn(
            'min-w-0 flex-1 basis-[min(100%,12rem)]',
            compactTitleRow && 'hidden',
          )}
        >
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h1 className="max-w-full truncate text-[17px] font-black leading-tight tracking-tight text-white sm:text-lg">
              {league.name}
            </h1>
            {isCommissioner ? (
              <span
                className="af-lsk-tone-warn inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-400/35 bg-amber-400/10 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-amber-200/90"
                data-testid="league-header-commissioner-badge"
                title="You are a commissioner of this league"
              >
                <Crown className="h-2.5 w-2.5" aria-hidden />
                Commish
              </span>
            ) : null}
            <span className="whitespace-normal text-[12px] leading-snug text-white/50 sm:text-[13px]">
              {headerSummary}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <span
              className={cn(
                'inline-flex min-h-6 items-center rounded-full border px-2 text-[11px] font-black uppercase tracking-[0.14em]',
                'af-lsk-chip',
              )}
              data-testid="league-header-sport-badge"
            >
              {headerSportLabel}
            </span>
            <span className="inline-flex min-h-6 items-center rounded-full border border-white/10 bg-white/[0.04] px-2 text-[11px] font-bold uppercase tracking-[0.12em] text-white/65">
              {headerSeasonLabel}
            </span>
            <span className="af-lsk-tone-good inline-flex min-h-6 items-center rounded-full border border-emerald-300/20 bg-emerald-500/[0.08] px-2 text-[11px] font-bold uppercase tracking-[0.12em] text-emerald-100/85" data-testid="league-header-status-chip">
              {headerStatusLabel}
            </span>
            {isCollegeProPairable(league.platform) ? <CollegeProPairChip leagueId={leagueId} /> : null}
            {idpLeagueActive ? (
              <span className="idp-creator-badge flex-shrink-0 whitespace-nowrap">* Created by TheCiege</span>
            ) : null}
            {c2cLeagueActive && c2cConfig ? (
              <>
                {c2cConfig.createdByTheCiege !== false ? (
                  <span className="c2c-creator-badge flex-shrink-0 whitespace-nowrap" data-testid="c2c-creator-badge">
                    * Created by TheCiege
                  </span>
                ) : null}
                <span
                  className="flex h-6 flex-shrink-0 items-stretch overflow-hidden rounded-full border border-white/[0.12] text-[11px] font-bold uppercase tracking-wide"
                  data-testid="c2c-sport-pair-pill"
                  title={c2cSportPairShort(c2cConfig.sportPair).label}
                >
                  <span className="flex items-center bg-violet-600/45 px-2 text-violet-50">
                    {c2cSportPairShort(c2cConfig.sportPair).left}
                  </span>
                  <span className="flex items-center px-1 text-white/50">{'<->'}</span>
                  <span className="flex items-center bg-blue-600/45 px-2 text-blue-50">
                    {c2cSportPairShort(c2cConfig.sportPair).right}
                  </span>
                </span>
                <span
                  className="flex-shrink-0 rounded-full border border-white/[0.1] px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white/90"
                  style={{
                    background: 'linear-gradient(90deg, rgba(124,58,237,0.35), rgba(37,99,235,0.35))',
                  }}
                  data-testid="c2c-dynasty-pill"
                >
                  Dynasty · C2C
                </span>
              </>
            ) : null}
            {devyLeagueActive ? (
              <>
                <span
                  className="devy-creator-badge flex-shrink-0 whitespace-nowrap"
                  data-testid="devy-creator-badge"
                >
                  * Created by TheCiege
                </span>
                <span
                  className="flex-shrink-0 rounded-full border border-white/[0.1] px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white/90"
                  style={{
                    background: 'linear-gradient(90deg, rgba(124,58,237,0.35), rgba(37,99,235,0.35))',
                  }}
                  data-testid="devy-dynasty-pill"
                >
                  Dynasty · Devy
                </span>
              </>
            ) : null}
          </div>
          {idpLeagueActive && onIdpViewModeChange ? (
            <div className="mt-2 flex max-w-md flex-wrap gap-1 rounded-lg border border-white/[0.08] bg-black/20 p-1">
              {(['offense', 'defense', 'full'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onIdpViewModeChange(m)}
                  className={`flex-1 rounded-md px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide ${
                    idpViewMode === m
                      ? m === 'offense'
                        ? 'bg-idp-offense/25 text-blue-100'
                        : m === 'defense'
                          ? 'bg-idp-defense/25 text-red-100'
                          : 'bg-idp-combined/25 text-violet-100'
                      : 'text-white/45 hover:bg-white/[0.04]'
                  }`}
                  data-testid={`idp-view-${m}`}
                >
                  {m === 'full' ? 'Full team' : m}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div
          className={cn(
            'ml-auto flex min-w-0 flex-shrink-0 flex-col items-end gap-2 sm:max-w-[42%]',
            compactTitleRow && 'w-full',
          )}
        >
          <div className="flex w-full flex-col items-end gap-1">
            {c2cLeagueActive && c2cConfig ? (
              <span
                className="whitespace-nowrap rounded-full border border-violet-500/35 bg-violet-500/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-violet-100"
                data-testid="c2c-score-mode-chip"
              >
                {c2cScoreModeChip(c2cConfig)}
              </span>
            ) : null}
            {idpCapEnabled && capSummary && capRosterId ? (
              <Link
                href={`/idp/cap/${leagueId}?rosterId=${encodeURIComponent(capRosterId)}`}
                className={`whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-bold tracking-wide transition hover:brightness-110 ${capPillClass}`}
                data-testid="idp-cap-header-pill"
              >
                CAP: ${capSummary.availableCap.toFixed(1)}M
              </Link>
            ) : null}
            {devyLeagueActive ? (
              <div
                className="flex max-w-[200px] flex-wrap items-center justify-end gap-x-2 gap-y-0.5 text-[11px] font-semibold text-white/70 sm:max-w-none sm:text-[11px]"
                data-testid="devy-bucket-stats"
              >
                <span className="inline-flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--devy-active)' }} />
                  {devyBucketStats.active} NFL
                </span>
                <span className="text-white/25">·</span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--devy-taxi)' }} />
                  {devyBucketStats.taxi} Taxi
                </span>
                <span className="text-white/25">·</span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--devy-devy)' }} />
                  {devyBucketStats.devy} Devy
                </span>
              </div>
            ) : null}
          </div>

          <div className="relative flex flex-wrap items-center justify-end gap-1" ref={memberGearWrapRef}>
            <LeagueFormatFaqLink league={league} className="text-white/80" />
            <button
              type="button"
              onClick={onGoHome}
              className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl border border-white/[0.12] bg-white/[0.04] text-white/60 transition hover:border-[#ff3d81]/40 hover:bg-[#ff3d81]/10 hover:text-[#ff9ec0]"
              aria-label={t('league.header.dashboardHome')}
              data-testid="league-header-home"
            >
              <Home className="h-[18px] w-[18px]" strokeWidth={2} />
            </button>
            <button
              type="button"
              onClick={() => {
                if (memberGearMenu) setMemberGearOpen((o) => !o)
                else onOpenLeagueSettingsModal()
              }}
              aria-expanded={memberGearMenu ? memberGearOpen : undefined}
              aria-haspopup={memberGearMenu ? 'menu' : undefined}
              className={cn(
                'flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl border border-white/[0.12] bg-white/[0.04] transition hover:border-[#ff3d81]/40 hover:bg-[#ff3d81]/10',
                memberGearOpen ? 'text-[#ff9ec0]' : 'text-white/50 hover:text-[#ff9ec0]',
              )}
              aria-label={memberGearMenu ? t('league.header.leagueMenu') : t('league.header.leagueSettings')}
              data-testid="league-header-settings"
            >
              <Settings className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden />
            </button>
            {memberGearMenu && memberGearOpen ? (
              <div
                className="absolute right-0 top-[calc(100%+8px)] z-[60] w-[min(calc(100vw-32px),280px)] overflow-hidden rounded-xl border border-white/[0.1] bg-[#0a1228] py-1 shadow-[0_12px_40px_rgba(0,0,0,0.55)]"
                role="menu"
                data-testid="member-league-gear-menu"
              >
                <div
                  className="absolute -top-1.5 right-4 h-3 w-3 rotate-45 border-l border-t border-white/[0.1] bg-[#0a1228]"
                  aria-hidden
                />
                <div className="relative pt-0.5">
                  {(
                    [
                      {
                        id: 'edit-team',
                        title: t('league.memberMenu.editTeam'),
                        sub: t('league.memberMenu.editTeam.sub'),
                        onSelect: memberGearMenu.onEditTeam,
                      },
                      {
                        id: 'co-owners',
                        title: t('league.memberMenu.coOwners'),
                        sub: t('league.memberMenu.coOwners.sub'),
                        onSelect: memberGearMenu.onCoOwners,
                      },
                      {
                        id: 'leave',
                        title: t('league.memberMenu.leave'),
                        sub: t('league.memberMenu.leave.sub'),
                        onSelect: memberGearMenu.onLeaveLeague,
                      },
                      {
                        id: 'previous',
                        title: t('league.memberMenu.previous'),
                        sub: t('league.memberMenu.previous.sub'),
                        onSelect: memberGearMenu.onPreviousLeagues,
                      },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitem"
                      data-testid={`member-gear-${item.id}`}
                      onClick={() => {
                        setMemberGearOpen(false)
                        item.onSelect()
                      }}
                      className="flex w-full flex-col items-start gap-0.5 px-3 py-2.5 text-left transition hover:bg-white/[0.06]"
                    >
                      <span className="text-[13px] font-semibold text-white/95">{item.title}</span>
                      <span className="text-[11px] leading-snug text-white/40">{item.sub}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {idpLeagueActive && idpCapEnabled && capRosterId ? (
        <div className="scrollbar-none -mx-1 mt-2 flex snap-x snap-mandatory gap-1 overflow-x-auto scroll-pb-1 border-t border-white/[0.05] px-4 py-2 sm:mx-0 sm:px-5 [-webkit-overflow-scrolling:touch]">
          {(
            [
              ['Roster', `/league/${leagueId}?view=team`],
              ['Matchup', `/league/${leagueId}?view=scores`],
              ['Contracts', `/idp/contracts/${leagueId}?rosterId=${encodeURIComponent(capRosterId)}`],
              // Defense Hub deliberately unlinked: the page renders hardcoded
              // mock defenders ("Defender 1/2/3"). Relink when it reads real
              // stat lines (FantasyStatLine wiring, planned work).
              ['Cap Room', `/idp/cap/${leagueId}?rosterId=${encodeURIComponent(capRosterId)}`],
              ['Chat', `/league/${leagueId}`],
            ] as const
          ).map(([label, href]) => (
            <Link
              key={label}
              href={href}
              className="inline-flex snap-start min-h-[40px] shrink-0 touch-manipulation items-center whitespace-nowrap rounded-lg border border-white/[0.08] bg-black/25 px-3 py-2 text-[11px] font-semibold text-[#ffb8d1]/90 transition-colors hover:bg-[#ff3d81]/10"
              data-testid={`idp-cap-quick-${label.toLowerCase().replace(/\s+/g, '-')}`}
            >
              {label}
            </Link>
          ))}
        </div>
      ) : null}

      {c2cLeagueActive ? (
        <div className="scrollbar-none -mx-1 mt-2 flex snap-x snap-mandatory gap-1 overflow-x-auto scroll-pb-1 border-t border-white/[0.05] px-4 py-2 sm:mx-0 sm:px-5 [-webkit-overflow-scrolling:touch]">
          {(
            [
              ['Roster', `/c2c/${leagueId}/roster`],
              ['Campus', `/c2c/${leagueId}/campus`],
              ['Canton', `/c2c/${leagueId}/canton`],
              ['Matchup', `/c2c/${leagueId}/matchup`],
              ['Picks', `/c2c/${leagueId}/picks`],
              ['Chat', `/league/${leagueId}`],
              ['History', `/league/${leagueId}?view=history`],
              ['Commissioner', '__commish__'],
            ] as const
          ).map(([label, href]) =>
            href === '__commish__' ? (
              <button
                key={`c2c-${label}`}
                type="button"
                onClick={() => {
                  if (isCommissioner && onOpenCommissionerSettings) onOpenCommissionerSettings()
                  else onOpenLeagueSettingsModal()
                }}
                className="inline-flex snap-start min-h-[40px] shrink-0 touch-manipulation items-center whitespace-nowrap rounded-lg border border-white/[0.08] bg-black/25 px-3 py-2 text-[11px] font-semibold text-white/80 transition-colors hover:bg-white/[0.06] hover:text-white"
                data-testid={`c2c-quick-${label.toLowerCase()}`}
              >
                {label}
              </button>
            ) : (
              <Link
                key={`c2c-${label}`}
                href={href}
                className="inline-flex snap-start min-h-[40px] shrink-0 touch-manipulation items-center whitespace-nowrap rounded-lg border border-white/[0.08] bg-black/25 px-3 py-2 text-[11px] font-semibold text-[#ffb8d1]/90 transition-colors hover:bg-[#ff3d81]/10"
                data-testid={`c2c-quick-${label.toLowerCase()}`}
              >
                {label}
              </Link>
            ),
          )}
        </div>
      ) : null}

      {devyLeagueActive ? (
        <div className="scrollbar-none -mx-1 mt-2 flex snap-x snap-mandatory gap-1 overflow-x-auto scroll-pb-1 border-t border-white/[0.05] px-4 py-2 sm:mx-0 sm:px-5 [-webkit-overflow-scrolling:touch]">
          {(
            [
              ['Roster', `/devy/${leagueId}/roster`],
              ['Taxi', `/devy/${leagueId}/roster#taxi`],
              ['Devy', `/devy/${leagueId}/roster#devy`],
              ['Picks', `/devy/${leagueId}/picks`],
              ['Matchup', `/league/${leagueId}`],
              ['Chat', `/league/${leagueId}`],
              ['History', `/league/${leagueId}?view=history`],
              ['Commissioner', '__commish__'],
            ] as const
          ).map(([label, href]) =>
            href === '__commish__' ? (
              <button
                key={label}
                type="button"
                onClick={() => {
                  if (isCommissioner && onOpenCommissionerSettings) onOpenCommissionerSettings()
                  else onOpenLeagueSettingsModal()
                }}
                className="inline-flex snap-start min-h-[40px] shrink-0 touch-manipulation items-center whitespace-nowrap rounded-lg border border-white/[0.08] bg-black/25 px-3 py-2 text-[11px] font-semibold text-white/80 transition-colors hover:bg-white/[0.06] hover:text-white"
                data-testid={`devy-quick-${label.toLowerCase()}`}
              >
                {label}
              </button>
            ) : (
              <Link
                key={label}
                href={href}
                className="inline-flex snap-start min-h-[40px] shrink-0 touch-manipulation items-center whitespace-nowrap rounded-lg border border-white/[0.08] bg-black/25 px-3 py-2 text-[11px] font-semibold text-[#ffb8d1]/90 transition-colors hover:bg-[#ff3d81]/10"
                data-testid={`devy-quick-${label.toLowerCase()}`}
              >
                {label}
              </Link>
            ),
          )}
        </div>
      ) : null}

      {survivorLeagueActive ? (
        <div className="scrollbar-none -mx-1 mt-2 flex snap-x snap-mandatory gap-1 overflow-x-auto scroll-pb-1 border-t border-amber-500/15 bg-gradient-to-r from-amber-950/20 to-transparent px-4 py-2 sm:mx-0 sm:px-5 [-webkit-overflow-scrolling:touch]">
          {(
            [
              ['Island dashboard', `/league/${leagueId}?view=survivor`],
              ['Island home', `/survivor/${leagueId}`],
              ['Tribal', `/survivor/${leagueId}/tribal`],
              ['Challenges', `/survivor/${leagueId}/challenges`],
              ['Chimmy', `/survivor/${leagueId}/chimmy`],
              ['Team', `/league/${leagueId}?view=team`],
              ['Chat', `/league/${leagueId}?tab=Chat`],
              ['Scores', `/league/${leagueId}?view=scores`],
              ...(isCommissioner ? ([['Command', `/survivor/${leagueId}/commissioner`]] as const) : []),
              ['Commissioner', '__commish__'],
            ] as Array<[string, string] | [string, '__commish__']>
          ).map(([label, href]) =>
            href === '__commish__' ? (
              <button
                key={`survivor-${label}`}
                type="button"
                onClick={() => {
                  if (isCommissioner && onOpenCommissionerSettings) onOpenCommissionerSettings()
                  else onOpenLeagueSettingsModal()
                }}
                className="inline-flex snap-start min-h-[40px] shrink-0 touch-manipulation items-center whitespace-nowrap rounded-lg border border-amber-500/25 bg-amber-950/25 px-3 py-2 text-[11px] font-semibold text-amber-100/95 transition-colors hover:bg-amber-500/15"
                data-testid="survivor-quick-commissioner"
              >
                {label}
              </button>
            ) : (
              <Link
                key={`survivor-${label}`}
                href={href}
                className="inline-flex snap-start min-h-[40px] shrink-0 touch-manipulation items-center whitespace-nowrap rounded-lg border border-white/[0.08] bg-black/25 px-3 py-2 text-[11px] font-semibold text-amber-100/85 transition-colors hover:bg-amber-500/10"
                data-testid={`survivor-quick-${label.toLowerCase().replace(/\s+/g, '-')}`}
              >
                {label}
              </Link>
            ),
          )}
        </div>
      ) : null}

      {zombieLeagueActive ? (
        <div className="scrollbar-none -mx-1 mt-2 flex snap-x snap-mandatory gap-1 overflow-x-auto scroll-pb-1 border-t border-violet-500/20 bg-gradient-to-r from-violet-950/25 to-transparent px-4 py-2 sm:mx-0 sm:px-5 [-webkit-overflow-scrolling:touch]">
          {(
            [
              ['Horde', `/league/${leagueId}?view=zombie`],
              ['Full hub', `/zombie/${leagueId}`],
              ['Rules', `/zombie/${leagueId}/rules`],
              ['Team', `/league/${leagueId}?view=team`],
              ['Chat', `/league/${leagueId}?tab=Chat`],
              ['Commissioner', '__commish__'],
            ] as const
          ).map(([label, href]) =>
            href === '__commish__' ? (
              <button
                key={`zombie-${label}`}
                type="button"
                onClick={() => {
                  if (isCommissioner && onOpenCommissionerSettings) onOpenCommissionerSettings()
                  else onOpenLeagueSettingsModal()
                }}
                className="inline-flex snap-start min-h-[40px] shrink-0 touch-manipulation items-center whitespace-nowrap rounded-lg border border-violet-500/30 bg-violet-950/30 px-3 py-2 text-[11px] font-semibold text-violet-100/95 transition-colors hover:bg-violet-500/15"
                data-testid="zombie-quick-commissioner"
              >
                {label}
              </button>
            ) : (
              <Link
                key={`zombie-${label}`}
                href={href}
                className="inline-flex snap-start min-h-[40px] shrink-0 touch-manipulation items-center whitespace-nowrap rounded-lg border border-white/[0.08] bg-black/25 px-3 py-2 text-[11px] font-semibold text-violet-100/90 transition-colors hover:bg-violet-500/10"
                data-testid={`zombie-quick-${label.toLowerCase().replace(/\s+/g, '-')}`}
              >
                {label}
              </Link>
            ),
          )}
        </div>
      ) : null}

      {/* Slice 2B (Broadcast Deck): the flat 15+ tab strip folds into ordered
          groups (Decide · Draft · Roster · League · Legacy · Commish) with the
          active group's tabs as a sub-row. Presentation-only — every tab id,
          deep link, testid, and the roster-issue badge survive unchanged. */}
      {tabs.some((tab) => tab.id === 'trades') ? (
        <Link
          href={`/league/${leagueId}?view=trades`}
          aria-current={activeTab === 'trades' ? 'page' : undefined}
          data-testid="league-mobile-trades-shortcut"
          onClick={(event) => {
            event.preventDefault()
            onTabChange('trades')
          }}
          className="af-lsk-shortcut relative z-20 mx-3 mt-2 flex min-h-[44px] w-[calc(100%-1.5rem)] touch-manipulation items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-black uppercase tracking-wide sm:hidden"
        >
          <LeagueTabNavGlyph tabId="trades" active={activeTab === 'trades'} className="h-4 w-4" />
          {activeTab === 'trades' ? 'Viewing trades' : 'Open trades'}
        </Link>
      ) : null}
      <div className="scrollbar-none mt-2 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:pb-3">
        {(() => {
          const tabGroups = buildLeagueTabGroups(tabs)
          const activeGroupId = groupForLeagueTab(activeTab)
          const activeGroup = tabGroups.find((g) => g.id === activeGroupId) ?? tabGroups[0]
          return (
            <div data-testid="league-command-center-tabs">
              {/* Sleeper's shape: the groups as one row of uppercase, letter-spaced labels with a
                  short bar in the league type's colour under the active one; the active group's own
                  tabs as a quieter row of pills beneath. Every tab id, testid, deep link and the
                  roster-issue badge survive unchanged. */}
              <div className="af-lsk-tabs" role="group" aria-label={messagesFor(leagueShellNavMessages, language).sections}>
                {tabGroups.map((group) => {
                  const isActiveGroup = group.id === activeGroup?.id
                  return (
                    <button
                      key={group.id}
                      type="button"
                      aria-pressed={isActiveGroup}
                      data-testid={`league-tab-group-${group.id}`}
                      onClick={() => {
                        const first = group.tabs[0]
                        if (first) onTabChange(first.id)
                      }}
                      className="af-lsk-tab"
                    >
                      {group.label}
                    </button>
                  )
                })}
              </div>
              {activeGroup && activeGroup.tabs.length > 1 ? (
                <div className="af-lsk-subtabs" role="tablist" aria-label={`${activeGroup.label} sections`}>
                    {activeGroup.tabs.map((tab) => {
                    const isActive = activeTab === tab.id
                    const rosterTab = tab.id === 'team' || tab.id === 'roster' || tab.id === 'squad'
                    const showRosterBadge = rosterIssueCount > 0 && rosterTab
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        data-testid={`league-tab-${tab.id}`}
                        onClick={() => onTabChange(tab.id)}
                        className="af-lsk-subtab"
                      >
                        <LeagueTabNavGlyph tabId={tab.id} active={isActive} className="h-3.5 w-3.5" />
                        <span className="truncate">{tab.label}</span>
                        {showRosterBadge ? (
                          <span
                            className={cn(
                              'ml-0.5 min-w-[1.125rem] rounded-full px-1 text-center text-[11px] font-extrabold tabular-nums ring-1',
                              'bg-amber-500 text-[#050814] ring-amber-700/40',
                            )}
                            aria-label={`${rosterIssueCount} roster issues`}
                            data-testid={`league-tab-${tab.id}-roster-issues-badge`}
                          >
                            {rosterIssueCount > 99 ? '99+' : rosterIssueCount}
                          </span>
                        ) : null}
                      </button>
                    )
                    })}
                </div>
              ) : null}
            </div>
          )
        })()}
      </div>
    </div>
  )
}

/** Only imported Sleeper / Fantrax halves can be paired into one college + pro league today. */
function isCollegeProPairable(platform: string | null | undefined): boolean {
  return platform === 'sleeper' || platform === 'fantrax'
}
