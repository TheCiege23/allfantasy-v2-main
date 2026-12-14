// @vitest-environment jsdom
/**
 * The schedule-swap section on Standings (2026-12-14): one team's record with every other team's
 * schedule, as a short list. The board is the real model's output for the three weeks in
 * `schedule-swap.test.ts`, so the sentences below are that arithmetic in words.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k, tInterpolate: (k: string) => k }),
}))

import { ScheduleSwap } from '@/components/core-app/standings/ScheduleSwap'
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

function board(you: string | null = 'a'): StandingsBoard {
  const weeks: WeekRow[][] = [
    [...game(1, 1, ['a', 100], ['b', 90]), ...game(1, 2, ['c', 80], ['d', 70])],
    [...game(2, 1, ['a', 60], ['c', 95]), ...game(2, 2, ['b', 85], ['d', 75])],
    [...game(3, 1, ['a', 110], ['d', 120]), ...game(3, 2, ['b', 65], ['c', 88])],
  ]
  const snapshots: WeekSnapshot[] = []
  weeks.forEach((rows, i) => snapshots.push(advanceWeek(snapshots[i - 1] ?? null, 2026, i + 1, rows, IDS, `s${i + 1}`)))
  const teams: TeamMeta[] = IDS.map((id) => ({
    rosterId: id,
    name: `Team ${id.toUpperCase()}`,
    avatarUrl: null,
    isYou: id === you,
    division: null,
    reported: null,
  }))
  return buildStandingsBoard({ season: 2026, snapshots, unplayed: [], teams, rules: RULES })
}

/** The list as [whose schedule, record, wins vs real], top to bottom. */
function rows(): string[][] {
  const table = screen.getByRole('table')
  return within(table)
    .getAllByRole('row')
    .slice(1)
    .map((tr) => [...tr.children].map((c) => c.textContent ?? ''))
}

afterEach(() => {
  cleanup()
  h.language = 'en'
})

describe('ScheduleSwap', () => {
  it('opens on your team: the real record, the best and worst case, then every schedule best first', () => {
    render(<ScheduleSwap board={board()} />)
    expect(screen.getByRole('heading', { name: 'Schedule swap' })).toBeTruthy()
    const answer = screen.getByText(/Your real record is/).closest('p')!
    expect(answer.textContent).toBe(
      'Your real record is 1-2. Best case: 2-1 with Team C’s schedule. No other schedule would have done worse.',
    )
    expect(rows()).toEqual([
      ['Team C', '2-1', '+1'],
      ['Team B', '2-1', '+1'],
      ['Team D', '1-2', 'same'],
    ])
    expect((screen.getByLabelText('Team') as HTMLSelectElement).value).toBe('a')
    expect(screen.getByRole('option', { name: 'Team A (you)' })).toBeTruthy()
  })

  it('switches to another team from the select, and marks your own row in its list', () => {
    render(<ScheduleSwap board={board()} />)
    fireEvent.change(screen.getByLabelText('Team'), { target: { value: 'c' } })
    expect(screen.getByText(/real record is/).closest('p')!.textContent).toBe(
      'Team C’s real record is 3-0. No other schedule would have done better. Worst case: 1-2 with Team A’s schedule.',
    )
    expect(rows()).toEqual([
      ['Team D', '2-1', '−1'],
      ['Team B', '2-1', '−1'],
      ['Team A (you)', '1-2', '−2'],
    ])
  })

  it('opens on the top team when the viewer has no team in the league', () => {
    render(<ScheduleSwap board={board(null)} />)
    expect((screen.getByLabelText('Team') as HTMLSelectElement).value).toBe('c')
    expect(screen.getByText(/Team C’s real record is 3-0\./)).toBeTruthy()
  })

  it('says so when no schedule would have changed the record', () => {
    const b = board()
    for (const other of Object.keys(b.scheduleSwap!.a)) b.scheduleSwap!.a[other] = { ...b.scheduleSwap!.a.a }
    render(<ScheduleSwap board={b} />)
    expect(screen.getByText(/Your real record is/).closest('p')!.textContent).toBe(
      'Your real record is 1-2. No other schedule would have changed that record.',
    )
  })

  it('writes the possessive of a name ending in s without a second s', () => {
    const b = board()
    b.teams.find((t) => t.rosterId === 'c')!.name = 'Last Pick Legends'
    render(<ScheduleSwap board={b} />)
    expect(screen.getByText(/Best case/).closest('p')!.textContent).toContain('with Last Pick Legends’ schedule.')
    fireEvent.change(screen.getByLabelText('Team'), { target: { value: 'c' } })
    expect(screen.getByText(/real record is/).closest('p')!.textContent).toContain('Last Pick Legends’ real record is 3-0.')
  })

  it('draws nothing without swap data — no head-to-head, platform records, or an older cached board', () => {
    const b = board()
    delete b.scheduleSwap
    const { container } = render(<ScheduleSwap board={b} />)
    expect(container.innerHTML).toBe('')
  })

  it('reads in Spanish', () => {
    h.language = 'es'
    render(<ScheduleSwap board={board()} />)
    expect(screen.getByRole('heading', { name: 'Cambio de calendario' })).toBeTruthy()
    expect(screen.getByText(/Tu récord real es/).closest('p')!.textContent).toBe(
      'Tu récord real es 1-2. Mejor caso: 2-1 con el calendario de Team C. Ningún otro calendario habría sido peor.',
    )
    expect(rows()[2]).toEqual(['Team D', '1-2', 'igual'])
    expect(screen.getByRole('option', { name: 'Team A (tú)' })).toBeTruthy()
  })
})
