import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import type { ReactNode } from 'react'

const lang = vi.hoisted(() => ({ value: 'en' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => ({ language: lang.value }) }))
vi.mock('@/components/notifications/GameDayAlertsBanner', () => ({ GameDayAlertsBanner: () => <div data-testid="alerts" /> }))

import { HomeToday, type HomeTodayProps } from '@/components/core-app/home/HomeToday'
import { HomeFoot } from '@/components/core-app/home/HomeMore'
import { HomeStart } from '@/components/core-app/home/HomeStart'
import { HomeReadFailure } from '@/components/core-app/home/HomePanels'
import { PlayoffBrackets } from '@/components/core-app/PlayoffPositionLabel'
import { buildHomeGlance } from '@/lib/core-app/homeGlance'
import type { HomeGame } from '@/lib/core-app/homeToday'
import type { LeagueListRanks } from '@/lib/core-app/leagueListRank'
import type { LineupFix } from '@/lib/core-app/lineupFixes'
import type { Dash34League } from '@/components/core-app/screens/Dashboard34'

/* The /core home as the reader sees it (owner's approved design, 2026-12-30): one number, one button, every league once. */

const NOW = Date.parse('2027-01-03T14:40:00Z')
const LOCK = '2027-01-03T18:00:00Z'
const league = (id: string, over: Partial<Dash34League> = {}): Dash34League =>
  ({ id, name: `League ${id}`, platform: 'sleeper', sport: 'NFL', href: `/core?league=${id}`, stage: 'season',
    lineupVerification: { source: 'Sleeper', checkedAt: new Date(NOW - 3_600_000).toISOString(), week: 17, slots: [] }, ...over }) as Dash34League
const swap = (over: Partial<LineupFix> = {}): LineupFix => ({
  kind: 'out', slot: 'SUPER_FLEX', slide: null, benchEmpty: false, lockAt: LOCK,
  sit: { name: 'Malik Willis', position: 'QB', team: 'MIA', imageUrl: null, status: 'Out' },
  start: { name: 'Darnell Washington', position: 'TE', team: 'PIT', imageUrl: null, points: 9.2 },
  ...over,
})
const broken = (id: string, fix: Partial<LineupFix> = {}, over: Partial<Dash34League> = {}) =>
  league(id, { hurtStarters: 1, fixes: [swap(fix)], fixHref: `https://sleeper.com/leagues/${id}`, ...over })
const spread = (points: number) => ({ all: { points, variance: 340 }, left: null })
const game = (you: number, them: number, over: Partial<HomeGame> = {}): HomeGame =>
  ({ opponent: 'Gridlock', scored: false, week: 17, you: { score: 0, spread: spread(you) }, them: { score: 0, spread: spread(them) }, ...over })

const home = (leagues: Dash34League[], over: Partial<HomeTodayProps> = {}, titles: string[] = []) => (
  <PlayoffBrackets.Provider value={Object.fromEntries(titles.map((id) => [id, 'contention' as const]))}>
    <HomeToday glance={buildHomeGlance(leagues, NOW)} nowMs={NOW} leagueCount={leagues.length} {...over} />
  </PlayoffBrackets.Provider>
)
/** Reads the promises too: the win chances stream in after the first paint. */
const show = async (view: ReactNode) => {
  let r!: ReturnType<typeof render>
  await act(async () => { r = render(view) })
  return r
}
const title = () => screen.getByRole('heading', { level: 1 })
const main = () => screen.getByTestId('home-glance-primary')

beforeEach(() => {
  lang.value = 'en'
  localStorage.clear()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  // The reader's own zone, not the test machine's (CI runs in UTC).
  const real = Intl.DateTimeFormat.prototype.resolvedOptions
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockImplementation(function (this: Intl.DateTimeFormat) { return { ...real.call(this), timeZone: 'America/New_York' } })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers() })

