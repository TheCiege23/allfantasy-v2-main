import { beforeEach, describe, expect, it, vi } from 'vitest'
const get = vi.hoisted(() => vi.fn())
vi.mock('@/lib/trade-intel/sleeperTradeSync', () => ({ sleeperGet: get }))
import { currentSleeperRoster, forgetSleeperWeeksForTests } from '@/lib/core-app/currentSleeperRoster'

// The remembered week is module state; no test may inherit another's guess.
beforeEach(() => { forgetSleeperWeeksForTests() })

function mockRosters(rows: unknown) {
  get.mockImplementation(async (path: string) => path.endsWith('/rosters') ? rows : { status: 'pre_draft' })
}

describe('current Sleeper lineup', () => {
  beforeEach(() => { get.mockReset() })
  it('keeps a benched injured player out of starters and preserves empty slot order', async () => {
    mockRosters([{ roster_id: 3, owner_id: 'owner', players: ['sampson', 'hill'], starters: ['hill', '0'], reserve: [], taxi: [] }])
    expect(await currentSleeperRoster('league', { platformUserId: 'owner', externalId: '3' })).toMatchObject({
      players: ['sampson', 'hill'], starters: ['hill', '0'], reserve: [], taxi: [],
    })
  })
  it('uses the current weekly lineup when Sleeper roster starters are stale', async () => {
    get.mockImplementation(async (path: string) => {
      if (path.endsWith('/rosters')) return [{ roster_id: 3, owner_id: 'owner', players: ['sampson', 'hill'], starters: ['sampson', '0'], reserve: [], taxi: [] }]
      if (path.endsWith('/matchups/2')) return [{ roster_id: 3, matchup_id: null, starters: ['hill', null] }]
      return { status: 'in_season', settings: { leg: 2 } }
    })
    expect((await currentSleeperRoster('league', { platformUserId: 'owner' }))?.starters).toEqual(['hill', '0'])
    expect(get).toHaveBeenCalledWith('/league/league/matchups/2')
  })
  it.each([null, [], [{ roster_id: 9, starters: ['sampson'] }], [{ roster_id: 3 }]])('does not revive stale roster starters when weekly data is unavailable: %j', async (weekly) => {
    get.mockImplementation(async (path: string) => {
      if (path.endsWith('/rosters')) return [{ roster_id: 3, owner_id: 'owner', players: ['sampson'], starters: ['sampson'] }]
      if (path.endsWith('/matchups/2')) return weekly
      return { status: 'in_season', settings: { leg: 2 } }
    })
    expect(await currentSleeperRoster('league', { platformUserId: 'owner' })).toBeNull()
  })
  it('does not substitute another owner with the old roster number', async () => {
    mockRosters([{ roster_id: 3, owner_id: 'stranger', players: ['sampson'], starters: ['sampson'] }])
    expect(await currentSleeperRoster('league', { platformUserId: 'owner', externalId: '3' })).toBeNull()
  })
  it('returns unknown when the provider fails or omits starters', async () => {
    mockRosters(null)
    expect(await currentSleeperRoster('league', { platformUserId: 'owner' })).toBeNull()
    mockRosters([{ roster_id: 3, owner_id: 'owner', players: ['sampson'] }])
    expect(await currentSleeperRoster('league', { platformUserId: 'owner' })).toBeNull()
  })
  it('resolves a claimed roster number when no owner id is available', async () => {
    mockRosters([{ roster_id: 3, owner_id: 'owner', players: null, starters: [] }])
    expect(await currentSleeperRoster('league', { externalId: '3' })).toMatchObject({ players: [], starters: [], reserve: [], taxi: [] })
  })
  it('preserves separate bench, reserve and taxi assignments', async () => {
    const row = { roster_id: 3, owner_id: 'owner', players: ['starter', 'bench', 'ir', 'taxi'], starters: ['starter', '0'], reserve: ['ir'], taxi: ['taxi'] }
    mockRosters([row])
    expect(await currentSleeperRoster('league', { platformUserId: 'owner' })).toMatchObject({ players: row.players, starters: row.starters, reserve: row.reserve, taxi: row.taxi })
  })
  it.each([
    [{ taxi_allow_vets: 0, taxi_years: 3 }, 0],
    [{ taxi_allow_vets: 1, taxi_years: 2 }, 2],
    [{ taxi_allow_vets: 1, taxi_years: 0 }, null],
    [{}, null],
  ])('reads the current experience cap from Sleeper settings %j', async (settings, expected) => {
    get.mockImplementation(async (path: string) => path.endsWith('/rosters')
      ? [{ roster_id: 3, owner_id: 'owner', players: ['taxi'], starters: [], taxi: ['taxi'] }]
      : { status: 'pre_draft', settings })
    expect((await currentSleeperRoster('league', { platformUserId: 'owner' }))?.taxiExperienceLimit).toBe(expected)
  })
  it('preserves null empty-slot positions instead of shifting a FLEX player into QB', async () => {
    mockRosters([{ roster_id: 3, owner_id: 'owner', players: ['hill'], starters: [null, '', 'hill'] }])
    expect((await currentSleeperRoster('league', { platformUserId: 'owner' }))?.starters).toEqual(['0', '0', 'hill'])
  })
  it('fails closed on contradictory slots and thrown provider failures', async () => {
    mockRosters([{ roster_id: 3, owner_id: 'owner', players: ['ir'], starters: ['ir'], reserve: ['ir'] }])
    expect(await currentSleeperRoster('league', { platformUserId: 'owner' })).toBeNull()
    get.mockRejectedValue(new Error('timeout'))
    expect(await currentSleeperRoster('league', { platformUserId: 'owner' })).toBeNull()
  })
})

