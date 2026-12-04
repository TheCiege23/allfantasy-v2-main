import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The scheduled score-sync is what chops native guillotine leagues. It must hand each season its
 * calendar week, and one league's failure must not end the sweep or read as a healthy run.
 */

const m = vi.hoisted(() => ({
  guillotine: vi.fn(),
  tournament: vi.fn(),
  seasons: vi.fn(),
  housekeeping: vi.fn(),
  playoff: vi.fn(),
  standings: vi.fn(),
  pirateCapture: vi.fn(),
  chopZone: vi.fn(),
  survivalAlert: vi.fn(),
  chopLine: vi.fn(),
  dailyReminder: vi.fn(),
  pickemReminder: vi.fn(),
  correction: vi.fn(),
}))

vi.mock('@/lib/zombie/activateDraftedZombieLeagues', () => ({ activateDraftedZombieLeagues: vi.fn(async () => ({ checked: 0, activated: 0, failures: [] })) }))
vi.mock('@/app/api/cron/_auth', () => ({ requireCronAuth: () => true }))
vi.mock('@/lib/adminAuth', () => ({ requireAdminOrBearer: vi.fn() }))
vi.mock('@/lib/production-health/syncJobRunTelemetry', () => ({
  withSyncJobRun: async (_meta: unknown, fn: () => Promise<unknown>, summarize: (r: unknown) => unknown) => {
    const r = await fn()
    return { result: r, summary: summarize(r) }
  },
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findMany: vi.fn(async () => []) },
    zombieLeague: { findMany: vi.fn(async () => []) },
    c2CLeague: { findMany: vi.fn(async () => []) },
    redraftSeason: { findMany: m.seasons, findFirst: vi.fn(async () => null) },
    redraftMatchup: { findMany: vi.fn(async () => []) },
  },
}))
vi.mock('@/lib/c2c/scoringEngine', () => ({ updateC2CMatchupScores: vi.fn() }))
vi.mock('@/lib/survivor/gameStateMachine', () => ({ syncWeeklyScores: vi.fn() }))
vi.mock('@/lib/survivor/SurvivorSitOutEngine', () => ({
  runNbaTribeSitOutDeadlineBatch: vi.fn(async () => ({ considered: 0, failed: 0, outcomes: {} })),
}))
vi.mock('@/lib/survivor/notificationEngine', () => ({
  processDueSurvivorNotifications: vi.fn(async () => ({ leagues: 0, sent: 0, failed: 0 })),
}))
vi.mock('@/lib/zombie/matchupCompletion', () => ({ getZombieWeekReadiness: vi.fn() }))
vi.mock('@/lib/zombie/weeklyResolutionEngine', () => ({ runWeeklyResolution: vi.fn() }))
vi.mock('@/lib/zombie/ZombieLeagueConfig', () => ({ getZombieLeagueConfig: vi.fn() }))
vi.mock('@/lib/redraft/playerWeeklyScoreService', () => ({
  syncPlayerWeeklyScoresForRedraftSeason: vi.fn(async ({ seasonId, week }: { seasonId: string; week: number }) => ({ seasonId, week })),
}))
vi.mock('@/lib/redraft/scoringEngine', () => ({ recalculateMatchupsForSeasonWeek: vi.fn(async () => ({ updated: 0 })) }))
vi.mock('@/lib/redraft/standingsEngine', () => ({ updateStandings: m.standings }))
vi.mock('@/lib/season-week', () => ({
  resolveSeasonWeekForRedraftSeason: vi.fn(async () => ({ ok: true, phase: 'regular', fantasyWeek: 4, sportWeekComplete: true })),
}))
vi.mock('@/lib/redraft/weekFinalizer', () => ({
  finalizeCompletedWeeksForSeason: vi.fn(async () => ({ results: [], finalized: 0, refusals: {} })),
}))
vi.mock('@/lib/redraft/scoreSyncBatch', () => ({ rotatingBatch: <T,>(xs: T[]) => xs, SCORE_SYNC_BATCH: 50 }))
vi.mock('@/lib/bestball/nativeTournament', () => ({ runNativeTournamentWeek: m.tournament }))
vi.mock('@/lib/pirate/service', () => ({
  seedPirateClaims: vi.fn(async () => 0),
  queuePirateProtectionReminders: vi.fn(async () => undefined),
  maintainPirateClaims: vi.fn(async () => ({ considered: 0, transferred: 0, failed: 0 })),
}))
vi.mock('@/lib/pirate/lineupEvidence', () => ({ capturePirateLineupEvidence: m.pirateCapture }))
vi.mock('@/lib/guillotine/nativeGuillotineWeek', () => ({ runNativeGuillotineWeek: m.guillotine }))
vi.mock('@/lib/guillotine/chopAlerts', () => ({ sendChopZoneWarningsForSeason: m.chopZone }))
vi.mock('@/lib/guillotine/survivalAlerts', () => ({ sendSurvivalOddsAlertsForSeason: m.survivalAlert }))
vi.mock('@/lib/guillotine/chopLineAlerts', () => ({ sendChopLineAlertsForSeason: m.chopLine }))
vi.mock('@/lib/guillotine/dailyStartReminder', () => ({ sendDailyStartRemindersForSeason: m.dailyReminder }))
vi.mock('@/lib/guillotine/pickemReminder', () => ({ sendPickemRemindersForSeason: m.pickemReminder }))
vi.mock('@/lib/guillotine/statCorrectionHandler', () => ({ checkGuillotineStatCorrectionsForSeason: m.correction }))
vi.mock('@/lib/zombie/zombieAutomation', () => ({ runZombieHousekeeping: m.housekeeping }))
vi.mock('@/lib/playoff-runtime/playoffRoundScoring', () => ({ scoreActivePlayoffRound: m.playoff }))

