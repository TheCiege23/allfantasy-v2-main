'use client'

/**
 * Presentational League Settings hub — Sleeper-parity tabs (My Settings, League Setup, Members,
 * Record Book) plus the Commissioner Hub (owner's page review #16, Phase C), which a commissioner of
 * an AllFantasy league sees between Members and Record Book. Lives in the AllFantasy league surface. Pure props in, callbacks
 * out: `LeagueSettingsHub` owns every fetch and save, and the /e2e preview renders this
 * same component from fixtures, so what the preview shows is what the league page renders.
 */

import { LeagueFinder } from '@/components/core-app/LeagueFinder'
import { Component, createContext, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { LeagueMore } from '@/components/league/LeagueMore'
import CommissionerWaiverControls from '@/components/waivers/CommissionerWaiverControls'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { QRCodeSVG } from 'qrcode.react'
import { PaidBadge } from '@/components/league/dues/PaidBadge'
import { CommissionerMemberTools, ResetDraftAction } from './CommissionerMemberTools'
import { ScheduleToolsCard } from '@/components/league-settings/ScheduleToolsCard'
import { LeagueOpsList } from './LeagueOpsList'
import { KingOfTheHillSummary } from './KingOfTheHillCard'
import { idpRosterMessages, idpSpotsLine } from '@/lib/core-app/messages/idpRoster'
import { messagesFor } from '@/lib/i18n/messages'
import { idpStarterSlotsOf } from '@/lib/idp/idpLineup'
import { useLeagueSkinsHidden } from '@/hooks/useLeagueSkinsHidden'
import { LEAGUE_CUSTOM_SKIN_COPY, leagueSkinSwatchStyle, type LeagueCustomSkin } from '@/lib/league/leagueCustomSkin'
import { CommissionerLineupPolicy } from './MyLeaguePreferences'
import { RunsItselfChores, RunsItselfDone, useRunsItself } from './RunsItself'
import { runsItselfHeadings } from './runsItselfHeadings'
import { TaskSettle } from '@/components/core-app/commissioner/TaskSettle'
import { useMessages } from '@/components/i18n/useMessages'
import type { RunsItselfView } from '@/lib/commissioner-hub/runsItself'
import { CommissionerSnapshot } from '@/components/core-app/commissioner/CommissionerSnapshot'
import { CommissionerAgenda } from '@/components/core-app/commissioner/CommissionerAgenda'
import { positionLimitsSummary } from '@/lib/core-app/messages/positionLimits'
import type { CalendarEvent } from '@/lib/core-app/commissioner/calendar'
import { CommissionerChimmy } from '@/components/core-app/commissioner/CommissionerChimmy'
import { HubFoldOpener } from '@/components/core-app/commissioner/HubFoldOpener'
import { HubOperations } from '@/components/core-app/commissioner/HubOperations'
import type { CommissionerSnapshotData } from '@/lib/core-app/commissioner/snapshotData'
import { readHealthSummary } from './hubHealthFetch'
import { leagueOpsViewsFor, opsExtrasOf, type LeagueOpsData, type LeagueOpsView } from '@/lib/league-settings-home/leagueOpsViews'
import { timeZoneShortName, utcToWallClock, wallClockToUtc } from '@/lib/timezone'
import { formatFaab, readFaabBudget } from '@/lib/waiver-wire/faabBudgetLimit'
import './league-settings-hub.css'
import {
  Activity, ArrowLeftRight, CalendarDays, ChevronRight, ClipboardList, Coins, Crown, Flame, HeartPulse, History, Lock, LockKeyhole, Network, Paintbrush, Palette, Scale, Settings2, Shuffle, Sparkles, Swords, Trophy, UserCog, UserPlus, Users, type LucideIcon,
} from 'lucide-react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { hubLocale, hubScheduleMode, hubSeasons, hubText } from '@/lib/league-settings-hub/hubI18n'
import {
  HUB_KIND_META,
  championWord,
  initials,
  statCorrectionNote,
  type HubGroup,
  type HubKind,
  type HubNotificationGroup,
  type HubRosterItem,
  type HubRow,
  type HubScoringCategory,
  type HubAfOption,
  type HubStandingRow,
} from '@/lib/league-settings-hub/hubModel'
import type { NotificationCategoryId } from '@/lib/notification-settings/types'
import type { TaskCard } from '@/lib/core-app/commissioner/tasks'
import type { ConnectedGroup } from '@/lib/league/connectedLeagues'
import { SettingsSaveScope, confirmDiscardIfDirty, useSaveScopeHandleRef } from '@/components/league-settings/home/SettingsSaveScope'
import type { CorrectionWeek } from '@/lib/league-settings-hub/recordBookModel'
import { sportCopy, sportDisplayName } from '@/lib/league-settings-hub/sportProfile'

export type HubTabId = 'my' | 'setup' | 'members' | 'hub' | 'record'

type HubMember = {
  id: string
  name: string
  teamName: string | null
  avatarUrl: string | null
  isCommissioner: boolean
  isCoCommissioner: boolean
  isYou: boolean
  /** Dues paid this season (the dues tracker / LeagueSafe): a green P on the picture. */
  paid?: boolean
}

type HubCoOwner = { id: string; name: string; accepted: boolean }

type HubLeagueSkin = { current: LeagueCustomSkin | null; art: string }

/** `undefined` = still loading, `null` = not available for this league / viewer. */
export type HubViewData = {
  leagueId: string
  /** A fixture preview's "What runs itself". On the live page the section reads its own (hub/RunsItself). */
  runsItself?: RunsItselfView
  kind: HubKind
  pirateVariant?: boolean
  /** A Pirate Keeper or Pirate Best Ball league's Pirate rules (lib/league-settings-hub buildPirateRuleGroups). */
  pirateRules?: HubGroup[]
  /** A Redraft or Keeper league with the King of the Hill crown on top (lib/king-of-the-hill). */
  kingOfTheHill?: boolean
  /** An IDP league hosted here, of any base type: its defensive starters get a card of their own. */
  idpRoster?: boolean
  /** The skin the commissioner picked (`current: null` is the standard look), over the league type's own art. */
  leagueSkin?: HubLeagueSkin | null
  leagueName: string
  leagueAvatarUrl: string | null
  sport: string | null
  season: number | null
  teamCount: number | null
  leagueArt: string | null
  canEdit: boolean
  canUseCommissionerHub?: boolean
  isHeadCommissioner: boolean
  /** Imported leagues are read-only mirrors of their host platform. */
  importedFrom: string | null
  myTeam: { name: string; avatarUrl: string | null } | null | undefined
  notifications:
    | { groups: HubNotificationGroup[]; on: Partial<Record<NotificationCategoryId, boolean>>; leagueEnabled: boolean }
    | null
    | undefined
  general: HubGroup[] | undefined
  waivers: HubGroup[] | undefined
  typeRules: HubGroup[] | undefined
  commissionerNote: string | null | undefined
  roster: HubRosterItem[] | null | undefined
  /** The most players a team may hold per position; null where the rule does not apply (imported leagues). */
  positionLimits?: Readonly<Record<string, number>> | null
  scoring: { preset: string | null; categories: HubScoringCategory[] } | null | undefined
  draft: HubGroup[] | undefined
  draftOrder: Array<{ slot: number; name: string }> | null | undefined
  members: HubMember[] | undefined
  coOwners: { rosterId: string; invitations: HubCoOwner[] } | null | undefined
  invite: { link: string | null; filled: number; capacity: number | null } | null | undefined
  draftHistory: { title: string; status: string; resultsHref?: string | null } | null | undefined
  seasons: Array<{ year: number; champion: string | null; runnerUp: string | null; championAvatar?: string | null }> | null | undefined
  standings: HubStandingRow[] | null | undefined
  highScores: Array<{ rank: number; holder: string; season: number | null; week?: number | null; value: string }> | null | undefined
  /** Set when team highs come from final results rather than the record-book engine: the seasons covered. */
  highScoresSeasons?: number[] | null
  /** Biggest single-week starter scores; `seasons` is the window the rows cover. */
  playerHighScores:
    | { seasons: number[]; rows: Array<{ rank: number; name: string; team: string; season: number; week: number; points: string }> }
    | null
    | undefined
  /** Per week of `season`: final vs still open, when it was rescored, and (when checked) which players changed. */
  correctionWeeks: { season: number; weeks: CorrectionWeek[] } | null | undefined
  /**
   * Commissioner Hub "Needs you": the same task queue as /core's Commissioner Hub
   * (`/api/leagues/[id]/commissioner-hub`). Absent or `undefined` while loading; `null` when it
   * could not be read.
   */
  commissionerTasks?: { cards: TaskCard[]; overflow: TaskCard[] } | null
  commissionerSnapshot?: CommissionerSnapshotData | null
  commissionerAgenda?: CalendarEvent[] | null
  roto?: boolean
  /** League care's editors that need server data (recipes, public standings, format template, waiver budget). */
  opsData?: LeagueOpsData | null
  /**
   * AllFantasy-only rules (lib/league-settings-hub/hubModel `buildAfOptions`), shown in League Setup.
   * Absent or `undefined` while loading.
   */
  afOptions?: HubAfOption[]
  /** Dynasty-family league (lib/league/dispersal-draft-eligibility): the Commissioner Hub lists its draft tools. */
  dynastyTools?: boolean
  /**
   * The Survivor islands, tournament round or Zombie universe this league belongs to
   * (lib/league/connectedLeagues.ts); `null` when it stands alone, absent or `undefined` while loading.
   */
  connected?: ConnectedGroup | null
}

/** Live panels the Commissioner Hub embeds; the fetching owner supplies them, a fixture preview may not. */
export type HubSlots = {
  /**
   * Imported league, Commissioner tab: "Switch to AllFantasy", at the top where a native league's one-off cards go
   * (hub/CommissionerHubExtras ImportedSwitchSlot). Its presence is what gives an imported league a Commissioner Hub tab.
   */
  importedCommish?: ReactNode
  /** Imported league: the skin picker (league-settings/ImportedLeagueSkin). Opens inside the League skin card, since an imported league has no editors. */
  leagueSkin?: ReactNode
  /** Imported league: "Run it on <host>", first of the cards that run the league (hub/CommissionerHubExtras). */
  importedHost?: ReactNode
  /** The league's owner: Commissioner OS, a row of the AllFantasy card (hub/CommissionerHubExtras CommissionerOsRow). */
  commissionerOs?: ReactNode
  /** Native league: "Undo the switch to AllFantasy" while that is open (hub/CommissionerHubExtras). */
  nativeUndo?: ReactNode
  /** Every league, native or imported: League health, just after "Needs you" (hub/LeagueHealthCard). */
  leagueHealth?: ReactNode
  /**
   * Commissioners: "Waiting to join" (hub/JoinRequestsSlot): invite-link joins held by the Career Level gate and
   * Find a League requests. Draws nothing when nobody is waiting. Top of League Setup, Members and the Commissioner Hub.
   */
  joinRequests?: ReactNode
  /** Before the draft, for a commissioner: "Set up your league in 5 decisions" (home/HubSetupDecisions). */
  setupDecisions?: ReactNode
  /** Record Book: the league's player pool as a CSV (league-export/PlayerCsvDownload). */
  exportCsv?: ReactNode
  /**
   * Record Book: the league's all-time marks, and any two managers head to head (hub/LeagueRecordsRivalries).
   * Each is a closed row that loads its history only when opened. Absent for a league with no weekly matchups.
   */
  leagueRecords?: ReactNode
  rivalries?: ReactNode
  /** Record Book: the league's docs and lore (hub/LeagueDocs). Every member reads; a commissioner also writes. */
  leagueDocs?: ReactNode
  rivalryWeek?: ReactNode
  storyline?: ReactNode
  copyLeague?: ReactNode
  /** My Settings (redraft, 2026-11-28): this manager's draft-room music and automatic lineup help. */
  myDraftMusic?: ReactNode
  myLineupHelp?: ReactNode
}

export type HubCallbacks = {
  onToggleSetting: (field: string, next: boolean) => void
  /** Switch the league page to one of its tabs (`trades`, `waivers`…). Optional: without it those rows are links. */
  onOpenTab?: (tab: string) => void
  /** Open a card on another tab of this hub (the view supplies it). */
  onOpenHubCard?: (tab: HubTabId, card: string) => void
  /**
   * One setting chosen from its picker (a row's `edit`): saves that one field. Resolves to the
   * server's refusal, or null once saved. Optional: without it the rows stay read-only values.
   */
  onSetSetting?: (field: string, value: string | number | null) => Promise<string | null>
  /**
   * One scoring stat's points, from its own editor (2026-11-28). `confirmMidSeason` is sent only after the
   * commissioner has read the server's mid-season warning and chosen to go ahead; it is never set first.
   */
  onSetScoringRule?: (statKey: string, points: number, confirmMidSeason: boolean) => Promise<ScoringSaveResult>
  /** One roster slot's count (2026-11-28). Same mid-season contract as scoring: confirm only from the sheet. */
  onSetRosterSlot?: (slotKey: string, count: number, confirmMidSeason: boolean) => Promise<ScoringSaveResult>
  onSaveTeamName: (name: string) => Promise<string | null>
  /** Commissioner notes, stored in `League.settings.commissioner_notes`. */
  onSaveNote: (text: string) => Promise<string | null>
  onToggleNotification: (id: NotificationCategoryId, on: boolean) => void
  onToggleLeagueNotifications: (on: boolean) => void
  onToggleCoCommissioner: (memberId: string, next: boolean) => void
  onInviteCoOwner: (username: string) => Promise<string | null>
  onOpenEditor: (panelId: string) => void
  onLeaveLeague?: () => void
  onCopy: (text: string) => void
  onShare?: (url: string) => void
  /** Schedule every connected league's draft at once (the group's own route). Resolves to an error, or null. */
  onScheduleConnectedDrafts?: (isoDateTime: string) => Promise<string | null>
  onRefreshCommissionerQueue?: () => void
}

/**
 * The viewer's language, applied at render time. The model builds English (its tests assert it);
 * `t` swaps in Spanish for strings lib/league-settings-hub/hubI18n knows and leaves data — names,
 * presets, numbers — untouched.
 */
export type ScoringSaveResult = { error: string | null; needsConfirm?: boolean }

type HubTr = { t: (s: string) => string; tStat: (s: string) => string; tMode: (s: string) => string; lang: string }
const HubT = createContext<HubTr>({ t: (s) => s, tStat: (s) => s, tMode: (s) => s, lang: 'en' })
const useT = () => useContext(HubT)

/**
 * Editing in place (owner, 2026-11-28: "when I clicked the edit button I was sent to another page. it should be
 * done on that page"). A page that passes `inlineEditor` gets each Edit / Open opening its editor INSIDE the card it
 * was pressed in, one at a time; a panel the page cannot draw keeps its old route. Since 2026-12-01 every AllFantasy
 * league does this, not only redraft; whether every card is drawn open is `sleeperLayout`'s job.
 */
export type HubInlineEditor = {
  canInline: (panel: string) => boolean
  render: (panel: string) => ReactNode
  /** The editor was closed: the page reloads what it shows, since the editor may have saved. */
  onClosed?: () => void
}
type InlineOpen = { panel: string; card: string; tab?: HubTabId }
type InlineState = {
  editor: HubInlineEditor
  open: InlineOpen | null
  close: () => void
  /** The open editor's save scope reports in here, so Done / another Edit / a tab switch can ask about unsaved edits. */
  onScopeReady: ReturnType<typeof useSaveScopeHandleRef>['onReady']
}
const HubInline = createContext<InlineState | null>(null)
/**
 * Redraft's Sleeper layout (2026-11-28): Commissioner Hub in Sleeper's order, every card open, the league-ending
 * actions in My Settings. It used to be implied by editing in place; since 2026-12-01 every AllFantasy league edits
 * in place, so the layout is its own flag and the other formats keep theirs.
 */
const HubSleeperLayout = createContext(false)

/** An editor asked for from outside the hub (header gear, an old `?settingsPanel=` link): opened in a card of its own. */
export type HubDirectEditor = { panel: string; title: string; tab: HubTabId; nonce: number }
const DIRECT_CARD = 'direct-editor'
/** The skin card is already first on its tab, so a link to the picker opens it there, not in a second card above it. */
const directCardFor = (panel: string) => (panel === 'skin' ? 'skin' : DIRECT_CARD)

/**
 * One editor failing must not take the Settings page with it: on its own page a crash cost that page, here it
 * would cost every section. The card says so and the rest of the page keeps working.
 */
class InlineEditorBoundary extends Component<{ children: ReactNode; message: string }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(error: unknown) {
    console.error('[league-settings] in-place editor failed', error)
  }
  render() {
    return this.state.failed ? (
      <p className="af-lsh-note" data-tone="error" role="alert" data-testid="league-settings-inline-failed">{this.props.message}</p>
    ) : (
      this.props.children
    )
  }
}

