import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * `/core/rankings` loader and its daily snapshot writer, against an in-memory
 * Prisma double that honours the `where` clauses the loader actually sends.
 *
 * ⚠ THE DOUBLE FILTERS BY ID ON PURPOSE. A mock that returned every row for every
 * query would let `loadCareerLedger([you])` hand back the whole community, and a
 * test of "your XP" would pass while summing strangers' seasons.
 */

type LegacyRow = {
  id: string
  userId: string
  name: string
  sleeperLeagueId: string
  season: number
  sport: string
  leagueType: string
  scoringType: string
  specialtyFormat: string
  isSF: boolean
  isTEP: boolean
  teamCount: number
  playoffTeams: number
  status: string
  winnerRosterId: number | null
  updatedAt: Date
  rosters: Array<{
    wins: number
    losses: number
    ties: number
    pointsFor: number
    isChampion: boolean
    finalStanding: number | null
    playoffSeed: number | null
    updatedAt: Date
  }>
}

const state = {
  profiles: [] as Array<Record<string, unknown>>,
  links: [] as Array<{ id: string; legacyUserId: string | null }>,
  legacy: [] as LegacyRow[],
  cache: new Map<string, unknown>(),
  failProfiles: false,
  identities: [] as Array<{ userId: string }>,
  upserts: [] as Array<{ key: string; data: unknown }>,
  gmWrites: [] as string[],
  rankWrites: [] as Array<{ userId: string; xpTotal: bigint; xpLevel: number }>,
}

function inList(where: unknown, path: string[]): string[] | null {
  let cur: unknown = where
  for (const p of path) cur = (cur as Record<string, unknown> | undefined)?.[p]
  return Array.isArray(cur) ? (cur as string[]) : null
}

vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRaw: vi.fn(async () => {
      if (state.failProfiles) throw new Error('db down')
      return state.profiles
    }),
    league: { findMany: vi.fn(async () => []) },
    platformIdentity: { findMany: vi.fn(async () => state.identities) },
    guillotineSurvivalLog: { findMany: vi.fn(async () => []) },
    survivorSeasonSnapshot: { findMany: vi.fn(async () => []) },
    managerFranchiseProfile: {
      upsert: vi.fn(async (args: { where: { managerId: string } }) => {
        state.gmWrites.push(args.where.managerId)
        return {}
      }),
    },
    // The daily snapshot's level refresh writes through `calculateAndSaveRank`.
    userProfile: {
      upsert: vi.fn(async (args: { where: { userId: string }; update: { xpTotal: bigint; xpLevel: number } }) => {
        state.rankWrites.push({ userId: args.where.userId, xpTotal: args.update.xpTotal, xpLevel: args.update.xpLevel })
        return {}
      }),
    },
    appUser: {
      findMany: vi.fn(async (args: { where: unknown }) => {
        const ids = inList(args.where, ['id', 'in']) ?? []
        return state.links.filter((l) => ids.includes(l.id))
      }),
    },
    legacyLeague: {
      findMany: vi.fn(async (args: { where: unknown }) => {
        const ids = inList(args.where, ['userId', 'in']) ?? []
        return state.legacy.filter((l) => ids.includes(l.userId))
      }),
    },
    franchiseSeason: { findMany: vi.fn(async () => []) },
    // The ledger's claimed-team source (see __tests__/career-ledger-claimed-teams.test.ts).
    // Without these the loader silently takes that source's degrade path on every test.
    leagueTeam: { findMany: vi.fn(async () => []) },
    leagueSeason: { findMany: vi.fn(async () => []) },
    sportsDataCache: {
      findMany: vi.fn(async (args: { where: unknown }) => {
        const keys = inList(args.where, ['cacheKey', 'in']) ?? []
        return keys.filter((k) => state.cache.has(k)).map((k) => ({ cacheKey: k, data: state.cache.get(k) }))
      }),
      findFirst: vi.fn(async () => {
        const keys = [...state.cache.keys()].filter((k) => k.startsWith('core-rankings:daily:v1:')).sort()
        return keys.length ? { cacheKey: keys[0] } : null
      }),
      findUnique: vi.fn(async (args: { where: { cacheKey: string } }) =>
        state.cache.has(args.where.cacheKey) ? { cacheKey: args.where.cacheKey } : null,
      ),
      upsert: vi.fn(async (args: { where: { cacheKey: string }; create: { data: unknown } }) => {
        state.upserts.push({ key: args.where.cacheKey, data: args.create.data })
        state.cache.set(args.where.cacheKey, args.create.data)
        return {}
      }),
    },
  },
}))

