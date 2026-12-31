/**
 * A signed-out visitor can try AllFantasy before signing up. Since the 2026-12-03 simplification
 * (docs/simplify/PLAN.md, Phase 1) there is a guest player check, since 2026-12-25 the hero's own try-it
 * is the League Health report with the check one section below, and the live,
 * anonymized demo league is a nav link — in the desktop bar AND the phone menu, so no width loses
 * it. Both must render in every landing language and point at the public demo route.
 */
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { LandingV4 } from '@/components/core-app/screens/LandingV4'
import { getLandingCopy, LANDING_LANGS } from '@/lib/i18n/landing-copy'

function page(lang: 'en' | 'es') {
  const html = renderToStaticMarkup(<LandingV4 lang={lang} launch={{ startsAt: '2026-10-15T04:00:00.000Z', founding: null }} />)
  return new DOMParser().parseFromString(html, 'text/html')
}

describe('landing: try before you sign up', () => {
  it.each(LANDING_LANGS)('%s: the demo league is a link in the desktop bar and in the phone menu', (lang) => {
    const label = getLandingCopy(lang, { min: '$9.99', max: '$19.99' }).nav.demo
    const doc = page(lang)
    expect(doc.querySelector('#demo a[href="/demo"]')).not.toBeNull()
    expect(doc.querySelector('#pricing a[href="/pricing"]')).not.toBeNull()
    expect(doc.querySelector('a[href="https://www.cafeconchimmy.com"]')).not.toBeNull()
    expect(doc.querySelector('a[href="https://playbookbp.com"]')).not.toBeNull()
    expect(doc.querySelector('a[href*="storyvault"]')).toBeNull()
    expect(doc.querySelector('a[href="/login?callbackUrl=%2Fcore%2Fplayers"]')).not.toBeNull()
    expect(doc.querySelector('a[href="/login?callbackUrl=%2Fcore"]')).not.toBeNull()
    for (const link of doc.querySelectorAll('a[href^="#"]')) {
      expect(doc.getElementById(link.getAttribute('href')!.slice(1))).not.toBeNull()
    }
    for (const where of ['.af-lp-nav-links', '.af-lp-mobile-panel']) {
      const a = [...doc.querySelectorAll(`${where} a[href="#demo"]`)]
      expect(a, where).toHaveLength(1)
      expect(a[0]?.textContent?.trim(), where).toBe(label)
    }
  })

  it.each(LANDING_LANGS)('%s: the League Health report and the player check are both open before any account', (lang) => {
    const doc = page(lang)
    expect(doc.querySelector('#league-health [data-testid="landing-report-username"]')).not.toBeNull()
    expect(doc.querySelector('#tonight [data-testid="landing-player-check-input"]')).not.toBeNull()
  })
})