import { GET } from '@/app/api/redraft/score-sync/route'

beforeEach(() => {
  vi.clearAllMocks()
  m.seasons.mockResolvedValue([
    { id: 's-broken', leagueId: 'L1', sport: 'NFL' },
    { id: 's-guillotine', leagueId: 'L2', sport: 'NFL' },
    { id: 's-plain', leagueId: 'L3', sport: 'NFL' },
  ])
  m.guillotine.mockImplementation(async ({ seasonId }: { seasonId: string }) => {
    if (seasonId === 's-broken') throw new Error('db blip')
    if (seasonId === 's-guillotine') return { seasonId, outcome: 'chopped', week: 3 }
    return { seasonId, outcome: 'not_guillotine' }
  })
  m.housekeeping.mockResolvedValue({ leaguesChecked: 0, announcementsPosted: 0, errors: [] })
  m.pirateCapture.mockResolvedValue(0)
  m.correction.mockResolvedValue({ outcome: 'no_baseline' })
})

describe('score-sync — native guillotine', () => {
  it('runs the chop pass for every season with its calendar week, and survives one failing', async () => {
    const res = await GET(new Request('http://localhost/api/redraft/score-sync'))
    const body = (await res.json()) as { result: { redraft: Record<string, unknown> }; summary: { status: string } }

    expect(m.guillotine.mock.calls.map((c) => c[0])).toEqual([
      // The week's games being final is what lets a season's last week be chopped.
      { seasonId: 's-broken', currentFantasyWeek: 4, currentWeekComplete: true },
      { seasonId: 's-guillotine', currentFantasyWeek: 4, currentWeekComplete: true },
      { seasonId: 's-plain', currentFantasyWeek: 4, currentWeekComplete: true },
    ])
    expect(body.result.redraft).toMatchObject({
      guillotineChops: 1,
      guillotineFailed: 1,
      guillotineOutcomes: { chopped: 1 },
    })
    // A failed chop pass is a degraded run, never a clean one.
    expect(body.summary.status).toBe('partial')
    expect(m.chopZone).not.toHaveBeenCalled()
  })

  it('checks the chop-zone warning only for a league playing the week it will chop next', async () => {
    m.guillotine.mockImplementation(async ({ seasonId }: { seasonId: string }) => {
      if (seasonId === 's-broken') return { seasonId, outcome: 'waiting', week: 4, reason: 'week_in_progress' }
      if (seasonId === 's-guillotine') return { seasonId, outcome: 'waiting', week: 3, reason: 'stat_correction_window' }
      // Before the first chop the next chop week is ahead of the calendar: no warning yet.
      return { seasonId, outcome: 'waiting', week: 10, reason: 'week_in_progress' }
    })
    m.chopZone.mockResolvedValue({ outcome: 'sent', warned: 2 })
    const res = await GET(new Request('http://localhost/api/redraft/score-sync'))
    const body = (await res.json()) as { result: { redraft: Record<string, unknown> } }
    expect(m.chopZone.mock.calls.map((c) => c[0])).toEqual([{ seasonId: 's-broken', week: 4 }])
    expect(body.result.redraft).toMatchObject({ guillotineOutcomes: { waiting: 3, chop_zone_warning: 1 } })
  })

  it('checks the live danger alert for the same league and week, and counts one that went out', async () => {
    m.guillotine.mockImplementation(async ({ seasonId }: { seasonId: string }) => {
      if (seasonId === 's-broken') return { seasonId, outcome: 'waiting', week: 4, reason: 'week_in_progress' }
      if (seasonId === 's-guillotine') return { seasonId, outcome: 'waiting', week: 3, reason: 'stat_correction_window' }
      return { seasonId, outcome: 'waiting', week: 10, reason: 'week_in_progress' }
    })
    m.chopZone.mockResolvedValue({ outcome: 'too_early' })
    m.survivalAlert.mockResolvedValue({ outcome: 'sent', sent: 1 })
    const res = await GET(new Request('http://localhost/api/redraft/score-sync'))
    const body = (await res.json()) as { result: { redraft: Record<string, unknown> } }
    expect(m.survivalAlert.mock.calls.map((c) => c[0])).toEqual([{ seasonId: 's-broken', week: 4 }])
    expect(body.result.redraft).toMatchObject({ guillotineOutcomes: { waiting: 3, survival_alert: 1 } })
  })

  it('a danger alert that throws is counted, and the warning beside it still runs', async () => {
    m.guillotine.mockResolvedValue({ outcome: 'waiting', week: 4, reason: 'week_in_progress' })
    m.chopZone.mockResolvedValue({ outcome: 'sent', warned: 1 })
    m.survivalAlert.mockRejectedValue(new Error('db blip'))
    const res = await GET(new Request('http://localhost/api/redraft/score-sync'))
    const body = (await res.json()) as { result: { redraft: Record<string, unknown> } }
    expect(body.result.redraft).toMatchObject({ guillotineFailed: 0, guillotineOutcomes: { waiting: 3, chop_zone_warning: 3, survival_alert_failed: 3 } })
  })

  it('a warning that throws is counted and costs nothing else', async () => {
    m.guillotine.mockResolvedValue({ outcome: 'waiting', week: 4, reason: 'week_in_progress' })
    m.chopZone.mockRejectedValue(new Error('db blip'))
    const res = await GET(new Request('http://localhost/api/redraft/score-sync'))
    const body = (await res.json()) as { result: { redraft: Record<string, unknown> } }
    expect(m.chopZone).toHaveBeenCalledTimes(3)
    expect(body.result.redraft).toMatchObject({ guillotineFailed: 0, guillotineOutcomes: { waiting: 3, chop_zone_warning_failed: 3 } })
  })
})

