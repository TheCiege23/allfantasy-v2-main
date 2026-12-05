/**
 * Season-end audit finding 8 (owner, 2026-12-05, "Yes, start finding 8"): next season's draft order in a
 * season-total best ball league comes from POINTS, fewest first, never from the head-to-head record its
 * schedule still produces. The record decides nothing in that league, so seating a draft by it is noise.
 *
 * Every path that seats a draft from last season's standings is pinned here:
 *  - the automatic rookie / next-draft order (`automaticRookieOrderMethod` → the engine, or the fallback sort);
 *  - a redraft renewal's "Last season's standings" / "Reverse standings" (`worstToFirstDraftRosterIds`);
 *  - the dynasty rookie order the Draft tab previews and a new draft is seated from (`computeRookieDraftOrder`).
 * The commissioner's paid Max PF choice, the lottery and a switched-off order are untouched, and every
 * head-to-head league keeps worst record first.
 */
import { describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  redraftRosterFindMany: vi.fn(),
  finalRound: vi.fn(),
  leagueFindUnique: vi.fn(),
  rosterFindMany: vi.fn(),
  loadInput: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/rookie-order/liveRookieOrderService', async (orig) => ({
  ...(await orig<typeof import('@/lib/rookie-order/liveRookieOrderService')>()),
  isLeagueEntitledToLiveRookieOrder: vi.fn(async () => true),
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    redraftRoster: { findMany: m.redraftRosterFindMany },
    redraftPlayoffRound: { findFirst: m.finalRound },
    league: { findUnique: m.leagueFindUnique },
    roster: { findMany: m.rosterFindMany },
  },
}))
vi.mock('@/lib/rookie-order/loadRookieOrderInput', () => ({ loadRookieOrderInput: m.loadInput }))

import { automaticRookieOrderMethod } from '@/lib/rookie-order/automaticRookieOrder'
import { engineConfigForMethod, engineRookieOrderForNextDraft } from '@/lib/rookie-order/nextDraftRookieOrder'
import { rookieOrderFromStandings } from '@/lib/live-draft-engine/createNextLeagueDraft'
import { worstToFirstDraftRosterIds } from '@/lib/redraft/offseason/renewRedraftLeague'
import { isSeasonTotalBestBallLeague } from '@/lib/bestball/seasonTotalLeague'
import { computeRookieDraftOrder } from '@/lib/league/rookieDraftOrder'
import { rookieOrderWords } from '@/lib/season-rollover/dynastyRolloverWizard'
import type { LoadedRookieOrderInput } from '@/lib/rookie-order/loadRookieOrderInput'

const bestBall = (bb: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  league_type: 'best_ball',
  best_ball_settings: bb,
  ...extra,
})
const SEASON_TOTAL = bestBall({ matchupFormat: 'cumulative', playoffFormat: 'none', playoffTeams: 0 })
// A league created before no-playoffs became the default: still cumulative, still a bracket.
const SEASON_TOTAL_LEGACY_BRACKET = bestBall({ matchupFormat: 'cumulative', playoffFormat: 'advancement', playoffTeams: 4 })
// No stated format: cumulative scoring decides, as normalizeBestBallSettings reads it.
const SEASON_TOTAL_BY_FLAG = bestBall({ cumulativeScoring: true })
const H2H = bestBall({ matchupFormat: 'h2h', playoffFormat: 'bracket', playoffTeams: 4 })
const TOURNAMENT = bestBall({ matchupFormat: 'cumulative', contestStructure: 'tournament' })
const ON_PF = { rookie_draft_order: { enabled: true, mode: 'reverse_max_pf' } }
const OFF = { rookie_draft_order: { enabled: false } }

const yes = async () => true
const no = async () => false

