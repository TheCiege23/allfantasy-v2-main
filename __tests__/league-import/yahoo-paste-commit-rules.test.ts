/**
 * @vitest-environment node
 *
 * Which league row a Yahoo import writes when the league was, or is being, pasted. Goes through the real
 * commit: the prisma mock records the league write and stops the run there, so a rule that exists but is no
 * longer called turns this red. The rows below the league are `yahoo-paste-live-db.test.ts`'s.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type League = { id: string; userId: string; platform: string; platformLeagueId: string; season: number; sport: string; settings: unknown; createdAt: number }
const h = vi.hoisted(() => ({
  leagues: [] as League[],
  writes: [] as Array<{ op: 'update' | 'create'; id?: string; data: Record<string, any> }>,
  /** The team names each league was stored with. A league not named here holds the ones Yahoo answers with. */
  teams: {} as Record<string, string[]>,
  plan: vi.fn(),
  claimed: vi.fn(),
}))
const TEAMS = ['Alpha Dogs', 'Blitz Kids']
const STOP = 'STOP_AFTER_LEAGUE_WRITE'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => {
  const matches = (row: any, where: any) =>
    Object.entries(where).every(([field, want]: [string, any]) => {
      if (want === null || typeof want !== 'object') return row[field] === want
      if ('in' in want) return want.in.includes(row[field])
      if ('notIn' in want) return !want.notIn.includes(row[field])
      if ('not' in want) return row[field] !== want.not
      if ('endsWith' in want) return String(row[field]).endsWith(want.endsWith)
      throw new Error(`unsupported condition on ${field}`)
    })
  const find = ({ where }: any) => h.leagues.filter((row) => matches(row, where)).sort((a, b) => a.createdAt - b.createdAt)
  return {
    prisma: {
      league: {
        findFirst: async (args: any) => find(args)[0] ?? null,
        findMany: async (args: any) => find(args),
        update: async ({ where, data }: any) => { h.writes.push({ op: 'update', id: where.id, data }); throw new Error(STOP) },
        create: async ({ data }: any) => { h.writes.push({ op: 'create', data }); throw new Error(STOP) },
      },
      deletedLeagueTombstone: { findUnique: async () => null },
      leagueTeam: {
        findFirst: async (args: any) => { h.claimed(args.where.leagueId); return null },
        findMany: async ({ where }: any) =>
          (h.teams[where.leagueId] ?? TEAMS).map((teamName, i) => ({ id: `t${i}`, externalId: `nfl.l.5.t.${i + 1}`, teamName, ownerName: null, claimedByUserId: null })),
      },
      roster: { findMany: async () => [] },
      $transaction: async () => true,
    },
  }
})
vi.mock('@/lib/league-import/yahoo/pastedYahooCopies', () => ({ planOtherPastedYahooCopies: h.plan }))
vi.mock('@/lib/rank/calculateRank', () => ({ calculateAndSaveRank: vi.fn(async () => null) }))
vi.mock('@/lib/league-join/notifyCommissionerOfJoin', () => ({ notifyCommissionerOfJoin: vi.fn(async () => null), notifyLeagueMatesOfJoin: vi.fn(async () => null) }))

import {
  ImportedLeagueAlreadyLiveError,
  ImportedLeagueConflictError,
  persistImportedLeagueFromNormalization,
} from '@/lib/league-import/ImportedLeagueCommitService'

const PASTED = 'nfl.l.5'
const LIVE = '470.l.5'
const PASTE_STAMP = { yahoo_settings: { source: 'yahoo_paste_snapshot' } }
const add = (id: string, userId: string, platformLeagueId: string, over: Partial<League> = {}) =>
  h.leagues.push({
    id, userId, platform: 'yahoo', platformLeagueId, season: 2026, sport: 'NFL', createdAt: h.leagues.length,
    settings: platformLeagueId === PASTED ? PASTE_STAMP : { yahoo_settings: {} }, ...over,
  })

