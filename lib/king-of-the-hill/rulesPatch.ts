/**
 * A commissioner's change to the King of the Hill rules, checked before anything is saved.
 *
 * Pure, so the settings route and its editor refuse the same things. A field that is absent keeps its
 * current value; a field that is present must be a value the wizard itself would offer. Nothing is clamped:
 * a bonus of 80 is refused, not saved as 50, so what the commissioner typed is what the league plays or the
 * save fails where he can see it.
 */
import {
  KOTH_CROWN_BONUS_MAX,
  KOTH_CROWN_BONUS_MIN,
  KOTH_DROP_COUNT_MAX,
  KOTH_DROP_COUNT_MIN,
  isKothCrownBonus,
  isKothCrownMode,
  isKothDropCount,
  KOTH_RULES_KEY,
  readKingOfTheHillRules,
  type KingOfTheHillRules,
} from './rules'
import { KOTH_BEST_BALL_IMPORTED_MESSAGE, KOTH_BEST_BALL_LOCKED_MESSAGE, kothBestBallSettings, type KothBestBallSwitch } from './bestBall'

/** The rules a commissioner may change after creation. The base (Redraft or Keeper) is fixed when the league is made. */
export const KOTH_EDITABLE_FIELDS = ['crownMode', 'crownBonus', 'dropCount', 'playoffDrops', 'playoffBonus', 'bestBall'] as const
export type KothEditableField = (typeof KOTH_EDITABLE_FIELDS)[number]
export type KothEditableRules = Pick<KingOfTheHillRules, KothEditableField>

export type KothRulesPatchPlan =
  | { ok: true; rules: KingOfTheHillRules; edits: KothEditableRules; changed: KothEditableField[] }
  | { ok: false; field: KothEditableField | 'baseFormat'; error: string }

/** `bestBallSwitch` is `kothBestBallSwitch(league)`: best ball lineups change only before the draft. */
export function planKothRulesPatch(current: KingOfTheHillRules, body: unknown, bestBallSwitch: KothBestBallSwitch = 'locked'): KothRulesPatchPlan {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {}
  const has = (field: string) => input[field] !== undefined && input[field] !== null

  if (has('baseFormat') && input.baseFormat !== current.baseFormat) {
    return { ok: false, field: 'baseFormat', error: 'Redraft or Keeper is chosen when the league is created and cannot be changed here.' }
  }
  if (has('crownMode') && !isKothCrownMode(input.crownMode)) {
    return { ok: false, field: 'crownMode', error: 'Choose how the King keeps the crown: win the weekly matchup, or outscore the whole league.' }
  }
  if (has('crownBonus') && !isKothCrownBonus(input.crownBonus)) {
    return { ok: false, field: 'crownBonus', error: `The King’s bonus is a number from ${KOTH_CROWN_BONUS_MIN} to ${KOTH_CROWN_BONUS_MAX}, with up to two decimals.` }
  }
  if (has('dropCount') && !isKothDropCount(input.dropCount)) {
    return { ok: false, field: 'dropCount', error: `A dethroned King loses ${KOTH_DROP_COUNT_MIN} to ${KOTH_DROP_COUNT_MAX} players.` }
  }
  for (const field of ['playoffDrops', 'playoffBonus'] as const) {
    if (has(field) && typeof input[field] !== 'boolean') {
      return { ok: false, field, error: 'The playoff switches are either on or off.' }
    }
  }
  if (has('bestBall') && typeof input.bestBall !== 'boolean') {
    return { ok: false, field: 'bestBall', error: 'Best ball lineups are either on or off.' }
  }
  if (has('bestBall') && input.bestBall !== current.bestBall && bestBallSwitch !== 'open') {
    return { ok: false, field: 'bestBall', error: bestBallSwitch === 'locked' ? KOTH_BEST_BALL_LOCKED_MESSAGE : KOTH_BEST_BALL_IMPORTED_MESSAGE }
  }

  const edits: KothEditableRules = {
    crownMode: has('crownMode') ? (input.crownMode as KingOfTheHillRules['crownMode']) : current.crownMode,
    crownBonus: has('crownBonus') ? (input.crownBonus as number) : current.crownBonus,
    dropCount: has('dropCount') ? (input.dropCount as number) : current.dropCount,
    playoffDrops: has('playoffDrops') ? (input.playoffDrops as boolean) : current.playoffDrops,
    playoffBonus: has('playoffBonus') ? (input.playoffBonus as boolean) : current.playoffBonus,
    bestBall: has('bestBall') ? (input.bestBall as boolean) : current.bestBall,
  }
  const changed = KOTH_EDITABLE_FIELDS.filter((field) => edits[field] !== current[field])
  return { ok: true, rules: { ...current, ...edits }, edits, changed }
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

/**
 * The league's settings with a commissioner's edits written in. Edits live in `conceptRules.extensions`;
 * what the league was created with stays in `conceptSetup`, so the reader (rules.ts) can always tell the two
 * apart and the base never moves. Every other setting, and every other format's extension, is kept as it was.
 * Switching best ball lineups writes the lineup flag with the rule (./bestBall.ts), so the two never disagree.
 */
export function withKothRulesEdits(settings: unknown, edits: KothEditableRules): Record<string, unknown> {
  const current = record(settings)
  const conceptRules = record(current.conceptRules)
  const extensions = record(conceptRules.extensions)
  const switchesBestBall = edits.bestBall !== readKingOfTheHillRules(settings).bestBall
  return {
    ...current,
    ...(switchesBestBall ? kothBestBallSettings(edits.bestBall) : {}),
    conceptRules: {
      ...conceptRules,
      extensions: { ...extensions, [KOTH_RULES_KEY]: { ...record(extensions[KOTH_RULES_KEY]), ...edits } },
    },
  }
}
