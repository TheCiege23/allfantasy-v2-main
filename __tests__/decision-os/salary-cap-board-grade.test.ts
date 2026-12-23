/**
 * Salary cap trades outside the NFL (trade engine audit step 3, 2026-12-22). Every one was refused as "this season only";
 * both NBA cap leagues in production are imports with no salaries on file. They are now graded over five seasons like any
 * league whose rosters carry over, with the contracts counted when they are on file.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { NO_SALARIES_NOTE, type Contract } from '@/lib/decision-os/trade/leagueCosts'
import { createSportPointsGrader } from '@/lib/decision-os/trade/sportPointsGrader'
import type { BoardPlayer, SportPointsContext } from '@/lib/decision-os/trade/sportPointsValue'

const board: BoardPlayer[] = Array.from({ length: 24 }, (_, i) => ({ id: 'p' + i, name: 'Player ' + i, position: 'G', aliases: [], perGame: 50 - i, sampleGames: 40 }))
const ctx = (sport: 'NBA' | 'NHL'): SportPointsContext => ({
  sport, board, teams: 10, scoringBasis: 'league',
  replacementByPosition: new Map([['G', { name: 'Free Agent', perGame: 20 }]]),
  window: { season: 2026, seasonLabel: '2026-27', gamesRemaining: 50 },
  dynasty: { nextDraftYear: 2027, ages: new Map(board.map((p) => [p.id, 25])) },
})
const contract = (i: number, salary: number, yearsTotal = 3): Contract => ({ playerId: 'p' + i, salary, yearSigned: 2026, yearsTotal, source: 'startup_auction' })
/** Six teams' worth of ordinary deals, so the league has a going rate. */
const ordinary = Array.from({ length: 10 }, (_, i) => contract(10 + i, 40 - i * 2))
const deal = (sport: 'NBA' | 'NHL', contracts: Contract[]) => createSportPointsGrader({
  sport, league: { id: 'cap', platform: 'sleeper', settings: null, leagueType: 'salary_cap', leagueSize: 10, season: 2026 },
}, {
  loadBase: async () => ({ ok: true, ctx: ctx(sport) }),
  loadContracts: async () => new Map(contracts.map((c) => [c.playerId, c])),
})!.grade([{ kind: 'player', playerId: 'p4' }], [{ kind: 'player', playerId: 'p5' }])

describe.each(['NBA', 'NHL'] as const)('%s salary cap', (sport) => {
  it('is graded on player value when no salary is on file, and says so', async () => {
    const view = await deal(sport, [])
    expect(view, JSON.stringify(view)).toMatchObject({ graded: true, basis: expect.stringContaining(NO_SALARIES_NOTE) })
  })
  it('a cheap deal makes the lesser player worth more than the better one on a bad contract', async () => {
    const even = await deal(sport, [contract(4, 45), contract(5, 44), ...ordinary])
    const bargain = await deal(sport, [contract(4, 120), contract(5, 5), ...ordinary])
    if (!even.graded || !bargain.graded) throw new Error(JSON.stringify([even, bargain]))
    expect(even.basis).not.toContain(NO_SALARIES_NOTE)
    // The two numbers behind each contract, not just the rule.
    expect(bargain.basis).toMatch(/Player 4 costs \$120 through 2028; his value usually costs about \$\d+ here\. Player 5 costs \$5 through 2028; his value usually costs about \$\d+ here\./)
    expect(bargain.getValue / bargain.giveValue).toBeGreaterThan(even.getValue / even.giveValue)
    expect(bargain.getValue).toBeGreaterThan(bargain.giveValue)
  })
  it('one missing salary leaves salaries out for both teams', async () => {
    const [none, one] = [await deal(sport, []), await deal(sport, [contract(4, 5), ...ordinary])]
    if (!none.graded || !one.graded) throw new Error(JSON.stringify([none, one]))
    expect([one.giveValue, one.getValue]).toEqual([none.giveValue, none.getValue])
  })
})
