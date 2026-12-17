import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { comparisonMove, readComparisonMove, resolveComparisonTrade } from '@/lib/core-app/comparisonMove'
import type { PlayerLeagueView } from '@/lib/core-app/playerLeagueView'
import { ComparisonArrival } from '@/components/core-app/ComparisonArrival'

afterEach(cleanup)
const a = { name: 'A & West', externalId: '1', sport: 'NFL', sleeperId: '101', source: 'primary' }
const b = { name: 'B East', externalId: '1', sport: 'NFL', sleeperId: '102', source: 'secondary' }
const league = 'a/b'
const view = (kind: PlayerLeagueView['ownership']['kind']) => ({ leagueId: league, ownership: { kind } } as PlayerLeagueView)
const toMove = (kind: PlayerLeagueView['ownership']['kind']) =>
  comparisonMove(a, b, 'b', view(kind), view('yours'), 'A & B', 'NFL')
const params = (href: string) => Object.fromEntries(new URL(href,'https://example.org').searchParams)
const move = readComparisonMove(params(toMove('other')!.href), 'trades', league)!
const rosters = [
  { rosterId: 'mine', players: [{id: '101', name: 'My receiver'}] },
  { rosterId: 'them', players: [{id: '102', name: 'Their receiver'}] },
]

it('preserves pair order, feed identity, league, and search even from the second card', () => {
  expect(params(move.back)).toEqual({league, player:'NFL~primary:1', vs:'NFL~secondary:1', q:'A & B', sport:'NFL'})
  expect(move).toMatchObject({player:'102', teammate:'101'})
  expect(toMove('yours')?.route).toBe('my-team')
  expect(toMove('unknown')).toBeNull()
  expect(comparisonMove(a, {...b, sleeperId:null}, 'b', view('other'), null, '')).toBeNull()
  expect(comparisonMove(a, b, 'b', null, view('yours'), '')).toBeNull()
})

it('rejects stale scopes and malformed IDs and never takes a return URL from a caller', () => {
  const input = params(toMove('other')!.href)
  expect(readComparisonMove(input, 'trades', 'another')).toBeNull()
  expect(readComparisonMove(input, 'waivers', league)).toBeNull()
  expect(readComparisonMove({...input, teammate:'??'}, 'trades', league)).toBeNull()
  expect(readComparisonMove({...input, back:'https://example.org'}, 'trades', league)?.back).toBe(move.back)
})

it('matches both sides by current roster ID and refuses partial or ambiguous matches', () => {
  const match = resolveComparisonTrade(move, rosters, 'mine')
  expect(match).toEqual({ partner:'them', receive:rosters[1].players[0], give:rosters[0].players[0] })
  expect(resolveComparisonTrade(move, rosters, 'them')).toBeNull()
  expect(resolveComparisonTrade(move, rosters, null)).toBeNull()
  expect(resolveComparisonTrade({...move, teammate:'gone'}, rosters, 'mine')).toBeNull()
  expect(resolveComparisonTrade(move, [...rosters, rosters[1]], 'mine')).toBeNull()
  expect(resolveComparisonTrade({...move, teammate:null}, rosters, 'mine')?.give).toBeNull()
})

it('only offers a hosted claim for the selected player and never implies a drop', () => {
  const waiver = readComparisonMove(params(toMove('free-agent')!.href), 'waivers', league)!
  expect(waiver.teammate).toBeNull()
  const ui = render(<ComparisonArrival mode="waiver" move={waiver} hosted={false} />)
  expect(screen.queryByText('Review claim')).toBeNull()
  ui.rerender(<ComparisonArrival mode="waiver" move={waiver} hosted />)
  expect(screen.getByText('Review claim').closest('a')?.getAttribute('href')).toBe('/waiver-wire?leagueId=a%2Fb&playerId=102')
  expect(screen.getByText('Back to comparison').closest('a')?.getAttribute('href')).toBe(move.back)
})
