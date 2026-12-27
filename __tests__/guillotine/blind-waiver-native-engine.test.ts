// @vitest-environment node
/**
 * The Guilly blind FAAB auction in the NATIVE waiver engine (lib/waiver-wire/process-engine.ts) and the
 * waiver cron's discovery. The native league's waiver screen files `WaiverClaim` rows, which this
 * engine settles; the hold used to exist only in lib/redraft/waiverEngine.ts, so a chopped roster's
 * players went out in claim order. Window times: NBA run Thursday 12:00 UTC, window opens Wednesday
 * 00:00 UTC (__tests__/guillotine/blind-waiver-window.test.ts).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  league: { id: 'L', rosterSize: 20, sport: 'NBA', guillotineMode: true, leagueVariant: 'guillotine' } as Record<string, unknown>,
  claims: [] as Array<Record<string, unknown>>,
  runCreate: vi.fn(async () => ({ id: 'run' })),
  claimCount: vi.fn(),
  groupBy: vi.fn(),
  settings: { normalizedWaiverType: 'faab', waiverType: 'faab', waiverEngineConfig: {} } as Record<string, unknown>,
}))

vi.mock('@/lib/prisma', () => ({ prisma: {
  league: { findUnique: async () => h.league },
  waiverClaim: { findMany: async () => h.claims, update: vi.fn(() => ({})), count: h.claimCount, groupBy: h.groupBy },
  roster: { findMany: async () => [], update: vi.fn(), findUnique: async () => null },
  leagueTeam: { findMany: async () => [] },
  waiverRun: { create: h.runCreate, update: vi.fn(async () => ({})), updateMany: async () => ({ count: 0 }), findFirst: async () => null, findMany: async () => [] },
  waiverTransaction: { create: vi.fn() },
  waiverResult: { createMany: vi.fn() },
  // findMany: the run reads the chopped teams of a Guilly league before it opens (2026-12-15); none here.
  guillotineRosterState: { findFirst: async () => null, findMany: async () => [] },
  $transaction: vi.fn(async () => []),
} }))
vi.mock('@/lib/waiver-wire/settings-service', () => ({ getEffectiveLeagueWaiverSettings: async () => h.settings }))
vi.mock('@/lib/waiver-wire/waiver-state-service', () => ({ getLeagueWaiverState: async () => null, upsertLeagueWaiverStateAfterRun: async () => {}, refreshLeagueWaiverNextRunAt: async () => null }))
vi.mock('@/lib/waiver-wire/run-hooks', () => ({ onWaiverRunComplete: async () => {} }))
vi.mock('@/lib/specialty-league/registry', () => ({ getSpecialtySpecByVariant: () => null }))
vi.mock('@/lib/survivor/SurvivorEffectEngine', () => ({ isWaiverFrozenForRoster: async () => false }))
vi.mock('@/lib/league/commissioner-roster-lock', () => ({ isCommissionerRosterLocked: async () => false }))
vi.mock('@/lib/analytics/recordAnalyticsEvent', () => ({ recordProductEvent: async () => {} }))
vi.mock('@/lib/ai-learning-system/recordEvent', () => ({ recordAfLearningEvent: vi.fn() }))
vi.mock('@/lib/ai-learning-system/resolveLeagueSport', () => ({ resolveLeagueSport: async () => 'NBA' }))

import { processWaiverClaimsForLeague } from '@/lib/waiver-wire/process-engine'
import { discoverDueWaiverLeagues } from '@/lib/automation/jobs/waivers/discoverDueWaiverLeagues'
import { BLIND_WAIVER_GUILLOTINE_SPORTS, blindWaiverCutoff } from '@/lib/guillotine/blindWaiverCutoff'
import { getGuillotineSportConfig, getWaiverBlindWindowStart, getNextChopTime, getNextWaiverTime } from '@/lib/guillotine/sportConfig'
import { resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'

const INSIDE = new Date('2026-10-28T03:00:00Z') // window opened 2026-10-28T00:00Z
const OUTSIDE = new Date('2026-10-27T15:00:00Z')
const claim = (id: string, createdAt: string, faabBid: number) => ({
  id, leagueId: 'L', rosterId: `R-${id}`, addPlayerId: `p-${id}`, dropPlayerId: null, faabBid, priorityOrder: 1, status: 'pending', metadata: null,
  createdAt: new Date(createdAt), roster: { id: `R-${id}`, platformUserId: '', playerData: [], faabRemaining: 100, waiverPriority: 1 },
})
const settledIds = (results: Array<{ claimId: string }>) => results.map((r) => r.claimId).sort()

describe('blindWaiverCutoff', () => {
  it('holds only for a Guilly league, in every sport, from when the window opened', () => {
    const guilly = { sport: 'NBA', guillotineMode: true, leagueVariant: null }
    expect(blindWaiverCutoff(guilly, null, INSIDE)?.toISOString()).toBe('2026-10-28T00:00:00.000Z')
    expect(blindWaiverCutoff(guilly, null, OUTSIDE)).toBeNull()
    expect(blindWaiverCutoff({ sport: 'NBA', guillotineMode: false, leagueVariant: 'redraft' }, null, INSIDE)).toBeNull()
    expect(blindWaiverCutoff({ sport: 'NHL', guillotineMode: true, leagueVariant: 'guillotine' }, null, INSIDE)?.toISOString()).toBe('2026-10-28T00:00:00.000Z')
    // NCAAF (2026-12-15): its run is Wednesday 12:00 UTC, so the window opens Tuesday 00:00 UTC, Monday night ET.
    const ncaafInside = new Date('2026-10-27T15:00:00Z')
    expect(blindWaiverCutoff({ sport: 'NCAAF', guillotineMode: true, leagueVariant: null }, null, ncaafInside)?.toISOString()).toBe('2026-10-27T00:00:00.000Z')
    expect(blindWaiverCutoff({ sport: 'NCAAF', guillotineMode: false, leagueVariant: 'redraft' }, null, ncaafInside)).toBeNull()
    // NCAAB (2026-12-27): its run is Tuesday 12:00 UTC, so the window opens Monday 00:00 UTC, Sunday night ET.
    const ncaabInside = new Date('2026-11-30T15:00:00Z')
    expect(blindWaiverCutoff({ sport: 'NCAAB', guillotineMode: true, leagueVariant: 'guillotine' }, null, ncaabInside)?.toISOString()).toBe('2026-11-30T00:00:00.000Z')
    expect(blindWaiverCutoff({ sport: 'NCAAB', guillotineMode: false, leagueVariant: 'redraft' }, null, ncaabInside)).toBeNull()
    // Soccer (2026-12-27): its run is Saturday 11:00 UTC, so the window opens Thursday 23:00 UTC, Thursday evening ET.
    const soccerInside = new Date('2026-12-04T15:00:00Z')
    expect(blindWaiverCutoff({ sport: 'SOCCER', guillotineMode: true, leagueVariant: null }, null, soccerInside)?.toISOString()).toBe('2026-12-03T23:00:00.000Z')
    expect(blindWaiverCutoff({ sport: 'SOCCER', guillotineMode: false, leagueVariant: 'redraft' }, null, soccerInside)).toBeNull()
  })

  /** When a week can be chopped: its last day is over in Eastern time, and the wait since its last game has passed. */
  const chopTime = (sport: 'NCAAB' | 'SOCCER', week: number, lastGame: string) => {
    const window = resolveDailySportWeekWindow(sport, 2026, week)!
    // The window's end is a date key; midnight in New York is 5 hours later in winter and 4 in summer.
    const over = [4, 5].map((h) => new Date(window.end.getTime() + h * 3_600_000)).find((d) => d.toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }) === '00')
    expect(over, 'midnight in New York').toBeDefined()
    expect(new Date(lastGame) < over!, `${lastGame} is in ${sport} week ${week}`).toBe(true)
    const waited = new Date(lastGame).getTime() + getGuillotineSportConfig(sport)!.correctionWindowHours * 3_600_000
    return new Date(Math.max(over!.getTime(), waited))
  }

  it.each([
    // College basketball: the last tip of a Saturday night.
    ['NCAAB', 1, '2026-11-08T03:00:00Z'],
    ['NCAAB', 9, '2027-01-03T04:00:00Z'],
    // Soccer: a weekend-only gameweek, whose last match is on Sunday or Monday.
    ['SOCCER', 3, '2026-08-31T19:00:00Z'],
    ['SOCCER', 15, '2026-12-13T16:30:00Z'],
  ] as const)("%s week %i: the window covers the chop its own schedule produces, a day before the players are awarded", (sport, week, lastGame) => {
    const chopAt = chopTime(sport, week, lastGame)
    const advertised = getNextChopTime(sport, new Date(chopAt.getTime() - 60_000))
    expect(chopAt <= advertised, 'by the advertised time').toBe(true)
    expect(advertised.getTime() - chopAt.getTime()).toBeLessThan(12 * 3_600_000)
    expect(getWaiverBlindWindowStart(sport, chopAt)).not.toBeNull()
    expect(getNextWaiverTime(sport, chopAt).getTime() - chopAt.getTime()).toBeGreaterThan(24 * 3_600_000)
  })

  it('🛑 a soccer midweek round chops after the award run, and its bids are still held together', () => {
    // Thursday's last match: the 48h wait ends on Saturday, hours after the weekly run.
    const guilly = { sport: 'SOCCER', guillotineMode: true, leagueVariant: null }
    const chopAt = new Date('2026-12-05T19:00:00Z')
    const anHourOn = new Date('2026-12-05T20:00:00Z')
    expect(getWaiverBlindWindowStart('SOCCER', anHourOn), '[control] the calendar window is shut').toBeNull()
    expect(blindWaiverCutoff(guilly, null, anHourOn)).toBeNull()
    const held = blindWaiverCutoff(guilly, chopAt, anHourOn)
    expect(held).not.toBeNull()
    expect(held! <= chopAt).toBe(true)
  })

  it("college football's window covers the chop its own schedule produces", () => {
    // The last kickoff of a week that ends on Saturday night, plus the wait a new league is created with.
    const profile = getGuillotineSportConfig('NCAAF')!
    for (const lastKickoff of ['2026-09-13T03:59:00Z', '2026-10-25T02:20:00Z', '2026-12-13T00:45:00Z']) {
      const chopAt = new Date(new Date(lastKickoff).getTime() + profile.correctionWindowHours * 60 * 60 * 1000)
      expect(chopAt.getUTCDay(), lastKickoff).toBe(profile.chopDay)
      expect(getWaiverBlindWindowStart('NCAAF', chopAt), lastKickoff).not.toBeNull()
    }
  })

  it("the NFL's window covers the chop its own schedule produces, and the awards land before Thursday's kickoff", () => {
    // The week's last kickoff is Monday 8:15 PM ET: in daylight time, in standard time (twice), then a 10:15 PM one.
    const HOUR = 60 * 60 * 1000
    const profile = getGuillotineSportConfig('NFL')!
    for (const lastKickoff of ['2026-09-15T00:15:00Z', '2026-11-10T01:15:00Z', '2026-12-01T01:15:00Z', '2026-09-22T02:15:00Z']) {
      const chopAt = new Date(new Date(lastKickoff).getTime() + profile.correctionWindowHours * HOUR)
      const advertisedChop = getNextChopTime('NFL', new Date(lastKickoff))
      expect(chopAt <= advertisedChop, `${lastKickoff}: the chop lands by the advertised time`).toBe(true)
      expect(advertisedChop.getTime() - chopAt.getTime(), lastKickoff).toBeLessThan(12 * HOUR)
      expect(getWaiverBlindWindowStart('NFL', chopAt), lastKickoff).not.toBeNull()
      const award = getNextWaiverTime('NFL', chopAt)
      expect(award.getTime() - chopAt.getTime(), lastKickoff).toBeGreaterThan(18 * HOUR)
      // Thursday's 8:15 PM ET game: 00:15 UTC on Friday at the earliest, in daylight time.
      expect(award.getUTCDay(), lastKickoff).toBe(4)
    }
  })

  it('the Autopilot card promises blind bids for exactly the sports the server holds', () => {
    const card = readFileSync(join(process.cwd(), 'components/guillotine/GuillotineAutopilotCard.tsx'), 'utf8')
    const listed = /^const BLIND_WAIVER_SPORTS = new Set\(\[([^\]]*)\]\)/m.exec(card)![1]!.match(/[A-Z]+/g)
    expect([...listed!].sort()).toEqual([...BLIND_WAIVER_GUILLOTINE_SPORTS].sort())
  })
})

