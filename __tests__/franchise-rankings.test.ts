import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CareerLedgerRow } from '@/lib/rank/careerLedger'
import { aggregateCareerForManager } from '@/lib/gm-economy/CareerProgressionAggregator'
import { franchiseRecord } from '@/lib/gm-economy/ledgerProfiles'
import {
  getHighestWinPctLeaderboard, getMostChampionshipsLeaderboard,
} from '@/lib/platform-leaderboards/PlatformLeaderboardsService'

const load = vi.hoisted(() => vi.fn())
vi.mock('@/lib/core-app/rankingsCommunity', () => ({ loadCommunity: load }))
const db = vi.hoisted(() => ({ account: vi.fn(), ledger: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { appUser: { findUnique: db.account } } }))
vi.mock('@/lib/rank/careerLedger', () => ({ loadCareerLedger: db.ledger }))

function season(userId: string, league: string, changes: Partial<CareerLedgerRow> = {}): CareerLedgerRow {
  return {
    userId, key: 'sleeper:' + league + ':2025', platform: 'sleeper', providerLeagueId: league,
    season: 2025, wins: 3, losses: 1, ties: 0, completed: true,
    madePlayoffs: false, wonChampionship: false, ...changes,
  } as CareerLedgerRow
}

function career(userId: string, count: number) {
  return Array.from({ length: count }, (_, i) => season(userId, String(i)))
}

beforeEach(() => {
  load.mockReset()
  const a = career('a', 5)
  const b = career('b', 5)
  const c = career('c', 4)
  const d = career('d', 5)
  const e = career('e', 5)
  a[0]!.wonChampionship = true
  b[0]!.wonChampionship = true
  c.push(season('c', '0', { season: 2024, key: 'sleeper:0:2024' }))
  d.forEach(r => { r.wins = 0 })
  e.forEach(r => { r.wins = r.losses = 0 })
  load.mockResolvedValue({
    profiles: ['a','b','c','d','e'].map(userId => ({ userId, username: userId, displayName: 'Manager ' + userId })),
    rowsByUser: new Map([['b', b], ['a', a], ['c', c], ['d', d], ['e', e], ['missing', career('missing', 5)]]),
    computedAt: '2026-12-18T00:00:00Z',
  })
})

describe('ledger-backed franchise profiles', () => {
  it('uses app account evidence for an explicit GM refresh even when provider IDs differ', async () => {
    db.account.mockResolvedValueOnce({ id: 'a' })
    db.ledger.mockResolvedValueOnce([season('a', 'x', { wonChampionship: true })])
    expect(await aggregateCareerForManager('a')).toMatchObject({ managerId: 'a', championshipCount: 1 })
    expect(db.ledger).toHaveBeenCalledWith(['a'])
  })

  it('does not replace a GM profile from a missing account ledger or a placeholder', async () => {
    db.account.mockResolvedValueOnce({ id: 'a' })
    db.ledger.mockResolvedValueOnce([])
    expect(await aggregateCareerForManager('a')).toBeNull()
    expect(await aggregateCareerForManager('open-slot-4')).toBeNull()
  })

  it('deduplicates provider seasons, checks ownership and skips unplayed or invalid rows', () => {
    const title = season('a', '1', { wonChampionship: true })
    const input = [title, title, season('b', '2'), season('a', '3', { wins: -1 }),
      season('a', '4', { wins: 0, losses: 0 }), season('a', '5', { wonChampionship: true, completed: false })]
    const r = franchiseRecord('a', input)!
    expect(r.profile).toMatchObject({ championshipCount: 1, totalLeaguesPlayed: 2,
      totalCareerSeasons: 2, playoffAppearances: 1, careerWinPercentage: .75 })
    expect(r.profile.gmPrestigeScore).toBeGreaterThan(0)
    expect(r.profile.franchiseValue).toBeGreaterThan(100)
  })

  it.each(['open-slot-L-1', 'orphan-12', 'ai-manager-5', 'allfantasy-system-league-owner'])(
    'excludes non-manager %s', id => expect(franchiseRecord(id, career(id, 5))).toBeNull(),
  )

  it('weights each game equally, gives ties half credit and counts a returning league only once', () => {
    const r = franchiseRecord('a', [season('a', '1'), season('a', '1', {
      season: 2024, key: 'sleeper:1:2024', wins: 0, losses: 5, ties: 1,
    })])!
    expect(r.leaguesWithGames).toBe(1)
    expect(r.profile.careerWinPercentage).toBeCloseTo(.35)
    expect(r.profile.totalCareerSeasons).toBe(2)
  })

  it('credits a confirmed survival title without manufacturing games', () => {
    const r = franchiseRecord('a', [season('a','1',{ wins: 0, losses: 0, wonChampionship: true })])!
    expect(r.profile.championshipCount).toBe(1)
    expect(r.leaguesWithGames).toBe(0)
  })

  it('limits only after qualification and uses a stable manager tie break', async () => {
    const board = await getMostChampionshipsLeaderboard({ limit: 1 })
    expect(board.total).toBe(2)
    expect(board.entries).toMatchObject([{ managerId: 'a', displayName: 'Manager a', rank: 1, value: 1, extra: { seasons: 5 } }])
  })

  it('counts only eligible managers including a real zero-win record', async () => {
    const board = await getHighestWinPctLeaderboard({})
    expect(board.total).toBe(3)
    expect(board.entries.map(r => [r.managerId, r.value])).toEqual([['a', 75], ['b', 75], ['d', 0]])
    expect(board.entries[0]?.extra).toEqual({ count: 5, wins: 15, losses: 5, ties: 0 })
    expect((await getHighestWinPctLeaderboard({ minGames: 4, limit: 1 })).total).toBe(4)
  })

  it('propagates failed reads so the UI can retry', async () => {
    load.mockRejectedValueOnce(new Error('offline'))
    await expect(getHighestWinPctLeaderboard({})).rejects.toThrow('offline')
  })
})
