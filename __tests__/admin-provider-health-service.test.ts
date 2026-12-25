import { beforeEach, describe, expect, it, vi } from "vitest"

const prismaMock = vi.hoisted(() => ({
  apiCallLogRecord: {
    groupBy: vi.fn(),
  },
  apiRateLimitRecord: {
    findMany: vi.fn(),
  },
  providerSyncState: {
    findMany: vi.fn(),
  },
  sportsTeam: {
    groupBy: vi.fn(),
    count: vi.fn(),
    findFirst: vi.fn(),
  },
  sportsPlayer: {
    groupBy: vi.fn(),
    count: vi.fn(),
    findFirst: vi.fn(),
  },
  gameSchedule: {
    count: vi.fn(),
    findFirst: vi.fn(),
  },
  sportsGame: {
    groupBy: vi.fn(),
    count: vi.fn(),
    findFirst: vi.fn(),
  },
  sportsInjury: {
    groupBy: vi.fn(),
    count: vi.fn(),
    findFirst: vi.fn(),
  },
  injuryReportRecord: {
    count: vi.fn(),
    findFirst: vi.fn(),
  },
  sportsNews: {
    groupBy: vi.fn(),
    count: vi.fn(),
    findFirst: vi.fn(),
  },
  playerNewsRecord: {
    count: vi.fn(),
    findFirst: vi.fn(),
  },
  playerSeasonStats: {
    count: vi.fn(),
    findFirst: vi.fn(),
  },
  sportsDataCache: {
    count: vi.fn(),
  },
  fantasyStatLine: { count: vi.fn(), findFirst: vi.fn() },
  playerGameStat: { count: vi.fn(), findFirst: vi.fn() },
  aFProjectionSnapshot: { count: vi.fn(), findFirst: vi.fn() },
  fantasyProjection: { count: vi.fn(), findFirst: vi.fn() },
  worldCupTeam: {
    count: vi.fn(),
    findFirst: vi.fn(),
  },
  worldCupOfficialFixture: {
    count: vi.fn(),
    findFirst: vi.fn(),
  },
  worldCupOfficialGroupStanding: {
    count: vi.fn(),
    findFirst: vi.fn(),
  },
  worldCupSyncLog: {
    count: vi.fn(),
  },
}))

vi.mock("@/lib/prisma", () => ({
  prisma: prismaMock,
}))

vi.mock("@/lib/world-cup/live-providers/worldCupLiveProviderRegistry", () => ({
  getWorldCupLiveProviderChain: vi.fn(() => ["api_sports", "thesportsdb", "manual"]),
}))

const ENV_KEYS = [
  "WORLD_CUP_DATA_PROVIDER",
  "API_SPORTS_KEY",
  "API_FOOTBALL_KEY",
  "APISPORTS_FOOTBALL_KEY",
  "RAPIDAPI_KEY",
  "API_FOOTBALL_WORLD_CUP_LEAGUE_ID",
  "WORLD_CUP_CRON_SECRET",
  "SPORTSDATA_API_KEY",
  "ROLLING_INSIGHTS_API_KEY",
  "ROLLING_INSIGHTS_CLIENT_ID",
  "ROLLING_INSIGHTS_CLIENT_SECRET",
  "CLEARSPORTS_API_KEY",
  "CLEARSPORTS_API_BASE",
  "THESPORTSDB_API_KEY",
  "THESPORTSDB_NCAAF_LEAGUE_ID",
  "THESPORTSDB_NCAAM_LEAGUE_ID",
  "THESPORTSDB_SOCCER_LEAGUE_ID",
  "CFBD_API_KEY",
  "CFBD_KEY",
  "NEWS_API_KEY",
  "NEWSAPI_KEY",
  "OPENAI_API_KEY",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "CLOUDINARY_CLOUD_NAME",
  "CLOUDINARY_API_KEY",
  "CLOUDINARY_API_SECRET",
  "KLIPY_API_KEY",
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "TWILIO_VERIFY_SERVICE_SID",
  "NEXT_PUBLIC_GTM_ID",
  "NEXT_PUBLIC_GA_MEASUREMENT_ID",
  "META_PIXEL_ID",
  "NEXT_PUBLIC_META_PIXEL_ID",
  "NEXT_PUBLIC_ANALYTICS_ENABLED",
]

function resetEnv() {
  for (const key of ENV_KEYS) {
    delete process.env[key]
  }
}

