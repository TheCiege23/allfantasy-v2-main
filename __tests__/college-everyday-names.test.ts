/**
 * College basketball names (2026-12-30): how Player Finder prints an opponent, and the key a school's games are
 * counted on. The names are Rolling Insights' own, as the schedule and the player pool both spell them.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { buildProjectionSchedule, projectionTeamKey } from '@/lib/af-projections/leagueProjectionSchedule'
import { collegeEverydayName } from '@/lib/sports-data/collegeTeamNames'

describe('collegeEverydayName', () => {
  it.each([
    ['Drake University', 'Drake'],
    ['University of Kansas', 'Kansas'],
    ['Florida State University', 'Florida State'],
    ['University of the Pacific', 'Pacific'],
    ['University of North Carolina at Greensboro', 'UNC Greensboro'],
    ['University of California, San Diego', 'UC San Diego'],
    ['California State University, Fullerton', 'Cal State-Fullerton'],
    ['University of Texas Rio Grande Valley', 'UT Rio Grande Valley'],
    ['Georgia Institute of Technology', 'Georgia Tech'],
    ['University of Maryland, Baltimore County', 'UMBC'],
    ['Southern Methodist University', 'SMU'],
    ['College of Charleston', 'College of Charleston'],
    ['', ''],
    [null, ''],
  ])('%s → %s', (formal, everyday) => {
    expect(collegeEverydayName(formal)).toBe(everyday)
  })

  it('never gives two schools one name', () => {
    const pairs = [
      ['Boston College', 'Boston University'],
      ['University of Miami', 'Miami University'],
      ['Loyola University Chicago', 'Loyola University Maryland'],
      ['University of Washington', 'Washington State University'],
      ['University of Illinois', 'University of Illinois at Chicago'],
      ['Saint Francis University', 'St. Francis Brooklyn'],
    ]
    for (const [a, b] of pairs) expect(collegeEverydayName(a), `${a} / ${b}`).not.toBe(collegeEverydayName(b))
  })
})

describe('counting a school’s games', () => {
  it('keeps Boston College and Boston University apart', () => {
    expect(projectionTeamKey('NCAAB', 'Boston College')).not.toBe(projectionTeamKey('NCAAB', 'Boston University'))
    const game = (homeTeam: string, awayTeam: string, day: string) => ({
      homeTeam, awayTeam, startTime: new Date(`${day}T19:00:00Z`), week: null, status: 'scheduled', seasonType: null, source: 'rolling_insights_schedule',
    })
    const schedule = buildProjectionSchedule({
      sport: 'NCAAB', season: 2026, week: null, now: new Date('2026-12-30T20:00:00Z'),
      fixtures: [
        game('Boston College', 'Duke University', '2027-01-17'),
        game('Boston College', 'University of Virginia', '2027-01-20'),
        game('Boston University', 'Colgate University', '2027-01-18'),
      ],
    })
    expect(schedule.get(projectionTeamKey('NCAAB', 'Boston College')!)?.remainingGames).toBe(2)
    expect(schedule.get(projectionTeamKey('NCAAB', 'Boston University')!)?.remainingGames).toBe(1)
  })

  it('leaves every other school on the key it had', () => {
    // Looking a key up again gives the same key: the schedule's name table does exactly that.
    for (const key of ['bostoncollege', 'bostonuniversity', 'duke']) expect(projectionTeamKey('NCAAB', key)).toBe(key)
    expect(projectionTeamKey('NCAAB', 'Duke University')).toBe('duke')
    expect(projectionTeamKey('NCAAB', 'University of Kansas')).toBe('kansas')
  })
})
