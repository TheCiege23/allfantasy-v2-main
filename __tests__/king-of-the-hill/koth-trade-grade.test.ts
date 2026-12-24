/**
 * The crown in a trade grade (owner's request, 2026-12-24).
 *
 * A King who loses the crown loses his top scorers to waivers, so the players who usually lead his team are
 * worth a little less to him. Pinned here: how the risk is read from finished weeks, that only the King's own
 * letter moves, that the reason is always said (English and Spanish), and when it says nothing at all.
 *
 * The same numbers read from whole simulated seasons, in all seven sports: `koth-full-season.test.ts`.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { tradeVisualCopy } from '@/lib/core-app/tradeVisualCopy'
import { withBoardTeams, type NeedBoard } from '@/lib/decision-os/trade/boardTeamNeed'
import { asOtherTeam, teamFit, withTeamLetters, type DealTeam } from '@/lib/decision-os/trade/teamGrade'
import { windowSentence, type TeamWindow } from '@/lib/decision-os/trade/teamWindow'
import { gradeTrade, marketView, mirrorTradeGrade, type TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import {
  CROWN_FACTOR_MIN,
  crownEffect,
  crownLossChance,
  crownSentence,
  seasonLeftAfterNext,
  type KingTradeRisk,
  type KingWeekPoints,
} from '@/lib/king-of-the-hill/tradeRisk'

type Graded = Extract<TradeGradeView, { graded: true }>

const week = (points: Record<string, number>): KingWeekPoints =>
  new Map(Object.entries(points).map(([id, n]) => [id, { points: n, isStarter: true }]))
const positions = new Map(Object.entries({ qb: 'QB', rb: 'RB', wr: 'WR', wr2: 'WR', te: 'TE', k: 'K', star: 'RB', depth: 'TE', theirQb: 'QB' }))
/** The King's six players, the same week three times: QB 25, RB 20 and WR 18 go; WR2 is safe behind WR; TE would be next. */
const usual = { qb: 25, rb: 20, wr: 18, wr2: 17, te: 8, k: 6, star: 30, depth: 2, theirQb: 10 }
const risk = (over: Partial<KingTradeRisk> = {}): KingTradeRisk => ({
  kingRosterId: 'king', lose: 0.5, lostShare: 1, dropCount: 3, sport: 'NFL',
  weeks: [week(usual), week(usual), week(usual)], positions, held: ['qb', 'rb', 'wr', 'wr2', 'te', 'k'], ...over,
})
const factors = (r: KingTradeRisk, give: Array<string | null>, get: Array<string | null>) => {
  const e = crownEffect(r, { give, get }, 'you')
  return e ? { give: e.give.map((a) => a?.factor ?? 1), get: e.get.map((a) => a?.factor ?? 1) } : null
}

describe('the chance of losing the crown, from finished weeks', () => {
  const weeks = [
    new Map([['king', 100], ['a', 120], ['b', 90], ['c', 80]]),
    new Map([['king', 110], ['a', 95], ['b', 115], ['c', 70]]),
  ]

  it('puts each of the King’s weeks against each opponent, bonus included', () => {
    // 110 and 120 with the bonus. 110 loses to 120 and 115; 120 loses to neither (a tie keeps the crown). 2 of 12.
    expect(crownLossChance({ king: 'king', mode: 'matchup', bonus: 10, weeks })).toBeCloseTo((2 / 12 * 2 + 0.5) / 3, 10)
    // Without the bonus: 100 loses to 120 and 115, 110 to 120 and 115. 4 of 12.
    expect(crownLossChance({ king: 'king', mode: 'matchup', bonus: 0, weeks })).toBeCloseTo((4 / 12 * 2 + 0.5) / 3, 10)
  })

  it('is harder when the King has to outscore everyone', () => {
    // 110 loses both weeks (120, 115); 120 ties the first and beats the second. 2 of 4, and even odds start at 3 in 4.
    expect(crownLossChance({ king: 'king', mode: 'top_score', bonus: 10, weeks })).toBeCloseTo((2 / 4 * 2 + 0.75) / 3, 10)
  })

  it('has nothing to say before the King has played, and never claims certainty', () => {
    expect(crownLossChance({ king: 'king', mode: 'matchup', bonus: 10, weeks: [] })).toBeNull()
    expect(crownLossChance({ king: 'nobody', mode: 'matchup', bonus: 10, weeks })).toBeNull()
    const beaten = crownLossChance({ king: 'c', mode: 'matchup', bonus: 0, weeks })!
    expect(beaten).toBeGreaterThan(0.8)
    expect(beaten).toBeLessThan(1)
  })

  it('counts what is left of the season after the next decision', () => {
    expect([seasonLeftAfterNext(1, 17), seasonLeftAfterNext(15, 17), seasonLeftAfterNext(16, 17), seasonLeftAfterNext(17, 17)])
      .toEqual([15 / 16, 1 / 2, 0, 0])
  })
})

