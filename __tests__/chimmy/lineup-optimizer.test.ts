import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import {
  buildLineupOptimization,
  buildLineupOptimizerContext,
  isEarlyKickoff,
  isOutDesignation,
  kickoffLabel,
  renderLineupOptimizationBlock,
  singleSwapCall,
  type LineupOptimizerDeps,
} from '@/lib/chimmy/lineupOptimizerGrounding'
import type { CanonicalWorld } from '@/lib/decision-os/world/facts'

/**
 * "Set my lineup" — the whole roster priced this week under the league's OWN rules, compared with
 * the lineup the platform has set. The data seams are injected; `computeLeagueProjectedPoints` and
 * `fillLineup` are the real engines, so every number is a component line through a real rulebook.
 */

const SLOTS = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'BN', 'BN', 'BN']
const RULES = { rec: 1, rec_yd: 0.1, rush_yd: 0.1 }
const WEEK = { season: '2026', week: 3 }

const team = (teamId: string, managerUserId: string) =>
  ({ teamId, managerUserId, displayName: teamId, ownerName: teamId }) as unknown as CanonicalWorld['teams'][number]

const MINE = ['qb1', 'rb1', 'rb2', 'rb3', 'wr1', 'wr2', 'wr3', 'te1', 'wr-bye', 'rb-ir']

let starterIds: string[]
const world = (over: { slots?: string[] | null; sport?: string; scoring?: unknown; unordered?: boolean } = {}) =>
  ({
    league: {
      sport: over.sport ?? 'NFL',
      season: 2026,
      scoringSettings: 'scoring' in over ? over.scoring : { scoring_settings: RULES },
      rosterSettings: { starterSlots: over.slots === undefined ? SLOTS : over.slots, ...(over.unordered ? { starterSlotsUnordered: true } : {}) },
    },
    teams: [team('t1', 'viewer-1'), team('t2', 'rival-2')],
    rosters: [
      { rosterId: 'r1', teamId: 't1', playerIds: MINE, starterIds, reserveIds: ['rb-ir'], taxiIds: [] },
      { rosterId: 'r2', teamId: 't2', playerIds: ['wr9'], starterIds: [], reserveIds: [], taxiIds: [] },
    ],
  }) as unknown as CanonicalWorld

const META = new Map<string, { name: string; position: string; team: string; injury: string | null }>([
  ['qb1', { name: 'Josh Allen', position: 'QB', team: 'BUF', injury: null }],
  ['rb1', { name: 'Bijan Robinson', position: 'RB', team: 'ATL', injury: null }],
  ['rb2', { name: 'Jahmyr Gibbs', position: 'RB', team: 'DET', injury: 'Questionable' }],
  ['rb3', { name: 'Tank Bigsby', position: 'RB', team: 'JAX', injury: null }],
  ['wr1', { name: 'CeeDee Lamb', position: 'WR', team: 'DAL', injury: null }],
  ['wr2', { name: 'Garrett Wilson', position: 'WR', team: 'NYJ', injury: null }],
  ['wr3', { name: 'Jayden Reed', position: 'WR', team: 'GB', injury: null }],
  ['te1', { name: 'Sam LaPorta', position: 'TE', team: 'DET', injury: null }],
  ['wr-bye', { name: 'Puka Nacua', position: 'WR', team: 'LAR', injury: null }],
  ['rb-ir', { name: 'Nick Chubb', position: 'RB', team: 'CLE', injury: 'IR' }],
])

/** A line worth `points` under the rules above: rushing yards at 0.1 a yard. */
const yards = (points: number) => ({ rush_yd: points * 10 })

/*
 * Best active lineup: QB Allen 22 · RB Bijan 18, Gibbs 16 · WR Lamb 17, Reed 12 · TE LaPorta 10 ·
 * FLEX Wilson 11 = 106. Nacua has NO line (bye). Chubb (IR) projects 30 and must never start.
 */