function normalized(sourceLeagueId: string): any {
  return {
    source: { source_provider: 'yahoo', source_league_id: sourceLeagueId, imported_at: '2026-12-23T00:00:00.000Z' },
    league: {
      name: 'Sunday Funday', sport: 'NFL', season: 2026, leagueSize: 10, scoring: null, isDynasty: false,
      ...(sourceLeagueId === PASTED ? PASTE_STAMP : { yahoo_settings: {} }),
    },
    rosters: TEAMS.map((name, i) => ({
      source_team_id: `${sourceLeagueId}.t.${i + 1}`, source_manager_id: `${sourceLeagueId}.t.${i + 1}`, team_name: name, owner_name: null, player_ids: [],
    })),
    schedule: [], draft_picks: [], transactions: [], standings: [], player_map: {}, coverage: {},
  }
}
/** Runs the import and answers what it did: the league it wrote, or the refusal. */
async function run(userId: string, sourceLeagueId: string, over: Record<string, unknown> = {}) {
  h.writes = []
  try {
    const result = await persistImportedLeagueFromNormalization({ userId, provider: 'yahoo', normalized: normalized(sourceLeagueId), ...over } as never)
    return { joined: result.league.id }
  } catch (error) {
    if ((error as Error).message !== STOP) throw error
    const [write] = h.writes
    return write!.op === 'create' ? { created: write!.data.userId, as: write!.data.platformLeagueId } : { updated: write!.id, as: write!.data.platformLeagueId }
  }
}

beforeEach(() => {
  h.leagues = []
  h.writes = []
  h.teams = {}
  h.plan.mockReset().mockResolvedValue({ refresh: null, notJoinable: [] })
  h.claimed.mockReset()
})

describe('this account pasted the league, and now reads it from Yahoo', () => {
  it("🛑 the pasted league becomes the live one, under Yahoo's id, with nothing to confirm", async () => {
    add('mine', 'ana', PASTED)
    expect(await run('ana', LIVE)).toEqual({ updated: 'mine', as: LIVE })
  })

  it('🛑 unless the pasted link was mistyped and Yahoo has another league there: each stays its own league', async () => {
    add('mine', 'ana', PASTED)
    h.teams.mine = ['Cobra Kai', 'Dawgs']
    expect(await run('ana', LIVE)).toEqual({ created: 'ana', as: LIVE })
  })

  it('a league already live is still a conflict to confirm, even while filed under the pasted id', async () => {
    add('mine', 'ana', LIVE)
    await expect(run('ana', LIVE)).rejects.toBeInstanceOf(ImportedLeagueConflictError)
    expect(await run('ana', LIVE, { allowUpdateExisting: true })).toEqual({ updated: 'mine', as: LIVE })

    // The background sync brings a paste to life without moving its id.
    h.leagues = []
    add('mine', 'ana', PASTED, { settings: { yahoo_settings: {} } })
    await expect(run('ana', LIVE)).rejects.toBeInstanceOf(ImportedLeagueConflictError)
    expect(await run('ana', LIVE, { allowUpdateExisting: true })).toEqual({ updated: 'mine', as: LIVE })
  })

  it("the copy under Yahoo's own id is the one updated when the account holds both", async () => {
    add('old-paste', 'ana', PASTED)
    add('mine', 'ana', LIVE)
    expect(await run('ana', LIVE, { allowUpdateExisting: true })).toEqual({ updated: 'mine', as: LIVE })
  })

  it("last season's paste, or another sport's league of that number, is a different league", async () => {
    add('last-year', 'ana', PASTED, { season: 2025 })
    add('hockey', 'ana', 'nhl.l.5', { sport: 'NHL' })
    expect(await run('ana', LIVE)).toEqual({ created: 'ana', as: LIVE })
  })
})

