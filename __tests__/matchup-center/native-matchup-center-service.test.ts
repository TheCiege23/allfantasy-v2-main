/**
 * 🛑 THE MATCHUP TAB OF A LEAGUE THAT PLAYS HERE READ A TABLE ITS SEASON NEVER WRITES.
 *
 * Found on the real league page, 2026-11-19: a 12-team league in week 2, with week 1 scored and final
 * (681.0 - 718.0), showed "Week 1 · upcoming", "No opponent", 0.0 and an empty scoreboard. The tab read
 * `teamWeekResult`, which only a manual "process week" writes; the season lives in `RedraftMatchup`.
 *
 * These drive the real reader over a faked database: the schedule, the bracket, the lineup that
 * counted, and the cases a big league hits (several games in a week, a bye, a commissioner with no team).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  seasons: [] as any[],
  matchups: [] as any[],
  rounds: [] as any[],
  players: [] as any[],
  scores: [] as any[],
  injuries: [] as any[],
  meetings: [] as any[],
  playoffMeetings: [] as any[],
  crownRecord: null as any,
  calls: { scores: 0, rounds: 0, seasons: 0, crown: 0 },
}))
const engine = vi.hoisted(() => ({ scoreRosterForWeek: vi.fn() }))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    redraftSeason: { findMany: vi.fn(async () => { db.calls.seasons += 1; return db.seasons }) },
    redraftMatchup: {
      findMany: vi.fn(async ({ where }: any) => where.OR ? db.meetings : db.matchups.filter((m) => m.seasonId === where.seasonId && m.week === where.week && !m.isMedianMatchup)),
    },
    redraftPlayoffMatchup: { findMany: vi.fn(async () => db.playoffMeetings) },
    redraftPlayoffRound: { findMany: vi.fn(async () => { db.calls.rounds += 1; return db.rounds }) },
    redraftRosterPlayer: { findMany: vi.fn(async ({ where }: any) => db.players.filter((p) => where.rosterId.in.includes(p.rosterId))) },
    roster: { findMany: vi.fn(async () => []), findFirst: vi.fn(async () => ({ id: 'legacy-A' })) },
    sportsInjury: { findMany: vi.fn(async () => db.injuries) },
    specialtyPhaseState: { findUnique: vi.fn(async () => { db.calls.crown += 1; return db.crownRecord ? { metadata: db.crownRecord } : null }) },
    afRosterLineupAssignment: { findMany: vi.fn(async () => []) },
    leaguePlayerWeeklyScore: {
      findMany: vi.fn(async ({ where }: any) => {
        db.calls.scores += 1
        return db.scores.filter((s) => s.week === where.week && where.rosterId.in.includes(s.rosterId))
      }),
    },
  },
}))
const media = vi.hoisted(() => ({
  attach: vi.fn(async (..._args: unknown[]) => new Map<string, unknown>()),
  stored: vi.fn(async (..._args: unknown[]) => new Map<string, string>()),
}))
vi.mock('@/lib/player-media', () => ({ attachPlayerMediaBatch: (...a: unknown[]) => media.attach(...a) }))
vi.mock('@/lib/draft-room/storedPickHeadshot', () => ({ resolveStoredHeadshotsBatch: (...a: unknown[]) => media.stored(...a) }))
vi.mock('@/lib/matchup-center/afProjections', async (orig) => ({
  ...(await orig<typeof import('@/lib/matchup-center/afProjections')>()),
  loadMatchupAfProjections: vi.fn(async () => new Map()),
}))
const outlookMock = vi.hoisted(() => ({ fn: vi.fn(async (..._a: unknown[]) => new Map<string, unknown>()) }))
vi.mock('@/lib/redraft/nflRosterOutlook', () => ({ loadNflRosterOutlook: (...a: unknown[]) => outlookMock.fn(...a) }))
vi.mock('@/lib/redraft/scoringEngine', () => ({ scoreRosterForWeek: engine.scoreRosterForWeek }))
const survivorPts = vi.hoisted(() => ({ fn: vi.fn(async (..._a: unknown[]) => null as Map<string, { points: number; final: boolean; games: number }> | null) }))
vi.mock('@/lib/survivor/survivorNbaWeeklyScoring', () => ({ nbaSurvivorStarterPoints: (...a: unknown[]) => survivorPts.fn(...a) }))

import { buildNativeMatchupCenterPayload, loadNativeScoreboard } from '@/server/services/nativeMatchupCenter'
import { nativeRosterSeat } from '@/lib/redraft/nativePlayerWeeklyScores'

const LEAGUE = { id: 'L', season: 2026, sport: 'NBA', settings: {}, leagueVariant: null, platform: 'manual', playoffWeeksPerRound: 1 }
const roster = (id: string, ownerId: string, teamName: string, w = 0, l = 0, extra: Record<string, unknown> = {}) => ({
  id, ownerId, managerUserId: null, ownerName: ownerId, teamName, avatarUrl: null, wins: w, losses: l, ties: 0, ...extra,
})
const player = (rosterId: string, playerId: string, position: string, slotType = position) => ({
  rosterId, playerId, playerName: `Name ${playerId}`, position, team: 'BOS', slotType, droppedAt: null, injuryStatus: null,
})
const ok = <T,>(v: T | { error: string; status: number; code?: string } | null): Exclude<T, null> => {
  if (!v || (typeof v === 'object' && 'error' in (v as object))) throw new Error(`expected a payload, got ${JSON.stringify(v)}`)
  return v as Exclude<T, null>
}

beforeEach(() => {
  db.injuries = []
  db.meetings = []
  db.playoffMeetings = []
  db.seasons = [{ id: 'S', season: 2026, currentWeek: 2, playoffStartWeek: 15, rosters: [roster('rA', 'me', 'Aces', 0, 1), roster('rB', 'u2', 'Bears', 1, 0), roster('rC', 'u3', 'Cubs'), roster('rD', 'u4', 'Ducks')] }]
  db.matchups = [
    { id: 'm1', seasonId: 'S', week: 1, homeRosterId: 'rA', awayRosterId: 'rB', homeScore: 681, awayScore: 718, status: 'final', isMedianMatchup: false },
    { id: 'm2', seasonId: 'S', week: 1, homeRosterId: 'rC', awayRosterId: 'rD', homeScore: 640.5, awayScore: 610, status: 'final', isMedianMatchup: false },
    { id: 'm3', seasonId: 'S', week: 2, homeRosterId: 'rC', awayRosterId: 'rA', homeScore: 0, awayScore: 0, status: 'scheduled', isMedianMatchup: false },
    { id: 'm4', seasonId: 'S', week: 2, homeRosterId: 'rB', awayRosterId: 'rD', homeScore: 0, awayScore: 0, status: 'scheduled', isMedianMatchup: false },
  ]
  db.rounds = []
  db.players = [player('rA', 'a-pg', 'PG'), player('rA', 'a-c', 'C'), player('rA', 'a-bn', 'SF', 'bench'), player('rB', 'b-pg', 'PG'), player('rC', 'c-pg', 'PG')]
  db.scores = [
    { week: 1, rosterId: nativeRosterSeat('rA'), playerId: 'a-pg', points: 400, isStarter: true },
    { week: 1, rosterId: nativeRosterSeat('rA'), playerId: 'a-c', points: 281, isStarter: true },
    { week: 1, rosterId: nativeRosterSeat('rA'), playerId: 'a-bn', points: 90, isStarter: false },
    { week: 1, rosterId: nativeRosterSeat('rB'), playerId: 'b-pg', points: 718, isStarter: true },
  ]
  db.crownRecord = null
  db.calls = { scores: 0, rounds: 0, seasons: 0, crown: 0 }
  engine.scoreRosterForWeek.mockReset()
})

describe('the two managers, beyond this week', () => {
  const played = (season: number, week: number, home: string, homeScore: number, awayScore: number) =>
    ({ week, season: { season }, homeRoster: { ownerId: home }, homeScore, awayScore })
  const playoff = (roundNumber: number, over: Record<string, unknown> = {}) => ({
    homeRoster: { ownerId: 'u3' }, homeScore: 101, awayScore: 120, round: { roundNumber },
    season: { id: 'S25', season: 2025, playoffStartWeek: 15, playoffRounds: [1, 2, 3].map((n) => ({ roundNumber: n })) }, ...over,
  })

  it('🛑 counts playoff meetings, which live in their own table, in the week they were played', async () => {
    db.meetings = [played(2025, 5, 'me', 70, 80), played(2026, 1, 'u3', 90, 100)]
    db.playoffMeetings = [playoff(2), playoff(3, { homeScore: null })]
    const { headToHead } = ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me' }))
    expect(headToHead).toMatchObject({ wins: 2, losses: 1, ties: 0, seasons: [2025, 2026] })
    expect(headToHead!.meetings).toEqual([
      { season: 2026, week: 1, you: 100, them: 90 },
      { season: 2025, week: 16, you: 120, them: 101, playoff: true },
      { season: 2025, week: 5, you: 70, them: 80 },
    ])
  })

  it('leaves out a playoff game being shown right now', async () => {
    db.playoffMeetings = [playoff(1, { season: { id: 'S', season: 2026, playoffStartWeek: 2, playoffRounds: [{ roundNumber: 1 }] } })]
    expect(ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me' })).headToHead!.meetings).toEqual([])
  })

  it('lists injured reserve and taxi for both teams with the live status, and no devy player as either', async () => {
    db.players.push(player('rA', 'a-ir', 'SF', 'ir'), player('rA', 'a-taxi', 'PG', 'taxi'), player('rA', 'a-devy', 'PG', 'devy'), player('rC', 'c-ir', 'C', 'ir'),
      { ...player('rC', 'c-gone', 'C', 'ir'), droppedAt: new Date() })
    db.injuries = [{ sport: 'NBA', playerId: 'a-ir', playerName: 'Name a-ir', status: 'Out', type: 'Knee', fetchedAt: new Date() }]
    const p = ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me' }))
    expect(p.reserves!.you.ir.map((x) => [x.name, x.position, x.team, x.status])).toEqual([['Name a-ir', 'SF', 'BOS', 'Out']])
    expect(p.reserves!.you.taxi.map((x) => x.name)).toEqual(['Name a-taxi'])
    expect(p.reserves!.opponent.ir.map((x) => x.name)).toEqual(['Name c-ir'])
    // Parked players never join the starters.
    expect(p.left.starters.map((s) => s.playerId)).toEqual(['a-pg', 'a-c'])
  })
})

describe('the viewer’s matchup, from the league’s own season', () => {
  it('🛑 opens on the season’s current week, with the real opponent', async () => {
    const p = ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me' }))
    expect(p.week).toBe(2)
    expect(p.matchupStatus).toBe('upcoming')
    expect(p.left).toMatchObject({ rosterId: 'rA', teamName: 'Aces', record: { wins: 0, losses: 1, ties: 0 } })
    expect(p.right).toMatchObject({ rosterId: 'rC', teamName: 'Cubs' })
    // Not started: today's starters, no bench player.
    expect(p.left.starters.map((s) => s.playerId)).toEqual(['a-pg', 'a-c'])
    expect(p.native).toMatchObject({ scoreUnit: 'points', bye: false, gameNumber: 1, gameCount: 1, playerPointsAvailable: true })
    // A game not started is never asked of the scoring engine.
    expect(engine.scoreRosterForWeek).not.toHaveBeenCalled()
  })

  it('carries the stored crest for starters and both media fields for a bench player', async () => {
    const crest = 'https://example.test/celtics.png'
    const photo = 'https://example.test/bench-player.png'
    const result = { teamAbbr: 'BOS', media: { headshotUrl: 'https://example.test/wrong.jpg', teamLogoUrl: crest } }
    media.attach.mockResolvedValueOnce(new Map([['a-pg', result], ['a-bn', result]]))
    media.stored.mockResolvedValueOnce(new Map([['a-bn', photo]]))
    const p = ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me', week: 1 }))
    expect(media.stored).toHaveBeenLastCalledWith('NBA', expect.arrayContaining([expect.objectContaining({ playerId: 'a-bn' })]))
    expect(p.left.starters[0]).toMatchObject({ playerId: 'a-pg', teamLogoUrl: crest })
    expect(p.left.bench).toMatchObject({ total: 90, players: [{ playerId: 'a-bn', headshotUrl: photo, teamLogoUrl: crest, points: 90 }] })
    expect(p.left.totalPoints).toBe(681)
  })

  it('each starter carries the week around him, asked for the week on screen', async () => {
    const rank = { rank: 28, of: 32, position: 'PG', allowedPerGame: 20.1, games: 10 }
    outlookMock.fn.mockResolvedValueOnce(new Map([['a-pg', { projectedPoints: 1, opponent: 'NYG', homeAway: 'away', kickoffTimeIso: '2026-11-22T18:00:00.000Z', opponentRank: rank, headshotUrl: 'h', teamLogoUrl: 't', opponentLogoUrl: 'o', byeWeek: 7, weather: null }]]))
    const p = ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me' }))
    expect((outlookMock.fn.mock.calls.at(-1)![1] as { week: number; players: Array<{ id: string }> })).toMatchObject({ week: 2 })
    const [first, second] = p.left.starters
    expect(first).toMatchObject({ opponent: 'NYG', headshotUrl: 'h', outlook: { homeAway: 'away', kickoffTimeIso: '2026-11-22T18:00:00.000Z', opponentRank: rank, teamLogoUrl: 't', byeWeek: 7, weather: null } })
    // A player the outlook says nothing about is as he was.
    expect(second).toMatchObject({ opponent: null, outlook: null })
  })

  // The stored injuryStatus is a draft-time snapshot; the tab showed it raw (and never drew it).
  it('flags a starter from his live designation, never from the stored snapshot', async () => {
    const pg = db.players.find((p) => p.playerId === 'a-pg')
    const c = db.players.find((p) => p.playerId === 'a-c')
    pg.injuryStatus = null
    c.injuryStatus = 'Out' // stale: no live row says so
    db.injuries = [{ sport: 'NBA', playerId: 'a-pg', playerName: 'Name a-pg', status: 'Questionable', fetchedAt: new Date() }]
    const p = ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me' }))
    const byId = new Map(p.left.starters.map((s) => [s.playerId, s.injuryStatus]))
    expect(byId.get('a-pg')).toBe('Questionable')
    expect(byId.get('a-c')).toBeNull()
  })

  // NBA Survivor stores no per-player points; the tab read "—" for every starter all week.
  it('an NBA Survivor starter shows Survivor’s own points: final once counted, live as his games land', async () => {
    survivorPts.fn.mockResolvedValueOnce(new Map([['a-pg', { points: 31.5, final: true, games: 2 }], ['a-c', { points: 12, final: false, games: 1 }]]))
    const p = ok(await buildNativeMatchupCenterPayload({ league: { ...LEAGUE, leagueVariant: 'survivor' }, viewerUserId: 'me' }))
    expect(survivorPts.fn.mock.calls.at(-1)![0]).toMatchObject({ leagueId: 'L', legacyRosterId: 'legacy-A', week: 2 })
    expect(p.left.starters.map((s) => [s.playerId, s.currentPoints, s.gameStatus])).toEqual([['a-pg', 31.5, 'final'], ['a-c', 12, 'live']])
  })

  it('[control] a failed outlook leaves the matchup standing', async () => {
    outlookMock.fn.mockRejectedValueOnce(new Error('boom'))
    const p = ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me' }))
    expect(p.left.starters.map((s) => s.outlook)).toEqual([null, null])
  })

  it('a played week shows the score the season holds and the points each starter counted for', async () => {
    const p = ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me', week: 1 }))
    expect(p.matchupStatus).toBe('final')
    expect([p.left.totalPoints, p.right.totalPoints]).toEqual([681, 718])
    expect(p.left.starters.map((s) => [s.playerId, s.currentPoints, s.gameStatus])).toEqual([
      ['a-pg', 400, 'final'],
      ['a-c', 281, 'final'],
    ])
    expect(p.right.starters.map((s) => [s.playerId, s.currentPoints])).toEqual([['b-pg', 718]])
    expect(p.left.remainingStarters).toBe(0)
    expect(p.refreshIntervalMs).toBe(0)
  })

  it('the away team reads its own score, not the home team’s', async () => {
    db.matchups[2] = { ...db.matchups[2], homeScore: 55, awayScore: 77, status: 'active' }
    const p = ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me' }))
    expect(p.matchupStatus).toBe('live')
    expect([p.left.totalPoints, p.right.totalPoints]).toEqual([77, 55])
  })

  it('a week in play with no stored player rows asks the scoring engine, which only reads', async () => {
    db.matchups[2] = { ...db.matchups[2], homeScore: 55, awayScore: 77, status: 'active' }
    engine.scoreRosterForWeek.mockImplementation(async ({ rosterId }: { rosterId: string }) => ({
      playerPoints: rosterId === 'rA' ? [{ playerId: 'a-pg', points: 77, isStarter: true }] : [{ playerId: 'c-pg', points: 55, isStarter: true }],
    }))
    const p = ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me' }))
    expect(engine.scoreRosterForWeek).toHaveBeenCalledTimes(2)
    expect(engine.scoreRosterForWeek).toHaveBeenCalledWith(expect.objectContaining({ leagueId: 'L', week: 2, seasonYear: 2026, collectPlayerPoints: true }))
    // Every current starter is listed while the week is live: a-c has no points yet and still shows (owner report, 2026-11-22).
    expect(p.left.starters.map((s) => s.playerId)).toEqual(['a-pg', 'a-c'])
    expect(p.left.starters.find((s) => s.playerId === 'a-pg')).toMatchObject({ currentPoints: 77, gameStatus: 'live' })
    expect(p.native.playerPointsAvailable).toBe(true)
  })

  it('and when the engine cannot say, the team score stands and players draw dashes', async () => {
    db.matchups[2] = { ...db.matchups[2], homeScore: 55, awayScore: 77, status: 'active' }
    engine.scoreRosterForWeek.mockRejectedValue(new Error('no stats'))
    const p = ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me' }))
    expect([p.left.totalPoints, p.right.totalPoints]).toEqual([77, 55])
    expect(p.native.playerPointsAvailable).toBe(false)
  })
})

describe('a game the sync has touched but nobody has scored in', () => {
  it('🛑 reads as not started, like the games beside it, and is not asked of the scoring engine', async () => {
    db.matchups[2] = { ...db.matchups[2], status: 'active' }
    const p = ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me' }))
    expect(p.matchupStatus).toBe('upcoming')
    expect(engine.scoreRosterForWeek).not.toHaveBeenCalled()
    const board = await loadNativeScoreboard({ league: LEAGUE, viewerUserId: 'me' })
    expect(board?.games.map((g) => [g.status, g.home.totalPoints])).toEqual([['upcoming', null], ['upcoming', null]])
  })
})

describe('a league that plays more than one game a week', () => {
  beforeEach(() => {
    db.matchups.push({ id: 'm5', seasonId: 'S', week: 2, homeRosterId: 'rA', awayRosterId: 'rD', homeScore: 0, awayScore: 0, status: 'scheduled', isMedianMatchup: false })
  })
  it('counts the viewer’s games and lists the other one', async () => {
    const p = ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me' }))
    expect(p.right.teamName).toBe('Cubs')
    expect(p.native).toMatchObject({ gameNumber: 1, gameCount: 2 })
    expect(p.native.otherGames.map((g) => [g.home.teamName, g.away?.teamName])).toEqual([['Aces', 'Ducks']])
  })
  it('`game` picks which one the card shows, and an out-of-range number stays on a real game', async () => {
    const second = ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me', game: 2 }))
    expect(second.right.teamName).toBe('Ducks')
    expect(second.native).toMatchObject({ gameNumber: 2, gameCount: 2 })
    const past = ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me', game: 9 }))
    expect(past.native.gameNumber).toBe(2)
  })
})

describe('weeks with no game', () => {
  it('a bye says so and draws no opponent', async () => {
    db.matchups = [{ id: 'bye', seasonId: 'S', week: 2, homeRosterId: 'rA', awayRosterId: null, homeScore: 0, awayScore: 0, status: 'scheduled', isMedianMatchup: false }]
    const p = ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me' }))
    expect(p.native).toMatchObject({ bye: true, gameCount: 0, gameNumber: 0 })
    expect(p.right.rosterId).toBe('bye')
    expect(p.winProbabilityLeft).toBeNull()
    // The team's own lineup still shows.
    expect(p.left.starters.length).toBe(2)
  })
  it('nothing scheduled is not called a bye', async () => {
    db.matchups = []
    const p = ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me' }))
    expect(p.native).toMatchObject({ bye: false, gameCount: 0 })
  })
})

describe('playoff weeks come from the bracket', () => {
  beforeEach(() => {
    db.seasons[0].currentWeek = 15
    db.rounds = [
      { roundNumber: 1, roundName: 'Semifinal', matchups: [
        { id: 'p1', homeRosterId: 'rB', awayRosterId: 'rA', homeScore: null, awayScore: null, status: 'scheduled', metadata: { live: { homeScore: 120.5, awayScore: 133 } } },
        { id: 'p2', homeRosterId: 'rC', awayRosterId: null, homeScore: null, awayScore: null, status: 'bye', metadata: {} },
      ] },
      { roundNumber: 2, roundName: 'Final', matchups: [{ id: 'p3', homeRosterId: 'rC', awayRosterId: null, homeScore: null, awayScore: null, status: 'scheduled', metadata: {} }] },
      { roundNumber: 101, roundName: 'Consolation', matchups: [{ id: 'c1', homeRosterId: 'rD', awayRosterId: 'rC', homeScore: 90, awayScore: 80, status: 'final', metadata: {} }] },
    ]
    engine.scoreRosterForWeek.mockResolvedValue({ playerPoints: [] })
  })
  it('the viewer’s semifinal, with the score the round is being played at', async () => {
    const p = ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me' }))
    expect(p.week).toBe(15)
    expect(p.matchupStatus).toBe('live')
    expect(p.right.teamName).toBe('Bears')
    expect([p.left.totalPoints, p.right.totalPoints]).toEqual([133, 120.5])
    expect(p.native.gameLabel).toBe('Semifinal')
  })
  it('the scoreboard holds the title game and the lower bracket, not a seat still waiting on a winner', async () => {
    const board = await loadNativeScoreboard({ league: LEAGUE, viewerUserId: 'me', week: 15 })
    expect(board?.games.map((g) => [g.id, g.kind, g.label, g.status])).toEqual([
      ['p1', 'playoff', 'Semifinal', 'live'],
      ['c1', 'consolation', 'Consolation', 'final'],
      // A top seed's week off is a bye, last on the list.
      ['p2', 'playoff', 'Semifinal', 'upcoming'],
    ])
    expect(board?.games[2]).toMatchObject({ home: { teamName: 'Cubs', totalPoints: null }, away: null })
    // The final is week 16: nothing of it is drawn in week 15.
    const next = await loadNativeScoreboard({ league: LEAGUE, viewerUserId: 'me', week: 16 })
    expect(next?.games).toEqual([])
  })
  it('🛑 a top seed resting in round one is told it has a bye, not that it has no game', async () => {
    db.rounds[0].matchups[1].homeRosterId = 'rA'
    db.rounds[0].matchups[0].awayRosterId = 'rC'
    const p = ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me' }))
    expect(p.native).toMatchObject({ bye: true, gameCount: 0 })
  })
  it('a regular-season week never reads the bracket', async () => {
    await loadNativeScoreboard({ league: LEAGUE, viewerUserId: 'me', week: 1 })
    expect(db.calls.rounds).toBe(0)
  })
})

/*
 * King of the Hill, played on a real database 2026-12-24: the King's +10 is in the stored score before kickoff,
 * so his game read LIVE at 0.0 - 10.0, and his total was 10 more than his players with nothing saying why.
 */