describe('isSeasonTotalBestBallLeague', () => {
  it('cumulative best ball, by format, by flag, by the league columns', () => {
    expect(isSeasonTotalBestBallLeague({ settings: SEASON_TOTAL })).toBe(true)
    expect(isSeasonTotalBestBallLeague({ settings: SEASON_TOTAL_BY_FLAG })).toBe(true)
    expect(isSeasonTotalBestBallLeague({ bestBallMode: true, settings: { best_ball_settings: { matchupFormat: 'cumulative' } } })).toBe(true)
    expect(isSeasonTotalBestBallLeague({ leagueType: 'best_ball', settings: { best_ball_settings: { matchupFormat: 'cumulative' } } })).toBe(true)
  })
  it('[control] head-to-head, a tournament, a league that is not best ball, nothing at all', () => {
    expect(isSeasonTotalBestBallLeague({ settings: H2H })).toBe(false)
    expect(isSeasonTotalBestBallLeague({ settings: TOURNAMENT })).toBe(false)
    expect(isSeasonTotalBestBallLeague({ leagueType: 'redraft', settings: { best_ball_settings: { matchupFormat: 'cumulative' } } })).toBe(false)
    expect(isSeasonTotalBestBallLeague(null)).toBe(false)
  })
})

describe('automaticRookieOrderMethod: a season-total league is seated by points', () => {
  it('the free default reads points, fewest first', async () => {
    expect(await automaticRookieOrderMethod({ userId: 'c', settings: SEASON_TOTAL })).toBe('reverse_points')
    expect(await automaticRookieOrderMethod({ userId: null, settings: SEASON_TOTAL_LEGACY_BRACKET })).toBe('reverse_points')
    expect(await automaticRookieOrderMethod({ userId: 'c', settings: SEASON_TOTAL_BY_FLAG })).toBe('reverse_points')
  })
  it('the league columns count: a best ball league whose settings never said league_type', async () => {
    const settings = { best_ball_settings: { matchupFormat: 'cumulative' } }
    expect(await automaticRookieOrderMethod({ userId: 'c', settings, bestBallMode: true })).toBe('reverse_points')
    expect(await automaticRookieOrderMethod({ userId: 'c', settings, leagueType: 'best_ball' })).toBe('reverse_points')
    // [control] the same settings on a league that is not best ball.
    expect(await automaticRookieOrderMethod({ userId: 'c', settings, leagueType: 'dynasty' })).toBe('reverse_standings')
  })
  it('the paid Max PF choice stays Max PF; without the plan it falls to points, not the record', async () => {
    const settings = { ...SEASON_TOTAL, ...ON_PF }
    expect(await automaticRookieOrderMethod({ userId: 'c', settings }, { isEntitled: yes })).toBe('max_pf')
    expect(await automaticRookieOrderMethod({ userId: 'c', settings }, { isEntitled: no })).toBe('reverse_points')
    expect(await automaticRookieOrderMethod({ userId: null, settings })).toBe('reverse_points')
  })
  it('switched off, or the commissioner’s own order: still nothing', async () => {
    expect(await automaticRookieOrderMethod({ userId: 'c', settings: { ...SEASON_TOTAL, ...OFF } })).toBeNull()
    expect(await automaticRookieOrderMethod({ userId: 'c', settings: SEASON_TOTAL }, { configMethod: 'commissioner' })).toBeNull()
  })
  it('[control] head-to-head best ball, a tournament and a plain league keep worst record first', async () => {
    expect(await automaticRookieOrderMethod({ userId: 'c', settings: H2H })).toBe('reverse_standings')
    expect(await automaticRookieOrderMethod({ userId: 'c', settings: TOURNAMENT })).toBe('reverse_standings')
    expect(await automaticRookieOrderMethod({ userId: 'c', settings: {} })).toBe('reverse_standings')
  })
})

// Six teams. The head-to-head record and the points disagree on purpose: W went 11-2 on a soft
// schedule with the fewest points; P went 2-11 on a hard one with the second-most points.
const ROWS = [
  { id: 'W', ownerId: 'user-w', wins: 11, losses: 2, ties: 0, pointsFor: 1200 },
  { id: 'P', ownerId: 'user-p', wins: 2, losses: 11, ties: 0, pointsFor: 1750 },
  { id: 'M', ownerId: 'user-m', wins: 7, losses: 6, ties: 0, pointsFor: 1500 },
  { id: 'L', ownerId: 'user-l', wins: 6, losses: 7, ties: 0, pointsFor: 1300 },
  { id: 'H', ownerId: 'user-h', wins: 5, losses: 8, ties: 0, pointsFor: 1600 },
  { id: 'T', ownerId: 'user-t', wins: 8, losses: 5, ties: 0, pointsFor: 1900 },
]
const BY_POINTS = ['W', 'L', 'M', 'H', 'P', 'T']
const BY_RECORD = ['P', 'H', 'L', 'M', 'T', 'W']

