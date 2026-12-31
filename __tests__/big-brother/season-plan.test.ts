// @vitest-environment node
/**
 * The Big Brother calendar: which fantasy week decides each round, when each step is due, and who finishes where.
 * The whole game on a real database is season-db.test.ts; these are the rules it runs on.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { BIG_BROTHER_SEASON_PLAN_KEY, buildBigBrotherSeasonPlan, fantasyWeekForRound, isDoubleEvictionRound, layOutRounds, planNextRound, readBigBrotherSeasonPlan } from '@/lib/big-brother/seasonPlan'
import { automaticBigBrotherDeadline, BB_DEADLINES, resolveBigBrotherDeadlines } from '@/lib/big-brother/schedule'
import { rankBigBrotherFinish } from '@/lib/big-brother/finishBigBrotherSeason'
import { redactBigBrotherAuditForViewer } from '@/lib/big-brother/auditVisibility'
import { bigBrotherDeadlineLabel, describeBigBrotherAuditEvent } from '@/components/big-brother/bigBrotherCopy'

const plan = (over: Partial<Parameters<typeof buildBigBrotherSeasonPlan>[0]> = {}) =>
  buildBigBrotherSeasonPlan({ season: 2027, teams: 12, finaleFormat: 'final_2', startWeek: 1, totalWeeks: 17, startedAt: new Date('2027-09-01T00:00:00Z'), ...over })

describe('the season plan', () => {
  it.each([12, 14, 16, 18])('%i teams over a full NFL season: one eviction for every team but the finalists, all before the jury votes', (teams) => {
    const p = plan({ teams })
    expect(p.rounds).toHaveLength(teams - 2)
    expect(p.rounds[0]).toBe(1)
    expect(p.rounds.at(-1)).toBe(15)
    expect(p.finaleWeek).toBe(16)
    expect([...p.rounds].sort((a, b) => a - b)).toEqual(p.rounds)
  })

  it('a double eviction only when the season needs one, and never three rounds in a week', () => {
    const doubles = (teams: number) => new Set(plan({ teams }).rounds.filter((_, i) => isDoubleEvictionRound(plan({ teams }), i + 1))).size
    expect(doubles(12)).toBe(0) // 10 evictions, 15 weeks
    expect(doubles(16)).toBe(0) // 14 evictions, 15 weeks
    expect(doubles(18)).toBe(1) // 16 evictions, 15 weeks
    for (const totalWeeks of [8, 10, 13, 17, 22]) {
      const counts = new Map<number, number>()
      for (const w of plan({ teams: 18, totalWeeks }).rounds) counts.set(w, (counts.get(w) ?? 0) + 1)
      expect(Math.max(...counts.values()), `${totalWeeks} weeks`).toBeLessThanOrEqual(2)
    }
  })

  it('a late draft starts on the week being played', () => {
    expect(plan({ startWeek: 6 }).rounds[0]).toBe(6)
    // After the last possible week it still plays one round.
    expect(plan({ startWeek: 40 }).rounds.every((w) => w === 15)).toBe(true)
  })

  it('keeps the plan while it fits, and lays the rest out again when the house or the calendar changed', () => {
    const p = plan()
    expect(planNextRound({ plan: p, round: 2, remaining: 11, currentWeek: p.rounds[1]! })).toEqual({ rounds: p.rounds, cut: 0 })
    // One team more than planned (an eviction undone): one more round, none in the past.
    const more = planNextRound({ plan: p, round: 3, remaining: 11, currentWeek: 4 })
    expect(more.rounds).toHaveLength(2 + 9)
    expect(more.rounds.slice(2).every((w) => w >= 4)).toBe(true)
    // Paused until week 14: two weeks hold four rounds, the other five leave by season points.
    expect(planNextRound({ plan: p, round: 2, remaining: 11, currentWeek: 14 })).toMatchObject({ cut: 5 })
  })

  it('reads back exactly what was saved and refuses anything else', () => {
    const p = plan()
    expect(readBigBrotherSeasonPlan({ [BIG_BROTHER_SEASON_PLAN_KEY]: JSON.parse(JSON.stringify(p)) })).toEqual(p)
    expect(readBigBrotherSeasonPlan({ [BIG_BROTHER_SEASON_PLAN_KEY]: { ...p, rounds: ['1'] } })).toBeNull()
    expect(readBigBrotherSeasonPlan(null)).toBeNull()
    expect(fantasyWeekForRound(null, 4)).toBe(4)
  })

  it('has nothing to lay out for no evictions', () => {
    expect(layOutRounds({ evictions: 0, from: 1, to: 15, startNow: true })).toEqual([])
  })
})

describe('deadlines nobody set', () => {
  // Tuesday 2027-10-05, 4 AM Eastern: the week has just gone final.
  const opened = new Date('2027-10-05T08:00:00Z')
  it('is 9 PM Eastern, at least twelve hours away', () => {
    expect(automaticBigBrotherDeadline(opened).toISOString()).toBe('2027-10-06T01:00:00.000Z')
    // Opened at noon Eastern: nine hours is not enough, so it is tomorrow.
    expect(automaticBigBrotherDeadline(new Date('2027-10-05T16:00:00Z')).toISOString()).toBe('2027-10-07T01:00:00.000Z')
  })
  it('stays 9 PM Eastern after the clocks change', () => {
    expect(automaticBigBrotherDeadline(new Date('2027-11-09T09:00:00Z')).toISOString()).toBe('2027-11-10T02:00:00.000Z')
  })
  it('a double eviction week is shorter, and both rounds fit before the next games', () => {
    expect(automaticBigBrotherDeadline(opened, true).toISOString()).toBe('2027-10-05T16:00:00.000Z')
    let at = opened
    for (let round = 0; round < 2; round++) {
      const d = resolveBigBrotherDeadlines({}, { createdAt: at }, { opened: { NOMINATION_OPEN: at }, doubleEviction: true })
      at = d.eviction!
    }
    // Two rounds of nominate, Veto and vote, done before Sunday's kickoffs.
    expect(at.getTime()).toBeLessThan(new Date('2027-10-10T17:00:00Z').getTime())
  })
  it('one round of steps, each counted from when the one before it ended; the HOH waits on scores, not a clock', () => {
    const d = resolveBigBrotherDeadlines({}, { createdAt: opened }, { opened: { NOMINATION_OPEN: opened }, doubleEviction: false })
    expect(d.hoh).toBeNull()
    expect(d.nomination!.toISOString()).toBe('2027-10-06T01:00:00.000Z')
    expect(d.veto_decision!.getTime()).toBeGreaterThan(d.nomination!.getTime())
    expect(d.eviction!.getTime()).toBeGreaterThan(d.veto_decision!.getTime())
    expect(d.eviction!.getTime()).toBeLessThan(new Date('2027-10-10T17:00:00Z').getTime())
  })
  it("the commissioner's own time wins, but never leaves less than four hours", () => {
    const own = { nominationDeadlineDayOfWeek: 3, nominationDeadlineTimeUtc: '23:30' }
    const at = (from: string) => resolveBigBrotherDeadlines(own, { createdAt: from }, { opened: { NOMINATION_OPEN: new Date(from) }, doubleEviction: false }).nomination!.toISOString()
    expect(at('2027-10-05T08:00:00Z')).toBe('2027-10-06T23:30:00.000Z')
    expect(at('2027-10-06T21:00:00Z')).toBe('2027-10-13T23:30:00.000Z')
  })
})

describe('the final order', () => {
  it('winner, then the other finalist, then evicted teams from last out to first', () => {
    const rosters = [{ id: 'first-out', points: 999 }, { id: 'winner', points: 1 }, { id: 'runner-up', points: 500 }, { id: 'late-out', points: 2 }, { id: 'same-round', points: 3 }]
    expect(rankBigBrotherFinish({ rosters, winnerId: 'winner', finaleVotes: { winner: 4, 'runner-up': 3 }, evictedInRound: new Map([['first-out', 1], ['late-out', 3], ['same-round', 3]]) }))
      .toEqual(['winner', 'runner-up', 'same-round', 'late-out', 'first-out'])
  })
})

describe('what the house is told', () => {
  it('never who voted for whom, nor the jury count when totals are private', () => {
    const row = { eventType: 'finale_vote', metadata: { winnerRosterId: 'a', votesByFinalist: { a: 4, b: 3 }, ballots: [{ juror: 'x', finalist: 'a' }] } }
    const out = JSON.stringify(redactBigBrotherAuditForViewer([row] as never, { showExactTotals: false, isCommissioner: false }))
    expect(out).toContain('winnerRosterId')
    expect(out).not.toMatch(/votesByFinalist|ballots|juror/)
  })
  it('says every step of the clock in words', () => {
    const say = (eventType: string, metadata: Record<string, unknown>) => describeBigBrotherAuditEvent({ eventType, metadata }, { r1: 'Casey' })
    expect(say('eviction_undone', { week: 4, rosterId: 'r1' })).toEqual({ title: 'Eviction undone', detail: 'Round 4: Casey is back in the house, with every player.' })
    expect(say('week_scored', { week: 7 }).detail).toBe('Week 7 is final for every team still in the house.')
    for (const event of ['season_started', 'round_opened', 'rounds_replanned']) expect(say('phase_transition', { event, week: 2 }).detail, event).not.toMatch(/_/)
  })
  it('has a Spanish name for every deadline the schedule can show', () => {
    for (const { label } of BB_DEADLINES) expect(bigBrotherDeadlineLabel(label, true), label).not.toBe(label)
    expect(bigBrotherDeadlineLabel('Something new', true)).toBe('Something new')
  })
})