const LINES: Record<string, Record<string, unknown>> = {
  qb1: yards(22), rb1: yards(18), rb2: yards(16), rb3: yards(7), wr1: yards(17), wr2: yards(11),
  wr3: yards(12), te1: yards(10), 'rb-ir': yards(30),
}

const resolveWorld = vi.fn()
const loadPlayers = vi.fn()
const latestWeek = vi.fn()
const loadWeekLines = vi.fn()
let deps: LineupOptimizerDeps

beforeEach(() => {
  vi.clearAllMocks()
  // The platform lineup: Nacua (bye) starts at WR, Bigsby (7) at FLEX, Reed (12) on the bench.
  starterIds = ['qb1', 'rb1', 'rb2', 'wr1', 'wr-bye', 'te1', 'rb3']
  resolveWorld.mockImplementation(async () => world())
  loadPlayers.mockResolvedValue(META)
  latestWeek.mockResolvedValue(WEEK)
  loadWeekLines.mockImplementation(async (args: { playerIds: string[]; positions: ReadonlyMap<string, string | null> }) =>
    new Map(
      args.playerIds
        .filter((id) => LINES[id])
        .map((id) => [id, { position: args.positions.get(id) ?? null, componentStats: LINES[id]! }]),
    ),
  )
  deps = { resolveWorld, loadPlayers, latestWeek, loadWeekLines }
})

const run = (userId = 'viewer-1') => buildLineupOptimization({ leagueId: 'L1', userId }, deps)

