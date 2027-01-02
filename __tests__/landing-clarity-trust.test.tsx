// @vitest-environment jsdom
/**
 * The landing page's clarity + trust pass (2026-09-29), carried through the 2026-12-03
 * simplification (docs/simplify/PLAN.md, Phase 1): guarantees that still apply to the three-section
 * page are kept; those about removed sections (connects strip, "What you get", game day, the demo
 * tabs) went with them. Originally: A stranger should know what AllFantasy is
 * within five seconds, and every promise on the page should be one the product keeps.
 *
 * The facts here are read from the config that decides them — never re-typed — so these tests
 * assert the page FOLLOWS the config rather than pinning today's values. Where a fact is a
 * snapshot of the config (five live platforms today), the test derives its expectation from the
 * same config, so the day a platform flips, the page and the test move together.
 */
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { LandingV4 } from '@/components/core-app/screens/LandingV4'
import { getLandingCopy, homeMessages, LANDING_LANGS } from '@/lib/i18n/landing-copy'
import {
  getLandingConnectPlatforms,
  getLandingLivePlatformNames,
} from '@/components/core-app/screens/landingConnectPlatforms'
import { injuryCoverageFor } from '@/lib/injuries/injuryReadPort'

const PRICES = { min: '$9.99', max: '$19.99' }
const LIVE = getLandingLivePlatformNames()
const SOON = getLandingConnectPlatforms()
  .filter((p) => p.state === 'soon')
  .map((p) => p.name)

function page(lang: 'en' | 'es') {
  const html = renderToStaticMarkup(
    <LandingV4 lang={lang} launch={{ startsAt: '2026-10-15T04:00:00.000Z', founding: null }} />,
  )
  return { html, doc: new DOMParser().parseFromString(html, 'text/html') }
}

describe('what it is, in the first screen', () => {
  it.each(LANDING_LANGS)('%s: the lines around the headline identify fantasy, and so does the League Health section', (lang) => {
    // The headline is a question; the lines around it say what for.
    const { doc } = page(lang)
    expect(doc.querySelector('.af-lp-hero .af-lp-sub')?.textContent).toMatch(/fantasy/i)
    expect(doc.querySelector('.af-lp-hero .aft-kicker')?.textContent).toMatch(/fantasy/i)
    expect(doc.querySelector('#league-health .af-lp-sub')?.textContent).toMatch(/fantasy/i)
  })

  it('asks the one question, in both languages (2026-12-31)', () => {
    const headline = (lang: 'en' | 'es') => page(lang).doc.querySelector('[data-testid="landing-hero-headline"]')?.textContent
    expect(headline('en')).toBe('Is your guy playing tonight?')
    expect(headline('es')).toBe('¿Tu jugador juega esta noche?')
    expect(page('en').doc.querySelectorAll('h1')).toHaveLength(1)
  })

  it('the first line names every sport, and no one sport has the headline', () => {
    const { doc } = page('en')
    for (const { game } of getLandingCopy('en', PRICES).hero.sports) expect(doc.querySelector('.af-lp-hero .aft-kicker')?.textContent, game).toContain(game)
    expect(doc.querySelector('h1')?.textContent).not.toMatch(/football|basketball|hockey|baseball|league/i)
    expect(doc.querySelector('.af-lp-hero .af-lp-sub')?.textContent).not.toMatch(/football|Sunday/i)
  })

  it('the sports being played now come first', () => {
    const chips = (now: string) => {
      const html = renderToStaticMarkup(<LandingV4 lang="en" launch={null} now={new Date(now)} />)
      const doc = new DOMParser().parseFromString(html, 'text/html')
      return [...doc.querySelectorAll('.af-lp-sports-chips li[data-sport]')].map((li) => li.getAttribute('data-sport'))
    }
    expect(chips('2027-01-10T18:00:00Z')).toEqual(['NBA', 'NHL', 'NFL', 'MLB'])
    expect(chips('2027-07-10T18:00:00Z')[0]).toBe('MLB')
    // Order only: every sport is there all year.
    expect([...chips('2027-07-10T18:00:00Z')].sort()).toEqual(['MLB', 'NBA', 'NFL', 'NHL'])
  })

  it('the countdown comes after the hero, not before it, before the demo, commissioner tools, plans and FAQ', () => {
    const { doc } = page('en')
    const order = ['.af-lp-hero', '[data-testid="launch-banner"]', '#league-health', '#demo', '.af-lp-commish', '#pricing', '#faq'].map((sel) => {
      const el = doc.querySelector(sel)
      expect(el, sel).not.toBeNull()
      return [...doc.querySelectorAll('*')].indexOf(el as Element)
    })
    expect(order).toEqual([...order].sort((a, b) => a - b))
    // Do not duplicate the old tour.
    for (const gone of ['.af-lp-connects', '#how', '#game-day']) {
      expect(doc.querySelector(gone), gone).toBeNull()
    }
  })
})

