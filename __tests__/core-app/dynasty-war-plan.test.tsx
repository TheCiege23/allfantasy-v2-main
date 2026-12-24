import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DynastyPostseason } from '@/components/core-app/screens/DynastyPostseason'
import { importedBrackets, warPlan, type Postseason } from '@/lib/core-app/postseason'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const draw = [
  { round: 1, matchup: 1, team1: 1, team2: 2 },
  { round: 2, matchup: 3, team1From: { w: 1 }, team2: 3 },
  { round: 2, matchup: 5, placement: 5, team1From: { l: 1 }, team2From: { l: 2 } },
]
const base: Postseason = {
  ...importedBrackets({ losersBracket: draw }, new Map([['2', 'Rival'], ['3', 'Next team']]), '1'),
  week: 15, start: 15, deadline: 13, seed: 8, spots: 6,
}

it.each([true, false])('keeps both paths visible after the deadline, native=%s', async native => {
  vi.stubGlobal('fetch', async () => Response.json(base))
  render(<DynastyPostseason leagueId="league" plan native={native} />)
  await screen.findByText('Consolation · Round 1 vs Rival')
  const links = screen.getAllByRole('link')
  expect(links.map(a => a.getAttribute('href'))).toEqual(native
    ? ['team', 'waivers', 'schedule'].map(t => '/league/league?tab=' + t)
    : ['my-team', 'waivers', 'schedule'].map(t => '/core/' + t + '?league=league'))
  // A lower bracket may be a toilet bowl, where the loser moves on: both games are named, neither result is promised.
  expect(links[2].textContent).toContain('Next: Game 3 vs Next team, or Game 5 · 5th-place game.')
  expect(links[2].textContent).not.toMatch(/Win →|Loss →/)
  expect(screen.getByText(/Trades closed after week 13/)).toBeTruthy()
})

it('retires a completed consolation game and follows an assigned placement', () => {
  const games = [{ ...draw[0], winner: 2 }]
  const plan = (losersBracket: unknown[]) => warPlan({ ...base, ...importedBrackets({ losersBracket }, new Map(), '1') })
  expect(plan(games)[0]).toContain('next season')
  expect(plan([...games, { ...draw[2], team1: 1, team2: 4 }])[0]).toBe('Consolation · 5th place vs Roster 4')
})

it('distinguishes hosted byes, championship games and completed games', () => {
  const game = { round: 1, no: 1, teams: [{ name: 'Mine', mine: true }, { name: 'Opponent' }] }
  const season = { ...base, consolation: [], status: 'competing' as const }
  expect(warPlan({ ...season, championship: [{ ...game, bye: true }] })[0]).toContain('Bye')
  expect(warPlan({ ...season, championship: [game] })[0]).toBe('Championship · Round 1 vs Opponent')
  expect(warPlan({ ...base, consolation: [{ ...game, complete: true }] })[0]).toContain('next season')
})

it('says where a win and a loss lead in the title bracket, in both languages', () => {
  const season = { ...base, ...importedBrackets({ winnersBracket: draw }, new Map([['2', 'Rival'], ['3', 'Next team']]), '1') }
  expect(warPlan(season)[3]).toBe('Win → Game 3 vs Next team. Loss → Game 5 · 5th-place game vs Loser of game 2.')
  const es = warPlan(season, 'es')
  expect(es[0]).toBe('Campeonato · Ronda 1 vs Rival')
  expect(es[3]).toBe('Si ganas → Partido 3 vs Next team. Si pierdes → Partido 5 · Partido por el 5.º lugar vs Perdedor del partido 2.')
})
