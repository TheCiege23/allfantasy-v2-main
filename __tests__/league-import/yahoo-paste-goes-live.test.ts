/**
 * @vitest-environment node
 *
 * A pasted Yahoo league that Yahoo now answers for. The whole flow runs against a real database in
 * `yahoo-paste-live-db.test.ts`; this pins each write and each refusal, on in-memory tables that keep the
 * real unique keys.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, any>
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  /** Model + method of every query, in order. */
  queries: [] as string[],
  failOn: null as string | null,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => {
  const UNIQUE: Record<string, string[]> = { leagueTeam: ['leagueId', 'externalId'], redraftRoster: ['seasonId', 'ownerId'] }
  const matches = (row: Row, where: Row = {}) =>
    Object.entries(where).every(([field, want]) => {
      if (want === undefined) return true
      if (want === null || typeof want !== 'object') return row[field] === want
      if ('in' in want && !want.in.includes(row[field])) return false
      if ('not' in want && row[field] === want.not) return false
      if ('endsWith' in want && !String(row[field]).endsWith(want.endsWith)) return false
      return true
    })
  /** Nothing runs until it is awaited, as with the real client. */
  const lazy = <T,>(name: string, run: () => T): PromiseLike<T> => {
    let started: Promise<T> | null = null
    return {
      then: (ok, no) =>
        (started ??= Promise.resolve().then(() => {
          db.queries.push(name)
          if (db.failOn === name) throw new Error(`${name} failed`)
          return run()
        })).then(ok, no),
    }
  }
  const model = (name: string) => {
    const rows = () => (db.tables[name] ??= [])
    const write = (row: Row, data: Row) => {
      const next = { ...row, ...data }
      const key = UNIQUE[name]
      if (key && rows().some((other) => other !== row && key.every((field) => other[field] === next[field]))) {
        throw new Error(`Unique constraint failed on ${name}`)
      }
      Object.assign(row, data)
    }
    const find = (where: Row) => rows().filter((row) => matches(row, where)).map((row) => structuredClone(row))
    return {
      findMany: ({ where, distinct }: Row) =>
        lazy(`${name}.findMany`, () => {
          const found = find(where)
          return distinct ? found.filter((row, i) => found.findIndex((other) => other[distinct[0]] === row[distinct[0]]) === i) : found
        }),
      findUnique: ({ where }: Row) => lazy(`${name}.findUnique`, () => find(where)[0] ?? null),
      update: ({ where, data }: Row) =>
        lazy(`${name}.update`, () => {
          const row = rows().find((r) => matches(r, where))
          if (!row) throw new Error('record not found')
          write(row, data)
          return { ...row }
        }),
      updateMany: ({ where, data }: Row) =>
        lazy(`${name}.updateMany`, () => {
          const hit = rows().filter((row) => matches(row, where))
          hit.forEach((row) => write(row, data))
          return { count: hit.length }
        }),
    }
  }
  const prisma: Record<string, unknown> = {
    /** All or nothing, like the real one. */
    $transaction: async (ops: PromiseLike<unknown>[]) => {
      const before = structuredClone(db.tables)
      try {
        for (const op of ops) await op
      } catch (error) {
        db.tables = before
        throw error
      }
    },
  }
  for (const name of ['league', 'leagueTeam', 'roster', 'redraftRoster', 'leagueManagerClaim', 'franchiseLeagueMember', 'sportsDataCache', 'playerIdentityMap']) {
    prisma[name] = model(name)
  }
  return { prisma }
})
// Player ids are another module's job; the names on the page are enough here.
vi.mock('@/lib/league-import/yahoo/snapshot/yahooSnapshotPlayerIdResolver', () => ({
  resolveYahooSnapshotPlayerIds: async (payload: unknown) => ({ payload }),
}))

import { prisma } from '@/lib/prisma'
import { releaseSeasonRosterKeys } from '@/lib/league-runtime/releaseSeasonRosterKeys'
import { planOtherPastedYahooCopies } from '@/lib/league-import/yahoo/pastedYahooCopies'
import { rekeyPastedYahooTeams } from '@/lib/league-import/yahoo/rekeyPastedYahooTeams'
import { loadYahooSnapshotPayload } from '@/lib/league-import/yahoo/snapshot/yahooSnapshotStore'
import { SYSTEM_LEAGUE_OWNER_ID } from '@/lib/league-import/systemLeagueOwner'

