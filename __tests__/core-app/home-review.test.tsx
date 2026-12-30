import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, fireEvent } from '@testing-library/react'
import { LeagueTaskContext, RoleOverview } from '@/components/core-app/RoleOverview'
import { HomeGlance } from '@/components/core-app/home/HomeGlance'
import { ChimmyBriefing, HomeRunSignals } from '@/components/core-app/home/ChimmyBriefing'
import type { HomeLoads } from '@/components/core-app/home/HomeCards'
import { buildHomeGlance } from '@/lib/core-app/homeGlance'
import { applyHomeScope, parseHomeScope } from '@/lib/core-app/homeScope'
import * as language from '@/components/i18n/LanguageProviderClient'
import { runSignals, nextRunSignal, weeklyCheck } from '@/lib/core-app/homeReview'
import { currentSleeperRoster } from '@/lib/core-app/currentSleeperRoster'
import type { CoreIssue } from '@/lib/core-app/outstandingIssues'
import type { Dash34League } from '@/components/core-app/screens/Dashboard34'

const get = vi.hoisted(() => vi.fn())
vi.mock('@/lib/trade-intel/sleeperTradeSync', () => ({ sleeperGet: get }))
vi.mock('@/components/core-app/screens/TriageBestAdd', () => ({ TriageFreeAgentCta: () => null }))
const now = Date.parse('2026-12-17T15:00:00Z')
const league = (id: string, run = false, week: number | null = 15, hours = 2) => ({
  id, name: id, platform: 'sleeper', isCommissioner: run, href: '/core?league=' + id,
  lineupVerification: { source: 'Sleeper', checkedAt: new Date(now - hours * 3600000).toISOString(), week, slots: [] },
}) as Dash34League
const leagues = [league('team'), league('run/a', true, 14, 25), league('run/b', true, null)]
const rows = buildHomeGlance(leagues).set.map(g => g.league)
const issues = [
  { leagueId: 'team', parts: { kind: 'stale' } },
  { leagueId: null, parts: { kind: 'stale-aggregate' } },
  { leagueId: 'run/a', parts: { kind: 'empty-slot' } },
  { leagueId: 'run/a', parts: { kind: 'stale', lastReadAgo: '2d' } },
  { leagueId: 'run/b', parts: { kind: 'draft-upcoming', at: '2026-12-17T18:00:00Z' } },
] as CoreIssue[]
const loads = { issues: Promise.resolve(issues), dash34: Promise.resolve({ allLeagues: leagues }) } as HomeLoads
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); vi.useRealTimers(); vi.restoreAllMocks(); get.mockReset() })

