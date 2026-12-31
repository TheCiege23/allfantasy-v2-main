/**
 * The daily-sport points loader against a stubbed database shaped like production on 2026-10-09:
 * projection rows keyed on identity ids with per-game rates, a schedule whose upcoming games all carry a
 * NULL `seasonType`, identity rows carrying Rolling Insights ids, and rosters in that id space.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import eplFixture from '../../tests/fixtures/fantrax/epl-public-2026.json'
import ownGoalTimeline from '../../contracts/thesportsdb/fixtures/v1.lookuptimeline.EPL-own-goal.json'
import { eplGoalKeyForRollingMatch, parseEplGoalReceipt } from '@/lib/sports-data/soccerOwnGoalEvidence'
import { fantraxSoccerRulesDigest } from '@/lib/league-import/fantrax/soccerPlayerExport'
import { planNcaafEspnIdentityLinks } from '@/lib/player-identity/ncaafEspnIdentityPlan'

const db = vi.hoisted(() => ({
  projections: [] as Array<{ playerId: string; playerName: string; position: string; season: number; adjustmentFactors: unknown; computedAt?: Date }>,
  // A game with no `season` stands in for every season; one with a season answers only for it.
  games: [] as Array<{ homeTeam: string; awayTeam: string; seasonType: string | null; startTime: Date; season?: number }>,
  identities: [] as Array<{ id: string; rollingInsightsId: string | null; sleeperId: string | null; canonicalName?: string; currentTeam?: string; position?: string; fantraxId?: string; espnId?: string; mflId?: string; fleaflickerId?: string }>,
  rosters: [] as Array<{ playerData: unknown }>,
  cache: [] as Array<{ cacheKey: string; data: unknown }>,
  priorNbaStats: [] as Array<{ playerId: string; season: string; stats: unknown }>,
  // Soccer's per-match rows (`player_game_stats`), both seasons.
  matchRows: [] as Array<{ playerId: string; season: number; team: string; gameId: string; gameDate: Date; normalizedStatMap: unknown }>,
  // `SportsPlayer` age rows, for a dynasty league's multi-season grade.
  sportsPlayers: [] as Array<{ source: string; externalId: string; sleeperId: string | null; age: number | null }>,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    aFProjectionSnapshot: {
      // Honours the ordering asked for, so a loader that asks for the wrong one reads the wrong season.
      findFirst: vi.fn(async ({ orderBy }: { orderBy?: { season?: 'desc'; computedAt?: 'desc' } }) => {
        if (db.projections.length === 0) return null
        const key = (p: (typeof db.projections)[number]) => (orderBy?.computedAt ? (p.computedAt?.getTime() ?? 0) : orderBy?.season ? p.season : 0)
        const top = db.projections.reduce((best, p) => (key(p) > key(best) ? p : best))
        return { season: top.season }
      }),
      findMany: vi.fn(async ({ where }: { where?: { season?: number } }) => db.projections.filter((p) => where?.season == null || p.season === where.season)),
    },
    sportsGame: {
      findFirst: vi.fn(async ({ where }: { where: { season: number } }) =>
        db.games.some((g) => g.season == null || g.season === where.season) ? { id: 'g' } : null),
      findMany: vi.fn(async ({ where }: { where: { season: number; startTime: { gte: Date } } }) =>
        db.games.filter((g) => (g.season == null || g.season === where.season) && g.startTime >= where.startTime.gte)),
    },
    playerIdentityMap: { findMany: vi.fn(async () => db.identities) },
    sportsPlayer: { findMany: vi.fn(async () => db.sportsPlayers) },
    fantasyStatLine: { findMany: vi.fn(async ({ where }: { where: { playerId: { in: string[] }; season: { in: string[] } } }) => db.priorNbaStats.filter((r) => where.playerId.in.includes(r.playerId) && where.season.in.includes(r.season))) },
    roster: { findMany: vi.fn(async () => db.rosters) },
    sportsDataCache: {
      findMany: vi.fn(async () => db.cache),
      findUnique: vi.fn(async ({ where }: { where: { cacheKey: string } }) => db.cache.find((row) => row.cacheKey === where.cacheKey) ?? null),
    },
    playerGameStat: {
      findFirst: vi.fn(async () => (db.matchRows.length ? { season: Math.max(...db.matchRows.map((r) => r.season)) } : null)),
      findMany: vi.fn(async ({ where }: { where: { season: number } }) => db.matchRows.filter((r) => r.season === where.season)),
    },
  },
}))

import { loadImportedTradeIdentityCoverage, loadSportPointsBase } from '@/lib/decision-os/trade/sportPointsContext'
import { createSportPointsGrader } from '@/lib/decision-os/trade/sportPointsGrader'
import { sportPointsBasis } from '@/lib/decision-os/trade/sportPointsValue'
import { setSharedReadCacheForTests } from '@/lib/af-projections/sharedReadCache'
import { prisma } from '@/lib/prisma'

const NOW = new Date('2026-10-20T12:00:00Z')

function nbaPlayer(id: string, name: string, position: string, rates: Record<string, number>, sample = 60, sourceSeason = 2025) {
  db.projections.push({
    playerId: id, playerName: name, position, season: 2026,
    adjustmentFactors: { perGameRates: rates, confidenceReasons: [`${sample} games in the season sample`], sourceSeason },
  })
  db.identities.push({ id, canonicalName: name, rollingInsightsId: `ri-${id}`, sleeperId: null })
}

function hostPointsSettings(platform: string) {
  if (platform === 'espn') return { espn_settings: { scoringSettings: { scoringType: 'H2H_POINTS',
    scoringItems: [{ statId: 0, points: 1 }] } } }
  if (platform === 'yahoo') return { yahoo_settings: { scoring_type: 'headpoint',
    stat_categories: { stats: [{ stat: { stat_id: 1, name: 'Points scored' } }] },
    stat_modifiers: { stats: [{ stat: { stat_id: 1, value: 1 } }] } } }
  if (platform === 'fantrax') return { fantrax_settings: { scoringSystem: { type: 'HEAD_TO_HEAD_POINTS_BASED',
    scoringCategorySettings: [{ group: { code: 'BASKETBALL_PLAYER' }, configs: [
      { scoringCategory: { code: 'INDIVIDUAL_POINTS' }, points: 1 },
      { scoringCategory: { code: 'INDIVIDUAL_REBOUNDS' }, points: 1.2 },
    ] }] } } }
  return {}
}

function schedule(teams: string[], gamesEach: number, seasonType: string | null, season?: number) {
  for (let i = 0; i < gamesEach; i++) {
    for (let t = 0; t < teams.length; t += 2) {
      db.games.push({ homeTeam: teams[t]!, awayTeam: teams[t + 1]!, seasonType, startTime: new Date(NOW.getTime() + (i + 1) * 86_400_000), season })
    }
  }
}

beforeEach(() => {
  db.projections = []
  db.games = []
  db.identities = []
  db.rosters = []
  db.matchRows = []
  db.sportsPlayers = []
  db.priorNbaStats = []
  db.cache = []
})

it('links an ESPN college football ID only through unique school, position, and CFBD evidence', () => {
  const ref = { id: '25', name: 'First Last', position: 'QB', team: 'Michigan' }
  const row = { id: 'identity', canonicalName: 'First Last', position: 'QB', currentTeam: 'Michigan', cfbdId: '89', espnId: null }
  expect(planNcaafEspnIdentityLinks([ref], [row])).toEqual([{ id: 'identity', espnId: '25', cfbdId: '89' }])
  expect(planNcaafEspnIdentityLinks([ref], [row, { ...row, id: 'conflict', cfbdId: '54' }])).toEqual([])
  expect(planNcaafEspnIdentityLinks([ref], [{ ...row, currentTeam: 'Michigan State' }])).toEqual([])
  expect(planNcaafEspnIdentityLinks([ref], [{ ...row, cfbdId: null }])).toEqual([])
})

describe('loadSportPointsBase', () => {
  it('reads a season of projections once for every league graded, and grading one league never changes the next', async () => {
    nbaPlayer('a', 'Scorer', 'PG', { points: 30, rebounds: 2 })
    nbaPlayer('b', 'Rebounder', 'C', { points: 10, rebounds: 14 })
    schedule(['T1', 'T2'], 40, null)
    const board = async (reb: number) => {
      const result = await loadSportPointsBase({ sport: 'NBA', now: NOW,
        league: { id: 'L', settings: { sportConfig: { categoryPoints: { reb } } }, leagueType: 'redraft', leagueSize: 2 } })
      if (!result.ok) throw new Error(result.reason)
      return Object.fromEntries(result.ctx.board.map((p) => [p.id, p.perGame]))
    }
    const reads = vi.mocked(prisma.aFProjectionSnapshot.findMany)
    const alone = [await board(0), await board(2)]
    expect(alone).toEqual([{ a: 30, b: 10 }, { a: 34, b: 38 }])
    setSharedReadCacheForTests(true)
    try {
      reads.mockClear()
      expect([await board(0), await board(2), await board(0)]).toEqual([...alone, alone[0]])
      expect(reads).toHaveBeenCalledTimes(1)
    } finally {
      setSharedReadCacheForTests(false)
    }
  })

  it('keeps verified NBA prior-year rates until each current player meets the ten-game trade bar', async () => {
    nbaPlayer('returner', 'Returning', 'C', { points: 36 }, 7, 2026)
    nbaPlayer('current', 'Current', 'C', { points: 30 }, 10, 2026)
    nbaPlayer('rookie', 'Rookie', 'C', { points: 40 }, 4, 2026)
    nbaPlayer('thin', 'Thin Prior', 'C', { points: 27 }, 8, 2026)
    schedule(['T1', 'T2'], 40, null)
    const league = { id: 'L', settings: { scoringSettings: { rules: { points: 1 } } }, leagueType: 'redraft', leagueSize: 2 }
    const load = () => loadSportPointsBase({ sport: 'NBA', league, now: NOW })
    expect(await load()).toMatchObject({ ok: false, valuationGap: 'projection_coverage' })
    const prior = (playerId: string, games_played: number, points: number) => ({ playerId, season: '2025', stats: { regular_season: { games_played, points } } })
    db.priorNbaStats = [prior('returner', 40, 800), prior('current', 60, 600), prior('thin', 3, 60)]
    expect(await load()).toMatchObject({ ok: false, valuationGap: 'projection_coverage' })
    db.priorNbaStats.push(prior('thin', 10, 120))
    const result = await load()
    if (!result.ok) throw new Error(result.reason)
    expect(result.ctx.board).toMatchObject([
      { id: 'returner', sampleGames: 40, sourceSeason: 2025, perGame: 20 },
      { id: 'current', sampleGames: 10, sourceSeason: 2026, perGame: 30 },
      { id: 'rookie', sampleGames: 4, sourceSeason: 2026, perGame: 40 },
      { id: 'thin', sampleGames: 10, sourceSeason: 2025, perGame: 12 },
    ])
  })

  it('prices an NBA player who missed last season hurt from the season before, and never from an older one', async () => {
    // Production, 2026-12-31: Tyrese Haliburton had 8 games this season, none in 2025 and 73 in 2024, so he had no value.
    nbaPlayer('back', 'Back From Injury', 'PG', { points: 19 }, 8, 2026)
    nbaPlayer('few', 'Few Last Season', 'C', { points: 5 }, 1, 2026)
    nbaPlayer('both', 'Played Both', 'C', { points: 50 }, 4, 2026)
    nbaPlayer('old', 'Long Gone', 'C', { points: 9 }, 2, 2026)
    nbaPlayer('steady', 'Steady', 'C', { points: 30 }, 25, 2026)
    schedule(['T1', 'T2'], 40, null)
    const row = (playerId: string, season: string, games_played: number, points: number) => ({ playerId, season, stats: { regular_season: { games_played, points } } })
    // Older rows first: the newest season wins by its year, not by the order the database returns.
    db.priorNbaStats = [row('back', '2024', 73, 1387), row('few', '2024', 36, 360), row('few', '2025', 7, 70),
      row('both', '2024', 70, 700), row('both', '2025', 60, 1200), row('old', '2023', 80, 1600)]
    const league = { id: 'L', settings: { scoringSettings: { rules: { points: 1 } } }, leagueType: 'redraft', leagueSize: 2 }
    const result = await loadSportPointsBase({ sport: 'NBA', league, now: NOW })
    if (!result.ok) throw new Error(result.reason)
    expect(result.ctx.board).toMatchObject([
      { id: 'back', sampleGames: 73, sourceSeason: 2024, perGame: 19 },
      { id: 'few', sampleGames: 36, sourceSeason: 2024, perGame: 10 },
      { id: 'both', sampleGames: 60, sourceSeason: 2025, perGame: 20 },
      { id: 'old', sampleGames: 2, sourceSeason: 2026, perGame: 9 },
      { id: 'steady', sampleGames: 25, sourceSeason: 2026, perGame: 30 },
    ])
  })

  it('uses the saved Yahoo starter counts to estimate scarcity when the full roster import is unavailable', async () => {
    for (const [index, points] of [40, 30, 25, 20, 15, 10].entries()) {
      nbaPlayer('c' + index, 'Center ' + index, 'C', { points })
    }
    schedule(['T1', 'T2'], 10, null)
    const league = { id: 'L', platform: 'yahoo', settings: hostPointsSettings('yahoo'), leagueType: 'redraft', leagueSize: 2 }
    const one = await loadSportPointsBase({ sport: 'NBA', league: { ...league, starters: ['C:1'] }, now: NOW })
    const two = await loadSportPointsBase({ sport: 'NBA', league: { ...league, starters: ['C:2', 'IL:1'] }, now: NOW })
    if (!one.ok || !two.ok) throw new Error('Expected both imported league boards')
    expect(one.ctx.replacementByPosition.get('C')?.perGame).toBe(25)
    expect(two.ctx.replacementByPosition.get('C')?.perGame).toBe(15)
    expect(two.ctx.replacementSlots).toEqual([{ slot: 'C', count: 2, eligible: ['C'] }])
    expect(sportPointsBasis(two.ctx)).toContain('estimated replacements for the league’s starting slots')
  })

  it('reports an assumed team count in the points grade basis', async () => {
    nbaPlayer('a', 'Alpha', 'C', { points: 30, total_rebounds: 10 })
    nbaPlayer('b', 'Beta', 'PG', { points: 20, assists: 8 })
    schedule(['T1', 'T2'], 40, null)
    const out = await loadSportPointsBase({
      sport: 'NBA', now: NOW,
      league: { id: 'L', settings: { scoringSettings: { rules: { points: 1 } } }, leagueType: 'redraft', leagueSize: null },
    })
    expect(out.ok).toBe(true)
    if (out.ok) {
      expect(out.ctx.teams).toBe(12)
      expect(sportPointsBasis(out.ctx)).toContain('This league has no verified team count. The grade uses 12 teams.')
    }
  })

  it.each([
    ['espn', 'espnId'],
    ['mfl', 'mflId'],
    ['fleaflicker', 'fleaflickerId'],
    ['fantrax', 'fantraxId'],
  ] as const)('reads %s roster IDs only from %s', async (platform, column) => {
    nbaPlayer('p1', 'Alpha', 'C', { points: 40 })
    nbaPlayer('p2', 'Beta', 'C', { points: 30 })
    nbaPlayer('900', 'Gamma', 'C', { points: 10 })
    db.identities[0]![column] = '900'
    db.identities[1]![column] = '901'
    db.rosters = [{ playerData: { players: ['900', '901'] } }]
    schedule(['T1', 'T2'], 10, null)
    const league = { id: 'L', platform, settings: hostPointsSettings(platform), leagueType: 'redraft', leagueSize: 2 }
    const grader = createSportPointsGrader({ sport: 'NBA', league }, {
      loadBase: (args) => loadSportPointsBase({ ...args, now: NOW }),
    })!
    const beta = { kind: 'player' as const, rosterPlayerId: '901' }
    const alpha = { kind: 'player' as const, rosterPlayerId: '900' }
    expect(await grader.grade([alpha], [beta])).toMatchObject({ graded: true, giveValue: 300, getValue: 200 })
    expect(await grader.grade([{ ...alpha, rosterPlayerId: 'unknown', playerId: '901' }], [beta]))
      .toMatchObject({ graded: false, valuationGap: 'unresolved_player' })
    db.identities.push({ id: 'unprojected', [column]: '900', rollingInsightsId: null, sleeperId: null })
    const ambiguous = await loadSportPointsBase({ sport: 'NBA', league, now: NOW })
    if (!ambiguous.ok) throw new Error(ambiguous.reason)
    expect(ambiguous.ctx.rosterIndex?.has('900')).toBe(false)
  })

  it.each(['yahoo', 'espn'])('links a %s roster through saved name, team and role, and refuses competing identities', async (platform) => {
    nbaPlayer('a', 'Alpha', 'C', { points: 40 })
    nbaPlayer('b', 'Beta', 'C', { points: 30 })
    nbaPlayer('c', 'Gamma', 'C', { points: 10 })
    Object.assign(db.identities[0]!, { canonicalName: 'Alpha', position: 'C', currentTeam: 'LAL' })
    Object.assign(db.identities[1]!, { canonicalName: 'Beta', position: 'C', currentTeam: 'BOS' })
    db.rosters = [{ playerData: { source_provider: platform, players: ['900', '901'], player_metadata: {
      '900': { name: 'Alpha', position: 'PF', team: 'Los Angeles Lakers' },
      '901': { name: 'Beta', position: 'C', team: 'BOS' },
    } } }]
    schedule(['T1', 'T2'], 10, null)
    const league = { id: 'L', platform, settings: hostPointsSettings(platform), leagueType: 'redraft', leagueSize: 2 }
    const grader = () => createSportPointsGrader({ sport: 'NBA', league }, { loadBase: (args) => loadSportPointsBase({ ...args, now: NOW }) })!
    const give = [{ kind: 'player' as const, rosterPlayerId: '900' }]
    const get = [{ kind: 'player' as const, rosterPlayerId: '901' }]
    expect(await grader().grade(give, get)).toMatchObject({ graded: true, giveValue: 300, getValue: 200 })
    db.identities.push({ ...db.identities[0]!, id: 'unprojected', rollingInsightsId: 'ri-duplicate' })
    expect(await grader().grade(give, get)).toMatchObject({ graded: false, valuationGap: 'unresolved_player' })
  })

  it('does not read a Yahoo roster ID as a projection or Sleeper ID', async () => {
    nbaPlayer('900', 'Alpha', 'C', { points: 40 })
    nbaPlayer('901', 'Beta', 'C', { points: 30 })
    schedule(['T1', 'T2'], 10, null)
    const league = { id: 'L', platform: 'yahoo', settings: hostPointsSettings('yahoo'), leagueType: 'redraft', leagueSize: 2 }
    const grader = createSportPointsGrader({ sport: 'NBA', league }, {
      loadBase: (args) => loadSportPointsBase({ ...args, now: NOW }),
    })!
    expect(await grader.grade([{ kind: 'player', rosterPlayerId: '900', name: 'Alpha' }], [{ kind: 'player', rosterPlayerId: '901' }]))
      .toMatchObject({ graded: false, valuationGap: 'unresolved_player' })
  })

  describe('a connected Yahoo league, whose rosters write our own ids', () => {
    const league = (over: Record<string, unknown> = {}) => ({ id: 'L', platform: 'yahoo', settings: hostPointsSettings('yahoo'), leagueType: 'redraft', leagueSize: 2, ...over })
    const load = (over?: Record<string, unknown>) => loadSportPointsBase({ sport: 'NBA', league: league(over), now: NOW })
    const names = (players: Record<string, string>) => ({ source_provider: 'yahoo', players: Object.keys(players),
      player_metadata: Object.fromEntries(Object.entries(players).map(([id, name]) => [id, { name, position: 'C', team: 'BOS' }])) })
    beforeEach(() => {
      nbaPlayer('a', 'Alpha', 'C', { points: 40 })
      nbaPlayer('b', 'Beta', 'C', { points: 30 })
      nbaPlayer('c', 'Gamma', 'C', { points: 20 })
      nbaPlayer('d', 'Delta', 'C', { points: 10 })
      // A Rolling Insights number that is somebody else's Sleeper number.
      db.identities.forEach((row, i) => Object.assign(row, { rollingInsightsId: String(800 + i), currentTeam: 'BOSTON CELTICS', position: 'C' }))
      schedule(['T1', 'T2'], 10, null)
    })

    it('grades a trade between players named only by those ids', async () => {
      db.rosters = [{ playerData: names({ 'rolling_insights:800': 'Alpha' }) }, { playerData: names({ 'rolling_insights:801': 'Beta' }) }]
      const grader = createSportPointsGrader({ sport: 'NBA', league: league() }, { loadBase: (args) => loadSportPointsBase({ ...args, now: NOW }) })!
      const player = (id: string) => [{ kind: 'player' as const, rosterPlayerId: id }]
      // 40 and 30 a game over ten games, each above the 20 of the best free centre.
      expect(await grader.grade(player('rolling_insights:800'), player('rolling_insights:801'))).toMatchObject({ graded: true, giveValue: 200, getValue: 100 })
      // The same digits without the prefix are Yahoo's or Sleeper's man, whoever he is.
      expect(await grader.grade(player('800'), player('rolling_insights:801'))).toMatchObject({ graded: false, valuationGap: 'unresolved_player' })
    })

    it('knows a declared id even on a roster with no names beside it', async () => {
      db.rosters = [{ playerData: { source_provider: 'yahoo', players: ['rolling_insights:800'] } }, { playerData: { source_provider: 'yahoo', players: ['rolling_insights:801'] } }]
      const out = await load()
      if (!out.ok) throw new Error(out.reason)
      expect(out.ctx.rosterIndex?.get('rolling_insights:800')?.name).toBe('Alpha')
      expect(out.ctx.replacementByPosition.get('C')?.name).toBe('Gamma')
    })

    it('🛑 a player the import could not match is held by name, so he is nobody’s best free agent', async () => {
      // Gamma sits on a roster under Yahoo's own key, at a club our record has not caught up with.
      const second = names({ 'rolling_insights:801': 'Beta', '466.p.77': 'Gamma' })
      second.player_metadata['466.p.77']!.team = 'MIA'
      db.rosters = [{ playerData: names({ 'rolling_insights:800': 'Alpha' }) }, { playerData: second }]
      const out = await load()
      if (!out.ok) throw new Error(out.reason)
      expect(out.ctx.replacementByPosition.get('C')?.name).toBe('Delta')
    })

    it('goes by the id, whatever name the import stored beside it', async () => {
      db.rosters = [{ playerData: names({ 'rolling_insights:800': 'Beta' }) }, { playerData: names({ 'rolling_insights:801': 'Alpha' }) }]
      const out = await load()
      if (!out.ok) throw new Error(out.reason)
      expect(['rolling_insights:800', 'rolling_insights:801'].map((id) => out.ctx.rosterIndex?.get(id)?.name)).toEqual(['Alpha', 'Beta'])
      expect(await loadImportedTradeIdentityCoverage({ id: 'L', platform: 'yahoo', sport: 'NBA' })).toEqual({ rostered: 2, linked: 2 })
      db.rosters = [{ playerData: names({ 'rolling_insights:800': 'A Name Nobody Has' }) }]
      expect(await loadImportedTradeIdentityCoverage({ id: 'L', platform: 'yahoo', sport: 'NBA' })).toEqual({ rostered: 1, linked: 1 })
    })

    it('counts how much of the league it could link', async () => {
      db.rosters = [{ playerData: names({ 'rolling_insights:800': 'Alpha', '466.p.77': 'Nobody Filed' }) }]
      expect(await loadImportedTradeIdentityCoverage({ id: 'L', platform: 'yahoo', sport: 'NBA' })).toEqual({ rostered: 2, linked: 1 })
    })
  })

  it('counts upcoming games whose season type is NULL, and leaves out marked preseason games', async () => {
    nbaPlayer('a', 'Alpha', 'C', { points: 30, total_rebounds: 10 })
    nbaPlayer('b', 'Beta', 'PG', { points: 20, assists: 8 })
    schedule(['T1', 'T2', 'T3', 'T4'], 40, null)
    schedule(['T1', 'T2', 'T3', 'T4'], 3, 'preseason')
    const out = await loadSportPointsBase({ sport: 'NBA', league: null, now: NOW })
    expect(out.ok).toBe(true)
    if (out.ok) expect(out.ctx.window.gamesRemaining).toBe(40)
  })

  it('scores the projected line under the scoring rules and drops double-double bonuses', async () => {
    // 12 points and 10 rebounds a game: a double-double on the AVERAGE, not every night.
    nbaPlayer('a', 'Alpha', 'C', { points: 12, total_rebounds: 10 })
    nbaPlayer('b', 'Beta', 'C', { points: 5, total_rebounds: 2 })
    schedule(['T1', 'T2'], 10, null)
    const out = await loadSportPointsBase({ sport: 'NBA', league: null, now: NOW })
    if (!out.ok) throw new Error(out.reason)
    const alpha = out.ctx.board.find((p) => p.name === 'Alpha')!
    expect(alpha.perGame).toBeCloseTo(12 + 10 * 1.2, 5) // no +1.5 double-double
    expect(alpha.aliases).toEqual(['ri-a'])
    expect(out.ctx.window.baselineSeasonLabel).toBe('2025-26')
  })

  it('takes the waiver wire from the league rosters when they map onto the board', async () => {
    nbaPlayer('a', 'Alpha', 'C', { points: 40 })
    nbaPlayer('b', 'Beta', 'C', { points: 30 })
    nbaPlayer('c', 'Gamma', 'C', { points: 10 })
    schedule(['T1', 'T2'], 10, null)
    db.rosters = [{ playerData: { players: ['ri-a'] } }, { playerData: { players: ['ri-b'] } }]
    const out = await loadSportPointsBase({
      sport: 'NBA',
      league: { id: 'L1', settings: { scoring_mode: 'points' }, leagueType: 'redraft', leagueSize: 2 },
      now: NOW,
    })
    if (!out.ok) throw new Error(out.reason)
    expect(out.ctx.replacementByPosition.get('C')?.name).toBe('Gamma')
    expect(out.ctx.scoringBasis).toBe('league')
  })

  it('🛑 a rostered star with no Sleeper id on file never becomes the league’s best free agent', async () => {
    nbaPlayer('star', 'Luka Star', 'PG', { points: 60 })
    nbaPlayer('sga', 'Shai Guard', 'PG', { points: 50 })
    nbaPlayer('free', 'Free Guard', 'PG', { points: 20 })
    schedule(['T1', 'T2'], 10, null)
    for (const row of db.identities) if (row.id !== 'star') Object.assign(row, { sleeperNbaId: `s-${row.id}` })
    db.rosters = [{ playerData: { players: ['s-star'] } }, { playerData: { players: ['s-sga'] } }]
    const out = await loadSportPointsBase({
      sport: 'NBA', now: NOW,
      league: { id: 'L1', platform: 'sleeper', settings: { scoring_settings: { pts: 1 } }, leagueType: 'redraft', leagueSize: 2 },
    })
    if (!out.ok) throw new Error(out.reason)
    expect(out.ctx.replacementByPosition.get('PG')).toEqual({ name: 'Free Guard', perGame: 20 })
  })

  it('refuses a category league before reading anything; a keeper league is no longer refused here (owner, 2026-11-30)', async () => {
    const cat = await loadSportPointsBase({ sport: 'NBA', league: { id: 'L', settings: { scoring_mode: 'h2h_category' }, leagueType: 'redraft', leagueSize: 12 }, now: NOW })
    expect(cat).toMatchObject({ ok: false })
    const kept = await loadSportPointsBase({ sport: 'NBA', league: { id: 'L', settings: {}, leagueType: 'keeper', leagueSize: 12 }, now: NOW })
    expect(kept.ok ? '' : kept.reason).not.toMatch(/count this season only/)
  })

  it('scores Fantrax NBA Campus-to-Canton weekly rates from the league season without granting a trade grade', async () => {
    nbaPlayer('a', 'Alpha', 'C', { points: 24, total_rebounds: 3 }, 24, 2026)
    db.projections.push({ ...db.projections[0]!, season: 2027, computedAt: NOW, adjustmentFactors: { perGameRates: { points: 999 } } })
    db.identities[0]!.fantraxId = 'ft-alpha'
    db.rosters = [{ playerData: { players: ['ft-alpha'] } }]
    schedule(['BOS', 'NYK'], 3, 'regular', 2026)
    const league = { id: 'C2C', platform: 'fantrax', season: 2026, leagueType: 'c2c', leagueSize: 12, settings: hostPointsSettings('fantrax') }

    const projected = await loadSportPointsBase({ sport: 'NBA', league, now: NOW, projectionOnly: true })
    expect(projected).toMatchObject({ ok: true, ctx: { window: { season: 2026 }, valueKind: 'points' } })
    if (!projected.ok) throw new Error(projected.reason)
    expect(projected.ctx.rosterIndex?.get('ft-alpha')).toMatchObject({ id: 'a' })
    expect(projected.ctx.rosterIndex?.get('ft-alpha')?.perGame).toBeCloseTo(27.6)
    expect(projected.ctx.replacementByPosition.size).toBe(0)
    expect(projected.ctx.dynasty).toBeUndefined()

    const grade = createSportPointsGrader({ sport: 'NBA', league }, {
      loadBase: args => loadSportPointsBase({ ...args, now: NOW }),
    })
    // Changed 2026-12-02: an imported C2C league is no longer refused as "this season only" (owner: grades must
    // exist for native and imported leagues). An empty deal still has nothing to grade.
    const empty = await grade!.grade([], [])
    expect(empty.graded).toBe(false)
    expect(empty.graded ? '' : empty.reason).not.toMatch(/c2c league|count this season only/)
    const sleeper = await loadSportPointsBase({ sport: 'NBA', league: { ...league, platform: 'sleeper' }, now: NOW, projectionOnly: true })
    expect(sleeper.ok ? '' : sleeper.reason).not.toMatch(/c2c league|count this season only/)
  })

  it('reads Fantrax college Campus-to-Canton projections from completed games without enabling trade grades', async () => {
    const now = new Date('2026-11-22T19:45:00Z')
    db.identities = [{ id: 'college-player', canonicalName: 'Campus Player', fantraxId: 'ft-campus',
      rollingInsightsId: 'ri-college', sleeperId: null, position: 'G' }]
    db.rosters = [{ playerData: { players: ['ft-campus'] } }]
    db.matchRows = Array.from({ length: 10 }, (_, i) => ({
      playerId: 'college-player', season: 2026, team: 'DUKE', gameId: 'college-' + i,
      gameDate: new Date(Date.UTC(2026, 10, i + 1)),
      normalizedStatMap: { seasonType: 'regular', gameFinal: true, stats: { points: 24, minutes: 1800 } },
    }))
    db.games = [{ homeTeam: 'DUKE', awayTeam: 'UNC', seasonType: 'regular', season: 2026, startTime: new Date('2026-12-01T00:00:00Z') }]
    const league = { id: 'campus', platform: 'fantrax', season: 2026, leagueType: 'c2c', leagueSize: 12,
      settings: { sportConfig: { categoryPoints: { pts: 2 } } } }
    const result = await loadSportPointsBase({ sport: 'NCAAB', league, now, projectionOnly: true })
    if (!result.ok) throw new Error(result.reason)
    expect(result.ctx.rosterIndex?.get('ft-campus')).toMatchObject({ id: 'college-player', perGame: 48, sampleGames: 10 })
    expect(result.ctx.replacementByPosition.size).toBe(0)
    // Changed 2026-12-02: college basketball C2C is no longer refused as "this season only".
    const graded = await loadSportPointsBase({ sport: 'NCAAB', league, now })
    expect(graded.ok ? '' : graded.reason).not.toMatch(/c2c league|count this season only/)
  })

  it('loads an NBA dynasty league with each player’s age and the next rookie draft', async () => {
    nbaPlayer('a', 'Alpha', 'C', { points: 40 })
    nbaPlayer('b', 'Beta', 'C', { points: 30 })
    nbaPlayer('c', 'Gamma', 'C', { points: 10 })
    schedule(['T1', 'T2'], 10, null)
    db.sportsPlayers = [
      { source: 'rolling_insights', externalId: 'ri-a', sleeperId: null, age: 23 },
      { source: 'rolling_insights', externalId: 'ri-b', sleeperId: null, age: 31 },
    ]
    const league = { id: 'L', settings: { scoring_mode: 'points' }, leagueType: 'dynasty', leagueSize: 2, season: 2026, status: 'in_season' }
    const out = await loadSportPointsBase({ sport: 'NBA', league, now: NOW })
    if (!out.ok) throw new Error(out.reason)
    expect(out.ctx.dynasty?.ages).toEqual(new Map([['a', 23], ['b', 31]]))
    expect(out.ctx.dynasty?.nextDraftYear).toBe(2027)
    // A one-season league reads no ages at all.
    const redraft = await loadSportPointsBase({ sport: 'NBA', league: { ...league, leagueType: 'redraft' }, now: NOW })
    expect(redraft.ok && redraft.ctx.dynasty).toBeUndefined()
  })

  it('🛑 a called-up prospect on a native roster (`fantrax:X`, linked) resolves to the pro he now is; an unlinked one does not', async () => {
    nbaPlayer('a', 'Alpha', 'C', { points: 40 })
    nbaPlayer('b', 'Beta', 'C', { points: 30 })
    nbaPlayer('c', 'Gamma', 'C', { points: 10 })
    db.identities.find((i) => i.id === 'a')!.fantraxId = 'fx1'
    schedule(['T1', 'T2'], 10, null)
    db.rosters = [{ playerData: { players: ['fantrax:fx1', 'fantrax:zz9'] } }, { playerData: { players: ['ri-b'] } }]
    const league = { id: 'L', settings: { scoring_mode: 'points' }, leagueType: 'dynasty', leagueSize: 2, season: 2026, status: 'in_season' }
    const out = await loadSportPointsBase({ sport: 'NBA', league, now: NOW })
    if (!out.ok) throw new Error(out.reason)
    expect(out.ctx.rosterIndex?.get('fantrax:fx1')?.id).toBe('a')
    expect(out.ctx.rosterIndex?.has('fantrax:zz9')).toBe(false)
    const { resolveBoardPlayer } = await import('@/lib/decision-os/trade/sportPointsValue')
    expect(resolveBoardPlayer({ rosterPlayerId: 'fantrax:fx1', name: 'Alpha' }, out.ctx.board, undefined, out.ctx.rosterIndex)).toMatchObject({ ok: true, player: { id: 'a' } })
    expect(resolveBoardPlayer({ rosterPlayerId: 'fantrax:zz9', name: 'Nobody' }, out.ctx.board, undefined, out.ctx.rosterIndex)).toMatchObject({ ok: false })
  })

  it('audit: grades NCAAB on current-season projections and refuses last-season-only rosters', async () => {
    nbaPlayer('a', 'Alpha', 'C', { points: 40 }, 20)
    nbaPlayer('b', 'Beta', 'C', { points: 30 }, 20)
    nbaPlayer('c', 'Gamma', 'C', { points: 10 }, 20)
    schedule(['T1', 'T2'], 10, null)
    db.rosters = [{ playerData: { players: ['ri-a'] } }, { playerData: { players: ['ri-b'] } }]
    const league = { id: 'L1', settings: { scoring_mode: 'points' }, leagueType: 'redraft', leagueSize: 2 }
    const grade = () => createSportPointsGrader({ sport: 'NCAAB', league }, {
      loadBase: (args) => loadSportPointsBase({ ...args, now: NOW }),
    })!.grade([{ kind: 'player', name: 'Alpha', playerId: 'ri-a' }], [{ kind: 'player', name: 'Beta', playerId: 'ri-b' }])
    expect(await grade()).toMatchObject({ graded: false, reason: expect.stringContaining('College rosters turn over') })
    for (const p of db.projections) (p.adjustmentFactors as { sourceSeason: number }).sourceSeason = 2026
    const out = await grade()
    console.info('AUDIT NCAAB', JSON.stringify(out))
    expect(out).toMatchObject({ graded: true, giveValue: 300, getValue: 200 })
  })

  describe('soccer', () => {
    const GROUP: Record<string, string> = { Goalkeeper: 'goalkeepers' }
    // One player's matches: `apps` of `clubMatches`, each with the given per-match stats.
    function soccerPlayer(id: string, position: string, season: number, team: string, apps: number, stats: Record<string, number>, clubMatches = apps) {
      for (let m = 0; m < clubMatches; m++) {
        db.matchRows.push({
          playerId: id, season, team, gameId: `${season}-${team}-${m}:${GROUP[position] ?? 'fielders'}`,
          gameDate: new Date(Date.UTC(season, 8, 1 + m)),
          normalizedStatMap: { group: GROUP[position] ?? 'fielders', position, stats: { minutes_played: m < apps ? 90 : 0, ...(m < apps ? stats : {}) } },
        })
      }
      if (!db.identities.some((i) => i.id === id)) db.identities.push({ id, rollingInsightsId: `ri-${id}`, sleeperId: null, canonicalName: id })
    }
    function soccerBoard() {
      soccerPlayer('ace', 'Forward', 2026, 'ARS', 4, { goals: 0.75 })
      soccerPlayer('ace', 'Forward', 2025, 'ARS', 38, { goals: 0.25 })
      soccerPlayer('rookie', 'Forward', 2026, 'CHE', 4, { goals: 1 })
      soccerPlayer('gone', 'Forward', 2025, 'CHE', 35, { goals: 0.6 })
      soccerPlayer('keeper', 'Goalkeeper', 2026, 'ARS', 4, { saves: 3 })
      soccerPlayer('keeper', 'Goalkeeper', 2025, 'ARS', 38, { saves: 3 })
      soccerPlayer('back', 'Defender', 2026, 'CHE', 4, { assists: 0.25 })
      soccerPlayer('back', 'Defender', 2025, 'CHE', 30, { assists: 0.1 })
      soccerPlayer('wing', 'Forward', 2026, 'ARS', 4, { goals: 0.25 })
      soccerPlayer('wing', 'Forward', 2025, 'ARS', 30, { goals: 0.2 })
      schedule(['ARS', 'CHE'], 30, null)
    }

    it('grades on the published league points without rescoring supported stats', async () => {
      schedule(['ARS', 'CHE'], 30, null, 2026)
      const settings = { fantrax_settings: { scoringSystem: { type: 'POINTS_BASED' } } }
      const league = { id: 'L', platform: 'fantrax', platformLeagueId: 'source-L', leagueType: 'redraft', season: 2026, leagueSize: 2, settings }
      db.rosters = [{ playerData: { players: ['ace', 'wing'] } }]
      const exportRow = {
        source: 'fantrax-player-export', platformLeagueId: 'source-L', season: 2026,
        rulesDigest: fantraxSoccerRulesDigest(settings), through: '2026-10-19T12:00:00Z', fullPool: true,
        players: [
          { fantraxId: 'ace', name: 'Ace', position: 'FWD', fantasyPoints: 240, appearances: 12, clubMatches: 12 },
          { fantraxId: 'wing', name: 'Wing', position: 'FWD', fantasyPoints: 120, appearances: 10, clubMatches: 12 },
          ...Array.from({ length: 38 }, (_, i) => ({ fantraxId: 'fx' + i, name: 'Free ' + i, position: 'FWD', fantasyPoints: 60, appearances: 12, clubMatches: 12 })),
        ],
      }
      db.cache = [{ cacheKey: 'fantrax:soccer:player-points:L', data: exportRow }]
      const grader = createSportPointsGrader({ sport: 'SOCCER', league }, { loadBase: (args) => loadSportPointsBase({ ...args, now: NOW }) })!
      expect(await grader.grade([{ kind: 'player', rosterPlayerId: 'ace' }], [{ kind: 'player', rosterPlayerId: 'wing' }]))
        .toMatchObject({ graded: true, giveValue: 450, getValue: 150, basis: expect.stringContaining('published Fantrax fantasy-point totals') })
      const invalid = await loadSportPointsBase({ sport: 'SOCCER', league: { ...league, platformLeagueId: 'different' }, now: NOW })
      expect(invalid).toMatchObject({ ok: false, valuationGap: 'missing_projections' })
      const changed = await loadSportPointsBase({ sport: 'SOCCER', league: { ...league, settings: { fantrax_settings: { scoringSystem: { type: 'POINTS_BASED', rules: ['changed'] } } } }, now: NOW })
      expect(changed).toMatchObject({ ok: false, valuationGap: 'missing_projections' })
    })

    it('audit: assigns a real letter to a points trade with match evidence', async () => {
      soccerBoard()
      soccerPlayer('other', 'Forward', 2026, 'CHE', 4, { goals: 0.45 })
      soccerPlayer('other', 'Forward', 2025, 'CHE', 30, { goals: 0.3 })
      db.rosters = [{ playerData: { players: ['ri-ace'] } }, { playerData: { players: ['ri-other'] } }]
      const league = { id: 'L1', settings: {}, leagueType: 'redraft', leagueSize: 2 }
      const grade = await createSportPointsGrader({ sport: 'SOCCER', league }, {
        loadBase: (args) => loadSportPointsBase({ ...args, now: NOW }),
      })!.grade([{ kind: 'player', name: 'ace', playerId: 'ri-ace' }], [{ kind: 'player', name: 'other', playerId: 'ri-other' }])
      expect(grade).toMatchObject({ graded: true, letter: 'F', giveValue: 46, getValue: 25 })
    })

    it('applies the captured Fantrax own-goal penalty only with complete match receipts', async () => {
      const gameId = '20260228-19-12'
      const key = eplGoalKeyForRollingMatch(gameId)!
      const receipt = parseEplGoalReceipt(ownGoalTimeline.response, { eventId: '2267349', home: 'LIV', away: 'WHU', homeScore: 5, awayScore: 2 })
      expect(receipt?.ownGoals).toEqual([{ player: 'Axel Disasi', club: 'WHU' }])
      expect(parseEplGoalReceipt(ownGoalTimeline.response, { eventId: '2267349', home: 'LIV', away: 'WHU', homeScore: 4, awayScore: 2 })).toBeNull()

      soccerPlayer('disasi', 'Defender', 2026, '19', 12, { goals: 1 })
      soccerPlayer('other', 'Defender', 2026, '12', 12, { goals: 0 })
      for (const [index, row] of db.matchRows.entries()) {
        const match = index % 12
        if (match === 0) {
          row.season = 2025
          row.gameDate = new Date('2026-02-28T15:00:00Z')
        }
        row.gameId = match === 0 ? gameId : `202609${String(match).padStart(2, '0')}-19-12`
      }
      db.identities[0]!.canonicalName = 'Axel Disasi'
      db.identities[0]!.fantraxId = 'fx-disasi'
      db.identities[1]!.fantraxId = 'fx-other'
      db.cache = [{ cacheKey: key, data: receipt }, ...Array.from({ length: 11 }, (_, i) => i + 1).map((n) => ({
        cacheKey: eplGoalKeyForRollingMatch(`202609${String(n).padStart(2, '0')}-19-12`)!, data: { eventId: String(n), ownGoals: [] },
      }))]
      schedule(['LIV', 'WHU'], 30, null)
      const league = {
        id: 'L', platform: 'fantrax', leagueType: 'redraft', leagueSize: 2,
        settings: { fantrax_settings: { scoringSystem: eplFixture.info.scoringSystem } },
      }
      const verified = await loadSportPointsBase({ sport: 'SOCCER', league, now: NOW })
      db.cache.pop()
      const partial = await loadSportPointsBase({ sport: 'SOCCER', league, now: NOW })
      if (!verified.ok) throw new Error(verified.reason)
      if (!partial.ok) throw new Error(partial.reason)
      expect(verified.ctx.verifiedSoccerOwnGoals).toBe(true)
      expect(partial.ctx.verifiedSoccerOwnGoals).toBeUndefined()
      expect(verified.ctx.board[0]!.perGame).toBeCloseTo(partial.ctx.board[0]!.perGame - 3 / 12)
    })

    it('links a Fantrax Soccer roster from saved club and role evidence without a global ID', async () => {
      soccerBoard()
      soccerPlayer('free-agent', 'Forward', 2026, 'ARS', 12, { goals: 0.05 })
      Object.assign(db.identities.find((p) => p.id === 'ace')!, { position: 'FWD', currentTeam: 'ARS' })
      Object.assign(db.identities.find((p) => p.id === 'wing')!, { position: 'FWD', currentTeam: 'ARS' })
      db.rosters = [{ playerData: { source_provider: 'fantrax', players: ['fx-ace', 'fx-wing'], player_metadata: {
        'fx-ace': { name: 'ace', team: 'Arsenal', position: 'F' },
        'fx-wing': { name: 'wing', team: 'Arsenal', position: 'F' },
      } } }]
      const league = { id: 'L', platform: 'fantrax', leagueType: 'redraft', leagueSize: 2, settings: {} }
      const out = await loadSportPointsBase({ sport: 'SOCCER', league, now: NOW })
      if (!out.ok) throw new Error(out.reason)
      expect(out.ctx.rosterIndex?.get('fx-ace')?.id).toBe('ace')
      expect(out.ctx.rosterIndex?.get('fx-wing')?.id).toBe('wing')
      expect(out.ctx.rosterIndex?.has('ri-ace')).toBe(false)
      expect(out.ctx.replacementByPosition.get('FWD')?.name).toBe('free-agent')
      const grader = createSportPointsGrader({ sport: 'SOCCER', league }, { loadBase: async () => out })!
      expect(await grader.grade([{ kind: 'player', rosterPlayerId: 'fx-ace' }], [{ kind: 'player', rosterPlayerId: 'fx-wing' }]))
        .toMatchObject({ graded: true })
    })

    it('rejects ambiguous Fantrax IDs even when the other identity has no match stats', async () => {
      soccerBoard()
      db.identities.find((p) => p.id === 'ace')!.fantraxId = 'fx-ace'
      db.identities.find((p) => p.id === 'wing')!.fantraxId = 'fx-wing'
      db.identities.push({ id: 'another-ace', rollingInsightsId: 'ri-another-ace', sleeperId: null, fantraxId: 'fx-ace' })
      const league = { id: 'L1', platform: 'fantrax', settings: {}, leagueType: 'redraft', leagueSize: 2 }
      const out = await loadSportPointsBase({ sport: 'SOCCER', league, now: NOW })
      if (!out.ok) throw new Error(out.reason)
      expect(out.ctx.rosterIndex?.get('fx-wing')?.id).toBe('wing')
      expect(out.ctx.rosterIndex?.has('fx-ace')).toBe(false)
      expect(out.ctx.rosterIndex?.has('ace')).toBe(false)

      const grader = createSportPointsGrader({ sport: 'SOCCER', league }, {
        loadBase: (args) => loadSportPointsBase({ ...args, now: NOW }),
      })!
      const wing = { kind: 'player' as const, rosterPlayerId: 'fx-wing' }
      for (const ace of [
        { rosterPlayerId: 'fx-ace', playerId: 'fx-wing', name: 'ace' },
        { playerId: 'ace', name: 'ace' },
        { name: 'ace' },
      ]) {
        expect(await grader.grade([{ kind: 'player', ...ace }], [wing]))
          .toMatchObject({ graded: false, valuationGap: 'unresolved_player', reason: expect.stringContaining('verified Fantrax player ID') })
      }
    })

    it('grades from both seasons of match rows, on the 2026-27 season, never from stored projections', async () => {
      soccerBoard()
      const out = await loadSportPointsBase({ sport: 'SOCCER', league: null, now: NOW })
      if (!out.ok) throw new Error(out.reason)
      expect(out.ctx.window).toMatchObject({ season: 2026, seasonLabel: '2026-27', gamesRemaining: 30 })
      expect(out.ctx.valueKind).toBe('points')
      const ace = out.ctx.board.find((p) => p.name === 'ace')!
      // Four matches this season steadied by ten of last season's, on what an unsaved soccer league
      // scores: 6 a goal and 0.02 a minute (90 a match, every match).
      expect(ace).toMatchObject({ position: 'FWD', sampleGames: 14 })
      expect(ace.perGame).toBeCloseTo(6 * ((3 + 10 * 0.25) / 14) + 0.02 * 90, 6)
    })

    it('leaves last season’s departures off the board, and holds a newcomer to his own sample', async () => {
      soccerBoard()
      const out = await loadSportPointsBase({ sport: 'SOCCER', league: null, now: NOW })
      if (!out.ok) throw new Error(out.reason)
      expect(out.ctx.board.map((p) => p.name)).not.toContain('gone')
      expect(out.ctx.board.find((p) => p.name === 'rookie')!.sampleGames).toBe(4)
    })

    it('values a rotation player on the matches he plays, not on every match his club plays', async () => {
      soccerBoard()
      soccerPlayer('sub', 'Forward', 2026, 'ARS', 2, { goals: 0.75 }, 4)
      soccerPlayer('sub', 'Forward', 2025, 'ARS', 19, { goals: 0.25 }, 38)
      const out = await loadSportPointsBase({ sport: 'SOCCER', league: null, now: NOW })
      if (!out.ok) throw new Error(out.reason)
      const value = (name: string) => out.ctx.board.find((p) => p.name === name)!.perGame
      // His per-appearance line sits near the ace's; he plays about half the matches.
      expect(value('sub') / value('ace')).toBeLessThan(0.6)
    })
  })

  describe('NHL (goalies on the team-game scale, 2026-11-16)', () => {
    function nhlPlayer(id: string, name: string, position: string, rates: Record<string, number>, sample: number) {
      db.projections.push({
        playerId: id, playerName: name, position, season: 2026,
        adjustmentFactors: { perGameRates: rates, confidenceReasons: [`${sample} games in the season sample`], sourceSeason: 2025 },
      })
      db.identities.push({ id, canonicalName: name, rollingInsightsId: `ri-${id}`, sleeperId: null })
    }
    function nhlBoard() {
      for (let i = 0; i < 14; i++) nhlPlayer(`s${i}`, `Skater ${i}`, ['C', 'LW', 'RW', 'D'][i % 4]!, { goals: 0.2 + i * 0.02, assists: 0.3, shots_on_goal: 2.5 }, 82)
      // The same per-game line, over 62 games and over 24: a starter and a backup.
      nhlPlayer('starter', 'Starter', 'G', { win: 0.55, saves: 26, goals_allowed: 2.5 }, 62)
      nhlPlayer('backup', 'Backup', 'G', { win: 0.55, saves: 26, goals_allowed: 2.5 }, 24)
      for (let i = 0; i < 4; i++) nhlPlayer(`g${i}`, `Goalie ${i}`, 'G', { win: 0.4, saves: 24, goals_allowed: 3 }, 50)
    }

    it('🛑 a backup counts for the games he plays — the same line over 24 games is worth 24/62 of the starter’s', async () => {
      nhlBoard()
      schedule(['Team A', 'Team B', 'Team C', 'Team D'], 30, null)
      const out = await loadSportPointsBase({ sport: 'NHL', league: null, format: 'points', now: NOW })
      if (!out.ok) throw new Error(out.reason)
      const value = (name: string) => out.ctx.board.find((p) => p.name === name)!.perGame
      expect(value('Backup') / value('Starter')).toBeCloseTo(24 / 62, 6)
      expect(sportPointsBasis(out.ctx)).toContain('Goalies count for the share of team games they played')
    })
  })

  describe('MLB', () => {
    // Stored the way `mlbPerGameRates` writes them: engine keys, per APPEARANCE, target 2027 from 2026.
    type Run = { season?: number; computedAt?: Date }
    function mlbPlayer(id: string, name: string, position: string, rates: Record<string, number>, sample: number, run: Run = {}) {
      db.projections.push({
        playerId: id, playerName: name, position, season: run.season ?? 2027, computedAt: run.computedAt,
        adjustmentFactors: { perGameRates: rates, confidenceReasons: [`${sample} games in the season sample`], sourceSeason: 2026 },
      })
      db.identities.push({ id, rollingInsightsId: `ri-${id}`, sleeperId: null })
    }
    const hitter = (hr: number) => ({ ab: 3.8, h: 1, r: 0.6, hr, rbi: 0.6, sb: 0.1, tb: 1.6, bb: 0.4, bat_so: 0.9 })
    const starter = { ip: 6, outs: 18, so: 6.5, w: 0.4, l: 0.3, er: 2.2, p_h: 5, p_bb: 1.8 }
    function mlbBoard(run: Run = {}) {
      for (let i = 0; i < 12; i++) mlbPlayer(`h${i}`, `Hitter ${i}`, ['C', '1B', '2B', '3B', 'SS', 'LF'][i % 6]!, hitter(0.1 + i * 0.02), 150, run)
      mlbPlayer('ace', 'Ace', 'P', { ...starter, so: 7.5, er: 1.8 }, 32, run)
      mlbPlayer('half', 'Half Season', 'P', { ...starter, so: 7.5, er: 1.8 }, 16, run)
      mlbPlayer('closer', 'Closer', 'P', { ip: 1, outs: 3, so: 1.2, sv: 0.6, er: 0.3, p_h: 0.8, p_bb: 0.3 }, 60, run)
      for (let i = 0; i < 6; i++) mlbPlayer(`sp${i}`, `Starter ${i}`, 'P', { ...starter, so: 4 + i * 0.3 }, 30, run)
    }

    /*
     * Production on 2026-10-10: the writer stamped 10-09's run 2027 (no MLB game on file between postseason
     * rounds) and 10-10's run 2026 (five playoff games on file, all with a NULL season type). The 2027 rows
     * of 10-09 are still there, from before the batting and pitching rates landed — fielding only.
     */
    const CLUBS = Array.from({ length: 30 }, (_, i) => `Club ${i}`)
    function flickeredBoard() {
      mlbBoard({ season: 2026, computedAt: new Date('2026-10-10T07:50:55Z') })
      for (let i = 0; i < 12; i++) {
        mlbPlayer(`old${i}`, `Old Row ${i}`, 'SS', { E: 0.05, PO: 1.2 }, 140, { season: 2027, computedAt: new Date('2026-10-09T07:50:41Z') })
      }
    }

    it('keeps a future season when only a thin preseason schedule is posted', async () => {
      mlbBoard({ season: 2027 })
      schedule(['Club 0', 'Club 1'], 1, 'pre', 2027)
      const out = await loadSportPointsBase({ sport: 'MLB', league: null, format: 'points', now: NOW })
      expect(out).toMatchObject({
        ok: true,
        ctx: { window: { season: 2027, gamesRemaining: 162, scheduleKnown: false } },
      })
    })

    it('reads the newest run, not the highest season on file', async () => {
      flickeredBoard()
      schedule(CLUBS, 20, null, 2026)
      const out = await loadSportPointsBase({ sport: 'MLB', league: null, format: 'points', now: NOW })
      if (!out.ok) throw new Error(out.reason)
      expect(out.ctx.board.some((p) => p.name === 'Hitter 0')).toBe(true)
      expect(out.ctx.board.some((p) => p.name.startsWith('Old Row'))).toBe(false)
      expect(out.ctx.window).toMatchObject({ season: 2026, seasonLabel: '2026', gamesRemaining: 20, baselineSeasonLabel: null })
      expect(out.ctx.window.scheduleKnown).toBeUndefined()
    })

    it('prices next season once only the postseason clubs have a game left', async () => {
      flickeredBoard()
      // Four clubs still playing, untyped as in production: read as games left, they would price the deal on three.
      schedule(['Club 0', 'Club 1', 'Club 2', 'Club 3'], 3, null, 2026)
      const out = await loadSportPointsBase({ sport: 'MLB', league: null, format: 'points', now: NOW })
      if (!out.ok) throw new Error(out.reason)
      expect(out.ctx.window).toMatchObject({ season: 2027, seasonLabel: '2027', gamesRemaining: 162, scheduleKnown: false, baselineSeasonLabel: '2026' })
    })

    it('prices next season when this one has no game left at all, rather than refusing', async () => {
      flickeredBoard()
      db.games.push({ homeTeam: 'Club 0', awayTeam: 'Club 1', seasonType: null, startTime: new Date('2026-09-27T20:00:00Z'), season: 2026 })
      const out = await loadSportPointsBase({ sport: 'MLB', league: null, format: 'points', now: NOW })
      if (!out.ok) throw new Error(out.reason)
      expect(out.ctx.window).toMatchObject({ season: 2027, gamesRemaining: 162, scheduleKnown: false })
    })

    it('counts next season’s schedule once it is posted', async () => {
      flickeredBoard()
      schedule(['Club 0', 'Club 1'], 2, null, 2026)
      schedule(CLUBS, 40, null, 2027)
      const out = await loadSportPointsBase({ sport: 'MLB', league: null, format: 'points', now: NOW })
      if (!out.ok) throw new Error(out.reason)
      expect(out.ctx.window).toMatchObject({ season: 2027, seasonLabel: '2027', gamesRemaining: 40 })
      expect(out.ctx.window.scheduleKnown).toBeUndefined()
    })

    it('still counts the last day of the regular season, when every club plays once', async () => {
      flickeredBoard()
      schedule(CLUBS, 1, null, 2026)
      const out = await loadSportPointsBase({ sport: 'MLB', league: null, format: 'points', now: NOW })
      if (!out.ok) throw new Error(out.reason)
      expect(out.ctx.window).toMatchObject({ season: 2026, gamesRemaining: 1 })
    })

    it('prices the whole 162-game season ahead when the schedule is not posted, and says so', async () => {
      mlbBoard()
      const out = await loadSportPointsBase({ sport: 'MLB', league: null, now: NOW })
      if (!out.ok) throw new Error(out.reason)
      expect(out.ctx.window).toMatchObject({ season: 2027, seasonLabel: '2027', gamesRemaining: 162, scheduleKnown: false, baselineSeasonLabel: '2026' })
    })

    it('puts a starter on the team-game scale — the same line over half the starts is worth half', async () => {
      mlbBoard()
      const out = await loadSportPointsBase({ sport: 'MLB', league: null, format: 'points', now: NOW })
      if (!out.ok) throw new Error(out.reason)
      const value = (name: string) => out.ctx.board.find((p) => p.name === name)!.perGame
      expect(value('Half Season') / value('Ace')).toBeCloseTo(0.5, 6)
      // Per start the ace scores far more than an everyday hitter scores per game; per team game he does not.
      expect(value('Ace')).toBeLessThan(value('Hitter 11') * 2)
    })

    it('files pitchers as SP and RP so they fill the lineup’s pitching slots', async () => {
      mlbBoard()
      const out = await loadSportPointsBase({ sport: 'MLB', league: null, format: 'points', now: NOW })
      if (!out.ok) throw new Error(out.reason)
      const pos = (name: string) => out.ctx.board.find((p) => p.name === name)!.position
      expect(pos('Ace')).toBe('SP')
      expect(pos('Closer')).toBe('RP')
      expect([...out.ctx.replacementByPosition.keys()]).not.toContain('P')
    })

    it('measures hitters only against hitters in a 5x5 — adding pitchers moves no hitter', async () => {
      for (let i = 0; i < 12; i++) mlbPlayer(`h${i}`, `Hitter ${i}`, ['C', '1B', '2B', '3B', 'SS', 'LF'][i % 6]!, hitter(0.1 + i * 0.02), 150)
      mlbPlayer('ace', 'Ace', 'P', starter, 32)
      const few = await loadSportPointsBase({ sport: 'MLB', league: null, format: 'mlb_5x5', now: NOW })
      for (let i = 0; i < 6; i++) mlbPlayer(`sp${i}`, `Starter ${i}`, 'P', { ...starter, so: 4 + i * 0.3 }, 30)
      const many = await loadSportPointsBase({ sport: 'MLB', league: null, format: 'mlb_5x5', now: NOW })
      if (!few.ok || !many.ok) throw new Error('not loaded')
      expect(many.ctx.valueKind).toBe('categories')
      expect(many.ctx.categoryList).toBe('R, HR, RBI, SB, AVG, W, SV, K, ERA and WHIP')
      const hitterValue = (ctx: typeof few.ctx) => ctx.board.find((p) => p.name === 'Hitter 5')!.perGame
      expect(hitterValue(many.ctx)).toBeCloseTo(hitterValue(few.ctx), 9)
    })

    it('values a league on its own stored 5x5, roto included', async () => {
      mlbBoard()
      const settings = { scoring_mode: 'roto', category_preset_id: 'mlb_5x5', category_record_mode: 'roto' }
      const out = await loadSportPointsBase({ sport: 'MLB', league: { id: 'L', settings, leagueType: 'redraft', leagueSize: 12 }, now: NOW })
      if (!out.ok) throw new Error(out.reason)
      expect(out.ctx.valueKind).toBe('categories')
    })

    it('does not pause a complete board because most of it is call-ups short of the at-bat bar', async () => {
      mlbBoard()
      // Two call-ups for every regular: past ten games, under a hundred at-bats.
      for (let i = 0; i < 40; i++) mlbPlayer(`cu${i}`, `Call-Up ${i}`, '2B', { ...hitter(0.05), ab: 2.5 }, 15)
      const out = await loadSportPointsBase({ sport: 'MLB', league: null, format: 'points', now: NOW })
      if (!out.ok) throw new Error(out.reason)
      expect(out.ctx.board.find((p) => p.name === 'Call-Up 0')!.sampleBar).toMatchObject({ ok: false, has: '38 at-bats' })
    })

    it('grades nothing off the old fielding-only rows', async () => {
      mlbPlayer('old', 'Old Row', 'SS', { E: 0.05, PO: 1.2 }, 140)
      const out = await loadSportPointsBase({ sport: 'MLB', league: null, format: 'points', now: NOW })
      expect(out).toMatchObject({ ok: false, reason: expect.stringMatching(/^No MLB projection could be scored/) })
    })
  })

  describe('category leagues', () => {
    // Same points, rebounds and assists; one makes his shots and protects the ball, the other does not.
    function categoryBoard() {
      const base = { points: 22, total_rebounds: 6, assists: 5, steals: 1, blocks: 0.5, three_points_made: 2 }
      nbaPlayer('eff', 'Efficient', 'SF', { ...base, field_goals_made: 9, field_goals_attempted: 16, free_throws_made: 4, free_throws_attempted: 4.5, turnovers: 1.5 })
      nbaPlayer('ineff', 'Inefficient', 'SF', { ...base, field_goals_made: 8, field_goals_attempted: 22, free_throws_made: 3, free_throws_attempted: 6, turnovers: 4 })
      nbaPlayer('mid', 'Middle', 'SF', { ...base, points: 15, field_goals_made: 6, field_goals_attempted: 13, free_throws_made: 2, free_throws_attempted: 2.6, turnovers: 2 })
      schedule(['T1', 'T2'], 10, null)
    }
    const NINE_CAT = { scoring_mode: 'h2h_category', category_preset_id: 'nba_9cat', category_record_mode: 'each' }

    it('values a league on its own stored 9-category preset', async () => {
      categoryBoard()
      const out = await loadSportPointsBase({ sport: 'NBA', league: { id: 'L', settings: NINE_CAT, leagueType: 'redraft', leagueSize: 12 }, now: NOW })
      if (!out.ok) throw new Error(out.reason)
      expect(out.ctx.valueKind).toBe('categories')
      expect(out.ctx.categoryList).toBe('PTS, REB, AST, STL, BLK, TO, FG%, FT% and 3PM')
      const value = (name: string) => out.ctx.board.find((p) => p.name === name)!.perGame
      // A points scorer could not tell these two apart; categories can.
      expect(value('Efficient')).toBeGreaterThan(value('Inefficient'))
    })

    it('scores the open analyzer on the category preset it was asked for, and on points by default', async () => {
      categoryBoard()
      const cats = await loadSportPointsBase({ sport: 'NBA', league: null, format: 'nba_9cat', now: NOW })
      if (!cats.ok) throw new Error(cats.reason)
      expect(cats.ctx.valueKind).toBe('categories')
      const points = await loadSportPointsBase({ sport: 'NBA', league: null, now: NOW })
      if (!points.ok) throw new Error(points.reason)
      expect(points.ctx.valueKind).toBe('points')
      expect(points.ctx.categoryList).toBeNull()
    })

    it('scores a league by its own settings even when the analyzer asked for categories', async () => {
      categoryBoard()
      const out = await loadSportPointsBase({ sport: 'NBA', league: { id: 'L', settings: { scoring_mode: 'points' }, leagueType: 'redraft', leagueSize: 12 }, format: 'nba_9cat', now: NOW })
      if (!out.ok) throw new Error(out.reason)
      expect(out.ctx.valueKind).toBe('points')
    })

    it('refuses categories for college basketball, whose feed carries no shot attempts', async () => {
      categoryBoard()
      const out = await loadSportPointsBase({ sport: 'NCAAB', league: null, format: 'nba_9cat', now: NOW })
      expect(out).toMatchObject({ ok: false, reason: expect.stringMatching(/^Category grades are not available for NCAAB/) })
    })

    it('refuses a category league it cannot read rather than grading it on points', async () => {
      categoryBoard()
      // 9-cat roto is a supported native format now; an 8-cat roto league is not one we offer or read.
      const out = await loadSportPointsBase({ sport: 'NBA', league: { id: 'L', settings: { scoring_mode: 'roto', category_preset_id: 'nba_8cat_standard', category_record_mode: 'roto' }, leagueType: 'redraft', leagueSize: 12 }, now: NOW })
      expect(out).toMatchObject({ ok: false, reason: expect.stringMatching(/category grades cover the standard 8- and 9-category head-to-head setups/) })
    })
  })

  it('says the schedule is missing rather than that the season is over', async () => {
    nbaPlayer('a', 'Alpha', 'C', { points: 30 })
    const out = await loadSportPointsBase({ sport: 'NBA', league: null, now: NOW })
    expect(out).toMatchObject({ ok: false, reason: expect.stringMatching(/schedule is not on file/) })
  })

  it('pauses a board whose projections rest on a handful of games', async () => {
    for (let i = 0; i < 10; i++) nbaPlayer(`n${i}`, `Thin ${i}`, 'C', { goals: 1, assists: 1 }, 3)
    db.projections.forEach((p) => { p.adjustmentFactors = { ...(p.adjustmentFactors as object), sourceSeason: 2026 } })
    schedule(['T1', 'T2'], 10, null)
    const out = await loadSportPointsBase({ sport: 'NHL', league: null, now: NOW })
    expect(out).toMatchObject({ ok: false, reason: expect.stringMatching(/^NHL projections are switching/) })
  })
})
