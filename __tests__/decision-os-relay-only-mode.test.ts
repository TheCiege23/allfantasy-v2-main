/**
 * `?relayOnly=1` contract for the Decision OS activity-ingest cron, added 2026-08-23.
 *
 * WHY THIS EXISTS
 * The outbox relay is the LAST phase of this handler, and `OutboxRelay.run()` checks
 * `shouldStop()` BEFORE its first `runOnce()`. Once the ingest phase spends the budget, the relay
 * breaks out having fetched nothing: `dispatched: 0`, no error, and `attempts` left at 0 on every
 * row. In the summary that is indistinguishable from "the outbox was empty".
 *
 * It was not empty. Measured on prod 2026-08-23: the handler ran 290,461ms against a 300s edge
 * ceiling, and `event_outbox` held 7,645 pending rows -- ALL with `attempts = 0`, none claimed,
 * none backed off, the oldest available since 2026-07-21. The relay had never touched a single row
 * since it landed in #518 on 2026-08-20, and every fire reported HTTP 200.
 *
 * A bigger shared budget cannot fix that: whichever phase runs last is the one starved. So the
 * drain gets its own fire via `?relayOnly=1`, the same second-vercel.json-entry pattern
 * `import-schedules?source=tsdb-only` already uses (no new route at the 2048-route ceiling).
 *
 * WHAT IS PINNED
 *   1. relayOnly SKIPS DISCOVERY. If it still queried leagues it would still be sharing a budget
 *      with ingest, which is the whole bug.
 *   2. relayOnly SKIPS THE MANAGER PROJECTION. The drain may legitimately use the full 240s, and
 *      that phase would push the handler back into the 300s edge 502.
 *   3. A NORMAL FIRE IS UNCHANGED -- still discovers, still ingests. This must not become a
 *      relay-only cron by accident.
 *   4. A STARVED RELAY IS NAMED. `relay.starved` must be set from the deadline BEFORE run() is
 *      called, because after the fact 0/0/no-error looks exactly like success.
 *
 * No DB and no network: Prisma, the Sleeper client, the relay and the projections are mocked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

type SyncCtx = { jobName: string; trigger?: string }

const {
  withSyncJobRunMock, syncRuns, prismaMock, relayRunMock, relayCtorMock,
  projectImportedManagerSnapshotsMock, ingestSleeperImportedActivityMock, getLeagueRostersMock,
  ingestPlatformMock, fetchEspnMock,
} = vi.hoisted(() => {
  const syncRuns: Array<{ ctx: SyncCtx; outcome: unknown }> = []
  const relayRunMock = vi.fn(async () => ({
    fetched: 0, dispatched: 0, retried: 0, deadLettered: 0, failed: 0, dryRun: false, failures: [],
  }))
  return {
    syncRuns,
    withSyncJobRunMock: vi.fn(
      async (ctx: SyncCtx, fn: () => Promise<unknown>, extract?: (r: unknown) => unknown) => {
        const result = await fn()
        syncRuns.push({ ctx, outcome: extract ? extract(result) : null })
        return result
      },
    ),
    prismaMock: {
      decisionOsImportedActivity: { groupBy: vi.fn(async () => [{ afLeagueId: 'historical' }]), findMany: vi.fn(async () => []), upsert: vi.fn() },
      league: { findMany: vi.fn(async () => []) },
      leagueTeam: { findMany: vi.fn(async () => []) },
      // Rotation state (2026-09-07). `undefined` on purpose in most tests — `FeatureToggleService`
      // degrades a missing/erroring platformConfig read to `{}` rather than throwing, and that
      // degrade path is itself exercised by leaving this unset in the base mock.
      platformConfig: { findUnique: vi.fn(async () => null), upsert: vi.fn(async () => ({})) },
    },
    relayRunMock,
    relayCtorMock: vi.fn(),
    projectImportedManagerSnapshotsMock: vi.fn(async () => ({
      managersWritten: 0, leaguesConsidered: 0, leaguesSkippedNative: 0,
    })),
    // Real per-league work is exercised by the rotation tests below — rosters must be non-empty
    // or `ingestOneLeague` short-circuits before ever reaching the ingest writer. Shape matches
    // what `ingestOneLeague` actually reads (`result.writer.{created,updated,skipped}`) — the
    // pre-existing mock here (`{ created, updated }` with no `.writer`) was never exercised
    // because rosters were always empty, so the mismatch never threw.
    ingestSleeperImportedActivityMock: vi.fn(async () => ({ writer: { created: 0, updated: 0, skipped: 0 } })),
    getLeagueRostersMock: vi.fn(async () => [{ owner_id: 'owner-1', roster_id: 1 }]),
    // ESPN/Yahoo platform-league ingestion (2026-09-06).
    ingestPlatformMock: vi.fn(async () => ({ writer: { created: 0, updated: 0, skipped: 0 }, normalizerSkipped: [], emitterSkipped: [] })),
    fetchEspnMock: vi.fn(async () => ({ teams: [{ teamId: '1', managerId: '{SWID-A}' }], transactions: [], transactionsFetched: true })),
  }
})

vi.mock('@/lib/production-health/syncJobRunTelemetry', () => ({ withSyncJobRun: withSyncJobRunMock }))
vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }))
vi.mock('@/lib/events', () => ({
  OutboxRelay: class {
    constructor(...args: unknown[]) { relayCtorMock(...args) }
    run = relayRunMock
  },
  PrismaOutboxStore: class {},
  inProcessEventBus: {},
  createPrismaAuditFeedConsumer: vi.fn(() => ({})),
}))
vi.mock('@/lib/intelligence/projections/snapshotProjection', () => ({
  createIntelligenceSnapshotConsumer: vi.fn(() => ({})),
}))
vi.mock('@/lib/intelligence/projections/importedManagerProjection', () => ({
  projectImportedManagerSnapshots: projectImportedManagerSnapshotsMock,
}))
vi.mock('@/lib/decision-os/ingestion/prismaImportedActivityStore', () => ({
  PrismaImportedActivityStore: class {},
}))
vi.mock('@/lib/decision-os/ingestion/sleeperActivityEmitter', () => ({
  ingestSleeperImportedActivity: ingestSleeperImportedActivityMock,
}))
vi.mock('@/lib/decision-os/ingestion/platformActivityEmitter', () => ({
  ingestPlatformImportedActivity: ingestPlatformMock,
  buildPlatformManagerMapping: vi.fn(() => ({})),
}))
vi.mock('@/lib/league-import/espn/EspnLeagueFetchService', () => ({ fetchEspnActivityForSync: fetchEspnMock }))
vi.mock('@/lib/league-import/yahoo/YahooLeagueFetchService', () => ({ fetchYahooActivityForSync: vi.fn() }))
// Mocked so an MFL league in the platform loop can never reach the real MyFantasyLeague API.
const fetchMflMock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/league-import/mfl/MflLeagueFetchService', () => ({ fetchMflActivityForSync: fetchMflMock }))
const importLeagueMock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/league-import/ImportedLeagueNormalizationPipeline', () => ({ runImportedLeagueNormalizationPipeline: importLeagueMock }))
vi.mock('@/lib/decision-os/ingestion/importedActivityNormalizer', () => ({
  buildManagerIdentityIndex: vi.fn(() => ({})),
}))
vi.mock('@/lib/sleeper-client', () => ({
  getLeagueRosters: getLeagueRostersMock,
  getLeagueTransactions: vi.fn(async () => []),
  getLeagueDrafts: vi.fn(async () => []),
  getDraftPicks: vi.fn(async () => []),
}))
vi.mock('@/scripts/decision-os-ingest-sleeper-activity-helpers', () => ({
  buildWeekRange: vi.fn(() => []),
  mapSleeperTransactionToRaw: vi.fn(),
  mapSleeperDraftPickResponseItem: vi.fn(),
  resolveDraftOccurredAt: vi.fn(),
  getDraftId: vi.fn(),
  buildSleeperManagerMapping: vi.fn(() => ({})),
  collectRosterOwnerIds: vi.fn(() => []),
}))

import { GET } from '@/app/api/cron/decision-os-activity-ingest/route'
import { getLeagueRosters, getLeagueTransactions } from '@/lib/sleeper-client'
import { FANTRAX_ACCESS_REQUIRED } from '@/lib/league-import/fantrax/accessMessage'

const SECRET = 'test-cron-secret'
const ORIGINAL_ENV = { ...process.env }

function req(path: string): never {
  return new Request(`http://localhost${path}`, {
    headers: { authorization: `Bearer ${SECRET}` },
  }) as never
}

beforeEach(() => {
  syncRuns.length = 0
  vi.clearAllMocks()
  prismaMock.league.findMany.mockResolvedValue([])
  prismaMock.platformConfig.findUnique.mockResolvedValue(null)
  prismaMock.platformConfig.upsert.mockResolvedValue({})
  relayRunMock.mockResolvedValue({
    fetched: 0, dispatched: 0, retried: 0, deadLettered: 0, failed: 0, dryRun: false, failures: [],
  })
  projectImportedManagerSnapshotsMock.mockResolvedValue({
    managersWritten: 0, leaguesConsidered: 0, leaguesSkippedNative: 0,
  })
  ingestSleeperImportedActivityMock.mockResolvedValue({ writer: { created: 0, updated: 0, skipped: 0 } })
  getLeagueRostersMock.mockResolvedValue([{ owner_id: 'owner-1', roster_id: 1 }])
  process.env.CRON_SECRET = SECRET
  delete process.env.LEAGUE_CRON_SECRET
})

afterEach(() => { process.env = { ...ORIGINAL_ENV } })

describe('decision-os-activity-ingest ?relayOnly=1', () => {
  it('skips league discovery entirely', async () => {
    await GET(req('/api/cron/decision-os-activity-ingest?relayOnly=1'))
    // Discovery is what makes the relay share a budget with ingest. If this ever fires again on a
    // relay-only run, the mode has stopped doing the one thing it exists for.
    expect(prismaMock.league.findMany).not.toHaveBeenCalled()
    expect(relayRunMock).toHaveBeenCalledTimes(1)
  })

  it('skips the manager projection, which would push the handler back to the ceiling', async () => {
    await GET(req('/api/cron/decision-os-activity-ingest?relayOnly=1'))
    expect(prismaMock.decisionOsImportedActivity.groupBy).not.toHaveBeenCalled()
    expect(projectImportedManagerSnapshotsMock).not.toHaveBeenCalled()
  })

  it('⚠ runs the ESPN/Yahoo leagues FIRST, under their own budget — the Sleeper phase spends the whole ingest budget every day', async () => {
    // Measured in sync_job_runs on 2026-09-05 and 2026-09-06: the Sleeper phase deferred 34 and 32 of
    // its 40 leagues "by the 180s ingest budget" on every fire. A platform loop placed AFTER it under
    // the same budget check never ran — five ESPN leagues skipped for time, silently, every day.
    prismaMock.league.findMany
      .mockResolvedValueOnce([{ id: 'L-sleeper', platformLeagueId: '1', season: 2026, updatedAt: new Date() }])
      .mockResolvedValueOnce([{ id: 'L-espn', platform: 'espn', platformLeagueId: '919', season: 2026, sport: 'nfl', userId: 'u1', updatedAt: new Date() }])
    const realNow = Date.now
    let clockSkew = 0
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + clockSkew)
    const order: string[] = []
    // The Sleeper phase "eats" the budget: its first provider read moves the handler's clock 181 s
    // past startedAt. Hooked on the Sleeper client, which the loop must call for any league; the
    // emitter itself is not reached when a league has no transactions.
    const sleeperRead = async () => { if (!order.includes('sleeper')) { order.push('sleeper'); clockSkew = 181_000 } ; return [] }
    vi.mocked(getLeagueRosters).mockImplementationOnce(sleeperRead)
    vi.mocked(getLeagueTransactions).mockImplementationOnce(sleeperRead)
    ingestPlatformMock.mockImplementationOnce(async () => { order.push('platform'); return { writer: { created: 2, updated: 0, skipped: 0 }, normalizerSkipped: [], emitterSkipped: [] } })
    try {
      const res = await GET(req('/api/cron/decision-os-activity-ingest?discover=1'))
      const body = await res.json()
      expect(order).toEqual(['platform', 'sleeper'])
      expect(body.platform).toMatchObject({ discovered: 1, processed: 1, skippedForTime: 0, created: 2 })
      expect(fetchEspnMock).toHaveBeenCalledWith('u1', '919', 2026)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('does not fall back to unfiltered history when the index fails and no leagues were attempted', async () => {
    prismaMock.decisionOsImportedActivity.groupBy.mockRejectedValueOnce(new Error('unavailable'))
    const body = await (await GET(req('/api/cron/decision-os-activity-ingest?discover=1'))).json()
    expect(body.projectionIndexError).toMatch(/unavailable/)
    expect(projectImportedManagerSnapshotsMock).not.toHaveBeenCalled()
    expect(prismaMock.decisionOsImportedActivity.findMany).not.toHaveBeenCalled()
  })

  it('still discovers and projects on a NORMAL fire', async () => {
    await GET(req('/api/cron/decision-os-activity-ingest?discover=1'))
    // Guards the other direction: this must not silently become a relay-only cron.
    expect(prismaMock.league.findMany).toHaveBeenCalled()
    expect(projectImportedManagerSnapshotsMock).toHaveBeenCalledWith(prismaMock, { leagueIds: ['historical'] })
    expect(prismaMock.decisionOsImportedActivity.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { afLeagueId: { in: ['historical'] } },
    }))
    expect(relayRunMock).toHaveBeenCalledTimes(1)
  })

  it('stops projecting snapshots before the 300s edge limit and says how many leagues it left', async () => {
    // 2026-12-22, 12-24, 12-26 and 12-29: the fire answered 502 at 300s, and this phase had no time check.
    prismaMock.decisionOsImportedActivity.groupBy.mockResolvedValueOnce(
      Array.from({ length: 200 }, (_, i) => ({ afLeagueId: `h-${String(i).padStart(3, '0')}` })),
    )
    const realNow = Date.now
    let clockSkew = 0
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + clockSkew)
    relayRunMock.mockImplementationOnce(async () => {
      clockSkew = 240_000
      return { fetched: 0, dispatched: 0, retried: 0, deadLettered: 0, failed: 0, dryRun: false, failures: [] }
    })
    // One second per league: 200 leagues need 200 s and only 30 s are left before the stop.
    projectImportedManagerSnapshotsMock.mockImplementation(async (...args: unknown[]) => {
      const n = (args[1] as { leagueIds: string[] }).leagueIds.length
      clockSkew += n * 1000
      return { managersWritten: n, leaguesConsidered: n, leaguesSkippedNative: 0 }
    })
    try {
      const body = await (await GET(req('/api/cron/decision-os-activity-ingest?discover=1'))).json()
      expect(clockSkew).toBeLessThan(300_000)
      expect(body.projectionLeagues).toBe(200)
      expect(body.managerProjection.leaguesConsidered).toBe(40)
      expect(body.projectionsDeferred).toBe(160)
      // The league half gets the same batches, rather than whatever time the manager half leaves.
      expect(prismaMock.decisionOsImportedActivity.findMany).toHaveBeenCalledTimes(2)
      expect((syncRuns[0]!.outcome as { warnings: string[] }).warnings.join()).toMatch(/160 league snapshots deferred/)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('projects every league once when there is time', async () => {
    prismaMock.decisionOsImportedActivity.groupBy.mockResolvedValueOnce(
      Array.from({ length: 45 }, (_, i) => ({ afLeagueId: `h-${i}` })),
    )
    const body = await (await GET(req('/api/cron/decision-os-activity-ingest?discover=1'))).json()
    const sent = projectImportedManagerSnapshotsMock.mock.calls.flatMap(
      (c) => (c as unknown as [unknown, { leagueIds: string[] }])[1].leagueIds,
    )
    expect(sent).toHaveLength(45)
    expect(new Set(sent).size).toBe(45)
    expect(body.projectionsDeferred).toBe(0)
  })

  it('gives the relay a live window rather than an already-closed one', async () => {
    const res = await GET(req('/api/cron/decision-os-activity-ingest?relayOnly=1'))
    const body = await res.json()
    // The bug: `starved` true means run() broke out before its first batch. On a relay-only fire
    // the window opens at t=0, so this can only be false.
    expect(body.relay.starved).toBe(false)
  })

  it('passes a shouldStop that is NOT already true when the relay starts', async () => {
    await GET(req('/api/cron/decision-os-activity-ingest?relayOnly=1'))
    const opts = relayRunMock.mock.calls[0]![0] as { shouldStop?: () => boolean } | undefined
    // Directly pins the mechanism: run() checks shouldStop() BEFORE runOnce(), so a predicate
    // that is already true means zero fetched, zero dispatched, and no error to show for it.
    expect(opts?.shouldStop?.()).toBe(false)
  })

  it('records the drain under its own job name, not the one the ingest uses', async () => {
    await GET(req('/api/cron/decision-os-activity-ingest?relayOnly=1'))
    expect(syncRuns).toHaveLength(1)
    // Both modes are the same route. A shared heartbeat name would let the daily ?discover=1 fire
    // report the drain healthy on a day it never ran -- the shared-probe false green fixed in #602.
    expect(syncRuns[0]!.ctx.jobName).toBe('cron-decision-os-relay-drain')
  })

  it('leaves the ingest fire on its original job name', async () => {
    await GET(req('/api/cron/decision-os-activity-ingest?discover=1'))
    // Pinned in BOTH directions: renaming the ingest would silently orphan its existing probe and
    // its history in sync_job_runs.
    expect(syncRuns[0]!.ctx.jobName).toBe('cron-decision-os-activity-ingest')
  })

  it('has a freshness probe pointing at the drain job name', async () => {
    const { PROBES } = await import('../scripts/cron-freshness-check.mjs')
    const probe = (PROBES as Record<string, { heartbeat?: string }>)['/api/cron/decision-os-activity-ingest?relayOnly=1']
    // A cron with no probe is an invisible cron, which is the condition this whole PR exists to end.
    expect(probe?.heartbeat).toBe('cron-decision-os-relay-drain')
  })
})

/**
 * Rotation selection (2026-09-07). See the route's own header note: a plain `updatedAt desc`
 * top-N read starved any league beyond roughly the top 40 of 238 forever, because `updatedAt`
 * bumps on ANY write to the row, not just ingest-relevant activity. `mergeRotation` itself
 * (`lib/league-import/rotationPolicy.ts`) is already exhaustively unit-tested as a pure function —
 * these tests pin the WIRING around it: that this route builds the starved ordering from the
 * persisted rotation config rather than from `updatedAt`, and that it persists correctly
 * afterward.
 */
