'use client'

/**
 * League Settings hub — data container. Every value comes from an existing endpoint; this
 * file adds no API. Each source loads independently and degrades to its own empty state,
 * so one failing request (say, history) never blanks the whole settings page.
 *
 *   GET   /api/league/settings?leagueId=          role, league fields, teams, draft row, scoring
 *   PATCH /api/league/settings                     inline toggles + commissioner notes (settingsMerge)
 *   GET   /api/commissioner/leagues/[id]/roster-settings   roster slots (member-gated)
 *   GET   /api/leagues/[id]/draft/order            draft order
 *   GET   /api/leagues/[id]/history                past seasons + all-time standings
 *   GET   /api/leagues/[id]/player-high-scores     biggest starter weeks (this season + last)
 *   GET   /api/leagues/[id]/stat-corrections       per-week final/open + rescored-at + player changes
 *   GET   /api/user/profile  · PATCH { notificationPreferences }   per-league alert mutes
 *   POST  /api/leagues/[id]/my-team { teamName }   rename my team
 *   GET/POST /api/leagues/[id]/team-coowners       co-owner invitations
 *   PATCH /api/league/settings/co-commissioners    co-commissioner switch (head commish)
 *   GET   /api/commissioner/leagues/[id]/invite    invite link (commissioners)
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MID_SEASON_CONFIRMATION_CODE, MID_SEASON_CONFIRM_FLAG } from '@/lib/league/midSeasonConfirmation'
import dynamic from 'next/dynamic'
import type { TaskCardsResult } from '@/lib/core-app/commissioner/tasks'
import type { LeagueOpsData } from '@/lib/league-settings-home/leagueOpsViews'
import type { ConnectedGroup } from '@/lib/league/connectedLeagues'
import { toast } from 'sonner'
import { buildAfOptions,
  buildAllTimeStandings,
  buildDraftGroups,
  buildGeneralGroups,
  buildNotificationGroups,
  buildRosterItems,
  buildTypeRuleGroups,
  buildPirateRuleGroups,
  DRAFT_ROOM_PICK_TRADING_FIELD,
  buildWaiverGroups,
  DAILY_WAIVER_DAY_FIELD_PREFIX,
  DAILY_WAIVER_HOUR_FIELD,
  dailyScheduleWithDay,
  dailyScheduleWithHour,
  effectiveDailySchedule,
  groupScoringRules,
  HUB_KIND_META,
  isLeagueCategoryOn,
  resolveHubKind,
  type HubSettingsPayload,
  type HubSlotDef,
} from '@/lib/league-settings-hub/hubModel'
import { followGlobal, muteLeague, toggleCategory } from '@/lib/notification-settings/leagueOverrideEdits'
import type { NotificationCategoryId, NotificationPreferences } from '@/lib/notification-settings/types'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { positionLimitText } from '@/lib/core-app/messages/positionLimits'
import { leaguePositionLimits } from '@/lib/league/positionLimits'
import { hubText } from '@/lib/league-settings-hub/hubI18n'
import { scoringFormatText } from '@/lib/league-settings-hub/scoringFormatText'
import { pastSeasonsFor, weeklyHighScores, type CorrectionWeek } from '@/lib/league-settings-hub/recordBookModel'
import { useFreshQueue } from '@/components/core-app/commissioner/TaskSettle'
import { MyDraftMusicPanel, MyLineupHelpPanel } from './MyLeaguePreferences'
import { usePaidTeamIds } from '@/components/league/dues/PaidBadge'
import { defaultDailyWaiverSchedule, readDailyWaiverScheduleFromSettings } from '@/lib/waivers/dailyWaiverSchedule'
import type { CalendarEvent } from '@/lib/core-app/commissioner/calendar'
import type { CommissionerSnapshotData } from '@/lib/core-app/commissioner/snapshotData'
import { LeagueSettingsHubView, Loading, type HubDirectEditor, type HubInlineEditor, type HubSlots, type HubTabId, type HubViewData } from './LeagueSettingsHubView'
import { isLeagueEligibleForDispersalDraft } from '@/lib/league/dispersal-draft-eligibility'
import type { ReactNode } from 'react'
import { isKingOfTheHillLeague } from '@/lib/king-of-the-hill/rules'
import { isIdpLeagueVariant } from '@/lib/core-app/idpLeagueVariant'
import { leagueConceptArtUrl, readLeagueCustomSkin } from '@/lib/league/leagueCustomSkin'

const COMMISSIONER_NOTES_KEY = 'commissioner_notes'

type LeagueSettingsHubLeague = {
  id: string
  name?: string | null
  avatarUrl?: string | null
  logoUrl?: string | null
  platform?: string | null
  sport?: string | null
  season?: number | null
  leagueSize?: number | null
  leagueType?: string | null
  leagueVariant?: string | null
  isDynasty?: boolean | null
  bestBallMode?: boolean | null
  guillotineMode?: boolean | null
  settings?: unknown
}

type Loadable<T> = T | null | undefined

/* The Commissioner Hub's live panels load only when a commissioner opens that tab. */
const RivalryWeekCard = dynamic(() => import('@/components/league-settings/RivalryWeekCard').then((m) => m.RivalryWeekCard), { ssr: false })
const StorylineStudio = dynamic(() => import('@/components/core-app/commissioner/StorylineStudio').then((m) => m.StorylineStudio), { ssr: false })
const JoinRequestsSlot = dynamic(() => import('./JoinRequestsSlot').then((m) => m.JoinRequestsSlot), { ssr: false })
const ImportedLeagueSkin = dynamic(() => import('@/components/league-settings/ImportedLeagueSkin').then((m) => m.ImportedLeagueSkin), { ssr: false, loading: () => <Loading /> })
const HubCsvDownload = dynamic(() => import('./HubCsvDownload').then((m) => m.HubCsvDownload), { ssr: false })
const LeagueRecords = dynamic(() => import('./LeagueRecordsRivalries').then((m) => m.LeagueRecords), { ssr: false })
const LeagueDocs = dynamic(() => import('./LeagueDocs').then((m) => m.LeagueDocs), { ssr: false })
const LeagueRivalries = dynamic(() => import('./LeagueRecordsRivalries').then((m) => m.LeagueRivalries), { ssr: false })
const CopyLeaguePanel = dynamic(() => import('@/components/league-settings/CopyLeaguePanel').then((m) => m.CopyLeaguePanel), { ssr: false })

