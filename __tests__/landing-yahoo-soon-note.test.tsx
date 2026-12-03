// @vitest-environment jsdom
/**
 * The live homepage is LandingV4 (app/page.tsx renders it). Until 2026-12-03 it had a "Connects to"
 * strip that marked Yahoo "soon" and said why (AllFantasy is waiting on Yahoo to approve its
 * Fantasy Sports API access). The Phase 1 simplification (docs/simplify/PLAN.md) removed the strip;
 * platforms are now named only in sentences that read the live list.
 *
 * So the guarantee is the half that still applies: while the config keeps Yahoo off, the landing page
 * does not name it at all (a stranger cannot be promised it), names no platform we never supported,
 * and the day Yahoo is switched on it appears in the platforms answer with no copy change.
 *
 * (components/landing/journey/PlatformImportPicker.tsx, which advertised Underdog and League
 * Tycoon, is not rendered anywhere live — it is reached only through LandingPageClient, which no
 * route imports.)
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { LANDING_LANGS } from '@/lib/i18n/landing-copy'

async function render(lang: 'en' | 'es') {
  const { LandingV4 } = await import('@/components/core-app/screens/LandingV4')
  const html = renderToStaticMarkup(<LandingV4 lang={lang} launch={null} />)
  return new DOMParser().parseFromString(html, 'text/html')
}

function appsAnswer(doc: Document): string {
  return doc.querySelector('#faq .af-lp-faq-item .af-lp-faq-a')?.textContent ?? ''
}

afterEach(() => {
  vi.doUnmock('@/lib/league-import/provider-ui-config')
  vi.resetModules()
})

describe('landing: Yahoo is not promised while it is off', () => {
  it.each(LANDING_LANGS)('%s: the platforms answer lists the live platforms, not Yahoo, and no unsupported platform appears', async (lang) => {
    const doc = await render(lang)
    const answer = appsAnswer(doc)
    // Positive control: this is the platforms answer, and it names the live platforms.
    for (const name of ['Sleeper', 'ESPN', 'Fantrax', 'MFL', 'Fleaflicker']) expect(answer, name).toContain(name)
    expect(doc.body.textContent).not.toMatch(/Yahoo/)
    expect(doc.body.textContent).not.toMatch(/Underdog|League Tycoon|\bCBS\b/)
  })

  it('follows the config: once Yahoo is switched on, the platforms answer names it', async () => {
    // Before the flip Yahoo is absent, so its presence below is caused by the flag.
    expect(appsAnswer(await render('en'))).not.toMatch(/Yahoo/)
    vi.resetModules()
    vi.doMock('@/lib/league-import/provider-ui-config', async (importOriginal) => {
      const real = await importOriginal<typeof import('@/lib/league-import/provider-ui-config')>()
      return {
        ...real,
        IMPORT_PROVIDER_UI_OPTIONS: real.IMPORT_PROVIDER_UI_OPTIONS.map((o) =>
          o.provider === 'yahoo' ? { ...o, available: true } : o,
        ),
      }
    })
    expect(appsAnswer(await render('en'))).toMatch(/Yahoo/)
  })
})
