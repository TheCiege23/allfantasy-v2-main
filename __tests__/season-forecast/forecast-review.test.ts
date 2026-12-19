import { describe, expect, it, vi } from 'vitest'
import { gradingSource, keeperCoverage, scheduledChecks, verifyRefresh } from '@/lib/season-forecast/forecastVerification'
import { scoringPeriods } from '@/lib/season-forecast/scoringPeriods'
import { keeperReview, summarizeCohorts, type ForecastAccuracyRecord } from '@/lib/season-forecast/forecastAccuracy'
import { accuracyReport } from '@/lib/season-forecast/accuracyReport'
import type { GradeCell } from '@/lib/season-forecast/accuracyInputs'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/chimmy-outcomes/ledgerGrading', () => ({}))

const first = { number: 1, startDate: '2026-10-26T19:00:00.0-0400', endDate: '2026-11-02T18:59:59.0-0500' }
const second = { number: 2, startDate: '2026-11-02T19:00:00.0-0500', endDate: '2026-11-09T18:59:59.0-0500' }
describe('provider periods', () => {
  it('sorts periods and follows offset changes across daylight saving time', () => {
    expect(scoringPeriods([second, first])[0]).toEqual({
      week: 1, start: '2026-10-26T23:00:00.000Z', end: '2026-11-02T23:59:59.000Z',
    })
  })
  it.each([{ number: 1 }, { startDate: first.endDate }, { endDate: '2026-11-11' },
    { startDate: '2026-11-02T19:00:00' }, { endDate: '2026-11-31T00:00:00Z' },
    { endDate: first.startDate }, { endDate: '2027-01-12T00:00:00Z' }])('rejects ambiguous windows %o', change => {
    expect(scoringPeriods([first, { ...second, ...change }])).toEqual([])
  })
  it('handles missing calendars without inventing NFL periods', () => {
    expect(scoringPeriods(null)).toEqual([])
    expect(scoringPeriods([null])).toEqual([])
  })
})

const cell: GradeCell = {
  sport: 'NFL', metric: 'matchup', model: 'history_normal_v2', format: 'keeper', week: 16, prospective: true,
  band: 6, teams: 100, stated: 60, happened: 60, squaredError: 24, guessSquaredError: 25, absoluteError: 2000,
}
describe('future keeper comparison', () => {
  it('requires finished target weeks and a prospectively saved pair in the fixed season', () => {
    expect(keeperReview(2027,[cell],[16])).toBeNull()
    expect(keeperReview(2026,[cell],[14,15])).toMatchObject({ settled: [], result: null })
    const cells = [cell, { ...cell, week: 15 }, { ...cell, week: 18 }, { ...cell, prospective: false },
      { ...cell, sport: 'NBA' }, { ...cell, format: 'redraft' }, { ...cell, model: 'history_normal_v3' }]
    expect(keeperReview(2026,cells,[15,16])).toMatchObject({ settled: [16], result: { n: 100, brier: .24, baseline: .25, mae: 10 } })
  })
  it('keeps sport-specific samples separate even with the same model and format', () => {
    expect(summarizeCohorts([cell,{ ...cell, sport: 'NHL' }]).map(c=>c.n)).toEqual([100,100])
  })
})

