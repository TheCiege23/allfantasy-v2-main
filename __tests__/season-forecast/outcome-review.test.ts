import { describe, expect, it, vi } from 'vitest'
import { compareKeeperOdds, keeperReview, summarizeCohorts, type ForecastAccuracyRecord } from '@/lib/season-forecast/forecastAccuracy'
import type { GradeCell } from '@/lib/season-forecast/accuracyInputs'
import { tradeCoverage } from '@/lib/season-forecast/tradeAccuracy'
import { accuracyReport } from '@/lib/season-forecast/accuracyReport'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/chimmy-outcomes/ledgerGrading', () => ({}))

const win: GradeCell = {
  sport: 'NFL', metric: 'matchup', format: 'keeper', model: 'history_normal_v2', week: 12, band: 8,
  teams: 1, stated: .8, happened: 1, squaredError: .04, halfSquaredError: .1225, guessSquaredError: .25, absoluteError: 12,
}
const misses = { ...win, week: 13, teams: 2, stated: 1.6, happened: 0, squaredError: 1.28, halfSquaredError: .845, guessSquaredError: .5 }
describe('paired keeper calibration', () => {
  it('uses individual squared errors and weights games, including losses', () => {
    expect(compareKeeperOdds([win,misses])).toEqual({
      n: 3, expected: 80, actual: 33.33, gap: 46.67, brier: .44, halfway: .3225,
    })
    expect(compareKeeperOdds([])).toBeNull()
  })
  it('withholds a partial comparison if any paired errors are unavailable', () => {
    expect(compareKeeperOdds([win,{ ...misses, halfSquaredError: undefined }])?.halfway).toBeNull()
  })
  it('excludes week 15, other models, non-keepers and pairs outside the capture window', () => {
    const held = { ...win, week: 16, prospective: true }
    const review = keeperReview(2026, [win,misses,held,{ ...win, week: 15 },{ ...held, week: 18 },
      { ...held, prospective: false },{ ...win, model: 'v3' },{ ...win, sport: 'NBA' },{ ...win, format: 'dynasty' }],
      [12,13,15,16])!
    expect(review.historical?.n).toBe(3)
    expect(review.reserved?.n).toBe(1)
    expect(review.weekly.map(w => w.week)).toEqual([12,13,16])
  })
})

const receipt = {
  grade: { graded: true, letter: 'A', leagueType: { type: 'redraft' } },
  canonical: { proposerRosterId: 'A', moves: [
    { playerId: 'get', fromRosterId: 'B', toRosterId: 'A' },
    { playerId: 'give', fromRosterId: 'A', toRosterId: 'B' },
  ] },
}
const deal = { policy: 'v1', receipt, week: 12, completed: true, linked: true }
describe('trade and title evidence', () => {
  it('counts each evaluation exactly once, keeping pending trades outside graded results', () => {
    const coverage = tradeCoverage([deal, { ...deal, linked: false, completed: false },
      { ...deal, completed: false, awaitingProcessing: true },{ ...deal, completed: false },
      { ...deal, week: null }, { ...deal, week: 13 }, { ...deal, receipt: null }],[12])
    expect(coverage).toEqual({ scenarios: 1, pending: 1, excluded: 1, noPeriod: 1, waiting: 1, unsupported: 1, eligible: 1 })
  })
  const record = {
    season: 2026, gradedAt: '2026-12-19T00:00:00Z', coverage: [], finished: [12],
    cohorts: summarizeCohorts(Array.from({ length: 100 }, () => win)),
    keeperReview: keeperReview(2026,[win],[12]),
    titles: { fields: 3, awaitingChampion: 1, unmatchedChampion: 1, awaitingPeriod: 1, graded: 0 },
    trades: { completed: 0, receipts: 0, byLetter: [], coverage: tradeCoverage([],[]) },
  } as unknown as ForecastAccuracyRecord

  it('explains missing evidence without declaring a champion or inventing a rate', () => {
    const html = accuracyReport(record,'')
    expect(html).toContain('Complete fields')
    expect(html).toContain('No title accuracy estimate yet')
    expect(html).toContain('No scores yet')
    expect(html).toContain('Unlinked scenarios')
    expect(html).not.toMatch(/% held|NaN|undefined/)
  })
  it('keeps experiments and outcome counts out of the publication draft', () => {
    expect(accuracyReport(record,'',true)).not.toMatch(/Halfway|Complete fields|Unlinked scenarios|#keeper/)
  })
  it('can read pre-comparison keeper records', () => {
    const legacy = JSON.parse(JSON.stringify(record))
    delete legacy.keeperReview.historical
    delete legacy.keeperReview.reserved
    delete legacy.keeperReview.weekly
    delete legacy.titles
    delete legacy.trades.coverage
    expect(accuracyReport(legacy,'')).not.toMatch(/Halfway|NaN|undefined/)
  })
})