describe('score-sync — live chop-line alerts and the daily start reminder', () => {
  it('checks the chop-line alert for the league playing its chop week, beside the warning, and counts one sent', async () => {
    m.guillotine.mockImplementation(async ({ seasonId }: { seasonId: string }) => {
      if (seasonId === 's-broken') return { seasonId, outcome: 'waiting', week: 4, reason: 'week_in_progress' }
      if (seasonId === 's-guillotine') return { seasonId, outcome: 'waiting', week: 3, reason: 'stat_correction_window' }
      return { seasonId, outcome: 'not_guillotine' }
    })
    m.chopZone.mockResolvedValue({ outcome: 'too_early' })
    m.survivalAlert.mockResolvedValue({ outcome: 'no_change' })
    m.chopLine.mockResolvedValue({ outcome: 'sent', sent: 2 })
    const res = await GET(new Request('http://localhost/api/redraft/score-sync'))
    const body = (await res.json()) as { result: { redraft: Record<string, unknown> } }
    expect(m.chopLine.mock.calls.map((c) => c[0])).toEqual([{ seasonId: 's-broken', week: 4 }])
    expect(body.result.redraft).toMatchObject({ guillotineOutcomes: { chop_line_alert: 1 } })
  })

  it('runs the daily start reminder only for a live Guilly season in a daily sport, with the calendar week', async () => {
    m.seasons.mockResolvedValue([
      { id: 's-nba-guilly', leagueId: 'L1', sport: 'NBA' },
      { id: 's-nfl-guilly', leagueId: 'L2', sport: 'NFL' },
      { id: 's-nba-plain', leagueId: 'L3', sport: 'NBA' },
      { id: 's-nba-done', leagueId: 'L4', sport: 'NBA' },
    ])
    m.guillotine.mockImplementation(async ({ seasonId }: { seasonId: string }) => {
      if (seasonId === 's-nba-plain') return { seasonId, outcome: 'not_guillotine' }
      if (seasonId === 's-nba-done') return { seasonId, outcome: 'season_complete' }
      return { seasonId, outcome: 'chopped', week: 3 }
    })
    m.dailyReminder.mockResolvedValue({ outcome: 'sent', sent: 1 })
    const res = await GET(new Request('http://localhost/api/redraft/score-sync'))
    const body = (await res.json()) as { result: { redraft: Record<string, unknown> } }
    expect(m.dailyReminder.mock.calls.map((c) => c[0])).toEqual([{ seasonId: 's-nba-guilly', week: 4 }])
    expect(body.result.redraft).toMatchObject({ guillotineOutcomes: { daily_start_reminder: 1 } })
  })

  it('a reminder that throws is counted, and costs the chop nothing', async () => {
    m.seasons.mockResolvedValue([{ id: 's-nba-guilly', leagueId: 'L1', sport: 'NBA' }])
    m.guillotine.mockResolvedValue({ outcome: 'chopped', week: 3 })
    m.dailyReminder.mockRejectedValue(new Error('db blip'))
    const res = await GET(new Request('http://localhost/api/redraft/score-sync'))
    const body = (await res.json()) as { result: { redraft: Record<string, unknown> } }
    expect(body.result.redraft).toMatchObject({ guillotineChops: 1, guillotineFailed: 0, guillotineOutcomes: { daily_start_reminder_failed: 1 } })
  })
})

