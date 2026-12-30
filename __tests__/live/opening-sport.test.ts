// @vitest-environment node
/** Live opens on a sport you play that has games today, not on the NFL by habit (2026-12-29). */
import { describe, expect, it } from 'vitest'

import { pickOpeningSport } from '@/lib/live/pickOpeningSport'
import type { LiveSport } from '@/lib/sport-scope'

const TABS: LiveSport[] = ['NFL', 'NBA', 'WNBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'NCAABASE', 'SOCCER']
const TUESDAY = new Date('2026-12-29T23:00:00Z')
const leagues = (counts: Record<string, number>, season: number | string = 2026) =>
  Object.entries(counts).flatMap(([sport, n]) => Array.from({ length: n }, () => ({ sport, season })))
const open = (
  over: Partial<Parameters<typeof pickOpeningSport>[0]> & { today?: string[] } = {},
) => {
  const { today = [], ...rest } = over
  return pickOpeningSport({ leagues: [], gamesToday: new Set(today), tabs: TABS, now: TUESDAY, ...rest })
}

describe('with leagues', () => {
  it('🛑 a basketball manager opens on basketball on a day without football', () => {
    expect(open({ leagues: leagues({ NBA: 2 }), today: ['NBA', 'NHL', 'NCAAB'] })).toBe('NBA')
  })

  it('a football-heavy manager with one basketball league opens on basketball that day too', () => {
    expect(open({ leagues: leagues({ NFL: 90, NBA: 1 }), today: ['NBA', 'NHL'] })).toBe('NBA')
  })

  it('and on football when football is on', () => {
    expect(open({ leagues: leagues({ NFL: 90, NBA: 1 }), today: ['NFL', 'NBA'] })).toBe('NFL')
  })

  it('the sport you hold more of wins when both play, and the tab order settles a tie', () => {
    expect(open({ leagues: leagues({ NFL: 1, NHL: 3 }), today: ['NFL', 'NHL'] })).toBe('NHL')
    expect(open({ leagues: leagues({ NHL: 2, NBA: 2 }), today: ['NBA', 'NHL'] })).toBe('NBA')
  })

  it('never opens on a sport you do not play while one of yours is in season', () => {
    expect(open({ leagues: leagues({ NHL: 1 }), today: ['NBA'] })).toBe('NHL')
  })

  it('with none of yours playing today, one in season comes before one that is not', () => {
    expect(open({ leagues: leagues({ MLB: 5, NBA: 1 }), today: [] })).toBe('NBA')
  })

  it('finished seasons do not outvote the one being played', () => {
    const history = [...leagues({ NFL: 5 }, 2024), ...leagues({ NBA: 1 }, '2026')]
    expect(open({ leagues: history, today: ['NFL', 'NBA'] })).toBe('NBA')
  })

  it('but they do answer when there is nothing newer', () => {
    expect(open({ leagues: leagues({ NHL: 1 }, 2023), today: ['NBA', 'NHL'] })).toBe('NHL')
  })

  it('a season labelled by its first year is still current after New Year', () => {
    const now = new Date('2027-02-10T00:00:00Z')
    expect(open({ leagues: [...leagues({ NBA: 1 }, 2026), ...leagues({ NFL: 3 }, 2024)], today: ['NBA'], now })).toBe('NBA')
  })
})

describe('with no leagues', () => {
  it('opens on the sport you chose when it plays today', () => {
    expect(open({ preferred: ['NHL', 'NFL'], today: ['NBA', 'NHL'] })).toBe('NHL')
  })

  it('otherwise on the first tab with games, so a visitor never lands on an empty one', () => {
    expect(open({ preferred: ['MLB'], today: ['NHL', 'NCAAB'] })).toBe('NHL')
    expect(open({ today: ['NBA', 'NCAAB'] })).toBe('NBA')
  })

  it('and on the NFL only when nothing answers', () => {
    expect(open()).toBe('NFL')
  })
})
