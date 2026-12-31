/**
 * The post-sync redraft roster refresh, and the store that tells it which leagues changed.
 *
 * 🛑 WHY THIS EXISTS. The collector rewrites `Roster.playerData` every ten minutes and nothing
 * followed it into `RedraftRosterPlayer`: 1,261 active imported rows measured 2026-09-13 for
 * players no longer on their team, 234 of them double-rostered. The fix has two halves and each
 * can silently do nothing — a store that never records a change, or a pass that never runs one —
 * so each half is pinned here on its own.
 */
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  apply: vi.fn(),
  resolveLeagues: vi.fn(),
  prisma: {
    leagueSyncState: { findUnique: vi.fn(), upsert: vi.fn(), update: vi.fn() },
    league: { updateMany: vi.fn() },
  },
}))

vi.mock('@/lib/prisma', () => ({ prisma: h.prisma }))
vi.mock('@/lib/import-os/collector/applySleeperLeagueSync', () => ({ applySleeperScopeToLeague: h.apply }))
vi.mock('@/lib/import-os/collector/enumerate', () => ({ resolveLeagueIdsForConnection: h.resolveLeagues }))

import { createPrismaSleeperSyncStore } from '@/lib/import-os/collector/prismaSyncStore'
import { refreshRedraftRosterPlayersAfterSync } from '@/lib/import-os/collector/refreshRedraftRosterPlayersAfterSync'

const connection = {
  runKey: 'sleeper:123:2026',
  provider: 'sleeper',
  externalLeagueId: '123',
  season: 2026,
  sport: 'NFL',
} as never

const applied = (over: Partial<{ imported: number; unchanged: number; removed: number }> = {}) => ({
  imported: 0, unchanged: 0, rejected: 0, removed: 0, notes: [], ...over,
})

