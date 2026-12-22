/**
 * The multi-season (dynasty) grade for NBA, NHL and MLB (owner's decision, 2026-10-27): five seasons of
 * points over replacement, aged on each sport's curve, and draft picks priced from the young players
 * they turn into. See lib/decision-os/trade/sportDynastyValue.ts.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import {
  DYNASTY_SEASONS,
  FULL_SEASON_GAMES,
  DEEP_PICK_ROUND_SHARE,
  FUTURE_DISCOUNT,
  PROSPECT_WAIT_SEASONS,
  gradeSportDynastyDeal,
  gradesFiveSeasons,
  isDynastyLeagueType,
  missingAgeAssumption,
  pickDynastyValue,
  pickSlotInRound,
  playerDynastyValue,
  youngPlayerPool,
  type DynastyGradedSport,
  type SportDynastyContext,
} from '@/lib/decision-os/trade/sportDynastyValue'
import { multiSeasonFormatReason, type BoardPlayer, type SportPointsContext } from '@/lib/decision-os/trade/sportPointsValue'
import { createSportPointsGrader } from '@/lib/decision-os/trade/sportPointsGrader'
import { nextRookieDraftYear, pickBoardAges, type SportPointsBaseResult } from '@/lib/decision-os/trade/sportPointsContext'
import { rankFantraxProspectAdp } from '@/lib/adp/fantraxProspectAdp'
import { rookieEvidenceFromDrafts } from '@/lib/decision-os/trade/rookieDraftEvidence'
import { ageMultiplier, ageMultiplierAtAge } from '@/lib/dynasty-engine/AgingCurveService'

const p = (id: string, name: string, position: string, perGame: number): BoardPlayer => ({ id, name, position, perGame, sampleGames: 60, aliases: [] })

// Two guards of the same output, a decade apart in age.
const board: BoardPlayer[] = [
  p('young', 'Young Guard', 'PG', 40),
  p('vet', 'Veteran Guard', 'PG', 40),
  p('star', 'Young Star', 'PG', 50),
  p('mid', 'Prime Guard', 'PG', 30),
  p('kid', 'Rookie Guard', 'PG', 26),
  p('noage', 'Ageless Guard', 'PG', 35),
  p('wire', 'Waiver Guard', 'PG', 18),
]
const ages = new Map<string, number>([['young', 21], ['vet', 33], ['star', 20], ['mid', 27], ['kid', 19], ['wire', 25]])

type Ctx = SportPointsContext & { sport: DynastyGradedSport }
const ctx = (over: Partial<Ctx> = {}): Ctx => ({
  sport: 'NBA',
  board,
  replacementByPosition: new Map([['PG', { name: 'Waiver Guard', perGame: 18 }]]),
  window: { season: 2026, seasonLabel: '2026-27', gamesRemaining: 79 },
  scoringBasis: 'league',
  teams: 12,
  ...over,
})
const dynasty = (over: Partial<SportDynastyContext> = {}): SportDynastyContext => ({ ages, nextDraftYear: 2027, ...over })
const player = (playerId: string) => ({ kind: 'player' as const, playerId, name: board.find((b) => b.id === playerId)?.name })
const pick = (year: number, round: number, tier?: 'early' | 'mid' | 'late') => ({ kind: 'pick' as const, year, round, ...(tier ? { tier } : {}) })

describe('the aging curve, a season at a time', () => {
  it('is the same curve the horizon multiplier reads', () => {
    for (const age of [19, 24, 29, 33, 37]) {
      expect(ageMultiplierAtAge('NBA', 'PG', age)).toBe(ageMultiplier('NBA', 'PG', age, 'next'))
      expect(ageMultiplierAtAge('NHL', 'D', age + 2)).toBe(ageMultiplier('NHL', 'D', age, 'three'))
      expect(ageMultiplierAtAge('MLB', 'SP', age + 4)).toBe(ageMultiplier('MLB', 'SP', age, 'five'))
    }
  })
})

describe('a player over five seasons', () => {
  it('this season alone is the one-season grade, and later seasons add to it', () => {
    const args = { sport: 'NBA' as const, player: board[0]!, age: 27, replacementPerGame: 18, gamesRemaining: 79 }
    const thisSeason = (40 - 18) * 79
    const total = playerDynastyValue(args)
    // A prime-age player (27–31 on the NBA guard curve) holds his line, so each later season is a full one, discounted.
    let expected = thisSeason
    for (let y = 1; y < DYNASTY_SEASONS; y++) expected += (40 - 18) * FULL_SEASON_GAMES.NBA * FUTURE_DISCOUNT ** y
    expect(total).toBeCloseTo(expected, 6)
  })

  it('uses stored birth dates when a projected young player has no numeric age', () => {
    const ages = pickBoardAges([{ id: 'a', rollingInsightsId: 'ri-a', sleeperId: null, dob: '2006-01-09' }], [], new Date('2026-10-20'))
    expect(ages.get('a')).toBe(20)
  })

  it('keeps the future pick cohort stable as regular-season games run out', () => {
    const start = ctx()
    expect(youngPlayerPool(start, dynasty()).length).toBeGreaterThan(0)
    expect(youngPlayerPool({ ...start, window: { ...start.window, gamesRemaining: 0 } }, dynasty())).toEqual(youngPlayerPool(start, dynasty()))
  })

  it('values the younger of two equal players above the older one', () => {
    const young = playerDynastyValue({ sport: 'NBA', player: board[0]!, age: 21, replacementPerGame: 18, gamesRemaining: 79 })
    const vet = playerDynastyValue({ sport: 'NBA', player: board[1]!, age: 33, replacementPerGame: 18, gamesRemaining: 79 })
    expect(young).toBeGreaterThan(vet * 1.2)
  })

  /*
   * 🛑 A 38-YEAR-OLD WAS WORTH THREE TIMES A 33-YEAR-OLD (trade engine audit, 2026-12-21). The shared curve stops
   * falling at its hard cliff, so past it every later season divided one floor by the same floor and the oldest
   * players kept their full line for five years: a 45-point NBA guard was 1,831 at 33 and 5,442 at 38.
   */
  it('🛑 the same player is never worth more a year older, at any age, position or sport', () => {
    const positions: Record<string, string[]> = {
      NBA: ['PG', 'SF', 'C'], NHL: ['C', 'D', 'G'], MLB: ['OF', 'C', 'SP', 'RP'], SOCCER: ['FWD', 'MID', 'DEF', 'GK'],
    }
    for (const [sport, list] of Object.entries(positions)) for (const position of list) {
      const at = (age: number) => playerDynastyValue({
        sport: sport as DynastyGradedSport, player: { position, perGame: 45 }, age, replacementPerGame: 25, gamesRemaining: 50,
      })
      for (let age = 18; age < 45; age++) expect(at(age + 1), `${sport} ${position} ${age} → ${age + 1}`).toBeLessThanOrEqual(at(age) + 1e-6)
      // [control] the curve still bites: a veteran is worth clearly less than the same player in his prime.
      expect(at(36)).toBeLessThan(at(26) * 0.5)
    }
  })

  it('a player past his cliff still counts this season in full', () => {
    const value = (age: number) => playerDynastyValue({ sport: 'NBA', player: { position: 'PG', perGame: 45 }, age, replacementPerGame: 25, gamesRemaining: 50 })
    expect(value(38)).toBe((45 - 25) * 50)
    expect(value(33)).toBeGreaterThan(value(38))
  })

  it('never counts a season below the free agent as worth less than nothing', () => {
    const fading = playerDynastyValue({ sport: 'NHL', player: p('x', 'Old Winger', 'LW', 20), age: 36, replacementPerGame: 19, gamesRemaining: 70 })
    expect(fading).toBeGreaterThanOrEqual((20 - 19) * 70)
  })
})

