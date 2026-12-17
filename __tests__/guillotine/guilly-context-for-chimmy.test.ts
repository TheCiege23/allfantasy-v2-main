/**
 * What Chimmy is told about a Guilly league (Guilly audit, 2026-12-15): the week being played rather than week 1, and
 * an imported Guilly league as a Guilly league. Also who is out in an imported league's trade advice, and the one
 * format check the tools built on our own chop records share.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  league: vi.fn(),
  teams: vi.fn(),
  states: vi.fn(),
  redraftRosters: vi.fn(),
  config: vi.fn(),
  liveWeek: vi.fn(),
  viewer: vi.fn(),
  tiers: vi.fn(),
  names: vi.fn(),
  out: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: h.league },
    leagueTeam: { findMany: h.teams },
    guillotineRosterState: { findMany: h.states },
    redraftRoster: { findMany: h.redraftRosters },
  },
}))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ getGuillotineConfig: h.config }))
vi.mock('@/lib/guillotine/guillotineCurrentWeek', () => ({ resolveGuillotineLiveWeek: h.liveWeek, findViewerRosterId: h.viewer }))
vi.mock('@/lib/guillotine/chopWatchLoad', () => ({ getLiveDangerTiers: h.tiers }))
vi.mock('@/lib/guillotine/rosterDisplayNames', () => ({ resolveRosterDisplayNames: h.names }))
vi.mock('@/lib/guillotine/eliminatedTeams', () => ({ readEliminatedTeams: h.out }))

import { buildGuillotineContextForChimmy } from '@/lib/guillotine/ai/guillotineContextForChimmy'
import { loadTradeSeasonOutlook } from '@/lib/decision-os/trade/tradeSeasonOutlook'
import { usesGuillotineRecords } from '@/lib/guillotine/nativeGuillotineScreens'

const native = { platform: 'manual', sport: 'NBA', guillotineMode: true, leagueVariant: 'guillotine', leagueType: 'guillotine', settings: {} }
const sleeper = { platform: 'sleeper', sport: 'NFL', guillotineMode: false, leagueVariant: null, leagueType: 'guillotine', settings: {} }

beforeEach(() => {
  for (const f of Object.values(h)) f.mockReset()
  h.config.mockResolvedValue({ eliminationStartWeek: 1, teamsPerChop: 1, tiebreakerOrder: ['bench_points'] })
  h.liveWeek.mockResolvedValue(9)
  h.viewer.mockResolvedValue('r1')
  h.states.mockResolvedValue([{ rosterId: 'r3', choppedInPeriod: 8 }])
  h.names.mockResolvedValue(new Map([['r3', 'Headless'], ['r1', 'Last Stand']]))
  h.tiers.mockResolvedValue({ live: true, rows: [{ rosterId: 'r1', tier: 'chop_zone', pointsFromChopZone: 0 }, { rosterId: 'r2', tier: 'safe', pointsFromChopZone: 31 }] })
  h.teams.mockResolvedValue([
    { id: 't1', teamName: 'My Sleeper Team', ownerName: 'Me', claimedByUserId: 'u1' },
    { id: 't2', teamName: 'Gone Already', ownerName: 'Pat', claimedByUserId: null },
    { id: 't3', teamName: 'Still Here', ownerName: 'Lee', claimedByUserId: null },
  ])
  h.out.mockResolvedValue({ rosterIds: new Set(), teamIds: new Set(), names: new Set() })
})

describe('a Guilly league played on AllFantasy', () => {
  it('🛑 is described in the week being played, with who went and where the asker stands', async () => {
    h.league.mockResolvedValue(native)
    const text = await buildGuillotineContextForChimmy('L', 'u1')
    expect(text).toContain('Week: 9.')
    expect(text).toContain('Teams still in: 2.')
    expect(text).toContain('Chopped so far, latest first: Headless (week 8).')
    expect(text).toContain("The asker's team is in the chop zone tier, 0.0 points from the chop in this week’s live scores.")
    expect(text).toContain('There are no playoffs')
    expect(h.tiers).toHaveBeenCalledWith({ leagueId: 'L', weekOrPeriod: 9 })
  })

  it('a chopped asker is named as out', async () => {
    h.league.mockResolvedValue(native)
    h.states.mockResolvedValue([{ rosterId: 'r1', choppedInPeriod: 8 }])
    const text = await buildGuillotineContextForChimmy('L', 'u1')
    expect(text).toContain("The asker's team has been chopped (week 8).")
    expect(text).not.toContain('points from the chop')
  })

  it('a Wipeout league is never told its teams leave', async () => {
    h.league.mockResolvedValue({ ...native, settings: { guillotine_mode: 'wipeout' } })
    h.states.mockResolvedValue([])
    const text = await buildGuillotineContextForChimmy('L', 'u1')
    expect(text).toContain('Wipeout: nobody leaves the league.')
    expect(text).not.toMatch(/last team standing|Nobody has been chopped/)
  })
})

describe('an imported Guilly league', () => {
  it('🛑 is a Guilly league too, and the platform runs its chop', async () => {
    h.league.mockResolvedValue(sleeper)
    h.out.mockResolvedValue({ rosterIds: new Set(), teamIds: new Set(['t2']), names: new Set() })
    const text = await buildGuillotineContextForChimmy('L', 'u1')
    expect(text).toContain('Sleeper runs the chop and the waivers')
    expect(text).toContain('Chopped so far: Gone Already.')
    expect(text).toContain('Teams still in: 2 of 3.')
    expect(text).toContain("The asker's team is still in.")
    expect(h.config).not.toHaveBeenCalled()
  })

  it('🛑 says it does not know who is out rather than calling everyone in', async () => {
    h.league.mockResolvedValue(sleeper)
    h.out.mockResolvedValue({ rosterIds: new Set(), teamIds: new Set(), names: new Set(), eligibilityKnown: false })
    const text = await buildGuillotineContextForChimmy('L', 'u1')
    expect(text).toContain("Who is out is not known from Sleeper's data.")
    expect(text).not.toContain('still in')
  })

  it('an ordinary league, or one its commissioner set back to redraft, gets nothing', async () => {
    h.league.mockResolvedValue({ ...sleeper, leagueType: 'redraft' })
    expect(await buildGuillotineContextForChimmy('L', 'u1')).toBe('')
    h.league.mockResolvedValue({ ...sleeper, settings: { leagueTypeConfirmation: { type: 'redraft' } } })
    expect(await buildGuillotineContextForChimmy('L', 'u1')).toBe('')
  })
})

describe('trade advice in an imported Guilly league', () => {
  const league = { id: 'L', sport: 'NFL', season: 2026, status: 'in_season', leagueSize: 2, leagueType: 'guillotine', platform: 'sleeper', platformLeagueId: '99', settings: {}, playoffTeams: null, playoffStartWeek: null, guillotineMode: false }
  const rosters = [{ id: 'A', platformUserId: 'a', redraftRosterId: null, playerData: { players: ['1'] } }, { id: 'B', platformUserId: 'b', redraftRosterId: null, playerData: { players: ['2'] } }]
  beforeEach(() => { h.redraftRosters.mockResolvedValue([]) })

  it('🛑 knows a chopped team', async () => {
    h.out.mockResolvedValue({ rosterIds: new Set(['B']), names: new Set() })
    const out = await loadTradeSeasonOutlook(league, [], rosters)
    expect([out.get('A')?.eliminated, out.get('B')?.eliminated]).toEqual([false, true])
  })

  it('leaves a team it cannot place without a status, except one the platform has emptied', async () => {
    h.out.mockResolvedValue({ rosterIds: new Set(), names: new Set(), eligibilityKnown: false })
    const out = await loadTradeSeasonOutlook(league, [], [rosters[0]!, { ...rosters[1]!, playerData: { players: [] } }])
    expect(out.has('A')).toBe(false)
    expect(out.get('B')?.eliminated).toBe(true)
  })
})

describe('the check the chop-record tools share', () => {
  it.each([
    ['flagged', { platform: 'manual', guillotineMode: true }, true],
    ['by variant', { platform: 'manual', leagueVariant: 'guillotine' }, true],
    ['typed only, played here', { platform: 'manual', leagueType: 'guillotine' }, true],
    ['typed only, on Sleeper: an importer’s guess', { platform: 'sleeper', leagueType: 'guillotine' }, false],
    ['ordinary', { platform: 'manual', leagueType: 'redraft' }, false],
  ])('%s', (_name, league, expected) => {
    expect(usesGuillotineRecords(league)).toBe(expected)
  })
})
