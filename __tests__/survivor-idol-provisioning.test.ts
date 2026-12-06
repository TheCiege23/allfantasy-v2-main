import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/draft-room/ensureDraftPoolReady', () => ({
  getWarmDraftPoolSnapshotFast: async () => ({ warm: false }),
  resolveDraftPoolCacheContext: async () => ({ standardCacheKey: 'test-pool', rosterFp: 'test-roster' }),
  readStaleDraftPoolRow: async () => null,
}))
const managerRows = (n: number) => Array.from({ length: n }, (_, i) => ({
  userId: 'user-' + (i + 1), redraftRosterId: 'generic-' + (i + 1),
}))
const rosterRows = (n: number) => managerRows(n).map((manager, i) => ({
  id: manager.redraftRosterId, redraftRosterId: 'season-' + (i + 1),
}))

describe('native Survivor idol provisioning', () => {
  it('seeds a real drafted player and reveals the headshot only in its owner’s private chat', async () => {
    const db = {
      survivorIdol: { count: vi.fn(async () => 0), findMany: vi.fn(async () => []), create: vi.fn(async () => ({ id: 'idol-1' })) },
      league: { findUnique: vi.fn(async () => ({ settings: {}, survivorIdolCount: 1, userId: 'commissioner', sport: 'NBA' })) },
      survivorTribe: { count: vi.fn(async () => 1) },
      draftSession: { findFirst: vi.fn(async () => ({ id: 'draft-1', status: 'completed', sessionKind: 'real' })) },
      survivorPlayer: {
        findMany: vi.fn(async () => managerRows(4)),
        findUnique: vi.fn(async () => ({ idolIds: [] })),
        update: vi.fn(async () => ({})),
      },
      roster: { findMany: vi.fn(async () => rosterRows(4)) },
      draftPick: { findMany: vi.fn(async () => [{ playerId: 'nba-1', playerName: 'Player One', rosterId: 'generic-1', assetType: 'player' }]) },
      survivorLeagueConfig: { findUnique: vi.fn(async () => ({ id: 'config-1', idolCount: 1, idolPowerPool: ['vote_shield'] })) },
      survivorIdolLedgerEntry: { create: vi.fn(async () => ({})) },
      sportsPlayer: { findMany: vi.fn(async () => []), findFirst: vi.fn(async () => ({ name: 'Player One', imageUrl: 'https://example.com/player-one.png' })) },
      leagueChatMessage: { create: vi.fn(async () => ({})) },
      survivorAuditEntry: { create: vi.fn(async () => ({})) },
      survivorNotification: { create: vi.fn(async () => ({ id: 'notif' })) },
    }
    const { seedSurvivorIdols } = await import('@/lib/survivor/survivorIdolProvisioning')
    const result = await seedSurvivorIdols('league-1', { db: db as never, seed: 123 })

    expect(result).toMatchObject({ ok: true, seeded: true, voteShieldCount: 1, ownerCount: 1 })
    expect(db.survivorIdol.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ playerId: 'nba-1', rosterId: 'generic-1', currentOwnerUserId: 'user-1', isSecret: true }),
    }))
    expect(db.leagueChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      isPrivate: true, visibleToUserId: 'user-1', imageUrl: 'https://example.com/player-one.png',
      metadata: expect.objectContaining({ survivorIdolReveal: true, playerId: 'nba-1' }),
    }) }))
    expect(db.survivorAuditEntry.create.mock.calls[0][0].data.data).not.toHaveProperty('seed')
    // Push and email: "you hold an idol", written inside the seeding transaction, never naming it.
    expect(db.survivorNotification.create).toHaveBeenCalledTimes(1)
    const notice = db.survivorNotification.create.mock.calls[0][0].data
    expect(notice).toMatchObject({ type: 'idol_found', recipientUserId: 'user-1', isSpoilerSafe: true, status: 'pending' })
    expect(`${notice.title} ${notice.body}`).not.toMatch(/vote shield|immunity|steal/i)
  })

  it('uses the sealed power mix when it fits the configured holder target', async () => {
    const resolved = ['immunity', 'steal-three', 'vote-steal', 'vote-steal', 'vote-steal', 'extra-vote', 'extra-vote']
    const picks = Array.from({ length: 18 }, (_, index) => ({ playerId: `nba-${index}`, playerName: `Player ${index}`, rosterId: 'generic-' + (index + 1), assetType: 'player' }))
    const db = {
      $queryRaw: vi.fn(async () => [{ t: 'survivor_idol_types', c: 'survivor_idol_configs' }]),
      survivorIdolType: { findMany: vi.fn(async () => []) },
      survivorIdolConfig: {
        findUnique: vi.fn(async () => ({ mode: 'random', count: 7, hideFromCommish: true, pickedTypeIds: [], resolvedTypeIds: resolved, resolvedAt: new Date(), pointSurgePct: 15, tributePct: 10 })),
      },
      survivorIdol: { count: vi.fn(async () => 0), findMany: vi.fn(async () => []), create: vi.fn(async () => ({ id: `idol-${Math.random()}` })) },
      league: { findUnique: vi.fn(async () => ({ settings: { survivorDraftIdolPolicy: { holderPercentage: 40, allowMultiple: false } }, survivorIdolCount: 9, userId: 'commissioner', sport: 'NBA' })) },
      survivorTribe: { count: vi.fn(async () => 1) },
      draftSession: { findFirst: vi.fn(async () => ({ id: 'draft-1', status: 'completed', sessionKind: 'real' })) },
      survivorPlayer: {
        findMany: vi.fn(async () => managerRows(18)),
        findUnique: vi.fn(async () => ({ idolIds: [] })),
        update: vi.fn(async () => ({})),
      },
      roster: { findMany: vi.fn(async () => rosterRows(18)) },
      draftPick: { findMany: vi.fn(async () => picks) },
      survivorLeagueConfig: { findUnique: vi.fn(async () => ({ id: 'config-1', idolCount: 7, idolPowerPool: null })), update: vi.fn(async () => ({})) },
      survivorIdolLedgerEntry: { create: vi.fn(async () => ({})) },
      sportsPlayer: { findMany: vi.fn(async () => []), findFirst: vi.fn(async () => ({ name: 'Player', imageUrl: null })) },
      leagueChatMessage: { create: vi.fn(async () => ({})) },
      survivorAuditEntry: { create: vi.fn(async () => ({})) },
      survivorNotification: { create: vi.fn(async () => ({ id: 'notif' })) },
    }
    const { seedSurvivorIdols } = await import('@/lib/survivor/survivorIdolProvisioning')
    const result = await seedSurvivorIdols('league-1', { db: db as never, seed: 5 })
    expect(result).toMatchObject({ ok: true, seeded: true, voteShieldCount: 7, ownerCount: 7 })
    const created = db.survivorIdol.create.mock.calls.map(([arg]: any) => arg.data)
    expect(created.map((idol: any) => idol.powerType).sort()).toEqual(['extra_vote', 'extra_vote', 'triple_steal', 'vote_shield', 'vote_steal', 'vote_steal', 'vote_steal'])
    expect(created.find((idol: any) => idol.powerType === 'triple_steal')).toMatchObject({ powerLabel: 'Steal 3', powerCategory: 'roster', isSecret: true })
    expect(created.every((idol: any) => typeof idol.auditLog.idolTypeId === 'string')).toBe(true)
    const dm = db.leagueChatMessage.create.mock.calls.map(([arg]: any) => arg.data.metadata)
    expect(dm.map((meta: any) => meta.idolTypeId).sort()).toEqual([...resolved].sort())
  })
})