function primeEmptyDb() {
  prismaMock.apiCallLogRecord.groupBy.mockResolvedValue([])
  prismaMock.apiRateLimitRecord.findMany.mockResolvedValue([])
  prismaMock.providerSyncState.findMany.mockResolvedValue([])
  prismaMock.sportsTeam.groupBy.mockResolvedValue([])
  prismaMock.sportsTeam.count.mockResolvedValue(0)
  prismaMock.sportsTeam.findFirst.mockResolvedValue(null)
  prismaMock.sportsPlayer.groupBy.mockResolvedValue([])
  prismaMock.sportsPlayer.count.mockResolvedValue(0)
  prismaMock.sportsPlayer.findFirst.mockResolvedValue(null)
  prismaMock.gameSchedule.count.mockResolvedValue(0)
  prismaMock.gameSchedule.findFirst.mockResolvedValue(null)
  prismaMock.sportsGame.groupBy.mockResolvedValue([])
  prismaMock.sportsGame.count.mockResolvedValue(0)
  prismaMock.sportsGame.findFirst.mockResolvedValue(null)
  prismaMock.sportsInjury.groupBy.mockResolvedValue([])
  prismaMock.sportsInjury.count.mockResolvedValue(0)
  prismaMock.sportsInjury.findFirst.mockResolvedValue(null)
  prismaMock.injuryReportRecord.count.mockResolvedValue(0)
  prismaMock.injuryReportRecord.findFirst.mockResolvedValue(null)
  prismaMock.sportsNews.groupBy.mockResolvedValue([])
  prismaMock.sportsNews.count.mockResolvedValue(0)
  prismaMock.sportsNews.findFirst.mockResolvedValue(null)
  prismaMock.playerNewsRecord.count.mockResolvedValue(0)
  prismaMock.playerNewsRecord.findFirst.mockResolvedValue(null)
  prismaMock.playerSeasonStats.count.mockResolvedValue(0)
  prismaMock.playerSeasonStats.findFirst.mockResolvedValue(null)
  prismaMock.sportsDataCache.count.mockResolvedValue(0)
  prismaMock.worldCupTeam.count.mockResolvedValue(0)
  prismaMock.worldCupTeam.findFirst.mockResolvedValue(null)
  prismaMock.worldCupOfficialFixture.count.mockResolvedValue(0)
  prismaMock.worldCupOfficialFixture.findFirst.mockResolvedValue(null)
  prismaMock.worldCupOfficialGroupStanding.count.mockResolvedValue(0)
  prismaMock.worldCupOfficialGroupStanding.findFirst.mockResolvedValue(null)
  prismaMock.worldCupSyncLog.count.mockResolvedValue(0)
}

