/**
 * The Pirate scoring period: which week's locks are open.
 *
 * It moved to the next week once every row of the current week was final. In an odd league the leftover team has
 * a row with no opponent, and that row is only closed when league median or the extra matchup is on. With neither,
 * the row stayed open for good, so the period stayed on the finished week and nobody could set next week's locks
 * until the week roller moved the season. The roller itself has always ignored that row ("all non-bye matchups").
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/redraft/lineupLock', () => ({ buildWeekKickoffMap: vi.fn(async () => ({ firstKickoff: null })) }))

import { pirateScoringPeriod } from '@/lib/pirate/period'

type Row = { status: string; awayRosterId: string | null }
const game = (status: string): Row => ({ status, awayRosterId: 'away' })
const leftover = (status: string): Row => ({ status, awayRosterId: null })

function db(rows: Row[]) {
  const findMany = vi.fn(async () => rows)
  return {
    findMany,
    client: {
      redraftMatchup: { findMany },
      gameSchedule: { findFirst: vi.fn(async () => null) },
      fantasyScheduleGame: { findFirst: vi.fn(async () => null) },
    } as never,
  }
}
const season = { id: 's1', currentWeek: 4, playoffStartWeek: 18, totalWeeks: 17, season: 2026 }
const weekFor = async (rows: Row[], over: Partial<typeof season> = {}) =>
  (await pirateScoringPeriod({ sport: 'NFL' }, { ...season, ...over }, db(rows).client)).week

describe('the week the Pirate locks are open for', () => {
  it('🛑 an odd league with a plain bye: every game final opens next week, though the leftover row never closes', async () => {
    expect(await weekFor([game('final'), game('final'), leftover('scheduled')])).toBe(5)
  })

  it('the leftover row still being scored (league median or the extra matchup) does not hold the league back', async () => {
    expect(await weekFor([game('final'), game('final'), leftover('active')])).toBe(5)
  })

  it('[control] a head-to-head game still being played keeps the current week open', async () => {
    expect(await weekFor([game('final'), game('active'), leftover('final')])).toBe(4)
    expect(await weekFor([game('scheduled'), game('scheduled')])).toBe(4)
  })

  it('[control] an even league is as before', async () => {
    expect(await weekFor([game('final'), game('final')])).toBe(5)
  })

  it('a week with no head-to-head game is never called finished', async () => {
    expect(await weekFor([])).toBe(4)
    expect(await weekFor([leftover('final')])).toBe(4)
  })

  it('the last week never rolls past the season', async () => {
    expect(await weekFor([game('final'), game('final')], { currentWeek: 17 })).toBe(17)
  })

  it('reads the current week\'s rows, without the league-median rows', async () => {
    const d = db([game('final')])
    await pirateScoringPeriod({ sport: 'NFL' }, season, d.client)
    expect(d.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { seasonId: 's1', week: 4, isMedianMatchup: false } }))
  })
})