it('records verification only after weekly starters succeed, using the host week and slots', async () => {
  const before = Date.now()
  get.mockImplementation(async (path: string) => {
    if (path.endsWith('/rosters')) return [{ roster_id: 3, owner_id: 'owner', players: ['hill'], starters: ['hill'] }]
    if (path.endsWith('/matchups/2')) return [{ roster_id: 3, starters: ['hill'] }]
    return { status: 'in_season', settings: { leg: 2 }, roster_positions: ['FLEX', 'BN', 'IR'] }
  })
  const result = await currentSleeperRoster('league', { platformUserId: 'owner' })
  expect(result?.verification).toMatchObject({ source: 'Sleeper', week: 2, slots: ['FLEX'] })
  expect(Date.parse(result!.verification.checkedAt)).toBeGreaterThanOrEqual(before)
})

describe('a playoff week is a week being played', () => {
  // Sleeper calls it `post_season`, with the same week count. Without a week the home took a finished game for next week's.
  const roster = [{ roster_id: 3, owner_id: 'owner', players: ['old', 'new'], starters: ['old'] }]
  const during = (weekly: unknown, leg: unknown = 17, status = 'post_season') => get.mockImplementation(async (path: string) =>
    path.endsWith('/rosters') ? roster : path.includes('/matchups/') ? weekly : { status, settings: { leg } })
  beforeEach(() => { get.mockReset() })

  it('reads that week’s lineup, and says which week it is', async () => {
    during([{ roster_id: 3, starters: ['new'] }])
    const result = await currentSleeperRoster('league', { platformUserId: 'owner' })
    expect(result).toMatchObject({ starters: ['new'], weekStarters: { '3': ['new'] }, verification: { week: 17 } })
    expect(get).toHaveBeenCalledWith('/league/league/matchups/17')
  })

  it.each([[null], [[]], [[{ roster_id: 3, starters: [] }]], [[{ roster_id: 3, starters: ['0', null] }]]])('keeps a team with no playoff game on its own starters: %j', async (weekly) => {
    during(weekly)
    expect(await currentSleeperRoster('league', { platformUserId: 'owner' })).toMatchObject({ starters: ['old'], verification: { week: 17 } })
  })

  it.each([['complete', 17], ['pre_draft', 1], ['post_season', null], ['post_season', 0]])('has no week when the league is %s on week %s', async (status, leg) => {
    during([{ roster_id: 3, starters: ['new'] }], leg, status)
    expect(await currentSleeperRoster('league', { platformUserId: 'owner' })).toMatchObject({ starters: ['old'], weekStarters: null, verification: { week: null } })
  })
})

