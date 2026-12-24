/**
 * @vitest-environment node
 *
 * Drives the real `bootstrapLeagueFromNormalizedImport` — which both the import and the four-hourly
 * Sleeper sync run — against an in-memory `rosters` table that enforces the real unique key
 * `(leagueId, platformUserId)`, so a write the database would refuse fails here too.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = { id: string; leagueId: string; platformUserId: string; playerData: any; createdAt: number }
type Team = { id: string; leagueId: string; externalId: string; claimedByUserId: string | null; platformUserId: string | null }

const db = vi.hoisted(() => ({
  rosters: [] as Row[],
  teams: [] as Team[],
  seq: 0,
  linked: new Map<string, string>(),
  /** Full-row roster rewrites, and `updatedAt`-only touches, so a no-op sync can be told apart. */
  rosterUpdates: 0,
  rosterTouches: [] as string[][],
  /** `League.settings` of league-1; null is a league that never started switching. */
  leagueSettings: null as unknown,
  leagueType: null as string | null,
}))

function uniqueViolation(): Error {
  return Object.assign(new Error('Unique constraint failed on the fields: (`leagueId`,`platformUserId`)'), { code: 'P2002' })
}
function checkUnique(leagueId: string, platformUserId: string, exceptId?: string) {
  if (db.rosters.some((r) => r.leagueId === leagueId && r.platformUserId === platformUserId && r.id !== exceptId)) {
    throw uniqueViolation()
  }
}
/** A PrismaPromise stand-in: nothing runs until it is awaited, as with the real client. */
function lazy<T>(fn: () => T): PromiseLike<T> {
  let p: Promise<T> | null = null
  return { then: (res, rej) => (p ??= Promise.resolve().then(fn)).then(res, rej) }
}

vi.mock('@/lib/prisma', () => {
  const roster = {
    findMany: ({ where }: any) => lazy(() => db.rosters.filter((r) => r.leagueId === where.leagueId).map((r) => ({ ...r }))),
    // The pre-fix bootstrap's lookup, kept so the "fails on the old code" check can run.
    findFirst: ({ where }: any) =>
      lazy(() => {
        const keys = (where.OR ?? []).map((o: any) => o.platformUserId)
        const hit = db.rosters.find((r) => r.leagueId === where.leagueId && keys.includes(r.platformUserId))
        return hit ? { id: hit.id } : null
      }),
    update: ({ where, data }: any) =>
      lazy(() => {
        const r = db.rosters.find((x) => x.id === where.id)
        if (!r) throw new Error('record not found')
        if (data.platformUserId !== undefined) checkUnique(r.leagueId, data.platformUserId, r.id)
        if (data.playerData !== undefined) db.rosterUpdates += 1
        Object.assign(r, data)
        return { ...r }
      }),
    updateMany: ({ where, data }: any) =>
      lazy(() => {
        const ids: string[] = where.id.in
        db.rosterTouches.push([...ids])
        for (const r of db.rosters) if (ids.includes(r.id)) Object.assign(r, data)
        return { count: ids.length }
      }),
    create: ({ data }: any) =>
      lazy(() => {
        checkUnique(data.leagueId, data.platformUserId)
        const r: Row = { id: `new-${++db.seq}`, createdAt: db.seq, ...data }
        db.rosters.push(r)
        return { ...r }
      }),
  }
  const leagueTeam = {
    findMany: ({ where }: any) => lazy(() => db.teams.filter((t) => t.leagueId === where.leagueId && (!where.externalId?.in || where.externalId.in.includes(t.externalId))).map((t) => ({ ...t }))),
    upsert: ({ where, create, update }: any) =>
      lazy(() => {
        const key = where.leagueId_externalId
        const t = db.teams.find((x) => x.leagueId === key.leagueId && x.externalId === key.externalId)
        if (t) Object.assign(t, update)
        else db.teams.push({ id: `t-${key.externalId}`, claimedByUserId: null, platformUserId: null, ...create })
        return {}
      }),
  }
  return {
    prisma: {
      roster,
      leagueTeam,
      league: { findUnique: () => lazy(() => ({ settings: db.leagueSettings, leagueType: db.leagueType, guillotineMode: false })) },
      appUser: { findMany: () => lazy(() => []) },
      userProfile: {
        findMany: () => lazy(() => [...db.linked].map(([sleeperUserId, userId]) => ({ sleeperUserId, userId }))),
      },
      teamPerformance: { upsert: () => lazy(() => ({})) },
      $transaction: async (ops: PromiseLike<unknown>[]) => {
        const snapshot = db.rosters.map((r) => ({ ...r }))
        try {
          const out = []
          for (const op of ops) out.push(await op)
          return out
        } catch (e) {
          db.rosters = snapshot
          throw e
        }
      },
    },
  }
})

