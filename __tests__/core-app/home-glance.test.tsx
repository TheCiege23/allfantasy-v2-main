import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'

const analytics = vi.hoisted(() => ({ viewed: vi.fn(), clicked: vi.fn() }))
vi.mock('@/lib/monetization-analytics', () => ({
  trackLockedFeatureViewed: analytics.viewed,
  trackLockedFeatureConversionClick: analytics.clicked,
}))
const sale = vi.hoisted(() => ({ on: false }))
vi.mock('@/components/launch/HolidaySaleStrip', () => ({
  useHolidaySale: () => (sale.on ? { name: 'Black Friday' } : null),
  HolidaySaleStrip: () => <div data-testid="sale-strip"><a href="/pricing">See the sale</a></div>,
}))
vi.mock('@/components/launch/LaunchOfferStrip', () => ({
  LaunchOfferStrip: () => <div data-testid="launch-strip"><a href="/pricing">Claim it</a></div>,
}))
const twa = vi.hoisted(() => ({ on: false }))
vi.mock('@/lib/platform/isTrustedWebActivity', () => ({ isTrustedWebActivity: () => twa.on }))
vi.mock('@/components/core-app/CoreDepthLockCta', () => ({
  CoreDepthLockCta: ({ children, href, source }: { children: React.ReactNode; href: string; source: string }) => (
    <a data-testid="home-ask-cta" href={href} data-source={source}>{children}</a>
  ),
}))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => ({ language: 'en' }) }))

import { buildHomeGlance } from '@/lib/core-app/homeGlance'
import { homeGlanceMessages } from '@/lib/core-app/messages/homeGlance'
import { HomeAround, HomeGlance } from '@/components/core-app/home/HomeGlance'
import { PlayoffBrackets } from '@/components/core-app/PlayoffPositionLabel'
import { chooseHomeAsk, HomeUpgradeAsk, HOME_ASK_SNOOZE_MS } from '@/components/core-app/home/HomeUpgradeAsk'
import { readPinnedHomeSections, togglePinnedHomeSection, PINNED_HOME_SECTIONS_KEY } from '@/lib/core-app/homeSections'
import type { Dash34League } from '@/components/core-app/screens/Dashboard34'

/*
 * The /core home at a glance (owner, 2026-12-03, the approved v1 mockup): "N leagues need you", one
 * button, every league in "Needs you" and "All set", one upgrade ask, everything else one tap away.
 */

const league = (id: string, over: Partial<Dash34League> = {}): Dash34League =>
  ({ id, name: `League ${id}`, platform: 'sleeper', sport: 'NFL', href: `/core?league=${id}`, ...over }) as Dash34League

