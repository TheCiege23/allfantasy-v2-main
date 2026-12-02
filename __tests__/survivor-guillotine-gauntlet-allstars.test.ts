/**
 * The All-Stars Gauntlet (owner's league rules, 2026-12-02): checked rule by rule against the engine.
 *
 *   Captains   the previous week's top two scorers take picks 1 and 2.
 *   Draft      alternating schoolyard picks, NOT snake; two tribes of six.
 *   Weeks      each Gauntlet week eliminates the lowest scorer on EACH tribe: 6 → 5 → 4 → 3, six move on.
 *   Idol       a retired player carries it (./gauntletIdolService.ts); expires after the Gauntlet.
 *   Swaps      a second swap in the same week cannot involve either team from the first.
 *   Reward     the top scorer on each tribe wins $20 FAAB (the new `tribe_top_scorer_faab` challenge).
 */
import { describe, expect, it } from 'vitest'
import { allStarsSGConfig, buildSGSchedule, defaultSGConfig } from '@/lib/survivor-guillotine/config'
import { gauntletPickCaptain } from '@/lib/survivor-guillotine/competition'
import { resolveSGChallenge, sgSwapError, validateSGExtensions } from '@/lib/survivor-guillotine/seasonRules'
import type { SGTeam } from '@/lib/survivor-guillotine/types'

const team = (id: string, tribeId: string, points: number): SGTeam => ({ id, tribeId, points, previousPoints: null })

describe('the All-Stars Gauntlet', () => {
  const config = allStarsSGConfig()
  const periods = buildSGSchedule(config).periods

  it('weeks 11–13 are the Gauntlet: twelve teams in, two out each week, six move on to the merge', () => {
    const gauntlet = periods.filter((p) => p.mode === 'gauntlet')
    expect(gauntlet.map((p) => p.period)).toEqual([11, 12, 13])
    expect(gauntlet.map((p) => [p.teamsEntering, p.chops])).toEqual([[12, 2], [10, 2], [8, 2]])
    expect(periods.find((p) => p.period === 14)).toMatchObject({ mode: 'merged', teamsEntering: 6 })
    expect(config.gauntletElimination).toBe('per_tribe')
  })

  it('captains are the previous week’s top two, and the draft alternates (schoolyard, not snake)', () => {
    expect(config.gauntletCaptains).toBe('previous_period_top_two')
    expect(config.gauntletDraft).toBe('alternating')
    expect(Array.from({ length: 10 }, (_, i) => gauntletPickCaptain(i, 'alternating'))).toEqual([0, 1, 0, 1, 0, 1, 0, 1, 0, 1])
    expect(gauntletPickCaptain(2, 'snake')).toBe(1) // [control] snake would turn round
  })

  it('the idol is a retired player and the post-chop waiver window is 24 hours', () => {
    expect(config.gauntletIdolMode).toBe('retired_player')
    expect(config.waiverDelayHours).toBe(24)
  })

  it('a second swap in the same week cannot involve either team from the first', () => {
    const members = [{ rosterId: 'a', tribeId: 'smokes' }, { rosterId: 'b', tribeId: 'floop' }, { rosterId: 'c', tribeId: 'smokes' }, { rosterId: 'd', tribeId: 'floop' }]
    expect(sgSwapError(members, 'a', 'b', [])).toBeNull()
    expect(sgSwapError(members, 'a', 'd', ['a', 'b'])).toMatch(/second tribe swap/)
    expect(sgSwapError(members, 'c', 'd', ['a', 'b'])).toBeNull()
  })

  it('🛑 week 12 pays the top scorer on each tribe $20 FAAB', () => {
    const reward = config.rewardChallenges!.find((r) => r.period === 12)
    expect(reward).toEqual({ period: 12, kind: 'tribe_top_scorer_faab', amount: 20 })
    expect(buildSGSchedule(config).errors).toEqual([])
  })
})

