import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { RosterTemplateDto, RosterTemplateSlotDto } from '@/lib/multi-sport/RosterTemplateService'
import {
  allowedPlayerPositionsFromTemplate,
  starterEligiblePlayerPositionsFromTemplate,
  type EffectiveLeagueRosterTemplate,
} from '@/lib/league/getEffectiveLeagueRosterTemplate'
import { emptyNflDraftProjectionSplits } from '@/lib/draft/analytics/nfl-draft-pool-projection-splits'
import { collegePoolSize, normalizeDraftPoolNameForDedupe } from '@/lib/draft-room/getResolvedDraftPoolForLeague'

const hm = vi.hoisted(() => ({
  leagueFindUnique: vi.fn(),
  draftSessionFindUnique: vi.fn(),
  playerAnalyticsFindMany: vi.fn(),
  devyPlayerFindMany: vi.fn(),
  devyRightsFindMany: vi.fn(),
  playerIdentityFindMany: vi.fn(),
  getLiveADP: vi.fn(),
  getPlayerPoolForLeague: vi.fn(),
  loadRollingInsightsSeasonByDraftPoolKey: vi.fn(),
  loadRollingInsightsStatsDetailByPlayerIds: vi.fn(),
  adpDataFindFirst: vi.fn(),
  adpDataFindMany: vi.fn(),
  listInjuryFacts: vi.fn(),
  playerSeasonStatsFindMany: vi.fn(),
  sportsPlayerFindMany: vi.fn(),
  loadDevySchoolConferences: vi.fn(),
  isDevyLeague: vi.fn(),
}))

vi.mock('@/lib/injuries/injuryReadPort', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  listInjuryFacts: (...a: unknown[]) => hm.listInjuryFacts(...a),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: hm.leagueFindUnique },
    draftSession: { findUnique: hm.draftSessionFindUnique, findFirst: hm.draftSessionFindUnique },
    playerAnalyticsSnapshot: { findMany: hm.playerAnalyticsFindMany },
    devyPlayer: { findMany: hm.devyPlayerFindMany },
    devyRights: { findMany: (...args: unknown[]) => hm.devyRightsFindMany(...args) },
    playerIdentityMap: { findMany: (...args: unknown[]) => hm.playerIdentityFindMany(...args) },
    injuryReportRecord: { findMany: vi.fn().mockResolvedValue([]) },
    sportsPlayer: { findMany: hm.sportsPlayerFindMany },
    sportsPlayerRecord: { findMany: vi.fn().mockResolvedValue([]) },
    adpDataRecord: {
      findFirst: (...args: unknown[]) => hm.adpDataFindFirst(...args),
      findMany: (...args: unknown[]) => hm.adpDataFindMany(...args),
    },
    allFantasyAdpSnapshot: { findMany: vi.fn().mockResolvedValue([]) },
    playerSeasonStats: { findMany: (...args: unknown[]) => hm.playerSeasonStatsFindMany(...args) },
    // A follow-up board (rookie, supplemental) reads the league's current rosters; none here.
    redraftSeason: { findFirst: vi.fn().mockResolvedValue(null) },
    redraftRosterPlayer: { findMany: vi.fn().mockResolvedValue([]) },
  },
}))

vi.mock('@/lib/adp-data', () => ({
  getLiveADP: hm.getLiveADP,
}))

vi.mock('@/lib/sport-teams/SportPlayerPoolResolver', () => ({
  getPlayerPoolForLeague: hm.getPlayerPoolForLeague,
}))

// The devy school → conference map is a DB read; the scope rule itself (devySchoolsInScope) stays real.
vi.mock('@/lib/college/devySchoolConferences', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  loadDevySchoolConferences: (...a: unknown[]) => hm.loadDevySchoolConferences(...a),
}))

// The usage depth index is a DB read; its matching (usageForSchool) stays real.
vi.mock('@/lib/college/usageDepthStore', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  loadUsageDepthIndex: async () => ({
    bySchool: new Map([['texas', { games: 4, byStat: { att: [], car: [], rec: [{ name: 'Cam Coleman', nameKey: 'camcoleman', rank: 1, total: 24, share: 0.3, perGame: 6 }] } }]]),
    riToCfbd: new Map(),
  }),
}))

vi.mock('@/lib/devy', () => ({
  isDevyLeague: (...a: unknown[]) => hm.isDevyLeague(...a),
  getPromotedProPlayerIdsExcludedFromRookiePool: vi.fn().mockResolvedValue(new Set()),
}))

vi.mock('@/lib/merged-devy-c2c', () => ({
  isC2CLeague: vi.fn().mockResolvedValue(false),
  getC2CPromotedProPlayerIdsExcludedFromRookiePool: vi.fn().mockResolvedValue(new Set()),
}))

vi.mock('@/lib/draft/analytics/nfl-rolling-insights-draft-analytics', () => ({
  defaultNflPlayerStatsSeason: vi.fn(() => '2024'),
  loadRollingInsightsSeasonByDraftPoolKey: (...args: unknown[]) => hm.loadRollingInsightsSeasonByDraftPoolKey(...args),
  loadRollingInsightsStatsDetailByPlayerIds: (...args: unknown[]) =>
    hm.loadRollingInsightsStatsDetailByPlayerIds(...args),
  loadPlayerSeasonStatsFallback: vi.fn().mockResolvedValue({
    seasonByPoolKey: new Map(),
    diagnostics: { exactIdHits: 0, namePositionHits: 0, ambiguousSkips: 0, misses: 0 },
  }),
  resolveNflDraftPoolAnalytics: vi.fn(() => ({
    fantasyPointsPerGame: null,
    lifetimeValue: null,
    primarySource: 'snapshot' as const,
  })),
}))