describe('seeding never creates an idol without a play engine', () => {
  it('redraws coming-soon powers and caps fallback awards to four of twelve managers', async () => {
    const stale = ['immunity', 'tribe-immunity', 'vote-steal', 'point-surge', 'captain', 'first-claim', 'decoy']
    let row: any = { mode: 'random', count: 7, hideFromCommish: false, pickedTypeIds: [], resolvedTypeIds: stale, resolvedAt: new Date(), pointSurgePct: 15, tributePct: 10 }
    const picks = Array.from({ length: 12 }, (_, index) => ({ playerId: `nba-${index}`, playerName: `Player ${index}`, rosterId: 'generic-' + (index + 1), assetType: 'player' }))
    const db = {
      $queryRaw: vi.fn(async () => [{ t: 'survivor_idol_types', c: 'survivor_idol_configs' }]),
      survivorIdolType: { findMany: vi.fn(async () => []) },
      survivorIdolConfig: {
        findUnique: vi.fn(async () => row),
        updateMany: vi.fn(async ({ data }: any) => { row = { ...row, ...data }; return { count: 1 } }),
      },
      survivorIdol: { count: vi.fn(async () => 0), findMany: vi.fn(async () => []), create: vi.fn(async () => ({ id: `idol-${Math.random()}` })) },
      league: { findUnique: vi.fn(async () => ({ settings: {}, survivorIdolCount: 7, userId: 'commissioner', sport: 'NBA' })) },
      survivorTribe: { count: vi.fn(async () => 1) },
      draftSession: { findFirst: vi.fn(async () => ({ id: 'draft-1', status: 'completed', sessionKind: 'real' })) },
      survivorPlayer: { findMany: vi.fn(async () => managerRows(12)), findUnique: vi.fn(async () => ({ idolIds: [] })), update: vi.fn(async () => ({})) },
      roster: { findMany: vi.fn(async () => rosterRows(12)) },
      draftPick: { findMany: vi.fn(async () => picks) },
      survivorLeagueConfig: { findUnique: vi.fn(async () => ({ id: 'config-1', idolCount: 7, idolPowerPool: null })), update: vi.fn(async () => ({})) },
      survivorIdolLedgerEntry: { create: vi.fn(async () => ({})) },
      sportsPlayer: { findMany: vi.fn(async () => []), findFirst: vi.fn(async () => ({ name: 'Player', imageUrl: null })) },
      leagueChatMessage: { create: vi.fn(async () => ({})) },
      survivorAuditEntry: { create: vi.fn(async () => ({})) },
      survivorNotification: { create: vi.fn(async () => ({ id: 'notif' })) },
    }
    const { seedSurvivorIdols } = await import('@/lib/survivor/survivorIdolProvisioning')
    const result = await seedSurvivorIdols('league-1', { db: db as never, seed: 9 })
    expect(result).toMatchObject({ ok: true, seeded: true, voteShieldCount: 4, ownerCount: 4 })
    const powers = db.survivorIdol.create.mock.calls.map(([arg]: any) => arg.data.powerType)
    expect(powers).toHaveLength(4)
    expect(powers.every((power: string) => ['vote_shield', 'extra_vote', 'vote_steal', 'triple_steal'].includes(power))).toBe(true)
  })
})
