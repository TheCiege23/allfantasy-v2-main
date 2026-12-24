/**
 * A soccer league's tab list says Squad, Fixtures, Transfers and Table where the other sports say Roster, Matchups,
 * Trades and Standings (LeagueTabs.tsx). They open the same screens, but the phone bar and every `?view=` link look
 * for the common names, so on a phone a soccer league had no League and no Team button, and a link to its trades or
 * standings opened the matchup. Found 2026-12-24 by playing a King of the Hill season in each sport.
 */
import React from 'react'
import { fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getLeagueTabsForViewer } from '@/app/league/[leagueId]/LeagueTabs'
import { NativeLeagueWorkspace } from '@/components/league/native/NativeLeagueWorkspace'
import { resolveSportTab } from '@/lib/league/leagueTabSync'
import { nativeScreenFor } from '@/lib/league/native/lineupScreenRouting'
import { buildNativeLeagueNavigation } from '@/lib/league/nativeLeagueNavigation'

const SPORTS = ['NFL', 'NCAAF', 'NBA', 'NHL', 'MLB', 'NCAAB', 'SOCCER']
/** The tabs LeagueShell gives a league hosted here: its own few around the sport's list. */
const tabsFor = (sport: string) => [
  { id: 'native_home', label: 'League home' }, { id: 'decide', label: 'Decide' }, { id: 'trade_ideas', label: 'Trade ideas' },
  { id: 'matchup', label: 'Matchup' }, ...getLeagueTabsForViewer(sport, false), { id: 'settings', label: 'Settings' }, { id: 'news', label: 'News' },
]

function phoneBar(sport: string, onSelectTab = vi.fn()) {
  const league = { id: 'lg1', name: 'Sunday League', platform: 'allfantasy', sport, season: 2026, teamCount: 10, format: 'Redraft', scoring: 'Points', currentWeek: 7, lifecycleState: 'in_season', leagueVariant: 'king_of_the_hill' } as never
  const { container } = render(
    <NativeLeagueWorkspace native league={league} leagues={[league]} tabs={tabsFor(sport)} activeTab="matchup"
      isCommissioner={false} onSelectTab={onSelectTab} onOpenSettings={() => {}} leftPanel={null} rightPanel={null}>
      <div>tab</div>
    </NativeLeagueWorkspace>,
  )
  return [...container.querySelector('.nl-bottom-nav')!.children] as HTMLElement[]
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })))
  HTMLDialogElement.prototype.showModal ??= function () {}
  HTMLDialogElement.prototype.close ??= function () {}
})
afterEach(() => vi.unstubAllGlobals())

describe('the phone bar in every sport', () => {
  it.each(SPORTS)('%s has League, Matchup, Team, Players and More', (sport) => {
    expect(phoneBar(sport).map((el) => el.textContent)).toEqual(['League', 'Matchup', 'Team', 'Players', 'More'])
  })

  it('soccer’s League and Team buttons open the League and lineup screens', () => {
    const onSelectTab = vi.fn()
    const bar = phoneBar('SOCCER', onSelectTab)
    fireEvent.click(bar[0]!)
    fireEvent.click(bar[2]!)
    const screens = onSelectTab.mock.calls.map(([tab]) => nativeScreenFor(tab, { hosted: true, inWorkspace: true, idp: false, bestBall: false, collegeRoster: false }))
    expect(screens).toEqual(['standings', 'lineup'])
  })
})

describe('resolveSportTab', () => {
  const soccer = new Set(tabsFor('SOCCER').map((tab) => tab.id))

  it('opens the screen a link names, under the name its sport uses', () => {
    expect(resolveSportTab('standings', soccer)).toBe('table')
    expect(resolveSportTab('trades', soccer)).toBe('transfers')
    expect(resolveSportTab('roster', soccer)).toBe('team')
    expect(resolveSportTab('matchups', soccer)).toBe('matchup')
  })

  it('leaves a tab the league has alone, and one it does not have unopened', () => {
    const hoops = new Set(tabsFor('NBA').map((tab) => tab.id))
    for (const tab of ['standings', 'trades', 'roster', 'team', 'matchups', 'waivers']) expect(resolveSportTab(tab, hoops)).toBe(tab)
    // Best ball with trades closed has neither name: the link must not land on some other screen.
    expect(resolveSportTab('trades', new Set([...soccer].filter((id) => id !== 'transfers')))).toBe('trades')
    expect(resolveSportTab('commissioner', soccer)).toBe('commissioner')
  })
})

it('soccer’s Squad and Fixtures are not listed a second time under League', () => {
  const groups = buildNativeLeagueNavigation(tabsFor('SOCCER'), false, false, undefined, { draftDone: true, scheduleMade: true })
  const league = groups[0]!.items.find((item) => item.children.some((child) => child.id === 'table'))!
  expect(league.children.map((child) => child.id)).toEqual(['table'])
})