function slot(
  slotName: string,
  allowedPositions: string[],
  starterCount: number,
  benchCount: number,
  slotOrder: number,
  isFlexibleSlot = false,
): RosterTemplateSlotDto {
  return {
    slotName,
    allowedPositions,
    starterCount,
    benchCount,
    reserveCount: 0,
    taxiCount: 0,
    devyCount: 0,
    isFlexibleSlot,
    slotOrder,
  }
}

/** Starters include no K; BN may list K for bench-only eligibility. */
function nflTemplateNoKStarters(): RosterTemplateDto {
  return {
    templateId: 'unit-no-k',
    sportType: 'NFL',
    name: 'Unit no K starters',
    formatType: 'REDRAFT',
    slots: [
      slot('QB', ['QB'], 1, 0, 1),
      slot('RB', ['RB'], 2, 0, 2),
      slot('WR', ['WR'], 2, 0, 3),
      slot('TE', ['TE'], 1, 0, 4),
      slot('FLEX', ['RB', 'WR', 'TE'], 1, 0, 5, true),
      slot('DST', ['DST', 'DEF'], 1, 0, 6),
      slot('BN', ['QB', 'RB', 'WR', 'TE', 'K', 'DST'], 0, 6, 7),
    ],
  }
}

function effectiveNflNoK(overrides: Partial<EffectiveLeagueRosterTemplate> = {}): EffectiveLeagueRosterTemplate {
  const template = nflTemplateNoKStarters()
  return {
    leagueId: 'league-unit',
    sport: 'NFL',
    formatType: 'REDRAFT',
    leagueVariant: null,
    idpEnabled: false,
    template,
    allowedPositions: allowedPlayerPositionsFromTemplate(template),
    starterEligiblePositions: starterEligiblePlayerPositionsFromTemplate(template),
    flexSlotNames: ['FLEX'],
    superflexSlotNames: [],
    hasPersistedRosterSchema: true,
    ...overrides,
  }
}

async function loadPool() {
  const mod = await import('@/lib/draft-room/getResolvedDraftPoolForLeague')
  return mod.getResolvedDraftPoolForLeague
}

describe('normalizeDraftPoolNameForDedupe', () => {
  it('matches drafted-name Sets', () => {
    expect(normalizeDraftPoolNameForDedupe('  Patrick Mahomes ')).toBe('patrick mahomes')
    expect(normalizeDraftPoolNameForDedupe('Star Rb')).toBe('star rb')
  })
})