function store() {
  return createPrismaSleeperSyncStore({
    connection,
    loadNormalized: async () => ({}) as never,
    reconcileRemovals: true,
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  h.resolveLeagues.mockResolvedValue([{ id: 'L1' }, { id: 'L2' }])
})

describe('the store records which leagues a sync changed the rosters of', () => {
  it('records every mirror league whose rosters changed', async () => {
    h.apply.mockResolvedValue(applied({ imported: 3 }))
    const s = store()
    await s.persistScope('rk', 'teams_rosters', [])
    expect(s.rosterChangedLeagueIds().sort()).toEqual(['L1', 'L2'])
  })

  it('records a league whose change was a removal alone', async () => {
    h.apply.mockImplementation(async ({ leagueId }: { leagueId: string }) =>
      leagueId === 'L1' ? applied({ removed: 1 }) : applied({ unchanged: 12 }),
    )
    const s = store()
    await s.persistScope('rk', 'teams_rosters', [])
    expect(s.rosterChangedLeagueIds()).toEqual(['L1'])
  })

  it('🛑 does not record a league whose rosters came back unchanged', async () => {
    // Nothing moved, so nothing is newly stale — and every league is re-synced every ten minutes.
    h.apply.mockResolvedValue(applied({ unchanged: 12 }))
    const s = store()
    await s.persistScope('rk', 'teams_rosters', [])
    expect(s.rosterChangedLeagueIds()).toEqual([])
  })

  it('🛑 does not record a change in any other scope', async () => {
    h.apply.mockResolvedValue(applied({ imported: 5 }))
    const s = store()
    await s.persistScope('rk', 'league_state', [])
    await s.persistScope('rk', 'transactions', [])
    await s.persistScope('rk', 'traded_picks', [])
    expect(s.rosterChangedLeagueIds()).toEqual([])
  })
})

const counts = { playersDropped: 2, playersCreated: 1, playersRepaired: 0 }

/** Discovery double: the leagues whose redraft rows disagree with their rosters. */
const needs = (...entries: Array<[string, number, number?]>) => async () =>
  entries.map(([leagueId, stale, missing = 0]) => ({ leagueId, stale, missing, unlinked: 0 }))

/** Discovery double including the third reason a league is listed: a roster with no redraft link. */
const needsWithUnlinked =
  (...entries: Array<{ leagueId: string; stale?: number; missing?: number; unlinked?: number; noSeason?: boolean }>) =>
  async () =>
    entries.map((e) => ({ stale: 0, missing: 0, unlinked: 0, ...e }))

describe('the post-sync refresh works on leagues that need it', () => {
  /*
   * 🛑 THE FAILURE THIS PINS, MEASURED 2026-09-13 17:29Z. One sync changed rosters in ~40 leagues,
   * 11 of which gained stale or missing rows; the pass reaches ~5 a run; nothing was dropped or
   * added. Changed-but-clean leagues were spending the budget, and a league past the cap was lost.
   */
  it('materializes only leagues that need work, largest gap first, and counts clean ones as skipped', async () => {
    const materialize = vi.fn(async (_leagueId: string) => counts)
    const out = await refreshRedraftRosterPlayersAfterSync({
      results: [{ rosterChangedLeagueIds: ['clean1', 'small', 'clean2', 'big'] }],
      maxLeagues: 10,
      budgetMs: 60_000,
      materialize,
      findLeaguesNeedingWork: needs(['small', 1], ['big', 3, 2]),
    })
    expect(materialize.mock.calls.map(([id]) => id)).toEqual(['big', 'small'])
    expect(out).toMatchObject({
      changedLeagues: 4, needingWork: 2, skippedClean: 2, carriedOver: 0, refreshed: 2, deferred: 0,
      playersDropped: 4, playersCreated: 2, discoveryError: null,
    })
  })

  it('🛑 carries over a league that needs work but did not change this run, after the changed ones', async () => {
    // The deferral from an earlier run: nothing persisted it, and it is found again anyway.
    const materialize = vi.fn(async (_leagueId: string) => counts)
    const out = await refreshRedraftRosterPlayersAfterSync({
      results: [{ rosterChangedLeagueIds: ['changed'] }],
      maxLeagues: 10,
      budgetMs: 60_000,
      materialize,
      findLeaguesNeedingWork: needs(['leftover', 9], ['changed', 1]),
    })
    expect(materialize.mock.calls.map(([id]) => id)).toEqual(['changed', 'leftover'])
    expect(out).toMatchObject({ carriedOver: 1, refreshed: 2 })
  })

  it('refreshes leagues that need work even when no roster changed this run', async () => {
    const materialize = vi.fn(async (_leagueId: string) => counts)
    const out = await refreshRedraftRosterPlayersAfterSync({
      results: [{ rosterChangedLeagueIds: [] }, {}],
      maxLeagues: 10,
      budgetMs: 60_000,
      materialize,
      findLeaguesNeedingWork: needs(['drifted', 2]),
    })
    expect(materialize.mock.calls.map(([id]) => id)).toEqual(['drifted'])
    expect(out).toMatchObject({ changedLeagues: 0, carriedOver: 1, refreshed: 1 })
  })

  it('materializes each league once, however many connections named it', async () => {
    const materialize = vi.fn(async (_leagueId: string) => counts)
    const out = await refreshRedraftRosterPlayersAfterSync({
      results: [{ rosterChangedLeagueIds: ['L1', 'L2'] }, { rosterChangedLeagueIds: ['L2'] }, {}],
      maxLeagues: 10,
      budgetMs: 60_000,
      materialize,
      findLeaguesNeedingWork: needs(['L1', 1], ['L2', 1]),
    })
    expect(materialize).toHaveBeenCalledTimes(2)
    expect(out.changedLeagues).toBe(2)
  })

  it('🛑 stops at the league cap and REPORTS what it deferred', async () => {
    const materialize = vi.fn(async (_leagueId: string) => counts)
    const out = await refreshRedraftRosterPlayersAfterSync({
      results: [{ rosterChangedLeagueIds: ['L1', 'L2', 'L3'] }],
      maxLeagues: 2,
      budgetMs: 60_000,
      materialize,
      findLeaguesNeedingWork: needs(['L1', 3], ['L2', 2], ['L3', 1]),
    })
    expect(materialize).toHaveBeenCalledTimes(2)
    expect(out).toMatchObject({ refreshed: 2, deferred: 1 })
  })

  it('🛑 stops starting leagues once the time budget is spent', async () => {
    let clock = 0
    const materialize = vi.fn(async (_leagueId: string) => {
      clock += 40_000
      return counts
    })
    const out = await refreshRedraftRosterPlayersAfterSync({
      results: [{ rosterChangedLeagueIds: ['L1', 'L2', 'L3'] }],
      maxLeagues: 10,
      budgetMs: 60_000,
      materialize,
      findLeaguesNeedingWork: needs(['L1', 3], ['L2', 2], ['L3', 1]),
      now: () => clock,
    })
    expect(materialize).toHaveBeenCalledTimes(2)
    expect(out).toMatchObject({ refreshed: 2, deferred: 1 })
  })

  it('🛑 one league failing does not stop the others, and the failure is reported', async () => {
    const materialize = vi.fn(async (leagueId: string) => {
      if (leagueId === 'L1') throw new Error('db down')
      return counts
    })
    const out = await refreshRedraftRosterPlayersAfterSync({
      results: [{ rosterChangedLeagueIds: ['L1', 'L2'] }],
      maxLeagues: 10,
      budgetMs: 60_000,
      materialize,
      findLeaguesNeedingWork: needs(['L1', 2], ['L2', 1]),
    })
    expect(out.refreshed).toBe(1)
    expect(out.errors).toEqual([{ leagueId: 'L1', error: 'db down' }])
  })

  it('🛑 a failed discovery falls back to the changed leagues, and says so', async () => {
    const materialize = vi.fn(async (_leagueId: string) => counts)
    const out = await refreshRedraftRosterPlayersAfterSync({
      results: [{ rosterChangedLeagueIds: ['L1', 'L2'] }],
      maxLeagues: 10,
      budgetMs: 60_000,
      materialize,
      findLeaguesNeedingWork: async () => {
        throw new Error('query timeout')
      },
    })
    expect(materialize.mock.calls.map(([id]) => id)).toEqual(['L1', 'L2'])
    expect(out).toMatchObject({ discoveryError: 'query timeout', needingWork: null, refreshed: 2 })
  })

  it('does nothing when no league needs work', async () => {
    const materialize = vi.fn()
    const out = await refreshRedraftRosterPlayersAfterSync({
      results: [{ rosterChangedLeagueIds: ['clean'] }],
      maxLeagues: 10,
      budgetMs: 60_000,
      materialize,
      findLeaguesNeedingWork: needs(),
    })
    expect(materialize).not.toHaveBeenCalled()
    expect(out).toMatchObject({ changedLeagues: 1, needingWork: 0, skippedClean: 1, refreshed: 0, deferred: 0 })
  })
})

/*
 * 🛑 THE DISCOVERY GAP, MEASURED IN PRODUCTION 2026-09-18. Both counts above read rosters that are
 * ALREADY linked to a redraft roster, so a roster with no link cannot put its league on the list —
 * and the linking (#1018) only happens inside the materializer, which only runs on a listed league.
 * 256 unlinked imported rosters across 35 leagues sat in that circle, 183 of them the orphan
 * rosters #1005 restored; in the hour after #1018 deployed only the 24 that happened to have stale
 * rows as well were reached.
 */
describe('a season that is short of teams', () => {
  it('🛑 reports the season rosters a pass added and corrected', async () => {
    const materialize = vi.fn(async (leagueId: string) =>
      leagueId === 'yahoo' ? { ...counts, seasonRostersAdded: 9, seasonRostersCorrected: 1 } : counts)
    const out = await refreshRedraftRosterPlayersAfterSync({
      results: [],
      maxLeagues: 10,
      budgetMs: 60_000,
      materialize,
      findLeaguesNeedingWork: needsWithUnlinked({ leagueId: 'yahoo', unlinked: 9 }, { leagueId: 'other', stale: 1 }),
    })
    expect(out).toMatchObject({ refreshed: 2, seasonRostersAdded: 9, seasonRostersCorrected: 1 })
  })

  /*
   * Source, not behaviour: no database runs here. Each condition below keeps a league that can never be
   * finished off the list, where it would take a slot from one that can on every run, forever.
   */
  it('🛑 is listed only where the pass can finish it', () => {
    const query = readFileSync('lib/import-os/collector/refreshRedraftRosterPlayersAfterSync.ts', 'utf8')
      .split('unlinked AS (')[1]!
      .split('SELECT coalesce(')[0]!
    // Only the season the league is in, which is the only one the completion touches.
    expect(query).toContain('rs.season = l.season')
    // Not one official on AllFantasy, nor a native one: the completion leaves both alone.
    expect(query).toContain("l.settings::jsonb #> '{switching,official}' IS NULL")
    expect(query).toContain("<> ALL(${native}::text[])")
    // An archived team is never given a season roster, so it must not count as one that is missing.
    expect(query).toContain(`t."lifecycleState" <> 'ARCHIVED'`)
  })
})

/* The query, and the rows it corrects, run against a real database in other-sport-names.db.integration.test.ts. */
describe("a league whose rows are named after another sport's player", () => {
  const listed = (leagueId: string, over: { stale?: number; unlinked?: number; misnamed?: number }) =>
    ({ leagueId, stale: 0, missing: 0, unlinked: 0, ...over })
  const run = (needing: ReturnType<typeof listed>[], maxLeagues = 10) => {
    const materialize = vi.fn(async (_leagueId: string) => counts)
    return refreshRedraftRosterPlayersAfterSync({
      results: [{ rosterChangedLeagueIds: [] }], maxLeagues, budgetMs: 60_000, materialize, findLeaguesNeedingWork: async () => needing,
    }).then((out) => ({ out, order: materialize.mock.calls.map(([id]) => id) }))
  }

  it('🛑 counts as rows to repair: ahead of a league that only needs a link, and the largest first', async () => {
    const { out, order } = await run([
      listed('linkOnly', { unlinked: 9 }), listed('few', { misnamed: 2 }), listed('moved', { stale: 3 }), listed('many', { misnamed: 200 }),
    ])
    expect(order).toEqual(['many', 'moved', 'few', 'linkOnly'])
    expect(out).toMatchObject({ misnamedRows: 202, unlinkedOnly: 1, refreshed: 4 })
  })

  it('what does not fit in this run is counted, and says how many rows are still wrong', async () => {
    const { out, order } = await run([listed('few', { misnamed: 2 }), listed('many', { misnamed: 200 })], 1)
    expect(order).toEqual(['many'])
    expect(out).toMatchObject({ misnamedRows: 202, refreshed: 1, deferred: 1 })
  })
})

/* The query itself runs against a real database in missing-season.db.integration.test.ts. */
describe('a league with no season at all', () => {
  const run = (over: Partial<Parameters<typeof refreshRedraftRosterPlayersAfterSync>[0]>) =>
    refreshRedraftRosterPlayersAfterSync({ results: [], maxLeagues: 10, budgetMs: 60_000, ...over })

  it('🛑 is given one, and its players are not projected twice', async () => {
    const materialize = vi.fn(async (_leagueId: string) => counts)
    const createSeason = vi.fn(async (_leagueId: string) => ({ created: true, players: { playersDropped: 0, playersCreated: 30, playersRepaired: 0 } }))
    const out = await run({
      materialize, createSeason,
      findLeaguesNeedingWork: needsWithUnlinked({ leagueId: 'none', unlinked: 12, noSeason: true }, { leagueId: 'linkOnly', unlinked: 1 }),
    })
    expect(createSeason.mock.calls.map(([id]) => id)).toEqual(['none'])
    expect(materialize.mock.calls.map(([id]) => id)).toEqual(['linkOnly'])
    expect(out).toMatchObject({ refreshed: 2, seasonsCreated: 1, playersCreated: 31, errors: [] })
  })

  it('one that cannot be created is reported, and does not stop the others', async () => {
    const out = await run({
      materialize: async () => counts,
      createSeason: async () => { throw new Error('db down') },
      findLeaguesNeedingWork: needsWithUnlinked({ leagueId: 'none', unlinked: 12, noSeason: true }, { leagueId: 'linkOnly', unlinked: 1 }),
    })
    expect(out).toMatchObject({ refreshed: 1, seasonsCreated: 0, errors: [{ leagueId: 'none', error: 'db down' }] })
  })

  it('🛑 is never created on the fallback list, where nothing has checked that it should be', async () => {
    const createSeason = vi.fn()
    await run({
      results: [{ rosterChangedLeagueIds: ['L1'] }], createSeason, materialize: async () => counts,
      findLeaguesNeedingWork: async () => { throw new Error('query timeout') },
    })
    expect(createSeason).not.toHaveBeenCalled()
  })
})

describe('a roster with no redraft link puts its league on the list', () => {
  it('materializes a league listed ONLY because a roster there has no link', async () => {
    const materialize = vi.fn(async (_leagueId: string) => counts)
    const out = await refreshRedraftRosterPlayersAfterSync({
      results: [{ rosterChangedLeagueIds: [] }],
      maxLeagues: 10,
      budgetMs: 60_000,
      materialize,
      findLeaguesNeedingWork: needsWithUnlinked({ leagueId: 'orphans', unlinked: 5 }),
    })
    expect(materialize.mock.calls.map(([id]) => id)).toEqual(['orphans'])
    expect(out).toMatchObject({ needingWork: 1, carriedOver: 1, unlinkedOnly: 1, refreshed: 1 })
  })

  it('🛑 rows to repair go first, and a link-only league still gets the next slot', async () => {
    // Not a tie-break for its own sake: until a link-only league is materialized ONCE, nothing
    // else will ever list it, so it must not sit behind every league that merely drifts.
    const materialize = vi.fn(async (_leagueId: string) => counts)
    const out = await refreshRedraftRosterPlayersAfterSync({
      results: [{ rosterChangedLeagueIds: [] }],
      maxLeagues: 10,
      budgetMs: 60_000,
      materialize,
      findLeaguesNeedingWork: needsWithUnlinked(
        { leagueId: 'linkOnly', unlinked: 9 },
        { leagueId: 'rows', stale: 2, missing: 1 },
      ),
    })
    expect(materialize.mock.calls.map(([id]) => id)).toEqual(['rows', 'linkOnly'])
    expect(out.unlinkedOnly).toBe(1)
  })

  it('🛑 among leagues with no rows to repair, the most unlinked rosters goes first', async () => {
    const materialize = vi.fn(async (_leagueId: string) => counts)
    await refreshRedraftRosterPlayersAfterSync({
      results: [{ rosterChangedLeagueIds: [] }],
      maxLeagues: 10,
      budgetMs: 60_000,
      materialize,
      findLeaguesNeedingWork: needsWithUnlinked(
        { leagueId: 'few', unlinked: 1 },
        { leagueId: 'many', unlinked: 12 },
      ),
    })
    expect(materialize.mock.calls.map(([id]) => id)).toEqual(['many', 'few'])
  })

  it('🛑 a league with rows to repair AND unlinked rosters is not counted as link-only', async () => {
    // The count answers "what would this pass have missed before?", so a league the old selector
    // already found must not inflate it.
    const materialize = vi.fn(async (_leagueId: string) => counts)
    const out = await refreshRedraftRosterPlayersAfterSync({
      results: [{ rosterChangedLeagueIds: [] }],
      maxLeagues: 10,
      budgetMs: 60_000,
      materialize,
      findLeaguesNeedingWork: needsWithUnlinked({ leagueId: 'both', stale: 4, unlinked: 3 }),
    })
    expect(out).toMatchObject({ needingWork: 1, unlinkedOnly: 0, refreshed: 1 })
  })

  it('🛑 a league that changed this run and is listed only for a link is NOT skipped as clean', async () => {
    const materialize = vi.fn(async (_leagueId: string) => counts)
    const out = await refreshRedraftRosterPlayersAfterSync({
      results: [{ rosterChangedLeagueIds: ['changed'] }],
      maxLeagues: 10,
      budgetMs: 60_000,
      materialize,
      findLeaguesNeedingWork: needsWithUnlinked({ leagueId: 'changed', unlinked: 2 }),
    })
    expect(materialize.mock.calls.map(([id]) => id)).toEqual(['changed'])
    expect(out).toMatchObject({ skippedClean: 0, carriedOver: 0, unlinkedOnly: 1, refreshed: 1 })
  })
})

/** The rule for WHICH rosters is SQL, and is tested against PostgreSQL in season-roster-records-db.test.ts. */
describe('season records are refreshed on every pass', () => {
  const pass = (over: Partial<Parameters<typeof refreshRedraftRosterPlayersAfterSync>[0]>) =>
    refreshRedraftRosterPlayersAfterSync({
      results: [{ rosterChangedLeagueIds: [] }],
      maxLeagues: 10,
      budgetMs: 60_000,
      materialize: vi.fn(async () => counts),
      findLeaguesNeedingWork: async () => [],
      ...over,
    })

  it('🛑 with no league needing roster work, no budget and no slots, and says how many', async () => {
    const refreshRecords = vi.fn(async () => ({ rosters: 24, leagues: 2 }))
    const out = await pass({ refreshRecords, maxLeagues: 0, budgetMs: 0 })
    expect(refreshRecords).toHaveBeenCalledTimes(1)
    expect(out).toMatchObject({ seasonRecords: { rosters: 24, leagues: 2 }, seasonRecordsError: null })
  })

  it('🛑 a failure is reported and does not cost the leagues their roster refresh', async () => {
    const materialize = vi.fn(async (_leagueId: string) => counts)
    const out = await pass({
      materialize,
      findLeaguesNeedingWork: needsWithUnlinked({ leagueId: 'L1', stale: 1 }),
      refreshRecords: async () => { throw new Error('statement timeout') },
    })
    expect(materialize).toHaveBeenCalledWith('L1')
    expect(out).toMatchObject({ refreshed: 1, seasonRecords: null, seasonRecordsError: 'statement timeout' })
  })

  it('🛑 season rosters called "Unknown" are named on every pass too, whatever happened to the records', async () => {
    const nameRosters = vi.fn(async () => 9)
    const out = await pass({ nameRosters, maxLeagues: 0, budgetMs: 0, refreshRecords: async () => { throw new Error('statement timeout') } })
    expect(nameRosters).toHaveBeenCalledTimes(1)
    expect(out.seasonRostersNamed).toBe(9)
  })

  it('a failed naming step is not a naming of nobody, and costs the leagues nothing', async () => {
    const materialize = vi.fn(async (_leagueId: string) => counts)
    const out = await pass({
      materialize,
      findLeaguesNeedingWork: needsWithUnlinked({ leagueId: 'L1', stale: 1 }),
      refreshRecords: async () => ({ rosters: 24, leagues: 2 }),
      nameRosters: async () => { throw new Error('statement timeout') },
    })
    expect(materialize).toHaveBeenCalledWith('L1')
    expect(out).toMatchObject({ refreshed: 1, seasonRecords: { rosters: 24, leagues: 2 }, seasonRostersNamed: null })
  })
})