describe('what a player is worth to the King', () => {
  it('counts only the gap to the player who would have gone instead', () => {
    // Receiving the 30-point back: QB, star and WR go. Without him QB, RB and WR go: 10 of his 30 points are the difference.
    // Three finished weeks out of the four they are weighed against.
    expect(factors(risk(), ['k'], ['star'])!.get[0]).toBeCloseTo(1 - 0.5 * (10 / 30) * (3 / 4), 10)
    // Sending the QB: without him the tight end goes instead, so 17 of his 25 points are what the crown could cost.
    expect(factors(risk(), ['qb'], ['depth'])!.give[0]).toBeCloseTo(1 - 0.5 * (17 / 25) * (3 / 4), 10)
  })

  it('leaves a player alone when he never makes the list, or is covered by a better one at his position', () => {
    expect(crownEffect(risk(), { give: ['wr2'], get: ['depth'] }, 'you')).toBeNull()
    expect(crownEffect(risk(), { give: [null], get: ['unknown player'] }, 'you')).toBeNull()
  })

  it('grows with the chance of losing the crown, the season left and the weeks on record', () => {
    const at = (over: Partial<KingTradeRisk>) => factors(risk(over), ['k'], ['star'])?.get[0] ?? 1
    expect(at({ lose: 0.8 })).toBeLessThan(at({ lose: 0.5 }))
    expect(at({ lostShare: 0.2 })).toBeGreaterThan(at({ lostShare: 1 }))
    expect(at({ weeks: [week(usual)] })).toBeGreaterThan(at({}))
    expect(at({ lose: 0 })).toBe(1)
    expect(at({ lostShare: 0 })).toBe(1)
    expect(at({ dropCount: 0 })).toBe(1)
    expect(at({ weeks: [] })).toBe(1)
  })

  it('leaves out the weeks it cannot see, his own or the King’s team’s', () => {
    const { star: _star, ...without } = usual
    const { theirQb, star, depth } = usual
    const at = (weeks: KingWeekPoints[]) => factors(risk({ weeks }), ['k'], ['star'])!.get[0]
    // He was on nobody's team one week, and the King's team has no points on record another: two weeks to go on, not four.
    expect(at([week(usual), week(usual), week(without), week({ theirQb, star, depth })])).toBeCloseTo(at([week(usual), week(usual)]), 10)
  })

  it('never takes more than half of a player, however sure the release looks', () => {
    const alone = risk({ lose: 1, held: [], positions: new Map([['star', 'RB']]), weeks: Array.from({ length: 40 }, () => week({ star: 30 })) })
    expect(factors(alone, [null], ['star'])!.get[0]).toBe(CROWN_FACTOR_MIN)
  })
})

/** 1,000 for 1,000: whatever a letter does here, the crown did it. */
function evenDeal(give = 'Give', get = 'Get'): Graded {
  const view = gradeTrade({
    giveValue: 1000, getValue: 1000, giveMarket: 1000, getMarket: 1000, unpriced: 0, giveCount: 1, getCount: 1, basis: 'x',
    scoringApplied: true, needApplied: false, needGap: null, moves: [],
    lines: [
      { side: 'give', name: give, marketValue: 1000, leagueValue: 1000 },
      { side: 'get', name: get, marketValue: 1000, leagueValue: 1000 },
    ],
  })
  if (!view.graded) throw new Error('withheld')
  return view
}
const contending: TeamWindow = { status: 'contending', nowWeight: 1.25, standing: '1st of 12, made the playoffs', source: 'standings' }

