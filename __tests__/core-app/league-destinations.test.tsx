import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * One list of league destinations (lib/core-app/leagueDestinations.ts), read by the rail, the tablet
 * icon nav, the phone More sheet and the in-league tab row (2026-11-05 navigation cleanup).
 *
 * The tab row's view links are hidden inside the shell, so a view it carried that the shell does
 * not would become unreachable — the reachability test is what stops that.
 */

const nav = vi.hoisted(() => ({ router: { push: () => {}, replace: () => {}, prefetch: () => {}, refresh: () => {} } }))
vi.mock('next/navigation', () => ({
  useRouter: () => nav.router,
  usePathname: () => '/core',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/components/core-app/comms/CommsDock', () => ({ default: () => null }))
vi.mock('@/components/core-app/SyncNowButton', () => ({ default: () => null }))
vi.mock('@/components/core-app/GeoRestrictionNotice', () => ({ GeoRestrictionNotice: () => null }))
vi.mock('@/components/core-app/AfCrest', () => ({ AfCrest: () => null }))
vi.mock('@/components/MiniPlayerImg', () => ({ default: () => null }))

import AfCoreShell from '@/components/core-app/AfCoreShell'
import { LeagueTabs, OpenLeagueLink } from '@/components/core-app/LeagueTabs'
import CoreLeagueContextBar from '@/components/core-app/CoreLeagueContextBar'
import {
  LEAGUE_DESTINATION_GATES,
  NAV_SECTION_ORDER,
  NAV_SECTION_ORDER_NO_LEAGUE,
  leagueDestinationHidden,
  navSectionFor,
} from '@/lib/core-app/leagueDestinations'

afterEach(cleanup)

const LEAGUES = [{ id: 'l1', name: 'Sunday Night Redraft', platform: 'sleeper', mark: 'S' }]

/*
 * `hrefs` is the desktop rail; `reachable` adds the phone and tablet More sheet. Inside a league the rail
 * leaves the account-wide groups to the More sheet and one "All leagues" row (2026-11-15,
 * LEAGUE_RAIL_OMITTED_SECTIONS), so "can you get there" is the union of the two.
 */
function shell(props: Record<string, unknown> = {}) {
  cleanup()
  const { container, getByRole } = render(
    <AfCoreShell active="home" leagues={LEAGUES as never} syncAge={{ label: 'just now', stale: false }} syncEligibleCount={0} selectedLeagueId="l1" {...props}>
      <div>screen</div>
    </AfCoreShell>,
  )
  const rail = container.querySelector('#af-nav') as HTMLElement
  const groups = Array.from(rail.querySelectorAll('.af-nav-group')).map((g) => ({
    heading: g.querySelector('.af-nav-heading')?.textContent ?? null,
    hrefs: Array.from(g.querySelectorAll('a')).map((a) => a.getAttribute('href') ?? ''),
  }))
  fireEvent.click(getByRole('button', { name: 'More' }))
  const more = Array.from(document.querySelectorAll('.af-mobile-more a')).map((a) => a.getAttribute('href') ?? '')
  // The phone's bar: since 2026-11-24 the More sheet leaves out what the bar already shows, so a
  // phone reaches those screens here instead.
  const bar = Array.from(container.querySelectorAll('.af-tabbar a')).map((a) => a.getAttribute('href') ?? '')
  const hrefs = groups.flatMap((g) => g.hrefs)
  // Inside a league the rail is Sleeper's tabs; the open tab's screens are the links above the screen.
  const tabs = Array.from(rail.querySelectorAll('[data-league-tab]')).map((a) => a.getAttribute('data-league-tab') ?? '')
  const subtabs = Array.from(container.querySelectorAll('[data-testid=af-subtabs] a')).map((a) => a.getAttribute('href') ?? '')
  return { container, groups, hrefs, tabs, subtabs, more, bar, reachable: [...hrefs, ...more, ...bar] }
}

/**
 * Every league screen reachable inside a league: the rail's tabs, plus each tab's screens as the strip shows them.
 * One screen per tab is opened so every strip is drawn.
 */
function leagueReach(props: Record<string, unknown> = {}): string[] {
  const out = new Set<string>()
  for (const active of ['home', 'my-team', 'matchup', 'live', 'trades', 'league-settings']) {
    const { hrefs, subtabs } = shell({ ...props, active })
    for (const h of [...hrefs, ...subtabs]) out.add(h)
  }
  return [...out]
}

/** The /core path a tab-row key opens; '' is the league's own home. */
const pathOf = (key: string) => (key ? `/core/${key}?league=l1` : '/core?league=l1')

function tabRowKeys(): string[] {
  cleanup()
  const { container } = render(<LeagueTabs leagueId="l1" leagueName="Sunday Night Redraft" activeKey="home" platform="Sleeper" />)
  return Array.from(container.querySelectorAll('.af-lt-views a'))
    .map((a) => a.getAttribute('href') ?? '')
    .map((href) => href.replace(/^\/core\/?/, '').replace(/\?.*$/, ''))
}

describe('the league gates, shared by the rail and the tab row', () => {
  for (const key of ['matchup', 'week', 'standings', 'season-outlook']) {
    it(`hides ${key} only for a league measured to have no scored week`, () => {
      expect(LEAGUE_DESTINATION_GATES[key]).toBe('hasScoredWeek')
      expect(leagueDestinationHidden(key, { hasScoredWeek: false })).toBe(true)
      expect(leagueDestinationHidden(key, { hasScoredWeek: null })).toBe(false)
      expect(leagueDestinationHidden(key, { hasScoredWeek: undefined })).toBe(false)
      expect(leagueDestinationHidden(key, { hasScoredWeek: true })).toBe(false)
    })
  }

  it('hides Trades only where the import measured no trade history', () => {
    expect(leagueDestinationHidden('trades', { trades: false })).toBe(true)
    expect(leagueDestinationHidden('trades', { trades: undefined })).toBe(false)
    expect(leagueDestinationHidden('trades', { trades: true })).toBe(false)
  })

  it('hides Draft HQ only where the import measured no draft', () => {
    expect(leagueDestinationHidden('draft-hq', { draft: false })).toBe(true)
    expect(leagueDestinationHidden('draft-hq', { draft: undefined })).toBe(false)
  })

  it('never hides an ungated view, and hides nothing with no capabilities read', () => {
    for (const key of ['my-team', 'waivers', 'schedule', 'moves', 'players', 'war-room', 'live']) {
      expect(leagueDestinationHidden(key, { hasScoredWeek: false, trades: false, draft: false })).toBe(false)
    }
    expect(leagueDestinationHidden('matchup', null)).toBe(false)
  })
})

describe('Sleeper keeper navigation on the desktop rail and phone', () => {
  it('puts Keepers first and leaves Draft available during the selection window', () => {
    const { hrefs, tabs, bar, more } = shell({ active: 'keepers', sleeperKeeperLanding: 'keepers' })
    expect(tabs.slice(0, 2)).toEqual(['keepers', 'draft'])
    expect(hrefs).toContain('/core/keepers?league=l1')
    expect(hrefs).toContain('/core/draft-hq?league=l1')
    expect(hrefs).toContain('/core?league=l1&view=overview')
    expect(bar).toContain('/core/keepers?league=l1')
    expect(more).toContain('/core/draft-hq?league=l1')
  })

  it('shows Draft before the draft even if the import has yet to record picks', () => {
    const { tabs, bar } = shell({ active: 'draft-hq', sleeperKeeperLanding: 'draft-hq', importCapabilities: { draft: false } })
    expect(tabs[0]).toBe('draft')
    expect(tabs).not.toContain('keepers')
    expect(bar).toContain('/core/draft-hq?league=l1')
  })

  it('shows Matchup and hides Draft HQ from the league navigation after the draft', () => {
    const { tabs, bar, subtabs, reachable } = shell({ active: 'home', sleeperKeeperLanding: 'matchup', leagueHasScoredWeek: false })
    expect(tabs[0]).toBe('matchup')
    expect(bar).toContain('/core/matchup?league=l1')
    expect([...subtabs, ...reachable]).not.toContain('/core/draft-hq?league=l1')
  })
})

describe('the rail, grouped by job', () => {
  it('inside a league: the Sleeper tabs, then one All leagues row', () => {
    const { groups, tabs } = shell()
    expect(tabs).toEqual(['matchup', 'team', 'league', 'trade', 'settings'])
    expect(groups.map((g) => g.heading).filter(Boolean)).toEqual([])
    expect(groups.at(-1)!.hrefs).toEqual(['/core?view=all&scope=all'])
  })

  it('with no league: … All leagues · Manage, and no exit row', () => {
    const { groups } = shell({ selectedLeagueId: null })
    const headings = groups.map((g) => g.heading).filter(Boolean)
    expect(headings.slice(-2)).toEqual(['All leagues', 'Manage'])
    expect(groups.flatMap((g) => g.hrefs)).not.toContain('/core?view=all&scope=all')
  })

  it('puts each league view under its tab, carrying the league', () => {
    // Each tab links to its first screen; the strip above a tab's screen lists all of them.
    expect(shell().groups[0]!.hrefs).toEqual(['/core/matchup?league=l1', '/core/my-team?league=l1', '/core?league=l1', '/core/trades?league=l1', '/core/league-settings?league=l1'])
    expect(shell({ active: 'live' }).subtabs).toEqual(['/core/matchup?league=l1', '/core/live?league=l1', '/core/schedule?league=l1', '/core/war-room?league=l1'])
    expect(shell({ active: 'waivers' }).subtabs).toEqual(['/core/my-team?league=l1', '/core/waivers?league=l1', '/core/players?league=l1'])
    expect(shell({ active: 'standings' }).subtabs).toEqual(['/core?league=l1', '/core/standings?league=l1', '/core/draft-hq?league=l1'])
    // No Moves (2026-11-14): it folded into Trades.
    expect(shell({ active: 'trades' }).subtabs).toEqual(['/core/trades?league=l1', '/core/season-outlook?league=l1'])
  })

  it('shows Defense Hub under Team for an IDP league only', () => {
    expect(shell({ hasIdpDefense: true, active: 'my-team' }).subtabs).toContain('/core/defense-hub?league=l1')
    expect(leagueReach({ hasIdpDefense: false }).some((h) => h.startsWith('/core/defense-hub'))).toBe(false)
    expect(navSectionFor('defense-hub')).toBe('plan')
  })

  it('adds Commissioner under Settings only for someone who runs a league', () => {
    expect(leagueReach().some((h) => h.startsWith('/core/commissioner'))).toBe(false)
    expect(shell({ commissionerCount: 2, active: 'league-settings' }).subtabs).toEqual(['/core/league-settings?league=l1', '/core/commissioner?league=l1'])
  })

  it('applies the shared gates in the rail too — Draft HQ included', () => {
    const hrefs = leagueReach({ leagueHasScoredWeek: false, importCapabilities: { trades: false, draft: false } })
    for (const key of ['matchup', 'standings', 'season-outlook', 'trades', 'draft-hq']) {
      expect(hrefs.some((h) => h.startsWith(`/core/${key}`))).toBe(false)
    }
    expect(hrefs).toContain('/core/schedule?league=l1')
  })

  it('offers Schedule and Moves only with a league held', () => {
    const { hrefs } = shell({ selectedLeagueId: null })
    expect(hrefs.some((h) => h.startsWith('/core/schedule') || h.startsWith('/core/moves'))).toBe(false)
  })

  /* 2026-11-12: each no-league board repeated Your week or Season Outlook, so these need a league. */
  it('offers My team, Waivers, Matchup, Standings and War Room only with a league held', () => {
    const { hrefs } = shell({ selectedLeagueId: null })
    for (const key of ['my-team', 'waivers', 'matchup', 'standings', 'war-room']) {
      expect(hrefs.some((h) => h.startsWith(`/core/${key}`))).toBe(false)
    }
    expect(hrefs).toContain('/core/week')
    expect(hrefs).toContain('/core/season-outlook')
    // ...and every one of them is back once a league is held.
    const held = leagueReach()
    for (const key of ['my-team', 'waivers', 'matchup', 'standings', 'war-room']) {
      expect(held).toContain(`/core/${key}?league=l1`)
    }
  })

  /* 2026-11-12: Portfolio is the second view behind My Leagues, not an entry of its own. */
  it('has one My Leagues entry and no Portfolio entry, with or without a league', () => {
    // Inside a league My Leagues is in the More sheet, not the rail (2026-11-15).
    for (const selectedLeagueId of ['l1', null]) {
      const { hrefs, more } = shell({ selectedLeagueId })
      const where = selectedLeagueId ? more : hrefs
      expect(where.filter((h) => h.startsWith('/core/leagues'))).toEqual(['/core/leagues'])
      expect([...hrefs, ...more].some((h) => h.startsWith('/core/portfolio'))).toBe(false)
    }
    expect(shell().hrefs.some((h) => h.startsWith('/core/leagues'))).toBe(false)
  })

  /* 2026-11-12: Tools' links moved to the screens they belong to (lib/core-app/moreTools.ts). */
  it('has no Tools entry, with or without a league', () => {
    for (const selectedLeagueId of ['l1', null]) {
      const { hrefs } = shell({ selectedLeagueId, isAdmin: true })
      expect(hrefs.some((h) => h.startsWith('/core/tools'))).toBe(false)
    }
  })

  it('lights My Leagues on the Portfolio screen', () => {
    const { container } = shell({ selectedLeagueId: null, active: 'portfolio' })
    const lit = Array.from(container.querySelectorAll('#af-nav a[aria-current="page"]')).map((a) => a.getAttribute('href'))
    expect(lit).toEqual(['/core/leagues'])
  })

  it('regroups the rail with no league: Your week leads This week, and there is no League group', () => {
    const { groups } = shell({ selectedLeagueId: null })
    expect(groups.map((g) => g.heading).filter(Boolean)).toEqual(['This week', 'Plan ahead', 'All leagues', 'Manage'])
    const group = (h: string) => groups.find((g) => g.heading === h)!.hrefs
    expect(group('This week')).toEqual(['/core/week', '/core/live', '/core/trades'])
    expect(group('Plan ahead')).toEqual(['/core/season-outlook', '/core/players', '/core/draft-hq'])
  })

  it('the Clubhouse is a desktop rail link, under All leagues beside Find a League', () => {
    const { groups } = shell({ selectedLeagueId: null })
    const all = groups.find((g) => g.heading === 'All leagues')!.hrefs
    expect(all).toContain('/clubhouse')
    expect(all.indexOf('/clubhouse')).toBe(all.indexOf('/find-league') + 1)
  })

  it('every key named in a no-league rail group renders with no league, and none lands in a trailing group', () => {
    const { groups } = shell({ selectedLeagueId: null, commissionerCount: 1, isAdmin: true })
    const rendered = new Set(groups.flatMap((g) => g.hrefs).map((h) => h.replace(/^\/core\/?/, '').replace(/\?.*$/, '')))
    const conditional = new Set(['devy', 'brackets', 'find-league', 'clubhouse', 'my-leagues', 'settings', 'plans', 'admin', 'home'])
    for (const section of NAV_SECTION_ORDER_NO_LEAGUE) {
      for (const key of section.keys) if (!conditional.has(key)) expect(rendered.has(key)).toBe(true)
    }
    // A trailing unheaded group after Manage means some key was placed in neither list.
    expect(groups[groups.length - 1]!.heading).not.toBeNull()
  })
})

describe('nothing the tab row carried became unreachable', () => {
  it('every tab-row view is a rail link — and so a phone bar or More sheet link too', () => {
    const keys = tabRowKeys()
    expect(keys.length).toBeGreaterThan(10)
    const { reachable } = shell()
    for (const key of keys) {
      // The tab row's Overview is the league's home; the rail's Home carries the league the same way.
      expect(reachable).toContain(pathOf(key))
    }
  })

  it('every key named in a rail group is one the shell actually renders somewhere', () => {
    const { reachable } = shell({ hasIdpDefense: true, commissionerCount: 1, isAdmin: true })
    const keeperLinks = shell({ active: 'keepers', sleeperKeeperLanding: 'keepers' }).reachable
    const rendered = new Set([...reachable, ...keeperLinks].map((h) => h.replace(/^\/core\/?/, '').replace(/\?.*$/, '')))
    const conditional = new Set(['devy', 'devy-league', 'brackets', 'find-league', 'clubhouse', 'my-leagues', 'settings', 'plans', 'admin', 'home'])
    for (const section of NAV_SECTION_ORDER) {
      for (const key of section.keys) if (!conditional.has(key)) expect(rendered.has(key)).toBe(true)
    }
  })
})

describe('Open League moves into the context bar when the bar is drawn', () => {
  it('the tab row omits its own pill when told the bar carries it, and keeps it otherwise', () => {
    cleanup()
    const own = render(<LeagueTabs leagueId="l1" leagueName="L" activeKey="my-team" platform="Sleeper" />)
    expect(own.container.querySelectorAll('.af-lt-workspace-open')).toHaveLength(1)
    cleanup()
    const elsewhere = render(<LeagueTabs leagueId="l1" leagueName="L" activeKey="my-team" platform="Sleeper" workspaceLinkElsewhere />)
    expect(elsewhere.container.querySelectorAll('.af-lt-workspace-open')).toHaveLength(0)
  })

  it('the context bar draws the link it is handed, to the league workspace', () => {
    cleanup()
    const { container } = render(
      <CoreLeagueContextBar
        leagueId="l1"
        leagueName="Its gonna be Maye 26"
        platform="sleeper"
        syncLabel="just now"
        syncStale={false}
        gameDayActive={false}
        surface={'my-team' as never}
        workspaceLink={<OpenLeagueLink leagueId="l1" platform="Sleeper" />}
      />,
    )
    const link = container.querySelector('.af-lctx .af-lt-workspace-open')
    expect(link?.getAttribute('href')).toBe('/league/l1')
  })
})