describe('scheduled grading evidence', () => {
  const previous = '2026-12-18T04:17:17.123Z'
  const due = '2026-12-24T04:17:17.123Z'
  const stored = {
    version: 2, season: 2026, gradedAt: previous, finished: [14], coverage: [],
    cohorts: summarizeCohorts([cell]), trades: { completed: 0, byLetter: [], receipts: 0 },
  } as unknown as ForecastAccuracyRecord
  const refreshed = {
    ...stored, gradedAt: due, finished: [14,15],
    refresh: { previous, source: 'scheduled' as const, eligibleAfter: '2026-12-30T04:17:17.123Z' },
  }
  it('distinguishes authenticated scheduler dispatches from manual imports', () => {
    expect(gradingSource('allfantasy-cron-dispatch/1','')).toBe('scheduled')
    expect(gradingSource('allfantasy-cron-dispatch/1','?season=2026')).toBe('manual')
    expect(gradingSource(null,'')).toBe('manual')
  })
  it('distinguishes waiting, due, unrelated and verified saves', () => {
    expect(verifyRefresh(stored, previous, new Date(previous)).status).toBe('waiting')
    expect(verifyRefresh(stored, previous, new Date(due)).status).toBe('due')
    expect(verifyRefresh(refreshed, previous, new Date(due)).status).toBe('unverified')
    const checks = scheduledChecks(stored,refreshed)
    expect(checks[0]).toMatchObject({ before: { nfl: 100 }, addedWeeks: [15] })
    const saved = { ...refreshed, scheduledChecks: checks }
    expect(verifyRefresh(saved, previous, new Date(due)).status).toBe('verified')
    const manual = { ...saved, gradedAt: '2026-12-31T00:00:00Z', refresh: { ...refreshed.refresh, source: 'manual' as const } }
    expect(scheduledChecks(saved,manual)).toEqual(checks)
    expect(verifyRefresh(manual, previous, new Date(manual.gradedAt)).status).toBe('verified')
    expect(verifyRefresh(manual, due, new Date(manual.gradedAt)).status).toBe('unverified')
    expect(() => verifyRefresh(saved,previous,new Date(previous))).toThrow()
  })
  it('rejects early or mismatched transitions', () => {
    expect(() => scheduledChecks(stored,{ ...refreshed, gradedAt: previous })).toThrow()
    expect(() => scheduledChecks(stored,{ ...refreshed, season: 2027 })).toThrow()
    expect(() => verifyRefresh(stored,'bad',new Date())).toThrow()
  })
  it('does not count finished weeks without keeper forecasts as a full comparison', () => {
    const partial = keeperReview(2026,[cell],[16,17])!
    expect(keeperCoverage(partial).periods.map(p => p.status)).toEqual(['Graded','No sample','Waiting'])
    expect(keeperCoverage(keeperReview(2026,[cell],[16,17,18])!).complete).toBe(false)
    const full = keeperReview(2026,[16,17,18].map(week => ({ ...cell,week })),[16,17,18])!
    expect(keeperCoverage(full).complete).toBe(true)
  })
  it('keeps live comparisons private and labels the replay', () => {
    const html = accuracyReport(refreshed,'',false,{baseline:stored})
    expect(html).toContain('Read-only replay')
    expect(html).toContain('Additional finished NFL weeks include 15')
    expect(html).toContain('No verified scheduled refresh')
    const draft = accuracyReport(refreshed,'',true,{baseline:stored})
    expect(draft).not.toMatch(/Replay vs|Scheduled grading|scheduled refresh|Read-only replay/)
  })
})

describe('publication preview', () => {
  const record = {
    season: 2026, gradedAt: '2026-12-19T01:00:00Z', trades: { byLetter: [] }, coverage: [],
    cohorts: summarizeCohorts([cell, { ...cell, sport: 'NBA' }, { ...cell, metric: 'playoff' as const },
      { ...cell, model: 'history_normal_v1' }, { ...cell, teams: 99, format: 'dynasty' }]),
  } as unknown as ForecastAccuracyRecord
  it('allows only established NFL v2 matchups and strips operations and other groups', () => {
    const html = accuracyReport(record,'',true)
    expect(html).toContain('Draft preview')
    expect(html).toContain('NFL · Wins · keeper · v2')
    expect(html.match(/<option /g)).toHaveLength(1)
    expect(html).not.toMatch(/NBA|dynasty|Trade grades|processing|Refresh history|Playoffs|Data coverage/)
    expect(() => accuracyReport({ ...record, cohorts: [] },'',true)).toThrow('No eligible')
  })
})
