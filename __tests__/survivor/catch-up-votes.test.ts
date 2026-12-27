// @vitest-environment node
/**
 * Survivor leagues that are behind the games vote sooner (councilVoteDeadline). The island plays one
 * council per game week, so a league three weeks behind stayed three weeks behind for the whole season:
 * every vote it took, the games moved on a week too.
 *
 * Dates are the real 2026 calendars: NFL weeks run Tuesday 6 AM to Tuesday 6 AM Eastern (week 7 is
 * October 20–27), an NCAAF slate ends on Saturday night, an NBA week runs Tuesday to Monday night.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sent = vi.hoisted(() => ({ line: vi.fn(), notify: vi.fn() }))
vi.mock('@/lib/survivor/leagueChatPoster', () => ({ postSystemLine: sent.line }))
vi.mock('@/lib/survivor/notificationEngine', () => ({ enqueueNotification: sent.notify }))

import { councilVoteDeadline } from '@/lib/survivor/survivorCeremonySchedule'
import { announceMovedUpCouncil, movedUpCouncilCopy } from '@/lib/survivor/survivorMovedUpCouncil'

const NFL = { sport: 'NFL', season: 2026 } as const
const NCAAF = { sport: 'NCAAF', season: 2026 } as const
const NBA = { sport: 'NBA', season: 2026 } as const
const tuesday = { tribalCouncilDay: 'Tuesday', tribalCouncilTime: '20:00' }
const due = (now: string, settings: unknown, plan: typeof NFL | typeof NCAAF | typeof NBA, week: number) => {
  const r = councilVoteDeadline(new Date(now), settings, plan, week)
  return { at: r.deadline.toISOString(), movedUp: r.movedUp }
}

describe('when a Tribal Council vote is due', () => {
  it('keeps the league’s own day while the season is on schedule', () => {
    // Tuesday noon, week 7 just ended: tonight at 8.
    expect(due('2026-10-27T16:00:00Z', tuesday, NFL, 7)).toEqual({ at: '2026-10-28T00:00:00.000Z', movedUp: false })
  })

  it('moves to the next day when final scores land after the ceremony hour, not to next week', () => {
    // Tuesday 7:30 PM: under an hour to vote tonight, and next Tuesday is after week 8's games.
    expect(due('2026-10-27T23:30:00Z', tuesday, NFL, 7)).toEqual({ at: '2026-10-29T00:00:00.000Z', movedUp: true })
  })

  it('holds the second vote of a double week the next day instead of losing a week to it', () => {
    // The first council was read at 8 PM; the second opens forty minutes later.
    expect(due('2026-10-28T00:40:00Z', tuesday, NFL, 7)).toEqual({ at: '2026-10-29T00:00:00.000Z', movedUp: true })
  })

  it('leaves at least 12 hours to vote', () => {
    // Wednesday 10 AM is only ten hours from 8 PM, so the vote is Thursday.
    expect(due('2026-10-28T14:00:00Z', tuesday, NFL, 5)).toEqual({ at: '2026-10-30T00:00:00.000Z', movedUp: true })
  })

  it.each([
    [24, '2026-10-30T00:00:00.000Z'],
    [72, '2026-11-01T00:00:00.000Z'],
  ])('with ballots due %i hours before the ceremony, still leaves 12 hours before ballots are due', (hours, at) => {
    const opened = '2026-10-28T00:40:00Z'
    expect(due(opened, { ...tuesday, votesDueHoursBeforeCeremony: hours }, NFL, 7)).toEqual({ at, movedUp: true })
    expect(new Date(at).getTime() - hours * 3_600_000 - new Date(opened).getTime()).toBeGreaterThanOrEqual(12 * 3_600_000)
  })

  it('catches a league three weeks behind up in one vote a day, then goes back to its usual day', () => {
    // Wednesday of week 8 with week 5's vote only now opening. An hour passes between a read and the next vote.
    let now = new Date('2026-10-28T14:00:00Z')
    const votes: string[] = []
    for (const week of [5, 6, 7]) {
      const r = councilVoteDeadline(now, tuesday, NFL, week)
      expect(r.movedUp).toBe(true)
      votes.push(r.deadline.toISOString())
      now = new Date(r.deadline.getTime() + 3_600_000)
    }
    expect(votes).toEqual(['2026-10-30T00:00:00.000Z', '2026-10-31T00:00:00.000Z', '2026-11-01T00:00:00.000Z'])
    // Week 8's scores are final on Tuesday, and its vote is that night: the usual day again.
    expect(due('2026-11-03T17:00:00Z', tuesday, NFL, 8)).toEqual({ at: '2026-11-04T01:00:00.000Z', movedUp: false })
  })

  it('respects a commissioner’s own day: a Monday vote is before the next week’s games are over', () => {
    expect(due('2026-10-27T16:00:00Z', { ...tuesday, tribalCouncilDay: 'Monday' }, NFL, 7)).toEqual({ at: '2026-11-03T01:00:00.000Z', movedUp: false })
  })

  it('NBA default: the Monday vote on the last night of the next week is on time, and a league behind gains a week a day', () => {
    // Week 9 is December 15–21. Its vote, opened on Tuesday the 22nd, is due Monday the 28th at 7 PM.
    const monday = { tribalCouncilDay: 'Monday', tribalCouncilTime: '19:00' }
    expect(due('2026-12-22T17:00:00Z', monday, NBA, 9)).toEqual({ at: '2026-12-29T00:00:00.000Z', movedUp: false })
    // The same Saturday, a league still on week 7 votes the next evening instead of on Monday, then Monday.
    expect(due('2026-12-26T17:00:00Z', monday, NBA, 7)).toEqual({ at: '2026-12-28T00:00:00.000Z', movedUp: true })
    expect(due('2026-12-28T01:00:00Z', monday, NBA, 8)).toEqual({ at: '2026-12-29T00:00:00.000Z', movedUp: false })
  })

  it('reads a college week as over on Saturday night, so a missed Sunday vote is not held a week', () => {
    const sunday = { tribalCouncilDay: 'Sunday', tribalCouncilTime: '19:00' }
    expect(due('2026-10-18T16:00:00Z', sunday, NCAAF, 7)).toEqual({ at: '2026-10-18T23:00:00.000Z', movedUp: false })
    expect(due('2026-10-19T14:00:00Z', sunday, NCAAF, 7)).toEqual({ at: '2026-10-20T23:00:00.000Z', movedUp: true })
  })

  it('does not hurry the last week of the calendar', () => {
    expect(due('2027-01-12T17:00:00Z', tuesday, NFL, 18)).toEqual({ at: '2027-01-13T01:00:00.000Z', movedUp: false })
  })
})

describe('telling managers about a moved-up vote', () => {
  const council = { councilId: 'c8', week: 8, deadline: new Date('2026-12-31T00:00:00Z'), usual: new Date('2027-01-05T00:00:00Z'), settings: {} }
  beforeEach(() => {
    vi.clearAllMocks()
    sent.line.mockResolvedValue(true)
    sent.notify.mockResolvedValue('n1')
  })

  it('says the day, the time and the usual day, in the league’s language', () => {
    const input = { week: 8, due: council.deadline, usualDue: council.usual }
    expect(movedUpCouncilCopy(null, input).chat).toBe('Week 8 Tribal Council is open. Votes are due Wednesday, December 30 at 7:00 PM ET, not the usual Monday, so the season keeps up with the games.')
    expect(movedUpCouncilCopy(null, input)).toMatchObject({ title: 'Your vote is due sooner', body: 'Week 8 Tribal Council: vote by Wednesday, December 30 at 7:00 PM ET, not the usual Monday.' })
    const es = movedUpCouncilCopy('es', input)
    expect(es.chat).toContain('miércoles, 30 de diciembre')
    expect(es.chat).toContain('no el lunes de siempre')
    expect(JSON.stringify([movedUpCouncilCopy(null, input), es])).not.toMatch(/\bAI\b/)
  })

  it('posts one chat line per council and alerts the managers at it', async () => {
    await announceMovedUpCouncil('L1', council)
    expect(sent.line).toHaveBeenCalledWith('L1', expect.stringContaining('December 30'), 'survivor-council-moved-up:c8', expect.objectContaining({ week: 8 }))
    expect(sent.notify).toHaveBeenCalledWith('L1', 'council_moved_up', expect.objectContaining({ deepLinkPath: '/survivor/L1/tribal', isSpoilerSafe: true }))
  })

  it('names the ballot time, not the ceremony, when ballots are due earlier', async () => {
    await announceMovedUpCouncil('L1', { ...council, settings: { votesDueHoursBeforeCeremony: 3 } })
    expect(sent.line.mock.calls[0]![1]).toContain('4:00 PM ET')
  })

  it('never stops the season when a message fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    sent.line.mockRejectedValue(new Error('chat is down'))
    await expect(announceMovedUpCouncil('L1', council)).resolves.toBeUndefined()
  })
})