describe('the engine and the fallback sort, for the method a season-total league gets', () => {
  it('the engine ranks the non-playoff teams on points for', () => {
    expect(engineConfigForMethod('reverse_points').nonPlayoff).toBe('reverse_points_for')
    // [control] the other two methods are unchanged.
    expect(engineConfigForMethod('reverse_standings').nonPlayoff).toBe('reverse_record')
    expect(engineConfigForMethod('max_pf').nonPlayoff).toBe('reverse_max_pf')
  })

  const loaded = (playoff: boolean) =>
    ({
      source: 'native',
      season: 2026,
      input: {
        teams: ROWS.map((r) => ({
          teamId: r.id, name: r.id, wins: r.wins, losses: r.losses, ties: r.ties, pointsFor: r.pointsFor, maxPf: r.pointsFor,
          playoffSeed: playoff ? ({ T: 1, P: 2, H: 3, M: 4 } as Record<string, number>)[r.id] ?? null : null,
        })),
        regularSeasonComplete: true,
        playoffGames: playoff
          ? [
              { round: 1, kind: 'championship', teamA: 'T', teamB: 'M', winner: 'T' },
              { round: 1, kind: 'championship', teamA: 'P', teamB: 'H', winner: 'P' },
              { round: 2, kind: 'championship', teamA: 'T', teamB: 'P', winner: 'T' },
            ]
          : [],
        lowerBracket: null,
      },
    }) as unknown as LoadedRookieOrderInput
  const ids = ROWS.map((r) => r.id)

  it('no playoffs: fewest points first, the points leader last', async () => {
    const order = await engineRookieOrderForNextDraft({ leagueId: 'L', method: 'reverse_points', seasonTeamIds: ids, load: async () => loaded(false) })
    expect(order).toEqual(BY_POINTS)
    // [control] the same season seated by record is a different draft.
    const byRecord = await engineRookieOrderForNextDraft({ leagueId: 'L', method: 'reverse_standings', seasonTeamIds: ids, load: async () => loaded(false) })
    expect(byRecord).toEqual(BY_RECORD)
  })

  it('a legacy bracket last season: the teams that missed it by points, then the field by finish, champion last', async () => {
    const order = await engineRookieOrderForNextDraft({ leagueId: 'L', method: 'reverse_points', seasonTeamIds: ids, load: async () => loaded(true) })
    // W (1200) before L (1300) by points; by record it would be L (6-7) before W (11-2).
    expect(order!.slice(0, 2)).toEqual(['W', 'L'])
    expect(order!.slice(2)).toEqual(['M', 'H', 'P', 'T'])
  })

  it('the fallback sort reads points for the same method', () => {
    expect(rookieOrderFromStandings(ROWS, { method: 'reverse_points' })).toEqual(BY_POINTS)
    // [control] worst record first is unchanged.
    expect(rookieOrderFromStandings(ROWS, { method: 'reverse_standings' })).toEqual(BY_RECORD)
  })
})

describe('worstToFirstDraftRosterIds: a renewal seated from last season', () => {
  const draftRosters = ROWS.map((r) => ({ id: `R-${r.id}`, platformUserId: r.ownerId }))
  const setup = () => {
    m.redraftRosterFindMany.mockResolvedValue(ROWS)
    m.finalRound.mockResolvedValue(null)
  }

  it('by points for a season-total league', async () => {
    setup()
    expect(await worstToFirstDraftRosterIds('L', 'season-1', draftRosters, { byPoints: true })).toEqual(BY_POINTS.map((id) => `R-${id}`))
  })

  it('[control] by record otherwise, exactly as before', async () => {
    setup()
    expect(await worstToFirstDraftRosterIds('L', 'season-1', draftRosters)).toEqual(BY_RECORD.map((id) => `R-${id}`))
    expect(await worstToFirstDraftRosterIds('L', 'season-1', draftRosters, { byPoints: false })).toEqual(BY_RECORD.map((id) => `R-${id}`))
  })
})

