/**
 * A completed 3, 4 or 5 team Sleeper trade is graded team by team (2026-12-03), so its email can print each
 * team's letter. Before this `oneGradeForCompletedTrade` withheld every deal with more than two sides.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

const gradeDealMock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/decision-os/trade/leagueTradeGrader', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decision-os/trade/leagueTradeGrader')>()),
  gradeDeal: gradeDealMock,
}))

import { multiTeamGradeForCompletedTrade } from '@/lib/decision-os/trade/completedTradeGrade'
import type { LeagueTradeGrader } from '@/lib/decision-os/trade/leagueTradeGrader'
import type { GradedTrade, TradeSideGrade } from '@/lib/trade-intel/sleeperTradeGradeService'
import { multiTeamNoticeLine } from '@/lib/league-trade-engine/tradeService'

const player = (name: string) => ({ playerId: name, name, position: 'WR', pointsBySeason: {}, creditedBySeason: {}, departed: null, gamesMissedBySeason: {} })

function ring(n: number): GradedTrade {
  const sides: TradeSideGrade[] = Array.from({ length: n }, (_, i) => ({
    rosterId: i + 1, ownerId: `u${i + 1}`, managerName: `m${i + 1}`, teamName: null, avatar: null,
    playersIn: [player(`P${i + 1}`)], playersOut: [player(`P${((i + 1) % n) + 1}`)], picksIn: [], picksOut: [],
    madePlayoffs: null, seasonNets: [], cumulativeNet: 0, initialGrade: 'C', currentGrade: 'C', trend: 'steady',
  }))
  return { id: 'L:1', season: '2026', week: 3, createdIso: '2026-09-20T00:00:00.000Z', multiTeam: n > 2, tie: false, sides, hasPendingPicks: false }
}

const GRADER = {} as LeagueTradeGrader

describe('multiTeamGradeForCompletedTrade', () => {
  it('grades every team of a 3-team trade on what it sent against what it got', async () => {
    gradeDealMock.mockReset()
    gradeDealMock.mockImplementation(async (_g: unknown, args: { get: { assets: Array<{ name?: string }> } }) => ({
      graded: true, letter: args.get.assets[0]?.name === 'P1' ? 'B' : 'C', percentDiff: args.get.assets[0]?.name === 'P1' ? 15 : 0,
    }))
    const out = await multiTeamGradeForCompletedTrade('row', ring(3), 2026, { graderFor: async () => GRADER })
    expect(out?.teams.map((t) => t.rosterId)).toEqual(['1', '2', '3'])
    expect(gradeDealMock).toHaveBeenCalledTimes(3)
    // Team 1 sends P2 and gets P1, on league value.
    const [, firstArgs] = gradeDealMock.mock.calls.find(([, a]) => a.get.assets[0].name === 'P1')!
    expect(firstArgs.give.assets.map((a: { name: string }) => a.name)).toEqual(['P2'])
    expect(firstArgs.viewerSide).toBe(false)
    expect(out?.fairness.kind).toBe('uneven')
  })

  it('5 teams are graded; a two-team trade is not its job', async () => {
    gradeDealMock.mockReset()
    gradeDealMock.mockResolvedValue({ graded: true, letter: 'C', percentDiff: 0 })
    expect((await multiTeamGradeForCompletedTrade('row', ring(5), 2026, { graderFor: async () => GRADER }))?.teams).toHaveLength(5)
    expect(await multiTeamGradeForCompletedTrade('row', ring(2), 2026, { graderFor: async () => GRADER })).toBeNull()
  })

  it('6 teams: every team refused in plain words, no letters', async () => {
    gradeDealMock.mockReset()
    const out = await multiTeamGradeForCompletedTrade('row', ring(6), 2026, { graderFor: async () => GRADER })
    expect(gradeDealMock).not.toHaveBeenCalled()
    expect(out?.teams.every((t) => !t.grade.graded)).toBe(true)
  })
})

describe('multiTeamNoticeLine (native offer notices)', () => {
  it('says the team count and the fairness read for 3+ teams, nothing for two', () => {
    expect(multiTeamNoticeLine({ teamCount: 3, fairnessLabel: 'Favors 1 team' })).toBe('A 3-team trade. Favors 1 team.')
    expect(multiTeamNoticeLine({ teamCount: 5, fairnessLabel: null })).toBe('A 5-team trade.')
    expect(multiTeamNoticeLine({ teamCount: 2, fairnessLabel: 'x' })).toBeNull()
    expect(multiTeamNoticeLine(null)).toBeNull()
  })
})