const L = 'league-1'
const P = (n: number) => `nfl.l.5.t.${n}`
const Y = (n: number) => `470.l.5.t.${n}`
const PASTE_SETTINGS = { yahoo_settings: { source: 'yahoo_paste_snapshot' } }

/** Three teams, pasted when Blitz Kids led. Yahoo numbers them the other way round. */
function seedPaste(leagueId = L, over: { userId?: string; platformLeagueId?: string; settings?: unknown; claims?: Record<number, string> } = {}) {
  const names = ['Blitz Kids', 'Cleat Wave', 'Alpha Dogs']
  const claims = over.claims ?? { 3: 'ana' }
  db.tables.league!.push({
    id: leagueId, userId: over.userId ?? 'ana', platform: 'yahoo', platformLeagueId: over.platformLeagueId ?? 'nfl.l.5', season: 2026, sport: 'NFL',
    settings: over.settings ?? PASTE_SETTINGS,
  })
  names.forEach((teamName, i) => {
    const n = i + 1
    db.tables.leagueTeam!.push({
      id: `${leagueId}-team-${n}`, leagueId, externalId: P(n), teamName, ownerName: teamName, claimedByUserId: claims[n] ?? null, lifecycleState: 'CURRENT', platformUserId: P(n),
    })
    db.tables.roster!.push({
      id: `${leagueId}-roster-${n}`, leagueId, redraftRosterId: `${leagueId}-season-${n}`,
      playerData: { players: [`sleeper:${n}`], source_team_id: P(n), import: { sourceTeamId: P(n), sourceManagerId: P(n) } },
    })
    db.tables.redraftRoster!.push({ id: `${leagueId}-season-${n}`, leagueId, seasonId: `${leagueId}-2026`, ownerId: P(n) })
  })
}

const LIVE_NAMES = ['Alpha Dogs', 'Blitz Kids', 'Cleat Wave']
function live(over: Row = {}): any {
  const names: string[] = over.names ?? LIVE_NAMES
  return {
    source: { source_provider: 'yahoo', source_league_id: '470.l.5', ...over.source },
    read_as_user_id: over.readAs ?? 'ana',
    viewer_source_team_id: over.viewer ?? Y(1),
    rosters: names.map((team_name, i) => ({
      source_team_id: over.keys?.[i] ?? Y(i + 1), team_name, owner_name: team_name, player_ids: [], source_manager_id: over.managers?.[i] ?? Y(i + 1),
      is_commissioner: over.commissioners?.includes(i + 1) ?? false, is_co_commissioner: over.coCommissioners?.includes(i + 1) ?? false,
    })),
  }
}
const goLive = (normalized = live(), leagueId = L) =>
  rekeyPastedYahooTeams({
    leagueId, normalized,
    storedTeamKeys: db.tables.leagueTeam!.filter((t) => t.leagueId === leagueId).map((t) => t.externalId),
  })
const teamKeys = () => Object.fromEntries(db.tables.leagueTeam!.map((t) => [t.teamName, t.externalId]))
const seasonKeys = () => Object.fromEntries(db.tables.redraftRoster!.map((r) => [r.id.replace(`${L}-`, ''), r.ownerId]))
const league = () => db.tables.league![0]!