vi.mock('@/lib/core-app/leagueStandings', () => ({ getLeagueStandings: vi.fn(async () => null) }))
vi.mock('@/lib/core-app/playerFinder', () => ({ searchPlayers: vi.fn(async () => []) }))

let n = 0
function league(userId: string, over: Partial<LegacyRow> & { wins: number; losses: number; champ?: boolean; seed?: number | null }): LegacyRow {
  n += 1
  const { wins, losses, champ = false, seed = null, ...rest } = over
  return {
    id: `LL${n}`,
    userId,
    name: `League ${n}`,
    sleeperLeagueId: `S${n}`,
    season: 2024,
    sport: 'nfl',
    leagueType: 'Redraft',
    scoringType: 'PPR',
    specialtyFormat: 'standard',
    isSF: false,
    isTEP: false,
    teamCount: 12,
    playoffTeams: 6,
    status: 'complete',
    winnerRosterId: champ ? 1 : 2,
    updatedAt: new Date('2026-09-01T00:00:00Z'),
    rosters: [
      {
        wins,
        losses,
        ties: 0,
        pointsFor: 100 * wins + 1200,
        isChampion: champ,
        finalStanding: null,
        playoffSeed: seed,
        updatedAt: new Date('2026-09-02T00:00:00Z'),
      },
    ],
    ...rest,
  }
}

const NOW = new Date('2026-09-16T16:00:00Z') // Wednesday, Eastern

beforeEach(() => {
  vi.resetModules()
  n = 0
  state.failProfiles = false
  state.identities = []
  state.upserts = []
  state.gmWrites = []
  state.rankWrites = []
  state.cache = new Map()
  state.profiles = [
    { userId: 'u1', username: 'alice', displayName: null, avatarUrl: null, xp_total: BigInt(0), rank_calculated_at: new Date('2026-09-10T00:00:00Z') },
    { userId: 'u2', username: 'bob', displayName: null, avatarUrl: null, xp_total: null, rank_calculated_at: new Date('2026-09-10T00:00:00Z') },
    { userId: 'u3', username: 'cara', displayName: null, avatarUrl: null, xp_total: null, rank_calculated_at: new Date('2026-09-10T00:00:00Z') },
  ]
  state.links = [
    { id: 'u1', legacyUserId: 'L1' },
    { id: 'u2', legacyUserId: 'L2' },
    { id: 'u3', legacyUserId: 'L3' },
  ]
  state.legacy = [
    ...Array.from({ length: 5 }, (_, i) => league('L1', { wins: 11, losses: 3, champ: i < 2, seed: 1, season: 2020 + i })),
    ...Array.from({ length: 5 }, (_, i) => league('L2', { wins: 5, losses: 9, seed: null, season: 2020 + i })),
    league('L3', { wins: 14, losses: 0, champ: true, seed: 1 }),
  ]
})

