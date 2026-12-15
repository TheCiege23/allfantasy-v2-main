/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { buildPirateMirror } from '@/lib/pirate/sleeperMirror'
import { PirateSeason } from '@/components/pirate/PirateSeason'
import type { ScoreboardTeam } from '@/lib/core-app/leagueScoreboard'

afterEach(cleanup)

function fixture() {
  const side = (rosterId: string, points: number | null): ScoreboardTeam => ({
    rosterId, points, projected: 171, projectedFrom: 9, starterCount: 9, isYou: false,
    teamName: null, avatarUrl: null, managerName: null,
  })
  const seats = ['Wind', 'Tide', 'Bay'].map((teamName, i) => ({
    externalId: String(i + 1), teamName, currentRank: i + 1, wins: 4 - i, losses: i, ties: 1, pointsFor: 510 - i,
  }))
  const board = {
    week: 6, seasonYear: 2026, allUnplayed: false, projectionBasis: null, unpricedReason: null,
    games: [{ teams: [side('1', 0), side('2', 123.65)], unplayed: false, margin: 123.65, matchupId: 1, winProbability: null }],
    unpaired: [side('3', null)],
  }
  return {
    seats, board, mine: '2', current: 6, weeks: [5, 6, 7], syncedAt: null,
    starters: new Map([['2', [{ name: 'Test player', points: 16.5, position: 'WR' }]]]),
  }
}

it('joins by roster number, carries the official record including ties and never derives the score from starters', () => {
  const mirror = buildPirateMirror(fixture())
  expect(mirror.games).toEqual([['2', '1']])
  expect(mirror.teams[1]).toMatchObject({ mine: true, record: '3–1–1', points: 123.65 })
  expect(mirror.teams[0]?.points).toBe(0)
  expect(mirror.teams[2]?.points).toBeNull()
  expect(mirror.teams[0]?.starters).toEqual([])
})

it('does not substitute projections, current starters or zeroes for an unplayed week', () => {
  const input = fixture()
  for (const board of [{ ...input.board, week: 7 }, { ...input.board, allUnplayed: true }]) {
    expect(buildPirateMirror({ ...input, board }).teams.every(t => t.points === null && !t.starters.length)).toBe(true)
  }
})

it('keeps an unclaimed viewer neutral and does not invent a matchup when a team is missing', () => {
  const input = fixture()
  const mirror = buildPirateMirror({ ...input, mine: null, seats: input.seats.slice(1) })
  expect(mirror.games).toEqual([])
  expect(mirror.teams.some(t => t.mine)).toBe(false)
})

it('opens the correct weekly lineup, supports an unpaired roster, and navigates without submitting moves', () => {
  const onWeek = vi.fn()
  render(<PirateSeason leagueId="import" data={buildPirateMirror(fixture())} onWeek={onWeek} />)
  const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
  click('View starters for Tide')
  expect(screen.getByText('Test player')).toBeTruthy()
  expect(screen.getByText('16.50')).toBeTruthy()
  click('Standings')
  click(/Bay/)
  expect(screen.getByText('No paired matchup on file')).toBeTruthy()
  expect(screen.queryByText('Test player')).toBeNull()
  click('My team')
  expect(screen.getByText('Test player')).toBeTruthy()
  click('Previous week')
  expect(onWeek).toHaveBeenCalledWith(5)
  click('Next week')
  expect(onWeek).toHaveBeenCalledWith(7)
})
