import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ seasons: [] as any[], matchups: [] as any[], playoff: [] as any[], rounds: [] as any[], wheres: [] as any[] }))
const reads = vi.hoisted(() => ({ tags: vi.fn(), detail: vi.fn() }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    redraftSeason: { findMany: vi.fn(async () => db.seasons) },
    redraftMatchup: { findMany: vi.fn(async ({ where }: any) => { db.wheres.push(where); return db.matchups }) },
    redraftPlayoffMatchup: { findMany: vi.fn(async () => db.playoff) },
    redraftPlayoffRound: { findMany: vi.fn(async () => db.rounds) },
  },
}))
vi.mock('@/lib/core-app/matchupExtras', () => ({ loadPlayerStatusTags: reads.tags, getMatchupDetail: reads.detail }))

import { loadNativeDynastyExtras } from '@/server/services/nativeDynastyMatchupExtras'

const player = (rosterId: string, playerId: string, slot: string) => ({ rosterId, playerId, name: `P${playerId}`, position: 'RB', team: 'CLE', slot, imageUrl: null })
const args = (over: Record<string, unknown> = {}) => ({
  league: { id: 'L', sport: 'NFL', settings: {}, platform: 'allfantasy' },
  viewerUserId: 'u1',
  season: 2026,
  week: 8,
  game: null,
  mine: { id: 'r26a', ownerId: 'u1', teamName: 'Mine' },
  theirs: { id: 'r26b', ownerId: 'u2', teamName: 'Theirs' },
  starters: [],
  roster: [player('r26a', '1', 'ir'), player('r26b', '2', 'ir'), player('r26a', '3', 'taxi'), player('r26a', '4', 'devy')],
  ...over,
})

beforeEach(() => {
  db.wheres = []
  db.seasons = [
    { id: 's26', season: 2026, playoffStartWeek: 15, rosters: [{ id: 'r26a', ownerId: 'u1' }, { id: 'r26b', ownerId: 'u2' }] },
    { id: 's25', season: 2025, playoffStartWeek: 15, rosters: [{ id: 'r25a', ownerId: 'u1' }, { id: 'r25b', ownerId: 'u2' }] },
    // Someone else ran that team in 2024: not this rivalry.
    { id: 's24', season: 2024, playoffStartWeek: 15, rosters: [{ id: 'r24a', ownerId: 'u1' }] },
  ]
  db.matchups = [
    { seasonId: 's26', week: 2, homeRosterId: 'r26b', homeScore: 90, awayScore: 100 },
    { seasonId: 's25', week: 5, homeRosterId: 'r25a', homeScore: 70, awayScore: 80 },
  ]
  db.playoff = [{ seasonId: 's25', homeRosterId: 'r25b', homeScore: 101, awayScore: 120, round: { roundNumber: 2 } }]
  db.rounds = [1, 2, 3].map((roundNumber) => ({ seasonId: 's25', roundNumber }))
  reads.tags.mockReset().mockResolvedValue(new Map([['1', { code: 'IR', detail: 'Knee' }]]))
  reads.detail.mockReset().mockResolvedValue(null)
})

describe('a dynasty league hosted on AllFantasy', () => {
  it('shows each team’s injured reserve and taxi, and never a devy player as either', async () => {
    const { reserve } = await loadNativeDynastyExtras(args() as never)
    expect(reserve.you.ir.map((p) => [p.name, p.status?.code])).toEqual([['P1', 'IR']])
    expect(reserve.opponent.ir.map((p) => p.name)).toEqual(['P2'])
    expect(reserve.you.taxi.map((p) => p.name)).toEqual(['P3'])
  })

  it('builds the history by manager across seasons, with the playoff meeting in its week', async () => {
    const { series } = await loadNativeDynastyExtras(args() as never)
    expect(series?.seasons.map((s) => [s.season, s.wins, s.losses])).toEqual([[2026, 1, 0], [2025, 1, 1]])
    expect(series?.seasons[1]!.games[0]).toEqual({ season: 2025, week: 16, you: 120, them: 101, playoff: true })
    expect(db.wheres[0].OR.map((o: any) => o.seasonId)).not.toContain('s24')
  })

  it('keeps the matchup when the injury read fails', async () => {
    reads.tags.mockRejectedValue(new Error('down'))
    const { reserve, statuses } = await loadNativeDynastyExtras(args() as never)
    expect(statuses.size).toBe(0)
    expect(reserve.you.ir).toHaveLength(1)
  })

  it('a switched league uses the preview’s history, and only for the same opponent', async () => {
    const detail = (teamName: string) => ({ teams: { available: true, data: { opponent: { teamName } } }, series: { wins: 9 } })
    const league = { id: 'L', sport: 'NFL', settings: {}, platform: 'sleeper' }
    reads.detail.mockResolvedValue(detail('theirs'))
    expect((await loadNativeDynastyExtras(args({ league }) as never)).series).toEqual({ wins: 9 })
    reads.detail.mockResolvedValue(detail('Somebody Else'))
    expect((await loadNativeDynastyExtras(args({ league }) as never)).series).toBeNull()
  })
})