it('card off streams the fallback even for an eliminated commissioner, card on leaves the queue in charge', () => {
  const renderBrief = (off: boolean) => ChimmyBriefing({ loads, names: new Map(), language: 'en', now: new Date(now), isHidden: k => off && k === 'commish' })
  expect(renderBrief(true).props.children[0].props.children.type).toBe(HomeRunSignals)
  expect(renderBrief(false).props.children[0]).toBe(false)
})
it('applies saved filters and publishes only run leagues with the card off, never personal alerts', async () => {
  const publish = vi.fn()
  // The viewer's own zone, not the test machine's (CI runs in UTC).
  const real = Intl.DateTimeFormat.prototype.resolvedOptions
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockImplementation(function (this: Intl.DateTimeFormat) { return { ...real.call(this), timeZone: 'America/Chicago' } })
  localStorage.setItem('af-league-view:qa', JSON.stringify({ current: { rail: 'commissioner' } }))
  render(<LeagueTaskContext.Provider value={publish}>
    <HomeGlance glance={buildHomeGlance(leagues)} viewerId="qa" nowMs={now} leagueCount={3}
      streakDays={null} briefing={await HomeRunSignals({ loads })} />
  </LeagueTaskContext.Provider>)
  expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ leagueId: 'run/b', fallback: true }))
  expect(screen.getByText('0 read in 24h · 1 over 24h · 1 unknown')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'All' }))
  expect(screen.getByText('1 read in 24h · 1 over 24h · 1 unknown')).toBeTruthy()
  expect(screen.getByText('Weekly starters unknown')).toBeTruthy()
  expect(screen.getByText(/Week 14 · Over 24h old/)).toBeTruthy()
  expect(screen.getByText(/Week 15 · Read/)).toBeTruthy()
  expect(screen.queryByText(/Scores available/)).toBeNull()
  expect(document.body.textContent).toMatch(/Week 15 · Read Dec 17, 7:00.AM CST/)
  cleanup()
  expect(publish).toHaveBeenLastCalledWith(null)
})
it('skips unassigned, expired, off-filter and non-commissioner work', () => {
  const signals = runSignals(issues, leagues)
  expect(signals).toHaveLength(2)
  expect(nextRunSignal(signals, rows, now)?.signal.kind).toBe('draft')
  expect(nextRunSignal(signals, rows, now + 4 * 3600000)?.signal.kind).toBe('stale')
  expect(nextRunSignal(signals, rows.slice(0, 1), now)).toBeUndefined()
  expect(runSignals(issues, [leagues[0]])).toEqual([])
  expect(runSignals([{ leagueId: 'run/b', parts: { kind: 'stale', lastReadAgo: null } } as CoreIssue], leagues)[0].kind).toBe('unknown')
})
it('suppresses unavailable or last-known fallback data', async () => {
  expect(await HomeRunSignals({ loads: { ...loads, issues: Promise.reject(new Error('offline')) } })).toBeNull()
  expect(await HomeRunSignals({ loads: { ...loads, dash34: Promise.resolve({ allLeagues: leagues, summary: {source:'last-known'} }) as HomeLoads['dash34'] } })).toBeNull()
})
it('does not auto-open management or expose a league task to a manager', () => {
  const task = { fallback: true, title: 'Review sync', severity: 'warn' as const, leagueName: 'run/a', leagueId: 'run/a', action: null }
  const view = (list: Dash34League[]) => <RoleOverview leagues={list} hasReviews={false} viewer="qa" task={task}>{null}</RoleOverview>
  const r = render(view(leagues))
  expect(screen.queryByText('Review sync')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /Manage leagues/ }))
  expect(screen.getByText('Review sync')).toBeTruthy()
  r.rerender(view([leagues[0]]))
  expect(screen.queryByText('Review sync')).toBeNull()
})
it.each([
  ['en', 'Manage leagues', 'My teams', '2 leagues you run in this Home view'],
  ['es', 'Gestionar ligas', 'Mis equipos', '2 ligas que administras en esta vista de Inicio'],
] as const)('labels only the commissioner subset of the current Home scope (%s)', (lang, manage, teams, count) => {
  const locale = vi.spyOn(language, 'useOptionalLanguage').mockReturnValue({ ...language.defaultLanguageValue, language: lang })
  try {
    const all = [...leagues, league('outside', true)]
    const view = (favorites: string[]) => (
      <RoleOverview viewer="qa" hasReviews task={null} homeScope="fav"
        leagues={applyHomeScope(all, parseHomeScope('fav'), new Set(favorites))}>
        <span>Personal alerts</span>
      </RoleOverview>
    )
    const mixed = ['team', 'run/a', 'run/b']
    const r = render(view(mixed))
    expect(screen.queryByText(count)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: manage }))
    expect(screen.getByText(count)).toBeVisible()
    expect(screen.getByRole('link')).toHaveAttribute('href', '/core/commissioner')
    fireEvent.click(screen.getByRole('button', { name: teams }))
    expect(screen.getByText('Personal alerts')).toBeVisible()
    expect(screen.queryByText(count)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: manage }))
    r.rerender(view(['run/a']))
    expect(screen.queryByText(count)).toBeNull()
    expect(screen.getByText('run/a')).toBeVisible()
    expect(screen.getByRole('link')).toHaveAttribute('href', '/core/commissioner?league=run%2Fa')
    r.rerender(view(['team']))
    expect(screen.queryByRole('group')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.getByText('Personal alerts')).toBeVisible()
  } finally {
    locale.mockRestore()
  }
})
it('restores the saved role on remount without leaking it to another viewer or a manager-only list', () => {
  const view = (viewer: string, list = leagues) => (
    <RoleOverview leagues={list} hasReviews viewer={viewer} task={null}>{null}</RoleOverview>
  )
  const initial = render(view('qa'))
  fireEvent.click(screen.getByRole('button', { name: /Manage leagues/ }))
  initial.unmount()
  const next = render(view('qa'))
  expect(screen.getByRole('button', { name: /Manage leagues/ })).toHaveAttribute('aria-pressed', 'true')
  next.rerender(view('other'))
  expect(screen.getByRole('button', { name: /My teams/ })).toHaveAttribute('aria-pressed', 'true')
  next.rerender(view('qa', [leagues[0]]))
  expect(screen.queryByRole('button', { name: /Manage leagues/ })).toBeNull()
  next.rerender(view('qa'))
  expect(screen.getByRole('button', { name: /Manage leagues/ })).toHaveAttribute('aria-pressed', 'true')
})

