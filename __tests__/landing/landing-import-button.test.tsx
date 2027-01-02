// @vitest-environment jsdom
/** "Import my league free": the home page's one main button, and the bar that keeps it in reach. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

import { LandingImportBar } from '@/components/core-app/screens/LandingImportBar'
import { LandingV4 } from '@/components/core-app/screens/LandingV4'
import { getLandingLivePlatformNames } from '@/components/core-app/screens/landingConnectPlatforms'
import { getLandingCopy, LANDING_LANGS } from '@/lib/i18n/landing-copy'
import { getImportPlatforms } from '@/lib/league-import/provider-ui-config'

const home = (lang: 'en' | 'es', signedIn = false) =>
  new DOMParser().parseFromString(
    renderToStaticMarkup(<LandingV4 lang={lang} signedIn={signedIn} launch={{ startsAt: '2026-10-15T04:00:00.000Z', founding: null }} />),
    'text/html',
  )
const filled = (root: ParentNode) => [...root.querySelectorAll('.af-btn')].filter((b) => !b.classList.contains('af-btn--ghost'))

describe('the button', () => {
  it.each(LANDING_LANGS)('%s: is the only filled one in the top bar and first section', (lang) => {
    const doc = home(lang)
    const first = [...filled(doc.querySelector('nav')!), ...filled(doc.querySelector('.af-lp-hero')!)]
    expect(first.map((b) => b.getAttribute('data-testid'))).toEqual(['landing-hero-import'])
    expect(first[0]!.textContent).toBe(getLandingCopy(lang, null).hero.importCta)
  })

  it('goes to sign-up, then the import, and says which button was pressed', () => {
    const doc = home('en')
    const to = (id: string) => new URL(doc.querySelector(`[data-testid="${id}"]`)!.getAttribute('href')!, 'https://x.test')
    expect(to('landing-hero-import').pathname).toBe('/signup')
    expect(to('landing-hero-import').searchParams.get('callbackUrl')).toBe('/import')
    expect(to('landing-hero-import').searchParams.get('from')).toBe('import-hero')
    expect(to('landing-commish-primary').searchParams.get('from')).toBe('import-section')
  })

  it('a member goes straight to the import, with no sign-up words', () => {
    const doc = home('en', true)
    expect(doc.querySelector('[data-testid="landing-hero-import"]')!.getAttribute('href')).toBe('/import')
    expect(doc.querySelector('.af-lp-import-note')).toBeNull()
  })

  it.each(LANDING_LANGS)('%s: the line under it names platforms that are live today', (lang) => {
    const note = home(lang).querySelector('.af-lp-import-note')!.textContent!
    for (const name of getLandingLivePlatformNames().slice(0, 3)) expect(note).toContain(name)
    // Fantrax has refused our reads since 2026-12-15, so the first line anyone reads does not promise it.
    expect(note).not.toContain('Fantrax')
  })
})

describe('the example alert', () => {
  it.each(LANDING_LANGS)('%s: shows each sport only on a platform whose leagues can come in today', (lang) => {
    for (const { sport, leagues } of getLandingCopy(lang, null).hero.examples) {
      const open = getImportPlatforms().filter((p) => p.status === 'live' && p.provider !== 'fantrax' && (p.supportedSports as readonly string[]).includes(sport))
      const names = [...open.map((p) => p.name), 'AllFantasy']
      for (const league of leagues) expect(names, `${sport}: ${league.name}`).toContain(league.meta.split(' · ')[0])
    }
  })
})

describe('the bar', () => {
  let report: (entries: Array<{ isIntersecting: boolean; target: Element }>) => void
  beforeEach(() => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: typeof report) {
          report = callback
        }
        observe() {}
        disconnect() {}
      },
    )
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  function show() {
    render(
      <>
        <a data-import-cta data-testid="hero" href="#x">hero</a>
        <input data-testid="box" />
        <footer className="af-lp-footer" data-testid="footer" />
        <LandingImportBar href="/signup?from=import-bar" cta="Import my league free" line="See who’s playing in your league." />
      </>,
    )
    return { hero: screen.getByTestId('hero'), footer: screen.getByTestId('footer'), box: screen.getByTestId('box') }
  }
  const bar = () => screen.queryByTestId('landing-import-bar')
  const see = (target: Element, isIntersecting: boolean) => act(() => report([{ isIntersecting, target }]))

  it('is absent until the button has scrolled away, and leaves again at the footer', () => {
    const { hero, footer } = show()
    expect(bar()).toBeNull()
    see(hero, true)
    expect(bar()).toBeNull()
    see(hero, false)
    expect(bar()).not.toBeNull()
    expect(screen.getByTestId('landing-import-bar-link').getAttribute('href')).toBe('/signup?from=import-bar')
    see(footer, true)
    expect(bar()).toBeNull()
  })

  it('steps aside while someone is typing', () => {
    const { hero, box } = show()
    see(hero, false)
    fireEvent.focusIn(box)
    expect(bar()).toBeNull()
    fireEvent.focusOut(box)
    expect(bar()).not.toBeNull()
  })
})