describe('recent rookie draft evidence', () => {
  it.each(['NBA', 'NHL', 'MLB'] as const)('grades a %s prospect by the exact saved rookie draft ID', (sport) => {
    const evidence = rookieEvidenceFromDrafts([{ teamCount: 12, picks: [{ playerId: 'fantrax:prospect', playerName: 'Prospect', overall: 1, round: 1 }] }])
    const base = { ctx: ctx({ sport }), dynasty: dynasty({ rookieDraftEvidence: evidence }), get: [player('vet')] }
    expect(gradeSportDynastyDeal({ ...base, give: [{ kind: 'player', rosterPlayerId: 'fantrax:prospect' }] }))
      .toMatchObject({ graded: true, basis: expect.stringContaining('recent rookie draft') })
    expect(gradeSportDynastyDeal({ ...base, give: [{ kind: 'player', rosterPlayerId: 'unknown', name: 'Prospect' }] }))
      .toMatchObject({ graded: false })
  })

  it('prices only Fantrax IDs matched to the prospect directory and preserves observed ADP order', () => {
    const pool = ['a', 'b', 'dupe'].map((id) => ({ fantraxId: id, playerId: 'fantrax:' + id, name: id }))
    const adp = (id: string, value: number) => ({ fantraxId: id, name: id, position: 'C', adp: value })
    const ranked = rankFantraxProspectAdp([adp('unlinked', 1), adp('b', 201), adp('a', 100), adp('dupe', 110), adp('dupe', 111)], pool)
    expect(ranked.map((p) => [p.playerId, p.rank])).toEqual([['fantrax:a', 1], ['fantrax:b', 2]])
    const result = gradeSportDynastyDeal({
      ctx: ctx({ sport: 'NHL' }), dynasty: dynasty({ prospectAdp: new Map(ranked.map((p) => [p.playerId, p])) }),
      give: [{ kind: 'player', rosterPlayerId: 'fantrax:a' }], get: [player('vet')],
    })
    expect(result).toMatchObject({ graded: true, basis: expect.stringContaining('Fantrax ADP rank') })
  })

  it('refuses a duplicated player claim and a pick outside its round', () => {
    const one = { playerId: 'one', playerName: 'One', overall: 1, round: 1 }
    expect(rookieEvidenceFromDrafts([{ teamCount: 4, picks: [one, { ...one, overall: 2 }, { ...one, playerId: 'bad', overall: 8 }] }]).size).toBe(0)
  })
})