describe('getResolvedDraftPoolForLeague', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    hm.sportsPlayerFindMany.mockResolvedValue([])
    hm.listInjuryFacts.mockResolvedValue({ facts: [], newestFetchedAt: null, feedStale: false, coverage: { sourceAvailable: true, reason: null } })
    hm.leagueFindUnique.mockResolvedValue({
      sport: 'NFL',
      leagueVariant: null,
      settings: {},
      starters: [{ slot: 'QB' }],
      leagueSettings: { draftType: 'snake' },
    })
    hm.draftSessionFindUnique.mockResolvedValue({
      devyConfig: null,
      c2cConfig: null,
      keeperSelections: null,
      draftType: 'snake',
    })
    hm.playerAnalyticsFindMany.mockResolvedValue([])
    hm.devyPlayerFindMany.mockResolvedValue([])
    hm.devyRightsFindMany.mockResolvedValue([])
    hm.playerIdentityFindMany.mockResolvedValue([])
    hm.isDevyLeague.mockResolvedValue(false)
    hm.loadDevySchoolConferences.mockResolvedValue(new Map())
    hm.loadRollingInsightsSeasonByDraftPoolKey.mockResolvedValue({
      identityByPoolKey: new Map(),
      riSeasonByPlayerId: new Map(),
    })
    hm.loadRollingInsightsStatsDetailByPlayerIds.mockResolvedValue(new Map())
    hm.adpDataFindFirst.mockResolvedValue(null)
    hm.adpDataFindMany.mockResolvedValue([])
    hm.playerSeasonStatsFindMany.mockResolvedValue([])
  })

  /*
   * A devy league can limit its college players to chosen conferences (2026-11-25). The college read asks
   * for in-scope schools only, so the take limit fills from them; pros are untouched.
   */
  it('devy: reads only in-scope schools for the college pool, and every school without a scope', async () => {
    const schools = new Map([['Alabama', 'Southeastern Conference'], ['Ohio State', 'Big Ten Conference'], ['Boise State', 'Pac-12 Conference'], ['Notre Dame', 'Independent']])
    hm.loadDevySchoolConferences.mockResolvedValue(schools)
    hm.isDevyLeague.mockResolvedValue(true)
    hm.getLiveADP.mockResolvedValue([])
    hm.getPlayerPoolForLeague.mockResolvedValue([])
    hm.draftSessionFindUnique.mockResolvedValue({ devyConfig: { enabled: true, devyRounds: [1] }, c2cConfig: null, keeperSelections: null, draftType: 'snake' })
    // The college pool read (eligible devy players); later reads, such as graduated players, are not it.
    const collegeWhere = () =>
      hm.devyPlayerFindMany.mock.calls.map((c) => (c[0] as { where: Record<string, unknown> }).where).find((w) => w?.devyEligible === true)

    hm.leagueFindUnique.mockResolvedValue({ sport: 'NFL', leagueVariant: 'devy_dynasty', settings: { collegeConferenceScope: { preset: 'power' } }, starters: [{ slot: 'QB' }], leagueSettings: { draftType: 'snake' } })
    hm.devyPlayerFindMany.mockImplementation(async (args: { where?: { devyEligible?: boolean } }) =>
      args?.where?.devyEligible
        ? [{ id: 'devy-1', name: 'Cam Coleman', position: 'WR', school: 'Texas', devyAdp: 3, transferStatus: true, transferFromSchool: 'Auburn', transferToSchool: 'Texas', transferEligibility: 'Immediate' }]
        : [])
    let getResolvedDraftPoolForLeague = await loadPool()
    const scoped = await getResolvedDraftPoolForLeague('league-unit', { effectiveLeagueTemplate: effectiveNflNoK() })
    expect(hm.devyPlayerFindMany).toHaveBeenCalled()
    // The college player's portal move rides along to his card (lib/devy/portalMoves.ts).
    const coleman = scoped.entries.find((e) => e.name === 'Cam Coleman') as { transferNote?: string | null } | undefined
    expect(coleman?.transferNote).toMatch(/^Transferred from Auburn to Texas \(\d{4} portal\), eligible right away$/)
    // And his place at his school by usage (lib/college/usageDepth.ts): college football has no published chart.
    expect((coleman as { depthNote?: string | null } | undefined)?.depthNote).toBe('1st at Texas in catches, last 4 games (6 a game, 30%)')
    expect(collegeWhere()?.school).toEqual({ in: ['Alabama', 'Ohio State', 'Notre Dame'] })
    expect(collegeWhere()?.sport).toBe('NCAAF')

    // Control: the same league with no scope reads every school.
    hm.devyPlayerFindMany.mockClear()
    hm.leagueFindUnique.mockResolvedValue({ sport: 'NFL', leagueVariant: 'devy_dynasty', settings: {}, starters: [{ slot: 'QB' }], leagueSettings: { draftType: 'snake' } })
    getResolvedDraftPoolForLeague = await loadPool()
    await getResolvedDraftPoolForLeague('league-unit', { effectiveLeagueTemplate: effectiveNflNoK() })
    expect(hm.devyPlayerFindMany).toHaveBeenCalled()
    expect(collegeWhere()).not.toHaveProperty('school')
  })

  it('returns empty pool when roster schema is not persisted', async () => {
    const getResolvedDraftPoolForLeague = await loadPool()
    const res = await getResolvedDraftPoolForLeague('league-unit', {
      effectiveLeagueTemplate: {
        sport: 'NFL',
        hasPersistedRosterSchema: false,
        idpEnabled: false,
      } as EffectiveLeagueRosterTemplate,
    })
    expect(res.rosterConfigurationIncomplete).toBe(true)
    expect(res.entries).toEqual([])
    expect(res.count).toBe(0)
    expect(hm.leagueFindUnique).not.toHaveBeenCalled()
  })

  it('restores the 2027 NFL draft pool only after roster settings are saved', async () => {
    const resolve = await loadPool()
    const leagueId = 'league-unit'
    hm.leagueFindUnique.mockResolvedValue({
      sport: 'NFL', season: 2027, isDynasty: true, leagueType: 'dynasty', settings: {},
      starters: [{ slot: 'QB' }], leagueSettings: { draftType: 'snake' },
    })
    hm.getLiveADP.mockResolvedValue([{ name: 'Patrick Mahomes', position: 'QB', team: 'KC', adp: 1 }])
    hm.getPlayerPoolForLeague.mockResolvedValue([{
      full_name: 'Patrick Mahomes', position: 'QB', team_abbreviation: 'KC',
      external_source_id: 'qb-1', secondary_positions: [],
    }])
    const blocked = await resolve(leagueId, {
      effectiveLeagueTemplate: effectiveNflNoK({ hasPersistedRosterSchema: false }),
    })
    expect(blocked).toMatchObject({ rosterConfigurationIncomplete: true, entries: [], count: 0 })
    expect(hm.getPlayerPoolForLeague).not.toHaveBeenCalled()
    const repaired = await resolve(leagueId, { effectiveLeagueTemplate: effectiveNflNoK() })
    expect(repaired.rosterConfigurationIncomplete).toBe(false)
    expect(repaired.entries.some(entry => entry.name === 'Patrick Mahomes')).toBe(true)
  })

  it('excludes K/PK when kicker is not starter-eligible', async () => {
    const starters = starterEligiblePlayerPositionsFromTemplate(nflTemplateNoKStarters())
    expect(starters.has('K')).toBe(false)

    const getResolvedDraftPoolForLeague = await loadPool()
    hm.getLiveADP.mockResolvedValue([
      { name: 'Justin Tucker', position: 'PK', team: 'BAL', adp: 1, bye: 8 },
      { name: 'Nick Chubb', position: 'RB', team: 'CLE', adp: 2, bye: 9 },
    ])
    hm.getPlayerPoolForLeague.mockResolvedValue([
      {
        full_name: 'Justin Tucker',
        position: 'K',
        team_abbreviation: 'BAL',
        external_source_id: 'k-1',
        injury_status: null,
        secondary_positions: [],
        image_url: null,
        player_id: null,
        status: null,
        age: null,
      },
      {
        full_name: 'Nick Chubb',
        position: 'RB',
        team_abbreviation: 'CLE',
        external_source_id: 'rb-1',
        injury_status: null,
        secondary_positions: [],
        image_url: null,
        player_id: null,
        status: null,
        age: null,
      },
    ])

    const res = await getResolvedDraftPoolForLeague('league-unit', {
      effectiveLeagueTemplate: effectiveNflNoK(),
    })

    expect(res.rosterConfigurationIncomplete).toBe(false)
    const names = res.entries.map((e) => e.name.toLowerCase())
    expect(names.some((n) => n.includes('tucker'))).toBe(false)
    expect(names.some((n) => n.includes('chubb'))).toBe(true)
    for (const e of res.entries) {
      const pos = String(e.position ?? e.display?.metadata?.position ?? '').toUpperCase()
      expect(pos === 'K' || pos === 'PK').toBe(false)
    }
  })

  /*
   * 🛑 The name-only fallback bound a lone namesake (2026-10-11): with only the Browns' LB Justin
   * Jefferson on the report, the Vikings WR's board badge read the LB's Out. The feed's full team name
   * also never matched the pool's code, so EVERY NFL badge came through that fallback.
   */
  it("a namesake's injury on another club never lands on a draft-board player", async () => {
    const getResolvedDraftPoolForLeague = await loadPool()
    const fact = (team: string) => ({
      playerName: 'Justin Jefferson', team, position: null, status: 'Out', type: 'Hamstring', description: null,
      date: new Date(), week: null, source: 'espn', fetchedAt: new Date(), reportedAt: new Date(), ageHours: 1, fetchAgeHours: 1, stale: false, id: 'i1',
    })
    hm.getLiveADP.mockResolvedValue([{ name: 'Justin Jefferson', position: 'WR', team: 'MIN', adp: 1, bye: 6 }])
    hm.getPlayerPoolForLeague.mockResolvedValue([
      { full_name: 'Justin Jefferson', position: 'WR', team_abbreviation: 'MIN', external_source_id: 'jj', injury_status: null, secondary_positions: [], image_url: null, player_id: null, status: null, age: null },
    ])
    const statusOf = async () =>
      (await getResolvedDraftPoolForLeague('league-unit', { effectiveLeagueTemplate: effectiveNflNoK() })).entries.find((e) =>
        e.name.toLowerCase().includes('jefferson'),
      )?.injuryStatus ?? null

    hm.listInjuryFacts.mockResolvedValue({ facts: [fact('Cleveland Browns')], newestFetchedAt: new Date(), feedStale: false, coverage: { sourceAvailable: true, reason: null } })
    expect(String(await statusOf()).toLowerCase()).not.toContain('out')

    // His own club's row, written with the feed's full name, still binds.
    hm.listInjuryFacts.mockResolvedValue({ facts: [fact('Minnesota Vikings')], newestFetchedAt: new Date(), feedStale: false, coverage: { sourceAvailable: true, reason: null } })
    expect(String(await statusOf()).toLowerCase()).toContain('out')
  })

  it('merges DB pool onto ADP rows preserving ADP order and enriching playerId, sleeperId, imageUrl, and display headshot', async () => {
    const getResolvedDraftPoolForLeague = await loadPool()
    hm.adpDataFindFirst.mockResolvedValue({ season: 2025, week: 1 })
    hm.adpDataFindMany.mockResolvedValue([
      { playerName: 'Merge Adp Star', position: 'RB', team: 'ZZZ', source: 'espn', adp: 1.5 },
      { playerName: 'Later Adp', position: 'WR', team: 'AAA', source: 'espn', adp: 99 },
      { playerName: 'Unverified Prior Seed', position: 'RB', team: 'OLD', source: 'espn', adp: 0.5 },
    ])
    hm.getLiveADP.mockResolvedValue([
      { name: 'Merge Adp Star', position: 'RB', team: 'ZZZ', adp: 1.5, bye: 5 },
      { name: 'Later Adp', position: 'WR', team: 'AAA', adp: 99, bye: 6 },
      { name: 'Unverified Prior Seed', position: 'RB', team: 'OLD', adp: 0.5, bye: 6 },
    ])
    hm.getPlayerPoolForLeague.mockResolvedValue([
      {
        full_name: 'Merge Adp Star',
        position: 'RB',
        team_abbreviation: 'ZZZ',
        external_source_id: 'ext-merge-1',
        injury_status: null,
        secondary_positions: [],
        image_url: 'https://cdn.example/merge.png',
        player_id: 'legacy-merge',
        status: null,
        age: 24,
      },
      { full_name: 'Later Adp', position: 'WR', team_abbreviation: 'AAA', external_source_id: 'ext-later', player_id: 'legacy-later', injury_status: null, secondary_positions: [], image_url: null, status: null, age: 25 },
    ])

    const res = await getResolvedDraftPoolForLeague('league-unit', {
      effectiveLeagueTemplate: effectiveNflNoK(),
      limit: 120,
    })

    expect(res.entries).toHaveLength(2)
    expect(res.entries.some(e => e.name === 'Unverified Prior Seed')).toBe(false)
    const mergeIdx = res.entries.findIndex((e) => e.name === 'Merge Adp Star')
    const laterIdx = res.entries.findIndex((e) => e.name === 'Later Adp')
    expect(mergeIdx).toBeGreaterThanOrEqual(0)
    expect(laterIdx).toBeGreaterThanOrEqual(0)
    expect(mergeIdx).toBeLessThan(laterIdx)

    const merge = res.entries[mergeIdx]!
    expect(merge.adp).toBe(1.5)
    expect(merge.display.playerId).toBe('ext-merge-1')
    expect(merge.display.assets.headshotUrl).toBe('https://cdn.example/merge.png')
    expect(merge.playerId).toBe('ext-merge-1')
  })

  it('NFL: a Rolling Insights number never becomes a playerId — no two players share "19"', async () => {
    // Production 2026-10-06: Goodwin's RI row (sleeper_id null, external 19) and Flacco's
    // Sleeper row (19) were both drafted as "19". Drafting one marked the other taken.
    const getResolvedDraftPoolForLeague = await loadPool()
    hm.getLiveADP.mockResolvedValue([{ name: 'Joe Flacco', position: 'QB', team: 'CIN', adp: 1, bye: 10 }])
    const row = (o: Record<string, unknown>) => ({
      injury_status: null,
      secondary_positions: [],
      image_url: null,
      status: null,
      age: null,
      ...o,
    })
    hm.getPlayerPoolForLeague.mockResolvedValue([
      row({ full_name: 'Joe Flacco', position: 'QB', team_abbreviation: 'CIN', external_source_id: '19', sleeper_id: '19', player_id: 'sp-flacco' }),
      // RI row first, so without the fix it is the one that names Goodwin.
      row({ full_name: 'Marquise Goodwin', position: 'WR', team_abbreviation: 'Miami Dolphins', external_source_id: '19', sleeper_id: null, player_id: 'sp-goodwin-ri' }),
      row({ full_name: 'Marquise Goodwin', position: 'WR', team_abbreviation: 'CLE', external_source_id: '1346', sleeper_id: '1346', player_id: 'sp-goodwin' }),
      // RI-only, no Sleeper sibling: falls back to the internal id, never the bare number.
      row({ full_name: 'Arian Foster', position: 'RB', team_abbreviation: 'Miami Dolphins', external_source_id: '71', sleeper_id: null, player_id: 'sp-foster' }),
      // Two Sleeper ids for one name+position are two men: an RI row for that name borrows neither.
      // The mocked pool is the verified current roster: each distinct identity must survive, and the RI row must borrow neither Sleeper id.
      row({ full_name: 'Mike Williams', position: 'WR', team_abbreviation: 'Pittsburgh Steelers', external_source_id: '61', sleeper_id: null, player_id: 'sp-mw-ri' }),
      row({ full_name: 'Mike Williams', position: 'WR', team_abbreviation: 'NYJ', external_source_id: '4068', sleeper_id: '4068', player_id: 'sp-mw1' }),
      row({ full_name: 'Mike Williams', position: 'WR', team_abbreviation: 'TB', external_source_id: '1408', sleeper_id: '1408', player_id: 'sp-mw2' }),
    ])

    const res = await getResolvedDraftPoolForLeague('league-unit', {
      effectiveLeagueTemplate: effectiveNflNoK(),
      limit: 120,
    })

    const idsOf = (name: string) => res.entries.filter((e) => e.name === name).map((e) => e.playerId)
    expect(idsOf('Joe Flacco')).toEqual(['19'])
    expect(idsOf('Marquise Goodwin')).toEqual(['1346'])
    expect(idsOf('Arian Foster')).toEqual(['sp-foster'])
    expect(idsOf('Mike Williams')).toHaveLength(3)
    expect(idsOf('Mike Williams')).toEqual(expect.arrayContaining(['sp-mw-ri', '4068', '1408']))
    const ids = res.entries.map((e) => e.playerId)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).not.toContain('71')
    expect(ids).not.toContain('61')
  })

  it('NFL: the RI fallback is refused even when the RI row is the one enriching an ADP row', async () => {
    const getResolvedDraftPoolForLeague = await loadPool()
    // ADP data so Cardale arrives as an ADP row and the pool rows ENRICH it (not push a new one).
    hm.adpDataFindFirst.mockResolvedValue({ season: 2025, week: 1 })
    hm.adpDataFindMany.mockResolvedValue([{ playerName: 'Cardale Jones', position: 'QB', team: 'LAC', source: 'espn', adp: 1 }])
    hm.getLiveADP.mockResolvedValue([{ name: 'Cardale Jones', position: 'QB', team: 'LAC', adp: 1, bye: 5 }])
    hm.getPlayerPoolForLeague.mockResolvedValue([
      { full_name: 'Cardale Jones', position: 'QB', team_abbreviation: 'LAC', external_source_id: '23', sleeper_id: null, player_id: 'sp-cardale-ri', injury_status: null, secondary_positions: [], image_url: null, status: null, age: null },
      { full_name: 'Cardale Jones', position: 'QB', team_abbreviation: 'Los Angeles Chargers', external_source_id: '3210', sleeper_id: '3210', player_id: 'sp-cardale', injury_status: null, secondary_positions: [], image_url: null, status: null, age: null },
    ])
    const res = await getResolvedDraftPoolForLeague('league-unit', { effectiveLeagueTemplate: effectiveNflNoK(), limit: 120 })
    const cardale = res.entries.filter((e) => e.name === 'Cardale Jones')
    expect(cardale.map((e) => e.playerId)).toEqual(['3210'])
  })

  it('excludes drafted players by normalized name and by player id', async () => {
    const getResolvedDraftPoolForLeague = await loadPool()
    hm.getLiveADP.mockResolvedValue([
      { name: 'Alpha One', position: 'RB', team: 'A', adp: 1, bye: 1 },
      { name: 'Beta Two', position: 'WR', team: 'B', adp: 2, bye: 2 },
      { name: 'Gamma Three', position: 'TE', team: 'C', adp: 3, bye: 3 },
    ])
    hm.getPlayerPoolForLeague.mockResolvedValue([
      {
        full_name: 'Alpha One',
        position: 'RB',
        team_abbreviation: 'A',
        external_source_id: 'id-alpha',
        injury_status: null,
        secondary_positions: [],
        image_url: null,
        player_id: null,
        status: null,
        age: null,
      },
      {
        full_name: 'Beta Two',
        position: 'WR',
        team_abbreviation: 'B',
        external_source_id: 'id-beta',
        injury_status: null,
        secondary_positions: [],
        image_url: null,
        player_id: null,
        status: null,
        age: null,
      },
      {
        full_name: 'Gamma Three',
        position: 'TE',
        team_abbreviation: 'C',
        external_source_id: 'id-gamma',
        injury_status: null,
        secondary_positions: [],
        image_url: null,
        player_id: null,
        status: null,
        age: null,
      },
    ])

    const res = await getResolvedDraftPoolForLeague('league-unit', {
      effectiveLeagueTemplate: effectiveNflNoK(),
      excludeDraftedNames: new Set(['alpha one']),
      excludeDraftedPlayerIds: new Set(['id-beta']),
    })

    const names = new Set(res.entries.map((e) => e.name))
    expect(names.has('Alpha One')).toBe(false)
    expect(names.has('Beta Two')).toBe(false)
    expect(names.has('Gamma Three')).toBe(true)
  })

  it('Block B.2-A/C — non-NFL pool rows carry sport + age + rookie inference metadata through to normalized entries', async () => {
    const getResolvedDraftPoolForLeague = await loadPool()

    // Switch league to NBA so the resolver hits the non-NFL else branch.
    hm.leagueFindUnique.mockResolvedValue({
      sport: 'NBA',
      leagueVariant: null,
      settings: {},
      starters: [{ slot: 'PG' }],
      leagueSettings: { draftType: 'snake' },
    })
    // No ADP → forces SportsPlayer-fallback path (the branch that surfaces
    // the rookie-inference fields from p.* into the rawList row).
    hm.adpDataFindFirst.mockResolvedValue(null)
    hm.adpDataFindMany.mockResolvedValue([])
    hm.getLiveADP.mockResolvedValue([])
    hm.getPlayerPoolForLeague.mockResolvedValue([
      {
        full_name: 'Rookie Guard',
        position: 'PG',
        team_abbreviation: 'BOS',
        external_source_id: '114',
        injury_status: null,
        secondary_positions: [],
        image_url: null,
        player_id: null,
        status: null,
        age: 19,
        draft_year: new Date().getFullYear(),
        class_year: 'FR',
        class_year_label: 'FR',
      },
      {
        full_name: 'Mlb Debut',
        position: 'PG',
        team_abbreviation: 'BOS',
        external_source_id: '115',
        injury_status: null,
        secondary_positions: [],
        image_url: null,
        player_id: null,
        status: null,
        age: 22,
        debut_year: new Date().getFullYear(),
      },
    ])

    hm.draftSessionFindUnique.mockResolvedValue({ teamCount: 2, rounds: 1 })
    hm.sportsPlayerFindMany.mockResolvedValue([
      { name: 'Rookie Guard', source: 'rolling_insights', externalId: '114', status: 'ACT', team: 'BOS', fetchedAt: new Date(), expiresAt: new Date(Date.now() + 86400000) },
      { name: 'Mlb Debut', source: 'rolling_insights', externalId: '115', status: 'ACT', team: 'BOS', fetchedAt: new Date(), expiresAt: new Date(Date.now() + 86400000) },
    ])
    const res = await getResolvedDraftPoolForLeague('league-unit', {
      effectiveLeagueTemplate: {
        sport: 'NBA',
        formatType: 'REDRAFT',
        leagueVariant: null,
        idpEnabled: false,
        template: {
          templateId: 'nba-unit',
          sportType: 'NBA',
          name: 'NBA unit',
          formatType: 'REDRAFT',
          slots: [slot('PG', ['PG'], 1, 0, 1), slot('BN', ['PG', 'SG', 'SF'], 0, 4, 2)],
        },
        allowedPositions: new Set(['PG', 'SG', 'SF']),
        starterEligiblePositions: new Set(['PG']),
        flexSlotNames: [],
        superflexSlotNames: [],
        hasPersistedRosterSchema: true,
      } as EffectiveLeagueRosterTemplate,
      limit: 50,
    })

    const rookie = res.entries.find((e) => e.name === 'Rookie Guard')
    expect(rookie).toBeDefined()
    // sport propagated through normalization (PlayerDisplayModel.sport).
    expect(rookie!.display.sport).toBe('NBA')
    // Top-level age lifted by Block B.2-C so the predicate can branch on it.
    expect(rookie!.age).toBe(19)
    // Year fields carried through verbatim.
    expect(rookie!.draftYear).toBe(new Date().getFullYear())
    // class_year (snake_case from upstream) → classYear (camelCase top level).
    expect(rookie!.classYear).toBe('FR')
    // class_year_label preserved on the existing top-level classYearLabel field.
    expect(rookie!.classYearLabel).toBe('FR')

    const debut = res.entries.find((e) => e.name === 'Mlb Debut')
    expect(debut).toBeDefined()
    // debut_year reaches the predicate as debutYear at the top level.
    expect(debut!.debutYear).toBe(new Date().getFullYear())
    expect(debut!.age).toBe(22)
  })

  it('NBA rookies-only: a proven veteran (stored prior-season games) leaves the board and is listed; unknowns leave too (owner 2026-11-30)', async () => {
    const getResolvedDraftPoolForLeague = await loadPool()
    hm.leagueFindUnique.mockResolvedValue({
      sport: 'NBA',
      leagueVariant: null,
      settings: {},
      starters: [{ slot: 'PG' }],
      season: 2026,
      leagueSettings: { draftType: 'snake' },
    })
    hm.draftSessionFindUnique.mockResolvedValue({
      devyConfig: null,
      c2cConfig: null,
      keeperSelections: null,
      draftType: 'snake',
      playerPool: 'rookies_only',
    })
    hm.getLiveADP.mockResolvedValue([])
    const poolRow = (full_name: string, external_source_id: string, source: string, sleeper_id: string | null = null) => ({
      full_name,
      position: 'PG',
      team_abbreviation: 'BOS',
      external_source_id,
      sleeper_id,
      metadata: { source },
      injury_status: null,
      secondary_positions: [],
      image_url: null,
      player_id: null,
      status: null,
      age: 24,
    })
    hm.getPlayerPoolForLeague.mockResolvedValue([
      poolRow('Proven Vet', '5001', 'rolling_insights'),
      poolRow('New Guard', '5002', 'rolling_insights'),
      // Same digits as the veteran, but a TheSportsDB row: must NOT be read as his RI id.
      poolRow('Tsdb Guard', '5001', 'thesportsdb'),
    ])
    hm.playerSeasonStatsFindMany.mockResolvedValue([
      { playerId: '5001', season: '2025', gamesPlayed: 64, stats: { games_played: 64 } },
      // The season being drafted for does not count.
      { playerId: '5002', season: '2026', gamesPlayed: 5, stats: { games_played: 5 } },
    ])

    const res = await getResolvedDraftPoolForLeague('league-unit', {
      effectiveLeagueTemplate: {
        sport: 'NBA',
        formatType: 'DYNASTY',
        leagueVariant: null,
        idpEnabled: false,
        template: {
          templateId: 'nba-unit',
          sportType: 'NBA',
          name: 'NBA unit',
          formatType: 'DYNASTY',
          slots: [slot('PG', ['PG'], 1, 0, 1), slot('BN', ['PG', 'SG', 'SF'], 0, 4, 2)],
        },
        allowedPositions: new Set(['PG', 'SG', 'SF']),
        starterEligiblePositions: new Set(['PG']),
        flexSlotNames: [],
        superflexSlotNames: [],
        hasPersistedRosterSchema: true,
      } as EffectiveLeagueRosterTemplate,
      limit: 50,
    })

    const where = (hm.playerSeasonStatsFindMany.mock.calls[0]![0] as { where: Record<string, unknown> }).where
    expect(where).toMatchObject({ sport: 'NBA', source: 'rolling_insights', seasonType: 'regular' })
    // NBA has years-of-experience data, so no age rule: an unknown NBA player is not eligible.
    expect(res.rookieFilterState).toBe('applied')
    expect(res.strictRookieBoard).toBe(true)
    expect(res.entries.map((e) => e.name)).toEqual([])
    expect(hm.sportsPlayerFindMany).not.toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ fetchedAt: expect.anything() }),
    }))
    expect(res.provenNonRookies).toEqual([expect.objectContaining({ name: 'Proven Vet' })])
  })

  it('modeOverride (a supplemental draft, 2026-11-30): the board is rookies only even when the league draft is an all-players draft', async () => {
    const getResolvedDraftPoolForLeague = await loadPool()
    hm.leagueFindUnique.mockResolvedValue({
      sport: 'NBA',
      leagueVariant: null,
      settings: {},
      starters: [{ slot: 'PG' }],
      season: 2026,
      leagueSettings: { draftType: 'snake' },
    })
    hm.draftSessionFindUnique.mockResolvedValue({
      devyConfig: null,
      c2cConfig: null,
      keeperSelections: null,
      draftType: 'snake',
      playerPool: 'all',
    })
    hm.getLiveADP.mockResolvedValue([])
    const poolRow = (full_name: string, external_source_id: string, source: string, sleeper_id: string | null = null) => ({
      full_name,
      position: 'PG',
      team_abbreviation: 'BOS',
      external_source_id,
      sleeper_id,
      metadata: { source },
      injury_status: null,
      secondary_positions: [],
      image_url: null,
      player_id: null,
      status: null,
      age: 24,
    })
    hm.getPlayerPoolForLeague.mockResolvedValue([
      poolRow('Proven Vet', '5001', 'rolling_insights'),
      poolRow('New Guard', '5002', 'rolling_insights'),
      // Same digits as the veteran, but a TheSportsDB row: must NOT be read as his RI id.
      poolRow('Tsdb Guard', '5001', 'thesportsdb'),
    ])
    hm.playerSeasonStatsFindMany.mockResolvedValue([
      { playerId: '5001', season: '2025', gamesPlayed: 64, stats: { games_played: 64 } },
      // The season being drafted for does not count.
      { playerId: '5002', season: '2026', gamesPlayed: 5, stats: { games_played: 5 } },
    ])

    const res = await getResolvedDraftPoolForLeague('league-unit', {
      effectiveLeagueTemplate: {
        sport: 'NBA',
        formatType: 'DYNASTY',
        leagueVariant: null,
        idpEnabled: false,
        template: {
          templateId: 'nba-unit',
          sportType: 'NBA',
          name: 'NBA unit',
          formatType: 'DYNASTY',
          slots: [slot('PG', ['PG'], 1, 0, 1), slot('BN', ['PG', 'SG', 'SF'], 0, 4, 2)],
        },
        allowedPositions: new Set(['PG', 'SG', 'SF']),
        starterEligiblePositions: new Set(['PG']),
        flexSlotNames: [],
        superflexSlotNames: [],
        hasPersistedRosterSchema: true,
      } as EffectiveLeagueRosterTemplate,
      limit: 50,
      modeOverride: { draftModeLabel: 'supplemental', playerPool: 'rookies_only' },
    })

    expect(res.rookieFilterState).toBe('applied')
    expect(res.strictRookieBoard).toBe(true)
    expect(res.entries.map((e) => e.name)).toEqual([])
  })

  describe('an NBA rookie whose college rights a team holds', () => {
    const rookie = (full_name: string, external_source_id: string) => ({
      full_name, external_source_id, position: 'PG', team_abbreviation: 'BOS', sleeper_id: null, metadata: { source: 'rolling_insights' },
      injury_status: null, secondary_positions: [], image_url: null, player_id: null, status: null, age: 20, experience: 0,
    })
    const board = async (league: Record<string, unknown>) => {
      const getResolvedDraftPoolForLeague = await loadPool()
      hm.leagueFindUnique.mockResolvedValue({ sport: 'NBA', leagueVariant: null, settings: {}, starters: [{ slot: 'PG' }], season: 2026, leagueSettings: { draftType: 'snake' }, ...league })
      hm.draftSessionFindUnique.mockResolvedValue({ devyConfig: null, c2cConfig: null, keeperSelections: null, draftType: 'linear', playerPool: 'rookies_only', draftModeLabel: 'rookie' })
      hm.getLiveADP.mockResolvedValue([])
      hm.getPlayerPoolForLeague.mockResolvedValue([rookie('Held Rookie', '6001'), rookie('Free Rookie', '6002')])
      hm.devyRightsFindMany.mockResolvedValue([{ rosterId: 'r1', devyPlayerId: 'espn:ncaab:77', promotedProPlayerId: null }])
      hm.devyPlayerFindMany.mockResolvedValue([{ id: 'espn:ncaab:77', name: 'Held Rookie' }])
      hm.playerIdentityFindMany.mockResolvedValue([{ espnId: '77', rollingInsightsId: '6001', canonicalName: 'Held Rookie' }])
      const res = await getResolvedDraftPoolForLeague('league-unit', {
        effectiveLeagueTemplate: {
          sport: 'NBA', formatType: 'DYNASTY', leagueVariant: null, idpEnabled: false,
          template: { templateId: 'nba-unit', sportType: 'NBA', name: 'NBA unit', formatType: 'DYNASTY', slots: [slot('PG', ['PG'], 1, 0, 1)] },
          allowedPositions: new Set(['PG']), starterEligiblePositions: new Set(['PG']), flexSlotNames: [], superflexSlotNames: [], hasPersistedRosterSchema: true,
        } as EffectiveLeagueRosterTemplate,
        limit: 50,
      })
      return res.entries.map((e) => e.name).sort()
    }

    it('is not offered to the rest of the league in its rookie draft', async () => {
      expect(await board({ isDynasty: true, leagueType: 'devy' })).toEqual(['Free Rookie'])
    })
    it('CONTROL: a league with no devy spots is never asked, and both are offered', async () => {
      expect(await board({ isDynasty: false, leagueType: 'keeper' })).toEqual(['Free Rookie', 'Held Rookie'])
      expect(hm.devyRightsFindMany).not.toHaveBeenCalled()
    })
  })

  it('attaches NFL projection splits using empty model when no projection data (no fake zeros)', async () => {
    const getResolvedDraftPoolForLeague = await loadPool()
    hm.getLiveADP.mockResolvedValue([{ name: 'Plain Rb', position: 'RB', team: 'X', adp: 10, bye: 1 }])
    hm.getPlayerPoolForLeague.mockResolvedValue([
      {
        full_name: 'Plain Rb',
        position: 'RB',
        team_abbreviation: 'X',
        external_source_id: 'plain-1',
        injury_status: null,
        secondary_positions: [],
        image_url: null,
        player_id: null,
        status: null,
        age: null,
      },
    ])

    const res = await getResolvedDraftPoolForLeague('league-unit', {
      effectiveLeagueTemplate: effectiveNflNoK(),
    })
    const row = res.entries.find((e) => e.name === 'Plain Rb')
    expect(row).toBeDefined()
    expect(row!.nflDraftProjectionSplits).toBeDefined()
    expect(row!.nflDraftProjectionSplits).toEqual(emptyNflDraftProjectionSplits())

    const s = row!.nflDraftProjectionSplits!
    const numericLeaves: number[] = []
    const walk = (v: unknown) => {
      if (v === null || v === undefined) return
      if (typeof v === 'number') {
        numericLeaves.push(v)
        return
      }
      if (typeof v === 'object' && !Array.isArray(v)) {
        for (const x of Object.values(v as Record<string, unknown>)) walk(x)
      }
    }
    walk(s)
    expect(numericLeaves.length).toBe(0)
  })
})

describe('collegePoolSize: the board holds a college player for every college round', () => {
  const rounds = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

  it('a 12-team C2C draft, in one draft or two, asks for more than the usual 200', () => {
    const merged = { rounds: 40, teamCount: 12, draftModeLabel: null, c2cConfig: { enabled: true, collegeRounds: rounds(22, 40) } }
    const college = { rounds: 24, teamCount: 12, draftModeLabel: 'college', c2cConfig: { enabled: true, collegeRounds: rounds(1, 24) } }
    expect(collegePoolSize(merged)).toBe(19 * 12 + 100)
    expect(collegePoolSize(college)).toBe(24 * 12 + 100)
  })

  it('every other draft reads the usual 200', () => {
    expect(collegePoolSize({ rounds: 6, teamCount: 12, draftModeLabel: 'college', devyConfig: { enabled: true, devyRounds: rounds(1, 6) } })).toBe(200)
    expect(collegePoolSize({ rounds: 22, teamCount: 12, draftModeLabel: 'startup_pro', devyConfig: { enabled: true, devyRounds: [] } })).toBe(200)
    expect(collegePoolSize({ rounds: 15, teamCount: 12, draftModeLabel: null })).toBe(200)
    expect(collegePoolSize(null)).toBe(200)
  })
})