describe('getRankingsData — community scope', () => {
  it('ranks on the ledger, states who is left off, and reads movement from the stored snapshot', async () => {
    // Seven Eastern days before 2026-09-16 is 2026-09-09: bob was #1, alice #2.
    state.cache.set('core-rankings:daily:v1:2026-09-09', {
      date: '2026-09-09',
      population: 3,
      rows: [
        { u: 'u2', r: 1, s: 60 },
        { u: 'u1', r: 2, s: 55 },
      ],
    })
    const { getRankingsData } = await import('@/lib/core-app/rankings')
    const data = await getRankingsData('u1', null, {}, NOW)

    expect(data.scope).toBe('global')
    expect(data.population).toBe(3)
    const g = data.global!
    expect(g.rows.map((r) => [r.handle, r.rank, r.movement])).toEqual([
      ['alice', 1, 1],
      ['bob', 2, -1],
    ])
    expect(g.belowSample).toBe(1) // cara: one league-season under the default floor of 3
    expect(g.you).toMatchObject({ rank: 1, of: 2 })
    expect(g.you?.movement.sevenDay).toBe(1)
    expect(g.movementTracked).toBe(true)
    expect(g.trackingSince).toBe('2026-09-09')
    expect(g.rows[0].isYou).toBe(true)
    expect(g.rows[1].compareHref).toContain('user=bob')
    expect(g.freshness.ledgerRows).toBe(11)
    expect(data.shareUrl).toBe('/api/share/career-card?design=rank')
  })

  it('computes YOUR XP from your own ledger only', async () => {
    const { getRankingsData } = await import('@/lib/core-app/rankings')
    const data = await getRankingsData('u1', null, {}, NOW)
    // alice: 55 wins, 2 titles, 5 berths, 5 years, 12-team leagues (+4 each).
    expect(data.you?.xp).toBe(55 * 10 + 2 * 200 + 5 * 30 + 5 * 10 + 5 * 4)
    // The stored total is 0, so the screen must say the two disagree.
    expect(data.reconciliation).toMatchObject({ stored: 0, matches: false })
  })

  it('does not track movement on a filtered board', async () => {
    const { getRankingsData } = await import('@/lib/core-app/rankings')
    const data = await getRankingsData('u1', null, { season: '2024', min: '1' }, NOW)
    const g = data.global!
    expect(g.movementTracked).toBe(false)
    expect(g.rows.every((r) => r.movement == null)).toBe(true)
    expect(data.filtersLabel).toBe('2024')
    // Cara now qualifies: min 1 and her only season is 2024.
    expect(g.rows.map((r) => r.handle)).toContain('cara')
  })

  it('opens the explain panel only for a manager on the board', async () => {
    const { getRankingsData } = await import('@/lib/core-app/rankings')
    const hit = await getRankingsData('u1', null, { explain: 'u2' }, NOW)
    expect(hit.global?.explain?.handle).toBe('bob')
    const miss = await getRankingsData('u1', null, { explain: 'u3' }, NOW)
    expect(miss.global?.explain).toBeNull()
  })

  it('renders an unavailable board without rows', async () => {
    const { getRankingsData } = await import('@/lib/core-app/rankings')
    const data = await getRankingsData('u1', null, { board: 'drafters' }, NOW)
    expect(data.global?.unavailable).toMatch(/no link back/)
    expect(data.global?.rows).toEqual([])
  })
})

describe('getRankingsData — portfolio scope', () => {
  it('lists every league-season you have, sorted newest first, with your season line', async () => {
    const { getRankingsData } = await import('@/lib/core-app/rankings')
    const data = await getRankingsData('u1', null, { scope: 'portfolio' }, NOW)
    const p = data.portfolio!
    expect(data.global).toBeNull()
    expect(p.rows.map((r) => r.season)).toEqual([2024, 2023, 2022, 2021, 2020])
    expect(p.seasons.map((s) => s.season)).toEqual([2020, 2021, 2022, 2023, 2024])
    expect(p.globalRank).toEqual({ rank: 1, of: 2 })
    // No snapshots at all: the 7-day line is empty, not a row of nulls.
    expect(p.daily).toEqual([])
  })
})

describe('the screen’s own data in Spanish', () => {
  /** Every figure in the payload, whatever sentence it sits in. */
  const figures = (value: unknown) =>
    (JSON.stringify(value).replace(/(\d)[.,\u00a0](?=\d{3}\b)/g, '$1').match(/\d+(?:\.\d+)?/g) ?? []).sort()

  it.each([
    ['community', {}],
    ['why a row is where it is', { explain: 'u2' }],
    ['a filtered board', { type: 'redraft', format: 'ppr', min: '1' }],
    ['a board with no data', { board: 'drafters' }],
    ['portfolio', { scope: 'portfolio' }],
  ])('%s: the same figures, in the reader’s words', async (_name, params: Record<string, string>) => {
    const { getRankingsData } = await import('@/lib/core-app/rankings')
    const en = await getRankingsData('u1', null, params, NOW)
    const es = await getRankingsData('u1', null, params, NOW, 'es')
    expect({ ...es, computedAt: null }).not.toEqual({ ...en, computedAt: null })
    expect(figures({ ...es, computedAt: null })).toEqual(figures({ ...en, computedAt: null }))
  })

  it('words your XP, your finishes and the filters, and keeps the keys the screen colours by', async () => {
    const { getRankingsData } = await import('@/lib/core-app/rankings')
    const params = { scope: 'portfolio', type: 'redraft' }
    const en = await getRankingsData('u1', null, params, NOW)
    const es = await getRankingsData('u1', null, params, NOW, 'es')
    expect(en.xpRows[0].detail).toBe('55 wins × 10')
    expect(es.xpRows[0].detail).toBe('55 victorias × 10')
    expect([en.filtersLabel, es.filtersLabel]).toEqual(['Redraft', 'Redraft'])
    expect(en.portfolio!.rows.map((r) => r.finishKey)).toContain('champion')
    expect(es.portfolio!.rows.map((r) => r.finishKey)).toEqual(en.portfolio!.rows.map((r) => r.finishKey))
    expect(new Set(es.portfolio!.rows.map((r) => r.finish))).not.toEqual(new Set(en.portfolio!.rows.map((r) => r.finish)))
  })

  it('compares two managers in Spanish with the same figures and the same winner of each line', async () => {
    const { getCompareData } = await import('@/lib/core-app/rankings')
    const en = await getCompareData('u1', 'bob', {})
    const es = await getCompareData('u1', 'bob', {}, 'es')
    if (!en.ok || !es.ok) throw new Error('expected both to compare')
    expect(es.data.metrics.map((m) => m.leader)).toEqual(en.data.metrics.map((m) => m.leader))
    expect(es.data.metrics.map((m) => m.label)).not.toEqual(en.data.metrics.map((m) => m.label))
    expect(figures(es.data)).toEqual(figures(en.data))
  })
})

