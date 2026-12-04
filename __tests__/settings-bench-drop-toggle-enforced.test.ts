/**
 * 2026-11-29, area 5: the Settings hub's "Prevent Bench Players From Being Dropped After Game Starts" wrote
 * `League.preventBenchDrops`, which nothing enforces. The rule that IS enforced is the waiver engine's
 * `can_drop_bench_after_lock` (lib/waiver-wire/transaction-eligibility.ts), which refuses bench drops after lock
 * unless it is true. So the hub said "No" while drops were refused, and flipping it changed nothing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  prisma: { league: { findUnique: vi.fn(), update: vi.fn() }, leagueWaiverSettings: { findUnique: vi.fn() } },
  upsertWaiver: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: m.prisma }))
vi.mock('@/lib/waiver-wire/settings-service', () => ({ upsertLeagueWaiverSettings: m.upsertWaiver }))

import { syncCommissionerDerivedLeagueState } from '@/lib/league/commissioner-settings-derived-sync'

const columns = (preventBenchDrops: boolean) => ({
  settings: {}, platform: 'manual', playoffStartWeek: 14, playoffTeams: 4, playoffWeeksPerRound: 1, playoffSeedingRule: 'default',
  playoffLowerBracket: 'consolation', waiverType: 'faab', waiverBudget: 100, waiverMinBid: 0, waiverClearAfterGames: true,
  waiverHours: 24, customDailyWaivers: false, waiverProcessTime: '02:00', waiverSchedule: null, preventBenchDrops,
})
const engineWritten = () => (m.upsertWaiver.mock.calls.at(-1)?.[1] as { waiverEngineConfig?: Record<string, unknown> } | undefined)?.waiverEngineConfig

beforeEach(() => {
  vi.clearAllMocks()
  m.prisma.leagueWaiverSettings.findUnique.mockResolvedValue({ waiverType: 'faab', faabBudget: 100, waiverEngineConfig: { faab_min_bid: 1 } })
})

describe('the hub bench-drop toggle sets the rule the waiver engine enforces', () => {
  it('"Prevent" off allows bench drops after lock; on refuses them — keeping the rest of the engine config', async () => {
    m.prisma.league.findUnique.mockResolvedValue(columns(false))
    await syncCommissionerDerivedLeagueState('L', ['preventBenchDrops'])
    expect(engineWritten()).toEqual({ faab_min_bid: 1, can_drop_bench_after_lock: true })

    m.prisma.league.findUnique.mockResolvedValue(columns(true))
    await syncCommissionerDerivedLeagueState('L', ['preventBenchDrops'])
    expect(engineWritten()).toEqual({ faab_min_bid: 1, can_drop_bench_after_lock: false })
  })

  it('a save that did not touch the toggle leaves the engine rule alone', async () => {
    m.prisma.league.findUnique.mockResolvedValue(columns(false))
    await syncCommissionerDerivedLeagueState('L', ['waiverType'])
    expect(engineWritten()?.can_drop_bench_after_lock).toBeUndefined()
  })
})
