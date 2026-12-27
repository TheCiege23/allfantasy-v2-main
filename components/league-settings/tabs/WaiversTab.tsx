'use client'

import { upgradePathForPlan } from '@/lib/monetization/upgradeDestination'
import { WaiverExtrasCard } from '@/components/league-settings/WaiverExtrasCard'
import { readWaiverExtras } from '@/lib/waivers/waiverExtras'
import { useEffect, useRef, useState } from 'react'
import { useLanguage } from '@/components/i18n/LanguageProviderClient'
import { AutosaveStatus } from '@/components/league-settings/AutosaveStatus'
import { useLeagueSettingsSectionAutosave } from '@/hooks/useLeagueSettingsSectionAutosave'
import { FaabBudgetInput } from '@/components/league-settings/FaabBudgetInput'
import { SettingsSwitch } from '@/components/league-settings/SettingsSwitch'
import { savedOr } from '@/lib/league-settings/savedLeagueOverrides'
import {
  DAILY_WAIVER_MODES,
  WAIVER_DAY_KEYS,
  defaultDailyWaiverSchedule,
  readDailyWaiverScheduleFromSettings,
  scheduleUsesFaab,
  type DailyWaiverMode,
  type DailyWaiverSchedule,
  type WaiverDayKey,
} from '@/lib/waivers/dailyWaiverSchedule'
import {
  DYNASTY_OFFSEASON_WAIVER_RULES,
  FAAB_ROLLOVER_RULES,
  FREE_AGENCY_MODES,
  FREE_AGENCY_ONLY_PRESET,
  HUB_TIEBREAK_RULES,
  OFFSEASON_WAIVER_RULES,
  PLAYOFF_WAIVER_RULES,
  PRIORITY_RESET_WAIVER_TYPES,
  WAIVER_ORDER_RESET_POLICIES,
  isFreeAgencyOnly,
  readHubTiebreakRule,
  readOffseasonWaiverRule,
  readPlayoffWaiverRule,
  readWaiverOrderResetPolicy,
  readFaabRolloverRule,
  readFreeAgencyMode,
  readDynastyOffseasonWaiverRule,
  readDynastyWaiverOpenDate,
  type DynastyOffseasonWaiverRule,
  type FaabRolloverRule,
  type FreeAgencyMode,
  type HubTiebreakRule,
  type OffseasonWaiverRule,
  type PlayoffWaiverRule,
  type WaiverOrderResetPolicy,
} from '@/lib/waiver-wire/hub-waiver-options'
import { effectiveFaabRolloverRule, faabRolloverFamilyForLeague } from '@/lib/waiver-wire/faab-rollover'
import { isSurvivorSettingsLeague } from '@/lib/league-settings-home/buildLeagueSettingsHome'
import { HOLD_HOURS_BY_POSITION_KEY, readHoldHoursByPosition } from '@/lib/waiver-wire/hold-by-position'
import { WaiverHoldByPosition } from '@/components/league-settings/WaiverHoldByPosition'
import type { LeagueSettingsTabProps } from '../league-settings-tabs-types'
import { isDynastyFamilyLeague } from '@/lib/redraft/offseason/dynastyFamily'
import { DYNASTY_OFFSEASON_WAIVER_COPY, dynastyFormatLang } from '@/lib/i18n/dynasty-format-copy'


/**
 * Every type the waiver engine runs (`WAIVER_TYPES` in lib/waiver-wire/types). The settings route
 * always accepted all five; this list offered only the first three, so FCFS and standard leagues
 * could not be chosen here. Option labels are dictionary keys, resolved at render.
 */
export const HUB_WAIVER_TYPE_OPTIONS = [
  { value: 'faab', labelKey: 'lsHub.wv.faab' },
  { value: 'rolling', labelKey: 'lsHub.wv.rolling' },
  { value: 'reverse_standings', labelKey: 'lsHub.wv.reverse' },
  { value: 'standard', labelKey: 'lsHub.wv.standard' },
  { value: 'fcfs', labelKey: 'lsHub.wv.fcfs' },
]

/** FAAB bid-tie rules (lib/waiver-wire/hub-waiver-options.ts). Shown only while FAAB is in use. */
const HUB_TIEBREAK_OPTIONS: Array<{ value: HubTiebreakRule; labelKey: string }> = HUB_TIEBREAK_RULES.map((value) => ({
  value,
  labelKey: { priority_lowest_first: 'lsHub.wv.tb.priority', reverse_standings: 'lsHub.wv.tb.reverse', earliest_claim: 'lsHub.wv.tb.earliest' }[value],
}))

/** Priority reset policy. Shown only for the priority-list types (rolling, standard). */
const HUB_RESET_POLICY_OPTIONS: Array<{ value: WaiverOrderResetPolicy; labelKey: string }> = WAIVER_ORDER_RESET_POLICIES.map((value) => ({
  value,
  labelKey: value === 'weekly' ? 'lsHub.wv.reset.weekly' : 'lsHub.wv.reset.rolling',
}))

