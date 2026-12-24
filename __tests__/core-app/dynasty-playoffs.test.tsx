import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DynastySchedule } from '@/components/core-app/screens/DynastyPostseason'
import { importedBrackets, postseasonFromBoard } from '@/lib/core-app/postseason'
import { board } from './playoffBoardFixtures'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const draw = [
  { round: 1, matchup: 1, team1: 1, team2: 2 },
  { round: 1, matchup: 2, team1: 3, team2: 4 },
  { round: 2, matchup: 3, placement: 1, team1From: { w: 1 }, team2From: { w: 2 } },
  { round: 2, matchup: 4, placement: 3, team1From: { l: 1 }, team2From: { l: 2 } },
]
it.each([true, false])('opens both draws and separates placements, native=%s', async native => {
  const data = importedBrackets({ winnersBracket: draw, losersBracket: draw }, new Map(), '1')
  vi.stubGlobal('fetch', async () => Response.json(data))
  const { container } = render(<DynastySchedule leagueId="league" native={native}>Weekly games</DynastySchedule>)
  await screen.findByText('Game 3 · Consolation final')
  expect(container.querySelectorAll('.af-post-grid article[data-sources="1 2"]')).toHaveLength(2)
  expect(container.querySelectorAll('.af-post-places article')).toHaveLength(2)
  expect(screen.getAllByText('Roster 1 · You')).toHaveLength(2)
  fireEvent.click(screen.getByText('Weekly schedule'))
  expect(screen.getByText('Weekly games')).toBeTruthy()
  fireEvent.click(screen.getByText('Playoffs'))
  expect(await screen.findByText('Game 3 · Championship final')).toBeTruthy()
})
it('keeps the weekly schedule available before brackets are published', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ championship: [], consolation: [] }))
  render(<DynastySchedule leagueId="league">Weekly games</DynastySchedule>)
  expect(await screen.findByText('Weekly games')).toBeTruthy()
})

const show = (which: Parameters<typeof board>[0], native = false) => {
  const data = { ...postseasonFromBoard(board(which)), week: 15, start: 15, seed: 8, spots: 6, deadline: 13 }
  vi.stubGlobal('fetch', async () => Response.json(data))
  return render(<DynastySchedule leagueId="league" native={native}>Weekly games</DynastySchedule>)
}
it('before the playoffs, draws today’s seeds as a projection and keeps the weekly schedule in view', async () => {
  const { container } = show('projected')
  expect(await screen.findByText('If the season ended today')).toBeTruthy()
  expect(screen.getByText('You’d be in as the 2nd seed, resting in round one.')).toBeTruthy()
  expect(screen.getByText('Weekly games')).toBeTruthy()
  expect(container.querySelector('[data-winner="true"]')).toBeNull()
  expect(screen.queryByText('Playoff brackets')).toBeNull()
})
it('during them, says where you stand, with weeks, seeds and scores on the games', async () => {
  const { container } = show('playing')
  expect(await screen.findByText('Week 15: you play Team 6. You’re 3 wins from the title. Win and you get Team 2.')).toBeTruthy()
  expect([...container.querySelectorAll('[data-draw="championship"] .af-post-round h4')].map(h => h.textContent)).toEqual([
    'Quarterfinals · Week 15', 'Semifinals · Week 16', 'Final · Week 17',
  ])
  expect(container.querySelector('[data-viewer="true"]')?.textContent).toContain('#3 Team 3 · You')
  expect(screen.queryByText('Weekly games')).toBeNull()
})
it('puts the bracket you are in first, and never says who advances in the lower one', async () => {
  const { container } = show('missed')
  await screen.findByText(/You’re out of the title race/)
  expect([...container.querySelectorAll('.af-post-board')].map(b => b.getAttribute('data-draw'))).toEqual(['consolation', 'championship'])
  const lower = container.querySelector('[data-draw="consolation"]')!
  expect(lower.textContent).toContain('From game')
  expect(lower.textContent).not.toMatch(/Winner of|Loser of/)
})
