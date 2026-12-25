// @vitest-environment node
/**
 * An imported league keeps its skin into the next season (owner, 2026-12-24). The new season is a new
 * `League` row, so these start from last season's rows and go through the real import paths, up to the write.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Team = { isCommissioner: boolean; claimedByUserId: string | null; platformUserId?: string | null }
type Row = {
  id: string; userId: string; platform: string; platformLeagueId: string; sport: string; season: number; createdAt: number
  leagueVariant: string | null; settings: Record<string, unknown> | null; teams: Team[]; sleeperUserId: string | null
}

const db = vi.hoisted(() => ({
  rows: [] as unknown[],
  written: [] as Array<{ create?: Record<string, unknown>; update?: Record<string, unknown>; data?: Record<string, unknown> }>,
  findFirst: null as unknown,
}))
const STOP = 'STOP_AFTER_LEAGUE_WRITE'

/** Enough of Prisma's `where` to prove a query asks for the right rows, not just that it was called. */
function matches(row: Row, where: Record<string, any>): boolean {
  return Object.entries(where).every(([field, want]) => {
    if (field === 'OR') return want.some((w: Record<string, any>) => matches(row, w))
    const have = (row as Record<string, any>)[field]
    if (want === null || typeof want !== 'object') return have === want
    if ('path' in want) return have?.[want.path[0]] === want.equals
    if ('in' in want) return want.in.includes(have)
    if ('lt' in want) return have < want.lt
    if ('not' in want) return have !== want.not
    if ('equals' in want) return want.mode === 'insensitive' ? have.toLowerCase() === want.equals.toLowerCase() : have === want.equals
    throw new Error(`the test table does not know ${field}: ${JSON.stringify(want)}`)
  })
}
const found = (args: any): Row[] =>
  (db.rows as Row[])
    .filter((r) => matches(r, args.where))
    .sort((a, b) => (args.orderBy?.season === 'desc' ? b.season - a.season : a.createdAt - b.createdAt))
    .slice(0, args.take ?? undefined)
    .map((r) => ({ ...r, teams: r.teams.filter((t) => t.isCommissioner), user: { profile: { sleeperUserId: r.sleeperUserId } } }))
const stop = (args: any) => {
  db.written.push(args)
  throw new Error(STOP)
}

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: {
      findMany: async (a: unknown) => found(a),
      findFirst: async (a: unknown) => (db.findFirst ? (db.findFirst as (a: unknown) => unknown)(a) : (found(a)[0] ?? null)),
      findUnique: async (a: any) => found({ where: a.where.userId_platform_platformLeagueId_season ?? a.where })[0] ?? null,
      create: async (a: unknown) => stop(a),
      update: async (a: unknown) => stop(a),
      upsert: async (a: unknown) => stop(a),
    },
    fantraxLeague: {
      findUnique: async () => ({ sourceLeagueId: 'fx', season: 2027 }),
      findMany: async () => [{ id: 'snapshot-a' }, { id: 'snapshot-b' }],
    },
    leagueNativeConversion: { findFirst: async () => null },
    deletedLeagueTombstone: { findUnique: async () => null, deleteMany: async () => ({ count: 0 }) },
  },
}))

import { persistImportedLeagueFromNormalization } from '@/lib/league-import/ImportedLeagueCommitService'
import { syncLeague } from '@/lib/league-sync-core'
import { LEAGUE_CUSTOM_SKIN_SETTINGS_KEY as KEY } from '@/lib/league/leagueCustomSkin'
import { getPickedLeagueSkin } from '@/lib/league/leagueCustomSkinStore'
import { withLastSeasonsSkin } from '@/lib/league/leagueSkinNextSeason'
import { processLeague } from '@/lib/league/sleeper-import-process'

let n = 0
const row = (over: Partial<Row> = {}): Row => ({
  id: `L${(n += 1)}`, userId: 'boss', platform: 'espn', platformLeagueId: '77', sport: 'NFL', season: 2026, createdAt: n, leagueVariant: null,
  settings: { [KEY]: 'cyberpunk' }, teams: [{ isCommissioner: true, claimedByUserId: 'boss' }], sleeperUserId: null, ...over,
})
const start = (over: Partial<Parameters<typeof withLastSeasonsSkin>[1]> = {}) =>
  withLastSeasonsSkin({ rules: 1 }, { existing: null, userId: 'boss', platform: 'espn', platformLeagueId: '77', sport: 'NFL', season: 2027, previousIds: [], ...over })
const skinOf = (settings: Record<string, unknown>) => settings[KEY] ?? null

beforeEach(() => {
  db.rows = []
  db.written = []
  db.findFirst = null
})

