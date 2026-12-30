import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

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
import { chooseHomeAsk, HomeUpgradeAsk, HOME_ASK_SNOOZE_MS } from '@/components/core-app/home/HomeUpgradeAsk'
import { readPinnedHomeSections, togglePinnedHomeSection, PINNED_HOME_SECTIONS_KEY } from '@/lib/core-app/homeSections'
import type { Dash34League } from '@/components/core-app/screens/Dashboard34'

/*
 * Which leagues need you, and the one upgrade ask. What the home draws from it: home-today.test.ts (what comes first) and
 * home-today-view.test.tsx (the screen).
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
    expect(screen.getByText('Want this every week?')).toBeTruthy()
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

  it('one league is not "all 1 of your leagues"', () => {
    ask({ leagueCount: 1 })
    expect(screen.getByTestId('home-ask').textContent).not.toMatch(/all 1|1 of your/)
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
