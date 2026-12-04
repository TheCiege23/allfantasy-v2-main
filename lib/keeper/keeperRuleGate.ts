/**
 * Settings-save checks for keeper rules (lib/keeper/keeperRules.ts).
 *
 * Free: the three keeper cost options (same round / one round earlier / one round later), the
 * waiver-pickup round, the round floor, BOTH same-round rules that move a keeper (owner, 2026-12-02:
 * which way a tie moves is part of the cost option, so it cannot sit behind a plan), and placing
 * locked keepers on the draft board (every keeper league gets that, ./keeperAutoBoard).
 * AF Commissioner (`commissioner_automation`): the "AF picks best value" missed-deadline rule
 * (`auto_best_value`, ./missedDeadline, docs/AF_COMMISSIONER_SETTINGS_SPEC.md §4.3).
 */

import { FeatureGateService } from '@/lib/subscription/FeatureGateService'
import { MISSED_DEADLINE_RULES } from './missedDeadline'
import { KEEPER_AUTO_BOARD_SETTING } from './keeperAutoBoardSetting'

const ROUND_KEYS = ['keeper_waiver_cost_round', 'keeper_min_cost_round'] as const
const ALL_RULES = ['lose_round_before', 'lose_round_after', 'player_chooses', 'reject_both']

export async function keeperRuleSettingsRefusal(
  userId: string,
  body: Record<string, unknown>,
  current: { keeperConflictRule: string | null; keeperMissedDeadlineRule?: string | null; keeperAutoBoard?: boolean },
): Promise<{ status: number; message: string } | null> {
  if (body.keeperRoundPenalty != null) {
    const n = Number(body.keeperRoundPenalty)
    if (!Number.isInteger(n) || n < -5 || n > 5) return { status: 400, message: 'keeperRoundPenalty must be -5 to 5' }
  }

  const merge = body.settingsMerge && typeof body.settingsMerge === 'object' && !Array.isArray(body.settingsMerge)
    ? (body.settingsMerge as Record<string, unknown>)
    : null
  for (const key of ROUND_KEYS) {
    if (!merge || !(key in merge) || merge[key] == null) continue
    const n = Number(merge[key])
    if (!Number.isInteger(n) || n < 1 || n > 40) return { status: 400, message: `${key} must be a round from 1 to 40` }
  }

  // Kept so an old client that still sends the switch gets a clear answer; placement no longer depends on it.
  if (merge && KEEPER_AUTO_BOARD_SETTING in merge && merge[KEEPER_AUTO_BOARD_SETTING] != null && typeof merge[KEEPER_AUTO_BOARD_SETTING] !== 'boolean') {
    return { status: 400, message: `${KEEPER_AUTO_BOARD_SETTING} must be true or false` }
  }

  if (body.keeperMissedDeadlineRule !== undefined && body.keeperMissedDeadlineRule !== current.keeperMissedDeadlineRule) {
    const missed = String(body.keeperMissedDeadlineRule)
    if (!(MISSED_DEADLINE_RULES as readonly string[]).includes(missed)) return { status: 400, message: 'Unknown missed-deadline keeper rule' }
    if (missed === 'auto_best_value') {
      const access = await new FeatureGateService().evaluateUserFeatureAccess(userId, 'commissioner_automation').catch(() => null)
      if (!access?.allowed) return { status: 403, message: 'Having AF pick keepers for teams that miss the deadline requires AF Commissioner.' }
    }
  }

  if (body.keeperConflictRule === undefined || body.keeperConflictRule === current.keeperConflictRule) return null
  const rule = String(body.keeperConflictRule)
  if (!ALL_RULES.includes(rule)) return { status: 400, message: 'Unknown keeper same-round rule' }
  return null
}