describe('native waiver engine', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.claims = [claim('early', '2026-10-27T20:00:00Z', 5), claim('blind', '2026-10-28T01:00:00Z', 40)]
  })
  afterEach(() => vi.useRealTimers())

  it('inside the window, claims made since it opened wait for the run', async () => {
    vi.useFakeTimers({ now: INSIDE, toFake: ['Date'] })
    expect(settledIds(await processWaiverClaimsForLeague('L'))).toEqual(['early'])
  })

  it('a window that holds every claim settles nothing and opens no run', async () => {
    vi.useFakeTimers({ now: INSIDE, toFake: ['Date'] })
    h.claims = [claim('blind', '2026-10-28T01:00:00Z', 40)]
    expect(await processWaiverClaimsForLeague('L', { runType: 'fcfs_immediate' })).toEqual([])
    expect(h.runCreate).not.toHaveBeenCalled()
  })

  it('outside the window everything settles, and a commissioner\'s manual run is never held', async () => {
    vi.useFakeTimers({ now: OUTSIDE, toFake: ['Date'] })
    expect(settledIds(await processWaiverClaimsForLeague('L'))).toEqual(['blind', 'early'])
    vi.setSystemTime(INSIDE)
    expect(settledIds(await processWaiverClaimsForLeague('L', { runType: 'manual' }))).toEqual(['blind', 'early'])
  })
})

