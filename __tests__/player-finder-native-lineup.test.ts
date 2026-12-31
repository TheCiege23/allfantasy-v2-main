/**
 * Player Finder, in the leagues that start "so many of each spot" (2026-12-31): every AllFantasy league, and Fantrax
 * basketball. Nobody's exact spot is stored, so the bench was never compared: "We can't compare your bench in this
 * league yet." Whether the whole lineup stays legal is known, and so is AllFantasy's own lineup lock.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  league: { findMany: vi.fn() }, leagueTeam: { findMany: vi.fn() }, roster: { findMany: vi.fn() },
  playerIdentityMap: { findMany: vi.fn() }, sportsPlayer: { findMany: vi.fn() },
  aFProjectionSnapshot: { findFirst: vi.fn(), findMany: vi.fn() },
}))
const outlook = vi.hoisted(() => vi.fn())
const lock = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/projections/dailySportOutlook', () => ({ loadDailySportOutlook: outlook }))
vi.mock('@/lib/roster-lineup-engine/lineupLockService', () => ({
  loadLeagueWeekContext: async () => ({ season: 2026, week: 9 }),
  resolveFullLineupLockContext: lock,
}))

import { getFinderDailyImpact } from '@/lib/core-app/playerFinderDailyImpact'
import { importedLineupSwapIsLegal, nativeLineupSwapIsLegal } from '@/lib/core-app/countedLineupSwap'
import { allowedPositionsForSlot } from '@/lib/redraft/lineupValidation'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'

describe.each(['NFL', 'NBA', 'NHL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER'])('%s: a swap in an AllFantasy lineup', (sport) => {
  const spots = [...resolveRedraftRosterConfig(sport, {}).starterCapacities].flatMap(([spot, n]) => Array<string>(n).fill(spot))
  const starters = spots.map((spot) => allowedPositionsForSlot(sport, spot)[0]!)
  const legal = (replacedIndex: number, candidatePosition: string | null, starterPositions: (string | null)[] = starters) =>
    nativeLineupSwapIsLegal({ sport, settings: {}, starterPositions, replacedIndex, candidatePosition })

  it('the same position can always come in, wherever he is listed', () => {
    expect(starters.length).toBeGreaterThan(0)
    for (let i = 0; i < starters.length; i++) expect(legal(i, starters[i])).toBe(true)
    // Listed in the opposite order: nothing may depend on it.
    const turned = [...starters].reverse()
    for (let i = 0; i < turned.length; i++) expect(legal(i, turned[i], turned)).toBe(true)
  })

  it('a position this league does not start cannot, and one we do not know is not a no', () => {
    expect(legal(0, 'NOBODY')).toBe(false)
    expect(legal(0, null)).toBeNull()
  })

  it('a starter nobody can place makes the rest unknown, not impossible', () => {
    const odd = starters.map((p, i) => (i === starters.length - 1 ? 'NOBODY' : p))
    expect(legal(0, 'NOBODY', odd)).toBeNull()
    expect(legal(0, starters[0], odd)).toBe(true)
  })
})

describe('a real layout: seven seats, one of them UTIL', () => {
  const settings = { roster: { config: { sections: [{ key: 'starters', slots: { PG: 1, SG: 1, SF: 1, PF: 1, C: 2, UTIL: 1 } }] } } }
  const swap = (starterPositions: string[], replacedIndex: number, candidatePosition: string) =>
    nativeLineupSwapIsLegal({ sport: 'NBA', settings, starterPositions, replacedIndex, candidatePosition })

  it('a guard comes in for a center only while a third center is the one in UTIL', () => {
    expect(swap(['PG', 'SG', 'SF', 'PF', 'C', 'C', 'C'], 4, 'SG')).toBe(true)
    // Two centers for two center seats: a guard has nowhere to go.
    expect(swap(['PG', 'SG', 'SF', 'PF', 'C', 'C', 'PG'], 4, 'SG')).toBe(false)
  })
})

describe('Fantrax basketball: "UTIL:5" and the seats Fantrax lists for each player', () => {
  const settings = { roster_positions: ['C:1', 'UTIL:1', 'F:1', 'G:1', 'BN:4'] }
  const p = (position: string, ...eligibleSlots: string[]) => ({ position, eligibleSlots })
  const starters = [p('C', 'C', 'UTIL'), p('SF', 'F', 'UTIL'), p('PG', 'G', 'UTIL'), p('SG', 'G', 'UTIL')]
  const swap = (replacedIndex: number, candidate: ReturnType<typeof p>) =>
    importedLineupSwapIsLegal({ sport: 'NBA', settings, starters, replacedIndex, candidate })

  it('reads the whole lineup, never the order it came in', () => {
    expect(swap(2, p('PG', 'G', 'UTIL'))).toBe(true)
    expect(swap(2, p('PF', 'F', 'UTIL'))).toBe(true) // the other guard takes G, he takes UTIL
    expect(swap(0, p('PF', 'F', 'UTIL'))).toBe(false) // nobody left who can play C
  })

  it('cannot say without the seats the league starts', () => {
    expect(importedLineupSwapIsLegal({ sport: 'NBA', settings: {}, starters, replacedIndex: 0, candidate: p('C', 'C') })).toBeNull()
  })
})

const NAMES: Record<string, [name: string, position: string]> = {
  '1': ['Sam Star', 'C'], '2': ['Pat Point', 'PG'], '3': ['Lee Wing', 'SF'], '4': ['Bo Bench', 'C'], '5': ['Gil Guard', 'SG'], '9': ['Fay Free', 'C'],
}
const subject = { sport: 'NBA', source: 'rolling_insights', externalId: '1', sleeperId: null, name: 'Sam Star', position: 'C', team: 'Denver Nuggets' }
const slotIn = (platform: string) => ({ leagueId: 'L', leagueName: 'Hoops', platform, format: null, platformLeagueId: null, season: 2026,
  teamExternalId: '1', slot: 'STARTER', isYours: true, owner: null, bestBall: false })
const LAYOUT = { roster: { config: { sections: [{ key: 'starters', slots: { C: 1, PG: 1, SF: 1 } }] } } }

type Line = { points?: number | null; games?: number }
type Setup = {
  platform?: 'manual' | 'fantrax'; starters?: string[]; bench?: string[]; lines?: Record<string, Line>; settings?: object
  day?: boolean; status?: Record<string, string>; metadata?: object
}
let platform: string
function set(over: Setup = {}) {
  platform = over.platform ?? 'manual'
  const starters = over.starters ?? ['3', '1', '2']
  const own = [...starters, ...(over.bench ?? ['4', '5'])]
  db.league.findMany.mockResolvedValue([{ id: 'L', sport: 'NBA', platform, platformLeagueId: null, season: 2026,
    settings: over.settings ?? LAYOUT, leagueType: null, leagueVariant: null, lockAllMoves: false, lifecycleState: 'in_season' }])
  db.leagueTeam.findMany.mockResolvedValue([{ leagueId: 'L', platformUserId: 'me', externalId: '1' }])
  db.roster.findMany.mockResolvedValue([{ id: 'R', leagueId: 'L', platformUserId: 'me',
    playerData: { source_provider: platform, players: own, starters, player_metadata: over.metadata } }])
  const identity = (id: string) => ({ id: `i${id}`, sport: 'NBA', canonicalName: NAMES[id]![0], position: NAMES[id]![1], rollingInsightsId: id,
    sleeperNbaId: null, fantraxId: id, cfbdId: null })
  db.playerIdentityMap.findMany.mockImplementation(async ({ where }: { where: { id?: unknown } }) => (where.id ? ['9'] : own).map(identity))
  db.sportsPlayer.findMany.mockImplementation(async ({ where }: { where: { source?: string } }) => (where.source ? ['9'] : own).map((id) => ({
    name: NAMES[id]![0], position: NAMES[id]![1], team: 'Denver Nuggets', status: over.status?.[id] ?? null, source: 'rolling_insights', externalId: id, sleeperId: null })))
  db.aFProjectionSnapshot.findFirst.mockResolvedValue({ season: 2026 })
  db.aFProjectionSnapshot.findMany.mockResolvedValue([{ playerId: 'i9' }])
  const lines: Record<string, Line> = { '1': { points: 40 }, '2': { points: 30 }, '3': { points: 20 }, '4': { points: 25 }, '5': { points: 50 }, ...over.lines }
  outlook.mockResolvedValue({
    byKey: new Map([
      ...Object.entries(lines).map(([id, l]) => [`roster:${id}`, { projectedPoints: l.points ?? null, periodGames: l.games ?? 1 }] as const),
      ['pool:9', { projectedPoints: 45, periodGames: 1 }] as const,
    ]),
    period: { kind: over.day ? 'day' : 'week', season: 2026, week: 9, day: '2026-12-31' },
  })
}
async function run(who: Partial<typeof subject> & { status?: string } = {}) {
  const { impact, moves } = await getFinderDailyImpact({ ...subject, ...who }, [slotIn(platform)], 'u1', true)
  return { ...impact[0]!, moves }
}
const names = (r: Awaited<ReturnType<typeof run>>) => (r.replacements.available ? r.replacements.data.map((o) => o.name) : r.replacements.reason)

beforeEach(() => {
  vi.clearAllMocks()
  lock.mockResolvedValue({ locked: false, lockedPlayerIds: [] })
  set()
})

describe('AllFantasy basketball: the bench is compared', () => {
  it('the other center is the only man who can come in, and the better guard is not offered', async () => {
    const r = await run()
    expect(r.replacements).toMatchObject({ available: true, data: [{ playerId: '4', name: 'Bo Bench', afPoints: 25, delta: -15 }] })
    expect(names(r)).toEqual(['Bo Bench'])
    expect(r.slotConfirmed).toBe(true)
  })

  it('nobody on the bench fits: that is an answer, not "we can’t compare"', async () => {
    set({ bench: ['5'] })
    expect(names(await run())).toEqual([])
  })

  it('a bench man who fits and has no number: we still do not know', async () => {
    set({ lines: { '4': { points: null } } })
    expect((await run()).replacements.available).toBe(false)
  })

  it('a bench man who is out has been judged', async () => {
    set({ status: { '4': 'Out' } })
    expect(names(await run())).toEqual([])
  })

  it('from the bench: over the weakest starter whose place he can take', async () => {
    set({ starters: ['3', '4', '2'], bench: ['1', '5'] })
    expect((await run()).startOver).toMatchObject({ playerId: '4', delta: 15 })
  })
})

describe('AllFantasy basketball: the lineup lock', () => {
  it('a bench man who already played is never named', async () => {
    lock.mockResolvedValue({ locked: false, lockedPlayerIds: ['4'] })
    const r = await run()
    expect(names(r)).toEqual([])
    expect(r.locked).toBeNull()
  })

  it('he is locked: for the week, or for the day in a daily lineup league', async () => {
    lock.mockResolvedValue({ locked: false, lockedPlayerIds: ['1'] })
    expect((await run()).locked).toBe('week')
    set({ settings: { ...LAYOUT, sportConfig: { lineupLockType: 'daily', dailyLineupsEnabled: true } }, day: true })
    expect((await run()).locked).toBe('day')
  })

  it('the whole league is locked', async () => {
    lock.mockResolvedValue({ locked: true, lockedPlayerIds: [] })
    set({ starters: ['3', '4', '2'], bench: ['1', '5'] })
    const r = await run()
    expect(r.locked).toBe('league')
    expect(r.startOver).toBeNull()
  })

  it('a lock we cannot read recommends nothing, because the save might refuse it', async () => {
    lock.mockRejectedValue(new Error('down'))
    const r = await run()
    expect(r.replacements.available).toBe(false)
    expect(r.locked).toBeNull()
  })

  it('is asked about this roster, this week', async () => {
    await run()
    expect(lock).toHaveBeenCalledWith(expect.objectContaining({ leagueId: 'L', rosterId: 'R', sport: 'NBA', season: 2026, leagueWeek: 9, editingWeek: 9 }))
  })
})

describe('Fantrax basketball: the bench is compared', () => {
  const fantrax: Setup = {
    platform: 'fantrax', settings: { roster_positions: ['C:1', 'G:1', 'UTIL:1', 'BN:2'] }, bench: ['5'],
    metadata: Object.fromEntries(['1', '2', '3', '4', '5'].map((id) => [id, { name: NAMES[id]![0], position: NAMES[id]![1],
      eligiblePositions: id === '3' ? ['F', 'C', 'UTIL'] : NAMES[id]![1] === 'C' ? ['C', 'UTIL'] : ['G', 'UTIL'] }])),
  }

  it('a guard can come in, because Fantrax also lets the wing play center', async () => {
    set(fantrax)
    expect(names(await run())).toEqual(['Gil Guard'])
  })

  it('without Fantrax’s own list the wing cannot, and nobody comes in', async () => {
    set({ ...fantrax, metadata: undefined })
    expect(names(await run())).toEqual([])
  })

  it('has no AllFantasy lock to ask', async () => {
    set(fantrax)
    expect((await run()).locked).toBeNull()
    expect(lock).not.toHaveBeenCalled()
  })

  it('a better free agent is offered, but never over a star with the night off', async () => {
    set(fantrax)
    expect((await run()).moves).toMatchObject([{ freeAgents: [{ name: 'Fay Free', delta: 5 }] }])
    set({ ...fantrax, lines: { '1': { points: 0, games: 0 } }, day: true })
    expect((await run()).moves).toEqual([])
  })
})

describe('no game in the period', () => {
  it('today in a daily lineup league, this week in any other', async () => {
    set({ lines: { '1': { points: 0, games: 0 } }, day: true })
    expect((await run()).idle).toBe('day')
    set({ lines: { '1': { points: 0, games: 0 } } })
    expect((await run()).idle).toBe('week')
    set()
    expect((await run()).idle).toBeNull()
  })

  it('a man who is ruled out is out, not off', async () => {
    set({ lines: { '1': { points: 0, games: 0 } } })
    expect((await run({ status: 'Out' })).idle).toBeNull()
  })
})
