'use client'

/**
 * components/league-settings/DraftSettingsCommissionerPanel.tsx
 * Commissioner Draft tab: schedule, draft type, pick clock (+ pace label), overnight auto-pause
 * (slow drafts only), CPU auto-pick, rounds (= draftable roster spots unless an AF Commissioner
 * overrides), draft order (Fill with CI, Randomize ×N, set by hand), and the rookie order for dynasty-family
 * leagues (plus the live order card, `LiveRookieOrderPanel`). Persists through /api/leagues/[leagueId]/draft/settings and
 * /api/leagues/[leagueId]/draft/randomize-order. Built for a 360–390px phone first.
 *
 * Timer / pace / rounds rules live in lib/draft/draftSettingsPolicy.ts and are shared with the
 * server, which re-applies them on save.
 */

import { getIntlLocale } from '@/lib/i18n/constants'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { idPart, useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import { Calendar, Clock, ListOrdered, Shuffle, Sparkles, Info, ChevronDown, Trophy, TrendingDown, X } from 'lucide-react'
import { useLanguage } from '@/components/i18n/LanguageProviderClient'
import { SettingsSwitch } from '@/components/league-settings/SettingsSwitch'
import { RookieLotteryBoard } from '@/components/draft/RookieLotteryBoard'
import { isSpecialRookieOrderMode, SPECIAL_ROOKIE_ORDER_MODES, type RookieLotteryFormat, type RookieLotteryRanking, type SpecialRookieOrderMode } from '@/lib/rookie-order/specialRookieOrder'
import { rookieLotteryPlan } from '@/lib/rookie-order/rookieBallLottery'
import { lotteryTankCheck } from '@/lib/rookie-order/lotteryTankCheck'
import { DraftDayKit } from '@/components/draft-day/DraftDayKit'
import { LiveRookieOrderPanel } from '@/components/league-settings/LiveRookieOrderPanel'
import { DraftOrderEditor } from '@/components/league-settings/DraftOrderEditor'
import { draftOrderCanChange } from '@/lib/draft-order/manualDraftOrder'
import {
  LEGACY_TIMER_SECONDS,
  RANDOMIZE_COUNT_OPTIONS,
  STANDARD_TIMER_SECONDS,
  classifyDraftPace,
  customTimerToSeconds,
  randomizeStepMs,
  secondsToCustomParts,
  slowDraftPauseAllowed,
  timerSelectOptions,
  type CustomTimerUnit,
  type DraftPace,
} from '@/lib/draft/draftSettingsPolicy'
import { DEFAULT_LEAGUE_TIMEZONE, timeZoneShortName, utcToWallClock, wallClockToUtc } from '@/lib/timezone'
import { startsAtScheduledTimeRegardlessOfAutostart } from '@/lib/draft/redraftScheduledStart'
import { MAX_PICK_TIMER_RULES, normalizePickTimerRules, type PickTimerRule } from '@/lib/draft-order/pickTimer'
import { YOUTUBE_STATIONS } from '@/lib/draft-music/youtube'
import { isAutoAuction, isDraftExecutionMode, type DraftExecutionMode } from '@/lib/draft-types/draftTypeRegistry'
import type { StartupDraftChoice } from '@/lib/draft-defaults/startupCollegeDraft'
import { SettingsSaveRow } from '@/components/league-settings/home/SettingsSaveRow'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface DraftTeamSlot {
  position: number
  /** Present for a real team; null for an empty seat. */
  teamId?: string | null
  teamName: string | null
  ownerName: string | null
  avatarUrl: string | null
  isEmpty: boolean
}

interface ComputedRounds {
  rounds: number
  /** The roster spots this draft fills, not every spot the roster has. */
  spots: number
  taxi: 'drafted' | 'not_drafted' | null
}

type T = (key: string) => string

/** Keys exist for every standard and legacy value: `lsEd.dr.timer.s<seconds>`. */
const KEYED_TIMERS = new Set<number>([...STANDARD_TIMER_SECONDS, ...LEGACY_TIMER_SECONDS])

const ROUND_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 22, 25, 28, 30, 35, 40, 45, 50]

const CUSTOM_VALUE = 'custom'

const fill = (s: string, vars: Record<string, string | number>) =>
  Object.entries(vars).reduce((acc, [k, v]) => acc.split(`{{${k}}}`).join(String(v)), s)

function formatTimer(seconds: number, t: T): string {
  if (KEYED_TIMERS.has(seconds)) return t(`lsEd.dr.timer.s${seconds}`)
  // Every whole hour 1–24 is a list value, not a custom one.
  if (seconds % 3600 === 0 && seconds <= 24 * 3600) return fill(t('lsEd.dr.v2.hoursN'), { n: seconds / 3600 })
  let short: string
  if (seconds < 60) short = fill(t('lsEd.dr.v2.fmtSec'), { n: seconds })
  else if (seconds < 3600) short = fill(t('lsEd.dr.v2.fmtMin'), { n: Math.round((seconds / 60) * 10) / 10 })
  else short = fill(t('lsEd.dr.v2.fmtHr'), { n: Math.round((seconds / 3600) * 100) / 100 })
  return fill(t('lsEd.dr.v2.customValue'), { value: short })
}


// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/** One shuffle being replayed: positions into `teams`, the run size, and which pass is on screen. */
interface ShuffleReplay {
  teams: Array<{ teamName: string | null; ownerName: string | null; avatarUrl: string | null }>
  steps: number[][]
  index: number
}

interface Props {
  leagueId: string
  /**
   * AF Commissioner subscription (AF Supreme includes it) — unlocks every hour 1–24 in the pick
   * timer, the custom timer, the rounds override and the randomize count.
   */
  hasAfCommissionerSub?: boolean
}