describe('draft picks', () => {
  it('lands early, mid and late in a 12-team round', () => {
    expect([pickSlotInRound('early', 12), pickSlotInRound('mid', 12), pickSlotInRound('late', 12), pickSlotInRound(undefined, 12)]).toEqual([2, 6, 9, 6])
  })

  it('is the young player at that spot, waiting a season per year away (and NHL / MLB draftees longer)', () => {
    const pool = [100, 90, 80, 70, 60, 50, 40, 30, 20, 10]
    expect(pickDynastyValue({ sport: 'NBA', pick: pick(2027, 1, 'early'), pool, teams: 4, nextDraftYear: 2027 })).toEqual({ ok: true, value: 100 })
    expect(pickDynastyValue({ sport: 'NBA', pick: pick(2027, 2, 'late'), pool, teams: 4, nextDraftYear: 2027 })).toEqual({ ok: true, value: 30 })
    const later = pickDynastyValue({ sport: 'NBA', pick: pick(2029, 1, 'early'), pool, teams: 4, nextDraftYear: 2027 })
    expect(later.ok && later.value).toBeCloseTo(100 * FUTURE_DISCOUNT ** 2, 6)
    const nhl = pickDynastyValue({ sport: 'NHL', pick: pick(2027, 1, 'early'), pool, teams: 4, nextDraftYear: 2027 })
    expect(nhl.ok && nhl.value).toBeCloseTo(100 * FUTURE_DISCOUNT ** PROSPECT_WAIT_SEASONS.NHL, 6)
  })

  it.each(['NBA', 'NHL', 'MLB'] as const)('%s prices adjacent picks by overall position on a 150-team board', sport => {
    const options = { sport, pool: [100, 80, 50], teams: 150, nextDraftYear: 2027 }
    const endOfFirst = pickDynastyValue({ ...options, pick: { ...pick(2027, 1), overall: 150 } })
    const startOfSecond = pickDynastyValue({ ...options, pick: { ...pick(2027, 2), overall: 151 } })
    expect(endOfFirst).toMatchObject({ ok: true, deep: true })
    expect(startOfSecond).toMatchObject({ ok: true, deep: true })
    if (endOfFirst.ok && startOfSecond.ok) {
      expect(endOfFirst.value).toBeGreaterThan(startOfSecond.value)
      expect(startOfSecond.value).toBeGreaterThan(0)
    }
  })

  it('refuses a pick for a draft already held, and any pick when no young player has a projection', () => {
    expect(pickDynastyValue({ sport: 'MLB', pick: pick(2026, 1), pool: [50], teams: 12, nextDraftYear: 2027 })).toMatchObject({ ok: false, reason: expect.stringContaining('The 2026 draft has already been held') })
    expect(pickDynastyValue({ sport: 'NBA', pick: pick(2027, 1), pool: [], teams: 12, nextDraftYear: 2027 })).toMatchObject({ ok: false, reason: expect.stringContaining('No young NBA player') })
  })

  it('prices a pick deeper than the young players as a long shot: the weakest of them, cut for each round deeper', () => {
    const pool = [100, 90, 80, 70, 60, 50]
    // 4 teams: the 2nd round's last pick is spot 7, one past the pool's end — one round deeper.
    expect(pickDynastyValue({ sport: 'NBA', pick: pick(2027, 2, 'late'), pool, teams: 4, nextDraftYear: 2027 })).toEqual({ ok: true, value: 50 * DEEP_PICK_ROUND_SHARE, deep: true })
    // The 4th round's last pick is spot 15, ten past the end: three rounds deeper.
    expect(pickDynastyValue({ sport: 'NBA', pick: pick(2027, 4, 'late'), pool, teams: 4, nextDraftYear: 2027 })).toEqual({ ok: true, value: 50 * DEEP_PICK_ROUND_SHARE ** 3, deep: true })
    // Inside the pool nothing changes, and a deeper pick is never worth more than a shallower one.
    expect(pickDynastyValue({ sport: 'NBA', pick: pick(2027, 2, 'early'), pool, teams: 4, nextDraftYear: 2027 })).toEqual({ ok: true, value: 60 })
    const values = [1, 2, 3, 4, 5].map((round) => {
      const v = pickDynastyValue({ sport: 'MLB', pick: pick(2027, round), pool, teams: 4, nextDraftYear: 2027 })
      return v.ok ? v.value : NaN
    })
    for (let i = 1; i < values.length; i++) expect(values[i]).toBeLessThan(values[i - 1]!)
  })

  it('prices from players at or under the young age only, best first', () => {
    const pool = youngPlayerPool(ctx(), dynasty())
    // star (20), young (21), kid (19); not mid (27), vet (33), the ageless or the 25-year-old waiver guard.
    expect(pool).toHaveLength(3)
    expect(pool[0]).toBeGreaterThan(pool[1]!)
    expect(pool[1]).toBeGreaterThan(pool[2]!)
  })
})

