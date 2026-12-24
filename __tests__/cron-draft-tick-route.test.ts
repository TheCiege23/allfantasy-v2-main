/**
 * Contract tests for GET /api/cron/draft-tick.
 *
 * Context: `processExpiredDraftPicks` was written and unit-tested but had ZERO
 * production callers — nothing scheduled it and no route invoked it. Draft
 * advancement was driven entirely by a connected browser (the live-sync poll's
 * automation ticks, plus the client-initiated autopick-expired route), so if every
 * manager closed their tab an expired pick timer never fired and a slow/overnight
 * draft stalled indefinitely. This route is what makes the server advance drafts.
 *
 * Because enabling server-side autopick is a visible behavioural change to live
 * drafts, the route is gated behind DRAFT_TICK_CRON_ENABLED (default OFF). These
 * tests pin both the auth boundary and the kill-switch semantics.
 *
 * NOTE: follows the repo's working route-test pattern (see admin-metrics-route.test.ts) —
 * `vi.hoisted` mocks and a plain `Request`. Importing `next/server` at module top
 * level hangs the vitest worker on startup in this repo.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  processExpiredDraftPicks: vi.fn(),
  recoverDrafts: vi.fn(),
  startScheduledSurvivorDrafts: vi.fn(),
  startScheduledRedraftDrafts: vi.fn(),
  startScheduledDynastyDrafts: vi.fn(),
  startScheduledKeeperDrafts: vi.fn(),
  fillAutoDraftBoards: vi.fn(),
  processExpiredDispersalPicks: vi.fn(),
}))
vi.mock('@/lib/live-draft-engine/finalizationJob', () => ({ recoverDrafts: mocks.recoverDrafts }))
vi.mock('@/lib/dispersal-draft/expiredDispersalPicks', () => ({
  processExpiredDispersalPicks: mocks.processExpiredDispersalPicks,
}))
vi.mock('@/lib/live-draft-engine/autoDraftFill', () => ({
  fillAutoDraftBoards: mocks.fillAutoDraftBoards,
}))

vi.mock('@/lib/survivor/startScheduledSurvivorDrafts', () => ({
  startScheduledSurvivorDrafts: mocks.startScheduledSurvivorDrafts,
}))
vi.mock('@/lib/draft/startScheduledRedraftDrafts', () => ({
  startScheduledRedraftDrafts: mocks.startScheduledRedraftDrafts,
  startScheduledDynastyDrafts: mocks.startScheduledDynastyDrafts,
  startScheduledKeeperDrafts: mocks.startScheduledKeeperDrafts,
}))
// Public chopped leagues get their draft times on this tick; isolated here like the other starters.
vi.mock('@/lib/public-quick-join/publicQuickJoinService', () => ({
  runPublicQuickJoinTick: vi.fn(async () => ({ scanned: 0, scheduled: 0, extended: 0, errors: [] })),
}))
vi.mock('@/lib/draft/mirrorActiveSleeperDrafts', () => ({
  mirrorActiveSleeperDrafts: vi.fn(async () => ({ scanned: 0 })),
}))

vi.mock('@/lib/live-draft-engine/expired-picks/processExpiredDraftPicks', () => ({
  processExpiredDraftPicks: mocks.processExpiredDraftPicks,
}))

// Telemetry is exercised for real elsewhere; here it must not require a database.
vi.mock('@/lib/production-health/syncJobRunTelemetry', () => ({
  withSyncJobRun: async (_ctx: unknown, fn: () => Promise<unknown>) => fn(),
}))

const CRON_SECRET = 'test-cron-secret'
const SUMMARY = { scanned: 3, processed: 2, skipped: 1, errors: [], details: [] }

function request(secret?: string, url = 'http://localhost/api/cron/draft-tick') {
  return new Request(url, {
    headers: secret ? { authorization: `Bearer ${secret}` } : {},
  }) as never
}

describe('GET /api/cron/draft-tick', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    mocks.recoverDrafts.mockResolvedValue({ scanned: 2, errors: 0 })
    mocks.processExpiredDraftPicks.mockResolvedValue(SUMMARY)
    mocks.startScheduledSurvivorDrafts.mockResolvedValue({ scanned: 0, started: 0, skipped: 0, errors: [] })
    mocks.startScheduledRedraftDrafts.mockResolvedValue({ scanned: 1, started: 1, skipped: 0, skips: [], errors: [] })
    mocks.startScheduledDynastyDrafts.mockResolvedValue({ scanned: 1, started: 1, skipped: 0, skips: [], errors: [] })
    mocks.startScheduledKeeperDrafts.mockResolvedValue({ scanned: 1, started: 1, skipped: 0, skips: [], errors: [] })
    mocks.fillAutoDraftBoards.mockResolvedValue({ scanned: 2, filled: 1, picks: 7, completed: 0, outcomes: [], errors: [] })
    mocks.processExpiredDispersalPicks.mockResolvedValue({ scanned: 1, advanced: 1, errors: [] })
    process.env.CRON_SECRET = CRON_SECRET
    delete process.env.LEAGUE_CRON_SECRET
    delete process.env.ADMIN_PASSWORD
    delete process.env.BRACKET_ADMIN_SECRET
    delete process.env.IMPORT_WORKER_SECRET
    delete process.env.DRAFT_TICK_CRON_ENABLED
  })

  afterEach(() => {
    process.env = { ...originalEnv }
  })

  it('rejects a request with no credential', async () => {
    const { GET } = await import('@/app/api/cron/draft-tick/route')
    const res = await GET(request())
    expect(res.status).toBe(401)
    expect(mocks.recoverDrafts).not.toHaveBeenCalled()
    expect(mocks.processExpiredDraftPicks).not.toHaveBeenCalled()
  })

  it('rejects a wrong bearer secret', async () => {
    const { GET } = await import('@/app/api/cron/draft-tick/route')
    const res = await GET(request('not-the-secret'))
    expect(res.status).toBe(401)
    expect(mocks.recoverDrafts).not.toHaveBeenCalled()
    expect(mocks.processExpiredDraftPicks).not.toHaveBeenCalled()
  })

  it('recovers committed boards without autopicking when the flag is unset', async () => {
    const { GET } = await import('@/app/api/cron/draft-tick/route')
    const res = await GET(request(CRON_SECRET))

    // 200, not an error: a disabled tick must not paint the schedule red or emit
    // false failure telemetry.
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ ok: true, disabled: true, recovery: { scanned: 2, errors: 0 } })
    expect(mocks.recoverDrafts).toHaveBeenCalledTimes(1)
    expect(mocks.processExpiredDraftPicks).not.toHaveBeenCalled()
  })

  it('treats an explicit "false" as disabled (not a truthy string)', async () => {
    process.env.DRAFT_TICK_CRON_ENABLED = 'false'
    const { GET } = await import('@/app/api/cron/draft-tick/route')
    const res = await GET(request(CRON_SECRET))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ disabled: true })
    expect(mocks.processExpiredDraftPicks).not.toHaveBeenCalled()
  })

  it('reports a failed recovery scan without suppressing authorized autopicks', async () => {
    process.env.DRAFT_TICK_CRON_ENABLED = 'true'
    mocks.recoverDrafts.mockRejectedValueOnce(new Error('unavailable'))
    const { GET } = await import('@/app/api/cron/draft-tick/route')
    const res = await GET(request(CRON_SECRET))
    await expect(res.json()).resolves.toMatchObject({ ...SUMMARY, recovery: { scanned: 0, errors: 1 } })
    expect(mocks.processExpiredDraftPicks).toHaveBeenCalledTimes(1)
    expect(mocks.recoverDrafts).toHaveBeenCalledTimes(1)
  })

  it('runs the scanner and returns its summary when enabled', async () => {
    process.env.DRAFT_TICK_CRON_ENABLED = 'true'
    const { GET } = await import('@/app/api/cron/draft-tick/route')
    const res = await GET(request(CRON_SECRET))

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      scanned: 3,
      processed: 2,
      skipped: 1,
    })
    expect(mocks.processExpiredDraftPicks).toHaveBeenCalledTimes(1)
    expect(mocks.processExpiredDraftPicks).toHaveBeenCalledWith({ maxLeagues: 40 })
  })

  it('honours a maxLeagues override from the query string', async () => {
    process.env.DRAFT_TICK_CRON_ENABLED = 'true'
    const { GET } = await import('@/app/api/cron/draft-tick/route')
    await GET(request(CRON_SECRET, 'http://localhost/api/cron/draft-tick?maxLeagues=5'))
    expect(mocks.processExpiredDraftPicks).toHaveBeenCalledWith({ maxLeagues: 5 })
  })

  it('ignores a non-numeric maxLeagues rather than passing NaN to the scanner', async () => {
    process.env.DRAFT_TICK_CRON_ENABLED = 'true'
    const { GET } = await import('@/app/api/cron/draft-tick/route')
    await GET(request(CRON_SECRET, 'http://localhost/api/cron/draft-tick?maxLeagues=abc'))
    expect(mocks.processExpiredDraftPicks).toHaveBeenCalledWith({ maxLeagues: 40 })
  })

  it('returns 500 rather than throwing when the scanner fails', async () => {
    process.env.DRAFT_TICK_CRON_ENABLED = 'true'
    mocks.processExpiredDraftPicks.mockRejectedValue(new Error('db exploded'))
    const { GET } = await import('@/app/api/cron/draft-tick/route')
    const res = await GET(request(CRON_SECRET))
    expect(res.status).toBe(500)
    await expect(res.json()).resolves.toMatchObject({ ok: false, error: 'db exploded' })
  })

  it('fills auto drafts every tick, even while autopick is disabled: the commissioner asked for the computer to draft', async () => {
    const { GET } = await import('@/app/api/cron/draft-tick/route')
    const res = await GET(request(CRON_SECRET))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ disabled: true, autoDrafts: { scanned: 2, filled: 1, picks: 7, completed: 0, errors: [] } })
    expect(mocks.fillAutoDraftBoards).toHaveBeenCalledWith({ maxLeagues: 10, budgetMs: 40_000 })
    expect(mocks.processExpiredDraftPicks).not.toHaveBeenCalled()
  })

  it('starts scheduled redraft drafts every tick, even while autopick is disabled', async () => {
    const { GET } = await import('@/app/api/cron/draft-tick/route')
    const res = await GET(request(CRON_SECRET))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ disabled: true, redraftStarts: { started: 1 } })
    expect(mocks.startScheduledRedraftDrafts).toHaveBeenCalledTimes(1)
    expect(mocks.startScheduledSurvivorDrafts).toHaveBeenCalledTimes(1)
  })

  it('starts scheduled dynasty drafts every tick, and keeps ticking when that starter throws', async () => {
    const { GET } = await import('@/app/api/cron/draft-tick/route')
    const res = await GET(request(CRON_SECRET))
    await expect(res.json()).resolves.toMatchObject({ disabled: true, dynastyStarts: { started: 1 } })
    expect(mocks.startScheduledDynastyDrafts).toHaveBeenCalledTimes(1)

    process.env.DRAFT_TICK_CRON_ENABLED = 'true'
    mocks.startScheduledDynastyDrafts.mockRejectedValue(new Error('dynasty scan failed'))
    const again = await GET(request(CRON_SECRET))
    expect(again.status).toBe(200)
    await expect(again.json()).resolves.toMatchObject({ ok: true, dynastyStarts: { errors: [{ error: 'dynasty scan failed' }] } })
  })

  it('starts scheduled keeper drafts every tick, and keeps ticking when that starter throws', async () => {
    const { GET } = await import('@/app/api/cron/draft-tick/route')
    const res = await GET(request(CRON_SECRET))
    await expect(res.json()).resolves.toMatchObject({ disabled: true, keeperStarts: { started: 1 } })
    expect(mocks.startScheduledKeeperDrafts).toHaveBeenCalledTimes(1)

    process.env.DRAFT_TICK_CRON_ENABLED = 'true'
    mocks.startScheduledKeeperDrafts.mockRejectedValue(new Error('keeper scan failed'))
    const again = await GET(request(CRON_SECRET))
    expect(again.status).toBe(200)
    await expect(again.json()).resolves.toMatchObject({ ok: true, keeperStarts: { errors: [{ error: 'keeper scan failed' }] } })
  })

  it('runs a dispersal draft’s clock every tick, even while autopick is disabled: its commissioner turned auto-pick on', async () => {
    const { GET } = await import('@/app/api/cron/draft-tick/route')
    const res = await GET(request(CRON_SECRET))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ disabled: true, dispersal: { scanned: 1, advanced: 1, errors: [] } })
    expect(mocks.processExpiredDispersalPicks).toHaveBeenCalledWith({ maxDrafts: 25 })
    expect(mocks.processExpiredDraftPicks).not.toHaveBeenCalled()
  })

  it('keeps ticking when the dispersal sweep throws', async () => {
    process.env.DRAFT_TICK_CRON_ENABLED = 'true'
    mocks.processExpiredDispersalPicks.mockRejectedValue(new Error('dispersal read failed'))
    const { GET } = await import('@/app/api/cron/draft-tick/route')
    const res = await GET(request(CRON_SECRET))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ ok: true, dispersal: { errors: [{ error: 'dispersal read failed' }] } })
    expect(mocks.processExpiredDraftPicks).toHaveBeenCalledTimes(1)
  })

  it('keeps ticking when the redraft starter throws', async () => {
    process.env.DRAFT_TICK_CRON_ENABLED = 'true'
    mocks.startScheduledRedraftDrafts.mockRejectedValue(new Error('scan failed'))
    const { GET } = await import('@/app/api/cron/draft-tick/route')
    const res = await GET(request(CRON_SECRET))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ ok: true, redraftStarts: { errors: [{ error: 'scan failed' }] } })
    expect(mocks.processExpiredDraftPicks).toHaveBeenCalledTimes(1)
  })
})
