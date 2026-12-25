// @vitest-environment jsdom
/**
 * The Schedule tab once the regular season is over, and in a league with no playoffs (2026-12-25).
 *
 * The schedule lists regular weeks only, and the season's week moves on into the playoffs. No listed week matched it,
 * so the tab opened on week 1: in December every standard league in its playoffs showed September's games first.
 */
import React from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ScheduleView } from '@/app/league/[leagueId]/tabs/redraft/ScheduleView'

afterEach(cleanup)

const matchup = (week: number) => ({
  id: `m${week}`, week, slot: 1, type: 'regular', homeRosterId: 'a', awayRosterId: 'b', homeName: `Home ${week}`, awayName: `Away ${week}`,
  homeDivisionId: null, awayDivisionId: null, homeDivisionName: null, awayDivisionName: null, divisionGame: false, bye: false,
  repeatCycle: 0, sourceRound: week, status: 'final', locked: true, homeScore: 100, awayScore: 90,
})
const schedule = (over: Record<string, unknown> = {}) => ({
  leagueId: 'lg', season: 2026, currentWeek: 16, status: 'playoffs', generated: true, locked: true, teams: [],
  regularSeasonWeeks: 14, playoffStartWeek: 15, validationIssues: [], standings: [],
  playoffQualificationSnapshot: { playoffTeamCount: 2, seeds: [{ seed: 1, rosterId: 'a', displayName: 'Top Seed', record: '11-3', winPct: 0.79, pointsFor: 1500 }], bubbleRosterIds: [], tiebreakers: [] },
  weeks: Array.from({ length: 14 }, (_, i) => ({ week: i + 1, status: 'completed', locked: true, isCurrent: false, matchups: [matchup(i + 1)], byeRosterIds: [] })),
  ...over,
})
const mount = (over: Record<string, unknown> = {}, totalWeeks: number | null = 17) => render(<ScheduleView schedule={schedule(over) as never} totalWeeks={totalWeeks} />)
let showSchedule: () => void = () => undefined
function Late() {
  const [ready, setReady] = React.useState(false)
  showSchedule = () => setReady(true)
  return ready ? <ScheduleView schedule={schedule({ currentWeek: 9, status: 'active' }) as never} totalWeeks={17} /> : null
}
const heading = () => screen.getByRole('heading', { level: 3 }).textContent

describe('once the playoffs have started', () => {
  it('🛑 opens on the last regular week, not on week 1, and says why', () => {
    mount()
    expect(heading()).toBe('Week 14 matchups')
    expect(screen.getByText('Home 14')).toBeTruthy()
    expect(screen.getByTestId('redraft-schedule-season-note').textContent).toBe('The playoffs have started. This is the last week of the regular season.')
    expect(screen.getByTestId('redraft-schedule-cal-week-14').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('redraft-schedule-cal-week-16').getAttribute('data-state')).toBe('now')
  })

  it('the note leaves once another week is opened', () => {
    mount()
    fireEvent.click(screen.getByTestId('redraft-schedule-cal-week-3'))
    expect(heading()).toBe('Week 3 matchups')
    expect(screen.queryByTestId('redraft-schedule-season-note')).toBeNull()
  })

  it('says the season is over once it is', () => {
    mount({ status: 'complete', currentWeek: 17 })
    expect(heading()).toBe('Week 14 matchups')
    expect(screen.getByTestId('redraft-schedule-season-note').textContent).toBe('The season is over. This is the last week of the regular season.')
  })

  it('stays there when the season rolls into the playoffs on an open page', () => {
    const { rerender } = mount({ currentWeek: 14, status: 'active' })
    expect(heading()).toBe('Week 14 matchups')
    rerender(<ScheduleView schedule={schedule({ currentWeek: 15 }) as never} totalWeeks={17} />)
    expect(heading()).toBe('Week 14 matchups')
  })

  it('[control] a week inside the regular season opens on itself, with no note', () => {
    mount({ currentWeek: 9, status: 'active' })
    expect(heading()).toBe('Week 9 matchups')
    expect(screen.queryByTestId('redraft-schedule-season-note')).toBeNull()
  })

  it('[control] before the first week it opens on week 1', () => {
    mount({ currentWeek: 0, status: 'setup' })
    expect(heading()).toBe('Week 1 matchups')
    expect(screen.queryByTestId('redraft-schedule-season-note')).toBeNull()
  })
})

describe('the week you tap', () => {
  it('🛑 is not undone by the schedule finishing its first render', async () => {
    // Without `act`, effects are still waiting when the tap lands, as on a slow phone.
    const host = document.body.appendChild(document.createElement('div'))
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    const before = env.IS_REACT_ACT_ENVIRONMENT
    env.IS_REACT_ACT_ENVIRONMENT = false
    const root = createRoot(host)
    try {
      flushSync(() => root.render(<Late />))
      await new Promise<void>((resolve) => {
        // Taps the moment the week is on screen, before React runs the new screen's effects.
        const seen = new MutationObserver(() => {
          const week3 = host.querySelector<HTMLButtonElement>('[data-testid="redraft-schedule-cal-week-3"]')
          if (!week3) return
          seen.disconnect()
          week3.click()
          resolve()
        })
        seen.observe(host, { childList: true, subtree: true })
        showSchedule()
      })
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(host.querySelector('h3')!.textContent).toBe('Week 3 matchups')
    } finally {
      flushSync(() => root.unmount())
      env.IS_REACT_ACT_ENVIRONMENT = before
      host.remove()
    }
  })

  it('gives way to the new week when the season moves on', () => {
    const { rerender } = mount({ currentWeek: 9, status: 'active' })
    fireEvent.click(screen.getByTestId('redraft-schedule-cal-week-3'))
    expect(heading()).toBe('Week 3 matchups')
    rerender(<ScheduleView schedule={schedule({ currentWeek: 10, status: 'active' }) as never} totalWeeks={17} />)
    expect(heading()).toBe('Week 10 matchups')
  })
})

describe('a league with no playoffs', () => {
  it('🛑 says nothing about playoffs, and keeps the schedule check', () => {
    mount({
      currentWeek: 9, status: 'active', playoffStartWeek: null,
      playoffQualificationSnapshot: { playoffTeamCount: 0, seeds: [], bubbleRosterIds: [], tiebreakers: [] },
    })
    const view = screen.getByTestId('redraft-schedule-view')
    expect(view.textContent).not.toMatch(/playoff|seeds/i)
    expect(view.textContent).toContain('14 regular season weeks')
    expect(view.textContent).toContain('Schedule health')
  })

  it('[control] a league with playoffs still names their week and its seeds', () => {
    mount({ currentWeek: 9, status: 'active' })
    const view = screen.getByTestId('redraft-schedule-view')
    expect(view.textContent).toContain('Playoffs prep starts week 15')
    expect(view.textContent).toContain('Top Seed')
  })
})
