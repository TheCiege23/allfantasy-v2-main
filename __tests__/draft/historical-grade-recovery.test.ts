import { describe, expect, it, vi } from 'vitest'
import { replayHistoricalBoard, summarizeRecovery, type HistoricalBoard } from '@/lib/post-draft-manager-ranking/historicalReplay'
import { getBestDraftGradesLeaderboard } from '@/lib/platform-leaderboards/PlatformLeaderboardsService'
import { upsertDraftGrades } from '@/lib/rankings-engine/draft-grades'

const db = vi.hoisted(() => ({
  adp: vi.fn(() => { throw Error('current ADP cannot enter a historical replay') }),
  grades: vi.fn(), upsert: vi.fn(), teams: vi.fn(),
}))
vi.mock('@/lib/ai-adp-engine', () => ({ getAiAdpForLeague: db.adp }))
vi.mock('@/lib/rankings-engine/v2-adapter', () => ({ getV2Rankings: vi.fn() }))
vi.mock('@/lib/prisma', () => {
  const draftGrade = { findMany: db.grades, upsert: db.upsert }
  return { prisma: {
    draftGrade, $transaction: (fn: (tx: unknown) => unknown) => fn({ draftGrade }),
    league: { findMany: async () => [{ id: 'L' }] },
    roster: { findMany: db.teams }, leagueTeam: { findMany: async () => [] },
    appUser: { findMany: async () => [] }, userProfile: { findMany: async () => [] },
  } }
})

function board(): HistoricalBoard {
  return {
    fingerprint: 'f'.repeat(32), sport: 'NFL', season: '2026', teams: 2, rounds: 3, format: 'snake',
    picks: [[1,'TE',null,10],[2,'TE',null,2],[2,'RB',null,3],[1,'RB',null,4],[1,'QB',null,null],[2,'QB',null,1]],
    previous: [[2,2,'C',50,false],[1,1,'A',90,true]],
  }
}

describe('historical draft grades', () => {
  it('replays by slot from the recorded ranks, preserving neutral picks and measuring rank changes', async () => {
    const input = board()
    const result = await replayHistoricalBoard(input)
    expect(result[0]).toMatchObject({ slot: 2, best: 6, worst: null, deltas: [0,0,5], metrics: { rank: 1 } })
    expect(result[1]).toMatchObject({ slot: 1, best: null, worst: 1, deltas: [-9,0,0] })
    expect(summarizeRecovery(result)).toMatchObject({ rows: 2, boards: 1, leadersChanged: 1, ranksChanged: 2 })
    expect(db.adp).not.toHaveBeenCalled()
    expect(input).toEqual(board())
    expect(await replayHistoricalBoard(input)).toEqual(result)
    expect(summarizeRecovery([]).rows).toBe(0)
  })

  it('rejects partial boards, duplicate slots or ranks, unsupported formats and invalid market data', async () => {
    for (const mutate of [
      (b: HistoricalBoard) => b.picks.pop(),
      (b: HistoricalBoard) => { b.picks[0]![0] = 2 },
      (b: HistoricalBoard) => { b.previous[0]![1] = 1 },
      (b: HistoricalBoard) => { b.format = 'auction' as HistoricalBoard['format'] },
      (b: HistoricalBoard) => { b.picks[0]![3] = NaN },
      (b: HistoricalBoard) => { b.picks.forEach(p => { if (p[0] === 1) p[3] = null }) },
    ]) {
      const input = board()
      mutate(input)
      await expect(replayHistoricalBoard(input)).rejects.toThrow()
    }
  })

  it('keeps placeholders off the platform board and uses the latest grade by season', async () => {
    const owners = ['owner','open-slot-L-1','ai-manager-1','orphan-1','open-slot-L-2']
    db.teams.mockResolvedValueOnce(owners.map((id, i) => ({
      leagueId: 'L', id: String(i), platformUserId: id, managerUserId: i === 4 ? 'claimed' : null,
    })))
    db.grades.mockResolvedValueOnce([
      ...owners.map((_,i) => ({ leagueId: 'L', rosterId: String(i), score: 70, grade: 'B+' })),
      { leagueId: 'L', rosterId: '0', score: 90, grade: 'A' },
    ])
    const board = await getBestDraftGradesLeaderboard({})
    expect(db.grades).toHaveBeenCalledWith(expect.objectContaining({
      orderBy: [{ season: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    }))
    expect(board.entries.map(row => row.managerId)).toEqual(['owner','claimed'])
    expect(board.entries[0]).toMatchObject({ value: 80, extra: { count: 2, grade: 'A' } })
  })

  it('keeps the legacy percentile writer out of seasons with saved pick grades', async () => {
    const args = { leagueId: 'L', season: '2026', grades: [{ rosterId: '1', grade: 'D', score: 15, breakdown: {} }] }
    db.grades.mockResolvedValueOnce([{ breakdown: { picks: [{ overall: 1 }] } }])
    expect(await upsertDraftGrades(args)).toBe(false)
    expect(db.upsert).not.toHaveBeenCalled()
    db.grades.mockResolvedValueOnce([{ breakdown: { composite: 1 } }])
    expect(await upsertDraftGrades(args)).toBe(true)
    expect(db.upsert).toHaveBeenCalledTimes(1)
  })
})