describe('buildLineupOptimization', () => {
  it('drops a teamless player with a stale club and a strong projection, then re-optimizes', async () => {
    const metadata = new Map(META)
    metadata.set('wr3', { name: 'Tyreek Hill', position: 'WR', team: 'MIA', injury: null })
    loadPlayers.mockResolvedValue(metadata)
    deps.loadNflRoster = async () => ({
      ...Object.fromEntries([...META].map(([id, player]) => [id, { team: player.team }])),
      wr3: { team: null, active: true, status: 'Active' },
    })
    const result = await run()
    if (result.status !== 'ready') throw new Error('not ready')
    expect(result.best.slots.map(({ player }) => player.playerId)).not.toContain('wr3')
    expect(result.startInstead.map((player) => player.playerId)).toEqual(['wr2'])
    expect(result.bench.map((player) => player.playerId)).not.toContain('wr3')

    starterIds[4] = 'wr3'
    const withHillStarting = await run()
    if (withHillStarting.status !== 'ready') throw new Error('not ready')
    expect(withHillStarting.unpricedStarters).toEqual([expect.objectContaining({ playerId: 'wr3', team: null, points: null })])
  })

  it('refuses to optimize if the current roster feed cannot be read', async () => {
    deps.loadNflRoster = async () => { throw new Error('unavailable') }
    expect(await run()).toMatchObject({ status: 'unresolved', reason: 'roster_unavailable' })
    expect(loadWeekLines).not.toHaveBeenCalled()
  })

  it('builds the best lineup by slot, in the league\'s declared slot order', async () => {
    const r = await run()
    expect(r.status).toBe('ready')
    if (r.status !== 'ready') return
    expect(r.best.points).toBe(106)
    expect(r.best.slots.map((s) => `${s.slot}:${s.player.name}`)).toEqual([
      'QB:Josh Allen',
      'RB:Bijan Robinson',
      'RB:Jahmyr Gibbs',
      'WR:CeeDee Lamb',
      'WR:Jayden Reed',
      'TE:Sam LaPorta',
      'FLEX:Garrett Wilson',
    ])
  })

  /* 🛑 Injured reserve cannot start. Chubb projects 30 — counting him would move every total. */
  it('never starts a player on injured reserve, however high he projects', async () => {
    const r = await run()
    if (r.status !== 'ready') throw new Error('not ready')
    expect(r.best.slots.some((s) => s.player.playerId === 'rb-ir')).toBe(false)
  })

  it('names the swaps against the platform lineup', async () => {
    const r = await run()
    if (r.status !== 'ready') throw new Error('not ready')
    expect(r.startInstead.map((p) => p.name).sort()).toEqual(['Garrett Wilson', 'Jayden Reed'])
    expect(r.benchInstead.map((p) => p.name).sort()).toEqual(['Puka Nacua', 'Tank Bigsby'])
  })

  /*
   * 🛑 THE MOST EXPENSIVE MISTAKE ON A SUNDAY: a starter with no projection. His points are UNKNOWN,
   * not zero, so the current total is not computed and no "gain" is claimed — but he is flagged.
   */
  it('flags a starter with no projection and refuses to invent the current total', async () => {
    const r = await run()
    if (r.status !== 'ready') throw new Error('not ready')
    expect(r.unpricedStarters.map((p) => p.name)).toEqual(['Puka Nacua'])
    expect(r.current.points).toBeNull()
    expect(r.gain).toBeNull()
    const block = renderLineupOptimizationBlock(r)
    expect(block).toMatch(/Puka Nacua.*NO week 3 projection/)
    expect(block).not.toMatch(/gains \d/)
  })

  it('computes the gain when every current starter is priced', async () => {
    starterIds = ['qb1', 'rb1', 'rb2', 'wr1', 'wr2', 'te1', 'rb3'] // Bigsby 7 at FLEX, Reed 12 benched
    const r = await run()
    if (r.status !== 'ready') throw new Error('not ready')
    expect(r.current.points).toBe(101)
    expect(r.gain).toBe(5)
    expect(renderLineupOptimizationBlock(r)).toMatch(/gains 5\.0 projected pts/)
  })

  it('says so when the current lineup is already the best one', async () => {
    starterIds = ['qb1', 'rb1', 'rb2', 'wr1', 'wr3', 'te1', 'wr2']
    const r = await run()
    if (r.status !== 'ready') throw new Error('not ready')
    expect(r.startInstead).toEqual([])
    expect(r.benchInstead).toEqual([])
    expect(r.gain).toBe(0)
    expect(renderLineupOptimizationBlock(r)).toMatch(/already IS the best lineup/)
  })

  it('flags an injured starter and an empty starting slot', async () => {
    starterIds = ['qb1', 'rb1', 'rb2', 'wr1', 'wr3', 'te1', '0'] // Sleeper's "0" is an empty slot
    const r = await run()
    if (r.status !== 'ready') throw new Error('not ready')
    expect(r.current.emptySlots).toBe(1)
    expect(r.injuredStarters.map((p) => p.name)).toEqual(['Jahmyr Gibbs'])
    const block = renderLineupOptimizationBlock(r)
    expect(block).toMatch(/1 starting slot\(s\) are EMPTY/)
    expect(block).toMatch(/Jahmyr Gibbs.*"Questionable"/)
  })

  /* With no platform lineup there is nothing to swap against — not nine "changes". */
  it('lists no swaps when the platform sent no lineup', async () => {
    starterIds = []
    const r = await run()
    if (r.status !== 'ready') throw new Error('not ready')
    expect(r.current.known).toBe(false)
    expect(r.startInstead).toEqual([])
    expect(renderLineupOptimizationBlock(r)).toMatch(/sent no current lineup/)
  })

  it('refuses for a caller with no team in the league', async () => {
    const r = await run('stranger')
    expect(r).toMatchObject({ status: 'unresolved', reason: 'no_viewer_roster' })
  })

  /* The standing decision: a league this cannot price is refused by name, never priced generically. */
  it('refuses a non-NFL league and a league with no scoring rules, by name', async () => {
    resolveWorld.mockResolvedValueOnce(world({ sport: 'NBA' }))
    expect(await run()).toMatchObject({ status: 'unresolved', reason: 'sport_not_supported' })
    resolveWorld.mockResolvedValueOnce(world({ scoring: null }))
    expect(await run()).toMatchObject({ status: 'unresolved', reason: 'no_scoring_rules' })
  })

  it('refuses when the league stores no lineup slots', async () => {
    resolveWorld.mockResolvedValueOnce(world({ slots: null }))
    expect(await run()).toMatchObject({ status: 'unresolved', reason: 'unknown_slots' })
  })

  it('never throws — a failed read comes back as a sentence', async () => {
    resolveWorld.mockRejectedValueOnce(new Error('db down'))
    const out = await buildLineupOptimizerContext({ leagueId: 'L1', userId: 'viewer-1' }, deps)
    expect(out).toMatch(/NOT COMPUTED/)
    expect(out).toMatch(/Do not present projected points/)
  })
})