describe('getRankCardData — the share image', () => {
  const figures = (c: { components: Array<{ points: number; credit: number | null; value: string }> } & Record<string, unknown>) => ({
    ...Object.fromEntries(['rank', 'metric', 'score', 'level', 'levelName', 'tier', 'confidence', 'handle'].map((k) => [k, c[k]])),
    components: c.components.map((x) => [x.points, x.credit, x.value.match(/[\d.]+/g)]),
  })

  it('words the community card in the reader’s language, with the same figures', async () => {
    const { getRankCardData } = await import('@/lib/core-app/rankings')
    const en = (await getRankCardData('u1', { board: 'titles' }))!
    const es = (await getRankCardData('u1', { board: 'titles' }, 'es'))!
    expect(en).toMatchObject({ scopeLabel: 'AllFantasy community', boardLabel: 'Titles', filtersLabel: 'All leagues', rank: { rank: 1, of: 2 } })
    expect(es).toMatchObject({ scopeLabel: 'Comunidad de AllFantasy', boardLabel: 'Títulos', filtersLabel: 'Todas las ligas' })
    expect(en.sample).toMatch(/^\d+ league-seasons · [\d,]+ games$/)
    expect(es.sample).toMatch(/^\d+ temporadas de liga · \d+\u00a0partidos$/)
    expect(figures(es)).toEqual(figures(en))
  })

  it('does the same for the portfolio card, and carries the filters', async () => {
    const { getRankCardData } = await import('@/lib/core-app/rankings')
    const params = { scope: 'portfolio', type: 'redraft', format: 'half' }
    const en = await getRankCardData('u1', { scope: 'portfolio' })
    const es = await getRankCardData('u1', { scope: 'portfolio' }, 'es')
    expect(en).toMatchObject({ scopeLabel: 'Across my imported leagues', boardLabel: 'AF manager score', rank: { rank: 1, of: 2 } })
    expect(es).toMatchObject({ scopeLabel: 'En todas mis ligas importadas', boardLabel: 'Puntuación AF' })
    expect(figures(es!)).toEqual(figures(en!))
    // Nothing in the double is half PPR, so there is no score to put on a card.
    expect(await getRankCardData('u1', params, 'es')).toBeNull()
  })
})

