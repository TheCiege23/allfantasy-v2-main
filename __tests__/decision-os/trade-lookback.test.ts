import { describe, expect, it } from 'vitest'
import { offseasonReviewFor, offseasonReviewSchema } from '@/lib/decision-os/trade/offseasonReview'
import { backtestTradeReviews, tradeReviewBacktestRow } from '@/lib/decision-os/trade/tradeReviewBacktest'
import { tradeWatchChanges, tradeWatchSample } from '@/lib/decision-os/trade/tradeWatch'
import { gradeTrade } from '@/lib/decision-os/trade/tradeGrade'
import { tradeAdviceSchema } from '@/lib/decision-os/trade/tradeAdvice'

const now = new Date('2026-12-07T12:00:00Z')
const grade = gradeTrade({ giveValue: 400, getValue: 600, giveMarket: 400, getMarket: 600, unpriced: 0,
  giveCount: 1, getCount: 1, basis: 'League scoring', scoringApplied: true, needApplied: false, needGap: null, lines: [], moves: [] })

describe('Offseason trade reviews', () => {
  it('keeps a dated original beside the fresh comparison and drafted player', () => {
    if (!grade.graded) throw new Error('Fixture needs a grade')
    const original = { ...grade, letter: 'D' as const, percentDiff: -12, frozenAt: '2024-08-31T12:00:00Z',
      frozenBasis: 'trade_date' as const, pricedAsOf: '2024-08-31T11:00:00Z' }
    const review = offseasonReviewFor({ season: 2026, grade, original, now,
      picks: [{ side: 'get', label: '2025 1st', player: 'Drafted Prospect', value: 600, status: 'drafted' }] })
    expect(offseasonReviewSchema.parse(review)).toMatchObject({
      original: { letter: 'D', percentDiff: -12 }, value: { letter: 'A', get: 600 },
      picks: [{ player: 'Drafted Prospect', value: 600 }],
    })
  })

  it('keeps pending value provisional and withholds a letter for a rerouted pick', () => {
    const pick = { side: 'give' as const, label: '2027 1st', player: null }
    expect(offseasonReviewFor({ season: 2026, grade, now, picks: [{ ...pick, status: 'future' }] }).value).not.toBeNull()
    const rerouted = offseasonReviewFor({ season: 2026, grade, now, picks: [{ ...pick, status: 'rerouted' }] })
    expect(rerouted.value).toBeNull()
    expect(rerouted.reason).toMatch(/credited/)
  })
})

describe('Trade review backtest', () => {
  it('requires a pre-trade forecast and an exact rules and time-window match', () => {
    const row = tradeReviewBacktestRow.parse({
      sport: 'MLB', format: 'roto', metric: 'category', unit: 'steals', tradeAt: '2026-08-01T12:00:00Z',
      prediction: { at: '2026-08-01T10:00:00Z', window: 'week-18', rules: 'MLB-5x5', value: 6 },
      actual: { at: '2026-08-15T00:00:00Z', window: 'week-18', rules: 'MLB-5x5', value: 5 },
    })
    const results = backtestTradeReviews([
      row, { ...row, actual: null }, { ...row, prediction: { ...row.prediction, at: '2026-08-01' } },
      { ...row, actual: { ...row.actual!, rules: 'MLB-6x6' } },
      { ...row, actual: { ...row.actual!, window: 'week-19' } },
    ])
    expect(results).toEqual([expect.objectContaining({ measured: 1, withheld: 4, meanAbsoluteError: 1, directionMatchRate: 1 })])
  })

  it('scores playoff probabilities against a settled binary outcome', () => {
    const row = tradeReviewBacktestRow.parse({
      sport: 'NHL', format: 'h2h', metric: 'playoffs', unit: 'probability', tradeAt: '2026-03-01T00:00:00Z',
      prediction: { at: '2026-02-28T21:00:00Z', window: '2025', rules: 'six teams', value: 0.8 },
      actual: { at: '2026-04-01T00:00:00Z', window: '2025', rules: 'six teams', value: 1 },
    })
    expect(backtestTradeReviews([row])[0]).toMatchObject({ measured: 1, meanSquaredError: 0.04 })
  })
})

describe('Trade watch', () => {
  it('reports material changes and quiets small market moves', () => {
    const advice = tradeAdviceSchema.parse({ action: 'accept', headline: 'Consider accepting', reasons: [], leagueValuePct: 4,
      you: null, partner: null })
    const sample = tradeWatchSample(advice, grade)
    expect(tradeWatchChanges(sample, { ...sample, value: 7 })).toEqual([])
    expect(tradeWatchChanges({ ...sample, injuries: [] }, {
      ...sample, injuries: [{ key: 'prospect', name: 'Young Player', status: 'Questionable' }],
    })).toEqual(['Young Player is now listed as Questionable.'])
    expect(tradeWatchChanges(sample, { ...sample, action: 'counter', value: -12, playoff: 35 })).toEqual([
      'Recommendation changed from accept to counter.', 'League value gap changed from 4% to -12%.',
      'Projected playoff chance after the trade is now available.',
    ])
  })
})
