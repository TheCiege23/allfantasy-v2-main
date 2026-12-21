'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Lock } from 'lucide-react'
import { useGuillyT } from '@/components/guillotine/useGuillyT'
import {
  ENDGAME_OPTIONS,
  GUILLOTINE_PAID_RULE_FIELDS,
  RELEASE_OPTIONS,
  RULE_LIMITS,
  tiebreakLabel,
  type GuillotineRuleField,
  type GuillotineRules,
} from '@/lib/guillotine/guillotineRules'
import { DEFAULT_ADVANCED, MAX_CHOPS_PER_WEEK, MAX_FAAB_AMOUNT, MAX_TEAMS_LEFT, type FaabAfterChop, type GuillotineAdvanced } from '@/lib/guillotine/chopSchedule'
import { DEFAULT_FAAB_ON_CHOP_PERCENT, FAAB_ON_CHOP_OPTIONS, FAAB_ON_CHOP_PERCENT_CHOICES, movesChoppedFaab, type FaabOnChop } from '@/lib/guillotine/faabOnChop'
import { CHOP_LIST_ORDER_OPTIONS, DEFAULT_CHOP_LIST_ORDER, type ChopListOrder } from '@/lib/guillotine/chopListOrder'
import { CHOP_PATTERN_OPTIONS, applyChopPattern, chopPatternWeeks, describeWeeks, type ChopPatternKind } from '@/lib/guillotine/chopPatterns'
import { calendarFitMessage, calendarReturning, guillotineSeasonPreview, scheduleForFirstChopWeek, standardChopSchedule, type CalendarFitInput } from '@/lib/guillotine/calendarFit'
import { BYE_DAY_MAX_CORRECTION_HOURS } from '@/lib/guillotine/byeDay'
import { wipesForPeriod } from '@/lib/guillotine/wipeout'
import { resolveGuillotineEndgame } from '@/lib/guillotine/endgameRules'
import { RULES_PRESETS, applyRulesPreset, type PresetResult, type RulesPresetId } from '@/lib/guillotine/rulesPresets'
import { NFL_BYE_HEAVY_WEEKS, applyChaosWeek, applyDoubleChopWeeks, isCollegeSport, suggestDoubleChopWeeks, type ChaosWeekMode } from '@/lib/guillotine/doubleChopSuggestions'
import { DEFAULT_REDEMPTION, REDEMPTION_LOOKBACK_CHOICES, REDEMPTION_RETURNING_CHOICES, REENTRY_PICK_SECONDS_CHOICES, describeRedemption, firstRedemptionWeek } from '@/lib/guillotine/redemption'
import { CHOP_AUCTION_DELAY_CHOICES, CHOP_AUCTION_MINUTES_CHOICES, DEFAULT_CHOP_AUCTION, describeChopAuction } from '@/lib/guillotine/chopAuction'
import {
  MAX_ROSTER_CHANGES,
  MAX_SPOTS_PER_CHANGE,
  ROSTER_CHANGE_OPTIONS,
  describeLayout,
  describeRosterChange,
  describeRosterChangeWhen,
  rosterChangeNeedsSlot,
  walkRosterSchedule,
  type RosterChange,
  type RosterChangeKind,
  type RosterScheduleView,
} from '@/lib/guillotine/rosterSchedule'

/**
 * Guilly rules: the ONE settings page of a guillotine league (owner's decision, 2026-11-25 — "settings looks
 * weird", "dropdowns and toggles", set it once and the app runs it).
 *
 * It was three pages reached from five rows: "First chop week", "Chop rules" (schedule, special weeks, immunity,
 * FAAB after a chop) and "League rules" (everything else), with the base teams-per-chop on one page and the
 * weeks that change it on another. They are one page now, grouped by the question a commissioner asks:
 *
 *   1. When teams get chopped    first and last week, teams a week, later changes, special weeks, the season preview
 *   2. After a chop              when players can be picked up, the chopped team's FAAB, the survivors' FAAB
 *   +  Roster changes            starting or bench spots added on a set week (lib/guillotine/rosterSchedule.ts)
 *   3. Ties and fairness         tiebreak order, the stat-correction wait, top-scorer immunity
 *   4. How the season ends       last team standing or a Final N
 *   5. Lineups and the page      best ball, Chimmy's recap, the danger margin, the Chop page's list order
 *
 * ONE Save. The server keeps its writers — each with its own lock and plan check (app/api/leagues/[leagueId]/
 * guillotine/summary PATCH: `{ eliminationStartWeek }`, `{ rules }`, `{ advanced }`, `{ rosterSchedule }`)
 * — and this page sends only the ones that changed, in the order `submit` explains, stopping at the first refusal and saying what
 * was and was not saved. Nothing about who may change what is decided here: every refusal is the server's.
 *
 * The season preview is the save's own calendar check (lib/guillotine/calendarFit.ts) run on what is on screen,
 * so a schedule that cannot reach a champion is seen before Save refuses it.
 */

type RulesView = {
  rules: GuillotineRules
  startWeek: number
  seasonWeeks: number
  /** The first chop has happened: the first chop week, the endgame and the period length are fixed. */
  endgameLocked: boolean
  bestBallLocked?: boolean
  periodWeeksAvailable?: boolean
  rotoChopAvailable?: boolean
  byeDayAvailable?: boolean
  rotoChopCategories?: string[]
  canEditPaid: boolean
  aiRecapAvailable: boolean
  /** Absent from an older server: the schedule then reads as the standard one and is not sent back. */
  advanced?: GuillotineAdvanced
  teamCount?: number
  /** Scheduled roster changes. Absent or null (an older server, a failed read): the section is hidden. */
  roster?: RosterScheduleView | null
  /** The league's sport (NFL bye-week suggestion, college chaos week). Absent from an older server: no sport extras. */
  sport?: string
  /** Redemption's re-entry draft has run (lib/guillotine/reentryDraft.ts): the rule is fixed. */
  redemptionLocked?: boolean
}

type SavedParts = { rules: GuillotineRules; advanced: GuillotineAdvanced; firstChopWeek: number; scheduleLines?: string[] }

const inputClass = 'w-full min-w-0 rounded-lg border border-white/15 bg-[#0d1526] px-3 py-2 text-sm text-white disabled:opacity-50'
const ghostBtn = 'rounded-lg border border-white/15 px-3 py-2 text-[12px] font-semibold text-white/85 disabled:opacity-40'
const CHOPS = Array.from({ length: MAX_CHOPS_PER_WEEK }, (_, i) => i + 1)
const teams = (n: number) => (n === 1 ? '1 team' : `${n} teams`)

/** A Wipeout season, period by period: nobody leaves, and one more team loses its players each time (lib/guillotine/wipeout.ts). */
function WipeoutPreview({ calendar }: { calendar: CalendarFitInput }) {
  const period = Math.max(1, calendar.periodWeeks ?? 1)
  const ends = Array.from({ length: Math.max(0, Math.floor((calendar.endWeek - calendar.startWeek + 1) / period)) }, (_, i) => calendar.startWeek + (i + 1) * period - 1)
  return (
    <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3" data-testid="guillotine-wipeout-preview">
      <h4 className="text-[12px] font-semibold uppercase tracking-wide text-white/50">Your season, {period > 1 ? 'period by period' : 'week by week'}</h4>
      <ol className="flex flex-wrap gap-1.5">
        {ends.map((w, i) => {
          const wipes = calendar.advanced.overrides[w] === 0 ? 0 : wipesForPeriod(i + 1, calendar.teamCount)
          return (
            <li
              key={w}
              data-testid={`guillotine-wipeout-week-${w}`}
              className={`flex w-[62px] flex-none flex-col items-center gap-0.5 rounded-lg border px-1 py-1.5 text-center ${wipes > 0 ? 'border-white/15 bg-white/[0.04]' : 'border-dashed border-white/15'}`}
            >
              <span className="text-[11px] uppercase tracking-wide text-white/45">Wk {w}</span>
              <span className={`text-[13px] font-semibold ${wipes > 0 ? 'text-white' : 'text-white/55'}`}>{wipes > 0 ? wipes : 'None'}</span>
              <span className="text-[11px] text-white/50">{wipes > 0 ? 'wiped' : 'safe'}</span>
            </li>
          )
        })}
      </ol>
      <p className="text-[12px] text-white/60">All {calendar.teamCount} teams play to week {calendar.endWeek}. The most points over the season wins.</p>
    </div>
  )
}

/** Sticky footer for the Save button (it lived in the old settings list's file, removed 2026-12-02). */
function SettingsSubPageFooter({ children }: { children: ReactNode }) {
  return <div className="lsh-footer">{children}</div>
}

