// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  comparableHealthHistory,
  HEALTH_HISTORY_KEY,
  HEALTH_HISTORY_MAX,
  healthBarFacts,
  healthChange,
  healthSparkline,
  readHealthHistory,
  readNudges,
  recentlyNudged,
  withHealthPoint,
  type HealthSnapshotFacts,
} from '@/lib/league-health/healthMeter'

/** The meter's "why", weekly history and nudge bookkeeping (lib/league-health/healthMeter.ts). */

const NOW = new Date('2026-12-02T12:00:00Z')
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString()

const snap = (over: Partial<HealthSnapshotFacts> = {}): HealthSnapshotFacts => ({
  teamCount: 12,
  metrics: { activeManagers: 10, inactiveTeams: 2, lineupSubmissionRate: 0.83, tradeActivity: 1, waiverActivity: 14, chatMessagesLast7Days: 0 },
  participation: { activeManagers: 11, totalManagers: 12 },
  scoreInputs: { waiverType: 'FAAB', tradeReviewProcess: 'none', abandonedTeams: 1, disputeCount: 0, unresolvedDisputes: 0, departureSignals: 1 },
  ...over,
})

describe('why: each bar names the facts it was scored from', () => {
  it('activity, participation, fairness and sustainability, each fact with the way it moved the bar', () => {
    const why = healthBarFacts(snap())
    expect(why.activity).toEqual([
      { text: '10 of 12 managers active.', tone: 'info' },
      { text: 'Lineups set by 83% of teams.', tone: 'bad' },
      { text: '1 trade and 14 waiver claims in the last 7 days.', tone: 'good' },
      { text: '0 chat messages in the last 7 days.', tone: 'info' },
    ])
    expect(why.participation).toEqual([{ text: '11 of 12 managers are still taking part.', tone: 'bad' }])
    expect(why.fairness).toEqual([
      { text: 'Waivers run on FAAB bids.', tone: 'good' },
      { text: 'Trades go through without a review.', tone: 'info' },
      { text: '1 team looks abandoned.', tone: 'bad' },
      { text: 'No disputes filed.', tone: 'good' },
    ])
    expect(why.sustainability).toEqual([
      { text: '2 teams have been quiet for over 14 days.', tone: 'bad' },
      { text: 'Only 83% of lineups are set.', tone: 'bad' },
      { text: 'No open disputes.', tone: 'good' },
      { text: '1 manager has talked about leaving.', tone: 'bad' },
    ])
  })

  it('best ball: no lineup facts (the optimizer sets them)', () => {
    const why = healthBarFacts(snap(), { lineupsSetThemselves: true })
    expect(why.activity!.some((f) => /Lineups/.test(f.text))).toBe(false)
    expect(why.sustainability!.some((f) => /lineups/.test(f.text))).toBe(false)
  })

  it('no participation or score inputs read: those bars have no facts rather than invented ones', () => {
    const why = healthBarFacts(snap({ participation: null, scoreInputs: undefined }))
    expect(why.participation).toBeUndefined()
    expect(why.fairness).toBeUndefined()
    expect(why.sustainability).toBeUndefined()
    expect(why.activity).toHaveLength(4)
  })

  it('managers nobody could read are not called idle, or active', () => {
    const inputs = { waiverType: 'FAAB', tradeReviewProcess: 'none', abandonedTeams: 0, disputeCount: 0, unresolvedDisputes: 0, departureSignals: 0 }
    const metrics = { ...snap().metrics, activeManagers: 0, inactiveTeams: 0 }
    const unread = healthBarFacts(snap({ metrics, scoreInputs: { ...inputs, managersMeasured: 0 } }))
    expect(unread.activity![0]).toEqual({ text: 'Who is active could not be read yet, so it is not part of this score.', tone: 'info' })
    expect(unread.sustainability!.some((f) => /active in the last 14 days/.test(f.text))).toBe(false)
    // Read, and nobody moved: that is a finding.
    const idle = healthBarFacts(snap({ metrics: { ...metrics, inactiveTeams: 12 }, scoreInputs: { ...inputs, managersMeasured: 12 } }))
    expect(idle.activity![0]).toEqual({ text: '0 of 12 managers active.', tone: 'bad' })
    expect(idle.sustainability![0]).toEqual({ text: '12 teams have been quiet for over 14 days.', tone: 'bad' })
  })
})