describe('this account pastes a league', () => {
  it('🛑 never over the one Yahoo keeps current, confirmed or not, and it says which league that is', async () => {
    add('mine', 'ana', LIVE)
    for (const allowUpdateExisting of [false, true]) {
      const refusal = await run('ana', PASTED, { allowUpdateExisting }).catch((error: unknown) => error)
      expect(refusal).toBeInstanceOf(ImportedLeagueAlreadyLiveError)
      expect((refusal as ImportedLeagueAlreadyLiveError).leagueId).toBe('mine')
    }
    expect(h.writes).toEqual([])
  })

  it('again, over its own earlier paste, once confirmed', async () => {
    add('mine', 'ana', PASTED)
    await expect(run('ana', PASTED)).rejects.toBeInstanceOf(ImportedLeagueConflictError)
    expect(await run('ana', PASTED, { allowUpdateExisting: true })).toEqual({ updated: 'mine', as: PASTED })
  })
})

describe('another account pasted it, and this one reads it from Yahoo', () => {
  const PROVEN = { importerSourceManagerId: `${LIVE}.t.2` }

  it("🛑 brings their league up to date as their league, and does not file the reader's record as theirs", async () => {
    const read = normalized(LIVE)
    read.viewer_source_team_id = `${LIVE}.t.2`
    read.rosters = read.rosters.map((r: object) => ({ ...r, wins: 9, losses: 5, ties: 0, points_for: 1500 }))
    const record = () => ({ importWins: h.writes[0]!.data.importWins, importPointsFor: h.writes[0]!.data.importPointsFor })

    add('theirs', 'ana', PASTED)
    h.plan.mockResolvedValue({ refresh: { leagueId: 'theirs', ownerUserId: 'ana' }, notJoinable: [] })
    expect(await run('ben', LIVE, { ...PROVEN, normalized: read })).toEqual({ updated: 'theirs', as: LIVE })
    expect(record()).toEqual({ importWins: undefined, importPointsFor: undefined })
    expect(h.plan).toHaveBeenCalledWith({ userId: 'ben', platformLeagueId: LIVE, seasonYear: 2026, sport: 'NFL', rosters: read.rosters })

    // In a league of their own, the same read is their record.
    h.leagues = []
    h.plan.mockResolvedValue({ refresh: null, notJoinable: [] })
    expect(await run('ben', LIVE, { ...PROVEN, normalized: read })).toEqual({ created: 'ben', as: LIVE })
    expect(record()).toEqual({ importWins: 9, importPointsFor: 1500 })
  })

  it('🛑 and stops if that league has left their account since it was chosen', async () => {
    add('theirs', 'cam', PASTED)
    h.plan.mockResolvedValue({ refresh: { leagueId: 'theirs', ownerUserId: 'ana' }, notJoinable: [] })
    await expect(run('ben', LIVE, PROVEN)).rejects.toThrow(/no longer in that account/)
    expect(h.writes).toEqual([])
  })

  it('🛑 a copy that cannot be trusted is not joined by any route: they get their own', async () => {
    add('theirs', 'zed', PASTED)
    h.plan.mockResolvedValue({ refresh: null, notJoinable: ['theirs'] })
    expect(await run('ben', LIVE, { ...PROVEN, importerIsProvenCommissioner: true, refuseSecondCopy: true })).toEqual({ created: 'ben', as: LIVE })
    expect(h.claimed).not.toHaveBeenCalled()
  })

  it("joins the copy under Yahoo's own id before one still filed under the pasted id, whatever their age", async () => {
    add('older', 'cam', PASTED, { settings: { yahoo_settings: {} } })
    add('live', 'dee', LIVE)
    expect(await run('ben', LIVE, { importerIsProvenCommissioner: true })).toEqual({ joined: 'live' })
    h.leagues = h.leagues.filter((row) => row.id !== 'live')
    expect(await run('ben', LIVE, { importerIsProvenCommissioner: true })).toEqual({ joined: 'older' })
  })

  it('is not asked about a paste, about somebody Yahoo could not name, or when they have their own copy', async () => {
    await run('ben', PASTED, PROVEN)
    await run('ben', LIVE)
    add('own', 'ben', PASTED)
    await run('ben', LIVE, PROVEN)
    expect(h.plan).not.toHaveBeenCalled()
  })
})
