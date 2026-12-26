import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Which reads the digest makes, and what each one does to it. That the SQL itself ignores a rewrite and sees a
 * change is pinned on a real Postgres in `seasonOutlookFingerprint.db.test.ts`.
 *
 * The fake answers each query by the table it names, so a digest that stops asking for a table stops moving
 * when that table does.
 */
type Row = Record<string, unknown>
const db = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
  games: [] as unknown[],
  native: [] as unknown[],
  seasons: [] as unknown[],
  ownComputedAt: new Date('2026-12-25T07:50:00Z'),
  injuries: [] as unknown[],
  week: { season: '2026', week: 16 } as unknown,
  sql: [] as Array<{ text: string; values: unknown[] }>,
}))
const TABLES = [
  'league_player_weekly_scores', 'dw_matchup_facts', 'dw_transaction_facts', 'league_teams', 'guillotine_roster_states',
  'fantasy_projections', '"WeeklyMatchup"', 'rosters', 'leagues',
]
const reject = (v: unknown) => (v instanceof Error ? Promise.reject(v) : Promise.resolve(v))
vi.mock('@/lib/prisma', async () => {
  const { Prisma } = await import('@prisma/client')
  return {
    prisma: {
      $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
        const q = Prisma.sql(strings, ...(values as never[]))
        db.sql.push({ text: q.text, values: q.values as unknown[] })
        if (q.text.includes('FROM "SportsGame"')) return reject(db.games)
        const table = TABLES.find((t) => q.text.includes(t))
        if (!table) return Promise.reject(new Error(`unexpected query: ${q.text}`))
        const answer = db.answers[table] ?? '1/1'
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve([{ v: String(answer) }])
      },
      redraftMatchup: { findMany: () => reject(db.native) },
      redraftSeason: { findMany: () => reject(db.seasons) },
      aFProjectionSnapshot: {
        aggregate: async (q: { where: { computedAt: { lte: Date } } }) => {
          const counted = db.ownComputedAt <= q.where.computedAt.lte
          return { _max: { computedAt: counted ? db.ownComputedAt : null }, _count: { _all: counted ? 1 : 0 } }
        },
      },
      sportsInjury: {
        findMany: (q: { where: { sport: string } }) => {
          db.sql.push({ text: `injuries ${q.where.sport}`, values: [] })
          return reject(db.injuries)
        },
      },
    },
  }
})
vi.mock('@/lib/core-app/playerProjections', () => ({ latestProjectionWeek: () => reject(db.week) }))

const { rulesInSettings, seasonOutlookFingerprint } = await import('@/lib/core-app/seasonOutlookFingerprint')

const NOW = new Date('2026-12-25T23:30:00Z')
const LEAGUES = [
  { id: 'l1', sport: 'NFL', leagueType: 'redraft', platform: 'sleeper', platformLeagueId: 'p1', settings: { playoff_teams: 6 } as Row },
]
const KNOCKOUT = { id: 'l2', sport: 'NFL', leagueType: 'guillotine', platform: 'sleeper', platformLeagueId: 'p2', settings: {} as Row }
const OWN = { id: 'l3', sport: 'NFL', leagueType: 'redraft', platform: 'allfantasy', platformLeagueId: null, settings: {} as Row }
const game = (over: Row = {}) => ({
  season: 2026, week: 16, homeTeam: 'KC', awayTeam: 'DEN', status: 'in_progress', seasonType: 'regular',
  startTime: new Date('2026-12-25T22:00:00Z'), fetchedAt: new Date('2026-12-25T23:20:00Z'), ...over,
})
const injury = (over: Row = {}) => ({
  playerName: 'Ann Example', status: 'Questionable', type: null, description: null, week: 16, position: 'WR', team: 'KC', source: 'fp',
  date: new Date('2026-12-24T00:00:00Z'), fetchedAt: new Date('2026-12-25T23:20:00Z'), ...over,
})
const board = (leagues = LEAGUES, now = NOW) => seasonOutlookFingerprint(leagues, null, now)
const open = (leagues = LEAGUES, now = NOW) => seasonOutlookFingerprint(leagues, leagues[0].id, now)
const asked = (table: string) => db.sql.some((q) => q.text.includes(table))