describe('isOutDesignation', () => {
  it.each(['Out', 'O', 'IR', 'PUP', 'Suspended'])('treats %s as not playing', (s) => expect(isOutDesignation(s)).toBe(true))
  it.each(['Questionable', 'Doubtful', '', null])('does not treat %s as ruled out', (s) => expect(isOutDesignation(s)).toBe(false))
})

/*
 * Chimmy's track record: a lineup answer is a gradeable "start X over Y" only when the optimizer made
 * exactly one change — with two in and two out, which starter replaces which was never decided.
 */
describe('singleSwapCall', () => {
  it('turns one priced swap past the noise band into a call, in the slot he takes', async () => {
    starterIds = ['qb1', 'rb1', 'rb2', 'wr1', 'wr2', 'te1', 'rb3'] // Bigsby 7 at FLEX, Reed 12 benched
    const r = await run()
    expect(singleSwapCall(r, 'L1')).toEqual({
      leagueId: 'L1',
      season: 2026,
      week: 3,
      rec: { key: 'wr3', name: 'Jayden Reed' },
      alt: { key: 'rb3', name: 'Tank Bigsby' },
      slot: r.status === 'ready' ? r.best.slots.find((s) => s.player.playerId === 'wr3')?.slot : undefined,
    })
  })

  it('is no call with two changes each way, an unpriced starter, or no change at all', async () => {
    expect(singleSwapCall(await run(), 'L1')).toBeNull() // Nacua on bye: two in, two out, gain unknown
    starterIds = ['qb1', 'rb1', 'rb2', 'wr1', 'wr3', 'te1', 'wr2']
    expect(singleSwapCall(await run(), 'L1')).toBeNull() // already the best lineup
  })

  /* Two in, two out, every player priced: which starter replaces which was never decided. */
  it('is no call when two players come in and two go out, even with the gain known', async () => {
    LINES['wr-bye'] = yards(5) // Nacua priced this time
    try {
      starterIds = ['qb1', 'rb1', 'rb3', 'wr1', 'wr-bye', 'te1', 'wr2'] // Bigsby and Nacua start
      const r = await run()
      if (r.status !== 'ready') throw new Error('not ready')
      expect(r.startInstead.map((p) => p.name).sort()).toEqual(['Jahmyr Gibbs', 'Jayden Reed'])
      expect(r.benchInstead).toHaveLength(2)
      expect(r.gain).toBeGreaterThan(0.5)
      expect(singleSwapCall(r, 'L1')).toBeNull()
    } finally {
      delete LINES['wr-bye']
    }
  })

  it('is no call inside the noise band', async () => {
    LINES.wr3 = yards(7.3) // Reed barely ahead of Bigsby
    try {
      starterIds = ['qb1', 'rb1', 'rb2', 'wr1', 'wr2', 'te1', 'rb3']
      const r = await run()
      if (r.status !== 'ready') throw new Error('not ready')
      expect(r.gain).toBeLessThan(0.5)
      expect(singleSwapCall(r, 'L1')).toBeNull()
    } finally {
      LINES.wr3 = yards(12)
    }
  })

  it('hands the tool loop the call, and only when asked', async () => {
    starterIds = ['qb1', 'rb1', 'rb2', 'wr1', 'wr2', 'te1', 'rb3']
    const onStartCall = vi.fn()
    const block = await buildLineupOptimizerContext({ leagueId: 'L1', userId: 'viewer-1', onStartCall }, deps)
    expect(block).toMatch(/LINEUP OPTIMIZER/)
    expect(onStartCall).toHaveBeenCalledTimes(1)
    expect(onStartCall.mock.calls[0][0]).toMatchObject({ rec: { name: 'Jayden Reed' }, alt: { name: 'Tank Bigsby' } })
    await expect(buildLineupOptimizerContext({ leagueId: 'L1', userId: 'viewer-1' }, deps)).resolves.toMatch(/LINEUP OPTIMIZER/)
  })
})