describe('every roster’s weekly lineup (the opponent’s side of the matchup card)', () => {
  beforeEach(() => { get.mockReset() })

  it('returns each roster’s live starters from the same weekly read, by roster id, with no extra request', async () => {
    get.mockImplementation(async (path: string) => {
      if (path.endsWith('/rosters')) return [
        { roster_id: 3, owner_id: 'owner', players: ['hill'], starters: ['hill'] },
        { roster_id: 7, owner_id: 'them', players: ['old', 'new'], starters: ['old'] },
      ]
      if (path.endsWith('/matchups/2')) return [
        { roster_id: 3, matchup_id: 1, starters: ['hill'] },
        { roster_id: 7, matchup_id: 1, starters: ['new', null] },
      ]
      return { status: 'in_season', settings: { leg: 2 } }
    })
    const result = await currentSleeperRoster('league', { platformUserId: 'owner' })
    // Theirs is the weekly lineup, not the roster list's stale `old`; the hole keeps its slot.
    expect(result?.weekStarters).toEqual({ '3': ['hill'], '7': ['new', '0'] })
    expect(get).toHaveBeenCalledTimes(3)
  })

  it('leaves out a roster that fails the checks yours must pass, rather than guessing its lineup', async () => {
    get.mockImplementation(async (path: string) => {
      if (path.endsWith('/rosters')) return [
        { roster_id: 3, owner_id: 'owner', players: ['hill'], starters: ['hill'] },
        { roster_id: 7, owner_id: 'them', players: ['ir'], starters: [], reserve: ['ir'] },
        { roster_id: 8, owner_id: 'dup', players: ['x'], starters: [] },
        { roster_id: 9, owner_id: 'none', players: ['y'], starters: [] },
      ]
      if (path.endsWith('/matchups/2')) return [
        { roster_id: 3, starters: ['hill'] },
        { roster_id: 7, starters: ['ir'] }, // a reserve player in a starting slot
        { roster_id: 8, starters: ['x'] },
        { roster_id: 8, starters: ['x'] }, // two rows for one roster
        { roster_id: 9 }, // no starters at all
      ]
      return { status: 'in_season', settings: { leg: 2 } }
    })
    expect((await currentSleeperRoster('league', { platformUserId: 'owner' }))?.weekStarters).toEqual({ '3': ['hill'] })
  })

  it('is null outside the season, when there is no weekly lineup to read', async () => {
    mockRosters([{ roster_id: 3, owner_id: 'owner', players: ['hill'], starters: ['hill'] }])
    const result = await currentSleeperRoster('league', { platformUserId: 'owner' })
    expect(result?.starters).toEqual(['hill'])
    expect(result?.weekStarters).toBeNull()
  })
})


describe('connected-provider changed lineup edge cases',()=>{
 beforeEach(()=>{get.mockReset()})
 it('rejects a changed owner instead of falling back to the previously claimed roster number',async()=>{
  mockRosters([{roster_id:3,owner_id:'new-owner',players:['p'],starters:['p']}])
  expect(await currentSleeperRoster('league',{platformUserId:'old-owner',externalId:'3'})).toBeNull()
 })
 it('requires a unique current weekly row when stored starters disagree',async()=>{
  get.mockImplementation(async(path:string)=>path.endsWith('/rosters')?[{roster_id:3,owner_id:'owner',players:['old','new'],starters:['old']}]:path.includes('/matchups/')?[{roster_id:3,starters:['new']},{roster_id:3,starters:['old']}]:{status:'in_season',settings:{leg:2}})
  expect(await currentSleeperRoster('league',{platformUserId:'owner'})).toBeNull()
 })
 it('refuses an invalid host week instead of guessing a game lock from a saved roster',async()=>{
  get.mockImplementation(async(path:string)=>path.endsWith('/rosters')?[{roster_id:3,owner_id:'owner',players:['p'],starters:['p']}]:{status:'in_season',settings:{leg:0}})
  expect(await currentSleeperRoster('league',{platformUserId:'owner'})).toBeNull()
 })
})


describe('malformed connected-provider payloads',()=>{
 beforeEach(()=>{get.mockReset()})
 it('ignores null roster and weekly rows without throwing or losing verified slots',async()=>{
  get.mockImplementation(async(path:string)=>path.endsWith('/rosters')?[null,{roster_id:3,owner_id:'owner',players:['p'],starters:['p']}]:path.includes('/matchups/')?[null,{roster_id:3,starters:['p']}]:{status:'in_season',settings:{leg:2}})
  expect((await currentSleeperRoster('league',{platformUserId:'owner'}))?.starters).toEqual(['p'])
 })
 it.each([{players:['p',{}],starters:['p']},{players:['p'],starters:[{}]},{players:['p'],starters:['p'],reserve:[{}]},{players:['p'],starters:['p'],co_owners:'owner'}])('holds malformed player assignments %j',async fields=>{
  mockRosters([{roster_id:3,owner_id:'owner',...fields}]);expect(await currentSleeperRoster('league',{platformUserId:'owner'})).toBeNull()
 })
})