describe('something to fix', () => {
  it('calls no league fine that it could not check, or that only its own platform can vouch for', async () => {
    const unread = { lineupVerification: null } as Partial<Dash34League>
    await show(home([broken('a'), league('b'), league('old', unread)]))
    expect(document.body.textContent).not.toMatch(/are fine|is fine|nothing to fix/i)
    expect(screen.getByText(/We could not check 1 league today\./)).toBeTruthy()
    cleanup()
    await show(home([broken('a'), league('b'), league('c', { platform: 'espn' })]))
    expect(screen.getByText('The first one locks at 1:00 PM EST, in 3h 20m. We see nothing to fix in your other 2 leagues.')).toBeTruthy()
    cleanup()
    // A finished league has no lineup to check, so an old one says nothing.
    await show(home([broken('a'), league('b'), league('done', { ...unread, survival: { guillotine: true, inSeason: true, eliminated: true } } as Partial<Dash34League>)]))
    expect(document.body.textContent).not.toContain('could not check')
    expect(screen.getByText(/Your other league is fine\./)).toBeTruthy()
  })

  it('says how many, when the first one locks, who to sit, who to start, and offers one button', async () => {
    await show(home([broken('a'), league('b'), league('c')], { fixGames: Promise.resolve({ a: game(100, 104) }) }, ['a']))
    expect(title()).toHaveTextContent('1 lineup to fix')
    expect(screen.getByText('The first one locks at 1:00 PM EST, in 3h 20m. Your other 2 leagues are fine.')).toBeTruthy()
    const card = screen.getByTestId('home-fix')
    for (const text of ['League a title game', 'Locks 1:00 PM', 'Sit Malik Willis', 'QB, MIA. Out this week', 'Start Darnell Washington', 'TE, PIT. On your bench', '9.2']) {
      expect(within(card).getByText(text)).toBeTruthy()
    }
    // The chance moves up with the swap, and a screen reader hears both numbers.
    const [, from, to] = within(card).getByRole('img', { name: /Your chance to win goes from/ }).getAttribute('aria-label')!.match(/from (\d+) percent to (\d+) percent/)!
    expect(Number(to)).toBeGreaterThan(Number(from))
    expect(screen.getAllByTestId('home-glance-primary')).toHaveLength(1)
    expect(main()).toHaveTextContent('Set lineup in Sleeper')
    expect(main()).toHaveAttribute('href', 'https://sleeper.com/leagues/a')
    expect(main()).toHaveAttribute('rel', expect.stringContaining('noopener'))
  })

  it('an AllFantasy lineup is set here, in the same tab', async () => {
    await show(home([broken('a', {}, { platform: 'allfantasy', fixHref: '/core/my-team?league=a' })]))
    expect(main()).toHaveTextContent('Set lineup')
    expect(main()).toHaveAttribute('href', '/core/my-team?league=a')
    expect(main()).not.toHaveAttribute('target')
  })

  it('nobody on the bench fits: the button finds a free agent instead', async () => {
    await show(home([broken('West & East', { kind: 'empty', sit: null, start: null, benchEmpty: true }, { hurtStarters: 0, emptyStarters: 1 })]))
    expect(screen.getByText('Your SUPERFLEX spot is empty')).toBeTruthy()
    expect(screen.getByText('Nobody on your bench fits this spot.')).toBeTruthy()
    expect(main()).toHaveTextContent('Find a free agent')
    expect(main()).toHaveAttribute('href', '/core/waivers?league=West%20%26%20East')
  })

  it('makes no promise it cannot back: no swap named, no lock on file, no chance', async () => {
    await show(home([league('a', { hurtStarters: 2, platform: 'espn' })]))
    expect(title()).toHaveTextContent('1 lineup to fix')
    expect(screen.getByTestId('home-fix')).toHaveTextContent('2 starters are out')
    expect(document.body.textContent).not.toMatch(/locks|%|Start /i)
    expect(main()).toHaveAttribute('href', '/core/my-team?league=a')
  })

  it('writes the time in Eastern on the server and in the viewer’s own zone on their screen, never UTC', async () => {
    const view = home([broken('a')])
    expect(renderToString(view)).toMatch(/locks at 1:00.PM EST/)
    vi.mocked(Intl.DateTimeFormat.prototype.resolvedOptions).mockImplementation(() => ({ timeZone: 'America/Los_Angeles' }) as Intl.ResolvedDateTimeFormatOptions)
    await show(view)
    expect(document.body.textContent).toMatch(/locks at 10:00.AM PST/)
    expect(document.body.textContent).not.toContain('UTC')
  })

  it('the other broken lineups are one tap each, and a long list folds', async () => {
    const many = Array.from({ length: 12 }, (_, i) => broken(`n${i}`, i ? { kind: 'empty', slot: 'RB', sit: null } : {}, i ? { hurtStarters: 0, emptyStarters: 1 } : {}))
    await show(home([...many, ...Array.from({ length: 20 }, (_, i) => league(`s${i}`))]))
    expect(title()).toHaveTextContent('12 lineups to fix')
    const needs = screen.getByTestId('home-glance-needs')
    expect(needs.querySelectorAll('a')).toHaveLength(11)
    const fold = needs.querySelector('details')!
    expect(fold.open).toBe(false)
    expect(fold.querySelector('summary')).toHaveTextContent('Show 7 more')
    expect(fold.querySelectorAll('a')).toHaveLength(7)
    const row = needs.querySelector('a')!
    expect(row).toHaveTextContent('Your RB spot is emptyStart Darnell Washington, +9.2 points')
    // The rest of the leagues are a short list with the way to all of them.
    const set = screen.getByTestId('home-glance-set')
    expect(set.querySelectorAll('li')).toHaveLength(5)
    expect(within(set).getByRole('link', { name: 'See all 20' })).toHaveAttribute('href', '/core/leagues')
  })

  it('a short list never folds', async () => {
    await show(home(Array.from({ length: 6 }, (_, i) => broken(`n${i}`))))
    expect(screen.getByTestId('home-glance-needs').querySelector('details')).toBeNull()
  })

  it('a trade offer in the same league is said on its card, not in a second row', async () => {
    await show(home([broken('a')], { feed: { pendingOffers: Promise.resolve([{ id: 'a', count: 2, expiresAt: null }]) } as never }))
    expect(within(screen.getByTestId('home-fix')).getByRole('link', { name: 'You also have 2 trade offers here.' })).toHaveAttribute('href', '/core/trades?league=a')
    expect(screen.queryByTestId('home-waiting')).toBeNull()
  })
})

