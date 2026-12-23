/**
 * @vitest-environment node
 *
 * 🛑 A YAHOO IMPORT HANDED THE IMPORTER EVERY TEAM IN THE LEAGUE, AND NOTHING EVER TOOK THEM BACK.
 *
 * Production, 2026-12-23: Yahoo hid every manager's guid behind `--hidden--`, the importer's own id
 * was the same string, and the bootstrap claimed all ten teams for them. The bootstrap only ever
 * ADDS a claim, so those leagues stayed wrong, and a league mate importing the same league could
 * never be placed on their own team (the join only takes a team nobody holds).
 *
 * This drives the REAL `bootstrapLeagueFromNormalizedImport`, which the import and every background
 * sync both run, against in-memory `league_teams` / `rosters` tables that enforce the real unique
 * key `(leagueId, platformUserId)`, seeded with exactly what production holds.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = { id: string; leagueId: string; platformUserId: string; playerData: any; redraftRosterId?: string }
type Team = { id: string; leagueId: string; externalId: string; claimedByUserId: string | null; platformUserId: string | null; teamName?: string }
type Claim = { leagueId: string; afUserId: string; teamExternalId: string }

const db = vi.hoisted(() => ({
  rosters: [] as Row[],
  teams: [] as Team[],
  claims: [] as Claim[],
  seasonRosters: [] as Array<{ id: string; leagueId: string; ownerId: string }>,
  seq: 0,
  /** Make the account's own claim rows unreadable. */
  claimsThrow: false,
  /** Make the season's rosters unreadable. */
  seasonThrow: false,
  /** Every `leagueTeam.updateMany` the bootstrap issued. */
  releases: [] as Array<{ where: any; data: any }>,
  /** Reads of ONE account's claim rows: the repair's own query. */
  claimReads: 0,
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
    findMany: ({ where }: any) =>
      lazy(() =>
        db.rosters
          .filter((r) => r.leagueId === where.leagueId && (!where.redraftRosterId || where.redraftRosterId.in.includes(r.redraftRosterId)))
          .map((r) => ({ ...r })),
      ),
    update: ({ where, data }: any) =>
      lazy(() => {
        const r = db.rosters.find((x) => x.id === where.id)
        if (!r) throw new Error('record not found')
        if (data.platformUserId !== undefined) checkUnique(r.leagueId, data.platformUserId, r.id)
        Object.assign(r, data)
        return { ...r }
      }),
    updateMany: ({ where, data }: any) =>
      lazy(() => {
        const ids: string[] = where.id.in
        for (const r of db.rosters) if (ids.includes(r.id)) Object.assign(r, data)
        return { count: ids.length }
      }),
    create: ({ data }: any) =>
      lazy(() => {
        checkUnique(data.leagueId, data.platformUserId)
        const r: Row = { id: `new-${++db.seq}`, ...data }
        db.rosters.push(r)
        return { ...r }
      }),
  }
  const leagueTeam = {
    findMany: ({ where }: any) =>
      lazy(() =>
        db.teams.filter((t) => t.leagueId === where.leagueId && (!where.externalId || where.externalId.in.includes(t.externalId))).map((t) => ({ ...t })),
      ),
    upsert: ({ where, create, update }: any) =>
      lazy(() => {
        const key = where.leagueId_externalId
        const t = db.teams.find((x) => x.leagueId === key.leagueId && x.externalId === key.externalId)
        if (t) Object.assign(t, update)
        else db.teams.push({ id: `t-${key.externalId}`, claimedByUserId: null, platformUserId: null, ...create })
        return {}
      }),
    // Honours every part of the `where` the bootstrap sends, so a write that forgot one is visible.
    updateMany: ({ where, data }: any) =>
      lazy(() => {
        db.releases.push({ where, data })
        let count = 0
        for (const t of db.teams) {
          if (t.leagueId !== where.leagueId) continue
          if (!(where.externalId.in ?? [where.externalId]).includes(t.externalId)) continue
          if ('claimedByUserId' in where && t.claimedByUserId !== where.claimedByUserId) continue
          Object.assign(t, data)
          count++
        }
        return { count }
      }),
  }
  const seasonRosters = (where: any) => {
    if (db.seasonThrow) throw new Error('season rosters unavailable')
    return db.seasonRosters.filter((r) => r.leagueId === where.leagueId && (where.ownerId === undefined || r.ownerId === where.ownerId))
  }
  return {
    prisma: {
      roster,
      leagueTeam,
      redraftRoster: {
        findMany: ({ where }: any) => lazy(() => seasonRosters(where).map((r) => ({ ...r }))),
        update: ({ where, data }: any) => lazy(() => Object.assign(db.seasonRosters.find((r) => r.id === where.id)!, data)),
        updateMany: ({ where, data }: any) => lazy(() => ({ count: seasonRosters(where).map((r) => Object.assign(r, data)).length })),
      },
      franchiseLeagueMember: { updateMany: () => lazy(() => ({ count: 0 })) },
      leagueManagerClaim: {
        updateMany: ({ where, data }: any) =>
          lazy(() => ({ count: db.claims.filter((c) => c.teamExternalId === where.teamExternalId).map((c) => Object.assign(c, data)).length })),
        findMany: ({ where }: any) =>
          lazy(() => {
            // The bootstrap also sweeps the league's UNCONFIRMED claims (no account in the `where`);
            // that is another rule's read, not the repair's.
            if (where.afUserId === undefined) return []
            db.claimReads++
            if (db.claimsThrow) throw new Error('claims table unavailable')
            return db.claims.filter((c) => c.leagueId === where.leagueId && c.afUserId === where.afUserId)
          }),
      },
      league: { findUnique: () => lazy(() => ({ settings: null })) },
      appUser: { findMany: () => lazy(() => []) },
      userProfile: { findMany: () => lazy(() => []) },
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

const L = 'league-yahoo'
const ME = 'af-user-importer'
const MATE = 'af-user-league-mate'
const KEY = '470.l.1361311'
const T = (n: number) => `${KEY}.t.${n}`
const HIDDEN = '--hidden--'
const TEAMS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

/** What the fixed adapter emits for a league whose guids are all hidden: each team keyed by itself. */
function normalized(opts: { provider?: string; readAs?: string | null; viewerTeam?: string | null; teams?: number[] } = {}) {
  return {
    source: { source_provider: opts.provider ?? 'yahoo', source_league_id: KEY, source_season_id: '2026', import_batch_id: null, imported_at: '2026-12-23T20:00:00Z' },
    league: { season: 2026 },
    read_as_user_id: opts.readAs === undefined ? ME : opts.readAs,
    viewer_source_team_id: opts.viewerTeam === undefined ? T(4) : opts.viewerTeam,
    viewer_signal: 'yahoo_marker',
    rosters: (opts.teams ?? TEAMS).map((n) => ({
      source_team_id: T(n),
      source_manager_id: T(n),
      owner_name: `Manager ${n}`,
      team_name: `Team ${n}`,
      avatar_url: null,
      is_commissioner: n === 1,
      is_co_commissioner: false,
      is_orphan: false,
      wins: 0,
      losses: 0,
      ties: 0,
      points_for: 0,
      points_against: 0,
      player_ids: [`sleeper:${n}00`],
      starter_ids: [],
      reserve_ids: [],
      taxi_ids: [],
    })),
    standings: [],
    schedule: [],
  } as any
}

/**
 * The league as production holds it: every team's manager id is the placeholder, every team is
 * claimed by the importer, and the one roster keyed to the importer is the FIRST team's (the
 * rest fell back to a placeholder key, because the importer's key was already taken).
 */
function seedProductionState() {
  for (const n of TEAMS) {
    db.teams.push({ id: `t-${T(n)}`, leagueId: L, externalId: T(n), claimedByUserId: ME, platformUserId: HIDDEN })
    db.rosters.push({
      id: `r-${n}`,
      leagueId: L,
      platformUserId: n === 1 ? ME : `import:yahoo:${T(n)}`,
      playerData: { source_team_id: T(n), source_manager_id: HIDDEN, players: [`sleeper:${n}00`] },
    })
  }
}

const claimOf = (n: number) => db.teams.find((t) => t.externalId === T(n))?.claimedByUserId ?? null
const claimedTeams = () => db.teams.filter((t) => t.claimedByUserId !== null).map((t) => t.externalId)
const rosterKeyOf = (n: number) => db.rosters.find((r) => r.playerData?.source_team_id === T(n))?.platformUserId ?? null

beforeEach(() => {
  db.rosters = []
  db.teams = []
  db.claims = []
  db.seasonRosters = []
  db.seq = 0
  db.claimsThrow = false
  db.seasonThrow = false
  db.releases = []
  db.claimReads = 0
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('🛑 a background sync repairs a league the old import claimed wholesale', () => {
  it('leaves the importer exactly the one team Yahoo says is theirs', async () => {
    seedProductionState()
    expect(claimedTeams()).toHaveLength(10)

    await bootstrapLeagueFromNormalizedImport(L, normalized())

    expect(claimedTeams()).toEqual([T(4)])
    expect(claimOf(4)).toBe(ME)
  })

  it('writes the release only against claims that are still that account’s, in that league', async () => {
    seedProductionState()

    await bootstrapLeagueFromNormalizedImport(L, normalized())

    expect(db.releases).toHaveLength(1)
    const { where, data } = db.releases[0]!
    expect(where.leagueId).toBe(L)
    expect(where.claimedByUserId).toBe(ME)
    expect([...where.externalId.in].sort()).toEqual(TEAMS.filter((n) => n !== 4).map(T).sort())
    expect(data).toEqual({ claimedByUserId: null })
  })

  it('replaces the placeholder with each team’s own key as its manager id', async () => {
    seedProductionState()

    await bootstrapLeagueFromNormalizedImport(L, normalized())

    expect(db.teams.map((t) => t.platformUserId)).toEqual(TEAMS.map(T))
    expect(db.teams.some((t) => t.platformUserId === HIDDEN)).toBe(false)
  })

  it('moves "my roster" from the first team to the importer’s real team, with no key collision', async () => {
    seedProductionState()
    expect(rosterKeyOf(1)).toBe(ME)

    await bootstrapLeagueFromNormalizedImport(L, normalized())

    expect(rosterKeyOf(4)).toBe(ME)
    expect(rosterKeyOf(1)).toBe(T(1))
    expect(db.rosters).toHaveLength(10)
    expect(new Set(db.rosters.map((r) => r.platformUserId)).size).toBe(10)
    for (const n of TEAMS.filter((x) => x !== 4)) expect(rosterKeyOf(n)).toBe(T(n))
  })

  it('is settled after one pass: a second sync changes nothing and releases nothing', async () => {
    seedProductionState()
    await bootstrapLeagueFromNormalizedImport(L, normalized())
    const after = JSON.stringify([db.teams, db.rosters.map((r) => [r.id, r.platformUserId])])
    db.releases = []
    db.claimReads = 0

    await bootstrapLeagueFromNormalizedImport(L, normalized())

    expect(JSON.stringify([db.teams, db.rosters.map((r) => [r.id, r.platformUserId])])).toBe(after)
    expect(db.releases).toEqual([])
    // The common case costs nothing: not even a read of the account's claim rows.
    expect(db.claimReads).toBe(0)
  })

  it('lets a league mate hold their own team afterwards', async () => {
    seedProductionState()
    await bootstrapLeagueFromNormalizedImport(L, normalized())

    // What `claimExistingLeagueForMember` looks for: this manager's team, held by nobody.
    const theirs = db.teams.find((t) => t.platformUserId === T(7) && t.claimedByUserId === null)
    expect(theirs?.externalId).toBe(T(7))
  })
})

describe('🛑 a team the importer lets go stops opening as theirs', () => {
  it('its season roster goes back to the team, and the one on the team they keep stays with them', async () => {
    seedProductionState()
    // Opening a lineup moves a team's season roster to the account that holds the team.
    for (const n of [2, 4, 7]) {
      db.rosters.find((r) => r.playerData.source_team_id === T(n))!.redraftRosterId = `season-${n}`
      db.seasonRosters.push({ id: `season-${n}`, leagueId: L, ownerId: n === 7 ? HIDDEN : ME })
    }
    await bootstrapLeagueFromNormalizedImport(L, normalized())
    expect(Object.fromEntries(db.seasonRosters.map((r) => [r.id, r.ownerId]))).toEqual({ 'season-2': `t-${T(2)}`, 'season-4': ME, 'season-7': HIDDEN })
  })
})

describe('letting go of a team when its season roster cannot be reached', () => {
  it('still lets go, and the rest of this same sync still sees it that way', async () => {
    seedProductionState()
    db.seasonThrow = true
    await bootstrapLeagueFromNormalizedImport(L, normalized())
    expect(claimedTeams()).toEqual([T(4)])
    // The roster keys are derived from the claims, so a stale view would have kept the wrong team as "mine".
    expect([rosterKeyOf(1), rosterKeyOf(4)]).toEqual([T(1), ME])
  })
})

describe('🛑 the first read from Yahoo of a league that was pasted', () => {
  /** Pasted: numbered by the table, so team 4 is the paste's team 1. Yahoo's own numbers never match. */
  const pasted = (n: number) => `nfl.l.${KEY.split('.l.')[1]}.t.${n === 4 ? 1 : n < 4 ? n + 1 : n}`

  it('writes onto the teams that are there, claims and all, instead of adding ten more', async () => {
    for (const n of TEAMS) {
      db.teams.push({ id: `row-${n}`, leagueId: L, externalId: pasted(n), teamName: `Team ${n}`, claimedByUserId: n === 4 ? ME : n === 6 ? MATE : null, platformUserId: pasted(n) })
      db.rosters.push({ id: `roster-${n}`, leagueId: L, platformUserId: n === 4 ? ME : n === 6 ? MATE : pasted(n), playerData: { source_team_id: pasted(n), players: [] } })
      db.seasonRosters.push({ id: `season-${n}`, leagueId: L, ownerId: pasted(n) })
    }
    db.claims.push({ leagueId: L, afUserId: MATE, teamExternalId: pasted(6) })

    await bootstrapLeagueFromNormalizedImport(L, normalized())

    expect(db.teams.map((t) => [t.id, t.externalId, t.platformUserId])).toEqual(TEAMS.map((n) => [`row-${n}`, T(n), T(n)]))
    expect([claimOf(4), claimOf(6), claimedTeams().length]).toEqual([ME, MATE, 2])
    // The rosters were read again after the rename: the same ten rows, now with Yahoo's players on them.
    expect(db.rosters.map((r) => [r.id, r.playerData.source_team_id, r.playerData.players])).toEqual(TEAMS.map((n) => [`roster-${n}`, T(n), [`sleeper:${n}00`]]))
    expect(db.seasonRosters.map((r) => r.ownerId)).toEqual(TEAMS.map(T))
    expect(db.claims[0]!.teamExternalId).toBe(T(6))
  })
})

describe('the repair only acts on positive evidence', () => {
  it('releases nothing when the read was made with someone else’s credential', async () => {
    seedProductionState()

    await bootstrapLeagueFromNormalizedImport(L, normalized({ readAs: MATE }))

    expect(claimedTeams()).toHaveLength(10)
    expect(db.releases).toEqual([])
  })

  it('releases nothing when nobody is recorded as having made the read', async () => {
    seedProductionState()

    await bootstrapLeagueFromNormalizedImport(L, normalized({ readAs: null }))

    expect(claimedTeams()).toHaveLength(10)
    expect(db.releases).toEqual([])
  })

  it('releases nothing when Yahoo did not say which team is theirs', async () => {
    seedProductionState()

    await bootstrapLeagueFromNormalizedImport(L, normalized({ viewerTeam: null }))

    expect(claimedTeams()).toHaveLength(10)
    expect(db.releases).toEqual([])
  })

  it('releases nothing when the team named is not in the league Yahoo just returned', async () => {
    seedProductionState()

    await bootstrapLeagueFromNormalizedImport(L, normalized({ viewerTeam: '470.l.999.t.4' }))

    expect(claimedTeams()).toHaveLength(10)
    expect(db.releases).toEqual([])
  })

  it('releases nothing when Yahoo named a team it did not list in this same read', async () => {
    // The team is stored, and claimed, but this read's league does not contain it.
    seedProductionState()

    await bootstrapLeagueFromNormalizedImport(L, normalized({ teams: [1, 2, 3], viewerTeam: T(4) }))

    expect(db.releases).toEqual([])
    expect(db.teams.filter((t) => t.claimedByUserId === ME)).toHaveLength(10)
  })

  it('is a Yahoo repair only: the same shape from another provider is left alone', async () => {
    seedProductionState()

    await bootstrapLeagueFromNormalizedImport(L, normalized({ provider: 'espn' }))

    expect(claimedTeams()).toHaveLength(10)
    expect(db.releases).toEqual([])
  })

  it('never releases a team another account holds', async () => {
    seedProductionState()
    db.teams.find((t) => t.externalId === T(7))!.claimedByUserId = MATE

    await bootstrapLeagueFromNormalizedImport(L, normalized())

    expect(claimOf(7)).toBe(MATE)
    expect(claimedTeams().sort()).toEqual([T(4), T(7)].sort())
  })

  it('keeps a team the account claimed on purpose', async () => {
    seedProductionState()
    db.claims.push({ leagueId: L, afUserId: ME, teamExternalId: T(9) })

    await bootstrapLeagueFromNormalizedImport(L, normalized())

    expect(claimedTeams().sort()).toEqual([T(4), T(9)].sort())
  })

  it('ignores a claim row from a different league or a different account', async () => {
    seedProductionState()
    db.claims.push({ leagueId: 'another-league', afUserId: ME, teamExternalId: T(9) })
    db.claims.push({ leagueId: L, afUserId: MATE, teamExternalId: T(8) })

    await bootstrapLeagueFromNormalizedImport(L, normalized())

    expect(claimedTeams()).toEqual([T(4)])
  })

  it('releases nothing if the account’s own claim rows cannot be read', async () => {
    seedProductionState()
    db.claimsThrow = true

    await bootstrapLeagueFromNormalizedImport(L, normalized())

    expect(claimedTeams()).toHaveLength(10)
    expect(db.releases).toEqual([])
  })

  it('releases nothing when the account does not hold the team Yahoo named and is not being given it', async () => {
    // They hold only a wrong team; a sync never claims, so releasing it would leave them teamless.
    db.teams.push({ id: 't1', leagueId: L, externalId: T(1), claimedByUserId: ME, platformUserId: T(1) })
    db.teams.push({ id: 't4', leagueId: L, externalId: T(4), claimedByUserId: null, platformUserId: T(4) })

    await bootstrapLeagueFromNormalizedImport(L, normalized({ teams: [1, 4] }))

    expect(claimOf(1)).toBe(ME)
    expect(db.releases).toEqual([])
  })
})

describe('a fresh Yahoo import claims one team', () => {
  it('🛑 claims only the importer’s own team in a league whose guids are all hidden', async () => {
    // The gate now answers with the importer's TEAM key, the same key the rosters carry.
    await bootstrapLeagueFromNormalizedImport(L, normalized(), { userId: ME, sourceManagerId: T(4) })

    expect(claimedTeams()).toEqual([T(4)])
    expect(rosterKeyOf(4)).toBe(ME)
    expect(db.releases).toEqual([])
  })

  it('a re-import by the same person repairs their league and keeps their team', async () => {
    seedProductionState()

    await bootstrapLeagueFromNormalizedImport(L, normalized(), { userId: ME, sourceManagerId: T(4) })

    expect(claimedTeams()).toEqual([T(4)])
    expect(rosterKeyOf(4)).toBe(ME)
  })

  it('an import that picks up a wrong earlier claim releases it while claiming the right team', async () => {
    db.teams.push({ id: 't1', leagueId: L, externalId: T(1), claimedByUserId: ME, platformUserId: HIDDEN })
    db.teams.push({ id: 't4', leagueId: L, externalId: T(4), claimedByUserId: null, platformUserId: HIDDEN })

    await bootstrapLeagueFromNormalizedImport(L, normalized({ teams: [1, 4] }), { userId: ME, sourceManagerId: T(4) })

    expect(claimedTeams()).toEqual([T(4)])
  })

  it('does not count on a claim this pass is making for a DIFFERENT account than the one that read Yahoo', async () => {
    // The league mate read Yahoo (their team is 7, which nobody holds), but this pass claims team 7
    // for someone else. Releasing the league mate's other claim would leave them with no team.
    db.teams.push({ id: 't1', leagueId: L, externalId: T(1), claimedByUserId: MATE, platformUserId: T(1) })
    db.teams.push({ id: 't7', leagueId: L, externalId: T(7), claimedByUserId: null, platformUserId: T(7) })

    await bootstrapLeagueFromNormalizedImport(L, normalized({ teams: [1, 7], readAs: MATE, viewerTeam: T(7) }), { userId: ME, sourceManagerId: T(7) })

    expect(db.releases).toEqual([])
    expect(claimOf(1)).toBe(MATE)
  })

  it('an import does not release on behalf of a different account than the one that read Yahoo', async () => {
    seedProductionState()

    // The read was the league mate's; the stored claims are the first importer's.
    await bootstrapLeagueFromNormalizedImport(L, normalized({ readAs: MATE, viewerTeam: T(7) }), { userId: MATE, sourceManagerId: T(7) })

    expect(db.releases).toEqual([])
    expect(db.teams.filter((t) => t.claimedByUserId === ME)).toHaveLength(9)
  })
})