describe('platforms: every sentence reads the live list', () => {
  // Positive control: there are live platforms to look for, and every platform is on one list or the
  // other. None is "soon" since Yahoo went live 2026-12-22; landing-yahoo-soon-note.test.tsx switches
  // one off and checks the page stops naming it.
  it('control: every platform is either live or soon, and several are live', () => {
    expect(LIVE.length).toBeGreaterThan(2)
    expect([...LIVE, ...SOON].sort()).toEqual(getLandingConnectPlatforms().map((p) => p.name).sort())
  })

  it.each(LANDING_LANGS)('%s: platform claims follow the live list, and no "soon" platform is named', (lang) => {
    const c = getLandingCopy(lang, PRICES)
    for (const text of [c.meta.description, c.faq.items[0].a]) {
      for (const name of LIVE) expect(text, name).toContain(name)
      for (const name of SOON) expect(text, name).not.toContain(name)
    }
    for (const text of [c.hero.sub, c.meta.ogDescription, c.meta.title]) {
      for (const name of SOON) expect(text, name).not.toContain(name)
    }
  })

  it.each(LANDING_LANGS)('%s: a username-only promise, wherever it is made, names Sleeper', (lang) => {
    // ESPN private leagues and MFL need more than a username, so the claim may only be Sleeper's.
    const c = getLandingCopy(lang, PRICES)
    const sentences = [c.meta.description, c.meta.ogDescription, homeMessages[lang].reportLead, c.hero.sub, ...c.faq.items.map((f) => f.a)]
    for (const text of sentences.filter((t) => /username|usuario/i.test(t))) expect(text).toMatch(/Sleeper/)
  })
})

describe('the hero: one question and one action', () => {
  it.each(LANDING_LANGS)('%s: the player check is the only form, and the words beside it hold the import and one quiet link', (lang) => {
    const hero = page(lang).doc.querySelector('.af-lp-hero')!
    expect(hero.querySelectorAll('form')).toHaveLength(1)
    expect(hero.querySelector('form [data-testid="landing-player-check-input"]')).not.toBeNull()
    expect(hero.querySelectorAll('button[type="submit"]')).toHaveLength(1)
    // A commissioner is one tap from the form that was here before.
    const links = [...hero.querySelectorAll('.af-lp-hero-text a')]
    expect(links.map((a) => a.getAttribute('href')?.split('?')[0])).toEqual(['/signup', '#league-health'])
    expect(links[0]?.getAttribute('data-testid')).toBe('landing-hero-import')
    expect(hero.ownerDocument.querySelector('#league-health form')).not.toBeNull()
  })
})

describe('League Health, one section below the hero', () => {
  it.each(LANDING_LANGS)('%s: a username form that works without JavaScript, and nothing else to press', (lang) => {
    const hero = page(lang).doc.querySelector('#league-health')!
    expect(hero.querySelector('h2')?.textContent).toBe(lang === 'es' ? '¿Sobrevivirá tu liga a la pretemporada?' : 'Will your league survive the offseason?')
    const form = hero.querySelector('form')
    expect(form?.getAttribute('action')).toBe('/league-health')
    expect(form?.getAttribute('method')).toBe('get')
    expect(form?.querySelector('input[name="u"]')?.hasAttribute('required')).toBe(true)
    expect(form?.querySelector('label')?.textContent).toMatch(/Sleeper/)
    const hidden = Object.fromEntries([...form!.querySelectorAll('input[type="hidden"]')].map((i) => [i.getAttribute('name'), i.getAttribute('value')]))
    // `from=home` counts the username as typed; Spanish keeps its language on the next page.
    expect(hidden).toEqual(lang === 'es' ? { from: 'home', lang: 'es' } : { from: 'home' })
    expect(hero.querySelectorAll('a')).toHaveLength(0)
    expect(hero.querySelectorAll('button[type="submit"]')).toHaveLength(1)
  })

  it.each(LANDING_LANGS)('%s: the sample report says it is an example', (lang) => {
    const sample = page(lang).doc.querySelector('[data-testid="landing-report-example"]')
    expect(sample?.querySelector('.af-lr-example-tag')?.textContent).toBe(lang === 'es' ? 'Ejemplo' : 'Example')
    expect(sample?.querySelectorAll('.af-lr-finding')).toHaveLength(3)
  })
})