/** Season-phase rules (lib/waiver-wire/season-phase-policy.ts). Always shown; defaults first. */
const HUB_OFFSEASON_RULE_OPTIONS: Array<{ value: OffseasonWaiverRule; labelKey: string }> = OFFSEASON_WAIVER_RULES.map((value) => ({
  value,
  labelKey: `lsHub.wv.offseason.${value}`,
}))
const HUB_PLAYOFF_RULE_OPTIONS: Array<{ value: PlayoffWaiverRule; labelKey: string }> = PLAYOFF_WAIVER_RULES.map((value) => ({
  value,
  labelKey: `lsHub.wv.playoffs.${value}`,
}))

/** Free agency (lib/waiver-wire/after-run-free-agency.ts). Hidden for FCFS, which has no run to clear. */
const HUB_FREE_AGENCY_MODE_OPTIONS: Array<{ value: FreeAgencyMode; labelKey: string }> = FREE_AGENCY_MODES.map((value) => ({
  value,
  labelKey: `waiverFa.mode.${value}`,
}))

/** FAAB at season rollover (lib/waiver-wire/faab-rollover.ts). Shown with the FAAB fields. */
const HUB_FAAB_ROLLOVER_OPTIONS: Array<{ value: FaabRolloverRule; labelKey: string }> = FAAB_ROLLOVER_RULES.map((value) => ({
  value,
  labelKey: `waiverFa.rollover.${value}`,
}))

/** Which of the hub's extra waiver controls apply to a league. Pure, so tests can read it directly. */

/** One plain line per waiver type, shown under the picker (translations: lsHub.wv.explain.*). */
const WAIVER_TYPE_EXPLAIN_KEYS: Record<string, string> = {
  faab: 'lsHub.wv.explain.faab',
  rolling: 'lsHub.wv.explain.rolling',
  reverse_standings: 'lsHub.wv.explain.reverse_standings',
  standard: 'lsHub.wv.explain.standard',
  fcfs: 'lsHub.wv.explain.fcfs',
}

export function hubWaiverControlsFor(input: { waiverType: string; showFaab: boolean }) {
  return {
    faabFields: input.showFaab,
    tiebreak: input.showFaab,
    resetPolicy: (PRIORITY_RESET_WAIVER_TYPES as readonly string[]).includes(input.waiverType),
  }
}

const MODE_LABEL_KEYS: Record<DailyWaiverMode, string> = {
  waivers: 'lsHub.wv.mode.waivers',
  rolling: 'lsHub.wv.mode.rolling',
  reverse_standings: 'lsHub.wv.mode.reverse_standings',
  faab: 'lsHub.wv.mode.faab',
  waivers_then_fa: 'lsHub.wv.mode.waivers_then_fa',
  free_agents: 'lsHub.wv.mode.free_agents',
  locked: 'lsHub.wv.mode.locked',
}

const DAY_LABEL_KEYS: Record<WaiverDayKey, string> = {
  mon: 'lsHub.wv.day.mon',
  tue: 'lsHub.wv.day.tue',
  wed: 'lsHub.wv.day.wed',
  thu: 'lsHub.wv.day.thu',
  fri: 'lsHub.wv.day.fri',
  sat: 'lsHub.wv.day.sat',
  sun: 'lsHub.wv.day.sun',
}

const HOURS = Array.from({ length: 24 }, (_, h) => h)

/** Shared mobile-first field styles for the General tab's cards. */
export const SETTINGS_INPUT_CLASS =
  'block w-full min-w-0 rounded-xl border border-white/[0.10] bg-black/25 px-3 py-2.5 text-[15px] text-white outline-none placeholder:text-white/30 focus:border-cyan-400/35 focus:ring-2 focus:ring-cyan-500/15 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm'
export const SETTINGS_LABEL_CLASS = 'mb-1.5 block text-[12px] font-semibold text-white/60'
export const SETTINGS_CARD_CLASS =
  'min-w-0 rounded-2xl border border-white/[0.08] bg-[#0a1228]/90 p-4 shadow-[0_0_0_1px_rgba(34,211,238,0.06)]'

function numOr(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : fallback
}

/**
 * Waivers & free agents — a section of the General tab (it no longer has its own tab).
 * Main waiver type, per-day Mon–Sun schedule, FAAB fields (only when FAAB is in use), waiver period.
 */
