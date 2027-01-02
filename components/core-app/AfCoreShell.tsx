'use client'

import { LeagueProgress, ProgressPill, useLeagueProgress, useLeagueResults } from '@/components/core-app/LeagueProgress'
import Link from 'next/link'
import { leagueEntryHref } from '@/lib/league/leagueEntryHref'
import type { SleeperKeeperLanding } from '@/lib/league/sleeperKeeperFlow'
import { leagueSwitchHref } from '@/lib/league/leagueSwitchHref'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import type { RedraftSportTheme } from '@/lib/league-media/redraftIdentity'
import { availableImportPlatformsPhrase } from '@/lib/league-import/provider-ui-config'
import { ModeToggle } from '@/components/theme/ModeToggle'
import { CORE_NAV_LABELS, navLabel } from '@/lib/core-app/navLabels'
import { themeNavItems, themeSectionHeading, type LeagueTheme } from '@/lib/core-app/survivorTheme'
import { CoreLanguageChip } from '@/components/core-app/CoreLanguageChip'
import { groupLeagueHubs, type LeagueHub } from '@/lib/core-app/leagueHubGroups'
import { distinctLeagueLabels } from '@/lib/core-app/leagueNameCollision'
import { ConnectedLeagueRailGroup } from './ConnectedLeagueNavigation'
import { pairExileUnderSurvivor, pairedExileIds } from '@/lib/core-app/survivorExileRail'
import type { ExileRailStatus } from '@/lib/core-app/survivorExileStatus'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { GeoRestrictionNotice } from '@/components/core-app/GeoRestrictionNotice'
import { GameDayAlertsBanner } from '@/components/notifications/GameDayAlertsBanner'
import { PaymentIssueBanner } from '@/components/billing/PaymentIssueBanner'
import { SmsOptInCard } from '@/components/notifications/SmsOptInCard'
import { TeamFollowPrompt } from '@/components/follows/TeamFollowPrompt'
import CommsDock from '@/components/core-app/comms/CommsDock'
import type { CommsLeague } from '@/components/core-app/comms/CommsDrawer'
import type { ChimmyPlanAllowanceView } from '@/lib/chimmy/planAllowanceView'
import type { UnreadPlace } from '@/lib/chat-core/unreadPlace'
import { AfCrest } from '@/components/core-app/AfCrest'
import { CoreNavIcon } from '@/components/core-app/CoreNavIcon'
import { LeagueMark } from '@/components/core-app/LeagueMark'
import SyncNowButton from '@/components/core-app/SyncNowButton'
import LeagueSwipe from '@/components/core-app/LeagueSwipe'
import PullToRefresh from '@/components/core-app/PullToRefresh'
import { useLineupAutoSync } from '@/components/core-app/useLineupAutoSync'
import { LEAGUE_SWIPE_SCREENS } from '@/lib/core-app/leagueSwipe'
import PlayerCardProvider from '@/components/core-app/player-card/PlayerCardProvider'
import { COMMS_OPEN_EVENT, SUPPORT_OPEN_EVENT } from '@/components/core-app/comms/commsEvents'
import { isCoreSurfaceKey } from '@/lib/core-app/coreSurface'
import { coreRefreshIntervalMs, decideCoreRefresh, shellRouteRefreshMs } from '@/lib/core-app/coreRefreshPolicy'
import { primeDeployBaseline, refreshInBackground } from '@/lib/core-app/deployGuard'
import { afterPageLoad } from '@/lib/core-app/afterPageLoad'
import MiniPlayerImg from '@/components/MiniPlayerImg'
import { useLiveRailScores } from './useLiveRailScores'
import type { RailGuillotineLine } from '@/lib/core-app/railGuillotineLine'
import { saveRailScroll, useRailScrollMemory, type RailLayout } from './useRailScrollMemory'
import { useTrayDrag } from './useTrayDrag'
import { useOverlayContainment } from '@/components/core-app/useOverlayContainment'
import { OptionalInfo } from './OptionalInfo'
import { CoreWelcomeTour } from '@/components/core-app/CoreWelcomeTour'
import { ScrollableTabs } from './ScrollableTabs'
import { ScreenGuide } from '@/components/core-app/ScreenGuide'
import { HowItWorks } from '@/components/core-app/HowItWorks'
import { HomePromptSlot } from '@/components/core-app/HomePromptSlot'
import { PartnerCodeMenuLink } from '@/components/partner-codes/PartnerCodeMenuLink'
import { matchLeagueSearchHits, type LeagueSearchHit } from '@/lib/core-app/topSearch'
import { ShellSignalsContext, withPublishedSignals, type ShellSignals } from '@/components/core-app/shellSignals'
import { RailScoresContext, withRailScores, type RailScores } from '@/components/core-app/railScores'
import { ScopeResetLink, ScopeSwitcher, type ScopeSwitcherField, type ScopeSwitcherLeague } from '@/components/core-app/ScopeSwitcher'
import { applyLeagueOrder, withoutHidden } from '@/lib/core-app/leaguePreferences'
import { leagueListHref, NO_LEAGUE_RANKS, type LeagueListRanks } from '@/lib/core-app/leagueListRank'
import { LeagueOrderSelect, leagueFactText, sectionIsHeaded } from './LeagueRankParts'
import {
  NEEDS_SECTION,
  RAIL_FILTERS,
  RAIL_FILTER_MIN_LEAGUES,
  moveInOrder,
  reorderWithinSection,
  passesRailFilter,
  railFilterCounts,
  railSections as arrangeRailSections,
  swipeLeagueOrder,
  toggleFavorite,
  type RailFilter,
  type RailRowFacts,
} from '@/lib/core-app/railArrange'
import type { RailRecord } from '@/lib/core-app/railRecordRank'
import { railAttentionFor, type RailAttention } from '@/lib/core-app/railAttention'
import { unreadBadgeText } from '@/lib/league/leagueRailStatus'
import type { PlatformLink } from '@/lib/core-app/platformLinks'
import { isLeagueScreen } from '@/lib/core-app/leagueScreens'
import { RAIL_WARM_DWELL_MS, railAutoPrefetchEnabled, shouldWarmRailLeague } from '@/components/core-app/railPrefetch'
import { speculationGate } from '@/components/core-app/speculationGate'
import { noteRouteRebuild, routeRebuiltSince, routeRefreshClaimed } from '@/components/core-app/routeRefreshClaim'
import { CORE_NAV_ATTRIBUTE, CoreNavPendingContext, pendingCoreNavTarget } from '@/components/core-app/coreNavPending'
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from 'react'
import { useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import { LeagueChatBar } from '@/components/core-app/LeagueChatBar'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { useMessages } from '@/components/i18n/useMessages'
import { messagesFor } from '@/lib/i18n/messages'
import { coreShellMessages } from '@/lib/core-app/messages/coreShell'
import { badgeText, careerLineText, platformsPhraseText, scopeLabelText } from '@/lib/core-app/shellCopy'
import type { LeagueChatPreview } from '@/lib/core-app/leagueChatPreviewPick'
import { RailCrest, RailRowBody, RailSectionHeading, mergeRailMatchup, railTapTarget, shownProjection } from '@/components/core-app/RailRowBody'
import { useRailOdds } from '@/components/core-app/useRailOdds'
import { hideLeagueForAccount, RailLeagueMenu, saveLeaguePreference, useRailDrag, useRailHold } from '@/components/core-app/RailLeagueMenu'
import { railRowMessages } from '@/lib/core-app/messages/railRow'
import { railTileFlag } from '@/lib/core-app/railTileFlag'
import {
  currentRailCareerLines,
  RAIL_CAREER_EVENT,
  railLeagueKey,
  type RailCareerDetail,
} from '@/lib/core-app/railCareerChannel'
import '@/components/core-app/af-core.css'
import '@/components/core-app/af-core-shell.css'
import './af-league-detail.css'
import './af-core-toolbar.css'
import { applyHomeScope, parseHomeScope } from '@/lib/core-app/homeScope'
import { SavedLeagueViews } from './SavedLeagueViews'
import { useLeagueView } from './useLeagueView'
import { LeagueNavigation, leagueScope, LeagueScopeChips, LeagueViewToggle } from './LeagueScopeChips'
import { clearLeagueFilters } from '@/lib/core-app/leagueView'
import { PlayoffFilterSelect } from './PlayoffFilterSelect'
import { playoffCounts, matchesPlayoffFilter, type PlayoffFilter } from '@/lib/core-app/playoffFilter'
import type { PlayoffBracketStatus } from '@/lib/core-app/playoffBracketStatus'
import { PlayoffBracketLabel, PlayoffBrackets, PlayoffPositions } from './PlayoffPositionLabel'
import type { PlayoffPosition } from '@/lib/core-app/playoffPosition'
import { LeagueAttention } from './LeagueAttention'
import { LeagueTaskContext, RoleOverview, WelcomeLine, type LeagueTask } from './RoleOverview'
import { buildReviews } from '@/lib/core-app/coreJourney'
import { JourneyPrimary, PHONE_LEAGUE_TABS, type LeagueTabLink } from './JourneyNav'
import { journeyMessages } from '@/lib/core-app/messages/coreJourney'
import { DecisionJourney } from './DecisionJourney'
import './af-journey.css'
import '@/components/league/native/redraft-identity.css'
import '@/components/core-app/af-core-redraft.css'
import '@/components/core-app/af-core-dynasty.css'
import '@/components/core-app/af-core-personal-skin.css'
import { LEAGUE_CUSTOM_SKIN_COPY, type LeagueCustomSkin } from '@/lib/league/leagueCustomSkin'
import { resolveHomeSkin, resolveShownSkin } from '@/lib/league/personalSkin'
import type { CoreShellLeagueLook } from '@/lib/core-app/coreShellLeagueLook'
import { CoreLeagueSkinBanner, CoreLeagueSkinFrame } from './CoreLeagueSkin'
import { useLeagueSkinsHidden } from '@/hooks/useLeagueSkinsHidden'
import '@/components/core-app/af-survivor-theme.css'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { cfpPromoPhase } from '@/lib/brackets/hubTournaments'
import {
  LEAGUE_CHIP_SECTION,
  LEAGUE_RAIL_OMITTED_SECTIONS,
  LEAGUE_SCOPED_SECTIONS,
  groupLeagueTabs,
  NAV_SECTION_ORDER,
  NAV_SECTION_ORDER_NO_LEAGUE,
  leagueDestinationHidden,
} from '@/lib/core-app/leagueDestinations'

/**
 * The chrome every AF Core screen sits inside: league rail, primary nav, top bar.
 *
 * Two rules from the handoff are enforced here rather than left to each screen,
 * because a screen that forgets either one misleads the user:
 *
 *   1. AllFantasy is READ-ONLY on every connected platform. The chip is part of
 *      the shell so it cannot be omitted, and its help text says plainly that we
 *      never change anything on Sleeper, ESPN or Yahoo.
 *   2. The last-sync age is always visible and turns `--warn` when stale, "rather
 *      than silently showing old numbers". `syncAge` is a required prop for the
 *      same reason sportsReadPort attaches freshness to every result — a caller
 *      that must pass it cannot forget to show it.
 */

type PlatformId = 'sleeper' | 'espn' | 'yahoo'

/** Sport sections folded in the league list on this device (AfCoreShell `foldedSports`). */
const RAIL_FOLDED_KEY = 'af-rail-folded-sports'

export type RailLeague = {
  hub?: LeagueHub
  id: string
  name: string
  platform: PlatformId | string
  syncPaused?: boolean
  /** Single letter shown on the tile — the genuine fallback when no image renders. */
  mark: string
  /**
   * Resolved league image URL (commissioner logoUrl, or a Sleeper avatar hash
   * already resolved to its sleepercdn URL by the caller) — never a bare hash,
   * which would 404 as a src. Null/omitted renders `mark`.
   */
  imageUrl?: string | null
  /** Something needs attention in this league. */
  hasAlert?: boolean
  alertTone?: 'bad' | 'warn'
  /** The viewer commissions this league — draws the blue C (CommissionerBadge). */
  isCommissioner?: boolean
  /**
   * A dynasty league (lib/core-app/coreShellDynasty.ts) — draws a small gold crown on the tile, so a
   * dynasty league is recognisable in the rail before it is opened, not only once it is.
   */
  dynasty?: boolean
  /** League sport (NFL / NBA / …). The rail splits into one section per sport when there are two or more. */
  sport?: string | null
  /** This is an Exile Island league; the id is its Survivor league (attachSurvivorExileLinks). */
  exileOf?: string
  /** On an Exile Island row: the line it shows in place of a matchup (survivorExileStatus.ts). */
  exileStatus?: ExileRailStatus
}

/**
 * One side's two projected totals, as `lib/core-app/railMatchups.ts` computes them.
 *
 * ⚠ THE PAIR IS THE POINT AND BOTH LINES MUST BE LABELLED. `projected` is the
 * vendor feed's number under generic PPR — a league nobody is in. `af` is the
 * same starters re-scored under THIS league's rules. Drawn unlabelled, either
 * one reads as a score, which is the mistake every matchup surface here is built
 * to avoid; drawn as `PROJ` and `AF` they read as what they are.
 */
export type RailSideProjectionSummary = {
  projected: number | null
  afProjected: number | null
  /** The AF ENGINE's total — AllFantasy's own projection, not the provider line re-scored. */
  afEngine?: number | null
  afEngineFrom?: number
  /** Starters priced, of starters in the lineup. Reported in the row's title. */
  pricedFrom: number
  starterCount: number
}

/** Where you sit in a league that has no opponent to show. */
export type RailStandingSummary = {
  tied?: boolean
  rank: number
  outOf: number
  /** Points over the lowest team in the league. Null when you ARE the lowest. */
  overCut: number | null
  basis: 'points' | 'projected' | 'best_ball'
  /** `best_ball` only: a game that can still change a total is not final. */
  provisional?: boolean
  placesAboveCut: number
  cutLine: number
  /** The bottom of this table goes home, so the copy says "cut" rather than "last". */
  elimination: boolean
  /** Teams with points on the board (railMatchups.ts `RailStanding`). */
  played?: number
  /** The lowest team other than you, and its value on the same basis. */
  cutTeam?: string | null
  cutTeamValue?: number | null
  /** An elimination league's weeks left, this one included. */
  weeksLeft?: number | null
}

/**
 * This week's head-to-head for one league, for the expanded rail.
 */
export type RailMatchupSummary = {
  season?: number
  week?: number
  yourTeam: string | null
  yourAvatarUrl: string | null
  yourScore: number
  yourProjection?: RailSideProjectionSummary | null
  opponentTeam: string | null
  opponentAvatarUrl: string | null
  opponentScore: number
  opponentProjection?: RailSideProjectionSummary | null
  /**
   * No other roster shares this week's matchupId — an elimination league, or a
   * schedule the sync has not paired. The row draws `standing` instead of a `v`.
   */
  unpaired?: boolean
  standing?: RailStandingSummary | null
  /** False when the fixture exists but has not been played. Drawn as a dash. */
  scored: boolean
  freshAt?: string | null
  source?: 'live_cache' | 'history_fallback'
  /** A native guillotine league's score line (lib/core-app/railGuillotineLine.ts). Drawn instead of `standing`. */
  guillotine?: RailGuillotineLine | null
  /** Built from the native tables; polled through /api/core/rail-scores like a Sleeper row. */
  native?: boolean
  /** An odd-team native league's extra matchup this week (lib/core-app/railMatchups.ts). */
  extraMatchup?: { label: string; line: string; yourScore: number | null; theirScore: number | null } | null
  /** No game on file this week: the row shows your side and its projected total alone (lib/core-app/railLineups.ts). */
  noGame?: boolean
  /** The league is won on categories, so the row says that where a point total would be. */
  byCategory?: boolean
}

export type CoreNavKey =
  | 'home'
  | 'my-team'
  | 'landing-preview'
  | 'matchup'
  | 'trades'
  | 'waivers'
  | 'players'
  | 'war-room'
  | 'keepers'
  | 'draft-hq'
  | 'portfolio'
  | 'career'
  /* My decisions (2026-11-26) — the decision log with its trade and outcome grades. Shown to everyone;
     the screen itself is the AF Pro lock for a viewer without the plan (CoreDepthLock). */
  | 'decisions'
  | 'rankings'
  | 'commissioner'
  | 'tools'
  /*
   * Devy splits in two because the handoff does: `devy` is the CROSS-LEAGUE hub,
   * `devy-league` is the per-league tab and appears only for a league whose
   * commissioner has set devy slots. Same conditional shape as `defense-hub`.
   *
   * ⚠ THE HUB WAS "ALWAYS AVAILABLE", SO EVERY LEAGUE'S MENU OFFERED DEVY. It is now
   * gated on `devyInScope` (a devy/C2C league, or with no league held, a user who
   * plays in one) — user report, 2026-09-16.
   */
  | 'devy'
  | 'devy-league'
  // Handoff screens 24a/24b, 26b, 26a and 22c. All behind the same catch-all
  // route as everything else here — the repo is at Vercel's 2048-route ceiling.
  | 'week'
  | 'season-outlook'
  // League views that lived only in the in-league tab row until 2026-11-05 (lib/core-app/leagueDestinations.ts).
  | 'schedule'
  | 'moves'
  | 'share'
  | 'notifications'
  // My Leagues (21a) at /core/leagues. It was an exit to /leagues (the global site shell) until
  // 2026-11-12; /leagues now redirects here so the screen keeps the rail, nav and topbar.
  | 'my-leagues'
  // Full pages OUTSIDE /core, listed in the shell so the cutover to /core does
  // not orphan them. No /core segment maps to these keys, so they are never the
  // active item — they are exits, not screens.
  | 'live-scores'
  | 'brackets'
  | 'find-league'
  | 'clubhouse'
  | 'settings'
  | 'plans'
  /*
   * 38a. `live` is the league-dashboard entry to the cross-league live slate
   * that /live already serves — same data layer, inside the shell. `standings`
   * and `sync` land with their screens in later phases; adding a nav entry
   * before its screen exists is what produced the "not built yet" panel this
   * suite is replacing.
   */
  | 'live'
  /*
   * 38a·7. NOT 'rankings' — that key is the cross-app XP ladder. This is the
   * league's points-for board, which is a different measurement of a different
   * thing that happens to share the English word.
   */
  | 'standings'
  /* 38a·10 — per-league sync, and now the ONLY sync entry. The account-wide
     /leagues/sync page it used to sit beside is retired; connecting and adding a
     league belong to /import. This answers "is THIS league current" and does not
     re-sync — see the rail note for what that cost. */
  | 'sync'
  /*
   * 38a·11 — the Defense Hub, inside the shell.
   *
   * ⚠ CONDITIONAL, UNLIKE EVERY OTHER LEAGUE KEY. `navItems` omits it entirely unless the
   * league actually scores IDP, and `navSections` drops any key it cannot find — so a redraft
   * PPR league never sees it. Showing it unconditionally would put a nav entry in front of
   * ~100 of 115 leagues that lands on "this league doesn't roster individual defenders",
   * which is the "not built yet" panel problem this rail already learned once.
   */
  | 'defense-hub'
  /* One league's own settings — the League Settings hub, read-only for an imported league (2026-11-15). */
  | 'league-settings'
  /*
   * The admin command center at /admin. A full page OUTSIDE /core, like
   * `settings` above, so it is an exit and never the active item.
   *
   * ⚠ CONDITIONAL, AND THE GATE IS THE PREDICATE /admin ITSELF ENFORCES.
   * `navItems` omits it unless `isAdmin`, which the page resolves with
   * `getAdminAccessState()` — the same function /admin's own guard calls. Deriving
   * this from a second, hand-rolled email rule is how a rail comes to offer a door
   * that the page behind it then refuses to open.
   */
  | 'admin'

type NavItem = {
  key: CoreNavKey
  label: string
  glyph: string
  href: string
  badge?: { text: string; tone: 'live' | 'level' | 'count' }
}

/**
 * An urgency count as a nav badge, or nothing. Same rule as every other badge here:
 * a zero is not drawn, and an unknown (null) is not drawn as a zero.
 */
function urgencyBadge(count: number | null | undefined): NavItem['badge'] {
  return typeof count === 'number' && count > 0 ? { text: String(count), tone: 'count' } : undefined
}

/**
 * Nav sections.
 *
 * ⚠ THIS WAS A FLAT LIST OF SIXTEEN AND 38a TAKES IT TO NINETEEN. Sixteen
 * undifferentiated rows already scanned as a wall; nineteen is not a nav, it is
 * an index. The grouping is the same cut the Tools screen already makes — what
 * you decide inside one league, what is happening this week, what you have
 * done, and what you administer — so the two surfaces describe the product the
 * same way instead of two different ways.
 *
 * Headings are presentational only: every item keeps its own key and href, so
 * nothing about routing or active state changes with them.
 */
type NavSection = { id: string; heading: string | null; items: NavItem[] }

type AfCoreShellProps = {
  /** The signed-in Core workspace supplies this. Embedded tournament shells have their own navigation. */
  journeyViewerId?: string
  viewerId?: string | null
  welcomeUsername?: string | null
  nativeLeague?: boolean
  /**
   * The redraft identity's sport theme for a native redraft `?league=` (lib/core-app/coreShellRedraftIdentity.ts).
   * Stamped on the root as `data-format="redraft"` + `data-sport`, which is all
   * components/league/native/redraft-identity.css needs to re-point /core's accent tokens. Null or absent
   * — every other league type and every no-league page — keeps the default look.
   */
  redraftSport?: RedraftSportTheme | null
  /**
   * The Dynasty Era identity for a dynasty `?league=`, native or imported (lib/core-app/coreShellDynasty.ts).
   * Stamped on the root as `data-dynasty-background="true"` — the attribute the /league/[id] workspace
   * already uses — which components/core-app/af-core-dynasty.css reads to re-point /core's accent tokens
   * to gold and lay the dynasty art. Ignored when a redraft sport or a league theme is set.
   */
  dynastyEra?: boolean
  /**
   * The viewer's own skin (AF Pro, already plan-checked on the server; lib/league/personalSkin.ts).
   * Stamped on the root as `data-personal-skin` on a home view only, which is all
   * components/core-app/af-core-personal-skin.css needs. Null or absent keeps the default look.
   * With a league open it is that league's skin instead, unless the commissioner picked one (`leagueLook`).
   */
  personalSkin?: LeagueCustomSkin | null
  /**
   * The open `?league=`'s type look, art and commissioner-picked skin (lib/core-app/coreShellLeagueLook.ts).
   * Shown as on /league/[id]: the pick, then the viewer's own skin, and neither while "Show league skins" is
   * off on this device. Absent on every page with no league open.
   */
  leagueLook?: CoreShellLeagueLook | null
  /**
   * Where the open imported league's lineup is changed (lib/core-app/shellLineupHandoff.ts): the
   * platform's verified lineup screen, else its league page, else null. The Updates menu turns its
   * "make lineup changes on your league's platform" line into this button when present.
   */
  lineupHandoff?: Pick<PlatformLink, 'href' | 'screen' | 'platformLabel'> | null
  active: CoreNavKey
  /**
   * League-first phone shell (lib/core-app/leagueFirst.ts): the bottom bar becomes
   * Leagues · Live · Chimmy · Play · Me, the league name in the top bar opens the league
   * switcher, and a rail tile opens its league's matchup when there is one this week.
   * Off leaves every existing behaviour exactly as it was.
   */
  leagueFirst?: boolean
  /** League-first: the newest line of the selected league's chat, for the pull-up chat bar. */
  leagueChatPreview?: LeagueChatPreview | null
  leagues: RailLeague[]
  /**
   * Leagues the account hid from its lists (lib/core-app/leaguePreferences.ts). Dropped from the
   * rail's ROWS only — `leagues` itself stays whole, so the top search still finds a hidden league
   * and the selected one still resolves. The open league is never dropped.
   */
  hiddenLeagueIds?: string[]
  /**
   * Archived leagues (lib/core-app/archivedLeagues.ts). Unlike `hiddenLeagueIds`, these stay out of
   * the league SEARCHES too (the top bar and the scope switcher) — except the open league.
   */
  archivedLeagueIds?: string[]
  /**
   * This week's matchup per league id, for the expanded rail.
   *
   * Optional: the rail expands with or without it, and without it a row shows
   * the league and its crest alone rather than an empty scoreline.
   */
  railMatchups?: Record<string, RailMatchupSummary>
  /** "Week 3" — printed once at the head of the expanded rail, not per row. */
  railWeekLabel?: string | null
  /** Rendered from sportsReadPort freshness — label plus whether to warn. */
  syncAge: { label: string; stale: boolean }
  /**
   * How many leagues "Sync now" could actually re-read, from
   * `selectResyncCandidates`. 0 greys the button out — there is nothing to
   * ingest until an import has landed.
   *
   * ⚠ `null` IS "COULD NOT COUNT", NOT ZERO, and must stay distinguishable: a
   * failed league read greying the button out tells the user they have no
   * leagues when we simply failed to look.
   */
  syncEligibleCount: number | null
  /** Null when the user has no plan context loaded; the chip is then omitted
   *  rather than showing a made-up tier. */
  plan?: { name: string; tokensLeft: number | null } | null
  weekLabel?: string | null
  commissionerCount?: number
  rankingsLevel?: number | null
  /**
   * Is any of your drafts running right now? Drives Draft HQ's LIVE badge.
   *
   * ⚠ NOT CURRENTLY PASSED BY ANY CALLER — see the badge's own note. It was
   * `warRoomLive` until 2026-09-08 and was never wired then either.
   */
  draftLive?: boolean
  /**
   * Leagues needing attention, per tab — lib/core-app/urgencyBadges. Each number is
   * LEAGUES AFFECTED (user decision, 2026-09-14). Null, absent or zero renders no
   * badge: an unknown count is not shown as a zero, and a zero is not shown at all.
   */
  urgencyBadges?: {
    myTeam?: number | null
    trades?: number | null
    draftHq?: number | null
    sync?: number | null
    /** The leagues behind `myTeam` and `trades` — the rail flags each one. */
    playoff?: import('@/lib/core-app/playoffActions').PlayoffData
    lineupLeagueIds?: string[] | null
    offerLeagueIds?: string[]
    /** Each league's /leagues dot and the chip it leads with — the rail colours by these (urgencyBadges.ts). */
    leagueMarks?: Record<string, { dot: 'red' | 'amber' | 'cyan'; reason: string | null }> | null
  } | null
  /** Keeps league-scoped nav links pointed at the league in context. */
  selectedLeagueId?: string | null
  sleeperKeeperLanding?: SleeperKeeperLanding | null
  /** The selected league keeps players: its Keepers screen is in the menu all season. */
  keeperLeague?: boolean
  /**
   * The selected league's look. 'survivor' renames its tabs after the show, hides Defense Hub and
   * dresses the shell as the island (lib/core-app/survivorTheme.ts, af-survivor-theme.css).
   */
  leagueTheme?: LeagueTheme | null
  /** Your record and place per league — the "6-3 · 2nd" line on the list (lib/core-app/railRecords.ts). */
  railRecords?: Record<string, RailRecord> | null
  playoffBrackets?: Record<string, PlayoffBracketStatus>
  /** Football's championship week, by the NFL calendar (lib/core-app/championshipWeek.ts). */
  championshipWeek?: boolean
  playoffPositions?: Record<string, PlayoffPosition | null>
  /** Where each league stands, for the playoff order of the list (lib/core-app/leagueListOrder.ts). */
  leagueRanks?: LeagueListRanks | null
  /** Unread league-chat messages per league — the chat bubble's own count (getChatBadge `byLeague`). */
  railUnread?: Record<string, number> | null
  /**
   * What the scope switcher shows and offers — see components/core-app/ScopeSwitcher.tsx. Always
   * rendered when present, so every screen states which leagues it is about. `label` is the
   * server's `scopeLabel`, so the first paint already names the scope.
   */
  scope?: {
    value: string | null
    label: string
    favoriteIds: string[]
    leagues: ScopeSwitcherLeague[]
    /** Leagues hidden from lists (lib/core-app/leaguePreferences.ts). Optional for older callers. */
    hiddenIds?: string[]
  } | null
  /**
   * Does the selected league score IDP? Gates the Defense Hub nav entry.
   *
   * Resolved on the SERVER (`resolveLeagueValueSurfaces`) and passed down, rather than fetched
   * here: the page already knows the league, and a client round trip would make the rail
   * flicker an item in after paint on every navigation.
   */
  hasIdpDefense?: boolean
  /**
   * What the selected league's import actually brought across.
   *
   * ⚠ EVERY FLAG DEFAULTS TO SHOWN. Undefined means "no coverage block" — a native
   * league, or one imported before coverage was persisted — and that is not evidence
   * of absence. Defaulting to hidden would strip working tabs off every league that
   * predates this. See `importCoverageSummary.ts`.
   */
  importCapabilities?: {
    trades?: boolean
    draft?: boolean
    history?: boolean
    matchups?: boolean
  }
  /*
   * Devy slots this league rosters, or 0. Gates the per-league Devy tab the same way
   * `hasIdpDefense` gates Defense Hub — a league with no devy slots must not be offered
   * a tab promising prospects it cannot hold.
   */
  devySlotCount?: number
  /*
   * Whether the Devy hub belongs in this scope: the selected league is a devy or C2C
   * league, or — with no league held — the user plays in at least one. Absent means no.
   */
  devyInScope?: boolean
  /**
   * Whether this league has any scored week.
   *
   * 🛑 FOUR TABS READ SCORED WEEKS AND NOTHING ELSE — Matchup, Your week,
   * Standings, Season outlook. A league with none renders four tabs that each
   * land on a variation of "we cannot tell which week this league is in yet",
   * and a user cannot tell a broken feature from an early one.
   *
   * ⚠ `undefined`/`null` MEANS UNKNOWN AND SHOWS EVERYTHING. Only a measured
   * `false` hides. Hiding a working league's tabs because one count failed is a
   * worse failure than showing an empty one, so the absent case is permissive.
   *
   * ⚠ AND IT IS A DATA SIGNAL, NOT A PLATFORM ONE. A Fantrax league mid-season
   * has scores and keeps its tabs; a Sleeper league imported before kickoff has
   * none and loses them until it does. The tabs return on their own.
   */
  leagueHasScoredWeek?: boolean | null
  /**
   * Gates the Admin nav entry. Server-resolved with `getAdminAccessState()`, the
   * same check `/admin` runs, so the entry appears exactly when the page behind it
   * will grant access. Optional and defaulting to hidden on purpose: an absent prop
   * must never reveal an admin door.
   */
  isAdmin?: boolean
  /**
   * Feeds the communications drawer (23a/23b) and the support modal (25b), both
   * mounted once here so every screen inherits them. Omitted on surfaces that
   * have no league context to offer.
   */
  comms?: {
    leagues: CommsLeague[]
    chimmyTokenCost: number | null
    /** Included Chimmy answers left today when the plan includes Chimmy (lib/chimmy/planAllowance.ts). */
    chimmyPlanAllowance?: ChimmyPlanAllowanceView | null
    /** Ids+counts the /core home is showing — see lib/core-app/homeSignals.ts. */
    homeSignals?: string | null
    /** League-scoped screens dock the panel beside the content instead of over it. */
    dockable: boolean
    supportEmail: string | null
    /** Unread chat count for the launcher badge. */
    unread?: number
    /** Of those, how many name you. Badged louder — see CommsDock. */
    mentions?: number
    /** Which league chats, DMs, huddles and Chimmy checks `unread` is made of. */
    unreadPlaces?: UnreadPlace[]
  } | null
  /** Unread count for the Notifications nav badge. Omitted when zero; 100 means "100 or more". */
  notificationCount?: number
  /**
   * The signed-in account, for the rail's profile chip. `imageUrl` must be a
   * resolved URL or null; `name` feeds the initial fallback. Omitted or empty
   * renders a neutral mark rather than inventing an identity — the chip was
   * previously a hardcoded 'G' for every account.
   */
  profile?: { name: string | null; imageUrl: string | null } | null
  /** No live SMS consent for the current number: show the "Get alerts by text" nudge on home. */
  smsOptInEligible?: boolean
  /** Show the one-time "follow your teams" prompt on home (decided server-side). */
  teamFollowPromptEligible?: boolean
  /** The sport the follow prompt opens on (lib/follows/teamFollowPromptSport). Default NFL. */
  teamFollowPromptSport?: string
  /**
   * Games in progress right now, for the Live scores badge. Same rule as every
   * other badge here: only rendered when something is actually live, never a
   * placeholder. Null/0 means the slate is quiet or we could not read it, and
   * either way the badge is absent rather than showing a zero.
   */
  liveGameCount?: number | null
  /** Expected active-game window, including a provider status that is one poll late. */
  gameDayActive?: boolean
  leagueActions?: React.ReactNode
  /** One row for this league on its home, above the stacked blocks so a phone shows it without scrolling (the Pirate Deck). */
  homeFeature?: React.ReactNode
  /**
   * The all-leagues home draws its own headline, first action and prompts (home/HomeToday.tsx): the shell adds nothing
   * above it, asks for nothing until it is done, and on a computer leaves the league column out.
   */
  homeToday?: boolean
  children: React.ReactNode
  /**
   * The /core path the "What's this page?" strip explains. Unset in the app, where it reads the URL;
   * the DB-free harness at /e2e/screen-guide sets it, because its own URL is not a /core one.
   */
  screenGuidePath?: string
}

/**
 * How many league tiles the rail shows before handing off to Portfolio. Eight
 * fits above the fold at the shortest viewport the shell targets; beyond that
 * the rail stops being scannable anyway.
 */


/**
 * A count badge's text, capped at 99+ (2026-11-02 nav redesign). "1735" beside Notifications was
 * the loudest thing in the rail — louder than a LIVE draft — and four digits say nothing a reader
 * acts on that "99+" does not. The phone inbox badge already capped this way; the rail now agrees.
 */
function navCountText(n: number): string {
  return n > 99 ? '99+' : String(n)
}

/** The nav items as the selected league shows them: a Survivor league renames and hides some. */
function navItems(props: AfCoreShellProps): NavItem[] {
  return themeNavItems(baseNavItems(props), props.leagueTheme)
}

function baseNavItems(props: AfCoreShellProps): NavItem[] {
  /*
   * ⚠ A CROSS-LEAGUE SCREEN STILL CARRIES THE LEAGUE. Home, Portfolio, Rankings
   * and Tools each read across every league, and each used to link without
   * `?league=` for that reason — which silently CLEARED the rail's selection.
   * Clicking Home from inside a league and then Matchup landed you back on
   * "pick a league", having undone a choice you never asked to undo.
   *
   * Being cross-league is about what a screen READS, not about whether the app
   * should forget where you were. `week` and `live` already worked this way:
   * they show everything and carry the league so the rail stays put.
   */
  const inLeague = (path: string) =>
    props.selectedLeagueId
      ? `${path}?league=${encodeURIComponent(props.selectedLeagueId)}`
      : path

  /*
   * ⚠ ONLY A MEASURED `false` HIDES. `undefined` and `null` both mean "we did
   * not determine it", and hiding on an unknown would take a working league's
   * tabs away because one count failed. Permissive on absence, strict on a
   * measured zero.
   */
  /*
   * The scored-week, trades and draft gates are lib/core-app/leagueDestinations.ts's, the same
   * ones the in-league tab row applies, so the two surfaces cannot disagree about what a league offers.
   */
  const caps = {
    hasScoredWeek: props.leagueHasScoredWeek,
    trades: props.importCapabilities?.trades,
    draft: props.importCapabilities?.draft,
    sleeperKeeperLanding: props.sleeperKeeperLanding,
    keeperLeague: props.keeperLeague,
  }
  /* Typed as NavItem rather than generic: a generic erases the literal `key`
     narrowing, so every entry degrades to `string` and stops matching CoreNavKey. */
  const gated = (item: NavItem): NavItem[] => (leagueDestinationHidden(item.key, caps) ? [] : [item])
  /*
   * Product decision behind the trades and draft gates: an unusable tab is worse than an absent
   * one. A Fleaflicker league has no trade history at all, so a Trades tab promises a screen that
   * can only ever be empty — and an empty screen reads as our bug rather than the platform's limit.
   * The league page lists which views are absent and why (LeagueTabs `describeHiddenTabs`).
   */

  return [
    { key: 'home', label: navLabel('home'), glyph: '▣', href: inLeague('/core') + (props.sleeperKeeperLanding ? '&view=overview' : '') },
    { key: 'brackets', label: 'Brackets', glyph: '⚑', href: '/brackets' },
    // Top level rather than only in the Play sheet: finding a league to join is how a
    // new player starts, and the sheet is two taps deep.
    { key: 'find-league', label: 'Find a League', glyph: '⌕', href: '/find-league' },
    // The community board. Until this entry it had no desktop link at all: only the phone's Play
    // sheet reached it, so a desktop player could find it only by typing the address.
    { key: 'clubhouse', label: 'Clubhouse', glyph: '☰', href: '/clubhouse' },
    /*
     * ⚠ MY TEAM AND WAIVERS ARE LEAGUE-ONLY IN THE NAV SINCE 2026-11-12 (owner's call). With no
     * league selected they were cross-league boards ("10 lineups need a look", "processing in the
     * next 24 hours") that repeated what Your week already shows: its blueprint reads the same
     * `getMyTeamPulse` and its calendar carries every league's next waiver run. The no-league
     * routes now redirect to /core/week (app/core/(shell)/[[...screen]]/page.tsx). Inside a league
     * both stay — they are the only in-app roster and free-agent screens a league has.
     */
    ...(props.selectedLeagueId
      ? [
          {
            key: 'my-team' as const,
            label: navLabel('my-team'),
            glyph: '◈',
            href: `/core/my-team?league=${encodeURIComponent(props.selectedLeagueId)}`,
            /* Leagues with an empty starting slot or a starter ruled out — see urgencyBadges. */
            badge: urgencyBadge(props.urgencyBadges?.myTeam),
          },
        ]
      : []),
    /* Only for leagues that actually roster defenders — see the CoreNavKey note. */
    ...(props.hasIdpDefense && props.selectedLeagueId
      ? [
          {
            key: 'defense-hub' as const,
            label: 'Defense Hub',
            glyph: '🛡',
            href: `/core/defense-hub?league=${encodeURIComponent(props.selectedLeagueId)}`,
          },
        ]
      : []),
    /*
     * Reads a scored week — hidden until this league has one. League-only since 2026-11-12: with no
     * league its "where you stand" board repeated Your week's leading/trailing columns.
     */
    ...(props.selectedLeagueId
      ? gated({
          key: 'matchup',
          label: navLabel('matchup'),
          glyph: '⚔',
          href: `/core/matchup?league=${encodeURIComponent(props.selectedLeagueId)}`,
        })
      : []),
    ...gated({
      key: 'trades',
      label: navLabel('trades'),
      glyph: '⇄',
      href: props.selectedLeagueId
        ? `/core/trades?league=${encodeURIComponent(props.selectedLeagueId)}`
        : '/core/trades',
      /* Leagues with an offer waiting on you, from a trade scan in the last 10 minutes. */
      badge: urgencyBadge(props.urgencyBadges?.trades),
    }),
    /* League-only, like My team above — see the note there. */
    ...(props.selectedLeagueId
      ? [
          {
            key: 'waivers' as const,
            label: navLabel('waivers'),
            glyph: '◷',
            href: `/core/waivers?league=${encodeURIComponent(props.selectedLeagueId)}`,
          },
        ]
      : []),
    {
      key: 'players',
      label: navLabel('players'),
      glyph: '●',
      // 38a scopes this to the league in context — "in THIS league" rather than
      // "across every platform" — so the link carries the league the way the
      // other league-scoped entries do. Without ?league= it stays the
      // cross-platform finder it is today.
      href: props.selectedLeagueId
        ? `/core/players?league=${encodeURIComponent(props.selectedLeagueId)}`
        : '/core/players',
    },
    /*
     * 24a — every matchup at once, ordered by what needs a decision.
     *
     * ⚠ THE LEAGUE ID IS DELIBERATE AND DOES NOT NARROW THE SCREEN BY ITSELF.
     * 38a adds a one-league hero to this same key (the user's call: add a
     * league view, do not replace the cross-league board). The screen reads the
     * parameter; the cross-league board is still what renders without it.
     */
    /* Reads a scored week — hidden until this league has one. */
    ...gated({
      key: 'week',
      label: navLabel('week'),
      glyph: '◱',
      href: props.selectedLeagueId
        ? `/core/week?league=${encodeURIComponent(props.selectedLeagueId)}`
        : '/core/week',
      /* With no league, My team is off the nav and Your week carries its lineup check — and its badge. */
      badge: props.selectedLeagueId ? undefined : urgencyBadge(props.urgencyBadges?.myTeam),
    }),
    /*
     * 38a — the live slate, inside the shell. Cross-league by definition: the
     * question it answers is "what is happening right now across everything I
     * own", which stops meaning anything scoped to one league. It carries the
     * league only so the screen can mark which tie-ins are this league's.
     */
    {
      key: 'live',
      label: navLabel('live'),
      glyph: '◉',
      href: props.selectedLeagueId
        ? `/core/live?league=${encodeURIComponent(props.selectedLeagueId)}`
        : '/core/live',
      badge: props.liveGameCount && props.liveGameCount > 0
        ? { text: String(props.liveGameCount), tone: 'live' }
        : undefined,
    },
    /*
     * League-only since 2026-11-12: with no league it was a league picker under three panels that
     * repeated Your week, Season Outlook and Home's injury check.
     */
    ...(props.selectedLeagueId
      ? [
          {
            key: 'war-room' as const,
            label: navLabel('war-room'),
            glyph: '◆',
            href: `/core/war-room?league=${encodeURIComponent(props.selectedLeagueId)}`,
          },
        ]
      : []),
    ...gated({ key: 'keepers', label: 'Keepers', glyph: '▤', href: inLeague('/core/keepers') }),
    /* Gated on the import's draft coverage and the selected league's draft phase. */
    ...gated({
      key: 'draft-hq',
      label: navLabel('draft-hq'),
      glyph: '▤',
      href: props.selectedLeagueId
        ? `/core/draft-hq?league=${encodeURIComponent(props.selectedLeagueId)}`
        : '/core/draft-hq',
      /*
       * The LIVE badge moved here with the draft board on 2026-09-08 — a running
       * draft is a Draft HQ fact now, and the War Room is the season-long
       * scouting hub with nothing live about it.
       *
       * ⚠ AND IT IS STILL NOT PASSED BY ANY CALLER, AS IT WAS NOT ON THE WAR
       * ROOM. Stated rather than left to be discovered: this badge has never
       * rendered. Wiring it needs a cross-league "is any draft live" signal on
       * the shell, which is chrome on every /core page and therefore a budgeted
       * read — see the note on `getRailMatchups`.
       */
      /*
       * A running draft outranks a count — "LIVE" is the one thing on this tab that is
       * happening right now, and a number beside it would bury it. Otherwise the badge
       * counts leagues with a draft live or starting within a day (see urgencyBadges).
       */
      badge: props.draftLive ? { text: 'LIVE', tone: 'live' } : urgencyBadge(props.urgencyBadges?.draftHq),
    }),

    ...(props.devyInScope
      ? [
          {
            key: 'devy' as const,
            label: 'Devy',
            glyph: '◇',
            /* Cross-league, but still carries the league so the rail keeps its selection —
               the same rule the comment at the top of navItems sets out. */
            href: inLeague('/core/devy'),
          },
        ]
      : []),
    ...(props.devySlotCount && props.devySlotCount > 0 && props.selectedLeagueId
      ? [
          {
            key: 'devy-league' as const,
            label: 'Devy (league)',
            glyph: '◈',
            href: `/core/devy-league?league=${encodeURIComponent(props.selectedLeagueId)}`,
          },
        ]
      : []),
    /*
     * ⚠ NO 'portfolio' ENTRY SINCE 2026-11-12 — it and My Leagues listed the same leagues. The one
     * "My Leagues" entry below leads to both: each screen opens with a Leagues | Portfolio switch
     * (LeaguesPortfolioSwitch), and `navActive` lights My Leagues on either.
     */
    /*
     * ⚠ LEAGUE SYNC IS GONE FROM THE RAIL, AND FROM THE APP. /leagues/sync was
     * the account-wide connect/re-sync dashboard; it is retired because it was a
     * SECOND import pipeline on the older `/api/league/*` endpoints, skipping the
     * commissioner gate, the attestation step and the team claim that
     * `/api/leagues/import/*` applies. Adding a league is /import's job, and
     * Yahoo OAuth starts there too.
     *
     * ⚠ WHAT WENT WITH IT: the per-league RE-SYNC BUTTON. `/api/league/sync` and
     * `/api/league/sleeper-sync` still exist and still work — nothing in the UI
     * calls them now, and sleeper-sync has no caller at all. If re-sync wants a
     * home again, /core/sync already owns "is THIS league current" — reached from
     * in-page links, not the rail (see the note where its rail entry used to be).
     */
    { key: 'my-leagues', label: 'My Leagues', glyph: '▦', href: '/core/leagues' },
    /*
     * Restored: 'career' was pulled from the rail while it rendered "this screen
     * has not been built yet" — an apology occupying prime real estate. The
     * screen is the trophy room now, built from imported league history via
     * lib/core-app/career.ts — seasons, leagues, W-L, titles, playoff runs,
     * prestige and legacy — and it withholds any number it has no data behind
     * rather than showing a zero.
     */
    // Label and glyph are the handoff's, verbatim: "Your career" with ★. I first
    // shipped "Career" with ◷ — which is Waivers' glyph, so the rail had the same
    // mark twice.
    // 38a adds a one-league career view on this same key — titles, record and
    // grades *inside* this league. The cross-league trophy room is still what
    // renders without a league.
    {
      key: 'career',
      label: 'Your career',
      glyph: '★',
      href: props.selectedLeagueId
        ? `/core/career?league=${encodeURIComponent(props.selectedLeagueId)}`
        : '/core/career',
    },
    /*
     * My decisions (2026-11-26), beside Your career: both are your own history across leagues. Not
     * league-scoped in the href — the screen lists every league and filters by one. Listed for every
     * viewer: the AF Pro lock is the screen, drawn from the server's paywall read, not a missing row.
     */
    { key: 'decisions', label: 'My decisions', glyph: '✓', href: '/core/decisions' },
    // 26b — replaces the dashboard entry that pointed at /af-legacy?tab=pulse.
    // 38a scopes it to one league's full standings table when a league is held.
    /*
     * League points-for board. League-scoped only — a cross-league points total
     * is not a thing, because two leagues' scoring settings make their point
     * values incomparable.
     */
    /*
     * Ranks by points scored, so it needs a scored week. League-only since 2026-11-12: with no league
     * its playoff-picture board was a shorter Season Outlook, read from the same simulation.
     */
    ...(props.selectedLeagueId
      ? gated({
          key: 'standings',
          label: navLabel('standings'),
          glyph: '≡',
          href: `/core/standings?league=${encodeURIComponent(props.selectedLeagueId)}`,
        })
      : []),
    /*
     * Schedule and Moves lived only in the in-league tab row, which is gone on desktop and phone
     * since 2026-11-05 — so they join the rail, and with it the tablet icon nav and the phone More
     * sheet. League-scoped only: neither means anything without a league.
     */
    ...(props.selectedLeagueId
      ? [
          {
            key: 'schedule' as const,
            label: navLabel('schedule'),
            glyph: '▦',
            href: `/core/schedule?league=${encodeURIComponent(props.selectedLeagueId)}`,
          },
          /* No Moves (2026-11-14): it folded into Trades, and /core/moves lands there (next.config.js). */
          /*
           * The league's rules (2026-11-15): the League Settings hub, which mirrors an imported
           * league's own settings read-only and lets an AllFantasy league's commissioner edit.
           */
          {
            key: 'league-settings' as const,
            label: navLabel('league-settings'),
            glyph: '⚙',
            href: `/core/league-settings?league=${encodeURIComponent(props.selectedLeagueId)}`,
          },
        ]
      : []),
    /* Projects from played weeks — nothing to project from yet. */
    ...gated({
      key: 'season-outlook',
      label: navLabel('season-outlook'),
      glyph: '◎',
      href: props.selectedLeagueId
        ? `/core/season-outlook?league=${encodeURIComponent(props.selectedLeagueId)}`
        : '/core/season-outlook',
    }),
    {
      key: 'rankings',
      label: 'Rankings',
      glyph: '↑',
      href: inLeague('/core/rankings'),
      // Only shown when a level actually exists — never a placeholder "LVL 1".
      badge: props.rankingsLevel != null ? { text: `LVL ${props.rankingsLevel}`, tone: 'level' } : undefined,
    },
    /*
     * 38a·9 — ABSENT for anyone who commissions nothing, not disabled.
     *
     * ⚠ THIS ENTRY USED TO RENDER FOR EVERY USER AND LAND ON "this screen has
     * not been built yet". Now that it lands on a real admin surface, showing
     * it to a plain member would advertise a feature they cannot open — and a
     * greyed-out control leaks the same information a drawn one does. The
     * handoff's rule is absence over disabled state, so the item is simply not
     * built when the count is zero.
     *
     * The count is "leagues you run", which is what a global nav item can
     * honestly reflect. Whether you run the league currently selected is a
     * different question, decided server-side by `getCommissionerHub` on every
     * render — this is a nav affordance, never the gate.
     */
    ...(props.commissionerCount && props.commissionerCount > 0 &&
      (!props.journeyViewerId || !props.selectedLeagueId || props.leagues.some(l => l.id === props.selectedLeagueId && l.isCommissioner))
      ? [
          {
            key: 'commissioner' as const,
            label: 'Commissioner',
            glyph: '⚑',
            href: props.selectedLeagueId
              ? `/core/commissioner?league=${encodeURIComponent(props.selectedLeagueId)}`
              : '/core/commissioner',
            badge: props.journeyViewerId && props.selectedLeagueId ? undefined : { text: navCountText(props.commissionerCount), tone: 'count' as const },
          },
        ]
      : []),
    {
      key: 'notifications',
      label: 'Notifications',
      glyph: '◐',
      // 38a filters the feed to one league. Same key, same rows — the league
      // is a filter over `NotificationRow.leagueId`, which the row already has.
      href: props.selectedLeagueId
        ? `/core/notifications?league=${encodeURIComponent(props.selectedLeagueId)}`
        : '/core/notifications',
      // Only when something is actually unread — a badge with nothing behind it
      // is an invented notification, the same rule ChimmyFab follows.
      badge:
        props.notificationCount && props.notificationCount > 0
          ? { text: navCountText(props.notificationCount), tone: 'count' }
          : undefined,
    },
    /*
     * ⚠ NO 'sync' ENTRY, FOR ANY LEAGUE — removed 2026-10-31 at the owner's request.
     * /core/sync still renders and is still linked from My team's "re-sync" note and
     * the commissioner hub's "Re-sync this league"; only the rail entry went. The
     * `urgencyBadges.sync` count it used to show now has no reader here.
     */
    /*
     * ⚠ NO 'tools' ENTRY SINCE 2026-11-12. Most of the Tools hub's cards repeated a nav entry; the
     * rest moved to the screen each belongs to (lib/core-app/moreTools.ts — "More tools" at the foot
     * of Trades, Draft HQ, Rankings and Player Finder). /core/tools still renders for old links.
     */
    // Full page outside /core, like My Leagues and League Sync above. The rail's
    // bottom profile tile was the only way there — a single-letter tile nobody
    // reads as "settings". Not ⚙: Tools owns that glyph, and two identical marks
    // in one nav was exactly the mistake the Career entry above had to fix.
    //
    // ⚠ BARE /settings, NOT A TAB. This used to deep-link to ?tab=preferences, so
    // the 2026-09-13 Settings hub (the card grid every tab opens from) was
    // unreachable from Core: the nav skipped straight past it, and the redesign
    // read as "Settings did not change". Preferences is one card away.
    { key: 'settings', label: 'Settings', glyph: '◧', href: '/settings' },
    /*
     * Plans and token packs. Until 2026-10-03 the only way to buy was More → Tools → scroll to
     * the bottom → Account → Plans, and the owner could not find it; neither, App Review warned,
     * would a reviewer. Points at /pricing, which also lists the token packs.
     *
     * ⚠ KEEP IT A PLAIN /pricing HREF. In an iOS build that cannot sell (no AFIAP marker),
     * globals.css hides every `a[href^='/pricing']` and middleware redirects the page — App
     * Store 3.1.1. A tracking param or an absolute URL here would slip past that rule.
     */
    { key: 'plans', label: 'Plans & tokens', glyph: '✦', href: '/pricing' },
    /* Admins only — see the CoreNavKey note. Another full page outside /core. */
    ...(props.isAdmin
      ? [{ key: 'admin' as const, label: 'Admin', glyph: '⬢', href: '/admin' }]
      : []),
  ]
}

/**
 * The order the sections appear in, and which keys belong to each.
 *
 * Declared as key lists rather than by rebuilding the items so `navItems` stays
 * the single place an item's label, glyph, href and badge are defined — a nav
 * entry that exists in two places drifts in one of them.
 *
 * Any key not named here still renders, in a trailing unheaded group, so adding
 * a nav item can never silently drop it off the rail.
 */
/*
 * Grouped by job since 2026-11-05 — This week · League · Plan ahead · Commish · All leagues ·
 * Manage — from lib/core-app/leagueDestinations.ts, the one list the in-league tab row reads too.
 * No sync entry: both the account-wide page and the per-league rail item are gone.
 */
const toNavSections = (order: typeof NAV_SECTION_ORDER): Array<{ id: string; heading: string | null; keys: CoreNavKey[] }> =>
  order.map((s) => ({ id: s.id, heading: s.heading, keys: s.keys as CoreNavKey[] }))
const NAV_SECTIONS = toNavSections(NAV_SECTION_ORDER)
/* With no league held — see NAV_SECTION_ORDER_NO_LEAGUE for why the groups differ. */
const NAV_SECTIONS_NO_LEAGUE = toNavSections(NAV_SECTION_ORDER_NO_LEAGUE)

/** Manage entries folded under "More" in the rail; only when at least two of them are present. */
const NAV_MORE_KEYS = new Set<CoreNavKey>(['plans', 'tools', 'admin'])

function navSections(props: AfCoreShellProps): NavSection[] {
  const items = navItems(props)
  const byKey = new Map(items.map((i) => [i.key, i]))
  const placed = new Set<CoreNavKey>()

  const sections: NavSection[] = (props.selectedLeagueId ? NAV_SECTIONS : NAV_SECTIONS_NO_LEAGUE).map((s) => {
    const picked = s.keys.flatMap((k) => {
      const item = byKey.get(k)
      if (!item) return []
      placed.add(k)
      return [item]
    })
    return { id: s.id, heading: themeSectionHeading(s.id, s.heading, props.leagueTheme), items: picked }
  }).filter((s) => s.items.length > 0)

  const leftover = items.filter((i) => !placed.has(i.key))
  if (leftover.length > 0) sections.push({ id: 'other', heading: null, items: leftover })

  return sections
}

/**
 * The phone's bottom bar.
 *
 * ⚠ A HORIZONTAL SCROLLER IS NOT A PHONE NAV. Below 720px the primary nav
 * became a strip you had to swipe sideways through nineteen items to reach
 * anything past the fifth — reachable, but only in the sense that a directory
 * is reachable. These five are the destinations a phone session actually starts
 * from, pinned where a thumb reaches, and "More" opens the full strip rather
 * than hiding the rest.
 *
 * `home` is included even when a league is selected: on a phone the league
 * switcher is off-screen, so the way back to the league list has to be here.
 */
const MOBILE_BAR_KEYS: CoreNavKey[] = ['home', 'waivers', 'my-team', 'matchup', 'trades']

/*
 * The bar with NO league selected (2026-11-12). My team, Waivers and Matchup are league-only now
 * (see the notes in `navItems`), so their slots go to Your week — which took over the cross-league
 * lineup check, waiver times and matchup columns — Live scores and Player Finder. Inside a league
 * the bar above is unchanged.
 */
const MOBILE_BAR_KEYS_NO_LEAGUE: CoreNavKey[] = ['home', 'week', 'live', 'players', 'trades']

/*
 * ⚠ WAIVERS TOOK THE "LEAGUES" SLOT (2026-11-07, owner's call). Waivers is a weekly in-season job and
 * was two taps away under More; Leagues duplicated the switcher at the top of every screen, which
 * changes league in one tap. The league TRAY is still one tap from More: the first entry there,
 * "Leagues" (`af-more-leagues`), opens it in place.
 *
 * History, so this is not undone by accident: a Leagues tab was added 2026-10-29 because an Android
 * user found getting into their leagues "too complicated and not straightforward" — at the time the
 * bar had no league entry at all and the only labelled one was a floating pill read as a button. The
 * header switcher has since become that entry on every screen, which is what made the slot free.
 */

/**
 * Stand-ins, in order, for bar slots whose item is hidden. Matchup (and Your week)
 * only exist once the selected league has a scored week (`gated`), and Trades
 * only where the platform publishes trades, so without these the bar shrank to
 * four. Player Finder is unconditional, so the bar stays at five in every state.
 */
const MOBILE_BAR_FALLBACK_KEYS: CoreNavKey[] = ['week', 'players']

/**
 * The phone bar's label for a nav item: its short form where it has one ("Live", "Players").
 *
 * ⚠ ONLY WHEN THE LABEL IS STILL THE DEFAULT. Since 2026-11-12 the no-league bar carries Live scores
 * and Player Finder, whose full labels wrapped to two lines at 390px. A themed league renames items
 * (Survivor's "Your shelter"), and a renamed label is kept as the theme wrote it.
 */
function tabbarLabel(item: NavItem): string {
  const entry = (CORE_NAV_LABELS as Record<string, { label: string; short?: string }>)[item.key]
  return entry?.short && item.label === entry.label ? entry.short : item.label
}

/** The league-first Play sheet: starting or joining something, as opposed to a league you are in. */
const LEAGUE_FIRST_PLAY_LINKS: ReadonlyArray<{ href: string; label: string; glyph: string }> = [
  { href: '/create-league', label: 'Create a league', glyph: '＋' },
  { href: '/find-league', label: 'Find a league', glyph: '⌕' },
  { href: '/import', label: 'Import a league', glyph: '⇣' },
  { href: '/mock-draft', label: 'Mock draft', glyph: '◷' },
  { href: '/brackets', label: "Brackets and pick'em", glyph: '⚑' },
  { href: '/leaderboards', label: 'Leaderboards', glyph: '▲' },
  { href: '/clubhouse', label: 'Clubhouse community', glyph: '☰' },
]

type PlayerSearchHit = {
  kind: 'player'
  id: string
  name: string
  position: string | null
  team: string | null
  imageUrl: string | null
  sleeperId: string | null
  slug: string
}

type TopSearchHit = PlayerSearchHit | LeagueSearchHit

/**
 * The shell's topbar search. Types into a real `<input>` and routes to
 * `/players/{slug}` — the same destination the dashboard and dash-v2 search
 * bars use, so every entry point in the app lands the same person on the same
 * page.
 *
 * ⚠ THIS WAS `<input>` WITH NO NAME, NO FORM, AND ZERO HANDLERS. Typing into it
 * did literally nothing — no request, no navigation, no fallback. It was the
 * least functional of the app's three "search any player or league" controls,
 * the other two (dashboard, dash-v2 topbar) at least navigated somewhere.
 */
function TopSearch({ leagues }: { leagues: RailLeague[] }) {
  const router = useRouter()
  // The search box sits on every /core screen; its words follow the language switch (2026-10-03).
  const m = useMessages(coreShellMessages)
  const [q, setQ] = useState('')
  const [playerHits, setPlayerHits] = useState<PlayerSearchHit[]>([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [loading, setLoading] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const listId = useHydrationSafeId()

  useEffect(() => {
    const term = q.trim()
    setPlayerHits([])
    setActive(-1)
    if (term.length < 2) {
      setLoading(false)
      return
    }
    setLoading(true)
    const ctl = new AbortController()
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/players/search?q=${encodeURIComponent(term)}&limit=8`, {
          signal: ctl.signal,
          cache: 'no-store',
        })
        if (!res.ok || ctl.signal.aborted) return
        const data = (await res.json()) as Omit<PlayerSearchHit, 'kind'>[]
        if (ctl.signal.aborted) return
        setPlayerHits(Array.isArray(data) ? data.map((hit) => ({ ...hit, kind: 'player' })) : [])
        setActive(-1)
      } catch {
        // The current query still has local league matches when player search is offline.
      } finally {
        if (!ctl.signal.aborted) setLoading(false)
      }
    }, 250)
    return () => {
      clearTimeout(t)
      ctl.abort()
    }
  }, [q])

  const leagueHits = useMemo(() => matchLeagueSearchHits(leagues, q, 4), [leagues, q])
  const hits = useMemo<TopSearchHit[]>(() => [...leagueHits, ...playerHits.slice(0, 8)], [leagueHits, playerHits])

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [])

  function go(hit: TopSearchHit) {
    setOpen(false)
    setQ('')
    router.push(hit.kind === 'league' ? leagueEntryHref(leagues.find(row => row.id === hit.id) ?? { id: hit.id, platform: 'unknown' }) : `/players/${hit.slug}`)
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      setOpen(false)
      return
    }
    if (!open || hits.length === 0) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = e.key === 'ArrowDown'
        ? (active + 1) % hits.length
        : active <= 0 ? hits.length - 1 : active - 1
      setActive(next)

      // Scroll only the suggestion list. Moving the page would displace the search field.
      const list = listId ? document.getElementById(listId) : null
      const option = document.getElementById(`${listId}-option-${next}`)
      if (list && option) {
        const top = list.getBoundingClientRect().top + list.clientTop
        const bottom = top + list.clientHeight
        const row = option.getBoundingClientRect()
        if (row.top < top) list.scrollTop -= Math.ceil(top - row.top)
        else if (row.bottom > bottom) list.scrollTop += Math.ceil(row.bottom - bottom)
      }
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault()
      const hit = hits[active]
      if (hit) go(hit)
    }
  }

  const showList = open && q.trim().length >= 2

  useEffect(() => {
    if (!showList || !listId) return
    const list = document.getElementById(listId)
    if (!list) return
    const viewport = window.visualViewport
    const tabbar = wrapRef.current?.closest('.af-shell')?.querySelector('.af-tabbar')
    const fitList = () => {
      // The soft keyboard can shrink only the visual viewport, leaving CSS viewport units unchanged.
      const screenBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight
      const bar = tabbar?.getBoundingClientRect()
      const bottom = bar?.height ? Math.min(screenBottom, bar.top) : screenBottom
      const space = Math.floor(bottom - list.getBoundingClientRect().top - 8)
      list.style.maxHeight = Math.max(50, Math.min(380, space)) + 'px'
    }
    fitList()
    window.addEventListener('resize', fitList)
    viewport?.addEventListener('resize', fitList)
    viewport?.addEventListener('scroll', fitList)
    return () => {
      window.removeEventListener('resize', fitList)
      viewport?.removeEventListener('resize', fitList)
      viewport?.removeEventListener('scroll', fitList)
    }
  }, [showList, listId])

  return (
    <div className="af-search-wrap" ref={wrapRef}>
      {/* Real page for the no-JS/pre-hydration fallback — /players is a real route. */}
      <form action="/players" method="get" className="af-search" role="search">
        <span className="af-search-icon" aria-hidden>
          ○
        </span>
        <input
          className="af-search-input"
          name="q"
          type="search"
          placeholder={m.searchPlaceholder}
          aria-label={m.searchAria}
          autoComplete="off"
          role="combobox"
          aria-expanded={showList}
          aria-controls={showList ? listId : undefined}
          aria-activedescendant={showList && hits[active] ? `${listId}-option-${active}` : undefined}
          aria-autocomplete="list"
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
        />
        <span className="af-search-kbd af-num" aria-hidden>
          ⌘K
        </span>
      </form>

      {showList ? (
        <ul
          className="af-search-ac"
          id={listId}
          role="listbox"
          aria-label={m.searchResultsAria}
        >
          {hits.length === 0 ? (
            <li className="af-search-ac-empty" role="presentation">
              {loading
                ? m.searchSearching
                : m.searchNoMatch}
            </li>
          ) : (
            hits.map((hit, i) => (
              <li key={`${hit.kind}-${hit.id}`} role="presentation">
                <button
                  type="button"
                  role="option"
                  id={`${listId}-option-${i}`}
                  aria-selected={i === active}
                  className={`af-search-ac-row${i === active ? ' is-active' : ''}`}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => go(hit)}
                >
                  {hit.kind === 'league' ? (
                    <RailMark src={hit.imageUrl} letter={hit.mark} />
                  ) : (
                    <MiniPlayerImg sleeperId={hit.sleeperId} name={hit.name} avatarUrl={hit.imageUrl} size={32} />
                  )}
                  <span className="af-search-ac-text">
                    <span className="af-search-ac-name">{hit.name}</span>
                    {hit.kind === 'league' ? <LeagueProgress id={hit.id} /> : null}
                    <span className="af-search-ac-meta">
                      {hit.kind === 'league'
                        ? `${m.searchLeague} · ${hit.platform}`
                        : [hit.position, hit.team].filter(Boolean).join(' · ') || m.searchPlayer}
                    </span>
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  )
}

/**
 * A league or profile image on a rail tile, falling back to the letter it would
 * otherwise render. Same pattern as Dashboard3A's `Mark`: `useState` rather
 * than a plain `onError` src swap, because a broken-image glyph left in place
 * is worse than the letter it replaces — the Sleeper CDN 404s for some avatar
 * ids. `alt` is empty on purpose: the wrapping link already carries the
 * accessible name, and doubling it reads the league name twice.
 *
 * ⚠ THE BEHAVIOUR NOW LIVES IN `LeagueMark`, because the league header needs the
 * same fallback at a different size. This stays as the rail's named wrapper so
 * its five call sites keep reading the way they did, but there is exactly one
 * implementation of "artwork 404s, show the letter" in the suite rather than a
 * copy per surface.
 */
function RailMark({ src, letter }: { src: string | null | undefined; letter: string }) {
  return <LeagueMark src={src} letter={letter} className="af-rail-tile-img" />
}

function HelpDot({ title, body }: { title: string; body: string }) {
  const [open, setOpen] = useState(false)
  return (
    <span className="af-help-wrap">
      <button
        type="button"
        className="af-help-dot"
        aria-label={title}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onBlur={() => setOpen(false)}
      >
        ?
      </button>
      {open ? (
        <span className="af-help-body" role="tooltip">
          <b>{title}</b>
          {body}
        </span>
      ) : null}
    </span>
  )
}

/**
 * The top bar's sync chip. `describeAge` says "never synced" when nothing has synced, so prefixing
 * "synced" to it read "synced never synced". In Spanish the age itself is translated too ("hace 4 min").
 */
export function syncChipText(ageLabel: string, language = 'en'): string {
  const never = /^never\b/i.test(ageLabel.trim())
  const m = messagesFor(coreShellMessages, language)
  return never ? m.syncNever : m.synced(ageLabel)
}

function AfCoreShell(incoming: AfCoreShellProps) {
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  const msg = useMessages(coreShellMessages)
  const [skinsHidden] = useLeagueSkinsHidden()
  const railMsg = useMessages(railRowMessages)
  /* The CFP card's window: Nov 1 (weekly rankings, projected bracket) – Jan 25 (lib/brackets/hubTournaments.ts). */
  const cfpPhase = cfpPromoPhase()
  /*
   * The screen streams in after this shell paints, so the few pieces of chrome only a screen
   * can know (week label, tab badges, Chimmy's home signals, the live slate count) arrive by
   * publication instead of props — see shellSignals.tsx. Everything below reads the merged
   * `props`, so nothing downstream had to change.
   */
  const [leagueTask, setLeagueTask] = useState<LeagueTask | null>(null)
  const [publishedSignals, setPublishedSignals] = useState<ShellSignals | null>(null)
  /* The rail's matchup scores arrive after the shell paints (railScores.tsx). */
  const [railScores, setRailScores] = useState<RailScores | null>(null)
  const props = useMemo(
    () => withRailScores(withPublishedSignals(incoming, publishedSignals), railScores),
    [incoming, publishedSignals, railScores],
  )
  const router = useRouter()
  // A lineup set on the platform reaches these screens without a button press — on opening the
  // app, coming back to it, and opening a league. See lib/core-app/lineupAutoSync.ts.
  // Filled by the change-check effect below, which owns rebuilding this page.
  const lineupsMovedRef = useRef<() => void>(() => {})
  useLineupAutoSync(props.selectedLeagueId, () => lineupsMovedRef.current())
  const sections = useMemo(() => navSections(props), [props])
  /* The desktop and tablet rail inside a league: the league's own groups only — see LEAGUE_RAIL_OMITTED_SECTIONS. */
  const navRailSections = useMemo(
    () => (props.selectedLeagueId ? sections.filter((s) => !LEAGUE_RAIL_OMITTED_SECTIONS.has(s.id)) : sections),
    [sections, props.selectedLeagueId],
  )
  const mobileItems = useMemo(() => {
    const byKey = new Map(navItems(props).map((i) => [i.key, i]))
    const primary = props.selectedLeagueId
      ? MOBILE_BAR_KEYS.map((key) => key === 'matchup' ? props.sleeperKeeperLanding ?? key : key)
      : MOBILE_BAR_KEYS_NO_LEAGUE
    /* A stand-in already on the bar would appear twice — the no-league bar holds both of them. */
    const fallbacks = MOBILE_BAR_FALLBACK_KEYS.flatMap((k) => {
      const item = primary.includes(k) ? undefined : byKey.get(k)
      return item ? [item] : []
    })
    return primary.flatMap((k) => {
      const item = byKey.get(k) ?? fallbacks.shift()
      return item ? [item] : []
    })
  }, [props])
  /*
   * The phone's More sheet, without what the bar below it already shows (2026-11-24, the simplify pass).
   * It listed every screen — 27 rows, ~1,420px in a ~590px sheet — and five of them (Home, My team,
   * Matchup, Waivers, Trades) were the bar's own tabs, visible under the sheet the whole time. The sheet
   * is only opened from that bar, so nothing here becomes unreachable. A group left empty is dropped.
   */
  const moreSections = useMemo(() => {
    const onBar = props.journeyViewerId
      // In a league the bar is the league's tabs, and the sheet's own "All leagues" and "Leagues" rows are these two.
      ? new Set(props.selectedLeagueId ? ['home', 'my-leagues'] : ['home', 'my-leagues', 'players'])
      : new Set(mobileItems.map((i) => i.key))
    return sections
      .map((section) => ({ ...section, items: section.items.filter((item) => !onBar.has(item.key)) }))
      .filter((section) => section.items.length > 0)
  }, [sections, mobileItems, props.journeyViewerId, props.selectedLeagueId])
  const { leagues, syncAge, syncEligibleCount, plan, weekLabel, active, children, comms } = props
  /*
   * The nav entry to light for this screen. Portfolio has no entry of its own since 2026-11-12; it
   * is the second view behind My Leagues, so that entry stays lit on it. Everything that is about
   * the SCREEN rather than the nav (refresh cadence, prompts) still reads `active`.
   */
  const navActive: CoreNavKey = active === 'portfolio' ? 'my-leagues' : active
  /*
   * Inside a league the rail is Sleeper's tabs (lib/core-app/leagueDestinations.ts LEAGUE_TABS, owner 2026-11-19): the
   * league's screens fold into Matchup, Team, League, Trade and Settings, and the open tab's screens show as a row of
   * links above the screen. Outside a league the rail is unchanged.
   */
  // A themed league (Survivor) keeps its show-named sections in the full rail. The journey nav has no section list, so there it uses the tabs too.
  const leagueTabs = useMemo(() => (props.selectedLeagueId && (!props.leagueTheme || props.journeyViewerId) ? groupLeagueTabs(navRailSections, props.sleeperKeeperLanding, props.keeperLeague) : null), [props.selectedLeagueId, props.leagueTheme, props.journeyViewerId, props.sleeperKeeperLanding, props.keeperLeague, navRailSections])
  const activeLeagueTab = leagueTabs?.find((tab) => tab.children.some((child) => child.key === navActive)) ?? null

  /*
   * A /core navigation in flight — see coreNavPending.tsx for the whole argument. A click on a
   * link marked `data-core-nav` lights that link and swaps the screen area for its skeleton at
   * once; the rest of the shell stays as it is until the new render lands.
   *
   * ⚠ "LANDED" IS EITHER SIGNAL: the URL moved, or the server handed this shell a new render
   * (`incoming` is a fresh object per RSC payload). The second covers a click whose server
   * redirect ends on the URL already open, which would otherwise hold the skeleton until the
   * safety timeout.
   */
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const locationKey = `${pathname}?${searchParams?.toString() ?? ''}`
  const [navPending, setNavPending] = useState<string | null>(null)
  const navPendingRef = useRef<string | null>(null)
  navPendingRef.current = navPending
  const pendingLinkRef = useRef<Element | null>(null)
  const clearNavPending = useCallback(() => {
    pendingLinkRef.current?.removeAttribute('data-nav-pending')
    pendingLinkRef.current = null
    setNavPending(null)
  }, [])
  useEffect(() => {
    clearNavPending()
  }, [locationKey, incoming, clearNavPending])
  useEffect(() => {
    if (!navPending) return
    // Safety net only: a navigation that never lands must not hide the screen forever.
    const timer = window.setTimeout(clearNavPending, 30_000)
    return () => window.clearTimeout(timer)
  }, [navPending, clearNavPending])
  const markNavigation = (event: React.MouseEvent<HTMLElement>) => {
    const link = (event.target as Element | null)?.closest?.(`a[${CORE_NAV_ATTRIBUTE}]`)
    if (!link) return
    const target = pendingCoreNavTarget({
      href: link.getAttribute('href'),
      currentHref: window.location.href,
      button: event.button,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      target: link.getAttribute('target'),
      download: link.hasAttribute('download'),
    })
    if (!target) return
    /*
     * ⚠ A DOM ATTRIBUTE, NOT A PROP, AND THAT IS DELIBERATE. React owns `data-active` on these
     * links and diffs it against its own last render, not the DOM — flipping it by hand could be
     * left standing after the new render. `data-nav-pending` is not a prop anywhere, so React
     * never touches it and removing it here is the only write it ever gets.
     */
    pendingLinkRef.current?.removeAttribute('data-nav-pending')
    link.setAttribute('data-nav-pending', 'true')
    pendingLinkRef.current = link
    /* The screen the manager asked for is the one render that must not share the server. */
    speculationGate.noteNavigation()
    setNavPending(target)
  }

  /*
   * Rail speculation. See `railPrefetch.ts` for why Next's automatic prefetch warms the wrong
   * thing here and why a long rail turns it off — the decisions are pure and live there; this
   * holds only the per-mount state they need.
   */
  const railWarmedRef = useRef<Set<string>>(new Set())
  const railAutoPrefetch = railAutoPrefetchEnabled(leagues.length)
  const warmRailLeague = (leagueId: string) => {
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    if (
      !shouldWarmRailLeague({
        leagueId,
        selectedLeagueId: props.selectedLeagueId ?? null,
        warmed: railWarmedRef.current,
        saveData: connection?.saveData === true,
      })
    ) {
      return
    }
    /*
     * ⚠ REFUSED BY THE GATE IS NOT WARMED. Dropped rather than queued — a queue would only move
     * the burst — and not recorded, so resting on this crest again once the server is free can
     * still warm it.
     */
    if (!speculationGate.tryAcquire()) return
    railWarmedRef.current.add(leagueId)
    /* FULL by default — `router.prefetch` is the only path that warms the data. */
    const league = props.leagues.find(row => row.id === leagueId)
    if (league) router.prefetch(leagueListHref(league.id, props.leagueRanks) ?? leagueSwitchHref(league, { coreScreen: navActive }))
  }
  /*
   * A warm needs the pointer (or focus) to REST on a crest for `RAIL_WARM_DWELL_MS`; leaving
   * first cancels it. Crossing the rail on the way to something else used to warm every league
   * it passed — see `railPrefetch.ts`.
   */
  const railDwellRef = useRef<{ leagueId: string; timer: number } | null>(null)
  const cancelRailDwell = () => {
    if (railDwellRef.current) window.clearTimeout(railDwellRef.current.timer)
    railDwellRef.current = null
  }
  const startRailDwell = (leagueId: string) => {
    cancelRailDwell()
    railDwellRef.current = {
      leagueId,
      timer: window.setTimeout(() => {
        railDwellRef.current = null
        warmRailLeague(leagueId)
      }, RAIL_WARM_DWELL_MS),
    }
  }
  useEffect(() => cancelRailDwell, [])

  /*
   * The expanded league rail — 2026-09-07 handoff (`AF League List.dc.html`).
   *
   * ⚠ THREE STATES, NOT TWO, AND THE THIRD IS THE WHOLE POINT. `null` means the
   * reader has expressed no preference — which is NOT the same as having chosen
   * collapsed, because the two want opposite defaults on desktop. The handoff
   * asks for the rail to be open on desktop out of the box; a boolean cannot
   * say "open by default but collapsed because you asked", so it forced the
   * default to be whatever `useState` was seeded with.
   *
   * One flag still drives two presentations — desktop column and mobile tray —
   * so they can never disagree about what is open. What differs is only what
   * ABSENT means: expanded on desktop, closed on mobile.
   *
   *   null      no preference   desktop expanded (CSS), mobile tray closed
   *   'closed'  chose collapsed desktop 68px crests, mobile tray closed
   *   'open'    chose expanded  desktop 300px,        mobile tray OPEN
   */
  const [railChoice, setRailChoice] = useState<'open' | 'closed' | null>(null)
  /*
   * Your record in each league, published by the Career screen while it is open
   * (`lib/core-app/railCareerChannel.ts`); null everywhere else. Read once on mount — the screen may
   * have published before this effect ran — then kept current by the event.
   */
  const [railCareer, setRailCareer] = useState<Record<string, string> | null>(null)
  useEffect(() => {
    setRailCareer(currentRailCareerLines())
    const onLines = (e: Event) => setRailCareer((e as CustomEvent<RailCareerDetail>).detail?.lines ?? null)
    window.addEventListener(RAIL_CAREER_EVENT, onLines)
    return () => window.removeEventListener(RAIL_CAREER_EVENT, onLines)
  }, [])
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false)
  const [toolFilter, setToolFilter] = useState('')
  useEffect(() => { if (!mobileMoreOpen) setToolFilter('') }, [mobileMoreOpen])
  const toolTerm = toolFilter.trim().toLocaleLowerCase()
  const toolSections = toolTerm ? moreSections.map((section) => ({
    ...section,
    items: section.items.filter((item) => copy(item.label).toLocaleLowerCase().includes(toolTerm)),
  })).filter((section) => section.items.length) : props.journeyViewerId && props.selectedLeagueId
    ? moreSections.filter(section => !LEAGUE_SCOPED_SECTIONS.has(section.id))
    : moreSections
  /* League-first reuses the More sheet (and its focus handling) for two menus: Me and Play. */
  const [mobileSheet, setMobileSheet] = useState<'me' | 'play'>('me')
  /* League-first phones fold the full-width search into an icon; this opens it. */
  const [lfSearchOpen, setLfSearchOpen] = useState(false)
  const mobileMoreRef = useRef<HTMLElement | null>(null)
  const mobileMoreButtonRef = useRef<HTMLButtonElement | null>(null)
  const needsHere = (ids?: readonly string[] | null) => Boolean(props.selectedLeagueId && ids?.includes(props.selectedLeagueId))
  const tabLinks: LeagueTabLink[] | null = props.journeyViewerId && leagueTabs ? leagueTabs.map((tab) => ({
    id: tab.id, label: copy(tab.label), href: tab.children[0]!.href, icon: tab.children[0]!.key, current: tab === activeLeagueTab,
    // A tab carries its screens' alerts, so folding them hides none.
    flagged: tab.children.some((child) => child.badge) ||
      (tab.id === 'team' && needsHere(props.urgencyBadges?.lineupLeagueIds)) ||
      (tab.id === 'trade' && needsHere(props.urgencyBadges?.offerLeagueIds)),
  })) : null
  const journeyMsg = messagesFor(journeyMessages, language)
  const journeyNav = {
    active: navActive, sections, tabs: tabLinks,
    moreOpen: mobileMoreOpen, toggle: () => setMobileMoreOpen(open => !open),
  }
  const mobileMoreScrimRef = useRef<HTMLButtonElement | null>(null)
  const [railClock, setRailClock] = useState<number | null>(null)
  const [railSwings, setRailSwings] = useState<Record<string, number>>({})
  const previousMargins = useRef<Record<string, number>>({})

  /*
   * ⚠ A REFRESH CAN OUTLAST THE INTERVAL THAT SCHEDULED IT. Measured in prod Sentry
   * (7d to 2026-09-22): a my-team render issues p95 105 queries with p95 7.7s of DB
   * time, and home p95 16s, against a 20s game-day cadence — so a bare interval can
   * start a second full-route read while the first is still in flight. Mirrored into
   * a ref so the interval closure reads the live value without being re-created,
   * which would reset the cadence on every state change.
   */
  const [shellRefreshPending, startShellRefresh] = useTransition()
  const shellRefreshPendingRef = useRef(false)
  shellRefreshPendingRef.current = shellRefreshPending
  /* When the automatic sync last moved a lineup the page has not been rebuilt for. A ref, so it outlives the effect below:
     a screen landing publishes its live-game count, which restarts that effect at the very moment the rebuild is due. */
  const lineupMovedAtRef = useRef<number | null>(null)

  /* The rail is a live surface, but the PAGE is rebuilt only when its data changed: the timer asks
     for a fingerprint and rebuilds when it moved, with a 5-minute backstop (coreRefreshPolicy.ts,
     decideCoreRefresh). Live scores update in place through the rail's own poll. Hidden tabs never
     spend a check. */
  useEffect(() => {
    setRailClock(Date.now())
    const clock = window.setInterval(() => setRailClock(Date.now()), 15_000)
    // Per SCREEN: a screen with no live value keeps the idle cadence on game days too.
    const refreshMs = shellRouteRefreshMs(active, Boolean(props.gameDayActive), props.liveGameCount ?? 0)
    let lastRefreshAt=Date.now()
    let alive=true
    let checking=false
    // The page on screen was just rendered (mount or navigation), so the first answer is its baseline.
    let seenVersion:string|null=null
    const controller=new AbortController()
    void primeDeployBaseline()
    const fetchVersion=async():Promise<string|null>=>{
      try {
        const res=await fetch('/api/core/league-version',{cache:'no-store',signal:controller.signal})
        if(!res.ok)return null
        const v=(await res.json() as {version?:unknown}).version
        return typeof v==='string'?v:null
      } catch { return null }
    }
    const rebuild=(askedAt:number)=>{
      lastRefreshAt=Date.now()
      // 🛑 After a deploy this refresh would be a FULL PAGE RELOAD under the reader — see
      // lib/core-app/deployGuard. The guard skips it; NewVersionReload picks the build up unseen. The guard
      // also waits while that reload is being decided, or coming back after a deploy builds the page twice.
      void refreshInBackground(()=>{
        if (!alive || navPendingRef.current || shellRefreshPendingRef.current) return
        // Another check on this page noticed the same change first (routeRefreshClaim.ts).
        if (routeRebuiltSince(askedAt)) return
        noteRouteRebuild()
        startShellRefresh(() => router.refresh())
      })
    }
    const refreshRoute=async()=>{
      if (document.visibilityState !== 'visible') return
      if (checking || Date.now()-lastRefreshAt<1000 || shellRefreshPendingRef.current) return
      // A tab click is already fetching a fresh render; a refresh landing first would clear its
      // skeleton and flash the screen being left.
      if (navPendingRef.current) return
      // The matchup board polls the same route on a better-informed cadence; two
      // timers on one route paid for two full renders every period.
      if (routeRefreshClaimed()) return
      checking=true
      const askedAt=Date.now()
      const next=await fetchVersion()
      checking=false
      if (!alive || navPendingRef.current) return
      const decision=decideCoreRefresh(seenVersion,next,Date.now()-lastRefreshAt)
      seenVersion=decision.seen
      if (decision.refresh) rebuild(askedAt)
    }
    /* The automatic sync moved a lineup: rebuild, and take the new fingerprint as seen, so the next tick does
       not rebuild again for the same change. A rebuild already running leaves it unseen for that tick to pick up.
       ⚠ ONLY ONCE THE PAGE HAS ARRIVED (2027-01-01). Opening a league starts this sync, and it often answers while the
       league is still streaming in. Rebuilding at once asked the server for the same page a second time, side by side,
       and the reader waited for both. */
    let stopWaiting=()=>{}
    const rebuildForLineup=()=>{
      stopWaiting()
      stopWaiting=afterPageLoad(()=>{
        const movedAt=lineupMovedAtRef.current
        if (!alive || movedAt===null) return
        void fetchVersion().then((next)=>{
          if (!alive) return
          lineupMovedAtRef.current=null
          if (next!==null) seenVersion=next
          rebuild(movedAt)
        })
      },0)
    }
    lineupsMovedRef.current=()=>{
      if (shellRefreshPendingRef.current) return
      lineupMovedAtRef.current=Date.now()
      rebuildForLineup()
    }
    if (lineupMovedAtRef.current!==null) rebuildForLineup()
    // Baseline now, so a change landing before the first tick is not mistaken for the page's own state.
    void fetchVersion().then((v)=>{ if (alive && seenVersion===null) seenVersion=v })
    const refresh = window.setInterval(()=>void refreshRoute(), refreshMs)
    // Resume/reconnect must read a fresh roster and schedule, even between timer ticks.
    const resume=(event:Event)=>{
      if(event.type==='pageshow'&&!(event as PageTransitionEvent).persisted)return
      setRailClock(Date.now());void refreshRoute()
    }
    window.addEventListener('pageshow',resume)
    window.addEventListener('online',resume)
    document.addEventListener('visibilitychange',resume)
    return () => {
      alive=false
      lineupsMovedRef.current=()=>{}
      stopWaiting()
      controller.abort()
      window.clearInterval(clock)
      window.clearInterval(refresh)
      window.removeEventListener('pageshow',resume)
      window.removeEventListener('online',resume)
      document.removeEventListener('visibilitychange',resume)
    }
  }, [active, props.gameDayActive, props.liveGameCount, router])

  /* Show the consequence of a scoring update, rather than making the manager
     compare two tiny totals from memory. In elimination leagues the survival
     margin is the meaningful delta; elsewhere it is matchup margin. */
  useEffect(() => {
    const next: Record<string, number> = {}
    const changed: Record<string, number> = {}
    for (const [leagueId, matchup] of Object.entries(props.railMatchups ?? {})) {
      const margin = matchup.unpaired
        ? matchup.standing?.overCut ?? 0
        : matchup.yourScore - matchup.opponentScore
      next[leagueId] = margin
      const previous = previousMargins.current[leagueId]
      if (previous != null && Math.abs(margin - previous) >= 0.05) {
        changed[leagueId] = Math.round((margin - previous) * 10) / 10
      }
    }
    previousMargins.current = next
    if (Object.keys(changed).length > 0) {
      setRailSwings(changed)
      const clear = window.setTimeout(() => setRailSwings({}), 18_000)
      return () => window.clearTimeout(clear)
    }
  }, [props.railMatchups])

  const freshestRailAt = useMemo(() => {
    const times = Object.values(props.railMatchups ?? {})
      .map((matchup) => Date.parse(matchup.freshAt ?? ''))
      .filter(Number.isFinite)
    return times.length > 0 ? Math.max(...times) : null
  }, [props.railMatchups])
  const railFreshLabel = railClock != null && freshestRailAt != null
    ? `${Math.max(0, Math.floor((railClock - freshestRailAt) / 60_000))}m`
    : null

  /*
   * ⚠ FALSE WHILE THE PREFERENCE IS UNREAD, INCLUDING ON A DESKTOP THAT IS
   * ABOUT TO RENDER EXPANDED. That is deliberate: this drives `aria-expanded`,
   * the toggle glyph and the tray, and on the server we do not know the
   * viewport. The CSS default below carries first paint on its own; the effect
   * then reconciles this flag to it, so the two never disagree once mounted.
   */
  const railOpen = railChoice === 'open'
  /*
   * ⚠ THE SAME POLICY THE SHELL'S OWN REFRESH EFFECT USES, not a second constant. The gate here
   * is `railOpen` — whether the list is expanded — which says nothing about whether a game is
   * on, so the CADENCE is what has to answer that. See the note on `useLiveRailScores`.
   */
  /* Native rows (guillotine line, native head-to-head) refresh through the same route — DB-first there. */
  const nativeRailIds = useMemo(
    () => Object.entries(props.railMatchups ?? {}).filter(([, m]) => m.native).map(([id]) => id),
    [props.railMatchups],
  )
  const liveRail = useLiveRailScores(
    leagues,
    railOpen,
    coreRefreshIntervalMs(Boolean(props.gameDayActive), props.liveGameCount ?? 0),
    nativeRailIds,
  )
  /* Your win chance per league, for the odds bar — the Matchup board's own numbers (useRailOdds.ts). */
  const railOdds = useRailOdds(railOpen)
  /*
   * What needs you, per league — the same facts as the My team and Trades tab badges (urgencyBadges.ts),
   * so a league's dot and the tab's count can never disagree.
   */
  const lineupLeagueKey = (props.urgencyBadges?.lineupLeagueIds ?? []).join('|')
  const offerLeagueKey = (props.urgencyBadges?.offerLeagueIds ?? []).join('|')
  /*
   * ⚠ AND THE SAME DOTS AS /leagues (audit, 2026-12-03). Lineup and offers alone left a draft under way
   * and a questionable starter with a dot on /leagues and nothing here — not in "Needs you", not in the
   * pager's count. `leagueMarks` is leagueDot.ts's own answer per league, computed with the lineup facts.
   */
  const leagueMarksKey = JSON.stringify(props.urgencyBadges?.leagueMarks ?? null)
  const pausedIds = leagues.filter(l => l.syncPaused).map(l => l.id)
  const progress = useLeagueResults(pausedIds)
  const pendingDraftKey = pausedIds.filter(id => progress.get(id)?.label === 'Pre-Draft').join('|')
  const { railAttention, railMarks } = useMemo(() => {
    const idsOf = (key: string) => new Set(key ? key.split('|') : [])
    const [lineup, offer, pendingDraft] = [idsOf(lineupLeagueKey), idsOf(offerLeagueKey), idsOf(pendingDraftKey)]
    const parsed = (JSON.parse(leagueMarksKey) ?? {}) as Record<string, { dot: 'red' | 'amber' | 'cyan'; reason: string | null }>
    const byLeague = new Map<string, RailAttention[]>()
    const marks = new Map<string, 'red' | 'amber' | 'cyan'>()
    for (const id of new Set([...lineup, ...offer, ...Object.keys(parsed)])) {
      const { attention, mark } = railAttentionFor({ lineup: lineup.has(id), offer: offer.has(id), mark: parsed[id], pendingDraft: pendingDraft.has(id) })
      if (attention.length > 0) byLeague.set(id, attention)
      if (mark) marks.set(id, mark)
    }
    return { railAttention: byLeague, railMarks: marks }
  }, [lineupLeagueKey, offerLeagueKey, leagueMarksKey, pendingDraftKey])
  /*
   * The badges stream in after the first paint. Until they land there is no "Needs you" block, so a tray
   * opened early showed none and then grew one under the finger: it now shows the block's heading with
   * "Checking…" instead. Capped, so a screen that never publishes badges does not say it forever.
   */
  const [needsWaitOver, setNeedsWaitOver] = useState(false)
  useEffect(() => {
    if (props.urgencyBadges !== undefined) return
    const t = window.setTimeout(() => setNeedsWaitOver(true), 20_000)
    return () => window.clearTimeout(t)
  }, [props.urgencyBadges])
  const needsPending = props.urgencyBadges === undefined && !needsWaitOver
  /* The lineup check failed (null), which an empty "Needs you" would pass off as "nothing to fix". */
  const needsUnknown = props.urgencyBadges === null || props.urgencyBadges?.lineupLeagueIds === null
  /* The heading names the NFL provider week; a native row runs on its own league's calendar. */
  const liveWeek = Object.values(liveRail.scores).find((s) => !s.native)?.week
  const railWeekLabel = liveWeek ? `Week ${liveWeek}` : props.railWeekLabel
  const railRef = useRef<HTMLElement>(null)
  /*
   * The tray's own header row: its ✕ close control on a phone, and the DESKTOP
   * collapse toggle above 720px. So it is where focus starts when the tray
   * opens, and the only sane place for focus to land when the viewport widens
   * with the tray open — the phone's opener (More's Leagues entry, then the More button) is
   * `display: none` by then, still mounted, which is exactly why the overlay
   * hook's old `isConnected` check waved such an opener through and focus fell
   * to <body>.
   */
  const railToggleRef = useRef<HTMLButtonElement>(null)
  const [phoneLayout, setPhoneLayout] = useState(false)
  /* False until the matchMedia effect below has decided which layout this is. */
  const [layoutKnown, setLayoutKnown] = useState(false)
  const mobileRailOpen = phoneLayout && railOpen
  /* Where the league list was scrolled to survives the remount a screen change causes. */
  const railScrollRef = useRef<HTMLDivElement>(null)
  const railLayout: RailLayout | null = !layoutKnown ? null : phoneLayout ? 'tray' : railOpen ? 'open' : 'collapsed'
  /* The phone tray opens on its "Needs you" block when there is one (railArrange.ts). */
  useRailScrollMemory(railScrollRef, railLayout, props.selectedLeagueId ?? null, railLayout === 'tray' && (railAttention.size > 0 || railMarks.size > 0))

  // A narrow Home starts with crests. Expanding it here is temporary so resizing
  // the window never replaces the user's wide-screen preference.
  const homeRail = active === 'home' && !props.leagueTheme
  // Only the desktop column is a saved preference. A phone overlay must
  // start closed on navigation and when resizing down from desktop.
  // Reconcile saved desktop geometry before the hydrated shell paints.
  useLayoutEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const desktop = window.matchMedia('(min-width: 721px)')
    const compact = window.matchMedia('(max-width: 900px)')
    const tablet = window.matchMedia('(max-width: 1280px)')
    const update = () => {
      setPhoneLayout(!desktop.matches)
      setLayoutKnown(true)
      if (!desktop.matches) {
        setRailChoice(null)
        return
      }
      let stored: string | null = null
      try {
        stored = window.localStorage.getItem('af-rail-open')
      } catch {
        // Storage may be unavailable; retain the desktop expanded default.
      }
      /*
       * No saved preference: expanded on a wide desktop, collapsed up to 1280px —
       * on a tablet (721–1080) an expanded rail pushes the nav column out entirely,
       * and on a 1081–1280 laptop it leaves the page ~560px —
       * see the tablet block at the end of af-core-shell.css. Not written back to
       * storage, so a tablet default never becomes the reader's desktop choice.
       */
      const expanded = stored === '1' || (stored !== '0' && !tablet.matches)
      setRailChoice(expanded && !(homeRail && compact.matches) ? 'open' : 'closed')
    }
    update()
    const queries = homeRail ? [desktop, compact, tablet] : [desktop]
    queries.forEach(query => query.addEventListener('change', update))
    return () => queries.forEach(query => query.removeEventListener('change', update))
  }, [homeRail])

  const toggleRail = () => {
    setRailChoice((v) => {
      const next = v === 'open' ? 'closed' : 'open'
      try {
        if (!phoneLayout && !(homeRail && window.matchMedia?.('(max-width: 900px)').matches)) {
          window.localStorage.setItem('af-rail-open', next === 'open' ? '1' : '0')
        }
      } catch {
        /* the toggle still works for this session */
      }
      return next
    })
  }
  // "More" is current whenever the screen you are on is not one of the five
  // pinned ones — otherwise the bar shows nothing as active and reads broken.
  const activeInBar = mobileItems.some((i) => i.key === navActive)
  /*
   * ⚠ SAME-NAMED LEAGUES READ AS ONE. Measured 2026-09-28: one account's rail held two
   * "…8-Team NFL Redraft League (manual)" and four "…12-Team NFL Redraft League (manual)" rows,
   * and the header switcher named whichever was selected identically. The app's one rule
   * (lib/core-app/leagueNameCollision.ts) appends the id's last four when a name repeats.
   * Computed ONCE over exactly the rows the rail draws by name — a hub card draws its own
   * members — and the header reads the same label, so the two never disagree.
   */
  /*
   * Pin and move (user call, 2026-10-30), shown at once and saved behind: a moved or pinned league
   * jumps the moment it is chosen, the account's lists are written in the background, and the next
   * server render — which already arranges by them — replaces these overrides.
   */
  const serverOrderKey = leagues.map((l) => l.id).join('|')
  const [orderOverride, setOrderOverride] = useState<string[] | null>(null)
  useEffect(() => setOrderOverride(null), [serverOrderKey])
  const orderedLeagues = useMemo(
    () => (orderOverride ? applyLeagueOrder(leagues, orderOverride) : leagues),
    [leagues, orderOverride],
  )
  const serverFavoriteKey = (props.scope?.favoriteIds ?? []).join('|')
  const [favoriteOverride, setFavoriteOverride] = useState<string[] | null>(null)
  useEffect(() => setFavoriteOverride(null), [serverFavoriteKey])
  const favoriteIds = useMemo(
    () => favoriteOverride ?? (serverFavoriteKey ? serverFavoriteKey.split('|') : []),
    [favoriteOverride, serverFavoriteKey],
  )
  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds])
  const serverHiddenKey = (props.hiddenLeagueIds ?? []).join('.')
  // Leagues hidden from the sheet this visit, gone at once; the next server render carries them.
  const [hiddenAdded, setHiddenAdded] = useState<string[]>([])
  useEffect(() => setHiddenAdded([]), [serverHiddenKey])
  const hiddenLeagueKey = [serverHiddenKey, ...hiddenAdded].filter(Boolean).join('.')
  const railLeagues = useMemo(
    () => withoutHidden(orderedLeagues, hiddenLeagueKey ? hiddenLeagueKey.split('.') : [], props.selectedLeagueId ?? null),
    [orderedLeagues, hiddenLeagueKey, props.selectedLeagueId],
  )
  const reviewLeagues = useMemo(() => {
    if (!props.journeyViewerId) return []
    const scope = props.scope
    const allowed = !props.selectedLeagueId && scope?.value
      ? new Set(applyHomeScope(scope.leagues, parseHomeScope(scope.value), new Set(scope.favoriteIds)).map(l => l.id))
      : null
    return railLeagues.filter(l => !props.archivedLeagueIds?.includes(l.id) && (!allowed || allowed.has(l.id)))
  }, [railLeagues, props.scope, props.selectedLeagueId, props.archivedLeagueIds, props.journeyViewerId])
  const hiddenRailCount = leagues.length - railLeagues.length
  const archivedLeagueKey = (props.archivedLeagueIds ?? []).join('.')
  const searchLeagues = useMemo(
    () => withoutHidden(leagues, archivedLeagueKey ? archivedLeagueKey.split('.') : [], props.selectedLeagueId ?? null),
    [leagues, archivedLeagueKey, props.selectedLeagueId],
  )
  /*
   * Each Exile Island sits directly under its Survivor league, joined by a ↕, instead of being one
   * more league in the list: with two NBA Survivor leagues the rail never said which island was whose.
   */
  const groupedRows = useMemo(() => pairExileUnderSurvivor(groupLeagueHubs(railLeagues)), [railLeagues])
  const { view: leagueView, update: updateView, chooseView } = useLeagueView(props.viewerId)
  const { rail: railFilter, playoffs: railPlayoffs } = leagueView
  // A franchise has no shared commissioner role. Use only the viewer's own league
  // rows, even if the group lists additional members or its first member is managed.
  const managed = useMemo(() => {
    const excluded = new Set([...hiddenAdded, ...(props.hiddenLeagueIds ?? []), ...(props.archivedLeagueIds ?? [])])
    const rows = new Map<string, RailLeague>()
    for (const row of railLeagues) {
      // Conflicting or missing roles on duplicate IDs must not depend on row order.
      if (row.isCommissioner !== true) excluded.add(row.id)
      if (excluded.has(row.id)) rows.delete(row.id)
      else if (!rows.has(row.id)) rows.set(row.id, row)
    }
    return rows
  }, [railLeagues, hiddenAdded, props.hiddenLeagueIds, props.archivedLeagueIds])
  const showManaged = railOpen && railFilter === 'commissioner' && managed.size > 0
  const railRows = useMemo(() => showManaged
    ? pairExileUnderSurvivor(Array.from(managed.values(), row => row.hub ? { ...row, hub: undefined } : row))
    : groupedRows, [showManaged, managed, groupedRows])
  /*
   * One section per sport, each headed by its sport, once the account plays two or more. Within a
   * section the rail keeps the account's own order; only the grouping is new.
   */
  /* Every league with something to fix heads the list in its own "Needs you" block (railArrange.ts). */
  const railNeedsIds = useMemo(() => new Set([...railAttention.keys(), ...railMarks.keys()]), [railAttention, railMarks])
  /*
   * Once a sport's playoffs start the list is in playoff order: the leagues you can win first, best chance on
   * top (railArrange.ts `playoffSections`). "My order" puts the account's own order back.
   */
  const ranks = props.leagueRanks ?? NO_LEAGUE_RANKS
  const rankOrder = leagueView.order === 'mine' ? NO_LEAGUE_RANKS : ranks
  const inPlayoffOrder = rankOrder.started.length > 0
  const canOrderRail = railOpen && ranks.started.length > 0 && railLeagues.length > 1
  const groupedSections = useMemo(() => arrangeRailSections(groupedRows, favoriteSet, railNeedsIds, rankOrder),
    [groupedRows, favoriteSet, railNeedsIds, rankOrder])
  const railSections = useMemo(() => showManaged ? arrangeRailSections(railRows, favoriteSet, railNeedsIds, rankOrder) : groupedSections,
    [showManaged, railRows, favoriteSet, railNeedsIds, rankOrder, groupedSections])
  const railLabels = useMemo(() => distinctLeagueLabels(railRows.filter((l) => !l.hub)), [railRows])
  /*
   * The swipe walks the list the swipe opens (audit, 2026-12-03): "Needs you", favorites, then sport,
   * with hidden leagues left out. It used to walk the raw `leagues` prop, so "3 / 8" counted leagues the
   * user had hidden, a left swipe could land on one, and "next" was not the next row they had just seen.
   * A hub's leagues stay together, in the account's order.
   */
  const swipeLeagues = useMemo(
    () => swipeLeagueOrder(groupedSections, railLeagues)
      .map((x) => ({ id: x.id, name: x.name, imageUrl: x.imageUrl ?? null, mark: x.mark })),
    [groupedSections, railLeagues],
  )

  /* One league's live state and what needs you in it — read by the filter chips and by the row itself. */
  const railRowState = (l: RailLeague) => {
    const saved = props.railMatchups?.[l.id]
    const live = l.syncPaused ? undefined : liveRail.scores[l.id]
    // The live poll overlaid on the server snapshot — shared with the /league rail (RailRowBody.tsx).
    const m = mergeRailMatchup(saved, live)
    const delayed = liveRail.delayed.includes(l.id) || Boolean(live && (railClock ?? Date.now()) - Date.parse(live.updatedAt) > 90_000)
    /* Scores are moving: a live poll row that is not delayed, on a week that has been played. */
    const isLive = Boolean(live && !delayed && m?.scored)
    const attention = railAttention.get(l.id)
    const mark = railMarks.get(l.id) ?? null
    return { m, live, delayed, isLive, attention, mark }
  }

  /*
   * Show filters even on a short list when Commissioner opens individual connected leagues.
   * A chip with nothing in it is not drawn, and a filter that empties (the games
   * end) falls back to All rather than leaving a blank list.
   */
  const railScope = leagueScope(leagueView, favoriteSet)
  const setRailPlayoffs = (playoffs: PlayoffFilter) => updateView({ playoffs })
  const railPositions = new Map<string, PlayoffPosition>()
  const railFacts = new Map<string, RailRowFacts>()
  /* Leagues whose scores are behind — said once above the list rather than on every row. */
  let railDelayedCount = 0
  const collectFacts = (row: RailLeague, into: Map<string, RailRowFacts>) => {
    const st = railRowState(row)
    if (!row.hub && st.delayed && !row.syncPaused) railDelayedCount++
    const position = props.playoffPositions?.[row.id]
    if (position && props.railRecords?.[row.id] && !row.exileOf && !row.syncPaused &&
        !st.m?.guillotine && !st.m?.standing?.elimination) railPositions.set(row.id, position)
    into.set(row.id, { live: st.isLive, commissioner: managed.has(row.id), needs: railNeedsIds.has(row.id) })
  }
  for (const row of groupedRows) if (!row.hub) collectFacts(row, railFacts)
  const liveLeagueIds = new Set([...railFacts].filter(([, f]) => f.live).map(([id]) => id))
  const railCounts = railFilterCounts([...railFacts.values()])
  railCounts.commissioner = managed.size
  // Keep Live and Needs counts based on their usual standalone rows.
  const filterFacts = showManaged ? new Map<string, RailRowFacts>() : railFacts
  if (showManaged) {
    for (const row of managed.values()) {
      const facts = railFacts.get(row.id)
      if (facts) filterFacts.set(row.id, facts)
      else collectFacts(row, filterFacts)
    }
  }
  // All includes connected leagues. Count visible IDs before grouping, not the
  // full hub membership (which can include hidden leagues) or just standalone rows.
  const allLeagueCount = useMemo(() => new Set(railLeagues.map(l => l.id)).size, [railLeagues])
  const showRailFilters = railOpen && (railScope.active || railFilter !== 'all' || railPlayoffs !== 'all' || groupedRows.length >= RAIL_FILTER_MIN_LEAGUES || railPositions.size > 0 ||
    railLeagues.some(row => row.hub && managed.has(row.id)) ||
    railRows.some(row => !row.hub && props.playoffBrackets?.[row.id]))
  const activeRailFilter: RailFilter = showRailFilters && (railFilter === 'needs' || railCounts[railFilter] > 0) ? railFilter : 'all'
  const scopedIds = new Set(railRows.filter(railScope.matches).map(row => row.id))
  const positionCounts = playoffCounts([...filterFacts].filter(([id, facts]) => scopedIds.has(id) &&
    passesRailFilter(activeRailFilter, facts)).map(([id]) => ({
      position: railPositions.get(id), bracket: props.playoffBrackets?.[id],
    })))
  const activePlayoffs = showRailFilters ? railPlayoffs : 'all'
  const noRailMatch = showRailFilters && (activeRailFilter === 'needs' || railScope.active || activePlayoffs !== 'all') &&
    !railRows.some(row => scopedIds.has(row.id) && passesRailFilter(activeRailFilter, filterFacts.get(row.id) ?? null) &&
      matchesPlayoffFilter(activePlayoffs, railPositions.get(row.id), props.playoffBrackets?.[row.id]))

  /*
   * Folded sport sections, remembered on this device — a per-viewer convenience, so browser storage,
   * read after mount (the server cannot know it) and never trusted to exist.
   */
  const [foldedSports, setFoldedSports] = useState<string[]>([])
  useEffect(() => {
    try {
      const raw = JSON.parse(window.localStorage.getItem(RAIL_FOLDED_KEY) ?? '[]')
      if (Array.isArray(raw)) setFoldedSports(raw.filter((k): k is string => typeof k === 'string').slice(0, 20))
    } catch {
      /* private mode or a corrupt value: nothing folded */
    }
  }, [])
  const toggleSportFold = (key: string) => {
    setFoldedSports((prev) => {
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
      try {
        window.localStorage.setItem(RAIL_FOLDED_KEY, JSON.stringify(next))
      } catch {
        /* the fold still applies for this visit */
      }
      return next
    })
  }

  /*
   * Pin and move, from a press-and-hold (touch) or a right-click / context-menu key (desktop). The row
   * stays one link, so the actions live in a sheet beside it rather than as buttons inside it.
   */
  const [railMenuId, setRailMenuId] = useState<string | null>(null)
  const railHold = useRailHold(setRailMenuId)
  // Drag to reorder (a mouse straight away, a finger in reorder mode): the same saved order Move writes.
  const railDrag = useRailDrag((sectionIds, id, toIndex) => {
    const next = reorderWithinSection(orderedLeagues.map((l) => l.id), sectionIds, id, toIndex)
    if (!next) return
    setOrderOverride(next)
    saveLeaguePreference('order', next, () => router.refresh())
  })
  /* The phone list follows the finger in and out (useTrayDrag.ts); not while reordering. */
  const trayDrag = useTrayDrag(railRef, mobileRailOpen, (open) => setRailChoice(open ? 'open' : 'closed'), mobileRailOpen && !railDrag.reorderMode)
  /* The tray is open AND chosen: what the modal containment and the list button's aria-expanded follow. */
  const trayModal = mobileRailOpen && !trayDrag.opening

  /*
   * The phone tray covers the screen, so it is modal: focus and scrolling stay
   * inside it and the rest of the shell goes inert.
   *
   * 🛑 THIS USED TO BE ITS OWN IMPLEMENTATION, AND IT WAS THE ONE THAT BROKE THE
   * OTHERS. It inerted every sibling of `.af-rail` — which is `.af-main` (the
   * player card's mount point) and `CommsDock` (the Comms drawer's). Opening the
   * tray over an already-open card or drawer left that dialog painted, modal and
   * completely dead: inert removes hit testing and focusability from the whole
   * subtree. It also held its own `document.body.style.overflow` value and its
   * own `document` Escape listener, so it fought the other two overlays for both.
   *
   * The shared hook decides inertness from whichever overlay is TOPMOST, by
   * walking that overlay's ancestor chain — so the tray still inerts the shell
   * when the tray is on top, and stops doing so the moment a card opens above it.
   *
   * ⚠ MODAL ONLY ONCE THE LIST IS CHOSEN (league-list audit item 3, 2026-12-04). A right swipe opens the
   * tray at the START of the drag so the real list is under the finger, and most of those drags are let
   * go short and slide back. Keyed on `mobileRailOpen` alone, every one of them inerted the page, locked
   * scrolling and pulled focus to the ✕ and straight back out. `trayDrag.opening` is true until the drag
   * commits, and the hook clears it in the same update as the close, so `trayModal` never flickers on.
   * Opening from a button involves no drag, so it is modal at once, as before.
   *
   * The tray no longer needs `keepInteractiveRefs`: its close control used to
   * be the floating handle, a SIBLING of the tray kept out of the inert sweep.
   * The handle is gone, and the ✕ header row inside the tray is the way out.
   */
  useOverlayContainment({
    active: trayModal,
    containerRef: railRef,
    onClose: () => setRailChoice('closed'),
    initialFocusRef: railToggleRef,
    restoreFallbackRef: railToggleRef,
  })
  const pinLeague = (id: string) => {
    const next = toggleFavorite(favoriteIds, id)
    setFavoriteOverride(next)
    saveLeaguePreference('favorites', next, () => router.refresh())
  }
  const moveLeague = (id: string, direction: -1 | 1) => {
    const section = railSections.find((sec) => sec.rows.some((r) => !r.hub && r.id === id))
    if (!section) return
    const next = moveInOrder(
      orderedLeagues.map((l) => l.id),
      section.rows.filter((r) => !r.hub).map((r) => r.id),
      id,
      direction,
    )
    if (!next) return
    setOrderOverride(next)
    saveLeaguePreference('order', next, () => router.refresh())
  }
  const hideLeague = (id: string) => {
    setHiddenAdded((prev) => (prev.includes(id) ? prev : [...prev, id]))
    hideLeagueForAccount(id, () => router.refresh())
  }
  const railMenuSection = railMenuId ? railSections.find((sec) => sec.rows.some((r) => !r.hub && r.id === railMenuId)) : null
  const railMenuIds = railMenuSection ? railMenuSection.rows.filter((r) => !r.hub).map((r) => r.id) : []
  const railMenuLeague = railMenuId ? railLeagues.find((l) => l.id === railMenuId) ?? null : null
  const selectedLeague = leagues.find((league) => league.id === props.selectedLeagueId)
  const decision = props.journeyViewerId && <DecisionJourney
      key={JSON.stringify([props.journeyViewerId, active, props.selectedLeagueId])}
      viewer={props.journeyViewerId}
      active={active}
      selected={props.selectedLeagueId}
      leagues={reviewLeagues}
      lineup={props.urgencyBadges?.lineupLeagueIds}
      offers={props.urgencyBadges?.offerLeagueIds}
      review={searchParams?.get('review')}
      native={props.nativeLeague}
      source={props.lineupHandoff}
    />
  /*
   * The optional prompts share ONE slot on home (HomePromptSlot). The alerts banner is drawn by the all-leagues home itself.
   * Someone with no league is asked for that league and nothing else.
   * The iOS push registrar is mounted once, in the root layout, so a tap is handled on every page.
   */
  const prompts = active === 'home' && !(props.homeToday && leagues.length === 0) ? (
    <>
      {props.homeToday ? null : <GameDayAlertsBanner />}
      <SmsOptInCard eligible={Boolean(props.smsOptInEligible)} />
      <TeamFollowPrompt eligible={Boolean(props.teamFollowPromptEligible)} initialSport={props.teamFollowPromptSport} />
      <CoreWelcomeTour leagueCount={leagues.length} />
    </>
  ) : null
  const selectedResult = useLeagueProgress(props.selectedLeagueId ?? undefined)
  const selectedBracket = props.selectedLeagueId ? props.playoffBrackets?.[props.selectedLeagueId] : undefined
  /* A chop league's own pill ("Safe", teams left) says more than "Still competing". */
  const selectedInRace = props.selectedLeagueId != null && props.leagueRanks?.byLeague[props.selectedLeagueId]?.fact?.kind === 'alive'
  const selectedLeagueName = selectedLeague ? (railLabels.get(selectedLeague.id) ?? selectedLeague.name) : null
  const chatBar = props.leagueFirst && props.selectedLeagueId ? (
    <LeagueChatBar leagueId={props.selectedLeagueId} leagueName={selectedLeagueName} preview={props.leagueChatPreview ?? null} />
  ) : null

  /*
   * 🛑 "MORE" WAS THE ONE /core OVERLAY THAT NEVER ADOPTED THE SHARED HOOK, AND IT HAND-ROLLED
   * EXACTLY THE TWO THINGS `useOverlayContainment`'s docblock SAYS NO OVERLAY MAY OWN ALONE —
   * its own `document.body.style.overflow` value and its own `document` Escape listener. Both
   * failures that docblock numbers are reachable here in ONE GESTURE, because the league tray is
   * a tap away on the same bar:
   *
   *   1. THE SCROLL LOCK INVERTS. Open More (captures `''`, sets `hidden`), open the tray (the
   *      shared reference-counted lock captures `hidden` as the "real" previous value), close
   *      More first (its cleanup writes back `''`, unlocking the page while the tray is still
   *      open and modal), then close the tray (the last release restores `hidden`). The page is
   *      left LOCKED with no overlay on it at all, and nothing but a reload clears it.
   *   2. ONE ESCAPE CLOSED BOTH, because two independent `document` listeners each fired. The
   *      module-level stack makes only the topmost overlay answer, so Escape peels one layer at
   *      a time, which is what a reader expects.
   *
   * And `role="dialog" aria-modal="true"` below was claiming a background inertness that nothing
   * implemented — worse than not declaring it at all, because assistive tech is told the page
   * behind is inert while a screen-reader user can still walk straight into it. There was no
   * focus containment and no focus restoration either: Tab left the sheet, and closing dropped
   * focus on `<body>`. This is the PRIMARY phone navigation surface — it is how every screen
   * outside the five pinned ones is reached.
   *
   * ⚠ THE SCRIM IS `keepClickableRefs`, NOT `keepInteractiveRefs`, and the hook separates those
   * two questions for exactly this shape. It is a sibling of the sheet, so the inert sweep would
   * otherwise kill its click handler — but it is an invisible full-viewport button, and putting
   * it in the Tab cycle lands focus on nothing a reader can see.
   */
  useOverlayContainment({
    active: mobileMoreOpen,
    containerRef: mobileMoreRef,
    onClose: () => setMobileMoreOpen(false),
    keepClickableRefs: [mobileMoreScrimRef],
    restoreFallbackRef: mobileMoreButtonRef,
  })

  const homeSkin = resolveHomeSkin({
    hidden: skinsHidden,
    personalSkin: props.personalSkin,
    active,
    hasLeagueLook: Boolean(props.leagueLook || props.leagueTheme || props.redraftSport || props.dynastyEra),
  })
  /* The open league's skin: one rule for every page a league opens on (lib/league/personalSkin.ts). */
  const leagueSkin = props.leagueLook
    ? resolveShownSkin({ hidden: skinsHidden, leagueSkin: props.leagueLook.picked, personalSkin: props.personalSkin })
    : null

  return (
    <CoreLeagueSkinFrame look={props.leagueLook} skin={leagueSkin}>
    <div
      className="af-core af-shell"
      data-home-view={!props.leagueTheme && ['home', 'my-leagues', 'portfolio', 'players', 'notifications', 'commissioner'].includes(active) ? active : undefined}
      data-personal-skin={homeSkin ?? undefined}
      data-home-today={props.homeToday ? 'true' : undefined}
      data-journey={props.journeyViewerId ? 'true' : undefined}
      data-format={props.redraftSport ? 'redraft' : undefined}
      data-sport={props.redraftSport ?? undefined}
      data-dynasty-background={props.dynastyEra && !props.redraftSport && !props.leagueTheme ? 'true' : undefined}
      data-league-theme={props.leagueTheme ?? undefined}
      data-league-first={props.leagueFirst ? 'true' : undefined}
      data-nav-pending={navPending ? 'true' : undefined}
      onClickCapture={markNavigation}
      /*
       * ⚠ THE ABSENT ATTRIBUTE IS A MEANINGFUL THIRD VALUE, NOT A FALSY 'false'.
       * Desktop CSS expands on `:not([data-rail-open='false'])`, so absent reads
       * as "expanded" there and as "tray closed" on mobile — exactly the pair of
       * defaults the handoff asks for. Collapsing must therefore emit a LITERAL
       * 'false'; emitting `undefined` for it would re-expand the rail the reader
       * just closed, on every page they open.
       */
      data-rail-open={
        railChoice === 'open' ? 'true' : railChoice === 'closed' ? 'false' : undefined
      }
    >
      {/* The skin's lettering font, only while a personal skin is showing. A <link> is display:none, so it is no grid item. */}
      {homeSkin && LEAGUE_CUSTOM_SKIN_COPY[homeSkin].fontHref ? <link rel="stylesheet" href={LEAGUE_CUSTOM_SKIN_COPY[homeSkin].fontHref ?? undefined} /> : null}
      {/*
        Keyboard users land on the rail, then the nav, then the search box —
        three groups and roughly thirty tabbable controls — before reaching the
        screen they navigated to. This is the standard fix and it costs nothing
        visually: it is off-screen until focused.
      */}
      <a href="#af-content" className="af-skip">
        {msg.skipToContent}
      </a>

      {/*
        ⚠ THERE IS NO FLOATING "LEAGUES" PILL ANY MORE (2026-10-29). The phone opens the league tray
        from More → Leagues (`af-more-leagues`; the bar tab went to Waivers 2026-11-07), or the league name in the league-first
        top bar; the tray closes from its own ✕ header row (`.af-rail-toggle`). The pill was the
        tray's only labelled entry for a long time, and users read it as an action button.
      */}
      {/* ── League rail ─────────────────────────────────────────────── */}
      <nav
        ref={railRef}
        className="af-rail"
        id="af-rail"
        data-has-hidden={hiddenRailCount > 0 ? 'true' : undefined}
        aria-label={copy('Leagues')}
        onClick={(event) => {
          if (mobileRailOpen && (event.target as HTMLElement).closest('a[href]')) {
            setRailChoice('closed')
          }
        }}
      >
        {/*
          The crest, above the leagues, drawn rather than loaded — see
          AfCrest's header for why /af-crest.png cannot sit on a dark rail.
        */}
        <Link href="/core" className="af-rail-logo" aria-label={msg.homeAria}>
          <AfCrest size={34} />
        </Link>

        <div className="af-rail-divider" />

        {/*
          Expand / collapse. A button rather than a link because it changes how
          this page looks, not which page you are on — and it is labelled by
          state so a screen reader announces what pressing it will do.
        */}
        <button
          ref={railToggleRef}
          type="button"
          className="af-rail-toggle"
          aria-expanded={railOpen}
          aria-controls="af-rail-scroll"
          onClick={toggleRail}
          /*
           * On a phone this row IS the tray's header and its way out, so it says "close" and draws a ✕
           * (moved to the right edge by af-core-shell.css) rather than the desktop's « collapse arrow.
           * It is the tray's only close control on a phone (with Escape and the scrim-free full-screen
           * tray, there is nothing else to tap), so it is also where focus starts when the tray opens.
           */
          aria-label={mobileRailOpen ? msg.closeLeagues : undefined}
          title={
            mobileRailOpen
              ? msg.closeLeagues
              : railOpen
                ? msg.collapseRail
                : msg.expandRail
          }
        >
          <span className="af-rail-toggle-icon" aria-hidden>
            {mobileRailOpen ? '✕' : railOpen ? '«' : '»'}
          </span>
          <span className="af-rail-toggle-text">
            {leagues.length}{' '}
            {msg.leagueNoun(leagues.length)}
            {railWeekLabel ? ` · ${railMsg.weekLabel(railWeekLabel)}` : ''}
            {props.liveGameCount && props.liveGameCount > 0 ? (
              <span className="af-rail-live-state">
                {badgeText('LIVE', language)}
                {railFreshLabel ? ` · ${railFreshLabel}` : ''}
              </span>
            ) : null}
          </span>
        </button>

        {/*
          The rail draws fewer rows than the count when some are hidden; say so — and make it
          tappable. It used to be " · 2 hidden" inside the toggle above, where tapping it only
          closed the tray. A link cannot live inside a button, so it is a sibling: on a phone it
          takes the line under the header, in the expanded desktop rail it sits under the toggle,
          and in the 42px collapsed rail it is not drawn (the list's last row carries the count).
        */}
        {hiddenRailCount > 0 ? (
          <Link
            href="/settings?tab=preferences&returnTo=%2Fcore#your-leagues"
            className="af-rail-hidden-count"
            data-testid="rail-hidden-count-link"
            aria-label={msg.hiddenLeaguesAria(hiddenRailCount)}
          >
            {msg.hiddenLeaguesShow(hiddenRailCount)}
          </Link>
        ) : null}

        {/*
          ⚠ EVERY LEAGUE, NOT THE FIRST EIGHT.
          This was capped at 8 with a "+N more → Portfolio" tile, and the cap was
          there for a real reason: an account with 604 leagues rendered 604 tiles
          down a fixed-width column and pushed the add button and the profile link
          somewhere nobody would ever scroll to. The cap treated the symptom.
          The cause was that the rail grew the PAGE instead of scrolling itself.

          It now scrolls internally against a viewport-height rail, and the
          controls that used to get pushed away live in `.af-rail-foot`, which is
          outside this scroller and therefore always reachable. That removes the
          reason for the cap rather than merely raising it — 604 leagues is a long
          scroll, but nothing is out of reach and no count is hidden behind a
          second screen.
        */}
        {/* Create and import lead the rail (owner, 2026-11-28: "ppl may not be able to find it at the bottom"). */}
        <div className="af-rail-adds" data-testid="af-rail-adds">
        <Link href="/create-league" className="af-rail-tile af-rail-add" aria-label={copy('Create a league')}>
          <span className="af-rail-foot-icon" aria-hidden>+</span>
          <span className="af-rail-foot-copy"><strong>{copy('Create a league')}</strong><small>{copy('Build a custom league')}</small></span>
        </Link>
        <Link href="/import" className="af-rail-tile af-rail-add" aria-label={copy('Import a league')}>
          <span className="af-rail-foot-icon" aria-hidden>↓</span>
          <span className="af-rail-foot-copy"><strong>{copy('Import a league')}</strong><small>{copy('Connect a platform')}</small></span>
        </Link>
        </div>
        <div className="af-rail-scroll" id="af-rail-scroll" ref={railScrollRef} data-reorder={railDrag.reorderMode ? 'true' : undefined}>
          {railDrag.reorderMode && railOpen ? (
            <div className="af-rail-reorder-bar" role="status">
              <span>{railMsg.reorderHint}</span>
              <button type="button" className="af-rail-reorder-done" onClick={() => railDrag.setReorderMode(false)}>
                {railMsg.menuDone}
              </button>
            </div>
          ) : null}
          {/*
            The filter chips are the list's first child, held at its top while it scrolls. Inside the
            scroller rather than beside it: the phone tray is a grid with fixed rows (header, list, foot),
            and a new sibling would be placed after the foot.
          */}
          {railOpen && props.viewerId && railCounts.all > 0 && <SavedLeagueViews key={props.viewerId} view={leagueView} update={updateView}
            commissioner={railCounts.commissioner} needs={railCounts.needs}
            contenders={[...railFacts.keys()].filter(id => matchesPlayoffFilter('active', null, props.playoffBrackets?.[id])).length} />}
          {canOrderRail && !showRailFilters ? (
            <div className="af-rail-order"><LeagueOrderSelect order={leagueView.order} update={updateView} /></div>
          ) : null}
          {showRailFilters ? (
            <div className="af-rail-filters" role="group" aria-label={railMsg.filterGroupAria}>
              {RAIL_FILTERS.filter((f) => f === 'all' || railCounts[f] > 0).map((f) => (
                <button
                  key={f}
                  type="button"
                  className="af-rail-filter"
                  aria-pressed={activeRailFilter === f && (f !== 'all' || (!railScope.active && activePlayoffs === 'all'))}
                  data-filter={f}
                  onClick={() => {
                    updateView(f === 'all' ? clearLeagueFilters : { rail: f, chip: null })
                  }}
                >
                  {railMsg.filterLabel(f)}
                  <span className="af-rail-filter-count af-num">{f === 'all' ? allLeagueCount : railCounts[f]}</span>
                </button>
              ))}
              {groupedRows.length > 10 && <LeagueViewToggle full={leagueView.full} chooseView={chooseView} />}
              <LeagueScopeChips view={leagueView} favorites={favoriteSet} update={updateView} />
              <PlayoffFilterSelect value={activePlayoffs} counts={positionCounts} onChange={setRailPlayoffs} />
              {canOrderRail ? <LeagueOrderSelect order={leagueView.order} update={updateView} /> : null}
            </div>
          ) : null}
          {noRailMatch && (
            <p role="status" className="af-rail-delayed-note">{activePlayoffs === 'all' ? railMsg.noScopeMatch : railMsg.noPlayoffMatch}</p>
          )}
          {railOpen && railDelayedCount > 0 ? (
            <p className="af-rail-delayed af-rail-delayed-note" role="status" data-testid="rail-delayed-note">
              {railMsg.delayedNote(railDelayedCount)}
            </p>
          ) : null}
          {railLayout === 'tray' && !inPlayoffOrder && needsPending && railLeagues.length > 0 && !railSections.some((sec) => sec.key === NEEDS_SECTION) ? (
            <p className="af-rail-sport af-rail-needs-pending" role="status" data-testid="rail-needs-pending">
              <span className="af-rail-sport-icon af-rail-needs-icon" aria-hidden />
              <span className="af-rail-sport-label">{railMsg.needsChecking}</span>
            </p>
          ) : null}
          {railOpen && needsUnknown && railLeagues.length > 0 ? (
            <p className="af-rail-delayed af-rail-delayed-note" role="status" data-testid="rail-needs-unknown">
              {railMsg.needsUnknown}
            </p>
          ) : null}
          {railSections.map((section) => {
            const sectionKey = section.key ?? 'other'
            const needsBlock = section.key === NEEDS_SECTION
            /* A filter shows every match, folded or not; folding is for browsing the whole list. */
            const folded = !needsBlock && !(railOpen && railScope.active) && activeRailFilter === 'all' && activePlayoffs === 'all' && foldedSports.includes(sectionKey)
            const rows = section.rows.filter((r) =>
              (!railOpen || scopedIds.has(r.id)) && passesRailFilter(activeRailFilter, r.hub ? null : filterFacts.get(r.id) ?? null) &&
              matchesPlayoffFilter(activePlayoffs, railPositions.get(r.id), props.playoffBrackets?.[r.id]))
            if (rows.length === 0) return null
            // Islands joined to their Survivor league in THIS section: favorites or a filter can part a pair.
            const sectionExile = pairedExileIds(rows)
            return [
            sectionIsHeaded(section.key, Math.max(groupedSections.length, railSections.length)) ? (
              <RailSectionHeading key={`sport-${sectionKey}`} section={section.key} count={rows.length} folded={folded}
                open={railOpen} onToggle={() => toggleSportFold(sectionKey)} />
            ) : null,
            ...(folded ? [] : rows).map((l) => {
            if (l.hub) return <ConnectedLeagueRailGroup key={l.hub.id} hub={l.hub} selectedLeagueId={props.selectedLeagueId} expanded={railOpen} matchupOf={(id) => (pausedIds.includes(id) ? null : props.railMatchups?.[id])} onNavigate={(href, event) => { saveRailScroll(railScrollRef.current, railLayout); if (railOpen && typeof window !== 'undefined' && window.innerWidth <= 720 && !event.metaKey && !event.ctrlKey) { event.preventDefault(); setRailChoice('closed'); router.push(href) } }} />
            const { m, live, delayed, isLive, attention, mark } = railRowState(l)
            const unread = unreadBadgeText(props.railUnread?.[l.id])
            /* A field race's line is its place among the survivors; a W-L record says nothing there. */
            const record = m?.guillotine || m?.standing?.elimination ? null : props.railRecords?.[l.id] ?? null
            const railName = railLabels.get(l.id) ?? l.name
            // Keyed on the league's own name, not the rail's disambiguated label: that is Career's identity.
            const careerRaw = railCareer?.[railLeagueKey(l.name)] ?? null
            const careerLine = careerRaw ? careerLineText(careerRaw, language) : null
            /*
             * TWO DESTINATIONS, ONE LINK (user call, 2026-10-30): a tap on the head-to-head opens
             * the league's Matchup screen, a tap anywhere else opens the league. Before this the
             * whole row went to the matchup in league-first mode, which left no way to reach the
             * league itself from the list. The row stays a single link — see `railTapTarget`.
             * A native league's matchup lives inside its own workspace, so it keeps one destination.
             */
            // Switching league keeps the screen (lib/league/leagueSwitchHref.ts): Trades opens the other league's Trades.
            const leagueHref = leagueListHref(l.id, ranks) ?? leagueSwitchHref(l, { coreScreen: navActive })
            const matchupHref = !isNativePlatform(l.platform) && m && !m.unpaired && !m.guillotine
              ? `/core/matchup?league=${encodeURIComponent(l.id)}`
              : null
            // leagueDot.ts's colour (red / cyan / amber) when /leagues has one; a lineup to fix is always red.
            // The collapsed strip's word comes from the same call, so the word and the dot cannot disagree.
            const tileFlag = railTileFlag({ attention, mark })
            const alertTone = tileFlag?.tone ?? (l.hasAlert ? (l.alertTone ?? 'warn') : null)
            const isExile = sectionExile.has(l.id)
            const rank = ranks.byLeague[l.id]
            const fact = isExile ? null : rank?.fact ?? null
            const tile = (
              <Link
                key={l.id}
                href={leagueHref}
                /*
                 * ⚠ OFF ON A LONG RAIL, LEFT ALONE ON A SHORT ONE — the asymmetry is the
                 * point. Next's automatic prefetch stops at the nearest `loading.tsx` (now
                 * app/core/loading.tsx, above the screens), so it never warms the league data. On
                 * a sixty-tile rail that is sixty requests that cannot help; on a short one it
                 * is cheap, bounded, and the only warming a touch device gets at all.
                 * See `railPrefetch.ts`.
                 */
                prefetch={railAutoPrefetch ? undefined : false}
                /* RESTING on a league is intent; passing over it is not. FULL prefetch, via the gate. */
                onMouseEnter={() => startRailDwell(l.id)}
                onMouseLeave={cancelRailDwell}
                onFocus={() => startRailDwell(l.id)}
                onBlur={cancelRailDwell}
                className="af-rail-tile af-platform"
                data-core-nav=""
                data-platform={l.platform}
                /*
                 * ⚠ THE RAIL NEVER SAID WHICH LEAGUE YOU ARE IN. The 2026-09-07
                 * handoff accent-fills the current row, and on a sixty-row rail of
                 * near-identical crests it is the only thing answering "where am
                 * I". `selectedLeagueId` was already threaded through for the
                 * `?league=` links below, so nothing new is fetched.
                 *
                 * `aria-current="true"`, not `"page"`: this row is not the page,
                 * it is the league the page is SCOPED to, and the nav below
                 * already uses `aria-current="page"` for the page itself.
                 */
                data-active={l.id === props.selectedLeagueId}
                data-compact-league={groupedRows.length > 10 && !leagueView.full && l.id !== props.selectedLeagueId &&
                  !tileFlag && !filterFacts.get(l.id)?.live && !favoriteSet.has(l.id) && rank?.group !== 'hunt' &&
                  !matchesPlayoffFilter('active', null, props.playoffBrackets?.[l.id]) || undefined}
                data-exile={isExile ? 'true' : undefined}
                data-score-changed={railSwings[l.id] != null ? 'true' : undefined}
                aria-current={l.id === props.selectedLeagueId ? 'true' : undefined}
                /* The status in words too: on the collapsed rail the dot's colour was the only cue. */
                title={`${msg.railRowTitle(railName, l.platform, careerLine)}${attention?.length ? ` — ${railMsg.attentionTitle(attention)}` : mark ? ` — ${railMsg.needsHeading}` : ''}`}
                aria-label={`${msg.railRowAria(railName, l.platform, careerLine)}${fact ? `, ${leagueFactText(fact, railMsg)}` : ''}${attention ? railMsg.attentionAria(attention) : ''}${unread ? railMsg.unreadAria(unread) : ''}`}
                data-favorite={favoriteSet.has(l.id) ? 'true' : undefined}
                data-flag={tileFlag ? tileFlag.kind : undefined}
                /*
                 * Press and hold (touch) or right-click / the context-menu key (desktop) opens Pin and
                 * Move for this league. A hold that fired swallows the click that follows it, so lifting
                 * the finger does not also open the league.
                 */
                {...(railDrag.reorderMode ? {} : railHold.handlers(l.id))}
                /* Drag to reorder within this section; see useRailDrag. */
                {...(inPlayoffOrder ? {} : railDrag.rowProps(l.id, sectionKey))}
                /*
                  ⚠ CLOSES THE TRAY ON SELECTION, ON MOBILE ONLY. The handoff asks
                  for it, and it matters: the tray is full-screen, so navigating
                  without closing leaves the user on the new page looking at the
                  list they just used. On desktop the rail is chrome and must not
                  collapse under the click — `railOpen` there is a layout
                  preference the user set, not a transient overlay.
                */
                onClick={(event) => {
                  if (railDrag.swallowClick(event)) return
                  if (railHold.swallowClick(event)) return
                  // Before anything navigates: the next screen may rebuild this rail from the top.
                  saveRailScroll(railScrollRef.current, railLayout)
                  const target = railTapTarget(event) ?? leagueHref
                  if (railOpen && typeof window !== 'undefined' && window.innerWidth <= 720) {
                    /* On iOS, closing the full-screen tray can remove the tapped
                       anchor before Next's delegated navigation finishes. Own
                       the transition in that layout so one tap always both
                       closes the tray and opens the selected league. */
                    event.preventDefault()
                    setRailChoice('closed')
                    router.push(target)
                  } else if (target !== leagueHref) {
                    event.preventDefault()
                    router.push(target)
                  }
                }}
              >
                {railDrag.reorderMode ? <span className="af-rail-drag-handle" aria-hidden>⠿</span> : null}
                <RailCrest src={l.imageUrl} letter={l.mark} dynasty={l.dynasty} alertTone={alertTone} flagged={Boolean(attention?.length)} unread={unread} />
                {tileFlag ? (
                  /*
                   * The status in a word on the COLLAPSED strip, where the dot's colour was the only cue and the
                   * tooltip cannot be opened by a finger. Hidden by CSS wherever the row is open (its pill says
                   * it). aria-hidden: the link's accessible name already carries it (attentionAria).
                   */
                  <span className="af-rail-tile-flag" data-tone={tileFlag.tone} aria-hidden>
                    {railMsg.flagShort(tileFlag.kind)}
                  </span>
                ) : null}

                {/*
                  The expanded half. Rendered always and hidden by CSS in the
                  collapsed state rather than conditionally mounted: toggling the
                  rail then costs no re-render of sixty rows, and the row keeps
                  one accessible name either way.
                */}
                <RailRowBody
                  leagueId={l.id}
                  name={isExile ? copy('Exile Island') : railName}
                  platform={String(l.platform)}
                  m={m}
                  exileStatus={l.exileStatus ?? null}
                  live={live}
                  isCommissioner={l.isCommissioner}
                  syncPaused={l.syncPaused}
                  delayed={delayed}
                  delayedShownAbove
                  loading={!props.railMatchups && !l.syncPaused}
                  showScoreStatus={railOpen}
                  swing={railSwings[l.id]}
                  careerLine={careerLine}
                  isLive={isLive}
                  pWin={railOdds[l.id] ?? null}
                  attention={attention}
                  matchupHref={matchupHref}
                  record={record}
                  playoffBracket={props.playoffBrackets?.[l.id]}
                  playoffPosition={railPositions.get(l.id)}
                  fact={fact}
                />
              </Link>
            )
            if (!isExile) return tile
            const survivorName = (l.exileOf && railLabels.get(l.exileOf)) || null
            return [
              <div
                key={`exile-link-${l.id}`}
                className="af-rail-exile-link"
                data-testid="rail-exile-link"
                title={survivorName ? `${copy('Exile Island for')} ${survivorName}` : copy('Exile Island')}
                aria-hidden
              >
                ↕
              </div>,
              tile,
            ]
          }),
          ]
          })}
          {railOpen && railRows.length > 1 && !railDrag.reorderMode ? <p className="af-rail-hint">{inPlayoffOrder ? railMsg.holdHintRanked : railMsg.holdHint}</p> : null}
          {/*
            ⚠ THE WAY BACK TO A HIDDEN LEAGUE. The header counts hidden leagues, but that count sits
            inside the expand/collapse button and cannot be a link of its own. Without this row an
            account that hid every league opened the tray to "2 leagues · 2 hidden" and nothing else —
            no rows and no pointer to Settings, where unhiding lives. Reported by a user 2026-10-29.
          */}
          {hiddenRailCount > 0 ? (
            <Link
              href="/settings?tab=preferences&returnTo=%2Fcore#your-leagues"
              className="af-rail-tile af-rail-add af-rail-hidden-link"
              data-all-hidden={railLeagues.length === 0 ? 'true' : undefined}
              data-testid="rail-hidden-leagues-link"
              title={msg.showHideLeaguesTitle}
            >
              {/* The count, so the collapsed 42px rail still says how many are tucked away. */}
              <span className="af-rail-foot-icon af-num" aria-hidden>
                {hiddenRailCount}
              </span>
              <span className="af-rail-foot-copy">
                <strong>
                  {msg.showHiddenLeagues(hiddenRailCount)}
                </strong>
                <small>{msg.manageInSettings}</small>
              </span>
            </Link>
          ) : null}
        </div>

        {/*
          ⚠ THE STICKY FOOT. Add-a-league and the profile link sit OUTSIDE the
          scroller, so they hold their place no matter how many leagues are above
          them. This is the half that makes removing the cap safe.
        */}
        <div className="af-rail-foot">

        <Link
          href="/settings"
          className="af-rail-tile af-rail-profile"
          title={msg.profileTitle}
        >
          {/*
           * ⚠ THIS WAS A HARDCODED 'G' — every account saw the same letter
           * regardless of who was signed in. Now: the account's own image when
           * one is stored, the display-name initial when not, and a neutral
           * mark when the account has neither. Array.from, not slice: a name
           * starting with an emoji sliced mid-surrogate serialises differently
           * on server and client and takes hydration down (same trap the 3A
           * initials fix documents).
           */}
          <RailMark
            src={props.profile?.imageUrl}
            letter={(Array.from(props.profile?.name?.trim() || '•')[0] ?? '•').toUpperCase()}
          />
          <span className="af-rail-foot-copy">
            <strong>{props.profile?.name?.trim() || msg.yourAccount}</strong>
            <small>{msg.profileAndSettings}</small>
          </span>
        </Link>
        </div>
      </nav>

      {/*
        Pin, Move and Hide for one league — opened by a press-and-hold or a right-click on its row. A sibling
        of the rail, not inside it, so the rail's own tray rules (close on any link) never touch it.
      */}
      {railMenuLeague ? (
        <RailLeagueMenu
          name={railLabels.get(railMenuLeague.id) ?? railMenuLeague.name}
          pinned={favoriteSet.has(railMenuLeague.id)}
          canMoveUp={railMenuIds.indexOf(railMenuLeague.id) > 0}
          canMoveDown={railMenuIds.indexOf(railMenuLeague.id) < railMenuIds.length - 1}
          onPin={() => pinLeague(railMenuLeague.id)}
          onMove={(direction) => moveLeague(railMenuLeague.id, direction)}
          onHide={() => hideLeague(railMenuLeague.id)}
          movable={!inPlayoffOrder}
          onReorder={() => {
            // Dragging a league into place is asking for your own order.
            if (inPlayoffOrder) updateView({ order: 'mine' })
            railDrag.setReorderMode(true)
          }}
          onClose={() => setRailMenuId(null)}
        />
      ) : null}

      {/* ── Primary nav ─────────────────────────────────────────────── */}
      <aside className="af-nav" id="af-nav" aria-label={msg.sectionsAria}>
        {/*
          The section list scrolls; the CTA and support button below it do not.
          Same split as the rail, for the same reason — with a long nav the two
          things a stuck user most needs ("connect a platform", "contact
          support") were the two furthest from the fold.
        */}
        <div className="af-nav-scroll">
        {props.journeyViewerId ? <JourneyPrimary {...journeyNav} leagueName={selectedLeagueName} /> : <>
        {leagueTabs ? (
          <div className="af-nav-group" data-league-tabs="">
            {selectedLeagueName ? (
              <div className="af-nav-league" title={selectedLeagueName}>
                <span className="af-nav-league-dot" aria-hidden />
                <span className="af-nav-league-name">{selectedLeagueName}</span>
              </div>
            ) : null}
            <ul className="af-nav-items" aria-label={copy('League')}>
              {leagueTabs.map((tab) => {
                const first = tab.children[0]!
                const on = tab === activeLeagueTab
                // A tab carries a screen's badge (the waivers count, a live game), so folding hides no alert.
                const badge = tab.children.find((child) => child.badge)?.badge
                return (
                  <li key={tab.id}>
                    <Link href={first.href} className="af-nav-item" data-core-nav="" prefetch={false} data-active={on} aria-current={on ? 'page' : undefined} data-league-tab={tab.id}>
                      <span className="af-nav-glyph" aria-hidden>
                        <CoreNavIcon navKey={first.key} size={16} />
                      </span>
                      <span className="af-nav-label">{copy(tab.label)}</span>
                      {badge ? (
                        <span className="af-nav-badge" data-tone={badge.tone}>
                          {badgeText(badge.text, language)}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </div>
        ) : null}
        {(leagueTabs ? navRailSections.filter((s) => !LEAGUE_SCOPED_SECTIONS.has(s.id)) : navRailSections).map((section) => (
          <div className="af-nav-group" key={section.id}>
            {section.heading ? (
              <div className="af-nav-heading af-label" aria-hidden>
                {copy(section.heading)}
              </div>
            ) : null}
            {/*
              One <ul> per section so the headings are structure a screen reader
              can use, not decoration between anonymous links. The heading is
              aria-hidden because it is repeated as the list's accessible name —
              announcing it twice is worse than not styling it at all.
            */}
            {section.id === LEAGUE_CHIP_SECTION && selectedLeagueName ? (
              /*
                Which league "This league" means (2026-11-02 nav redesign). The heading said "This
                league" and never named one, so the six tabs under it read as generic until you
                looked across at the rail's highlighted tile. Text, not a control: the rail and the
                scope switcher are where the league changes.
              */
              <div className="af-nav-league" title={selectedLeagueName}>
                <span className="af-nav-league-dot" aria-hidden />
                <span className="af-nav-league-name">{selectedLeagueName}</span>
              </div>
            ) : null}
            {(() => {
              const renderItem = (item: NavItem) => (
                <li key={item.key}>
                  <Link
                    href={item.href}
                    className="af-nav-item"
                    data-core-nav=""
                    prefetch={false}
                    data-active={item.key === navActive}
                    aria-current={item.key === navActive ? 'page' : undefined}
                  >
                    <span className="af-nav-glyph" aria-hidden>
                      <CoreNavIcon navKey={item.key} size={16} />
                    </span>
                    <span className="af-nav-label">{copy(item.label)}</span>
                    {item.badge ? (
                      <span className="af-nav-badge" data-tone={item.badge.tone}>
                        {badgeText(item.badge.text, language)}
                      </span>
                    ) : null}
                  </Link>
                </li>
              )
              /*
                ⚠ "MORE" FOLDS THE RARELY-VISITED MANAGE ENTRIES (2026-11-02 nav redesign). Twenty-plus
                entries ran the rail past the fold; Plans, Tools and Admin are monthly visits, not weekly.
                Folding hides nothing: a <details> keeps them one click away and in the document, and it
                opens itself when one of them is the current page, so the active entry is never hidden.
              */
              const folded = section.id === 'manage' ? section.items.filter((i) => NAV_MORE_KEYS.has(i.key)) : []
              const shown = folded.length > 1 ? section.items.filter((i) => !NAV_MORE_KEYS.has(i.key)) : section.items
              return (
                <ul className="af-nav-items" aria-label={section.heading ? copy(section.heading) : copy('Primary')}>
                  {shown.map(renderItem)}
                  {folded.length > 1 ? (
                    <li>
                      <details className="af-nav-more" open={folded.some((i) => i.key === navActive) || undefined}>
                        <summary className="af-nav-item">
                          <span className="af-nav-glyph" aria-hidden>
                            <CoreNavIcon navKey="more" size={16} />
                          </span>
                          <span className="af-nav-label">{copy('More')}</span>
                          <span className="af-nav-more-caret" aria-hidden>▸</span>
                        </summary>
                        <ul className="af-nav-items">{folded.map(renderItem)}</ul>
                      </details>
                    </li>
                  ) : null}
                </ul>
              )
            })()}
          </div>
        ))}

        {/*
          Inside a league, ONE way out to everything account-wide (2026-11-15) instead of the "All
          leagues" and "Manage" groups: Your week, My Leagues, Rankings, Your career, Brackets and Find
          a League are on the all-leagues view this opens. It clears the remembered home filter, like
          the scope switcher's own "All leagues".
        */}
        {props.selectedLeagueId ? (
          <div className="af-nav-group af-nav-group-exit">
            <ul className="af-nav-items" aria-label={copy('All leagues')}>
              <li>
                <ScopeResetLink className="af-nav-item af-nav-all-leagues">
                  <span className="af-nav-glyph" aria-hidden>
                    <CoreNavIcon navKey="portfolio" size={16} />
                  </span>
                  <span className="af-nav-label">{copy('All leagues')}</span>
                  <span className="af-nav-all-arrow" aria-hidden>→</span>
                </ScopeResetLink>
              </li>
            </ul>
          </div>
        ) : null}

        </>}
        </div>

        {/*
          ⚠ THE STICKY FOOT — outside the scroller above, so it is reachable
          without scrolling to the end of the nav.

          The import CTA states read-only and the time cost up front. Both are
          load-bearing: the first is the product's central promise, the second is
          what stops "connect a platform" reading as a commitment.
        */}
        <div className="af-nav-foot">
        <div className="af-import-cta">
          <div className="af-import-title">{copy('Import a league')}</div>
          <p className="af-import-body">
            {platformsPhraseText(availableImportPlatformsPhrase(), language)}.{' '}
            {msg.importReadOnly}
          </p>
          <Link href="/import" className="af-btn af-import-btn">
            {copy('Connect a platform')}
          </Link>
        </div>

        {/*
          25b's entry point. A button rather than a link to /support because the
          modal keeps the user where they are and attaches the page they were on
          — which is the diagnostic that makes a report actionable. /support is
          still there for anyone who arrives at it directly.
        */}
        <button
          type="button"
          className="af-nav-support"
          onClick={() => window.dispatchEvent(new CustomEvent(SUPPORT_OPEN_EVENT))}
        >
          {copy('Contact support')}
        </button>
        </div>
      </aside>

      {/* ── Main column ─────────────────────────────────────────────── */}
      <div className="af-main">
        <header className="af-topbar" data-lf-search-open={lfSearchOpen ? 'true' : undefined}>
          {/*
            ⚠ THE CREST, PHONE ONLY — `display: none` above 720px.

            Reported from a real phone as "the AF crest is not shown anywhere".
            It was drawn in exactly two places, and below 720px neither is on
            screen: `.af-rail-logo` lives inside the rail, which becomes a
            full-screen tray you have to OPEN to see, and `.af-rail-handle` (since removed)
            carries a 20px mark that reads as part of a "LEAGUES" pill rather
            than as the product's mark. So a phone user never saw the brand on
            any screen without opening a tray first.

            It heads the topbar rather than the nav strip because the strip is a
            horizontal scroller — a logo inside one scrolls away, which is the
            opposite of what a wordmark is for.
          */}
          <Link href="/core" className="af-topbar-crest" aria-label={msg.homeAria}>
            <AfCrest size={26} />
          </Link>
          {/*
            League-first: the league name IS the switcher (phone only, af-core-shell.css). It replaces
            the floating "Leagues" pill, and it is one large target rather than an edge swipe — on a
            website a swipe from the left edge is the browser's own Back gesture.
          */}
          {props.leagueFirst ? (
            <button
              type="button"
              className="af-lf-switch"
              aria-expanded={railOpen}
              aria-controls="af-rail"
              onClick={toggleRail}
            >
              <span className="af-lf-switch-name">{selectedLeagueName ?? msg.yourLeagues}</span>
              <span aria-hidden>▾</span>
            </button>
          ) : null}
          {/*
            The scope, stated on every screen and changeable from it — ahead of the search, because
            it qualifies everything below it. See ScopeSwitcher's header.
          */}
          {props.scope && !(props.homeToday && leagues.length === 0) ? (
            <ScopeSwitcher
              viewerId={props.viewerId}
              ranks={ranks}
              leagues={props.scope.leagues.map((league) => {
                const row = leagues.find((r) => r.id === league.id)
                /* The rail row's own rule: a field race's line is its place among the survivors, so no W-L there. */
                const m = row ? railRowState(row).m : null
                const record = m?.guillotine || m?.standing?.elimination ? null : props.railRecords?.[league.id] ?? null
                /*
                  …and in its place, where you stand among the survivors — the rail row's own line, so a
                  Guillotine league on the phone list says something instead of nothing.
                */
                const g = m?.guillotine
                const field: ScopeSwitcherField | null = g
                  ? g.state === 'eliminated'
                    ? { state: 'chopped', week: g.choppedWeek ?? null }
                    : g.state === 'preseason' ? null : { state: 'alive', rank: g.rank, outOf: g.aliveCount }
                  : m?.standing?.elimination
                    ? { state: 'alive', rank: m.standing.rank, outOf: m.standing.outOf }
                    : null
                return {
                  ...league, live: liveLeagueIds.has(league.id), needs: railNeedsIds.has(league.id), imageUrl: row?.imageUrl, exileOf: row?.exileOf, record, field,
                  position: railPositions.get(league.id), bracket: props.playoffBrackets?.[league.id],
                  projection: m && !m.guillotine && !m.unpaired ? [shownProjection(m.yourProjection)?.points ?? null, shownProjection(m.opponentProjection)?.points ?? null]
                    : m ? [shownProjection(m.yourProjection)?.points ?? null, null] : null,
                }
              })}
              scopeValue={props.scope.value}
              label={props.scope.label}
              selectedLeagueId={props.selectedLeagueId ?? null}
              favoriteIds={props.scope.favoriteIds}
              leagueScreen={isLeagueScreen(active)}
              hiddenIds={props.scope.hiddenIds}
              archivedIds={props.archivedLeagueIds}
            />
          ) : null}
          {/*
            The search icon. Phone only in both modes (hidden above 720px by af-core-shell.css): the
            phone header folds the full-width search behind it so the topbar stays one row.
          */}
          {active === 'players' ? null : (
          <button
            type="button"
            className="af-lf-search-btn"
            aria-label={lfSearchOpen ? msg.closeSearch : msg.searchPlayersAndLeagues}
            aria-expanded={lfSearchOpen}
            onClick={(event) => {
              const opening = !lfSearchOpen
              setLfSearchOpen(opening)
              // Put the cursor in the field it just revealed, so one tap is enough to start typing.
              if (opening) {
                const header = event.currentTarget.closest('.af-topbar')
                requestAnimationFrame(() => header?.querySelector<HTMLInputElement>('.af-search-input')?.focus())
              }
            }}
          >
            <span aria-hidden>{lfSearchOpen ? '×' : '⌕'}</span>
          </button>
          )}
          {/*
            League-first: the inbox — trade offers, waiver results, mentions, lineup alerts — one tap
            from every screen. The phone header hides `.af-topbar-right` and the nav, so without this
            the notifications centre was two taps deep in Me. Account-wide on purpose: an inbox that
            silently filters to the open league hides the trade offer from the other one.
          */}
          {props.leagueFirst ? (
            <Link
              href="/core/notifications"
              className="af-lf-inbox-btn"
              aria-label={
                props.notificationCount && props.notificationCount > 0
                  ? `Inbox, ${navCountText(props.notificationCount)} unread`
                  : 'Inbox'
              }
              data-active={active === 'notifications'}
            >
              <span aria-hidden>✉</span>
              {props.notificationCount && props.notificationCount > 0 ? (
                <span className="af-lf-inbox-badge af-num" aria-hidden>
                  {props.notificationCount > 99 ? '99+' : props.notificationCount}
                </span>
              ) : null}
            </Link>
          ) : null}
          {/*
            Not on the Player Finder (2026-11-13 guide): that page IS a player search, and two search
            boxes one above the other read as two different things to fill in.
          */}
          {active === 'players' ? <span className="af-search-wrap" aria-hidden /> : <TopSearch leagues={searchLeagues} />}

          <div className="af-topbar-right">
            {weekLabel ? <span className="af-week af-num">{weekLabel}</span> : null}

            <details className="af-data-menu">
              <summary aria-label={msg.updatesAria}>↻ <span>{msg.updates}</span></summary>
              <div className="af-data-menu-panel">
                <strong>{msg.leagueUpdates}</strong>
                <p>{syncChipText(syncAge.label, language)}</p>
                <SyncNowButton eligibleCount={syncEligibleCount} />
                {/*
                  ⚠ A BUTTON, NOT JUST A SENTENCE, WHEN WE KNOW WHERE. This said "make lineup changes
                  on your league's platform" and stopped. `lineupHandoff` is the verified lineup screen
                  (or, labelled, the league page) for the open league; with no league open, or none
                  we can build, the sentence stays — never a homepage under a "lineup" label.
                */}
                {props.nativeLeague ? (
                  <p>{msg.nativeChangesSave}</p>
                ) : props.lineupHandoff ? (
                  <>
                    <p>{msg.readOnlyChangesIn(props.lineupHandoff.platformLabel)}</p>
                    <a
                      className="af-btn af-data-menu-handoff"
                      href={props.lineupHandoff.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="updates-lineup-handoff"
                    >
                      {props.lineupHandoff.screen === 'Lineup'
                        ? msg.fixLineupIn(props.lineupHandoff.platformLabel)
                        : msg.openLeagueIn(props.lineupHandoff.platformLabel)}{' '}
                      <span aria-hidden>↗</span>
                    </a>
                  </>
                ) : (
                  <p>{msg.platformLineupChanges}</p>
                )}
                {/*
                  Phone only (af-core-shell.css): the theme and language chips move in here. Beside the
                  crest, the scope pill, this menu and the search icon they made the row ~520px wide on a
                  ~370px phone, so "AF LEGACY" ran under the search icon and the language chip off-screen
                  (reported 2026-10-30).
                */}
                <div className="af-data-menu-display">
                  {/*
                    The plan chip is hidden on phones, so a tester granted access saw nothing change
                    (reported 2026-10-30). The same line, readable here.
                  */}
                  {plan ? (
                    <p className="af-data-menu-plan">
                      Plan:{' '}
                      <span className="af-data-menu-plan-name">{plan.name}</span>
                      {plan.tokensLeft != null
                        ? ` · ${plan.tokensLeft.toLocaleString(getAppIntlLocale())} ${copy('tokens left')}`
                        : null}
                    </p>
                  ) : null}
                  <strong>{copy('Display')}</strong>
                  <div className="af-data-menu-display-row">
                    <ModeToggle variant="picker" />
                    <CoreLanguageChip className="af-mode-chip" />
                  </div>
                </div>
              </div>
            </details>

            {/* "How it works" (2026-11-20, HowItWorks.tsx): every page explained, one tap from anywhere. */}
            <HowItWorks leagueCount={leagues.length} />

            {/*
              Notifications, with its count, while a league is open (2026-11-15). The rail drops its
              "Manage" group inside a league, and this count was only ever there. Not on a phone
              (af-core-shell.css): there the More sheet keeps Notifications.
            */}
            {props.selectedLeagueId ? (
              <Link
                href={`/core/notifications?league=${encodeURIComponent(props.selectedLeagueId)}`}
                className="af-topbar-inbox"
                prefetch={false}
                data-testid="topbar-inbox"
                data-active={active === 'notifications'}
                aria-label={
                  props.notificationCount && props.notificationCount > 0
                    ? `${copy('Notifications')}, ${navCountText(props.notificationCount)}`
                    : copy('Notifications')
                }
              >
                <span aria-hidden>✉</span>
                <span className="af-topbar-inbox-label">{copy('Notifications')}</span>
                {props.notificationCount && props.notificationCount > 0 ? (
                  <span className="af-topbar-inbox-badge af-num" aria-hidden>
                    {badgeText(navCountText(props.notificationCount), language)}
                  </span>
                ) : null}
              </Link>
            ) : null}

            {/*
              ⚠ ONE ACCOUNT MENU, NOT FIVE PEER CHIPS (2026-11-02 nav redesign). The top bar carried
              Admin, the week, Updates, theme, language and the plan as six same-weight pills, so the
              chrome competed with the work and nothing read as primary. Theme, language, plan and the
              admin shortcut are settings about YOU, so they live behind your avatar; the week and
              Updates stay out because they are about the leagues on screen. Every control is the same
              component it was (ModeToggle, CoreLanguageChip, HelpDot) — only where it sits changed.
              The phone header already folds theme and language into the Updates menu; this is the
              desktop's version of the same decision.
            */}
            <details className="af-account-menu">
              <summary aria-label={msg.profileTitle}>
                <span className="af-account-avatar" aria-hidden>
                  <RailMark
                    src={props.profile?.imageUrl}
                    letter={(Array.from(props.profile?.name?.trim() || '•')[0] ?? '•').toUpperCase()}
                  />
                </span>
                {plan ? <span className="af-account-plan af-label">{plan.name}</span> : null}
                <span className="af-account-caret" aria-hidden>▾</span>
              </summary>
              <div className="af-account-panel">
                <div className="af-account-head">
                  <strong>{props.profile?.name?.trim() || msg.yourAccount}</strong>
                  {plan ? (
                    <span className="af-plan">
                      <span className="af-plan-name af-label">{plan.name}</span>
                      {plan.tokensLeft != null ? (
                        <>
                          <span className="af-plan-tokens af-num">{plan.tokensLeft.toLocaleString(getAppIntlLocale())}</span>
                          <span className="af-label">{msg.tokensLeft}</span>
                        </>
                      ) : null}
                      <HelpDot title={msg.planTokens} body={msg.planTokensBody} />
                    </span>
                  ) : null}
                </div>
                <strong className="af-account-section">{copy('Display')}</strong>
                <div className="af-account-row">
                  {/* The theme switch lives here on /core; the floating pill steps aside (GlobalModeToggle). */}
                  <ModeToggle variant="picker" />
                  {/* Language beside it, so switching never means leaving /core for /settings. */}
                  <CoreLanguageChip className="af-mode-chip af-topbar-chip" />
                </div>
                <nav className="af-account-links" aria-label={msg.yourAccount}>
                  {props.isAdmin ? (
                    <Link className="af-admin-shortcut" href="/admin" aria-label={msg.adminAria}>
                      <span aria-hidden>⬢</span>
                      {copy('Admin')}
                    </Link>
                  ) : null}
                  <Link href="/pricing">{copy('Plans & tokens')}</Link>
                  <PartnerCodeMenuLink />
                  <Link href="/settings">{msg.profileAndSettings}</Link>
                </nav>
              </div>
            </details>
          </div>
        </header>

        <main className="af-content" id="af-content" tabIndex={-1}>
          {selectedResult && (!selectedBracket || selectedResult.state !== 'active' || selectedInRace) ? <ProgressPill value={selectedResult} /> : selectedBracket ? <div className="af-league-bracket-status"><PlayoffBracketLabel status={selectedBracket} /></div> : null}
          {/*
            ⚠ COMPLIANCE, NOT CHROME — AND IT SITS IN THE SHELL SO NO SCREEN CAN
            FORGET IT. /dashboard carried this and /core did not, which made it a
            blocker on the cutover: retiring the old dashboard without it would
            have started offering paid plans in states where we do not sell them.
            Rendering it once here means every screen inherits it rather than each
            one remembering.
          */}
          <GeoRestrictionNotice />
          {/* The league's own art, wearing the skin. Only on the league's overview and only while a skin shows. */}
          {leagueSkin && props.leagueLook && active === 'home' ? <CoreLeagueSkinBanner look={props.leagueLook} /> : null}
          {props.leagueActions}
          {/*
            Game-day nudge, in the shell for the same reason the notice above is: every
            /core screen inherits it rather than each one remembering. It renders itself to
            null off game days, once permission has been decided either way, and for the
            rest of the week after it is dismissed — so on most loads this costs nothing.
            It LINKS to /core/notifications rather than asking for permission itself; there
            is exactly one permission flow and it lives in EnableWebPushCard.
          */}
          {/*
            The optional prompts queue for ONE slot on home (HomePromptSlot) instead of stacking
            up to four deep above the content. Off home the slot is disabled; the tour shows on home only.
          */}
          {/* A failing card, on every screen (lib/billing/retention.ts). Renders nothing unless past due. */}
          <PaymentIssueBanner />
          {props.journeyViewerId && active === 'home' && !props.homeToday && (
            <WelcomeLine username={props.welcomeUsername} displayName={props.profile?.name} />
          )}

          {/*
            The VISIBLE button, on the /core home screen: a real action row
            above the dashboard rather than a chip in the chrome. This is the
            surface a manager reaches for after importing a league, so it sits
            where they land, not where they have to go looking.
          */}

          {/*
            The player card pop-up (design handoff 2026-09-07, STATE 6/7), mounted
            once for the whole shell like the overlays below.

            ⚠ IT WRAPS `children` RATHER THAN LIVING IN A SCREEN, because the same
            card opens from a dozen surfaces — my team, matchup, waivers, trades,
            draft, live. A per-screen mount would mean a dozen copies of the
            fetch/escape/scroll-lock behaviour drifting apart.

            It renders nothing at all until a name is clicked, so a screen that
            shows no players pays only the context. A per-league screen supplies
            its own league through `PlayerCardLeagueScope`, which is why this
            mount takes no `leagueId` — the shell does not know one.
          */}
          {/*
            Swipe between leagues on a phone (2026-10-08): the pager row plus the gesture on this
            content area. Phone layout only, only with a league selected and somewhere to go, and
            only on league-scoped screens (LEAGUE_SWIPE_SCREENS) — never a draft room or the desk.
          */}
          {/*
            Pull to refresh on a phone (2026-10-08): reloads this screen's data in place, and starts
            the league sync too when the shell's own sync age says the leagues are stale.
          */}
          {phoneLayout ? <PullToRefresh syncStale={syncAge.stale && syncEligibleCount !== 0} /> : null}
          {phoneLayout && props.selectedLeagueId && swipeLeagues.length > 1 && LEAGUE_SWIPE_SCREENS.has(active) ? (
            <LeagueSwipe
              leagues={swipeLeagues}
              listOpen={trayModal}
              selectedLeagueId={props.selectedLeagueId}
              /* Swipe right (or the middle of the pager) opens the full list, "Needs you" on top (owner, 2026-12-03). */
              onOpenList={() => setRailChoice('open')}
              listDrag={trayDrag}
              needsCount={railCounts.needs}
            />
          ) : null}
          {activeLeagueTab && activeLeagueTab.children.length > 1 ? (
            <ScrollableTabs>
              <nav className="af-subtabs" aria-label={copy('Sections of this tab')} data-testid="af-subtabs">
                {activeLeagueTab.children.map((child) => (
                  <Link key={child.key} href={child.href} className="af-subtab" data-core-nav="" prefetch={false} aria-current={child.key === navActive ? 'page' : undefined} data-subtab={child.key}>
                    {copy(child.label)}
                    {child.badge ? (
                      <span className="af-nav-badge" data-tone={child.badge.tone}>
                        {badgeText(child.badge.text, language)}
                      </span>
                    ) : null}
                  </Link>
                ))}
              </nav>
            </ScrollableTabs>
          ) : null}
          {/*
            Inside a league, keep the task visible and let the reader expand help on demand.
          */}
          {props.homeToday ? null : props.journeyViewerId && active === 'home' ? (
            <RoleOverview
              viewer={props.journeyViewerId}
              selected={props.selectedLeagueId}
              leagues={reviewLeagues}
              brackets={props.playoffBrackets}
              championshipWeek={props.championshipWeek}
              lineup={props.urgencyBadges?.lineupLeagueIds}
              playoff={props.urgencyBadges?.playoff}
              homeScope={props.scope?.value}
              task={leagueTask}
              feature={props.homeFeature}
              hasReviews={buildReviews(reviewLeagues, props.urgencyBadges?.lineupLeagueIds, props.urgencyBadges?.offerLeagueIds)
                .some(t => !props.selectedLeagueId || t.leagueId === props.selectedLeagueId)}
            >
              {decision}
            </RoleOverview>
          ) : decision}
          {props.homeToday ? null : <HomePromptSlot enabled={active === 'home'}>{prompts}</HomePromptSlot>}
          {props.homeToday ? null : <ScreenGuide path={props.screenGuidePath} compact={Boolean(props.selectedLeagueId || (props.journeyViewerId && (active === 'home' || active === 'my-leagues' || active === 'players')))} />}
          {props.journeyViewerId && (active === 'my-team' || active === 'trades') &&
            <div id="af-review-screen" tabIndex={-1} />}
          <ShellSignalsContext.Provider value={setPublishedSignals}>
            <RailScoresContext.Provider value={setRailScores}>
              <CoreNavPendingContext.Provider value={navPending != null}>
                <LeagueTaskContext.Provider value={setLeagueTask}>
                  <LeagueAttention.Provider value={railAttention}>
                    <PlayoffBrackets.Provider value={props.playoffBrackets ?? {}}>
                      <PlayoffPositions.Provider value={props.playoffPositions ?? {}}>
                        <LeagueNavigation.Provider value={{ favorites: favoriteSet, live: liveLeagueIds }}>
                          <PlayerCardProvider>{props.homeToday ? <HomePromptSlot enabled>{children}{prompts}</HomePromptSlot> : children}</PlayerCardProvider>
                        </LeagueNavigation.Provider>
                      </PlayoffPositions.Provider>
                    </PlayoffBrackets.Provider>
                  </LeagueAttention.Provider>
                </LeagueTaskContext.Provider>
              </CoreNavPendingContext.Provider>
            </RailScoresContext.Provider>
          </ShellSignalsContext.Provider>
          {active === 'players' && chatBar && <div className="af-finder-chat">{chatBar}</div>}
          {/*
            The College Football Playoff card, AFTER the screen on home (2026-11-06 phone pass: work
            first, offers after). 2026-11-23 (owner): the generic "Bracket leagues — Explore and create"
            ad is gone; in its place, ONLY while a bracket can still be filled in (lib/brackets/hubTournaments.ts
            `cfpPromoPhase`: Nov 1 to first-round day), the CFP bracket. Its projection is synced from CFBD
            rankings (lib/playoffs/syncCfpPreview.ts) and is offered only until the real field is named.
          */}
          {active === 'home' && cfpPhase ? (
            <OptionalInfo storageKey="af-core-cfp">
              <section className="af-core-bracket-promo" aria-labelledby="af-core-bracket-promo-title" data-testid="core-bracket-entry" data-promo="cfp" data-phase={cfpPhase} data-in-league={props.selectedLeagueId ? 'true' : undefined}>
                <div className="af-core-bracket-promo-copy">
                  <p className="af-core-bracket-promo-kicker">{msg.cfpKicker}</p>
                  <h2 id="af-core-bracket-promo-title">{cfpPhase === 'picks' ? msg.cfpPicksTitle : msg.cfpTitle}</h2>
                  <p>{cfpPhase === 'picks' ? msg.cfpPicksBody : msg.cfpBody}</p>
                </div>
                <div className="af-core-bracket-promo-actions">
                  {cfpPhase === 'projection' ? (
                    <Link href="/brackets/cfp/preview" className="af-core-bracket-promo-button" data-testid="core-open-brackets">
                      {msg.cfpPreview}
                    </Link>
                  ) : null}
                  <Link href="/brackets/leagues/new?sport=NCAAF&challengeType=playoff_challenge" className={cfpPhase === 'picks' ? 'af-core-bracket-promo-button' : 'af-core-bracket-promo-browse'}>
                    {msg.cfpStart}
                  </Link>
                </div>
              </section>
            </OptionalInfo>
          ) : null}
        </main>
      </div>

      {/*
        23a/23b + 25b, mounted once for the whole shell.

        Both are overlays that must survive navigation — the drawer's entire
        product argument is "never a page you navigate to and lose your place",
        and a per-screen mount would unmount it on every link. Same placement
        reasoning as GeoRestrictionNotice above.
      */}
      {/* ── League-first: the league's chat, pinned above the bottom bar ── */}
      {active !== 'players' ? chatBar : null}
      {/* ── Phone bottom bar ────────────────────────────────────────── */}
      {props.journeyViewerId ? <JourneyPrimary {...journeyNav} mobile moreRef={mobileMoreButtonRef} /> : props.leagueFirst ? (
        <nav className="af-tabbar" aria-label={msg.mainNavAria}>
          <Link
            href="/core"
            className="af-tabbar-item"
            data-core-nav=""
            data-active={active !== 'live' && !mobileMoreOpen}
            aria-current={active !== 'live' && !mobileMoreOpen ? 'page' : undefined}
          >
            <span className="af-tabbar-glyph" aria-hidden><CoreNavIcon navKey="home" size={20} /></span>
            <span className="af-tabbar-label">{copy('Leagues')}</span>
          </Link>
          <Link
            href="/core/live"
            className="af-tabbar-item"
            data-core-nav=""
            data-active={active === 'live' && !mobileMoreOpen}
            aria-current={active === 'live' && !mobileMoreOpen ? 'page' : undefined}
            /* The same count the desktop rail's Live item carries. A dot alone says nothing to a screen reader. */
            aria-label={props.liveGameCount && props.liveGameCount > 0 ? `Live, ${props.liveGameCount} ${props.liveGameCount === 1 ? 'game' : 'games'} in progress` : undefined}
          >
            <span className="af-tabbar-glyph" aria-hidden>
              <CoreNavIcon navKey="live" size={20} />
              {props.liveGameCount && props.liveGameCount > 0 ? <span className="af-tabbar-dot" data-tone="live" /> : null}
            </span>
            <span className="af-tabbar-label">{copy('Live')}</span>
          </Link>
          <button
            type="button"
            className="af-tabbar-item af-tabbar-chimmy"
            onClick={() => window.dispatchEvent(new CustomEvent(COMMS_OPEN_EVENT, { detail: { tab: 'chimmy' } }))}
          >
            <span className="af-tabbar-glyph" aria-hidden><CoreNavIcon navKey="chimmy" size={20} /></span>
            <span className="af-tabbar-label">Chimmy</span>
          </button>
          <button
            type="button"
            className="af-tabbar-item"
            data-active={mobileMoreOpen && mobileSheet === 'play'}
            aria-expanded={mobileMoreOpen && mobileSheet === 'play'}
            aria-controls="af-mobile-more"
            onClick={() => {
              setMobileSheet('play')
              setMobileMoreOpen((open) => !(open && mobileSheet === 'play'))
            }}
          >
            <span className="af-tabbar-glyph" aria-hidden><CoreNavIcon navKey="play" size={20} /></span>
            <span className="af-tabbar-label">{copy('Play')}</span>
          </button>
          <button
            type="button"
            ref={mobileMoreButtonRef}
            className="af-tabbar-item"
            data-active={mobileMoreOpen && mobileSheet === 'me'}
            aria-expanded={mobileMoreOpen && mobileSheet === 'me'}
            aria-controls="af-mobile-more"
            onClick={() => {
              setMobileSheet('me')
              setMobileMoreOpen((open) => !(open && mobileSheet === 'me'))
            }}
          >
            <span className="af-tabbar-glyph" aria-hidden><CoreNavIcon navKey="me" size={20} /></span>
            <span className="af-tabbar-label">{copy('Me')}</span>
          </button>
        </nav>
      ) : (
        <nav className="af-tabbar" aria-label={msg.mainNavAria}>
          {mobileItems.map((item) => (
            <Fragment key={item.key}>
              <Link
                href={item.href}
                className="af-tabbar-item"
                data-core-nav=""
                data-active={item.key === navActive}
                aria-current={item.key === navActive ? 'page' : undefined}
              >
                <span className="af-tabbar-glyph" aria-hidden>
                  <CoreNavIcon navKey={item.key} size={20} />
                  {item.badge ? <span className="af-tabbar-dot" data-tone={item.badge.tone} /> : null}
                </span>
                <span className="af-tabbar-label">{item.key === 'matchup' && item.label === CORE_NAV_LABELS.matchup.label ? journeyMsg.matchupShort : copy(tabbarLabel(item))}</span>
              </Link>
            </Fragment>
          ))}
          <button
            type="button"
            ref={mobileMoreButtonRef}
            className="af-tabbar-item"
            data-active={!activeInBar || mobileMoreOpen}
            aria-expanded={mobileMoreOpen}
            aria-controls="af-mobile-more"
            onClick={() => setMobileMoreOpen((open) => !open)}
          >
            <span className="af-tabbar-glyph" aria-hidden>
              <CoreNavIcon navKey="more" size={20} />
            </span>
            <span className="af-tabbar-label">{copy('More')}</span>
          </button>
        </nav>
      )}

      {mobileMoreOpen ? (
        <>
          <button
            type="button"
            ref={mobileMoreScrimRef}
            className="af-mobile-more-scrim"
            aria-label={msg.closeMenu}
            onClick={() => setMobileMoreOpen(false)}
          />
          {/*
            `tabIndex={-1}` so the hook's default initial focus — the container itself — lands
            here and a screen reader announces the dialog's own label on open. Without it the
            focus call is a no-op and focus stays wherever the tap left it, behind the sheet.
          */}
          <section
            ref={mobileMoreRef}
            tabIndex={-1}
            className="af-mobile-more"
            id="af-mobile-more"
            role="dialog"
            aria-modal="true"
            aria-label={props.leagueFirst && mobileSheet === 'play' ? copy('Play') : copy('More screens')}
          >
            <header className="af-mobile-more-head">
              <span>
                <span className="af-label">{copy(props.leagueFirst && !props.journeyViewerId ? (mobileSheet === 'play' ? 'Play' : 'Me') : 'More')}</span>
                <strong>
                  {selectedLeagueName ?? (props.scope?.label ? scopeLabelText(props.scope.label, language) : copy('All leagues'))}
                </strong>
              </span>
              <button type="button" aria-label={msg.closeMenu} onClick={() => setMobileMoreOpen(false)}>
                ×
              </button>
            </header>
            {props.leagueFirst && mobileSheet === 'play' ? (
              <div className="af-mobile-more-list">
                <div className="af-mobile-more-group">
                  <span className="af-label">{copy('Start something')}</span>
                  {LEAGUE_FIRST_PLAY_LINKS.map((item) => (
                    <Link key={item.href} href={item.href} className="af-mobile-more-link" data-core-nav="" onClick={() => setMobileMoreOpen(false)}>
                      <span className="af-mobile-more-icon" aria-hidden>{item.glyph}</span>
                      <span>{copy(item.label)}</span>
                    </Link>
                  ))}
                </div>
              </div>
            ) : (
            <div className="af-mobile-more-list">
              {/* The league's tabs that did not fit the phone's bar, then Chimmy: on a computer all of these are in the rail. */}
              {tabLinks ? (
                <div className="af-mobile-more-group af-more-league" data-testid="af-more-league">
                  <span className="af-label">{journeyMsg.thisLeague}</span>
                  {tabLinks.slice(PHONE_LEAGUE_TABS).map((tab) => (
                    <Link key={tab.id} href={tab.href} className="af-mobile-more-link" data-core-nav="" data-active={tab.current} onClick={() => setMobileMoreOpen(false)}>
                      <span className="af-mobile-more-icon" aria-hidden><CoreNavIcon navKey={tab.icon} /></span>
                      <span>{tab.label}</span>
                      {tab.flagged ? <b>{journeyMsg.flagged}</b> : null}
                    </Link>
                  ))}
                  <button type="button" className="af-mobile-more-link" onClick={() => {
                    setMobileMoreOpen(false)
                    window.dispatchEvent(new CustomEvent(COMMS_OPEN_EVENT, { detail: { tab: 'chimmy' } }))
                  }}>
                    <span className="af-mobile-more-icon" aria-hidden><CoreNavIcon navKey="chimmy" /></span>
                    <span>Chimmy</span>
                  </button>
                </div>
              ) : null}
              <div className="af-mobile-more-group" data-testid="af-more-add">
                {/*
                  Import and Create, first thing in More (2026-11-24, owner: adding a league on a phone
                  "shouldn't be so hard"). They were only on the computer's rail and in the league switcher.
                */}
                <Link href="/import" className="af-mobile-more-link af-mobile-more-add" data-testid="af-more-import" data-core-nav="" onClick={() => setMobileMoreOpen(false)}>
                  <span className="af-mobile-more-icon" aria-hidden>⇣</span>
                  <span>{copy('Import a league')}</span>
                </Link>
                <Link href="/create-league" className="af-mobile-more-link af-mobile-more-add" data-testid="af-more-create" data-core-nav="" onClick={() => setMobileMoreOpen(false)}>
                  <span className="af-mobile-more-icon" aria-hidden>＋</span>
                  <span>{copy('Create a league')}</span>
                </Link>
              </div>
              {props.journeyViewerId && props.leagueFirst && <div className="af-mobile-more-group">
                {LEAGUE_FIRST_PLAY_LINKS.filter(item => !['/create-league', '/import'].includes(item.href) &&
                  !sections.some(s => s.items.some(link => link.href === item.href))).map(item =>
                  <Link key={item.href} href={item.href} className="af-mobile-more-link" onClick={() => setMobileMoreOpen(false)}>
                    <span aria-hidden>{item.glyph}</span><span>{copy(item.label)}</span>
                  </Link>)}
              </div>}
              {/* The league tray, which had its own bar tab until Waivers took the slot (see MOBILE_BAR_KEYS). */}
              <div className="af-mobile-more-group">
                <button
                  type="button"
                  className="af-mobile-more-link"
                  data-testid="af-more-leagues"
                  aria-controls="af-rail"
                  onClick={() => {
                    /*
                     * Close More FIRST, and open the tray on the next tick. More's own cleanup hands focus
                     * back to the bar's More button; the tray then records THAT as where to return on
                     * close. Opening both in one render left the tray restoring focus to this entry,
                     * which is gone by then, so focus fell to <body>.
                     */
                    setMobileMoreOpen(false)
                    window.setTimeout(() => {
                      mobileMoreButtonRef.current?.focus()
                      setRailChoice('open')
                    }, 0)
                  }}
                >
                  <span className="af-mobile-more-icon" aria-hidden>
                    <CoreNavIcon navKey="my-leagues" />
                  </span>
                  <span>{copy(props.selectedLeagueId ? 'Switch league' : 'Leagues')}</span>
                </button>
                {/*
                  The rail's way out of a league (2026-11-15), here too: on a tablet the rail is hidden
                  and this sheet stands in for it, so its "All leagues" row has to be reachable from here.
                */}
                {props.selectedLeagueId ? (
                  <ScopeResetLink className="af-mobile-more-link">
                    <span className="af-mobile-more-icon" aria-hidden>
                      <CoreNavIcon navKey="portfolio" />
                    </span>
                    <span>{copy('All leagues')}</span>
                  </ScopeResetLink>
                ) : null}
              </div>
              {moreSections.length > 1 && (
                <input
                  className="af-tool-filter"
                  type="search"
                  aria-label={msg.filterTools}
                  placeholder={msg.findTool}
                  value={toolFilter}
                  onChange={(e) => setToolFilter(e.target.value)}
                />
              )}
              {toolTerm && !toolSections.length && (
                <p role="status">{msg.noMatchingTools}</p>
              )}
              {toolSections.map((section) => (
                <div className="af-mobile-more-group" key={section.id}>
                  {section.heading ? <span className="af-label">{copy(section.heading)}</span> : null}
                  {section.items.map((item) => (
                    <Link
                      key={item.key}
                      href={item.href}
                      className="af-mobile-more-link"
                      data-core-nav=""
                      data-active={item.key === navActive}
                      onClick={() => setMobileMoreOpen(false)}
                    >
                      {/*
                        A drawn icon rather than `item.glyph` — see CoreNavIcon's
                        header for the six destinations the unicode marks could
                        not tell apart, three of them sharing `◈`.
                      */}
                      <span className="af-mobile-more-icon" aria-hidden>
                        <CoreNavIcon navKey={item.key} />
                      </span>
                      <span>{copy(item.label)}</span>
                      {item.badge ? <b>{badgeText(item.badge.text, language)}</b> : null}
                    </Link>
                  ))}
                </div>
              ))}

              {/*
                ⚠ SUPPORT LIVES HERE NOW, AND IT HAD TO MOVE RATHER THAN BE
                DROPPED. On a phone `.af-nav-foot` sat in the nav's horizontal
                scroller, so this button rendered as a fixed-width box at the end
                of a row the nav items were still scrolling under — reported as
                "the contact support button at the top covering a list of
                options". It is hidden there now (af-core-shell.css), which would
                otherwise leave a phone with no way to report a problem at all.

                It keeps the SAME event the rail's button dispatches, so there is
                one support modal and one code path, not a phone copy.
              */}
              <div className="af-mobile-more-group">
                <span className="af-label">{copy('Help')}</span>
                <button
                  type="button"
                  className="af-mobile-more-link"
                  onClick={() => {
                    setMobileMoreOpen(false)
                    window.dispatchEvent(new CustomEvent(SUPPORT_OPEN_EVENT))
                  }}
                >
                  <span className="af-mobile-more-icon" aria-hidden>
                    <svg
                      width={18}
                      height={18}
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.75}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden
                      focusable="false"
                      style={{ display: 'block' }}
                    >
                      <circle cx="12" cy="12" r="8.5" />
                      <path d="M9.6 9.3a2.5 2.5 0 1 1 3.3 2.4c-.6.2-.9.7-.9 1.3v.6" />
                      <path d="M12 16.6h.01" />
                    </svg>
                  </span>
                  <span>{copy('Contact support')}</span>
                </button>
              </div>
            </div>
            )}
          </section>
        </>
      ) : null}

      {comms ? (
        <CommsDock
          leagues={comms.leagues}
          pageLeagueId={props.selectedLeagueId ?? null}
          chimmyTokenCost={comms.chimmyTokenCost}
          chimmyPlanAllowance={comms.chimmyPlanAllowance ?? null}
          homeSignals={comms.homeSignals ?? null}
          pageSurface={isCoreSurfaceKey(active) ? active : null}
          dockable={comms.dockable}
          supportEmail={comms.supportEmail}
          unread={comms.unread ?? 0}
          mentions={comms.mentions ?? 0}
          unreadPlaces={comms.unreadPlaces}
        />
      ) : null}
    </div>
    </CoreLeagueSkinFrame>
  )
}

export default AfCoreShell