it('excludes unavailable players even when they retain high weekly projections', async () => {
  const metadata = new Map([...META].map(([id, player]) => [id, {...player}]))
  metadata.get('qb1')!.injury = 'INACT'
  metadata.get('rb1')!.injury = 'Out'
  metadata.get('wr2')!.injury = 'IR'
  loadPlayers.mockResolvedValue(metadata)
  const r = await run()
  expect(r.status).toBe('ready')
  if (r.status !== 'ready') return
  expect(r.best.slots.some(s => ['qb1','rb1','wr2'].includes(s.player.playerId))).toBe(false)
  expect(r.unfilledSlots).toContain('QB')
  expect(r.current.starters.find(p=>p.playerId==='qb1')?.points).toBe(0)
  expect(r.bench.some(p=>['qb1','rb1','wr2'].includes(p.playerId))).toBe(false)
})
it('keeps a started starter in its slot and excludes a started bench upgrade', async () => {
  deps.checkLocks = async () => ({started: new Map([['rb3','started'],['wr3','started']]),unverified:[]})
  const r = await run()
  expect(r.status).toBe('ready')
  if (r.status !== 'ready') return
  expect(r.best.slots.find(s=>s.slot==='FLEX')?.player.playerId).toBe('rb3')
  expect(r.best.slots.some(s=>s.player.playerId==='wr3')).toBe(false)
  expect(r.startInstead.some(p=>p.playerId==='wr3')).toBe(false)
  expect(r.benchInstead.some(p=>p.playerId==='rb3')).toBe(false)
  expect(r.lockedPlayers?.map(p=>p.playerId)).toEqual(['rb3','wr3'])
})
it('refuses a complete comparison when a started starter is unpriced', async () => {
  deps.checkLocks = async () => ({started:new Map([['wr-bye','started']]),unverified:[]})
  expect(await run()).toMatchObject({status:'unresolved',reason:'locked_starter_unpriced'})
})
/*
 * ESPN, Yahoo, Fantrax and Fleaflicker say how many of each slot a league has, not who sits where. The best lineup
 * does not need to know. A starter whose game has begun does: he holds one exact slot, and guessing it could tell
 * somebody to start a receiver in the flex he is already in.
 */
it('🛑 a slot-count league gets its best lineup, and no guess at where a started starter sits', async () => {
  const COUNTED = ['QB', 'WR', 'WR', 'RB', 'RB', 'TE', 'BN', 'BN', 'BN', 'FLEX']
  resolveWorld.mockImplementation(async () => world({ slots: COUNTED, unordered: true }))
  const open = await run()
  if (open.status !== 'ready') throw new Error('not ready')
  expect(open.best.points).toBe(106)
  expect(open.startInstead.map((p) => p.playerId).sort()).toEqual(['wr2', 'wr3'])

  deps.checkLocks = async () => ({ started: new Map([['rb1', 'started']]), unverified: [] })
  // Even where the counts happen to line up with his spot in the list: nothing says they do.
  resolveWorld.mockImplementation(async () => world({ unordered: true }))
  expect(await run()).toMatchObject({ status: 'unresolved', reason: 'unknown_slots' })
  // CONTROL: the same start in a league that lists its slots in order is placed, and the rest is solved.
  resolveWorld.mockImplementation(async () => world())
  expect((await run()).status).toBe('ready')
})
it('reports unknown locks when the schedule read fails', async () => {
  deps.checkLocks = async () => {throw new Error('schedule unavailable')}
  const r = await run()
  expect(r.status).toBe('ready')
  if (r.status !== 'ready') return
  expect(r.unverifiedLocks?.length).toBe(MINE.length-1)
  expect(renderLineupOptimizationBlock(r)).toContain('Kickoff locks could not be verified')
})