describe('the grade', () => {
  it('grades a deal of players and picks, with a pick priced on the pick curve', () => {
    const view = gradeSportDynastyDeal({ give: [player('mid')], get: [player('kid'), pick(2027, 1, 'early')], ctx: ctx({ teams: 3 }), dynasty: dynasty() })
    expect(view.graded).toBe(true)
    if (view.graded) {
      expect(view.lines.find((l) => l.name === '2027 1st-round pick')).toMatchObject({ valueSource: 'pick_curve', source: 'nba-points-dynasty' })
      expect(view.lines.find((l) => l.name === 'Rookie Guard')).toMatchObject({ valueSource: 'sport_projection' })
      expect(view.basis).toMatch(/^Dynasty value: points over the best free agent/)
      expect(view.basis).toMatch(/next 4 full seasons/)
    }
  })

  it('swapping two equal producers favours the side that gets the younger one', () => {
    const view = gradeSportDynastyDeal({ give: [player('vet')], get: [player('young')], ctx: ctx(), dynasty: dynasty() })
    expect(view.graded && view.percentDiff).toBeGreaterThan(0)
  })

  it('values a player with no age on file as one at the end of his peak, and says so', () => {
    const view = gradeSportDynastyDeal({ give: [player('noage')], get: [player('young')], ctx: ctx(), dynasty: dynasty() })
    expect(view.graded).toBe(true)
    if (!view.graded) return
    expect(view.basis).toContain('Ageless Guard has no age on file')
    const line = view.lines.find((l) => l.name === 'Ageless Guard')!
    const assumed = playerDynastyValue({ sport: 'NBA', player: board.find((b) => b.id === 'noage')!, age: missingAgeAssumption('NBA', 'PG'), replacementPerGame: 18, gamesRemaining: 79 })
    expect(line.marketValue).toBeCloseTo(assumed, 0)
    // Never more than the same player at his prime with no decline ahead.
    const flat = (35 - 18) * 79 + [1, 2, 3, 4].reduce((s, y) => s + (35 - 18) * 82 * FUTURE_DISCOUNT ** y, 0)
    expect(assumed).toBeLessThan(flat)
  })

  // Changed 2026-12-02: this pinned "FAAB withholds a dynasty deal", the gap the owner asked to close.
  it('prices FAAB for THIS season only, on the same points scale as the five-season players', () => {
    const view = gradeSportDynastyDeal({ give: [{ kind: 'faab', amount: 10 }], get: [player('young')], ctx: ctx(), dynasty: dynasty() })
    if (!view.graded) throw new Error(view.reason)
    const line = view.lines.find((l) => l.name === '$10 FAAB')!
    expect(line).toMatchObject({ side: 'give', valueSource: 'faab_formula' })
    expect(line.leagueValue).toBeGreaterThan(0)
    // One season's buying power never outweighs a young player's five seasons.
    expect(view.giveValue).toBeLessThan(view.getValue)
    expect(view.basis).toMatch(/FAAB is worth its share/)
    // A whole budget is 18% of the best player's ONE full season, however many seasons the players count.
    const whole = gradeSportDynastyDeal({ give: [{ kind: 'faab', amount: 100 }], get: [player('young')], ctx: ctx({ window: { ...ctx().window, gamesRemaining: 82 } }), dynasty: dynasty() })
    const top = Math.max(...ctx().board.map((b) => (b.perGame - (ctx().replacementByPosition.get(b.position)?.perGame ?? Infinity)) * 82))
    expect(whole.graded && whole.giveValue).toBe(Math.round(0.18 * top))
  })
})

