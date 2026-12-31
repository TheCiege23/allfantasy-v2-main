// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { actionKey, CROWN_RELEASE_RETIRED, royalStandings, scheduleRequest } from '@/lib/specialty-automation/seasonActions'
import { runBigBrotherAutomationTick } from '@/lib/big-brother/automation/tick'

const bb = vi.hoisted(() => ({
  cycle: vi.fn(), run: vi.fn(), setup: vi.fn(), configs: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: { bigBrotherLeagueConfig: { findMany: bb.configs } } }))
vi.mock('@/lib/big-brother/BigBrotherAutomationService', () => ({ runAutomation: bb.run }))
vi.mock('@/lib/big-brother/bigBrotherSetupRulesApply', () => ({ applyBigBrotherSetupRules: bb.setup }))
vi.mock('@/lib/big-brother/BigBrotherPhaseStateMachine', () => ({ getCurrentCycleForLeague: bb.cycle }))
// A house run by hand: it has no season plan, so only the times its commissioner set come due.
vi.mock('@/lib/big-brother/startBigBrotherSeason', () => ({ ensureBigBrotherSeasonStarted: vi.fn(async () => ({ state: 'run_by_hand', plan: null })) }))
vi.mock('@/lib/big-brother/roundTiming', () => ({ loadBigBrotherSeasonPlan: vi.fn(async () => null), loadBigBrotherRoundTimingFor: vi.fn(async () => null) }))

describe('season action evidence', () => {
  it('requires a zoned date, a positive weight, and an explicit expiration decision', () => {
    const data = { scheduledFor: '2026-12-10T10:00:00Z', action: { kind: 'devy_sync', season: 2026 } }
    expect(scheduleRequest.safeParse(data).success).toBe(false)
    const ok = { ...data, action: { ...data.action, expireRights: false } }
    expect(scheduleRequest.safeParse(ok).success).toBe(true)
    expect(scheduleRequest.safeParse({ ...ok, scheduledFor: '2026-12-10T10:00' }).success).toBe(false)
    expect(scheduleRequest.safeParse({ ...data, action: { kind: 'royal_standings', season: 2026, rule: 'weighted_finish',
      legs: [{ leagueId: 'L', weight: 0 }, { leagueId: 'B', weight: 1 }] } }).success).toBe(false)
  })

  it('rescheduling one cap phase cannot make a second key', () => {
    const phase = { kind: 'cap_advance', season: 2026 } as const
    expect(actionKey('L', phase, new Date(0))).toBe(actionKey('L', phase, new Date(90000000)))
  })

  it('still reads a crown release stored before it was retired, so it can be refused with a reason', () => {
    // The crown releases a dethroned King's players itself now (lib/king-of-the-hill/service.ts). The stored
    // shape must keep parsing: a parse error would hide the refusal the commissioner is meant to read.
    const stored = { scheduledFor: '2026-12-10T10:00:00Z',
      action: { kind: 'crown_release', season: 2026, week: 2, rule: 'top_three_to_waivers' } }
    expect(scheduleRequest.safeParse(stored).success).toBe(true)
    expect(CROWN_RELEASE_RETIRED).toMatch(/on its own/)
  })

  it('holds different fields, missing managers and ties without choosing by query order', () => {
    const a = { sport: 'NFL', weight: 1, finishes: [{ userId: 'a', finalRank: 1 }, { userId: 'b', finalRank: 2 }] }
    const b = { ...a, sport: 'NBA', finishes: [{ userId: 'b', finalRank: 1 }, { userId: 'a', finalRank: 2 }] }
    expect(() => royalStandings([a,b])).toThrow(/Tied/)
    expect(() => royalStandings([a,a])).toThrow(/Distinct/)
    expect(() => royalStandings([a,{ ...b, finishes: [{ userId: null, finalRank: 1 }, b.finishes[1]!] }])).toThrow(/manager/)
  })
})

describe('Big Brother deadline sweeps', () => {
  it('honors the voting override and advances only one due phase, even on catch-up', async () => {
    const now = new Date('2026-12-10T10:00:00Z')
    bb.configs.mockResolvedValue([{ leagueId: 'L', weekProgressionPaused: false }])
    bb.cycle.mockResolvedValue({ phase: 'VOTING_OPEN', weekStartAt: new Date(0), voteDeadlineAt: now })
    bb.run.mockResolvedValue({ ok: true, actionTaken: 'closed' })
    expect(await runBigBrotherAutomationTick({ now: new Date(now.getTime() - 1) })).toMatchObject({ skipped: 1 })
    bb.setup.mockClear()
    expect(await runBigBrotherAutomationTick({ now, dryRun: true })).toMatchObject({ processed: 1 })
    expect(bb.setup).not.toHaveBeenCalled()
    expect(bb.run).not.toHaveBeenCalled()
    expect(await runBigBrotherAutomationTick({ now })).toMatchObject({ processed: 1, ok: true })
    expect(bb.run).toHaveBeenCalledWith({ leagueId: 'L', now, action: 'close_eviction', game: { state: 'run_by_hand', plan: null } })
    bb.cycle.mockResolvedValue({ phase: 'VOTING_LOCKED', weekStartAt: new Date(0) })
    await runBigBrotherAutomationTick({ now })
    expect(bb.run).toHaveBeenLastCalledWith({ leagueId: 'L', now, action: 'tick', game: { state: 'run_by_hand', plan: null } })
    expect(bb.run).toHaveBeenCalledTimes(2)
  })
})