describe('waiver cron discovery', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.groupBy.mockResolvedValue([{ leagueId: 'L', _count: { _all: 2 } }])
    h.settings = { normalizedWaiverType: 'faab', waiverType: 'faab', waiverEngineConfig: {} }
  })

  it('a Guilly league whose every claim is held is not due (the run would spend the day)', async () => {
    h.claimCount.mockResolvedValue(0)
    expect(await discoverDueWaiverLeagues({ now: INSIDE })).toEqual([])
    expect(h.claimCount).toHaveBeenCalledWith({ where: { leagueId: 'L', status: 'pending', createdAt: { lt: new Date('2026-10-28T00:00:00Z') } } })
  })

  it('it is due once a claim is old enough, or the window has closed', async () => {
    h.claimCount.mockResolvedValue(1)
    expect((await discoverDueWaiverLeagues({ now: INSIDE })).map((d) => d.leagueId)).toEqual(['L'])
    expect((await discoverDueWaiverLeagues({ now: OUTSIDE })).map((d) => d.leagueId)).toEqual(['L'])
  })

  it('an FCFS Guilly league is still picked up, so claims held at claim time settle; plain FCFS is not', async () => {
    h.settings = { normalizedWaiverType: 'fcfs', waiverType: 'fcfs', waiverEngineConfig: {} }
    expect((await discoverDueWaiverLeagues({ now: OUTSIDE })).map((d) => d.leagueId)).toEqual(['L'])
    h.league = { ...h.league, guillotineMode: false, leagueVariant: 'redraft' }
    expect(await discoverDueWaiverLeagues({ now: OUTSIDE })).toEqual([])
    h.league = { ...h.league, guillotineMode: true, leagueVariant: 'guillotine' }
  })
})
