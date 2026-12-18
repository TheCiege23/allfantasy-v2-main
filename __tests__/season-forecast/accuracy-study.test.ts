import { describe, expect, it, vi } from 'vitest'
import { summarizeCohorts } from '@/lib/season-forecast/forecastAccuracy'
import type { GradeCell } from '@/lib/season-forecast/accuracyInputs'
import { eligibleDeal, tradeScorecard } from '@/lib/season-forecast/tradeAccuracy'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/chimmy-outcomes/ledgerGrading', () => ({}))

const game: GradeCell = {
  metric: 'matchup', model: 'history_normal_v1', format: 'redraft', week: 8,
  band: 7, teams: 2, stated: 1.5, happened: 1, squaredError: .625, guessSquaredError: .5, absoluteError: 12,
}

describe('season accuracy', () => {
  it('weights observations, counts one matchup and measures two point errors per decision', () => {
    const [g] = summarizeCohorts([game, { ...game, teams: 1, week: 9, stated: .75, squaredError: .0625,
      guessSquaredError: .25, absoluteError: 3 }])
    expect(g).toMatchObject({ n: 3, brier: .2292, baseline: .25, mae: 2.5 })
    expect(g?.byChance).toEqual([{ from: 70, teams: 3, stated: 75, happened: 66.7 }])
    expect(g?.byWeek.map(w => w.teams)).toEqual([2,1])
  })

  it('separates metrics, formats and versions and withholds missing outcomes', () => {
    const result = summarizeCohorts([game, { ...game, model: 'history_normal_v2' },
      { ...game, format: 'dynasty' }, { ...game, metric: 'playoff' }])
    expect(result).toHaveLength(4)
    expect(result.find(c => c.metric === 'playoff')?.mae).toBeNull()
    expect(result.some(c => c.metric === 'title')).toBe(false)
    expect(summarizeCohorts([])).toEqual([])
  })

  it.each([{ teams: 0 }, { band: 10 }, { stated: 2.1 }, { absoluteError: NaN }, { happened: -1 }])(
    'rejects invalid grade cells %o', over => expect(() => summarizeCohorts([{ ...game, ...over }])).toThrow(),
  )
})

const receipt = {
  grade: { graded: true, letter: 'A+', leagueType: { type: 'redraft' } },
  canonical: { proposerRosterId: 'A', moves: [
    { playerId: 'get', fromRosterId: 'B', toRosterId: 'A' },
    { playerId: 'give', fromRosterId: 'A', toRosterId: 'B' },
  ] },
}
const row = { policy: 'v1', receipt, week: 12, completed: true, linked: true }
const ids = new Map([['get','1'],['give','2']])
const points = new Map([['1',new Map([[12,10],[11,0]])],['2',new Map([[12,0],[11,40]])]])
const deal = eligibleDeal(row, [12])!

describe('trade direction', () => {
  it('requires a finished week, a completed proposal and two measurable player bundles', () => {
    expect(deal).toMatchObject({ get: ['get'], give: ['give'], letter: 'A' })
    expect(eligibleDeal(row,[11])).toBeNull()
    expect(eligibleDeal({ ...row, completed: false },[12])).toBeNull()
    expect(eligibleDeal({ ...row, receipt: { ...receipt, assets: [{ kind: 'pick' }] } },[12])).toBeNull()
    expect(eligibleDeal({ ...row, receipt: { ...receipt, grade: { ...receipt.grade, leagueType: { type: 'dynasty' } } } },[12])).toBeNull()
  })

  it('uses the stated future week, including real zeroes, and splits what-ifs and policies', () => {
    const result = tradeScorecard([deal, { ...deal, letter: 'F' }, { ...deal, policy: 'v2' },
      { ...deal, completed: false }, { ...deal, letter: 'C' }], ids, points)
    expect(result).toHaveLength(5)
    expect(result[0]).toMatchObject({ held: 1, missed: 0, heldPct: null })
    expect(result[1]).toMatchObject({ missed: 1 })
    expect(result[4]).toMatchObject({ neutral: 1, decided: 0 })
  })

  it('keeps unplaced players, missing weeks and overlapping identities out of decided samples', () => {
    const [g] = tradeScorecard([{ ...deal, week: 13 }, { ...deal, get: ['unknown'] },
      { ...deal, give: ['get'] }], ids, points)
    expect(g).toMatchObject({ missing: 3, decided: 0, heldPct: null })
  })

  it('only reports a rate for at least 20 decided real trades and treats a tie as neutral', () => {
    const enough = Array.from({length: 20}, () => deal)
    expect(tradeScorecard(enough, ids, points)[0]?.heldPct).toBe(100)
    expect(tradeScorecard(enough.map(d => ({ ...d, completed: false })), ids, points)[0]?.heldPct).toBeNull()
    expect(tradeScorecard([deal], ids, new Map([['1',points.get('1')!], ['2',points.get('1')!]]))[0]?.neutral).toBe(1)
  })
})
