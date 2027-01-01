/**
 * An imported Sleeper NBA league is priced on its own `scoring_settings` (2026-12-24), through the real loaders: My Team's
 * projection, the trade board and the waiver board. Before, all three used AllFantasy's default points.
 * The rulebook is the one most Sleeper NBA leagues carry, technical and flagrant fouls included.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ projections: [] as Row[], identities: [] as Row[], rosters: [] as Row[], cache: [] as Row[] }))
const slate = vi.hoisted(() => ({ byTeamDay: new Map<string, Map<string, Date>>() }))

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([k, cond]) => {
    if (!(k in row)) return true
    if (cond && typeof cond === 'object' && 'in' in cond) return (cond as { in: unknown[] }).in.includes(row[k])
    return cond && typeof cond === 'object' ? true : row[k] === cond
  })
}

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    aFProjectionSnapshot: {
      findFirst: async () => ({ season: 2026 }),
      findMany: async () => db.projections,
    },
    sportsGame: {
      findFirst: async () => ({ id: 'g' }),
      findMany: async () => Array.from({ length: 40 }, (_, i) => ({ homeTeam: 'BOS', awayTeam: 'NYK', seasonType: null, season: 2026, startTime: new Date(Date.UTC(2026, 11, 25 + i)) })),
    },
    playerIdentityMap: { findMany: async (a: { where?: Row }) => db.identities.filter((r) => matches(r, a.where)) },
    sportsPlayer: { findMany: async () => [] },
    fantasyStatLine: { findMany: async () => [] },
    league: { findUnique: async () => null },
    leagueTeam: { findFirst: async () => ({ platformUserId: 'me', externalId: 'T1' }) },
    roster: { findFirst: async () => db.rosters[0], findMany: async () => db.rosters },
    sportsDataCache: {
      findMany: async () => [],
      findUnique: async ({ where }: { where: { cacheKey: string } }) => db.cache.find((r) => r.cacheKey === where.cacheKey) ?? null,
    },
    playerGameStat: { findFirst: async () => null, findMany: async () => [] },
  },
}))
vi.mock('@/lib/redraft/lineupLock', async (orig) => ({
  ...(await orig<typeof import('@/lib/redraft/lineupLock')>()),
  buildWeekKickoffMap: async () => ({ byTeam: new Map(), firstKickoff: null, byTeamDay: slate.byTeamDay, opponentsByTeamDay: new Map(), warnings: [] }),
}))
vi.mock('@/lib/af-projections/factors/factorTables', () => ({ loadFactorTable: async () => null, liveFactorAdjustments: async () => new Map() }))
vi.mock('@/lib/redraft/importedGameLogIdBridge', () => ({
  bridgeImportedGameLogIds: async (a: { rosterIds: string[] }) => ({ gameLogIds: a.rosterIds.map((id) => id.slice(2)), rosterIdFor: (id: string) => `s-${id}` }),
}))

import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { leagueScoringNotes } from '@/lib/core-app/leagueScoringNotes'
import type { LineupPlayer } from '@/lib/core-app/myTeam'
import { applyDailySportToLineup } from '@/lib/core-app/myTeamDailySport'
import { scoringNoteText } from '@/lib/core-app/myTeamReasonText'
import { readImportedPointsWeights } from '@/lib/decision-os/trade/importedPointsScoring'
import { loadSportPointsBase, type SportPointsLeague } from '@/lib/decision-os/trade/sportPointsContext'
import { sportPointsBasis } from '@/lib/decision-os/trade/sportPointsValue'
import { prisma } from '@/lib/prisma'
import { buildDailySportForm, type DailySportFormBlob } from '@/lib/projections/dailySportForm'
import { clearDailySportFormMemo, dailyFormKey, dailyFormPointerKey } from '@/lib/projections/dailySportFormStore'
import { resolveLeagueScoringRules } from '@/lib/redraft/leagueScoringRules'
import { buildLeagueStatScorer } from '@/lib/redraft/scoringEngine'
import { normalizeNbaGameStats } from '@/lib/scoring-runtime/dailySportStatNormalization'
import { NBA_CONFIG } from '@/lib/sportConfig/configs/nba'
import { loadSeasonRateWaiverBoard } from '@/lib/waivers/seasonRateWaiverBoard'

const NOW = new Date('2026-12-24T12:00:00Z')
const RULES = { pts: 0.5, reb: 1, ast: 1, stl: 2, blk: 2, to: -1, tpm: 0.5, dd: 1, td: 2, tf: -2, ff: -2, bonus_pt_40p: 2, bonus_pt_50p: 2 }
const NOTE = 'This league also scores technical fouls and flagrant fouls. Our game data does not carry them, so these numbers leave them out.'
const settingsOf = (scoring: Row = RULES) => ({
  scoring_settings: scoring,
  source_tracking: { source_provider: 'sleeper' },
  roster_positions: ['C', 'BN'],
})
const leagueOf = (settings: Row = settingsOf(), platform = 'sleeper'): SportPointsLeague =>
  ({ id: 'L1', platform, settings, leagueType: 'redraft', leagueSize: 2, season: 2026 }) as SportPointsLeague

/** The line in the report: 20 points, 10 rebounds, 5 assists, 2 steals, a block, 3 turnovers and 2 threes. */
const LINE = {
  points: 20, total_rebounds: 10, assists: 5, steals: 2, blocks: 1, turnovers: 3, three_points_made: 2,
}
const BIG = { ...LINE, points: 52 }

