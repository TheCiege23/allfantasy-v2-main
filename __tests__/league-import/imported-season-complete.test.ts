/**
 * @vitest-environment node
 *
 * 🛑 AN IMPORTED LEAGUE COULD KEEP ONE SEASON ROSTER FOR TEN TEAMS, FOR GOOD.
 *
 * `redraft_rosters` is unique on `(seasonId, ownerId)`. Where several teams carry one manager id (Yahoo
 * hiding every guid, an ESPN manager with two teams) all but the first insert failed, and once a season
 * existed nothing ever added the rest. Production, 2026-12-23: four Yahoo leagues at 1 of 10, 10, 10 and
 * 18, an ESPN league at 9 of 10, and a Yahoo league with 10 season rosters linked to nothing.
 *
 * These run the REAL season creator, reconciler, completion and player projection over in-memory tables
 * that enforce the real unique keys, and serialize transactions the way the advisory lock does.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  db: null as any,
  /** Every raw statement run inside a transaction, in order with the reads. */
  trace: [] as string[],
  /** Make taking the completion's lock fail, as a lock timeout would. */
  failTheLock: false,
  /** Runs right after the completion has read the season's rows, i.e. before it writes. */
  afterSeasonRowsRead: null as null | (() => void),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/player-data/getNormalizedPlayerData', () => ({ getNormalizedPlayerData: vi.fn(async () => []) }))
vi.mock('@/lib/player-data/serializeUnifiedPlayerForApi', () => ({ serializeUnifiedPlayerForApi: (row: unknown) => row }))
vi.mock('@/lib/league/switching/doubleClaimNotice', () => ({ tellCommissionerOfDoubleClaims: vi.fn(async () => 0) }))
vi.mock('@/lib/prisma', async () => {
  const { createInMemoryPrisma } = await import('../helpers/inMemoryPrisma')
  const memory = createInMemoryPrisma()
  h.db = memory

  const UNIQUE: Record<string, string[][]> = {
    redraftRoster: [['seasonId', 'ownerId']],
    roster: [['leagueId', 'platformUserId'], ['redraftRosterId']],
    leagueTeam: [['leagueId', 'externalId']],
  }
  const clash = (model: string, row: Record<string, unknown>, exceptId?: string) =>
    (UNIQUE[model] ?? []).find(
      (key) =>
        key.every((k) => row[k] != null) &&
        memory.table(model).some((r) => r.id !== exceptId && key.every((k) => r[k] === row[k])),
    )
  const violation = (key: string[]) =>
    Object.assign(new Error(`Unique constraint failed on the fields: (${key.join(',')})`), { code: 'P2002' })

  const guarded = (model: string) => {
    const base = memory.client[model]
    return {
      ...base,
      findMany: async (args: any) => {
        const found = await base.findMany(args)
        if (inTransaction) {
          h.trace.push(`read ${model}`)
          if (model === 'redraftRoster') h.afterSeasonRowsRead?.()
        }
        return found
      },
      create: async (args: any) => {
        const key = clash(model, args.data)
        if (key) throw violation(key)
        return base.create(args)
      },
      createMany: async (args: any) => {
        let count = 0
        for (const data of args.data) {
          const key = clash(model, data)
          if (key && !args.skipDuplicates) throw violation(key)
          if (key) continue
          await base.create({ data })
          count += 1
        }
        return { count }
      },
      update: async (args: any) => {
        const current = memory.table(model).find((r) => r.id === args.where.id)
        const key = current ? clash(model, { ...current, ...args.data }, current.id) : undefined
        if (key) throw violation(key)
        return base.update(args)
      },
    }
  }

  let inTransaction = false
  let queue: Promise<unknown> = Promise.resolve()
  const client: any = new Proxy({}, {
    get(_t, prop: string) {
      if (prop === 'then') return undefined
      if (prop === '$executeRaw') {
        return async (strings: TemplateStringsArray, ...values: unknown[]) => {
          h.trace.push(`${strings.join('?')} ${values.join(',')}`)
          if (h.failTheLock && String(values[0]).startsWith('season-rosters:')) throw new Error('lock timeout')
          return 0
        }
      }
      if (prop === '$transaction') {
        return (work: unknown) => {
          if (typeof work !== 'function') return Promise.all(work as Promise<unknown>[])
          const run = queue.then(async () => {
            const before = [...memory.tables].map(([name, rows]) => [name, rows.map((r) => ({ ...r }))] as const)
            inTransaction = true
            try {
              return await work(client)
            } catch (error) {
              for (const [name, rows] of before) memory.tables.set(name, rows)
              throw error
            } finally {
              inTransaction = false
            }
          })
          queue = run.catch(() => undefined)
          return run
        }
      }
      return UNIQUE[prop] ? guarded(prop) : memory.client[prop]
    },
  })
  return { prisma: client }
})

