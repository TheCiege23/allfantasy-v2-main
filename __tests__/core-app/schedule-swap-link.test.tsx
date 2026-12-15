// @vitest-environment jsdom
/**
 * The way straight to schedule swap from Standings' "More views" (2026-12-15). Schedule swap sat two
 * taps deep with nothing pointing at it; this is one plain-worded button that opens the fold it lives
 * in, closes the menu, brings the section up and puts focus on its team picker. It is offered only
 * when the section will draw, so it never opens onto nothing.
 */
import { cleanup, fireEvent, render, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k, tInterpolate: (k: string) => k }),
}))

import { StandingsBoardView } from '@/components/core-app/standings/StandingsBoardView'
import { hasScheduleSwap } from '@/components/core-app/standings/ScheduleSwap'
import { DEFAULT_STANDINGS_VIEW } from '@/lib/core-app/standingsView'
import {
  advanceWeek,
  buildStandingsBoard,
  type StandingsBoard,
  type StandingsRules,
  type TeamMeta,
  type WeekRow,
  type WeekSnapshot,
} from '@/lib/core-app/standingsModel'

const RULES: StandingsRules = {
  playoffTeams: 2,
  playoffTeamsSource: 'league',
  byes: 0,
  regularSeasonEnd: null,
  tiebreakers: ['points_for', 'head_to_head'],
  tiebreakerSource: 'platform',
  rankIsOfficial: false,
  platformLabel: 'Sleeper',
}
const IDS = ['a', 'b', 'c', 'd']

function game(week: number, matchupId: number, a: [string, number], b: [string, number]): WeekRow[] {
  return [
    { week, rosterId: a[0], matchupId, pointsFor: a[1], pointsAgainst: b[1] },
    { week, rosterId: b[0], matchupId, pointsFor: b[1], pointsAgainst: a[1] },
  ]
}

function board(ids: string[] = IDS): StandingsBoard {
  const weeks: WeekRow[][] = [
    [...game(1, 1, ['a', 100], ['b', 90]), ...game(1, 2, ['c', 80], ['d', 70])],
    [...game(2, 1, ['a', 60], ['c', 95]), ...game(2, 2, ['b', 85], ['d', 75])],
  ].map((rows) => rows.filter((r) => ids.includes(r.rosterId)))
  const snapshots: WeekSnapshot[] = []
  weeks.forEach((rows, i) => snapshots.push(advanceWeek(snapshots[i - 1] ?? null, 2026, i + 1, rows, ids, `s${i + 1}`)))
  const teams: TeamMeta[] = ids.map((id) => ({ rosterId: id, name: `Team ${id.toUpperCase()}`, avatarUrl: null, isYou: id === 'a', division: null, reported: null }))
  return buildStandingsBoard({ season: 2026, snapshots, unplayed: [], teams, rules: RULES })
}

const scrolled: Array<{ el: Element; arg: unknown }> = []
beforeEach(() => {
  scrolled.length = 0
  Element.prototype.scrollIntoView = function (this: Element, arg?: unknown) {
    scrolled.push({ el: this, arg })
  } as never
})
afterEach(() => {
  cleanup()
  h.language = 'en'
})

describe('Standings: straight to schedule swap from "More views"', () => {
  it('is one plainly worded button inside the More views menu', () => {
    const { container } = render(<StandingsBoardView board={board()} initial={DEFAULT_STANDINGS_VIEW} />)
    const views = within(container).getByTestId('standings-more-views')
    const jump = within(views).getByTestId('standings-open-schedule-swap')
    expect(jump.tagName).toBe('BUTTON')
    expect(jump.textContent).toBe('What if you had another team’s schedule?')
  })

  it('opens the fold, closes the menu, brings the section up and focuses its team picker', () => {
    const { container } = render(<StandingsBoardView board={board()} initial={DEFAULT_STANDINGS_VIEW} />)
    const views = within(container).getByTestId('standings-more-views') as HTMLDetailsElement
    const how = within(container).getByTestId('standings-how-table') as HTMLDetailsElement
    views.open = true
    expect(how.open).toBe(false)

    fireEvent.click(within(views).getByTestId('standings-open-schedule-swap'))

    expect(how.open).toBe(true)
    expect(views.open).toBe(false)
    const section = within(container).getByTestId('standings-schedule-swap')
    expect(scrolled.map((s) => s.el)).toEqual([section])
    expect(scrolled[0]!.arg).toMatchObject({ block: 'start' })
    expect(document.activeElement).toBe(section.querySelector('select'))
  })

  it('does not jump the page for someone who asked for reduced motion', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('prefers-reduced-motion'), addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
    const { container } = render(<StandingsBoardView board={board()} initial={DEFAULT_STANDINGS_VIEW} />)
    fireEvent.click(within(container).getByTestId('standings-open-schedule-swap'))
    expect(scrolled[0]!.arg).toMatchObject({ behavior: 'auto' })
    vi.unstubAllGlobals()
  })

  it('🛑 is not offered when the section would draw nothing, so it never opens onto nothing', () => {
    // Two teams: no schedule to swap with a third.
    const two = board(['a', 'b'])
    expect(hasScheduleSwap(two)).toBe(false)
    const a = render(<StandingsBoardView board={two} initial={DEFAULT_STANDINGS_VIEW} />)
    expect(within(a.container).queryByTestId('standings-open-schedule-swap')).toBeNull()
    expect(within(a.container).queryByTestId('standings-schedule-swap')).toBeNull()
    a.unmount()

    // A board cached before the swap data existed.
    const old = { ...board(), scheduleSwap: undefined }
    expect(hasScheduleSwap(old)).toBe(false)
    const b = render(<StandingsBoardView board={old} initial={DEFAULT_STANDINGS_VIEW} />)
    expect(within(b.container).queryByTestId('standings-open-schedule-swap')).toBeNull()
    expect(within(b.container).queryByTestId('standings-schedule-swap')).toBeNull()
  })

  it('whenever it is offered, the section it points at is there', () => {
    const full = board()
    expect(hasScheduleSwap(full)).toBe(true)
    const { container } = render(<StandingsBoardView board={full} initial={DEFAULT_STANDINGS_VIEW} />)
    expect(within(container).getByTestId('standings-open-schedule-swap')).toBeTruthy()
    expect(within(container).getByTestId('standings-schedule-swap')).toBeTruthy()
  })

  it('reads in Spanish', () => {
    h.language = 'es'
    const { container } = render(<StandingsBoardView board={board()} initial={DEFAULT_STANDINGS_VIEW} />)
    expect(within(container).getByTestId('standings-open-schedule-swap').textContent).toBe('¿Y si tuvieras el calendario de otro equipo?')
  })
})