describe('only questionable starters', () => {
  it('asks for a look, not a fix', async () => {
    await show(home([league('q', { name: 'Beta Zombie', chips: [{ label: '1 STARTER FLAGGED', tone: 'warn' }] })]))
    expect(title()).toHaveTextContent('1 lineup to check')
    expect(screen.getByText('Nobody is out. These starters might not play.')).toBeTruthy()
    expect(main()).toHaveTextContent('Check this lineup')
    expect(main()).toHaveAttribute('href', '/core/my-team?league=q')
  })
})

describe('nothing to change', () => {
  it('is All set, with title games by best chance and the likely number of wins', async () => {
    const games = Promise.resolve({ low: game(95, 110), high: game(115, 100), other: game(100, 100) })
    const { container } = await show(home([league('low'), league('high'), league('other')], { games, championshipWeek: true, nextLock: LOCK }, ['low', 'high']))
    expect(title()).toHaveTextContent('All set')
    expect(title()).toHaveAttribute('data-set', 'true')
    expect(screen.getByText('Sunday, January 3. Championship week')).toBeTruthy()
    expect(screen.getByText('Every starter you have is playing. The next game starts today at 1:00 PM EST.')).toBeTruthy()
    expect([...screen.getByTestId('home-titles').querySelectorAll('[data-league-id]')].map((a) => a.getAttribute('data-league-id'))).toEqual(['high', 'low'])
    expect(screen.getByTestId('home-glance-set')).toHaveTextContent('Your other games this week')
    expect(container.textContent).toMatch(/Most likely this week: \d or \d wins\./)
    expect(screen.queryByTestId('home-glance-primary')).toBeNull()
  })

  it('promises only what it read: another platform, or lineups not read today', async () => {
    await show(home([league('a'), league('b', { platform: 'espn' })]))
    expect(screen.getByText('No starter we can see is out.')).toBeTruthy()
    cleanup()
    await show(home([league('a'), league('old', { lineupVerification: null } as Partial<Dash34League>)]))
    expect(screen.getByText(/We could not check 1 league today\./)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Refresh' })).toHaveAttribute('href', '/core/sync')
    expect(document.body.textContent).not.toContain('Every starter you have is playing')
  })

  it('a live draft leads', async () => {
    await show(home([league('d', { priority: 'draft', href: '/draft/d1' }), league('a')]))
    expect(title()).toHaveTextContent('Your draft is live')
    expect(title()).not.toHaveAttribute('data-set')
    expect(main()).toHaveAttribute('href', '/draft/d1')
  })

  it('an offer waiting is not "All set": the lineups are, and the offer leads', async () => {
    const feed = { pendingOffers: Promise.resolve([{ id: 'a', count: 1, expiresAt: Date.parse('2027-01-04T01:00:00Z') }]) } as never
    await show(home([league('a'), league('b')], { feed }))
    expect(title()).toHaveTextContent('Your lineups are set')
    expect(screen.getByTestId('home-next')).toHaveTextContent('League a1 trade offerYou have until today at 8:00 PM EST')
    expect(main()).toHaveTextContent('See the offer')
    expect(main()).toHaveAttribute('href', '/core/trades?league=a')
  })

  it('waiver claims already in are news, not work: still All set, with no button', async () => {
    const feed = { waiverWindows: Promise.resolve([{ id: 'a', claims: 2, runAt: Date.parse('2027-01-06T08:00:00Z') }]) } as never
    await show(home([league('a'), league('b')], { feed }))
    expect(title()).toHaveTextContent('All set')
    expect(screen.getByTestId('home-waiting')).toHaveTextContent('Also this week2 waiver claims are inWaivers run Wednesday at 3:00 AM EST')
    expect(screen.queryByTestId('home-glance-primary')).toBeNull()
  })

  it('a hole nobody healthy can fill leads to free agents', async () => {
    await show(home([league('West & East', { needsWaivers: true, bestBallMissing: ['TE'] })]))
    expect(screen.getByTestId('home-next')).toHaveTextContent('Pick up a TE')
    expect(main()).toHaveAttribute('href', '/core/waivers?league=West%20%26%20East')
  })

  it('remembers the chance a lineup had while it was broken: "Was 45%"', async () => {
    const before = await show(home([broken('a')], { fixGames: Promise.resolve({ a: game(100, 105) }) }))
    expect(JSON.parse(localStorage.getItem('af-home-chance')!)).toEqual({ a: { week: 17, pct: 42 } })
    before.unmount()
    await show(home([league('a')], { games: Promise.resolve({ a: game(109, 105) }) }))
    expect(screen.getByText('vs Gridlock. Was 42%')).toBeTruthy()
    cleanup()
    // Next week's game is a different game.
    await show(home([league('a')], { games: Promise.resolve({ a: game(109, 105, { week: 18 }) }) }))
    expect(document.body.textContent).not.toContain('Was 42%')
  })

  it('shows the score when there is no chance to give, and never a made-up one', async () => {
    const live = game(0, 0, { scored: true, you: { score: 61.2, spread: null }, them: { score: 55, spread: null } })
    await show(home([league('a'), league('b')], { games: Promise.resolve({ a: live }) }))
    const [a, b] = [...screen.getByTestId('home-glance-set').querySelectorAll('li')]
    expect(a).toHaveTextContent('61.2 – 55.0Ahead')
    expect(b!.textContent).toBe('League bNFL, Sleeper')
  })

  it('the game to watch, until it kicks off', async () => {
    const watch = { away: 'BUF', home: 'MIA', startsAt: LOCK, players: 4, leagues: 3 }
    await show(home([league('a')], { watch }))
    expect(screen.getByTestId('home-watch')).toHaveTextContent('Watch this one1:00 PMBUF at MIA4 of your starters are in it, across 3 leagues.')
    cleanup()
    await show(home([league('a')], { watch: { ...watch, startsAt: '2027-01-03T14:00:00Z' } }))
    expect(screen.queryByTestId('home-watch')).toBeNull()
  })

  it('makes the one offer only when there is nothing to fix', async () => {
    const pro = <p>the offer</p>
    await show(home([league('a')], { pro }))
    expect(screen.getByText('the offer')).toBeTruthy()
    cleanup()
    await show(home([broken('a')], { pro }))
    expect(screen.queryByText('the offer')).toBeNull()
  })
})

describe('the off-season', () => {
  const ranks = { byLeague: {
    a: { group: 'picks', fact: { kind: 'pick', season: 2027, round: 1, slot: 4 } },
    b: { group: 'place', fact: { kind: 'place', best: 1, final: true } },
  } } as unknown as LeagueListRanks

  it('leads with your earliest pick, then your finishes and a league to bring back', async () => {
    const over = [league('a', { stage: 'over' }), league('b', { stage: 'over', platform: 'allfantasy', isCommissioner: true })]
    await show(home(over, { ranks }))
    expect(title()).toHaveTextContent('Your next season starts now')
    expect(screen.getByTestId('home-offseason')).toHaveTextContent('You pick about 1.04')
    expect(main()).toHaveAttribute('href', '/core/draft-hq?league=a')
    expect(screen.getByRole('link', { name: /Your season/ })).toHaveTextContent('1 title in 1 league. See it all')
    fireEvent.click(within(screen.getByTestId('home-renew')).getByRole('button', { name: 'Not now' }))
    expect(screen.queryByTestId('home-renew')).toBeNull()
    cleanup()
    await show(home(over, { ranks }))
    expect(screen.queryByTestId('home-renew'), 'still put off on the next visit').toBeNull()
  })
})

/*
 * The last lineups we hold, shown while today's are checked (owner, 2026-12-27). It is drawn as a Suspense fallback, which
 * React never attaches to, so every button in it must be off and every link must work.
 */
describe('saved lineups', () => {
  const list = [broken('a'), league('b', { platform: 'allfantasy' })]
  const saved = (checking: boolean, minutes: number) => ({ at: new Date(NOW - minutes * 60_000).toISOString(), checking })

  it('says how old they are, with working links and no live button', async () => {
    const { container, rerender } = await show(home(list, { saved: saved(true, 19) }))
    expect(title()).toHaveTextContent('1 lineup to fix')
    expect(screen.getByTestId('home-glance-saved')).toHaveTextContent('Saved 19 min ago · Checking lineups…')
    expect(main()).toHaveAttribute('href', 'https://sleeper.com/leagues/a')
    expect(container.querySelector('fieldset[disabled]')).toBeTruthy()
    expect([...container.querySelectorAll('button, input')].filter((b) => !b.closest('fieldset[disabled]'))).toEqual([])

    // The check failed: the lineups stay, say so, and the page is attached again.
    await act(async () => rerender(home(list, { saved: saved(false, 190) })))
    expect(screen.getByTestId('home-glance-saved')).toHaveTextContent('Saved 3 hr ago · Could not check lineups')
    expect(container.querySelector('fieldset')).toBeNull()

    await act(async () => rerender(home(list)))
    expect(screen.queryByTestId('home-glance-saved')).toBeNull()
  })

  it('never makes the offer on lineups it has not checked', async () => {
    await show(home([league('a')], { saved: saved(true, 5), pro: <p>the offer</p> }))
    expect(screen.queryByText('the offer')).toBeNull()
  })
})

describe('in Spanish', () => {
  it('reads Spanish on every screen, with no English left behind', async () => {
    lang.value = 'es'
    const english = /\b(lineup|Set |Start |Sit |your|the |week|game|Locks|bench|Watch|win|Season|Not now|trade|leagues)\b/i
    const feed = { pendingOffers: Promise.resolve([{ id: 'c', count: 1, expiresAt: null }]) } as never
    const watch = { away: 'BUF', home: 'MIA', startsAt: LOCK, players: 4, leagues: 3 }
    const named = (l: Dash34League) => ({ ...l, name: 'Liga Uno' })
    await show(home([named(broken('a')), named(league('b')), named(league('c'))], { feed, games: Promise.resolve({ a: game(100, 105), b: game(100, 90) }) }, ['a']))
    expect(title()).toHaveTextContent('1 alineación por arreglar')
    expect(document.body.textContent).not.toMatch(english)
    cleanup()
    await show(home([named(league('a')), named(league('b'))], { watch, nextLock: LOCK, games: Promise.resolve({ a: game(100, 105), b: game(100, 90) }) }, ['a']))
    expect(title()).toHaveTextContent('Todo listo')
    expect(document.body.textContent).not.toMatch(english)
    expect(document.body.textContent).toMatch(/hoy a las 1:00.p\.?\s?m/)
    cleanup()
    await show(<HomeStart verified={false} />)
    expect(document.body.textContent!.replace(/Not sure/, '')).not.toMatch(/\b(league|your|username|Look|Confirm|Find)\b/i)
  })
})

describe('no league yet', () => {
  it('asks one question and sends the answer to the import', async () => {
    const { container } = await show(<HomeStart />)
    expect(title()).toHaveTextContent('Find your leagues')
    const form = container.querySelector('form')!
    expect(form).toHaveAttribute('action', '/import')
    expect(form).toHaveAttribute('method', 'get')
    fireEvent.change(screen.getByRole('textbox', { name: /Your Sleeper username/ }), { target: { value: 'sam' } })
    expect(Object.fromEntries(new FormData(form))).toEqual({ provider: 'sleeper', username: 'sam' })
    expect(main()).toHaveTextContent('Find my leagues')

    fireEvent.click(screen.getByRole('radio', { name: 'ESPN' }))
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(main()).toHaveTextContent('Connect ESPN')
    expect(Object.fromEntries(new FormData(form))).toEqual({ provider: 'espn' })
  })

  it('shows what they get, marked as a sample with nothing to press in it', async () => {
    await show(<HomeStart />)
    const sample = screen.getByTestId('home-sample')
    expect(screen.getByText('Sample')).toBeTruthy()
    expect(within(sample).queryByRole('link')).toBeNull()
    expect(within(sample).queryByRole('button')).toBeNull()
    expect(screen.getByRole('link', { name: /No league yet/ })).toHaveAttribute('href', '/find-league')
    expect(screen.getByRole('link', { name: /Look around first/ })).toHaveAttribute('href', '/demo')
  })

  it('types nothing for a linked Sleeper account, and never puts the email in front of the league', async () => {
    await show(<HomeStart sleeperLinked verified={false} />)
    expect(screen.queryByRole('textbox')).toBeNull()
    const confirm = screen.getByRole('button', { name: 'Send the link again' })
    expect(main().compareDocumentPosition(confirm) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('under the work', () => {
  it('one row to the leagues you run, pinned cards in the open, and the rest rendered behind "More"', async () => {
    await show(<HomeFoot run={2} pinned={<p>pinned card</p>}><p>a card</p></HomeFoot>)
    expect(screen.getByTestId('home-run')).toHaveAttribute('href', '/core/commissioner')
    expect(screen.getByTestId('home-run')).toHaveTextContent('2 leagues')
    const fold = screen.getByTestId('home-around') as HTMLDetailsElement
    expect(fold.open).toBe(false)
    expect(fold).toHaveTextContent('a card')
    expect(fold).not.toHaveTextContent('pinned card')
    cleanup()
    await show(<HomeFoot run={0}><p>a card</p></HomeFoot>)
    expect(screen.queryByTestId('home-run')).toBeNull()
  })

  it('a home we could not read says so and offers another try', async () => {
    await show(<HomeReadFailure />)
    expect(title()).toHaveTextContent('Your leagues')
    expect(screen.getByText(/The problem is on our side, and your leagues are safe\./)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
  })
})