describe('the King’s letter', () => {
  const heavy = risk({ lose: 0.8, weeks: Array.from({ length: 9 }, () => week(usual)) })

  it('moves the King’s own letter and leaves the deal’s league value and the other team alone', () => {
    const view = evenDeal()
    const effect = crownEffect(heavy, { give: ['qb'], get: ['depth'] }, 'you')!
    const v = withTeamLetters(view, teamFit({ view, side: 'give', need: null, window: null, crown: effect, who: 'you' }), null) as Graded
    // The King trades his most exposed player away for a safe one: better for him than the values say.
    expect(v.rosterFit!.giveValue).toBeCloseTo(1000 * effect.give[0]!.factor, 0)
    expect(v.rosterFit!.getValue).toBe(1000)
    expect(v.percentDiff).toBeGreaterThan(25)
    expect(['A', 'A+', 'B', 'B+']).toContain(v.letter)
    expect([v.partnerLetter, v.market!.letter, v.market!.percentDiff]).toEqual(['C', 'C', 0])
    expect(v.standingNotes).toEqual({ you: crownSentence(heavy, 'you') })
    expect(v.rosterFit!.moves).toEqual([{ side: 'give', name: 'Give', base: 1000, leagueValue: v.rosterFit!.giveValue, reasons: ['this player could go to waivers if you lose the crown'] }])
    // The league-value grade, which history, fairness and vetoes read, carries none of it.
    expect(marketView(v)).toMatchObject({ letter: 'C', partnerLetter: 'C', percentDiff: 0 })
    expect(marketView(v)).not.toHaveProperty('standingNotes')
    expect(mirrorTradeGrade(v)).not.toHaveProperty('standingNotes')
  })

  it('reads the other way when the King is the other team', () => {
    const view = evenDeal()
    // The viewer sends the star to the King.
    const effect = crownEffect(heavy, { give: ['k'], get: ['star'] }, 'they')!
    const v = withTeamLetters(view, null, teamFit({ view, side: 'get', need: null, window: null, crown: effect, who: 'they' })) as Graded
    expect([v.letter, v.percentDiff]).toEqual(['C', 0])
    expect(v.partnerFit!.getValue).toBeLessThan(1000)
    expect(v.standingNotes).toEqual({ partner: crownSentence(heavy, 'they') })
  })

  it('adds the crown to a player his need already moved, in one entry', () => {
    const view = evenDeal()
    const effect = crownEffect(heavy, { give: ['k'], get: ['star'] }, 'you')!
    const need = { give: [null], get: [{ kind: 'need' as const, factor: 1.1, reason: 'fills a hole' }] }
    const fit = teamFit({ view, side: 'give', need, window: null, crown: effect, who: 'you' })!
    expect(fit.getValue).toBeCloseTo(1000 * 1.1 * effect.get[0]!.factor, 0)
    expect(fit.moves).toEqual([{ side: 'get', name: 'Get', base: 1000, leagueValue: fit.getValue, reasons: ['fills a hole', 'this player could go to waivers if you lose the crown'] }])
  })

  it('is said to the rest of the league in the third person, with only what moved the letter', () => {
    const view = evenDeal()
    const effect = crownEffect(heavy, { give: ['qb'], get: ['depth'] }, 'you')!
    const own = withTeamLetters(view, teamFit({ view, side: 'give', need: null, window: contending, crown: effect, who: 'you' }), null) as Graded
    // The team is contending, but nothing here splits between seasons, so only the crown moved it.
    const seen = asOtherTeam(own, { window: contending, crown: heavy }) as Graded
    expect(seen.standingNotes).toEqual({ you: crownSentence(heavy, 'they') })
    expect([seen.letter, seen.rosterFit]).toEqual([own.letter, null])
  })
})

