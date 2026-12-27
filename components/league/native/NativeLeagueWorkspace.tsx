'use client'

import { guillyScene, guillySceneForMood } from '@/lib/guillotine/guillyArt'
import { isBestBallGuillotine } from '@/lib/guillotine/guillotineBestBall'
import { headerScoringLabel } from '@/lib/league/native/headerScoringLabel'
import { LeagueFormatFaqLink } from '@/components/league/LeagueFormatFaqLink'

import { isZombieLeagueLike } from '@/lib/zombie/isZombieLeagueLike'

import Link from 'next/link'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useMyLeaguesRailCollapse } from '@/hooks/useMyLeaguesRailCollapse'
import { Anchor, Award, Axe, BarChart3, Bot, ChevronDown, ChevronLeft, CircleHelp, Ellipsis, Home, LayoutDashboard, List, MessageSquare, Plus, Search, Settings, Shield, Star, Swords, Trophy, Users, X, Zap, ArrowLeftRight, Landmark, CarTaxiFront, Ticket, CalendarDays, Skull, Radio, BookOpen, Eye, Crown, ShieldCheck, Vote, Scale, Shuffle, History, Wallet, Gauge, FileText, Hammer, Gavel, ScrollText, GraduationCap, Download } from 'lucide-react'
import AppShell, { type AppShellProps } from '@/app/components/AppShell'
import { LeagueMark } from '@/components/core-app/LeagueMark'
import { ScrollableTabs } from '@/components/core-app/ScrollableTabs'
import PlayerCardProvider from '@/components/core-app/player-card/PlayerCardProvider'
import type { UserLeague } from '@/app/dashboard/types'
import { usesDynastyBackground } from '@/lib/league-media/dynastyBackground'
import { dynastySeasonClock, type DynastySeasonClock } from '@/lib/league-media/dynastySeasonClock'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { resolveRedraftIdentity } from '@/lib/league-media/redraftIdentity'
import { buildRedraftSeasonTrack, type RedraftSeasonFacts } from '@/lib/league-media/redraftSeasonTrack'
import { RedraftSeasonTrack } from './RedraftSeasonTrack'
import { importedPlatformLabel, isNativePlatform } from '@/lib/dashboard/platform-label'
import { ALL_LEAGUES_DASHBOARD_HREF, leagueDashboardHref, leagueWorkspaceMode } from '@/lib/league/league-workspace-navigation'
import { resolveSourceLink } from '@/lib/league-links/sourceLinkResolver'
import { staleImport } from '@/lib/league/staleImport'
import { StaleImportNote } from '@/components/league/StaleImportNote'
import { seasonHasNoPlayoffs } from '@/lib/redraft/seasonWithoutPlayoffs'
import { buildNativeLeagueNavigation, leagueSectionHref, nativeLeagueLandingTab, nativeLeaguePhase, nativeLeagueRecordLinks, nativeLeagueRecordTitle, nativeNavTabFor, type NativeNavTab, type WorkspaceTab } from '@/lib/league/nativeLeagueNavigation'
import { unreadBadgeText } from '@/lib/league/leagueRailStatus'
import { LeagueRailRow, useLeagueRail, type LeagueRailData, type LeagueRailRowView } from './LeagueRail'
import { hideLeagueForAccount, RailLeagueMenu, saveLeaguePreference, useRailDrag, useRailHold } from '@/components/core-app/RailLeagueMenu'
import { useMessages } from '@/components/i18n/useMessages'
import { SavedLeagueViews } from '@/components/core-app/SavedLeagueViews'
import { useLeagueView } from '@/components/core-app/useLeagueView'
import { LeagueScopeChips, leagueScope, LeagueViewToggle } from '@/components/core-app/LeagueScopeChips'
import { PlayoffFilterSelect } from '@/components/core-app/PlayoffFilterSelect'
import { ConnectedLeagueRailGroup } from '@/components/core-app/ConnectedLeagueNavigation'
import { LeagueOrderSelect, sectionIsHeaded } from '@/components/core-app/LeagueRankParts'
import { RailSectionHeading } from '@/components/core-app/RailRowBody'
import { groupLeagueHubs } from '@/lib/core-app/leagueHubGroups'
import { leagueListHref, NO_LEAGUE_RANKS } from '@/lib/core-app/leagueListRank'
import { distinctLeagueLabels } from '@/lib/core-app/leagueNameCollision'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { railAutoPrefetchEnabled } from '@/components/core-app/railPrefetch'
import { pairedExileIds, pairExileUnderSurvivor } from '@/lib/core-app/survivorExileRail'
import { clearLeagueFilters } from '@/lib/core-app/leagueView'
import { matchesPlayoffFilter, playoffCounts } from '@/lib/core-app/playoffFilter'
import { railRowMessages } from '@/lib/core-app/messages/railRow'
import { useOptionalLanguage as useNativeLeagueLanguage } from '@/components/i18n/LanguageProviderClient'
import { useGuillyT } from '@/components/guillotine/useGuillyT'
import { tOr } from '@/lib/i18n/tInterpolate'
import { applyLeagueOrder } from '@/lib/core-app/leaguePreferences'
import {
  RAIL_FILTERS,
  RAIL_FILTER_MIN_LEAGUES,
  moveInOrder,
  reorderWithinSection,
  passesRailFilter,
  railFilterCounts,
  railSections,
  NEEDS_SECTION,
  toggleFavorite,
  type RailFilter,
  type RailRowFacts,
} from '@/lib/core-app/railArrange'
import '@/components/core-app/af-core-shell.css'
import '@/components/core-app/af-core-dynasty.css'
import './native-league.css'
import './zombie-workspace.css'
import './pirate-workspace.css'
import { hasPirateSurface } from '@/lib/pirate/surface'
import { resolveSportTab } from '@/lib/league/leagueTabSync'
import './redraft-identity.css'
import '@/components/guillotine/guillotine-identity.css'

type Props = AppShellProps & {
  viewerId?: string | null
  /**
   * Hosted on AllFantasy. Since 2026-11-22 an imported league gets this same workspace too (owner: "imported leagues
   * look one way and native look another… should look more like the zombie league"), so `native` no longer picks the
   * shell. It picks what the header says about where the league lives. Only an EMBEDDED imported league
   * (`?embed=1`, the dashboard iframe) still renders the older AppShell.
   */
  native: boolean
  /** Imported leagues: the provider's own league id, for the "Open in <platform>" link. */
  sourceLeagueId?: string | null
  /** Imported leagues: the last good sync. Over a day old, the header says so and names the day. */
  lastSyncedAt?: Date | string | null
  /** Imported leagues: the per-league actions (refresh, remove…) that sat in the old sync strip. */
  importActions?: ReactNode
  /** Extra header chips after the league's own: the "With Cream Bowl · College" link on half of a paired college + pro league. */
  headingBadges?: ReactNode
  playoffIndicator?: ReactNode
  /**
   * Imported leagues, members who are not the commissioner: the gear opens this menu (Edit team, Co-owners, Leave
   * league, Previous leagues) instead of going straight to settings. It is the old league header's member menu, which
   * imported leagues lost when they moved into this workspace (2026-11-22). Null: the gear opens settings, as before.
   */
  memberMenu?: Array<{ id: string; title: string; sub: string; onSelect: () => void }> | null
  /** Imported leagues: format facts the old league header showed under the name (a devy league's NFL / Taxi / Devy counts). */
  headingExtras?: ReactNode
  leagueActions?: ReactNode
  league: UserLeague
  leagues: UserLeague[]
  tabs: WorkspaceTab[]
  activeTab: string
  isCommissioner: boolean
  onSelectTab: (id: string) => void
  /** The native league route resolves its initial tab before synchronizing the URL. */
  selectInitialTab?: boolean
  keeperSelectionOpen?: boolean
  onOpenSettings: () => void
  /** Kept for callers; on phone Chimmy is now the gold #chimmy channel inside League chat. */
  onOpenChimmy?: () => void
  /** /core's rail data for every league in the list — see LeagueRail.tsx. */
  rail?: LeagueRailData | null
  /** Native guillotine leagues: the header becomes the guillotine banner (see useGuillotineAtmosphere). */
  guillotineBanner?: { line: string; mood: string } | null
  /**
   * Redraft leagues: the season track's facts (RedraftSeason length / playoff week when the shell has
   * loaded one, the league's trade-deadline week). Absent values drop their marker; see
   * lib/league-media/redraftSeasonTrack.ts.
   */
  seasonFacts?: Partial<RedraftSeasonFacts> | null
  /**
   * Dynasty leagues: the season clock computed by the shell from the raw league row (it has
   * `createdAt`, which UserLeague does not). Absent — harnesses and previews — the header derives it
   * from `league` with the same rule (lib/league-media/dynastySeasonClock.ts).
   */
  seasonClock?: DynastySeasonClock | null
}
const icons = { career: Star, rankings: Award, home: Home, team: List, matchup: Swords, players: Users, trades: ArrowLeftRight, draft: LayoutDashboard, standings: Trophy, chat: MessageSquare, settings: Settings, survivor: Shield, guillotine: Axe, war: Swords, scores: Zap, insight: Bot, dynasty: Landmark, taxi: CarTaxiFront, picks: Ticket, more: CircleHelp, zombie: Skull, schedule: CalendarDays, intel: Radio, legacy: BookOpen, bbHouse: Eye, bbHoh: Crown, bbVeto: ShieldCheck, bbVoting: Vote, bbJury: Scale, bbTwists: Shuffle, bbHistory: History, capHome: Wallet, capSpace: Gauge, capContracts: FileText, capBuilder: Hammer, capAuction: Gavel, capRules: ScrollText, devy: GraduationCap, pirate: Anchor }
const memoryKey = (id: string) => `af:league-section:${id}`
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase() || 'AF'
/** Phase values stay English (they are compared below); only the text a reader sees is translated. */
const PHASE_KEYS: Record<string, string> = { Setup: 'setup', Draft: 'draft', 'Regular season': 'regularSeason', Playoffs: 'playoffs', Offseason: 'offseason', Island: 'island', Finale: 'finale', Complete: 'complete', 'Chop season': 'chopSeason', Champion: 'champion' }
/**
 * A guillotine season has no playoffs (owner's decision, 2026-11-25: no "playoffs" anywhere in a chopped league):
 * the chops run from the draft to the last team standing, so its track is Setup · Draft · Chop season · Champion.
 * The league's stored phase is unchanged; only its name on this page is.
 */
