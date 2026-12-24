// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { render } from '@testing-library/react'
import { SpecialtyFormatPreview } from '@/components/specialty-preview/SpecialtyFormatPreview'
import { SPECIALTY_THEMES } from '@/components/league/specialty/theme'
import { KOTH_PUBLIC_BASE_LINE, SPECIALTY_PREVIEW_FORMATS, getSpecialtyPreview } from '@/lib/specialty-preview/formats'
import { GOOGLE_FONTS_STYLESHEET_HREF } from '@/lib/fonts/googleFontsStylesheet'
import { KOTH_DEFAULT_RULES, kingOfTheHillRuleLines } from '@/lib/king-of-the-hill/rules'
import { KOTH_CREATE_SPORTS, KOTH_PUBLIC_BONUS_LINE } from '@/lib/king-of-the-hill/creation'
import { parseRequestedFormat } from '@/lib/create-league-v2/requestedFormat'

const ROOT = resolve(__dirname, '../..')
const formats = Object.values(SPECIALTY_PREVIEW_FORMATS)

describe('King of the Hill public page (live format: art, real rules, link into creating one)', () => {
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

  it('states the rules the engine runs, word for word, and no longer says coming soon', () => {
    // The page used to hold back every rule while two rule sets disagreed. The owner settled them and the
    // engine shipped, so the list is the engine's own description: one source, never a hand-written copy.
    // Two lines differ, because this page is for every league: the engine names one base and one sport's bonus.
    const engine = kingOfTheHillRuleLines(KOTH_DEFAULT_RULES)
    expect(engine[2]).toMatch(/\+10/)
    const expected = [KOTH_PUBLIC_BASE_LINE, engine[1], KOTH_PUBLIC_BONUS_LINE, ...engine.slice(3)]
    expect(expected).toHaveLength(kingOfTheHillRuleLines(KOTH_DEFAULT_RULES).length)
    for (const f of formats) {
      expect(f.rules).toEqual(expected)
      const { container, getByTestId } = render(<SpecialtyFormatPreview format={f} />)
      const text = container.textContent ?? ''
      expect(text).not.toContain('Coming soon')
      expect(text).not.toContain('Rules not final')
      expect(text).not.toMatch(/not live yet/i)
      expect(text).toContain('Live now')
      const listed = [...getByTestId('specialty-preview-rules').querySelectorAll('ol > li')].map((li) => li.textContent)
      expect(listed).toEqual(expected)
      // The owner's defaults, shown as the defaults. The bonus is each sport's own, so no single number stands for all.
      expect(text).toContain(KOTH_PUBLIC_BONUS_LINE)
      expect(text).not.toMatch(/scores \+10/)
      expect(text).toMatch(/top 3 scorers/)
      expect(text).toMatch(/one from each position/)
      expect(text).toMatch(/bid FAAB/)
      // The rule set that lost (the design handoff's "most weeks wearing the crown wins") is not the product.
      expect(text).not.toMatch(/most weeks/i)
    }
  })

  it('links straight into creating a King of the Hill league, on a format the wizard accepts', () => {
    const format = SPECIALTY_PREVIEW_FORMATS['king-of-the-hill']
    const { getByTestId } = render(<SpecialtyFormatPreview format={format} />)
    const link = getByTestId('specialty-preview-create')
    expect(link.textContent).toBe('Create a King of the Hill league')
    expect(link.getAttribute('href')).toBe('/create-league?type=king_of_the_hill')
    expect(parseRequestedFormat(new URL(link.getAttribute('href')!, 'http://x').searchParams.get('type'))).toBe('king_of_the_hill')
    // All seven sports and both bases are named, because that is what the create screen offers.
    expect(KOTH_CREATE_SPORTS).toHaveLength(7)
    expect(format.today).toMatch(/NFL, NBA, NHL, MLB, college football, college basketball and soccer/)
    expect(format.today).toMatch(/Redraft or Keeper/)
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
    // King of the Hill is live at this path (its public page) and must NOT be redirected away.
    expect(redirects.some((r) => r.source === '/formats/king-of-the-hill')).toBe(false)
  })
})
