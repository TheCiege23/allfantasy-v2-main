// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ query: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { $queryRaw: db.query } }))

import { readMatchupFacts, readWeeklyResults } from '@/lib/core-app/weeklyResultRows'

/** The SQL as written, and the values bound to it. */
const asked = () => {
  const [strings, ...values] = db.query.mock.calls[0] as [TemplateStringsArray, ...unknown[]]
  return { sql: strings.join('?'), values }
}
beforeEach(() => { db.query.mockReset() })

describe('readWeeklyResults', () => {
  it('turns each league-season back into one row per team per week', async () => {
    db.query.mockResolvedValue([
      { leagueId: 'p1', season: 2025, packed: '[[14],["0007"],[null],[0],[0],[0]]' },
      { leagueId: 'p1', season: 2026, packed: '[[1,1],["0001","2"],[4,4],[101.55,99.1],[99.1,101.55],[1,0]]' },
    ])
    expect(await readWeeklyResults(['p1', 'p1', 'p2'])).toEqual([
      { leagueId: 'p1', seasonYear: 2025, week: 14, rosterId: '0007', matchupId: null, pointsFor: 0, pointsAgainst: 0, win: 0 },
      { leagueId: 'p1', seasonYear: 2026, week: 1, rosterId: '0001', matchupId: 4, pointsFor: 101.55, pointsAgainst: 99.1, win: 1 },
      { leagueId: 'p1', seasonYear: 2026, week: 1, rosterId: '2', matchupId: 4, pointsFor: 99.1, pointsAgainst: 101.55, win: 0 },
    ])
    expect(asked().values).toEqual([['p1', 'p2']])
  })

  it('packs the columns in the order they are read back', async () => {
    db.query.mockResolvedValue([])
    await readWeeklyResults(['p1'])
    expect([...asked().sql.matchAll(/json_agg\("?(\w+)"?\)/g)].map((m) => m[1]))
      .toEqual(['week', 'rosterId', 'matchupId', 'pointsFor', 'pointsAgainst', 'win'])
  })
})

describe('readMatchupFacts', () => {
  it('turns each league-season back into one row per game', async () => {
    db.query.mockResolvedValue([{ leagueId: 'L1', season: null, packed: '[[3,4],["1","2"],["2","1"],[80,90.5],[70.25,0]]' }])
    expect(await readMatchupFacts(['L1'])).toEqual([
      { leagueId: 'L1', season: null, weekOrPeriod: 3, teamA: '1', teamB: '2', scoreA: 80, scoreB: 70.25 },
      { leagueId: 'L1', season: null, weekOrPeriod: 4, teamA: '2', teamB: '1', scoreA: 90.5, scoreB: 0 },
    ])
    expect([...asked().sql.matchAll(/json_agg\("?(\w+)"?\)/g)].map((m) => m[1]))
      .toEqual(['weekOrPeriod', 'teamA', 'teamB', 'scoreA', 'scoreB'])
  })
})

it('asks nothing for no leagues, and lets a failed read fail', async () => {
  expect(await readWeeklyResults([])).toEqual([])
  expect(await readMatchupFacts([])).toEqual([])
  expect(db.query).not.toHaveBeenCalled()
  db.query.mockRejectedValue(new Error('down'))
  await expect(readWeeklyResults(['p1'])).rejects.toThrow('down')
  await expect(readMatchupFacts(['L1'])).rejects.toThrow('down')
})