describe('score-sync — the pick’em reminder (lib/guillotine/pickemReminder.ts)', () => {
  it('runs for every live Guilly season, in any sport, and never for a plain or finished league', async () => {
    m.seasons.mockResolvedValue([
      { id: 's-nfl-guilly', leagueId: 'L1', sport: 'NFL' },
      { id: 's-nba-guilly', leagueId: 'L2', sport: 'NBA' },
      { id: 's-plain', leagueId: 'L3', sport: 'NFL' },
      { id: 's-done', leagueId: 'L4', sport: 'NFL' },
    ])
    m.guillotine.mockImplementation(async ({ seasonId }: { seasonId: string }) => {
      if (seasonId === 's-plain') return { seasonId, outcome: 'not_guillotine' }
      if (seasonId === 's-done') return { seasonId, outcome: 'season_complete' }
      return { seasonId, outcome: 'waiting', week: 3, reason: 'stat_correction_window' }
    })
    m.dailyReminder.mockResolvedValue({ outcome: 'not_daily' })
    m.pickemReminder.mockImplementation(async ({ seasonId }: { seasonId: string }) => ({ outcome: seasonId === 's-nfl-guilly' ? 'sent' : 'too_early' }))
    const res = await GET(new Request('http://localhost/api/redraft/score-sync'))
    const body = (await res.json()) as { result: { redraft: Record<string, unknown> } }
    expect(m.pickemReminder.mock.calls.map((c) => c[0])).toEqual([{ seasonId: 's-nfl-guilly' }, { seasonId: 's-nba-guilly' }])
    expect(body.result.redraft).toMatchObject({ guillotineOutcomes: { pickem_reminder: 1 } })
  })

  it('a reminder that throws is counted, and costs the chop nothing', async () => {
    m.seasons.mockResolvedValue([{ id: 's-guilly', leagueId: 'L1', sport: 'NFL' }])
    m.guillotine.mockResolvedValue({ outcome: 'chopped', week: 3 })
    m.pickemReminder.mockRejectedValue(new Error('db blip'))
    const res = await GET(new Request('http://localhost/api/redraft/score-sync'))
    const body = (await res.json()) as { result: { redraft: Record<string, unknown> } }
    expect(body.result.redraft).toMatchObject({ guillotineChops: 1, guillotineFailed: 0, guillotineOutcomes: { pickem_reminder_failed: 1 } })
  })
})