import { bootstrapLeagueFromNormalizedImport } from '@/lib/league-import/sleeper/SleeperLeagueCreationBootstrapService'

const L = 'league-1'
function team(teamId: string, managerId: string, players: string[], extra: Record<string, unknown> = {}) {
  return {
    source_team_id: teamId,
    source_manager_id: managerId,
    owner_name: managerId ? `Manager ${managerId}` : 'Unknown',
    team_name: `Team ${teamId}`,
    avatar_url: null,
    is_commissioner: false,
    is_co_commissioner: false,
    is_orphan: !managerId,
    wins: 0,
    losses: 0,
    ties: 0,
    points_for: 0,
    points_against: 0,
    player_ids: players,
    starter_ids: [],
    reserve_ids: [],
    taxi_ids: [],
    ...extra,
  }
}
function snapshot(rosters: unknown[]) {
  return {
    source: { source_provider: 'sleeper', source_league_id: 'S1', source_season_id: '2026', import_batch_id: null, imported_at: '2026-09-17T00:00:00Z' },
    league: { season: 2026 },
    rosters,
    standings: [],
    schedule: [],
  } as any
}
const run = (rosters: unknown[]) => bootstrapLeagueFromNormalizedImport(L, snapshot(rosters))
const rowsOf = (teamId: string) => db.rosters.filter((r) => r.playerData?.source_team_id === teamId)
const seedRow = (id: string, key: string, teamId: string, players: string[] = []) =>
  db.rosters.push({ id, leagueId: L, platformUserId: key, playerData: { source_team_id: teamId, players }, createdAt: 0 })

beforeEach(() => {
  db.rosters = []
  db.teams = []
  db.seq = 0
  db.linked = new Map()
  db.leagueSettings = null
})

it('preserves a known portrait across incomplete syncs without carrying it to the next manager', async () => {
  const avatarUrl = 'https://sleepercdn.com/avatars/thumbs/manager-one'
  await run([team('8', 'manager-one', ['p1'], { avatar_url: avatarUrl })])
  expect(db.teams.find(t => t.externalId === '8')).toMatchObject({ avatarUrl })
  expect(rowsOf('8')[0].playerData.import).toMatchObject({ avatarUrl })
  await run([team('8', 'manager-one', ['p1'])])
  expect(db.teams.find(t => t.externalId === '8')).toMatchObject({ avatarUrl })
  await run([team('8', 'manager-two', ['p1'])])
  expect(db.teams.find(t => t.externalId === '8')).toMatchObject({ avatarUrl: null })
  expect(rowsOf('8')[0].playerData.import).toMatchObject({ avatarUrl: null })
})

describe('🛑 a provider that reports no commissioner cannot clear one', () => {
  it('keeps a stored commissioner flag when the provider left it undefined (Fantrax, MFL, Fleaflicker)', async () => {
    await run([team('1', 'mgr-1', ['a'])])
    const stored = db.teams.find((t) => t.externalId === '1') as any
    stored.isCommissioner = true // set by an accepted import attestation

    await run([team('1', 'mgr-1', ['a'], { is_commissioner: undefined, is_co_commissioner: undefined })])

    expect((db.teams.find((t) => t.externalId === '1') as any).isCommissioner).toBe(true)
  })

  it('still lets a provider that DOES report it (Sleeper, ESPN, Yahoo) change it', async () => {
    await run([team('1', 'mgr-1', ['a'], { is_commissioner: true })])
    expect((db.teams.find((t) => t.externalId === '1') as any).isCommissioner).toBe(true)

    await run([team('1', 'mgr-1', ['a'], { is_commissioner: false })])
    expect((db.teams.find((t) => t.externalId === '1') as any).isCommissioner).toBe(false)
  })

  it('a brand-new team from such a provider is created non-commissioner', async () => {
    await run([team('2', 'mgr-2', ['b'], { is_commissioner: undefined })])
    expect((db.teams.find((t) => t.externalId === '2') as any).isCommissioner).toBe(false)
  })
})