function player(id: string, line: Row, games: Row[]) {
  db.projections.push({
    playerId: id, playerName: id, position: 'C', season: 2026,
    adjustmentFactors: { perGameRates: line, confidenceReasons: ['30 games in the season sample'], sourceSeason: 2026 },
  })
  db.identities.push({ id, canonicalName: id, rollingInsightsId: null, sleeperId: null, sleeperNbaId: `s-${id}`, currentTeam: 'BOS', position: 'C' })
  return games.map((map, i) => ({
    playerId: id, gameId: `${id}-${i}`, providerGameId: `${id}-${i}`, gameDate: new Date(Date.UTC(2026, 11, 1 + i)),
    season: 2026, team: 'BOS', normalizedStatMap: { ...map, offensive_rebounds: 3, defensive_rebounds: 7 },
  }))
}

function store(rows: Parameters<typeof buildDailySportForm>[0]['rows'], edit: (blob: DailySportFormBlob) => void = () => {}) {
  const blob = buildDailySportForm({
    sport: 'NBA', season: 2026, rows, identityPositions: new Map([['mine', 'C'], ['free', 'C'], ['theirs', 'C']]),
    normalizer: normalizeNbaGameStats, computedAt: NOW,
  })
  edit(blob)
  const expiresAt = new Date('2027-01-24T00:00:00Z')
  db.cache = [
    { cacheKey: dailyFormPointerKey('NBA'), data: { season: 2026 }, expiresAt },
    { cacheKey: dailyFormKey('NBA', 2026), data: blob, expiresAt },
  ]
}

async function boardFor(league: SportPointsLeague) {
  const out = await loadSportPointsBase({ sport: 'NBA', league, now: NOW })
  if (!out.ok) throw new Error(out.reason)
  return out.ctx
}
const perGame = (ctx: Awaited<ReturnType<typeof boardFor>>, id: string) => ctx.board.find((p) => p.id === id)!.perGame

let games: Parameters<typeof store>[0]
beforeEach(() => {
  clearDailySportFormMemo()
  db.projections = []
  db.identities = []
  const none = { ...LINE, points: 8, total_rebounds: 4 }
  games = [
    ...player('mine', LINE, [LINE, LINE, LINE, LINE]),
    ...player('free', { ...LINE, points: 28 }, [BIG, LINE, LINE, LINE]),
    ...player('theirs', none, [none, none, none, none]),
  ]
  db.rosters = [
    { platformUserId: 'me', playerData: { players: ['s-mine'], starters: ['s-mine'] } },
    { platformUserId: 'you', playerData: { players: ['s-theirs'], starters: ['s-theirs'] } },
  ]
  store(games)
  slate.byTeamDay = new Map([['BOSTON CELTICS', new Map([['2026-12-23', NOW], ['2026-12-25', NOW]])]])
})

