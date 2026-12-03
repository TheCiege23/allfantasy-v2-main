/**
 * The landing player check's suggestion order. The "lebron" rows below are the shape production's
 * `/api/players/search` returned on 2026-12-03 (names, sports, providers), in its own name order:
 * two college football players first, then LeBron James twice, once per provider.
 */
import { describe, expect, it } from 'vitest'
import { rankGuestSuggestions } from '@/lib/landing/rankGuestSuggestions'

const COVERED = ['NFL', 'NBA', 'NHL', 'MLB']

const lebronRows = [
  { id: 'a', name: 'Jordan-Lebron Downey', sport: 'NCAAF', position: 'DL', team: 'New Mexico State University', source: 'rolling_insights' },
  { id: 'b', name: 'LeBron Bond', sport: 'NCAAF', position: 'WR', team: 'Indiana University', source: 'rolling_insights' },
  { id: 'c', name: 'LeBron James', sport: 'NBA', position: 'SF', team: 'Philadelphia 76ers', source: 'thesportsdb' },
  { id: 'd', name: 'LeBron James', sport: 'NBA', position: 'PF', team: 'PHI', source: 'sleeper' },
]

describe('rankGuestSuggestions', () => {
  it('"lebron" lists LeBron James first, once, above the college players', () => {
    const ranked = rankGuestSuggestions(lebronRows, 'lebron', COVERED)
    expect(ranked.map((r) => r.name)).toEqual(['LeBron James', 'LeBron Bond', 'Jordan-Lebron Downey'])
  })

  it('never merges two NFL players who share a name: they are two people', () => {
    const rows = [
      { id: 'q', name: 'Josh Allen', sport: 'NFL', position: 'QB', team: 'BUF', source: 'sleeper' },
      { id: 'l', name: 'Josh Allen', sport: 'NFL', position: 'LB', team: 'JAX', source: 'rolling_insights' },
    ]
    expect(rankGuestSuggestions(rows, 'josh allen', COVERED).map((r) => r.id)).toEqual(['q', 'l'])
  })

  it('keeps same-name rows from ONE provider apart', () => {
    const rows = [
      { id: 'x', name: 'Will Smith', sport: 'MLB', position: 'C', team: 'LAD', source: 'sleeper' },
      { id: 'y', name: 'Will Smith', sport: 'MLB', position: 'P', team: 'KC', source: 'sleeper' },
    ]
    expect(rankGuestSuggestions(rows, 'will smith', COVERED)).toHaveLength(2)
  })

  it('does not merge across sports', () => {
    const rows = [
      { id: 'n', name: 'Jalen Green', sport: 'NBA', position: 'G', team: 'HOU', source: 'sleeper' },
      { id: 'c', name: 'Jalen Green', sport: 'NCAAB', position: 'G', team: 'State', source: 'rolling_insights' },
    ]
    expect(rankGuestSuggestions(rows, 'jalen', COVERED).map((r) => r.id)).toEqual(['n', 'c'])
  })

  it('among covered players, a name that starts with the search comes first; ties keep the API order', () => {
    const rows = [
      { id: '1', name: 'Anthony Davis', sport: 'NBA', position: 'F', team: 'DAL', source: 'sleeper' },
      { id: '2', name: 'Davis Mills', sport: 'NFL', position: 'QB', team: 'HOU', source: 'sleeper' },
      { id: '3', name: 'Mike Davisson', sport: 'MLB', position: 'P', team: 'X', source: 'sleeper' },
      { id: '4', name: 'Davis Allen', sport: 'NFL', position: 'TE', team: 'LAR', source: 'sleeper' },
    ]
    expect(rankGuestSuggestions(rows, 'davis', COVERED).map((r) => r.id)).toEqual(['2', '4', '1', '3'])
  })

  it('shows at most six', () => {
    const rows = Array.from({ length: 25 }, (_, i) => ({ id: `p${i}`, name: `Player ${i}`, sport: 'NBA', position: null, team: null, source: 'sleeper' }))
    expect(rankGuestSuggestions(rows, 'player', COVERED)).toHaveLength(6)
  })
})