describe('the tribe top-scorer FAAB reward', () => {
  const challenge = { period: 12, kind: 'tribe_top_scorer_faab' as const, amount: 20 }

  it('🛑 pays the best score on EACH tribe, not just the league’s best', () => {
    const teams = [team('kruptos', 'smokes', 150), team('er', 'smokes', 120), team('floop', 'floop', 130), team('kwigs', 'floop', 90)]
    expect(resolveSGChallenge(challenge, teams, [])).toEqual({ kind: 'tribe_top_scorer_faab', rosterIds: ['kruptos', 'floop'], amount: 20 })
  })

  it('a tie on a tribe pays everyone tied, with no commissioner call', () => {
    const teams = [team('a', 'smokes', 120), team('b', 'smokes', 120), team('c', 'floop', 99)]
    expect(resolveSGChallenge(challenge, teams, []).rosterIds).toEqual(['a', 'b', 'c'])
  })

  it('runs in the Gauntlet and tribal weeks, and is refused after the merge', () => {
    const base = allStarsSGConfig()
    expect(buildSGSchedule({ ...base, rewardChallenges: [{ ...challenge, period: 11 }] }).errors).toEqual([])
    expect(buildSGSchedule({ ...base, rewardChallenges: [{ ...challenge, period: 15 }] }).errors).toContain('A tribe top-scorer reward requires a tribal or Gauntlet period.')
    expect(validateSGExtensions({ ...defaultSGConfig(), rewardChallenges: [{ ...challenge, kind: 'nope' as never }] })).toContain('Invalid or duplicate reward challenge period.')
  })
})

describe('paying the tribe top-scorer reward', () => {
  it('🛑 credits each winner’s FAAB on both roster records, and a correction takes it back first', async () => {
    const { vi } = await import('vitest')
    vi.doMock('server-only', () => ({}))
    const { settleSGChallenge } = await import('@/lib/survivor-guillotine/challengeService')
    const credits: Array<[string, string, number]> = []
    const tx = {
      roster: {
        findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => ({ redraftRosterId: `rr-${where.id}` })),
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: { faabRemaining: { increment: number } } }) => { credits.push(['roster', where.id, data.faabRemaining.increment]) }),
        updateMany: vi.fn(async ({ where, data }: { where: { id: string }; data: { faabRemaining: { decrement: number } } }) => { credits.push(['roster', where.id, -data.faabRemaining.decrement]); return { count: 1 } }),
      },
      redraftRoster: {
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: { faabBalance: { increment: number } } }) => { credits.push(['redraft', where.id, data.faabBalance.increment]) }),
        updateMany: vi.fn(async ({ where, data }: { where: { id: string }; data: { faabBalance: { decrement: number } } }) => { credits.push(['redraft', where.id, -data.faabBalance.decrement]); return { count: 1 } }),
      },
    }
    const config = allStarsSGConfig()
    const teams = [team('kruptos', 'smokes', 150), team('er', 'smokes', 120), team('floop', 'floop', 130)]
    const receipt = await settleSGChallenge(tx as never, 'L1', config, 12, teams, [])
    expect(receipt).toEqual({ kind: 'tribe_top_scorer_faab', rosterIds: ['kruptos', 'floop'], amount: 20 })
    expect(credits).toEqual([['roster', 'kruptos', 20], ['redraft', 'rr-kruptos', 20], ['roster', 'floop', 20], ['redraft', 'rr-floop', 20]])

    // A stat correction makes ER the Smokes top scorer: Kruptos's $20 comes back before ER is paid.
    credits.length = 0
    const corrected = [team('kruptos', 'smokes', 110), team('er', 'smokes', 120), team('floop', 'floop', 130)]
    await settleSGChallenge(tx as never, 'L1', config, 12, corrected, [], receipt)
    expect(credits.slice(0, 4)).toEqual([['roster', 'kruptos', -20], ['redraft', 'rr-kruptos', -20], ['roster', 'floop', -20], ['redraft', 'rr-floop', -20]])
    expect(credits.slice(4)).toEqual([['roster', 'er', 20], ['redraft', 'rr-er', 20], ['roster', 'floop', 20], ['redraft', 'rr-floop', 20]])
  })
})