export function GuillotineRulesPage({
  leagueId,
  chopLabel,
  waiverLabel,
  onSaved,
}: {
  leagueId: string
  /** "By Wednesday 7:00 AM ET": when this sport's chop runs (lib/guillotine/sportConfig.ts). */
  chopLabel?: string | null
  waiverLabel?: string | null
  onSaved?: (saved: SavedParts) => void
}) {
  const url = `/api/leagues/${encodeURIComponent(leagueId)}/guillotine/summary`
  const [view, setView] = useState<RulesView | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const t = useGuillyT()
  const [rules, setRules] = useState<GuillotineRules | null>(null)
  const [advanced, setAdvanced] = useState<GuillotineAdvanced>(DEFAULT_ADVANCED)
  const [savedAdvanced, setSavedAdvanced] = useState<string>(JSON.stringify(DEFAULT_ADVANCED))
  const [firstWeek, setFirstWeek] = useState(1)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState(false)
  const [pattern, setPattern] = useState<{ kind: ChopPatternKind; from: number | null; to: number | null; chops: number }>({ kind: 'every_other_week', from: null, to: null, chops: 2 })
  const scheduleLines = useRef<string[] | undefined>(undefined)
  // Scheduled roster changes that have not run yet. The ones that have are history and are only shown.
  const [rosterChanges, setRosterChanges] = useState<RosterChange[]>([])
  const [savedRoster, setSavedRoster] = useState('[]')
  // A preset's edits, shown before they fill the form (lib/guillotine/rulesPresets.ts). Nothing is saved until Save.
  const [presetPreview, setPresetPreview] = useState<{ id: RulesPresetId; result: PresetResult } | null>(null)
  const [chaos, setChaos] = useState<{ week: number | null; mode: ChaosWeekMode }>({ week: null, mode: 'pause' })

  useEffect(() => {
    let cancelled = false
    fetch(`${url}?view=rules`, { credentials: 'include', cache: 'no-store' })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}))
        if (cancelled) return
        if (!r.ok) {
          setLoadError(typeof d?.error === 'string' ? d.error : 'Could not load the league rules.')
          return
        }
        const v = d as RulesView
        const adv = { ...DEFAULT_ADVANCED, ...(v.advanced ?? {}) }
        setView(v)
        setRules(v.rules)
        setAdvanced(adv)
        setSavedAdvanced(JSON.stringify(adv))
        setFirstWeek(v.startWeek)
        const waiting = waitingRosterChanges(v.roster)
        setRosterChanges(waiting)
        setSavedRoster(JSON.stringify(waiting))
      })
      .catch(() => {
        if (!cancelled) setLoadError('Could not reach the server. Try again.')
      })
    return () => {
      cancelled = true
    }
  }, [url])

  // The season as it would run with what is on screen: the save's own check (lib/guillotine/calendarFit.ts).
  const calendar: CalendarFitInput | null = useMemo(() => {
    if (!view || !rules || !(view.teamCount && view.teamCount > 0)) return null
    const endgame = resolveGuillotineEndgame({ settings: { guillotineEndgame: rules.endgame } })
    const base: CalendarFitInput = {
      teamCount: view.teamCount,
      startWeek: firstWeek,
      endWeek: rules.eliminationEndWeek,
      baseChops: rules.teamsPerChop,
      advanced,
      threshold: endgame.threshold,
      finalPeriods: endgame.cumulativePeriods,
      periodWeeks: rules.periodWeeks,
      returning: calendarReturning(rules.redemption),
    }
    // Moving the first chop week takes a large league's opening double chops with it, as the save does.
    return { ...base, advanced: scheduleForFirstChopWeek(base, view.startWeek) }
  }, [view, rules, advanced, firstWeek])
  // Wipeout chops nobody, so the chop calendar says nothing about its season (its own preview is below).
  const preview = useMemo(() => (calendar && rules?.mode !== 'wipeout' ? guillotineSeasonPreview(calendar) : null), [calendar, rules?.mode])

  if (loadError) return <p role="alert" className="text-[13px] text-red-300">{t(loadError)}</p>
  if (!view || !rules) return <p className="text-[13px] text-white/50">{t('Loading Guilly rules…')}</p>

  const paid = view.canEditPaid
  const paidLocked = (field: GuillotineRuleField) => GUILLOTINE_PAID_RULE_FIELDS.has(field) && !paid
  const touch = () => {
    setOk(false)
    setError(null)
    setPresetPreview(null)
  }
  const update = (next: Partial<GuillotineRules>) => {
    touch()
    setRules({ ...rules, ...next })
  }
  const updateAdvanced = (next: GuillotineAdvanced) => {
    touch()
    setAdvanced(next)
  }
  const moveTiebreak = (index: number, delta: -1 | 1) => {
    const order = [...rules.tiebreakerOrder]
    const target = index + delta
    if (target < 0 || target >= order.length) return
    ;[order[index], order[target]] = [order[target]!, order[index]!]
    update({ tiebreakerOrder: order })
  }

  const changedRules = (Object.keys(rules) as GuillotineRuleField[]).filter((k) => JSON.stringify(rules[k]) !== JSON.stringify(view.rules[k]))
  const firstDirty = firstWeek !== view.startWeek
  const advancedDirty = JSON.stringify(advanced) !== savedAdvanced
  const roster = view.roster && view.roster.supported ? view.roster : null
  const rosterDirty = roster != null && JSON.stringify(rosterChanges) !== savedRoster
  const dirty = firstDirty || changedRules.length > 0 || advancedDirty || rosterDirty
  // The schedule, special weeks, immunity and FAAB after a chop are AF Commissioner as a block. Without it the
  // controls are locked, except the one that puts the league back on the standard schedule.
  const scheduleLocked = !paid
  // Wipeout (lib/guillotine/wipeout.ts): nobody leaves and the count is the period's own number, so the rules about how
  // many teams go, how the field shrinks and how it ends do nothing. They are not shown; a saved one is kept.
  const wipeout = rules.mode === 'wipeout'
  // One chop a week, or the opening double chops a league this size is created with. Always free to go back to.
  const standardSchedule = (calendar ? standardChopSchedule(calendar) : null) ?? DEFAULT_ADVANCED
  const weeks = Array.from({ length: Math.max(1, rules.eliminationEndWeek - firstWeek + 1) }, (_, i) => firstWeek + i)
  const overrides = Object.entries(advanced.overrides).map(([w, n]) => ({ week: Number(w), chops: n })).sort((a, b) => a.week - b.week)
  const listOrder: ChopListOrder = rules.chopListOrder ?? DEFAULT_CHOP_LIST_ORDER
  // Absent from an older server = all of it. A stored share that is not one of the offered ones is still shown.
  const faabPercent = rules.faabOnChopPercent ?? DEFAULT_FAAB_ON_CHOP_PERCENT
  const faabPercentChoices = [...new Set([...FAAB_ON_CHOP_PERCENT_CHOICES, faabPercent])].sort((a, b) => b - a)
  const patternFrom = pattern.from != null && weeks.includes(pattern.from) ? pattern.from : weeks[0]!
  const patternTo = pattern.to != null && weeks.includes(pattern.to) && pattern.to >= patternFrom ? pattern.to : weeks[weeks.length - 1]!
  const patternWeeks = chopPatternWeeks({ kind: pattern.kind, fromWeek: patternFrom, toWeek: patternTo }, { startWeek: firstWeek, periodWeeks: rules.periodWeeks })
  const firstWeekValid = Number.isInteger(firstWeek) && firstWeek >= 1 && firstWeek <= rules.eliminationEndWeek
  // "Once N teams are left": from one fewer than the league has, down to the last two.
  const teamsLeftChoices = Array.from({ length: Math.max(1, Math.min(MAX_TEAMS_LEFT, (view.teamCount ?? 12) - 1) - 1) }, (_, i) => Math.min(MAX_TEAMS_LEFT, (view.teamCount ?? 12) - 1) - i).filter((n) => n >= 2)
  // Roster changes: the list as it would run from today's roster, by the save's own walk.
  const rosterWeeks = roster ? Array.from({ length: Math.max(0, roster.toWeek - roster.fromWeek + 1) }, (_, i) => roster.fromWeek + i) : []
  const rosterWalk = roster ? walkRosterSchedule(roster.layout, rosterChanges, roster.spots) : null
  const rosterBlocked = rosterWalk?.steps.find((s) => !s.ok)
  const rosterByWeek: Array<{ when: string; text: string }> = []
  if (roster && rosterWalk && !rosterBlocked) {
    for (const s of rosterWalk.steps) {
      if (!s.ok) continue
      const text = describeLayout(s.slots, roster.spots)
      const when = s.change.teamsLeft != null ? `Once ${s.change.teamsLeft} teams are left` : `From week ${s.change.week}`
      const last = rosterByWeek[rosterByWeek.length - 1]
      if (last && last.when === when) last.text = text
      else rosterByWeek.push({ when, text })
    }
  }
  const rosterDone = roster ? roster.changes.filter((c) => roster.done.includes(c.id)) : []
  const rosterSkipped = new Map((roster?.skipped ?? []).map((s) => [s.id, s.reason]))
  const updateRoster = (next: RosterChange[]) => {
    touch()
    setRosterChanges(next)
  }
  const editRoster = (id: string, next: Partial<RosterChange>) =>
    updateRoster(
      rosterChanges.map((c) => {
        if (c.id !== id) return c
        const merged = { ...c, ...next }
        const needsSlot = rosterChangeNeedsSlot(merged.kind)
        return { ...merged, slot: needsSlot ? (merged.slot ?? defaultStarterSpot(roster)) : null }
      }),
    )
  const addRoster = () => {
    if (!roster || rosterWeeks.length === 0) return
    const id = `rc_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    updateRoster([...rosterChanges, { id, week: rosterWeeks[0]!, kind: 'add_starter', slot: defaultStarterSpot(roster), count: 1 }])
  }

  const showPreset = (id: RulesPresetId) =>
    setPresetPreview({
      id,
      result: applyRulesPreset(id, rules, advanced, {
        canEditPaid: paid,
        savedRules: view.rules,
        savedAdvanced: JSON.parse(savedAdvanced) as GuillotineAdvanced,
        seasonLocked: view.endgameLocked,
        sport: view.sport,
        calendar,
      }),
    })
  const applyPreset = () => {
    if (!presetPreview) return
    const { result } = presetPreview
    touch()
    setRules(result.rules)
    setAdvanced(result.advanced)
  }
  // NFL (lib/guillotine/doubleChopSuggestions.ts): double chops in the bye-heavy middle, suggested and never applied by itself.
  const isNfl = (view.sport ?? '').toUpperCase() === 'NFL'
  const byeDoubles = isNfl ? NFL_BYE_HEAVY_WEEKS.filter((w) => (advanced.overrides[w] ?? 0) >= 2) : []
  const byeSuggestion = isNfl && calendar && byeDoubles.length === 0 ? suggestDoubleChopWeeks('NFL', calendar) : null
  // College: one "chaos week" paused or doubled, written as a special week.
  const college = isCollegeSport(view.sport)
  const chaosWeek = chaos.week != null && weeks.includes(chaos.week) ? chaos.week : weeks[Math.floor(weeks.length / 2)]!

  const patch = async (body: unknown): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }> => {
    try {
      const res = await fetch(url, { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
      if (!res.ok) return { ok: false, error: typeof data.error === 'string' ? data.error : 'Could not save.' }
      return { ok: true, data }
    } catch {
      return { ok: false, error: 'Could not reach the server. Try again.' }
    }
  }

  const submit = async () => {
    setSaving(true)
    setError(null)
    setOk(false)
    const done: string[] = []
    const fail = (what: string, message: string) => {
      setError(done.length ? `Saved: ${done.join(', ')}. Not saved (${what}): ${message}` : message)
      setSaving(false)
    }
    let current = view
    let savedFirst = view.startWeek
    // The schedule as it would run from the week on screen: its opening double chops move with the first chop week.
    let nextAdvanced = firstDirty && calendar ? calendar.advanced : advanced
    const keepAdvanced = (saved: unknown) => {
      nextAdvanced = { ...DEFAULT_ADVANCED, ...((saved as GuillotineAdvanced | undefined) ?? nextAdvanced) }
      setAdvanced(nextAdvanced)
      setSavedAdvanced(JSON.stringify(nextAdvanced))
    }
    type Step = { what: string; run: () => Promise<string | null> }
    const firstChop: Step = {
      what: 'first chop week',
      run: async () => {
        const r = await patch({ eliminationStartWeek: firstWeek })
        if (!r.ok) return r.error
        savedFirst = Number((r.data.config as { eliminationStartWeek?: number } | undefined)?.eliminationStartWeek ?? firstWeek)
        current = { ...current, startWeek: savedFirst }
        setView(current)
        setFirstWeek(savedFirst)
        if (advancedDirty) setAdvanced(nextAdvanced)
        else if (r.data.advanced) keepAdvanced(r.data.advanced)
        return null
      },
    }
    // Only what changed, so a field this viewer cannot edit is never part of the request.
    const ruleChanges: Step = {
      what: 'league rules',
      run: async () => {
        const r = await patch({ rules: Object.fromEntries(changedRules.map((k) => [k, rules[k]])) })
        if (!r.ok) return r.error
        const next = r.data as unknown as RulesView
        // The rules answer carries no roster schedule; keep the one this page loaded.
        current = { ...current, ...next, startWeek: next.startWeek ?? savedFirst, roster: current.roster }
        setView(current)
        setRules(next.rules)
        return null
      },
    }
    // The chop schedule, special weeks, immunity and FAAB after a chop.
    const schedule: Step = {
      what: 'chop schedule',
      run: async () => {
        const r = await patch({ advanced: nextAdvanced })
        if (!r.ok) return r.error
        keepAdvanced(r.data.advanced)
        scheduleLines.current = Array.isArray(r.data.scheduleLines) ? (r.data.scheduleLines as string[]) : undefined
        return null
      },
    }
    const waiting: Step[] = [...(changedRules.length > 0 ? [ruleChanges] : []), ...(advancedDirty ? [schedule] : [])]
    /*
     * Each save is checked on its own against what is already stored, so the order matters. An EARLIER first chop week
     * goes first: the rest is then checked from the week the season now starts. A LATER one has fewer weeks left, so
     * whatever makes it possible (more teams a week, a later Redemption) is saved first. If the first chop week is still
     * refused before the schedule, it is tried once more after it: special weeks are checked against the saved first
     * week, so neither order works for every change.
     */
    if (firstDirty) {
      if (firstWeek < view.startWeek) waiting.unshift(firstChop)
      else waiting.splice(changedRules.length > 0 ? 1 : 0, 0, firstChop)
    }
    while (waiting.length > 0) {
      const step = waiting.shift()!
      const refused = await step.run()
      if (refused == null) {
        done.push(step.what)
        continue
      }
      if (step === firstChop && waiting[0] === schedule && (await schedule.run()) == null) {
        waiting[0] = firstChop
        done.push(schedule.what)
        continue
      }
      return fail(step.what, refused)
    }
    // Then the scheduled roster changes.
    if (rosterDirty) {
      const r = await patch({ rosterSchedule: rosterChanges })
      if (!r.ok) return fail('roster changes', r.error)
      const nextRoster = (r.data.roster as RosterScheduleView | undefined) ?? null
      current = { ...current, roster: nextRoster }
      setView(current)
      const waiting = waitingRosterChanges(nextRoster)
      setRosterChanges(waiting)
      setSavedRoster(JSON.stringify(waiting))
      done.push('roster changes')
    }
    setSaving(false)
    setOk(true)
    onSaved?.({ rules: current.rules, advanced: nextAdvanced, firstChopWeek: savedFirst, scheduleLines: scheduleLines.current })
  }

  const endgameHelp = ENDGAME_OPTIONS.find((o) => o.value === rules.endgame)?.help
  const releaseHelp = RELEASE_OPTIONS.find((o) => o.value === rules.rosterReleaseTiming)?.help
  const faabHelp = `${t(FAAB_ON_CHOP_OPTIONS.find((o) => o.value === rules.faabOnChop)?.help ?? '')}${movesChoppedFaab(rules.faabOnChop) && faabPercent < 100 ? ` ${t(`${100 - faabPercent}% of it leaves with the chopped team.`)}` : ''} ${t('Only matters if your league uses FAAB bidding.')}`
  const week = (rules.periodWeeks ?? 1) > 1 ? 'period' : 'week'
  // Absent from an older server = off.
  const redemption = rules.redemption ?? DEFAULT_REDEMPTION
  // Absent from an older server: off, and not sent back unless changed.
  const chopAuction = rules.chopAuction ?? DEFAULT_CHOP_AUCTION
  /*
   * A comeback needs at least one chop before it. 2026-12-15: the first chop lands at the END of the first chop
   * period, so with multi-week periods the weeks inside that period were offered and could never run (nobody has
   * been chopped yet, so the re-entry draft never opens). Offered: the week after the first period ends, onwards;
   * the save refuses the same weeks (lib/guillotine/redemption.ts `firstRedemptionWeek`).
   */
  const redemptionWeeksFor = (first: number, period: number) => {
    const from = firstRedemptionWeek(first, period)
    return Array.from({ length: Math.max(0, rules.eliminationEndWeek - from + 1) }, (_, i) => from + i)
  }
  const redemptionWeeks = redemptionWeeksFor(firstWeek, rules.periodWeeks ?? 1)
  // A saved week that comes before the first chop: still shown, greyed out, with a line saying what to pick instead.
  const redemptionWeekTooEarly =
    redemption.enabled && redemption.week != null && view.redemptionLocked !== true && redemption.week < firstRedemptionWeek(firstWeek, rules.periodWeeks ?? 1)
  // Moving the first chop week or the period length can leave the chosen week too early: move it to the first week
  // that works (or turn Redemption off when no week does), so the form never holds a week the save would refuse.
  const redemptionFor = (first: number, period: number): Partial<GuillotineRules> => {
    if (!redemption.enabled || redemption.week == null || view.redemptionLocked === true) return {}
    if (redemption.week >= firstRedemptionWeek(first, period)) return {}
    const offered = redemptionWeeksFor(first, period)
    return { redemption: offered.length > 0 ? { ...redemption, week: offered[0]! } : { ...DEFAULT_REDEMPTION } }
  }

  return (
    <div className="space-y-6" data-testid="guillotine-rules">
      <p className="text-[12px] text-white/55">
        {t('Set these once. AllFantasy applies them every week: chops, releases and the finale run without you.')}
        {chopLabel ? ` ${t(`The chop runs ${chopLabel.replace(/^By /, 'by ')}${waiverLabel ? `; waivers run ${waiverLabel}` : ''}.`)}` : ''}
      </p>
      {!paid && (
        <p className="rounded-lg border border-violet-400/30 bg-white/[0.04] px-3 py-2 text-[12px] text-white/80" data-testid="guillotine-rules-upgrade">
          Rules marked <Lock className="inline h-3 w-3" aria-hidden /> are part of AF Commissioner.{' '}
          <a href="/upgrade?plan=commissioner" className="font-semibold underline">{t('Upgrade')}</a>
        </p>
      )}

      {/* Presets (lib/guillotine/rulesPresets.ts): fill existing settings in one click, shown before they apply. Every one
          is about chops, so a Wipeout league has none. */}
      {wipeout ? null : <section className="space-y-2" data-testid="guillotine-presets" aria-labelledby="guillotine-presets-title">
        <h2 id="guillotine-presets-title" className="text-[13px] font-semibold text-white">{t('Presets')}</h2>
        <div className="flex flex-wrap gap-2">
          {RULES_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              title={t(p.blurb)}
              aria-pressed={presetPreview?.id === p.id}
              className={`${ghostBtn} ${presetPreview?.id === p.id ? 'border-violet-400/60 bg-violet-500/15' : ''}`}
              onClick={() => showPreset(p.id)}
              data-testid={`guillotine-preset-${p.id}`}
            >
              {t(p.label)}
            </button>
          ))}
        </div>
        {presetPreview ? (
          <div className="space-y-2 rounded-lg border border-white/10 bg-white/[0.03] p-3" data-testid="guillotine-preset-preview">
            <p className="text-[12px] text-white/70">{t(RULES_PRESETS.find((p) => p.id === presetPreview.id)?.blurb ?? '')}</p>
            {presetPreview.result.edits.length === 0 ? (
              <p className="text-[12px] text-white/60" data-testid="guillotine-preset-nothing">{t('Your rules already match this preset.')}</p>
            ) : (
              <ul className="space-y-1 text-[12px]">
                {presetPreview.result.edits.map((e) => (
                  <li key={e.label} className={e.status === 'apply' ? 'text-white/85' : 'text-white/45'} data-testid="guillotine-preset-edit" data-status={e.status}>
                    {e.status === 'paid' ? <Lock className="mr-1 inline h-3 w-3 text-violet-300" aria-label="AF Commissioner" /> : null}
                    {e.label}
                    {e.status === 'paid' ? (
                      <>
                        {' '}· part of AF Commissioner.{' '}
                        <a href="/upgrade?plan=commissioner" className="font-semibold text-violet-200 underline">{t('Upgrade')}</a>
                      </>
                    ) : e.status === 'fixed' ? ' · fixed for this season: the first chop has happened.' : ''}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={ghostBtn}
                disabled={!presetPreview.result.edits.some((e) => e.status === 'apply')}
                onClick={applyPreset}
                data-testid="guillotine-preset-apply"
              >
                Use these settings
              </button>
              <button type="button" className={ghostBtn} onClick={() => setPresetPreview(null)} data-testid="guillotine-preset-cancel">
                Cancel
              </button>
            </div>
            <p className="text-[11px] text-white/45">{t('Nothing is saved until you press Save.')}</p>
          </div>
        ) : null}
      </section>}

      {/* ---------- 1. When teams get chopped ---------- */}
      <Group
        id="chops"
        title={wipeout ? t('When rosters are wiped') : t('When teams get chopped')}
        sub={wipeout ? t('The weeks it runs, and what decides who loses their players.') : t('The weeks the chop runs, and how many teams go each time.')}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="First chop week" help={view.endgameLocked ? t('Fixed for this season: the first chop has happened.') : wipeout ? t('No team is wiped before this week.') : t('No team is chopped before this week.')}>
            <select
              className={inputClass}
              value={firstWeek}
              disabled={view.endgameLocked}
              onChange={(e) => {
                touch()
                const next = Number(e.target.value)
                setFirstWeek(next)
                const moved = redemptionFor(next, rules.periodWeeks ?? 1)
                if (moved.redemption) update(moved)
              }}
              data-testid="lsh-first-chop-input"
            >
              {Array.from({ length: Math.max(1, rules.eliminationEndWeek) }, (_, i) => i + 1).map((w) => (
                <option key={w} value={w}>{t(`Week ${w}`)}</option>
              ))}
            </select>
          </Field>
          <Field label="Last chop week" paid={paidLocked('eliminationEndWeek')} help="The season has to finish by this week.">
            <select
              className={inputClass}
              value={rules.eliminationEndWeek}
              disabled={paidLocked('eliminationEndWeek')}
              onChange={(e) => update({ eliminationEndWeek: Number(e.target.value) })}
              data-testid="guillotine-rules-end-week"
            >
              {Array.from({ length: Math.max(1, view.seasonWeeks - firstWeek + 1) }, (_, i) => firstWeek + i).map((w) => (
                <option key={w} value={w}>{t(`Week ${w}`)}</option>
              ))}
            </select>
          </Field>
        </div>

        {wipeout ? null : (
          <Field label={`Teams chopped each ${week}`} paid={paidLocked('teamsPerChop')}>
            <select
              className={inputClass}
              value={rules.teamsPerChop}
              disabled={paidLocked('teamsPerChop')}
              onChange={(e) => update({ teamsPerChop: Number(e.target.value) })}
              data-testid="guillotine-rules-teams-per-chop"
            >
              {CHOPS.map((n) => <option key={n} value={n}>{t(teams(n))}</option>)}
            </select>
          </Field>
        )}

        {/* Chop or Wipeout (lib/guillotine/wipeout.ts): every sport, fixed once the first period has run. */}
        <Field
          label="Format"
          help={
            view.endgameLocked
              ? t('Fixed for this season: the first chop period has run.')
              : rules.mode === 'wipeout'
                ? t('Wipeout: nobody leaves. Each period the lowest teams lose every player to waivers and rebuild from the pool — one team the first period, two the next, and so on. Waivers run every day. Most points over the season wins.')
                : t('Chop: the lowest team each period is out of the league and its players go to waivers. Last team standing wins.')
          }
        >
          <select
            className={inputClass}
            value={rules.mode ?? 'chop'}
            disabled={view.endgameLocked}
            onChange={(e) => update({ mode: e.target.value === 'wipeout' ? 'wipeout' : 'chop' })}
            data-testid="guillotine-rules-mode"
          >
            <option value="chop">Chop</option>
            <option value="wipeout">Wipeout</option>
          </select>
        </Field>

        {/* Every sport (lib/guillotine/eliminationPeriods.ts): two weeks' scores added, one chop per pair. */}
        {view.periodWeeksAvailable === true && (
          <Field
            label="Elimination period"
            help={
              view.endgameLocked
                ? t('Fixed for this season: the first chop has happened.')
                : (rules.periodWeeks ?? 1) > 1
                  ? periodHelp(rules.periodWeeks ?? 1, firstWeek)
                  : wipeout ? t('One wipe at the end of every week.') : t('One chop at the end of every week.')
            }
          >
            <select
              className={inputClass}
              value={rules.periodWeeks ?? 1}
              disabled={view.endgameLocked}
              onChange={(e) => {
                const n = Number(e.target.value)
                const period = n === 2 || n === 3 || n === 4 ? n : 1
                update({ periodWeeks: period, ...redemptionFor(firstWeek, period) })
              }}
              data-testid="guillotine-rules-period-weeks"
            >
              <option value={1}>{t('One week')}</option>
              <option value={2}>{t('Two weeks')}</option>
              <option value={3}>{t('Three weeks')}</option>
              <option value={4}>{t('Four weeks')}</option>
            </select>
          </Field>
        )}

        {/* Daily sports (lib/guillotine/byeDay.ts): the first day after a chop counts for no one, so claims land before the next game. */}
        {view.byeDayAvailable === true && (
          <Field
            label="Bye day after each chop"
            help={
              view.endgameLocked
                ? t('Fixed for this season: the first chop has happened.')
                : rules.byeDay
                  ? "The day after a chop week counts for no one. The chop lands that morning, everyone bids on the chopped team's players all day, and the claims are settled before the next day's games."
                  : "Off: the next week starts straight away, so the chopped team's players are claimed a few days into it and miss those games."
            }
          >
            <label className="flex items-center gap-2 text-[13px] text-white/80">
              <input
                type="checkbox"
                checked={rules.byeDay === true}
                disabled={view.endgameLocked}
                onChange={(e) => update({ byeDay: e.target.checked })}
                data-testid="guillotine-rules-bye-day"
              />
              No games count the day after a chop
            </label>
          </Field>
        )}

        {/* NBA, MLB, NHL (lib/guillotine/rotoChop.ts): the period ranked category by category; lowest roto total is chopped. */}
        {view.rotoChopAvailable === true && (
          <Field
            label="Chops decided by"
            help={
              view.endgameLocked
                ? t('Fixed for this season: the first chop has happened.')
                : (rules.chopScoring ?? 'points') === 'roto'
                  ? `Roto: each ${(rules.periodWeeks ?? 1) > 1 ? 'period' : 'week'}, the teams still alive are ranked in every category${view.rotoChopCategories?.length ? ` (${view.rotoChopCategories.join(' · ')})` : ''}. Best in a category earns the most points; the lowest roto total is chopped.`
                  : t('Fantasy points: the lowest score is chopped.')
            }
          >
            <select
              className={inputClass}
              value={rules.chopScoring ?? 'points'}
              disabled={view.endgameLocked}
              onChange={(e) => update({ chopScoring: e.target.value === 'roto' ? 'roto' : 'points' })}
              data-testid="guillotine-rules-chop-scoring"
            >
              <option value="points">{t('Fantasy points')}</option>
              <option value="roto">{t('Roto (categories)')}</option>
            </select>
          </Field>
        )}

        {wipeout ? null : <Field label="Change it later in the season" paid={scheduleLocked} help="For example: one team a week, then two a week from week 10.">
          {advanced.steps.map((s, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2" data-testid="guillotine-step">
              <label className="text-[11px] text-white/50">{t('From week')}
                <select className={inputClass} value={s.fromWeek} disabled={scheduleLocked} onChange={(e) => updateAdvanced({ ...advanced, steps: advanced.steps.map((x, j) => (j === i ? { ...x, fromWeek: Number(e.target.value) } : x)) })}>
                  {weeks.map((w) => <option key={w} value={w}>{w}</option>)}
                </select>
              </label>
              <label className="text-[11px] text-white/50">Teams a {week}
                <select className={inputClass} value={s.chops} disabled={scheduleLocked} onChange={(e) => updateAdvanced({ ...advanced, steps: advanced.steps.map((x, j) => (j === i ? { ...x, chops: Number(e.target.value) } : x)) })}>
                  {CHOPS.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
              <button type="button" className={ghostBtn} disabled={scheduleLocked} onClick={() => updateAdvanced({ ...advanced, steps: advanced.steps.filter((_, j) => j !== i) })}>Remove</button>
            </div>
          ))}
          <button
            type="button"
            className={ghostBtn}
            disabled={scheduleLocked}
            data-testid="guillotine-add-step"
            onClick={() => {
              const used = new Set(advanced.steps.map((s) => s.fromWeek))
              const w = weeks.find((x) => x > firstWeek && !used.has(x)) ?? weeks[weeks.length - 1]!
              updateAdvanced({ ...advanced, steps: [...advanced.steps, { fromWeek: w, chops: Math.min(MAX_CHOPS_PER_WEEK, rules.teamsPerChop + 1) }] })
            }}
          >
            {t('Add a change')}
          </button>
        </Field>}

        {/* "When N teams remain" (lib/guillotine/chopSchedule.ts `remaining`): the field size, not the calendar. */}
        {wipeout ? null : <Field
          label="When only a few teams are left"
          paid={scheduleLocked}
          help="For example: two a week until 8 teams are left, then one a week; or no more chops once 3 are left. Beats a change set by week; a special week still beats both."
        >
          {(advanced.remaining ?? []).map((r, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2" data-testid="guillotine-remaining">
              <label className="text-[11px] text-white/50">Once this many are left
                <select
                  className={inputClass}
                  value={r.teamsLeft}
                  disabled={scheduleLocked}
                  onChange={(e) => updateAdvanced({ ...advanced, remaining: (advanced.remaining ?? []).map((x, j) => (j === i ? { ...x, teamsLeft: Number(e.target.value) } : x)) })}
                  data-testid="guillotine-remaining-teams"
                >
                  {teamsLeftChoices.map((n) => <option key={n} value={n}>{n} teams</option>)}
                </select>
              </label>
              <label className="text-[11px] text-white/50">Teams a {week}
                <select
                  className={inputClass}
                  value={r.chops}
                  disabled={scheduleLocked}
                  onChange={(e) => updateAdvanced({ ...advanced, remaining: (advanced.remaining ?? []).map((x, j) => (j === i ? { ...x, chops: Number(e.target.value) } : x)) })}
                  data-testid="guillotine-remaining-chops"
                >
                  <option value={0}>{t('No chop')}</option>
                  {CHOPS.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
              <button type="button" className={ghostBtn} disabled={scheduleLocked} onClick={() => updateAdvanced({ ...advanced, remaining: (advanced.remaining ?? []).filter((_, j) => j !== i) })}>Remove</button>
            </div>
          ))}
          <button
            type="button"
            className={ghostBtn}
            disabled={scheduleLocked || teamsLeftChoices.every((n) => (advanced.remaining ?? []).some((r) => r.teamsLeft === n))}
            data-testid="guillotine-add-remaining"
            onClick={() => {
              const used = new Set((advanced.remaining ?? []).map((r) => r.teamsLeft))
              const n = teamsLeftChoices.find((x) => !used.has(x)) ?? teamsLeftChoices[0]!
              updateAdvanced({ ...advanced, remaining: [...(advanced.remaining ?? []), { teamsLeft: n, chops: 1 }] })
            }}
          >
            {t('Add a rule')}
          </button>
        </Field>}

        <Field
          label="Special weeks"
          paid={scheduleLocked}
          help={wipeout ? t('Weeks when nobody loses their players. The count keeps growing, so the next wipe is as big as it would have been.') : t('A week with no chop, or a double chop. A special week wins over everything above.')}
        >
          {/* Repeating weeks, set in one go (lib/guillotine/chopPatterns.ts): they are written as special weeks. */}
          {wipeout ? null : <div className="grid grid-cols-2 items-end gap-2 rounded-lg border border-white/10 p-3 sm:grid-cols-[1.4fr_1fr_1fr_1.2fr_auto]" data-testid="guillotine-pattern">
            <label className="text-[11px] text-white/50">{t('Repeat')}
              <select className={inputClass} value={pattern.kind} disabled={scheduleLocked} onChange={(e) => setPattern({ ...pattern, kind: e.target.value as ChopPatternKind })} data-testid="guillotine-pattern-kind">
                {CHOP_PATTERN_OPTIONS.map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
              </select>
            </label>
            <label className="text-[11px] text-white/50">{t('From week')}
              <select className={inputClass} value={patternFrom} disabled={scheduleLocked} onChange={(e) => setPattern({ ...pattern, from: Number(e.target.value) })} data-testid="guillotine-pattern-from">
                {weeks.map((w) => <option key={w} value={w}>{w}</option>)}
              </select>
            </label>
            <label className="text-[11px] text-white/50">{t('To week')}
              <select className={inputClass} value={patternTo} disabled={scheduleLocked} onChange={(e) => setPattern({ ...pattern, to: Number(e.target.value) })} data-testid="guillotine-pattern-to">
                {weeks.filter((w) => w >= patternFrom).map((w) => <option key={w} value={w}>{w}</option>)}
              </select>
            </label>
            <label className="text-[11px] text-white/50">{t('Chop')}
              <select className={inputClass} value={pattern.chops} disabled={scheduleLocked} onChange={(e) => setPattern({ ...pattern, chops: Number(e.target.value) })} data-testid="guillotine-pattern-chops">
                <option value={0}>{t('No chop')}</option>
                {CHOPS.map((n) => <option key={n} value={n}>{t(teams(n))}</option>)}
              </select>
            </label>
            <button type="button" className={ghostBtn} disabled={scheduleLocked || patternWeeks.length === 0} onClick={() => updateAdvanced(applyChopPattern(advanced, patternWeeks, pattern.chops))} data-testid="guillotine-pattern-apply">
              {t('Set these weeks')}
            </button>
            <p className="col-span-full text-[12px] text-white/50" data-testid="guillotine-pattern-weeks">
              {patternWeeks.length === 0 ? t('No week in that range matches.') : t(`${describeWeeks(patternWeeks)}: ${pattern.chops === 0 ? 'no chop' : `${teams(pattern.chops)} chopped`}.`)}
            </p>
          </div>}
          {/* Only "no wipe" does anything in Wipeout, so a saved double chop is not listed there. */}
          {overrides.filter((o) => !wipeout || o.chops === 0).map((o) => (
            <div key={o.week} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2" data-testid={`guillotine-special-${o.week}`}>
              <label className="text-[11px] text-white/50">Week
                <select className={inputClass} value={o.week} disabled={scheduleLocked} onChange={(e) => {
                  const next = { ...advanced.overrides }
                  delete next[o.week]
                  next[Number(e.target.value)] = o.chops
                  updateAdvanced({ ...advanced, overrides: next })
                }}>
                  {[...new Set([o.week, ...weeks.filter((w) => !(w in advanced.overrides))])].sort((a, b) => a - b).map((w) => <option key={w} value={w}>{w}</option>)}
                </select>
              </label>
              {wipeout ? <p className="pb-2 text-[13px] text-white/70">{t('Nobody is wiped')}</p> : <label className="text-[11px] text-white/50">{t('Chop')}
                <select className={inputClass} value={o.chops} disabled={scheduleLocked} onChange={(e) => updateAdvanced({ ...advanced, overrides: { ...advanced.overrides, [o.week]: Number(e.target.value) } })}>
                  <option value={0}>{t('No chop')}</option>
                  {CHOPS.map((n) => <option key={n} value={n}>{t(teams(n))}</option>)}
                </select>
              </label>}
              <button type="button" className={ghostBtn} disabled={scheduleLocked} onClick={() => {
                const next = { ...advanced.overrides }
                delete next[o.week]
                updateAdvanced({ ...advanced, overrides: next })
              }}>Remove</button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={ghostBtn} disabled={scheduleLocked || !weeks.some((w) => !(w in advanced.overrides))} data-testid="guillotine-add-special"
              onClick={() => {
                const w = weeks.find((x) => !(x in advanced.overrides))
                if (w != null) updateAdvanced({ ...advanced, overrides: { ...advanced.overrides, [w]: 0 } })
              }}>
              {t('Add one week')}
            </button>
            {overrides.length > 1 ? (
              <button type="button" className={ghostBtn} disabled={scheduleLocked} onClick={() => updateAdvanced({ ...advanced, overrides: {} })} data-testid="guillotine-clear-special">
                Clear special weeks
              </button>
            ) : null}
          </div>
        </Field>

        {!wipeout && (byeSuggestion || byeDoubles.length > 0) ? (
          <Field label="NFL bye weeks" paid={scheduleLocked}>
            <div className="space-y-2 rounded-lg border border-white/10 p-3" data-testid="guillotine-bye-suggestion">
              {byeDoubles.length > 0 ? (
                <p className="text-[12px] text-white/60">Double chops are set in bye week{byeDoubles.length > 1 ? 's' : ''} {byeDoubles.join(', ')}.</p>
              ) : (
                <>
                  <p className="text-[12px] text-white/70">Suggestion: {byeSuggestion!.text}</p>
                  <button
                    type="button"
                    className={ghostBtn}
                    disabled={scheduleLocked || byeSuggestion!.weeks.length === 0}
                    onClick={() => updateAdvanced(applyDoubleChopWeeks(advanced, byeSuggestion!.weeks))}
                    data-testid="guillotine-bye-suggestion-apply"
                  >
                    Add these double chops
                  </button>
                </>
              )}
            </div>
          </Field>
        ) : null}

        {college && !wipeout ? (
          <Field label="Chaos week" paid={scheduleLocked} help="Rivalry week, a bowl or tournament week: pick one week to pause the chop or chop two teams. It is saved as a special week above.">
            <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2" data-testid="guillotine-chaos-week">
              <label className="text-[11px] text-white/50">Week
                <select className={inputClass} value={chaosWeek} disabled={scheduleLocked} onChange={(e) => setChaos({ ...chaos, week: Number(e.target.value) })} data-testid="guillotine-chaos-week-week">
                  {weeks.map((w) => <option key={w} value={w}>{w}</option>)}
                </select>
              </label>
              <label className="text-[11px] text-white/50">That week
                <select className={inputClass} value={chaos.mode} disabled={scheduleLocked} onChange={(e) => setChaos({ ...chaos, mode: e.target.value === 'double' ? 'double' : 'pause' })} data-testid="guillotine-chaos-week-mode">
                  <option value="pause">{t('Pause: no chop')}</option>
                  <option value="double">{t('Double chop')}</option>
                </select>
              </label>
              <button type="button" className={ghostBtn} disabled={scheduleLocked} onClick={() => updateAdvanced(applyChaosWeek(advanced, chaosWeek, chaos.mode))} data-testid="guillotine-chaos-week-apply">
                Set chaos week
              </button>
            </div>
          </Field>
        ) : null}

        {/* A league left on a schedule by a lapsed plan can always go back to the standard one. */}
        {scheduleLocked && !wipeout && JSON.stringify(advanced) !== JSON.stringify(standardSchedule) ? (
          <button type="button" className={ghostBtn} onClick={() => updateAdvanced(standardSchedule)} data-testid="guillotine-schedule-reset">
            Back to the standard schedule
          </button>
        ) : null}

        {preview ? (
          <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3" data-testid="guillotine-season-preview" data-fits={preview.fit.fits ? 'true' : 'false'}>
            <h4 className="text-[12px] font-semibold uppercase tracking-wide text-white/50">{t('Your season, week by week')}</h4>
            {/* Wrapped, not scrolled: the whole season is read at a glance, and a phone gets more rows rather than a hidden end. */}
            <ol className="flex flex-wrap gap-1.5">
              {preview.weeks.map((w) => (
                <li
                  key={w.week}
                  data-testid={`guillotine-preview-week-${w.week}`}
                  data-kind={w.kind}
                  className={`flex w-[62px] flex-none flex-col items-center gap-0.5 rounded-lg border px-1 py-1.5 text-center ${
                    w.kind === 'chop' ? (w.chops > 1 ? 'border-rose-400/60 bg-rose-500/15' : 'border-white/15 bg-white/[0.04]') : w.kind === 'final' ? 'border-amber-400/50 bg-amber-500/10' : 'border-dashed border-white/15'
                  }`}
                >
                  <span className="text-[11px] uppercase tracking-wide text-white/45">Wk {w.week}</span>
                  <span className={`text-[13px] font-semibold ${w.kind === 'chop' ? (w.chops > 1 ? 'text-rose-200' : 'text-white') : 'text-white/55'}`}>
                    {w.kind === 'chop' ? `−${w.chops}` : w.kind === 'final' ? 'Final' : w.kind === 'waiting' ? '·' : 'None'}
                  </span>
                  <span className="text-[11px] text-white/50">{t(`${w.aliveAfter} left`)}</span>
                  {w.returned ? <span className="text-[11px] font-semibold text-emerald-300">+{w.returned} back</span> : null}
                </li>
              ))}
            </ol>
            {preview.fit.fits ? (
              <p className="text-[12px] text-white/60" data-testid="guillotine-preview-result">
                {t(`${calendar!.threshold === 1 ? 'The last team standing' : `The final ${calendar!.threshold}`} is decided in week ${preview.fit.finishWeek}.`)}
              </p>
            ) : (
              <p role="alert" className="text-[12px] text-red-300" data-testid="guillotine-preview-result">
                {calendarFitMessage(calendar!, preview.fit)}
              </p>
            )}
          </div>
        ) : null}
        {wipeout && calendar ? <WipeoutPreview calendar={calendar} /> : null}
      </Group>

      {/* ---------- 2. After a chop ---------- */}
      <Group
        id="after"
        title={wipeout ? t('After a wipe') : t('After a chop')}
        sub={wipeout ? "What happens to the players a team loses. The team stays in and keeps its FAAB." : "What happens to the chopped team's players and money."}
      >
        <Field label={wipeout ? t('When wiped players can be picked up') : t('When chopped players can be picked up')} help={releaseHelp}>
          <select className={inputClass} value={rules.rosterReleaseTiming} onChange={(e) => update({ rosterReleaseTiming: e.target.value as GuillotineRules['rosterReleaseTiming'] })} data-testid="guillotine-rules-release">
            {RELEASE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
          </select>
        </Field>

        {/* lib/guillotine/guillotineTrades.ts: off by default; a chopped team never trades. */}
        <Field
          label="Trades"
          help={
            !rules.tradesAllowed
              ? wipeout ? t('No trades. Teams build through waivers and the wiped rosters.') : t('No trades. Teams build through waivers and the chopped rosters.')
              : rules.tradesCloseAtTeamsLeft != null
                ? `Teams still alive can trade until only ${rules.tradesCloseAtTeamsLeft} are left.`
                : t('Teams still alive can trade. A chopped team never can.')
          }
        >
          <div className="grid items-end gap-2 sm:grid-cols-2">
            <select
              className={inputClass}
              value={rules.tradesAllowed ? 'on' : 'off'}
              onChange={(e) => update({ tradesAllowed: e.target.value === 'on' })}
              data-testid="guillotine-rules-trades"
            >
              <option value="off">{t('Off')}</option>
              <option value="on">On</option>
            </select>
            {rules.tradesAllowed && !wipeout ? (
              <label className="text-[11px] text-white/50">Trades close once
                <select
                  className={inputClass}
                  value={rules.tradesCloseAtTeamsLeft ?? ''}
                  onChange={(e) => update({ tradesCloseAtTeamsLeft: e.target.value === '' ? null : Number(e.target.value) })}
                  data-testid="guillotine-rules-trades-close"
                >
                  <option value="">{t('Never')}</option>
                  {[...new Set([...teamsLeftChoices, ...(rules.tradesCloseAtTeamsLeft != null ? [rules.tradesCloseAtTeamsLeft] : [])])].sort((a, b) => b - a).map((n) => (
                    <option key={n} value={n}>{t(`${n} teams are left`)}</option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
        </Field>

        {/*
          lib/guillotine/redemption.ts + reentryDraftRun.ts: Redemption with a re-entry draft. Off by default; free.
          The best chopped team(s) come back after the chop before the chosen week and draft free agents.
        */}
        {wipeout ? null : <Toggle
          label="Redemption: re-entry draft"
          help={
            view.redemptionLocked
              ? `Fixed for this season: the re-entry draft has run. ${describeRedemption(redemption)}`
              : redemption.enabled
                ? `${describeRedemption(redemption)} They pick in the re-entry draft room; when the pick clock runs out, the best player for the roster is picked for them.`
                : t('Off. A chopped team stays chopped. On: chopped teams get a second chance through a re-entry draft of free agents.')
          }
          helpTestId="guillotine-rules-redemption-help"
          checked={redemption.enabled}
          disabled={view.redemptionLocked === true || (!redemption.enabled && redemptionWeeks.length === 0)}
          onChange={(on) =>
            update({
              redemption: on
                ? {
                    ...redemption,
                    enabled: true,
                    week: redemptionWeeks.includes(redemption.week ?? -1) ? redemption.week : (redemptionWeeks[Math.floor(redemptionWeeks.length / 2)] ?? null),
                  }
                : { ...DEFAULT_REDEMPTION },
            })
          }
          testId="guillotine-rules-redemption"
        />}
        {redemption.enabled && !wipeout ? (
          <div className="grid items-end gap-2 sm:grid-cols-2 lg:grid-cols-4" data-testid="guillotine-rules-redemption-options">
            <label className="text-[11px] text-white/50">Comeback in
              <select
                className={inputClass}
                value={redemption.week ?? ''}
                disabled={view.redemptionLocked === true}
                onChange={(e) => update({ redemption: { ...redemption, week: Number(e.target.value) } })}
                data-testid="guillotine-rules-redemption-week"
              >
                {[...new Set([...redemptionWeeks, ...(redemption.week != null ? [redemption.week] : [])])].sort((a, b) => a - b).map((w) => (
                  // Only weeks that can run are offered. The saved week stays visible when it is fixed or too early.
                  <option key={w} value={w} disabled={!redemptionWeeks.includes(w)}>{t(`Week ${w}`)}</option>
                ))}
              </select>
            </label>
            <label className="text-[11px] text-white/50">Teams coming back
              <select
                className={inputClass}
                value={redemption.returningTeams}
                disabled={view.redemptionLocked === true}
                onChange={(e) => update({ redemption: { ...redemption, returningTeams: Number(e.target.value) } })}
                data-testid="guillotine-rules-redemption-returning"
              >
                {REDEMPTION_RETURNING_CHOICES.map((n) => (
                  <option key={n} value={n}>{n === 1 ? '1 team' : `${n} teams`}</option>
                ))}
              </select>
            </label>
            <label className="text-[11px] text-white/50">Best total over
              <select
                className={inputClass}
                value={redemption.lookbackWeeks}
                disabled={view.redemptionLocked === true}
                onChange={(e) => update({ redemption: { ...redemption, lookbackWeeks: Number(e.target.value) } })}
                data-testid="guillotine-rules-redemption-lookback"
              >
                {REDEMPTION_LOOKBACK_CHOICES.map((n) => (
                  <option key={n} value={n}>{n === 1 ? t('Its last week') : `Its last ${n} weeks`}</option>
                ))}
              </select>
            </label>
            <label className="text-[11px] text-white/50">Pick clock
              <select
                className={inputClass}
                value={redemption.pickSeconds}
                disabled={view.redemptionLocked === true}
                onChange={(e) => update({ redemption: { ...redemption, pickSeconds: Number(e.target.value) } })}
                data-testid="guillotine-rules-redemption-clock"
              >
                {REENTRY_PICK_SECONDS_CHOICES.map((sec) => (
                  <option key={sec} value={sec}>{sec < 120 ? '1 minute' : `${sec / 60} minutes`}</option>
                ))}
              </select>
            </label>
          </div>
        ) : null}
        {redemptionWeekTooEarly && !wipeout ? (
          <p role="alert" className="text-[12px] text-red-300" data-testid="guillotine-rules-redemption-too-early">
            {redemptionWeeks.length > 0
              ? `Week ${redemption.week} comes before the first chop, so nobody could come back. Pick week ${redemptionWeeks[0]} or later.`
              : t('No week comes after the first chop, so nobody could come back. Turn Redemption off, or move the first chop week earlier.')}
          </p>
        ) : null}

        {/*
          lib/guillotine/chopAuction.ts: the chop-night auction. Off by default; free; fixed once a chop has happened.
          The chopped team's players are auctioned live for FAAB right after each chop instead of going to blind claims.
        */}
        <Toggle
          label="Chop-night auction"
          help={
            view.endgameLocked
              ? `Fixed for this season: the first chop has happened. ${describeChopAuction(chopAuction)}`
              : chopAuction.enabled
                ? `${describeChopAuction(chopAuction)} Until a player's turn ends nobody can claim him on waivers; a player nobody bids on goes to waivers. A full roster names a player to drop with its bid. FAAB leagues only.`
                : describeChopAuction(chopAuction)
          }
          helpTestId="guillotine-rules-chop-auction-help"
          checked={chopAuction.enabled}
          disabled={view.endgameLocked}
          onChange={(on) => update({ chopAuction: on ? { ...chopAuction, enabled: true } : { ...DEFAULT_CHOP_AUCTION } })}
          testId="guillotine-rules-chop-auction"
        />
        {chopAuction.enabled ? (
          <div className="grid items-end gap-2 sm:grid-cols-2" data-testid="guillotine-rules-chop-auction-options">
            <label className="text-[11px] text-white/50">Time per player
              <select
                className={inputClass}
                value={chopAuction.minutesPerPlayer}
                disabled={view.endgameLocked}
                onChange={(e) => update({ chopAuction: { ...chopAuction, minutesPerPlayer: Number(e.target.value) } })}
                data-testid="guillotine-rules-chop-auction-minutes"
              >
                {CHOP_AUCTION_MINUTES_CHOICES.map((m) => (
                  <option key={m} value={m}>{m === 1 ? '1 minute' : `${m} minutes`}</option>
                ))}
              </select>
            </label>
            <label className="text-[11px] text-white/50">Starts
              <select
                className={inputClass}
                value={chopAuction.startDelayMinutes}
                disabled={view.endgameLocked}
                onChange={(e) => update({ chopAuction: { ...chopAuction, startDelayMinutes: Number(e.target.value) } })}
                data-testid="guillotine-rules-chop-auction-delay"
              >
                {CHOP_AUCTION_DELAY_CHOICES.map((m) => (
                  <option key={m} value={m}>{m === 0 ? t('Right after the chop') : `${m} minutes after the chop`}</option>
                ))}
              </select>
            </label>
          </div>
        ) : null}

        {/* lib/guillotine/freeAgencyFromWeek.ts: only matters while chops go to waivers. */}
        {rules.rosterReleaseTiming !== 'immediate' ? (
          <Field
            label="Skip waivers late in the season"
            help={rules.freeAgencyFromWeek != null ? wipeout ? `From week ${rules.freeAgencyFromWeek}, wiped players are free agents as soon as the wipe is final.` : `From week ${rules.freeAgencyFromWeek}, chopped players are free agents as soon as the chop is final.` : wipeout ? t('Wiped players always go to the waiver run.') : t('Every chop goes to the waiver run.')}
          >
            <select
              className={inputClass}
              value={rules.freeAgencyFromWeek ?? ''}
              onChange={(e) => update({ freeAgencyFromWeek: e.target.value === '' ? null : Number(e.target.value) })}
              data-testid="guillotine-rules-free-agency-from"
            >
              <option value="">{t('Never')}</option>
              {[...new Set([...weeks, ...(rules.freeAgencyFromWeek != null ? [rules.freeAgencyFromWeek] : [])])].sort((a, b) => a - b).map((w) => (
                <option key={w} value={w}>{t(`From week ${w}`)}</option>
              ))}
            </select>
          </Field>
        ) : null}

        {wipeout ? null : <>
        <Field label="A chopped team's unspent FAAB" help={faabHelp} paid={paidLocked('faabOnChop')}>
          <div className="grid items-end gap-2 sm:grid-cols-[2fr_1fr]">
            <select className={inputClass} value={rules.faabOnChop} onChange={(e) => update({ faabOnChop: e.target.value as FaabOnChop })} data-testid="guillotine-rules-faab-on-chop">
              {FAAB_ON_CHOP_OPTIONS.map((o) => {
                // Without AF Commissioner only "keep" is selectable — and the current value, so the page still shows it.
                const locked = paidLocked('faabOnChop') && o.value !== 'keep' && o.value !== rules.faabOnChop
                return (
                  <option key={o.value} value={o.value} disabled={locked}>
                    {t(o.label)}{paidLocked('faabOnChop') && o.value !== 'keep' ? ' · AF Commissioner' : ''}
                  </option>
                )
              })}
            </select>
            {/* How much of it moves; the rest leaves with the team. Only asked when a rule moves it at all. */}
            {movesChoppedFaab(rules.faabOnChop) ? (
              <label className="text-[11px] text-white/50">How much of it
                <select className={inputClass} value={faabPercent} disabled={paidLocked('faabOnChopPercent')} onChange={(e) => update({ faabOnChopPercent: Number(e.target.value) })} data-testid="guillotine-rules-faab-percent">
                  {faabPercentChoices.map((p) => <option key={p} value={p}>{p === 100 ? t('All of it') : `${p}%`}</option>)}
                </select>
              </label>
            ) : null}
          </div>
        </Field>

        <Field label="Survivors' FAAB after a chop" paid={scheduleLocked} help="What every surviving team's FAAB becomes once a team is chopped, so the released players are worth bidding on. Cannot be on together with passing the chopped team's FAAB to survivors.">
          <div className="grid grid-cols-[1fr_1fr] items-end gap-2">
            <select className={inputClass} value={advanced.faab.mode} disabled={scheduleLocked} data-testid="guillotine-faab-mode"
              onChange={(e) => {
                const mode = e.target.value as FaabAfterChop['mode']
                updateAdvanced({ ...advanced, faab: { mode, amount: mode === 'unchanged' ? 0 : Math.max(mode === 'add' ? 1 : 0, advanced.faab.amount || 100) } })
              }}>
              <option value="unchanged">{t('Stays the same')}</option>
              <option value="add">{t('Topped up by')}</option>
              <option value="set">{t('Resets to')}</option>
            </select>
            {advanced.faab.mode !== 'unchanged' && (
              <input type="number" inputMode="numeric" aria-label={t('Amount in dollars')} min={advanced.faab.mode === 'add' ? 1 : 0} max={MAX_FAAB_AMOUNT} className={inputClass} value={advanced.faab.amount} disabled={scheduleLocked} data-testid="guillotine-faab-amount"
                onChange={(e) => updateAdvanced({ ...advanced, faab: { ...advanced.faab, amount: Math.round(Number(e.target.value)) } })} />
            )}
          </div>
        </Field>

        {/* The week's top scorer among the survivors (lib/guillotine/faabBonus.ts). */}
        <Field label="Bonus FAAB for the week's top scorer" paid={scheduleLocked} help="After each chop, the surviving team with the week's highest score gets this much more FAAB. A tie splits it. Only matters if your league uses FAAB bidding.">
          <select
            className={inputClass}
            value={advanced.topScorerBonus ?? 0}
            disabled={scheduleLocked}
            onChange={(e) => {
              const n = Number(e.target.value)
              const { topScorerBonus: _old, ...rest } = advanced
              updateAdvanced(n > 0 ? { ...rest, topScorerBonus: n } : rest)
            }}
            data-testid="guillotine-faab-bonus"
          >
            {[...new Set([0, 5, 10, 20, 25, 50, 100, advanced.topScorerBonus ?? 0])].sort((a, b) => a - b).map((n) => (
              <option key={n} value={n}>{n === 0 ? t('No bonus') : `$${n}`}</option>
            ))}
          </select>
        </Field>
        </>}
      </Group>

      {/* ---------- Roster changes during the season ---------- */}
      {roster && (
        <Group id="roster" title="Roster changes during the season" sub="Add or take away spots on a set week, or once only a few teams are left. AllFantasy changes every team's roster for you.">
          <Field label="Scheduled changes" paid={scheduleLocked} help="A new starting spot stays empty until its manager fills it. A spot that is taken away becomes a bench spot, and the player in it moves to the bench between weeks.">
            <p className="text-[12px] text-white/60" data-testid="guillotine-roster-now">{t('Right now every team has')} {describeLayout(roster.layout, roster.spots)}.</p>
            {rosterDone.map((c) => (
              <p key={c.id} className="rounded-lg border border-white/10 px-3 py-2 text-[12px] text-white/50" data-testid={`guillotine-roster-done-${c.id}`}>
                {describeRosterChangeWhen(c)}: {describeRosterChange(c, roster.spots)}. {rosterSkipped.has(c.id) ? `Not made: ${rosterSkipped.get(c.id)}` : 'Done.'}
              </p>
            ))}
            {rosterChanges.map((c) => (
              <div key={c.id} className="grid grid-cols-2 items-end gap-2 rounded-lg border border-white/10 p-3 sm:grid-cols-[0.9fr_1.8fr_1.6fr_0.6fr_auto]" data-testid="guillotine-roster-change">
                <label className="order-1 text-[11px] text-white/50 sm:order-none">When
                  {/* A week, or "once N teams are left" (the bench that grows as the league shrinks). */}
                  <select
                    className={inputClass}
                    value={c.teamsLeft != null ? `t${c.teamsLeft}` : String(c.week)}
                    disabled={scheduleLocked}
                    onChange={(e) => {
                      const v = e.target.value
                      if (v.startsWith('t')) editRoster(c.id, { teamsLeft: Number(v.slice(1)), week: Math.min(c.week, rosterWeeks[0] ?? c.week) })
                      else {
                        const { teamsLeft: _gone, ...rest } = c
                        updateRoster(rosterChanges.map((x) => (x.id === c.id ? { ...rest, week: Number(v) } : x)))
                      }
                    }}
                    data-testid="guillotine-roster-week"
                  >
                    <optgroup label={t('In week')}>
                      {[...new Set([...rosterWeeks, c.week])].sort((a, b) => a - b).map((w) => <option key={w} value={w}>{t(`Week ${w}`)}</option>)}
                    </optgroup>
                    {wipeout && c.teamsLeft == null ? null : (
                      <optgroup label={t('When only this many are left')}>
                        {teamsLeftChoices.map((n) => <option key={`t${n}`} value={`t${n}`}>{t(`${n} teams left`)}</option>)}
                      </optgroup>
                    )}
                  </select>
                </label>
                <label className="order-3 col-span-2 text-[11px] text-white/50 sm:order-none sm:col-span-1">What happens
                  <select className={inputClass} value={c.kind} disabled={scheduleLocked} onChange={(e) => editRoster(c.id, { kind: e.target.value as RosterChangeKind })} data-testid="guillotine-roster-kind">
                    {ROSTER_CHANGE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
                  </select>
                </label>
                {rosterChangeNeedsSlot(c.kind) ? (
                  <label className="order-4 col-span-2 text-[11px] text-white/50 sm:order-none sm:col-span-1">Starting spot
                    <select className={inputClass} value={c.slot ?? ''} disabled={scheduleLocked} onChange={(e) => editRoster(c.id, { slot: e.target.value })} data-testid="guillotine-roster-slot">
                      {roster.spots.starters.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                    </select>
                  </label>
                ) : (
                  <span className="hidden sm:block" aria-hidden />
                )}
                <label className="order-2 text-[11px] text-white/50 sm:order-none">How many
                  <select className={inputClass} value={c.count} disabled={scheduleLocked} onChange={(e) => editRoster(c.id, { count: Number(e.target.value) })} data-testid="guillotine-roster-count">
                    {Array.from({ length: MAX_SPOTS_PER_CHANGE }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
                {/* Removing is never locked: a lapsed plan must still be able to cancel a change. */}
                <button type="button" className={`${ghostBtn} order-5 col-span-2 sm:order-none sm:col-span-1`} onClick={() => updateRoster(rosterChanges.filter((x) => x.id !== c.id))} data-testid="guillotine-roster-remove">
                  Remove
                </button>
              </div>
            ))}
            {rosterWeeks.length === 0 ? (
              <p className="text-[12px] text-white/50" data-testid="guillotine-roster-closed">{t('The season is in its last week, so there is no later week to schedule a change for.')}</p>
            ) : (
              <button type="button" className={ghostBtn} disabled={scheduleLocked || rosterChanges.length >= MAX_ROSTER_CHANGES} onClick={addRoster} data-testid="guillotine-roster-add">
                {t('Add a roster change')}
              </button>
            )}
            {rosterBlocked && !rosterBlocked.ok ? (
              <p role="alert" className="text-[12px] text-red-300" data-testid="guillotine-roster-result">
                Week {rosterBlocked.change.week}: {rosterBlocked.reason}
              </p>
            ) : rosterByWeek.length > 0 ? (
              <ul className="space-y-0.5 text-[12px] text-white/60" data-testid="guillotine-roster-result">
                {rosterByWeek.map((w) => <li key={w.when}>{w.when}: {w.text}.</li>)}
              </ul>
            ) : null}
          </Field>
        </Group>
      )}

      {/* ---------- 3. Ties and fairness ---------- */}
      <Group id="fairness" title="Ties and fairness" sub="How a tie at the bottom is settled, and what protects a team.">
        <Field label="Tiebreakers, in order" paid={paidLocked('tiebreakerOrder')} help="When the lowest scores tie, the first rule that separates them decides.">
          <ol className="space-y-1.5">
            {rules.tiebreakerOrder.map((step, i) => (
              <li key={step} className="flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-[13px] text-white/85">
                <span className="w-5 shrink-0 text-white/40">{i + 1}.</span>
                <span className="min-w-0 flex-1">{t(tiebreakLabel(step, rules.periodWeeks))}</span>
                <button type="button" aria-label={t('Move up')} className="rounded p-1 text-white/60 hover:bg-white/10 disabled:opacity-30" disabled={paidLocked('tiebreakerOrder') || i === 0} onClick={() => moveTiebreak(i, -1)}>
                  <ArrowUp className="h-4 w-4" aria-hidden />
                </button>
                <button type="button" aria-label={t('Move down')} className="rounded p-1 text-white/60 hover:bg-white/10 disabled:opacity-30" disabled={paidLocked('tiebreakerOrder') || i === rules.tiebreakerOrder.length - 1} onClick={() => moveTiebreak(i, 1)}>
                  <ArrowDown className="h-4 w-4" aria-hidden />
                </button>
              </li>
            ))}
          </ol>
        </Field>

        <Field label="Wait for stat corrections" paid={paidLocked('statCorrectionHours')} help={`${t("Hours after a week's last game before the chop is final. Longer is fairer; shorter is faster.")}${view.byeDayAvailable === true && rules.byeDay ? ` ${t(`With the bye day on, the chop never waits more than ${BYE_DAY_MAX_CORRECTION_HOURS} hours, so it lands on the bye day.`)}` : ''}`}>
          <input type="number" inputMode="numeric" min={RULE_LIMITS.statCorrectionHours.min} max={RULE_LIMITS.statCorrectionHours.max} className={inputClass} value={rules.statCorrectionHours} disabled={paidLocked('statCorrectionHours')}
            onChange={(e) => update({ statCorrectionHours: Math.round(Number(e.target.value) || 0) })} data-testid="guillotine-rules-stat-hours" />
        </Field>

        {wipeout ? null : <Toggle
          label="Top-scorer immunity"
          help="A reward for the week's best team: it cannot be chopped the next week, so a big week buys a safe one. Skipped in a week it would leave too few teams to chop."
          paid={scheduleLocked}
          checked={advanced.immunity === 'top_scorer'}
          disabled={scheduleLocked}
          onChange={(on) => updateAdvanced({ ...advanced, immunity: on ? 'top_scorer' : 'off' })}
          testId="guillotine-immunity"
        />}
      </Group>

      {/* ---------- 4. How the season ends ---------- */}
      {wipeout ? null : <Group id="ending" title="How the season ends" sub="Last team standing, or stop the chops early and play a final.">
        {/* Discoverability only (owner's list, 2026-12-02): the Final N already exists; nothing here changes it. */}
        {rules.endgame === 'last_team_standing' && !view.endgameLocked ? (
          <p className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-100" data-testid="guillotine-endgame-promo">
            {t('Want a bigger finish? With a')} <strong>Final 3</strong> {t('or')} <strong>Final 4</strong>{t(', chops stop when that many teams are left and the best total over the next three weeks wins. Pick it under Endgame.')}
          </p>
        ) : null}
        <Field label="Endgame" help={view.endgameLocked ? t('Fixed for this season: the first chop has happened.') : endgameHelp}>
          <select className={inputClass} value={rules.endgame} disabled={view.endgameLocked} onChange={(e) => update({ endgame: e.target.value as GuillotineRules['endgame'] })} data-testid="guillotine-rules-endgame">
            {ENDGAME_OPTIONS.map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
          </select>
        </Field>
      </Group>}

      {/* ---------- 5. Lineups and the page ---------- */}
      <Group id="page" title="Lineups and the Chop page">
        <Toggle
          label="Best ball lineups"
          help={
            view.bestBallLocked
              ? `Fixed for this season: the draft has started. ${rules.bestBall ? t('Every team plays its best possible lineup each week.') : t('Managers set their own lineups.')}`
              : "Nobody sets a lineup: each week every team is scored on its best possible lineup from its players' points. Can only be changed before the draft."
          }
          helpTestId="guillotine-rules-best-ball-help"
          checked={rules.bestBall === true}
          disabled={view.bestBallLocked === true}
          onChange={(on) => update({ bestBall: on })}
          testId="guillotine-rules-best-ball"
        />
        <Toggle
          label="Chimmy writes the weekly recap"
          help={
            view.aiRecapAvailable
              ? t('After every chop, Chimmy posts a story-style recap to league chat. Off = the standard recap.')
              : t('Included when the league owner has AF Pro or AF Commissioner. Without one, the standard recap posts after every chop.')
          }
          checked={rules.aiRecapAuto && view.aiRecapAvailable}
          disabled={!view.aiRecapAvailable}
          onChange={(on) => update({ aiRecapAuto: on })}
          testId="guillotine-rules-ai-recap"
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Danger zone margin (points)" paid={paidLocked('dangerMarginPoints')} help="Teams within this many points of the chop line are shown in danger.">
            <input type="number" inputMode="numeric" min={RULE_LIMITS.dangerMarginPoints.min} max={RULE_LIMITS.dangerMarginPoints.max} className={inputClass} value={rules.dangerMarginPoints} disabled={paidLocked('dangerMarginPoints')}
              onChange={(e) => update({ dangerMarginPoints: Math.round(Number(e.target.value) || 0) })} data-testid="guillotine-rules-danger-margin" />
          </Field>
          {/* A display choice, free for every commissioner (lib/guillotine/chopListOrder.ts): it changes no score or chop. */}
          <Field label="Chop page list" help={CHOP_LIST_ORDER_OPTIONS.find((o) => o.value === listOrder)?.help}>
            <select className={inputClass} value={listOrder} onChange={(e) => update({ chopListOrder: e.target.value as ChopListOrder })} data-testid="guillotine-rules-list-order">
              {CHOP_LIST_ORDER_OPTIONS.map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
            </select>
          </Field>
        </div>
      </Group>

      {error && <p role="alert" className="text-[12px] text-red-300" data-testid="guillotine-rules-error">{t(error)}</p>}
      {ok && <p role="status" className="text-[12px] text-emerald-300" data-testid="guillotine-rules-saved">{t('✓ Saved. These rules apply from the next chop.')}</p>}
      <SettingsSubPageFooter>
        <button type="button" className="lsh-primary" disabled={!dirty || saving || !firstWeekValid || Boolean(rosterBlocked)} onClick={() => void submit()} data-testid="lsh-save">
          {saving ? 'Saving…' : t('Save Guilly rules')}
        </button>
      </SettingsSubPageFooter>
    </div>
  )
}

/** The changes a commissioner can still edit: stored, and not yet run. */
function waitingRosterChanges(roster: RosterScheduleView | null | undefined): RosterChange[] {
  if (!roster || !roster.supported) return []
  const ran = new Set(roster.done)
  return roster.changes.filter((c) => !ran.has(c.id))
}

/** Flex when the sport has one, else its first starting spot. */
function defaultStarterSpot(roster: RosterScheduleView | null): string | null {
  const starters = roster?.spots.starters ?? []
  return (starters.find((s) => s.key === 'FLEX') ?? starters[0])?.key ?? null
}

function Group({ id, title, sub, children }: { id: string; title: string; sub?: string; children: ReactNode }) {
  const t = useGuillyT()
  return (
    <section className="space-y-4 rounded-2xl border border-white/10 p-4" data-testid={`guillotine-group-${id}`} aria-labelledby={`guillotine-group-${id}-title`}>
      <header>
        <h2 id={`guillotine-group-${id}-title`} className="text-[15px] font-semibold text-white">{t(title)}</h2>
        {sub ? <p className="text-[12px] text-white/50">{t(sub)}</p> : null}
      </header>
      {children}
    </section>
  )
}

function Field({ label, help, paid, children }: { label: string; help?: string; paid?: boolean; children: ReactNode }) {
  const t = useGuillyT()
  return (
    <div className="space-y-1.5">
      <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-white">
        {t(label)}
        {paid ? <Lock className="h-3.5 w-3.5 text-violet-300" aria-label="AF Commissioner" /> : null}
      </h3>
      {children}
      {help ? <p className="text-[12px] text-white/50">{t(help)}</p> : null}
    </div>
  )
}

function Toggle({ label, help, helpTestId, paid, checked, disabled, onChange, testId }: {
  label: string
  help: string
  helpTestId?: string
  paid?: boolean
  checked: boolean
  disabled?: boolean
  onChange: (on: boolean) => void
  testId: string
}) {
  const t = useGuillyT()
  return (
    <label className="flex items-center justify-between gap-3 rounded-xl border border-white/10 p-3">
      <span>
        <span className="flex items-center gap-1.5 text-[13px] font-semibold text-white">
          {t(label)}
          {paid ? <Lock className="h-3.5 w-3.5 text-violet-300" aria-label="AF Commissioner" /> : null}
        </span>
        <span className="block text-[12px] text-white/50" data-testid={helpTestId}>{t(help)}</span>
      </span>
      <input type="checkbox" className="h-5 w-5" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
    </label>
  )
}

const PERIOD_WORD: Record<number, string> = { 2: 'two', 3: 'three', 4: 'four' }

/** "Each period is three weeks: … chopped at the end of the last week (weeks 3, 6, 9…)." */
export function periodHelp(periodWeeks: number, firstWeek: number): string {
  const n = Math.max(2, periodWeeks)
  const chopWeeks = [0, 1, 2].map((i) => firstWeek + n - 1 + i * n).join(', ')
  return `Each period is ${PERIOD_WORD[n] ?? n} weeks: every week's score is added and the lowest total is chopped at the end of the last week (weeks ${chopWeeks}…).`
}