const GUILLY_PHASES = ['Setup', 'Draft', 'Chop season', 'Champion']
const SEASON_PHASES = ['Setup', 'Draft', 'Regular season', 'Playoffs', 'Offseason']
const GUILLY_PHASE_NAME: Record<string, string> = { 'Regular season': 'Chop season', Playoffs: 'Chop season', Offseason: 'Champion' }
const SWITCHER_FILTER_KEYS: Record<string, string> = { 'On AF': 'onAf', Synced: 'synced', Live: 'live' }

const zombieScenes: Record<string, { label: string; detail: string }> = {
  native_home: { label: 'Outbreak headquarters', detail: 'Your league, your team, and the next move.' },
  draft: { label: 'Draft headquarters', detail: 'Assemble your team before the outbreak begins.' },
  league_chat: { label: 'Survivor radio', detail: 'Talk strategy, follow updates, and reach @Chimmy.' },
  settings: { label: 'Commissioner command', detail: 'Set the rules and prepare your league.' },
  commissioner: { label: 'Commissioner command', detail: 'Manage your league and its outbreak.' },
  war_room: { label: 'Strategy bunker', detail: 'Your plan for this week: matchup, supplies and rules.' },
  decide: { label: 'Survival intelligence', detail: 'Review the decisions and deadlines that need your attention.' },
  zombie: { label: 'The outbreak', detail: 'Follow the survivors, zombies, and Whisperers.' },
  roster: { label: 'Your squad', detail: 'Prepare your lineup for the next matchup.' },
  matchups: { label: 'The battlefield', detail: 'See the week’s matchups and scores.' },
  waivers: { label: 'Supply search', detail: 'Find players and manage roster moves.' },
  trades: { label: 'The exchange', detail: 'Review offers and build a deal.' },
  standings: { label: 'Survival rankings', detail: 'Follow the league standings and playoff race.' },
  scores: { label: 'Live signals', detail: 'Keep track of the latest scores.' },
  schedule: { label: 'Outbreak calendar', detail: 'See the road ahead.' },
  players: { label: 'Player scouting', detail: 'Find the players who fit your team.' },
  draft_intel: { label: 'Field intelligence', detail: 'Keep up with the latest league information.' },
  legacy: { label: 'The archive', detail: 'Explore your league’s history and strategy.' },
}

/**
 * Unread league-chat counts per league, from the chat bubble's own route (`/api/chat/unread` →
 * `byLeague`), so the rail badge and the bubble are one number. Read on mount and whenever the
 * switcher opens; a failed read just draws no badges.
 */
function useLeagueUnread(enabled: boolean, refreshKey: unknown) {
  const [byLeague, setByLeague] = useState<Record<string, number>>({})
  useEffect(() => {
    if (!enabled) return
    let active = true
    fetch('/api/chat/unread', { credentials: 'include', cache: 'no-store' })
      .then(res => (res.ok ? res.json() : null))
      .then((json: { byLeague?: Record<string, number> } | null) => { if (active && json?.byLeague) setByLeague(json.byLeague) })
      .catch(() => {})
    return () => { active = false }
  }, [enabled, refreshKey])
  return byLeague
}

/** The Guilly line under the league name ("Chop week 12 · 9 alive"), in the reader's language. */
function GuillyBannerLine({ line }: { line: string }) {
  const t = useGuillyT()
  return <p className="nl-guillotine-line" data-testid="guillotine-banner-line">{t(line)}</p>
}