describe('🛑 every orphan team keeps its own roster', () => {
  const league = [
    team('1', 'mgr-1', ['a']),
    team('10', '', ['o10']),
    team('11', '', ['o11']),
    team('12', '', ['o12']),
  ]

  it('stores each orphan under its own key, with its own players', async () => {
    await run(league)
    for (const id of ['10', '11', '12']) {
      expect(rowsOf(id)).toHaveLength(1)
      expect(rowsOf(id)[0]).toMatchObject({ platformUserId: `orphan-sleeper-${id}` })
      expect(rowsOf(id)[0].playerData.players).toEqual([`o${id}`])
    }
    expect(db.rosters).toHaveLength(4)
  })

  it('is stable on the next sync', async () => {
    await run(league)
    const ids = db.rosters.map((r) => r.id).sort()
    const before = db.rosters.map((r) => JSON.stringify(r.playerData)).sort()
    db.rosterUpdates = 0
    db.rosterTouches = []
    const second = await run(league)
    expect(db.rosters.map((r) => r.id).sort()).toEqual(ids)
    expect(second.rostersRekeyed).toBe(0)
    // An identical sync rewrites no roster, and confirms all four in ONE timestamp-only statement.
    expect(db.rosterUpdates).toBe(0)
    expect(db.rosterTouches).toHaveLength(1)
    expect(db.rosterTouches[0].sort()).toEqual(ids)
    expect(db.rosters.map((r) => JSON.stringify(r.playerData)).sort()).toEqual(before)
  })

  it('kill switch "rosters" restores the always-rewrite behaviour', async () => {
    await run(league)
    db.rosterUpdates = 0
    db.rosterTouches = []
    process.env.AF_CHANGE_AWARE_WRITES_OFF = 'rosters'
    try {
      await run(league)
    } finally {
      delete process.env.AF_CHANGE_AWARE_WRITES_OFF
    }
    expect(db.rosterUpdates).toBe(4)
    expect(db.rosterTouches).toHaveLength(0)
  })

  it('rewrites only the roster whose players changed', async () => {
    await run(league)
    db.rosterUpdates = 0
    db.rosterTouches = []
    await run([team('1', 'mgr-1', ['a', 'b']), ...league.slice(1)])
    expect(db.rosterUpdates).toBe(1)
    expect(rowsOf('1')[0].playerData.players).toEqual(['a', 'b'])
    expect(db.rosterTouches).toHaveLength(1)
    expect(db.rosterTouches[0]).toHaveLength(3)
  })

  it('moves the one row a league kept under \'\' onto its team\'s key', async () => {
    // What production holds today: the last orphan written owns the only '' row.
    seedRow('legacy', '', '12', ['o12'])
    const out = await run(league)
    expect(rowsOf('12')).toEqual([expect.objectContaining({ id: 'legacy', platformUserId: 'orphan-sleeper-12' })])
    expect(rowsOf('10')).toHaveLength(1)
    expect(rowsOf('11')).toHaveLength(1)
    expect(out.rostersRekeyed).toBe(1)
  })
})

describe('🛑 an owner change moves the team\'s row, and adds none', () => {
  it('a new manager takes over the same row', async () => {
    await run([team('3', 'mgr-old', ['p1'])])
    const id = rowsOf('3')[0].id
    await run([team('3', 'mgr-new', ['p1', 'p2'])])
    expect(rowsOf('3')).toEqual([expect.objectContaining({ id, platformUserId: 'mgr-new' })])
    expect(rowsOf('3')[0].playerData.players).toEqual(['p1', 'p2'])
  })

  it('a team that loses its manager, then gains one, stays one row', async () => {
    await run([team('3', 'mgr-old', ['p1'])])
    await run([team('3', '', ['p1'])])
    await run([team('3', 'mgr-new', ['p1'])])
    expect(rowsOf('3')).toHaveLength(1)
    expect(rowsOf('3')[0].platformUserId).toBe('mgr-new')
  })

  it('two managers who swap teams do not trip the unique key', async () => {
    await run([team('1', 'mgr-a', ['a1']), team('2', 'mgr-b', ['b1'])])
    const [id1, id2] = [rowsOf('1')[0].id, rowsOf('2')[0].id]
    await run([team('1', 'mgr-b', ['a1']), team('2', 'mgr-a', ['b1'])])
    expect(rowsOf('1')).toEqual([expect.objectContaining({ id: id1, platformUserId: 'mgr-b' })])
    expect(rowsOf('2')).toEqual([expect.objectContaining({ id: id2, platformUserId: 'mgr-a' })])
  })
})

describe('🛑 a claimed team keeps its claimant key', () => {
  it('a claim made through an invite is not undone by the next sync', async () => {
    // The resolver cannot see this claim: the manager never linked their Sleeper account.
    db.teams.push({ id: 't-5', leagueId: L, externalId: '5', claimedByUserId: 'af-user', platformUserId: 'sleeper-9' })
    seedRow('claimed', 'af-user', '5', ['x'])
    await run([team('5', 'sleeper-9', ['x', 'y'])])
    expect(rowsOf('5')).toEqual([expect.objectContaining({ id: 'claimed', platformUserId: 'af-user' })])
    expect(rowsOf('5')[0].playerData.players).toEqual(['x', 'y'])
  })

  it('a linked manager is keyed by their AllFantasy account', async () => {
    db.linked.set('sleeper-9', 'af-linked')
    await run([team('5', 'sleeper-9', ['x'])])
    expect(rowsOf('5')[0].platformUserId).toBe('af-linked')
  })
})