/*
 * AllFantasy's own engine as a second opinion (2026-09-30). It rides on every player, carried into
 * the league's rules by the provider line — and it must never move the lineup, a total or a swap.
 */
describe('buildLineupOptimization — AF beside the provider number', () => {
  const withAf = (): LineupOptimizerDeps => ({
    ...deps,
    loadAfWeek: async () => ({
      // Allen: 30 engine x (22 league / 20 generic) = 33. Lamb AF far BELOW Wilson's, on purpose.
      engine: new Map([['qb1', 30], ['wr1', 5], ['wr2', 40], ['rb-ir', 25]]),
      generic: new Map([['qb1', 20], ['wr1', 17], ['wr2', 11]]),
    }),
  })

  it('attaches AF under the league rules and changes nothing the maths decided', async () => {
    const plain = await run()
    const r = await buildLineupOptimization({ leagueId: 'L1', userId: 'viewer-1' }, withAf())
    if (r.status !== 'ready' || plain.status !== 'ready') throw new Error('not ready')
    // Same lineup, same total, same swaps as without AF — AF is display only.
    expect(r.best.points).toBe(plain.best.points)
    expect(r.best.slots.map((s) => s.player.playerId)).toEqual(plain.best.slots.map((s) => s.player.playerId))
    expect(r.startInstead.map((p) => p.playerId)).toEqual(plain.startInstead.map((p) => p.playerId))
    expect(r.gain).toBe(plain.gain)
    const byId = new Map(r.best.slots.map((s) => [s.player.playerId, s.player]))
    expect(byId.get('qb1')?.af).toBe(33)
    expect(byId.get('wr1')?.af).toBe(5)
    // A player the engine never wrote carries no AF key at all.
    expect(byId.get('rb1') && 'af' in byId.get('rb1')!).toBe(false)
  })

  it('without the AF read the players carry no AF, exactly as before', async () => {
    const r = await run()
    if (r.status !== 'ready') throw new Error('not ready')
    expect(r.best.slots.some((s) => 'af' in s.player)).toBe(false)
  })

  it('a failed AF read leaves the optimization intact', async () => {
    const r = await buildLineupOptimization(
      { leagueId: 'L1', userId: 'viewer-1' },
      { ...deps, loadAfWeek: async () => { throw new Error('db down') } },
    )
    if (r.status !== 'ready') throw new Error('not ready')
    expect(r.best.points).toBe(106)
    expect(r.best.slots.some((s) => 'af' in s.player)).toBe(false)
  })
})

/*
 * Production 2026-10-11, HailShiva: Bhayshul Tuten (12.7) out-projected a starter, but Jacksonville
 * had kicked off in London, and the only trace was a generic "known started games" line. A started
 * bench player who would make the best lineup is now named, with what the lock costs.
 */
