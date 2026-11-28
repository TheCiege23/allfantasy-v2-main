/**
 * Redraft pass 7 (owner, 2026-11-28): Players & waivers (search size, phone photos, Trend up/down with counts, no
 * separate Player search), Chimmy Coaching for redraft, Trades (pending + history, Trade ideas instead of Decision
 * OS), pre-draft pick trades (open seats shown, whole draft spot), and News in the league's sport only.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildNativeLeagueNavigation } from '@/lib/league/nativeLeagueNavigation'
import { waiverAddsDropsByPlayer } from '@/lib/league/native/nativeScreenModels'
import { historyKind, historyLabel, pendingLabel } from '@/components/league/native/screens/NativeTradesScreen'
import { leagueNewsKind, urlNamesOtherSport } from '@/app/api/leagues/[leagueId]/player-news/handler'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const TABS = [
  { id: 'native_home', label: 'League home' }, { id: 'roster', label: 'My team' }, { id: 'waivers', label: 'Players & waivers' },
  { id: 'players', label: 'Players' }, { id: 'ai_coaching', label: 'Chimmy Coaching' }, { id: 'standings', label: 'Standings' },
  { id: 'trades', label: 'Trades' }, { id: 'decide', label: 'Decide' }, { id: 'trade_ideas', label: 'Trade ideas' },
  { id: 'news', label: 'News' }, { id: 'settings', label: 'Settings' },
]
const allNav = (tabs: typeof TABS) => buildNativeLeagueNavigation(tabs, false).flatMap((g) => g.items)

describe('navigation', () => {
  it('Team has no separate Player search (search is the Players & waivers bar)', () => {
    const team = allNav(TABS).find((i) => i.label === 'Team')!
    expect(team.children.map((c) => c.id)).toEqual(['roster', 'waivers', 'ai_coaching'])
  })
  it('Trade shows "Trade ideas", not "Decision OS", in a hosted league', () => {
    const trade = allNav(TABS).find((i) => i.label === 'Trade')!
    expect(trade.children.map((c) => [c.id, c.label])).toEqual([['trades', 'Trades'], ['trade_ideas', 'Trade ideas']])
  })
  it('an imported league (no trade_ideas tab) keeps what it had', () => {
    const trade = allNav(TABS.filter((t) => t.id !== 'trade_ideas' && t.id !== 'native_home')).find((i) => i.label === 'Trade')
    expect(trade?.children.some((c) => c.id === 'trade_ideas')).toBeFalsy()
  })
})

describe('Players & waivers', () => {
  it('counts adds (moves + pending claims) and drops per player for Trend up / down', () => {
    const m = waiverAddsDropsByPlayer(
      [{ addPlayerId: 'a', dropPlayerId: 'b' }, { addPlayerId: 'a', dropPlayerId: null }],
      [{ addPlayerId: 'c' }, { addPlayerId: 'a' }],
    )
    expect(m.get('a')).toEqual({ adds: 3, drops: 0 })
    expect(m.get('b')).toEqual({ adds: 0, drops: 1 })
    expect(m.get('c')).toEqual({ adds: 1, drops: 0 })
  })
  it('the search box is one line, and the phone keeps the photo', () => {
    expect(read('components/league/native/screens/native-screens.css')).toContain('.nls > .nls-search { flex: none; width: 100%; }')
    const rd = read('components/league/native/screens/redraft-native-screens.css')
    expect(rd).not.toMatch(/\[data-rd-screen=waivers\] \.nls-pcell > :first-child:not\(\.nls-pos\) \{ display: none; \}/)
  })
})

describe('Trades', () => {
  it('sorts finished trades into Accepted / Declined / Other with plain labels', () => {
    expect([historyKind('processed'), historyKind('rejected'), historyKind('expired'), historyKind('cancelled')]).toEqual(['accepted', 'declined', 'other', 'other'])
    expect([historyLabel('processed'), historyLabel('rejected'), historyLabel('vetoed')]).toEqual(['Accepted', 'Declined', 'Vetoed'])
  })
  it('says what a pending trade waits on', () => {
    expect(pendingLabel({ status: 'awaiting_votes' })).toBe('League vote')
    expect(pendingLabel({ status: 'awaiting_commissioner' })).toBe('Commissioner review')
    expect(pendingLabel({ status: 'accepted' })).toBe('Accepted · processing')
  })
  it('pre-draft: open seats listed but not choosable, and a whole-draft-spot button', () => {
    const modal = read('app/league/[leagueId]/tabs/ProposeTradeModal.tsx')
    expect(modal).toMatch(/openSeats\.map\(\(r\) => \(\s*<button[^>]*disabled/)
    expect(modal).toContain('Whole draft spot (all ${tradable.length} picks)')
  })
})

describe('News', () => {
  it('labels a story by kind', () => {
    expect(leagueNewsKind('Shohei Ohtani placed on 10-day IL with elbow inflammation', null)).toBe('injury')
    expect(leagueNewsKind('Yankees acquire reliever in trade with Rays', null)).toBe('trade')
    expect(leagueNewsKind('Rays call up top prospect', null)).toBe('roster')
    expect(leagueNewsKind('Mets release veteran pitcher', null)).toBe('signing')
  })
  it('drops a story whose article lives in another sport’s section', () => {
    expect(urlNamesOtherSport('MLB', 'https://www.espn.com/nfl/story/_/id/1/x')).toBe(true)
    expect(urlNamesOtherSport('MLB', 'https://www.espn.com/mlb/story/_/id/1/x')).toBe(false)
    expect(urlNamesOtherSport('NFL', 'https://example.com/article/123')).toBe(false)
    expect(urlNamesOtherSport('NFL', null)).toBe(false)
  })
})
