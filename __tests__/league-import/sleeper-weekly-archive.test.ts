import { describe, expect, it, vi } from 'vitest'
import type { SleeperLeague, SleeperMatchup, SleeperTransaction } from '@/lib/sleeper-client'
import { buildWeeklyArchive, hasWeeklyArchive, publishSleeperCoverage } from '@/lib/league-import/sleeper/SleeperWeeklyArchive'
import { normalizeSleeperTrades } from '@/lib/dynasty-import/sleeper-historical'

const { findMany, execute } = vi.hoisted(() => ({ findMany: vi.fn(), execute: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { leagueDynastySeason: { findMany }, $executeRaw: execute } }))

const league = { league_id: 'old', status: 'complete', season: '2023', total_rosters: 2,
  settings: { playoff_week_start: 2 } } as SleeperLeague
const team = (roster_id: number, points: number, matchup_id = 1): SleeperMatchup => ({
  roster_id, matchup_id, points, players: ['a', 'b', '0'], starters: ['b', '0'],
  starters_points: [], players_points: {},
})

describe('Sleeper weekly history', () => {
  it('pairs by matchup, respects zero overrides and keeps the historical bench', () => {
    const result = buildWeeklyArchive(league, [
      { week: 1, matchups: [team(2, 12), { ...team(1, 20), custom_points: 0 }] },
      { week: 2, matchups: [team(2, 4, 0)] },
      { week: 3, matchups: [team(2, 0), team(1, 0)] },
    ])
    expect(result.issues).toEqual([])
    expect(result.games).toHaveLength(3)
    expect(result.games[0]).toMatchObject({ pointsAgainst: 0, win: 1 })
    expect(result.games[1]).toMatchObject({ pointsFor: 0, pointsAgainst: 12, win: 0 })
    expect(result.games[2]).toMatchObject({ matchupId: null, win: 0 })
    expect(result.snapshots[0].bench.map(p => p.id)).toEqual(['a'])
    expect(result.snapshots[0].starters.map(p => p.id)).toEqual(['b'])
  })

  it('does not invent a weekly lineup for an empty playoff bye', () => {
    const bye = { ...team(1, 0, 0), players: [], starters: [] }
    const result = buildWeeklyArchive(league, [
      { week: 1, matchups: [team(1, 11), team(2, 9)] },
      { week: 2, matchups: [bye, team(2, 4, 0)] },
    ])
    expect(result.issues).toEqual([])
    expect(result.snapshots).toHaveLength(3)
    expect(result.games.find(g => g.week === 2 && g.rosterId === '1')?.win).toBe(0)
  })

  it('leaves missing weeks, lineups and incomplete rosters retryable', () => {
    expect(buildWeeklyArchive(league, []).issues).toContain('missing week 1')
    expect(buildWeeklyArchive(league, [{ week: 1, matchups: [team(1, 10)] }]).games).toEqual([])
    const partial = buildWeeklyArchive(league, [{ week: 1,
      matchups: [team(1, 10), { ...team(2, 11), players: [] }] }])
    expect(partial.issues).toHaveLength(1)
    expect(partial.snapshots).toHaveLength(1)
    expect(hasWeeklyArchive({ status: 'complete' }, 'old')).toBe(false)
    expect(hasWeeklyArchive({ sleeperWeeksV1: { id: 'other', complete: true } }, 'old')).toBe(false)
  })

  it('counts completed trades once across feeds and excludes other moves', () => {
    const tx = { type: 'trade', transaction_id: 'x', roster_ids: [1, 2], status: 'complete',
      created: 100 } as SleeperTransaction
    const trades = normalizeSleeperTrades(2023, [
      { week: 1, transactions: [tx, { ...tx, transaction_id: 'y', type: 'waiver' }] },
      { week: 2, transactions: [tx, { ...tx, transaction_id: 'z', status: 'failed' }] },
    ])
    expect(trades.map(t => t.transactionId)).toEqual(['x'])
  })

  it('requires every linked season before reporting full coverage', async () => {
    const archive = new Map([['old', { status: 'complete', season: 2023 }]])
    findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{
      season: 2023, platformLeagueId: 'old', metadata: { sleeperTradeScanV1: 'old', completedTrades: 3,
        sleeperWeeksV1: { id: 'old', snapshots: 28, complete: true } },
    }])
    expect(await publishSleeperCoverage('internal', archive, true)).toBe(false)
    expect(await publishSleeperCoverage('internal', archive, true)).toBe(true)
    expect(execute).toHaveBeenLastCalledWith(expect.anything(), JSON.stringify({ state: 'full', count: 28 }),
      JSON.stringify({ state: 'full', count: 3 }), JSON.stringify({ state: 'full', count: 0 }), 'internal')
  })
})