export function DraftSettingsCommissionerPanel({ leagueId, hasAfCommissionerSub = false }: Props) {
  const { t, language } = useLanguage()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [isCommissioner, setIsCommissioner] = useState(false)
  const [serverSub, setServerSub] = useState(false)
  const hasSub = hasAfCommissionerSub || serverSub

  // Draft config
  const [draftType, setDraftType] = useState<string>('snake')
  /*
   * Live, offline (in person, the commissioner enters picks) or auto (the CPU drafts for everyone). Chosen at
   * create; this is the one screen that changes it afterwards (best ball audit item E). Sent only when it
   * changed, and only before the draft starts — the route refuses a change after that.
   */
  const [executionMode, setExecutionMode] = useState<DraftExecutionMode>('live')
  const savedMode = useRef<DraftExecutionMode>('live')
  const [rounds, setRounds] = useState<number>(15)
  const [computedRounds, setComputedRounds] = useState<ComputedRounds | null>(null)
  const [timerSeconds, setTimerSeconds] = useState<number>(28800)
  const [autostartEnabled, setAutostartEnabled] = useState(false)
  // Native redraft drafts start at their time whatever Autostart says, so the toggle is hidden for them.
  // The saved value is still sent back unchanged on save.
  const [startsAtScheduledTime, setStartsAtScheduledTime] = useState(false)
  const [cpuAutoPickEnabled, setCpuAutoPickEnabled] = useState(true)
  const [slowDraftPauseEnabled, setSlowDraftPauseEnabled] = useState(false)
  const [slowDraftPauseFrom, setSlowDraftPauseFrom] = useState('21:00')
  const [slowDraftPauseTo, setSlowDraftPauseTo] = useState('09:00')
  // Step 4b (owner, 2026-11-29): reversal at any round (3RR, 7RR…) and a clock that changes at a round.
  const [draftStatus, setDraftStatus] = useState('pre_draft')
  const [reversalRound, setReversalRound] = useState<number | null>(null)
  // What the server holds: the reversal round is sent only when it changed, because once the draft starts
  // the route refuses ANY reversal write — sending it unchanged would fail every other save.
  const savedReversal = useRef<number | null>(null)
  /*
   * The round count on screen when the settings loaded (or were last saved). A save sends `rounds` only
   * when the commissioner changed it: saving the timer or the reversal round must not resize the draft.
   * It used to send the roster-computed count on every save, so a draft of 18 quietly became 21.
   */
  const savedRounds = useRef<number | null>(null)
  const [timerRules, setTimerRules] = useState<PickTimerRule[]>([])
  /*
   * Devy and C2C, before the startup draft: two drafts (pro, then college) or one merged draft. Null for every other
   * league and once the draft has a pick. The server resizes the draft when the choice changes, so that save sends no
   * round count of its own.
   */
  const [startupDrafts, setStartupDrafts] = useState<StartupDraftChoice | null>(null)
  const [mergeDrafts, setMergeDrafts] = useState(false)

  // Custom timer editor (AF Commissioner)
  const [customOpen, setCustomOpen] = useState(false)
  const [customAmount, setCustomAmount] = useState('')
  const [customUnit, setCustomUnit] = useState<CustomTimerUnit>('minutes')
  const [customError, setCustomError] = useState<string | null>(null)

  // Draft date/time — empty until the commissioner picks one.
  const [draftDate, setDraftDate] = useState<string>('')
  const [draftTime, setDraftTime] = useState<string>('')
  // Both are wall-clock in the LEAGUE's timezone, whatever the viewer's browser zone is.
  const [leagueTimezone, setLeagueTimezone] = useState<string>(DEFAULT_LEAGUE_TIMEZONE)

  // Draft order
  const [teams, setTeams] = useState<DraftTeamSlot[]>([])
  const [orderLocked, setOrderLocked] = useState(false)
  const [runsOnSleeper, setRunsOnSleeper] = useState(false)
  // Setting the order by hand: the editor takes the place of the list until it is saved or cancelled.
  const [editingOrder, setEditingOrder] = useState(false)
  const [orderError, setOrderError] = useState<string | null>(null)
  const setByHandRef = useRef<HTMLButtonElement>(null)
  const [fillInfoOpen, setFillInfoOpen] = useState(false)
  const [randomizeCount, setRandomizeCount] = useState('1')
  // Team whose manager chose the count ('' = the commissioner). Credited in league chat.
  const [chosenBy, setChosenBy] = useState('')
  // Every shuffle is shown: the server returns each pass and the list steps through them.
  const [replay, setReplay] = useState<ShuffleReplay | null>(null)
  const [shuffleLog, setShuffleLog] = useState<Array<{ n: number; first: string }>>([])
  const replayTimer = useRef<ReturnType<typeof setInterval> | null>(null)
  useEffect(() => () => { if (replayTimer.current) clearInterval(replayTimer.current) }, [])

  // Rookie draft order (dynasty/C2C/devy only)
  const [isDynastyLike, setIsDynastyLike] = useState(false)
  const [rookieMode, setRookieMode] = useState<'worst_to_first' | 'reverse_max_pf' | SpecialRookieOrderMode>('worst_to_first')
  const [supportsSpecialOrders, setSupportsSpecialOrders] = useState(false)
  const [activeSpecialMode, setActiveSpecialMode] = useState<SpecialRookieOrderMode | null>(null)
  const [rookiePreviewMode, setRookiePreviewMode] = useState<string | null>(null)
  const [rookiePreviewLoading, setRookiePreviewLoading] = useState(false)
  const rookieRequest = useRef(0)
  const [rookieEnabled, setRookieEnabled] = useState(false)
  const [lottery, setLottery] = useState<{ format: RookieLotteryFormat; ranking: RookieLotteryRanking }>({ format: 'nba_2027', ranking: 'record' })
  const [savedLottery, setSavedLottery] = useState(lottery)
  const [lotteryTeams, setLotteryTeams] = useState(0)
  // Whether the owner's plan lets lowest max PF be automated (the route's `canAutomate`).
  const [rookieCanAutomate, setRookieCanAutomate] = useState(false)
  const [rookieSlots, setRookieSlots] = useState<Array<{
    slot: number; teamName: string; ownerName: string; avatarUrl: string | null
    orderLabel: string; isPlayoffTeam: boolean; playoffFinish: string | null
  }>>([])
  const [rookieNextSeason, setRookieNextSeason] = useState(0)
  const [rookieWarning, setRookieWarning] = useState<string | null>(null)
  const [rookieSaving, setRookieSaving] = useState(false)

  const ids = {
    autostart: useHydrationSafeId(), slowPause: useHydrationSafeId(), cpu: useHydrationSafeId(), rookieAuto: useHydrationSafeId(), timer: useHydrationSafeId(),
    draftType: useHydrationSafeId(), rounds: useHydrationSafeId(), fillInfo: useHydrationSafeId(), customAmount: useHydrationSafeId(), customUnit: useHydrationSafeId(),
    randomizeCount: useHydrationSafeId(), chosenBy: useHydrationSafeId(), shuffleLog: useHydrationSafeId(), mode: useHydrationSafeId(),
    mergeDrafts: useHydrationSafeId(),
  }

  const flash = useCallback((msg: string) => {
    setNotice(msg)
    setTimeout(() => setNotice((cur) => (cur === msg ? null : cur)), 2500)
  }, [])

  const applySettings = useCallback((data: Record<string, any>) => {
    setIsCommissioner(Boolean(data.isCommissioner))
    setServerSub(Boolean(data.hasAfCommissionerSub))
    const cfg = data.config ?? {}
    setDraftType(cfg.draft_type ?? cfg.snake_or_linear ?? 'snake')
    const loadedRounds = typeof cfg.rounds === 'number' ? cfg.rounds : 15
    setRounds(loadedRounds)
    savedRounds.current = loadedRounds
    if (typeof cfg.timer_seconds === 'number' && cfg.timer_seconds > 0) setTimerSeconds(cfg.timer_seconds)
    setAutostartEnabled(Boolean(data.autostartEnabled ?? cfg.autostart))
    setStartsAtScheduledTime(startsAtScheduledTimeRegardlessOfAutostart(data.scheduledStartLeague))
    setCpuAutoPickEnabled(data.cpuAutoPickEnabled ?? cfg.autopick_behavior !== 'skip')
    setSlowDraftPauseEnabled(Boolean(data.slowDraftPauseEnabled))
    if (data.slowDraftPauseFrom) setSlowDraftPauseFrom(data.slowDraftPauseFrom)
    if (data.slowDraftPauseTo) setSlowDraftPauseTo(data.slowDraftPauseTo)
    setDraftStatus(typeof data.draftStatus === 'string' ? data.draftStatus : 'pre_draft')
    const mode: DraftExecutionMode = isDraftExecutionMode(data.draftUISettings?.executionMode) ? data.draftUISettings.executionMode : 'live'
    setExecutionMode(mode)
    savedMode.current = mode
    const rr = typeof cfg.reversal_round === 'number' && cfg.reversal_round >= 2 ? cfg.reversal_round : cfg.third_round_reversal ? 3 : null
    setReversalRound(rr)
    savedReversal.current = rr
    setTimerRules(normalizePickTimerRules(cfg.timer_rules))
    const tz = typeof data.timezone === 'string' && data.timezone ? data.timezone : DEFAULT_LEAGUE_TIMEZONE
    setLeagueTimezone(tz)
    const local = data.draftDate ? utcToWallClock(data.draftDate, tz) : null
    if (local) { setDraftDate(local.date); setDraftTime(local.time) }
    if (Array.isArray(data.teams)) setTeams(data.teams)
    setOrderLocked(Boolean(data.draftOrderLocked))
    setRunsOnSleeper(Boolean(data.draftRunsOnSleeper))
    const cr = data.computedRounds
    setComputedRounds(cr && typeof cr.rounds === 'number' ? { rounds: cr.rounds, spots: cr.draftedSpots ?? cr.rosterSpots, taxi: cr.taxi ?? null } : null)
    // A roster with no college spots has one draft whichever way the switch points, so there is no choice to show.
    const choice: StartupDraftChoice | null = data.startupDrafts?.separate?.college > 0 ? data.startupDrafts : null
    setStartupDrafts(choice)
    setMergeDrafts(choice?.mode === 'merged')
  }, [])

  const loadSettings = useCallback(async () => {
    const r = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/settings`, { cache: 'no-store' })
    // A failed refresh must not blank the settings already on screen.
    if (r.ok === false) throw new Error('draft settings did not load')
    const data = await r.json()
    applySettings(data ?? {})
  }, [leagueId, applySettings])

  // Load
  useEffect(() => {
    let active = true
    loadSettings()
      .catch(() => { if (active) setError(t('lsEd.dr.loadFailed')) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leagueId])

  // Load rookie draft order (dynasty/C2C/devy only)
  const loadRookieOrder = useCallback(async (mode?: string) => {
    const request = ++rookieRequest.current
    setRookiePreviewLoading(true)
    try {
      const modeParam = mode ? `?mode=${mode}` : ''
      const res = await fetch(
        `/api/commissioner/leagues/${encodeURIComponent(leagueId)}/rookie-draft-order${modeParam}`,
        { cache: 'no-store' }
      )
      if (request !== rookieRequest.current) return
      if (res.status === 400) { setIsDynastyLike(false); return }
      const data = await res.json()
      if (request !== rookieRequest.current) return
      if (!res.ok || data.error) { setRookieWarning(t('lsEd.dr.loadFailed')); return }
      setIsDynastyLike(true)
      if (!mode) {
        setRookieMode(data.savedMode ?? data.mode ?? 'worst_to_first')
        setRookieEnabled(data.enabled ?? false)
        if (data.lotterySettings) { setLottery(data.lotterySettings); setSavedLottery(data.lotterySettings) }
      }
      if (data.mode === 'nba_lottery') setLotteryTeams(data.odds?.length || data.finishBalls?.length || 0)
      setRookiePreviewMode(data.mode)
      setSupportsSpecialOrders(Boolean(data.supportsSpecialOrders))
      setActiveSpecialMode(data.activeSpecialMode ?? null)
      setRookieCanAutomate(data.canAutomate === true)
      setRookieSlots(data.slots ?? [])
      setRookieNextSeason(data.season ?? 0)
      setRookieWarning(data.warning ?? null)
    } catch {
      if (request === rookieRequest.current) setRookieWarning(t('lsEd.dr.loadFailed'))
    } finally {
      if (request === rookieRequest.current) setRookiePreviewLoading(false)
    }
  }, [leagueId, t])

  useEffect(() => { loadRookieOrder() }, [loadRookieOrder])

  // Save rookie draft order config. Only automating lowest max PF is AF Commissioner.
  const saveRookieConfig = useCallback(async () => {
    setRookieSaving(true); setError(null)
    try {
      const res = await fetch(
        `/api/commissioner/leagues/${encodeURIComponent(leagueId)}/rookie-draft-order`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: rookieMode, enabled: rookieEnabled,
            ...(rookieMode === 'nba_lottery' ? { lotteryFormat: lottery.format, lotteryRanking: lottery.ranking } : {}),
          }),
        }
      )
      const data = await res.json()
      if (!res.ok) { setError(data.errorCode === 'AF_COMMISSIONER_REQUIRED' ? t('lsEd.dr.rookieAutoPlan') : data.error ?? t('lsEd.saveFailed')); return }
      flash(t('lsEd.dr.saved'))
      await loadRookieOrder()
    } catch { setError(t('lsEd.requestFailed')) }
    finally { setRookieSaving(false) }
  }, [leagueId, rookieMode, rookieEnabled, lottery, loadRookieOrder, flash, t])

  const pace = classifyDraftPace(timerSeconds)
  const pauseAllowed = slowDraftPauseAllowed(timerSeconds)
  // The draft's own count. Without AF Commissioner the only other count is the roster's, and only on purpose.
  const effectiveRounds = rounds
  const switchingDrafts = startupDrafts != null && mergeDrafts !== (startupDrafts.mode === 'merged')
  const chosenStartup = startupDrafts && (mergeDrafts ? startupDrafts.merged : startupDrafts.separate)
  const roundsAfterSave = switchingDrafts && chosenStartup ? chosenStartup.rounds : rounds
  // A clock change or a reversal needs a round that exists before the save and after it.
  const lastRuleRound = Math.min(rounds, roundsAfterSave)
  const onMergeDrafts = (on: boolean) => {
    setMergeDrafts(on)
    // The switch decides the length: a round count picked but not saved yet goes back to the draft's own.
    if (savedRounds.current != null) setRounds(savedRounds.current)
  }

  // Save all settings
  const saveSettings = useCallback(async () => {
    setSaving(true); setError(null); setNotice(null)
    try {
      const payload: Record<string, unknown> = {
        draft_type: draftType,
        snake_or_linear: draftType,
        pick_order_rules: draftType,
        timer_seconds: timerSeconds,
        autopick_behavior: cpuAutoPickEnabled ? 'queue-first' : 'skip',
        cpuAutoPick: cpuAutoPickEnabled,
        autostart: autostartEnabled,
        slowDraftPauseEnabled: slowDraftPauseEnabled && pauseAllowed,
        slowDraftPauseFrom,
        slowDraftPauseTo,
        // Rules past the last round can never apply; an auction has a bid timer, not a pick clock.
        timer_rules: draftType === 'auction' ? [] : timerRules.filter((r) => r.fromRound <= lastRuleRound),
      }
      if (effectiveRounds !== savedRounds.current) payload.rounds = effectiveRounds
      const wantReversal = draftType === 'snake' && reversalRound != null && reversalRound <= lastRuleRound ? reversalRound : null
      if (draftStatus === 'pre_draft' && wantReversal !== savedReversal.current) payload.reversal_round = wantReversal
      if (draftStatus === 'pre_draft' && executionMode !== savedMode.current) payload.executionMode = executionMode
      const wantStartup = switchingDrafts ? (mergeDrafts ? 'merged' : 'separate') : null
      if (wantStartup) payload.sessionVariant = { startupDraftMode: wantStartup }
      if (draftDate) {
        const instant = wallClockToUtc(draftDate, draftTime || '19:30', leagueTimezone)
        if (instant) payload.draftDate = instant.toISOString()
        if (!draftTime) setDraftTime('19:30')
      }
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) { const d = await res.json().catch(() => ({})); setError(d.error ?? t('lsEd.failedToSave')); return }
      const d = await res.json().catch(() => ({}))
      if (typeof d?.config?.rounds === 'number') { setRounds(d.config.rounds); savedRounds.current = d.config.rounds }
      else if ('rounds' in payload) savedRounds.current = effectiveRounds
      if ('reversal_round' in payload) savedReversal.current = wantReversal
      if ('executionMode' in payload) savedMode.current = executionMode
      if (wantStartup) {
        const mode = d?.variantSettings?.sessionVariant?.startupDraftMode ?? null
        setStartupDrafts((cur) => (cur && mode ? { ...cur, mode } : null))
        // The draft has a new length, and what is measured against it (the roster's own count) moved with it.
        await loadSettings().catch(() => {})
        // The first pick can land while this screen is open; the server then leaves the draft as it is.
        if (mode !== wantStartup) { setError(t('lsEd.dr.v2.mergeDraftsTooLate')); return }
      }
      flash(t('lsEd.dr.saved'))
    } catch { setError(t('lsEd.requestFailed')) }
    finally { setSaving(false) }
  }, [leagueId, draftType, effectiveRounds, timerSeconds, cpuAutoPickEnabled, autostartEnabled, slowDraftPauseEnabled, pauseAllowed,
    slowDraftPauseFrom, slowDraftPauseTo, draftDate, draftTime, leagueTimezone, flash, t, timerRules, reversalRound, draftStatus, executionMode,
    lastRuleRound, switchingDrafts, mergeDrafts, loadSettings])

  // Randomize draft order — once for everyone, 1–100 times for AF Commissioner (posted to chat).
  // The server shuffles and saves; the panel then shows every pass it made, then the final order.
  const runRandomize = useCallback(async (times: number, chosenByTeamId: string) => {
    setSaving(true); setError(null); setShuffleLog([])
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/randomize-order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(chosenByTeamId ? { times, chosenByTeamId } : { times }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setError(d.error ?? t('lsEd.dr.randomizeFailed')); setSaving(false); return }
      if (!Array.isArray(d.teams) || !d.teams.length) { setError(t('lsEd.dr.noTeamsRandomize')); setSaving(false); return }
      const ran = typeof d.times === 'number' ? d.times : times
      const finish = () => {
        setReplay(null)
        setTeams(d.teams)
        setSaving(false)
        flash(ran > 1 ? fill(t('lsEd.dr.v2.randomizedN'), { n: ran }) : t('lsEd.dr.v2.randomizedOnce'))
      }
      const stepTeams = Array.isArray(d.stepTeams) ? d.stepTeams : null
      const steps: number[][] = Array.isArray(d.steps) ? d.steps : []
      if (!stepTeams || steps.length === 0) { finish(); return }
      const nameAt = (i: number) => stepTeams[i]?.teamName ?? stepTeams[i]?.ownerName ?? ''
      setReplay({ teams: stepTeams, steps, index: 0 })
      setShuffleLog([{ n: 1, first: nameAt(steps[0]![0]!) }])
      let index = 0
      replayTimer.current = setInterval(() => {
        index += 1
        if (index >= steps.length) {
          if (replayTimer.current) clearInterval(replayTimer.current)
          replayTimer.current = null
          finish()
          return
        }
        const at = index
        setReplay((cur) => (cur ? { ...cur, index: at } : cur))
        setShuffleLog((log) => [{ n: at + 1, first: nameAt(steps[at]![0]!) }, ...log])
      }, randomizeStepMs(steps.length))
    } catch { setError(t('lsEd.requestFailed')); setSaving(false) }
  }, [leagueId, flash, t])

  const onRandomizeClick = () => {
    void runRandomize(hasSub ? Number(randomizeCount) || 1 : 1, hasSub ? chosenBy : '')
  }

  const closeOrderEditor = useCallback(() => {
    setEditingOrder(false); setOrderError(null)
    // The button is back on the next frame; put the keyboard where it was.
    requestAnimationFrame(() => setByHandRef.current?.focus({ preventScroll: true }))
  }, [])

  const saveOrderByHand = useCallback(async (teamIds: string[]) => {
    setSaving(true); setOrderError(null); setShuffleLog([])
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/order`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ teamIds }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setOrderError(d.error ?? t('lsEd.failedToSave')); return }
      const byId = new Map(teams.map((x) => [x.teamId, x]))
      let next = 0
      setTeams(teams.map((x, i) => (x.isEmpty || !x.teamId ? x : { ...byId.get(teamIds[next++])!, position: i + 1 })))
      closeOrderEditor()
      flash(t(d.chatPosted === false && d.changed !== false ? 'lsEd.dr.hand.savedNoChat' : 'lsEd.dr.hand.saved'))
    } catch { setOrderError(t('lsEd.requestFailed')) }
    finally { setSaving(false) }
  }, [leagueId, teams, closeOrderEditor, flash, t])

  // Fill empty seats with Chimmy Intelligence teams (POST /fill-empty-slots).
  const fillEmptySlotsWithCi = useCallback(async () => {
    setSaving(true); setError(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/fill-empty-slots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setError(d.error ?? t('lsEd.dr.fillFailed')); return }
      if (d.ok) {
        // Fill rewrites the pick clock (30s) and turns CPU auto-pick on. Apply that NOW, then reload
        // the authoritative settings — otherwise Save would write the pre-fill clock back.
        if (typeof d.pickTimerSeconds === 'number' && d.pickTimerSeconds > 0) setTimerSeconds(d.pickTimerSeconds)
        if (d.cpuAutoPick === true) setCpuAutoPickEnabled(true)
        setCustomOpen(false)
        await loadSettings().catch(() => {})
        // Seats handed to Chimmy: say how many, and what is still empty, instead of a bare "Saved".
        flash(typeof d.chimmyTeams === 'number' && typeof d.message === 'string' ? d.message : t('lsEd.dr.saved'))
      } else {
        setError(d.message ?? t('lsEd.dr.noAction'))
      }
    } catch { setError(t('lsEd.requestFailed')) }
    finally { setSaving(false) }
  }, [leagueId, loadSettings, flash, t])

  // Time-per-pick select
  const timerChoices = useMemo(() => timerSelectOptions(timerSeconds, hasSub), [timerSeconds, hasSub])
  const onTimerSelect = (v: string) => {
    if (v === CUSTOM_VALUE) {
      const parts = secondsToCustomParts(timerSeconds)
      setCustomAmount(String(parts.amount)); setCustomUnit(parts.unit); setCustomError(null); setCustomOpen(true)
      return
    }
    setCustomOpen(false)
    setTimerSeconds(parseInt(v, 10))
  }
  const applyCustomTimer = () => {
    const sec = customTimerToSeconds(customAmount, customUnit)
    if (sec == null) { setCustomError(t('lsEd.dr.v2.customInvalid')); return }
    setTimerSeconds(sec); setCustomError(null); setCustomOpen(false)
  }

  const roundOptions = useMemo(() => {
    const set = new Set(ROUND_OPTIONS)
    set.add(rounds)
    if (computedRounds) set.add(computedRounds.rounds)
    return [...set].filter((n) => n >= 1 && n <= 50).sort((a, b) => a - b)
  }, [rounds, computedRounds])

  if (loading) return <div className="py-8 text-center text-sm text-white/50">{t('lsEd.dr.loading')}</div>

  const ro = !isCommissioner
  // Why the order cannot change here, in the order that matters most to the commissioner; null when it can.
  const orderFixed = runsOnSleeper ? 'lsEd.dr.hand.onSleeper' : !draftOrderCanChange(draftStatus) ? 'lsEd.dr.hand.started' : orderLocked ? 'lsEd.dr.v2.orderLocked' : null
  const shownTeams: DraftTeamSlot[] = replay
    ? replay.steps[replay.index]!.map((i, k) => ({ position: k + 1, ...replay.teams[i]!, isEmpty: false }))
    : teams
  // Abbreviation at the chosen draft instant, so a November draft reads "EST" even when viewed in summer.
  const scheduleInstant = draftDate ? wallClockToUtc(draftDate, draftTime || '19:30', leagueTimezone) : null
  const scheduleTzLabel = `${timeZoneShortName(leagueTimezone, scheduleInstant ?? new Date())} · ${leagueTimezone}`

  return (
    <div className="min-w-0 max-w-full space-y-4 overflow-x-clip" data-testid="draft-settings-panel">
      {/* Header */}
      <div className="min-w-0">
        <h3 className="text-base font-semibold text-white">{t('draft.title')}</h3>
        <p className="mt-0.5 text-xs text-white/50">{t('lsEd.dr.v2.subtitle')}</p>
      </div>

      {/* ===== SCHEDULE ===== */}
      <section className="af-ls-card space-y-3">
        <p className="af-ls-eyebrow">{t('lsEd.dr.v2.schedule')}</p>
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
          <DateField
            label={t('lsEd.dr.v2.dateLabel')} value={draftDate} onChange={setDraftDate} disabled={ro} language={language} t={t}
          />
          <TimeField
            label={t('lsEd.dr.v2.timeLabel')} placeholder={t('lsEd.dr.v2.timePlaceholder')}
            value={draftTime} onChange={setDraftTime} disabled={ro} language={language}
          />
        </div>
        <p className="text-[11px] text-white/40" data-testid="draft-schedule-tz">
          {fill(t('lsEd.dr.v2.leagueTz'), { tz: scheduleTzLabel })}
        </p>
        <div className="border-t border-white/10 pt-1">
          {startsAtScheduledTime ? (
            <p className="text-[12px] text-white/60" data-testid="draft-autostart-scheduled-note">
              {t('draft.autostartScheduledNote')}
            </p>
          ) : (
            <ToggleRow
              id={ids.autostart} label={t('draft.autostart')} description={t('draft.autostartDesc')}
              enabled={autostartEnabled} onChange={setAutostartEnabled} disabled={ro}
            />
          )}
        </div>
      </section>

      {/* ===== FORMAT & PICK CLOCK ===== */}
      <section className="af-ls-card space-y-4">
        <p className="af-ls-eyebrow">{t('lsEd.dr.v2.formatClock')}</p>

        <div className="min-w-0 space-y-1.5">
          <label htmlFor={ids.draftType} className="block text-[13px] font-semibold text-white/90">{t('draft.draftType')}</label>
          <SelectRow
            id={ids.draftType}
            value={draftType === 'snake' ? 'snake' : draftType === 'auction' ? 'auction' : 'linear'}
            options={[
              { value: 'snake', label: t('lsEd.dr.snake') },
              { value: 'linear', label: t('lsEd.dr.linear') },
              // An auction can't run on Auto (nobody bids): offered once the draft is Live or Offline.
              executionMode === 'auto' && draftType !== 'auction'
                ? { value: 'auction', label: t('lsEd.dr.v2.mode.auctionNotAuto'), disabled: true }
                : { value: 'auction', label: t('lsEd.dr.auction') },
            ]}
            onChange={setDraftType}
            disabled={ro}
          />
        </div>

        <div className="min-w-0 space-y-1.5" data-testid="draft-mode">
          <label htmlFor={ids.mode} className="block text-[13px] font-semibold text-white/90">{t('lsEd.dr.v2.mode')}</label>
          <SelectRow
            id={ids.mode}
            value={executionMode}
            options={[
              { value: 'live', label: t('lsEd.dr.v2.mode.live') },
              { value: 'offline', label: t('lsEd.dr.v2.mode.offline') },
              draftType === 'auction' && executionMode !== 'auto'
                ? { value: 'auto', label: t('lsEd.dr.v2.mode.autoNotAuction'), disabled: true }
                : { value: 'auto', label: t('lsEd.dr.v2.mode.auto') },
            ]}
            onChange={(v) => { if (isDraftExecutionMode(v)) setExecutionMode(v) }}
            disabled={ro || draftStatus !== 'pre_draft'}
          />
          {isAutoAuction(draftType, executionMode) ? (
            <p className="text-[12px] font-semibold text-amber-300" role="alert" data-testid="draft-mode-auto-auction">{t('lsEd.dr.v2.mode.autoAuction')}</p>
          ) : draftStatus !== 'pre_draft' ? (
            <p className="text-[11px] text-white/40" data-testid="draft-mode-locked">{t('lsEd.dr.v2.mode.locked')}</p>
          ) : (
            <p className="text-[11px] text-white/40" data-testid="draft-mode-hint">{t(executionMode === 'auto' ? 'lsEd.dr.v2.mode.autoHint' : executionMode === 'offline' ? 'lsEd.dr.v2.mode.offlineHint' : 'lsEd.dr.v2.mode.liveHint')}</p>
          )}
        </div>

        <div className="min-w-0 space-y-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <label htmlFor={ids.timer} className="text-[13px] font-semibold text-white/90">{t('draft.timePerPick')}</label>
            {pace && <PaceBadge pace={pace} t={t} />}
          </div>
          <SelectRow
            id={ids.timer}
            value={customOpen ? CUSTOM_VALUE : String(timerSeconds)}
            options={[
              ...timerChoices.map((o) => ({
                value: String(o.seconds),
                label: o.locked ? fill(t('lsEd.dr.v2.hourlyLockedOption'), { label: formatTimer(o.seconds, t) }) : formatTimer(o.seconds, t),
                disabled: o.locked,
              })),
              ...(hasSub ? [{ value: CUSTOM_VALUE, label: t('lsEd.dr.v2.customOption') }] : []),
            ]}
            onChange={onTimerSelect}
            disabled={ro}
          />
          {!hasSub && !ro && (
            <p className="text-[11px] text-white/40" data-testid="draft-hourly-locked">{t('lsEd.dr.v2.hourlyLockedNote')}</p>
          )}
          {hasSub && customOpen && !ro && (
            <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3" data-testid="draft-custom-timer">
              <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2">
                <div className="min-w-0">
                  <label htmlFor={ids.customAmount} className="mb-1 block text-[11px] text-white/50">{t('lsEd.dr.v2.customAmount')}</label>
                  <input
                    id={ids.customAmount} type="number" inputMode="decimal" min={0} step="any"
                    value={customAmount} onChange={(e) => setCustomAmount(e.target.value)}
                    className="w-full min-w-0 rounded-lg border border-white/15 bg-[#0d1526] px-3 py-2.5 text-sm text-white"
                  />
                </div>
                <div className="min-w-0">
                  <label htmlFor={ids.customUnit} className="mb-1 block text-[11px] text-white/50">{t('lsEd.dr.v2.customUnit')}</label>
                  <SelectRow
                    id={ids.customUnit} value={customUnit}
                    options={[{ value: 'minutes', label: t('lsEd.dr.v2.unitMinutes') }, { value: 'hours', label: t('lsEd.dr.v2.unitHours') }]}
                    onChange={(v) => setCustomUnit(v === 'hours' ? 'hours' : 'minutes')}
                  />
                </div>
              </div>
              <button type="button" onClick={applyCustomTimer}
                className="w-full rounded-lg bg-cyan-600/80 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-600 transition">
                {t('lsEd.dr.v2.customApply')}
              </button>
              <p className="text-[11px] text-white/40">{t('lsEd.dr.v2.customHint')}</p>
              {customError && <p role="alert" className="text-[12px] text-red-300">{customError}</p>}
            </div>
          )}
        </div>

        {draftType !== 'auction' && (
          <RoundRulesFields
            t={t} ro={ro} hasSub={hasSub} rounds={lastRuleRound} snake={draftType === 'snake'} baseSeconds={timerSeconds}
            reversalRound={reversalRound} onReversalRound={setReversalRound} reversalLocked={draftStatus !== 'pre_draft'}
            rules={timerRules} onRules={setTimerRules}
          />
        )}

        <div className="space-y-2 border-t border-white/10 pt-1">
          <ToggleRow
            id={ids.slowPause} label={t('draft.slowDraftPause')}
            description={pauseAllowed ? t('draft.slowDraftPauseDesc') : t('lsEd.dr.v2.pauseSlowOnly')}
            enabled={slowDraftPauseEnabled && pauseAllowed} onChange={setSlowDraftPauseEnabled}
            disabled={ro || !pauseAllowed}
          />
          {pauseAllowed && slowDraftPauseEnabled && (
            <div className="grid min-w-0 grid-cols-2 gap-2" data-testid="draft-pause-window">
              <TimeField label={t('lsEd.dr.v2.pauseFrom')} placeholder={t('lsEd.dr.v2.timePlaceholder')}
                value={slowDraftPauseFrom} onChange={setSlowDraftPauseFrom} disabled={ro} language={language} />
              <TimeField label={t('lsEd.dr.v2.pauseUntil')} placeholder={t('lsEd.dr.v2.timePlaceholder')}
                value={slowDraftPauseTo} onChange={setSlowDraftPauseTo} disabled={ro} language={language} />
            </div>
          )}
          <ToggleRow
            id={ids.cpu} label={t('draft.cpuAutoPick')} description={t('draft.cpuAutoPickDesc')}
            enabled={cpuAutoPickEnabled} onChange={setCpuAutoPickEnabled} disabled={ro}
          />
        </div>
      </section>

      {/* ===== ROUNDS ===== */}
      <section className="af-ls-card space-y-2" data-testid="draft-rounds">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <p className="af-ls-eyebrow">{t('lsEd.dr.v2.rounds')}</p>
          {hasSub && <span className="rounded-full border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-bold text-amber-300">{t('lsEd.dr.v2.afBadge')}</span>}
        </div>
        {chosenStartup && (
          <div data-testid="draft-merge-drafts">
            <ToggleRow
              id={ids.mergeDrafts} label={t('lsEd.dr.v2.mergeDrafts')}
              description={fill(t(mergeDrafts ? 'lsEd.dr.v2.mergeDraftsOn' : 'lsEd.dr.v2.mergeDraftsOff'), { n: chosenStartup.college })}
              enabled={mergeDrafts} onChange={onMergeDrafts} disabled={ro || saving}
            />
          </div>
        )}
        {switchingDrafts ? (
          <p className="text-[15px] font-semibold text-white" aria-live="polite" data-testid="draft-rounds-after-save">
            {fill(t('lsEd.dr.v2.roundsAfterSave'), { rounds: roundsAfterSave })}
          </p>
        ) : hasSub && !ro ? (
          <>
            <SelectRow
              id={ids.rounds}
              value={String(rounds)}
              options={roundOptions.map((r) => ({ value: String(r), label: fill(t('lsEd.dr.roundsN'), { n: r }) }))}
              onChange={(v) => setRounds(parseInt(v, 10))}
            />
            {computedRounds && (
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <p className="min-w-0 text-[12px] text-white/50">
                  {fill(t('lsEd.dr.v2.roundsComputed'), { rounds: computedRounds.rounds, spots: computedRounds.spots })}
                </p>
                {rounds !== computedRounds.rounds && (
                  <button type="button" onClick={() => setRounds(computedRounds.rounds)}
                    className="text-[12px] font-semibold text-cyan-400 underline-offset-2 hover:underline" style={{ minHeight: 44 }}>
                    {fill(t('lsEd.dr.v2.roundsUseComputed'), { n: computedRounds.rounds })}
                  </button>
                )}
              </div>
            )}
            <p className="text-[12px] text-white/40">{t('lsEd.dr.v2.roundsOverride')}</p>
          </>
        ) : (
          <>
            {/* The draft's own count. When the roster no longer matches it, both numbers, and one button to match. */}
            <p className="text-[15px] font-semibold text-white" data-testid="draft-rounds-readonly">
              {computedRounds && rounds === computedRounds.rounds
                ? fill(t('lsEd.dr.v2.roundsComputed'), { rounds: computedRounds.rounds, spots: computedRounds.spots })
                : computedRounds
                  ? fill(t('lsEd.dr.v2.roundsMismatch'), { rounds, spots: computedRounds.spots })
                  : fill(t('lsEd.dr.v2.roundsSavedOnly'), { rounds })}
            </p>
            {computedRounds && rounds !== computedRounds.rounds && !ro ? (
              <button type="button" data-testid="draft-rounds-match" onClick={() => setRounds(computedRounds.rounds)}
                className="self-start text-[12px] font-semibold text-cyan-400 underline-offset-2 hover:underline" style={{ minHeight: 44 }}>
                {fill(t('lsEd.dr.v2.roundsUseComputed'), { n: computedRounds.rounds })}
              </button>
            ) : null}
            {computedRounds && (
              <p className="text-[12px] text-white/40">
                {t(computedRounds.taxi === 'drafted' ? 'lsEd.dr.v2.roundsNoteTaxi' : computedRounds.taxi ? 'lsEd.dr.v2.roundsNoteNoTaxi' : 'lsEd.dr.v2.roundsNote')}
              </p>
            )}
          </>
        )}
      </section>

      {/* ===== DRAFT ORDER ===== The order's own save bar is clipped to this card, or its ground runs over the card's edge. */}
      <section className={`af-ls-card space-y-3${editingOrder ? ' overflow-clip' : ''}`}>
        <p className="af-ls-eyebrow">{t('draft.draftOrder')}</p>
        {isCommissioner && !editingOrder && (
          <div className="space-y-2">
            {/*
              * Each control asks for its room with a flex basis, not a min-width: the page's touch rule sets every button's
              * min-width to 44px, which let Randomize shrink beside Fill on a phone until both labels were cut. Now they
              * take a row each when both do not fit, and a label wraps before it is ever cut.
              */}
            <div className="flex min-w-0 flex-wrap gap-2" data-testid="draft-order-actions">
              <div className="flex min-w-0 flex-1 basis-52 items-stretch gap-1">
                <button type="button" onClick={fillEmptySlotsWithCi} disabled={saving} style={{ minHeight: 44 }}
                  className="flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg bg-violet-600/80 px-3 py-2 text-[13px] font-semibold text-white hover:bg-violet-600 disabled:opacity-50 transition"
                  title={t('lsEd.dr.v2.fillCiTitle')}>
                  <Sparkles className="h-4 w-4 shrink-0" aria-hidden />
                  <span className="min-w-0 leading-tight">{t('lsEd.dr.v2.fillCi')}</span>
                </button>
                <button type="button" onClick={() => setFillInfoOpen((o) => !o)}
                  aria-expanded={fillInfoOpen} aria-controls={ids.fillInfo} aria-label={t('lsEd.dr.v2.fillCiInfoLabel')}
                  className="flex w-11 shrink-0 items-center justify-center rounded-lg border border-white/15 text-white/60 hover:text-white transition">
                  <Info className="h-4 w-4" aria-hidden />
                </button>
              </div>
              <button type="button" onClick={onRandomizeClick} disabled={saving || orderFixed != null} style={{ minHeight: 44 }}
                className="flex min-w-0 flex-1 basis-40 items-center justify-center gap-1.5 rounded-lg bg-cyan-600/80 px-3 py-2 text-[13px] font-semibold text-white hover:bg-cyan-600 disabled:opacity-50 transition">
                <Shuffle className="h-4 w-4 shrink-0" aria-hidden />
                <span className="min-w-0 leading-tight">
                  {hasSub && Number(randomizeCount) > 1 ? fill(t('lsEd.dr.v2.randomizeNButton'), { n: randomizeCount }) : t('draft.randomize')}
                </span>
              </button>
              <button type="button" ref={setByHandRef} data-testid="draft-order-by-hand"
                onClick={() => { setNotice(null); setOrderError(null); setEditingOrder(true) }}
                disabled={saving || orderFixed != null || teams.filter((x) => !x.isEmpty && x.teamId).length < 2} style={{ minHeight: 44 }}
                className="flex min-w-0 flex-1 basis-40 items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.04] px-3 py-2 text-[13px] font-semibold text-white hover:bg-white/[0.08] disabled:opacity-50 transition">
                <ListOrdered className="h-4 w-4 shrink-0" aria-hidden />
                <span className="min-w-0 leading-tight">{t('lsEd.dr.hand.open')}</span>
              </button>
            </div>
            {fillInfoOpen && (
              <div id={ids.fillInfo} role="note" className="relative rounded-xl border border-violet-400/30 bg-violet-950/30 p-3 pr-12 text-[12px] leading-relaxed text-white/80">
                {t('lsEd.dr.v2.fillCiInfo')}
                <button type="button" onClick={() => setFillInfoOpen(false)} aria-label={t('lsEd.dr.v2.cancel')}
                  className="absolute right-1 top-1 flex items-center justify-center text-white/50 hover:text-white" style={{ minWidth: 44, minHeight: 44 }}>
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </div>
            )}
            {orderFixed && <p className="text-[12px] text-amber-300/80" data-testid="draft-order-fixed">{t(orderFixed)}</p>}
            {hasSub && !orderFixed && (
              <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2" data-testid="draft-randomize-controls">
                <div className="min-w-0">
                  <label htmlFor={ids.randomizeCount} className="mb-1 block text-[11px] font-semibold text-white/50">{t('lsEd.dr.v2.randomizeCount')}</label>
                  <SelectRow
                    id={ids.randomizeCount} value={randomizeCount} disabled={saving}
                    options={RANDOMIZE_COUNT_OPTIONS.map((n) => ({ value: String(n), label: String(n) }))}
                    onChange={setRandomizeCount}
                  />
                </div>
                <div className="min-w-0">
                  <label htmlFor={ids.chosenBy} className="mb-1 block text-[11px] font-semibold text-white/50">{t('lsEd.dr.v2.randomizeChosenBy')}</label>
                  <SelectRow
                    id={ids.chosenBy} value={chosenBy} disabled={saving}
                    options={[
                      { value: '', label: t('lsEd.dr.v2.chosenByCommissioner') },
                      ...teams.filter((x) => !x.isEmpty && x.teamId).map((x) => ({ value: x.teamId!, label: x.teamName ?? x.ownerName ?? '' })),
                    ]}
                    onChange={setChosenBy}
                  />
                </div>
                <p className="text-[11px] text-white/40 sm:col-span-2">{t('lsEd.dr.v2.randomizeEachShown')}</p>
              </div>
            )}
            {replay && (
              <div className="space-y-1.5" data-testid="draft-randomize-progress">
                <p className="text-[12px] font-semibold text-cyan-200">
                  {fill(t('lsEd.dr.v2.randomizeShowing'), { k: replay.index + 1, n: replay.steps.length })}
                </p>
                <div className="h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden>
                  <div className="h-full rounded-full bg-cyan-400 transition-[width]" style={{ width: `${((replay.index + 1) / replay.steps.length) * 100}%` }} />
                </div>
              </div>
            )}
          </div>
        )}

        {editingOrder && isCommissioner ? (
          <DraftOrderEditor rows={teams} saving={saving} error={orderError} onSave={saveOrderByHand} onCancel={closeOrderEditor} t={t} />
        ) : (
        <ol className="min-w-0 space-y-0.5 rounded-xl border border-white/10 bg-white/[0.02] p-1.5" aria-busy={replay ? true : undefined}>
          {shownTeams.length > 0 ? (
            shownTeams.map((slot, idx) => (
              <li key={idx} className="flex min-w-0 items-center gap-2.5 rounded-lg px-2 py-2">
                <span className="w-6 shrink-0 text-right text-[13px] font-medium tabular-nums text-white/40">{idx + 1}.</span>
                {slot.avatarUrl ? (
                  <img src={slot.avatarUrl} alt="" className="h-7 w-7 shrink-0 rounded-full border border-white/10 object-cover" />
                ) : (
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-[11px] font-bold text-white/40">
                    {slot.isEmpty ? '–' : (slot.teamName?.[0] ?? '?')}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  {slot.isEmpty ? (
                    <span className="text-[13px] text-white/30">{t('lsEd.dr.empty')}</span>
                  ) : (
                    <span className="block truncate text-[13px] font-medium text-white">
                      {slot.teamName ?? slot.ownerName}
                      {slot.ownerName && slot.teamName && slot.ownerName !== slot.teamName && (
                        <span className="ml-1 text-white/40">({slot.ownerName})</span>
                      )}
                    </span>
                  )}
                </div>
              </li>
            ))
          ) : (
            <li className="px-2 py-4 text-center text-[12px] text-white/30">{t('lsEd.dr.noTeams')}</li>
          )}
        </ol>
        )}
        {shuffleLog.length > 0 && (
          <div className="min-w-0 space-y-1" data-testid="draft-shuffle-log">
            <p id={ids.shuffleLog} className="text-[11px] font-semibold uppercase tracking-wide text-white/40">{t('lsEd.dr.v2.randomizeLog')}</p>
            <ol aria-labelledby={ids.shuffleLog} className="max-h-40 min-w-0 space-y-0.5 overflow-y-auto text-[12px] text-white/60">
              {shuffleLog.map((row) => (
                <li key={row.n} className="truncate">{fill(t('lsEd.dr.v2.randomizeLogRow'), { k: row.n, team: row.first })}</li>
              ))}
            </ol>
          </div>
        )}
      </section>

      {/* ===== ROOKIE DRAFT ORDER (Dynasty/C2C/Devy only) ===== */}
      {isDynastyLike && (
        <section className="af-ls-card space-y-4">
          <div className="min-w-0">
            <p className="af-ls-eyebrow">{t('draft.rookieDraftOrder')}</p>
            <p className="mt-0.5 text-[11px] text-white/40">
              {fill(t(rookieMode === 'nba_lottery' ? 'lsEd.dr.rookieLotterySeason' : 'lsEd.dr.autoCalc'), { season: rookieNextSeason ? String(rookieNextSeason) : t('lsEd.dr.next') })}
            </p>
          </div>

          <div className="space-y-2" role="radiogroup" aria-label={t('lsEd.dr.orderMode')}>
            <p className="text-[13px] font-semibold text-white/90">{t('lsEd.dr.orderMode')}</p>
            <RookieModeOption
              checked={rookieMode === 'worst_to_first'} disabled={ro} tone="cyan"
              icon={<TrendingDown className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden />}
              title={t('draft.worstToFirst')} description={t('lsEd.dr.w2fDesc')}
              onSelect={() => { setRookieMode('worst_to_first'); loadRookieOrder('worst_to_first') }}
            />
            <RookieModeOption
              checked={rookieMode === 'reverse_max_pf'} disabled={ro} tone="violet"
              icon={<Trophy className="h-4 w-4 shrink-0 text-violet-400" aria-hidden />}
              title={t('draft.reverseMaxPF')} description={t('lsEd.dr.rmpfDesc')}
              onSelect={() => { setRookieMode('reverse_max_pf'); loadRookieOrder('reverse_max_pf') }}
            />
            {supportsSpecialOrders && (
              <details open={isSpecialRookieOrderMode(rookieMode) ? true : undefined} className="rounded-xl border border-white/10 px-3 py-2">
                <summary className="cursor-pointer text-sm font-semibold text-white/80">{t('lsEd.dr.rookieMore')}</summary>
                <div className="mt-2 space-y-2">
                  {SPECIAL_ROOKIE_ORDER_MODES.map((mode) => (
                    <RookieModeOption key={mode} checked={rookieMode === mode} disabled={ro || rookieSaving} tone="cyan"
                      icon={mode === 'consolation_finish' ? <Trophy className="h-4 w-4" aria-hidden /> : <Shuffle className="h-4 w-4" aria-hidden />}
                      title={t(`lsEd.dr.rookie.${mode}`)} description={t(`lsEd.dr.rookie.${mode}.desc`)}
                      onSelect={() => {
                        setRookieMode(mode)
                        setRookieEnabled(true)
                        void loadRookieOrder(mode)
                      }}
                    />
                  ))}
                </div>
              </details>
            )}
          </div>

          {rookieMode === 'nba_lottery' && (
            <div className="space-y-4" data-testid="rookie-lottery-settings">
              <div className="space-y-2" role="radiogroup" aria-label={t('lsEd.dr.lottery.title')}>
                <p className="text-[13px] font-semibold text-white/90">{t('lsEd.dr.lottery.title')}</p>
                {(['nba_2027', 'weighted'] as const).map((format) => (
                  <RookieModeOption key={format} checked={lottery.format === format} disabled={ro || rookieSaving} tone="cyan"
                    icon={<Shuffle className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden />}
                    title={t(`lsEd.dr.lottery.${format}`)} description={t(`lsEd.dr.lottery.${format}.desc`)}
                    onSelect={() => setLottery((current) => ({ ...current, format }))}
                  />
                ))}
                {lotteryTeams > 0 && lotteryTeams <= 16 && (
                  <p className="text-[12px] text-white/70" data-testid="rookie-lottery-balls">
                    {fill(t('lsEd.dr.lottery.balls'), { balls: rookieLotteryPlan(lottery.format, lotteryTeams).balls.join(', ') })}
                  </p>
                )}
                {lotteryTeams > 0 && lotteryTeams <= 16 && (
                  <LotteryTankLine format={lottery.format} ranking={lottery.ranking} teams={lotteryTeams} t={t} />
                )}
              </div>
              <div className="space-y-2" role="radiogroup" aria-label={t('lsEd.dr.lottery.ranking')}>
                <p className="text-[13px] font-semibold text-white/90">{t('lsEd.dr.lottery.ranking')}</p>
                <RookieModeOption checked={lottery.ranking === 'record'} disabled={ro || rookieSaving} tone="cyan"
                  icon={<TrendingDown className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden />}
                  title={t('lsEd.dr.lottery.record')} description={t('lsEd.dr.lottery.record.desc')}
                  onSelect={() => setLottery((current) => ({ ...current, ranking: 'record' }))}
                />
                <RookieModeOption checked={lottery.ranking === 'max_pf'} disabled={ro || rookieSaving} tone="violet"
                  icon={<Trophy className="h-4 w-4 shrink-0 text-violet-400" aria-hidden />}
                  title={t('lsEd.dr.lottery.max_pf')} description={t('lsEd.dr.lottery.max_pf.desc')}
                  onSelect={() => setLottery((current) => ({ ...current, ranking: 'max_pf' }))}
                />
              </div>
              <p className="text-[12px] text-white/60">{t('lsEd.dr.lottery.nextDraw')}</p>
            </div>
          )}

          {isCommissioner && (
            <>
              <ToggleRow
                id={ids.rookieAuto}
                label={t(rookieMode === 'nba_lottery' ? 'lsEd.dr.rookieUseLottery' : 'draft.autoSetOrder')}
                description={t(rookieMode === 'nba_lottery' ? 'lsEd.dr.rookieUseLotteryDesc' : 'draft.autoSetOrderDesc')}
                enabled={rookieEnabled} onChange={setRookieEnabled}
              />
              {/* Worst record first is free; only lowest max PF needs the owner's plan. */}
              {!rookieCanAutomate && (rookieMode === 'reverse_max_pf' || (rookieMode === 'nba_lottery' && lottery.ranking === 'max_pf' && savedLottery.ranking !== 'max_pf')) ? (
                <p className="text-[11px] leading-snug text-white/45" data-testid="rookie-auto-plan">
                  {t('lsEd.dr.rookieAutoPlan')}{' '}
                  <a href="/upgrade?plan=commissioner" className="font-semibold text-violet-300 underline">{t('lsEd.dr.rookieAutoUpgrade')}</a>
                </p>
              ) : null}
            </>
          )}

          {rookiePreviewLoading && <p role="status" className="text-sm text-white/60">{t('lsEd.dr.rookieLoading')}</p>}
          {rookieMode === 'nba_lottery' && activeSpecialMode === 'nba_lottery' && <RookieLotteryBoard key={`${savedLottery.format}-${savedLottery.ranking}`} leagueId={leagueId} embedded />}
          {!rookiePreviewLoading && rookiePreviewMode === rookieMode && rookieMode !== 'nba_lottery' && rookieSlots.length > 0 && (
            <div className="space-y-1">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <p className="min-w-0 text-[11px] font-semibold uppercase tracking-wider text-white/40">
                  {fill(t('lsEd.dr.preview'), { season: String(rookieNextSeason) })}
                </p>
                <span className="shrink-0 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] font-bold uppercase text-white/40">
                  {isSpecialRookieOrderMode(rookieMode) ? t(`lsEd.dr.rookie.${rookieMode}`) : rookieMode === 'worst_to_first' ? 'W2F' : 'RMPF'}
                </span>
              </div>
              <div className="rounded-xl border border-white/10 bg-white/[0.02] p-1.5">
                {rookieMode !== 'draft_wheel' && rookieSlots.some((s) => !s.isPlayoffTeam) && (
                  <p className="px-2 py-1 text-[11px] font-bold uppercase tracking-widest text-white/30">{t('lsEd.dr.nonPlayoff')}</p>
                )}
                {rookieSlots.filter((s) => !s.isPlayoffTeam).map((slot) => (
                  <RookieRow key={slot.slot} slot={slot} badge={<span className="shrink-0 text-[11px] text-white/40">{slot.orderLabel}</span>} />
                ))}
                {rookieMode !== 'draft_wheel' && rookieSlots.some((s) => s.isPlayoffTeam) && (
                  <p className="mt-1 px-2 py-1 text-[11px] font-bold uppercase tracking-widest text-amber-400/60">{t('lsEd.dr.playoffTeams')}</p>
                )}
                {rookieSlots.filter((s) => s.isPlayoffTeam).map((slot) => (
                  <RookieRow key={slot.slot} slot={slot} badge={
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                      slot.playoffFinish === 'Champion' ? 'bg-amber-500/20 text-amber-300'
                        : slot.playoffFinish === 'Runner-Up' ? 'bg-slate-500/20 text-slate-300'
                        : 'bg-white/5 text-white/40'
                    }`}>{slot.playoffFinish === 'Champion' ? t('lsEd.dr.champion') : slot.playoffFinish === 'Runner-Up' ? t('lsEd.dr.runnerUp') : (slot.playoffFinish ?? slot.orderLabel)}</span>
                  } />
                ))}
              </div>
            </div>
          )}
          {!rookiePreviewLoading && rookieWarning && !(rookieMode === 'nba_lottery' && activeSpecialMode === 'nba_lottery') && <p role="status" className="text-sm text-amber-300/80">{rookieWarning}</p>}

          {isCommissioner && (
            <button type="button" disabled={rookieSaving} onClick={saveRookieConfig}
              className="w-full rounded-lg border border-white/15 bg-white/[0.04] px-4 py-2.5 text-sm font-semibold text-white hover:bg-white/[0.08] disabled:opacity-50 transition">
              {rookieSaving ? t('scoring.saving') : t('draft.saveRookieSettings')}
            </button>
          )}
        </section>
      )}

      {isCommissioner && <CommissionerDraftMusic leagueId={leagueId} t={t} />}

      <DraftDayKit leagueId={leagueId} isCommissioner={isCommissioner} />
      {/* ===== LIVE ROOKIE ORDER (Dynasty/C2C/Devy, commissioner only) ===== */}
      {isDynastyLike && isCommissioner && !activeSpecialMode && <LiveRookieOrderPanel leagueId={leagueId} />}

      {/* ===== MESSAGES + SAVE ===== */}
      <SettingsSaveRow className="space-y-2" active={isCommissioner && !editingOrder}>
        <div className="space-y-2" aria-live="polite">
          {error && <div role="alert" className="rounded-lg border border-red-500/20 bg-red-950/20 px-3 py-2 text-xs text-red-300">{error}</div>}
          {notice && <div className="rounded-lg border border-emerald-500/20 bg-emerald-950/20 px-3 py-2 text-xs text-emerald-300">{notice}</div>}
        </div>
        {isCommissioner && editingOrder && <p className="text-[13px] text-white/70">{t('lsEd.dr.hand.first')}</p>}
        {isCommissioner && !editingOrder && (
          <button type="button" disabled={saving} onClick={saveSettings}
            className="w-full rounded-lg bg-cyan-600/80 px-4 py-2.5 text-sm font-semibold text-white hover:bg-cyan-600 disabled:opacity-50 transition">
            {saving ? t('scoring.saving') : t('draft.saveDraftSettings')}
          </button>
        )}
      </SettingsSaveRow>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

function PaceBadge({ pace, t }: { pace: DraftPace; t: T }) {
  const cfg = {
    slow: { label: t('lsEd.dr.v2.paceSlow'), hint: t('lsEd.dr.v2.paceSlowHint'), cls: 'border-amber-400/35 bg-amber-500/10 text-amber-300' },
    middy: { label: t('lsEd.dr.v2.paceMiddy'), hint: t('lsEd.dr.v2.paceMiddyHint'), cls: 'border-violet-400/35 bg-violet-500/10 text-violet-300' },
    fast: { label: t('lsEd.dr.v2.paceFast'), hint: t('lsEd.dr.v2.paceFastHint'), cls: 'border-emerald-400/35 bg-emerald-500/10 text-emerald-300' },
  }[pace]
  return (
    <span title={cfg.hint} data-pace={pace}
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${cfg.cls}`}>
      {cfg.label}
    </span>
  )
}

/** Typed date order: Spanish readers write day first, everyone else month first. */
function dateOrder(language?: string): 'dmy' | 'mdy' {
  return language === 'es' ? 'dmy' : 'mdy'
}

/** `YYYY-MM-DD` → the typed form for this language (`MM/DD/YYYY` or `DD/MM/YYYY`). */
export function formatTypedDate(iso: string, language?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return ''
  return dateOrder(language) === 'dmy' ? `${m[3]}/${m[2]}/${m[1]}` : `${m[2]}/${m[3]}/${m[1]}`
}

/**
 * Typed date → `YYYY-MM-DD`, or null when it is not a real calendar date. Accepts the language's
 * order with `/`, `-` or `.`, one- or two-digit day and month, and an ISO date as typed.
 */
export function parseTypedDate(text: string, language?: string): string | null {
  const v = text.trim()
  let y: number, mo: number, d: number
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v)
  const loc = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v)
  if (iso) { y = +iso[1]!; mo = +iso[2]!; d = +iso[3]! }
  else if (loc) {
    y = +loc[3]!
    if (dateOrder(language) === 'dmy') { d = +loc[1]!; mo = +loc[2]! } else { mo = +loc[1]!; d = +loc[2]! }
  } else return null
  const dt = new Date(Date.UTC(y, mo - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/**
 * Draft date: type it, or open the calendar. The text box takes the language's order; the calendar
 * button opens the platform date picker on a native date input that also carries the value.
 */
function DateField({ label, value, onChange, disabled, language, t }: {
  label: string; value: string; onChange: (v: string) => void; disabled?: boolean; language?: string; t: T
}) {
  const id = useHydrationSafeId()
  const errId = useHydrationSafeId()
  const nativeRef = useRef<HTMLInputElement>(null)
  const [text, setText] = useState(() => formatTypedDate(value, language))
  const [invalid, setInvalid] = useState(false)
  // A calendar pick or a load replaces whatever was typed.
  // ⚠ Synced DURING RENDER, and only on a real change — not in a useEffect. A passive effect also
  // fires once on mount, on a later tick, so anything typed before that tick was wiped (CI saw
  // "02/30/2027" erased and its error never shown, 6 red runs on main in a week).
  const [synced, setSynced] = useState({ value, language })
  if (synced.value !== value || synced.language !== language) {
    setSynced({ value, language })
    setText(formatTypedDate(value, language))
    setInvalid(false)
  }
  const placeholder = t(dateOrder(language) === 'dmy' ? 'lsEd.dr.v2.dateFormatDmy' : 'lsEd.dr.v2.dateFormatMdy')
  const long = useMemo(() => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
    if (!m) return ''
    try {
      return new Date(+m[1]!, +m[2]! - 1, +m[3]!).toLocaleDateString(getIntlLocale(language), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
    } catch { return '' }
  }, [value, language])
  const commit = (raw: string) => {
    if (!raw.trim()) { setInvalid(false); onChange(''); return }
    const parsed = parseTypedDate(raw, language)
    if (parsed) { setInvalid(false); onChange(parsed) } else setInvalid(true)
  }
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-[11px] font-semibold text-white/50">{label}</label>
      <div className={`relative flex min-h-[44px] w-full min-w-0 items-center gap-1 rounded-lg border pl-3 ${
        invalid ? 'border-red-400/60' : value ? 'border-white/20' : 'border-dashed border-cyan-400/40'
      } bg-[#0d1526] ${disabled ? 'opacity-50' : ''}`}>
        <input
          id={id} type="text" inputMode="numeric" autoComplete="off" value={text} placeholder={placeholder} disabled={disabled}
          aria-invalid={invalid || undefined} aria-describedby={invalid ? errId : undefined}
          onChange={(e) => { setText(e.target.value); if (invalid) setInvalid(false) }}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') commit((e.target as HTMLInputElement).value) }}
          className="min-w-0 flex-1 bg-transparent py-2 text-sm text-white placeholder:text-white/45 focus:outline-none"
        />
        <button
          type="button" disabled={disabled} aria-label={t('lsEd.dr.v2.openCalendar')}
          onClick={() => { try { nativeRef.current?.showPicker?.() } catch { nativeRef.current?.focus() } }}
          className="relative flex shrink-0 items-center justify-center rounded-md text-cyan-300 hover:text-white disabled:cursor-not-allowed"
          style={{ minWidth: 44, minHeight: 44 }}
        >
          <Calendar className="h-4 w-4" aria-hidden />
        </button>
        {/* The platform calendar. Visually hidden; the button above opens it. */}
        <input
          ref={nativeRef} type="date" value={value} disabled={disabled} tabIndex={-1} aria-hidden
          onChange={(e) => onChange(e.target.value)}
          className="pointer-events-none absolute h-px w-px opacity-0"
          style={{ colorScheme: 'dark' }}
        />
      </div>
      {invalid ? (
        <p id={errId} role="alert" className="mt-1 text-[11px] text-red-300">
          {fill(t('lsEd.dr.v2.dateInvalid'), { example: placeholder })}
        </p>
      ) : long ? (
        <p className="mt-1 text-[11px] text-white/40" data-testid="draft-date-long">{long}</p>
      ) : null}
    </div>
  )
}

/**
 * A time field you can type into or tap: a visible native time input (keyboard entry everywhere,
 * the platform picker on tap) with the clock icon opening the picker on desktop browsers too.
 */
function TimeField({ label, placeholder, value, onChange, disabled, language }: {
  label: string; placeholder: string; value: string
  onChange: (v: string) => void; disabled?: boolean; language?: string
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const id = useHydrationSafeId()
  const display = useMemo(() => {
    if (!value) return ''
    try {
      const [h, mi] = value.split(':').map(Number)
      const dt = new Date(); dt.setHours(h ?? 0, mi ?? 0, 0, 0)
      return dt.toLocaleTimeString(getIntlLocale(language), { hour: 'numeric', minute: '2-digit' })
    } catch { return value }
  }, [value, language])
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-[11px] font-semibold text-white/50">{label}</label>
      <div className={`flex min-h-[44px] w-full min-w-0 items-center gap-2 rounded-lg border pl-3 pr-1 ${
        value ? 'border-white/20' : 'border-dashed border-cyan-400/40'
      } bg-[#0d1526] ${disabled ? 'opacity-50' : ''}`}>
        <input
          ref={inputRef} id={id} type="time" value={value} disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          aria-label={value ? `${label}: ${display}` : `${label}: ${placeholder}`}
          className="min-w-0 flex-1 bg-transparent py-2 text-sm text-white focus:outline-none"
          style={{ colorScheme: 'dark' }}
        />
        <button
          type="button" disabled={disabled} aria-hidden tabIndex={-1}
          onClick={() => { try { inputRef.current?.showPicker?.() } catch { inputRef.current?.focus() } }}
          className="flex shrink-0 items-center justify-center rounded-md text-white/50 hover:text-white disabled:cursor-not-allowed"
          style={{ minWidth: 44, minHeight: 44 }}
        >
          <Clock className="h-4 w-4" aria-hidden />
        </button>
      </div>
      {!value && <p className="mt-1 text-[11px] text-white/40">{placeholder}</p>}
    </div>
  )
}

function ToggleRow({ id, label, description, enabled, onChange, disabled }: {
  id: string | undefined; label: string; description: string; enabled: boolean
  onChange: (v: boolean) => void; disabled?: boolean
}) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-3 py-1">
      <div className="min-w-0 flex-1">
        <p id={idPart(id, 'label')} className="text-[13px] font-semibold text-white/90">{label}</p>
        <p id={idPart(id, 'desc')} className="mt-0.5 text-[12px] leading-snug text-white/40">{description}</p>
      </div>
      <SettingsSwitch checked={enabled} onChange={onChange} disabled={disabled} labelledBy={idPart(id, 'label')} describedBy={idPart(id, 'desc')} />
    </div>
  )
}

function SelectRow({ id, value, options, onChange, disabled }: {
  id?: string; value: string; options: { value: string; label: string; disabled?: boolean }[]
  onChange: (v: string) => void; disabled?: boolean
}) {
  return (
    <div className="relative min-w-0">
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className="w-full min-w-0 appearance-none truncate rounded-lg border border-white/15 bg-[#0d1526] min-h-[44px] px-3 py-2.5 pr-9 text-sm font-medium text-white disabled:cursor-default disabled:opacity-50"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/40" aria-hidden />
    </div>
  )
}

/** One line under the lottery format: the most a team can gain by losing one more game, and how to lower it. */
function LotteryTankLine({ format, ranking, teams, t }: { format: RookieLotteryFormat; ranking: RookieLotteryRanking; teams: number; t: T }) {
  const check = lotteryTankCheck(format, teams)
  if (!check) return null
  const newFormatGain = format === 'weighted' ? lotteryTankCheck('nba_2027', teams)?.biggestGain : undefined
  const worse = check.biggestGainFinish
  return (
    <p className="text-[12px] text-white/70" data-testid="rookie-lottery-tank">
      {check.biggestGain === 0
        ? t('lsEd.dr.lottery.tank.none')
        : fill(t(worse === 1 ? 'lsEd.dr.lottery.tank.last' : 'lsEd.dr.lottery.tank.spot'), { worse, better: worse + 1, gain: check.biggestGain })}
      {newFormatGain !== undefined && newFormatGain < check.biggestGain && ` ${fill(t('lsEd.dr.lottery.tank.tip.format'), { gain: newFormatGain })}`}
      {check.worseThanNoLottery && ranking === 'record' && ` ${t('lsEd.dr.lottery.tank.tip.maxPf')}`}
    </p>
  )
}

function RookieModeOption({ checked, disabled, tone, icon, title, description, onSelect }: {
  checked: boolean; disabled: boolean; tone: 'cyan' | 'violet'; icon: ReactNode
  title: string; description: string; onSelect: () => void
}) {
  const on = tone === 'cyan' ? 'border-cyan-500/40 bg-cyan-950/20' : 'border-violet-500/40 bg-violet-950/20'
  const dot = tone === 'cyan' ? 'border-cyan-400 bg-cyan-400' : 'border-violet-400 bg-violet-400'
  return (
    <label className={`flex min-w-0 cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${checked ? on : 'border-white/10 bg-white/[0.02]'}`}>
      <input type="radio" checked={checked} onChange={onSelect} disabled={disabled} className="sr-only" />
      <span aria-hidden className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${checked ? dot : 'border-white/30'}`}>
        {checked && <span className="h-2 w-2 rounded-full bg-[#0d1526]" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          {icon}
          <span className="text-[13px] font-semibold text-white/90">{title}</span>
        </span>
        <span className="mt-1 block text-[12px] leading-relaxed text-white/70">{description}</span>
      </span>
    </label>
  )
}

function RookieRow({ slot, badge }: {
  slot: { slot: number; teamName: string; ownerName: string; avatarUrl: string | null }
  badge: ReactNode
}) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5">
      <span className="w-5 shrink-0 text-right text-[12px] font-bold text-white/40">{slot.slot}.</span>
      {slot.avatarUrl ? (
        <img src={slot.avatarUrl} alt="" className="h-6 w-6 shrink-0 rounded-full border border-white/10 object-cover" />
      ) : (
        <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-[11px] font-bold text-white/40">
          {(slot.teamName ?? '?')[0]}
        </div>
      )}
      <span className="min-w-0 flex-1 text-[12px] font-medium text-white/80 [overflow-wrap:anywhere]">{slot.ownerName || slot.teamName}</span>
      {badge}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Step 4b (owner, 2026-11-29): reversal at any round, the clock by round, the commissioner's draft music
// ---------------------------------------------------------------------------

/**
 * "Set 3RR or for instance a 7th RR" and "go from 30 minutes to 10 minutes at the start of the 5th round".
 * Both are saved with the rest of the panel; the engine rules live in lib/draft-order/pickOrder.ts and pickTimer.ts.
 */
function RoundRulesFields({
  t, ro, hasSub, rounds, snake, baseSeconds, reversalRound, onReversalRound, reversalLocked, rules, onRules,
}: {
  t: T; ro: boolean; hasSub: boolean; rounds: number; snake: boolean; baseSeconds: number
  reversalRound: number | null; onReversalRound: (n: number | null) => void; reversalLocked: boolean
  rules: PickTimerRule[]; onRules: (r: PickTimerRule[]) => void
}) {
  const reversalId = useHydrationSafeId()
  const roundChoices = Array.from({ length: Math.max(0, rounds - 1) }, (_, i) => i + 2)
  const clockChoices = timerSelectOptions(null, hasSub).filter((o) => !o.locked).map((o) => o.seconds)
  const untimed = !(baseSeconds > 0)

  const setRule = (i: number, patch: Partial<PickTimerRule>) =>
    onRules(rules.map((r, k) => (k === i ? { ...r, ...patch } : r)))
  const addRule = () => {
    const used = new Set(rules.map((r) => r.fromRound))
    const after = rules.length ? Math.max(...rules.map((r) => r.fromRound)) + 1 : Math.min(5, rounds)
    const fromRound = roundChoices.find((n) => n >= after && !used.has(n)) ?? roundChoices.find((n) => !used.has(n))
    if (fromRound == null) return
    const last = rules.length ? rules[rules.length - 1]!.seconds : baseSeconds
    const shorter = [...clockChoices].reverse().find((s) => s < last) ?? clockChoices[0] ?? last
    onRules([...rules, { fromRound, seconds: shorter }])
  }

  // "Rounds 1–4: 30 minutes · Round 5 on: 10 minutes" — what the draft will actually do, in one line.
  const sorted = [...rules].filter((r) => r.fromRound <= rounds).sort((a, b) => a.fromRound - b.fromRound)
  const spans: string[] = []
  let start = 1
  let clock = baseSeconds
  for (const r of [...sorted, { fromRound: rounds + 1, seconds: 0 }]) {
    const end = r.fromRound - 1
    if (end >= start) {
      const label = formatTimer(clock, t)
      spans.push(
        r.fromRound > rounds && sorted.length > 0
          ? fill(t('lsEd.dr.tr.onward'), { a: start, clock: label })
          : end === start
            ? fill(t('lsEd.dr.tr.single'), { a: start, clock: label })
            : fill(t('lsEd.dr.tr.span'), { a: start, b: end, clock: label }),
      )
    }
    start = r.fromRound
    clock = r.seconds
  }

  return (
    <div className="min-w-0 space-y-4 border-t border-white/10 pt-3" data-testid="draft-round-rules">
      {snake && (
        <div className="min-w-0 space-y-1.5" data-testid="draft-reversal-round">
          <label htmlFor={reversalId} className="block text-[13px] font-semibold text-white/90">{t('lsEd.dr.rr.label')}</label>
          <SelectRow
            id={reversalId}
            value={reversalRound != null && reversalRound <= rounds ? String(reversalRound) : ''}
            options={[
              { value: '', label: t('lsEd.dr.rr.off') },
              ...roundChoices.map((n) => ({ value: String(n), label: fill(t('lsEd.dr.rr.option'), { n }) })),
            ]}
            onChange={(v) => onReversalRound(v ? Number(v) : null)}
            disabled={ro || reversalLocked}
          />
          <p className="text-[11px] text-white/40">{t(reversalLocked ? 'lsEd.dr.rr.locked' : 'lsEd.dr.rr.desc')}</p>
        </div>
      )}

      <div className="min-w-0 space-y-2" data-testid="draft-timer-rules">
        <p className="text-[13px] font-semibold text-white/90">{t('lsEd.dr.tr.label')}</p>
        {untimed ? (
          <p className="text-[11px] text-white/40">{t('lsEd.dr.tr.untimed')}</p>
        ) : (
          <>
            <p className="text-[11px] text-white/40">{t('lsEd.dr.tr.desc')}</p>
            {rules.map((r, i) => (
              <div key={i} className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_auto] items-end gap-2" data-testid="draft-timer-rule">
                <div className="min-w-0">
                  <span className="mb-1 block text-[11px] text-white/50">{t('lsEd.dr.tr.from')}</span>
                  <SelectRow
                    value={String(r.fromRound)}
                    options={roundChoices.map((n) => ({
                      value: String(n),
                      label: String(n),
                      disabled: n !== r.fromRound && rules.some((o) => o.fromRound === n),
                    }))}
                    onChange={(v) => setRule(i, { fromRound: Number(v) })}
                    disabled={ro}
                  />
                </div>
                <div className="min-w-0">
                  <span className="mb-1 block text-[11px] text-white/50">{t('lsEd.dr.tr.clock')}</span>
                  <SelectRow
                    value={String(r.seconds)}
                    options={[...new Set([...clockChoices, r.seconds])].sort((a, b) => a - b).map((s) => ({ value: String(s), label: formatTimer(s, t) }))}
                    onChange={(v) => setRule(i, { seconds: Number(v) })}
                    disabled={ro}
                  />
                </div>
                {!ro && (
                  <button type="button" onClick={() => onRules(rules.filter((_, k) => k !== i))}
                    aria-label={t('lsEd.dr.tr.remove')} title={t('lsEd.dr.tr.remove')}
                    className="flex h-[42px] w-[42px] items-center justify-center rounded-lg border border-white/15 text-white/60 hover:bg-white/[0.06]">
                    <X className="h-4 w-4" aria-hidden />
                  </button>
                )}
              </div>
            ))}
            {!ro && rules.length < MAX_PICK_TIMER_RULES && roundChoices.length > rules.length && (
              <button type="button" onClick={addRule} data-testid="draft-timer-rule-add"
                className="w-full rounded-lg border border-dashed border-white/20 px-4 py-2 text-sm font-semibold text-cyan-300 hover:bg-white/[0.04]"
                style={{ minHeight: 44 }}>
                {t('lsEd.dr.tr.add')}
              </button>
            )}
            <p className="text-[12px] text-white/60" data-testid="draft-timer-rules-summary">{spans.join(' · ')}</p>
          </>
        )}
      </div>
    </div>
  )
}

type PlaylistInfo = { playlist: { stationId: string; label: string } | null; canSet: boolean; planRequired: boolean }

/**
 * The league's draft-room playlist, set here as well as in the room's music bar (same route). Each manager's own
 * choice — the commissioner's playlist, their own station, or nothing — is in My Settings.
 */
function CommissionerDraftMusic({ leagueId, t }: { leagueId: string; t: T }) {
  const id = useHydrationSafeId()
  const [info, setInfo] = useState<PlaylistInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  useEffect(() => {
    const ac = new AbortController()
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/playlist`, { cache: 'no-store', signal: ac.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: PlaylistInfo | null) => { if (!ac.signal.aborted && d) setInfo({ playlist: d.playlist ?? null, canSet: Boolean(d.canSet), planRequired: Boolean(d.planRequired) }) })
      .catch(() => {})
    return () => ac.abort()
  }, [leagueId])

  const choose = async (stationId: string) => {
    setBusy(true); setNote(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/playlist`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stationId: stationId || null }),
      })
      const d = (await res.json().catch(() => ({}))) as { playlist?: PlaylistInfo['playlist']; error?: string }
      if (!res.ok) { setNote({ tone: 'error', text: d.error ?? t('lsEd.saveFailed') }); return }
      setInfo((prev) => (prev ? { ...prev, playlist: d.playlist ?? null } : prev))
      setNote({ tone: 'ok', text: t(d.playlist ? 'lsEd.dr.mu.saved' : 'lsEd.dr.mu.cleared') })
    } catch { setNote({ tone: 'error', text: t('lsEd.requestFailed') }) }
    finally { setBusy(false) }
  }

  if (!info) return null
  return (
    <section className="af-ls-card space-y-2" data-testid="draft-commish-music">
      <p className="af-ls-eyebrow">{t('lsEd.dr.mu.title')}</p>
      {info.canSet ? (
        <>
          <label htmlFor={id} className="block text-[13px] font-semibold text-white/90">{t('lsEd.dr.mu.label')}</label>
          <SelectRow
            id={id}
            value={info.playlist?.stationId ?? ''}
            options={[{ value: '', label: t('lsEd.dr.mu.none') }, ...YOUTUBE_STATIONS.map((s) => ({ value: s.id, label: s.label }))]}
            onChange={(v) => void choose(v)}
            disabled={busy}
          />
        </>
      ) : (
        <p className="text-[13px] text-white/70" data-testid="draft-commish-music-plan">{t('lsEd.dr.mu.plan')}</p>
      )}
      <p className="text-[11px] text-white/40">{t('lsEd.dr.mu.desc')}</p>
      {note && <p role={note.tone === 'error' ? 'alert' : undefined} className={`text-[12px] ${note.tone === 'error' ? 'text-red-300' : 'text-emerald-300'}`}>{note.text}</p>}
    </section>
  )
}
