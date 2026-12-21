/**
 * The scheduled score sync, at the route: a season whose sport week cannot be read is handed to the stuck-chop
 * watch (lib/guillotine/stuckChopEscalation.ts `trackUnresolvedChopWeek`), which alerts the commissioner.
 *
 * Before that wiring a Guilly league skipped at this point never reached its chop driver, so it got no chop and
 * no alert, indefinitely. The watch itself is tested at the function level; this pins that the cron loop CALLS it,
 * with the season and the reason, and reports what it answered.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockNextRequest } from './helpers/createMockNextRequest'

const resolveWeek = vi.fn()
const trackUnresolvedChopWeek = vi.fn()
const runNativeGuillotineWeek = vi.fn()

vi.mock('server-only', () => ({}))
vi.mock('@/app/api/cron/_auth', () => ({ requireCronAuth: () => true }))
vi.mock('@/lib/adminAuth', () => ({ requireAdminOrBearer: vi.fn() }))
vi.mock('@/lib/production-health/syncJobRunTelemetry', () => ({
  withSyncJobRun: async (_opts: unknown, run: () => Promise<unknown>) => run(),
}))
vi.mock('@/lib/season-week', () => ({ resolveSeasonWeekForRedraftSeason: resolveWeek }))
vi.mock('@/lib/guillotine/stuckChopEscalation', () => ({ trackUnresolvedChopWeek, trackStuckChop: vi.fn(), trackThrownChop: vi.fn() }))
vi.mock('@/lib/guillotine/nativeGuillotineWeek', () => ({ runNativeGuillotineWeek }))

const SEASON = {
  id: 'season-guilly',
  leagueId: 'league-guilly',
  sport: 'NBA',
  status: 'active',
  league: { bbContestId: null, bestBallMode: false, settings: {}, leagueType: 'guillotine', leagueVariant: 'guillotine', survivorMode: false },
}

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findMany: vi.fn(async () => []) },
    redraftSeason: {
      findFirst: vi.fn(async () => null),
      // The Pirate evidence pass asks for Pirate leagues only; the reconciliation asks for everything it scores.
      findMany: vi.fn(async (args: unknown) => (JSON.stringify(args).includes('guillotine') ? [SEASON] : [])),
    },
    zombieLeague: { findMany: vi.fn(async () => []) },
    c2CLeague: { findMany: vi.fn(async () => []) },
    redraftMatchup: { findMany: vi.fn(async () => []) },
  },
}))

// The other formats' sweeps run in the same tick; none of them is what this file is about.
vi.mock('@/lib/zombie/activateDraftedZombieLeagues', () => ({ activateDraftedZombieLeagues: vi.fn(async () => ({ checked: 0, activated: 0, failures: [] })) }))
vi.mock('@/lib/zombie/zombieAutomation', () => ({ runZombieHousekeeping: vi.fn(async () => ({ leaguesChecked: 0, errors: [] })) }))
vi.mock('@/lib/zombie/matchupCompletion', () => ({ getZombieWeekReadiness: vi.fn() }))
vi.mock('@/lib/zombie/weeklyResolutionEngine', () => ({ runWeeklyResolution: vi.fn() }))
vi.mock('@/lib/zombie/ZombieLeagueConfig', () => ({ getZombieLeagueConfig: vi.fn() }))
vi.mock('@/lib/c2c/scoringEngine', () => ({ updateC2CMatchupScores: vi.fn() }))
vi.mock('@/lib/c2c/campusSeason/runCampusSeason', () => ({ runCampusSeasonTicks: vi.fn(async () => ({ considered: 0, failed: 0, outcomes: {} })) }))
vi.mock('@/lib/survivor/gameStateMachine', () => ({ syncWeeklyScores: vi.fn() }))
vi.mock('@/lib/survivor/survivorPlannedSeasonRunner', () => ({ runPlannedSurvivorSeasonBatch: vi.fn(async () => ({ considered: 0, failed: 0, outcomes: {} })) }))
vi.mock('@/lib/survivor/SurvivorSitOutEngine', () => ({ runNbaTribeSitOutDeadlineBatch: vi.fn(async () => ({ considered: 0, failed: 0, outcomes: {} })) }))
vi.mock('@/lib/survivor/notificationEngine', () => ({ processDueSurvivorNotifications: vi.fn(async () => ({ leagues: 0, sent: 0, failed: 0 })) }))
vi.mock('@/lib/survivor/survivorAutomationReporting', () => ({ reportSurvivorAutomationError: vi.fn() }))
vi.mock('@/lib/pirate/lineupEvidence', () => ({ capturePirateLineupEvidence: vi.fn() }))
vi.mock('@/lib/pirate/autopilot', () => ({ runPirateAutopilot: vi.fn() }))
vi.mock('@/lib/pirate/service', () => ({
  seedPirateClaims: vi.fn(),
  queuePirateProtectionReminders: vi.fn(),
  maintainPirateClaims: vi.fn(async () => ({ considered: 0, transferred: 0, failed: 0 })),
}))
vi.mock('@/lib/redraft/playerWeeklyScoreService', () => ({ syncPlayerWeeklyScoresForRedraftSeason: vi.fn() }))
vi.mock('@/lib/redraft/scoringEngine', () => ({ recalculateMatchupsForSeasonWeek: vi.fn() }))
vi.mock('@/lib/redraft/standingsEngine', () => ({ updateStandings: vi.fn() }))

async function runScheduledSync() {
  const { GET } = await import('../app/api/redraft/score-sync/route')
  const res = await GET(createMockNextRequest('http://localhost/api/redraft/score-sync', { method: 'GET' }) as never)
  return { status: res.status, text: JSON.stringify(await res.json()) }
}

describe('scheduled score sync: a season whose week cannot be read', () => {
  // The route's first import is large; load it outside any test's clock.
  beforeAll(async () => {
    await import('../app/api/redraft/score-sync/route')
  }, 300_000)

  beforeEach(() => {
    resolveWeek.mockReset()
    trackUnresolvedChopWeek.mockReset()
    runNativeGuillotineWeek.mockReset()
  })

  it('🛑 is handed to the stuck-chop watch with the reason, and the run reports the alert', async () => {
    resolveWeek.mockResolvedValue({ ok: false, reason: 'no_schedule' })
    trackUnresolvedChopWeek.mockResolvedValue('alerted')

    const out = await runScheduledSync()

    expect(out.status).toBe(200)
    expect(trackUnresolvedChopWeek).toHaveBeenCalledTimes(1)
    expect(trackUnresolvedChopWeek).toHaveBeenCalledWith('season-guilly', 'no_schedule')
    expect(out.text).toContain('week_unresolved_alerted')
    // The week was never known, so the chop driver must not run on a guess.
    expect(runNativeGuillotineWeek).not.toHaveBeenCalled()
  })

  it('a season the watch says is not stuck adds nothing to the report', async () => {
    resolveWeek.mockResolvedValue({ ok: false, reason: 'no_schedule' })
    trackUnresolvedChopWeek.mockResolvedValue('not_stuck')

    const out = await runScheduledSync()

    expect(trackUnresolvedChopWeek).toHaveBeenCalledTimes(1)
    expect(out.text).not.toContain('week_unresolved')
  })

  it('[control] preseason is a real answer: no clock starts and nobody is alerted', async () => {
    resolveWeek.mockResolvedValue({ ok: true, phase: 'preseason', week: 0 })

    const out = await runScheduledSync()

    expect(out.status).toBe(200)
    expect(trackUnresolvedChopWeek).not.toHaveBeenCalled()
    expect(out.text).toContain('"skippedUnresolvedWeek":1')
  })
})