describe('decision-os-activity-ingest rotation', () => {
  /** One league per updatedAt rank, oldest last. `tail` is the very oldest — excluded by any pure demand-desc top-250 slice of 300. */
  function buildEligibleLeagues(n: number) {
    const now = Date.parse('2026-09-07T12:00:00.000Z')
    return Array.from({ length: n }, (_, i) => ({
      id: i === n - 1 ? 'tail-league' : `hot-${i}`,
      platformLeagueId: i === n - 1 ? 'sleeper-tail' : `sleeper-hot-${i}`,
      season: 2026,
      updatedAt: new Date(now - i * 60_000), // each one minute older than the last
    }))
  }

  /**
   * `prisma.league.findMany` is called twice per fire now — once for the Sleeper-eligible set,
   * once for the ESPN/Yahoo platform set (see the route's platform-loop query). These fixtures
   * carry no `platform` field, so feeding them into the platform query too would make
   * `ingestOnePlatformLeague` throw `unsupported_platform:undefined` for every one of them —
   * harmless (caught per-league) but noisy and beside the point of these tests. `mockResolvedValueOnce`
   * sequencing keeps the fixtures scoped to the Sleeper query only, matching how the ESPN/Yahoo
   * test above already sequences the same two calls.
   */
  function mockSleeperEligibleOnly(leagues: ReturnType<typeof buildEligibleLeagues>) {
    prismaMock.league.findMany.mockResolvedValueOnce(leagues).mockResolvedValueOnce([])
  }

  it('🛑 a league that is oldest by updatedAt (would be excluded by pure recency) is still attempted, because it is maximally starved', async () => {
    const leagues = buildEligibleLeagues(300)
    mockSleeperEligibleOnly(leagues)
    // Every OTHER league already has a recent rotation timestamp; tail-league is absent from the
    // map entirely, which is what makes it rank first in the starved ordering.
    const rotationMap: Record<string, string> = {}
    for (const l of leagues) if (l.id !== 'tail-league') rotationMap[l.id] = '2026-09-07T11:00:00.000Z'
    prismaMock.platformConfig.findUnique.mockResolvedValue({ value: JSON.stringify(rotationMap) })

    await GET(req('/api/cron/decision-os-activity-ingest?discover=1'))

    const attemptedIds = ingestSleeperImportedActivityMock.mock.calls.map(
      (c) => (c[0] as { afLeagueId: string }).afLeagueId,
    )
    expect(attemptedIds).toContain('tail-league')
    // The cap (250 since 2026-11-23) is still respected — not all 300 eligible leagues run in one fire.
    expect(attemptedIds.length).toBeLessThanOrEqual(250)
  })

  it('persists a fresh timestamp for every league actually attempted this fire', async () => {
    const leagues = buildEligibleLeagues(3)
    mockSleeperEligibleOnly(leagues)
    prismaMock.platformConfig.findUnique.mockResolvedValue(null)

    await GET(req('/api/cron/decision-os-activity-ingest?discover=1'))

    expect(prismaMock.platformConfig.upsert).toHaveBeenCalledTimes(1)
    const call = prismaMock.platformConfig.upsert.mock.calls[0]![0] as { create: { value: string } }
    const persisted = JSON.parse(call.create.value) as Record<string, string>
    expect(Object.keys(persisted).sort()).toEqual(['hot-0', 'hot-1', 'tail-league'].sort())
    for (const id of Object.keys(persisted)) expect(Number.isNaN(Date.parse(persisted[id]!))).toBe(false)
  })

  it('a league NOT selected this fire (over the cap) keeps its OLD rotation timestamp rather than losing its place', async () => {
    const leagues = buildEligibleLeagues(300)
    mockSleeperEligibleOnly(leagues)
    const oldTimestamp = '2026-08-01T00:00:00.000Z'
    const rotationMap: Record<string, string> = {}
    // Everyone (including tail-league) already has an OLD timestamp, so ordering among the
    // starved bucket falls back to array order — the point here is only that whoever does NOT
    // get chosen this fire (there are 300 eligible, cap is 250) keeps their prior value untouched.
    for (const l of leagues) rotationMap[l.id] = oldTimestamp
    prismaMock.platformConfig.findUnique.mockResolvedValue({ value: JSON.stringify(rotationMap) })

    await GET(req('/api/cron/decision-os-activity-ingest?discover=1'))

    const call = prismaMock.platformConfig.upsert.mock.calls[0]![0] as { create: { value: string } }
    const persisted = JSON.parse(call.create.value) as Record<string, string>
    const attemptedIds = new Set(
      ingestSleeperImportedActivityMock.mock.calls.map((c) => (c[0] as { afLeagueId: string }).afLeagueId),
    )
    const untouched = leagues.map((l) => l.id).filter((id) => !attemptedIds.has(id))
    expect(untouched.length).toBeGreaterThan(0) // sanity: the cap actually excluded someone
    for (const id of untouched) expect(persisted[id]).toBe(oldTimestamp)
    for (const id of attemptedIds) expect(persisted[id]).not.toBe(oldTimestamp)
  })
})

