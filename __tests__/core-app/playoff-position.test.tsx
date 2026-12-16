import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { playoffPosition } from '@/lib/core-app/playoffPosition'
import { RailRowBody } from '@/components/core-app/RailRowBody'

const league = { settings: { playoff_teams: 6 }, teamCount: 12, status: 'in_season' }
const record = { wins: 7, losses: 5, ties: 0, rank: 6, teams: 12 }

describe('League list playoff position', () => {
  it.each([[6, 'In playoff position'], [7, 'Outside playoff spots']] as const)('shows rank %i relative to the cutoff', (rank, label) => {
    const position = playoffPosition(league, 'dynasty', { ...record, rank })
    const { container } = render(<RailRowBody name="League" platform="sleeper" m={null} record={{ ...record, rank }} showScoreStatus playoffPosition={position} />)
    expect(container.querySelector('.af-playoff-position')?.textContent).toBe(label + ' · Top 6')
  })
  it('omits unknown, incomplete and inapplicable standings', () => {
    for (const settings of [{}, { playoff_teams: 0 }, { playoff_teams: 12 }, { playoff_teams: 6, divisions: 2 }]) {
      expect(playoffPosition({ ...league, settings }, 'redraft', record)).toBeNull()
    }
    for (const status of ['pre_draft', 'complete', 'offseason']) {
      expect(playoffPosition({ ...league, status }, 'redraft', record)).toBeNull()
    }
    for (const invalid of [{ rank: null }, { wins: 0, losses: 0 }, { teams: 10 }, { knockedOutWeek: 2 }]) {
      expect(playoffPosition(league, 'redraft', { ...record, ...invalid })).toBeNull()
    }
    expect(playoffPosition(league, 'guillotine', record)).toBeNull()
    expect(playoffPosition(league, 'keeper')).toBeNull()
  })
})