describe("AdminProviderHealthService", () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    resetEnv()
    primeEmptyDb()
  })

  it("summarizes provider readiness without calling external APIs", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    const { getAdminProviderHealthRows } = await import("@/lib/admin-dashboard/AdminProviderHealthService")

    const rows = await getAdminProviderHealthRows()

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(rows.find((row) => row.id === "api_football_world_cup")).toMatchObject({
      status: "missing_env",
      configured: false,
    })
    expect(rows.find((row) => row.id === "sportsdata_world_cup")).toMatchObject({
      status: "disabled",
      configured: false,
    })
    expect(rows.find((row) => row.id === "sleeper")).toMatchObject({
      status: "public_fallback",
      configured: true,
    })
    fetchSpy.mockRestore()
  })

  it("sportsdata scaffold warns only when it is the selected World Cup provider", async () => {
    process.env.WORLD_CUP_DATA_PROVIDER = "sportsdata"
    const { getAdminProviderHealthRows } = await import("@/lib/admin-dashboard/AdminProviderHealthService")

    const rows = await getAdminProviderHealthRows()

    expect(rows.find((row) => row.id === "sportsdata_world_cup")).toMatchObject({ status: "scaffold_only" })
  })

  it("analytics: the GTM container alone counts as configured (production carries no pixel env vars)", async () => {
    process.env.NEXT_PUBLIC_GTM_ID = "GTM-TEST123"
    const { getAdminProviderHealthRows } = await import("@/lib/admin-dashboard/AdminProviderHealthService")

    const rows = await getAdminProviderHealthRows()

    expect(rows.find((row) => row.id === "analytics")).toMatchObject({ status: "configured", configured: true })
  })

  it("analytics: no tag env var at all is still missing_env", async () => {
    const { getAdminProviderHealthRows } = await import("@/lib/admin-dashboard/AdminProviderHealthService")

    const rows = await getAdminProviderHealthRows()

    expect(rows.find((row) => row.id === "analytics")).toMatchObject({ status: "missing_env", configured: false })
  })

  it("analytics: NEXT_PUBLIC_ANALYTICS_ENABLED=false reports disabled, not a fault", async () => {
    process.env.NEXT_PUBLIC_ANALYTICS_ENABLED = "false"
    const { getAdminProviderHealthRows } = await import("@/lib/admin-dashboard/AdminProviderHealthService")

    const rows = await getAdminProviderHealthRows()

    expect(rows.find((row) => row.id === "analytics")).toMatchObject({ status: "disabled" })
  })

  it("reports configured World Cup provider, request telemetry, rate window, and sync errors", async () => {
    process.env.WORLD_CUP_DATA_PROVIDER = "apifootball"
    process.env.API_SPORTS_KEY = "test-key"
    process.env.API_FOOTBALL_WORLD_CUP_LEAGUE_ID = "1"
    process.env.WORLD_CUP_CRON_SECRET = "cron-secret"

    const syncAt = new Date("2026-06-04T12:00:00.000Z")
    prismaMock.apiCallLogRecord.groupBy.mockResolvedValue([
      {
        provider: "api_sports",
        _count: { _all: 3 },
        _avg: { latencyMs: 123.4 },
      },
    ])
    prismaMock.apiRateLimitRecord.findMany.mockResolvedValue([
      {
        provider: "api_sports",
        callsMade: 3,
        callsLimit: 7500,
        windowEnd: syncAt,
      },
    ])
    prismaMock.providerSyncState.findMany.mockResolvedValue([
      {
        provider: "api_sports",
        lastCompletedAt: syncAt,
        lastSuccessAt: syncAt,
        lastErrorAt: null,
        lastError: null,
        recordsImported: 12,
        recordsUpdated: 4,
        recordsSkipped: 0,
        updatedAt: syncAt,
      },
    ])
    prismaMock.worldCupTeam.count.mockResolvedValue(48)
    prismaMock.worldCupOfficialFixture.count.mockResolvedValue(104)
    prismaMock.worldCupOfficialGroupStanding.count.mockResolvedValue(48)

    const { getAdminProviderHealthRows } = await import("@/lib/admin-dashboard/AdminProviderHealthService")
    const rows = await getAdminProviderHealthRows()
    const worldCup = rows.find((row) => row.id === "api_football_world_cup")

    expect(worldCup).toMatchObject({
      status: "configured",
      configured: true,
      requestCount24h: 3,
      avgLatencyMs24h: 123,
      rateLimit: "3/7500 calls this window",
      importedRows: 200,
      lastSyncAt: syncAt.toISOString(),
    })
  })

  it("THE ACTUAL BUG: a configured provider whose last sync attempt errored escalates to configured_failing", async () => {
    // Same env as the "reports configured World Cup provider" case above, but the sync row's
    // most recent attempt errored instead of succeeding. Before this fix, statusFromConfig was
    // always called with no knowledge of syncSummary (only providerRow looks that up), so this
    // stayed "configured" forever and PROVIDER_FAULT.configured_failing could never fire.
    process.env.WORLD_CUP_DATA_PROVIDER = "apifootball"
    process.env.API_SPORTS_KEY = "test-key"
    process.env.API_FOOTBALL_WORLD_CUP_LEAGUE_ID = "1"
    process.env.WORLD_CUP_CRON_SECRET = "cron-secret"

    const syncAt = new Date("2026-09-03T12:00:00.000Z")
    prismaMock.providerSyncState.findMany.mockResolvedValue([
      {
        provider: "api_sports",
        lastCompletedAt: syncAt,
        lastSuccessAt: null,
        lastErrorAt: syncAt,
        lastError: "401 Unauthorized: API key revoked",
        recordsImported: 0,
        recordsUpdated: 0,
        recordsSkipped: 0,
        updatedAt: syncAt,
      },
    ])
    prismaMock.worldCupTeam.count.mockResolvedValue(48)
    prismaMock.worldCupOfficialFixture.count.mockResolvedValue(104)
    prismaMock.worldCupOfficialGroupStanding.count.mockResolvedValue(48)

    const { getAdminProviderHealthRows } = await import("@/lib/admin-dashboard/AdminProviderHealthService")
    const rows = await getAdminProviderHealthRows()
    const worldCup = rows.find((row) => row.id === "api_football_world_cup")

    expect(worldCup).toMatchObject({
      status: "configured_failing",
      configured: true,
      lastError: "401 Unauthorized: API key revoked",
    })
  })

  it("does not escalate a provider that is not_production_ready even if its sync last errored", async () => {
    // A row with its own more specific fault (here: World Cup configured but not fully
    // production-ready) keeps that status -- a sync-error escalation only applies to a plain
    // "configured" row, so it cannot mask or override a status with its own distinct meaning.
    process.env.WORLD_CUP_DATA_PROVIDER = "apifootball"
    process.env.API_SPORTS_KEY = "test-key"
    // Deliberately omit API_FOOTBALL_WORLD_CUP_LEAGUE_ID / WORLD_CUP_CRON_SECRET so
    // apiFootballWorldCupProductionReady is false while apiFootballWorldCupKeyConfigured is true.

    const syncAt = new Date("2026-09-03T12:00:00.000Z")
    prismaMock.providerSyncState.findMany.mockResolvedValue([
      {
        provider: "api_sports",
        lastCompletedAt: syncAt,
        lastSuccessAt: null,
        lastErrorAt: syncAt,
        lastError: "some stale error",
        recordsImported: 0,
        recordsUpdated: 0,
        recordsSkipped: 0,
        updatedAt: syncAt,
      },
    ])

    const { getAdminProviderHealthRows } = await import("@/lib/admin-dashboard/AdminProviderHealthService")
    const rows = await getAdminProviderHealthRows()
    const worldCup = rows.find((row) => row.id === "api_football_world_cup")

    expect(worldCup?.status).toBe("not_production_ready")
  })

  it("reports per-sport import reliability from Neon tables without provider calls", async () => {
    process.env.WORLD_CUP_DATA_PROVIDER = "apifootball"
    process.env.API_SPORTS_KEY = "test-key"
    process.env.API_FOOTBALL_WORLD_CUP_LEAGUE_ID = "1"
    process.env.WORLD_CUP_CRON_SECRET = "cron-secret"
    process.env.CFBD_API_KEY = "cfbd-key"
    process.env.NEWS_API_KEY = "news-key"
    process.env.OPENAI_API_KEY = "openai-key"

    const fetchSpy = vi.spyOn(globalThis, "fetch")
    const syncAt = new Date("2026-06-04T12:00:00.000Z")
    prismaMock.worldCupTeam.count.mockResolvedValue(48)
    prismaMock.worldCupOfficialFixture.count.mockResolvedValue(104)
    prismaMock.worldCupOfficialGroupStanding.count.mockResolvedValue(48)
    prismaMock.worldCupTeam.findFirst.mockResolvedValue({ updatedAt: syncAt })
    prismaMock.worldCupOfficialFixture.findFirst.mockResolvedValue({ updatedAt: syncAt })
    prismaMock.worldCupOfficialGroupStanding.findFirst.mockResolvedValue({ updatedAt: syncAt })
    prismaMock.sportsTeam.count.mockImplementation(async ({ where }: { where?: { sport?: string } }) =>
      where?.sport === "NCAAF" ? 134 : 0
    )
    prismaMock.gameSchedule.count.mockImplementation(async ({ where }: { where?: { sportType?: string } }) =>
      where?.sportType === "NCAAF" ? 900 : 0
    )
    prismaMock.sportsNews.count.mockImplementation(async ({ where }: { where?: { sport?: string } }) =>
      where?.sport === "NCAAF" ? 12 : 0
    )

    const { getAdminPerSportDataReliabilityRows } = await import("@/lib/admin-dashboard/AdminProviderHealthService")
    const rows = await getAdminPerSportDataReliabilityRows()

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(rows.map((row) => row.id)).toEqual([
      "world-cup",
      "nfl",
      "mlb",
      "nba",
      "nhl",
      "ncaaf",
      "ncaab",
      "soccer",
    ])
    expect(rows.find((row) => row.id === "world-cup")).toMatchObject({
      counts: {
        teams: 48,
        schedules: 104,
        standings: 48,
      },
      configuredProviders: expect.arrayContaining(["API-Football", "OpenAI"]),
    })
    expect(rows.find((row) => row.id === "ncaaf")).toMatchObject({
      counts: {
        teams: 134,
        schedules: 900,
        news: 12,
      },
      configuredProviders: expect.arrayContaining(["CFBD", "NewsAPI", "OpenAI"]),
    })
    fetchSpy.mockRestore()
  })

  it("counts schedules, player stats and projections from the tables their writers actually use", async () => {
    // TheSportsDB import-schedules writes SportsGame, not game_schedules.
    prismaMock.sportsGame.count.mockImplementation(async ({ where }: { where?: { sport?: string; source?: unknown } }) =>
      where?.sport === "MLB" && !where?.source ? 2430 : where?.sport === "NFL" && !where?.source ? 272 : 0
    )
    // NFL holds the same games in both tables; the figure must not double.
    prismaMock.gameSchedule.count.mockImplementation(async ({ where }: { where?: { sportType?: string } }) =>
      where?.sportType === "NFL" ? 272 : 0
    )
    // CFBD stat imports write fantasy_stat_lines; the RI /live sweep writes player_game_stats.
    prismaMock.fantasyStatLine.count.mockImplementation(async ({ where }: { where?: { sport?: string } }) =>
      where?.sport === "NCAAF" ? 13433 : 0
    )
    prismaMock.playerGameStat.count.mockImplementation(async ({ where }: { where?: { sportType?: string } }) =>
      where?.sportType === "SOCCER" ? 800 : 0
    )
    prismaMock.aFProjectionSnapshot.count.mockImplementation(async ({ where }: { where?: { sport?: string } }) =>
      where?.sport === "NFL" ? 4000 : 0
    )
    prismaMock.fantasyProjection.count.mockImplementation(async ({ where }: { where?: { sport?: string } }) =>
      where?.sport === "NFL" ? 200 : 0
    )

    const { getAdminPerSportDataReliabilityRows } = await import("@/lib/admin-dashboard/AdminProviderHealthService")
    const rows = await getAdminPerSportDataReliabilityRows()
    const byId = (id: string) => rows.find((row) => row.id === id)

    expect(byId("mlb")?.counts.schedules).toBe(2430)
    expect(byId("nfl")?.counts.schedules).toBe(272)
    expect(byId("ncaaf")?.counts.playerStats).toBe(13433)
    expect(byId("soccer")?.counts.playerStats).toBe(800)
    expect(byId("nfl")?.counts.projections).toBe(4200)
  })

  /*
   * 🛑 SportsDataCache HOLDS MILLIONS OF ROWS. A `contains` filter, or a count with no filter,
   * reads all of it. On 2026-12-25 one /admin load made nine such reads and took 26 seconds.
   */
  describe("sports cache counts", () => {
    type KeyFilter = { startsWith?: string; contains?: string }
    type CacheWhere = { cacheKey?: KeyFilter; OR?: Array<{ cacheKey: KeyFilter }> }
    const filtersOf = (where?: CacheWhere): KeyFilter[] =>
      where?.OR ? where.OR.map((o) => o.cacheKey) : where?.cacheKey ? [where.cacheKey] : []

    async function loadBoth() {
      const service = await import("@/lib/admin-dashboard/AdminProviderHealthService")
      return {
        sports: await service.getAdminPerSportDataReliabilityRows(),
        providers: await service.getAdminProviderHealthRows(),
      }
    }

    it("looks keys up by prefix and never reads the whole table", async () => {
      await loadBoth()
      const wheres = prismaMock.sportsDataCache.count.mock.calls.map(([args]) => (args as { where?: CacheWhere } | undefined)?.where)

      expect(wheres.length).toBeGreaterThanOrEqual(14) // seven sports and seven providers
      for (const where of wheres) {
        const filters = filtersOf(where)
        expect(filters.length, "a count with no key filter reads every row").toBeGreaterThan(0)
        for (const filter of filters) {
          expect(filter).toEqual({ startsWith: expect.stringMatching(/^[A-Za-z_]+(:|$)/) })
        }
      }
    })

    it("still counts the keys the writers store", async () => {
      const keys = [
        "NFL:standings:2026:KC",
        "NFL:standings:2026:BUF",
        "NCAAF:standings:2026:UGA",
        "soccer:standings:2026:39:42",
        "thesportsdb:epl:1",
        "thesportsdb:epl:2",
        "thesportsdb:epl:3",
        "espn:scoreboard:nfl",
        "unrelated:key",
      ]
      prismaMock.sportsDataCache.count.mockImplementation(async (args?: { where?: CacheWhere }) => {
        const filters = filtersOf(args?.where)
        const hit = (key: string, f: KeyFilter) =>
          f.startsWith !== undefined ? key.startsWith(f.startsWith) : key.includes(f.contains ?? "")
        return keys.filter((key) => filters.length === 0 || filters.some((f) => hit(key, f))).length
      })

      const { sports, providers } = await loadBoth()
      const standings = Object.fromEntries(sports.map((row) => [row.id, row.counts.standings]))
      expect(standings).toMatchObject({ nfl: 2, ncaaf: 1, soccer: 1, mlb: 0, nba: 0, nhl: 0, ncaab: 0 })
      expect(providers.find((row) => row.id === "thesportsdb")?.importedRows).toBe(3)
    })
  })
})
