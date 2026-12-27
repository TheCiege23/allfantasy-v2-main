import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { LeagueProgressProvider } from '@/components/core-app/LeagueProgress'
import { RailRowBody, railTapTarget } from '@/components/core-app/RailRowBody'
import type { RailMatchupSummary } from '@/components/core-app/AfCoreShell'
import { leagueSportIcon } from '@/lib/core-app/leagueSports'

/*
 * The league list as a Sleeper-style card (user call, 2026-10-30): league name, the platform in
 * its own colour, then both managers with VS between them and each one's points underneath.
 * No week line and no AllFantasy engine column.
 */

const h2h = (over: Partial<RailMatchupSummary> = {}): RailMatchupSummary => ({
  season: 2026, week: 9, yourTeam: 'Ciege Squad', yourAvatarUrl: null, yourScore: 0,
  yourProjection: { projected: 150.2, afProjected: 167.56, afEngine: 171.9, afEngineFrom: 9, pricedFrom: 9, starterCount: 9 },
  opponentTeam: 'Logan8888', opponentAvatarUrl: null, opponentScore: 0,
  opponentProjection: { projected: 170.1, afProjected: 176.8, afEngine: 180.4, afEngineFrom: 9, pricedFrom: 9, starterCount: 9 },
  scored: false, freshAt: null, source: 'live_cache', ...over,
})

const draw = (platform: string, m: RailMatchupSummary | null = h2h()) =>
  render(<RailRowBody name="Yellow Buffalo Dynasty" platform={platform} m={m} showScoreStatus />).container

describe('RailRowBody — the league card', () => {
  it('keeps verified draft progress and the sync warning without a stale lineup or score', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({
      userId: 'viewer', results: { league: { format: 'redraft', label: 'Pre-Draft', state: 'active' } },
    }) })))
    const view = render(<LeagueProgressProvider userId="viewer">
      <RailRowBody name="Paused" platform="sleeper" leagueId="league" syncPaused showScoreStatus
        attention={['check']} m={h2h()} />
    </LeagueProgressProvider>)
    try {
      await view.findByText('Pre-Draft')
      expect(view.getByText('Sync paused')).toBeTruthy()
      expect(view.container.querySelector('.af-rail-row-flag, .af-rail-row-line')).toBeNull()
    } finally {
      view.unmount()
      vi.unstubAllGlobals()
    }
  })

  it('both managers either side of VS, each with the shared AF projection', () => {
    const el = draw('sleeper')
    const sides = [...el.querySelectorAll('.af-rail-row-side')]
    expect(sides.map((s) => s.querySelector('.af-rail-row-team')?.textContent)).toEqual(['Ciege Squad', 'Logan8888'])
    expect(sides[1]!.getAttribute('data-side')).toBe('them')
    expect(el.querySelector('.af-rail-row-line')?.getAttribute('data-vs')).toBe('true')
    expect(el.querySelector('.af-rail-row-vs')?.textContent).toBe('VS')
    expect(sides.map((s) => s.querySelector('.af-rail-row-projected')?.textContent)).toEqual(['proj171.9', 'proj180.4'])
    expect(el.textContent).not.toMatch(/167\.6|176\.8|150\.2|170\.1|SLPR|SCORE/)
  })

  it('a week with no game on file still shows what your lineup is projected to score', () => {
    const el = draw('yahoo', h2h({ noGame: true, opponentTeam: null, opponentProjection: null }))
    expect(el.querySelector('.af-rail-row-projected')?.textContent).toBe('proj171.9')
    expect(el.querySelector('[data-testid="rail-no-game"]')?.textContent).toBe('Matchup not available yet')
    expect(el.querySelector('.af-rail-row-vs, .af-rail-row-odds, [data-vs]')).toBeNull()
    expect(el.querySelectorAll('.af-rail-row-projected')).toHaveLength(1)
  })

  it('a category league says how it is scored instead of drawing a dash', () => {
    const el = draw('fantrax', h2h({ byCategory: true, yourProjection: null, opponentProjection: null }))
    expect([...el.querySelectorAll('.af-rail-row-projected')].map((n) => n.textContent)).toEqual(['Categories'])
    expect(el.textContent).not.toContain('—')
  })

  it('an unplayed week draws no score, never 0.0', () => {
    const el = draw('sleeper')
    expect(el.querySelector('.af-rail-row-score')).toBeNull()
    expect(el.textContent).not.toContain('0.0')
  })

  it('a played week draws each score above its projection', () => {
    const el = draw('sleeper', h2h({ scored: true, yourScore: 88.4, opponentScore: 79.2 }))
    expect([...el.querySelectorAll('.af-rail-row-score')].map((n) => n.textContent)).toEqual(['88.4', '79.2'])
  })

  it('no week line', () => {
    expect(draw('sleeper').textContent).not.toMatch(/Week 9|Wk 9/)
  })

  it('the platform chip names the platform and carries its colour key; AllFantasy leagues are native', () => {
    const chip = (platform: string) => draw(platform).querySelector('.af-rail-row-plat')!
    expect([chip('sleeper').textContent, chip('sleeper').getAttribute('data-platform')]).toEqual(['Sleeper', 'sleeper'])
    expect([chip('fantrax').textContent, chip('fantrax').getAttribute('data-platform')]).toEqual(['Fantrax', 'fantrax'])
    expect([chip('espn').textContent, chip('espn').getAttribute('data-platform')]).toEqual(['ESPN', 'espn'])
    for (const native of ['manual', 'allfantasy', 'native']) {
      expect([chip(native).textContent, chip(native).getAttribute('data-platform')]).toEqual(['AllFantasy', 'native'])
    }
  })
})