/*
 * 🛑 `ok` WAS `summary.failed === 0`, WHICH COUNTS ONLY THE SLEEPER LOOP. An ESPN/Yahoo/MFL/
 * Fleaflicker league that threw landed in `platform.failed` and the fire still answered ok:true.
 * And the unfetched warning said "ESPN/Yahoo" — Yahoo's branch reports `fetched: true`
 * unconditionally, so it can never be one; ESPN and MFL are the two that can.
 */
describe('decision-os-activity-ingest ok + platform warnings', () => {
  function onlyPlatformLeague(platform: string) {
    prismaMock.league.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: `L-${platform}`, platform, platformLeagueId: '919', season: 2026, sport: 'nfl', userId: 'u1', updatedAt: new Date() }])
  }

  it('answers ok:false when a platform (non-Sleeper) league failed', async () => {
    onlyPlatformLeague('espn')
    fetchEspnMock.mockRejectedValueOnce(new Error('espn 500'))
    const body = await (await GET(req('/api/cron/decision-os-activity-ingest?discover=1'))).json()
    expect(body.failed).toBe(0)
    expect(body.platform).toMatchObject({ failed: 1 })
    expect(body.ok).toBe(false)
  })

  it('answers ok:true when nothing failed in either loop', async () => {
    onlyPlatformLeague('espn')
    const body = await (await GET(req('/api/cron/decision-os-activity-ingest?discover=1'))).json()
    expect(body.platform).toMatchObject({ failed: 0, processed: 1 })
    expect(body.ok).toBe(true)
  })

  it('a league Fantrax refuses is a known gap: not failed, not an error, ok stays true', async () => {
    onlyPlatformLeague('fantrax')
    importLeagueMock.mockResolvedValueOnce({ success: false, code: 'PROVIDER_UNAVAILABLE', error: FANTRAX_ACCESS_REQUIRED })
    const body = await (await GET(req('/api/cron/decision-os-activity-ingest?discover=1'))).json()
    expect(importLeagueMock).toHaveBeenCalledTimes(1)
    expect(body.platform).toMatchObject({ failed: 0, refused: 1, processed: 0, errors: [] })
    expect(body.ok).toBe(true)
    const outcome = syncRuns.find((r) => r.ctx.jobName === 'cron-decision-os-activity-ingest')!.outcome as Record<string, string[]>
    expect(outcome.knownGaps).toEqual(['1 Fantrax leagues not read: Fantrax requires API access'])
    expect([...outcome.errors, ...outcome.warnings].filter((line) => /fantrax/i.test(line))).toEqual([])
  })

  it('a Fantrax league failing for any other reason still fails', async () => {
    onlyPlatformLeague('fantrax')
    importLeagueMock.mockResolvedValueOnce({ success: false, code: 'PROVIDER_UNAVAILABLE', error: 'Fantrax request failed: timeout' })
    const body = await (await GET(req('/api/cron/decision-os-activity-ingest?discover=1'))).json()
    expect(body.platform).toMatchObject({ failed: 1, refused: 0 })
    expect(body.ok).toBe(false)
  })

  it('names an unfetched MFL feed without calling it ESPN/Yahoo', async () => {
    onlyPlatformLeague('mfl')
    fetchMflMock.mockResolvedValueOnce({ teams: [], transactions: [], transactionsFetched: false })
    const body = await (await GET(req('/api/cron/decision-os-activity-ingest?discover=1'))).json()
    expect(body.platform).toMatchObject({ unfetched: 1, failed: 0 })
    const outcome = syncRuns.find((r) => r.ctx.jobName !== undefined)!.outcome as {
      errors: string[]
      warnings: string[]
    }
    const line = outcome.warnings.find((e) => /served no activity feed/.test(e))
    expect(line).toBe('1 external-provider leagues (ESPN/MFL) served no activity feed')
    // ⚠ A warning, not an error: any `errors` entry marks the whole SyncJobRun `failed`.
    expect(outcome.errors.some((e) => /served no activity feed/.test(e))).toBe(false)
  })
})