describe('the grader routes a dynasty league to the five-season grade', () => {
  const loaded = (withDynasty: boolean): SportPointsBaseResult => ({ ok: true, ctx: { ...ctx({ teams: 3 }), ...(withDynasty ? { dynasty: dynasty() } : {}) } })

  it('prices a pick in a dynasty league, and refuses it in a one-season league', async () => {
    const league = { id: 'L', settings: {}, leagueType: 'dynasty', leagueSize: 3 }
    const dyn = createSportPointsGrader({ sport: 'NBA', league }, { loadBase: async () => loaded(true) })!
    expect(await dyn.grade([player('mid')], [pick(2027, 1)])).toMatchObject({ graded: true })
    const redraft = createSportPointsGrader({ sport: 'NBA', league: { ...league, leagueType: 'redraft' } }, { loadBase: async () => loaded(false) })!
    expect(await redraft.grade([player('mid')], [pick(2027, 1)])).toMatchObject({ graded: false, reason: expect.stringContaining('Draft picks have no NBA price') })
  })
})

/*
 * 🛑 PIRATE AND EFL SIT ON A BOOK, AND THE BOOK DECIDES THE SEASONS (owner-approved, 2026-11-26). Before this
 * the points grader saw `pirate` / `efl`, neither of which contains "dynasty", and graded this season only —
 * a dynasty Pirate or EFL league valued a 21-year-old exactly like a 33-year-old. The loader stub below
 * answers like the real one (`loadSportPointsBase` adds the five-season context only for a dynasty type),
 * so what is asserted is the type the grader hands it.
 */
describe('Pirate and EFL outside football grade on the league’s book', () => {
  const seen: Array<string | null> = []
  const loadBase = async ({ league }: { league: { leagueType: string | null } | null }): Promise<SportPointsBaseResult> => {
    seen.push(league?.leagueType ?? null)
    return { ok: true, ctx: { ...ctx({ teams: 3 }), ...(isDynastyLeagueType(league?.leagueType) ? { dynasty: dynasty() } : {}) } }
  }
  const confirmedPirate = (baseFormat: 'dynasty' | 'redraft') => ({ leagueTypeConfirmation: { type: 'pirate', baseFormat } })
  const grade = (sport: string, leagueType: string, settings: unknown) =>
    createSportPointsGrader({ sport, league: { id: 'L', settings, leagueType, leagueSize: 3 } }, { loadBase })!

  it.each([
    ['NBA', 'pirate', confirmedPirate('dynasty')],
    // A Pirate league with no stated base is dynasty — the value book's default.
    ['NBA', 'pirate', {}],
    ['NHL', 'efl', {}],
    ['MLB', 'efl', {}],
  ])('%s %s on the dynasty book: a young player’s later seasons count, and a pick is priced', async (sport, type, settings) => {
    seen.length = 0
    const view = await grade(sport, type, settings).grade([player('vet')], [player('young')])
    expect(seen).toEqual(['dynasty'])
    expect(view.graded).toBe(true)
    if (!view.graded) return
    // Equal producers this season: only the five-season horizon separates them, and it favours the 21-year-old.
    expect(view.percentDiff).toBeGreaterThan(0)
    expect(view.basis).toMatch(/^Dynasty value/)
    expect(await grade(sport, type, settings).grade([player('mid')], [pick(2027, 1)])).toMatchObject({ graded: true })
  })

  it('NBA Pirate on a confirmed redraft base keeps the this-season grade', async () => {
    seen.length = 0
    const view = await grade('NBA', 'pirate', confirmedPirate('redraft')).grade([player('vet')], [player('young')])
    expect(seen).toEqual(['redraft'])
    expect(view).toMatchObject({ graded: true, percentDiff: 0 })
    expect(await grade('NBA', 'pirate', confirmedPirate('redraft')).grade([player('mid')], [pick(2027, 1)]))
      .toMatchObject({ graded: false, reason: expect.stringContaining('Draft picks have no NBA price') })
  })
})