const baseline = { ...db }
beforeEach(() => {
  Object.assign(db, baseline, { answers: {}, sql: [], games: [game()], injuries: [injury()] })
})

describe('seasonOutlookFingerprint', () => {
  it('is the same for the same inputs, and different for the board and the open league', async () => {
    expect(await board()).toBe(await board())
    expect(await open()).toBe(await open())
    expect(await open()).not.toBe(await board())
  })

  it('🛑 never compares when a row was written: the syncs rewrite unchanged rows every few minutes', async () => {
    await open([...LEAGUES, KNOCKOUT, OWN])
    const compared = db.sql.map((q) => q.text.match(/ROW\(([\s\S]*)\)::text, 0\)/)?.[1] ?? '')
    expect(compared.filter(Boolean).length).toBeGreaterThan(7)
    for (const columns of compared) {
      // `"updatedAt" < cutoff` asks whether a roster is too old to use, which is a yes or no.
      expect(columns.replace(/"updatedAt" < \$\d+/g, '')).not.toMatch(/updatedAt|createdAt|fetchedAt|lastUpdatedAt|lastSyncedAt|expiresAt/)
    }
  })

  it.each(['"WeeklyMatchup"', 'dw_matchup_facts', 'league_teams', 'leagues', 'league_player_weekly_scores'])(
    'moves both boards when %s changes',
    async (table) => {
      const before = [await board(), await open()]
      db.answers[table] = '1/2'
      expect(await board()).not.toBe(before[0])
      expect(await open()).not.toBe(before[1])
    },
  )

  it.each(['rosters', 'fantasy_projections', 'dw_transaction_facts'])(
    'reads %s only for the league on screen',
    async (table) => {
      const before = [await board(), await open()]
      db.sql = []
      db.answers[table] = '1/2'
      expect(await board()).toBe(before[0])
      expect(asked(table)).toBe(false)
      expect(await open()).not.toBe(before[1])
    },
  )

  it('moves the open league for a new projection week and for a recompute of our own projections', async () => {
    const before = await open()
    db.week = { season: '2026', week: 17 }
    const nextWeek = await open()
    expect(nextWeek).not.toBe(before)
    db.ownComputedAt = new Date('2026-12-25T23:00:00Z')
    expect(await open()).not.toBe(nextWeek)
  })

  it('🛑 counts a recompute only once no process can still hold the projections from before it', async () => {
    const at = (iso: string) => open(LEAGUES, new Date(iso))
    db.ownComputedAt = new Date('2026-12-25T23:28:00Z')
    const during = await at('2026-12-25T23:30:00Z')
    expect(await at('2026-12-25T23:37:00Z')).toBe(during)
    const after = await at('2026-12-25T23:38:30Z')
    expect(after).not.toBe(during)
    expect(await at('2026-12-25T23:50:00Z')).toBe(after)
  })

  it('moves the open league, not the board, for an injury', async () => {
    const before = [await board(), await open()]
    db.injuries = [injury({ status: 'Out' })]
    expect(await board()).toBe(before[0])
    expect(await open()).not.toBe(before[1])
    db.injuries = [injury({ fetchedAt: new Date('2026-12-25T23:29:00Z') })]
    expect(await open()).toBe(before[1])
  })

  it("asks for the open league's own sport's injuries, and prices only an NFL league", async () => {
    await open([{ ...LEAGUES[0], sport: 'nba' }])
    expect(asked('injuries NBA')).toBe(true)
    expect(asked('injuries NFL')).toBe(false)
    expect(asked('fantasy_projections')).toBe(false)
    expect(asked('"SportsGame"')).toBe(false)
  })

  describe('the NFL schedule', () => {
    it('moves for what a game IS, not for when its row was refreshed', async () => {
      const live = await board()
      db.games = [game({ fetchedAt: new Date('2026-12-25T23:29:00Z') })]
      expect(await board()).toBe(live)
      db.games = [game({ status: 'final' }), game({ homeTeam: 'PHI', awayTeam: 'DAL', status: 'scheduled', startTime: new Date('2026-12-27T18:00:00Z') })]
      expect(await board()).not.toBe(live)
    })

    it('moves when a live game has gone an hour without a refresh, because its points then count differently', async () => {
      const fresh = await board()
      expect(await board(LEAGUES, new Date('2026-12-26T00:19:00Z'))).toBe(fresh)
      expect(await board(LEAGUES, new Date('2026-12-26T00:21:00Z'))).not.toBe(fresh)
    })

    it('reads lineups only for a week under way: not before kickoff, and not once every game is final', async () => {
      db.games = [game({ startTime: new Date('2026-12-26T01:00:00Z'), status: 'scheduled' })]
      await board()
      expect(asked('league_player_weekly_scores')).toBe(false)
      db.games = [game({ status: 'final' })]
      await board()
      expect(asked('league_player_weekly_scores')).toBe(false)
      db.games = [game()]
      await board()
      expect(asked('league_player_weekly_scores')).toBe(true)
    })
  })

  it('watches who is out, and those rosters, only when a league knocks teams out', async () => {
    await board()
    expect(asked('guillotine_roster_states')).toBe(false)
    const leagues = [...LEAGUES, KNOCKOUT]
    const before = await board(leagues)
    db.answers.guillotine_roster_states = '1/2'
    const chopped = await board(leagues)
    expect(chopped).not.toBe(before)
    db.answers.rosters = '1/2'
    expect(await board(leagues)).not.toBe(chopped)
  })

  it('moves one of our own leagues for a score, a period and an owner', async () => {
    const leagues = [OWN]
    db.native = [{ homeScore: 10, homeRoster: { ownerId: 'u' } }]
    db.seasons = [{ currentWeek: 3 }]
    const seen = [await board(leagues)]
    db.native = [{ homeScore: 20, homeRoster: { ownerId: 'u' } }]
    seen.push(await board(leagues))
    db.seasons = [{ currentWeek: 4 }]
    seen.push(await board(leagues))
    db.native = [{ homeScore: 20, homeRoster: { ownerId: 'v' } }]
    seen.push(await board(leagues))
    expect(new Set(seen).size).toBe(4)
  })

  it('moves for a league rule, a name and a new league', async () => {
    const seen = [
      await board(),
      await board([{ ...LEAGUES[0], settings: { playoff_teams: 4 } }]),
      await board([{ ...LEAGUES[0], name: 'Renamed' } as never]),
      await board([...LEAGUES, { ...LEAGUES[0], id: 'l9', platformLeagueId: 'p9' }]),
    ]
    expect(new Set(seen).size).toBe(4)
  })

  it('🛑 a read that failed never matches a healthy one, and is not reused for as long as it keeps failing', async () => {
    const healthy = await board()
    db.answers['"WeeklyMatchup"'] = new Error('timeout')
    const failed = await board()
    expect(failed).not.toBe(healthy)
    expect(await board(LEAGUES, new Date(NOW.getTime() + 61_000))).not.toBe(failed)
  })
})