import { materializeRedraftSeasonForImportedLeague } from '@/lib/league-import/canonicalSeasonMaterialization'
import { materializeRedraftRosterPlayersForLeague } from '@/lib/league-runtime/materializeRedraftRosterPlayers'
import { completeImportedSeasonRosters } from '@/lib/league-runtime/completeImportedSeasonRosters'
import { reconcileRosterRedraftLinks } from '@/lib/league-runtime/reconcileRosterRedraftLinks'

const L = 'league-1'
const HIDDEN = '--hidden--'
const KEY = '470.l.77'
const T = (n: number) => `${KEY}.t.${n}`
const rows = (model: string) => h.db.table(model) as any[]
const insert = (model: string, row: Record<string, unknown>) => rows(model).push({ createdAt: new Date(), ...row })

function seedLeague(count: number, opts: { platform?: string; settings?: unknown; managerId?: (n: number) => string | null } = {}) {
  const managerId = opts.managerId ?? ((n: number) => T(n))
  insert('league', {
    id: L, sport: 'NFL', platform: opts.platform ?? 'yahoo', season: 2026, status: 'in_season',
    playoffStartWeek: 15, settings: opts.settings ?? null, platformLeagueId: KEY,
  })
  const rosterKeys = new Set<string>()
  for (let n = 1; n <= count; n++) {
    const id = managerId(n)
    insert('leagueTeam', {
      id: `team-${n}`, leagueId: L, externalId: T(n), teamName: `Team ${n}`, ownerName: `Owner ${n}`,
      avatarUrl: `https://img/${n}`, platformUserId: id, claimedByUserId: null, lifecycleState: 'UNKNOWN',
      wins: n, losses: 15 - n, ties: 0, pointsFor: 1000 + n, currentRank: count + 1 - n,
    })
    // As the bootstrap stores it: one row may hold a manager's id, the others get a placeholder.
    const key = id && !rosterKeys.has(id) ? id : `import:yahoo:${T(n)}`
    rosterKeys.add(key)
    insert('roster', {
      id: `roster-${n}`, leagueId: L, platformUserId: key, redraftRosterId: null,
      playerData: {
        source_team_id: T(n), players: [`p${n}a`, `p${n}b`], starters: [`p${n}a`],
        import: { sourceTeamId: T(n), sourceManagerId: id },
      },
    })
  }
}
const seedSeason = (season = 2026, id = 'season-1') =>
  insert('redraftSeason', { id, leagueId: L, sport: 'NFL', season, status: 'in_season', currentWeek: 1, totalWeeks: 14, playoffStartWeek: 15 })
const seedRow = (id: string, ownerId: string, over: Record<string, unknown> = {}) =>
  insert('redraftRoster', {
    id, seasonId: 'season-1', leagueId: L, ownerId, ownerName: 'x', teamName: null, avatarUrl: null,
    wins: 0, losses: 0, ties: 0, pointsFor: 0, playoffSeed: null, ...over,
  })

/** Every team, with the season roster its league roster is linked to. */
function picture() {
  return rows('leagueTeam').map((t) => {
    const roster = rows('roster').find((r) => r.playerData.source_team_id === t.externalId)
    const season = rows('redraftRoster').find((r) => r.id === roster?.redraftRosterId)
    return {
      team: t.teamName,
      labelled: season?.teamName ?? null,
      record: season ? `${season.wins}-${season.losses} ${season.pointsFor} #${season.playoffSeed}` : null,
      players: rows('redraftRosterPlayer').filter((p) => p.rosterId === season?.id && !p.droppedAt).map((p) => p.playerId).sort(),
    }
  })
}
const complete = (count: number) =>
  Array.from({ length: count }, (_, i) => i + 1).map((n) => ({
    team: `Team ${n}`, labelled: `Team ${n}`, record: `${n}-${15 - n} ${1000 + n} #${count + 1 - n}`, players: [`p${n}a`, `p${n}b`],
  }))