describe('score-sync — Guilly stat corrections after a chop', () => {
  it('re-checks a guillotine season’s chopped weeks with the stat sync, never a non-guillotine one', async () => {
    m.correction.mockImplementation(async (seasonId: string) => ({ outcome: seasonId === 's-guillotine' ? 'applied' : 'throttled' }))
    const res = await GET(new Request('http://localhost/api/redraft/score-sync'))
    const body = (await res.json()) as { result: { redraft: Record<string, unknown> } }
    // s-broken threw in the chop pass and s-plain is not guillotine: only s-guillotine is checked.
    expect(m.correction.mock.calls.map((c) => c[0])).toEqual(['s-guillotine'])
    const deps = m.correction.mock.calls[0][1] as { syncWeekStats: (a: { seasonId: string; week: number }) => Promise<void> }
    expect(typeof deps.syncWeekStats).toBe('function')
    expect(body.result.redraft).toMatchObject({ statCorrectionOutcomes: { guilly_applied: 1 } })
  })

  it('a correction pass that throws is counted and never stops the chop accounting', async () => {
    m.correction.mockRejectedValue(new Error('db blip'))
    const res = await GET(new Request('http://localhost/api/redraft/score-sync'))
    const body = (await res.json()) as { result: { redraft: Record<string, unknown> } }
    expect(body.result.redraft).toMatchObject({ guillotineChops: 1, guillotineFailed: 1 })
    expect(Number(body.result.redraft.statCorrectionFailed)).toBeGreaterThanOrEqual(1)
  })
})