describe('buildHomeGlance — who needs you', () => {
  it('a starter out, an empty slot or a live draft needs you; nothing else does', () => {
    const g = buildHomeGlance([
      league('out', { hurtStarters: 2 }),
      league('empty', { emptyStarters: 1 }),
      league('draft', { priority: 'draft', href: '/draft/d1' }),
      league('quiet', { score: { you: 100, opponent: 90, opponentName: 'Rival' } }),
      league('bench', { needsWaivers: true }),
    ])
    expect(g.needs.map((x) => x.league.id)).toEqual(['out', 'empty', 'draft'])
    expect(g.set.map((x) => x.league.id)).toEqual(['quiet', 'bench'])
    expect(g.needCount).toBe(3)
    expect(g.needs[0]!.league.reasons).toEqual([{ kind: 'out', count: 2 }])
    expect(g.needs[0]!.league.href).toBe('/core/my-team?league=out')
    expect(g.needs[2]!.league.href).toBe('/draft/d1')
  })

  it('a questionable starter needs you too — the same chip /leagues reads, so both pages count alike', () => {
    const chips = [{ label: '2 STARTERS FLAGGED', tone: 'warn' as const }]
    const g = buildHomeGlance([league('q', { chips }), league('bench', { chips: [{ label: '3 FLAGGED', tone: 'warn' }] })])
    expect(g.needs.map((x) => x.league.id)).toEqual(['q'])
    expect(g.needs[0]!.league.reasons).toEqual([{ kind: 'questionable', count: 2 }])
    expect(g.needs[0]!.league.href).toBe('/core/my-team?league=q')
    // A hurt BENCH player is still not a reason — the same line /leagues draws.
    expect(g.set.map((x) => x.league.id)).toEqual(['bench'])
    expect(g.primary).toEqual({ kind: 'check', leagueName: 'League q', href: '/core/my-team?league=q' })
  })

  it('the button order: a starter out or empty slot, then a live draft, then a questionable starter', () => {
    const q = league('q', { name: 'Questionable', chips: [{ label: '1 STARTER FLAGGED', tone: 'warn' }] })
    const d = league('d', { name: 'Drafting', priority: 'draft', href: '/draft/d' })
    const o = league('o', { name: 'Out', hurtStarters: 1 })
    expect(buildHomeGlance([q, d, o]).primary?.leagueName).toBe('Out')
    expect(buildHomeGlance([q, d]).primary).toEqual({ kind: 'draft', leagueName: 'Drafting', href: '/draft/d' })
    expect(buildHomeGlance([q]).primary?.kind).toBe('check')
  })

  it('a league you are out of never needs you', () => {
    const g = buildHomeGlance([league('gone', { hurtStarters: 3, survival: { guillotine: true, eliminated: true, inSeason: true } })])
    expect(g.needCount).toBe(0)
    expect(g.set[0]!.league.standing).toBe('chopped')
  })

  it('the button is the first lineup to fix — a lineup outranks a draft listed above it', () => {
    const g = buildHomeGlance([league('draft', { priority: 'draft' }), league('lineup', { name: 'Dynasty Warlords', emptyStarters: 1 })])
    expect(g.primary).toEqual({ kind: 'lineup', leagueName: 'Dynasty Warlords', href: '/core/my-team?league=lineup' })
    expect(buildHomeGlance([league('d', { priority: 'draft', href: '/draft/x' })]).primary?.kind).toBe('draft')
    expect(buildHomeGlance([league('q')]).primary).toBeNull()
  })

  it('has no cap: every league is on the page', () => {
    const many = Array.from({ length: 40 }, (_, i) => league(`L${i}`, i % 3 === 0 ? { hurtStarters: 1 } : {}))
    const g = buildHomeGlance(many)
    expect(g.needs.length + g.set.length).toBe(40)
    expect(g.needCount).toBe(14)
  })

  it('an Exile Island rides with its Survivor league, and a needy island pulls the pair into "Needs you"', () => {
    const g = buildHomeGlance([league('surv'), league('isle', { exileOf: 'surv', hurtStarters: 1 }), league('other')])
    expect(g.needs.map((x) => [x.league.id, x.islands.map((i) => i.id)])).toEqual([['surv', ['isle']]])
    expect(g.needCount).toBe(1)
    expect(g.primary?.href).toBe('/core/my-team?league=isle')
  })
})

