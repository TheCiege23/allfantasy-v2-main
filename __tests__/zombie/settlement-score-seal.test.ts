import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  season: vi.fn(), matches: vi.fn(), rescore: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: {
  redraftSeason: { findFirst: m.season }, redraftMatchup: { findMany: m.matches },
} }))
vi.mock('@/lib/redraft/scoringEngine', () => ({ updateMatchupScores: m.rescore }))

import { refreshItemScores } from '@/lib/zombie/beta2025ItemService'

function final(id: string) {
  return {
    id, status: 'final',
    lineupSnapshots: {
      redraftScoring: { isComplete: true, finalizedAt: '2026-12-16T04:09:34Z', missingPlayerIds: [] as string[] },
      zombieItems: { policy: 'beta_2025', home: { frozen: true }, away: { frozen: true } },
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  m.season.mockResolvedValue({ id: 'season' })
})

describe('Zombie settlement respects the redraft seal', () => {
  it('leaves both frozen final games closed through repeated settlement preparation', async () => {
    const rows = [final('a'), final('b')]
    m.matches.mockResolvedValue(rows)
    m.rescore.mockImplementation(async (id: string) => { rows.find(row => row.id === id)!.status = 'active' })
    await refreshItemScores('L', 14, 2026)
    await refreshItemScores('L', 14, 2026)
    expect(m.season).toHaveBeenCalledWith({ where: { leagueId: 'L', season: 2026 }, select: { id: true } })
    expect(m.matches.mock.calls[0][0].where).toEqual({
      leagueId: 'L', seasonId: 'season', week: 14, awayRosterId: { not: null },
    })
    expect(m.rescore).not.toHaveBeenCalled()
    expect(rows.map(r => r.status)).toEqual(['final', 'final'])
  })

  it('retains normal score refresh for unsealed games or incomplete receipts', async () => {
    const rows = ['closed', 'open', 'incomplete', 'missing', 'unfrozen', 'legacy', 'undated'].map(final)
    rows[1].status = 'active'
    rows[2].lineupSnapshots.redraftScoring.isComplete = false
    rows[3].lineupSnapshots.redraftScoring.missingPlayerIds.push('unscored')
    rows[4].lineupSnapshots.zombieItems.away.frozen = false
    rows[5].lineupSnapshots.zombieItems.policy = 'legacy'
    rows[6].lineupSnapshots.redraftScoring.finalizedAt = 'unknown'
    m.matches.mockResolvedValue([...rows, { id: 'blank', status: 'final', lineupSnapshots: null }])
    m.rescore.mockResolvedValue(null)
    await refreshItemScores('L', 14, 2026)
    expect(m.rescore.mock.calls.map(c => c[0])).toEqual([...rows.slice(1).map(r => r.id), 'blank'])
  })

  it('refreshes open games but protects seals on command retries and refuses an unknown settlement season', async () => {
    m.matches.mockResolvedValue([final('closed'), { ...final('explicit'), status: 'active' }])
    m.rescore.mockResolvedValue(null)
    await refreshItemScores('L', 14)
    expect(m.rescore).toHaveBeenCalledExactlyOnceWith('explicit')
    m.season.mockResolvedValue(null)
    await expect(refreshItemScores('L', 14, 2026)).rejects.toThrow('ZOMBIE_ITEMS_MISSING_SEASON')
    expect(m.matches).toHaveBeenCalledTimes(1)
  })
})
