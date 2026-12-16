import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { shareFontOptions } from '@/lib/fonts/shareFontOptions'
import { GOOGLE_FONTS_STYLESHEET_HREF } from '@/lib/fonts/googleFontsStylesheet'

const read = (file: string) => readFileSync(file, 'utf8')
const styles = read('app/globals.css')
const landing = read('components/core-app/screens/home-tour.css')

describe('Landing page and exported artwork', () => {
  it('keeps the field art, night background and cyan accent consistent across previews', () => {
    const hero = landing.match(/\.af-field\{([^}]+)\}/)?.[1] ?? ''
    expect(hero).toContain('--ice:#65e4fa')
    expect(hero).toContain('#06111e')
    expect(styles).toContain('--af-ice: #65e4fa')
    expect(styles).toContain('--af-night: #06111e')
    expect(landing).toMatch(/\.af-lp-hero:before\{[^}]*var\(--af-field-art\)/)
    expect(styles).toMatch(/\.af-field-card \{[^}]*var\(--af-field-art\)/)
  })

  it('gives the server renderer the same local font files as the browser', async () => {
    const [{ fonts }, again] = await Promise.all([shareFontOptions(), shareFontOptions()])
    expect(fonts).toBeDefined()
    expect(again.fonts).toBe(fonts)
    expect(new Set(fonts?.map(f => f.name))).toEqual(new Set([
      'Archivo', 'Anton', 'Sedgwick Ave Display', 'Permanent Marker', 'JetBrains Mono',
    ]))
    for (const { name, weight, data } of fonts ?? []) {
      const slug = name.toLowerCase().replaceAll(' ', '-')
      const filename = 'fonts/landing/' + slug + '-latin-' + weight + '-normal.woff'
      expect(data.subarray(0, 4).toString()).toBe('wOFF')
      expect(data.equals(readFileSync('public/' + filename))).toBe(true)
      expect(styles).toContain("url('/" + filename + "')")
      expect(GOOGLE_FONTS_STYLESHEET_HREF).toContain('family=' + name.replaceAll(' ', '+'))
    }
  })
})
