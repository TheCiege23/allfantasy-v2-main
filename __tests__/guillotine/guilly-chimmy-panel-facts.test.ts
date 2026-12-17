/**
 * The Guilly Chimmy panel's survival and waiver plans know who is asking (Guilly audit, 2026-12-15). The prompt asked
 * for start/sit and injury advice with no roster in it, printed released players as provider ids, and gave a chopped
 * or best ball team the same questions as everyone else.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GuillotinePlayerFact, GuillotineWarRoomContext } from '@/lib/guillotine-war-room/types'

const h = vi.hoisted(() => ({ context: vi.fn() }))
vi.mock('@/lib/guillotine-war-room/guillotineWarRoomContext', () => ({ buildGuillotineWarRoomContext: h.context }))

import { loadGuillotineAskerFacts, type GuillotineAskerFacts } from '@/lib/guillotine/ai/guillotineAskerFacts'
import { buildPromptForType } from '@/lib/guillotine/ai/GuillotineAIPrompts'

const player = (id: string, name: string, position: string, over: Partial<GuillotinePlayerFact> = {}): GuillotinePlayerFact => ({
  playerId: id, playerName: name, position, team: 'BUF', slotType: 'starter', isStarterSlot: true, injuryStatus: null, adp: 20, weekProjection: 12, seasonAvgActual: null, hasNoValueSignal: false, ...over,
})

function context(over: Partial<GuillotineWarRoomContext> = {}, me: { eliminated?: boolean } = {}): GuillotineWarRoomContext {
  const eliminated = me.eliminated === true
  return {
    leagueId: 'L', leagueType: 'guillotine', sport: 'NFL', season: 2026, currentWeek: 9,
    scoring: { sport: 'NFL', scoringPreset: 'PPR' },
    roster: { totalStarterSlots: 2, benchSlots: 2, requiredByPosition: { QB: 1, RB: 1 } },
    guillotine: { eliminationStartWeek: 1, eliminationEndWeek: 17, teamsPerChop: 1, dangerMarginPoints: 10, tiebreaker: 'season_points', rosterReleaseTiming: 'next_waiver_run', tradesEnabled: false },
    userRosterId: 'r1', isCommissioner: false,
    standings: [
      { rosterId: 'r2', ownerName: 'Sam', teamName: 'Blade Runners', isUserTeam: false, eliminated: false, choppedInPeriod: null, rank: 2, seasonPointsCumul: 900, periodPoints: 101, tier: 'safe', pointsFromChopZone: 22 },
      { rosterId: 'r1', ownerName: 'Me', teamName: 'Last Stand', isUserTeam: true, eliminated, choppedInPeriod: eliminated ? 8 : null, rank: eliminated ? null : 1, seasonPointsCumul: 800, periodPoints: 79, tier: eliminated ? 'unknown' : 'chop_zone', pointsFromChopZone: eliminated ? null : 0 },
    ],
    activeTeamCount: eliminated ? 1 : 2, eliminatedTeamCount: eliminated ? 1 : 0,
    teams: [
      { rosterId: 'r1', ownerId: 'u1', ownerName: 'Me', teamName: 'Last Stand', isUserTeam: true, eliminated, faabRemaining: 60,
        players: eliminated ? [] : [player('p1', 'Josh Example', 'QB'), player('p2', 'Hurt Runner', 'RB', { injuryStatus: 'Out' }), player('p3', 'Bench Back', 'RB', { slotType: 'bench', isStarterSlot: false })] },
      { rosterId: 'r2', ownerId: 'u2', ownerName: 'Sam', teamName: 'Blade Runners', isUserTeam: false, eliminated: false, faabRemaining: 90, players: [] },
    ],
    droppedPlayers: [{ playerId: '8138', playerName: 'James Sample', position: 'RB', team: 'KC', fromEliminatedRosterId: 'r3', availableAt: null, adp: 14 }],
    availability: { config: 'available', rosters: 'available', periodScores: 'available', eliminationLine: 'available', rosterStates: 'available', playerValues: 'available', projections: 'available', injuries: 'available', news: 'available', faab: 'available', droppedPlayerPool: 'available' },
    freshness: { generatedAt: '2026-12-16T00:00:00.000Z', scoresAsOf: null, injuriesAsOf: null },
    missingDataFlags: [],
    featureAvailability: {} as GuillotineWarRoomContext['featureAvailability'],
    ...over,
  }
}

const promptFor = (type: 'survival' | 'waiver', asker: GuillotineAskerFacts | null) =>
  buildPromptForType(type, {
    leagueId: 'L', sport: 'NFL', weekOrPeriod: 9,
    survivalStandings: [], dangerTiers: [{ rosterId: 'r1', displayName: 'Me', tier: 'chop_zone', pointsFromChopZone: 0 }],
    recentChopEvents: [], choppedThisWeek: [], config: null, releasedPlayerIds: ['8138'], asker,
  })

const facts = async (type: 'survival' | 'waiver', ctx: GuillotineWarRoomContext) => {
  h.context.mockResolvedValue({ ok: true, context: ctx })
  return loadGuillotineAskerFacts('L', 'u1', type)
}

// Braces: a function returned from beforeEach is run by vitest as the test's cleanup, and mockReset returns the mock.
beforeEach(() => { h.context.mockReset() })

describe('the survival plan', () => {
  it('🛑 carries the signed-in member’s own team: their lineup and the injury in it', async () => {
    const asker = await facts('survival', context())
    expect(h.context).toHaveBeenCalledWith({ leagueId: 'L', userId: 'u1' })
    expect(asker?.status).toBe('playing')
    const { system, user } = promptFor('survival', asker)
    expect(user).toContain('Last Stand (you)')
    expect(user).toContain('INJURY: Hurt Runner (RB) Out')
    expect(user).toContain('start/sit with survival context')
    expect(system).toContain('Give start/sit guidance')
  })

  it('🛑 a best ball team is never asked about its lineup', async () => {
    const asker = await facts('survival', context({ bestBallLineups: true }))
    expect(asker?.status).toBe('best_ball')
    const { system, user } = promptFor('survival', asker)
    expect(system).toContain('Never give start/sit or lineup advice.')
    expect(system + user).not.toMatch(/Give start\/sit guidance|start\/sit with survival context|LINEUP SAFETY/)
  })

  it('🛑 a chopped team is told it is out, and given no plan', async () => {
    const asker = await facts('survival', context({}, { eliminated: true }))
    expect(asker?.status).toBe('chopped')
    const { system, user } = promptFor('survival', asker)
    expect(system).toContain("The asker's team HAS BEEN CHOPPED.")
    expect(system + user).not.toMatch(/Give start\/sit guidance|how to avoid the chop" advice/)
  })

  it('a commissioner with no team gets the league, not team advice', async () => {
    const asker = await facts('survival', context({ userRosterId: null }))
    expect(asker?.status).toBe('watching')
    expect(promptFor('survival', asker).system).toContain('The asker has no team in this league.')
  })

  it('when the team cannot be read, no start/sit or injury advice is asked for', async () => {
    h.context.mockRejectedValue(new Error('db down'))
    const asker = await loadGuillotineAskerFacts('L', 'u1', 'survival')
    expect(asker).toBeNull()
    const { system, user } = promptFor('survival', asker)
    expect(system).toContain("The asker's team could not be read.")
    expect(user).toContain('Chop Zone (lowest projected): Me')
    expect(user).not.toMatch(/start\/sit|injury/i)
  })
})

describe('the waiver plan', () => {
  it('🛑 names the released players instead of printing their ids, and sizes the bid from the team’s FAAB', async () => {
    const { user } = promptFor('waiver', await facts('waiver', context()))
    expect(user).toContain('Released players nobody has claimed: James Sample (RB, KC)')
    expect(user).not.toContain('8138')
    expect(user).toContain('DETERMINISTIC FAAB PLAN')
    expect(user).toContain('remaining=60')
  })

  it('a chopped team is not asked for a bid', async () => {
    const { user } = promptFor('waiver', await facts('waiver', context({}, { eliminated: true })))
    expect(user).not.toMatch(/how much FAAB to bid|suggestedMaxBid/)
  })

  it('unread is "not known", never "none"', () => {
    expect(promptFor('waiver', null).user).toContain('Released players nobody has claimed: Not known')
  })
})

it('no prompt says "guillotine" to the reader', () => {
  for (const type of ['draft', 'survival', 'waiver', 'recap', 'orphan'] as const) {
    const { system, user } = buildPromptForType(type, { leagueId: 'L', sport: 'NFL', weekOrPeriod: 1, survivalStandings: [], dangerTiers: [], recentChopEvents: [], choppedThisWeek: [], config: null })
    expect(system + user).not.toMatch(/guillotine/i)
  }
})