describe('speed: the guessed week and shared in-flight reads (2026-11-22)', () => {
  beforeEach(() => { get.mockReset() })
  const roster = [{ roster_id: 3, owner_id: 'owner', players: ['hill', 'sampson'], starters: ['hill'] }]
  function inSeason(week: number, starters: Record<number, string[]>) {
    get.mockImplementation(async (path: string) => {
      if (path.endsWith('/rosters')) return roster
      const m = /\/matchups\/(\d+)$/.exec(path)
      if (m) return starters[Number(m[1])] ? [{ roster_id: 3, starters: starters[Number(m[1])] }] : null
      return { status: 'in_season', settings: { leg: week } }
    })
  }

  it('asks for the remembered week beside the league read, not after it', async () => {
    inSeason(2, { 2: ['hill'] })
    await currentSleeperRoster('league', { platformUserId: 'owner' })
    get.mockClear()
    let leagueRead!: () => void
    get.mockImplementation(async (path: string) => {
      if (path.endsWith('/rosters')) return roster
      if (path.endsWith('/matchups/2')) return [{ roster_id: 3, starters: ['hill'] }]
      await new Promise<void>((r) => { leagueRead = r })
      return { status: 'in_season', settings: { leg: 2 } }
    })
    const pending = currentSleeperRoster('league', { platformUserId: 'owner' })
    try {
      // The league answer has not arrived, and the matchups read is already out.
      await vi.waitFor(() => expect(get).toHaveBeenCalledWith('/league/league/matchups/2'))
    } finally {
      // Always let the league read land, so its shared in-flight request cannot outlive this test.
      await vi.waitFor(() => expect(leagueRead).toBeTypeOf('function'))
      leagueRead()
    }
    expect((await pending)?.starters).toEqual(['hill'])
  })

  it('throws a wrong guess away and reads the week the league reports', async () => {
    inSeason(2, { 2: ['hill'] })
    await currentSleeperRoster('league', { platformUserId: 'owner' })
    inSeason(3, { 2: ['hill'], 3: ['sampson'] })
    const result = await currentSleeperRoster('league', { platformUserId: 'owner' })
    expect(result?.starters).toEqual(['sampson'])
    expect(result?.verification.week).toBe(3)
    expect(get).toHaveBeenCalledWith('/league/league/matchups/3')
  })

  it('forgets the week once the league leaves the season, so nothing is guessed', async () => {
    inSeason(2, { 2: ['hill'] })
    await currentSleeperRoster('league', { platformUserId: 'owner' })
    mockRosters(roster)
    await currentSleeperRoster('league', { platformUserId: 'owner' })
    get.mockClear()
    await currentSleeperRoster('league', { platformUserId: 'owner' })
    expect(get.mock.calls.map(([p]) => p).filter((p: string) => p.includes('/matchups/'))).toEqual([])
  })

  it('shares one request between two identical reads in flight, and keeps nothing afterwards', async () => {
    let release!: () => void
    get.mockImplementation(async (path: string) => {
      if (path.endsWith('/rosters')) { await new Promise<void>((r) => { release = r }); return roster }
      return { status: 'pre_draft' }
    })
    const a = currentSleeperRoster('league', { platformUserId: 'owner' })
    const b = currentSleeperRoster('league', { platformUserId: 'owner' })
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    release()
    const [ra, rb] = await Promise.all([a, b])
    expect(ra?.starters).toEqual(['hill']); expect(rb?.starters).toEqual(['hill'])
    expect(get.mock.calls.filter(([p]) => p === '/league/league/rosters')).toHaveLength(1)
    // Settled: a later read goes back to Sleeper rather than reusing the answer.
    mockRosters(roster)
    await currentSleeperRoster('league', { platformUserId: 'owner' })
    expect(get.mock.calls.filter(([p]) => p === '/league/league/rosters')).toHaveLength(2)
  })
})
