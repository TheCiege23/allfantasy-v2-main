import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LeagueHome } from '@/components/core-app/screens/LeagueHome'
import { LeagueScoreboardPanel } from '@/components/core-app/screens/LeagueScoreboardPanel'
import { homeFixture } from '@/app/e2e/redraft-core/home/fixture'

/**
 * /core's league Home for an imported redraft league (batch B-ID): the deck renders from
 * `data.redraft` and replaces the season timeline; without it Home is exactly as before.
 * Uses the harness fixture, so the screenshots and this test exercise the same data.
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ prefetch() {}, push() {}, replace() {}, refresh() {} }),
  usePathname: () => '/core',
  useSearchParams: () => new URLSearchParams('league=e2e-redraft-core-home'),
}))

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{}', { status: 200 }))))
})
afterEach(() => {
  vi.unstubAllGlobals()
})

const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ')

describe('LeagueHome redraft deck', () => {
  it('renders the track, score bug, playoff race (with its line) and recap for an imported redraft league', () => {
    const { data, redraftSport } = homeFixture('nba', { identity: true })
    expect(redraftSport?.sport).toBe('nba')
    const { container } = render(<LeagueHome data={data} otherLeagueIssueCount={0} identityInShell />)
    const deck = container.querySelector('[data-testid=redraft-home-deck]')
    expect(deck).not.toBeNull()
    expect(text(deck)).toContain('Redraft · 2026')
    expect(text(deck)).toContain('Regular season · week 3 of 19')
    expect(container.querySelector('[data-testid=redraft-season-track]')).not.toBeNull()
    expect(text(container.querySelector('[data-testid=redraft-score-bug]'))).toContain('Win odds')
    const race = container.querySelector('[data-testid=redraft-playoff-race]')
    expect(text(race)).toContain('Top 6 make it')
    const items = [...(race?.querySelectorAll('li') ?? [])]
    const lineAt = items.findIndex(li => li.querySelector('[role=separator]'))
    expect(lineAt).toBe(6)
    expect(text(container.querySelector('[data-testid=redraft-recap]'))).toContain('Top score')
    // The deck's track replaces the timeline panel.
    expect(container.querySelector('.af-lh-timeline-panel')).toBeNull()
  })

  it('lists the teams once: the playoff race replaces the Standings panel (2026-11-24)', () => {
    const { data } = homeFixture('nfl', { identity: true })
    const { container } = render(<LeagueHome data={data} otherLeagueIssueCount={0} identityInShell />)
    expect(container.querySelector('[data-testid=redraft-playoff-race]')).not.toBeNull()
    expect(container.querySelector('[data-testid=league-home-standings-all]')).toBeNull()
    expect(container.querySelector('.af-standings-wrap')).toBeNull()
    // Without the deck the Standings panel is still there.
    const { container: plain } = render(<LeagueHome data={{ ...data, redraft: null }} otherLeagueIssueCount={0} identityInShell />)
    expect(plain.querySelector('[data-testid=league-home-standings-all]')).not.toBeNull()
  })

  it('the league scoreboard shows your game, with the other games in one closed row (2026-11-24)', () => {
    const { data } = homeFixture('nfl', { identity: true })
    const { container } = render(<LeagueHome data={data} otherLeagueIssueCount={0} identityInShell />)
    const panel = container.querySelector('.af-lh-scoreboard-panel')!
    const more = panel.querySelector('[data-testid=scoreboard-other-games]') as HTMLDetailsElement
    expect(more).not.toBeNull()
    expect(more.open).toBe(false)
    const shown = [...panel.querySelectorAll('.af-sb-game')].filter((g) => !more.contains(g))
    expect(shown.length).toBe(1)
    expect(shown[0].getAttribute('data-yours')).toBe('true')
    const folded = more.querySelectorAll('.af-sb-game').length
    expect(folded).toBeGreaterThan(0)
    expect(more.querySelector('summary')?.textContent).toBe(`The other ${folded} games`)
  })

  it('the scoreboard folds nothing unless asked: the schedule shows every game', () => {
    const { data } = homeFixture('nfl', { identity: true })
    if (!data.scoreboard.available) throw new Error('fixture has no scoreboard')
    const { container } = render(<LeagueScoreboardPanel board={data.scoreboard.data} />)
    expect(container.querySelector('[data-testid=scoreboard-other-games]')).toBeNull()
    expect(container.querySelectorAll('.af-sb-game').length).toBe(data.scoreboard.data.games.length)
  })

  it('on a phone the recap is three rows and "This week" keeps its two cells side by side (2026-11-24)', () => {
    // Line endings normalised first: on a Windows checkout the files are CRLF, and the `}\n}` marker below
    // then matched nothing, so the check read to the end of the file and failed on a rule outside the query.
    const strip = (f: string) => readFileSync(join(process.cwd(), f), 'utf8').replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '')
    const rd = strip('components/core-app/af-league-home-redraft.css')
    const phone = rd.slice(rd.lastIndexOf('@media (max-width:720px)'))
    expect(phone).toMatch(/\.af-lh-rd-recap-grid\{grid-template-columns:minmax\(0,1fr\)/)
    expect(phone).toMatch(/\.af-lh-rd-recap-grid dd\{display:contents\}/)
    const og = strip('components/core-app/af-league-overview-guide.css')
    const narrow = og.slice(og.indexOf('@media (max-width: 800px)'))
    const end = narrow.indexOf('}\n}')
    // The query's own closing brace must be found, or the slice below is not the query.
    expect(end).toBeGreaterThan(0)
    expect(narrow.slice(0, end)).not.toContain('grid-template-columns: minmax(0, 1fr)')
  })

  it('puts the page tools at the foot of a redraft Home in the shell, and names the platform properly', () => {
    const { data } = homeFixture('nfl', { identity: true })
    const { container } = render(<LeagueHome data={data} otherLeagueIssueCount={0} identityInShell />)
    // Nothing but the hidden title is left in the header.
    expect(container.querySelector('.af-lh-head .af-lh-headside')).toBeNull()
    const foot = container.querySelector('[data-testid=league-home-foot]')
    expect(foot).not.toBeNull()
    // 2026-11-23: in the shell "Back to home" is gone — the tab bar and sidebar carry Home.
    expect(text(foot)).not.toContain('Back to home')
    expect(foot?.querySelector('.af-lh-back')).toBeNull()
    // The foot is the last thing on the page, after the deck and the week.
    const page = container.querySelector('.af-lh')!
    expect(page.lastElementChild).toBe(foot)
    // "Imported from sleeper" read as a typo.
    expect(text(container)).not.toMatch(/from sleeper/)
    expect(text(foot)).toContain('Sleeper')
  })

  // 2026-11-13 guide: inside the shell EVERY format puts the page tools at the foot (the guide's answer
  // takes the top); outside the shell (/dashboard?league=) the header keeps them.
  it('puts the page tools at the foot in the shell for every format, and in the header outside it', () => {
    for (const opts of [{ identity: false }, { identity: true, leagueType: 'dynasty' }]) {
      const { data } = homeFixture('nfl', opts)
      const { container, unmount } = render(<LeagueHome data={data} otherLeagueIssueCount={0} identityInShell />)
      expect(container.querySelector('.af-lh-head .af-lh-headside')).toBeNull()
      expect(container.querySelector('[data-testid=league-home-foot]')).not.toBeNull()
      expect(container.querySelector('[data-testid=league-home-foot] .af-lh-back')).toBeNull()
      unmount()
      const outside = render(<LeagueHome data={data} otherLeagueIssueCount={0} />)
      expect(outside.container.querySelector('.af-lh-head .af-lh-headside .af-lh-back')).not.toBeNull()
      expect(outside.container.querySelector('[data-testid=league-home-foot]')).toBeNull()
      outside.unmount()
    }
  })

  it('identity off (and any non-redraft import) renders Home exactly as before: no deck, timeline back', () => {
    for (const opts of [{ identity: false }, { identity: true, leagueType: 'dynasty' }]) {
      const { data, redraftSport } = homeFixture('nfl', opts)
      expect(redraftSport).toBeNull()
      const { container, unmount } = render(<LeagueHome data={data} otherLeagueIssueCount={0} identityInShell />)
      expect(container.querySelector('[data-testid=redraft-home-deck]')).toBeNull()
      expect(container.querySelector('.af-lh')?.getAttribute('data-redraft')).toBeNull()
      expect(container.querySelector('.af-lh-timeline-panel')).not.toBeNull()
      unmount()
    }
  })

  it('a deck with no blocks still draws the track, and nothing else', () => {
    const { data } = homeFixture('nhl', { identity: true })
    const bare = { ...data, redraft: { ...data.redraft!, scoreBug: null, playoffRace: null, recap: null } }
    const { container } = render(<LeagueHome data={bare} otherLeagueIssueCount={0} identityInShell />)
    expect(container.querySelector('[data-testid=redraft-season-track]')).not.toBeNull()
    expect(container.querySelector('.af-lh-rd-grid')).toBeNull()
  })
})
