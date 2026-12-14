// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'

// This exercises the actual importer. Only run in a disposable local database.
it.skipIf(process.env.PHASE11_LOCAL_DB !== '1')('archives a fresh import, owner correction and forced refresh independently', async () => {
  const url = new URL(process.env.TEST_DATABASE_URL!)
  expect(url.hostname).toBe('127.0.0.1')
  expect(url.pathname).toBe('/phase11_test')
  expect(process.env.DATABASE_URL).toBe(url.href)
  expect(process.env.DIRECT_URL).toBe(url.href)
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Offline fixture') }))
  const { prisma } = await import('@/lib/prisma')
  const { SleeperAdapter } = await import('@/lib/league-import/adapters/sleeper/SleeperAdapter')
  const { buildCanonicalImportBundle } = await import('@/lib/league-import/canonicalImportNormalizer')
  const { persistImportWithCanonicalAudit } = await import('@/lib/league-import/importPersistenceService')
  const { loadImportAt } = await import('@/lib/core/data/archive')
  const { confirmLeagueType } = await import('@/lib/career/leagueTypeConfirmation')
  try {
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, update: {},
      create: { id: 'allfantasy', slug: 'allfantasy', name: 'Offline tenant' } })
    const key = randomUUID()
    const { id: userId } = await prisma.appUser.create({ data: { username: 'qa' + key.slice(0, 12) } })
    const save = async (season: number, points: number, force = false) => {
      const normalized = await SleeperAdapter.normalize({
        league: { league_id: key + season, name: 'Offline League', sport: 'nfl', season: String(season),
          total_rosters: 4, roster_positions: ['QB', 'BN'], scoring_settings: { rec: points },
          settings: { type: 0, playoff_teams: 2, num_teams: 4 } },
        users: [1, 2, 3, 4].map(i => ({ user_id: String(i), username: 'Manager' + i })),
        rosters: [1, 2, 3, 4].map(i => ({ roster_id: i, owner_id: String(i), players: [key + i], starters: [key + i] })),
      })
      return persistImportWithCanonicalAudit({
        userId, provider: 'sleeper', normalized, canonical: buildCanonicalImportBundle(normalized),
        importerSourceManagerId: '1', allowUpdateExisting: force,
      })
    }
    const first = await save(2026, 1)
    const leagueId = first.persisted.league.id
    const read = (asOf: Date, owner = userId, season = 2026) => loadImportAt({ leagueId, userId: owner, season, asOf })
    const cutoff = new Date()
    const initial = await read(cutoff)
    expect(initial?.rosters).toHaveLength(4)
    expect(initial?.players).toHaveLength(4)
    expect(await prisma.playerIdReviewItem.count({
      where: { platform: 'sleeper', sport: 'NFL', providerPlayerId: { startsWith: key }, status: 'open' },
    })).toBe(4)
    expect(await read(cutoff, 'other')).toBeNull()
    expect(await read(cutoff, userId, 2025)).toBeNull()
    expect((await save(2026, 1)).skipped).toBe(true)
    expect((await confirmLeagueType({ leagueId, userId, type: 'dynasty' })).ok).toBe(true)
    expect((await read(new Date()))?.confirmation).toBeTruthy()
    const next = await save(2026, 0.5, true)
    expect(next.persisted.league.id).toBe(leagueId)
    expect(next.skipped).toBe(false)
    const updated = await read(new Date())
    expect(updated).toBeTruthy()
    expect(updated?.rulesVersion).not.toEqual(initial?.rulesVersion)
    expect(updated?.confirmation).toBeTruthy()
    expect(await read(cutoff)).toEqual(initial)
    const otherSeason = await save(2025, 1)
    expect(otherSeason.persisted.league.id).not.toBe(leagueId)
    expect((await loadImportAt({ userId, leagueId: otherSeason.persisted.league.id,
      season: 2025, asOf: new Date() }))?.rules.season).toBe(2025)
  } finally {
    vi.unstubAllGlobals()
    await prisma.$disconnect()
  }
}, 90_000)
