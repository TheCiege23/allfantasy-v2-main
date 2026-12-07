import type { PrismaClient } from '@prisma/client'
import { describe, expect, it, vi } from 'vitest'
import { readRiScheduleWindow, type ScheduleGame } from '@/lib/sports-data/riScheduleCache'
import { loadSeasonSoccerPeriod } from '@/lib/tournament/seasonSoccerScores'

vi.mock('@/lib/sports-data/riScheduleCache', () => ({ readRiScheduleWindow: vi.fn() }))

const startsAt = new Date('2026-10-02T16:00:00Z')
const kickoff = '2026-10-03T17:00:00Z'
function match(gameId: string, changes: Partial<ScheduleGame> = {}): ScheduleGame {
  return { gameId, day: '2026-10-03', startTime: kickoff, status: 'completed', seasonType: 'regular',
    competition: 'EPL', eventName: null, replacedBy: null, homeTeam: 'AVL', awayTeam: 'FUL',
    homeTeamId: '9', awayTeamId: '21', ...changes }
}
const period = { players: [], startsAt, endsAt: new Date('2026-10-07T16:00:00Z'),
  now: new Date('2026-10-08T16:00:00Z'), minimumGames: 1, soccer: {
    competition: 'EPL' as const, regularSeasonStartsAt: '2026-08-01T16:00:00Z', regularSeasonEndsAt: '2027-06-01T16:00:00Z',
    assignments: [{ gameId: 'original', startsAt: kickoff, period: 2 }],
  } }

describe('soccer tournament fixture identity', () => {
  it.each([
    ['an unlinked second match', [match('original'), match('unlinked')]],
    ['a replacement with different clubs', [
      match('original', { status: 'replaced', replacedBy: 'replacement' }),
      match('replacement', { awayTeam: 'BHA', awayTeamId: '45' }),
    ]],
    ['a circular replacement chain', [
      match('original', { status: 'replaced', replacedBy: 'replacement' }),
      match('replacement', { status: 'replaced', replacedBy: 'original' }),
    ]],
  ])('keeps scoring open with %s', async (_label, schedule) => {
    vi.mocked(readRiScheduleWindow).mockResolvedValue(schedule)
    const findMany = vi.fn()
    const db = { playerGameStat: { findMany } } as unknown as PrismaClient
    const result = await loadSeasonSoccerPeriod(db, 2026, 2, period)
    expect(result).toMatchObject({ slateFinal: false, correctionsReady: false, contributions: [] })
    expect(findMany).not.toHaveBeenCalled()
  })
})