/** The open editor, under the card that asked for it. */
function InlineSlot({ card }: { card: string }) {
  const inline = useContext(HubInline)
  const { t } = useT()
  const ref = useRef<HTMLDivElement>(null)
  const open = inline?.open?.card === card ? inline.open : null
  useEffect(() => {
    if (open) ref.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [open?.panel, open])
  if (!inline || !open) return null
  return (
    <div ref={ref} className="af-lsh-editor" data-testid={`league-settings-inline-${card}`} data-panel={open.panel}>
      <div className="af-lsh-editor-head">
        <span>{t('Editing')}</span>
        <button type="button" className="af-lsh-btn" data-size="sm" data-variant="primary" onClick={inline.close} data-testid="league-settings-inline-done">
          {t('Done')}
        </button>
      </div>
      <div className="af-lsh-editor-body">
        {/*
          One save scope per open editor (2026-12-02), as the old settings page had: edits collect in the shared
          "Unsaved changes · Discard · Save changes" bar, the browser asks before a reload drops them, and Done asks
          too. `af-core` styles the bar; `af-lsh-core-host` gives it the hub's colours.
        */}
        <div className="af-core af-lsh-core-host">
          <SettingsSaveScope key={`${open.card}:${open.panel}`} onReady={inline.onScopeReady}>
            <InlineEditorBoundary key={open.panel} message={t('This editor could not load. Close it and try again.')}>
              {inline.editor.render(open.panel)}
            </InlineEditorBoundary>
          </SettingsSaveScope>
        </div>
      </div>
    </div>
  )
}

/**
 * `short` is the phone label (owner report, 2026-11-28: "the settings tab doesn't fit everything on
 * mobile"): five long names scrolled off a 390px screen, so "Commissioner Hub" read as "Co". The long
 * name stays the tab's accessible name.
 */
const TABS: Array<{ id: HubTabId; label: string; short: string }> = [
  { id: 'my', label: 'My Settings', short: 'Mine' },
  { id: 'setup', label: 'League Setup', short: 'Setup' },
  { id: 'members', label: 'Members', short: 'Members' },
  { id: 'hub', label: 'Commissioner Hub', short: 'Commish' },
  { id: 'record', label: 'Record Book', short: 'History' },
]

/**
 * The Commissioner Hub tab: commissioners and co-commissioners. An AllFantasy league always; an imported league
 * when the page brings its imported extras (the league page does since 2026-12-02: switch to AllFantasy, the host
 * link, league health). Its rules and rosters still live on the host. A manager has nothing to run here.
 */
export function showsCommissionerHub(data: Pick<HubViewData, 'canEdit' | 'canUseCommissionerHub' | 'importedFrom'>, importedHub = false): boolean {
  return (data.canUseCommissionerHub ?? data.canEdit) && (!data.importedFrom || importedHub)
}

export function LeagueSettingsHubView({
  data,
  cb,
  initialTab = 'setup',
  busyField = null,
  advanced,
  slots,
  inlineEditor,
  onTabChange,
  sleeperLayout,
  directEditor,
}: {
  data: HubViewData
  cb: HubCallbacks
  /** Redraft's Sleeper layout. Defaults to on whenever `inlineEditor` is passed, as before it was its own flag. */
  sleeperLayout?: boolean
  /** Open this editor in a card at the top of `tab` (each new `nonce` opens it again). Needs `inlineEditor`. */
  directEditor?: HubDirectEditor | null
  /** Told when the viewer picks a tab (the league page reopens the hub on it after an editor closes). */
  onTabChange?: (tab: HubTabId) => void
  /** Edit in place (redraft leagues): see HubInlineEditor. */
  inlineEditor?: HubInlineEditor
  initialTab?: HubTabId
  /** Field currently saving — its switch is disabled until the PATCH returns. */
  busyField?: string | null
  /**
   * "All settings": /core links to the league's full Settings page; an imported league's page opens the settings
   * modal it keeps for the AllFantasy side. `description` is the line under it.
   */
  advanced?: { label: string; onOpen: () => void; description?: string }
  /** Live panels for the Commissioner Hub tab (Rivalry Week, Storyline). */
  slots?: HubSlots
}) {
  const hubAllowed = showsCommissionerHub(data, slots?.importedCommish != null)
  const [picked, setTab] = useState<HubTabId>(initialTab)
  // The payload arrives after the first render, so `canEdit` can flip: a hub tab asked for before it
  // is known lands on League Setup until it is.
  const tab: HubTabId = picked === 'hub' && !hubAllowed ? 'setup' : picked
  const tabs = hubAllowed ? TABS : TABS.filter((tb) => tb.id !== 'hub')
  const { language } = useOptionalLanguage()
  const tr = useMemo<HubTr>(() => ({
    lang: language,
    t: (s) => hubText(language, s, data.sport),
    // Scoring-table names only: a stat "Save" is a save, never the button verb.
    tStat: (s) => hubText(language, s, data.sport, { stat: true }),
    // A waiver-schedule day: "Waivers" there is a run («Reclamos»), not the free-agent screen.
    tMode: (s) => hubScheduleMode(language, s, data.sport),
  }), [language, data.sport])
  const { t } = tr
  const meta = HUB_KIND_META[data.kind]
  const locked = !data.canEdit
  const sportName = sportDisplayName(data.sport)

  // Which card a button was pressed in: read on the way down (capture), before the button's own onClick asks
  // to open an editor, so every existing Edit / Open button opens in its own card without being rewired.
  const pressedIn = useRef<HTMLElement | null>(null)
  const [inlineOpen, setInlineOpen] = useState<InlineOpen | null>(null)
  useEffect(() => setInlineOpen((cur) => (cur && cur.tab === tab ? cur : null)), [tab])
  // After the effect above, so the direct editor's own tab switch does not close it.
  useEffect(() => {
    if (!directEditor || !inlineEditor?.canInline(directEditor.panel)) return
    setTab(directEditor.tab)
    setInlineOpen({ panel: directEditor.panel, card: directCardFor(directEditor.panel), tab: directEditor.tab })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directEditor?.nonce])
  const sleeper = sleeperLayout ?? inlineEditor != null
  const onClosedRef = useRef(inlineEditor?.onClosed)
  onClosedRef.current = inlineEditor?.onClosed
  // The open editor's save scope, and whether leaving it may drop edits ("You have unsaved changes…").
  const editorScope = useSaveScopeHandleRef()
  const inlineOpenRef = useRef(inlineOpen)
  inlineOpenRef.current = inlineOpen
  const mayLeaveEditor = useMemo(() => () => !inlineOpenRef.current || confirmDiscardIfDirty(editorScope.ref.current), [editorScope.ref])
  const closeInline = useMemo(() => () => {
    if (!mayLeaveEditor()) return
    editorScope.ref.current = null
    setInlineOpen(null)
    onClosedRef.current?.()
  }, [mayLeaveEditor, editorScope.ref])
  const viewCb = useMemo<HubCallbacks>(() => {
    if (!inlineEditor) return cb
    return {
      ...cb,
      onOpenEditor: (panel: string) => {
        const card = pressedIn.current?.closest?.('section.af-lsh-card')?.id?.replace(/^af-lsh-/, '') ?? null
        if (card && inlineEditor.canInline(panel)) {
          const cur = inlineOpenRef.current
          if (cur && cur.panel === panel && cur.card === card) {
            closeInline()
            return
          }
          if (!mayLeaveEditor()) return
          editorScope.ref.current = null
          setInlineOpen({ panel, card })
          return
        }
        cb.onOpenEditor(panel)
      },
    }
  }, [cb, inlineEditor, closeInline, mayLeaveEditor, editorScope.ref])
  // A link to a card on another tab (the hub's "League docs and lore" row): switch, open the card, show it.
  const openHubCard = useMemo(() => (nextTab: HubTabId, card: string) => {
    if (nextTab !== tab && !mayLeaveEditor()) return
    setTab(nextTab)
    onTabChange?.(nextTab)
    // The other tab's cards are drawn after the switch, and on a slow phone that is not the next frame:
    // look for the card for up to five seconds, by the clock and not by a count of frames.
    const started = Date.now()
    const show = () => {
      const el = document.getElementById(`af-lsh-${card}`)
      if (!el) {
        if (Date.now() - started < 5000) requestAnimationFrame(show)
        return
      }
      const fold = el.querySelector<HTMLDetailsElement>(':scope > details.af-lsh-fold')
      if (fold) fold.open = true
      // Focus goes with the jump, so a keyboard or screen-reader user lands on the card too.
      const heading = fold?.querySelector<HTMLElement>(':scope > summary') ?? el.querySelector<HTMLElement>('h2')
      if (heading && !fold) heading.tabIndex = -1
      heading?.focus?.({ preventScroll: true })
      /*
       * The cards above this one (League Records, Rivalries) load after the tab opens and push it
       * down, so one jump lands short. Jump, then jump again while the page settles, and stop the
       * moment the person scrolls or taps: the page is theirs from then on.
       */
      let theirs = false
      const stop = () => { theirs = true }
      const events = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const
      for (const e of events) window.addEventListener(e, stop, { once: true, passive: true })
      // Later jumps only correct a card that has drifted; the first always goes.
      const jump = (always: boolean) => {
        if (theirs || !el.isConnected) return
        const top = el.getBoundingClientRect().top
        if (always || top < 0 || top > 96) el.scrollIntoView?.({ block: 'start' })
      }
      jump(true)
      // Each time the page above changes height, correct the jump; a few timed checks cover a browser
      // without ResizeObserver. Four seconds is long enough for the cards to load and short enough
      // that the page never fights someone who has started reading.
      const watcher = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => jump(false))
      watcher?.observe(document.body)
      for (const ms of [250, 700, 1500, 3000]) window.setTimeout(() => jump(false), ms)
      window.setTimeout(() => {
        watcher?.disconnect()
        for (const e of events) window.removeEventListener(e, stop)
      }, 4000)
    }
    requestAnimationFrame(show)
  }, [tab, mayLeaveEditor, onTabChange])
  const hubCb = useMemo<HubCallbacks>(() => ({ ...viewCb, onOpenHubCard: openHubCard }), [viewCb, openHubCard])
  // A link from outside (the Commissioner hub's "Docs and lore" area) names the card in the address.
  const landed = useRef(false)
  useEffect(() => {
    if (landed.current || !slots?.leagueDocs) return
    if (typeof window === 'undefined' || window.location.hash !== '#af-lsh-league-docs') return
    landed.current = true
    openHubCard('record', 'league-docs')
  }, [openHubCard, slots?.leagueDocs])
  const inlineState = useMemo<InlineState | null>(
    () => (inlineEditor ? { editor: inlineEditor, open: inlineOpen, close: closeInline, onScopeReady: editorScope.onReady } : null),
    [inlineEditor, inlineOpen, closeInline, editorScope.onReady],
  )

  return (
    <HubT.Provider value={tr}>
    <HubInline.Provider value={inlineState}>
    <HubSleeperLayout.Provider value={sleeper}>
    <div
      // `af-draft-dark` keeps the light-mode colour remap in app/globals.css off the editors in the cards. The hub follows
      // the theme with its own tokens (2026-12-05), and league-admin.css maps the editors' old colours onto them.
      className="af-lsh af-league-surface af-draft-dark"
      data-league-art={data.leagueArt ?? undefined}
      data-testid="league-settings-hub"
      data-edit-in-place={inlineEditor ? 'true' : undefined}
      onClickCapture={(e) => { pressedIn.current = e.target as HTMLElement }}
    >
      <header className="af-lsh-head">
        <div className="af-lsh-avatar" aria-hidden>
          {data.leagueAvatarUrl ? <img src={data.leagueAvatarUrl} alt="" /> : initials(data.leagueName)}
        </div>
        <div className="af-lsh-head-copy">
          <span className="af-lsh-script">{t('League settings')}</span>
          <h1>{data.leagueName}</h1>
          <div className="af-lsh-meta">
            <span className="af-lsh-badge" data-testid="league-settings-hub-type">{t(meta.label)}</span>
            <span>{[data.season, sportName ? t(sportName) : null, data.teamCount ? t(`${data.teamCount} teams`) : null].filter(Boolean).join(' · ')}</span>
          </div>
        </div>
        <span className="af-lsh-role" data-locked={locked || Boolean(data.importedFrom)}>
          {t(data.importedFrom ? 'Read-only mirror' : locked ? 'View only' : data.isHeadCommissioner ? 'Commissioner' : 'Co-commissioner')}
        </span>
      </header>

      <div className="af-lsh-tabbar">
      <div
        className="af-lsh-tabs"
        role="tablist"
        aria-label={t('League settings')}
        onKeyDown={(event) => {
          const index = tabs.findIndex((item) => item.id === tab)
          const last = tabs.length - 1
          const nextIndex = event.key === 'ArrowRight' ? (index + 1) % tabs.length
            : event.key === 'ArrowLeft' ? (index + last) % tabs.length
            : event.key === 'Home' ? 0 : event.key === 'End' ? last : null
          if (nextIndex == null) return
          event.preventDefault()
          const next = tabs[nextIndex]
          if (!next || (next.id !== tab && !mayLeaveEditor())) return
          setTab(next.id)
          onTabChange?.(next.id)
          event.currentTarget.querySelector<HTMLButtonElement>(`#af-lsh-tab-${next.id}`)?.focus()
        }}
      >
        {tabs.map((tb) => (
          <button
            key={tb.id}
            type="button"
            role="tab"
            id={`af-lsh-tab-${tb.id}`}
            aria-selected={tab === tb.id}
            tabIndex={tab === tb.id ? 0 : -1}
            aria-controls="af-lsh-panel"
            className="af-lsh-tab"
            onClick={() => {
              // Switching tabs closes the open editor: ask first if it has unsaved edits.
              if (tb.id !== tab && !mayLeaveEditor()) return
              setTab(tb.id)
              onTabChange?.(tb.id)
            }}
            data-testid={`league-settings-hub-tab-${tb.id}`}
            aria-label={t(tb.label)}
          >
            <span className="af-lsh-tab-long" aria-hidden>{t(tb.label)}</span>
            <span className="af-lsh-tab-short" aria-hidden>{t(tb.short)}</span>
          </button>
        ))}
      </div>
      </div>

      <div className="af-lsh-body" data-find-scope="" id="af-lsh-panel" role="tabpanel" aria-labelledby={`af-lsh-tab-${tab}`}>
        {tab !== 'hub' && (
          <LeagueFinder mode="settings" key={data.leagueId + tab} tab={t(tabs.find(item => item.id === tab)?.label ?? '')} />
        )}
        <div className="af-lsh-stack">
          {inlineOpen?.card === DIRECT_CARD && directEditor ? (
            <Card id={DIRECT_CARD} title={directEditor.title}>{null}</Card>
          ) : null}
          {/* Sleeper pass 4 (owner, 2026-11-28): the tabs are the navigation; no jump list, section chips or Format box. */}
          {data.importedFrom && tab === 'setup' ? (
            <div className="af-lsh-banner" data-tone="info">
              <div>
                <strong>{t(`Imported from ${data.importedFrom}`)}</strong>
                <p>{t(`These rules mirror your host league. Change them on ${data.importedFrom} and they sync here.`)}</p>
              </div>
            </div>
          ) : locked && tab === 'setup' ? (
            <div className="af-lsh-banner" role="note">
              <div>
                <strong>{t('Only commissioners can change league settings')}</strong>
                <p>{t('You can see every rule. Ask your commissioner if something looks off.')}</p>
              </div>
            </div>
          ) : null}
          {tab === 'my' ? <MyTab data={data} cb={hubCb} slots={slots} /> : null}
          {/*
            "Waiting to join" on League Setup too (2026-12-02): every join-request link sent before #4497, in the app and
            by email, is `/league/:id/settings`, which opens this tab. The card draws nothing when nobody is waiting.
          */}
          {tab === 'setup' ? slots?.joinRequests ?? null : null}
          {tab === 'setup' ? <SetupTab data={data} cb={hubCb} busyField={busyField} skinPicker={slots?.leagueSkin} /> : null}
          {tab === 'members' ? <MembersTab data={data} cb={hubCb} slots={slots} /> : null}
          {tab === 'hub' ? <CommissionerHubTab data={data} cb={hubCb} slots={slots} /> : null}
          {tab === 'record' ? <RecordTab data={data} cb={hubCb} slots={slots} /> : null}
          {/*
            The full editor, last and as one row (2026-11-28): beside the tabs it took a row of its own
            above every setting on a phone, and a manager's first tap was often the escape hatch.
          */}
          {/* Editing in place: every editor opens inside its own card, so the page-leaving full editor is not offered. */}
          {advanced && !inlineEditor ? (
            <section className="af-lsh-card" aria-label={t(advanced.label)}>
              <button type="button" className="af-lsh-row af-lsh-nav" onClick={advanced.onOpen} data-testid="league-settings-hub-advanced">
                <span className="af-lsh-nav-icon" aria-hidden><Settings2 size={18} strokeWidth={2} /></span>
                <span className="af-lsh-row-copy">
                  <span>{t(advanced.label)}</span>
                  <span>{t(advanced.description ?? 'This league’s full Settings page.')}</span>
                </span>
                <ChevronRight className="af-lsh-nav-chevron" size={18} aria-hidden />
              </button>
            </section>
          ) : null}
        </div>
      </div>
    </div>
    </HubSleeperLayout.Provider>
    </HubInline.Provider>
    </HubT.Provider>
  )
}

/** The native settings sub-page that edits this format's own rules (lib/league-settings-home). */
export function rulesEditorFor(kind: HubKind): string {
  if (kind === 'guillotine') return 'guillotine-rules'
  if (kind === 'pirate') return 'pirate-rules'
  if (kind === 'survivor') return 'survivor-rules'
  // Keeper rules (count, cost, deadline) are edited on the AllFantasy options page; taxi rules on Roster. Both
  // cards used to open the league-type page, which has neither.
  if (kind === 'keeper') return 'af-options'
  if (kind === 'dynasty' || kind === 'devy' || kind === 'c2c') return 'roster'
  if (kind === 'zombie') return 'zombie-rules'
  if (kind === 'idp') return 'idp-roster'
  return 'format'
}

/** "2026 & 2025" for two seasons, "2022–2026" for a longer run. */
export function seasonsLabel(seasons: number[]): string {
  if (seasons.length <= 2) return seasons.join(' & ')
  return `${Math.min(...seasons)}–${Math.max(...seasons)}`
}

/* ------------------------------------------------------------ primitives */

/**
 * A section card. `fold` makes it a <details> whose summary is the card's own head (2026-11-24, the
 * simplify pass): League Setup drew every section open — ~5,600px on a phone — so all but General now
 * start closed, as one row each. The Edit button stays in the head and works without opening the card
 * (a click on a button inside a summary does not toggle it), and the section chips open what they jump to.
 */
function Card({ id, title, sub, action, children, fold: askedFold }: { id: string; title: string; sub?: string; action?: ReactNode; children: ReactNode; fold?: 'open' | 'closed' }) {
  const { t } = useT()
  // Redraft's Sleeper layout shows every section open. Elsewhere a folded card opens while its own editor is open in
  // it, since an Edit button in the head works without unfolding the card.
  const fold = useContext(HubSleeperLayout) ? undefined : askedFold
  const editingHere = useContext(HubInline)?.open?.card === id
  const head = (
    <>
      <div>
        <h2 id={`af-lsh-${id}-title`}>{t(title)}</h2>
        {sub ? <p>{t(sub)}</p> : null}
      </div>
      {action}
    </>
  )
  if (fold) {
    return (
      <section className="af-lsh-card" id={`af-lsh-${id}`} aria-labelledby={`af-lsh-${id}-title`} data-fold="true">
        <details className="af-lsh-fold" open={fold === 'open' || editingHere || undefined} data-testid={`league-settings-fold-${id}`}>
          <summary className="af-lsh-card-head">{head}</summary>
          {children}
          <InlineSlot card={id} />
        </details>
      </section>
    )
  }
  return (
    <section className="af-lsh-card" id={`af-lsh-${id}`} aria-labelledby={`af-lsh-${id}-title`}>
      <div className="af-lsh-card-head">{head}</div>
      {children}
      <InlineSlot card={id} />
    </section>
  )
}

/** A section link was tapped: open the folded card it points at, then let the browser jump to it. */
function openLinkedSection(event: { target: EventTarget }) {
  const link = (event.target as HTMLElement | null)?.closest?.('a[href^="#af-lsh-"]')
  const id = link?.getAttribute('href')?.slice(1)
  const fold = id ? document.getElementById(id)?.querySelector<HTMLDetailsElement>(':scope > details.af-lsh-fold') : null
  if (fold) fold.open = true
}

function EditButton({ show, onClick, label = 'Edit' }: { show: boolean; onClick: () => void; label?: string }) {
  const { t } = useT()
  if (!show) return null
  return <button type="button" className="af-lsh-btn" data-size="sm" onClick={onClick}>{t(label)}</button>
}

function Switch({ on, label, disabled, onChange }: { on: boolean; label: string; disabled?: boolean; onChange: (next: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className="af-lsh-switch" disabled={disabled} onClick={() => onChange(!on)}>
      <span><span /></span>
    </button>
  )
}

export function Loading({ lines = 3 }: { lines?: number }) {
  const { t } = useT()
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '6px 18px 20px' }} aria-busy="true" aria-label={t('Loading')}>
      {Array.from({ length: lines }, (_, i) => <div key={i} className="af-lsh-skeleton" style={{ width: `${70 - i * 12}%` }} />)}
    </div>
  )
}

function Face({ name, src, paid }: { name: string; src?: string | null; paid?: boolean }) {
  const face = <span className="af-lsh-face" aria-hidden>{src ? <img src={src} alt="" /> : initials(name)}</span>
  return paid ? <span className="af-paid-wrap">{face}<PaidBadge show /></span> : face
}

type OnSetSetting = (field: string, value: string | number | null) => Promise<string | null>