describe('the first write of a new season', () => {
  it('starts with the skin the league wore last season, and the platform’s own rules', async () => {
    db.rows = [row()]
    expect(await start()).toEqual({ rules: 1, [KEY]: 'cyberpunk' })
  })

  it('finds last season under the id the platform gave it then', async () => {
    db.rows = [row({ platform: 'sleeper', platformLeagueId: '111' })]
    expect(skinOf(await start({ platform: 'sleeper', platformLeagueId: '222', previousIds: ['111', '0', '', null] }))).toBe('cyberpunk')
    expect(skinOf(await start({ platform: 'sleeper', platformLeagueId: '222', previousIds: ['333'] }))).toBeNull()
  })

  it('takes the season before, not an older one: a skin taken off last season stays off', async () => {
    db.rows = [row({ season: 2025 }), row({ season: 2026, settings: { rules: 0 } })]
    expect(skinOf(await start())).toBeNull()
  })

  it('never looks at a later season', async () => {
    db.rows = [row({ season: 2028 })]
    expect(skinOf(await start())).toBeNull()
  })

  it('never takes a Yahoo skin by league number: Yahoo gives the number to another league each year', async () => {
    db.rows = [row({ platform: 'yahoo', platformLeagueId: 'nfl.l.5' })]
    expect(skinOf(await start({ platform: 'yahoo', platformLeagueId: 'nfl.l.5' }))).toBeNull()
    expect(skinOf(await start({ platform: 'yahoo', platformLeagueId: '470.l.9', previousIds: ['nfl.l.5'] }))).toBe('cyberpunk')
  })

  it('never crosses sports: ESPN numbers each sport’s leagues separately', async () => {
    db.rows = [row({ sport: 'NBA' })]
    expect(skinOf(await start())).toBeNull()
    expect(skinOf(await start({ sport: 'NBA' }))).toBe('cyberpunk')
  })

  it('a database error costs the skin, never the import', async () => {
    vi.spyOn(console, 'warn').mockImplementationOnce(() => {})
    db.findFirst = () => {
      throw new Error('db down')
    }
    expect(await start()).toEqual({ rules: 1 })
  })
})

describe('only the first write', () => {
  it('a league already set up is left as it is, so Standard stays Standard', async () => {
    db.rows = [row()]
    expect(skinOf(await start({ existing: { settings: { rules: 1 }, leagueVariant: null } }))).toBeNull()
    expect(skinOf(await start({ existing: { settings: {}, leagueVariant: null } }))).toBeNull()
  })

  it('a results-only row nobody could open yet still counts as new', async () => {
    db.rows = [row()]
    expect(skinOf(await start({ existing: { settings: { rules: 1 }, leagueVariant: 'legacy_summary' } }))).toBe('cyberpunk')
    expect(skinOf(await start({ existing: { settings: null, leagueVariant: null } }))).toBe('cyberpunk')
  })
})

describe('whose skin', () => {
  const noir = { [KEY]: 'noir' }
  const mateDressed = (over: Partial<Row> = {}) => row({ userId: 'mate', settings: noir, teams: [{ isCommissioner: true, claimedByUserId: null }], ...over })

  it('a league mate who imports the new season first gets the commissioner’s, since everyone joins their copy', async () => {
    db.rows = [mateDressed(), row()]
    expect(skinOf(await start({ userId: 'mate' }))).toBe('cyberpunk')
    expect(skinOf(await start({ userId: 'somebody-new' }))).toBe('cyberpunk')
  })

  it('a commissioner who joined somebody else’s copy counts too', async () => {
    db.rows = [row({ userId: 'mate', teams: [{ isCommissioner: true, claimedByUserId: 'boss' }] })]
    expect(skinOf(await start({ userId: 'somebody-new' }))).toBe('cyberpunk')
  })

  it('a skin a league mate put on their own copy goes on with them and to nobody else', async () => {
    db.rows = [mateDressed()]
    expect(skinOf(await start({ userId: 'mate' }))).toBe('noir')
    expect(skinOf(await start({ userId: 'boss' }))).toBeNull()
  })

  it('on Sleeper the commissioner’s copy follows by itself, so theirs is read across, not stored on another copy', async () => {
    const sleeper = { platform: 'sleeper', platformLeagueId: '111' }
    const next = { platform: 'sleeper', platformLeagueId: '222', previousIds: ['111'] }
    db.rows = [row(sleeper), mateDressed(sleeper)]
    expect(skinOf(await start({ ...next, userId: 'boss' }))).toBe('cyberpunk')
    expect(skinOf(await start({ ...next, userId: 'mate' }))).toBe('noir')
    expect(skinOf(await start({ ...next, userId: 'somebody-new' }))).toBeNull()
  })
})