describe('the board every other sport is graded on', () => {
  // The league’s ids are not the board’s ids: the match has to go through the board.
  const board: NeedBoard = {
    slots: [],
    find: (id) => (positions.has(id) ? { id: `b-${id}`, name: id, position: positions.get(id)! } as never : null),
    resolve: (a) => (a.name && positions.has(a.name) ? { id: `b-${a.name}`, name: a.name, position: positions.get(a.name)! } as never : null),
    edge: () => 0,
  }
  const teamOf = (rosterId: string, ids: string[], crown?: KingTradeRisk): DealTeam =>
    ({ rosterId, playerData: {}, ids, activeIds: ids, window: null, ...(crown ? { crown } : {}) })
  const deal = { give: [{ kind: 'player' as const, name: 'qb' }], get: [{ kind: 'player' as const, name: 'depth' }] }
  const heavy = risk({ lose: 0.8, weeks: Array.from({ length: 9 }, () => week(usual)) })
  const king = teamOf('r-king', [...heavy.held], heavy)
  const other = teamOf('r-other', ['depth', 'theirQb'])

  it('gives the same King letter whichever seat is looking', () => {
    const fromKing = withBoardTeams(evenDeal('qb', 'depth'), { ...deal, board, teams: { you: king, others: [other], partner: null } }) as Graded
    const fromOther = withBoardTeams(evenDeal('depth', 'qb'), { give: deal.get, get: deal.give, board, teams: { you: other, others: [king], partner: null } }) as Graded
    expect(fromKing.standingNotes?.you).toBe(crownSentence(heavy, 'you'))
    expect(fromOther.standingNotes?.partner).toBe(crownSentence(heavy, 'they'))
    expect(fromKing.letter).toBe(fromOther.partnerLetter)
    expect(fromKing.partnerLetter).toBe(fromOther.letter)
    expect(fromKing.rosterFit!.percentDiff).toBe(fromOther.partnerFit!.percentDiff)
  })

  it('matches by the id the asset came with when there is no board, and skips picks and FAAB', () => {
    const give = [{ kind: 'player' as const, name: 'x', rosterPlayerId: 'qb' }]
    const v = withBoardTeams(evenDeal(), { give, get: [{ kind: 'pick' as const, year: 2027, round: 1 }], board: null, teams: { you: king, others: [], partner: null } }) as Graded
    expect(v.rosterFit!.moves.map((m) => m.name)).toEqual(['Give'])
  })

  it('changes nothing between two teams that do not wear the crown', () => {
    const view = evenDeal('qb', 'depth')
    expect(withBoardTeams(view, { ...deal, board, teams: { you: teamOf('a', ['qb']), others: [other], partner: other } })).toBe(view)
  })
})

describe('the sentence', () => {
  it('says the chance to the nearest five and the league’s own number of players', () => {
    expect(crownSentence({ lose: 0.437, dropCount: 3 }, 'you')).toBe('You wear the crown, and the chance of losing it each week is about 45%. Losing it sends your top 3 scorers to waivers, so big scorers are worth a little less to you.')
    expect(crownSentence({ lose: 0.999, dropCount: 1 }, 'they')).toBe('They wear the crown, and the chance of losing it each week is about 95%. Losing it sends their top scorer to waivers, so big scorers are worth a little less to them.')
  })

  it('has a Spanish version of every form, alone and after the playoff-race sentence', () => {
    const english = /\b(crown|waivers, so|scorer|chance|You|They|contending)\b/
    for (const who of ['you', 'they'] as const) {
      for (const dropCount of [1, 2, 3]) {
        const said = crownSentence({ lose: 0.45, dropCount }, who)
        const alone = tradeVisualCopy(said, 'es')
        expect(alone).toMatch(/corona.*45%.*lista de agentes libres/)
        expect(alone).not.toMatch(english)
        const both = tradeVisualCopy(`${windowSentence(contending, who)} ${said}`, 'es')
        expect(both).toContain(alone)
        expect(both).not.toMatch(english)
      }
      const reason = `this player could go to waivers if ${who === 'you' ? 'you lose' : 'they lose'} the crown`
      expect(tradeVisualCopy(reason, 'es')).toMatch(/^este jugador podría pasar a la lista de agentes libres si pierde[sn] la corona$/)
    }
  })
})
