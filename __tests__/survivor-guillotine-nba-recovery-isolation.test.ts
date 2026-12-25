import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** Production, 2026-12-24: one player the official box could not match failed the whole NBA run every 5 minutes. */
const tx = vi.hoisted(() => ({
  $executeRaw: vi.fn(), sportsGame: { findUnique: vi.fn(), update: vi.fn() },
  playerGameStat: { deleteMany: vi.fn(), findMany: vi.fn() },
}))
const db = vi.hoisted(() => ({
  sportsDataCache: { createMany: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn() },
  playerIdentityMap: { findMany: vi.fn() }, playerGameStat: { findMany: vi.fn() }, $transaction: vi.fn(),
}))
const deps = vi.hoisted(() => ({
  schedule: vi.fn(), primary: vi.fn(), health: vi.fn(), box: vi.fn(), write: vi.fn(), coverage: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/survivor-guillotine/providerCatalog', () => ({ syncSGProviderCatalog: vi.fn(async () => ({ skipped: true, players: 0 })) }))
vi.mock('@/lib/survivor-guillotine/providerSchedule', async original => ({
  ...await original<typeof import('@/lib/survivor-guillotine/providerSchedule')>(), syncSGProviderSchedule: deps.schedule,
}))
vi.mock('@/lib/survivor-guillotine/providerHealth', () => ({ saveSGProviderHealth: deps.health }))
vi.mock('@/lib/sports-data/survivorNbaGameLogs', () => ({ ingestRollingInsightsGameLogs: deps.primary }))
vi.mock('@/lib/sports-data/writeRiGameRows', () => ({ writeRiGameRows: deps.write }))
vi.mock('@/lib/workers/providers/officialNbaLive', () => ({ fetchOfficialNbaSchedule: vi.fn(), fetchOfficialNbaLiveBox: deps.box }))
vi.mock('@/lib/sports-data/statCoverage', async original => ({
  ...await original<typeof import('@/lib/sports-data/statCoverage')>(),
  pendingStatCorrectionDates: vi.fn(async () => []), writeStatCoverage: deps.coverage,
}))
import { ingestSGProviderData } from '@/lib/survivor-guillotine/providerIngestion'
import cle from '@/__tests__/fixtures/survivor-official-nba/cle-dal.json'
import mia from '@/__tests__/fixtures/survivor-official-nba/mia-det.json'
import identities from '@/__tests__/fixtures/survivor-official-nba/identities.json'

const boxes = [cle, mia]
const id = (box: typeof cle | typeof mia) => 'primary:' + box.game.gameId
const rows = boxes.map(box => ({ externalId: id(box), homeTeam: box.game.homeTeam.teamTricode, awayTeam: box.game.awayTeam.teamTricode,
  startTime: new Date(box.game.gameTimeUTC), week: 0, status: 'final', season: 2026 }))
const lastTip = Math.max(...rows.map(row => row.startTime.getTime())), firstTip = Math.min(...rows.map(row => row.startTime.getTime()))
const blocked = cle.game.homeTeam.players.find(p => p.played === '1')!
const HOUR = 3600_000

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  db.sportsDataCache.createMany.mockResolvedValue({ count: 1 })
  db.sportsDataCache.updateMany.mockResolvedValue({ count: 1 })
  db.sportsDataCache.findUnique.mockImplementation(async () => ({ expiresAt: new Date(Date.now() + HOUR), data: { games: boxes.map(box => ({
    id: box.game.gameId, home: box.game.homeTeam.teamTricode, away: box.game.awayTeam.teamTricode, start: box.game.gameTimeUTC, season: 2026 })) } }))
  db.playerIdentityMap.findMany.mockResolvedValue(identities.filter(i => i.canonicalName !== blocked.name))
  db.playerGameStat.findMany.mockResolvedValue([])
  db.$transaction.mockImplementation(async (work: (client: typeof tx) => unknown) => work(tx))
  tx.sportsGame.findUnique.mockImplementation(async ({ where }: any) =>
    rows.find(row => row.externalId === where.sport_externalId_source.externalId))
  tx.playerGameStat.findMany.mockResolvedValue([])
  deps.health.mockResolvedValue(undefined)
  deps.schedule.mockResolvedValue({ games: rows.length, rows })
  deps.box.mockImplementation(async (gameId: string) => boxes.find(box => box.game.gameId === gameId))
  deps.primary.mockResolvedValue({ games: 2, lines: 0, written: 0, unresolved: 0, errors: [], unresolvedPlayers: [],
    gameResults: rows.map(row => ({ gameId: row.externalId, committed: true, boxCertified: false, unresolved: 0, written: 0, lines: 0 })) })
})
afterEach(() => vi.useRealTimers())

describe('one unmatched player in the official NBA fallback', () => {
  const reason = expect.stringContaining(`OFFICIAL_NBA_UNRESOLVED_PLAYER_${blocked.personId} (${blocked.name}, `)

  it('still recovers the other game and only waits inside the 5 hour grace', async () => {
    expect(lastTip + 3 * HOUR - firstTip).toBeLessThan(5 * HOUR)
    vi.setSystemTime(lastTip + 3 * HOUR)
    const result = await ingestSGProviderData({ sport: 'NBA', season: 2026 })
    expect(result).toMatchObject({ ok: true, waitingForGames: [id(cle)], officialRecoveries: [{ gameId: id(mia) }],
      officialFailures: [{ gameId: id(cle), error: reason }] })
    expect(deps.write).toHaveBeenCalledTimes(1)
    expect(deps.coverage).toHaveBeenCalledTimes(1)
    expect(deps.health).toHaveBeenCalledWith('NBA', 2026, expect.objectContaining({ status: 'healthy' }))
  })

  it('fails after the grace, naming the game and player, with the other game still recovered', async () => {
    vi.setSystemTime(lastTip + 6 * HOUR)
    const result = await ingestSGProviderData({ sport: 'NBA', season: 2026 })
    expect(result).toMatchObject({ ok: false, error: reason, diagnostics: { incompleteGameIds: [id(cle)] } })
    expect((result as { error: string }).error).toContain(`1 missing complete boxes; ${id(cle)}: `)
    expect(deps.write).toHaveBeenCalledTimes(1)
    expect(deps.health).toHaveBeenCalledWith('NBA', 2026, expect.objectContaining({ status: 'failed' }))
  })

  describe('when the primary box cannot match a player either (production, 2026-12-22)', () => {
    const player = { providerId: '9', name: blocked.name, gameId: id(cle), date: '2026-12-22' }
    const primary = (more = {}) => deps.primary.mockResolvedValue({ games: 2, lines: 0, written: 0, unresolved: 1, errors: [], unresolvedPlayers: [player],
      gameResults: rows.map(row => ({ gameId: row.externalId, committed: true, boxCertified: false, unresolved: row.externalId === id(cle) ? 1 : 0, written: 20, lines: 21 })), ...more })

    it('waits inside the grace, says who it waits for, and still recovers the other game', async () => {
      vi.setSystemTime(lastTip + 3 * HOUR)
      primary()
      const result = await ingestSGProviderData({ sport: 'NBA', season: 2026 })
      expect(result).toMatchObject({ ok: true, waitingForGames: [id(cle)], officialRecoveries: [{ gameId: id(mia) }],
        waitingForPlayers: [{ gameId: id(cle), providerId: '9', name: blocked.name }] })
      expect(deps.health).toHaveBeenCalledWith('NBA', 2026, expect.objectContaining({ status: 'healthy' }))
    })

    it('does not fail a game that is still being played', async () => {
      vi.setSystemTime(lastTip + HOUR)
      deps.schedule.mockResolvedValue({ games: rows.length, rows: rows.map(row => ({ ...row, status: 'live' })) })
      primary()
      expect(await ingestSGProviderData({ sport: 'NBA', season: 2026 })).toMatchObject({ ok: true, waitingForPlayers: [{ name: blocked.name }] })
    })

    it('fails after the grace', async () => {
      vi.setSystemTime(lastTip + 6 * HOUR)
      primary()
      const result = await ingestSGProviderData({ sport: 'NBA', season: 2026 })
      expect(result).toMatchObject({ ok: false, error: expect.stringContaining('1 unresolved players, 1 missing complete boxes') })
      expect(deps.health).toHaveBeenCalledWith('NBA', 2026, expect.objectContaining({ status: 'failed' }))
    })

    it('fails at once for a game that is not on the schedule: no grace can be worked out for it', async () => {
      vi.setSystemTime(lastTip + 3 * HOUR)
      primary({ gameResults: [{ gameId: 'unknown', committed: true, boxCertified: false, unresolved: 1, written: 0, lines: 1 }] })
      expect(await ingestSGProviderData({ sport: 'NBA', season: 2026 })).toMatchObject({ ok: false })
    })
  })

  it('recovers both games when the primary box says which duplicate is playing', async () => {
    vi.setSystemTime(lastTip + 6 * HOUR)
    const real = identities.find(i => i.canonicalName === blocked.name)!
    db.playerIdentityMap.findMany.mockResolvedValue([...identities, { ...real, id: 'stale-duplicate', rollingInsightsId: 'stale' }])
    db.playerGameStat.findMany.mockImplementation(async ({ where }: any) =>
      where.gameId === id(cle) ? [{ playerId: real.id, team: cle.game.homeTeam.teamTricode }] : [])
    const result = await ingestSGProviderData({ sport: 'NBA', season: 2026 })
    expect(result).toMatchObject({ ok: true, waitingForGames: [], officialFailures: [] })
    expect(deps.write.mock.calls.flatMap(([, written]) => written).map((row: { playerId: string }) => row.playerId)).toContain(real.id)
  })
})
