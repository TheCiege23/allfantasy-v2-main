/**
 * Commissioner presets for the Guilly rules page (owner's list, 2026-12-02): one click fills settings that
 * already exist. A preset is NOT a rule — it is a list of edits to fields the page already has
 * (./guillotineRules.ts and the chop schedule, ./chopSchedule.ts), shown before they are applied and saved by
 * the page's one Save like any other edit. So the server's checks (plan, season lock, calendar fit) are the
 * same ones a hand edit meets.
 *
 *   Classic          one chop a week, last team standing
 *   Small league     a chopped team's FAAB split among the survivors + a Final 3
 *   Fast & furious   double chops on the suggested weeks (./doubleChopSuggestions.ts; NFL: the bye-heavy middle)
 *   Bench tiebreak   bench points first in the tiebreak order
 *
 * ⚠ THE PAID SPLIT IS RESPECTED, NOT BYPASSED. Each edit is classified with the same rules the save enforces:
 * a rule field through `paidFieldsChanged` (GUILLOTINE_PAID_RULE_FIELDS, with "back to the default" free), and
 * the chop schedule as a block (AF Commissioner unless the result is the standard schedule — the check in
 * ./guillotineAdvancedSettings.ts). A locked edit is listed with its reason and NOT applied, so a free
 * commissioner gets the free half of a preset and sees the rest behind the upsell. Fields fixed for the season
 * (the endgame and the period length, once a chop has happened) are listed as fixed and not applied either.
 *
 * Pure.
 */
import { ENDGAME_OPTIONS, paidFieldsChanged, tiebreakLabel, type GuillotineRules } from './guillotineRules'
import { isDefault, type GuillotineAdvanced } from './chopSchedule'
import { FAAB_ON_CHOP_OPTIONS } from './faabOnChop'
import { isStandardChopSchedule, standardChopSchedule, type CalendarFitInput } from './calendarFit'
import { applyDoubleChopWeeks, suggestDoubleChopWeeks } from './doubleChopSuggestions'

export type RulesPresetId = 'classic' | 'small_league' | 'fast_furious' | 'bench_tiebreak'

export const RULES_PRESETS: ReadonlyArray<{ id: RulesPresetId; label: string; blurb: string }> = [
  { id: 'classic', label: 'Classic', blurb: 'One chop a week, last team standing.' },
  { id: 'small_league', label: 'Small league', blurb: "Chopped FAAB split among survivors, and a Final 3." },
  { id: 'fast_furious', label: 'Fast & furious', blurb: 'Double chops on the suggested weeks.' },
  { id: 'bench_tiebreak', label: 'Bench tiebreak', blurb: 'Bench points settle a tie at the bottom first.' },
]

export type PresetEditStatus = 'apply' | 'paid' | 'fixed'

export type PresetEdit = {
  /** What it changes, in words ("Endgame: Final three"). */
  label: string
  status: PresetEditStatus
}

export type PresetContext = {
  /** The viewer has AF Commissioner (the same check the save makes). */
  canEditPaid: boolean
  /** The rules and schedule as SAVED: the paid check compares against these, as the server does. */
  savedRules: GuillotineRules
  savedAdvanced: GuillotineAdvanced
  /** The first chop has happened: the endgame and the period length are fixed. */
  seasonLocked: boolean
  sport?: string | null
  /** The season as it would run, for the suggested double-chop weeks. Null: no team count, no suggestion. */
  calendar?: CalendarFitInput | null
}

export type PresetResult = {
  rules: GuillotineRules
  advanced: GuillotineAdvanced
  /** Every edit the preset makes, applied or not. Empty: the page already matches the preset. */
  edits: PresetEdit[]
}

type RuleEdit = { kind: 'rules'; patch: Partial<GuillotineRules>; label: string; seasonField?: boolean }
/** `standardFor`: the season the result is the standard schedule of, if it is one; that needs no plan. */
type ScheduleEdit = { kind: 'advanced'; next: (a: GuillotineAdvanced) => GuillotineAdvanced; label: string; standardFor?: Omit<CalendarFitInput, 'advanced'> | null }
type Edit = RuleEdit | ScheduleEdit

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const endgameLabel = (v: GuillotineRules['endgame']) => ENDGAME_OPTIONS.find((o) => o.value === v)?.label ?? v