describe('leagueSportIcon', () => {
  it('gives each sport heading its ball, and nothing for "Other"', () => {
    expect(['NFL', 'NBA', 'NHL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER'].map(leagueSportIcon)).toEqual(['🏈', '🏀', '🏒', '⚾', '🏈', '🏀', '⚽'])
    expect(leagueSportIcon(null)).toBe('')
  })
})

describe('RailRowBody — live, leader, odds, what needs you', () => {
  const body = (props: Partial<Parameters<typeof RailRowBody>[0]> = {}, m: RailMatchupSummary | null = h2h()) =>
    render(<RailRowBody name="Yellow Buffalo Dynasty" platform="sleeper" m={m} showScoreStatus {...props} />).container

  it('LIVE only when the shell says scores are moving', () => {
    expect(body({ isLive: true }).querySelector('.af-rail-live-state')?.textContent).toBe('LIVE')
    expect(body({ isLive: false }).querySelector('.af-rail-live-state')).toBeNull()
  })

  it('the leader of a played week is marked, the trailer is not; a level score or an unplayed week marks nobody', () => {
    const leaders = (m: RailMatchupSummary) =>
      [...body({}, m).querySelectorAll('.af-rail-row-side')].map((s) => s.getAttribute('data-leading'))
    expect(leaders(h2h({ scored: true, yourScore: 90, opponentScore: 80 }))).toEqual(['true', null])
    expect(leaders(h2h({ scored: true, yourScore: 70, opponentScore: 80 }))).toEqual([null, 'true'])
    expect(leaders(h2h({ scored: true, yourScore: 80, opponentScore: 80 }))).toEqual([null, null])
    expect(leaders(h2h({ scored: false, yourScore: 90, opponentScore: 0 }))).toEqual([null, null])
  })

  it('"Updates delayed" stays off the row when the list says it once above; a paused sync still shows', () => {
    const row = (props: Record<string, unknown>) =>
      render(<RailRowBody name="L" platform="sleeper" m={h2h()} showScoreStatus {...props} />).container.querySelector('.af-rail-delayed')?.textContent ?? null
    expect(row({ delayed: true })).toBe('Updates delayed')
    expect(row({ delayed: true, delayedShownAbove: true })).toBeNull()
    expect(row({ syncPaused: true, delayed: true, delayedShownAbove: true })).toBe('Sync paused')
  })

  it('the odds bar shows your chance and theirs, and only for a live probability on a head-to-head', () => {
    const el = body({ pWin: 0.62 })
    // One number, said once, in the middle pill where VS was; no VS beside it.
    expect([...el.querySelectorAll('.af-rail-row-odds-pct')].map((n) => n.textContent)).toEqual(['62%'])
    expect(el.querySelector('.af-rail-row-vs')?.textContent).toBe('62%')
    expect(el.querySelector('.af-rail-row-vs')?.getAttribute('data-tone')).toBe('up')
    expect(body({ pWin: 0.38 }).querySelector('.af-rail-row-vs')?.getAttribute('data-tone')).toBe('down')
    expect((el.querySelector('.af-rail-row-odds-fill') as HTMLElement).style.width).toBe('62%')
    expect(el.querySelector('.af-rail-row-odds')?.getAttribute('aria-label')).toBe('62% chance to win')
    for (const pWin of [null, 0, 1, undefined]) {
      const none = body({ pWin })
      expect(none.querySelector('.af-rail-row-odds')).toBeNull()
      expect(none.querySelector('.af-rail-row-vs')?.textContent).toBe('VS')
    }
    expect(body({ pWin: 0.6 }, h2h({ unpaired: true, standing: null })).querySelector('.af-rail-row-odds')).toBeNull()
  })

  it('flags what needs you, lineup before offer', () => {
    const flags = (attention: Array<'lineup' | 'offer'>) =>
      [...body({ attention }).querySelectorAll('.af-rail-row-flag')].map((f) => [f.textContent, f.getAttribute('data-tone')])
    expect(flags(['lineup', 'offer'])).toEqual([['Fix lineup', 'bad'], ['Trade offer', 'warn']])
    expect(flags(['offer'])).toEqual([['Trade offer', 'warn']])
    expect(flags([])).toEqual([])
  })

  it('the head-to-head carries the Matchup screen as its tap target; a field race never does', () => {
    const line = (m: RailMatchupSummary) => body({ matchupHref: '/core/matchup?league=x' }, m).querySelector('.af-rail-row-line')!
    expect(line(h2h()).getAttribute('data-matchup-href')).toBe('/core/matchup?league=x')
    expect(line(h2h({ unpaired: true, standing: null })).getAttribute('data-matchup-href')).toBeNull()
  })
})

describe('railTapTarget', () => {
  const tap = (over: Record<string, unknown> = {}) => {
    const { container } = render(
      <RailRowBody name="L" platform="sleeper" m={h2h()} showScoreStatus matchupHref="/core/matchup?league=x" />,
    )
    const team = container.querySelector('.af-rail-row-team')!
    const name = container.querySelector('.af-rail-row-name')!
    return { team, name, at: (target: Element) => railTapTarget({ target, button: 0, ...over }) }
  }

  it('a tap on the head-to-head opens the matchup; on the name, the league', () => {
    const t = tap()
    expect(t.at(t.team)).toBe('/core/matchup?league=x')
    expect(t.at(t.name)).toBeNull()
  })

  it('leaves a new-tab or new-window click to the browser', () => {
    for (const mod of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }]) {
      const t = tap(mod)
      expect(t.at(t.team)).toBeNull()
    }
  })
})
