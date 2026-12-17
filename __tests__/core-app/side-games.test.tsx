// @vitest-environment jsdom
/**
 * Side games on Standings (2026-12-15): Last team standing and Weekly high scores, scored from the
 * weekly points the board already holds.
 *
 * Every expected result is worked out by hand from this table, so a result that moves is a changed
 * rule, not a changed fixture:
 *
 *            wk1   wk2   wk3   wk4
 *   a        100    60   110   130
 *   b         90    85    65    95
 *   c         80    95    88    70
 *   d         70    75   120    60
 *
 *   Last team standing: wk1 d (70) out · wk2 a (60) out · wk3 b (65) out of {b, c} · c wins.
 *   Weekly high scores: a wk1 + wk4 · c wk2 · d wk3.
 */
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k, tInterpolate: (k: string) => k }),
}))

import { SideGames } from '@/components/core-app/standings/SideGames'
import { StandingsBoardView } from '@/components/core-app/standings/StandingsBoardView'
import { DEFAULT_STANDINGS_VIEW } from '@/lib/core-app/standingsView'
import {
  advanceWeek,
  buildStandingsBoard,
  sideGamesThrough,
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

function game(week: number, matchupId: number, a: [string, number], b?: [string, number]): WeekRow[] {
  const rows: WeekRow[] = [{ week, rosterId: a[0], matchupId, pointsFor: a[1], pointsAgainst: b ? b[1] : 0 }]
  if (b) rows.push({ week, rosterId: b[0], matchupId, pointsFor: b[1], pointsAgainst: a[1] })
  return rows
}

function fold(weeks: WeekRow[][], ids: string[] = IDS): WeekSnapshot[] {
  const out: WeekSnapshot[] = []
  weeks.forEach((rows, i) => out.push(advanceWeek(out[i - 1] ?? null, 2026, i + 1, rows, ids, `s${i + 1}`)))
  return out
}

const SEASON: WeekRow[][] = [
  [...game(1, 1, ['a', 100], ['b', 90]), ...game(1, 2, ['c', 80], ['d', 70])],
  [...game(2, 1, ['a', 60], ['c', 95]), ...game(2, 2, ['b', 85], ['d', 75])],
  [...game(3, 1, ['a', 110], ['d', 120]), ...game(3, 2, ['b', 65], ['c', 88])],
  [...game(4, 1, ['a', 130], ['b', 95]), ...game(4, 2, ['c', 70], ['d', 60])],
]

function board(opts: { weeks?: WeekRow[][]; you?: string | null; asIfFinal?: boolean } = {}): StandingsBoard {
  const teams: TeamMeta[] = IDS.map((id) => ({
    rosterId: id,
    name: `Team ${id.toUpperCase()}`,
    avatarUrl: null,
    isYou: id === (opts.you === undefined ? 'a' : opts.you),
    division: null,
    reported: null,
  }))
  return buildStandingsBoard({ season: 2026, snapshots: fold(opts.weeks ?? SEASON), unplayed: [], teams, rules: RULES, asIfFinal: opts.asIfFinal })
}

afterEach(() => {
  cleanup()
  h.language = 'en'
})

describe('sideGamesThrough — last team standing', () => {
  it('sends out the lowest scorer still in each week, until one is left', () => {
    const g = sideGamesThrough(fold(SEASON), IDS)!
    expect(g.survivor.out).toEqual([
      { week: 1, rosterId: 'd', points: 70 },
      { week: 2, rosterId: 'a', points: 60 },
      { week: 3, rosterId: 'b', points: 65 },
    ])
    expect(g.survivor.alive).toEqual(['c'])
    expect(g.survivor.skipped).toEqual([])
  })

  it('🛑 only teams still in can go out: week 3’s lowest score overall is not who leaves if they are already gone', () => {
    // Week 3: a (already out) scores 10, the lowest of anyone. b, 65, is the lowest still in.
    const weeks = [...SEASON.slice(0, 2), [...game(3, 1, ['a', 10], ['d', 120]), ...game(3, 2, ['b', 65], ['c', 88])]]
    const g = sideGamesThrough(fold(weeks), IDS)!
    expect(g.survivor.out[2]).toEqual({ week: 3, rosterId: 'b', points: 65 })
  })

  it('🛑 a tie for the lowest score sends nobody out that week', () => {
    const weeks = [[...game(1, 1, ['a', 100], ['b', 90]), ...game(1, 2, ['c', 70], ['d', 70])], ...SEASON.slice(1, 2)]
    const g = sideGamesThrough(fold(weeks), IDS)!
    expect(g.survivor.skipped).toEqual([{ week: 1, reason: 'tie' }])
    expect(g.survivor.out).toEqual([{ week: 2, rosterId: 'a', points: 60 }])
    expect(g.survivor.alive).toEqual(['b', 'c', 'd'])
  })

  it('🛑 a week a team still in has no score sends nobody out: unscored is not zero', () => {
    // Week 2, d has no row. d is already out, so ITS missing score does not matter — a, the lowest still in, goes.
    const g2 = sideGamesThrough(fold([SEASON[0]!, [...game(2, 1, ['a', 60], ['c', 95]), ...game(2, 2, ['b', 85])]]), IDS)!
    expect(g2.survivor.out[1]).toEqual({ week: 2, rosterId: 'a', points: 60 })
    // But when a team still in (b) is the one with no score, the week is skipped. Counting b's missing
    // score as 0 would send b out instead.
    const g3 = sideGamesThrough(fold([SEASON[0]!, [...game(2, 1, ['a', 60], ['c', 95]), ...game(2, 2, ['d', 75])]]), IDS)!
    expect(g3.survivor.out).toHaveLength(1)
    expect(g3.survivor.skipped).toEqual([{ week: 2, reason: 'unscored' }])
  })

  it('stops once one team is left: later weeks change nothing', () => {
    const g = sideGamesThrough(fold(SEASON), IDS)!
    expect(g.survivor.out.map((o) => o.week)).toEqual([1, 2, 3]) // week 4 sends nobody out
  })

  it('has no game with fewer than three teams, or before any week is scored', () => {
    expect(sideGamesThrough(fold([[...game(1, 1, ['a', 100], ['b', 90])]], ['a', 'b']), ['a', 'b'])).toBeNull()
    expect(sideGamesThrough([], IDS)).toBeNull()
  })
})

describe('sideGamesThrough — weekly high scores', () => {
  it('lists the weeks each team topped the league, most first', () => {
    const g = sideGamesThrough(fold(SEASON), IDS)!
    expect(g.highScores).toEqual([
      { rosterId: 'a', weeks: [1, 4] },
      { rosterId: 'c', weeks: [2] },
      { rosterId: 'd', weeks: [3] },
    ])
  })

  it('a tie for the top score counts for each team', () => {
    const g = sideGamesThrough(fold([[...game(1, 1, ['a', 100], ['b', 90]), ...game(1, 2, ['c', 100], ['d', 70])]]), IDS)!
    expect(g.highScores).toEqual([
      { rosterId: 'a', weeks: [1] },
      { rosterId: 'c', weeks: [1] },
    ])
  })
})

describe('buildStandingsBoard — sideGames', () => {
  it('puts the side games on the board', () => {
    const b = board()
    expect(b.sideGames?.survivor.alive).toEqual(['c'])
    expect(b.sideGames?.highScores[0]).toEqual({ rosterId: 'a', weeks: [1, 4] })
  })

  it('🛑 leaves them off an "if scores held" board: a week still being played knocks nobody out', () => {
    expect(board({ asIfFinal: true }).sideGames).toBeUndefined()
  })
})

describe('<SideGames />', () => {
  const items = (testId: string) =>
    within(screen.getByTestId(testId))
      .getAllByRole('listitem')
      .map((li) => [...li.children].map((c) => c.textContent ?? ''))

  it('names the winner and lists who went out, week by week', () => {
    render(<SideGames board={board()} />)
    expect(screen.getByRole('heading', { name: 'Last team standing' })).toBeTruthy()
    expect(screen.getByText('Team C is the last team standing.')).toBeTruthy()
    expect(items('side-game-survivor')).toEqual([
      ['Week 1', 'Team D out', '70.0'],
      ['Week 2', 'Team A (you) out', '60.0'],
      ['Week 3', 'Team B out', '65.0'],
    ])
  })

  it('says who is still in while the game is on, and marks a week nobody went out', () => {
    const weeks = [[...game(1, 1, ['a', 100], ['b', 90]), ...game(1, 2, ['c', 70], ['d', 70])], SEASON[1]!]
    render(<SideGames board={board({ weeks })} />)
    expect(screen.getByText(/^Still in \(3\): /)).toBeTruthy()
    expect(items('side-game-survivor')).toEqual([
      ['Week 1', 'Nobody out — tie for the lowest score'],
      ['Week 2', 'Team A (you) out', '60.0'],
    ])
  })

  it('lists weekly high scores with their weeks and a count', () => {
    render(<SideGames board={board()} />)
    expect(items('side-game-high-scores')).toEqual([
      ['Team A (you)', 'Weeks 1, 4', '2'],
      ['Team C', 'Week 2', '1'],
      ['Team D', 'Week 3', '1'],
    ])
  })

  it('in Spanish', () => {
    h.language = 'es'
    render(<SideGames board={board()} />)
    expect(screen.getByRole('heading', { name: 'Último equipo en pie' })).toBeTruthy()
    expect(screen.getByText('Team C es el último equipo en pie.')).toBeTruthy()
    expect(items('side-game-survivor')[0]).toEqual(['Semana 1', 'Team D, fuera', '70.0'])
  })

  it('draws nothing for a board without side games', () => {
    const { container } = render(<SideGames board={board({ asIfFinal: true })} />)
    expect(container.firstChild).toBeNull()
  })
})

describe('on the Standings screen', () => {
  it('sits in its own folded section under the table, and is absent when there are no side games', () => {
    const { unmount } = render(<StandingsBoardView board={board()} initial={DEFAULT_STANDINGS_VIEW} />)
    const fold = screen.getByTestId('standings-side-games-fold')
    expect(fold.tagName).toBe('DETAILS')
    expect((fold as HTMLDetailsElement).open).toBe(false)
    expect(within(fold).getByText('Side games — last team standing and weekly high scores')).toBeTruthy()
    expect(within(fold).getByTestId('standings-side-games')).toBeTruthy()
    unmount()
    render(<StandingsBoardView board={board({ asIfFinal: true })} initial={DEFAULT_STANDINGS_VIEW} />)
    expect(screen.queryByTestId('standings-side-games-fold')).toBeNull()
  })

  it('🛑 is not shown in an elimination league, which has its own "who is out" table', () => {
    // Same board, so the side games exist: it is the league's format that hides them.
    expect(board().sideGames).toBeTruthy()
    render(<StandingsBoardView board={board()} initial={DEFAULT_STANDINGS_VIEW} elimination={{ eliminated: ['d'], bubble: null }} />)
    expect(screen.queryByTestId('standings-side-games-fold')).toBeNull()
    expect(screen.queryByTestId('standings-side-games')).toBeNull()
  })
})