beforeEach(() => {
  h.db.reset()
  h.trace.length = 0
  h.failTheLock = false
  h.afterSeasonRowsRead = null
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

describe('importing a league whose managers share one id', () => {
  it('🛑 every team gets a season roster, its own players and its own record', async () => {
    seedLeague(10, { managerId: () => HIDDEN })
    const result = await materializeRedraftSeasonForImportedLeague(L)
    expect(result).toMatchObject({ created: true, rosterCount: 10 })
    expect(rows('redraftRoster')).toHaveLength(10)
    expect(picture()).toEqual(complete(10))
  })

  it('an ESPN manager with two teams: both teams are there, neither under the shared id', async () => {
    seedLeague(10, { platform: 'espn', managerId: (n) => (n >= 9 ? 'swid-shared' : `swid-${n}`) })
    await materializeRedraftSeasonForImportedLeague(L)
    expect(picture()).toEqual(complete(10))
    expect(rows('redraftRoster').map((r) => r.ownerId).sort()).toEqual(
      [...Array.from({ length: 8 }, (_, i) => `swid-${i + 1}`), 'team-10', 'team-9'].sort(),
    )
  })
})

describe('importing a league that some teams have left', () => {
  it('🛑 the season holds the current teams only', async () => {
    seedLeague(4)
    rows('leagueTeam')[3].lifecycleState = 'ARCHIVED'
    expect(await materializeRedraftSeasonForImportedLeague(L)).toMatchObject({ created: true, rosterCount: 3 })
    expect(rows('redraftRoster').map((r) => r.teamName).sort()).toEqual(['Team 1', 'Team 2', 'Team 3'])
  })
})

describe('a season that was left half-built is completed on the next sync', () => {
  /** What a failed creation left: one row, keyed to the placeholder, labelled as the team whose insert won. */
  function seedHalfBuilt(managerId: (n: number) => string | null) {
    seedLeague(10, { managerId })
    seedSeason()
    seedRow('only', HIDDEN, { teamName: 'Team 1', ownerName: 'Owner 1', wins: 1, losses: 14 })
    // Linked to team 4's roster, so it holds team 4's players.
    rows('roster').find((r) => r.id === 'roster-4').redraftRosterId = 'only'
    for (const playerId of ['p4a', 'p4b']) {
      insert('redraftRosterPlayer', { id: `held-${playerId}`, rosterId: 'only', playerId, playerName: playerId, droppedAt: null, acquisitionType: 'imported' })
    }
  }

  it.each([
    ['once each team is keyed by itself', (n: number) => T(n)],
    ['and while every team still carries the placeholder', () => HIDDEN],
  ])('🛑 %s', async (_label, managerId) => {
    seedHalfBuilt(managerId)
    const out = await materializeRedraftRosterPlayersForLeague(L)
    expect(out).toMatchObject({ seasonRostersAdded: 9, seasonRostersCorrected: 1, rostersSkippedNoLink: 0 })
    expect(rows('redraftRoster')).toHaveLength(10)
    expect(picture()).toEqual(complete(10))
    // The row that existed is still team 4's, with the players it already had.
    expect(rows('roster').find((r) => r.id === 'roster-4').redraftRosterId).toBe('only')
    expect(rows('redraftRosterPlayer').filter((p) => p.rosterId === 'only').map((p) => p.id).sort()).toEqual(['held-p4a', 'held-p4b'])
  })

  it('a re-import completes it too', async () => {
    seedHalfBuilt((n) => T(n))
    expect(await materializeRedraftSeasonForImportedLeague(L)).toMatchObject({ seasonId: 'season-1', created: false })
    expect(picture()).toEqual(complete(10))
  })

  it('🛑 a second run changes nothing', async () => {
    seedHalfBuilt((n) => T(n))
    await materializeRedraftRosterPlayersForLeague(L)
    const before = JSON.stringify([rows('redraftRoster'), rows('roster')])
    const again = await materializeRedraftRosterPlayersForLeague(L)
    expect(again.seasonRostersAdded).toBeUndefined()
    expect(again.seasonRostersCorrected).toBeUndefined()
    expect(JSON.stringify([rows('redraftRoster'), rows('roster')])).toBe(before)
  })

  it('an import and a sync at the same moment add each team once', async () => {
    seedHalfBuilt((n) => T(n))
    await Promise.all([materializeRedraftRosterPlayersForLeague(L), materializeRedraftSeasonForImportedLeague(L)])
    expect(rows('redraftRoster')).toHaveLength(10)
    expect(picture()).toEqual(complete(10))
  })

  it('🛑 plans from what it reads after taking the lock, never before', async () => {
    seedHalfBuilt((n) => T(n))
    await completeImportedSeasonRosters(L)
    expect(h.trace[0]).toContain('pg_advisory_xact_lock')
    expect(h.trace[0]).toContain(L)
    expect(h.trace.slice(1, 4)).toEqual(['read leagueTeam', 'read roster', 'read redraftRoster'])
  })

  it('when it fails, the rosters that are linked still get their players, and the next pass finishes the job', async () => {
    seedHalfBuilt((n) => T(n))
    rows('redraftRosterPlayer').length = 0
    h.failTheLock = true
    expect(await materializeRedraftRosterPlayersForLeague(L)).toMatchObject({ playersCreated: 2, rostersSkippedNoLink: 9 })
    expect(rows('redraftRoster')).toHaveLength(1)
    expect(rows('redraftRosterPlayer').map((p) => [p.rosterId, p.playerId])).toEqual([['only', 'p4a'], ['only', 'p4b']])
    h.failTheLock = false
    await materializeRedraftRosterPlayersForLeague(L)
    expect(picture()).toEqual(complete(10))
  })

  it('a row the import itself writes meanwhile is kept, and does not stop the others', async () => {
    // The import creates a season's rows outside this lock, so one can land between the read and the write.
    seedHalfBuilt((n) => T(n))
    h.afterSeasonRowsRead = () => {
      h.afterSeasonRowsRead = null
      seedRow('from-the-import', T(7), { teamName: 'Team 7', wins: 7, losses: 8, pointsFor: 1007, playoffSeed: 4 })
    }
    expect(await completeImportedSeasonRosters(L)).toEqual({ adopted: 1, created: 8, unresolved: 0 })
    await materializeRedraftRosterPlayersForLeague(L)
    expect(rows('redraftRoster')).toHaveLength(10)
    expect(picture()).toEqual(complete(10))
  })
})

describe('ten season rosters of teams that were re-created under new ids', () => {
  it('🛑 are given back to those teams, not duplicated', async () => {
    seedLeague(10)
    seedSeason()
    for (let n = 1; n <= 10; n++) seedRow(`old-${n}`, `deleted-team-${n}`, { teamName: `Team ${n}` })
    const out = await materializeRedraftRosterPlayersForLeague(L)
    expect(out.seasonRostersCorrected).toBe(10)
    expect(out.seasonRostersAdded).toBeUndefined()
    expect(rows('redraftRoster').map((r) => r.id).sort()).toEqual(Array.from({ length: 10 }, (_, i) => `old-${i + 1}`).sort())
    expect(picture()).toEqual(complete(10))
  })

})

describe('linking when several teams carry one manager id', () => {
  const linkedTo = () => Object.fromEntries(rows('roster').map((r) => [r.id, r.redraftRosterId]))
  /** Three teams under one id, and no roster stored under it. */
  const shared = () => {
    seedLeague(3, { managerId: () => 'shared' })
    rows('roster')[0].platformUserId = 'import:yahoo:first'
    seedSeason()
  }

  it('🛑 the shared id alone places nobody: any of the three could be meant', async () => {
    shared()
    seedRow('one', 'shared', { teamName: 'Team 1' })
    expect(await reconcileRosterRedraftLinks(L)).toMatchObject({ linked: 0, unlinked: 3 })
    expect(linkedTo()).toEqual({ 'roster-1': null, 'roster-2': null, 'roster-3': null })
  })

  it.each([['in order', false], ['listed the other way round', true]])(
    "the teams keyed by themselves settle first, then the shared id is the last one's (%s)",
    async (_label, reversed) => {
      shared()
      seedRow('s', 'shared')
      seedRow('two', 'team-2')
      seedRow('three', 'team-3')
      if (reversed) for (const model of ['leagueTeam', 'roster']) rows(model).reverse()
      expect(await reconcileRosterRedraftLinks(L)).toMatchObject({ linked: 3, unlinked: 0 })
      expect(linkedTo()).toEqual({ 'roster-1': 's', 'roster-2': 'two', 'roster-3': 'three' })
    },
  )

  it('🛑 an id is shared even when the other team that has it is already placed', async () => {
    // Team 1 is on its own row, and an older row under the shared id is still there. Looking only at the
    // teams left to place, the id reads as team 2's alone, two rows fit it, and it is linked to neither.
    seedLeague(2, { managerId: () => 'shared' })
    rows('roster')[0].platformUserId = 'import:yahoo:first'
    // An import from before the source manager was recorded: only the team can place it.
    rows('roster')[1].playerData = { source_team_id: T(2) }
    seedSeason()
    seedRow('one', 'team-1')
    seedRow('older', 'shared')
    seedRow('two', 'team-2')
    rows('roster')[0].redraftRosterId = 'one'
    expect(await reconcileRosterRedraftLinks(L)).toMatchObject({ linked: 1, unlinked: 0 })
    expect(linkedTo()).toEqual({ 'roster-1': 'one', 'roster-2': 'two' })
  })
})

describe('what it never touches', () => {
  const half = (opts: Parameters<typeof seedLeague>[1]) => {
    seedLeague(4, opts)
    seedSeason()
    seedRow('one', T(1), { teamName: 'Team 1' })
  }

  it.each(['allfantasy', 'manual', 'native'])('🛑 a native league (%s): its redraft engines own the season', async (platform) => {
    half({ platform })
    expect(await completeImportedSeasonRosters(L)).toEqual({ adopted: 0, created: 0, unresolved: 0 })
    expect(rows('redraftRoster')).toHaveLength(1)
  })

  it('🛑 an imported league that is official on AllFantasy', async () => {
    half({ settings: { switching: { official: { at: '2026-12-01T00:00:00Z', byUserId: 'c' }, teams: {} } } })
    expect(await completeImportedSeasonRosters(L)).toEqual({ adopted: 0, created: 0, unresolved: 0 })
    expect(rows('redraftRoster')).toHaveLength(1)
  })

  it('a league with no season yet, and an earlier season', async () => {
    seedLeague(4)
    seedSeason(2025, 'last-year')
    insert('redraftRoster', { id: 'then', seasonId: 'last-year', leagueId: L, ownerId: 'gone', teamName: 'Team 1' })
    expect(await completeImportedSeasonRosters(L)).toEqual({ adopted: 0, created: 0, unresolved: 0 })
    seedSeason()
    expect(await completeImportedSeasonRosters(L)).toEqual({ adopted: 0, created: 4, unresolved: 0 })
    expect(rows('redraftRoster').find((r) => r.id === 'then')).toMatchObject({ seasonId: 'last-year', ownerId: 'gone', teamName: 'Team 1' })
  })

  it('a team that left: no season roster is made for it', async () => {
    half({})
    rows('leagueTeam')[3].lifecycleState = 'ARCHIVED'
    expect(await completeImportedSeasonRosters(L)).toEqual({ adopted: 0, created: 2, unresolved: 0 })
    expect(rows('redraftRoster').map((r) => r.teamName).sort()).toEqual(['Team 1', 'Team 2', 'Team 3'])
  })

  it('🛑 a season roster nobody can place: it stays, and nothing is added beside it', async () => {
    half({})
    seedRow('mystery', 'someone-gone', { teamName: 'Nobody here' })
    expect(await completeImportedSeasonRosters(L)).toEqual({ adopted: 0, created: 0, unresolved: 3 })
    expect(rows('redraftRoster').map((r) => r.id)).toEqual(['one', 'mystery'])
  })

  it('a league whose rosters are all linked is not even looked at', async () => {
    seedLeague(3)
    await materializeRedraftSeasonForImportedLeague(L)
    h.trace.length = 0
    await materializeRedraftRosterPlayersForLeague(L)
    expect(h.trace.filter((t) => t.includes('season-rosters'))).toEqual([])
  })
})
