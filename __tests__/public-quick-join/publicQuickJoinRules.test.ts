import { describe, expect, it } from 'vitest'
import {
  computeFillDeadline,
  decidePublicLeagueTick,
  DRAFT_DELAY_AFTER_FILL_MS,
  FILL_DEADLINE_LEAD_MS,
  isJoinable,
  pickFullestOpenLeague,
  PUBLIC_LEAGUE_SIZE,
  publicLeagueName,
  readPublicQuickJoinMarker,
  type OpenPublicLeague,
} from '@/lib/public-quick-join/publicQuickJoinRules'

const NOW = new Date('2026-12-03T15:00:00.000Z')
const LATER = '2026-12-07T00:00:00.000Z'

function league(over: Partial<OpenPublicLeague>): OpenPublicLeague {
  return { leagueId: 'L', sport: 'NBA', filled: 0, size: PUBLIC_LEAGUE_SIZE, fillDeadline: LATER, draftScheduledAt: null, createdAt: '2026-12-01T00:00:00.000Z', ...over }
}

describe('readPublicQuickJoinMarker', () => {
  it('reads a system marker and rejects anything else', () => {
    const settings = { public_quick_join: { sport: 'nba', createdBy: 'system', size: 12, fillDeadline: LATER, createdAt: LATER } }
    expect(readPublicQuickJoinMarker(settings)).toMatchObject({ sport: 'NBA', size: 12, fillDeadline: LATER, draftScheduledAt: null })
    expect(readPublicQuickJoinMarker({ public_quick_join: { ...settings.public_quick_join, createdBy: 'user-1' } })).toBeNull()
    expect(readPublicQuickJoinMarker({ public_quick_join: { ...settings.public_quick_join, sport: 'CRICKET' } })).toBeNull()
    expect(readPublicQuickJoinMarker({ public_quick_join: { ...settings.public_quick_join, fillDeadline: 'nope' } })).toBeNull()
    expect(readPublicQuickJoinMarker(null)).toBeNull()
  })

  it('carries no money field of any kind', () => {
    const m = readPublicQuickJoinMarker({ public_quick_join: { sport: 'NFL', createdBy: 'system', fillDeadline: LATER, entryFee: 10, prize: 100 } })
    expect(Object.keys(m!).sort()).toEqual(['createdAt', 'createdBy', 'draftScheduledAt', 'fillDeadline', 'scheduledReason', 'size', 'sport'])
  })
})

describe('computeFillDeadline', () => {
  it('sits FILL_DEADLINE_LEAD_MS before the next scoring week', () => {
    const next = new Date('2026-12-08T05:00:00.000Z')
    expect(computeFillDeadline(next, NOW).getTime()).toBe(next.getTime() - FILL_DEADLINE_LEAD_MS)
  })
  it('moves to the following week when the coming one is too close', () => {
    const next = new Date(NOW.getTime() + 2 * 60 * 60 * 1000) // two hours away
    const d = computeFillDeadline(next, NOW)
    expect(d.getTime()).toBe(next.getTime() - FILL_DEADLINE_LEAD_MS + 7 * 24 * 60 * 60 * 1000)
    expect(d.getTime()).toBeGreaterThan(NOW.getTime())
  })
})

describe('pickFullestOpenLeague', () => {
  it('picks the fullest joinable league of the sport, oldest first on a tie', () => {
    const leagues = [
      league({ leagueId: 'a', filled: 3 }),
      league({ leagueId: 'b', filled: 9 }),
      league({ leagueId: 'c', filled: 9, createdAt: '2026-11-30T00:00:00.000Z' }),
      league({ leagueId: 'full', filled: 12 }),
      league({ leagueId: 'scheduled', filled: 11, draftScheduledAt: LATER }),
      league({ leagueId: 'expired', filled: 11, fillDeadline: '2026-12-01T00:00:00.000Z' }),
      league({ leagueId: 'nfl', sport: 'NFL', filled: 11 }),
    ]
    expect(pickFullestOpenLeague(leagues, 'nba', NOW)?.leagueId).toBe('c')
    expect(pickFullestOpenLeague(leagues, 'NHL', NOW)).toBeNull()
  })
  it('isJoinable refuses full, scheduled and expired leagues', () => {
    expect(isJoinable(league({ filled: 11 }), NOW)).toBe(true)
    expect(isJoinable(league({ filled: 12 }), NOW)).toBe(false)
    expect(isJoinable(league({ draftScheduledAt: LATER }), NOW)).toBe(false)
    expect(isJoinable(league({ fillDeadline: NOW.toISOString() }), NOW)).toBe(false)
  })
})

describe('decidePublicLeagueTick', () => {
  const past = '2026-12-02T00:00:00.000Z'
  it('schedules a full league DRAFT_DELAY_AFTER_FILL_MS out', () => {
    expect(decidePublicLeagueTick(league({ filled: 12 }), NOW)).toEqual({ action: 'schedule_full', at: new Date(NOW.getTime() + DRAFT_DELAY_AFTER_FILL_MS) })
  })
  it('waits before the deadline, and never re-schedules', () => {
    expect(decidePublicLeagueTick(league({ filled: 7 }), NOW)).toEqual({ action: 'none' })
    expect(decidePublicLeagueTick(league({ filled: 12, draftScheduledAt: LATER }), NOW)).toEqual({ action: 'none' })
  })
  it('at the deadline drafts with who joined, shrinking to them', () => {
    expect(decidePublicLeagueTick(league({ filled: 7, fillDeadline: past }), NOW)).toEqual({
      action: 'schedule_deadline', at: new Date(NOW.getTime() + DRAFT_DELAY_AFTER_FILL_MS), shrinkTo: 7,
    })
  })
  it('under four people at the deadline waits another week', () => {
    expect(decidePublicLeagueTick(league({ filled: 3, fillDeadline: past }), NOW)).toEqual({
      action: 'extend_deadline', to: new Date(Date.parse(past) + 7 * 24 * 60 * 60 * 1000),
    })
  })
})

it('names leagues by sport and number', () => {
  expect(publicLeagueName('nba', 3)).toBe('Open Chop NBA #3')
})