describe('the King of the Hill’s bonus', () => {
  const bonus = (matchupId: string, rosterId: string, points = 10, source: string | undefined = 'koth_crown') => ({
    id: `${matchupId}-${rosterId}`, matchupId, rosterId, week: 2, points, reason: 'King of the Hill crown bonus',
    byUserId: 'system:king-of-the-hill', at: '2026-10-01T00:00:00.000Z', source,
  })
  const kingLeague = (...list: unknown[]) => ({ ...LEAGUE, leagueVariant: 'king_of_the_hill', settings: { commissioner_score_adjustments: list } })
  const score = (homeScore: number, awayScore: number, status = 'active') => Object.assign(db.matchups[2], { homeScore, awayScore, status })

  it('🛑 is not a kickoff: 0 - 10 with nobody having played is still upcoming', async () => {
    score(0, 10)
    const league = kingLeague(bonus('m3', 'rA'))
    const p = ok(await buildNativeMatchupCenterPayload({ league, viewerUserId: 'me' }))
    expect(p.matchupStatus).toBe('upcoming')
    const board = await loadNativeScoreboard({ league, viewerUserId: 'me' })
    expect(board?.games[0]).toMatchObject({ id: 'm3', status: 'upcoming', away: { totalPoints: null, crown: { points: 10, perWeek: 10 } } })
    // The first real point is.
    score(0, 14.5)
    expect(ok(await buildNativeMatchupCenterPayload({ league, viewerUserId: 'me' })).matchupStatus).toBe('live')
  })

  it('nor is a commissioner’s adjustment, which is not called a crown', async () => {
    score(-5, 0)
    const p = ok(await buildNativeMatchupCenterPayload({ league: kingLeague(bonus('m3', 'rC', -5, undefined)), viewerUserId: 'me' }))
    expect(p.matchupStatus).toBe('upcoming')
    expect([p.left.crown, p.right.crown]).toEqual([undefined, undefined])
  })

  it('is on the King’s side only, inside his total and both projections', async () => {
    score(50, 44.8)
    const plain = ok(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me' }))
    const p = ok(await buildNativeMatchupCenterPayload({ league: kingLeague(bonus('m3', 'rA')), viewerUserId: 'me' }))
    expect(p.left).toMatchObject({ totalPoints: 44.8, crown: { points: 10, perWeek: 10 } })
    expect(p.left.projectedTotal).toBe(plain.left.projectedTotal + 10)
    expect(p.right.crown).toBeUndefined()
    expect(p.right.projectedTotal).toBe(plain.right.projectedTotal)
  })

  it('names the format in words', async () => {
    expect(ok(await buildNativeMatchupCenterPayload({ league: kingLeague(), viewerUserId: 'me' })).conceptOverlay).toBe('Format: King of the Hill')
  })

  it('a playoff game: from the crown’s record before it is scored, then from the game itself', async () => {
    db.seasons[0].currentWeek = 15
    const semifinal = { id: 'p1', homeRosterId: 'rB', awayRosterId: 'rA', homeScore: null, awayScore: null, status: 'scheduled', metadata: {} as Record<string, unknown> }
    db.rounds = [{ roundNumber: 1, roundName: 'Semifinal', matchups: [semifinal] }, { roundNumber: 2, roundName: 'Final', matchups: [] }]
    db.crownRecord = { kingOfTheHill: { version: 1, seasonId: 'S', season: 2026, king: 'rA', kingSince: 9, lastDecidedWeek: 14, entries: [
      { week: 14, phase: 'regular', outcome: 'kept', kingBefore: 'rA', kingAfter: 'rA', drops: [], bonus: { rosterId: 'rA', points: 10, weeks: [15], round: 1 } },
    ] } }
    engine.scoreRosterForWeek.mockResolvedValue({ playerPoints: [] })
    const before = ok(await buildNativeMatchupCenterPayload({ league: kingLeague(), viewerUserId: 'me' }))
    expect(before).toMatchObject({ matchupStatus: 'upcoming', left: { totalPoints: 0, crown: { points: 0, perWeek: 10 } } })

    semifinal.metadata = { live: { homeScore: 70, awayScore: 65 }, crownBonus: { rosterId: 'rA', pointsPerWeek: 10, weeks: [15, 16] } }
    const live = ok(await buildNativeMatchupCenterPayload({ league: kingLeague(), viewerUserId: 'me' }))
    expect(live).toMatchObject({ matchupStatus: 'live', left: { totalPoints: 65, crown: { points: 20, perWeek: 10 } } })
    expect(live.right.crown).toBeUndefined()
  })

  it('no other league reads the crown’s record', async () => {
    db.seasons[0].currentWeek = 15
    db.rounds = [{ roundNumber: 1, roundName: 'Final', matchups: [] }]
    await loadNativeScoreboard({ league: LEAGUE, viewerUserId: 'me', week: 15 })
    expect(db.calls.crown).toBe(0)
  })
})

describe('category leagues', () => {
  const CATEGORY = { ...LEAGUE, settings: { scoring_mode: 'h2h_category' } }
  it('the two numbers are categories won, and no player points are read or drawn', async () => {
    db.matchups[0] = { ...db.matchups[0], homeScore: 5, awayScore: 4 }
    const p = ok(await buildNativeMatchupCenterPayload({ league: CATEGORY, viewerUserId: 'me', week: 1 }))
    expect([p.left.totalPoints, p.right.totalPoints]).toEqual([5, 4])
    expect(p.native).toMatchObject({ scoreUnit: 'categories', playerPointsAvailable: false })
    expect(db.calls.scores).toBe(0)
    expect(engine.scoreRosterForWeek).not.toHaveBeenCalled()
  })
  it('a rotisserie league has no head-to-head scoreboard', async () => {
    const board = await loadNativeScoreboard({ league: { ...LEAGUE, settings: { scoring_mode: 'roto' } }, viewerUserId: 'me', week: 1 })
    expect(board).toEqual({ season: 2026, week: 1, games: [] })
  })
})

describe('who is asking, and which league', () => {
  it('a member with no team gets the distinct no-team answer, never a made-up matchup', async () => {
    expect(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'commish-who-does-not-play' })).toEqual({
      error: 'Roster not found', status: 404, code: 'NO_CLAIMED_TEAM',
    })
  })
  it('and still gets the week’s scoreboard', async () => {
    const board = await loadNativeScoreboard({ league: LEAGUE, viewerUserId: 'commish-who-does-not-play' })
    expect(board?.week).toBe(2)
    expect(board?.games.every((g) => !g.mine)).toBe(true)
    expect(board?.games.length).toBe(2)
  })
  it('🛑 an imported league is not read here at all: its platform owns its schedule', async () => {
    expect(await buildNativeMatchupCenterPayload({ league: { ...LEAGUE, platform: 'sleeper' }, viewerUserId: 'me' })).toBeNull()
    expect(await loadNativeScoreboard({ league: { ...LEAGUE, platform: 'espn' }, viewerUserId: 'me' })).toBeNull()
    expect(db.calls.seasons).toBe(0)
  })
  it('a native league with no season yet answers null, so the caller answers as before', async () => {
    db.seasons = []
    expect(await buildNativeMatchupCenterPayload({ league: LEAGUE, viewerUserId: 'me' })).toBeNull()
  })
})