describe('a started bench player who would have made the lineup', () => {
  it('is named as already locked, with the cost, and never as a swap', async () => {
    // Reed (12) on the bench has kicked off; without the lock he would take a WR spot from Wilson (11).
    deps.checkLocks = async () => ({ started: new Map([['rb3', 'started'], ['wr3', 'started']]), unverified: [] })
    const r = await run()
    expect(r.status).toBe('ready')
    if (r.status !== 'ready') return
    expect(r.lockedOut).toEqual({ players: [expect.objectContaining({ playerId: 'wr3', points: 12 })], cost: 1 })
    expect(r.startInstead.some((p) => p.playerId === 'wr3')).toBe(false)
    const block = renderLineupOptimizationBlock(r)
    expect(block).toContain('- 🔒 ALREADY LOCKED: Jayden Reed (WR, GB) (12.0 pts) would be in the best lineup, but his game has already started, so he can no longer be moved in (1.0 projected pts the lock costs).')
    expect(block).toContain('never recommend starting him')
  })

  it('says nothing when the started bench player would not have started anyway', async () => {
    // The best lineup is already set; Bigsby (7) has kicked off from the bench and would not start anyway.
    starterIds = ['qb1', 'rb1', 'rb2', 'wr1', 'wr3', 'te1', 'wr2']
    deps.checkLocks = async () => ({ started: new Map([['rb3', 'started']]), unverified: [] })
    const r = await run()
    expect(r.status).toBe('ready')
    if (r.status !== 'ready') return
    expect(r.lockedOut).toBeNull()
    expect(renderLineupOptimizationBlock(r)).not.toContain('ALREADY LOCKED')
    // Control: the same lineup with nobody started has no lock to report either.
    deps.checkLocks = async () => ({ started: new Map(), unverified: [] })
    const open = await run()
    expect(open.status === 'ready' && open.lockedOut).toBeNull()
  })

  it('names every locked player and the joint cost when more than one is lost', async () => {
    // Reed (12) and Wilson (11) both kicked off from the bench: the WR spots fall to nobody better.
    starterIds = ['qb1', 'rb1', 'rb2', 'wr1', 'te1', 'rb3']
    deps.checkLocks = async () => ({ started: new Map([['wr2', 'started'], ['wr3', 'started']]), unverified: [] })
    const r = await run()
    expect(r.status).toBe('ready')
    if (r.status !== 'ready' || !r.lockedOut) throw new Error('expected a lock cost')
    expect(r.lockedOut.players.map((p) => p.playerId)).toEqual(['wr3', 'wr2'])
    expect(r.lockedOut.cost).toBeGreaterThan(0)
    expect(renderLineupOptimizationBlock(r)).toMatch(/their games have already started, so they can no longer be moved in/)
  })
})

/*
 * Production 2026-10-11: Jacksonville played in London at 9:30 AM ET, three and a half hours before the
 * slate a lineup is usually set for. Every swap touching a player is refused once his game starts, so
 * the earliest kickoff among the moved players is the deadline for the whole set of changes.
 */