function RowView({ row, canEdit, busyField, onToggle, onSet }: { row: HubRow; canEdit: boolean; busyField?: string | null; onToggle?: (field: string, next: boolean) => void; onSet?: OnSetSetting }) {
  const { t, tMode } = useT()
  const [picking, setPicking] = useState(false)
  const value = <span className="af-lsh-value" data-empty={row.value == null ? 'true' : undefined}>{row.value == null ? '—' : translateValue(t, row.value)}</span>
  // A row whose parent setting is off is shown, dimmed, and cannot be changed until the parent is on.
  const pickable = Boolean((row.edit || row.dateTime) && onSet && canEdit && !row.toggle && !row.locked)
  const locked = row.locked ? 'true' : undefined
  return (
    <>
      {pickable ? (
        /*
         * Sleeper's settings row (owner request, 2026-11-28): the whole row is the button, the value sits
         * beside a chevron, and the choices open in a sheet that saves the one setting.
         */
        <button
          type="button"
          className="af-lsh-row af-lsh-pickrow"
          data-indent={row.indent ? 'true' : undefined}
          data-locked={locked}
          onClick={() => setPicking(true)}
          data-testid={`setting-row-${row.edit?.field ?? row.dateTime!.field}`}
          aria-haspopup="dialog"
        >
          <span className="af-lsh-row-copy">
            <span>{t(row.label)}</span>
            {row.description ? <span>{t(row.description)}</span> : null}
          </span>
          {value}
          <ChevronRight className="af-lsh-nav-chevron" size={18} aria-hidden />
        </button>
      ) : (
        <div className="af-lsh-row" data-indent={row.indent ? 'true' : undefined} data-locked={locked} data-testid={`setting-row-${row.key}`}>
          <div className="af-lsh-row-copy">
            <span>{t(row.label)}</span>
            {row.description ? <span>{t(row.description)}</span> : null}
          </div>
          {row.toggle && onToggle ? (
            <Switch
              on={row.toggle.on}
              label={t(row.label)}
              disabled={!canEdit || Boolean(row.locked) || busyField === row.toggle.field}
              onChange={(next) => onToggle(row.toggle!.field, next)}
            />
          ) : row.schedule ? null : value}
        </div>
      )}
      {row.schedule ? (
        <div className="af-lsh-schedule">
          {row.schedule.map((d) => (
            <div key={d.day}><span>{t(d.day)}</span><span>{tMode(d.mode)}</span></div>
          ))}
        </div>
      ) : null}
      {picking && row.edit && onSet ? <SettingPicker row={row} onSet={onSet} onClose={() => setPicking(false)} /> : null}
      {picking && !row.edit && row.dateTime && onSet ? <DateTimeSheet row={row} onSet={onSet} onClose={() => setPicking(false)} /> : null}
    </>
  )
}

/**
 * The picker for one setting: its choices as a list, the current one marked. Choosing saves at once —
 * no separate Save button, as in Sleeper — and the sheet closes when the server accepts it. A refusal
 * (a playoff field the season cannot fit, a week past the cap) stays in the sheet, in the server's words.
 */