describe('one game under a Sleeper NBA league’s rules', () => {
  const score = (settings: unknown, line: Row, platform?: string) =>
    buildLeagueStatScorer({ sport: 'NBA', settings, platform })!(normalizeNbaGameStats(line).stats)

  it('scores the reported line 30, not the default 48, with or without the platform', () => {
    expect(score(settingsOf(), LINE)).toBeCloseTo(30, 5)
    expect(score({ scoring_settings: RULES }, LINE, 'sleeper')).toBeCloseTo(30, 5)
    expect(score({}, LINE)).toBeCloseTo(48, 5)
  })

  it('counts the 40 and 50-point bonuses together, and the split rebounds beside the total', () => {
    expect(score(settingsOf(), BIG)).toBeCloseTo(30 + 32 * 0.5 + 4, 5)
    expect(score(settingsOf({ reb: 1, oreb: 0.5, dreb: 0.25 }), { ...LINE, offensive_rebounds: 4, defensive_rebounds: 6 })).toBeCloseTo(13.5, 5)
  })

  it('reads missed shots, attempts and the assist and rebound bonuses', () => {
    const shots = { field_goals_made: 8, field_goals_attempted: 20, three_points_made: 2, three_points_attempted: 7, free_throws_made: 3, free_throws_attempted: 5, assists: 15, total_rebounds: 20 }
    expect(score(settingsOf({ fgmi: -1 }), shots)).toBeCloseTo(-12, 5)
    expect(score(settingsOf({ tpa: -1 }), shots)).toBeCloseTo(-7, 5)
    expect(score(settingsOf({ tpmi: -1, ftmi: -1 }), shots)).toBeCloseTo(-7, 5)
    expect(score(settingsOf({ bonus_ast_15p: 3, bonus_reb_20p: 4 }), shots)).toBeCloseTo(7, 5)
  })

  it('names what it cannot count; other hosts still refuse', () => {
    const read = readImportedPointsWeights({ sport: 'NBA', platform: 'sleeper', settings: settingsOf({ pts: 1, plus_minus: 0.25, tf: 0, mystery: 2 }) })
    expect(read).toEqual({ weights: { pts: 1 }, leftOut: ['plus/minus', 'mystery'] })
    expect(readImportedPointsWeights({ sport: 'NBA', platform: 'yahoo', settings: settingsOf() }).weights).toBeUndefined()
  })

  it('leaves AllFantasy scoring alone: native, moved onto AllFantasy, or edited by the commissioner', () => {
    const native = resolveLeagueScoringRules({ sport: 'NBA', settings: {} })
    expect(native).toEqual({ categories: NBA_CONFIG.scoringCategories, overrides: {} })
    for (const league of [
      { settings: settingsOf(), platform: 'manual' },
      { settings: { ...settingsOf(), nativeConversion: { conversionId: 'c' } } },
      { settings: { ...settingsOf(), switching: { official: { at: '2026-12-01T00:00:00Z', byUserId: 'u' } } } },
      { settings: { scoring_settings: RULES } },
    ]) expect(resolveLeagueScoringRules({ sport: 'NBA', ...league })).toEqual(native)
    const edited = resolveLeagueScoringRules({ sport: 'NBA', settings: { ...settingsOf(), sportConfig: { categoryPoints: { pts: 3 } } } })
    expect(edited).toMatchObject({ overrides: { pts: 3 } })
    expect(edited).not.toHaveProperty('rulesLeftOut')
  })
})