describe('"Is your guy playing tonight?": the player check in the hero', () => {
  it('sport chips are only sports an injury feed covers', () => {
    // Control: the coverage verdict really separates sports today.
    expect(injuryCoverageFor('NBA').covered).toBe(true)
    expect(injuryCoverageFor('NCAAB').covered).toBe(false)
    // The copy lists college hoops on purpose, so the filter has something to remove today.
    expect(getLandingCopy('en', PRICES).hero.sports.map((x) => x.code)).toContain('NCAAB')
    const chips = [...page('en').doc.querySelectorAll('.af-lp-sports-chips li')].map((li) => li.getAttribute('data-sport'))
    expect(chips.length).toBeGreaterThan(0)
    for (const chip of chips) expect(injuryCoverageFor(chip ?? '').covered, chip ?? '').toBe(true)
    for (const uncovered of ['NCAAB', 'NCAAF', 'SOCCER']) expect(chips).not.toContain(uncovered)
  })

  it('the link signs a stranger up tagged for alerts, and takes a member to the player finder', () => {
    const out = page('en').doc.querySelector('#tonight [data-testid="landing-alerts-primary"]')
    expect(out?.getAttribute('href')).toBe('/signup?from=alerts&callbackUrl=%2Fcore%2Fplayers')
    const inDoc = new DOMParser().parseFromString(renderToStaticMarkup(<LandingV4 lang="en" signedIn launch={null} />), 'text/html')
    expect(inDoc.querySelector('[data-testid="landing-alerts-primary"]')?.getAttribute('href')).toBe('/core/players')
  })

  it('the player check is in the server HTML, and without JavaScript it still reaches signup tagged', () => {
    const { doc } = page('en')
    const form = doc.querySelector('.af-lp-check-form')
    expect(doc.querySelector('[data-testid="landing-player-check-input"]')).not.toBeNull()
    expect(form?.getAttribute('action')).toBe('/signup')
    expect(form?.getAttribute('method')).toBe('get')
    const fields = Object.fromEntries([...(form?.querySelectorAll('input[type="hidden"]') ?? [])].map((i) => [i.getAttribute('name'), i.getAttribute('value')]))
    expect(fields).toEqual({ from: 'alerts', callbackUrl: '/core/players' })
  })

  it.each(LANDING_LANGS)('%s: the alert card is labelled an example and renders settled (OUT, every league)', (lang) => {
    const c = getLandingCopy(lang, PRICES)
    const card = page(lang).doc.querySelector('[data-testid="landing-alert-card"]')
    expect(card?.textContent).toContain(c.hero.exampleLabel)
    expect(card?.textContent).toContain(c.hero.statusOut)
    // The server paints the finished first example; the animation only starts after hydration.
    const rows = [...(card?.querySelectorAll('.af-lp-alert-league') ?? [])]
    expect(rows).toHaveLength(c.hero.examples[0].leagues.length)
    for (const row of rows) expect(row.getAttribute('data-shown')).toBe('true')
  })
})

describe('header: Sign in and Sign up are a pair', () => {
  it.each(LANDING_LANGS)('%s signed out: both show in the desktop bar AND the phone bar, not only in a menu', (lang) => {
    const c = getLandingCopy(lang, PRICES)
    const { doc } = page(lang)
    // The phone bar uses the short forms: the long Spanish pair pushed the menu off a 390px screen.
    for (const [bar, inLabel, upLabel] of [
      ['.af-lp-nav-right', c.nav.signIn, c.nav.getStarted],
      ['.af-lp-mobile-actions', c.nav.signInShort, c.nav.getStartedShort],
    ]) {
      const signIn = doc.querySelector(`${bar} a[href="/login"]`)
      const signUp = doc.querySelector(`${bar} a[href="/signup"]`)
      expect(signIn?.textContent, `${bar} sign in`).toBe(inLabel)
      expect(signUp?.textContent, `${bar} sign up`).toBe(upLabel)
      // The sign-in link must not be hidden inside the collapsed menu.
      expect(signIn?.closest('details'), bar).toBeNull()
    }
    // The hero has no second Sign in: the bar's button is the one way in, so it is not shown twice.
    expect(doc.querySelector('[data-testid="landing-hero-sign-in"]')).toBeNull()
    expect(doc.querySelectorAll('.af-lp-hero a[href="/login"]')).toHaveLength(0)
  })

  it('signed in: no Sign in anywhere, and the primary button goes to the dashboard', () => {
    const html = renderToStaticMarkup(<LandingV4 lang="en" signedIn launch={null} />)
    const doc = new DOMParser().parseFromString(html, 'text/html')
    expect(doc.querySelector('a[href="/login"]')).toBeNull()
    expect(doc.querySelectorAll('button.aft-exit')).toHaveLength(2)
    expect(doc.querySelector('[data-testid="landing-nav-primary"]')?.getAttribute('href')).toBe('/core')
  })

  it('the language switch is in both bars, as real links', () => {
    const { doc } = page('es')
    for (const bar of ['.af-lp-nav-right', '.af-lp-mobile-actions']) {
      const opts = [...doc.querySelectorAll(`${bar} > .af-lp-lang a`)].map((a) => [a.textContent, a.getAttribute('href')])
      expect(opts, bar).toEqual([
        ['EN', '/'],
        ['ES', '/?lang=es'],
      ])
    }
  })
})

describe('Brown Pig network', () => {
  it('is a footer line, not a section, and keeps every product link', () => {
    const { doc } = page('en')
    expect(doc.querySelector('section.af-lp-network')).toBeNull()
    const links = [...doc.querySelectorAll('.af-lp-footer-network a')].map((a) => a.textContent)
    expect(links).toEqual(getLandingCopy('en', PRICES).network.cards.map((n) => n.name))
    expect(doc.querySelector('.af-lp-footer-network')?.closest('footer')).not.toBeNull()
  })
})