describe('rulesInSettings', () => {
  const settings = (at: string, coverage: number) => ({
    playoff_teams: 6,
    identity_mappings: { a: at },
    import_coverage: { coverage },
    importCanonical: { at },
    source_tracking: { imported_at: at },
    fantrax_presentation_synced_at: at,
    conceptRules: { concept: 'redraft', extensions: { aliasTags: ['idp'], keeperProvenance: { at } } },
  })

  it('leaves out what the importer writes about itself', () => {
    expect(rulesInSettings(settings('one', 1))).toEqual(rulesInSettings(settings('two', 2)))
  })

  it('🛑 keeps every rule, and any setting it has never heard of', () => {
    expect(rulesInSettings(settings('one', 1))).toEqual({
      playoff_teams: 6,
      conceptRules: { concept: 'redraft', extensions: { aliasTags: ['idp'] } },
    })
    expect(rulesInSettings({ some_new_rule: 1 })).toEqual({ some_new_rule: 1 })
  })

  it('copes with settings that are missing or not an object, and does not change the ones it was given', () => {
    expect(rulesInSettings(null)).toBeNull()
    expect(rulesInSettings(undefined)).toBeNull()
    expect(rulesInSettings([1])).toEqual([1])
    const given = settings('one', 1)
    rulesInSettings(given)
    expect(given).toEqual(settings('one', 1))
  })
})
