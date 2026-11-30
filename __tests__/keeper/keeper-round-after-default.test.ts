/**
 * Owner, 2026-11-30: the default same-round keeper rule is "the second takes the round after", free on every plan.
 *
 * Why: the native keeper rehearsal (`keeper-season-rehearsal.integration.test.ts`) measured that under the old default
 * (`player_chooses`) and the default cost (one round earlier, floored at 1) a team could never keep its 1st- AND
 * 2nd-round picks — both cost a 1st, and the save kept nobody.
 */
import { describe, expect, it, vi } from 'vitest'

const gate = vi.hoisted(() => ({ allowed: false }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/subscription/FeatureGateService', () => ({
  FeatureGateService: class { async evaluateUserFeatureAccess() { return { allowed: gate.allowed } } },
}))

import { DEFAULT_KEEPER_CONFLICT_RULE, placeTeamKeepers, resolveKeeperRules, keeperCostRound } from '@/lib/keeper/keeperRules'
import { keeperRuleSettingsRefusal } from '@/lib/keeper/keeperRuleGate'
import { mapKeeperCreationFromWizard } from '@/lib/keeper/mapKeeperCreationFromWizard'

describe('the default same-round rule', () => {
  it('🛑 a team keeps its 1st- AND 2nd-round picks under the default rules: a 1st and a 2nd', () => {
    const rules = resolveKeeperRules({})
    expect(rules.sameRoundRule).toBe('lose_round_after')
    const costOf = (lastRound: number) => keeperCostRound(rules, { lastRound, yearsKept: 0, totalRounds: 15 })
    const both = [{ playerId: 'r1', costRound: (costOf(1) as { costRound: number }).costRound }, { playerId: 'r2', costRound: (costOf(2) as { costRound: number }).costRound }]
    expect(both.map((k) => k.costRound)).toEqual([1, 1])
    const placed = placeTeamKeepers(rules, both, { totalRounds: 15 })
    expect(placed.refused).toEqual([])
    expect(placed.placed.map((p) => p.round).sort()).toEqual([1, 2])
  })

  it('CONTROL: a league that saved "player chooses" keeps it — the clash is refused as before', () => {
    const rules = resolveKeeperRules({ keeperConflictRule: 'player_chooses' })
    const placed = placeTeamKeepers(rules, [{ playerId: 'r1', costRound: 1 }, { playerId: 'r2', costRound: 1 }], { totalRounds: 15 })
    expect(placed.refused.length).toBeGreaterThan(0)
  })

  it('a new keeper league is created with it', () => {
    expect(DEFAULT_KEEPER_CONFLICT_RULE).toBe('lose_round_after')
    const mapped = mapKeeperCreationFromWizard({ draftType: 'snake', settings: {} })
    expect(mapped.league.keeperConflictRule).toBe('lose_round_after')
  })
})

describe('the plan gate', () => {
  const save = (rule: string, current: string | null = 'player_chooses') => keeperRuleSettingsRefusal('u1', { keeperConflictRule: rule }, { keeperConflictRule: current })

  it('choosing the round-after rule is free; the round-before rule still needs AF Commissioner', async () => {
    gate.allowed = false
    expect(await save('lose_round_after')).toBeNull()
    expect(await save('lose_round_before')).toMatchObject({ status: 403, message: expect.stringMatching(/round before requires AF Commissioner/) })
    gate.allowed = true
    expect(await save('lose_round_before')).toBeNull()
  })
})
