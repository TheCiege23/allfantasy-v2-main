import { corroboratedOwners } from '@/lib/league-import/sleeper/SleeperOwnerEvidence'
import { historyDigest, tradesMatch, weekMatches } from '@/lib/league-import/sleeper/SleeperHistoryVerification'
import { readBackfillOutcome } from '@/lib/league-import/backfillOutcome'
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

describe('automatic history checks', () => {
  it('preserves cut teams in scores without inventing lineups or hiding temporary gaps', () => {
    const source = { ...league, name: 'Guillotine' }
    const empty = { ...team(2, 0), players: [], starters: [] }
    const weeks = [{ week: 1, matchups: [team(1, 12), team(2, 5)] },
      { week: 2, matchups: [team(1, 8), empty] }]
    expect(buildWeeklyArchive(source, weeks)).toMatchObject({ issues: [], games: expect.any(Array) })
    expect(buildWeeklyArchive(source, weeks).snapshots).toHaveLength(3)
    expect(buildWeeklyArchive(source, [...weeks, { week: 3, matchups: weeks[0].matchups }]).issues).toHaveLength(1)
    expect(buildWeeklyArchive(league, weeks).issues).toHaveLength(1)
  })

  it('retains a consolation round after several weeks of cuts', () => {
    const weeks = [1, 2, 3, 4, 5].map(week => ({
      week, matchups: [1, 2, 3, 4].map(id => id >= week || week === 5 ? team(id, 9) :
        { ...team(id, 0), players: [], starters: [] }),
    }))
    const result = buildWeeklyArchive({ ...league, total_rosters: 4, settings: {} }, weeks)
    expect(result.issues).toEqual([])
    expect(result.games).toHaveLength(20)
    expect(result.snapshots.filter(s => s.week === 5)).toHaveLength(4)
  })

  it('rejects stale checksums and missing manager trades even at equal counts', () => {
    const row = { standingHash: 'table', managerHash: 'pairs', ext: 'x', season: 2024, teams: 2, standings: 2, scores: 2, players: 2,
      hs: 's', hp: 'p', hl: 'l', ht: 't', ha: 'a', weeks: { id: 'x', hs: 's', hp: 'p', hl: 'l' },
      proof: { standingHash: 'table', managerHash: 'pairs', id: 'x', ht: 't', ha: 'a', teams: 2, unresolved: 0 } }
    expect(historyDigest(['2', '1'])).toBe(historyDigest(['1', '2']))
    expect(weekMatches(row, 'x')).toBe(true)
    expect(weekMatches({ ...row, hl: 'changed' }, 'x')).toBe(false)
    expect(tradesMatch(row, 'x')).toBe(true)
    expect(tradesMatch({ ...row, managerHash: 'one side removed' }, 'x')).toBe(false)
    expect(tradesMatch({ ...row, ha: '' }, 'x')).toBe(false)
    expect(tradesMatch({ ...row, standings: 1 }, 'x')).toBe(false)
  })

  it('requires independent manager evidence and refuses conflicts', () => {
    const moves = ['a', 'b'].map(transaction_id => ({ type: 'waiver', creator: 'u', transaction_id,
      status: 'complete', roster_ids: [8] } as SleeperTransaction))
    const draft = [{ order: { u: 2 }, picks: [1, 2].map(() => ({ roster_id: 8, draft_slot: 2, picked_by: 'u' })) }]
    expect(corroboratedOwners(new Map(), moves, draft).get('8')).toBe('u')
    const trades = moves.map((m, i) => ({ ...m, type: 'trade' as const, roster_ids: [8, i + 1] }))
    expect(corroboratedOwners(new Map(), trades, draft).get('8')).toBe('u')
    expect(corroboratedOwners(new Map(), [trades[0]], draft).size).toBe(0)
    expect(corroboratedOwners(new Map(), moves, []).size).toBe(0)
    expect(corroboratedOwners(new Map(), [...moves, { ...moves[0], creator: 'v' }], draft).size).toBe(0)
  })

  it.each(['partial', 'source_unavailable'])('retains explicit %s outcomes', historyStatus => {
    expect(readBackfillOutcome({ historyStatus, backfill: { success: false } }).status).toBe(historyStatus)
  })
})

it('counts only consecutive post-cut placeholders in Guilly leagues', () => {
  const first = { week: 1, matchups: [team(1, 12), team(2, 3)] }
  const last = { week: 2, matchups: [team(1, 7), { ...team(2, 0), players: ['0'], starters: ['0'] }] }
  const source = { ...league, name: 'BB Guilly League!' }
  const archive = buildWeeklyArchive(source, [first, last])
  expect(archive.eliminatedSlots).toBe(1)
  expect(archive.snapshots).toHaveLength(3)
  expect(archive.issues).toEqual([])
  const temporary = buildWeeklyArchive(source, [first, last, { ...first, week: 3 }])
  expect(temporary.eliminatedSlots).toBe(0)
  expect(temporary.issues).toHaveLength(1)
})

it('corroborates reassigned draft slots from actual player overlap and settled claims', () => {
  const claim = { type: 'waiver', creator: 'u', status: 'complete', transaction_id: 'x', roster_ids: [8] } as SleeperTransaction
  const opening = [{ roster_id: 8, players: ['1', '2', '3', '4'] }]
  const draft = [{ order: { u: 5 }, picks: ['1', '2', '3'].map(player_id =>
    ({ roster_id: 2, picked_by: 'u', draft_slot: 5, player_id })) }]
  const infer = (moves: SleeperTransaction[], owners = new Map<string, string>()) =>
    corroboratedOwners(owners, moves, draft, opening).get('8')
  expect(infer([claim])).toBe('u')
  expect(infer([])).toBeUndefined()
  expect(infer([claim], new Map([['2', 'u']]))).toBeUndefined()
  expect(infer([claim, { ...claim, creator: 'other' }])).toBeUndefined()
  expect(infer([claim, { ...claim, roster_ids: [7] }])).toBeUndefined()
  expect(infer([{ ...claim, status: 'failed' }])).toBeUndefined()
  expect(corroboratedOwners(new Map(), [claim], draft, []).size).toBe(0)
})
