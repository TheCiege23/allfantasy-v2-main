import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DynastySchedule } from '@/components/core-app/screens/DynastyPostseason'
import { importedBrackets } from '@/lib/core-app/postseason'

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