describe('the kickoff deadline for the swaps', () => {
  const at = (iso: string) => new Date(iso)
  // The default platform lineup moves four players: Reed and Wilson in, Nacua and Bigsby out.
  const kickoffs = (m: Record<string, string>) => new Map(Object.entries(m).map(([id, iso]) => [id, at(iso)]))

  it('leads with an early kickoff among the moved players, naming the time in Eastern', async () => {
    deps.checkLocks = async () => ({
      started: new Map(),
      unverified: [],
      kickoffs: kickoffs({ rb3: '2026-10-11T13:30:00Z', wr3: '2026-10-11T17:00:00Z', wr2: '2026-10-11T20:25:00Z', qb1: '2026-10-11T12:00:00Z' }),
    })
    const r = await run()
    if (r.status !== 'ready') throw new Error('not ready')
    // Allen (QB) kicks off earlier still, but he is not being moved, so he sets no deadline.
    expect(r.deadline).toEqual({ player: expect.objectContaining({ playerId: 'rb3' }), at: '2026-10-11T13:30:00.000Z', early: true })
    const block = renderLineupOptimizationBlock(r)
    expect(block).toContain("- ⏰ EARLY KICKOFF: set these changes before Sun 9:30 AM ET — Tank Bigsby's game, the first of them to start.")
    expect(block).toContain('lead with the time')
  })

  it('states a main-slate deadline plainly, without the early warning', async () => {
    deps.checkLocks = async () => ({ started: new Map(), unverified: [], kickoffs: kickoffs({ rb3: '2026-10-11T17:00:00Z', wr3: '2026-10-11T20:25:00Z' }) })
    const r = await run()
    if (r.status !== 'ready') throw new Error('not ready')
    expect(r.deadline?.early).toBe(false)
    const block = renderLineupOptimizationBlock(r)
    expect(block).toContain("- ⏰ The first of these changes locks at Sun 1:00 PM ET, when Tank Bigsby's game starts.")
    expect(block).not.toContain('EARLY KICKOFF')
  })

  it('says nothing when there is nothing to change, or no moved player has a known kickoff', async () => {
    deps.checkLocks = async () => ({ started: new Map(), unverified: [], kickoffs: kickoffs({ qb1: '2026-10-11T13:30:00Z' }) })
    const none = await run()
    if (none.status !== 'ready') throw new Error('not ready')
    expect(none.deadline).toBeNull()
    expect(renderLineupOptimizationBlock(none)).not.toContain('⏰')

    // Already optimal: an early kickoff on the roster is no deadline for changes nobody needs.
    starterIds = ['qb1', 'rb1', 'rb2', 'wr1', 'wr3', 'te1', 'wr2']
    deps.checkLocks = async () => ({ started: new Map(), unverified: [], kickoffs: kickoffs({ wr3: '2026-10-11T13:30:00Z' }) })
    const set = await run()
    if (set.status !== 'ready') throw new Error('not ready')
    expect(set.deadline).toBeNull()
    expect(renderLineupOptimizationBlock(set)).not.toContain('⏰')

    // A lock check that reports no kickoffs at all (older doubles, a failed read) keeps the old block.
    deps.checkLocks = async () => ({ started: new Map(), unverified: [] })
    starterIds = ['qb1', 'rb1', 'rb2', 'wr1', 'wr-bye', 'te1', 'rb3']
    const old = await run()
    expect(old.status === 'ready' && old.deadline).toBeNull()
  })
})

describe('isEarlyKickoff / kickoffLabel', () => {
  it('flags everything before the 1:00 PM ET Sunday slate, in a Tuesday → Monday week', () => {
    expect(isEarlyKickoff(new Date('2026-10-09T00:15:00Z'))).toBe(true) // Thu 8:15 PM ET
    expect(isEarlyKickoff(new Date('2026-12-19T21:30:00Z'))).toBe(true) // Sat 4:30 PM ET
    expect(isEarlyKickoff(new Date('2026-10-11T13:30:00Z'))).toBe(true) // Sun 9:30 AM ET, London
    expect(isEarlyKickoff(new Date('2026-10-11T17:00:00Z'))).toBe(false) // Sun 1:00 PM ET
    expect(isEarlyKickoff(new Date('2026-10-11T20:25:00Z'))).toBe(false) // Sun 4:25 PM ET
    expect(isEarlyKickoff(new Date('2026-10-12T00:20:00Z'))).toBe(false) // Sun 8:20 PM ET (UTC Monday)
    expect(isEarlyKickoff(new Date('2026-10-13T00:15:00Z'))).toBe(false) // Mon 8:15 PM ET (UTC Tuesday)
  })

  it('labels in Eastern time, across the daylight-saving change', () => {
    expect(kickoffLabel(new Date('2026-10-11T13:30:00Z'))).toBe('Sun 9:30 AM ET')
    expect(kickoffLabel(new Date('2026-11-08T18:00:00Z'))).toBe('Sun 1:00 PM ET') // EST, UTC-5
    expect(isEarlyKickoff(new Date('2026-11-08T17:00:00Z'))).toBe(true) // Sun 12:00 PM EST
  })
})