/*
 * 2026-11-23: a few failed leagues are a WARNING, so the run reads `partial`, not `failed`. Every daily
 * fire for weeks was "failed" because two or three of ~90 leagues hit the per-league deadline while the
 * rest ingested correctly. A fire where nothing was ingested still reports its failures as errors.
 */
describe('decision-os-activity-ingest — a few failed leagues do not fail the run', () => {
  const leagueRow = (id: string) => ({ id, platformLeagueId: `sl-${id}`, season: 2026, updatedAt: new Date() })
  const outcomeOf = () =>
    syncRuns.find((r) => r.ctx.jobName === 'cron-decision-os-activity-ingest')!.outcome as { errors: string[]; warnings: string[] }

  it('one of two leagues failing is a warning naming it, not an error', async () => {
    prismaMock.league.findMany.mockResolvedValueOnce([leagueRow('A'), leagueRow('B')]).mockResolvedValueOnce([])
    ingestSleeperImportedActivityMock.mockRejectedValueOnce(new Error('deadline_exceeded:league_ingest'))
    await GET(req('/api/cron/decision-os-activity-ingest?discover=1'))
    const outcome = outcomeOf()
    // (This file's mocks give the league projection no rows, which it reports separately; not a league failure.)
    expect(outcome.errors.filter((e) => /deadline_exceeded/.test(e))).toEqual([])
    expect(outcome.warnings.some((w) => /^1 of 2 leagues failed: .*deadline_exceeded:league_ingest/.test(w))).toBe(true)
  })

  it('every league failing is still an error', async () => {
    prismaMock.league.findMany.mockResolvedValueOnce([leagueRow('A'), leagueRow('B')]).mockResolvedValueOnce([])
    ingestSleeperImportedActivityMock
      .mockRejectedValueOnce(new Error('deadline_exceeded:league_ingest'))
      .mockRejectedValueOnce(new Error('deadline_exceeded:league_ingest'))
    await GET(req('/api/cron/decision-os-activity-ingest?discover=1'))
    expect(outcomeOf().errors.filter((e) => /deadline_exceeded/.test(e))).toHaveLength(2)
  })
})