describe('computeRookieDraftOrder: "worst to first" in a season-total league', () => {
  const leagueTeams = ROWS.map((r) => ({
    id: `T-${r.id}`, teamName: r.id, ownerName: r.id, avatarUrl: null, wins: r.wins, losses: r.losses, ties: r.ties,
    pointsFor: r.pointsFor, currentRank: null, isOrphan: false, claimedByUserId: r.ownerId, externalId: `R-${r.id}`, platformUserId: r.ownerId,
  }))
  const league = (settings: Record<string, unknown>) => ({ id: 'L', season: 2026, leagueSize: 6, settings, leagueType: 'dynasty', bestBallMode: null, teams: leagueTeams })
  const engineInput = {
    source: 'native',
    season: 2026,
    rosterIdForTeam: new Map(ROWS.map((r) => [r.id, `R-${r.id}`])),
    input: {
      teams: ROWS.map((r) => ({ teamId: r.id, name: r.id, wins: r.wins, losses: r.losses, ties: r.ties, pointsFor: r.pointsFor, maxPf: r.pointsFor, playoffSeed: null })),
      regularSeasonComplete: true,
      playoffGames: [],
      lowerBracket: null,
    },
  }
  const names = (o: { slots: Array<{ teamName: string }> }) => o.slots.map((s) => s.teamName)

  it('the engine order: fewest points first, labelled in points', async () => {
    m.loadInput.mockResolvedValue(engineInput)
    m.rosterFindMany.mockResolvedValue(ROWS.map((r) => ({ id: `R-${r.id}`, platformUserId: r.ownerId })))
    m.leagueFindUnique.mockResolvedValue(league(SEASON_TOTAL))
    const order = await computeRookieDraftOrder('L', 'worst_to_first')
    expect(names(order)).toEqual(BY_POINTS)
    expect(order.slots[0]!.orderLabel).toBe('1200.0 PF')
    // [control] head-to-head best ball keeps worst record first, labelled by record.
    m.leagueFindUnique.mockResolvedValue(league(H2H))
    const h2h = await computeRookieDraftOrder('L', 'worst_to_first')
    expect(names(h2h)).toEqual(BY_RECORD)
    expect(h2h.slots[0]!.orderLabel).toBe('2-11')
  })

  it('no season to read: the fallback has no playoff field and reads points', async () => {
    m.loadInput.mockResolvedValue(null)
    m.leagueFindUnique.mockResolvedValue(league(SEASON_TOTAL))
    const order = await computeRookieDraftOrder('L', 'worst_to_first')
    expect(names(order)).toEqual(BY_POINTS)
    expect(order).toMatchObject({ playoffTeamCount: 0, nonPlayoffTeamCount: 6 })
    // [control] a head-to-head league still splits off a playoff field by record.
    m.leagueFindUnique.mockResolvedValue(league(H2H))
    expect(await computeRookieDraftOrder('L', 'worst_to_first')).toMatchObject({ playoffTeamCount: 3 })
  })

  it('no season to read, a legacy bracket: the playoff field is the points leaders, not the best records', async () => {
    m.loadInput.mockResolvedValue(null)
    m.leagueFindUnique.mockResolvedValue(league({ ...SEASON_TOTAL_LEGACY_BRACKET, playoff_teams: 2 }))
    const order = await computeRookieDraftOrder('L', 'worst_to_first')
    // T (1900) and P (1750) made it on points; W's 11-2 record does not put it in the field.
    expect(order.slots.filter((s) => s.isPlayoffTeam).map((s) => s.teamName).sort()).toEqual(['P', 'T'])
    expect(names(order).slice(0, 4)).toEqual(['W', 'L', 'M', 'H'])
  })
})

describe('the dynasty rollover names the order it will use', () => {
  it('points: "fewest points first", in both languages', () => {
    expect(rookieOrderWords('points', 'en')).toBe('fewest points first')
    expect(rookieOrderWords('points', 'es')).toBe('menos puntos primero')
    // [control] worst record first is still worded by record.
    expect(rookieOrderWords('standings', 'en')).toBe('worst record first')
  })
})