describe('the screens', () => {
  it('trade value follows the league’s rules, bonuses at the rate each player earned them', async () => {
    const ctx = await boardFor(leagueOf())
    // mine: 29 from the average line, a double-double every game.
    expect(perGame(ctx, 'mine')).toBeCloseTo(30, 5)
    // free: 28 a game is 33, +1 double-double, and one game in four past both 40 and 50.
    expect(perGame(ctx, 'free')).toBeCloseTo(33 + 1 + 1, 5)
    expect(perGame(ctx, 'theirs')).toBeCloseTo(17, 5)
    expect(sportPointsBasis(ctx)).toContain(NOTE)
    expect(sportPointsBasis(ctx)).not.toContain('are not projected')
  })

  it('the waiver number is the same board number, with the note', async () => {
    const ctx = await boardFor(leagueOf())
    const board = await loadSeasonRateWaiverBoard({
      prisma: prisma as never, league: { id: 'L1', settings: settingsOf(), platform: 'sleeper' },
      plan: { sport: 'NBA', kind: 'per_game', basis: 'league_value_board' }, userId: 'u1', limit: 5,
      valueBoard: async () => ({ kind: 'ok', sport: 'NBA', ctx, byId: new Map(ctx.board.map((p) => [p.id, p])) }),
    })
    expect(board.currentLineupPoints).toBeCloseTo(30, 5)
    expect(board.candidates).toMatchObject([{ name: 'free', projectedPoints: 35, gain: 5 }])
    expect(board.notes).toContain(NOTE)
  })

  it('My Team projects the league’s own points for the week', async () => {
    const mine = { sleeperId: 's-mine', name: 'mine', position: 'C', team: 'BOS', sport: 'NBA', afProjectedPoints: null, gameContext: null, injuryStatus: null, ruledOut: false } as unknown as LineupPlayer
    const league = { sport: 'NBA', season: 2026, platform: 'sleeper' }
    await applyDailySportToLineup(new Map([['s-mine', mine]]), { ...league, settings: settingsOf() }, NOW)
    expect(mine.afProjectedPoints).toBeCloseTo(60, 1)
    const native = { ...mine, afProjectedPoints: null } as LineupPlayer
    await applyDailySportToLineup(new Map([['s-mine', native]]), { ...league, settings: {} }, NOW)
    expect(native.afProjectedPoints).toBeCloseTo(96, 1)
  })

  it('says which rules are left out, in English and Spanish, and never calls them football rules', () => {
    expect(leagueScoringNotes({ sport: 'NBA', settings: settingsOf(), platform: 'sleeper' }, RULES)).toEqual([NOTE])
    expect(leagueScoringNotes({ sport: 'NBA', settings: settingsOf({ pts: 1 }) }, { pts: 1 })).toEqual([])
    const es = 'Esta liga también puntúa faltas técnicas y faltas flagrantes. Nuestros datos de partidos no las traen, así que estos números no las incluyen.'
    expect(scoringNoteText(NOTE, 'es')).toBe(es)
    expect(coreUiCopy(NOTE, 'es')).toBe(es)
  })

  it('names the bonuses too while no game sums are stored, or they predate the 40-point count', async () => {
    db.cache = []
    const bare = await boardFor(leagueOf())
    expect(perGame(bare, 'mine')).toBeCloseTo(29, 5)
    expect(bare.rulesLeftOut).toEqual(['double-doubles', 'triple-doubles', '40+ point games', '50+ point games', 'technical fouls', 'flagrant fouls'])
    clearDailySportFormMemo()
    store(games, (blob) => { for (const p of Object.values(blob.players)) for (const key of ['oreb', 'dreb', 'pts_40', 'pts_50']) delete p.ss[key] })
    const old = await boardFor(leagueOf())
    expect(perGame(old, 'mine')).toBeCloseTo(30, 5)
    expect(old.rulesLeftOut).toEqual(['40+ point games', '50+ point games', 'technical fouls', 'flagrant fouls'])
  })

  it('a native NBA board is exactly what it was: default points, no bonuses, the old sentence', async () => {
    const ctx = await boardFor(leagueOf({}, 'manual'))
    expect(perGame(ctx, 'mine')).toBeCloseTo(46.5, 5)
    expect(ctx).not.toHaveProperty('rulesLeftOut')
    expect(sportPointsBasis(ctx)).toContain('Double-double and triple-double bonuses are not projected.')
  })
})

it('keeps complete weights after a dynasty switch and refuses unknown awards', async () => {
  const { convertibleSleeperNba, importedProScoring } = await import('@/lib/redraft/importedProScoring')
  const categories = NBA_CONFIG.scoringCategories
  const weights = convertibleSleeperNba(settingsOf({ pts: 2, ast: 3 }), categories)
  expect(weights).toMatchObject({ pts: 2, ast: 3 })
  expect(convertibleSleeperNba(settingsOf({ pts: 1, mystery: 2 }), categories)).toBeNull()
  const settings = { nativeConversion: { conversionId: 'c' }, sleeperNbaConversionWeights: weights }
  expect(importedProScoring('NBA', settings, categories, 'manual')?.overrides).toEqual(weights)
  expect(buildLeagueStatScorer({ sport: 'NBA', settings, platform: 'manual' })!({ pts: 10, ast: 3 })).toBe(29)
})