function presetEdits(id: RulesPresetId, rules: GuillotineRules, advanced: GuillotineAdvanced, ctx: PresetContext): Edit[] {
  switch (id) {
    case 'classic': {
      // A large league cannot finish on one chop a week: its standard schedule opens with double chops, and clearing
      // them left a season with no champion on screen (2026-12-16). The endgame and period are its own once fixed.
      const season = ctx.calendar
        ? { ...ctx.calendar, baseChops: 1, ...(ctx.seasonLocked ? {} : { periodWeeks: 1, threshold: 1, finalPeriods: 0 }) }
        : null
      const opening = (season ? standardChopSchedule(season) : null)?.steps ?? []
      return [
        { kind: 'rules', patch: { teamsPerChop: 1 }, label: 'Teams chopped: 1 a week' },
        { kind: 'rules', patch: { periodWeeks: 1 }, label: 'Elimination period: one week', seasonField: true },
        { kind: 'rules', patch: { endgame: 'last_team_standing' }, label: `Endgame: ${endgameLabel('last_team_standing')}`, seasonField: true },
        {
          kind: 'advanced',
          label: opening.length > 0 ? 'Schedule: the standard one for a league this size' : 'Schedule: no later changes, special weeks or few-teams-left rules',
          standardFor: season,
          next: (a) => {
            const { remaining: _r, ...rest } = a
            return { ...rest, steps: opening, overrides: {} }
          },
        },
      ]
    }
    case 'small_league': {
      const edits: Edit[] = [
        {
          kind: 'rules',
          patch: { faabOnChop: 'split' },
          label: `A chopped team's FAAB: ${FAAB_ON_CHOP_OPTIONS.find((o) => o.value === 'split')!.label.toLowerCase()}`,
        },
        { kind: 'rules', patch: { endgame: 'final_three' }, label: `Endgame: ${endgameLabel('final_three')}`, seasonField: true },
      ]
      // The survivors' FAAB rule cannot be on together with passing the chopped team's FAAB on (the save refuses it).
      if (advanced.faab.mode !== 'unchanged') {
        edits.push({ kind: 'advanced', label: "Survivors' FAAB after a chop: stays the same", next: (a) => ({ ...a, faab: { mode: 'unchanged', amount: 0 } }) })
      }
      return edits
    }
    case 'fast_furious': {
      if (!ctx.calendar) return []
      const suggestion = suggestDoubleChopWeeks(ctx.sport, { ...ctx.calendar, advanced, baseChops: rules.teamsPerChop })
      if (suggestion.weeks.length === 0) return []
      return [
        {
          kind: 'advanced',
          label: `Double chops in week${suggestion.weeks.length > 1 ? 's' : ''} ${suggestion.weeks.join(', ')}`,
          next: (a) => applyDoubleChopWeeks(a, suggestion.weeks),
        },
      ]
    }
    case 'bench_tiebreak': {
      const order = ['bench_points' as const, ...rules.tiebreakerOrder.filter((s) => s !== 'bench_points')]
      return [{ kind: 'rules', patch: { tiebreakerOrder: order }, label: `Tiebreak first: ${tiebreakLabel('bench_points', rules.periodWeeks).toLowerCase()}` }]
    }
  }
}

/**
 * The preset applied to what is on screen. Edits that change nothing are dropped; locked ones (plan or season)
 * are listed and left out of the returned rules and schedule.
 */
export function applyRulesPreset(id: RulesPresetId, rules: GuillotineRules, advanced: GuillotineAdvanced, ctx: PresetContext): PresetResult {
  let nextRules = rules
  let nextAdvanced = advanced
  const edits: PresetEdit[] = []
  for (const edit of presetEdits(id, rules, advanced, ctx)) {
    if (edit.kind === 'rules') {
      const field = Object.keys(edit.patch)[0] as keyof GuillotineRules
      if (same(rules[field], edit.patch[field])) continue
      let status: PresetEditStatus = 'apply'
      if (edit.seasonField && ctx.seasonLocked) status = 'fixed'
      else if (!ctx.canEditPaid && paidFieldsChanged(edit.patch, ctx.savedRules).length > 0) status = 'paid'
      edits.push({ label: edit.label, status })
      if (status === 'apply') nextRules = { ...nextRules, ...edit.patch }
    } else {
      const candidate = edit.next(nextAdvanced)
      if (same(candidate, nextAdvanced)) continue
      // The schedule is AF Commissioner as a block; going back to the standard schedule is free.
      const standard = isDefault(candidate) || (edit.standardFor != null && isStandardChopSchedule({ ...edit.standardFor, advanced: candidate }))
      const status: PresetEditStatus = !ctx.canEditPaid && !standard && !same(candidate, ctx.savedAdvanced) ? 'paid' : 'apply'
      edits.push({ label: edit.label, status })
      if (status === 'apply') nextAdvanced = candidate
    }
  }
  return { rules: nextRules, advanced: nextAdvanced, edits }
}
