import { describe, expect, it } from 'vitest'
import type { SleeperLeague, SleeperRoster, SleeperMatchup } from '@/lib/sleeper-client'
import { blankSeason, preDraftOnly, confirmOpening, retryDemand } from '@/lib/league-import/sleeper/SleeperSeasonEvidence'

const league = { league_id: 'a', season: '2023', total_rosters: 2, status: 'complete', draft_id: 'd' } as SleeperLeague
const teams = [1, 2].map(roster_id => ({ roster_id, players: [], starters: ['0'],
  settings: { wins: 0, losses: 0, ties: 0, fpts: 0 } })) as unknown as SleeperRoster[]
const weeks = Array.from({ length: 18 }, (_, i) => ({ week: i + 1, matchups: [] }))
const draft = { league_id: 'a', season: '2023', status: 'pre_draft', draft_id: 'd' }
describe('inactive Sleeper seasons', () => {
  it('requires all weeks, teams and zero activity', () => {
    expect(blankSeason(league, teams, weeks)).toBe(true)
    expect(blankSeason(league, teams, weeks.slice(1))).toBe(false)
    expect(blankSeason(league, teams.slice(1), weeks)).toBe(false)
    expect(blankSeason(league, [{ ...teams[0], players: ['a'] }, teams[1]], weeks)).toBe(false)
    expect(blankSeason({ ...league, status: 'in_season' }, teams, weeks)).toBe(false)
  })
  it('requires the matching undrafted season and no picks', () => {
    expect(preDraftOnly(league, [draft], [[]])).toBe(true)
    expect(preDraftOnly(league, [], [])).toBe(false)
    expect(preDraftOnly(league, [draft], [[1]])).toBe(false)
    expect(preDraftOnly(league, [{ ...draft, status: 'complete' }], [[]])).toBe(false)
    expect(preDraftOnly(league, [{ ...draft, season: '2022' }], [[]])).toBe(false)
  })
})
it('records the archived assignment only with a unique full opening match', () => {
  const link = { accountId: '55', rosterId: 2, draftId: 'd', archivedAt: '2026-07-14' }
  const rows = [{ roster_id: 2, players: ['a', 'b', 'c'] }] as SleeperMatchup[]
  const picks = ['a', 'b', 'c'].map(player_id => ({ player_id, picked_by: '55' }))
  expect(confirmOpening(link, teams, rows, picks)?.matched).toBe(3)
  expect(confirmOpening(link, teams, rows, picks.slice(1))).toBeUndefined()
  expect(confirmOpening(link, teams, [...rows, { ...rows[0], roster_id: 1 }], picks)).toBeUndefined()
  expect(confirmOpening(link, [{ ...teams[0], owner_id: '55' }, teams[1]], rows, picks)).toBeUndefined()
})
it('bounds source retries and preserves viewed leagues without duplicates', () => {
  expect(retryDemand(['gone', 'a', 'b', 'c', 'd'], ['b', 'z'], ['a','b','c','d','z'])).toEqual(['a','b','c','z'])
})
