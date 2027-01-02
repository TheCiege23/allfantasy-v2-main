/**
 * "Game day · your flagged starters" and War Room's Game Plan, in sports that do not kick off (2027-01-01).
 *
 * A basketball or hockey list read "week 0" and "no kickoff to count down to" on every row. These sports have a next
 * game by date and no week number, and the words now say that, in both languages.
 */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/core/players',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode } & Record<string, unknown>) => (
    <a href={href} {...(rest as Record<string, string>)}>
      {children}
    </a>
  ),
}))
const lang = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => ({ language: lang.language }) }))

import { GameDayTriage } from '@/components/core-app/player-finder/GameDayTriage'
import { GamePlan } from '@/components/core-app/screens/GamePlan'
import type { GameDayTriage as Triage, TriageRow } from '@/lib/core-app/gameDayTriage'

/** Friday 2027-01-01, 3:00pm ET. */
const NOW = '2027-01-01T20:00:00.000Z'
const TONIGHT = '2027-01-02T00:30:00.000Z'
const STARTED = '2027-01-01T18:00:00.000Z'

const starter = (sport: string, kickoff: string | null): TriageRow => ({
  player: { sport, externalId: '9', source: 'rolling_insights', sleeperId: `${sport}:9`, name: 'Sam Example', position: 'C', team: null, imageUrl: null },
  status: { label: 'Out', tone: 'bad' },
  description: 'Knee',
  reportedAt: null,
  leagues: [{ leagueId: 'L1', leagueName: 'League 1', platform: 'sleeper', sport, platformLeagueId: '101', season: 2026, teamId: '1' }],
  kickoff,
  noGame: false,
  inactive: null,
  bye: false,
})
const list = (rows: TriageRow[], week: Triage['week'] = null): Triage => ({ rows, week, leaguesRead: 1, startersRead: 9, rostersAsOf: NOW, rosterAges: [], skipped: [] })

const finder = (rows: TriageRow[], week: Triage['week'] = null) =>
  render(<GameDayTriage state={{ available: true, data: list(rows, week) }} nowIso={NOW} leagueCount={1} />).container
const plan = (rows: TriageRow[], week: Triage['week'] = null) =>
  render(<GamePlan data={list(rows, week)} nowIso={NOW} weekHref="/core/week" waiversHref="/core/waivers" />).container

afterEach(() => {
  cleanup()
  lang.language = 'en'
  window.localStorage.clear()
})

describe.each(['NBA', 'NHL', 'MLB', 'NCAAB'])('%s', (sport) => {
  it('🛑 counts down to tonight’s game, and never says kickoff or "week 0"', () => {
    for (const draw of [finder, plan]) {
      const c = draw([starter(sport, TONIGHT)])
      expect(c.textContent).toContain('locks in 4h 30m')
      expect(c.querySelector('li')!.textContent).not.toMatch(/kickoff|kicked off/)
      expect(c.textContent).not.toMatch(/week 0/i)
      cleanup()
    }
    expect(finder([starter(sport, TONIGHT)]).querySelector('.af-pf-triage-sub')!.textContent).toMatch(/^this week/)
  })

  it('a game that has started "started", it did not kick off', () => {
    expect(finder([starter(sport, STARTED)]).querySelector('.af-pf-lock')!.getAttribute('title')).toBe('Locked · started Fri 1:00p ET')
    cleanup()
    expect(plan([starter(sport, STARTED)]).querySelector('li .af-gp-lock')!.textContent).toBe('locked · started Fri 1:00p ET')
  })

  it('with no game on file it says so, in both languages', () => {
    expect(finder([starter(sport, null)]).querySelector('.af-pf-lock')!.textContent).toBe('no next game on file')
    cleanup()
    expect(plan([starter(sport, null)]).querySelector('li .af-gp-lock')!.textContent).toBe('no next game on file')
    cleanup()
    lang.language = 'es'
    expect(finder([starter(sport, null)]).querySelector('.af-pf-lock')!.textContent).toBe('sin próximo partido registrado')
    cleanup()
    expect(plan([starter(sport, STARTED)]).querySelector('li .af-gp-lock')!.textContent).toMatch(/^bloqueado · empezó /)
  })
})

describe('football', () => {
  it('keeps its own words and its week', () => {
    const c = finder([starter('NFL', null)], { season: 2026, week: 17 })
    expect(c.textContent).toContain('week 17')
    expect(c.querySelector('.af-pf-lock')!.textContent).toBe('no kickoff to count down to')
    cleanup()
    expect(finder([starter('NFL', STARTED)], { season: 2026, week: 17 }).querySelector('.af-pf-lock')!.getAttribute('title')).toBe('Locked · kicked off Fri 1:00p ET')
    cleanup()
    expect(plan([starter('NFL', STARTED)], { season: 2026, week: 17 }).querySelector('li .af-gp-lock')!.textContent).toBe('locked · kicked off Fri 1:00p ET')
  })
})

describe('the "opened" marks', () => {
  it('clear each week where there is no week number, instead of staying for good', () => {
    const keys = (now: string) => {
      window.localStorage.clear()
      const c = render(<GameDayTriage state={{ available: true, data: list([starter('NBA', null)]) }} nowIso={now} leagueCount={1} />).container
      c.querySelector<HTMLAnchorElement>('.af-pf-triage-row a[target="_blank"]')!.click()
      cleanup()
      return Object.keys(window.localStorage).filter((k) => k.includes('triage-opened')).join()
    }
    // Friday and the Sunday after it are one week; the Monday starts the next.
    expect(keys('2027-01-01T20:00:00.000Z')).toContain('2026-12-28')
    expect(keys('2027-01-03T20:00:00.000Z')).toBe(keys('2027-01-01T20:00:00.000Z'))
    expect(keys('2027-01-04T20:00:00.000Z')).toContain('2027-01-04')
  })
})