describe('HomeGlance — what the top of the home says', () => {
  afterEach(cleanup)

  it('shows the next kickoff without promising a lineup lock and offers the correct league', () => {
    const now = Date.parse('2026-12-13T12:00:00Z')
    const g = buildHomeGlance([
      league('later', { hurtStarters: 2, hurtStarterKickoffAt: '2026-12-13T19:00:00Z' }),
      league('early', { hurtStarters: 1, hurtStarterKickoffAt: '2026-12-13T14:00:00Z' }),
    ], now)
    render(<HomeGlance glance={g} leagueCount={2} streakDays={null} />)
    expect(screen.getByTestId('home-glance-primary').getAttribute('href')).toBe('/core/my-team?league=early')
    expect(screen.getByText(/First affected kickoff/).textContent).toMatch(/Check league locks/)
  })

  it('writes the kickoff in Eastern on the server and in the viewer’s own time on their screen, never UTC', () => {
    const now = Date.parse('2027-01-03T12:00:00Z')
    const g = buildHomeGlance([league('a', { hurtStarters: 1, hurtStarterKickoffAt: '2027-01-03T18:00:00Z' })], now)
    const view = <HomeGlance glance={g} leagueCount={1} streakDays={null} />
    expect(renderToString(view)).toMatch(/Sun,? 1:00.PM EST/)
    const real = Intl.DateTimeFormat.prototype.resolvedOptions
    const zone = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockImplementation(function (this: Intl.DateTimeFormat) { return { ...real.call(this), timeZone: 'America/Los_Angeles' } })
    try {
      render(view)
      const line = screen.getByText(/First affected kickoff/).textContent
      expect(line).toMatch(/Sun,? 10:00.AM PST/)
      expect(line).not.toContain('UTC')
    } finally {
      zone.mockRestore()
    }
  })

  it('says it is a title game when the first league to fix is in one, and not otherwise', () => {
    const g = buildHomeGlance([league('a', { hurtStarters: 1 }), league('b')])
    const view = (brackets: Record<string, 'contention' | 'competing'>) => (
      <PlayoffBrackets.Provider value={brackets}><HomeGlance glance={g} leagueCount={2} streakDays={null} /></PlayoffBrackets.Provider>
    )
    const { container, rerender } = render(view({ a: 'contention' }))
    expect(container.querySelector('.af-hgl-priority')?.textContent).toMatch(/^First up Title game\. /)
    rerender(view({ a: 'competing', b: 'contention' }))
    expect(container.querySelector('.af-hgl-priority')?.textContent).not.toContain('Title game')
  })

  it('sends a best-ball coverage gap directly to the waiver screen', () => {
    const g = buildHomeGlance([league('West & East', { needsWaivers: true, bestBallMissing: ['TE'] })])
    render(<HomeGlance glance={g} leagueCount={1} streakDays={null} />)
    expect(screen.getByTestId('home-glance-primary').getAttribute('href')).toBe('/core/waivers?league=West%20%26%20East')
    expect(screen.getByText(/Missing cover at TE/)).toBeTruthy()
  })

  it('says the count once, offers one button, and lists both groups', () => {
    const g = buildHomeGlance([
      league('a', { name: 'Dynasty Warlords', hurtStarters: 2 }),
      league('b', { name: 'Empire', priority: 'draft' }),
      league('c', { name: 'Old Friends', score: { you: 61.2, opponent: 55, opponentName: 'Vault Tech' } }),
    ])
    render(<HomeGlance glance={g} leagueCount={3} streakDays={null} />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('2 leagues need you')
    expect(screen.getAllByTestId('home-glance-primary')).toHaveLength(1)
    expect(screen.getByTestId('home-glance-primary').textContent).toBe('Fix lineup in Dynasty Warlords')
    expect(screen.getByTestId('home-glance-needs').textContent).toContain('2 starters out')
    expect(screen.getByTestId('home-glance-needs').textContent).toContain('Drafting now')
    expect(screen.getByTestId('home-glance-set').textContent).toContain('61.2–55.0')
    expect(screen.getByTestId('home-glance-set').textContent).toContain('vs Vault Tech')
    // The platform by its name, never its key.
    expect(screen.getByTestId('home-glance-needs').textContent).toContain('NFL · Sleeper')
    expect(screen.getByRole('link', { name: 'Create or import' }).getAttribute('href')).toBe('/import')
  })

  /*
   * The last lineups we hold, shown while today's are checked (owner, 2026-12-27). It is drawn as a Suspense
   * fallback, which React never attaches to, so every button in it must be off and every link must work.
   */
  it('says how old saved lineups are, with working links and no live button', () => {
    const now = Date.parse('2026-12-27T18:00:00Z')
    const g = buildHomeGlance([league('a', { hurtStarters: 1 }), ...Array.from({ length: 11 }, (_, i) => league(`s${i}`))], now)
    const view = (checking: boolean, at = '2026-12-27T17:40:30Z') =>
      <HomeGlance viewerId="saved" glance={g} nowMs={now} leagueCount={12} streakDays={null} saved={{ at, checking }} />
    const { rerender, container } = render(view(true))
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('1 league needs you')
    expect(screen.getByTestId('home-glance-saved').textContent).toBe('Saved 19 min ago · Checking lineups…')
    expect(screen.queryByText(/All 12 leagues on Home/)).toBeNull()
    expect(screen.getByTestId('home-glance-primary').getAttribute('href')).toBe('/core/my-team?league=a')
    const buttons = [...container.querySelectorAll('button, input')]
    expect(buttons.length).toBeGreaterThan(2)
    expect(buttons.filter((b) => !b.closest('fieldset[disabled]'))).toEqual([])

    // The check failed: the lineups stay, say so, and the page is attached again, so the buttons are back.
    rerender(view(false, '2026-12-27T14:30:00Z'))
    expect(screen.getByTestId('home-glance-saved').textContent).toBe('Saved 3 hr ago · Could not check lineups')
    expect(container.querySelector('fieldset')).toBeNull()

    // The checked headline says nothing about being saved.
    rerender(<HomeGlance viewerId="saved" glance={g} nowMs={now} leagueCount={12} streakDays={null} />)
    expect(screen.queryByTestId('home-glance-saved')).toBeNull()
    expect(screen.getByText(/All 12 leagues on Home/)).toBeTruthy()
  })

  it('says it in Spanish too', () => {
    expect(homeGlanceMessages.es!.savedChecking!(19)).toBe('Guardado hace 19 min · Revisando…')
    expect(homeGlanceMessages.es!.savedUnchecked!(0)).toBe('Guardado ahora · No se pudo revisar')
  })

  it('a questionable starter is an amber pill and a "Check your lineup" button', () => {
    const g = buildHomeGlance([league('q', { name: 'Beta Zombie', chips: [{ label: '1 STARTER FLAGGED', tone: 'warn' }] })])
    render(<HomeGlance glance={g} leagueCount={1} streakDays={null} />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('1 league needs you')
    expect(screen.getByTestId('home-glance-primary').textContent).toBe('Check your lineup in Beta Zombie')
    const pill = screen.getByText('1 starter questionable')
    expect(pill.getAttribute('data-tone')).toBe('warn')
    expect(pill.closest('a')?.getAttribute('data-tone')).toBe('warn')
  })

  it('shows the headline while the optional streak is pending, then fills just the badge', async () => {
    let finish!: (days: number) => void
    const pending = new Promise<number>(resolve => { finish = resolve })
    await act(async () => {
      render(<HomeGlance glance={buildHomeGlance([league('a')])} leagueCount={1} streakDays={pending} />)
    })
    const title = screen.getByRole('heading', { level: 1 })
    expect(title.textContent).toBe('No lineup or draft alerts')
    expect(screen.queryByText('4-day streak')).toBeNull()
    await act(async () => { finish(4); await pending })
    expect(screen.getByText('4-day streak')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 1 })).toBe(title)
  })

  it('limits the all-clear to lineups and drafts because trade offers can still be pending', () => {
    render(<HomeGlance glance={buildHomeGlance([league('a')])} leagueCount={1} streakDays={4} />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('No lineup or draft alerts')
    expect(screen.queryByTestId('home-glance-primary')).toBeNull()
    expect(screen.queryByTestId('home-glance-needs')).toBeNull()
    expect(screen.getByText('4-day streak')).toBeTruthy()
  })

  it('a long account folds: three "Needs you" rows lead and "All set" closes behind its heading (2026-12-14)', () => {
    // A 94-league account rendered every row inline — a 9,272px home. Every row is still in the DOM.
    const many = [
      ...Array.from({ length: 12 }, (_, i) => league(`n${i}`, { name: `Need ${i}`, hurtStarters: 1 })),
      ...Array.from({ length: 20 }, (_, i) => league(`s${i}`, { name: `Set ${i}` })),
    ]
    render(<HomeGlance glance={buildHomeGlance(many)} leagueCount={32} streakDays={null} />)
    const needs = screen.getByTestId('home-glance-needs')
    const shown = needs.querySelector('.af-hgl-list--head')!
    const more = needs.querySelector('details.af-hgl-more') as HTMLDetailsElement
    expect(shown.querySelectorAll('a.af-hgl-row')).toHaveLength(3)
    expect(shown.textContent).toContain('Need 0')
    expect(more.open).toBe(false)
    expect(more.querySelector('summary')!.textContent).toContain('Show 9 more')
    expect(more.querySelectorAll('a.af-hgl-row')).toHaveLength(9)
    const set = screen.getByTestId('home-glance-set') as HTMLDetailsElement
    expect(set.tagName).toBe('DETAILS')
    expect(set.open).toBe(false)
    expect(set.querySelector('summary')!.textContent).toContain('No alerts shown')
    expect(set.querySelector('summary')!.textContent).toContain('20')
    expect(set.querySelectorAll('a.af-hgl-row')).toHaveLength(20)
    // The import link never sits inside the summary — a link inside a toggle is two controls in one.
    expect(set.querySelector('summary a')).toBeNull()
    expect(screen.getByRole('link', { name: 'Create or import' })).toBeTruthy()
  })

  it('restores the commissioner list but keeps the account-wide urgent action visible', () => {
    localStorage.setItem('af-league-view:mix', JSON.stringify({ current: { rail: 'commissioner' } }))
    const glance = buildHomeGlance([league('managed', { hurtStarters: 1 }), league('run', { isCommissioner: true })])
    const { container } = render(<HomeGlance viewerId="mix" glance={glance} leagueCount={2} streakDays={null} />)
    expect(container.querySelectorAll('.af-hgl-row')).toHaveLength(1)
    expect(container.querySelector('.af-hgl-row')?.getAttribute('data-league-id')).toBe('run')
    expect(screen.getByTestId('home-glance-primary').textContent).toContain('managed')
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    expect(container.querySelectorAll('.af-hgl-row')).toHaveLength(2)
    localStorage.removeItem('af-league-view:mix')
  })

  it('distinguishes personal alerts across Home from the matching commissioner rows', () => {
    localStorage.setItem('af-league-view:coverage', JSON.stringify({ current: { rail: 'commissioner' } }))
    const leagues = Array.from({ length: 98 }, (_, i) => league(String(i), {
      isCommissioner: i >= 34, hurtStarters: i < 7 ? 2 : i >= 95 ? 1 : 0,
    }))
    const { container } = render(<HomeGlance viewerId="coverage" glance={buildHomeGlance(leagues)} leagueCount={98} streakDays={null} />)
    expect(screen.getByText('My teams · All 98 leagues on Home')).toBeTruthy()
    expect(screen.getByText('10 leagues need you')).toBeTruthy()
    expect(screen.getByText('Outside this filter')).toBeTruthy()
    expect(screen.getByText('Leagues I run · Showing 64 of 98').closest('[role=status]')).toBeTruthy()
    expect(screen.getByText('Leagues with alerts · 3 in view · 7 outside')).toBeTruthy()
    expect(container.querySelector('.home-scores')).toBeNull()
    expect(container.querySelectorAll('.af-hgl-row')).toHaveLength(64)
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    expect(screen.queryByText('Outside this filter')).toBeNull()
    expect(container.querySelectorAll('.af-hgl-row')).toHaveLength(98)
    localStorage.removeItem('af-league-view:coverage')
  })

  it.each([false, true])('only graphs available scores, commissioner %s', isCommissioner => {
    const leagues = [1, 0, -1].map((n, i) => league(String(i), {
      isCommissioner, score: { you: 10 + n, opponent: 10, opponentName: 'Opponent' },
    }))
    leagues.push(league('missing', { isCommissioner }))
    const { container } = render(<HomeGlance glance={buildHomeGlance(leagues)} leagueCount={4} streakDays={null} />)
    expect(screen.getByText('Scores available · 3 of 4')).toBeTruthy()
    for (const label of ['Leading 1', 'Tied 1', 'Trailing 1']) expect(screen.getByText(label)).toBeTruthy()
    expect(Boolean(container.querySelector('.af-hgl-commissioner'))).toBe(isCommissioner)
  })

  it('switches after ten leagues and remembers full view for this viewer only', () => {
    const many = Array.from({ length: 11 }, (_, i) => league(String(i), { hurtStarters: 1 }))
    const view = (n: number, id: string) => <HomeGlance viewerId={id} glance={buildHomeGlance(many.slice(0, n))} leagueCount={n} streakDays={null} />
    const { rerender, container } = render(view(10, 'many'))
    expect(screen.queryByRole('button', { name: 'Focus' })).toBeNull()
    rerender(view(11, 'many'))
    const visible = () => container.querySelectorAll('.af-hgl-list--head .af-hgl-row').length
    expect(visible()).toBe(3)
    fireEvent.click(screen.getByRole('button', { name: 'Full view' }))
    expect(visible()).toBe(5)
    rerender(view(11, 'other'))
    expect(visible()).toBe(3)
    rerender(view(11, 'many'))
    expect(visible()).toBe(5)
    fireEvent.click(screen.getByRole('button', { name: 'Focus' }))
    expect(visible()).toBe(3)
  })

  it('a short list never folds — "Show 1 more" would cost the same tap as the row', () => {
    const six = Array.from({ length: 6 }, (_, i) => league(`n${i}`, { hurtStarters: 1 }))
    render(<HomeGlance glance={buildHomeGlance([...six, league('s')])} leagueCount={7} streakDays={null} />)
    expect(screen.getByTestId('home-glance-needs').querySelector('details')).toBeNull()
    expect(screen.getByTestId('home-glance-set').tagName).toBe('DIV')
  })

  it('an Exile Island never splits from its league at the fold', () => {
    const rows = Array.from({ length: 8 }, (_, i) => league(`n${i}`, { hurtStarters: 1 }))
    rows.splice(5, 0, league('isle', { exileOf: 'n4', hurtStarters: 1 }))
    render(<HomeGlance glance={buildHomeGlance(rows)} leagueCount={9} streakDays={null} />)
    const shown = screen.getByTestId('home-glance-needs').querySelector('.af-hgl-list--head')!
    expect(shown.querySelectorAll('li[data-exile]')).toHaveLength(1)
    expect(shown.querySelectorAll('a.af-hgl-row')).toHaveLength(6)
  })

  it('"Around your leagues" is a fold whose cards are rendered while it is closed', () => {
    render(<HomeAround><p>a card</p></HomeAround>)
    const fold = screen.getByTestId('home-around') as HTMLDetailsElement
    expect(fold.tagName).toBe('DETAILS')
    expect(fold.open).toBe(false)
    expect(fold.textContent).toContain('Around your leagues')
    expect(fold.textContent).toContain('a card')
  })
})

describe('the one upgrade ask', () => {
  beforeEach(() => {
    sale.on = false
    twa.on = false
    analytics.viewed.mockClear()
    analytics.clicked.mockClear()
    window.localStorage.clear()
    // jsdom lays nothing out; the view counter only counts an ask that is actually on screen.
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('sale, then launch offer, then the plan that fits the reader', () => {
    expect(chooseHomeAsk({ saleOn: true, launchOffer: true, commissioner: true })).toBe('sale')
    expect(chooseHomeAsk({ saleOn: false, launchOffer: true, commissioner: true })).toBe('launch')
    expect(chooseHomeAsk({ saleOn: false, launchOffer: false, commissioner: true })).toBe('commish')
    expect(chooseHomeAsk({ saleOn: false, launchOffer: false, commissioner: false })).toBe('pro')
  })

  const ask = (over: Partial<React.ComponentProps<typeof HomeUpgradeAsk>> = {}) =>
    render(<HomeUpgradeAsk launchOffer={null} commissioner={false} leagueCount={9} runCount={0} price="$9.99" {...over} />)

  it('Pro for a player, with its price and its own entry source', () => {
    ask()
    expect(screen.getByTestId('home-ask').getAttribute('data-ask')).toBe('pro')
    expect(screen.getByText('Know before Sunday')).toBeTruthy()
    expect(screen.getByTestId('home-ask').textContent).toContain('all 9 of your leagues')
    expect(screen.getByTestId('home-ask').textContent).toContain('$9.99/mo')
    expect(screen.getByTestId('home-ask-cta').getAttribute('data-source')).toBe('lock_home_pro')
  })

  it('the Commissioner plan for someone who runs a league', () => {
    ask({ commissioner: true, runCount: 2, price: '$14.99' })
    expect(screen.getByTestId('home-ask').getAttribute('data-ask')).toBe('commish')
    expect(screen.getByTestId('home-ask-cta').getAttribute('href')).toBe('/commissioner-upgrade')
    expect(screen.getByTestId('home-ask').textContent).toContain('2 leagues you run')
  })

  it('the sale wins while it runs — counted once when seen, and its click counted', () => {
    sale.on = true
    ask({ launchOffer: {} as never })
    expect(screen.getByTestId('sale-strip')).toBeTruthy()
    expect(screen.queryByTestId('launch-strip')).toBeNull()
    expect(analytics.viewed).toHaveBeenCalledTimes(1)
    expect(analytics.viewed).toHaveBeenCalledWith({ surface: 'lock_home_sale' })
    fireEvent.click(screen.getByText('See the sale'))
    expect(analytics.clicked).toHaveBeenCalledWith({ surface: 'lock_home_sale', ctaType: 'upgrade' })
  })

  it('in the Android app the sale strip hides itself, so the launch offer shows instead', () => {
    sale.on = true
    twa.on = true
    ask({ launchOffer: {} as never })
    expect(screen.getByTestId('home-ask').getAttribute('data-ask')).toBe('launch')
  })

  it('"Not now" hides that ask for two weeks on this device, and only that ask', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(1_000_000)
      const { unmount } = ask()
      act(() => {
        fireEvent.click(screen.getByTestId('home-ask-not-now'))
      })
      expect(screen.queryByTestId('home-ask')).toBeNull()
      unmount()
      ask()
      expect(screen.queryByTestId('home-ask'), 'still put off on the next visit').toBeNull()
      cleanup()
      sale.on = true
      ask()
      expect(screen.getByTestId('home-ask').getAttribute('data-ask'), 'a different ask is not put off').toBe('sale')
      cleanup()
      sale.on = false
      vi.setSystemTime(1_000_000 + HOME_ASK_SNOOZE_MS + 1)
      ask()
      expect(screen.getByTestId('home-ask').getAttribute('data-ask'), 'back after two weeks').toBe('pro')
    } finally {
      vi.useRealTimers()
    }
  })

  it('no price, no price line', () => {
    ask({ price: null })
    expect(screen.getByTestId('home-ask').textContent).not.toContain('/mo')
  })
})

describe('pinned home sections', () => {
  it('reads known ids only, and toggles in section order', () => {
    expect([...readPinnedHomeSections({ [PINNED_HOME_SECTIONS_KEY]: ['commish', 'nope', 'decisions'] })]).toEqual(['commish', 'decisions'])
    expect(readPinnedHomeSections(null).size).toBe(0)
    expect(togglePinnedHomeSection(new Set(['commish']), 'decisions', true)).toEqual(['decisions', 'commish'])
    expect(togglePinnedHomeSection(new Set(['commish', 'decisions']), 'commish', false)).toEqual(['decisions'])
  })
})
