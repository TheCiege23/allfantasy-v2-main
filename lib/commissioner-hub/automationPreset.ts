/**
 * Automation presets — "the commissioner chooses once" (phase 10, 2026-10-29). One choice switches on
 * a sensible set of automations instead of visiting ten cards:
 *
 *   recommended  every automation that keeps a league fair and running without changing a rule nobody
 *                picked: fill empty spots, draft as me, lineup minimums for eliminated teams, IR
 *                auto-move, the anti-tanking monitor, and (dynasty) the rookie draft opening itself,
 *                starting itself 7 days later, and its order kept up to date
 *   run_it       recommended, plus handing a team with no activity for 14 days to Chimmy autopilot
 *                (to AllFantasy lineups without AF Commissioner)
 *   hands_on     nothing runs on its own: empty spots are not filled and no team is handed over
 *
 * Left out of every preset on purpose: taxi rule enforcement (it applies stored rules nobody chose, see
 * lib/taxi/taxiMoveRules.ts) and the hold-flagged-trades mode (already on for serious flags by default).
 *
 * Pure: `planAutomationPreset` says what would change, so the commissioner sees it before saving. An
 * automation that needs AF Commissioner is listed as skipped when the league owner does not have it.
 */
import { fillEmptyStartersOn } from '@/lib/lineup-automation/fillEmptyStarters'
import { readEliminatedLineupRule } from '@/lib/eliminated-lineups/eliminatedLineups'
import { readIrAutoMoveEnabled } from '@/lib/ir-activation/irAutoMove'
import { readRookieDraftCalendarSettings } from '@/lib/dynasty-core/rookieDraftCalendar'
import { readAutoHandover } from '@/lib/inactive-manager/autoHandover'
import { PRESET_LABELS, PRESET_LABELS_ES, presetStepLabel, type PresetStep } from './automationPresetLabels'

const AUTOMATION_PRESETS = ['recommended', 'run_it', 'hands_on'] as const
export type AutomationPreset = (typeof AUTOMATION_PRESETS)[number]

export function isAutomationPreset(v: unknown): v is AutomationPreset {
  return typeof v === 'string' && (AUTOMATION_PRESETS as readonly string[]).includes(v)
}

export type PresetFacts = {
  settings: unknown
  dynasty: boolean
  commissionerPlan: boolean
  /** The league owner's plan lets Chimmy run teams (AF Pro or AF Supreme). */
  autopilotPlan: boolean
  rookieDraftAutoOpen: boolean
  liveRookieOrderOn: boolean
  tankingMonitorOn: boolean
}

export type PresetPlan = {
  preset: AutomationPreset
  /** What saving will change, in order. Steps already in place are not listed. */
  changes: Array<{ step: PresetStep; label: string; labelEs: string }>
  /** Steps the preset includes that need AF Commissioner, which the league owner does not have. */
  needsPlan: string[]
  needsPlanEs: string[]
}

const PAID: ReadonlySet<PresetStep['key']> = new Set(['draft_as_me', 'eliminated_lineups', 'ir_auto_move', 'tanking_monitor', 'live_rookie_order'])

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

export function planAutomationPreset(preset: AutomationPreset, f: PresetFacts): PresetPlan {
  const wanted: PresetStep[] = []
  if (preset === 'hands_on') {
    wanted.push({ key: 'fill_empty_starters', on: false }, { key: 'auto_handover', rule: null })
  } else {
    wanted.push(
      { key: 'fill_empty_starters', on: true },
      { key: 'draft_as_me', on: true },
      { key: 'eliminated_lineups', on: true },
      { key: 'ir_auto_move', on: true },
      { key: 'tanking_monitor', on: true },
    )
    if (f.dynasty) {
      wanted.push({ key: 'rookie_draft_opens', on: true }, { key: 'rookie_draft_starts', days: 7 }, { key: 'live_rookie_order', on: true })
    }
    if (preset === 'run_it') wanted.push({ key: 'auto_handover', rule: { days: 14, to: f.autopilotPlan ? 'autopilot' : 'lineups' } })
  }

  const handover = readAutoHandover(f.settings)
  const current = (step: PresetStep): boolean => {
    switch (step.key) {
      case 'fill_empty_starters':
        return fillEmptyStartersOn(f.settings) === step.on
      case 'draft_as_me':
        // On by default; it only counts as on with the plan.
        return (asRecord(f.settings).draft_as_me !== false) === step.on && (!step.on || f.commissionerPlan)
      case 'eliminated_lineups':
        return Boolean(readEliminatedLineupRule(f.settings)) === step.on
      case 'ir_auto_move':
        return readIrAutoMoveEnabled(f.settings) === step.on
      case 'tanking_monitor':
        return f.tankingMonitorOn === step.on
      case 'rookie_draft_opens':
        return f.rookieDraftAutoOpen === step.on
      case 'rookie_draft_starts':
        return readRookieDraftCalendarSettings(f.settings).autoStartDays === step.days
      case 'live_rookie_order':
        return f.liveRookieOrderOn === step.on
      case 'auto_handover':
        return step.rule === null ? handover === null : handover?.days === step.rule.days && handover.to === step.rule.to
    }
  }

  const plan: PresetPlan = { preset, changes: [], needsPlan: [], needsPlanEs: [] }
  for (const step of wanted) {
    const turningOn = !('on' in step) || step.on
    if (PAID.has(step.key) && turningOn && !f.commissionerPlan) {
      plan.needsPlan.push(PRESET_LABELS[step.key])
      plan.needsPlanEs.push(PRESET_LABELS_ES[step.key])
      continue
    }
    if (current(step)) continue
    plan.changes.push({ step, label: presetStepLabel(step, 'en'), labelEs: presetStepLabel(step, 'es') })
  }
  return plan
}