describe('runRankingsDailySnapshot', () => {
  it('writes today’s Overall board once, keyed on the Eastern date', async () => {
    const { runRankingsDailySnapshot } = await import('@/lib/core-app/rankingsCommunity')
    const first = await runRankingsDailySnapshot(new Date('2026-09-17T02:30:00Z')) // still the 16th in New York
    expect(first).toMatchObject({ date: '2026-09-16', written: 1, alreadyWritten: 0, failed: 0, population: 2 })
    expect(state.upserts).toHaveLength(1)
    expect(state.upserts[0].key).toBe('core-rankings:daily:v1:2026-09-16')
    expect((state.upserts[0].data as { rows: Array<{ u: string; r: number }> }).rows.map((r) => [r.u, r.r])).toEqual([
      ['u1', 1],
      ['u2', 2],
    ])

    const second = await runRankingsDailySnapshot(new Date('2026-09-17T03:00:00Z'))
    expect(second).toMatchObject({ written: 0, alreadyWritten: 1 })
    expect(state.upserts).toHaveLength(1)
  })

  it('rewrites only the stored levels that disagree with the ledger, on the first fire of the day', async () => {
    const { runRankingsDailySnapshot } = await import('@/lib/core-app/rankingsCommunity')
    // Every fixture profile is stale: u1 stores 0 XP, u2 and u3 store none.
    const first = await runRankingsDailySnapshot(NOW)
    expect(first).toMatchObject({ written: 1, failed: 0, levelsRefreshed: 3, levelsRefreshFailed: 0, levelsDeferred: 0 })
    expect(state.rankWrites.map((w) => w.userId).sort()).toEqual(['u1', 'u2', 'u3'])
    expect(state.gmWrites.sort()).toEqual(['u1', 'u2', 'u3'])
    const u1 = state.rankWrites.find((w) => w.userId === 'u1')!
    expect(Number(u1.xpTotal)).toBeGreaterThan(0)

    // Store exactly what was written; tomorrow nothing disagrees, so nothing is rewritten.
    for (const p of state.profiles) {
      p.xp_total = state.rankWrites.find((w) => w.userId === p.userId)!.xpTotal
    }
    state.rankWrites = []
    const next = await runRankingsDailySnapshot(new Date('2026-09-17T16:00:00Z'))
    expect(next).toMatchObject({ written: 1, levelsRefreshed: 0, levelsRefreshFailed: 0 })
    expect(state.rankWrites).toHaveLength(0)

    // Same day again: the snapshot exists, so the refresh does not run a second time.
    state.profiles[0].xp_total = BigInt(1)
    const again = await runRankingsDailySnapshot(new Date('2026-09-17T20:00:00Z'))
    expect(again).toMatchObject({ alreadyWritten: 1, levelsRefreshed: 0 })
    expect(state.rankWrites).toHaveLength(0)
  })

  it('counts a failure instead of throwing', async () => {
    state.failProfiles = true
    const { runRankingsDailySnapshot } = await import('@/lib/core-app/rankingsCommunity')
    const out = await runRankingsDailySnapshot(NOW)
    expect(out.failed).toBe(1)
    expect(out.errors[0]).toMatch(/rankings_snapshot: db down/)
    expect(state.upserts).toHaveLength(0)
  })

  it('does nothing when switched off', async () => {
    vi.stubEnv('CORE_RANKINGS_SNAPSHOT_DISABLED', 'true')
    try {
      const { runRankingsDailySnapshot } = await import('@/lib/core-app/rankingsCommunity')
      const out = await runRankingsDailySnapshot(NOW)
      expect(out).toMatchObject({ date: null, written: 0, alreadyWritten: 0, failed: 0 })
      expect(state.upserts).toHaveLength(0)
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe('recordText — the league board record', () => {
  it('shows a tie only when there is one, and reads a cached row without the field as no ties', async () => {
    const { recordText } = await import('@/lib/core-app/rankings')
    expect(recordText({ wins: 7, losses: 5, ties: 1 })).toBe('7-5-1')
    expect(recordText({ wins: 7, losses: 6, ties: 0 })).toBe('7-6')
    // A `leagueStandingsSummary` row cached before `ties` existed.
    expect(recordText({ wins: 7, losses: 6 })).toBe('7-6')
  })
})

describe('manager comparison by linked platform username', () => {
  it('resolves a linked username and applies the selected scoring scope independently', async () => {
    state.identities = [{ userId: 'u2' }]
    const { getCompareData } = await import('@/lib/core-app/rankings')
    const result = await getCompareData('u1', '@bobs-sleeper-name', { lookup: 'sleeper', compareScope: 'platform' })
    expect(result).toMatchObject({ ok: true, data: { filtersLabel: 'Sleeper', them: { handle: 'bob', leagueSeasons: 5 } } })
    const global = await getCompareData('u1', 'bobs-sleeper-name', { lookup: 'sleeper', compareScope: 'all', platform: 'sleeper' })
    expect(global).toMatchObject({ ok: true, data: { filtersLabel: 'All leagues', them: { handle: 'bob' } } })
  })

  it('declines ambiguous platform usernames', async () => {
    state.identities = [{ userId: 'u2' }, { userId: 'u3' }]
    const { getCompareData } = await import('@/lib/core-app/rankings')
    const result = await getCompareData('u1', 'same-display-name', { lookup: 'espn', compareScope: 'all' })
    expect(result).toMatchObject({ ok: false, reason: 'not-found' })
  })
})