describe('weekly history', () => {
  it('a point at most every 6 days, oldest first, capped', () => {
    expect(withHealthPoint({}, 71.4, NOW)).toEqual({ [HEALTH_HISTORY_KEY]: [{ at: NOW.toISOString(), score: 71 }] })
    expect(withHealthPoint({ [HEALTH_HISTORY_KEY]: [{ at: daysAgo(3), score: 60 }] }, 70, NOW)).toBeNull()
    const next = withHealthPoint({ other: 1, [HEALTH_HISTORY_KEY]: [{ at: daysAgo(7), score: 60 }] }, 70, NOW)!
    expect(next.other).toBe(1)
    expect(readHealthHistory(next).map((p) => p.score)).toEqual([60, 70])
    const full = { [HEALTH_HISTORY_KEY]: Array.from({ length: HEALTH_HISTORY_MAX }, (_, i) => ({ at: daysAgo(400 - i * 7), score: i })) }
    expect(readHealthHistory(withHealthPoint(full, 99, NOW))).toHaveLength(HEALTH_HISTORY_MAX)
  })

  it('an imported league starts over from the first score that counted its managers', () => {
    const before = { [HEALTH_HISTORY_KEY]: [{ at: daysAgo(9), score: 70 }, { at: daysAgo(1), score: 74 }] }
    expect(comparableHealthHistory(before, true)).toEqual([])
    expect(comparableHealthHistory(before, false)).toHaveLength(2)
    // Yesterday's 74 left the managers out, so today's 42 is saved at once and stands alone.
    const next = withHealthPoint(before, 42, NOW, true)!
    expect(next[HEALTH_HISTORY_KEY]).toEqual([{ at: NOW.toISOString(), score: 42, rules: 2 }])
    expect(withHealthPoint(next, 45, new Date(NOW.getTime() + 86_400_000), true)).toBeNull()
    expect(withHealthPoint(before, 42, NOW)).toBeNull()
  })

  it('malformed entries are dropped, and the list is sorted', () => {
    expect(readHealthHistory({ [HEALTH_HISTORY_KEY]: [{ at: daysAgo(1), score: 5 }, { at: 'nope', score: 1 }, { at: daysAgo(9), score: 3 }, 'x'] }).map((p) => p.score)).toEqual([3, 5])
  })

  it('"since last week" compares with the newest point at least 5 days old', () => {
    const history = [
      { at: daysAgo(14), score: 50 },
      { at: daysAgo(7), score: 58 },
      { at: daysAgo(2), score: 61 },
    ]
    expect(healthChange(history, 64, NOW)).toEqual({ change: 6, days: 7 })
    expect(healthChange([{ at: daysAgo(2), score: 61 }], 64, NOW)).toBeNull()
  })
})

describe('nudges', () => {
  it('once a day per manager', () => {
    const nudges = readNudges({ health_nudges: { a: daysAgo(0.5), b: daysAgo(2), c: 'bad' } })
    expect(nudges).toEqual({ a: daysAgo(0.5), b: daysAgo(2) })
    expect(recentlyNudged(nudges, 'a', NOW)).toBe(true)
    expect(recentlyNudged(nudges, 'b', NOW)).toBe(false)
    expect(recentlyNudged(nudges, 'z', NOW)).toBe(false)
  })
})

describe('trend line', () => {
  it('scales to its own range, so 54 → 72 climbs the full height', () => {
    const line = healthSparkline([54, 60, 72], 240, 44)!
    const ys = line.points.split(' ').map((p) => Number(p.split(',')[1]))
    expect(ys[0]).toBeCloseTo(39, 0)
    expect(ys[2]).toBeCloseTo(5, 0)
    expect([line.first, line.latest]).toEqual([54, 72])
  })
  it('a flat stretch is drawn mid-height, never divided by zero', () => {
    const ys = healthSparkline([70, 70], 240, 44)!.points.split(' ').map((p) => Number(p.split(',')[1]))
    expect(ys).toEqual([22, 22])
    expect(healthSparkline([70], 240, 44)).toBeNull()
  })
})
