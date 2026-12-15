// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { render } from '@testing-library/react'
import { SpecialtyFormatPreview } from '@/components/specialty-preview/SpecialtyFormatPreview'
import { SPECIALTY_THEMES } from '@/components/league/specialty/theme'
import { SPECIALTY_PREVIEW_FORMATS, getSpecialtyPreview } from '@/lib/specialty-preview/formats'
import { GOOGLE_FONTS_STYLESHEET_HREF } from '@/lib/fonts/googleFontsStylesheet'

const ROOT = resolve(__dirname, '../..')
const formats = Object.values(SPECIALTY_PREVIEW_FORMATS)

describe('King of the Hill preview (no engine: assets, tokens, static page only)', () => {
  it('resolves King of the Hill only — Pirate shipped (#2852) and left the previews', () => {
    expect(getSpecialtyPreview('king-of-the-hill')?.name).toBe('King of the Hill')
    expect(getSpecialtyPreview('pirate')).toBeNull()
    expect(getSpecialtyPreview('zombie')).toBeNull()
    expect(getSpecialtyPreview(undefined)).toBeNull()
  })

  it('uses the shared shell theme, which carries the handoff tokens and display font', () => {
    expect(SPECIALTY_THEMES[SPECIALTY_PREVIEW_FORMATS['king-of-the-hill'].shellFormat]).toMatchObject({ acc: '#8b5cf6', acc2: '#f2c94c', disp: 'Anton', displayTitle: true })
    // The live Pirate league still wears this theme; only its preview page was retired.
    expect(SPECIALTY_THEMES.pirate).toMatchObject({ acc: '#d4a017', acc2: '#ffe08a', accInk: '#1a1204', disp: 'Anton', displayTitle: true })
    const { container } = render(<SpecialtyFormatPreview format={SPECIALTY_PREVIEW_FORMATS['king-of-the-hill']} />)
    const root = container.querySelector<HTMLElement>('[data-specialty="koth"]')!
    expect(root.style.getPropertyValue('--acc')).toBe('#8b5cf6')
    expect(root.style.getPropertyValue('--disp')).toBe("'Anton'")
  })

  it('every referenced asset is shipped under public/specialty/', () => {
    for (const f of formats) {
      const paths = [f.art.banner, f.art.emblem, ...f.points.flatMap((p) => (p.icon ? [p.icon] : []))]
      for (const p of paths) {
        expect(p.startsWith(`/specialty/`), p).toBe(true)
        expect(existsSync(resolve(ROOT, 'public', p.slice(1))), p).toBe(true)
      }
    }
  })

  it('🛑 states no rule that only ONE of the two disagreeing rule sets holds', () => {
    // Handoff-only (proposed) and kingOfTheHill.ts-only house rules. None may be shown as fact.
    const forbidden = [/\+10/, /three scorers/i, /top scorer/i, /ties go/i, /most weeks/i]
    for (const f of formats) {
      const { container } = render(<SpecialtyFormatPreview format={f} />)
      const text = container.textContent ?? ''
      for (const re of forbidden) expect(text, `${f.slug} ${re}`).not.toMatch(re)
      expect(text).toContain('Coming soon')
      expect(text).toContain('Rules not final')
      expect(container.querySelector('ol')).toBeNull() // no numbered rules list
    }
  })

  it('renders the hero with the format art and real links', () => {
    const { getByTestId, getByRole } = render(<SpecialtyFormatPreview format={SPECIALTY_PREVIEW_FORMATS['king-of-the-hill']} />)
    const root = getByTestId('specialty-format-preview')
    expect(root.getAttribute('data-format')).toBe('king-of-the-hill')
    expect(root.querySelector('[data-specialty="koth"]')).not.toBeNull()
    expect(root.querySelector('[data-testid="specialty-hero"] img')?.getAttribute('src')).toBe('/specialty/koth/banner.svg')
    expect(getByRole('heading', { level: 1 }).textContent).toBe('King of the Hill')
    expect(getByRole('link', { name: 'My leagues' }).getAttribute('href')).toBe('/leagues')
  })

  it('keeps King of the Hill centred; only the Pirate theme positions its banner', () => {
    const koth = render(<SpecialtyFormatPreview format={SPECIALTY_PREVIEW_FORMATS['king-of-the-hill']} />)
    expect(koth.getByTestId('specialty-hero-banner').getAttribute('style')).toBeNull()
    const positioned = Object.entries(SPECIALTY_THEMES).filter(([, t]) => t.bannerPosition).map(([f]) => f)
    expect(positioned).toEqual(['pirate'])
  })

  it('loads Anton and Sedgwick Ave Display from the shared Google Fonts link', () => {
    // The URL moved out of app/layout.tsx into the loader module (2026-12-12, non-blocking fonts).
    const href = GOOGLE_FONTS_STYLESHEET_HREF
    expect(href).toContain('family=Anton')
    expect(href).toContain('family=Sedgwick+Ave+Display')
  })

  it('is reachable where each format is listed — Pirate now via its live lander', () => {
    const confirm = readFileSync(resolve(ROOT, 'components/league/LeagueTypeConfirm.tsx'), 'utf8')
    expect(confirm).toContain('href="/league-types/pirate"')
    expect(confirm).not.toContain('href="/formats/pirate"')
    const success = readFileSync(resolve(ROOT, 'app/success/page.tsx'), 'utf8')
    expect(success).toContain('href="/formats/king-of-the-hill"')
    expect(success).toContain('href="/league-types/pirate"')
    expect(success).not.toContain('href="/formats/pirate"')
  })

  it('/formats/pirate permanently redirects to the Pirate lander, so old links still land', async () => {
    const config = createRequire(import.meta.url)(resolve(ROOT, 'next.config.js'))
    const resolved = typeof config === 'function' ? await config('phase-production-build', {}) : config
    const redirects: Array<{ source: string; destination: string; permanent: boolean }> = await resolved.redirects()
    expect(redirects.find((r) => r.source === '/formats/pirate')).toEqual({
      source: '/formats/pirate',
      destination: '/league-types/pirate',
      permanent: true,
    })
    // King of the Hill is still a preview and must NOT be redirected away.
    expect(redirects.some((r) => r.source === '/formats/king-of-the-hill')).toBe(false)
  })
})