describe('what it leaves alone', () => {
  it('a duplicate row already there is not deleted, and is reported', async () => {
    seedRow('ghost', 'mgr-old', '4', ['g'])
    seedRow('real', 'mgr-new', '4', ['r'])
    const out = await run([team('4', 'mgr-new', ['r2'])])
    expect(rowsOf('4').map((r) => r.id).sort()).toEqual(['ghost', 'real'])
    expect(db.rosters.find((r) => r.id === 'real')!.playerData.players).toEqual(['r2'])
    expect(db.rosters.find((r) => r.id === 'ghost')!.playerData.players).toEqual(['g'])
    expect(out.rosterDuplicateRows).toBe(1)
  })

  it('a team whose fetch failed keeps its stored row and key (IMP-04)', async () => {
    seedRow('r3', 'mgr-old', '3', ['kept'])
    await run([team('3', 'mgr-new', [], { fetch_status: 'failed' })])
    expect(rowsOf('3')).toEqual([expect.objectContaining({ id: 'r3', platformUserId: 'mgr-old' })])
    expect(rowsOf('3')[0].playerData.players).toEqual(['kept'])
  })

  it('a key held by a row outside the import is reported, not forced', async () => {
    seedRow('r1', 'mgr-a', '1', ['a'])
    seedRow('stale', 'mgr-b', '9', ['s'])
    const out = await run([team('1', 'mgr-b', ['a'])])
    expect(rowsOf('1')).toEqual([expect.objectContaining({ id: 'r1', platformUserId: 'mgr-a' })])
    expect(out.rosterKeyConflicts).toBe(1)
  })
})

describe('a manager who left the Sleeper league', () => {
  const left = (teamId: string) => team(teamId, '', [], { team_name: 'Unknown' })
  const named = (teamId: string) => db.teams.find((t) => t.externalId === teamId)
  afterEach(() => { db.leagueType = null })

  it('a chopped Guilly team keeps its name, and a manager who is still there can rename theirs', async () => {
    db.leagueType = 'guillotine'
    await run([team('1', 'mgr-1', ['a']), team('2', 'mgr-2', ['b'])])
    await run([team('1', 'mgr-1', ['a'], { team_name: 'New Name' }), left('2')])
    expect(named('1')).toMatchObject({ teamName: 'New Name', ownerName: 'Manager mgr-1' })
    expect(named('2')).toMatchObject({ teamName: 'Team 2', ownerName: 'Manager mgr-2' })
  })

  it('[control] a dynasty team without a manager still says so', async () => {
    db.leagueType = 'dynasty'
    await run([team('1', 'mgr-1', ['a']), team('2', 'mgr-2', ['b'])])
    await run([team('1', 'mgr-1', ['a']), left('2')])
    expect(named('2')).toMatchObject({ teamName: 'Unknown', ownerName: 'Unknown' })
  })
})

describe("🛑 a switched team in an official league is AllFantasy's, so the re-sync leaves it alone", () => {
  const stamp = { at: '2026-11-27T00:00:00.000Z', byUserId: 'u' }
  async function seedTwoTeams() {
    await run([team('1', 'mgr-1', ['a']), team('2', 'mgr-2', ['b'])])
    // Manager 1 switched and has since made a move on AllFantasy.
    rowsOf('1')[0]!.playerData = { ...rowsOf('1')[0]!.playerData, players: ['a', 'af-pickup'] }
    ;(db.teams.find((t) => t.externalId === '1') as any).teamName = 'Renamed on AllFantasy'
  }

  it('official league: the switched team keeps its AllFantasy roster and name; the other team still syncs', async () => {
    await seedTwoTeams()
    db.leagueSettings = { switching: { official: stamp, teams: { 't-1': stamp } } }

    const out = await run([team('1', 'mgr-1', ['a', 'platform-only']), team('2', 'mgr-2', ['b', 'c'])])

    expect(rowsOf('1')[0]!.playerData.players).toEqual(['a', 'af-pickup'])
    expect((db.teams.find((t) => t.externalId === '1') as any).teamName).toBe('Renamed on AllFantasy')
    expect(rowsOf('2')[0]!.playerData.players).toEqual(['b', 'c'])
    expect(out.teamsKeptOnAllFantasy).toBe(1)
  })

  it('[control] before the league is official, the same switch is practice only and the re-sync overwrites it', async () => {
    await seedTwoTeams()
    db.leagueSettings = { switching: { official: null, teams: { 't-1': stamp } } }

    const out = await run([team('1', 'mgr-1', ['a', 'platform-only']), team('2', 'mgr-2', ['b'])])

    expect(rowsOf('1')[0]!.playerData.players).toEqual(['a', 'platform-only'])
    expect((db.teams.find((t) => t.externalId === '1') as any).teamName).toBe('Team 1')
    expect(out.teamsKeptOnAllFantasy).toBe(0)
  })
})
