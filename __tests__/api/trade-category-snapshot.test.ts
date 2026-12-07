import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getTradeCategorySnapshot, saveTradeCategorySnapshot } from '@/lib/decision-os/trade/categorySnapshotRequest'

const db = vi.hoisted(() => ({
  session: vi.fn(), member: vi.fn(), teams: vi.fn(), read: vi.fn(), write: vi.fn(),
}))
vi.mock('next-auth', () => ({ getServerSession: db.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league/league-access', () => ({ assertLeagueMember: db.member }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => ({ success: true }) }))
vi.mock('@/lib/prisma', () => ({ prisma: { leagueTeam: { findMany: db.teams }, sportsDataCache: { findUnique: db.read, upsert: db.write } } }))

const league = { id: 'same-league', platform: 'fantrax', platformLeagueId: 'original-source', sport: 'MLB', season: 2026,
  leagueSize: 2, starters: ['OF'], settings: { fantrax_settings: { scoringSystem: { type: 'ROTISSERIE',
    scoringCategorySettings: [{ configs: [{ scoringCategory: { id: '42', name: 'Home Runs', shortName: 'HR' } }] }],
  } } } }
const request = (body?: unknown) => new NextRequest('https://example.test/api/league/trades-panel?mode=category-snapshot&leagueId=' + league.id,
  body == null ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const snapshot = () => ({ leagueId: league.id, platform: league.platform, season: league.season, asOf: new Date().toISOString(),
  totals: { first: { hr: 12 }, second: { hr: 14 } } })

describe('manager-supplied league data', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.session.mockResolvedValue({ user: { id: 'viewer' } })
    db.member.mockResolvedValue({ ok: true, league })
    db.teams.mockResolvedValue([{ externalId: 'first', teamName: 'First' }, { externalId: 'second', teamName: 'Second' }])
    db.read.mockResolvedValue(null)
    db.write.mockResolvedValue({})
  })

  it('rejects nonmembers before accessing private snapshots', async () => {
    db.member.mockResolvedValue({ ok: false, status: 403 })
    expect((await getTradeCategorySnapshot(request())).status).toBe(403)
    expect((await saveTradeCategorySnapshot(request(snapshot()))).status).toBe(403)
    expect(db.read).not.toHaveBeenCalled()
    expect(db.write).not.toHaveBeenCalled()
  })

  it('saves snapshots under the authenticated viewer and exact source league', async () => {
    const data = snapshot()
    expect((await saveTradeCategorySnapshot(request(data))).status).toBe(200)
    expect(db.write).toHaveBeenCalledWith(expect.objectContaining({
      where: { cacheKey: 'trade-category-upload:viewer:same-league' },
      create: expect.objectContaining({ data: { sourceLeagueId: 'original-source', snapshot: data } }),
    }))
  })

  it('stops using snapshots if the league is linked to a different host league', async () => {
    db.read.mockResolvedValue({ data: { sourceLeagueId: 'replaced-source', snapshot: snapshot() }, expiresAt: new Date(Date.now() + 60_000) })
    const response = await getTradeCategorySnapshot(request())
    expect(response.headers.get('Cache-Control')).toContain('no-store')
    expect(await response.json()).toMatchObject({ template: { format: 'roto', statFields: ['hr'] }, snapshot: null })
  })
})