beforeEach(() => {
  db.tables = { league: [], leagueTeam: [], roster: [], redraftRoster: [], leagueManagerClaim: [], franchiseLeagueMember: [], sportsDataCache: [], playerIdentityMap: [] }
  db.queries = []
  db.failOn = null
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

describe("the teams of a pasted league move to Yahoo's keys", () => {
  it('🛑 in place: same rows, and the key moves in every table that holds it', async () => {
    seedPaste()
    db.tables.leagueManagerClaim!.push({ id: 'claim', leagueId: L, afUserId: 'ana', teamExternalId: P(3) }, { id: 'elsewhere', leagueId: 'other', afUserId: 'ana', teamExternalId: P(3) })
    db.tables.franchiseLeagueMember!.push({ id: 'pair', leagueId: L, teamExternalId: P(1) })

    expect(await goLive()).toBe(true)

    expect(teamKeys()).toEqual({ 'Alpha Dogs': Y(1), 'Blitz Kids': Y(2), 'Cleat Wave': Y(3) })
    expect(db.tables.leagueTeam!.find((t) => t.teamName === 'Alpha Dogs')).toMatchObject({ id: `${L}-team-3`, claimedByUserId: 'ana' })
    expect(db.tables.leagueManagerClaim!.map((c) => c.teamExternalId)).toEqual([Y(1), P(3)])
    expect(db.tables.franchiseLeagueMember![0]!.teamExternalId).toBe(Y(2))
    // The roster names its team twice; its players and everything else on it stay.
    expect(db.tables.roster![2]!.playerData).toEqual({ players: ['sleeper:3'], source_team_id: Y(1), import: { sourceTeamId: Y(1), sourceManagerId: P(3) } })
    // Lineups and trades find a team's season roster by this key.
    expect(seasonKeys()).toEqual({ 'season-1': Y(2), 'season-2': Y(3), 'season-3': Y(1) })
  })

  it('a roster with no import record gains none', async () => {
    seedPaste()
    db.tables.roster![0]!.playerData = { players: [], source_team_id: P(1) }
    await goLive()
    expect(db.tables.roster![0]!.playerData).toEqual({ players: [], source_team_id: Y(2) })
  })

  it("settings saved by team follow the team, and a league's other settings are not touched", async () => {
    seedPaste(L, { settings: { ...PASTE_SETTINGS, inviteCode: 'KEEP', collegeProTeamMap: { [P(1)]: 'college-9' }, note: `about ${P(1)}`, list: [P(3), P(11)] } })
    await goLive()
    expect(league().settings).toEqual({ ...PASTE_SETTINGS, inviteCode: 'KEEP', collegeProTeamMap: { [Y(2)]: 'college-9' }, note: `about ${P(1)}`, list: [Y(1), P(11)] })
  })

  it('settings that name no team are not written at all', async () => {
    seedPaste()
    await goLive()
    expect(db.queries).not.toContain('league.update')
  })

  it("a renamed team is still the reader's own: their one team here, and the one Yahoo says is theirs", async () => {
    seedPaste()
    expect(await goLive(live({ names: ['Brand New Name', 'Also New', 'Cleat Wave'] }))).toBe(true)
    // Two teams were renamed, so nothing else could have told them apart.
    expect(teamKeys()).toEqual({ 'Alpha Dogs': Y(1), 'Cleat Wave': Y(3), 'Blitz Kids': Y(2) })
    expect(console.info).toHaveBeenCalledWith(expect.any(String), { leagueId: L, renamed: 3, by: { name: 1, person: 1, last_left: 1 }, pastedLeftOver: 0, yahooLeftOver: 0 })
  })

  it('🛑 but not when they hold two, or when somebody else did the reading', async () => {
    const renamed = { names: ['Brand New Name', 'Also New', 'Cleat Wave'] }
    seedPaste(L, { claims: { 1: 'ana', 3: 'ana' } })
    await goLive(live(renamed))
    expect(teamKeys()).toEqual({ 'Alpha Dogs': P(3), 'Cleat Wave': Y(3), 'Blitz Kids': P(1) })

    db.tables.league = []; db.tables.leagueTeam = []; db.tables.roster = []; db.tables.redraftRoster = []
    seedPaste()
    await goLive(live({ ...renamed, readAs: 'ben' }))
    expect(teamKeys()).toEqual({ 'Alpha Dogs': P(3), 'Cleat Wave': Y(3), 'Blitz Kids': P(1) })
  })
})

describe('the key a season roster moves to', () => {
  it("is the manager's own id when Yahoo shows one, as a fresh import would store it", async () => {
    seedPaste()
    await goLive(live({ managers: ['GUID-ANA', 'GUID-BEN', 'GUID-CAM'] }))
    expect(seasonKeys()).toEqual({ 'season-1': 'GUID-BEN', 'season-2': 'GUID-CAM', 'season-3': 'GUID-ANA' })
  })

  it("is the team's own row when one manager runs two teams: a season holds each key once", async () => {
    seedPaste()
    await goLive(live({ managers: ['GUID-ANA', 'GUID-ANA', 'GUID-CAM'] }))
    expect(seasonKeys()).toEqual({ 'season-1': `${L}-team-1`, 'season-2': 'GUID-CAM', 'season-3': `${L}-team-3` })
  })

  it("is the team's own row when another season roster already holds the manager's id", async () => {
    seedPaste()
    db.tables.redraftRoster!.push({ id: `${L}-stray`, leagueId: L, seasonId: `${L}-2026`, ownerId: Y(1) })
    expect(await goLive()).toBe(true)
    expect(seasonKeys()).toEqual({ 'season-1': Y(2), 'season-2': Y(3), 'season-3': `${L}-team-3`, stray: Y(1) })
  })

  it("stays with an account that has taken it over: they are found by their own id", async () => {
    seedPaste()
    db.tables.redraftRoster![2]!.ownerId = 'ana'
    await goLive()
    expect(seasonKeys()['season-3']).toBe('ana')
  })
})

describe('when nothing is to be renamed', () => {
  it('🛑 a league that was never pasted costs no query, not even when Yahoo has added a team', async () => {
    seedPaste()
    db.tables.leagueTeam!.forEach((t, i) => { t.externalId = Y(i + 1) })
    expect(await goLive()).toBe(false)
    expect(await goLive(live({ names: [...LIVE_NAMES, 'Expansion'] }))).toBe(false)
    expect(db.queries).toEqual([])
  })

  it('another provider, or another paste, is left to the ordinary import', async () => {
    seedPaste()
    expect(await goLive(live({ source: { source_provider: 'espn' } }))).toBe(false)
    expect(await goLive(live({ keys: [P(3), P(1), P(2)] }))).toBe(false)
    expect(db.queries).toEqual([])
    expect(teamKeys()).toEqual({ 'Blitz Kids': P(1), 'Cleat Wave': P(2), 'Alpha Dogs': P(3) })
  })

  it('🛑 a Yahoo key another row already holds is never given out again, or every later sync would fail', async () => {
    // An earlier read did not recognise this team, so Yahoo's was written as a new row beside the pasted one.
    seedPaste()
    db.tables.leagueTeam!.push({ ...db.tables.leagueTeam![2], id: 'written-new', externalId: Y(1), claimedByUserId: null })
    expect(await goLive()).toBe(true)
    expect(db.tables.leagueTeam!.map((t) => [t.id, t.externalId])).toEqual([
      [`${L}-team-1`, Y(2)], [`${L}-team-2`, Y(3)], [`${L}-team-3`, P(3)], ['written-new', Y(1)],
    ])
  })

  it('an archived team is nobody\'s match', async () => {
    seedPaste()
    db.tables.leagueTeam![2]!.lifecycleState = 'ARCHIVED'
    db.tables.leagueTeam![2]!.claimedByUserId = null
    await goLive()
    expect(teamKeys()['Alpha Dogs']).toBe(P(3))
  })

  it('no team recognised: nothing is written, and it says so without naming anybody', async () => {
    seedPaste(L, { claims: {} })
    expect(await goLive(live({ names: ['One', 'Two', 'Three'] }))).toBe(false)
    expect(db.queries.filter((q) => q.includes('update'))).toEqual([])
    const [message, report] = vi.mocked(console.warn).mock.calls[0]!
    expect(message).toMatch(/none of its teams could be recognised/)
    expect(report).toEqual({ leagueId: L, renamed: 0, by: {}, pastedLeftOver: 3, yahooLeftOver: 3 })
  })

  it('🛑 a failed write leaves the pasted league whole and stops the import, so the next read tries again', async () => {
    seedPaste()
    const before = structuredClone(db.tables)
    db.failOn = 'redraftRoster.updateMany'
    await expect(goLive()).rejects.toThrow('redraftRoster.updateMany failed')
    expect(db.tables).toEqual(before)
  })
})

describe('an account that lets a team go lets its season roster go', () => {
  const release = (teamExternalIds: string[], userId = 'ana') => releaseSeasonRosterKeys(prisma as never, { leagueId: L, userId, teamExternalIds })

  it("the season roster keyed to the account goes back to its team's own key", async () => {
    seedPaste()
    db.tables.redraftRoster![0]!.ownerId = 'ana'
    expect(await release([P(1)])).toBe(1)
    expect(seasonKeys()).toEqual({ 'season-1': `${L}-team-1`, 'season-2': P(2), 'season-3': P(3) })
  })

  it('🛑 one of a team they keep is not touched', async () => {
    seedPaste()
    db.tables.redraftRoster![2]!.ownerId = 'ana'
    expect(await release([P(1), P(2)])).toBe(0)
    expect(seasonKeys()['season-3']).toBe('ana')
  })

  it('nothing keyed to them, or nothing released, writes nothing', async () => {
    seedPaste()
    expect(await release([P(1)])).toBe(0)
    expect(await release([])).toBe(0)
    expect(db.queries.filter((q) => q.includes('update'))).toEqual([])
  })
})

describe('somebody else already pasted the league this person is importing', () => {
  const plan = (over: Row = {}) =>
    planOtherPastedYahooCopies({ userId: 'ben', platformLeagueId: '470.l.5', seasonYear: 2026, sport: 'NFL', rosters: live(over).rosters })

  it("a member's paste, which AllFantasy holds, is brought up to date and joined", async () => {
    seedPaste(L, { userId: SYSTEM_LEAGUE_OWNER_ID, claims: { 1: 'eve' } })
    expect(await plan()).toEqual({ refresh: { leagueId: L, ownerUserId: SYSTEM_LEAGUE_OWNER_ID }, notJoinable: [] })
  })

  it('🛑 a paste a person owns is joined only when Yahoo calls the team they hold the commissioner\'s', async () => {
    seedPaste()
    expect(await plan({ commissioners: [1] })).toEqual({ refresh: { leagueId: L, ownerUserId: 'ana' }, notJoinable: [] })
    expect(await plan({ coCommissioners: [1] })).toMatchObject({ refresh: { leagueId: L } })
    // Somebody else runs it, or nobody is marked: they said they were the commissioner and Yahoo does not.
    expect(await plan({ commissioners: [2] })).toEqual({ refresh: null, notJoinable: [L] })
    expect(await plan()).toEqual({ refresh: null, notJoinable: [L] })
  })

  it('the commissioner\'s team held by somebody else is not the owner\'s', async () => {
    seedPaste(L, { claims: { 3: 'eve', 1: 'ana' } })
    expect(await plan({ commissioners: [1] })).toEqual({ refresh: null, notJoinable: [L] })
  })

  it('🛑 a paste whose teams are not this league\'s is another league under a mistyped number', async () => {
    seedPaste(L, { userId: SYSTEM_LEAGUE_OWNER_ID })
    expect(await plan({ names: ['One', 'Two', 'Three'] })).toEqual({ refresh: null, notJoinable: [L] })
  })

  it('a copy Yahoo already keeps current wins, so no paste is touched or joined', async () => {
    seedPaste(L, { userId: SYSTEM_LEAGUE_OWNER_ID })
    seedPaste('live', { userId: 'cam', platformLeagueId: '470.l.5', settings: { yahoo_settings: {} } })
    expect(await plan({ commissioners: [1] })).toEqual({ refresh: null, notJoinable: [L] })
  })

  it('the next paste is tried when the first cannot be trusted, and stays out of reach', async () => {
    seedPaste('unproven', { userId: 'zed', claims: { 2: 'zed' } })
    seedPaste(L)
    expect(await plan({ commissioners: [1] })).toEqual({ refresh: { leagueId: L, ownerUserId: 'ana' }, notJoinable: ['unproven'] })
  })

  it("their own copy, another season's or another sport's league of the number is not somebody else's paste", async () => {
    seedPaste('mine', { userId: 'ben' })
    seedPaste('last-year')
    seedPaste('hockey')
    db.tables.league!.find((l) => l.id === 'last-year')!.season = 2025
    Object.assign(db.tables.league!.find((l) => l.id === 'hockey')!, { sport: 'NHL', platformLeagueId: 'nhl.l.5' })
    expect(await plan({ commissioners: [1] })).toEqual({ refresh: null, notJoinable: [] })
  })
})

describe('pasting a league again', () => {
  const standings = (names: string[]) => ({
    version: 1, leagueId: '5', updatedAt: '2026-12-23T00:00:00.000Z', rosters: {},
    settings: { kind: 'settings', leagueName: 'Sunday Funday', numTeams: names.length, season: 2026, scoringType: null, draftType: null, usesFaab: null, playoffStartWeek: null, playoffTeams: null, tradeEndDate: null, rosterPositions: [], scoring: [] },
    standings: { kind: 'standings', teams: names.map((teamName, i) => ({ rank: i + 1, teamName })) },
    draft: { kind: 'draft', picks: names.map((teamName, i) => ({ round: 1, pick: i + 1, teamName, playerName: `Player ${i}` })) },
  })
  const paste = async (names: string[], userId = 'ana') => {
    db.tables.sportsDataCache = [{ cacheKey: `yahoo-snapshot:v1:${userId}:5`, data: standings(names), expiresAt: new Date(Date.now() + 60_000) }]
    const payload = await loadYahooSnapshotPayload(userId, 'yahoo-snapshot:5')
    return { payload, keys: Object.fromEntries(payload.teams.map((t) => [t.teamName, t.teamKey])) }
  }

  it('the first paste numbers teams by the table', async () => {
    const { payload, keys } = await paste(['Blitz Kids', 'Cleat Wave', 'Alpha Dogs'])
    expect(keys).toEqual({ 'Blitz Kids': P(1), 'Cleat Wave': P(2), 'Alpha Dogs': P(3) })
    expect(payload.teams.map((t) => t.teamId)).toEqual(['1', '2', '3'])
  })

  it('🛑 after the table moves, each team keeps the key it is stored under, and so does its draft pick', async () => {
    seedPaste()
    const { payload, keys } = await paste(['Alpha Dogs', 'Blitz Kids', 'Cleat Wave'])
    expect(keys).toEqual({ 'Blitz Kids': P(1), 'Cleat Wave': P(2), 'Alpha Dogs': P(3) })
    expect(payload.teams.map((t) => [t.teamKey, t.teamId])).toEqual([[P(3), '3'], [P(1), '1'], [P(2), '2']])
    expect(payload.draftPicks.map((pick) => pick.teamKey)).toEqual([P(3), P(1), P(2)])
  })

  it("a league that has gone live since: a league mate picks their team by Yahoo's own key", async () => {
    seedPaste(L, { userId: SYSTEM_LEAGUE_OWNER_ID, platformLeagueId: '470.l.5', settings: { yahoo_settings: {} } })
    db.tables.leagueTeam!.forEach((t) => { t.externalId = t.externalId.replace('nfl.', '470.') })
    expect((await paste(['Alpha Dogs', 'Blitz Kids', 'Cleat Wave'], 'zed')).keys).toEqual({ 'Blitz Kids': Y(1), 'Cleat Wave': Y(2), 'Alpha Dogs': Y(3) })
  })

  it('their own copy comes before the one AllFantasy holds', async () => {
    seedPaste('held', { userId: SYSTEM_LEAGUE_OWNER_ID, platformLeagueId: '470.l.5' })
    db.tables.leagueTeam!.forEach((t) => { t.externalId = t.externalId.replace('nfl.', '470.') })
    seedPaste()
    expect((await paste(['Alpha Dogs', 'Blitz Kids', 'Cleat Wave'])).keys['Alpha Dogs']).toBe(P(3))
  })

  it("🛑 another person's league never lends its keys, and neither does another season's", async () => {
    seedPaste()
    expect((await paste(['Alpha Dogs', 'Blitz Kids', 'Cleat Wave'], 'zed')).keys['Alpha Dogs']).toBe(P(1))
    league().season = 2025
    expect((await paste(['Alpha Dogs', 'Blitz Kids', 'Cleat Wave'])).keys['Alpha Dogs']).toBe(P(1))
  })

  it('🛑 when the stored league cannot be read, the paste stops rather than guess whose team is whose', async () => {
    seedPaste()
    db.failOn = 'leagueTeam.findMany'
    await expect(paste(['Alpha Dogs', 'Blitz Kids', 'Cleat Wave'])).rejects.toThrow('leagueTeam.findMany failed')
  })

  it('a team the stored league does not have gets a number nobody holds', async () => {
    seedPaste()
    const { keys } = await paste(['Expansion One', 'Alpha Dogs', 'Expansion Two', 'Blitz Kids', 'Cleat Wave'])
    expect(keys).toEqual({ 'Alpha Dogs': P(3), 'Blitz Kids': P(1), 'Cleat Wave': P(2), 'Expansion One': P(4), 'Expansion Two': P(5) })
    expect(new Set(Object.values(keys)).size).toBe(5)
  })
})