describe('score-sync — zombie housekeeping', () => {
  /*
   * Its own route (`/api/zombie/automation`) is on no schedule and the cron list is full, so the
   * five-minute score-sync runs it: bashing-decision expiry, the announcement queue, scheduled weekly
   * updates, animation delivery.
   */
  beforeEach(() => {
    m.seasons.mockResolvedValue([])
  })

  it('runs once on every scheduled tick', async () => {
    const res = await GET(new Request('http://localhost/api/redraft/score-sync'))
    const body = (await res.json()) as { result: Record<string, unknown>; summary: { status: string } }
    expect(m.housekeeping).toHaveBeenCalledTimes(1)
    expect(body.result).toMatchObject({ zombieHousekeepingErrors: [] })
    expect(body.summary.status).toBe('success')
  })

  it('a housekeeping failure makes the run partial, and says what failed', async () => {
    m.housekeeping.mockResolvedValue({ leaguesChecked: 1, announcementsPosted: 0, errors: ['z1 weekly-update: db blip'] })
    const res = await GET(new Request('http://localhost/api/redraft/score-sync'))
    const body = (await res.json()) as { summary: { status: string; metadata: Record<string, unknown> } }
    expect(body.summary.status).toBe('partial')
    expect(body.summary.metadata).toMatchObject({ zombieHousekeepingErrors: ['z1 weekly-update: db blip'] })
  })

  it('a housekeeping crash costs the housekeeping, never the sweep', async () => {
    m.housekeeping.mockRejectedValue(new Error('boom'))
    const res = await GET(new Request('http://localhost/api/redraft/score-sync'))
    const body = (await res.json()) as { summary: { status: string } }
    expect(res.status).toBe(200)
    expect(body.summary.status).toBe('partial')
  })
})

describe('score-sync — a season in its playoffs', () => {
  /*
   * Generating the bracket sets status 'playoffs', and the sweep used to scope to the running
   * statuses only — so from the first playoff week nothing synced a stat or scored a matchup.
   */
  beforeEach(() => {
    m.seasons.mockResolvedValue([
      { id: 's-playoffs', leagueId: 'L1', sport: 'NFL', status: 'playoffs' },
      { id: 's-regular', leagueId: 'L2', sport: 'NFL', status: 'active' },
    ])
    m.guillotine.mockResolvedValue({ outcome: 'not_guillotine' })
    m.playoff.mockResolvedValue({ seasonId: 's-playoffs', outcome: 'scored', matchupsScored: 2, matchupsLive: 0, weekRefusals: {} })
  })

  it('includes playoff seasons in the sweep', async () => {
    await GET(new Request('http://localhost/api/redraft/score-sync'))
    expect(m.seasons.mock.calls.find((call) => call[0].select.status)?.[0].where.AND[0].status.in).toContain('playoffs')
  })

  it('scores the bracket with the calendar week, and skips the regular-season steps for that season', async () => {
    const res = await GET(new Request('http://localhost/api/redraft/score-sync'))
    const body = (await res.json()) as { result: { redraft: Record<string, unknown> }; summary: { status: string } }

    expect(m.playoff).toHaveBeenCalledTimes(1)
    expect(m.playoff.mock.calls[0][0]).toEqual({ seasonId: 's-playoffs', calendarWeek: 4 })
    // Standings would rewrite the seeds the bracket was drawn from.
    expect(m.standings.mock.calls.map((c) => c[0])).toEqual(['s-regular'])
    expect(m.guillotine.mock.calls.map((c) => c[0].seasonId)).toEqual(['s-regular'])
    expect(body.result.redraft).toMatchObject({ playoffMatchupsScored: 2, playoffOutcomes: { scored: 1 }, playoffFailed: 0 })
    expect(body.summary.status).toBe('success')
  })

  it('a scorer failure is a partial run, not a clean one', async () => {
    m.playoff.mockRejectedValue(new Error('db blip'))
    const res = await GET(new Request('http://localhost/api/redraft/score-sync'))
    const body = (await res.json()) as { result: { redraft: Record<string, unknown> }; summary: { status: string } }
    expect(body.result.redraft).toMatchObject({ playoffFailed: 1 })
    expect(body.summary.status).toBe('partial')
  })
})

