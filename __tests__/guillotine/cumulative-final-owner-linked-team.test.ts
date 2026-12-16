/**
 * A Final Two / Three / Four champion is found for a team linked only by its owner (2026-12-16).
 *
 * The weekly chop places a season team by `Roster.redraftRosterId`, or by its owner when that link is missing.
 * The final read the link alone, so a team that was scored and chopped normally all season could not be placed
 * in its own final, and nobody was ever crowned.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  guillotineSeason: { findFirst: vi.fn() },
  league: { findUnique: vi.fn() },
  roster: { findMany: vi.fn() },
  guillotinePeriodScore: { findMany: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/redraft/offseason/RedraftOffseasonService', () => ({ enterRedraftOffseason: vi.fn() }))

import { determineFinalChampion } from '@/lib/guillotine/endgameEngine'

/** Two finalists, the final's three weeks played. `rr-b` and its league roster share only an owner. */
function arrangeFinal(ownerOfB: string, pointsOfB: number) {
  db.guillotineSeason.findFirst.mockResolvedValue({
    leagueId: 'L1', season: 2026, finalStageStartPeriod: 16, currentScoringPeriod: 18,
    redraftSeason: { rosters: [{ id: 'rr-a', leagueId: 'L1', ownerId: 'user-a' }, { id: 'rr-b', leagueId: 'L1', ownerId: ownerOfB }] },
  })
  db.league.findUnique.mockResolvedValue({ settings: {}, guillotineEndgame: 'final_two' })
  db.roster.findMany.mockResolvedValue([
    { id: 'R-a', platformUserId: 'user-a', redraftRosterId: 'rr-a' },
    { id: 'R-b', platformUserId: 'user-b', redraftRosterId: null },
    // Chopped weeks ago; never a finalist.
    { id: 'R-c', platformUserId: 'user-c', redraftRosterId: 'rr-c' },
  ])
  db.guillotinePeriodScore.findMany.mockImplementation(async ({ where }: { where: { rosterId: { in: string[] } } }) =>
    [16, 17, 18]
      .flatMap((w) => [
        { rosterId: 'R-a', weekOrPeriod: w, periodPoints: 100 },
        { rosterId: 'R-b', weekOrPeriod: w, periodPoints: pointsOfB },
      ])
      .filter((row) => where.rosterId.in.includes(row.rosterId)),
  )
}

beforeEach(() => vi.clearAllMocks())

describe('determineFinalChampion — a finalist linked only by its owner', () => {
  it.each([['its manager', 'user-b'], ['its league roster', 'roster:R-b']])('🛑 crowns it, by season roster id, when its owner names %s', async (_label, owner) => {
    arrangeFinal(owner, 120)
    expect(await determineFinalChampion('g1')).toBe('rr-b')
  })

  it('crowns the linked finalist when the owner-linked one loses', async () => {
    arrangeFinal('user-b', 80)
    expect(await determineFinalChampion('g1')).toBe('rr-a')
  })

  it('still crowns nobody while a finalist cannot be placed at all', async () => {
    arrangeFinal('user-nobody-knows', 80)
    expect(await determineFinalChampion('g1')).toBeNull()
  })
})