type HighScoresPayload = {
  seasons: number[]
  rows: Array<{ rank: number; playerName: string; teamName: string; season: number; week: number; points: number }>
  teamSeasons?: number[]
  teamRows?: Array<{ rank: number; teamName: string; season: number; week: number; points: number }>
}

/**
 * Fields saved through PATCH /api/commissioner/leagues/[id] rather than /api/league/settings.
 * `tradeReviewType` must go there: that route writes the mode to every store a trade runtime reads
 * (lib/league-trade-engine/leagueTradeReviewSetting.ts), and the settings PATCH does not take it.
 */
const COMMISSIONER_ROUTE_FIELDS = new Set(['tradeReviewType'])

/** Draft session statuses before the first pick (lib/league/structuralSettingsLock.ts). */
const DRAFT_NOT_STARTED = new Set(['pre_draft', 'configuring', 'configured'])

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { credentials: 'include', cache: 'no-store' })
    if (!res.ok) return null
    return (await res.json()) as T
  } catch {
    return null
  }
}

async function sendJson(url: string, method: string, body: unknown): Promise<{ ok: boolean; error: string | null; json: Record<string, unknown> | null }> {
  try {
    const res = await fetch(url, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (!res.ok) return { ok: false, error: typeof json?.error === 'string' ? json.error : `Request failed (${res.status})`, json }
    return { ok: true, error: null, json }
  } catch {
    return { ok: false, error: 'Network error — try again', json: null }
  }
}

export function LeagueSettingsHub({
  league,
  userId,
  isCommissioner,
  isHeadCommissioner,
  initialTab,
  onOpenEditor,
  onLeaveLeague,
  advanced,
  inlineEditor,
  setupDecisions,
  onTabChange,
  sleeperLayout,
  directEditor,
  extraSlots,
  onOpenTab,
}: {
  /** Slots the league page supplies (imported extras, the native undo card); merged into the hub's own. */
  extraSlots?: Pick<HubSlots, 'importedCommish' | 'importedHost' | 'commissionerOs' | 'nativeUndo' | 'leagueHealth'>
  /** Switch the league page to one of its tabs (an imported league's League tools rows). */
  onOpenTab?: (tab: string) => void
  /** Redraft's Sleeper layout (see the view). */
  sleeperLayout?: boolean
  /** An editor asked for from outside the hub, opened in a card at the top of its tab. */
  directEditor?: HubDirectEditor | null
  /** Before the draft, for a commissioner: the "5 decisions" card the league page supplies (home/HubSetupDecisions). */
  setupDecisions?: ReactNode
  /** Told when the viewer picks a tab, so a page that remounts the hub can reopen it on the same one. */
  onTabChange?: (tab: HubTabId) => void
  /** Edit in place (redraft leagues): each Edit opens its editor inside its own card. */
  inlineEditor?: HubInlineEditor
  league: LeagueSettingsHubLeague
  userId: string
  isCommissioner?: boolean
  isHeadCommissioner: boolean
  initialTab?: HubTabId
  onOpenEditor: (panelId: string) => void
  onLeaveLeague?: () => void
  advanced?: { label: string; onOpen: () => void; description?: string }
}) {
  const leagueId = league.id
  const { language } = useOptionalLanguage()
  // Toasts and the share title in the viewer's language; the view translates everything it renders.
  const tx = (s: string) => hubText(language, s, league.sport ?? null)
  const [payload, setPayload] = useState<Loadable<HubSettingsPayload>>(undefined)
  const [roster, setRoster] = useState<Loadable<{ unifiedConfig?: unknown; slotDefs?: HubSlotDef[] }>>(undefined)
  const [order, setOrder] = useState<Loadable<Array<{ slot: number; name: string }>>>(undefined)
  const [orderStatus, setOrderStatus] = useState<string | null>(null)
  const [history, setHistory] = useState<Loadable<{ seasons?: Array<Record<string, unknown>>; allTimeStandings?: Parameters<typeof buildAllTimeStandings>[0] }>>(undefined)
  const [playerHighs, setPlayerHighs] = useState<Loadable<HighScoresPayload>>(undefined)
  const [corrections, setCorrections] = useState<Loadable<{ season: number; weeks: CorrectionWeek[] }>>(undefined)
  const [prefs, setPrefs] = useState<Loadable<NotificationPreferences>>(undefined)
  const [invite, setInvite] = useState<Loadable<string>>(undefined)
  const [coOwners, setCoOwners] = useState<Loadable<Array<{ id: string; accepted: boolean; name: string }>>>(undefined)
  const [busyField, setBusyField] = useState<string | null>(null)
  const [tasks, setTasks] = useState<Loadable<TaskCardsResult>>(undefined)
  const [snapshot, setSnapshot] = useState<CommissionerSnapshotData | null>(null)
  const [agenda, setAgenda] = useState<CalendarEvent[] | null>(null)
  const [roto, setRoto] = useState(false)
  const [queueRefresh, setQueueRefresh] = useState(0)
  /** League care's editors that need server data, from the same read as the queue (2026-12-02). */
  const [opsData, setOpsData] = useState<LeagueOpsData | null>(null)
  const [connected, setConnected] = useState<Loadable<ConnectedGroup>>(undefined)
  const prefsRef = useRef<NotificationPreferences | null>(null)
  // Bumped when an in-place editor closes: it may have saved, so the page reads every section again.
  const [refreshKey, setRefreshKey] = useState(0)
  const pageEditor = useMemo<HubInlineEditor | undefined>(
    () => (inlineEditor ? { ...inlineEditor, onClosed: () => { inlineEditor.onClosed?.(); setRefreshKey((k) => k + 1) } } : undefined),
    [inlineEditor],
  )

  const loadSettings = useCallback(async () => {
    const data = await getJson<HubSettingsPayload>(`/api/league/settings?leagueId=${encodeURIComponent(leagueId)}`)
    setPayload(data)
    return data
  }, [leagueId])

  useEffect(() => {
    let live = true
    const id = encodeURIComponent(leagueId)
    void loadSettings()
    void getJson<{ unifiedConfig?: unknown; slotDefs?: HubSlotDef[] }>(`/api/commissioner/leagues/${id}/roster-settings`).then((d) => { if (live) setRoster(d) })
    void getJson<{ slotOrder?: Array<{ slot: number; displayName?: string }> | null; status?: string | null }>(`/api/leagues/${id}/draft/order`).then((d) => {
      if (!live) return
      setOrder(d?.slotOrder?.length ? d.slotOrder.map((s) => ({ slot: s.slot, name: s.displayName || `Team ${s.slot}` })).sort((a, b) => a.slot - b.slot) : d ? [] : null)
      setOrderStatus(d?.status ?? null)
    })
    void getJson<{ seasons?: Array<Record<string, unknown>>; allTimeStandings?: Parameters<typeof buildAllTimeStandings>[0] }>(`/api/leagues/${id}/history`).then((d) => { if (live) setHistory(d) })
    void getJson<HighScoresPayload>(`/api/leagues/${id}/player-high-scores?limit=10`).then((d) => { if (live) setPlayerHighs(d) })
    void getJson<{ season: number; weeks: CorrectionWeek[] }>(`/api/leagues/${id}/stat-corrections`).then((d) => { if (live) setCorrections(d) })
    void getJson<{ notificationPreferences?: NotificationPreferences | null }>('/api/user/profile').then((d) => {
      if (!live) return
      const p = (d?.notificationPreferences ?? {}) as NotificationPreferences
      prefsRef.current = d ? p : null
      setPrefs(d ? p : null)
    })
    return () => { live = false }
  }, [leagueId, loadSettings, refreshKey])

  // An editor on this page saved: show the new value now, not only after its Done.
  useEffect(() => {
    const onSaved = (event: Event) => {
      if ((event as CustomEvent<{ leagueId?: string }>).detail?.leagueId === leagueId) void loadSettings()
    }
    window.addEventListener('af:league-settings-saved', onSaved)
    return () => window.removeEventListener('af:league-settings-saved', onSaved)
  }, [leagueId, loadSettings])

  const teams = useMemo(() => payload?.league?.teams ?? [], [payload])
  const myTeam = useMemo(() => teams.find((t) => t.claimedByUserId === userId) ?? null, [teams, userId])
  const canEdit = Boolean(payload?.canEdit)
  const canUseCommissionerHub = isCommissioner === true || canEdit
  const native = isNativePlatform(String(league.platform ?? '').trim().toLowerCase() || 'manual')
  // Members tab (owner, 2026-11-29): the dues tracker's green P on each paid manager, as on the league's other screens.
  const paidIds = usePaidTeamIds(native ? leagueId : null)

  // Invite link (commissioners only) and co-owner invitations (my roster) depend on the payload.
  useEffect(() => {
    if (payload === undefined) return
    let live = true
    const id = encodeURIComponent(leagueId)
    if (payload && canEdit && native) {
      void getJson<{ inviteLink?: string; joinUrl?: string }>(`/api/commissioner/leagues/${id}/invite`).then((d) => { if (live) setInvite(d?.inviteLink ?? d?.joinUrl ?? null) })
    } else setInvite(null)
    const rosterId = myTeam?.externalId
    if (native && rosterId) {
      void getJson<{ invitations?: Array<{ id: string; acceptedAt: string | null; user?: { username?: string | null; displayName?: string | null } }> }>(`/api/leagues/${id}/team-coowners?rosterId=${encodeURIComponent(rosterId)}`).then((d) => {
        if (!live) return
        setCoOwners(d ? (d.invitations ?? []).map((i) => ({ id: i.id, accepted: Boolean(i.acceptedAt), name: i.user?.displayName || i.user?.username || 'Member' })) : null)
      })
    } else setCoOwners(null)
    return () => { live = false }
  }, [payload, canEdit, native, leagueId, myTeam?.externalId])

  // The stored findings are checked once as the screen opens; the list is read again only if that changed something.
  useFreshQueue(canUseCommissionerHub ? leagueId : null, () => setQueueRefresh((value) => value + 1))

  // Use the workspace's confirmed role so this read does not wait on the separate league settings request.
  // The Hub endpoint checks league permissions again before it reads the queue.
  useEffect(() => {
    if (!canUseCommissionerHub) {
      setTasks(null)
      setSnapshot(null)
      setAgenda(null)
      setRoto(false)
      setOpsData(null)
      return
    }
    let live = true
    const lang = language === 'es' ? 'es' : 'en'
    void getJson<{ tasks?: TaskCardsResult; extras?: LeagueOpsData; snapshot?: CommissionerSnapshotData | null; agenda?: CalendarEvent[]; roto?: boolean }>(`/api/leagues/${encodeURIComponent(leagueId)}/commissioner-hub?lang=${lang}`).then((d) => {
      if (live) {
        setTasks(d?.tasks ?? null)
        setOpsData(d?.extras ?? null)
        setSnapshot(d?.snapshot ?? null)
        setAgenda(d?.agenda ?? null)
        setRoto(Boolean(d?.roto))
      }
    })
    return () => { live = false }
  }, [canUseCommissionerHub, leagueId, language, queueRefresh, refreshKey])

  // Connected leagues (Phase C4): the Survivor islands, tournament round or Zombie universe, if any.
  const loadConnected = useCallback(async () => {
    const d = await getJson<{ group?: ConnectedGroup | null }>(`/api/leagues/${encodeURIComponent(leagueId)}/connected-leagues`)
    setConnected(d ? d.group ?? null : null)
  }, [leagueId])
  useEffect(() => {
    if (payload === undefined) return
    if (payload && canEdit && native) void loadConnected()
    else setConnected(null)
  }, [payload, canEdit, native, loadConnected])

  /** Every connected draft at once, through the group's own route (which checks its owner again). */
  const onScheduleConnectedDrafts = useCallback(async (isoDateTime: string): Promise<string | null> => {
    const plan = connected?.draftSchedule
    if (!plan) return tx('Only the group’s commissioner can schedule every draft at once.')
    const res = plan.kind === 'tournament'
      ? await sendJson('/api/tournament/draft', 'POST', { tournamentId: plan.tournamentId, roundNumber: plan.roundNumber, draftDateTime: isoDateTime })
      : await sendJson(`/api/zombie/universe/${encodeURIComponent(plan.universeId)}/draft-schedule`, 'POST', { mode: 'single', scheduledFor: isoDateTime })
    if (!res.ok) return res.error ?? tx('Could not set the drafts. Try again.')
    await loadConnected()
    return null
  }, [connected, loadConnected])

  const kind = useMemo(
    /*
     * The props first, then the settings read's own league fields: /core passes only what its rail
     * holds (id, name, platform, sport), so a guillotine or best-ball league opened there would
     * otherwise resolve as redraft.
     */
    () => {
      const pl = (payload?.league ?? {}) as Record<string, unknown>
      return resolveHubKind({
        leagueType: league.leagueType ?? (pl.leagueType as string | undefined),
        leagueVariant: league.leagueVariant ?? (pl.leagueVariant as string | null | undefined),
        settings: league.settings ?? payload?.settings ?? undefined,
        isDynasty: league.isDynasty ?? (pl.isDynasty as boolean | null | undefined),
        guillotineMode: league.guillotineMode ?? (pl.guillotineMode as boolean | null | undefined),
        bestBallMode: league.bestBallMode ?? (pl.bestBallMode as boolean | null | undefined),
      })
    },
    [league, payload],
  )
  // Supplemental and dispersal drafts: the same eligibility the draft setup pages use.
  const dynastyTools = useMemo(() => {
    const pl = (payload?.league ?? {}) as Record<string, unknown>
    return isLeagueEligibleForDispersalDraft({
      isDynasty: Boolean(league.isDynasty ?? pl.isDynasty),
      leagueType: (league.leagueType ?? (pl.leagueType as string | undefined)) ?? null,
      leagueVariant: (league.leagueVariant ?? (pl.leagueVariant as string | null | undefined)) ?? null,
    })
  }, [league, payload])

  /* ---------------------------------------------------------- actions */

  const onToggleSetting = useCallback(async (field: string, next: boolean) => {
    setBusyField(field)
    // Custom daily waivers (redraft League Setup, 2026-11-28): the switch writes the day-by-day schedule itself —
    // the one stored, else the default — so the days below it unlock at once. The flag alone created no schedule.
    let body: Record<string, unknown> = { leagueId, [field]: next }
    if (field === 'customDailyWaivers') {
      const fresh = await getJson<HubSettingsPayload>(`/api/league/settings?leagueId=${encodeURIComponent(leagueId)}`)
      const stored = readDailyWaiverScheduleFromSettings(fresh?.settingsSnapshot ?? null)
      body = { leagueId, dailyWaiverSchedule: { ...(stored ?? defaultDailyWaiverSchedule()), enabled: next } }
    }
    const r = field === DRAFT_ROOM_PICK_TRADING_FIELD
      ? await sendJson(`/api/leagues/${encodeURIComponent(leagueId)}/draft/settings`, 'PATCH', { pickTradeEnabled: next })
      : await sendJson('/api/league/settings', 'PATCH', body)
    setBusyField(null)
    if (!r.ok) { toast.error(tx(r.error ?? 'Save failed')); return }
    toast.success(tx('League setting saved'))
    await loadSettings()
  }, [leagueId, loadSettings])

  /**
   * The daily waiver run's hour (2026-11-28). The settings PATCH takes the whole schedule, so it is read
   * FRESH and only `processHour` changed, as the roster slot sheet does with its map: a screen opened an
   * hour ago must not write back day modes another tab has since changed.
   */
  const setDailyWaiverHour = useCallback(async (hour: number): Promise<string | null> => {
    setBusyField(DAILY_WAIVER_HOUR_FIELD)
    const fresh = await getJson<HubSettingsPayload>(`/api/league/settings?leagueId=${encodeURIComponent(leagueId)}`)
    // Redraft lists the hour live under a custom-daily flag that has no stored schedule yet (effectiveDailySchedule).
    const schedule = dailyScheduleWithHour(fresh?.settingsSnapshot ?? null, hour) ?? (fresh?.league?.customDailyWaivers === true ? (() => {
      const base = effectiveDailySchedule(fresh?.settingsSnapshot ?? null, true)
      return base && Number.isInteger(hour) && hour >= 0 && hour <= 23 ? { ...base, processHour: hour } : null
    })() : null)
    if (!schedule) {
      setBusyField(null)
      return tx('Custom daily waivers are off. Turn them on to set a processing time.')
    }
    const r = await sendJson('/api/league/settings', 'PATCH', { leagueId, dailyWaiverSchedule: schedule })
    setBusyField(null)
    if (!r.ok) return tx(r.error ?? 'Save failed')
    toast.success(tx('League setting saved'))
    await loadSettings()
    return null
  }, [leagueId, loadSettings])

  /** One setting from its picker (Sleeper-style rows, 2026-11-28): the same PATCH as a switch, one field. */
  const onSetSetting = useCallback(async (field: string, value: string | number | null): Promise<string | null> => {
    if (field === DAILY_WAIVER_HOUR_FIELD) return setDailyWaiverHour(Number(value))
    if (field.startsWith(DAILY_WAIVER_DAY_FIELD_PREFIX)) {
      // One day of the daily schedule: read FRESH and change only that day, as the hour does.
      setBusyField(field)
      const fresh = await getJson<HubSettingsPayload>(`/api/league/settings?leagueId=${encodeURIComponent(leagueId)}`)
      const schedule = dailyScheduleWithDay(fresh?.settingsSnapshot ?? null, field.slice(DAILY_WAIVER_DAY_FIELD_PREFIX.length), String(value), fresh?.league?.customDailyWaivers === true)
      if (!schedule) {
        setBusyField(null)
        return tx('Custom daily waivers are off. Turn them on to set each day.')
      }
      const r = await sendJson('/api/league/settings', 'PATCH', { leagueId, dailyWaiverSchedule: schedule })
      setBusyField(null)
      if (!r.ok) return tx(r.error ?? 'Save failed')
      toast.success(tx('League setting saved'))
      await loadSettings()
      return null
    }
    setBusyField(field)
    // Trade review has its own writer (it must reach every trade runtime's store); everything else is the settings PATCH.
    const r = COMMISSIONER_ROUTE_FIELDS.has(field)
      ? await sendJson(`/api/commissioner/leagues/${encodeURIComponent(leagueId)}`, 'PATCH', { [field]: value })
      : await sendJson('/api/league/settings', 'PATCH', { leagueId, [field]: value })
    setBusyField(null)
    if (!r.ok) return tx(r.error ?? 'Save failed')
    toast.success(tx('League setting saved'))
    await loadSettings()
    return null
  }, [leagueId, loadSettings, setDailyWaiverHour])

  /**
   * One scoring stat (2026-11-28): the commissioner scoring PUT already merges a partial rule list over
   * the league's rules, so one rule is sent. Mid-season it answers 409 with a confirmation code; that is
   * handed back for the sheet to ask, and `confirmMidSeasonChange` goes only with the second request.
   */
  const onSetScoringRule = useCallback(async (statKey: string, points: number, confirmMidSeason: boolean) => {
    const r = await sendJson(`/api/commissioner/leagues/${encodeURIComponent(leagueId)}/scoring`, 'PUT', {
      rules: [{ statKey, pointsValue: points, enabled: true }],
      ...(confirmMidSeason ? { [MID_SEASON_CONFIRM_FLAG]: true } : {}),
    })
    if (!r.ok) {
      const needsConfirm = r.json?.code === MID_SEASON_CONFIRMATION_CODE
      return { error: tx(r.error ?? 'Save failed'), needsConfirm }
    }
    toast.success(tx('League setting saved'))
    await loadSettings()
    return { error: null }
  }, [leagueId, loadSettings])

  /**
   * One roster slot (2026-11-28). The roster PUT replaces the whole slot map, so the map is read FRESH
   * here and only this slot changed in it: a screen opened an hour ago must not write back counts that
   * another tab has since changed. Mid-season it answers 409 with a confirmation code, as scoring does.
   */
  const onSetRosterSlot = useCallback(async (slotKey: string, count: number, confirmMidSeason: boolean) => {
    const url = `/api/commissioner/leagues/${encodeURIComponent(leagueId)}/roster-settings`
    const current = await getJson<{ config?: { slots?: Record<string, number> }; unifiedConfig?: unknown; slotDefs?: HubSlotDef[] }>(url)
    const slots = current?.config?.slots
    if (!slots || typeof slots !== 'object') return { error: tx('Could not read the current roster. Try again.') }
    const r = await sendJson(url, 'PUT', {
      slots: { ...slots, [slotKey]: count },
      templateKey: 'custom',
      ...(confirmMidSeason ? { [MID_SEASON_CONFIRM_FLAG]: true } : {}),
    })
    if (!r.ok) return { error: positionLimitText(language, tx(r.error ?? 'Save failed')), needsConfirm: r.json?.code === MID_SEASON_CONFIRMATION_CODE }
    const fixes = Number(r.json?.lineupsNeedingFixes ?? 0)
    toast.success(fixes > 0 ? tx(`Saved. ${fixes} lineup${fixes === 1 ? '' : 's'} now need a move; those managers were told.`) : tx('Saved'))
    const warnings = Array.isArray(r.json?.bestBallPoolWarnings) ? (r.json!.bestBallPoolWarnings as unknown[]).filter((w): w is string => typeof w === 'string') : []
    for (const w of warnings) toast.message(w)
    // The roster list is its own read: show the saved layout from the PUT's answer, slot bounds kept.
    setRoster({ unifiedConfig: r.json?.unifiedConfig ?? current.unifiedConfig, slotDefs: current.slotDefs })
    await loadSettings()
    return { error: null }
  }, [language, leagueId, loadSettings])

  const onSaveNote = useCallback(async (text: string): Promise<string | null> => {
    const r = await sendJson('/api/league/settings', 'PATCH', { leagueId, settingsMerge: { [COMMISSIONER_NOTES_KEY]: text.slice(0, 2000) } })
    if (!r.ok) return r.error
    await loadSettings()
    return null
  }, [leagueId, loadSettings])

  const onSaveTeamName = useCallback(async (name: string): Promise<string | null> => {
    const r = await sendJson(`/api/leagues/${encodeURIComponent(leagueId)}/my-team`, 'POST', { teamName: name })
    if (!r.ok) return r.error
    await loadSettings()
    return null
  }, [leagueId, loadSettings])

  const savePrefs = useCallback(async (next: NotificationPreferences) => {
    const prev = prefsRef.current
    prefsRef.current = next
    setPrefs(next) // optimistic
    const r = await sendJson('/api/user/profile', 'PATCH', { notificationPreferences: next })
    if (!r.ok) {
      prefsRef.current = prev
      setPrefs(prev)
      toast.error(tx(r.error ?? 'Could not save notification settings'))
    }
  }, [])

  const onToggleNotification = useCallback((id: NotificationCategoryId, on: boolean) => {
    const cur = prefsRef.current
    if (!cur) return
    void savePrefs(toggleCategory(cur, leagueId, id, !on))
  }, [leagueId, savePrefs])

  const onToggleLeagueNotifications = useCallback((on: boolean) => {
    const cur = prefsRef.current
    if (!cur) return
    void savePrefs(on ? followGlobal(cur, leagueId) : muteLeague(cur, leagueId))
  }, [leagueId, savePrefs])

  const onToggleCoCommissioner = useCallback(async (memberId: string, next: boolean) => {
    const r = await sendJson('/api/league/settings/co-commissioners', 'PATCH', { leagueId, memberId, isCoCommissioner: next })
    if (!r.ok) { toast.error(tx(r.error ?? 'Update failed')); return }
    toast.success(tx(next ? 'Co-commissioner added' : 'Co-commissioner removed'))
    await loadSettings()
  }, [leagueId, loadSettings])

  const onInviteCoOwner = useCallback(async (username: string): Promise<string | null> => {
    const rosterId = myTeam?.externalId
    if (!rosterId) return 'You need a team in this league to add a co-owner.'
    const r = await sendJson(`/api/leagues/${encodeURIComponent(leagueId)}/team-coowners`, 'POST', { rosterId, username })
    if (!r.ok) return r.error
    const inv = (r.json?.invitation ?? null) as { id?: string } | null
    setCoOwners((prev) => [...(prev ?? []), { id: inv?.id ?? `pending-${username}`, accepted: false, name: username }])
    return null
  }, [leagueId, myTeam?.externalId])

  const onCopy = useCallback((text: string) => {
    void navigator.clipboard?.writeText(text).then(() => toast.success(tx('Copied')), () => toast.error(tx('Copy failed')))
  }, [])

  const onShare = useMemo(() => {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return undefined
    return (url: string) => { void navigator.share({ title: league.name ?? tx('Join my league'), url }).catch(() => {}) }
  }, [league.name])

  /* ---------------------------------------------------------- view data */

  const weeklyHighs = useMemo(() => weeklyHighScores(playerHighs), [playerHighs])
  const data: HubViewData = useMemo(() => {
    const p = payload
    const snap = p?.settingsSnapshot ?? {}
    const teamCount = (p?.league?.teamCount as number | undefined) ?? league.leagueSize ?? null
    const leagueOn = prefs ? prefs.leagues?.[leagueId]?.enabled !== false && prefs.globalEnabled !== false : true
    const sport = (p?.league?.sport as string | undefined) ?? league.sport ?? null
    const notifGroups = buildNotificationGroups(kind, canEdit, sport)
    const notifOn: Partial<Record<NotificationCategoryId, boolean>> = {}
    if (prefs) for (const g of notifGroups) for (const r of g.rows) notifOn[r.id] = isLeagueCategoryOn({ ...prefs, leagues: { ...prefs.leagues, [leagueId]: { ...(prefs.leagues?.[leagueId] ?? {}), enabled: true } } }, leagueId, r.id)
    const noteRaw = snap[COMMISSIONER_NOTES_KEY]
    // Past seasons only: the season being played is left out (lib/league-settings-hub/recordBookModel.ts).
    const seasons = pastSeasonsFor(history?.seasons)
    const draftRow = (p?.settings ?? {}) as Record<string, unknown>
    const pl = (p?.league ?? {}) as Record<string, unknown>
    // The fresh read first; the page's own copy only fills in until it arrives. With neither, the look is not known.
    const skinSettings = p?.settingsSnapshot ?? league.settings ?? null
    const preset = (p?.league?.scoring as string | undefined) ?? p?.scoringConfig?.formatType ?? null

    return {
      leagueId,
      kind,
      pirateVariant: String(league.leagueVariant ?? p?.league?.leagueVariant ?? '').toLowerCase() === 'pirate',
      // The engine's own test (lib/king-of-the-hill/rules.ts), so the card shows exactly where the crown runs.
      kingOfTheHill: isKingOfTheHillLeague({
        leagueType: (league.leagueType ?? p?.league?.leagueType ?? null) as string | null,
        leagueVariant: (league.leagueVariant ?? p?.league?.leagueVariant ?? null) as string | null,
        settings: league.settings ?? p?.league?.settings ?? null,
      }),
      // Its defensive starters are the roster saved here; an imported league's lineup is its own site's.
      idpRoster: native && isIdpLeagueVariant((league.leagueVariant ?? p?.league?.leagueVariant ?? null) as string | null),
      leagueSkin: p === null && !skinSettings ? null : !skinSettings ? undefined : {
        // An imported league is one row per importer: the pick can sit on the commissioner's.
        current: readLeagueCustomSkin(skinSettings) ?? readLeagueCustomSkin({ af_league_skin: p?.pickedLeagueSkin }),
        art: leagueConceptArtUrl({
          leagueType: (league.leagueType ?? pl.leagueType ?? null) as string | null,
          leagueVariant: (league.leagueVariant ?? pl.leagueVariant ?? null) as string | null,
          settings: skinSettings,
          isDynasty: (league.isDynasty ?? pl.isDynasty ?? null) as boolean | null,
          guillotineMode: (league.guillotineMode ?? pl.guillotineMode ?? null) as boolean | null,
          bestBallMode: (league.bestBallMode ?? pl.bestBallMode ?? null) as boolean | null,
        }),
      },
      leagueName: (p?.league?.name as string | undefined) ?? league.name ?? 'League',
      leagueAvatarUrl: (p?.league?.logoUrl as string | undefined) ?? league.logoUrl ?? league.avatarUrl ?? null,
      sport,
      season: (p?.league?.season as number | undefined) ?? league.season ?? null,
      teamCount,
      leagueArt: null,
      canEdit,
      canUseCommissionerHub,
      isHeadCommissioner,
      importedFrom: native ? null : String(league.platform ?? '').replace(/^./, (c) => c.toUpperCase()),
      myTeam: p === undefined ? undefined : myTeam ? { name: myTeam.teamName || myTeam.ownerName || 'My Team', avatarUrl: myTeam.avatarUrl ?? null } : null,
      notifications: prefs === undefined ? undefined : prefs === null ? null : { groups: notifGroups, on: notifOn, leagueEnabled: leagueOn },
      general: p ? buildGeneralGroups(p, kind) : p === null ? [] : undefined,
      waivers: p ? buildWaiverGroups(p, kind) : p === null ? [] : undefined,
      typeRules: p ? buildTypeRuleGroups(p, kind) : p === null ? [] : undefined,
      pirateRules: p ? buildPirateRuleGroups(p, { keeper: kind === 'keeper' }) : undefined,
      commissionerNote: p === undefined ? undefined : typeof noteRaw === 'string' ? noteRaw : null,
      // The commissioner's cap on each position; an imported league's belong to its own site.
      positionLimits: native && p ? leaguePositionLimits({ sport, platform: 'manual', settings: snap }) : null,
      roster: roster === undefined ? undefined : roster ? buildRosterItems(roster.unifiedConfig as Parameters<typeof buildRosterItems>[0], roster.slotDefs, sport) : null,
      scoring: p === undefined ? undefined : p?.scoringConfig?.rules?.length ? { preset: scoringFormatText(preset), categories: groupScoringRules(p.scoringConfig.rules, sport) } : null,
      // A draft past setup keeps its format: the draft pickers stand down (buildDraftGroups).
      draft: p ? buildDraftGroups(p, { draftStarted: orderStatus != null && !DRAFT_NOT_STARTED.has(orderStatus) }) : p === null ? [] : undefined,
      draftOrder: order,
      members: p === undefined ? undefined : teams.map((t) => ({
        id: t.id,
        name: t.ownerName || t.teamName || 'Open team',
        teamName: t.teamName ?? null,
        avatarUrl: t.avatarUrl ?? null,
        isCommissioner: Boolean(t.isCommissioner),
        isCoCommissioner: Boolean(t.isCoCommissioner),
        isYou: t.claimedByUserId === userId,
        paid: paidIds.has(t.id) || (t.externalId != null && paidIds.has(String(t.externalId))),
      })),
      coOwners: coOwners === undefined ? undefined : coOwners === null || !myTeam?.externalId ? null : { rosterId: myTeam.externalId, invitations: coOwners },
      invite: p === undefined || invite === undefined ? undefined : { link: invite ?? null, filled: teams.filter((t) => t.claimedByUserId).length, capacity: teamCount },
      draftHistory: p === undefined ? undefined : draftRow.draftType || order?.length ? { title: `${(p?.league?.season as number | undefined) ?? league.season ?? ''} ${kind === 'dynasty' ? 'Rookie Draft' : 'Season Draft'}`.trim(), status: [orderStatus ? orderStatus.replace(/_/g, ' ') : null, draftRow.draftType ? String(draftRow.draftType) : null, draftRow.rounds ? `${draftRow.rounds} rounds` : null].filter(Boolean).join(' · ') || 'Scheduled',
        // Record Book (owner, 2026-11-29): a finished draft opens its results — every pick, and how each manager drafted.
        resultsHref: orderStatus === 'completed' ? `/league/${encodeURIComponent(leagueId)}/draft-results` : null } : null,
      seasons: history === undefined ? undefined : seasons ?? null,
      standings: history === undefined ? undefined : history ? buildAllTimeStandings(history.allTimeStandings) : null,
      // Weekly scores from final results only. The record-book engine's `highest_score` rows are season
      // totals (recordBookModel.weeklyHighScores says why), so this list no longer reads them.
      highScores: weeklyHighs.rows,
      highScoresSeasons: weeklyHighs.seasons,
      playerHighScores: playerHighs === undefined ? undefined : playerHighs ? { seasons: playerHighs.seasons, rows: playerHighs.rows.map((r) => ({ rank: r.rank, name: r.playerName, team: r.teamName, season: r.season, week: r.week, points: r.points.toFixed(2) })) } : null,
      correctionWeeks: corrections,
      commissionerTasks: tasks,
      commissionerSnapshot: snapshot,
      commissionerAgenda: agenda,
      roto,
      opsData,
      afOptions: p ? buildAfOptions(p, kind, leagueId) : p === null ? [] : undefined,
      connected,
      dynastyTools: canEdit && native && dynastyTools,
    }
  }, [payload, league, kind, canEdit, canUseCommissionerHub, isHeadCommissioner, native, myTeam, prefs, roster, order, orderStatus, teams, userId, coOwners, invite, history, playerHighs, weeklyHighs, corrections, leagueId, tasks, connected, paidIds, dynastyTools, opsData, snapshot, agenda, roto])

  const slots = useMemo(
    () => ({
      ...(canUseCommissionerHub && native ? { rivalryWeek: <RivalryWeekCard leagueId={leagueId} /> } : {}),
      ...(canUseCommissionerHub ? { storyline: <StorylineStudio leagueId={leagueId} upsell="note" /> } : {}),
      ...(canUseCommissionerHub && native && setupDecisions ? { setupDecisions } : {}),
      ...(canUseCommissionerHub && !native && extraSlots?.importedCommish ? { importedCommish: extraSlots.importedCommish } : {}),
      ...(canUseCommissionerHub && !native && extraSlots?.importedHost ? { importedHost: extraSlots.importedHost } : {}),
      ...(canUseCommissionerHub && native && extraSlots?.nativeUndo ? { nativeUndo: extraSlots.nativeUndo } : {}),
      // Native or imported: the same meter, and Commissioner OS for the owner (2026-12-02, one layout).
      ...(canUseCommissionerHub && extraSlots?.leagueHealth ? { leagueHealth: extraSlots.leagueHealth } : {}),
      ...(canUseCommissionerHub && extraSlots?.commissionerOs ? { commissionerOs: extraSlots.commissionerOs } : {}),
      // Who is waiting on the commissioner for a seat (native leagues: joins happen here, not on a host).
      ...(canUseCommissionerHub && native ? { joinRequests: <JoinRequestsSlot leagueId={leagueId} /> } : {}),
      // An imported league's rules are the host's; its skin is AllFantasy's, so its commissioner picks one here.
      ...(!native && canEdit && payload
        ? {
            leagueSkin: (
              <div className="af-core af-lsh-core-host af-league-admin min-w-0">
                <ImportedLeagueSkin
                  leagueId={leagueId}
                  league={{ ...payload.league, settings: payload.settingsSnapshot }}
                  canEdit={canEdit}
                  hasAfCommissionerSub={Boolean(payload.hasAfCommissionerSub)}
                  headingHidden
                />
              </div>
            ),
          }
        : {}),
      // Any member, native or imported (the export reads the league's pool either way).
      exportCsv: <HubCsvDownload leagueId={leagueId} />,
      // Any member, any platform: the league's all-time marks and head-to-head records. A guillotine league has
      // no weekly opponents, so it gets neither.
      ...(kind !== 'guillotine' ? { leagueRecords: <LeagueRecords leagueId={leagueId} />, rivalries: <LeagueRivalries leagueId={leagueId} /> } : {}),
      // Any member reads the league's docs and lore; the card shows its editor to a commissioner (the route decides).
      leagueDocs: <LeagueDocs leagueId={leagueId} />,
      // Copy league: the panel decides for itself (on, AllFantasy-hosted, NFL, you have a team).
      ...(native ? { copyLeague: <CopyLeaguePanel leagueId={leagueId} mode="mine" /> } : {}),
      // My Settings' own choices (redraft's Sleeper layout, 2026-11-28; the view shows them only there).
      ...(native && myTeam
        ? {
            myDraftMusic: <MyDraftMusicPanel leagueId={leagueId} />,
            myLineupHelp: <MyLineupHelpPanel key={leagueId} leagueId={leagueId} autoLineups={HUB_KIND_META[kind].autoLineups} />,
          }
        : {}),
    }),
    [canUseCommissionerHub, canEdit, native, leagueId, payload, myTeam, kind, setupDecisions, extraSlots],
  )

  return (
    <LeagueSettingsHubView
      data={data}
      initialTab={initialTab}
      busyField={busyField}
      advanced={advanced}
      slots={slots}
      onTabChange={onTabChange}
      sleeperLayout={sleeperLayout}
      directEditor={directEditor}
      inlineEditor={pageEditor}
      cb={{
        onToggleSetting: (f, n) => void onToggleSetting(f, n),
        onSetSetting,
        onSetScoringRule,
        onSetRosterSlot,
        onSaveTeamName,
        onSaveNote,
        onToggleNotification,
        onToggleLeagueNotifications,
        onToggleCoCommissioner: (m, n) => void onToggleCoCommissioner(m, n),
        onInviteCoOwner,
        onOpenEditor,
        onLeaveLeague,
        onCopy,
        onOpenTab,
        onShare,
        onScheduleConnectedDrafts,
        onRefreshCommissionerQueue: () => setQueueRefresh((value) => value + 1),
      }}
    />
  )
}