describe('score-sync tournament integration', () => {
  beforeEach(() => {
    m.seasons.mockResolvedValue([{ id:'s-contest',leagueId:'L',sport:'NFL',status:'active',league:{bbContestId:'c',bestBallMode:true,settings:{best_ball_settings:{contestStructure:'tournament'}}} }])
    m.guillotine.mockResolvedValue({outcome:'not_guillotine'})
    m.tournament.mockResolvedValue('advanced')
  })
  it('runs linked tournament advancement with the resolved calendar period', async () => {
    const body=await (await GET(new Request('http://localhost/api/redraft/score-sync'))).json()
    expect(m.tournament).toHaveBeenCalledWith('s-contest',4)
    expect(body.result.redraft.tournamentOutcomes).toEqual({advanced:1})
  })
  it('reports a tournament failure as partial without aborting the sweep', async () => {
    m.tournament.mockRejectedValue(new Error('round scoring unavailable'))
    const body=await (await GET(new Request('http://localhost/api/redraft/score-sync'))).json()
    expect(body.result.redraft.tournamentFailed).toBe(1)
    expect(body.summary.status).toBe('partial')
    expect(m.guillotine).toHaveBeenCalled()
  })
})


describe('score-sync — completed tournament recovery', () => {
  it('repairs archival before resolving a calendar or syncing player stats', async () => {
    m.seasons.mockResolvedValue([{ id: 'finished', leagueId: 'L', status: 'complete', sport: 'NFL', league: { bestBallMode: true, bbContestId: 'c', settings: { best_ball_settings: { contestStructure: 'tournament' } } } }])
    m.tournament.mockResolvedValue('complete')
    const { resolveSeasonWeekForRedraftSeason } = await import('@/lib/season-week')
    const { syncPlayerWeeklyScoresForRedraftSeason } = await import('@/lib/redraft/playerWeeklyScoreService')
    const res = await GET(new Request('http://localhost/api/redraft/score-sync'))
    const body = await res.json()
    expect(m.tournament).toHaveBeenCalledWith('finished', 1)
    expect(resolveSeasonWeekForRedraftSeason).not.toHaveBeenCalled()
    expect(syncPlayerWeeklyScoresForRedraftSeason).not.toHaveBeenCalled()
    expect(body.result.redraft.tournamentOutcomes).toEqual({ complete: 1 })
    const scope = m.seasons.mock.calls.find((call) => call[0].select.status)?.[0].where
    expect(JSON.stringify(scope)).toContain('contestStructure')
    expect(JSON.stringify(scope)).toContain('completed')
  })
  it('reports an archive failure as partial so the next tick can retry', async () => {
    m.seasons.mockResolvedValue([{ id: 'finished', leagueId: 'L', status: 'complete', league: { bestBallMode: true, bbContestId: 'c', settings: { best_ball_settings: { contestStructure: 'tournament' } } } }])
    m.tournament.mockRejectedValue(new Error('archive transient'))
    const body = await (await GET(new Request('http://localhost/api/redraft/score-sync'))).json()
    expect(body.result.redraft.tournamentFailed).toBe(1)
    expect(body.summary.status).toBe('partial')
  })
})

describe('score-sync — Pirate lock evidence', () => {
  it('captures every Pirate season before slow bridges, even outside the scoring batch', async () => {
    m.seasons.mockImplementation(async ({ select }) => select.status ? [] : [{ id: 'pirate-season', leagueId: 'pirate', season: 2026,
      league: { leagueType: 'pirate', leagueVariant: 'pirate' } }])
    m.pirateCapture.mockResolvedValue(2)
    const body = await (await GET(new Request('http://localhost/api/redraft/score-sync'))).json()
    expect(m.pirateCapture.mock.calls.map((call) => call[0])).toEqual([
      { leagueId: 'pirate', seasonId: 'pirate-season', season: 2026, week: 4 },
      { leagueId: 'pirate', seasonId: 'pirate-season', season: 2026, week: 5 },
    ])
    expect(m.pirateCapture.mock.invocationCallOrder[0]).toBeLessThan(m.housekeeping.mock.invocationCallOrder[0])
    expect(body.result.pirateEvidence).toEqual({ considered: 1, captured: 4, failed: 0 })
  })
})