export function WaiversSection({
  ctx,
  canEdit,
  timezone,
  hasAfCommissionerSub = false,
}: Pick<LeagueSettingsTabProps, 'ctx' | 'canEdit'> & { timezone: string; hasAfCommissionerSub?: boolean }) {
  /** Custom daily waivers are AF Commissioner (owner, 2026-11-26): without it, a schedule can only be turned off. */
  const dailyLocked = !hasAfCommissionerSub
  const { t, language } = useLanguage()
  const leagueId = ctx.league.id
  const { queuePatch, saving, savedAt, lastError, manual } = useLeagueSettingsSectionAutosave(leagueId, 'waivers', { enabled: canEdit })

  const seed = () => ({
    waiverType: String(savedOr(leagueId, 'waiverType', ctx.league.waiverType ?? 'rolling')),
    waiverBudget: numOr(savedOr(leagueId, 'waiverBudget', ctx.league.waiverBudget ?? 100), 100),
    waiverMinBid: numOr(savedOr(leagueId, 'waiverMinBid', ctx.league.waiverMinBid ?? 0), 0),
    waiverHours: numOr(savedOr(leagueId, 'waiverHours', ctx.league.waiverHours ?? 24), 24),
    schedule:
      (savedOr<DailyWaiverSchedule | null>(
        leagueId,
        'dailyWaiverSchedule',
        readDailyWaiverScheduleFromSettings(ctx.league.settings),
      ) ?? defaultDailyWaiverSchedule()) as DailyWaiverSchedule,
  })

  const [waiverType, setWaiverType] = useState(() => seed().waiverType)
  const [waiverBudget, setWaiverBudget] = useState(() => seed().waiverBudget)
  const [waiverMinBid, setWaiverMinBid] = useState(() => seed().waiverMinBid)
  const [waiverHours, setWaiverHours] = useState(() => seed().waiverHours)
  const [schedule, setSchedule] = useState<DailyWaiverSchedule>(() => seed().schedule)

  // These three live on the league's waiver-settings row, not on League, so they are read from the
  // effective waiver settings. Until that answers, the engine's defaults show.
  const [allowZeroBid, setAllowZeroBid] = useState(() => Boolean(savedOr(leagueId, 'waiverAllowZeroBid', true)))
  const [tiebreakRule, setTiebreakRule] = useState<HubTiebreakRule>(() =>
    readHubTiebreakRule(savedOr<string | null>(leagueId, 'waiverTiebreakRule', null)),
  )
  const [resetPolicy, setResetPolicy] = useState<WaiverOrderResetPolicy>(() =>
    readWaiverOrderResetPolicy(savedOr<string | null>(leagueId, 'waiverOrderResetPolicy', null)),
  )
  const [offseasonRule, setOffseasonRule] = useState<OffseasonWaiverRule>(() =>
    readOffseasonWaiverRule(savedOr<string | null>(leagueId, 'waiverOffseasonRule', null)),
  )
  const [playoffRule, setPlayoffRule] = useState<PlayoffWaiverRule>(() =>
    readPlayoffWaiverRule(savedOr<string | null>(leagueId, 'waiverPlayoffRule', null)),
  )
  const [freeAgencyMode, setFreeAgencyMode] = useState<FreeAgencyMode>(() =>
    readFreeAgencyMode(savedOr<string | null>(leagueId, 'waiverFreeAgencyMode', null)),
  )
  // Unset, a redraft renewal resets FAAB and a keeper / dynasty one carries it over; that is what shows.
  // The family the renew route applies (faabRolloverFamilyForLeague), so the default shown is the one applied.
  const rolloverFamily = faabRolloverFamilyForLeague({
    leagueType: ctx.league.leagueType ?? null,
    leagueVariant: ctx.league.leagueVariant ?? null,
    settings: ctx.league.settings,
    isDynasty: (ctx.league as { isDynasty?: boolean | null }).isDynasty ?? null,
  })
  const [faabRollover, setFaabRollover] = useState<FaabRolloverRule>(() =>
    effectiveFaabRolloverRule(
      readFaabRolloverRule(savedOr<string | null>(leagueId, 'waiverFaabRollover', null)),
      rolloverFamily,
    ),
  )
  const [holdByPosition, setHoldByPosition] = useState<Record<string, number>>(() =>
    readHoldHoursByPosition(savedOr<unknown>(leagueId, 'waiverHoldHoursByPosition', null)),
  )
  // Off unless a commissioner turns it on: a benched player whose game has started is locked too.
  const [benchDropsAfterLock, setBenchDropsAfterLock] = useState(() =>
    savedOr<boolean>(leagueId, 'waiverBenchDropsAfterLock', false) === true,
  )
  const dynastyLeague = isDynastyFamilyLeague({
    leagueType: ctx.league.leagueType ?? null,
    isDynasty: (ctx.league as { isDynasty?: boolean | null }).isDynasty ?? null,
  })
  const [dynastyRule, setDynastyRule] = useState<DynastyOffseasonWaiverRule>(() =>
    readDynastyOffseasonWaiverRule(savedOr<string | null>(leagueId, 'waiverDynastyOffseasonRule', null)),
  )
  const [dynastyOpenDate, setDynastyOpenDate] = useState<string | null>(() =>
    readDynastyWaiverOpenDate(savedOr<string | null>(leagueId, 'waiverDynastyOpenDate', null)),
  )
  const touchedRef = useRef(new Set<string>())
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const res = await fetch(`/api/waiver-wire/leagues/${encodeURIComponent(leagueId)}/settings`, { cache: 'no-store' })
        if (!res.ok || !live) return
        const eff = (await res.json()) as {
          allowZeroFaabBid?: boolean
          tiebreakRule?: string | null
          waiverOrderResetPolicy?: string | null
          offseasonWaiverRule?: string | null
          playoffWaiverRule?: string | null
          freeAgencyMode?: string | null
          faabRolloverRule?: string | null
          waiverEngineConfig?: Record<string, unknown> | null
        }
        if (!live) return
        if (!touchedRef.current.has('zero') && typeof eff.allowZeroFaabBid === 'boolean') setAllowZeroBid(eff.allowZeroFaabBid)
        if (!touchedRef.current.has('tb')) setTiebreakRule(readHubTiebreakRule(eff.tiebreakRule))
        if (!touchedRef.current.has('reset')) setResetPolicy(readWaiverOrderResetPolicy(eff.waiverOrderResetPolicy))
        if (!touchedRef.current.has('offseason')) setOffseasonRule(readOffseasonWaiverRule(eff.offseasonWaiverRule))
        if (!touchedRef.current.has('playoffs')) setPlayoffRule(readPlayoffWaiverRule(eff.playoffWaiverRule))
        if (!touchedRef.current.has('faMode')) setFreeAgencyMode(readFreeAgencyMode(eff.freeAgencyMode))
        if (!touchedRef.current.has('rollover')) {
          setFaabRollover(effectiveFaabRolloverRule(readFaabRolloverRule(eff.faabRolloverRule), rolloverFamily))
        }
        if (!touchedRef.current.has('holdByPosition')) {
          setHoldByPosition(readHoldHoursByPosition(eff.waiverEngineConfig?.[HOLD_HOURS_BY_POSITION_KEY]))
        }
        if (!touchedRef.current.has('benchDrops')) {
          setBenchDropsAfterLock(eff.waiverEngineConfig?.can_drop_bench_after_lock === true)
        }
        if (!touchedRef.current.has('dynastyOffseason')) {
          setDynastyRule(readDynastyOffseasonWaiverRule(eff.waiverEngineConfig?.dynasty_offseason_waivers))
          setDynastyOpenDate(readDynastyWaiverOpenDate(eff.waiverEngineConfig?.dynasty_waivers_open_date))
        }
      } catch {
        // The defaults stay; a save still writes what the commissioner picks.
      }
    })()
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leagueId])

  useEffect(() => {
    const s = seed()
    setWaiverType(s.waiverType)
    setWaiverBudget(s.waiverBudget)
    setWaiverMinBid(s.waiverMinBid)
    setWaiverHours(s.waiverHours)
    setSchedule(s.schedule)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.league.waiverType, ctx.league.waiverBudget, ctx.league.waiverMinBid, ctx.league.waiverHours, ctx.league.settings])

  // The schedule is stored in league-local time and derived into UTC server-side, so a timezone
  // change re-sends it (with the new zone) to keep the processing days right.
  const prevTz = useRef(timezone)
  useEffect(() => {
    if (prevTz.current === timezone) return
    prevTz.current = timezone
    if (schedule.enabled) queuePatch({ timezone, dailyWaiverSchedule: schedule })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timezone])

  const updateSchedule = (next: DailyWaiverSchedule) => {
    setSchedule(next)
    queuePatch({ dailyWaiverSchedule: next })
  }

  const showFaab = scheduleUsesFaab(schedule, waiverType)
  const controls = hubWaiverControlsFor({ waiverType, showFaab })
  // Survivor priority carries survivor boosts, so the weekly reset is not offered (the server refuses it too).
  const survivor = isSurvivorSettingsLeague({
    leagueVariant: ctx.league.leagueVariant ?? null,
    survivorMode: (ctx.league as { survivorMode?: boolean | null }).survivorMode ?? null,
  })
  const faOnly = isFreeAgencyOnly(waiverType, waiverHours)

  return (
    <section className={SETTINGS_CARD_CLASS} data-testid="league-settings-waivers-section">
      <div className="mb-4 flex items-center gap-2">
        <h3 className="min-w-0 flex-1 text-[13px] font-bold uppercase tracking-wide text-cyan-200/90">
          {t('lsHub.wv.sectionTitle')}
        </h3>
        {canEdit ? <AutosaveStatus saving={saving} savedAt={savedAt} error={lastError} /> : null}
      </div>
      {canEdit && !manual ? <p className="-mt-2 mb-4 text-[11px] leading-snug text-white/40">{t('lsHub.wv.autosaveNote')}</p> : null}

      <div className="space-y-4">
        <div
          className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-black/20 px-3 py-2.5"
          data-testid="league-settings-waiver-fa-only-preset"
        >
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold text-white/90">{t('lsHub.wv.faOnly')}</p>
            <p className="mt-0.5 text-[11px] leading-snug text-white/40">{t('lsHub.wv.faOnlyHint')}</p>
          </div>
          {faOnly ? (
            <span className="shrink-0 rounded-full bg-cyan-500/15 px-2.5 py-1 text-[11px] font-semibold text-cyan-200">
              {t('lsHub.wv.faOnlyActive')}
            </span>
          ) : (
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => {
                setWaiverType(FREE_AGENCY_ONLY_PRESET.waiverType)
                setWaiverHours(FREE_AGENCY_ONLY_PRESET.waiverHours)
                queuePatch({ ...FREE_AGENCY_ONLY_PRESET })
              }}
              className="shrink-0 rounded-lg border border-cyan-400/30 px-3 py-1.5 text-[12px] font-semibold text-cyan-100 hover:bg-cyan-500/10 disabled:opacity-50"
              data-testid="league-settings-waiver-fa-only-apply"
            >
              {t('lsHub.wv.faOnlyApply')}
            </button>
          )}
        </div>

        <label className="block">
          <span className={SETTINGS_LABEL_CLASS}>{t('lsHub.wv.type')}</span>
          <select
            value={waiverType}
            disabled={!canEdit}
            onChange={(e) => {
              const v = e.target.value
              setWaiverType(v)
              queuePatch({ waiverType: v })
            }}
            className={SETTINGS_INPUT_CLASS}
            data-testid="league-settings-waiver-type"
          >
            {HUB_WAIVER_TYPE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value} className="bg-[#0d1117]">
                {t(o.labelKey)}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-[11px] leading-snug text-white/40">{t('lsHub.wv.typeHint')}</span>
          {/* What the chosen type actually does, in one line (owner, 2026-11-26: every waiver option explained). */}
          {WAIVER_TYPE_EXPLAIN_KEYS[waiverType] ? (
            <span className="mt-1 block text-[12px] leading-snug text-white/70" data-testid="league-settings-waiver-type-explain">
              {t(WAIVER_TYPE_EXPLAIN_KEYS[waiverType]!)}
            </span>
          ) : null}
        </label>

        {waiverType !== 'fcfs' ? (
          <label className="block">
            <span className={SETTINGS_LABEL_CLASS}>{t('waiverFa.mode')}</span>
            <select
              value={freeAgencyMode}
              disabled={!canEdit}
              onChange={(e) => {
                const v = e.target.value as FreeAgencyMode
                touchedRef.current.add('faMode')
                setFreeAgencyMode(v)
                queuePatch({ waiverFreeAgencyMode: v })
              }}
              className={SETTINGS_INPUT_CLASS}
              data-testid="league-settings-waiver-free-agency-mode"
            >
              {HUB_FREE_AGENCY_MODE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value} className="bg-[#0d1117]">
                  {t(o.labelKey)}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-[11px] leading-snug text-white/40">
              {schedule.enabled && freeAgencyMode === 'after_run' ? t('waiverFa.modeDailyNote') : t(`waiverFa.modeHint.${freeAgencyMode}`)}
            </span>
          </label>
        ) : null}

        {showFaab ? (
          <div className="grid grid-cols-1 gap-4 min-[380px]:grid-cols-2" data-testid="league-settings-faab-fields">
            <label className="block min-w-0">
              <span className={SETTINGS_LABEL_CLASS}>{t('lsHub.wv.budget')}</span>
              <FaabBudgetInput
                value={waiverBudget}
                disabled={!canEdit}
                className={SETTINGS_INPUT_CLASS}
                testId="league-settings-faab-budget"
                // With a "Save changes" bar the page holds what the box says. An unreadable budget is held as typed, so
                // the save is refused in words instead of quietly saving the last number that happened to parse.
                onType={manual ? (reading, text) => {
                  if (reading.ok) setWaiverBudget(reading.value)
                  queuePatch({ waiverBudget: reading.ok ? reading.value : text })
                } : undefined}
                onCommit={manual ? undefined : (v) => {
                  setWaiverBudget(v)
                  queuePatch({ waiverBudget: v })
                }}
              />
              <span className="mt-1 block text-[11px] leading-snug text-white/40">{t('lsHub.wv.budgetHint')}</span>
            </label>
            <label className="block min-w-0">
              <span className={SETTINGS_LABEL_CLASS}>{t('lsHub.wv.minBid')}</span>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                value={waiverMinBid}
                disabled={!canEdit}
                onChange={(e) => {
                  const v = Math.max(0, Number(e.target.value) || 0)
                  setWaiverMinBid(v)
                  queuePatch({ waiverMinBid: v })
                }}
                className={SETTINGS_INPUT_CLASS}
                data-testid="league-settings-faab-min-bid"
              />
              <span className="mt-1 block text-[11px] leading-snug text-white/40">{t('lsHub.wv.minBidHint')}</span>
            </label>
            <div className="flex items-center gap-3 min-[380px]:col-span-2" data-testid="league-settings-faab-allow-zero">
              <div className="min-w-0 flex-1">
                <p id={`faab-zero-label-${leagueId}`} className="text-[13px] font-semibold text-white/90">{t('lsHub.wv.allowZero')}</p>
                <p className="mt-0.5 text-[11px] leading-snug text-white/40">
                  {waiverMinBid > 0 ? t('lsHub.wv.allowZeroMooted') : t('lsHub.wv.allowZeroHint')}
                </p>
              </div>
              <SettingsSwitch
                id={`faab-zero-toggle-${leagueId}`}
                checked={allowZeroBid && waiverMinBid <= 0}
                onChange={(next) => {
                  touchedRef.current.add('zero')
                  setAllowZeroBid(next)
                  queuePatch({ waiverAllowZeroBid: next })
                }}
                disabled={!canEdit || waiverMinBid > 0}
                labelledBy={`faab-zero-label-${leagueId}`}
              />
            </div>
            <label className="block min-w-0 min-[380px]:col-span-2">
              <span className={SETTINGS_LABEL_CLASS}>{t('waiverFa.rollover')}</span>
              <select
                value={faabRollover}
                disabled={!canEdit}
                onChange={(e) => {
                  const v = e.target.value as FaabRolloverRule
                  touchedRef.current.add('rollover')
                  setFaabRollover(v)
                  queuePatch({ waiverFaabRollover: v })
                }}
                className={SETTINGS_INPUT_CLASS}
                data-testid="league-settings-faab-rollover"
              >
                {HUB_FAAB_ROLLOVER_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value} className="bg-[#0d1117]">
                    {t(o.labelKey)}
                  </option>
                ))}
              </select>
              <span className="mt-1 block text-[11px] leading-snug text-white/40">{t('waiverFa.rolloverHint')}</span>
            </label>
            {controls.tiebreak ? (
              <label className="block min-w-0 min-[380px]:col-span-2">
                <span className={SETTINGS_LABEL_CLASS}>{t('lsHub.wv.tiebreak')}</span>
                <select
                  value={tiebreakRule}
                  disabled={!canEdit}
                  onChange={(e) => {
                    const v = e.target.value as HubTiebreakRule
                    touchedRef.current.add('tb')
                    setTiebreakRule(v)
                    queuePatch({ waiverTiebreakRule: v })
                  }}
                  className={SETTINGS_INPUT_CLASS}
                  data-testid="league-settings-waiver-tiebreak"
                >
                  {HUB_TIEBREAK_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value} className="bg-[#0d1117]">
                      {t(o.labelKey)}
                    </option>
                  ))}
                </select>
                <span className="mt-1 block text-[11px] leading-snug text-white/40">{t('lsHub.wv.tiebreakHint')}</span>
              </label>
            ) : null}
          </div>
        ) : (
          <p className="text-[11px] leading-snug text-white/40">{t('lsHub.wv.faabOnlyNote')}</p>
        )}

        {controls.resetPolicy ? (
          <label className="block">
            <span className={SETTINGS_LABEL_CLASS}>{t('lsHub.wv.reset')}</span>
            <select
              value={resetPolicy}
              disabled={!canEdit}
              onChange={(e) => {
                const v = e.target.value as WaiverOrderResetPolicy
                touchedRef.current.add('reset')
                setResetPolicy(v)
                queuePatch({ waiverOrderResetPolicy: v })
              }}
              className={SETTINGS_INPUT_CLASS}
              data-testid="league-settings-waiver-reset-policy"
            >
              {HUB_RESET_POLICY_OPTIONS.map((o) => (
                <option key={o.value} value={o.value} disabled={survivor && o.value === 'weekly'} className="bg-[#0d1117]">
                  {t(o.labelKey)}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-[11px] leading-snug text-white/40">
              {survivor ? t('lsHub.wv.resetSurvivor') : t('lsHub.wv.resetHint')}
            </span>
          </label>
        ) : null}

        {dynastyLeague ? (
          <DynastyOffseasonWaiverControl
            lang={dynastyFormatLang(language)}
            rule={dynastyRule}
            openDate={dynastyOpenDate}
            disabled={!canEdit}
            onRule={(v) => {
              touchedRef.current.add('dynastyOffseason')
              setDynastyRule(v)
              // Choosing a date with none saved starts at Aug 1, so the rule always has a day to open on.
              const date = v === 'on_date' && !dynastyOpenDate ? '08-01' : null
              if (date) setDynastyOpenDate(date)
              queuePatch(date ? { waiverDynastyOffseasonRule: v, waiverDynastyOpenDate: date } : { waiverDynastyOffseasonRule: v })
            }}
            onDate={(v) => {
              touchedRef.current.add('dynastyOffseason')
              setDynastyOpenDate(v)
              queuePatch({ waiverDynastyOpenDate: v })
            }}
          />
        ) : (
        <label className="block">
          <span className={SETTINGS_LABEL_CLASS}>{t('lsHub.wv.offseason')}</span>
          <select
            value={offseasonRule}
            disabled={!canEdit}
            onChange={(e) => {
              const v = e.target.value as OffseasonWaiverRule
              touchedRef.current.add('offseason')
              setOffseasonRule(v)
              queuePatch({ waiverOffseasonRule: v })
            }}
            className={SETTINGS_INPUT_CLASS}
            data-testid="league-settings-waiver-offseason-rule"
          >
            {HUB_OFFSEASON_RULE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value} className="bg-[#0d1117]">
                {t(o.labelKey)}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-[11px] leading-snug text-white/40">{t('lsHub.wv.offseasonHint')}</span>
        </label>
        )}

        <label className="block">
          <span className={SETTINGS_LABEL_CLASS}>{t('lsHub.wv.playoffs')}</span>
          <select
            value={playoffRule}
            disabled={!canEdit}
            onChange={(e) => {
              const v = e.target.value as PlayoffWaiverRule
              touchedRef.current.add('playoffs')
              setPlayoffRule(v)
              queuePatch({ waiverPlayoffRule: v })
            }}
            className={SETTINGS_INPUT_CLASS}
            data-testid="league-settings-waiver-playoff-rule"
          >
            {HUB_PLAYOFF_RULE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value} className="bg-[#0d1117]">
                {t(o.labelKey)}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-[11px] leading-snug text-white/40">{t('lsHub.wv.playoffsHint')}</span>
        </label>

        <label className="block">
          <span className={SETTINGS_LABEL_CLASS}>{t('lsHub.wv.period')}</span>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={168}
            value={waiverHours}
            disabled={!canEdit}
            onChange={(e) => {
              const v = Math.min(168, Math.max(0, Number(e.target.value) || 0))
              setWaiverHours(v)
              queuePatch({ waiverHours: v })
            }}
            className={SETTINGS_INPUT_CLASS}
          />
          <span className="mt-1 block text-[11px] leading-snug text-white/40">{t('lsHub.wv.periodHint')}</span>
        </label>

        <WaiverHoldByPosition
          sport={ctx.league.sport ?? null}
          value={holdByPosition}
          disabled={!canEdit}
          fcfs={waiverType === 'fcfs'}
          inputClassName={SETTINGS_INPUT_CLASS}
          labelClassName={SETTINGS_LABEL_CLASS}
          onChange={(next) => {
            touchedRef.current.add('holdByPosition')
            setHoldByPosition(next)
            queuePatch({ waiverHoldHoursByPosition: next })
          }}
        />

        <div className="flex items-center gap-3" data-testid="league-settings-waiver-bench-drops">
          <div className="min-w-0 flex-1">
            <p id={`bench-drops-label-${leagueId}`} className="text-[13px] font-semibold text-white/90">{t('lsHub.wv.benchDrops')}</p>
            <p className="mt-0.5 text-[11px] leading-snug text-white/40">{t('lsHub.wv.benchDropsHint')}</p>
          </div>
          <SettingsSwitch
            id={`bench-drops-toggle-${leagueId}`}
            checked={benchDropsAfterLock}
            onChange={(next) => {
              touchedRef.current.add('benchDrops')
              setBenchDropsAfterLock(next)
              queuePatch({ waiverBenchDropsAfterLock: next })
            }}
            disabled={!canEdit}
            labelledBy={`bench-drops-label-${leagueId}`}
          />
        </div>

        <div className="border-t border-white/[0.06] pt-4">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p id={`daily-waivers-label-${leagueId}`} className="text-[13px] font-semibold text-white/90">{t('lsHub.wv.daily')}</p>
              <p className="mt-0.5 text-[11px] leading-snug text-white/40">
                {schedule.enabled ? t('lsHub.wv.dailyHint') : t('lsHub.wv.dailyOff')}
              </p>
            </div>
            <SettingsSwitch
              id={`daily-waivers-toggle-${leagueId}`}
              checked={schedule.enabled}
              onChange={(next) => updateSchedule({ ...schedule, enabled: next })}
              disabled={!canEdit || (dailyLocked && !schedule.enabled)}
              labelledBy={`daily-waivers-label-${leagueId}`}
            />
          </div>
          {dailyLocked ? (
            <p className="mt-2 text-[11px] leading-snug text-amber-200" data-testid="league-settings-daily-waivers-locked">
              {t('lsHub.wv.dailyLocked')}{' '}
              <a href={upgradePathForPlan('af_commissioner', { feature: 'daily_waiver_schedule' })} className="font-bold underline">
                {t('lsHub.wv.dailyUpgrade')}
              </a>
            </p>
          ) : null}

          {schedule.enabled ? (
            <div className="mt-4 space-y-3">
              <label className="block">
                <span className={SETTINGS_LABEL_CLASS}>{t('lsHub.wv.processAt')}</span>
                <select
                  value={schedule.processHour}
                  disabled={!canEdit || dailyLocked}
                  onChange={(e) => updateSchedule({ ...schedule, processHour: Number(e.target.value) })}
                  className={SETTINGS_INPUT_CLASS}
                  data-testid="league-settings-daily-waivers-hour"
                >
                  {HOURS.map((h) => (
                    <option key={h} value={h} className="bg-[#0d1117]">
                      {`${String(h).padStart(2, '0')}:00`}
                    </option>
                  ))}
                </select>
                <span className="mt-1 block text-[11px] leading-snug text-white/40">
                  {t('lsHub.wv.processAtHint').replace('{{tz}}', timezone.replace(/_/g, ' '))}
                </span>
              </label>

              <ul className="divide-y divide-white/[0.05] overflow-hidden rounded-xl border border-white/[0.08] bg-black/20">
                {WAIVER_DAY_KEYS.map((day) => (
                  <li key={day} className="flex items-center gap-3 px-3 py-2">
                    <span className="w-10 shrink-0 text-[13px] font-semibold text-white/75" id={`waiver-day-${leagueId}-${day}`}>
                      {t(DAY_LABEL_KEYS[day])}
                    </span>
                    <select
                      aria-labelledby={`waiver-day-${leagueId}-${day}`}
                      value={schedule.days[day]}
                      disabled={!canEdit || dailyLocked}
                      onChange={(e) =>
                        updateSchedule({
                          ...schedule,
                          days: { ...schedule.days, [day]: e.target.value as DailyWaiverMode },
                        })
                      }
                      data-testid={`league-settings-daily-waivers-${day}`}
                      className="block w-full min-w-0 flex-1 rounded-lg border border-white/[0.10] bg-black/25 px-2.5 py-2 text-[14px] text-white outline-none focus:border-cyan-400/35 disabled:opacity-50 sm:text-[13px]"
                    >
                      {DAILY_WAIVER_MODES.map((m) => (
                        <option key={m} value={m} className="bg-[#0d1117]">
                          {t(MODE_LABEL_KEYS[m])}
                        </option>
                      ))}
                    </select>
                  </li>
                ))}
              </ul>
              <p className="text-[11px] leading-snug text-white/45">{t('lsHub.wv.legendFa')}</p>
            </div>
          ) : null}
        </div>

        {/* AF Commissioner waiver extras (lib/waivers/waiverExtras.ts). */}
        <WaiverExtrasCard
          leagueId={leagueId}
          initial={readWaiverExtras(ctx.league.settings)}
          canEdit={canEdit}
          hasAfCommissionerSub={hasAfCommissionerSub}
          timezoneLabel={timezone}
          onSave={(extras) => queuePatch({ waiverExtras: extras })}
        />
      </div>
    </section>
  )
}

/** Kept for any deep link that still names the old tab; renders the section on its own. */
export function WaiversTab({ ctx, canEdit, hasAfCommissionerSub }: LeagueSettingsTabProps) {
  return <WaiversSection ctx={ctx} canEdit={canEdit} timezone={ctx.league.timezone ?? 'America/New_York'} hasAfCommissionerSub={hasAfCommissionerSub} />
}

const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/** A dynasty league's offseason waiver rule: one of three, plus the opening day for `on_date`. */
function DynastyOffseasonWaiverControl({
  lang,
  rule,
  openDate,
  disabled,
  onRule,
  onDate,
}: {
  lang: 'en' | 'es'
  rule: DynastyOffseasonWaiverRule
  openDate: string | null
  disabled: boolean
  onRule: (rule: DynastyOffseasonWaiverRule) => void
  onDate: (monthDay: string) => void
}) {
  const copy = DYNASTY_OFFSEASON_WAIVER_COPY[lang]
  const [mm, dd] = (openDate ?? '08-01').split('-').map(Number) as [number, number]
  const monthName = (m: number) =>
    new Date(Date.UTC(2024, m - 1, 1)).toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { month: 'long', timeZone: 'UTC' })
  const setDate = (month: number, day: number) =>
    onDate(`${String(month).padStart(2, '0')}-${String(Math.min(day, MONTH_DAYS[month - 1]!)).padStart(2, '0')}`)
  return (
    <div className="block" data-testid="league-settings-dynasty-offseason-waivers">
      <label className="block">
        <span className={SETTINGS_LABEL_CLASS}>{copy.label}</span>
        <select
          value={rule}
          disabled={disabled}
          onChange={(e) => onRule(e.target.value as DynastyOffseasonWaiverRule)}
          className={SETTINGS_INPUT_CLASS}
          data-testid="league-settings-dynasty-offseason-rule"
        >
          {DYNASTY_OFFSEASON_WAIVER_RULES.map((value) => (
            <option key={value} value={value} className="bg-[#0d1117]">
              {copy.rules[value]}
            </option>
          ))}
        </select>
      </label>
      {rule === 'on_date' ? (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <label className="block">
            <span className={SETTINGS_LABEL_CLASS}>{copy.month}</span>
            <select
              value={mm}
              disabled={disabled}
              onChange={(e) => setDate(Number(e.target.value), dd)}
              className={SETTINGS_INPUT_CLASS}
              data-testid="league-settings-dynasty-open-month"
            >
              {MONTH_DAYS.map((_, i) => (
                <option key={i + 1} value={i + 1} className="bg-[#0d1117]">
                  {monthName(i + 1)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className={SETTINGS_LABEL_CLASS}>{copy.day}</span>
            <select
              value={dd}
              disabled={disabled}
              onChange={(e) => setDate(mm, Number(e.target.value))}
              className={SETTINGS_INPUT_CLASS}
              data-testid="league-settings-dynasty-open-day"
            >
              {Array.from({ length: MONTH_DAYS[mm - 1] ?? 31 }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d} className="bg-[#0d1117]">
                  {d}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : null}
      <span className="mt-1 block text-[11px] leading-snug text-white/40">
        {copy.hint[rule]} {copy.always}
      </span>
    </div>
  )
}