describe('reading ages and the next draft', () => {
  it('takes one age per player, Sleeper first, and drops sources more than a year apart', () => {
    const ids = [
      { id: 'a', rollingInsightsId: 'ri-a', sleeperId: 's-a' },
      { id: 'b', rollingInsightsId: 'ri-b', sleeperId: null },
      { id: 'c', rollingInsightsId: 'ri-c', sleeperId: 's-c' },
      { id: 'd', rollingInsightsId: null, sleeperId: null },
    ]
    const rows = [
      { source: 'rolling_insights', externalId: 'ri-a', sleeperId: null, age: 24 },
      { source: 'sleeper', externalId: 's-a', sleeperId: 's-a', age: 25 },
      { source: 'rolling_insights', externalId: 'ri-b', sleeperId: null, age: 31 },
      { source: 'rolling_insights', externalId: 'ri-c', sleeperId: null, age: 22 },
      { source: 'sleeper', externalId: 's-c', sleeperId: 's-c', age: 29 },
      { source: 'rolling_insights', externalId: 'ri-x', sleeperId: null, age: 291996 },
    ]
    expect(pickBoardAges(ids, rows)).toEqual(new Map([['a', 25], ['b', 31]]))
  })

  it('names the next rookie draft from the league season, else from the priced season', () => {
    expect(nextRookieDraftYear({ season: 2026, status: 'in_season' }, 2026, 70, 82)).toBe(2027)
    expect(nextRookieDraftYear({ season: 2027, status: 'pre_draft' }, 2026, 82, 82)).toBe(2027)
    expect(nextRookieDraftYear({ season: null, status: null }, 2026, 70, 82)).toBe(2027)
    expect(nextRookieDraftYear({}, 2027, 162, 162)).toBe(2027)
  })

  it('covers dynasty league types only', () => {
    expect(isDynastyLeagueType('dynasty')).toBe(true)
    expect(isDynastyLeagueType('Dynasty_BestBall')).toBe(true)
    expect(isDynastyLeagueType('keeper')).toBe(false)
    expect(isDynastyLeagueType(null)).toBe(false)
  })
})

/*
 * 🛑 DEVY AND CAMPUS-TO-CANTON, IN EVERY SPORT, NATIVE OR IMPORTED (owner, 2026-12-02: "this needs to exist for
 * native and imported leagues from a grading standpoint"). Before this only NBA devy and native NBA C2C were
 * graded; NHL, MLB, college basketball and soccer refused every deal as "this season only".
 */