function SettingPicker({ row, onSet, onClose }: { row: HubRow; onSet: OnSetSetting; onClose: () => void }) {
  const { t } = useT()
  const edit = row.edit!
  const [saving, setSaving] = useState<string | number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    // Start on the current choice, so a long list of weeks opens where the league is.
    listRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.scrollIntoView?.({ block: 'center' })
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const choose = async (value: string | number) => {
    if (saving != null) return
    if (value === edit.current) { onClose(); return }
    setSaving(value)
    setError(null)
    const refusal = await onSet(edit.field, value)
    setSaving(null)
    if (refusal) setError(refusal)
    else onClose()
  }
  /*
   * Portalled to <body>: `.af-lsh` is a size container, and containment makes it the containing block of
   * a fixed-position child, so an in-place sheet would be clipped to the settings panel.
   */
  const sheet = (
    <div className="af-lsh-sheet-backdrop" onClick={onClose} data-testid="setting-picker">
      <div className="af-lsh-sheet" role="dialog" aria-modal="true" aria-label={t(row.label)} onClick={(e) => e.stopPropagation()}>
        <div className="af-lsh-sheet-grab" aria-hidden />
        <div className="af-lsh-sheet-head">
          <strong>{t(row.label)}</strong>
          <button type="button" className="af-lsh-btn" data-size="sm" data-variant="ghost" onClick={onClose}>{t('Done')}</button>
        </div>
        {row.description ? <p className="af-lsh-sheet-sub">{t(row.description)}</p> : null}
        {error ? <p className="af-lsh-sheet-error" role="alert">{error}</p> : null}
        {edit.amount ? <AmountEntry label={t(row.label)} current={edit.current} range={edit.amount} saving={saving != null} onSave={choose} /> : null}
        <div className="af-lsh-sheet-list" role="radiogroup" aria-label={t(row.label)} ref={listRef}>
          {edit.choices.map((c) => {
            const on = c.value === edit.current
            return (
              <button
                key={String(c.value)}
                type="button"
                role="radio"
                aria-checked={on}
                className="af-lsh-choice"
                disabled={saving != null}
                onClick={() => void choose(c.value)}
                data-testid={`setting-choice-${String(c.value)}`}
              >
                <span className="af-lsh-choice-copy">
                  <span>{t(c.label)}</span>
                  {c.note ? <span>{t(c.note)}</span> : null}
                </span>
                <span className="af-lsh-choice-mark" aria-hidden>{saving === c.value ? '…' : on ? '✓' : ''}</span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
  return typeof document === 'undefined' ? sheet : createPortal(sheet, document.body)
}

/**
 * The box above the quick picks where a commissioner types the amount they want (FAAB budget, 2026-12-24). Nothing is
 * sent until Save or Enter: a half-typed budget would move every team's balance. What cannot be saved says why here.
 */
function AmountEntry({ label, current, range, saving, onSave }: {
  label: string
  current: string | number | null
  range: { min: number; max: number }
  saving: boolean
  onSave: (value: number) => void
}) {
  const { t } = useT()
  const [text, setText] = useState(typeof current === 'number' ? formatFaab(current).slice(1) : '')
  const reading = readFaabBudget(text, range.min)
  const problem = !reading.ok && reading.problem !== 'empty'
  return (
    <form
      className="af-lsh-amount"
      onSubmit={(e) => { e.preventDefault(); if (reading.ok && !saving) onSave(reading.value) }}
      data-testid="setting-amount"
    >
      <div className="af-lsh-amount-row">
        <span className="af-lsh-amount-box">
          <span aria-hidden>$</span>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={20}
            className="af-lsh-step-input"
            aria-label={label}
            aria-invalid={problem || undefined}
            aria-describedby="af-lsh-amount-hint"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onFocus={(e) => e.target.select()}
            onBlur={() => { if (reading.ok) setText(formatFaab(reading.value).slice(1)) }}
            data-testid="setting-amount-input"
          />
        </span>
        <button type="submit" className="af-lsh-btn" data-variant="primary" disabled={!reading.ok || saving} data-testid="setting-amount-save">
          {saving ? t('Saving…') : t('Save')}
        </button>
      </div>
      <p id="af-lsh-amount-hint" className="af-lsh-amount-hint" data-problem={problem || undefined} role={problem ? 'alert' : undefined}>
        {t('Type any whole number from {min} to {max}.').replace('{min}', formatFaab(range.min)).replace('{max}', formatFaab(range.max))}
      </p>
    </form>
  )
}

/**
 * A date and time in the LEAGUE'S time zone (Draft Time, 2026-11-28): the commissioner types the wall
 * clock the league plays on, never their own device's, and it is saved as the UTC instant it names
 * (lib/timezone.ts wallClockToUtc, DST resolved by the zone). A time in the past or one that does not
 * exist is refused before anything is sent; saving tells the league the draft time, so it is one tap on
 * purpose. "Clear" removes the time.
 */
function DateTimeSheet({ row, onSet, onClose }: { row: HubRow; onSet: OnSetSetting; onClose: () => void }) {
  const { t } = useT()
  const spec = row.dateTime!
  const start = spec.currentIso ? utcToWallClock(spec.currentIso, spec.timeZone) : null
  const [date, setDate] = useState(start?.date ?? '')
  const [time, setTime] = useState(start?.time ?? '20:00')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const instant = date && time ? wallClockToUtc(date, time, spec.timeZone) : null
  const zone = timeZoneShortName(spec.timeZone, instant ?? new Date())
  const problem = !date || !time ? t('Choose a date and a time.') : !instant ? t('That date or time does not exist.') : instant.getTime() <= Date.now() ? t('Choose a time in the future.') : null
  const save = async (value: string | null) => {
    if (saving) return
    setSaving(true)
    setError(null)
    const refusal = await onSet(spec.field, value)
    setSaving(false)
    if (refusal) setError(refusal)
    else onClose()
  }
  const sheet = (
    <div className="af-lsh-sheet-backdrop" onClick={onClose} data-testid="datetime-picker">
      <div className="af-lsh-sheet" role="dialog" aria-modal="true" aria-label={t(row.label)} onClick={(e) => e.stopPropagation()}>
        <div className="af-lsh-sheet-grab" aria-hidden />
        <div className="af-lsh-sheet-head">
          <strong>{t(row.label)}</strong>
          <button type="button" className="af-lsh-btn" data-size="sm" data-variant="ghost" onClick={onClose}>{t('Cancel')}</button>
        </div>
        <p className="af-lsh-sheet-sub">{t(`League time (${zone}). Every manager is told when you save.`)}</p>
        <div className="af-lsh-datetime">
          <label>
            <span>{t('Date')}</span>
            <input type="date" className="af-lsh-step-input" value={date} onChange={(e) => setDate(e.target.value)} data-testid="datetime-date" />
          </label>
          <label>
            <span>{t('Time')}</span>
            <input type="time" className="af-lsh-step-input" value={time} onChange={(e) => setTime(e.target.value)} data-testid="datetime-time" />
          </label>
        </div>
        {date && time && problem ? <p className="af-lsh-sheet-error" role="alert">{problem}</p> : null}
        {error ? <p className="af-lsh-sheet-error" role="alert">{error}</p> : null}
        <div className="af-lsh-sheet-actions">
          <button type="button" className="af-lsh-btn" data-variant="primary" disabled={Boolean(problem) || saving} onClick={() => instant && void save(instant.toISOString())} data-testid="datetime-save">
            {saving ? t('Saving…') : t('Save')}
          </button>
          {spec.currentIso ? (
            <button type="button" className="af-lsh-btn" data-variant="ghost" disabled={saving} onClick={() => void save(null)} data-testid="datetime-clear" style={{ marginTop: 8 }}>
              {t('Clear draft time')}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
  return typeof document === 'undefined' ? sheet : createPortal(sheet, document.body)
}

/** A row value: whole-string first, then a comma list ("Out, Doubtful, NA") item by item. */
function translateValue(t: (s: string) => string, value: string): string {
  const whole = t(value)
  if (whole !== value || !value.includes(', ')) return whole
  return value.split(', ').map(t).join(', ')
}

/** Groups flow into two columns at tablet width and up, balanced by row count. */
function GroupGrid({ groups, canEdit, busyField, onToggle, onSet }: { groups: HubGroup[]; canEdit: boolean; busyField?: string | null; onToggle?: (field: string, next: boolean) => void; onSet?: OnSetSetting }) {
  const { t } = useT()
  const cols = useMemo(() => {
    const left: HubGroup[] = []
    const right: HubGroup[] = []
    let a = 0
    let b = 0
    for (const g of groups) {
      const w = g.rows.length + (g.label ? 1 : 0) + g.rows.reduce((n, r) => n + (r.schedule?.length ?? 0) * 0.5, 0)
      if (a <= b) { left.push(g); a += w } else { right.push(g); b += w }
    }
    return [left, right].filter((c) => c.length)
  }, [groups])
  return (
    <div className="af-lsh-grid">
      {cols.map((col, i) => (
        <div className="af-lsh-col" key={i}>
          {col.map((g) => (
            <div key={g.key}>
              {g.label ? <div className="af-lsh-group-label">{t(g.label)}</div> : null}
              {g.rows.map((r) => <RowView key={r.key} row={r} canEdit={canEdit} busyField={busyField} onToggle={onToggle} onSet={onSet} />)}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

/* ---------------------------------------------------- Commissioner Hub tab */

/**
 * The Commissioner Hub (owner's page review #16): it replaces the "Commissioner tools" entry. What needs the
 * commissioner comes first; then one card per job. Panel ids are League Settings sub-pages (lib/league-settings-home);
 * `commissioner-tools:<view>` opens that sub-page on one of CommissionerControlPanel's views.
 */
type HubLink = {
  label: string
  description: string
  panel?: string
  href?: string
  tab?: string
  /** A card on another tab of this hub: switch to that tab, open the card and bring it into view. */
  hubCard?: { tab: HubTabId; card: string }
  testid: string
}

const SEASON_LINKS: HubLink[] = [
  { label: 'Edit lineups and records', description: 'Set any team’s lineup, then rescore the week.', panel: 'commissioner-tools:edit-lineups', testid: 'hub-edit-lineups' },
  { label: 'Lock a roster', description: 'Stop a team from adding, dropping or trading.', panel: 'commissioner-tools:lock-roster', testid: 'hub-lock-roster' },
  { label: 'Member settings', description: 'Chimmy lineup and auto-switch injured starters, team by team.', panel: 'commissioner-tools:member-settings', testid: 'hub-member-settings' },
  { label: 'Score adjustments', description: 'Add or take away points for a team in a week.', panel: 'score-adjustments', testid: 'hub-score-adjustments' },
  { label: 'Dues & payouts', description: 'Track who has paid. AllFantasy never holds the money.', panel: 'dues', testid: 'hub-dues' },
  { label: 'Settings lock', description: 'Lock the rules for the season.', panel: 'settings-lock', testid: 'hub-settings-lock' },
]

const SCHEDULE_LINKS: HubLink[] = [
  { label: 'Edit the schedule', description: 'Randomize it up to 25 times in the league chat, set a week by hand, rebuild it, or swap two teams.', panel: 'commissioner-tools:edit-schedule', testid: 'hub-edit-schedule' },
]

const NO_PLAYOFF_KINDS: ReadonlySet<HubKind> = new Set<HubKind>(['survivor', 'big_brother', 'guillotine', 'survivor_guillotine'])
/** Formats with no weekly head-to-head games: the Commissioner Hub draws no schedule or Rivalry Week for them. */
const NO_MATCHUP_KINDS: ReadonlySet<HubKind> = new Set<HubKind>(['guillotine'])
const ROOKIE_ORDER_KINDS: ReadonlySet<HubKind> = new Set<HubKind>(['dynasty', 'devy', 'c2c'])

/**
 * The league rules League Setup had no card for (2026-12-01): playoffs, divisions and Survivor's idols. They
 * used to sit in the Commissioner Hub's "League options", which repeated League Setup; format rules and the
 * draft already have their own Setup cards, so they are not listed again.
 */
export function leagueRuleLinks(kind: HubKind, leagueId: string): HubLink[] {
  const out: HubLink[] = []
  if (!NO_PLAYOFF_KINDS.has(kind)) {
    out.push({ label: 'Playoffs', description: 'Playoff teams, byes, and the median game.', panel: 'playoffs', testid: 'hub-playoffs' })
  }
  // A Guilly league has no matchups, so no divisions (they only decide a schedule and playoff seeds).
  if (kind !== 'guillotine' && kind !== 'survivor_guillotine') out.push({ label: 'Divisions', description: 'How many, their names, who is in each, and division rivals twice.', panel: 'divisions', testid: 'hub-divisions' })
  if (kind === 'survivor') {
    out.push({ label: 'Idols', description: 'How many idols, their powers, and when they expire.', panel: 'survivor-rules:idols', testid: 'hub-survivor-idols' })
  }
  return out
}

/** The card is named for what is in it: "Playoffs & divisions", "Divisions & idols", or one name alone. */
export function leagueRulesTitle(links: Pick<HubLink, 'label'>[]): string {
  if (links.length === 1) return links[0].label
  const names = links.map((l, i) => (i === 0 ? l.label : l.label.toLowerCase()))
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`
}

/** Chimmy is a commissioner tool, not a league rule: it heads the hub's League Chimmy card. */
/*
 * What "Advanced settings" used to be the only way to reach (2026-12-01). That row opened the full settings
 * list; every editor and tool on it now has a place in the hub, so the row is gone from the league page.
 */
const MORE_TRADE_RULES_LINK: HubLink = { label: 'More trade rules', description: 'An exact closing time, and pick-trade rules.', panel: 'trades', testid: 'hub-more-trade-rules' }
const TEAM_SETTINGS_LINK: HubLink = { label: 'Team names & logos', description: 'Rename any team, change its logo, or move its manager.', panel: 'team-settings', testid: 'hub-team-settings' }
const PREVIOUS_LEAGUES_LINK: HubLink = { label: 'Previous Leagues', description: 'Every past season of this league, each one opened in full.', panel: 'previous-leagues', testid: 'hub-previous-leagues' }

export function activityLink(leagueId: string): HubLink {
  return { label: 'Activity & league reports', description: 'Everything that happened in the league, and its health reports.', href: `/core/commissioner?league=${encodeURIComponent(leagueId)}&workspace=activity`, testid: 'hub-activity' }
}

export function dynastyToolLinks(leagueId: string): HubLink[] {
  const id = encodeURIComponent(leagueId)
  return [
    { label: 'Supplemental draft', description: 'An extra draft from free agents: rookies and prospects by default.', href: `/league/${id}/supplemental-draft/setup`, testid: 'hub-dynasty-supplemental' },
    { label: 'Dispersal draft', description: 'An orphaned team’s players and picks, drafted by the other teams.', href: `/league/${id}/dispersal-draft/setup`, testid: 'hub-dynasty-dispersal' },
    { label: 'Dynasty War Room', description: 'Contend or rebuild, trade targets, aging risk and your picks.', href: `/league/${id}?view=war_room`, testid: 'hub-dynasty-war-room' },
  ]
}

/**
 * A Survivor league's game, run from the one Commissioner Hub (2026-12-02): the Survivor home's "Commissioner hub"
 * button opens this tab now, and these rows lead into the island's own tools. Its rules are League Setup's
 * "Survivor Rules" card; these are the live game: councils, challenges, exile and the jury.
 */
export function survivorToolLinks(leagueId: string): HubLink[] {
  const id = encodeURIComponent(leagueId)
  return [
    { label: 'Command center', description: 'Run the season: tribes, rewards, conduct, idols and fixes.', href: `/survivor/${id}/commissioner`, testid: 'hub-survivor-command' },
    { label: 'Tribal Council', description: 'Votes, deadlines and results.', href: `/survivor/${id}/tribal`, testid: 'hub-survivor-tribal' },
    { label: 'Challenges', description: 'This week\u2019s challenges and immunity.', href: `/survivor/${id}/challenges`, testid: 'hub-survivor-challenges' },
    { label: 'Exile Island', description: 'The side competition for voted-out managers.', href: `/survivor/${id}/exile`, testid: 'hub-survivor-exile' },
    { label: 'Jury & finale', description: 'The jury phase and the final vote.', href: `/survivor/${id}/jury`, testid: 'hub-survivor-jury' },
  ]
}

/**
 * A Zombie league's game, run from the one Commissioner Hub (2026-12-02): each row opens its tool in place
 * (`zombie-tools:<view>`). They lived in the Zombie app's "Commissioner" pop-up, /zombie/[id]/settings and
 * /league/[id]/zombie-commissioner. Its rules are League Setup's "Zombie Rules" card.
 */
export function zombieToolLinks(inUniverse: boolean): HubLink[] {
  return [
    { label: 'Weekly status', description: 'Who turned, what settled, and anything held for you.', panel: 'zombie-tools:status', testid: 'hub-zombie-status' },
    { label: 'Weekly updates', description: 'The week\u2019s story, posted to the league.', panel: 'zombie-tools:updates', testid: 'hub-zombie-updates' },
    { label: 'Automation', description: 'What runs on its own, and when.', panel: 'zombie-tools:automation', testid: 'hub-zombie-automation' },
    { label: 'Overrides', description: 'Pause the league, fix an infection, or release a held week.', panel: 'zombie-tools:overrides', testid: 'hub-zombie-overrides' },
    { label: 'Audit log', description: 'Every infection, item and override, in order.', panel: 'zombie-tools:audit', testid: 'hub-zombie-audit' },
    { label: 'Paid or free', description: 'Whether this league plays for money.', panel: 'zombie-tools:paid', testid: 'hub-zombie-paid' },
    ...(inUniverse ? [{ label: 'Universe', description: 'The Zombie universe this league plays in.', panel: 'zombie-tools:universe', testid: 'hub-zombie-universe' }] : []),
  ]
}

/** An imported league's Commissioner Hub: the league page's own tabs, and the Intelligence Hub. */
export function IMPORTED_TOOL_LINKS(leagueId: string, kind?: HubKind): HubLink[] {
  const id = encodeURIComponent(leagueId)
  // A league with no bracket (Guilly, Survivor, Big Brother) is never told it has playoffs or seeds.
  const noBracket = kind != null && NO_PLAYOFF_KINDS.has(kind)
  return [
    { label: 'Trade review', description: 'Approve or reject pending trades.', tab: 'trades', href: `/league/${id}?view=trades`, testid: 'hub-tool-trades' },
    { label: 'Waivers', description: 'Claims, free agents and the waiver order.', tab: 'waivers', href: `/league/${id}?view=waivers`, testid: 'hub-tool-waivers' },
    { label: 'Draft room', description: 'The draft, and its controls while it runs.', tab: 'draft', href: `/league/${id}?view=draft`, testid: 'hub-tool-draft' },
    { label: noBracket ? 'Standings' : 'Standings & playoffs', description: noBracket ? 'Who is still in, and who is out.' : 'Seeds and the bracket.', tab: 'standings', href: `/league/${id}?view=standings`, testid: 'hub-tool-standings' },
    { label: 'League chat', description: 'Announcements and messages to the league.', tab: 'league_chat', href: `/league/${id}?view=league_chat`, testid: 'hub-tool-chat' },
    { label: 'League Intelligence Hub', description: 'How every team is built, and where the league is heading.', href: `/league/${id}/intelligence`, testid: 'hub-tool-intelligence' },
  ]
}

const LEAGUE_SKIN_LINK: HubLink = { label: 'League skin', description: 'Pick the look everyone in the league sees.', panel: 'skin', testid: 'hub-league-skin' }
/** An imported league has no skin editor: its picker is in the League skin card, so the row goes there. */
const IMPORTED_SKIN_LINK: HubLink = { ...LEAGUE_SKIN_LINK, hubCard: { tab: 'setup', card: 'skin' }, href: '#af-lsh-skin' }
const LEAGUE_CHIMMY_LINK: HubLink = { label: 'Chimmy helpers', description: 'Chimmy’s helpers for managers, and what Chimmy watches for you.', panel: 'ai', testid: 'hub-league-chimmy' }

/** A link the AllFantasy option rows already open (same editor) is not listed twice. */
export function withoutAfDuplicates(links: HubLink[], options: HubAfOption[] | undefined): HubLink[] {
  if (!options?.length) return links
  const taken = new Set(options.flatMap((o) => [o.panel, o.href].filter(Boolean) as string[]))
  return links.filter((l) => !taken.has((l.panel ?? l.href) as string))
}

const TASK_DOT: Record<TaskCard['severity'], string> = { bad: 'var(--lsh-tag-bad)', warn: 'var(--lsh-tag-warn)', info: 'var(--lsh-tag-info)' }

/**
 * AllFantasy options as rows: the value, what it means, and the editor that changes it. `canOpen` hides
 * the editor for a viewer who cannot change it. Listed in League Setup only (2026-12-01).
 */
function AfOptionRows({ options, cb, canOpen }: { options: HubAfOption[]; cb: HubCallbacks; canOpen: boolean }) {
  const { t } = useT()
  return (
    <div className="af-lsh-list" data-testid="af-options">
      {options.map((o) => (
        <div key={o.key} className="af-lsh-row" data-af-option="" data-testid={`af-option-${o.key}`}>
          <div className="af-lsh-row-copy" style={{ flex: '1 1 auto' }}>
            <span>{t(o.label)}</span>
            <span>{t(o.description)}</span>
          </div>
          <strong className="af-lsh-af-value">{t(o.value)}</strong>
          {!canOpen ? null : o.href ? (
            <a className="af-lsh-btn" data-size="sm" href={o.href} data-testid={`af-option-open-${o.key}`}>{t('Open')}</a>
          ) : o.panel ? (
            <button type="button" className="af-lsh-btn" data-size="sm" onClick={() => cb.onOpenEditor(o.panel as string)} data-testid={`af-option-open-${o.key}`}>{t('Open')}</button>
          ) : null}
        </div>
      ))}
    </div>
  )
}

/** Each tool's icon, so a commissioner finds a row by its mark before reading it (Sleeper's settings list). */
const HUB_LINK_ICON: Record<string, LucideIcon> = {
  'hub-edit-lineups': ClipboardList,
  'hub-lock-roster': Lock,
  'hub-member-settings': UserCog,
  'hub-co-commissioners': Crown,
  'hub-score-adjustments': Scale,
  'hub-dues': Coins,
  'hub-settings-lock': LockKeyhole,
  'hub-edit-schedule': CalendarDays,
  'hub-divisions': Network,
  'hub-rivalry-open': Flame,
  'hub-playoffs': Trophy,
  'hub-league-chimmy': Sparkles,
  'hub-draft': Users,
  'hub-more-trade-rules': ArrowLeftRight,
  'hub-team-settings': Palette,
  'hub-league-skin': Paintbrush,
  'hub-previous-leagues': History,
  'hub-activity': Activity,
  'hub-dynasty-supplemental': UserPlus,
  'hub-dynasty-dispersal': Shuffle,
  'hub-dynasty-war-room': Swords,
  'hub-dynasty-health': HeartPulse,
  'hub-tool-trades': ArrowLeftRight,
  'hub-tool-waivers': Users,
  'hub-tool-draft': ClipboardList,
  'hub-tool-standings': Trophy,
  'hub-tool-chat': Sparkles,
  'hub-tool-intelligence': Activity,
}

/**
 * The hub's tools as one tappable row each — icon, name, one muted line, chevron — the way Sleeper's
 * commissioner settings read (owner report, 2026-11-28: the hub "looks like code, not ready for users").
 * It used to be a title, a sentence and a separate "Open" pill per row; on a phone the pills formed a
 * column under the floating chat buttons, and every row read as a form. The whole row is the button now.
 */
function HubLinks({ links, cb }: { links: HubLink[]; cb: HubCallbacks }) {
  const { t } = useT()
  return (
    <div className="af-lsh-list" data-variant="nav">
      {links.map((l) => {
        const Icon = HUB_LINK_ICON[l.testid] ?? Settings2
        const body = (
          <>
            <span className="af-lsh-nav-icon" aria-hidden><Icon size={18} strokeWidth={2} /></span>
            <span className="af-lsh-row-copy">
              <span>{t(l.label)}</span>
              <span>{t(l.description)}</span>
            </span>
            <ChevronRight className="af-lsh-nav-chevron" size={18} aria-hidden />
          </>
        )
        if (l.hubCard && cb.onOpenHubCard) {
          const target = l.hubCard
          return <button key={l.testid} type="button" className="af-lsh-row af-lsh-nav" onClick={() => cb.onOpenHubCard?.(target.tab, target.card)} data-testid={l.testid}>{body}</button>
        }
        if (l.tab && cb.onOpenTab) {
          const tab = l.tab
          return <button key={l.testid} type="button" className="af-lsh-row af-lsh-nav" onClick={() => cb.onOpenTab?.(tab)} data-testid={l.testid}>{body}</button>
        }
        return l.href ? (
          <a key={l.testid} className="af-lsh-row af-lsh-nav" href={l.href} data-testid={l.testid}>{body}</a>
        ) : (
          <button key={l.testid} type="button" className="af-lsh-row af-lsh-nav" onClick={() => cb.onOpenEditor(l.panel as string)} data-testid={l.testid}>{body}</button>
        )
      })}
    </div>
  )
}

const TASK_TAG: Record<TaskCard['severity'], string> = { bad: 'Urgent', warn: 'Soon', info: 'Suggestion' }

/**
 * One thing that needs the commissioner: a severity tag, the title, at most two lines of detail (the
 * rest on tap), and the action as a real button under it — not a dot and an "Open" pill beside a
 * paragraph (owner report, 2026-11-28).
 */
function TaskRow({ card, leagueId }: { card: TaskCard; leagueId: string }) {
  const { t } = useT()
  const [more, setMore] = useState(false)
  const long = (card.detail?.length ?? 0) > 120
  return (
    <div className="af-lsh-task" data-testid="hub-task" data-severity={card.severity}>
      <div className="af-lsh-task-top">
        <span className="af-lsh-task-tag" style={{ color: TASK_DOT[card.severity], borderColor: TASK_DOT[card.severity] }}>{t(TASK_TAG[card.severity])}</span>
      </div>
      <strong className="af-lsh-task-title">{card.title}</strong>
      {card.detail ? (
        <p className="af-lsh-task-detail" data-clamped={long && !more ? 'true' : undefined}>
          {card.detail}
        </p>
      ) : null}
      {long ? (
        <button type="button" className="af-lsh-task-more" onClick={() => setMore((v) => !v)} aria-expanded={more}>
          {t(more ? 'Show less' : 'Show more')}
        </button>
      ) : null}
      {card.action ? (
        <a
          className="af-lsh-btn"
          // Only the urgent card's action is the bright button; three in a row read as one shout.
          data-variant={card.severity === 'bad' ? 'primary' : undefined}
          href={card.action.href}
          {...(card.action.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
        >
          {card.action.label || t('Open')}
        </a>
      ) : null}
      {card.settle ? <TaskSettle leagueId={leagueId} settle={card.settle} title={card.title} className="af-lsh-task-more" /> : null}
    </div>
  )
}

const GROUP_KIND_TEXT: Record<ConnectedGroup['kind'], { banner: string; hub: string; ownerOnly: string }> = {
  survivor: { banner: 'Main Island and Exile Island share one season.', hub: 'Open the Survivor commissioner page', ownerOnly: '' },
  tournament: { banner: 'This league is one of a tournament’s leagues.', hub: 'Open the tournament hub', ownerOnly: 'Only the tournament’s commissioner can schedule every draft at once.' },
  zombie: { banner: 'This league is one of a Zombie universe’s leagues.', hub: 'Open the universe hub', ownerOnly: 'Only the universe’s commissioner can schedule every draft at once.' },
}

const GROUP_STATUS: Record<string, string> = {
  setup: 'Setting up', forming: 'Forming', pre_draft: 'Before the draft', drafting: 'Drafting', draft: 'Drafting',
  in_season: 'In season', active: 'In season', playoffs: 'Playoffs', complete: 'Finished', completed: 'Finished', archived: 'Archived',
}

export function groupStatus(raw: string | null): string | null {
  if (!raw) return null
  return GROUP_STATUS[raw.toLowerCase()] ?? raw.replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase())
}

/**
 * Connected leagues (owner's page review #16, Phase C4): every league that shares one game with this one,
 * where each stands, and the one decision that spans them — every draft at once — for the group's owner.
 * Everything else about the group stays on its own hub, linked at the bottom.
 */
export function ConnectedLeaguesDialog({ group, cb, onClose }: { group: ConnectedGroup; cb: HubCallbacks; onClose: () => void }) {
  const { t, lang } = useT()
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const [when, setWhen] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const text = GROUP_KIND_TEXT[group.kind]
  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const fmt = (v: string | null) => {
    if (!v) return null
    const d = new Date(v)
    return Number.isNaN(d.getTime()) ? null : d.toLocaleString(lang === 'es' ? 'es-US' : 'en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  }
  const schedule = async () => {
    if (!when || !cb.onScheduleConnectedDrafts) return
    const d = new Date(when)
    if (Number.isNaN(d.getTime())) return
    setBusy(true)
    setNote(null)
    const error = await cb.onScheduleConnectedDrafts(d.toISOString())
    setBusy(false)
    setNote(error ? { tone: 'error', text: error } : { tone: 'ok', text: 'Every draft is set for that time.' })
  }
  return (
    <div className="af-lsh-modal-backdrop" onClick={onClose} data-testid="connected-leagues-backdrop">
      <div className="af-lsh-modal" role="dialog" aria-modal="true" aria-labelledby="af-lsh-connected-title" onClick={(e) => e.stopPropagation()} data-testid="connected-leagues-dialog">
        <div className="af-lsh-card-head">
          <div>
            <h2 id="af-lsh-connected-title">{t('Connected leagues')}</h2>
            <p>{group.name} · {t(text.banner)}</p>
          </div>
          <button ref={closeRef} type="button" className="af-lsh-btn" data-size="sm" data-variant="ghost" onClick={onClose} aria-label={t('Close')}>×</button>
        </div>
        <div className="af-lsh-list">
          {group.leagues.map((l, i) => {
            const status = groupStatus(l.status)
            const draft = fmt(l.draftAt)
            return (
              <div key={l.leagueId ?? `slot-${i}`} className="af-lsh-row" data-testid="connected-league">
                <div className="af-lsh-row-copy" style={{ flex: '1 1 auto' }}>
                  <span>
                    {l.name}
                    {l.current ? <span className="af-lsh-af-tag">{t('This league')}</span> : null}
                  </span>
                  <span>{[l.role ? t(l.role) : null, status ? t(status) : null, draft ? `${t('Draft')} ${draft}` : null].filter(Boolean).join(' · ')}</span>
                </div>
                {l.leagueId && !l.current ? <a className="af-lsh-btn" data-size="sm" href={`/league/${encodeURIComponent(l.leagueId)}`}>{t('Open')}</a> : null}
              </div>
            )
          })}
        </div>
        {group.draftSchedule ? (
          <div className="af-lsh-modal-section" data-testid="connected-schedule">
            <strong>{t('Schedule every draft at once')}</strong>
            <span>{t('Every league above drafts at the same time. You can still change one league’s draft from that league.')}</span>
            <div className="af-lsh-modal-row">
              <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} aria-label={t('Draft time')} className="af-lsh-input" data-testid="connected-schedule-when" />
              <button type="button" className="af-lsh-btn" data-variant="primary" disabled={!when || busy} onClick={() => void schedule()} data-testid="connected-schedule-save">
                {t(busy ? 'Saving…' : 'Set every draft')}
              </button>
            </div>
            {note ? <p className="af-lsh-note" data-tone={note.tone} role={note.tone === 'error' ? 'alert' : 'status'}>{t(note.text)}</p> : null}
          </div>
        ) : !group.isGroupOwner && text.ownerOnly ? (
          <p className="af-lsh-empty" data-testid="connected-owner-only">{t(text.ownerOnly)}</p>
        ) : null}
        <div className="af-lsh-modal-foot">
          <a className="af-lsh-btn" href={group.hubHref} data-testid="connected-hub-link">{t(text.hub)}</a>
        </div>
      </div>
    </div>
  )
}

/** The four sections behind the "this week" list (2026-12-05, simplify plan Phase 3 — the approved mockup). */
type HubDoorId = 'automations' | 'managers' | 'rules' | 'reports'
const HUB_DOOR_IDS: readonly HubDoorId[] = ['automations', 'managers', 'rules', 'reports']

/**
 * One section of the Commissioner Hub: a single row that opens to its cards. Folded the same way in every layout,
 * Sleeper's included, because it is the page's structure rather than a card's.
 */
function HubDoor({ id, title, open, onToggle, children }: { id: HubDoorId; title: string; open: boolean; onToggle: (open: boolean) => void; children: ReactNode }) {
  return (
    <details
      className="af-lsh-door"
      id={`af-lsh-door-${id}`}
      data-door={id}
      data-testid={`hub-door-${id}`}
      open={open || undefined}
      onToggle={(e) => {
        const next = (e.currentTarget as HTMLDetailsElement).open
        if (next !== open) onToggle(next)
      }}
    >
      <summary className="af-lsh-door-head">
        <span>{title}</span>
      </summary>
      <div className="af-lsh-door-body">{children}</div>
    </details>
  )
}

/** "Mike, Jess and Big Sal" — three names at most, then "and 2 more". */
function managerNames(names: string[], t: (s: string) => string): string {
  const shown = names.slice(0, 3)
  const rest = names.length - shown.length
  if (rest > 0) return `${shown.join(', ')} ${t('and')} ${rest} ${t('more')}`
  if (shown.length <= 1) return shown.join('')
  return `${shown.slice(0, -1).join(', ')} ${t('and')} ${shown[shown.length - 1]}`
}

function CommissionerHubTab({ data, cb, slots }: { data: HubViewData; cb: HubCallbacks; slots?: HubSlots }) {
  const { t, lang } = useT()
  const [showAll, setShowAll] = useState(false)
  const [groupOpen, setGroupOpen] = useState(false)
  const [doors, setDoors] = useState<ReadonlySet<HubDoorId>>(() => new Set())
  /** The managers League health lists, read with it (hub/hubHealthFetch shares the request): the list's first row. */
  const [needManagers, setNeedManagers] = useState<string[] | undefined>(undefined)
  const [opsOpen, setOpsOpen] = useState<LeagueOpsView | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const inlineCard = useContext(HubInline)?.open?.card ?? null
  const tasks = data.commissionerTasks
  const taskCount = tasks ? tasks.cards.length + tasks.overflow.length : 0
  const hasHealth = Boolean(slots?.leagueHealth)
  /*
   * ONE layout for every league (owner, 2026-12-02: "all league settings should look exactly the same outside of league
   * specific changes"), in the shape of the approved Phase 3 mockup (2026-12-05):
   *
   *   1. one-off cards: connected leagues, undo the switch, waiting to join, the 5 setup decisions, switch to AllFantasy
   *   2. "N things this week" — the one to-do list: the managers who need you (from League health) and the tasks, this
   *      week's format jobs among them (lib/core-app/commissioner/tasks.ts), then what AllFantasy did this week
   *   3. four sections, each one row until opened:
   *      What runs itself · N on — every chore AllFantasy does here, with its switch (hub/RunsItself)
   *      Managers and who can run the league — League health, Member Settings, autopilot and open seats
   *      Rules and settings — schedule, waivers, draft, the format's own card, reminders, AllFantasy Commissioner,
   *        Rivalry Week, League Chimmy; for an imported league its host and the league page's tools
   *      Reports and history — the weekly recap, disputes and the activity log
   *
   * Only what the league type changes differs; the order and the look do not.
   */
  const imported = Boolean(data.importedFrom)
  const piratePolicy = (data.kind === 'pirate' || data.pirateVariant) && data.kind !== 'best_ball' && !imported && data.canEdit
  const focusedDynasty = data.kind === 'dynasty' && !imported
  // Guillotine has no head-to-head games — the lowest score is chopped — so there is no schedule to randomize or edit
  // and no week to pair rivals in (owner, 2026-12-02). Every other format plays matchups.
  const headToHead = !data.roto && !NO_MATCHUP_KINDS.has(data.kind)
  const opsViews = leagueOpsViewsFor(data.importedFrom ?? null, opsExtrasOf(data.opsData ?? null))
  const has = (views: readonly LeagueOpsView[]) => views.some((v) => opsViews.includes(v))
  const MANAGER_OPS: readonly LeagueOpsView[] = ['autopilot', 'listing']
  const RULE_OPS: readonly LeagueOpsView[] = ['deadlines', 'integrity', 'public', 'template', 'budget', 'rollover']
  const REPORT_OPS: readonly LeagueOpsView[] = ['recap', 'disputes']
  const liveTools = Boolean(cb.onRefreshCommissionerQueue)
  /** Read once for both halves: what AllFantasy did this week, and the switches. A fixture preview brings its own. */
  const runs = useRunsItself(data.leagueId, liveTools, data.runsItself)
  const headings = useMessages(runsItselfHeadings)
  /** A block starts fresh when the league changes. Named, because two neighbours with one key leave copies on the page. */
  const fresh = (block: string) => `${block}:${data.leagueId}`
  const connectedTools = liveTools ? <HubOperations key={fresh('connected')} leagueId={data.leagueId} panel="connected" onUpdated={cb.onRefreshCommissionerQueue} /> : null

  useEffect(() => {
    if (!hasHealth) return
    let live = true
    void readHealthSummary(data.leagueId).then((v) => {
      if (!live) return
      // The same rule as the League health card's "N managers need you": in season, once managers were read, six at most.
      setNeedManagers(v && v.phase !== 'not_in_season' && v.managersRead ? (v.managers ?? []).slice(0, 6).map((m) => m.name) : [])
    })
    return () => {
      live = false
    }
  }, [data.leagueId, hasHealth])

  // Rule 4 of the simplify plan: a section the commissioner opened "stays open for them next time" — on this device,
  // per league. Only their own taps are remembered; a jump link or an editor opening a section is not a choice.
  const doorsKey = `af-hub-doors:${data.leagueId}`
  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(doorsKey) ?? '[]') as unknown
      if (Array.isArray(saved)) {
        const ids = saved.filter((v): v is HubDoorId => HUB_DOOR_IDS.includes(v as HubDoorId))
        if (ids.length) setDoors((prev) => new Set([...prev, ...ids]))
      }
    } catch {
      // Storage blocked or unreadable: every section starts closed.
    }
  }, [doorsKey])
  const openDoor = (id: HubDoorId) => setDoors((prev) => (prev.has(id) ? prev : new Set([...prev, id])))
  const setDoor = (id: HubDoorId, open: boolean) =>
    setDoors((prev) => {
      const next = new Set(prev)
      if (open) next.add(id)
      else next.delete(id)
      try {
        const saved = new Set((JSON.parse(window.localStorage.getItem(doorsKey) ?? '[]') as HubDoorId[]).filter((v) => HUB_DOOR_IDS.includes(v)))
        if (open) saved.add(id)
        else saved.delete(id)
        window.localStorage.setItem(doorsKey, JSON.stringify([...saved]))
      } catch {
        // Not remembered, but the section still opens.
      }
      return next
    })
  /** Open the section holding `#target` (a jump link, or an editor opened from outside it), then show it. */
  const reveal = (targetId: string, scroll: boolean) => {
    const el = typeof document !== 'undefined' ? document.getElementById(targetId) : null
    const door = el?.closest<HTMLElement>('[data-door]')?.dataset.door as HubDoorId | undefined
    if (!el || !rootRef.current?.contains(el)) return
    if (door) openDoor(door)
    const more = el.closest<HTMLDetailsElement>('details[data-testid="dynasty-commissioner-more"]')
    if (more) more.open = true
    if (scroll) requestAnimationFrame(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }
  // An old link to a card (`#af-lsh-health`, `#af-lsh-members`) still lands on it.
  useEffect(() => {
    const onHash = () => {
      const id = window.location.hash.slice(1)
      if (id.startsWith('af-lsh-')) reveal(id, true)
    }
    onHash()
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // An editor opened in a card inside a closed section opens the section.
  useEffect(() => {
    if (inlineCard) reveal(`af-lsh-${inlineCard}`, false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inlineCard])

  const managersCount = needManagers?.length ?? 0
  const total = taskCount + (managersCount > 0 ? 1 : 0)
  const listLoading = total === 0 && (tasks === undefined || (hasHealth && needManagers === undefined))

  const zombieCard = data.kind === 'zombie' && !imported ? (
    <Card id="zombie" title="Zombie" sub="Run the outbreak: the weekly status, updates, overrides and the audit log.">
      <HubLinks links={zombieToolLinks(data.connected?.kind === 'zombie')} cb={cb} />
    </Card>
  ) : null
  const survivorCard = data.kind === 'survivor' && !imported ? (
    <Card id="survivor" title="Survivor island" sub="Run the game: councils, challenges, exile and the jury.">
      <HubLinks links={survivorToolLinks(data.leagueId)} cb={cb} />
    </Card>
  ) : null
  // A league of a tournament (2026-12-02): the tournament's rules in place, and its board. The rules belong to the
  // tournament, so only its commissioner edits them; the editor says so to anyone else.
  const tournamentCard = data.connected?.kind === 'tournament' && !imported ? (
    <Card id="tournament" title="Tournament" sub={`Run ${data.connected.name}: who advances, the bubble and the conferences.`}>
      <HubLinks
        links={[
          { label: 'Tournament rules', description: 'Who advances from each league and conference, and the bubble round.', panel: 'tournament-rules', testid: 'hub-tournament-rules' },
          { label: 'Tournament board', description: 'Every league’s standings and the line, in one place.', href: data.connected.hubHref, testid: 'hub-tournament-board' },
        ]}
        cb={cb}
      />
    </Card>
  ) : null
  const dynastyCard = data.dynastyTools ? (
    <Card id="dynasty" title="Dynasty tools" sub="Extra drafts, the War Room and league health.">
      <HubLinks links={dynastyToolLinks(data.leagueId)} cb={cb} />
    </Card>
  ) : null
  return (
    // `display: contents` keeps the cards direct items of `.af-lsh-stack`, so they get its gap.
    <div ref={rootRef} data-testid="league-settings-hub-commissioner" data-layout={imported ? 'imported' : 'native'} style={{ display: 'contents' }}>
      {/* The one to-do list leads (simplify plan Phase 3, 2026-12-05): League health's "who needs you" is its first row. */}
      <Card
        id="needs"
        title="Needs you now"
        sub={total === 1 ? '1 thing this week' : total > 1 ? `${total} ${t('things this week')}` : undefined}
      >
        {listLoading ? (
          <Loading lines={2} />
        ) : tasks === null && managersCount === 0 ? (
          <p className="af-lsh-empty">{t('Could not load what needs you. Try again in a minute.')}</p>
        ) : total === 0 ? (
          <p className="af-lsh-empty" data-testid="hub-tasks-empty">{t('Nothing needs you right now.')}</p>
        ) : (
          <div className="af-lsh-list">
            {managersCount > 0 && needManagers ? (
              <div className="af-lsh-task" data-testid="hub-task-managers" data-severity="warn">
                <strong className="af-lsh-task-title">{managersCount === 1 ? t('1 manager needs you') : `${managersCount} ${t('managers need you')}`}</strong>
                <p className="af-lsh-task-detail">{managerNames(needManagers, t)}</p>
                <button type="button" className="af-lsh-btn" data-variant="primary" onClick={() => reveal('af-lsh-health', true)} data-testid="hub-task-managers-open">
                  {t('Open')}
                </button>
              </div>
            ) : null}
            {tasks ? tasks.cards.map((c) => <TaskRow key={c.id} card={c} leagueId={data.leagueId} />) : null}
            {tasks && showAll ? tasks.overflow.map((c) => <TaskRow key={c.id} card={c} leagueId={data.leagueId} />) : null}
            {tasks?.overflow.length && !showAll ? (
              <div className="af-lsh-row">
                <button type="button" className="af-lsh-btn" data-size="sm" data-variant="ghost" onClick={() => setShowAll(true)}>
                  {t(`Show ${tasks.overflow.length} more`)}
                </button>
              </div>
            ) : null}
          </div>
        )}
        {liveTools && <HubOperations key={fresh('parity')} leagueId={data.leagueId} panel="parity" onUpdated={cb.onRefreshCommissionerQueue} />}
      </Card>
      {liveTools || data.runsItself ? (
        <Card id="done" title={headings.done}>
          <RunsItselfDone key={fresh('done')} leagueId={data.leagueId} run={runs} />
        </Card>
      ) : null}
      {data.commissionerAgenda && <CommissionerAgenda events={data.commissionerAgenda} language={lang} />}
      {data.connected ? (
        <Card
          id="connected"
          title="Connected leagues"
          sub={GROUP_KIND_TEXT[data.connected.kind].banner}
          action={<button type="button" className="af-lsh-btn" data-variant="primary" data-size="sm" onClick={() => setGroupOpen(true)} aria-label={t('Open connected leagues')} data-testid="connected-open">{t('Open')}</button>}
        >
          <p className="af-lsh-empty" style={{ paddingTop: 0 }}>{data.connected.name} · {t(data.connected.leagues.length === 1 ? '1 league' : `${data.connected.leagues.length} leagues`)}</p>
          {connectedTools}
        </Card>
      ) : null}
      {groupOpen && data.connected ? <ConnectedLeaguesDialog group={data.connected} cb={cb} onClose={() => setGroupOpen(false)} /> : null}
      {slots?.importedCommish ?? null}
      {slots?.nativeUndo ?? null}
      {slots?.joinRequests ?? null}
      {slots?.setupDecisions ?? null}
      {liveTools && <HubFoldOpener />}
      {data.commissionerSnapshot && <CommissionerSnapshot key={fresh('snapshot')} leagueId={data.leagueId} leagueTab {...data.commissionerSnapshot} />}

      <LeagueFinder mode="tools" key={fresh('finder')} onDoor={id => openDoor(id as HubDoorId)} />
      {liveTools || data.runsItself || piratePolicy ? (
        <HubDoor
          id="automations"
          title={runs.view ? `${headings.runs} · ${headings.on(runs.view.on)}` : headings.runs}
          open={doors.has('automations')}
          onToggle={(o) => setDoor('automations', o)}
        >
          {piratePolicy && doors.has('automations') && <CommissionerLineupPolicy key={fresh('policy')} leagueId={data.leagueId} />}
          {liveTools || data.runsItself ? (
            <section className="af-lsh-card" id="af-lsh-automations" aria-label={headings.runs}>
              <RunsItselfChores
                key={fresh('runs')}
                run={runs}
                onChanged={cb.onRefreshCommissionerQueue}
                onOptions={(chore) => {
                  if (!chore.options?.includes('#af-lsh-ops')) return false
                  setOpsOpen('autopilot')
                  reveal('af-lsh-ops', true)
                  return true
                }}
              />
            </section>
          ) : null}
        </HubDoor>
      ) : null}

      <HubDoor id="managers" title={t('Managers and who can run the league')} open={doors.has('managers')} onToggle={(o) => setDoor('managers', o)}>
        {slots?.leagueHealth ?? null}
        {liveTools && <HubOperations key={fresh('activity')} leagueId={data.leagueId} panel="activity" onUpdated={cb.onRefreshCommissionerQueue} />}
        {imported ? null : (
          <Card id="members" title="Member Settings" sub="Pick a team: lock its roster, edit its lineup and record, add or drop players.">
            <CommissionerMemberTools leagueId={data.leagueId} onOpenEditor={cb.onOpenEditor} />
          </Card>
        )}
        {has(MANAGER_OPS) ? (
          // Keeps the `ops` id of the "League care" card it came out of, so old jump links land here.
          <Card id="ops" title="Autopilot and open seats" sub="Step in for quiet managers, and list open seats so new ones find the league.">
            <LeagueOpsList leagueId={data.leagueId} importedFrom={data.importedFrom ?? null} data={data.opsData ?? null} only={MANAGER_OPS} openView={opsOpen} />
          </Card>
        ) : null}
      </HubDoor>

      {focusedDynasty ? dynastyCard : null}
      <LeagueMore enabled={focusedDynasty} testId="dynasty-commissioner-more" label={t('More commissioner settings')}>
        <HubDoor id="rules" title={t('Rules and settings')} open={doors.has('rules')} onToggle={(o) => setDoor('rules', o)}>
          {imported ? (
            <>
              {slots?.importedHost ?? null}
              <Card id="tools" title="League tools" sub="Review trades and waivers, run the draft and talk to the league.">
                <HubLinks links={IMPORTED_TOOL_LINKS(data.leagueId, data.kind)} cb={cb} />
              </Card>
            </>
          ) : (
            <>
              {headToHead ? (
                <Card id="schedule" title="Schedule and Line-ups" sub="Randomize the season, or set who plays whom in any week.">
                  <div className="af-lsh-card-body" data-testid="hub-schedule-tools">
                    <ScheduleToolsCard leagueId={data.leagueId} />
                  </div>
                </Card>
              ) : null}
              <Card id="waiverrun" title="Waivers" sub="Run the waiver pass now instead of waiting for the next scheduled run, or pause claims.">
                <div className="af-lsh-card-body" data-testid="hub-waiver-run">
                  {/* Its pale amber is drawn for a dark page: the editors' own colour bridge makes it follow the theme. */}
                  <div className="af-core af-lsh-core-host af-league-admin min-w-0">
                    <CommissionerWaiverControls leagueId={data.leagueId} />
                  </div>
                </div>
              </Card>
              <Card id="draftreset" title="Draft">
                <ResetDraftAction leagueId={data.leagueId} />
              </Card>
            </>
          )}
          {liveTools && <HubOperations key={fresh('integrity')} leagueId={data.leagueId} panel="integrity" onUpdated={cb.onRefreshCommissionerQueue} />}
          {!data.connected && connectedTools}
          {survivorCard}
          {zombieCard}
          {tournamentCard}
          {!focusedDynasty ? dynastyCard : null}
          {has(RULE_OPS) ? (
            <Card id="opsrules" title="Reminders and next season" sub="Deadline reminders, lineup checks, public standings and rolling the league over.">
              <LeagueOpsList leagueId={data.leagueId} importedFrom={data.importedFrom ?? null} data={data.opsData ?? null} only={RULE_OPS} testId="hub-league-ops-rules" />
            </Card>
          ) : null}
          {imported ? (
            slots?.leagueSkin || slots?.commissionerOs ? (
              <Card id="afcommish" title="AllFantasy Commissioner" sub="Tools only AllFantasy has.">
                {slots.leagueSkin ? <HubLinks links={[IMPORTED_SKIN_LINK]} cb={cb} /> : null}
                {slots.commissionerOs ?? null}
              </Card>
            ) : null
          ) : (
            <Card id="afcommish" title="AllFantasy Commissioner" sub="Tools only AllFantasy has.">
              {/* Lock a roster stays listed here too: inside Member Settings it was not found (owner, 2026-12-01). */}
              {/* Score adjustments are per matchup, and a Guilly league has none. */}
              <HubLinks links={SEASON_LINKS.filter((l) => l.testid !== 'hub-edit-lineups' && (headToHead || l.testid !== 'hub-score-adjustments'))} cb={cb} />
              <HubLinks links={SCHEDULE_LINKS.filter((l) => l.testid !== 'hub-edit-schedule')} cb={cb} />
              <HubLinks links={[LEAGUE_SKIN_LINK]} cb={cb} />
              {slots?.commissionerOs ?? null}
            </Card>
          )}
          {imported ? null : (
            <>
              {headToHead ? (
                <Card id="rivalry" title="Rivalry Week" sub="Pick a week and pair each team with its biggest rival.">
                  {slots?.rivalryWeek ?? <HubLinks links={[{ label: 'Set up Rivalry Week', description: 'Preview the pairs, then apply them to that week.', panel: 'commissioner-tools:edit-schedule', testid: 'hub-rivalry-open' }]} cb={cb} />}
                </Card>
              ) : null}
            </>
          )}
          {(!imported || liveTools) && <LeagueChimmyCard cb={cb} slots={slots} imported={imported} commissionerLeagueId={liveTools ? data.leagueId : undefined} />}
        </HubDoor>

        <HubDoor id="reports" title={t('Reports and history')} open={doors.has('reports')} onToggle={(o) => setDoor('reports', o)}>
          <Card id="reports" title="Recaps, disputes and activity" sub="The weekly recap, disputes, and everything that changed in the league.">
            <HubLinks links={[{ label: 'Season recaps', description: 'See the final standings and season awards.',
              href: `/league/${encodeURIComponent(data.leagueId)}?view=history`, testid: 'hub-season-recaps' },
              // The league's own handbook: written here, read by every member in the Record Book.
              ...(slots?.leagueDocs ? [{ label: 'League docs and lore', description: 'Write the league’s rules and stories once. Every member can read them.',
                hubCard: { tab: 'record' as const, card: 'league-docs' }, href: '#af-lsh-league-docs', testid: 'hub-league-docs-link' }] : [])]} cb={cb} />
            {has(REPORT_OPS) ? (
              <LeagueOpsList leagueId={data.leagueId} importedFrom={data.importedFrom ?? null} data={data.opsData ?? null} only={REPORT_OPS} testId="hub-league-ops-reports" />
            ) : null}
            {/* The activity log is AllFantasy's own; an imported league's lives on its host. */}
            {imported ? null : <HubLinks links={[activityLink(data.leagueId)]} cb={cb} />}
          </Card>
        </HubDoor>
      </LeagueMore>
    </div>
  )
}

/**
 * League Chimmy (2026-12-01): the helpers link that sat in "League options", and the Storyline panel, as one
 * card. It keeps the `storyline` id so old jump links still land on it.
 */
function LeagueChimmyCard({ cb, slots, fold, imported, commissionerLeagueId }: { cb: HubCallbacks; slots?: HubSlots; fold?: 'open' | 'closed'; imported?: boolean; commissionerLeagueId?: string }) {
  const { t } = useT()
  return (
    <Card id="storyline" fold={fold} title="League Chimmy" sub="What Chimmy does for your managers, and how it tells your season.">
      {!imported && <HubLinks links={[LEAGUE_CHIMMY_LINK]} cb={cb} />}
      {commissionerLeagueId && <CommissionerChimmy key={commissionerLeagueId} leagueId={commissionerLeagueId} />}
      {slots?.storyline ?? <p className="af-lsh-empty">{t('Storyline loads here on the league page.')}</p>}
    </Card>
  )
}

/* ---------------------------------------------------------------- My tab */

function MyTab({ data, cb, slots }: { data: HubViewData; cb: HubCallbacks; slots?: HubSlots }) {
  const { t } = useT()
  // Redraft's Sleeper layout (owner, 2026-11-28): every notification in view, the manager's own AF choices, and the
  // league-ending actions together at the bottom of My Settings, as Sleeper places them.
  const sleeperLayout = useContext(HubSleeperLayout)
  const [name, setName] = useState<string | null>(null)
  const [status, setStatus] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const current = name ?? data.myTeam?.name ?? ''
  const dirty = name != null && name.trim() !== (data.myTeam?.name ?? '') && name.trim().length > 0

  const save = async () => {
    setSaving(true)
    setStatus(null)
    const err = await cb.onSaveTeamName(current.trim())
    setSaving(false)
    if (err) setStatus({ tone: 'error', text: err })
    else { setStatus({ tone: 'ok', text: 'Team name saved' }); setName(null) }
  }

  const n = data.notifications
  return (
    <>
      <Card id="team" title="My Team">
        <div className="af-lsh-card-body">
          {data.myTeam === undefined ? <Loading lines={2} /> : data.myTeam === null ? (
            <p className="af-lsh-note">{t('You don’t manage a team in this league.')}</p>
          ) : data.importedFrom ? (
            /*
              Read-only for an imported league (2026-11-15): a rename or avatar saved here would never
              reach the host platform, and the next sync would put the old name back. Show it, and say
              where it changes.
            */
            <div className="af-lsh-team" data-testid="lsh-team-mirror">
              <div className="af-lsh-team-avatar" aria-hidden>
                {data.myTeam.avatarUrl ? <img src={data.myTeam.avatarUrl} alt="" /> : initials(data.myTeam.name)}
              </div>
              <div className="af-lsh-field">
                <span className="af-lsh-label">{t('Team Name')}</span>
                <strong className="af-lsh-team-name">{data.myTeam.name}</strong>
                <p className="af-lsh-note" style={{ margin: 0 }}>{t(`Change your team name and avatar on ${data.importedFrom}.`)}</p>
              </div>
            </div>
          ) : (
            <>
              <div className="af-lsh-team">
                <div className="af-lsh-team-avatar" aria-hidden>
                  {data.myTeam.avatarUrl ? <img src={data.myTeam.avatarUrl} alt="" /> : initials(data.myTeam.name)}
                </div>
                <div className="af-lsh-field">
                  <label htmlFor="af-lsh-team-name">{t('Team Name')}</label>
                  <div className="af-lsh-inline">
                    <input id="af-lsh-team-name" className="af-lsh-input" value={current} maxLength={80} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && dirty) void save() }} />
                    <button type="button" className="af-lsh-btn" data-variant="primary" disabled={!dirty || saving} onClick={() => void save()}>{t(saving ? 'Saving…' : 'Save')}</button>
                  </div>
                </div>
                <button type="button" className="af-lsh-btn" onClick={() => cb.onOpenEditor('my-team')}>{t('Change avatar')}</button>
              </div>
              {status ? <p className="af-lsh-note" data-tone={status.tone} role="status">{t(status.text)}</p> : null}
            </>
          )}
        </div>
      </Card>
      {/* Copy league (docs/league-page/COPY_LEAGUES_DESIGN.md): take a real team; renders nothing elsewhere. */}
      {slots?.copyLeague ?? null}

      <Card id="notifications" title="Notifications" sub="What pings you about this league">
        {n === undefined ? <Loading /> : n === null ? (
          <p className="af-lsh-empty">{t('Sign in again to manage notifications.')}</p>
        ) : (
          <>
            <div className="af-lsh-card-flush">
              <div className="af-lsh-row">
                <div className="af-lsh-row-copy">
                  <span>{t('Alerts for this league')}</span>
                  <span>{t('Turn off to silence this league without changing your other leagues')}</span>
                </div>
                <Switch on={n.leagueEnabled} label={t('Alerts for this league')} onChange={cb.onToggleLeagueNotifications} />
              </div>
            </div>
            {/*
              The per-category switches behind one row (2026-11-25, the simplify pass): ~14 rows open on a
              phone, under the one switch most people want here. The row says how many are on.
            */}
            {sleeperLayout ? (
              <GroupGrid
                groups={n.groups.map((g) => ({
                  key: g.key,
                  label: g.label,
                  rows: g.rows.map((r) => ({ key: r.id, label: r.label, description: r.description, value: null, toggle: { field: r.id, on: n.leagueEnabled && n.on[r.id] !== false } })),
                }))}
                canEdit={n.leagueEnabled}
                onToggle={(field, next) => cb.onToggleNotification(field as NotificationCategoryId, next)}
              />
            ) : (
            <details className="af-lsh-subfold" data-testid="league-settings-notification-categories">
              <summary className="af-lsh-row">
                <span className="af-lsh-row-copy">
                  <span>{t('By category')}</span>
                  <span data-testid="league-settings-notification-count">
                    {(() => {
                      const all = n.groups.flatMap((g) => g.rows)
                      const on = n.leagueEnabled ? all.filter((r) => n.on[r.id] !== false).length : 0
                      return `${on} / ${all.length} ${t('on')}`
                    })()}
                  </span>
                </span>
                <span aria-hidden="true" className="af-lsh-subfold-chev">▾</span>
              </summary>
            <GroupGrid
              groups={n.groups.map((g) => ({
                key: g.key,
                label: g.label,
                rows: g.rows.map((r) => ({ key: r.id, label: r.label, description: r.description, value: null, toggle: { field: r.id, on: n.leagueEnabled && n.on[r.id] !== false } })),
              }))}
              canEdit={n.leagueEnabled}
              onToggle={(field, next) => cb.onToggleNotification(field as NotificationCategoryId, next)}
            />
            </details>
            )}
            <p className="af-lsh-empty">
              {t('Delivery channels (push, email, SMS) and quiet hours apply to every league.')} <a href="/settings?tab=notifications">{t('Manage them in account settings')}</a>.
            </p>
          </>
        )}
      </Card>

      {sleeperLayout && data.myTeam && !data.importedFrom && slots?.myDraftMusic ? (
        <Card id="mymusic" title="Draft Room Music" sub="Your commissioner’s playlist, your own station, or none">
          {slots.myDraftMusic}
        </Card>
      ) : null}
      {sleeperLayout && data.myTeam && !data.importedFrom && slots?.myLineupHelp ? (
        <Card id="lineuphelp" title="Automatic Lineup Help" sub="What AllFantasy may change in your lineup for you">
          {slots.myLineupHelp}
        </Card>
      ) : null}

      {sleeperLayout && data.canEdit && !data.importedFrom ? (
        <Card id="divisions" title="Divisions" sub="Update division teams, division names and avatars" action={<EditButton show label="Edit" onClick={() => cb.onOpenEditor('divisions')} />}>
          <div className="af-lsh-card-body">
            <p className="af-lsh-note" style={{ margin: 0 }}>{t('Split the league into divisions, name them and choose who plays in each.')}</p>
          </div>
        </Card>
      ) : null}

      {data.importedFrom ? null : (
      <Card id="leave" title="Leave League">
        <div className="af-lsh-card-body" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 14 }}>
          <span style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--lsh-muted)' }}>
            {t('Are you sure? Your team will be given up and you’ll lose access to this league.')}
            {data.isHeadCommissioner ? ` ${t('Hand the commissioner role to someone else first.')}` : ''}
          </span>
          <button type="button" className="af-lsh-btn" data-variant="danger" disabled={!cb.onLeaveLeague} onClick={cb.onLeaveLeague}>{t('LEAVE LEAGUE')}</button>
        </div>
      </Card>
      )}
      {sleeperLayout && data.isHeadCommissioner && !data.importedFrom ? <DeleteLeagueCard cb={cb} /> : null}
    </>
  )
}

/** Head commissioner only: delete the league for everyone (the editor asks for the league name). */
function DeleteLeagueCard({ cb }: { cb: HubCallbacks }) {
  const { t } = useT()
  return (
    <Card id="delete" title="Delete League">
      <div className="af-lsh-card-body" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 14 }}>
        <span style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--lsh-muted)' }}>
          {t('Removes this league, its draft and its history for every member. You’ll type the league name to confirm.')}
        </span>
        <button type="button" className="af-lsh-btn" data-variant="danger" onClick={() => cb.onOpenEditor('delete-league')} data-testid="league-settings-hub-delete">
          {t('DELETE LEAGUE')}
        </button>
      </div>
    </Card>
  )
}

/* ------------------------------------------------------------- Setup tab */

/** The look the league has now, and the viewer's own switch for skins. The picker shows both while it is open. */
function LeagueSkinRows({ skin }: { skin: HubLeagueSkin }) {
  const { t } = useT()
  const [hidden, setHidden] = useLeagueSkinsHidden()
  if (useContext(HubInline)?.open?.card === 'skin') return null
  return (
    <>
      <div className="af-lsh-row" data-testid="league-settings-skin-now">
        <span className="af-lsh-skin-swatch" style={leagueSkinSwatchStyle(skin.current, skin.art)} aria-hidden />
        <div className="af-lsh-row-copy" style={{ flex: '1 1 auto' }}>
          <span>{skin.current ? LEAGUE_CUSTOM_SKIN_COPY[skin.current].label : t('Standard')}</span>
          <span>{t(skin.current ? 'Everyone in the league sees this look.' : 'The look your league type comes with.')}</span>
        </div>
      </div>
      {/* Every manager's own, on this device: never tied to who may edit the league. */}
      <div className="af-lsh-row">
        <div className="af-lsh-row-copy">
          <span>{t('Show league skins')}</span>
          <span>{t('Only for you, on this device. Turn it off if a skin is hard to read.')}</span>
        </div>
        <Switch on={!hidden} label={t('Show league skins')} onChange={(on) => setHidden(!on)} />
      </div>
    </>
  )
}

/**
 * First, and never folded: at the bottom of General nobody found it (owner, 2026-12-24). An AllFantasy league's picker is
 * one of its editors. An imported league has none, because its rules are the host's, so its picker opens right here.
 */
function LeagueSkinSection({ data, cb, picker }: { data: HubViewData; cb: HubCallbacks; picker?: ReactNode }) {
  const [picking, setPicking] = useState(false)
  const editorOpen = useContext(HubInline)?.open?.card === 'skin'
  if (data.leagueSkin === null) return null
  const imported = Boolean(data.importedFrom)
  const showPicker = imported && picking && picker != null && !editorOpen
  return (
    <Card
      id="skin"
      title="League skin"
      action={
        <EditButton
          show={data.canEdit && (!imported || (picker != null && !editorOpen))}
          label={showPicker ? 'Done' : 'Change skin'}
          onClick={() => (imported ? setPicking(!picking) : cb.onOpenEditor('skin'))}
        />
      }
    >
      {showPicker ? <div className="af-lsh-card-body">{picker}</div> : data.leagueSkin ? <LeagueSkinRows skin={data.leagueSkin} /> : <Loading lines={1} />}
    </Card>
  )
}

function SetupTab({ data, cb, busyField, skinPicker }: { data: HubViewData; cb: HubCallbacks; busyField: string | null; skinPicker?: ReactNode }) {
  const { t, lang } = useT()
  const inlineLayout = useContext(HubSleeperLayout)
  const inline = useContext(HubInline)
  const meta = HUB_KIND_META[data.kind]
  const edit = data.canEdit && !data.importedFrom
  const [cat, setCat] = useState<string | null>(null)
  const scoring = data.scoring
  const activeCat = scoring?.categories.find((c) => c.key === cat) ?? scoring?.categories[0] ?? null
  // Editors only: these rows only open editors. An editor an AllFantasy option row already opens
  // (byes -> Playoffs) is not listed twice.
  const ruleLinks = edit ? withoutAfDuplicates(leagueRuleLinks(data.kind, data.leagueId), data.afOptions) : []

  return (
    <>
      <LeagueSkinSection data={data} cb={cb} picker={skinPicker} />

      <Card id="general" fold="open" title="General Settings" action={<EditButton show={edit} onClick={() => cb.onOpenEditor('general')} />}>
        <div className="af-lsh-card-body" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div className="af-lsh-avatar" aria-hidden>{data.leagueAvatarUrl ? <img src={data.leagueAvatarUrl} alt="" /> : initials(data.leagueName)}</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
            <span style={{ fontSize: 12, color: 'var(--lsh-muted)', fontWeight: 600 }}>{t('League Name')}</span>
            <strong style={{ fontSize: 17 }}>{data.leagueName}</strong>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--lsh-muted)' }}>
              {t('League ID:')} <code style={{ fontSize: 12 }}>{data.leagueId}</code>
              <button type="button" className="af-lsh-btn" data-size="sm" data-variant="ghost" onClick={() => cb.onCopy(data.leagueId)} aria-label={t('Copy league ID')}>{t('Copy')}</button>
            </span>
          </div>
        </div>
        {data.general === undefined ? <Loading lines={5} /> : <GroupGrid groups={data.general} canEdit={edit} busyField={busyField} onToggle={cb.onToggleSetting} onSet={cb.onSetSetting} />}
        {edit ? <HubLinks links={[MORE_TRADE_RULES_LINK]} cb={cb} /> : null}
      </Card>

      <Card id="waivers" fold="closed" title={data.kind === 'zombie' ? 'Free Agency' : 'Waiver Settings'} action={<EditButton show={edit} onClick={() => cb.onOpenEditor('waivers')} />}>
        {data.waivers === undefined ? <Loading /> : <GroupGrid groups={data.waivers} canEdit={edit} busyField={busyField} onToggle={cb.onToggleSetting} onSet={cb.onSetSetting} />}
      </Card>

      {data.kingOfTheHill && !data.importedFrom ? (
        <Card id="koth" fold="open" title="King of the Hill" sub="One team wears the crown. Everyone plays to take it." action={<EditButton show={edit} onClick={() => cb.onOpenEditor('koth-rules')} />}>
          {/* Re-read when its editor closes, so the card shows the rules that were just saved. */}
          <KingOfTheHillSummary leagueId={data.leagueId} refreshKey={inline?.open?.card === 'koth' ? 1 : 0} />
        </Card>
      ) : null}

      {data.idpRoster ? (
        <Card id="idproster" fold="open" title="IDP Roster" sub="Defensive starters in every lineup" action={<EditButton show={edit} onClick={() => cb.onOpenEditor('idp-roster')} />}>
          {data.roster === undefined ? <Loading lines={1} /> : data.roster?.length ? <IdpRosterRow items={data.roster} /> : <p className="af-lsh-empty">{t('Roster positions aren’t available for this league yet.')}</p>}
        </Card>
      ) : null}

      {data.typeRules === undefined || data.typeRules.length ? (
        <Card id="rules" fold="closed" title={meta.rulesTitle} sub={meta.blurb} action={<EditButton show={edit} onClick={() => cb.onOpenEditor(rulesEditorFor(data.kind))} />}>
          {data.typeRules === undefined ? <Loading /> : <GroupGrid groups={data.typeRules} canEdit={edit} />}
        </Card>
      ) : null}

      {/* Pirate Keeper and Pirate Best Ball are stored under their base type, so the card above is the keeper
          rules (or absent). Their Pirate rules get a card of their own; Pirate Redraft's is the card above. */}
      {data.pirateVariant && data.kind !== 'pirate' && !data.importedFrom && data.pirateRules?.length ? (
        <Card id="piraterules" fold="closed" title={HUB_KIND_META.pirate.rulesTitle} sub={HUB_KIND_META.pirate.blurb} action={<EditButton show={edit} onClick={() => cb.onOpenEditor('pirate-rules')} />}>
          <GroupGrid groups={data.pirateRules} canEdit={edit} />
        </Card>
      ) : null}

      <LeagueMore enabled={data.kind === 'dynasty'} testId="dynasty-settings-more" label={t('More league settings')} reveal={Boolean(inline?.open && ['roster', 'scoring', 'draft', 'afoptions', 'leaguerules'].includes(inline.open.card))}>
        {data.afOptions === undefined || data.afOptions.length ? (
          <Card id="afoptions" fold="closed" title="AllFantasy options" sub="Rules only AllFantasy has.">
            {data.afOptions === undefined ? <Loading lines={2} /> : <AfOptionRows options={data.afOptions} cb={cb} canOpen={edit} />}
          </Card>
        ) : null}

        <NotesCard note={data.commissionerNote} edit={edit} onSave={cb.onSaveNote} />

        <Card id="roster" fold="closed" title="Roster Settings" sub="Starting positions and roster spots" action={<EditButton show={edit} onClick={() => cb.onOpenEditor('roster')} />}>
          {data.roster === undefined ? <Loading lines={4} /> : data.roster === null || data.roster.length === 0 ? (
            <p className="af-lsh-empty">{t('Roster positions aren’t available for this league yet.')}</p>
          ) : (
            <RosterList items={data.roster} onSetSlot={edit ? cb.onSetRosterSlot : undefined} />
          )}
          {data.positionLimits ? (
            <div className="af-lsh-row" style={{ borderTop: '1px solid var(--lsh-rule)' }} data-testid="hub-position-limits">
              <div className="af-lsh-row-copy"><span>{t('Position limits')}</span></div>
              <span className="af-lsh-value">{positionLimitsSummary(lang, data.positionLimits)}</span>
              <EditButton show={edit} onClick={() => cb.onOpenEditor('roster')} />
            </div>
          ) : null}
        </Card>

        <Card id="scoring" fold="closed" title="Scoring Settings" action={<EditButton show={edit} onClick={() => cb.onOpenEditor('scoring')} />}>
          {scoring === undefined ? <Loading lines={4} /> : scoring === null || !activeCat ? (
            <p className="af-lsh-empty">{t('Scoring rules aren’t available for this league yet.')}</p>
          ) : (
            <>
              <div className="af-lsh-row" style={{ borderTop: '1px solid var(--lsh-rule)' }}>
                <div className="af-lsh-row-copy"><span>{t('Scoring Preset')}</span></div>
                <span className="af-lsh-value">{t(scoring.preset ?? 'Custom')}</span>
              </div>
              <div className="af-lsh-pills" role="group" aria-label={t('Scoring categories')}>
                {scoring.categories.map((c) => (
                  <button key={c.key} type="button" className="af-lsh-pill" aria-pressed={c.key === activeCat.key} onClick={() => setCat(c.key)}>{t(c.label)}</button>
                ))}
              </div>
              <ScoringRows rows={activeCat.rows} label={activeCat.label} onSetRule={edit ? cb.onSetScoringRule : undefined} />
            </>
          )}
        </Card>

        <Card id="draft" fold="closed" title="Draft Settings" action={<EditButton show={edit} onClick={() => cb.onOpenEditor('draft')} />}>
          {data.draft === undefined ? <Loading lines={4} /> : <GroupGrid groups={data.draft} canEdit={edit} busyField={busyField} onToggle={cb.onToggleSetting} onSet={cb.onSetSetting} />}
          <div className="af-lsh-card-body" style={{ paddingTop: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 10 }}>
              <strong style={{ fontSize: 15 }}>{t('Draft Order')}</strong>
              <EditButton show={edit} label="Set order" onClick={() => cb.onOpenEditor('draft')} />
            </div>
            {data.draftOrder === undefined ? <Loading lines={3} /> : !data.draftOrder?.length ? (
              <p className="af-lsh-note" style={{ marginTop: 0 }}>{t('The draft order hasn’t been set yet.')}</p>
            ) : (
              <div className="af-lsh-table">
                <div className="af-lsh-tr af-lsh-order" data-head="true"><span>{t('Pick')}</span><span>{t('Manager')}</span><span /></div>
                {data.draftOrder.map((o) => (
                  <div className="af-lsh-tr af-lsh-order" key={o.slot}>
                    <strong>{o.slot}</strong>
                    <span className="af-lsh-who"><Face name={o.name} /><span><strong>{t(o.name)}</strong></span></span>
                    <span />
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>

        {/* One rule reads like every other Setup card (title, one line, Edit); two or more list a row each. */}
        {ruleLinks.length === 1 && ruleLinks[0].panel ? (
          <Card
            id="leaguerules"
            title={ruleLinks[0].label}
            sub={ruleLinks[0].description}
            action={
              <button type="button" className="af-lsh-btn" data-size="sm" onClick={() => cb.onOpenEditor(ruleLinks[0].panel as string)} data-testid={ruleLinks[0].testid}>
                {t('Edit')}
              </button>
            }
          >
            {null}
          </Card>
        ) : ruleLinks.length ? (
          <Card id="leaguerules" fold="closed" title={leagueRulesTitle(ruleLinks)}>
            <HubLinks links={ruleLinks} cb={cb} />
          </Card>
        ) : null}

        {/* Head commissioner only. Redraft's Sleeper layout keeps it at the bottom of My Settings instead (2026-11-28). */}
        {data.isHeadCommissioner && !data.importedFrom && !inlineLayout ? <DeleteLeagueCard cb={cb} /> : null}
      </LeagueMore>
    </>
  )
}

/** Sleeper lays scoring out in two columns: first half left, second half right. */
type ScoringRow = HubScoringCategory['rows'][number]
type OnSetScoringRule = NonNullable<HubCallbacks['onSetScoringRule']>

function ScoringRows({ rows, label, onSetRule }: { rows: HubScoringCategory['rows']; label: string; onSetRule?: OnSetScoringRule }) {
  const { t, tStat } = useT()
  const [editing, setEditing] = useState<ScoringRow | null>(null)
  const half = Math.ceil(rows.length / 2)
  const cols = [rows.slice(0, half), rows.slice(half)].filter((c) => c.length)
  return (
    <>
      <div className="af-lsh-group-label" style={{ borderTop: '1px solid var(--lsh-rule)' }}>{t(label)}</div>
      <div className="af-lsh-grid" style={{ borderTop: 0 }}>
        {cols.map((col, i) => (
          <div className="af-lsh-col" key={i}>
            {col.map((r) => {
              const copy = (
                <>
                  <span className="af-lsh-row-copy">
                    <span>{tStat(r.label)}</span>
                    {r.perUnit ? <span>{t(r.perUnit)}</span> : null}
                  </span>
                  <span className="af-lsh-points">{r.value}</span>
                </>
              )
              // A commissioner taps a stat to change its points (Sleeper's scoring screen); others read it.
              return onSetRule && r.points != null ? (
                <button key={r.key} type="button" className="af-lsh-row af-lsh-pickrow" onClick={() => setEditing(r)} data-testid={`scoring-row-${r.key}`} aria-haspopup="dialog">
                  {copy}
                  <ChevronRight className="af-lsh-nav-chevron" size={18} aria-hidden />
                </button>
              ) : (
                <div className="af-lsh-row" key={r.key}>{copy}</div>
              )
            })}
          </div>
        ))}
      </div>
      {editing && onSetRule ? <ScoringRuleSheet row={editing} onSave={onSetRule} onClose={() => setEditing(null)} /> : null}
    </>
  )
}

/** Sensible values to tap, per kind of stat: per-yard rates read as "1 point every N yards". */
function scoringQuickValues(row: ScoringRow): number[] {
  if (row.perYard) return [0.1, 0.05, 0.04]
  return [-2, -1, 0.5, 1, 2, 3, 4, 6]
}
const roundPts = (n: number) => Math.round(n * 1000) / 1000

/**
 * One stat's points: minus / value / plus, a row of common values, and Save. 0 turns the stat off.
 * A mid-season league answers with a warning first: the sheet shows it in the server's words and asks
 * the commissioner to confirm; the confirmation is only ever sent from that button.
 */
function ScoringRuleSheet({ row, onSave, onClose }: { row: ScoringRow; onSave: OnSetScoringRule; onClose: () => void }) {
  const { t, tStat } = useT()
  const start = row.points ?? 0
  const step = row.perYard ? 0.01 : 0.5
  const [text, setText] = useState(String(start))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const value = Number(text)
  const valid = text.trim() !== '' && Number.isFinite(value) && Math.abs(value) <= 100
  const bump = (d: number) => setText(String(roundPts((Number.isFinite(value) ? value : start) + d)))
  const save = async (confirmMidSeason: boolean) => {
    if (!valid || saving) return
    if (!confirmMidSeason && roundPts(value) === roundPts(start)) { onClose(); return }
    setSaving(true)
    setError(null)
    const r = await onSave(row.key, roundPts(value), confirmMidSeason)
    setSaving(false)
    if (r.needsConfirm) { setConfirm(r.error); return }
    if (r.error) { setError(r.error); return }
    onClose()
  }
  const sheet = (
    <div className="af-lsh-sheet-backdrop" onClick={onClose} data-testid="scoring-editor">
      <div className="af-lsh-sheet" role="dialog" aria-modal="true" aria-label={tStat(row.label)} onClick={(e) => e.stopPropagation()}>
        <div className="af-lsh-sheet-grab" aria-hidden />
        <div className="af-lsh-sheet-head">
          <strong>{tStat(row.label)}</strong>
          <button type="button" className="af-lsh-btn" data-size="sm" data-variant="ghost" onClick={onClose}>{t('Cancel')}</button>
        </div>
        <p className="af-lsh-sheet-sub">
          {row.perYard
            ? valid && value !== 0 ? t(`1 point every ${Math.round(1 / Math.abs(value))} yards`) : t('Points per yard.')
            : t('Points each time it happens. 0 turns it off.')}
        </p>
        <div className="af-lsh-stepper">
          <button type="button" className="af-lsh-step" aria-label={t('Less')} onClick={() => bump(-step)} disabled={saving}>−</button>
          <input
            className="af-lsh-step-input"
            type="number"
            inputMode="decimal"
            step={step}
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label={t('Points')}
            data-testid="scoring-value"
          />
          <button type="button" className="af-lsh-step" aria-label={t('More')} onClick={() => bump(step)} disabled={saving}>+</button>
        </div>
        <div className="af-lsh-quick" role="group" aria-label={t('Common values')}>
          {scoringQuickValues(row).map((v) => (
            <button key={v} type="button" className="af-lsh-pill" aria-pressed={valid && roundPts(value) === v} onClick={() => setText(String(v))}>
              {/* The value it SETS, never "+4": a plus reads as "add 4" beside the − / + buttons. */}
              {row.perYard ? `1 / ${Math.round(1 / v)} yd` : String(v)}
            </button>
          ))}
        </div>
        {!valid ? <p className="af-lsh-sheet-error" role="alert">{t('Enter a number between -100 and 100.')}</p> : null}
        {error ? <p className="af-lsh-sheet-error" role="alert">{error}</p> : null}
        {confirm ? (
          <div className="af-lsh-sheet-confirm" role="alert">
            <p>{confirm}</p>
            <button type="button" className="af-lsh-btn" data-variant="primary" onClick={() => void save(true)} disabled={saving} data-testid="scoring-confirm">
              {t('Confirm and save')}
            </button>
          </div>
        ) : (
          <div className="af-lsh-sheet-actions">
            <button type="button" className="af-lsh-btn" data-variant="primary" onClick={() => void save(false)} disabled={!valid || saving} data-testid="scoring-save">
              {saving ? t('Saving…') : t('Save')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
  return typeof document === 'undefined' ? sheet : createPortal(sheet, document.body)
}

function NotesCard({ note, edit, onSave }: { note: string | null | undefined; edit: boolean; onSave: (text: string) => Promise<string | null> }) {
  const { t } = useT()
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const editing = draft != null
  const save = async () => {
    setSaving(true)
    setError(null)
    const err = await onSave(draft ?? '')
    setSaving(false)
    if (err) setError(err)
    else setDraft(null)
  }
  return (
    <Card
      id="notes"
      title="Commissioner Notes"
      sub={edit ? 'Pinned for every manager in the league' : undefined}
      action={edit && !editing && note !== undefined ? <button type="button" className="af-lsh-btn" data-size="sm" onClick={() => setDraft(note ?? '')}>{t(note ? 'Edit' : 'Add note')}</button> : null}
    >
      <div className="af-lsh-card-body">
        {note === undefined ? <Loading lines={1} /> : editing ? (
          <>
            <label htmlFor="af-lsh-note" className="af-lsh-sr">{t('Commissioner notes')}</label>
            <textarea id="af-lsh-note" className="af-lsh-input" style={{ minHeight: 120, padding: 12, lineHeight: 1.5, resize: 'vertical' }} maxLength={2000} value={draft ?? ''} onChange={(e) => setDraft(e.target.value)} />
            <div className="af-lsh-inline" style={{ marginTop: 10 }}>
              <button type="button" className="af-lsh-btn" data-variant="primary" disabled={saving} onClick={() => void save()}>{t(saving ? 'Saving…' : 'Save notes')}</button>
              <button type="button" className="af-lsh-btn" data-variant="ghost" disabled={saving} onClick={() => { setDraft(null); setError(null) }}>{t('Cancel')}</button>
            </div>
            {error ? <p className="af-lsh-note" data-tone="error" role="alert">{t(error)}</p> : null}
          </>
        ) : (
          <p style={{ margin: 0, whiteSpace: 'pre-line', fontSize: 14, lineHeight: 1.55, color: 'var(--lsh-muted)' }}>{note || t('No notes yet.')}</p>
        )}
      </div>
    </Card>
  )
}

type OnSetRosterSlot = NonNullable<HubCallbacks['onSetRosterSlot']>

/** The defenders every lineup starts, from the same roster the Roster card lists, or that the league has no spot for one. */
function IdpRosterRow({ items }: { items: HubRosterItem[] }) {
  const { lang } = useT()
  const m = messagesFor(idpRosterMessages, lang)
  const spots = idpStarterSlotsOf(Object.fromEntries(items.flatMap((item) => (item.slotKey ? [[item.slotKey, item.count]] : []))))
  if (Object.keys(spots).length === 0) return <p className="af-lsh-empty" data-testid="hub-idp-roster-none">{m.cardNone}</p>
  return (
    <div className="af-lsh-row" data-testid="hub-idp-roster">
      <div className="af-lsh-row-copy"><span>{m.cardDefenders}</span></div>
      <span className="af-lsh-value">{idpSpotsLine(lang, spots)}</span>
    </div>
  )
}

function RosterList({ items, onSetSlot }: { items: HubRosterItem[]; onSetSlot?: OnSetRosterSlot }) {
  const { t } = useT()
  const [editing, setEditing] = useState<HubRosterItem | null>(null)
  const sections = useMemo(() => {
    const map = new Map<string, HubRosterItem[]>()
    for (const it of items) map.set(it.section, [...(map.get(it.section) ?? []), it])
    return Array.from(map.entries())
  }, [items])
  return (
    <>
      {sections.map(([section, list]) => {
        const half = Math.ceil(list.length / 2)
        return (
          <div key={section}>
            {sections.length > 1 ? <div className="af-lsh-group-label" style={{ borderTop: '1px solid var(--lsh-rule)' }}>{t(section)}</div> : null}
            <div className="af-lsh-grid">
              {[list.slice(0, half), list.slice(half)].filter((c) => c.length).map((col, i) => (
                <div className="af-lsh-col" key={i}>
                  {col.map((it) => {
                    const body = (
                      <>
                        <span className="af-lsh-dot" style={{ background: it.color }} aria-hidden />
                        <strong>{t(it.name)}</strong>
                        <small>{it.abbr}</small>
                        <b data-zero={it.count === 0 ? 'true' : undefined}>{it.count}</b>
                      </>
                    )
                    // A commissioner taps a slot to change how many the league has (Sleeper's roster screen).
                    return onSetSlot && it.slotKey ? (
                      <button key={it.key} type="button" className="af-lsh-slot af-lsh-slot-btn" onClick={() => setEditing(it)} data-testid={`roster-slot-${it.slotKey}`} aria-haspopup="dialog">
                        {body}
                        <ChevronRight className="af-lsh-nav-chevron" size={16} aria-hidden />
                      </button>
                    ) : (
                      <div className="af-lsh-slot" key={it.key}>{body}</div>
                    )
                  })}
                </div>
              ))}
            </div>
          </div>
        )
      })}
      {editing && onSetSlot ? <RosterSlotSheet item={editing} onSave={onSetSlot} onClose={() => setEditing(null)} /> : null}
    </>
  )
}

/**
 * One roster slot: minus / count / plus inside the sport's own bounds, and Save. Mid-season the server's
 * warning comes first and the confirmation is sent only from "Confirm and save", as for scoring.
 */
function RosterSlotSheet({ item, onSave, onClose }: { item: HubRosterItem; onSave: OnSetRosterSlot; onClose: () => void }) {
  const { t } = useT()
  const min = item.min ?? 0
  const max = item.max ?? 20
  const [count, setCount] = useState(item.count)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const save = async (confirmMidSeason: boolean) => {
    if (saving) return
    if (!confirmMidSeason && count === item.count) { onClose(); return }
    setSaving(true)
    setError(null)
    const r = await onSave(item.slotKey!, count, confirmMidSeason)
    setSaving(false)
    if (r.needsConfirm) { setConfirm(r.error); return }
    if (r.error) { setError(r.error); return }
    onClose()
  }
  const sheet = (
    <div className="af-lsh-sheet-backdrop" onClick={onClose} data-testid="roster-slot-editor">
      <div className="af-lsh-sheet" role="dialog" aria-modal="true" aria-label={t(item.name)} onClick={(e) => e.stopPropagation()}>
        <div className="af-lsh-sheet-grab" aria-hidden />
        <div className="af-lsh-sheet-head">
          <strong>{t(item.name)} <small className="af-lsh-pos" style={{ '--lsh-pos': item.color } as CSSProperties}>{item.abbr}</small></strong>
          <button type="button" className="af-lsh-btn" data-size="sm" data-variant="ghost" onClick={onClose}>{t('Cancel')}</button>
        </div>
        <p className="af-lsh-sheet-sub">{t(`How many ${item.abbr} spots every team has.`)} {t(`${min} to ${max}.`)}</p>
        <div className="af-lsh-stepper">
          <button type="button" className="af-lsh-step" aria-label={t('Less')} onClick={() => setCount((c) => Math.max(min, c - 1))} disabled={saving || count <= min}>−</button>
          <output className="af-lsh-step-input af-lsh-step-count" aria-live="polite" data-testid="roster-slot-count">{count}</output>
          <button type="button" className="af-lsh-step" aria-label={t('More')} onClick={() => setCount((c) => Math.min(max, c + 1))} disabled={saving || count >= max}>+</button>
        </div>
        {error ? <p className="af-lsh-sheet-error" role="alert">{error}</p> : null}
        {confirm ? (
          <div className="af-lsh-sheet-confirm" role="alert">
            <p>{confirm}</p>
            <button type="button" className="af-lsh-btn" data-variant="primary" onClick={() => void save(true)} disabled={saving} data-testid="roster-slot-confirm">
              {t('Confirm and save')}
            </button>
          </div>
        ) : (
          <div className="af-lsh-sheet-actions">
            <button type="button" className="af-lsh-btn" data-variant="primary" onClick={() => void save(false)} disabled={saving} data-testid="roster-slot-save">
              {saving ? t('Saving…') : t('Save')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
  return typeof document === 'undefined' ? sheet : createPortal(sheet, document.body)
}

/* ----------------------------------------------------------- Members tab */

function MembersTab({ data, cb, slots }: { data: HubViewData; cb: HubCallbacks; slots?: HubSlots }) {
  const { t } = useT()
  // Editing in place: the Invite card holds the whole invite, so the separate invite sheet is not offered.
  const inline = useContext(HubInline) != null
  const edit = data.canEdit && !data.importedFrom
  const [username, setUsername] = useState('')
  const [coStatus, setCoStatus] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [inviting, setInviting] = useState(false)

  const inviteCoOwner = async () => {
    setInviting(true)
    setCoStatus(null)
    const err = await cb.onInviteCoOwner(username.trim())
    setInviting(false)
    if (err) setCoStatus({ tone: 'error', text: err })
    else { setCoStatus({ tone: 'ok', text: `Invitation sent to ${username.trim()}` }); setUsername('') }
  }

  const members = data.members
  return (
    <>
      {slots?.joinRequests ?? null}
      {/*
        Folded (2026-11-25, the simplify pass): it listed every manager with a switch, and "Manage Members"
        right below lists them again with their role. Only the head commissioner changes it.
      */}
      <Card id="commissioners" fold="closed" title="Set Commissioners" sub="Co-commissioners can make roster and lineup changes for any team and manage league settings">
        <div className="af-lsh-card-body">
          {members === undefined ? <Loading /> : (
            <div className="af-lsh-table">
              <div className="af-lsh-tr af-lsh-members" data-head="true"><span>{t('Manager')}</span><span className="team">{t('Team name')}</span><span>{t('Commish')}</span></div>
              {members.map((m) => (
                <div className="af-lsh-tr af-lsh-members" key={m.id} data-you={m.isYou ? 'true' : undefined}>
                  <span className="af-lsh-who"><Face name={m.name} src={m.avatarUrl} paid={m.paid} /><span><strong>{t(m.name)}{m.isYou ? ` ${t('(you)')}` : ''}</strong>{m.teamName ? <small className="who-team">{m.teamName}</small> : null}</span></span>
                  <span className="team">{m.teamName ?? '—'}</span>
                  {m.isCommissioner ? <span className="af-lsh-tag">{t('HEAD')}</span> : (
                    <Switch on={m.isCoCommissioner} label={t(`Co-commissioner: ${m.name}`)} disabled={!data.isHeadCommissioner || Boolean(data.importedFrom)} onChange={(next) => cb.onToggleCoCommissioner(m.id, next)} />
                  )}
                </div>
              ))}
            </div>
          )}
          {!data.isHeadCommissioner ? <p className="af-lsh-note">{t('Only the head commissioner can add or remove co-commissioners.')}</p> : null}
        </div>
      </Card>

      <Card id="coowners" title="Set Co-Owners" sub="A co-owner can set your lineup and make moves for your team">
        <div className="af-lsh-card-body">
          {data.coOwners === undefined ? <Loading lines={2} /> : data.coOwners === null ? (
            <p className="af-lsh-note" style={{ marginTop: 0 }}>{t(data.importedFrom ? `Co-owners are managed on ${data.importedFrom}.` : 'You need a team in this league to add a co-owner.')}</p>
          ) : (
            <>
              <label htmlFor="af-lsh-coowner" className="af-lsh-sr">{t('Co-owner username')}</label>
              <div className="af-lsh-inline">
                <input id="af-lsh-coowner" className="af-lsh-input" placeholder={t('AllFantasy username')} value={username} onChange={(e) => setUsername(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && username.trim()) void inviteCoOwner() }} />
                <button type="button" className="af-lsh-btn" data-variant="primary" disabled={!username.trim() || inviting} onClick={() => void inviteCoOwner()}>{t(inviting ? 'Inviting…' : 'Invite')}</button>
              </div>
              {coStatus ? <p className="af-lsh-note" data-tone={coStatus.tone} role="status">{t(coStatus.text)}</p> : null}
              {data.coOwners.invitations.length ? (
                <div className="af-lsh-list" style={{ marginTop: 12 }}>
                  {data.coOwners.invitations.map((c) => (
                    <div className="af-lsh-season" key={c.id}>
                      <Face name={c.name} />
                      <div><strong>{t(c.name)}</strong><span>{t(c.accepted ? 'Co-owner' : 'Invitation pending')}</span></div>
                    </div>
                  ))}
                </div>
              ) : <p className="af-lsh-note">{t('No co-owners yet.')}</p>}
            </>
          )}
        </div>
      </Card>

      <Card id="managers" title="Manage Members" sub="Assign or remove members from rosters and the league" action={<EditButton show={edit} label="Manage" onClick={() => cb.onOpenEditor('members')} />}>
        <div className="af-lsh-card-body">
          {members === undefined ? <Loading /> : (
            <div className="af-lsh-table">
              {members.map((m) => (
                <div className="af-lsh-tr af-lsh-members" key={m.id} data-find-member={[t(m.name), m.teamName].filter(Boolean).join(' · ')}>
                  <span className="af-lsh-who"><Face name={m.name} src={m.avatarUrl} paid={m.paid} /><span><strong>{t(m.name)}</strong><small className="who-team">{m.teamName ?? t('Open team')}</small></span></span>
                  <span className="team">{m.teamName ?? t('Open team')}</span>
                  <span style={{ color: 'var(--lsh-muted)', fontSize: 12 }}>{t(m.isCommissioner ? 'Commissioner' : m.isCoCommissioner ? 'Co-commish' : 'Manager')}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        {edit ? <HubLinks links={[TEAM_SETTINGS_LINK]} cb={cb} /> : null}
      </Card>

      <Card id="open-teams" title="Open teams">
        <Link href={`/league/${encodeURIComponent(data.leagueId)}/orphan-teams`} className="af-lsh-btn">
          {t('View open teams')}
        </Link>
      </Card>
      <Card id="invite" title="Invite to League" sub="Invite friends to fill the league">
        <div className="af-lsh-card-body">
          {data.invite === undefined ? <Loading lines={2} /> : (
            <div className="af-lsh-split">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <strong style={{ fontSize: 14 }}>{t('League spots')}</strong>
                  {data.invite?.capacity ? (
                    <span style={{ fontSize: 13, fontWeight: 750, color: data.invite.filled >= data.invite.capacity ? 'var(--lsh-warn)' : 'var(--lsh-text)' }}>
                      {data.invite.filled} / {data.invite.capacity}{data.invite.filled >= data.invite.capacity ? ` · ${t('Full')}` : ''}
                    </span>
                  ) : null}
                </div>
                <p className="af-lsh-note">
                  {t(data.invite?.link ? 'Share this link so managers can join when a spot is open.' : 'Ask your commissioner for the league invite link.')}
                </p>
              </div>
              {data.invite?.link ? (
                <div className="af-lsh-share">
                  <span className="af-lsh-eyebrow">{t('Share your league')}</span>
                  <div className="af-lsh-link"><span>{data.invite.link.replace(/^https?:\/\//, '')}</span><button type="button" className="af-lsh-btn" data-size="sm" data-variant="ghost" onClick={() => cb.onCopy(data.invite!.link!)} aria-label={t('Copy invite link')}>{t('Copy')}</button></div>
                  {cb.onShare ? <button type="button" className="af-lsh-btn" data-variant="primary" onClick={() => cb.onShare!(data.invite!.link!)}>{t('Share')}</button> : null}
                  {/* The QR code right here (owner, 2026-11-29: Members in Sleeper's layout, edited on the page). */}
                  <div className="af-lsh-qr" data-testid="league-settings-invite-qr">
                    <span className="af-lsh-qr-code"><QRCodeSVG value={data.invite.link} size={112} level="M" aria-label={t('QR code for the invite link')} /></span>
                    <span className="af-lsh-note" style={{ margin: 0 }}>{t('Managers in the room can scan this with their phone camera to join.')}</span>
                  </div>
                  {inline ? null : <button type="button" className="af-lsh-btn" onClick={() => cb.onOpenEditor('invite')}>{t('More ways to send')}</button>}
                </div>
              ) : null}
            </div>
          )}
        </div>
      </Card>
    </>
  )
}

/* ------------------------------------------------------------ Record tab */

const STATUS_LEGEND = [
  { tag: 'P', name: 'Probable', d: 'Very likely to play', bg: 'var(--lsh-good-bg)', fg: 'var(--lsh-good)' },
  { tag: 'Q', name: 'Questionable', d: 'About a 50/50 chance to play', bg: 'var(--lsh-warn-bg)', fg: 'var(--lsh-warn)' },
  { tag: 'D', name: 'Doubtful', d: 'Unlikely to play', bg: 'var(--lsh-caution-bg)', fg: 'var(--lsh-caution)' },
  { tag: 'O', name: 'Out', d: 'Will not play', bg: 'var(--lsh-bad-bg)', fg: 'var(--lsh-bad)' },
]
const INJURED_STYLE = { bg: 'var(--lsh-bad-bg)', fg: 'var(--lsh-bad)' }
const MATCHUP_COLORS: Record<string, string> = { Easy: 'var(--lsh-good)', Neutral: 'var(--lsh-neutral)', Tough: 'var(--lsh-bad)' }

/** Sleeper's week stepper, showing what is actually stored: final or still open, and when rescored. */
function CorrectionWeeks({ data }: { data: HubViewData['correctionWeeks'] }) {
  const { t, lang } = useT()
  const weeks = data?.weeks ?? []
  const [idx, setIdx] = useState<number | null>(null)
  if (data === undefined) return <Loading lines={2} />
  if (!weeks.length) return <p className="af-lsh-empty" style={{ paddingTop: 0 }}>{t('No scored weeks yet this season.')}</p>
  const i = idx ?? weeks.length - 1
  const w = weeks[Math.min(i, weeks.length - 1)]
  const rescored = w.rescoredAt ? new Date(w.rescoredAt) : null
  return (
    <div className="af-lsh-card-body" data-testid="league-settings-hub-corrections">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingBottom: 12, borderBottom: '1px solid var(--lsh-rule)' }}>
        <strong style={{ fontSize: 14 }}>{t('Week')}</strong>
        <div style={{ display: 'flex', alignItems: 'center', gap: 2, padding: 2, borderRadius: 12, border: '1px solid var(--lsh-border)' }}>
          <button type="button" className="af-lsh-btn" data-variant="ghost" data-size="sm" style={{ border: 0, minWidth: 40 }} aria-label={t('Previous week')} disabled={i <= 0} onClick={() => setIdx((prev) => Math.max(0, (prev ?? weeks.length - 1) - 1))}>‹</button>
          <span style={{ minWidth: 72, textAlign: 'center', fontSize: 13, fontWeight: 700 }} aria-live="polite">{t(`Week ${w.week}`)}</span>
          <button type="button" className="af-lsh-btn" data-variant="ghost" data-size="sm" style={{ border: 0, minWidth: 40 }} aria-label={t('Next week')} disabled={i >= weeks.length - 1} onClick={() => setIdx((prev) => Math.min(weeks.length - 1, (prev ?? weeks.length - 1) + 1))}>›</button>
        </div>
      </div>
      <div className="af-lsh-row" style={{ paddingLeft: 0, paddingRight: 0 }}>
        <div className="af-lsh-row-copy">
          <span>{t(w.final ? 'Scores are final' : 'Open for stat corrections')}</span>
          <span>{t(w.final ? 'This week is past the correction window.' : 'Points can still change as official corrections come in.')}</span>
        </div>
        <span className="af-lsh-tag" style={w.final ? undefined : { background: 'var(--lsh-warn-bg)', color: 'var(--lsh-warn)' }}>{t(w.final ? 'FINAL' : 'OPEN')}</span>
      </div>
      <div className="af-lsh-row" style={{ paddingLeft: 0, paddingRight: 0 }}>
        <div className="af-lsh-row-copy">
          <span>{t('Rescored after corrections')}</span>
          <span>{t('Each player’s total already includes any correction')}</span>
        </div>
        <span className="af-lsh-value" data-empty={rescored ? undefined : 'true'}>
          {rescored ? rescored.toLocaleDateString(hubLocale(lang), { month: 'short', day: 'numeric' }) : t('Not rescored')}
        </span>
      </div>
      {w.changes ? <CorrectionChanges changes={w.changes} /> : null}
    </div>
  )
}

const pts = (n: number) => (Math.round(n * 100) / 100).toFixed(2)

/** The players this week's correction check found changed: before → after, biggest change first. */
function CorrectionChanges({ changes }: { changes: NonNullable<CorrectionWeek['changes']> }) {
  const { t } = useT()
  const [all, setAll] = useState(false)
  const shown = all ? changes : changes.slice(0, 8)
  return (
    <div style={{ paddingTop: 12 }} data-testid="league-settings-hub-correction-changes">
      <strong style={{ fontSize: 14 }}>{t('Player changes')}</strong>
      {!changes.length ? (
        <p className="af-lsh-note" style={{ marginTop: 6 }}>{t('Checked against the official stats — no player’s points changed.')}</p>
      ) : (
        <>
          <div className="af-lsh-table" style={{ marginTop: 8 }}>
            <div className="af-lsh-tr af-lsh-records" data-head="true"><span /><span>{t('Player')}</span><span className="r">{t('Change')}</span></div>
            {shown.map((c, i) => (
              <div className="af-lsh-tr af-lsh-records" key={`${c.player}-${c.team}-${i}`}>
                <span style={{ color: 'var(--lsh-muted)', fontWeight: 700, fontSize: 12 }}>{c.position ?? ''}</span>
                <span className="af-lsh-who">
                  <span>
                    <strong>{c.player}</strong>
                    <small style={{ whiteSpace: 'normal' }}>{t(c.team)} · {pts(c.before)} → {pts(c.after)}</small>
                  </span>
                </span>
                <strong className="r" style={{ color: c.delta > 0 ? 'var(--lsh-good)' : c.delta < 0 ? 'var(--lsh-bad)' : undefined }}>
                  {c.delta > 0 ? '+' : ''}{pts(c.delta)}
                </strong>
              </div>
            ))}
          </div>
          {changes.length > shown.length || all ? (
            <button type="button" className="af-lsh-btn" data-size="sm" data-variant="ghost" style={{ marginTop: 8 }} onClick={() => setAll((v) => !v)}>
              {all ? t('Show fewer') : t(`Show all ${changes.length}`)}
            </button>
          ) : null}
        </>
      )}
    </div>
  )
}

function RecordTab({ data, cb, slots }: { data: HubViewData; cb: HubCallbacks; slots?: HubSlots }) {
  const { t, lang } = useT()
  const note = statCorrectionNote(data.kind)
  const copy = sportCopy(data.sport)
  const seasonsText = (s: number[]) => hubSeasons(lang, seasonsLabel(s))
  // Non-breaking spaces: "2026 Wk 6" stays on one line (polish pass, 2026-12-02: "2026 Wk / 6" on a phone).
  const wk = (season: number | null | undefined, week: number | null | undefined) => `${season ?? ''}${week ? `\u00a0${t('Wk')}\u00a0${week}` : ''}`
  return (
    <>
      {/*
        Record Book, folded like League Setup (2026-11-25, the simplify pass): League History open, the
        other four one closed row each. Open, the tab was ~4,400px on a phone — two 8-row high-score tables,
        three paragraphs on how corrections work and a colour legend under the history. The section chips
        open what they jump to.
      */}
      <Card id="history" fold="open" title="League History" sub="Draft results and every past season">
        <div className="af-lsh-card-body">
          <div className="af-lsh-split" data-even="true">
            <div className="af-lsh-list">
              <span className="af-lsh-eyebrow">{t('Draft')}</span>
              {data.draftHistory === undefined ? <Loading lines={1} /> : data.draftHistory ? (
                <div className="af-lsh-season" data-testid="league-settings-draft-history">
                  <div><strong>{t(data.draftHistory.title)}</strong><span>{data.draftHistory.status.split(' · ').map((part) => t(part)).join(' · ')}</span></div>
                  {data.draftHistory.resultsHref ? (
                    <a className="af-lsh-btn" data-size="sm" href={data.draftHistory.resultsHref} data-testid="league-settings-draft-results" style={{ marginLeft: 'auto', flex: 'none' }}>{t('Draft results')}</a>
                  ) : null}
                </div>
              ) : <p className="af-lsh-note" style={{ marginTop: 0 }}>{t('No draft scheduled yet.')}</p>}
            </div>
            <div className="af-lsh-list">
              <span className="af-lsh-eyebrow">{t('Past seasons')}</span>
              {data.seasons === undefined ? <Loading lines={2} /> : !data.seasons?.length ? (
                <p className="af-lsh-note" style={{ marginTop: 0 }}>{t('Past seasons appear here once one is complete.')}</p>
              ) : data.seasons.map((s) => (
                /*
                 * A season with a champion hangs a pennant (2026-12-15): the year on the pennant, the
                 * champion's picture and name beside it. A season with no champion on record keeps the
                 * plain row, so a pennant always means a title.
                 */
                <div className="af-lsh-season" key={s.year} data-testid="record-book-past-season" data-pennant={s.champion ? 'true' : undefined}>
                  {s.champion ? (
                    <>
                      <span className="af-lsh-pennant" data-testid="record-book-pennant">{s.year}</span>
                      <Face name={s.champion} src={s.championAvatar} />
                    </>
                  ) : null}
                  <div>
                    <strong>{s.champion ?? t(`${s.year} Season`)}</strong>
                    <span>{s.champion ? t(championWord(data.kind)) : t('Champion not recorded')}{s.runnerUp ? <> · <span className="af-lsh-runner-up">{t(`Runner-up ${s.runnerUp}`)}</span></> : null}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
        {/* Every member can open it; an imported league's past seasons live on its host. */}
        {!data.importedFrom ? <HubLinks links={[PREVIOUS_LEAGUES_LINK]} cb={cb} /> : null}
      </Card>

      <Card id="standings" fold="closed" title="All-Time Standings" sub="Every season this league has played, added up">
        <div className="af-lsh-card-body">
          {data.standings === undefined ? <Loading /> : !data.standings?.length ? (
            <p className="af-lsh-note" style={{ marginTop: 0 }}>{t('All-time standings start after the first completed season.')}</p>
          ) : (
            <div className="af-lsh-table">
              <div className="af-lsh-tr af-lsh-standings" data-head="true"><span>#</span><span>{t('Manager')}</span><span className="r">{t('Win %')}</span><span className="r">{t('PF')}</span><span className="r wide">{t('Seasons')}</span><span className="r wide">{t('Titles')}</span></div>
              {data.standings.map((s) => (
                <div className="af-lsh-tr af-lsh-standings" key={s.rank}>
                  <span style={{ color: 'var(--lsh-muted)', fontWeight: 700 }}>{s.rank}</span>
                  <span className="af-lsh-who"><Face name={s.name} src={s.avatar} /><span><strong>{s.name}</strong><small>{s.record}</small>{/* Titles has its own column on a wide screen; on a phone that column is hidden, so a champion carries it here. */}{s.titles > 0 ? <small className="af-lsh-titles-inline">{s.titles} {t(s.titles === 1 ? 'title' : 'titles')}</small> : null}</span></span>
                  <span className="r" style={{ fontWeight: 700 }}>{s.winPct}</span>
                  <span className="r">{s.pointsFor}</span>
                  <span className="r wide">{s.seasons}</span>
                  <span className="r wide">{s.titles}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>

      <Card id="highs" fold="closed" title="All-Time High Scores" sub="The league’s biggest weeks, by team and by player">
        <div className="af-lsh-card-body">
          <div className="af-lsh-split" data-even="true">
            <div className="af-lsh-list">
              <strong style={{ fontSize: 15 }}>{t('Weekly high scores')}</strong>
              {data.highScores === undefined ? <Loading /> : !data.highScores?.length ? (
                <p className="af-lsh-note" style={{ marginTop: 0 }}>{t('High scores are recorded after each completed week.')}</p>
              ) : (
                <div className="af-lsh-table">
                  <div className="af-lsh-tr af-lsh-records" data-head="true"><span /><span>{t('Team')}</span><span className="r">{t('Score')}</span></div>
                  {data.highScores.map((h) => (
                    <div className="af-lsh-tr af-lsh-records" key={h.rank}>
                      <span style={{ color: 'var(--lsh-muted)', fontWeight: 700 }}>{h.rank}</span>
                      <span className="af-lsh-who"><Face name={h.holder} /><span><strong>{t(h.holder)}</strong>{h.season ? <small>{wk(h.season, h.week)}</small> : null}</span></span>
                      <strong className="r">{h.value}</strong>
                    </div>
                  ))}
                </div>
              )}
              {data.highScores?.length && data.highScoresSeasons?.length ? (
                <span className="af-lsh-note" style={{ marginTop: 0 }}>{t('From final results')} · {t(`${seasonsText(data.highScoresSeasons)} seasons`)}</span>
              ) : null}
            </div>
            <div className="af-lsh-list" data-testid="league-settings-hub-player-highs">
              <strong style={{ fontSize: 15 }}>{t('Player high scores')}</strong>
              {data.playerHighScores === undefined ? <Loading /> : !data.playerHighScores?.rows.length ? (
                <p className="af-lsh-note" style={{ marginTop: 0 }}>{t('Player high scores appear once a week’s scores are final.')}</p>
              ) : (
                <>
                  <div className="af-lsh-table">
                    <div className="af-lsh-tr af-lsh-records" data-head="true"><span /><span>{t('Player')}</span><span className="r">{t('Score')}</span></div>
                    {data.playerHighScores.rows.map((p) => (
                      <div className="af-lsh-tr af-lsh-records" key={`${p.rank}-${p.name}`}>
                        <span style={{ color: 'var(--lsh-muted)', fontWeight: 700 }}>{p.rank}</span>
                        <span className="af-lsh-who"><Face name={p.name} /><span><strong>{p.name}</strong><small style={{ whiteSpace: 'normal' }}>{p.team} · {wk(p.season, p.week)}</small></span></span>
                        <strong className="r">{p.points}</strong>
                      </div>
                    ))}
                  </div>
                  <span className="af-lsh-note" style={{ marginTop: 0 }}>
                    {t('Starters only')}{data.playerHighScores.seasons.length ? ` · ${t(`${seasonsText(data.playerHighScores.seasons)} seasons`)}` : ''}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>
      </Card>

      {slots?.leagueRecords ? (
        <Card id="league-records" fold="closed" title="League Records" sub="The biggest weeks, blowouts and streaks, all-time">
          {slots.leagueRecords}
        </Card>
      ) : null}

      {slots?.rivalries ? (
        <Card id="rivalries" fold="closed" title="Rivalries" sub="Any two managers, head to head, all-time">
          {slots.rivalries}
        </Card>
      ) : null}

      {slots?.leagueDocs ? (
        <Card id="league-docs" fold="closed" title="League Docs and Lore" sub="The league’s rules and stories, written by your commissioner">
          {slots.leagueDocs}
        </Card>
      ) : null}

      <Card id="corrections" fold="closed" title="Stat Corrections" sub="Corrections are applied retroactively to each player’s total">
        <CorrectionWeeks data={data.correctionWeeks} />
        <div className="af-lsh-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13, lineHeight: 1.55, color: 'var(--lsh-muted)' }}>
          <span>{t('Our stats feed updates live during games, then posts official corrections over the next few days.')}</span>
          <span>{t(copy.correctionTiming)}</span>
          <span>{t('If the feed pauses or misses a play, it’s corrected to match the official league stats.')}</span>
          {note ? <span style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--lsh-soft)', color: 'var(--lsh-text)' }}>{t(note)}</span> : null}
        </div>
      </Card>

      <Card id="legend" fold="closed" title="League Legend" sub="What the colors and tags mean">
        <div className="af-lsh-card-body">
          <div className="af-lsh-legend">
            <div>
              <strong>{t('Player status')}</strong>
              {[...STATUS_LEGEND, { ...copy.injured, ...INJURED_STYLE }].map((s) => (
                <div className="af-lsh-legend-item" key={s.tag}>
                  <span className="af-lsh-legend-tag" style={{ background: s.bg, color: s.fg }}>{s.tag}</span>
                  <div><b style={{ color: s.fg }}>{t(s.name)}</b><span>{t(s.d)}</span></div>
                </div>
              ))}
            </div>
            <div>
              <strong>{t(copy.matchupTitle)}</strong>
              {copy.matchup.map((m) => (
                <div className="af-lsh-legend-item" key={m.tag}>
                  <div><b style={{ color: MATCHUP_COLORS[m.name] }}>{m.tag} <span style={{ color: 'var(--lsh-muted)', fontWeight: 600 }}>· {t(m.name)}</span></b><span>{t(m.d)}</span></div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </Card>

      {slots?.exportCsv ? (
        <Card id="export" title="Export league" sub="Every player as a spreadsheet: IDs, team, position, who has them, and ADP.">
          <div className="af-lsh-card-body">{slots.exportCsv}</div>
        </Card>
      ) : null}
    </>
  )
}

