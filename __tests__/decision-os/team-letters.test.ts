/**
 * Each team's own letter (owner's decisions, 2026-12-22): both teams can win a trade, and contending or rebuilding
 * moves the letter with the reason shown. Need is read off each roster's lineup in every sport.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { boardNeedFactors, withBoardTeams, type NeedBoard } from '@/lib/decision-os/trade/boardTeamNeed'
import { activeRosterIds, createDealTeams, type LeagueTeams } from '@/lib/decision-os/trade/loadDealTeams'
import { nflNowShares } from '@/lib/decision-os/trade/nflNowShare'
import { gradeSportDynastyDeal } from '@/lib/decision-os/trade/sportDynastyValue'
import { indexBoard, type BoardPlayer } from '@/lib/decision-os/trade/sportPointsValue'
import { sportNeedBoard } from '@/lib/decision-os/trade/needBoards'
import { asOtherTeam, partnerHolding, teamFit, withTeamLetters, type DealTeam, type DealTeams } from '@/lib/decision-os/trade/teamGrade'
import { windowForManager, windowFromStandings, windowSentence, type TeamWindow, type WindowTeam } from '@/lib/decision-os/trade/teamWindow'
import { legacyVerdictFromGrade } from '@/lib/decision-os/trade/receiptViews'
import { gradeTrade, marketView, mirrorTradeGrade, type TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'

type Graded = Extract<TradeGradeView, { graded: true }>

const team = (id: string, wins: number, losses: number, extra: Partial<WindowTeam> = {}): WindowTeam =>
  ({ id, wins, losses, ties: 0, pointsFor: 1000 + wins, rank: null, ...extra })
// 12 teams, 10 played: t1 is 10-0 … t11 is 0-10, with a second 5-5 team.
const table = [team('t1', 10, 0), team('t2', 9, 1), team('t3', 8, 2), team('t4', 7, 3), team('t5', 6, 4), team('t6', 5, 5), team('t6b', 5, 5, { pointsFor: 900 }), team('t7', 4, 6), team('t8', 3, 7), team('t9', 2, 8), team('t10', 1, 9), team('t11', 0, 10)]
const read = (teamId: string, over: Partial<Parameters<typeof windowFromStandings>[0]> = {}) =>
  windowFromStandings({ teams: table, teamId, format: 'head-to-head', playoffSpots: 6, ...over })

const contending: TeamWindow = { status: 'contending', nowWeight: 1.25, standing: '1st of 12, 5 games clear of the last playoff spot', source: 'standings' }
const rebuilding: TeamWindow = { status: 'rebuilding', nowWeight: 0.75, standing: '12th of 12, 5 games behind the last playoff spot', source: 'standings' }

describe('is this team playing for now or for later', () => {
  it('reads it off the playoff line', () => {
    expect(read('t1')).toEqual(contending)
    expect(read('t11')).toEqual(rebuilding)
  })

  it('says nothing about a team near the cut, too few games, or a format with no standings', () => {
    expect(read('t6')).toBeNull()
    expect(windowFromStandings({ teams: [team('a', 2, 0), team('b', 0, 2)], teamId: 'a', format: 'head-to-head', playoffSpots: 1 })).toBeNull()
    expect(read('t1', { format: 'elimination' })).toBeNull()
    expect(read('nobody')).toBeNull()
  })

  it('counts a missed playoffs as out once the regular season is over', () => {
    expect(read('t11', { regularSeasonOver: true })).toMatchObject({ status: 'out', nowWeight: 0.5 })
    expect(read('t1', { regularSeasonOver: true })).toMatchObject({ status: 'contending', standing: '1st of 12, made the playoffs' })
  })

  it('uses the record when the league never said how many make the playoffs', () => {
    expect(read('t2', { playoffSpots: null })).toMatchObject({ status: 'contending', standing: '2nd of 12, 9–1' })
    expect(read('t9', { playoffSpots: null })).toMatchObject({ status: 'rebuilding' })
    expect(read('t6', { playoffSpots: null })).toBeNull()
  })

  it('uses the top and bottom thirds of a roto table', () => {
    const roto = Array.from({ length: 12 }, (_, i) => team(`r${i + 1}`, 0, 0, { rank: i + 1, pointsFor: 90 - i }))
    const at = (id: string) => windowFromStandings({ teams: roto, teamId: id, format: 'roto', playoffSpots: null })?.status ?? null
    expect([at('r1'), at('r4'), at('r5'), at('r8'), at('r9'), at('r12')]).toEqual(['contending', 'contending', null, null, 'rebuilding', 'rebuilding'])
  })

  it('lets a manager’s own goal win, except over a team that is already out', () => {
    expect(windowForManager(rebuilding, 'win-now')).toMatchObject({ status: 'contending', source: 'manager', standing: null })
    expect(windowForManager(contending, 'balanced')).toBeNull()
    expect(windowForManager(contending, null)).toBe(contending)
    const out: TeamWindow = { status: 'out', nowWeight: 0.5, standing: '12th of 12', source: 'standings' }
    expect(windowForManager(out, 'win-now')).toBe(out)
  })

  it('says why in one plain sentence', () => {
    expect(windowSentence(contending, 'you')).toBe('You’re contending (1st of 12, 5 games clear of the last playoff spot), so this season’s points count 25% more for you.')
    expect(windowSentence(rebuilding, 'they')).toBe('They’re outside the playoff spots (12th of 12, 5 games behind the last playoff spot), so this season’s points count 25% less for them.')
  })
})

// A veteran (mostly this season) for a pick (all later), even on league value.
function vetForPick(over: Partial<Parameters<typeof gradeTrade>[0]> = {}): Graded {
  const view = gradeTrade({
    giveValue: 1000, getValue: 1000, giveMarket: 1000, getMarket: 1000, unpriced: 0, giveCount: 1, getCount: 1, basis: 'x',
    scoringApplied: true, needApplied: false, needGap: null, moves: [],
    lines: [
      { side: 'give', name: '2027 1st', marketValue: 1000, leagueValue: 1000, nowShare: 0 },
      { side: 'get', name: 'Veteran', marketValue: 1000, leagueValue: 1000, nowShare: 0.8 },
    ],
    ...over,
  })
  if (!view.graded) throw new Error('withheld')
  return view
}
const letters = (view: Graded, you: TeamWindow | null, them: TeamWindow | null) => withTeamLetters(
  view,
  teamFit({ view, side: 'give', need: null, window: you, who: 'you' }),
  teamFit({ view, side: 'get', need: null, window: them, who: 'they' }),
) as Graded

describe('both teams can win', () => {
  it('a contender buying a veteran and a rebuilder buying a 1st both come out ahead', () => {
    const v = letters(vetForPick(), contending, rebuilding)
    expect([v.letter, v.partnerLetter, v.label]).toEqual(['B', 'B', 'Good for both teams'])
    expect(legacyVerdictFromGrade(v)).toBe('Fair')
    expect([v.rosterFit!.getValue, v.partnerFit!.giveValue, v.partnerFit!.getValue]).toEqual([1200, 800, 1000])
    expect(v.standingNotes).toEqual({ you: windowSentence(contending, 'you'), partner: windowSentence(rebuilding, 'they') })
    // League value stays whole beside it: history, fairness and vetoes read that one.
    expect(v.market).toMatchObject({ letter: 'C', partnerLetter: 'C', percentDiff: 0 })
  })

  it('says a fair deal helps both teams once each gains a real amount, and calls less than that even', () => {
    // A quarter of the veteran is this season: +6% each way, two C's, and still better for both.
    const lines = vetForPick().lines.map((l) => (l.name === 'Veteran' ? { ...l, nowShare: 0.25 } : l))
    const v = letters(vetForPick({ lines }), contending, rebuilding)
    expect([v.letter, v.partnerLetter, v.label, v.sideAdvantage]).toEqual(['C', 'C', 'Good for both teams', 'even'])
    expect(Math.min(v.rosterFit!.percentDiff, v.partnerFit!.percentDiff)).toBeGreaterThanOrEqual(3)
    const slight = letters(vetForPick({ lines: lines.map((l) => (l.name === 'Veteran' ? { ...l, nowShare: 0.05 } : l)) }), contending, rebuilding)
    expect([slight.letter, slight.partnerLetter, slight.label]).toEqual(['C', 'C', 'Even'])
  })

  it('and both can lose the same trade the other way round', () => {
    const v = letters(vetForPick(), rebuilding, contending)
    expect([v.letter, v.partnerLetter, v.label]).toEqual(['D', 'D', 'Bad for both teams'])
    expect(legacyVerdictFromGrade(v)).toBe('Fair')
  })

  it('moves nothing when the standings say nothing, or every asset splits the same way', () => {
    const view = vetForPick()
    expect(letters(view, null, null)).toBe(view)
    const redraft = vetForPick({ lines: vetForPick().lines.map((l) => ({ ...l, nowShare: 1 })) })
    expect(letters(redraft, contending, rebuilding)).toBe(redraft)
  })

  it('never weighs one side on a split it does not know', () => {
    const view = vetForPick({ lines: vetForPick().lines.map((l) => (l.side === 'give' ? { ...l, nowShare: null } : l)) })
    expect(letters(view, contending, rebuilding)).toBe(view)
  })

  it('keeps the other team on league value when only yours is known', () => {
    const v = letters(vetForPick(), contending, null)
    expect([v.letter, v.partnerLetter, v.standingNotes?.partner]).toEqual(['B', 'C', undefined])
  })

  it('gives the other team its letter when only theirs is known', () => {
    const v = letters(vetForPick(), null, rebuilding)
    expect([v.letter, v.partnerLetter]).toEqual(['C', 'B'])
  })

  it('never carries a manager’s saved goal to the other side', () => {
    const v = letters(vetForPick(), windowForManager(null, 'win-now'), rebuilding)
    expect(JSON.stringify(mirrorTradeGrade(v))).not.toContain('win now')
    expect(marketView(v)).toMatchObject({ letter: 'C', partnerLetter: 'C', label: 'Even' })
    expect(marketView(v)).not.toHaveProperty('partnerLetterBasis')
    expect(JSON.stringify(marketView(v))).not.toContain('standingNotes')
  })

  it('counts the roster-spot credit on the side it belongs to, from either seat', () => {
    const view: Graded = { ...vetForPick(), rosterSpot: { side: 'give', spots: 1, valuePerSpot: 100, value: 100 } }
    expect(teamFit({ view, side: 'give', need: null, window: contending, who: 'you' })).toMatchObject({ giveValue: 1100, getValue: 1200 })
    expect(teamFit({ view, side: 'get', need: null, window: rebuilding, who: 'they' })).toMatchObject({ giveValue: 800, getValue: 1100 })
  })
})

describe('how much of an NFL dynasty price is this season', () => {
  const chart = [
    { value: 1000, redraftValue: 3000, player: { sleeperId: 'vet', position: 'RB' } },
    { value: 6000, redraftValue: 3000, player: { sleeperId: 'star', position: 'WR' } },
    { value: 3000, redraftValue: 0, player: { sleeperId: 'rookie', position: 'QB' } },
    { value: 9000, redraftValue: 0, player: { sleeperId: null, position: 'PICK' } },
  ]
  const lines = [
    { kind: 'player' as const, sleeperId: 'vet' }, { kind: 'player' as const, sleeperId: 'star' }, { kind: 'player' as const, sleeperId: 'rookie' },
    { kind: 'pick' as const, sleeperId: null }, { kind: 'faab' as const, sleeperId: null }, { kind: 'player' as const, sleeperId: 'a linebacker' },
  ]
  it('reads a veteran as this season and a pick as later', () => {
    const [vet, star, rookie, pick, faab, defender] = nflNowShares({ chart, lines, seasonLeft: 1 })
    expect(vet).toBeGreaterThan(0.8)
    expect(star).toBeGreaterThan(0.1)
    expect(star).toBeLessThan(0.3)
    expect([rookie, pick, faab, defender]).toEqual([0, 0, 1, null])
  })
  it('shrinks as the season runs out, and says nothing when the week is unknown', () => {
    const early = nflNowShares({ chart, lines, seasonLeft: 1 })[1]!
    const late = nflNowShares({ chart, lines, seasonLeft: 2 / 17 })[1]!
    expect(late).toBeLessThan(early / 3)
    expect(nflNowShares({ chart, lines, seasonLeft: null }).every((s) => s === null)).toBe(true)
  })
})

// ---- need, read off a lineup of two guards, a center and a utility spot
const p = (id: string, position: string, perGame: number, extra: Partial<BoardPlayer> = {}): BoardPlayer =>
  ({ id, name: id, position, perGame, sampleGames: 60, aliases: [], ...extra })
const players = [p('g1', 'PG', 45), p('g2', 'PG', 40), p('g3', 'PG', 38), p('g4', 'PG', 30), p('c1', 'C', 50), p('c2', 'C', 40), p('c3', 'C', 39), p('scrub', 'C', 20), p('wireG', 'PG', 20), p('wireC', 'C', 20)]
const slots = [{ slot: 'G', eligible: ['PG'], count: 2 }, { slot: 'C', eligible: ['C'], count: 1 }, { slot: 'UTIL', eligible: ['PG', 'C'], count: 1 }]
const boardAt = (wire: number): NeedBoard => sportNeedBoard({
  board: players, rosterIndex: indexBoard(players, true),
  replacementByPosition: new Map([['PG', { name: 'wireG', perGame: wire }], ['C', { name: 'wireC', perGame: wire }]]),
}, () => slots)!
const asset = (id: string) => ({ kind: 'player' as const, playerId: id, rosterPlayerId: id, name: id })

describe('need, off the lineup itself', () => {
  it('pays more for a player who fills a hole and less for one who would sit', () => {
    // No center at all: c2 starts over nobody.
    const hole = boardNeedFactors({ board: boardAt(20), activeIds: ['g1', 'g2', 'g3', 'g4'], give: [asset('g4')], get: [asset('c2')], who: 'you' })!
    expect(hole.get[0]).toMatchObject({ factor: 1.15, reason: 'starts for you in place of someone no better than a free agent' })
    // g4 sat behind three better guards: sending him costs the lineup nothing.
    expect(hole.give[0]).toMatchObject({ factor: 0.96, reason: 'your lineup doesn’t lose anything without this player' })
    // Two better centers already: c2 would sit.
    const deep = boardNeedFactors({ board: boardAt(20), activeIds: ['g1', 'g2', 'g3', 'c1', 'wireG'], give: [asset('wireG')], get: [asset('g4')], who: 'they' })!
    expect(deep.get[0]).toMatchObject({ factor: 0.96, reason: 'wouldn’t crack their starting lineup' })
  })

  it('says nothing about a roster it cannot read, a player worth no more than a free agent, or a pick', () => {
    expect(boardNeedFactors({ board: boardAt(20), activeIds: ['g1', 'x', 'y', 'z'], give: [asset('g1')], get: [asset('c1')], who: 'you' })).toBeNull()
    const none = boardNeedFactors({ board: boardAt(20), activeIds: ['g1', 'g2'], give: [asset('scrub')], get: [{ kind: 'pick', year: 2027, round: 1 }], who: 'you' })!
    expect([none.give[0], none.get[0]]).toEqual([null, null])
  })

  const seat = (rosterId: string, activeIds: string[], window: TeamWindow | null = null): DealTeam => ({ rosterId, playerData: {}, ids: activeIds, activeIds, window })
  const even = (give: string, get: string) => vetForPick({
    lines: [{ side: 'give', name: give, marketValue: null, leagueValue: 1000, nowShare: 1 }, { side: 'get', name: get, marketValue: null, leagueValue: 1000, nowShare: 1 }],
  })

  it('lets two teams that each fill a hole both win', () => {
    // A fourth guard with nowhere to play for a third center with nowhere to play.
    const teams: DealTeams = { you: seat('you', ['g1', 'g2', 'g3', 'g4']), others: [seat('them', ['c1', 'c2', 'c3']), seat('third', ['wireG'])], partner: null }
    const v = withBoardTeams(even('g4', 'c3'), { give: [asset('g4')], get: [asset('c3')], board: boardAt(20), teams }) as Graded
    expect(v.rosterFit!.percentDiff).toBeGreaterThanOrEqual(10)
    expect(v.partnerFit!.percentDiff).toBeGreaterThanOrEqual(10)
    expect([v.letter, v.partnerLetter, v.market!.letter]).toEqual(['B', 'B', 'C'])
  })

  it('leaves the other team on league value when two rosters hold the players, or none does', () => {
    const two: DealTeams = { you: seat('you', ['g1', 'g2', 'g3', 'g4']), others: [seat('a', ['c1']), seat('b', ['c2'])], partner: null }
    expect(partnerHolding(two, (t) => t.ids.length)).toBeNull()
    const v = withBoardTeams({ ...even('g3', 'c2'), lines: [...even('g3', 'c1').lines, { side: 'get', name: 'c2', marketValue: null, leagueValue: 1000, nowShare: 1 }] } as Graded,
      { give: [asset('g3')], get: [asset('c1'), asset('c2')], board: boardAt(20), teams: two }) as Graded
    expect(v.partnerFit).toBeUndefined()
  })

  it('grades a completed trade exactly as before', () => {
    const view = even('g3', 'c2')
    expect(withBoardTeams(view, { give: [asset('g3')], get: [asset('c2')], board: boardAt(20), teams: null })).toBe(view)
  })
})

describe('an NBA dynasty deal through the real pricing', () => {
  const teams = (you: TeamWindow | null, them: TeamWindow | null): DealTeams => ({
    you: { rosterId: 'y', playerData: {}, ids: ['g1'], activeIds: ['g1'], window: you },
    others: [], partner: { rosterId: 't', playerData: {}, ids: ['g2'], activeIds: ['g2'], window: them },
  })
  const deal = () => gradeSportDynastyDeal({
    give: [asset('old')], get: [asset('young')],
    ctx: {
      sport: 'NBA', teams: 12, scoringBasis: 'league', window: { season: 2026, seasonLabel: '2026-27', gamesRemaining: 60 },
      board: [p('old', 'PG', 52, { name: 'old' }), p('young', 'PG', 40, { name: 'young' })],
      replacementByPosition: new Map([['PG', { name: 'wire', perGame: 20 }]]),
    },
    dynasty: { ages: new Map([['old', 37], ['young', 21]]), startersPerTeam: 9 },
  } as never) as Graded

  it('marks how much of each player is this season, and the old one leans now', () => {
    const v = deal()
    expect(v.graded).toBe(true)
    const [old, young] = v.lines
    expect(old!.nowShare!).toBeGreaterThan(young!.nowShare!)
    const forContender = withBoardTeams(v, { give: [asset('old')], get: [asset('young')], board: null, teams: teams(contending, null) }) as Graded
    const forRebuilder = withBoardTeams(v, { give: [asset('old')], get: [asset('young')], board: null, teams: teams(rebuilding, null) }) as Graded
    expect(forContender.percentDiff).toBeLessThan(v.percentDiff)
    expect(forRebuilder.percentDiff).toBeGreaterThan(v.percentDiff)
  })
})

describe('reading the two teams', () => {
  const league = (over: Partial<LeagueTeams> = {}): LeagueTeams => ({
    teams: [
      { rosterId: 'r1', playerData: {}, ids: ['g1'], activeIds: ['g1'], window: rebuilding, aliases: ['r1', '1'] },
      { rosterId: 'r2', playerData: {}, ids: ['g2'], activeIds: ['g2'], window: contending, aliases: ['r2', '2'] },
    ],
    nflSeasonLeft: 0.5, ...over,
  })
  const loader = (over: Partial<NonNullable<Parameters<typeof createDealTeams>[1]>> = {}) => {
    const deps = { load: vi.fn(async () => league()), viewerRosterId: vi.fn(async () => 'r1'), goal: vi.fn(async () => 'win-now' as const), ...over }
    return { deps, teams: createDealTeams({ leagueId: 'L', userId: 'U' }, deps as never) }
  }

  it('applies the saved goal to your own team only, and reads the league once', async () => {
    const { deps, teams } = loader()
    const first = (await teams({ partner: '2' }))!
    expect(first.you).toMatchObject({ rosterId: 'r1', window: { status: 'contending', source: 'manager' } })
    expect(first.partner).toMatchObject({ rosterId: 'r2', window: contending })
    expect((await teams({ partner: 'not in this league' }))!.partner).toBeNull()
    expect([deps.load.mock.calls.length, deps.goal.mock.calls.length]).toEqual([1, 1])
  })

  it('prices a roster named directly on its own standing, never on your goal', async () => {
    const { teams } = loader()
    const t = (await teams({ needRoster: { playerData: {}, rosterId: 'r2' } }))!
    expect(t.you).toMatchObject({ rosterId: 'r2', window: contending })
    expect([t.others, t.partner]).toEqual([[], null])
  })

  // 2026-12-23: every team in a 3 to 5 team offer gets its own letter, and the whole league can see it.
  it('grades any one team on its own standing, and never on a goal its manager saved', async () => {
    const { deps, teams } = loader()
    const own = (await teams({ ownTeam: '2' }))!
    expect(own.you).toMatchObject({ rosterId: 'r2', window: contending })
    expect([own.others, own.partner]).toEqual([[], null])
    // The viewer's own team, asked for this way, shows the standings and not the private "win now" goal.
    expect((await teams({ ownTeam: 'r1' }))!.you!.window).toEqual(rebuilding)
    expect(deps.goal).not.toHaveBeenCalled()
    expect(await teams({ ownTeam: 'not in this league' })).toBeNull()
  })

  // 2026-12-24: a counter planned for a team Chimmy plays needs both letters, with nobody's private goal in either.
  it('grades the other team beside it when both are named', async () => {
    const { deps, teams } = loader()
    const both = (await teams({ ownTeam: 'r1', partner: '2' }))!
    expect(both.you).toMatchObject({ rosterId: 'r1', window: rebuilding })
    expect(both.partner).toMatchObject({ rosterId: 'r2', window: contending })
    expect(both.others).toEqual([])
    expect(deps.goal).not.toHaveBeenCalled()
    expect((await teams({ ownTeam: 'r1', partner: 'r1' }))!.partner).toBeNull()
    expect((await teams({ ownTeam: 'r1', partner: 'not in this league' }))!.partner).toBeNull()
  })

  it('tells the rest of the league the letter and the standing, not what each player does for that team', () => {
    const mine = letters(vetForPick(), contending, null)
    expect(mine.rosterFit).toBeTruthy()
    const seen = asOtherTeam(mine, { window: contending }) as Graded
    expect(seen.letter).toBe(mine.letter)
    expect(seen.rosterFit).toBeNull()
    expect(seen.standingNotes).toEqual({ you: windowSentence(contending, 'they') })
    expect(asOtherTeam({ graded: false, reason: 'x', basis: null }, { window: contending })).toEqual({ graded: false, reason: 'x', basis: null })
  })

  it('says nothing when the league cannot be read, and still grades without a goal', async () => {
    expect(await loader({ load: vi.fn(async () => { throw new Error('down') }) as never }).teams({})).toBeNull()
    expect((await loader({ goal: vi.fn(async () => { throw new Error('down') }) as never }).teams({}))!.you!.window).toBe(rebuilding)
    expect(await createDealTeams({ leagueId: 'L', userId: null }, loader().deps as never)({})).toBeNull()
  })

  it('leaves injured reserve and the taxi squad out of the lineup', () => {
    expect(activeRosterIds({ players: ['1', '2', '3', '4'], starters: ['1'], reserve: ['2'], taxi: ['3'] })).toEqual(['1', '4'])
  })
})