export function NativeLeagueWorkspace({ viewerId, native, sourceLeagueId = null, lastSyncedAt = null, importActions = null, headingBadges = null, playoffIndicator = null, memberMenu = null, headingExtras = null, leagueActions, league, leagues, tabs, activeTab, isCommissioner, onSelectTab, selectInitialTab = true, keeperSelectionOpen = false, onOpenSettings, rail, guillotineBanner = null, seasonFacts = null, seasonClock: seasonClockProp, children, ...shell }: Props) {
  /** The older shell survives only for an imported league shown inside the dashboard iframe. */
  const workspace = native || !shell.embedCenterOnly
  const [memberMenuOpen, setMemberMenuOpen] = useState(false)
  const memberMenuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!memberMenuOpen) return
    const close = () => setMemberMenuOpen(false)
    const onDown = (event: MouseEvent) => { if (memberMenuRef.current && !memberMenuRef.current.contains(event.target as Node)) close() }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [memberMenuOpen])
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [topMenuOpen, setTopMenuOpen] = useState(false)
  const [savedScoring, setSavedScoring] = useState<string | null>(null)
  useEffect(() => {
    setSavedScoring(null)
    let active = true
    let changed = false
    if (native && String(league.sport).toUpperCase() === 'NFL') {
      fetch(`/api/commissioner/leagues/${encodeURIComponent(league.id)}/nfl-scoring`, { cache: 'no-store' })
        .then(r => r.ok ? r.json() : null)
        .then(data => { if (active && !changed && typeof data?.config?.presetLabel === 'string') setSavedScoring(data.config.presetLabel) })
        .catch(() => {})
    }
    const onSaved = (event: Event) => {
      const detail = (event as CustomEvent<{ leagueId?: string; scoringLabel?: string }>).detail
      if (detail?.leagueId === league.id && detail.scoringLabel) { changed = true; setSavedScoring(detail.scoringLabel) }
    }
    window.addEventListener('af:league-settings-saved', onSaved)
    return () => { active = false; window.removeEventListener('af:league-settings-saved', onSaved) }
  }, [league.id, league.sport, native])
  const [query, setQuery] = useState('')
  const { t: tNl, tInterpolate: tNlVars } = useNativeLeagueLanguage()
  const phaseLabel = (value: string) => tOr(tNl, PHASE_KEYS[value] ? `nativeLeague.phase.${PHASE_KEYS[value]}` : null, value)
  const { view: prefs, update, chooseView } = useLeagueView(viewerId)
  const searchRef = useRef<HTMLInputElement>(null)
  const switcherRef = useRef<HTMLDialogElement>(null)
  const moreRef = useRef<HTMLDialogElement>(null)
  const survivor = league.leagueVariant === 'survivor' || league.format.toLowerCase() === 'survivor'
  const { t } = useOptionalLanguage()
  const phase = nativeLeaguePhase(league)
  const draftDone = ['Regular season', 'Playoffs', 'Offseason'].includes(phase)
  const noPlayoffs = isNativePlatform(league.platform) && seasonHasNoPlayoffs(league)
  // The header's bar leaves out a stage the season never reaches. A season stored as in its playoffs has a bracket, so
  // it keeps the stage it is in.
  const skipsPlayoffs = noPlayoffs && phase !== 'Playoffs'
  const groups = buildNativeLeagueNavigation(tabs, isCommissioner, survivor, t, { draftDone, scheduleMade: draftDone || !isNativePlatform(league.platform), noPlayoffs })
  // A guillotine league, hosted here or imported: LeagueShell gives it the `guillotine` tab (lib/guillotine/importedGuillyView.ts).
  const guilly = tabs.some(tab => tab.id === 'guillotine')
  const shownPhase = guilly ? GUILLY_PHASE_NAME[phase] ?? phase : phase
  /** The six top tabs (Draft, Matchup, Team, League, Trade, News, Settings). */
  const primary = groups[0]?.items ?? []
  const firstTopTabId = primary[0]?.id ?? null
  /** Every screen the sidebar reaches, sub-tabs included. */
  const leaves = groups.flatMap(group => group.items.flatMap(item => item.children))
  /**
   * The phone bar's League slot: the League page (a hosted league, 2026-11-27: its League tab is one page,
   * matchups + standings + activity, on the `standings` id), else an imported league's first page.
   */
  const leafIds = new Set(leaves.map(leaf => leaf.id))
  // Soccer calls these screens Table and Squad (resolveSportTab): looked up by the common names alone, its phone
  // bar had no League and no Team button (2026-12-24).
  const homeLeafId = ['native_home', 'home', 'decide', resolveSportTab('standings', leafIds)].find(id => leafIds.has(id)) ?? 'native_home'
  const phaseLeafId = draftDone
    ? (survivor && leaves.some(item => item.id === 'survivor') ? 'survivor' : nativeLeagueLandingTab(tabs, true))
    : nativeLeagueLandingTab(tabs, false, keeperSelectionOpen) ?? 'matchups'
  const phoneNav = [
    { id: homeLeafId, label: 'league' },
    { id: phaseLeafId, label: 'matchup' },
    { id: resolveSportTab('roster', leafIds), label: 'team' },
    { id: leaves.some(leaf => leaf.id === 'waivers') ? 'waivers' : 'players', label: 'players' },
  ].flatMap(({ id, label }) => {
    const leaf = leaves.find(item => item.id === id)
    return leaf ? [{ ...leaf, label: id === 'draft' ? tNl('nativeLeague.bottom.draft') : id === phaseLeafId && id !== 'matchups'
      ? leaf.label
      : tNl(`nativeLeague.bottom.${label}`) }] : []
  })
  const phoneNavIds = new Set(phoneNav.map(item => item.id))
  /** The top tab holding the open screen, and the last sub-tab opened under each top tab this visit. */
  const activeTop = nativeNavTabFor(groups, activeTab)
  const lastSubTab = useRef<Record<string, string>>({})
  if (activeTop) lastSubTab.current[activeTop.children[0].id] = activeTab
  const restoredLeague = useRef<string | null>(null)
  /* Dynasty Era: the token block, the glow and the season clock all key off this one flag, so a
     non-dynasty league renders exactly what it did before. */
  const dynastyEra = usesDynastyBackground(league) && !guillotineBanner
  const { tInterpolate: tLangVars, t: tLang } = useOptionalLanguage()
  const seasonClock = !dynastyEra ? null : seasonClockProp !== undefined ? seasonClockProp : dynastySeasonClock(league)
  const seasonClockText = !seasonClock ? '' : seasonClock.year != null
    ? tLangVars('dynastyEra.seasonClock.yearSeason', { year: seasonClock.year, season: seasonClock.season })
    : tLangVars('dynastyEra.seasonClock.seasonOnly', { season: seasonClock.season })
  // Redraft identity (lib/league-media/redraftIdentity.ts): null keeps the default look.
  const pirate = hasPirateSurface(league)
  const deck = pirate && leaves.find(item => item.id === 'pirate')
  if (deck && !shell.embedCenterOnly) phoneNavIds.add(deck.id)
  const redraft = guillotineBanner || pirate ? null : resolveRedraftIdentity(league)
  // A deep link or phone navigation can select a tab outside the visible strip.
  // Reveal it horizontally without moving the page or stealing keyboard focus.
  const pirateMain = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const main = pirateMain.current
    if (!pirate || !main) return
    const reveal = () => {
      for (const strip of main.querySelectorAll<HTMLElement>('.nl-pc-tabs, .nl-subtabs, .nl-mobile-tabs')) {
        const selected = strip.querySelector<HTMLElement>('[aria-current="page"]')
        if (!selected || strip.scrollWidth <= strip.clientWidth) continue
        const box = strip.getBoundingClientRect()
        const tab = selected.getBoundingClientRect()
        if (tab.left < box.left) strip.scrollLeft += tab.left - box.left
        else if (tab.right > box.right) strip.scrollLeft += tab.right - box.right
      }
    }
    reveal()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(reveal)
    observer.observe(main)
    return () => observer.disconnect()
  }, [pirate, activeTab, league.id, workspace])
  /* The full league list is the desktop default, as on /core; collapsing to crests is remembered per tab session. */
  const railCollapse = useMyLeaguesRailCollapse({ storageKey: 'af-league-native-rail-collapsed', defaultCollapsed: false })
  const [wide, setWide] = useState(false)
  useEffect(() => {
    const query = window.matchMedia('(min-width: 1200px)')
    const sync = () => setWide(query.matches)
    sync()
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])
  const railExpanded = wide && !railCollapse.collapsed
  // Poll live scores only while an expanded list is on screen — /core's `railOpen` gate.
  const railView = useLeagueRail(leagues, rail, workspace && !shell.embedCenterOnly && (railExpanded || switcherOpen))
  // Reading the current league's chat marks it read, so refresh the badges when the section changes too.
  const unread = useLeagueUnread(workspace && !shell.embedCenterOnly,`${switcherOpen}:${league.id}:${activeTab}`)

  /*
   * The league list the way /core's rail arranges it (user call, 2026-10-30): favorites pinned on top,
   * the rest by sport with headings that fold, filter chips, and Pin, Move and Hide from a press-and-hold or
   * right-click. Same helpers, same saved lists, same sheet — see railArrange.ts and RailLeagueMenu.tsx.
   * Changes show at once; the saved lists come back with the next page load.
   */
  const railMsg = useMessages(railRowMessages)
  const [favoriteOverride, setFavoriteOverride] = useState<string[] | null>(null)
  const [orderOverride, setOrderOverride] = useState<string[] | null>(null)
  const favoriteIds = favoriteOverride ?? rail?.favoriteIds ?? []
  const favoriteKey = favoriteIds.join('|')
  const favoriteSet = useMemo(() => new Set(favoriteKey ? favoriteKey.split('|') : []), [favoriteKey])
  const savedOrder = orderOverride ?? rail?.order ?? []
  // Hidden leagues leave the list (hidden here this visit, or saved); the league you are in always stays.
  const [hiddenAdded, setHiddenAdded] = useState<string[]>([])
  const hiddenKey = [...(rail?.hiddenIds ?? []), ...hiddenAdded].join('|')
  const shownLeagues = useMemo(() => {
    const hidden = new Set(hiddenKey ? hiddenKey.split('|') : [])
    return hidden.size ? leagues.filter(row => row.id === league.id || !hidden.has(row.id)) : leagues
  }, [leagues, hiddenKey, league.id])
  const hiddenCount = leagues.length - shownLeagues.length
  const orderedLeagues = useMemo(() => applyLeagueOrder(shownLeagues, savedOrder), [shownLeagues, savedOrder])
  /* Every league that needs you heads the list in a "Needs you" block, as on /core (2026-12-03). */
  const needsKey = orderedLeagues.filter(row => { const view = railView(row); return Boolean(view.attention?.length || view.dot) }).map(row => row.id).join('|')
  const needsSet = useMemo(() => new Set(needsKey ? needsKey.split('|') : []), [needsKey])
  const railFilter = prefs.rail
  /*
   * The list /core draws, row for row (owner, 2026-12-24): connected leagues in one card, each Exile Island under
   * its Survivor league, and once a sport's playoffs start the playoff order (railArrange.ts). A search and the
   * Commissioner filter look at single leagues, so there a connected group is taken apart, as on /core.
   */
  const ranks = rail?.ranks ?? NO_LEAGUE_RANKS
  const rankOrder = prefs.order === 'mine' ? NO_LEAGUE_RANKS : ranks
  const inPlayoffOrder = rankOrder.started.length > 0
  const listRows = useMemo(
    () => orderedLeagues.map(row => ({ ...row, hub: rail?.hubs?.[row.id], exileOf: rail?.exile?.[row.id]?.of })),
    [orderedLeagues, rail?.hubs, rail?.exile],
  )
  const singleRows = useMemo(() => pairExileUnderSurvivor(listRows.map(row => ({ ...row, hub: undefined }))), [listRows])
  const groupedRows = useMemo(() => pairExileUnderSurvivor(groupLeagueHubs(listRows)), [listRows])
  const singleSections = useMemo(() => railSections(singleRows, favoriteSet, needsSet, rankOrder), [singleRows, favoriteSet, needsSet, rankOrder])
  const groupedSections = useMemo(() => railSections(groupedRows, favoriteSet, needsSet, rankOrder), [groupedRows, favoriteSet, needsSet, rankOrder])
  const rowLabels = useMemo(() => distinctLeagueLabels(orderedLeagues), [orderedLeagues])
  const [foldedSports, setFoldedSports] = useState<string[]>([])
  useEffect(() => {
    try {
      const raw = JSON.parse(window.localStorage.getItem('af-rail-folded-sports') ?? '[]')
      if (Array.isArray(raw)) setFoldedSports(raw.filter((k): k is string => typeof k === 'string').slice(0, 20))
    } catch { /* private mode or a corrupt value: nothing folded */ }
  }, [])
  const toggleFold = (key: string) => setFoldedSports(prev => {
    const next = prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
    try { window.localStorage.setItem('af-rail-folded-sports', JSON.stringify(next)) } catch { /* the fold still applies for this visit */ }
    return next
  })
  const [menuLeagueId, setMenuLeagueId] = useState<string | null>(null)
  const hold = useRailHold(setMenuLeagueId)
  // Drag to reorder (a mouse straight away, a finger in reorder mode): the same saved order Move writes.
  const drag = useRailDrag((sectionIds, id, toIndex) => {
    const next = reorderWithinSection(orderedLeagues.map(l => l.id), sectionIds, id, toIndex)
    if (!next) return
    setOrderOverride(next)
    saveLeaguePreference('order', next)
  })

  /*
   * Arriving with no `?view=` (from the draft room, /core, a bookmark) reopens the tab last open in this league.
   *
   * ⚠ THE REMEMBERED TAB MAY NOT EXIST ON THE FIRST RENDER: a commissioner's Settings and Commissioner tools arrive
   * with their role. The restore used to get one try: it gave up, and then saved League home over the remembered tab,
   * so the next visit opened on home too (owner, 2026-11-19: "it resets to home"). It now waits for the tab, saving
   * nothing meanwhile; opening any other tab ends the wait. Read once per league, before LeagueShell mirrors its
   * default tab into the URL.
   */
  const restoreWanted = useRef<{ league: string; tab: string | null; from: string } | null>(null)
  useEffect(() => {
    if (!workspace) return
    try {
      if (selectInitialTab && restoredLeague.current !== league.id) {
        if (restoreWanted.current?.league !== league.id) {
          const explicit = new URLSearchParams(window.location.search)
          const previous = explicit.has('view') || explicit.has('tab')
            ? null
            : nativeLeagueLandingTab(tabs, draftDone, keeperSelectionOpen) ?? firstTopTabId
          restoreWanted.current = { league: league.id, tab: previous, from: activeTab }
        }
        const wanted = restoreWanted.current.tab
        if (wanted && wanted !== activeTab && tabs.some(tab => tab.id === wanted)) { restoredLeague.current = league.id; onSelectTab(wanted); return }
        if (wanted && wanted !== activeTab && activeTab === restoreWanted.current.from) return
        restoredLeague.current = league.id
      }
      localStorage.setItem(memoryKey(league.id), activeTab)
    } catch { /* storage is optional */ }
  }, [workspace, league.id, activeTab, tabs, onSelectTab, selectInitialTab, firstTopTabId, draftDone, keeperSelectionOpen])
  useEffect(() => {
    const dialog = switcherRef.current
    if (switcherOpen && dialog && !dialog.open) { dialog.showModal(); searchRef.current?.focus() }
    if (!switcherOpen && dialog?.open) dialog.close()
  }, [switcherOpen])
  useEffect(() => {
    if (!workspace) return
    const shortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setSwitcherOpen(true) }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [workspace])
  const { language: hostLanguage } = useOptionalLanguage()

  if (!workspace) return <AppShell {...shell}>{leagueActions}{children}</AppShell>
  /*
   * Where an imported league lives, said once in the header: a "Synced from Fantrax" chip, the button that opens it
   * there, and the read-only note (lineup, trade and waiver moves are made on the host). The same helpers the old sync
   * strip used (components/league/LeagueWorkspaceNavigation.tsx), so the wording and the link do not drift.
   */
  const hostLabel = native ? null : importedPlatformLabel(league.platform) ?? 'another platform'
  const hostMode = native ? null : leagueWorkspaceMode({ platform: league.platform, settings: league.settings ?? null }, hostLanguage)
  const hostSource = native || hostMode?.authority === 'NATIVE' ? null : resolveSourceLink({ platform: league.platform, sourceLeagueId, leagueName: league.name, season: league.season ?? null, sport: league.sport })
  // A league switched to AllFantasy keeps its old platform for a moment, and nothing is out of date there.
  const staleSync = native || hostMode?.authority === 'NATIVE' ? null : staleImport({ platform: league.platform, lastSyncedAt }, new Date(), hostLanguage)
  const choose = (id: string) => { onSelectTab(id) }
  // Opens on All every time (owner, 2026-11-28: "it should show all leagues so the user can choose"): a filter left on
  // "On AF" last time hid every synced league the next time the switcher opened.
  const openSwitcher = () => { setQuery(''); setSwitcherOpen(true) }
  const views = new Map<string, LeagueRailRowView>(orderedLeagues.map(row => [row.id, railView(row)]))
  const viewOf = (row: UserLeague) => views.get(row.id) ?? railView(row)
  const prefetch = railAutoPrefetchEnabled(orderedLeagues.length) ? undefined : false
  const leagueTile = (row: UserLeague, expanded = false, onClick?: () => void, section?: string, island = false) => <LeagueRailRow key={row.id} prefetch={prefetch}
    compact={groupedRows.length > 10 && !prefs.full && !matchesPlayoffFilter('active', null, rail?.brackets?.[row.id])} view={viewOf(row)} label={island ? coreUiCopy('Exile Island', hostLanguage) : rowLabels.get(row.id)} href={leagueListHref(row.id, ranks) ?? leagueSectionHref(row, activeTab)} active={row.id === league.id} expanded={expanded} isCommissioner={row.isCommissioner} onClick={onClick} unread={unread[row.id] ?? 0} favorite={favoriteSet.has(row.id)} hold={section && !drag.reorderMode ? hold : undefined} drag={section && !inPlayoffOrder ? drag : undefined} section={section} />
  const railFacts = new Map<string, RailRowFacts>(orderedLeagues.map(row => [row.id, { live: viewOf(row).isLive, commissioner: Boolean(row.isCommissioner), needs: needsSet.has(row.id) }]))
  /* Live and Needs count the rows drawn on their own; All and Commissioner count leagues, in a group or not. */
  const railCounts = {
    ...railFilterCounts(groupedRows.flatMap(row => (row.hub ? [] : railFacts.get(row.id) ?? []))),
    all: orderedLeagues.length,
    commissioner: orderedLeagues.filter(row => row.isCommissioner).length,
  }
  const delayedCount = orderedLeagues.filter(row => viewOf(row).delayed && !viewOf(row).syncPaused).length
  const commissionerCount = railCounts.commissioner
  const scope = leagueScope(prefs, favoriteSet)
  const activeRailFilter: RailFilter = railFilter === 'needs' || railCounts[railFilter] > 0 ? railFilter : 'all'
  const setRailFilter = (value: RailFilter) => update(value === 'all' ? clearLeagueFilters : { rail: value, chip: null })
  const single = activeRailFilter === 'commissioner'
  const scoped = (single ? singleRows : groupedRows).filter(row =>
    passesRailFilter(activeRailFilter, row.hub ? null : railFacts.get(row.id) ?? null) && scope.matches(row))
  const counts = playoffCounts(scoped.map(row => ({ position: rail?.positions?.[row.id], bracket: rail?.brackets?.[row.id] })))
  const filtered = scoped.filter(row => matchesPlayoffFilter(prefs.playoffs, rail?.positions?.[row.id], rail?.brackets?.[row.id]))
  const ids = new Set(filtered.map(row => row.id))
  const search = query.trim().toLowerCase()
  /* A search reaches the leagues inside a connected group by their own names. */
  const found = !search ? null : new Set(singleRows.filter(row => row.name.toLowerCase().includes(search) &&
    passesRailFilter(activeRailFilter, railFacts.get(row.id) ?? null) && scope.matches(row) &&
    matchesPlayoffFilter(prefs.playoffs, rail?.positions?.[row.id], rail?.brackets?.[row.id])).map(row => row.id))
  const narrowed = scope.active || prefs.playoffs !== 'all' || prefs.source !== 'all' || activeRailFilter !== 'all'
  const showRailFilters = railExpanded && (narrowed || leagues.length >= RAIL_FILTER_MIN_LEAGUES || Object.values(counts).some(Boolean))
  const savedMenu = viewerId && orderedLeagues.length > 0 && <SavedLeagueViews key={viewerId} view={prefs} update={update}
    apply={filters => { setQuery(''); update(filters) }}
    commissioner={commissionerCount} needs={railCounts.needs}
    contenders={orderedLeagues.filter(row => matchesPlayoffFilter('active', null, rail?.brackets?.[row.id])).length} />
  const orderSelect = ranks.started.length > 0 && orderedLeagues.length > 1 ? <LeagueOrderSelect order={prefs.order} update={update} /> : null
  const sharedControls = <>
    {orderedLeagues.length > 10 && <LeagueViewToggle full={prefs.full} chooseView={chooseView} />}
    <LeagueScopeChips view={{ ...prefs, source: 'all' }} favorites={favoriteSet} update={update} />
    <PlayoffFilterSelect value={prefs.playoffs} counts={counts} onChange={playoffs => update({ playoffs })} />
    {orderSelect}
  </>
  const sourceLabel = (value: string) => tOr(tNl, `nativeLeague.switcher.filter.${SWITCHER_FILTER_KEYS[value]}`, value)
  const pinLeague = (id: string) => {
    const next = toggleFavorite(favoriteIds, id)
    setFavoriteOverride(next)
    saveLeaguePreference('favorites', next)
  }
  const sections = single ? singleSections : groupedSections
  const menuSection = menuLeagueId ? sections.find(sec => sec.rows.some(r => r.id === menuLeagueId)) : null
  const menuIds = menuSection ? menuSection.rows.map(r => r.id) : []
  const moveLeague = (id: string, direction: -1 | 1) => {
    const next = moveInOrder(orderedLeagues.map(l => l.id), menuIds, id, direction)
    if (!next) return
    setOrderOverride(next)
    saveLeaguePreference('order', next)
  }
  const hideLeague = (id: string) => {
    setHiddenAdded(prev => (prev.includes(id) ? prev : [...prev, id]))
    hideLeagueForAccount(id)
  }
  const menuLeague = menuLeagueId ? orderedLeagues.find(l => l.id === menuLeagueId) ?? null : null
  /**
   * The sections of the list, drawn once for both places it opens: the rail on the left (`rail`) and the
   * switcher a phone opens from the league name. `keep` is which rows the filters or the search left in.
   */
  const drawSections = (list: typeof sections, { keep, expanded, folds, onNavigate, inRail }: {
    keep: ReadonlySet<string> | null; expanded: boolean; folds: boolean; onNavigate?: () => void; inRail: boolean
  }) => list.map(section => {
    const key = section.key ?? 'other'
    const rows = keep ? section.rows.filter(row => keep.has(row.id)) : section.rows
    if (rows.length === 0) return null
    const folded = folds && section.key !== NEEDS_SECTION && foldedSports.includes(key)
    // Islands joined to their Survivor league in THIS section: favorites or a filter can part a pair.
    const islands = pairedExileIds(rows)
    return [
      sectionIsHeaded(section.key, list.length) ? <RailSectionHeading key={`sport-${key}`} section={section.key} count={rows.length} folded={folded} open={expanded} onToggle={() => toggleFold(key)} /> : null,
      ...(folded ? [] : rows).map(row => {
        if (row.hub) return <ConnectedLeagueRailGroup key={row.hub.id} hub={row.hub} selectedLeagueId={league.id} expanded={expanded} matchupOf={(id) => (rail?.pausedIds?.includes(id) ? null : rail?.matchups?.[id])} onNavigate={() => onNavigate?.()} />
        const tile = leagueTile(row, expanded, onNavigate, inRail && expanded ? key : undefined, islands.has(row.id))
        if (!islands.has(row.id)) return tile
        return [<div key={`exile-link-${row.id}`} className="af-rail-exile-link" title={`${coreUiCopy('Exile Island for', hostLanguage)} ${(row.exileOf && rowLabels.get(row.exileOf)) ?? ''}`} aria-hidden>↕</div>, tile]
      }),
    ]
  })
  const delayedNote = delayedCount > 0 ? <p className="af-rail-delayed af-rail-delayed-note" role="status">{railMsg.delayedNote(delayedCount)}</p> : null
  /* The open list: chips, then each section under a heading that folds. The 42px list: crests under the same headings. */
  const railList = railExpanded ? <>
    {drag.reorderMode ? <div className="af-rail-reorder-bar" role="status"><span>{railMsg.reorderHint}</span><button type="button" className="af-rail-reorder-done" onClick={() => drag.setReorderMode(false)}>{railMsg.menuDone}</button></div> : null}
    {savedMenu}
    {!showRailFilters && orderSelect ? <div className="af-rail-order">{orderSelect}</div> : null}
    {showRailFilters && <div className="af-rail-filters" role="group" aria-label={railMsg.filterGroupAria}>
      {RAIL_FILTERS.filter(f => f === 'all' || railCounts[f] > 0).map(f =>
        <button key={f} type="button" className="af-rail-filter" aria-pressed={f === 'all' ? !narrowed : activeRailFilter === f}
          data-filter={f} onClick={() => setRailFilter(f)}>{railMsg.filterLabel(f)}
          <span className="af-rail-filter-count af-num">{railCounts[f]}</span>
        </button>)}
      {prefs.source !== 'all' && <button type="button" className="af-rail-filter" aria-pressed="true"
        onClick={() => update({ source: 'all' })}>{sourceLabel(prefs.source === 'hosted' ? 'On AF' : 'Synced')} ×</button>}
      {sharedControls}
    </div>}
    {narrowed && !filtered.length && <p role="status">{tNl('nativeLeague.switcher.noMatch')}</p>}
    {delayedNote}
    {drawSections(sections, { keep: ids, expanded: true, folds: !narrowed, inRail: true })}
    {leagues.length > 1 && !drag.reorderMode ? <p className="af-rail-hint">{inPlayoffOrder ? railMsg.holdHintRanked : railMsg.holdHint}</p> : null}
    {hiddenCount > 0 ? <Link className="af-rail-hint nl-rail-hidden" href={`/settings?tab=preferences&returnTo=${encodeURIComponent(`/league/${league.id}`)}#your-leagues`} aria-label={railMsg.hiddenCountAria(hiddenCount)}>{railMsg.hiddenCount(hiddenCount)}</Link> : null}
  </> : drawSections(groupedSections, { keep: null, expanded: false, folds: true, inRail: true })
  const chatBadge = unreadBadgeText(activeTab === 'league_chat' ? 0 : unread[league.id])
  const zombieBanner = isZombieLeagueLike(league)
  const iconFor = (entry: { id: string; icon: string }) => (zombieBanner && entry.id === 'zombie' ? Skull : zombieBanner && entry.id === 'schedule' ? CalendarDays : zombieBanner && entry.id === 'players' ? Users : zombieBanner && entry.id === 'commissioner' ? Settings : zombieBanner && entry.id === 'legacy' ? BookOpen : zombieBanner && entry.id === 'draft_intel' ? Radio : icons[entry.icon as keyof typeof icons]) ?? CircleHelp
  /** A top tab opens the sub-tab last opened under it this visit, else its first one. */
  const openTop = (item: NativeNavTab) => choose(lastSubTab.current[item.children[0].id] ?? item.id)
  const chatCount = (ids: string[]) => (ids.includes('league_chat') ? chatBadge : null)
  const navGroup = (id: string, title: string, items: NativeNavTab[]) => <section key={id} className="nl-nav-group" data-nav-group={id}><h2>{title}</h2>{items.map(item => {
    const Icon = iconFor(item)
    const count = chatCount(item.children.map(child => child.id))
    return <button key={item.children[0].id} type="button" onClick={() => openTop(item)} aria-current={item.children.some(child => child.id === activeTab) ? 'page' : undefined} data-nav-tab={item.children[0].id}><Icon size={16} aria-hidden /><span>{item.label}</span>{count ? <span className="nl-nav-count" aria-label={tNlVars('nativeLeague.unreadAria', { count })}>{count}</span> : null}</button>
  })}</section>
  /* The open top tab's sub-tabs, Sleeper-style, above the screen. One sub-tab needs no strip. */
  const subTabs = activeTop && activeTop.children.length > 1 ? <nav className="nl-subtabs" aria-label={tOr(t, 'league.nav.subTabsAria', 'Sections of this tab')} data-testid="nl-subtabs">{activeTop.children.map(child => {
    const count = chatCount([child.id])
    return <button key={child.id} type="button" aria-current={activeTab === child.id ? 'page' : undefined} onClick={() => choose(child.id)} data-subtab={child.id}><span>{child.label}</span>{count ? <span className="nl-nav-count" aria-label={tNlVars('nativeLeague.unreadAria', { count })}>{count}</span> : null}</button>
  })}</nav> : null
  const recordTitle = nativeLeagueRecordTitle(t)
  const recordGroup = <section className="nl-nav-group" aria-label={recordTitle}><h2>{recordTitle}</h2>{nativeLeagueRecordLinks(league.id, t).map(item => {
    const Icon = icons[item.icon as keyof typeof icons] ?? CircleHelp
    // In this league, in place (2026-11-28); the /core page only when the league has no such tab.
    if (tabs.some(tab => tab.id === item.tab)) return <button key={item.id} type="button" onClick={() => choose(item.tab)} aria-current={activeTab === item.tab ? 'page' : undefined} data-record-tab={item.tab}><Icon size={16} aria-hidden /><span>{item.label}</span></button>
    return <Link key={item.id} href={item.href}><Icon size={16} aria-hidden /><span>{item.label}</span></Link>
  })}</section>
  const currentView = railView(league)
  const switcherIds = found ?? ids
  /*
   * Redraft: the full header (season race included) is League home's. Every other tab gets one line —
   * name, meta, this week, settings — so the tab's own content starts near the top instead of under
   * ~450px of repeated chrome on a phone (2026-11-05). The track's facts are built once for both.
   */
  const rdFacts: RedraftSeasonFacts | null = redraft ? { ...seasonFacts, currentWeek: seasonFacts?.currentWeek ?? league.currentWeek ?? null, tradeDeadlineWeek: seasonFacts?.tradeDeadlineWeek ?? league.tradeDeadlineWeek ?? null, draftComplete: seasonFacts?.draftComplete ?? ['Regular season', 'Playoffs', 'Offseason'].includes(phase), drafting: phase === 'Draft', ...(guilly || skipsPlayoffs ? { playoffStartWeek: null } : {}) } : null
  const compactHeading = Boolean(rdFacts) && activeTab !== 'native_home'
  // The Chop and Matchup tabs open on the guillotine itself (components/guillotine/GuillySurvivalBoard.tsx), so the
  // banner above them steps back: a slim bar on a computer, gone on a phone, where the top bar names the league.
  const guillyHero = Boolean(guillotineBanner) && (activeTab === 'guillotine' || activeTab === 'matchup')
  const rdWeekLabel = compactHeading && rdFacts ? buildRedraftSeasonTrack(rdFacts).weekLabel ?? phaseLabel(shownPhase) : null

  return <div className={`af-core nl-workspace ${shell.embedCenterOnly ? 'nl-embedded' : ''}`} data-testid="native-league-workspace" data-dynasty-background={dynastyEra ? "true" : undefined} data-rail-collapsed={railCollapse.collapsed ? 'true' : undefined} data-format={guillotineBanner ? 'guillotine' : zombieBanner ? 'zombie' : redraft ? 'redraft' : undefined} data-view={activeTab} data-pirate={pirate ? 'true' : undefined} data-sport={redraft?.sport} data-guillotine-mood={guillotineBanner?.mood}>
    {!shell.embedCenterOnly && <>
      <aside className="nl-rail" aria-label={tNl('nativeLeague.rail.yourLeagues')} data-expanded={railExpanded ? 'true' : undefined}>
        <div className="nl-rail-head"><Link className="nl-brand" href={ALL_LEAGUES_DASHBOARD_HREF} aria-label={tNl('nativeLeague.rail.dashboardAria')}>AF</Link><button type="button" className="af-rail-toggle nl-rail-toggle" aria-expanded={railExpanded} aria-controls="nl-rail-leagues" onClick={railCollapse.toggle} title={railCollapse.collapsed ? tNl('nativeLeague.rail.expand') : tNl('nativeLeague.rail.collapse')}><span className="af-rail-toggle-icon" aria-hidden>{railCollapse.collapsed ? '»' : '«'}</span><span className="nl-rail-toggle-text">{tNlVars(leagues.length === 1 ? 'nativeLeague.rail.leagueCountOne' : 'nativeLeague.rail.leagueCountMany', { count: leagues.length })}{rail?.weekLabel ? ` · ${railMsg.weekLabel(rail.weekLabel)}` : ''}</span></button></div>
        {/* Create and import lead the list (owner, 2026-11-28: "ppl may not be able to find it at the bottom"). */}
        <div className="nl-rail-adds" data-testid="nl-rail-adds">
          <Link className="nl-add" href="/create-league" aria-label={tNl('nativeLeague.rail.createLeague')}><Plus aria-hidden /><span className="nl-rail-toggle-text">{tNl('nativeLeague.rail.createLeague')}</span></Link>
          <Link className="nl-add" href="/import" aria-label={tNl('nativeLeague.switcher.importLeague')}><Download aria-hidden /><span className="nl-rail-toggle-text">{tNl('nativeLeague.switcher.importLeague')}</span></Link>
        </div>
        <div className="nl-rail-leagues" id="nl-rail-leagues" data-reorder={drag.reorderMode ? 'true' : undefined}>{railList}</div>
      </aside>
      {menuLeague ? <RailLeagueMenu name={menuLeague.name} pinned={favoriteSet.has(menuLeague.id)} canMoveUp={menuIds.indexOf(menuLeague.id) > 0} canMoveDown={menuIds.indexOf(menuLeague.id) < menuIds.length - 1} movable={!inPlayoffOrder} onPin={() => pinLeague(menuLeague.id)} onMove={direction => moveLeague(menuLeague.id, direction)} onHide={() => hideLeague(menuLeague.id)} onReorder={() => { if (inPlayoffOrder) update({ order: 'mine' }); drag.setReorderMode(true) }} onClose={() => setMenuLeagueId(null)} /> : null}
      {/* Phone top bar, league page step 3 (simplify plan, owner 2026-12-05): back to your leagues, the league name that
          opens the switcher, and league settings. The ‹ › league steps and the menu drawer went: the switcher and the
          section tabs below reach the same places. */}
      <header className="nl-mobile-top" data-testid="nl-mobile-top"><Link className="nl-mobile-back" href={ALL_LEAGUES_DASHBOARD_HREF} aria-label={tNl('nativeLeague.sidebar.allLeagues')} data-testid="nl-mobile-back"><ChevronLeft size={20} aria-hidden /></Link><button type="button" className="nl-mobile-league" onClick={openSwitcher} aria-label={tNlVars('nativeLeague.mobile.switchLeague', { name: league.name })} data-ring={currentView.status.tone ?? undefined}><span className="nl-mobile-crest" data-ring={currentView.status.tone ?? undefined}><LeagueMark src={currentView.imageUrl ?? league.logoUrl} letter={initials(league.name)} className="nl-heading-image" /></span><span className="nl-mobile-name">{league.name}</span><ChevronDown size={16} aria-hidden /></button>
        {deck && <button type="button" className="nl-pirate-deck-link" onClick={() => choose(deck.id)}
          aria-label={deck.label} aria-current={activeTab === deck.id ? 'page' : undefined}>
          <Anchor size={19} aria-hidden /><span>Deck</span>
        </button>}
        <div className="nl-mobile-settings-wrap"><button type="button" className="nl-mobile-settings" aria-label={tNl('nativeLeague.heading.leagueSettings')} data-testid="nl-mobile-settings" aria-haspopup={memberMenu?.length ? 'menu' : undefined} aria-expanded={memberMenu?.length ? topMenuOpen : undefined} onClick={() => (memberMenu?.length ? setTopMenuOpen(open => !open) : onOpenSettings())}><Settings size={20} aria-hidden /></button>{memberMenu?.length && topMenuOpen ? <div className="nl-member-menu nl-mobile-member-menu" role="menu">{memberMenu.map(item => <button key={item.id} type="button" role="menuitem" onClick={() => { setTopMenuOpen(false); item.onSelect() }}><strong>{item.title}</strong><span>{item.sub}</span></button>)}</div> : null}</div></header>
    </>}
    <div className="nl-main" ref={pirateMain}>
      {!shell.embedCenterOnly && <header className="nl-topbar">{/* League page step 4 (simplify plan, owner 2026-12-05): the league's sections are tabs across the top, where
        the middle column and the "Viewing" switcher used to be. The rail on the left is the league list and switcher. */}<ScrollableTabs><nav className="nl-pc-tabs" aria-label={tNl('nativeLeague.sidebar.aria')} data-testid="nl-pc-tabs">{groups.map(group => navGroup(group.id, group.title, group.items))}{recordGroup}{!native && <section className="nl-nav-group"><Link href={leagueDashboardHref(league.id)}><BarChart3 size={16} aria-hidden /><span>{tNl('nativeLeague.sidebar.leagueDashboard')}</span></Link></section>}</nav></ScrollableTabs><button type="button" className="nl-search" onClick={openSwitcher} aria-label={tNl('nativeLeague.topbar.jump')} title={tNl('nativeLeague.topbar.jump')}><Search size={16} aria-hidden /><span>{tNl('nativeLeague.topbar.jump')}</span><kbd>⌘K</kbd></button>{native ? <span className="nl-chip nl-accent">{tNl('nativeLeague.topbar.hostedBeta')}</span> : <span className="nl-chip nl-gold" data-testid="synced-league-topbar-chip">Synced from {hostLabel}</span>}<span className="nl-sport-week">{league.sport}{league.currentWeek ? ` · ${tNlVars('nativeLeague.topbar.week', { week: league.currentWeek })}` : ` · ${league.season ?? ''}`}</span></header>}
      <div className="nl-content">
        {leagueActions}
        <header className={`nl-league-heading${zombieBanner ? ' af-draft-dark' : ''}`} data-compact={compactHeading || guillyHero ? 'true' : undefined} data-phone-hidden={native && (guillyHero || (!zombieBanner && !guillotineBanner && !headingBadges && !playoffIndicator)) ? 'true' : undefined} data-format={guillotineBanner ? 'guillotine' : zombieBanner ? 'zombie' : undefined} data-testid={guillotineBanner ? 'guillotine-league-banner' : zombieBanner ? 'zombie-league-banner' : undefined}>{zombieBanner && <img className="nl-zombie-art" src="/zombie/art/ambush.webp" alt="" aria-hidden />}{guillotineBanner && <img className="nl-guillotine-art" src={guillyScene(guillySceneForMood(guillotineBanner.mood))} alt="" aria-hidden />}<span className="nl-heading-avatar"><LeagueMark src={currentView.imageUrl ?? league.logoUrl} letter={initials(league.name)} className="nl-heading-image" /></span><div className="nl-heading-name"><div className="nl-badges">
          {pirate && <span className="nl-pirate-season">
            <Anchor size={14} aria-hidden />Pirate League<span aria-hidden>·</span>{phaseLabel(shownPhase)}
            {league.currentWeek && (phase === 'Regular season' || phase === 'Playoffs')
              ? <><span aria-hidden>·</span>{tNlVars('nativeLeague.topbar.week', { week: league.currentWeek })}</> : null}
          </span>}
          {redraft ? <><span className="nl-chip nl-rd-chip" data-testid="redraft-season-chip">{tNl('nativeLeague.heading.redraft')}{league.season ? ` · ${league.season}` : ''}</span><span className="nl-chip nl-rd-sport-chip">{redraft.sportLabel}</span></> : native && !pirate ? <span className="nl-chip nl-accent">{tNl('nativeLeague.heading.native')}</span> : null}{!native && <span className="nl-chip nl-gold" data-testid="synced-league-chip">{hostLanguage === 'es' ? 'Sincronizada desde' : 'Synced from'} {hostLabel}{staleSync ? ` · ${staleSync.day}` : null}</span>}{zombieBanner &&<span className="nl-chip nl-zombie-chip">Zombie league</span>}{seasonClock && <span className="nl-chip nl-dyn-clock" data-testid="dynasty-season-clock" aria-label={`${tLang('dynastyEra.seasonClock.label')}: ${seasonClockText}`}>{seasonClockText}</span>}{guillotineBanner && <span className="nl-chip nl-guillotine-chip">Guilly</span>}{isCommissioner && <span className="nl-chip nl-gold">{tNl('nativeLeague.heading.commissioner')}</span>}{headingBadges}</div><h1>{league.name}</h1>{playoffIndicator && <div className="af-league-bracket-status" style={{ color: "var(--accent)", fontSize: 13, fontWeight: 700, lineHeight: 1.3, whiteSpace: "normal", overflowWrap: "anywhere" }}>{playoffIndicator}</div>}{guillotineBanner?.line && <GuillyBannerLine line={guillotineBanner.line} />}<p>{league.sport} · {league.season} · {tNlVars('nativeLeague.heading.teams', { count: league.teamCount })} · {headerScoringLabel(league.sport, savedScoring || league.scoring) || league.format}{isBestBallGuillotine(league) ? ' · Best ball' : null}</p>{!compactHeading && !pirate && <LeagueFormatFaqLink league={league} />}{!native && <div className="nl-synced-bar" data-testid="synced-league-bar">{hostSource ? <a className="nl-button nl-synced-open" href={hostSource.href} target="_blank" rel="noopener noreferrer">{hostSource.label} ↗</a> : null}{importActions}{staleSync ? <StaleImportNote className="nl-synced-note nl-synced-stale" platform={league.platform} lastSyncedAt={lastSyncedAt} /> : null}{hostMode?.description ? <p className="nl-synced-note">{hostMode.description}</p> : null}</div>}{!native && headingExtras}</div>{(compactHeading || pirate) && <LeagueFormatFaqLink league={league} iconOnly className="nl-button nl-faq-icon" />}{memberMenu?.length ? <div className="nl-member-menu-wrap" ref={memberMenuRef}><button type="button" className="nl-button" aria-haspopup="menu" aria-expanded={memberMenuOpen} aria-label={tOr(tNl, 'league.header.leagueMenu', 'League menu')} onClick={() => setMemberMenuOpen(open => !open)} data-testid="workspace-member-gear"><Settings size={16} aria-hidden /><span>{tNl('nativeLeague.heading.leagueSettings')}</span><ChevronDown size={14} aria-hidden /></button>{memberMenuOpen ? <div className="nl-member-menu" role="menu" data-testid="member-league-gear-menu">{memberMenu.map(item => <button key={item.id} type="button" role="menuitem" data-testid={`member-gear-${item.id}`} onClick={() => { setMemberMenuOpen(false); item.onSelect() }}><strong>{item.title}</strong><span>{item.sub}</span></button>)}</div> : null}</div> : <button type="button" className="nl-button" aria-label={tNl('nativeLeague.heading.leagueSettings')} onClick={onOpenSettings}><Settings size={16} aria-hidden /><span>{tNl('nativeLeague.heading.leagueSettings')}</span></button>}{pirate ? null : rdFacts ? compactHeading ? <span className="nl-rd-week" data-testid="redraft-week-pill">{rdWeekLabel}</span> : <RedraftSeasonTrack phase={shownPhase} facts={rdFacts} /> : <ol className="nl-phase" aria-label={tNl('nativeLeague.phase.aria')}>{(survivor ? ['Setup', 'Draft', 'Island', 'Finale', 'Complete'] : guilly ? GUILLY_PHASES : skipsPlayoffs ? SEASON_PHASES.filter(label => label !== 'Playoffs') : SEASON_PHASES).map(label => <li key={label} aria-current={(survivor ? ({ 'Regular season': 'Island', Playoffs: 'Finale', Offseason: 'Complete' } as Record<string, string>)[phase] ?? phase : shownPhase) === label ? 'step' : undefined}>{phaseLabel(label)}</li>)}</ol>}</header>
        <label className="nl-section-picker"><span>{tNl('nativeLeague.section.label')}</span><select aria-label={tNl('nativeLeague.section.aria')} value={activeTab} onChange={event => choose(event.target.value)}>{!leaves.some(item => item.id === activeTab) && <option value={activeTab}>{tNl('nativeLeague.section.current')}</option>}{groups.flatMap(group => group.id === 'league'
          ? group.items.map(item => <optgroup key={item.children[0].id} label={item.label}>{item.children.map(child => <option key={child.id} value={child.id}>{child.label}</option>)}</optgroup>)
          : [<optgroup key={group.id} label={group.title}>{group.items.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</optgroup>])}</select></label>
        {shell.embedCenterOnly && <nav className="nl-mobile-tabs" aria-label={tNl('nativeLeague.section.tabsAria')}>{primary.map(item => <button key={item.children[0].id} type="button" aria-current={item.children.some(child => child.id === activeTab) ? 'page' : undefined} onClick={() => openTop(item)}>{item.label}</button>)}</nav>}
        {subTabs}
        {/* A zombie league's content sits on a dark scene in every mode: af-draft-dark opts it out of the global light-mode
            colour remap (app/globals.css), and zombie-workspace.css gives it the dark tokens (2026-11-23). */}
        <div className={`nl-tab-content${zombieBanner ? ' af-draft-dark' : ''}`} data-view={activeTab}>
          {zombieBanner && <div className="nl-zombie-scene" aria-label="Zombie league section" data-testid="zombie-section-scene">
            <span className="nl-zombie-scene-kicker">Zombie league · {league.sport}</span>
            <strong>{zombieScenes[activeTab]?.label ?? tabs.find(tab => tab.id === activeTab)?.label ?? 'Outbreak headquarters'}</strong>
            <span className="nl-zombie-scene-detail">{zombieScenes[activeTab]?.detail ?? 'Your league’s outbreak continues here.'}</span>
          </div>}
          {/* One player card for every league screen: any player name opens it. */}
          <PlayerCardProvider leagueId={league?.id ?? null}>{children}</PlayerCardProvider>
        </div>
      </div>
    </div>
    {!shell.embedCenterOnly && (
      <nav className="nl-bottom-nav" aria-label={tNl('nativeLeague.bottom.aria')}>
        {phoneNav.map(item => {
          const Icon = iconFor(item)
          // Opens the draft room only once it is live. During setup, use the draft overview.
          if (item.id === 'draft' && phase === 'Draft') {
            return <Link key={item.id} href={`/league/${encodeURIComponent(league.id)}/draft`} data-testid="nl-bottom-nav-draft-room"><Icon size={22} aria-hidden /><span>{item.label}</span></Link>
          }
          return <button key={item.id} type="button" aria-current={activeTab === item.id ? 'page' : undefined}
            onClick={() => choose(item.id)} data-testid={item.id === 'draft' ? 'nl-bottom-nav-draft-hq' : undefined}>
            <Icon size={22} aria-hidden /><span>{item.label}</span>
          </button>
        })}
        <button type="button" aria-haspopup="dialog" aria-controls="nl-more-dialog"
          aria-current={leaves.some(item => item.id === activeTab) && !phoneNavIds.has(activeTab) ? 'page' : undefined}
          onClick={() => moreRef.current?.showModal()}>
          <Ellipsis size={22} aria-hidden /><span>{tNl('nativeLeague.bottom.more')}</span>
        </button>
      </nav>
    )}
    {!shell.embedCenterOnly && (
      <dialog ref={moreRef} id="nl-more-dialog" className="nl-switcher nl-more-dialog" aria-labelledby="nl-more-title">
        <div className="nl-switcher-title">
          <h2 id="nl-more-title">{tNl('nativeLeague.bottom.moreTitle')}</h2>
          <form method="dialog"><button type="submit" aria-label={tNl('nativeLeague.switcher.close')}><X aria-hidden /></button></form>
        </div>
        {groups.map(group => {
          const destinations = group.items.flatMap(item => item.children).filter(item => !phoneNavIds.has(item.id))
          if (!destinations.length) return null
          return (
            <details key={group.id} className="nl-more-group" open={group.id === 'league' || destinations.some(item => item.id === activeTab) || undefined}>
              <summary>{group.title}</summary>
              <div className="nl-nav-group">
                {destinations.map(item => {
                  const Icon = iconFor(item)
                  return <button key={item.id} type="button" aria-current={item.id === activeTab ? 'page' : undefined}
                    onClick={() => { moreRef.current?.close(); choose(item.id) }}>
                    <Icon size={16} aria-hidden /><span>{item.label}</span>
                  </button>
                })}
              </div>
            </details>
          )
        })}
        <details className="nl-more-group">
          <summary>{recordTitle}</summary>
          <div className="nl-nav-group">
            {nativeLeagueRecordLinks(league.id, t).map(item => {
              const Icon = iconFor(item)
              return tabs.some(tab => tab.id === item.tab)
                ? <button key={item.id} type="button" onClick={() => { moreRef.current?.close(); choose(item.tab) }}><Icon size={16} aria-hidden /><span>{item.label}</span></button>
                : <Link key={item.id} href={item.href}><Icon size={16} aria-hidden /><span>{item.label}</span></Link>
            })}
          </div>
        </details>
      </dialog>
    )}
    {/* A click outside the box (on the backdrop) closes it (owner, 2026-11-28: "what if i changed my mind"). A
        backdrop click targets the dialog itself, outside its box; a click inside lands on a child or in the padding. */}
    <dialog ref={switcherRef} className="nl-switcher" onCancel={() => setSwitcherOpen(false)} onClose={() => setSwitcherOpen(false)} onClick={event => { if (event.target !== event.currentTarget) return; const r = event.currentTarget.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) setSwitcherOpen(false) }} aria-label={tNl('nativeLeague.switcher.aria')}>
      <div className="nl-switcher-title"><span className="nl-switcher-brand" aria-hidden>AF</span><h2>{tNl('nativeLeague.switcher.title')}</h2><button type="button" onClick={() => setSwitcherOpen(false)} aria-label={tNl('nativeLeague.switcher.close')}><X aria-hidden /></button></div>
      <div className="nl-switcher-actions" data-testid="nl-switcher-actions"><Link className="nl-button nl-primary" href="/create-league">{tNl('nativeLeague.switcher.createLeague')}</Link><Link className="nl-button" href="/import">{tNl('nativeLeague.switcher.importLeague')}</Link></div>
      <label className="nl-switcher-search"><Search size={18} aria-hidden /><input ref={searchRef} autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder={tNl('nativeLeague.switcher.search')} aria-label={tNl('nativeLeague.switcher.search')} /></label>
      {savedMenu}
      <div className="nl-switcher-filters" role="group" aria-label={tNl('nativeLeague.switcher.filtersAria')}>
        <button type="button" aria-pressed={!narrowed} onClick={() => setRailFilter('all')}>
          {tNlVars('nativeLeague.switcher.filterAll', { count: railCounts.all })}
        </button>
        {commissionerCount > 0 && <button type="button" data-filter="commissioner"
          aria-pressed={activeRailFilter === 'commissioner'} onClick={() => setRailFilter('commissioner')}>
          {railMsg.filterLabel('commissioner')} {commissionerCount}
        </button>}
        {(['hosted', 'synced'] as const).map(source => (
          <button key={source} type="button" aria-pressed={prefs.source === source}
            onClick={() => update({ source: prefs.source === source ? 'all' : source })}>
            {sourceLabel(source === 'hosted' ? 'On AF' : 'Synced')}
          </button>
        ))}
        {(['live', 'needs'] as const).filter(f => railCounts[f] > 0).map(f =>
          <button key={f} type="button" aria-pressed={activeRailFilter === f} onClick={() => setRailFilter(f)}>
            {railMsg.filterLabel(f)} {railCounts[f]}
          </button>)}
        {sharedControls}
      </div>
      <div className="nl-switcher-list">
        {delayedNote}
        {switcherIds.size
          ? drawSections(found ? singleSections : sections, { keep: switcherIds, expanded: true, folds: !narrowed && !found, onNavigate: () => setSwitcherOpen(false), inRail: false })
          : <p role="status">{tNl('nativeLeague.switcher.noMatch')}</p>}
      </div>
    </dialog>
  </div>
}