describe('devy and C2C leagues are graded like dynasty, with the prospect on the pro board', () => {
  it('every dynasty-graded sport grades devy and C2C over five seasons', () => {
    for (const sport of ['NBA', 'NHL', 'MLB', 'SOCCER', 'NCAAB'] as const) {
      expect(gradesFiveSeasons('devy', sport), `devy × ${sport}`).toBe(true)
      expect(gradesFiveSeasons('c2c', sport), `c2c × ${sport}`).toBe(true)
      expect(multiSeasonFormatReason('devy', sport)).toBeNull()
      expect(multiSeasonFormatReason('c2c', sport)).toBeNull()
    }
    // Controls: a one-season league is not five seasons, and salary cap keeps its refusal.
    expect(gradesFiveSeasons('redraft', 'NHL')).toBe(false)
    expect(gradesFiveSeasons('keeper', 'MLB')).toBe(false)
    expect(multiSeasonFormatReason('salary_cap', 'NHL')).toMatch(/count this season only/)
  })

  it.each(['NHL', 'MLB'] as const)('%s: a prospect held under another platform’s id is priced by name from the prospect ranks, on the pick curve', (sport) => {
    const prospectAdp = new Map([
      ['fantrax:aaa', { name: 'Gavin McKenna', rank: 1 }],
      ['fantrax:bbb', { name: 'Other Kid', rank: 2 }],
    ])
    const base = { ctx: ctx({ sport }), dynasty: dynasty({ prospectAdp }), get: [player('vet')] }
    // A native league stores him under its own id; the rank list knows him by a Fantrax id.
    const view = gradeSportDynastyDeal({ ...base, give: [{ kind: 'player', rosterPlayerId: 'af:prospect-17', name: 'Gavin McKenna' }] })
    if (!view.graded) throw new Error(view.reason)
    expect(view.lines.find((l) => l.side === 'give')).toMatchObject({ name: 'Gavin McKenna', valueSource: 'pick_curve' })
    expect(view.basis).toMatch(/ADP rank among verified prospects/)
    // The same number the id itself would have priced: one scale, whichever way he was found.
    const byId = gradeSportDynastyDeal({ ...base, give: [{ kind: 'player', rosterPlayerId: 'fantrax:aaa' }] })
    expect(byId.graded && byId.giveValue).toBe(view.giveValue)
    // And he sits on the pros' scale: comparable with the veteran he is traded for.
    expect(view.giveValue).toBeGreaterThan(0)
    expect(view.getValue).toBeGreaterThan(0)
  })

  it('a name two prospects share prices neither, and a prospect with no evidence still withholds', () => {
    const twins = new Map([
      ['fantrax:aaa', { name: 'Sam Twin', rank: 1 }],
      ['fantrax:bbb', { name: 'Sam Twin', rank: 9 }],
    ])
    const base = { ctx: ctx({ sport: 'NHL' as const }), get: [player('vet')] }
    expect(gradeSportDynastyDeal({ ...base, dynasty: dynasty({ prospectAdp: twins }), give: [{ kind: 'player', rosterPlayerId: 'af:x', name: 'Sam Twin' }] }))
      .toMatchObject({ graded: false })
    expect(gradeSportDynastyDeal({ ...base, dynasty: dynasty(), give: [{ kind: 'player', rosterPlayerId: 'af:x', name: 'Nobody Known' }] }))
      .toMatchObject({ graded: false })
  })

  it('NBA: an imported league’s college prospect is priced from the verified pre-draft rank by name', () => {
    const rank = { name: 'Cameron Prospect', rank: 2, draftYear: 2027, publishedAt: '2026-11-20T00:00:00.000Z' }
    const nbaProspectRanks = new Map([['espn:ncaab:777', rank as never]])
    const view = gradeSportDynastyDeal({
      ctx: ctx(), dynasty: dynasty({ nbaProspectRanks }),
      give: [{ kind: 'player', rosterPlayerId: 'fantrax:zz9', name: 'Cameron Prospect' }], get: [player('vet')],
    })
    if (!view.graded) throw new Error(view.reason)
    expect(view.basis).toMatch(/verified pre-draft NBA rank/)
    expect(view.lines.find((l) => l.side === 'give')).toMatchObject({ valueSource: 'pick_curve', valueAsOf: '2026-11-20T00:00:00.000Z' })
  })

  it.each([['NHL', 'devy'], ['MLB', 'c2c'], ['SOCCER', 'devy']] as const)('the grader hands a %s %s league to the five-season grade', async (sport, leagueType) => {
    const league = { id: 'L', platform: 'fantrax', settings: {}, leagueType, leagueSize: 3, season: 2026 }
    const loadBase = vi.fn(async (): Promise<SportPointsBaseResult> => ({ ok: true, ctx: { ...ctx({ sport, teams: 3 }), dynasty: dynasty() } }))
    const grader = createSportPointsGrader({ sport, league }, { loadBase })!
    const view = await grader.grade([player('young')], [player('vet')])
    expect(view).toMatchObject({ graded: true, basis: expect.stringContaining('Dynasty value') })
    if (!view.graded) throw new Error(view.reason)
    // Five seasons, not one: each player is worth far more than his 79 games left this season (22 a game over replacement).
    expect(view.giveValue).toBeGreaterThan(22 * 79 * 2)
    // And where this sport's aging curve has a shape for the position, the younger of two equal players is worth more.
    expect(view.giveValue).toBeGreaterThanOrEqual(view.getValue)
  })
})