it('uses the recorded Sleeper week only, rejects malformed data and distinguishes the roster age boundary', () => {
  for (const [week, hours] of [[54, 0], [0, 1], [1, -1], [1.5, 2]]) {
    expect(weeklyCheck(buildHomeGlance([league('x', false, week, hours)]).set[0].league, now)).toBeNull()
  }
  expect(weeklyCheck({ ...rows[0], lineupCheck: { week: 15, checkedAt: 'invalid' } }, now)).toBeNull()
  expect(weeklyCheck({ ...rows[0], lineupCheck: undefined }, now)).toBeNull()
  expect(weeklyCheck(rows[0], now + 22 * 3600000)?.stale).toBe(false)
  expect(weeklyCheck(rows[0], now + 22 * 3600000 + 1)?.stale).toBe(true)
})
it('records the app read time for Sleeper weekly starters, including an empty slot, without evaluating the lineup', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(now)
  let status = 'in_season'
  let match = true
  get.mockImplementation(async (path: string) => path.endsWith('/rosters')
    ? [{ roster_id: 2, owner_id: 'me', players: ['A'], starters: ['A'] }]
    : path.endsWith('/matchups/15') ? match ? [{ roster_id: 2, starters: [null] }] : null
      : { status, settings: { leg: 15 } })
  const read = () => currentSleeperRoster('test', { platformUserId: 'me' })
  expect(await read()).toMatchObject({ starters: ['0'], verification: { source: 'Sleeper', week: 15, checkedAt: new Date(now).toISOString() } })
  match = false
  expect(await read()).toBeNull()
  status = 'pre_draft'
  expect((await read())?.verification.week).toBeNull()
})

it('leads with the scoped commissioner task and keeps team work reachable', () => {
  const task = { title: 'Review a trade', severity: 'bad' as const, leagueName: 'run/a', leagueId: 'run/a',
    action: { href: '/core/commissioner?league=run%2Fa', label: 'Review trade', external: false } }
  render(<RoleOverview viewer="priority" leagues={leagues} task={task} hasReviews feature={<span>League detail</span>}>
    <span>Team decisions</span>
  </RoleOverview>)
  const title = screen.getByRole('heading', { name: task.title })
  expect(title.compareDocumentPosition(screen.getByText('League detail')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(screen.getByText('2 leagues you run in this Home view')).toBeVisible()
  expect(screen.getByText('run/a')).toBeVisible()
  expect(screen.getByRole('link', { name: /Review trade/ })).toHaveAttribute('href', task.action.href)
  fireEvent.click(screen.getByRole('button', { name: 'My teams' }))
  expect(screen.getByText('Team decisions')).toBeVisible()
  expect(screen.queryByText(task.title)).toBeNull()
})