describe('every way a new season comes in', () => {
  const sleeperLeague = { league_id: '222', previous_league_id: '111', name: 'Tree Keeper', season: '2027', settings: { type: 2 } }
  const lastSeason = () => row({ platform: 'sleeper', platformLeagueId: '111' })

  it('the Sleeper season job and quick import', async () => {
    db.rows = [lastSeason()]
    await expect(processLeague(sleeperLeague as never, 'boss', 2027, 'NFL' as never)).rejects.toThrow(STOP)
    expect(db.written[0]?.create?.settings).toEqual({ type: 2, [KEY]: 'cyberpunk' })
  })

  it('the same import run again after the commissioner chose Standard', async () => {
    db.rows = [lastSeason(), row({ platform: 'sleeper', platformLeagueId: '222', season: 2027, settings: { type: 2 } })]
    await expect(processLeague(sleeperLeague as never, 'boss', 2027, 'NFL' as never)).rejects.toThrow(STOP)
    expect(db.written[0]?.update?.settings).toEqual({ type: 2 })
  })

  const normalized = (provider: string, id: string, previous: string[]) => ({
    source: { source_provider: provider, source_league_id: id, imported_at: '2027-08-01T00:00:00.000Z' },
    league: { name: 'Tree Keeper', sport: 'NFL', season: 2027, leagueSize: 12, isDynasty: false },
    previous_seasons: previous.map((source_league_id) => ({ season: '2026', source_league_id })),
    rosters: [], scoring: null, schedule: [], draft_picks: [], transactions: [], standings: [], player_map: {}, coverage: {},
  })
  it.each([
    ['espn', '77', '77'],
    ['mfl', '77', '77'],
    ['fleaflicker', '77', null],
    ['yahoo', '470.l.9', '461.l.4'],
    ['fantrax', 'snapshot-a', 'snapshot-last-year'],
    ['sleeper', '222', '111'],
  ])('importing it from %s', async (provider, id, previous) => {
    db.rows = [row({ platform: provider, platformLeagueId: previous ?? id })]
    await expect(
      persistImportedLeagueFromNormalization({
        userId: 'boss', provider: provider as never, normalized: normalized(provider, id, previous ? [previous] : []) as never,
      }),
    ).rejects.toThrow(STOP)
    expect((db.written[0]?.data?.settings as Record<string, unknown>)[KEY]).toBe('cyberpunk')
  })

  it('the older re-sync, for a league that keeps its id from season to season', async () => {
    db.rows = [row({ platform: 'sleeper', platformLeagueId: '222' })]
    vi.stubGlobal('fetch', async (url: string) => ({ ok: true, json: async () => (url.endsWith('/rosters') ? [] : { name: 'T', season: '2027', total_rosters: 12, settings: { type: 2 } }) }))
    try {
      await expect(syncLeague('boss', 'sleeper', '222')).rejects.toThrow(STOP)
    } finally {
      vi.unstubAllGlobals()
    }
    expect((db.written[0]?.create?.settings as Record<string, unknown>)[KEY]).toBe('cyberpunk')
  })
})

describe('then everyone in the league sees it', () => {
  const mine = { id: 'mine', platform: 'sleeper', platformLeagueId: '222', season: 2027, settings: {} }
  const followed = (over: Partial<Row> = {}) =>
    row({ platform: 'sleeper', platformLeagueId: '222', season: 2027, teams: [{ isCommissioner: true, claimedByUserId: null, platformUserId: '900' }], sleeperUserId: '900', ...over })

  it('from a copy the season job wrote, which records nobody as holding a team', async () => {
    db.rows = [followed()]
    expect(await getPickedLeagueSkin(mine)).toBe('cyberpunk')
  })

  it('but not from a league mate’s copy, or one with no Sleeper account linked', async () => {
    db.rows = [followed({ userId: 'mate', sleeperUserId: '901' }), followed({ sleeperUserId: null })]
    expect(await getPickedLeagueSkin(mine)).toBeNull()
  })

  it('nor when somebody else holds the commissioner’s team', async () => {
    db.rows = [followed({ teams: [{ isCommissioner: true, claimedByUserId: 'new-boss', platformUserId: '900' }] })]
    expect(await getPickedLeagueSkin(mine)).toBeNull()
  })

  it('on Fantrax, where each person’s import of one league has its own id', async () => {
    db.rows = [row({ platform: 'fantrax', platformLeagueId: 'snapshot-b', season: 2027 })]
    expect(await getPickedLeagueSkin({ ...mine, platform: 'fantrax', platformLeagueId: 'snapshot-a' })).toBe('cyberpunk')
  })
})
