// @vitest-environment node
/**
 * The browser tab on /demo said "live sample data" while the demo was frozen on a finished week
 * (seen on production 2026-12-22). The banner on the page was right; the tab was a fixed string.
 * The title now comes from the same view the page renders.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = { view: null as unknown, throws: false }
const getDemoLeagueView = vi.fn(async () => {
  if (state.throws) throw new Error('database unreachable')
  return state.view
})
vi.mock('@/lib/demo-league/service', () => ({
  // Called through an arrow: the mock is set up before the line above has run.
  getDemoLeagueView: () => getDemoLeagueView(),
  isDemoUnavailable: (v: unknown) => Boolean(v && typeof v === 'object' && (v as { available?: boolean }).available === false),
}))

import { demoMetadata, demoTitleState } from '@/lib/demo-league/demoTitle'
import { demoPageMetadata } from '@/lib/demo-league/demoPageMetadata'

const read = (file: string) => readFileSync(path.join(process.cwd(), file), 'utf8').replace(/\r\n/g, '\n')

beforeEach(() => {
  state.view = null
  state.throws = false
})

describe('demo tab title', () => {
  it('says live only for a live demo, and finished week for a frozen one', () => {
    expect(demoMetadata('live').title).toBe('Demo league — live sample data · AllFantasy')
    expect(demoMetadata('frozen').title).toBe('Demo league — sample data from a finished week · AllFantasy')
    expect(demoMetadata('unknown').title).toBe('Demo league — sample data · AllFantasy')
    for (const s of ['frozen', 'unknown'] as const) {
      expect(String(demoMetadata(s).title)).not.toMatch(/live/i)
      expect(String(demoMetadata(s).description)).not.toMatch(/\blive\b/i)
    }
  })

  it('never lets a search engine index any of the three', () => {
    for (const s of ['live', 'frozen', 'unknown'] as const) expect(demoMetadata(s).robots).toEqual({ index: false, follow: false })
  })

  it('reads the state off the view the page renders', () => {
    expect(demoTitleState({ frozenWeek: 15 })).toBe('frozen')
    expect(demoTitleState({ frozenWeek: null })).toBe('live')
    expect(demoTitleState({})).toBe('live')
    expect(demoTitleState(null)).toBe('unknown')
    expect(demoTitleState(undefined)).toBe('unknown')
  })

  it('matches the banner wording word for word', () => {
    // The banner carries both lines; the title must be one of them, not a third phrasing.
    const banner = read('components/demo-league/DemoBanner.tsx')
    for (const s of ['live', 'frozen'] as const) {
      const line = String(demoMetadata(s).title).replace(' · AllFantasy', '')
      expect(banner).toContain(`>${line}</span>`)
    }
  })
})

describe('demoPageMetadata', () => {
  it('is frozen when the view is frozen, live when it is not', async () => {
    state.view = { demo: true, frozenWeek: 15 }
    expect((await demoPageMetadata()).title).toBe('Demo league — sample data from a finished week · AllFantasy')
    state.view = { demo: true, frozenWeek: null }
    expect((await demoPageMetadata()).title).toBe('Demo league — live sample data · AllFantasy')
  })

  it('claims neither when the demo is unavailable or cannot be read', async () => {
    state.view = { demo: true, available: false, reason: 'not_configured' }
    expect((await demoPageMetadata()).title).toBe('Demo league — sample data · AllFantasy')
    state.throws = true
    expect((await demoPageMetadata()).title).toBe('Demo league — sample data · AllFantasy')
  })
})

describe('the pages use it', () => {
  it('every demo page that shows the league sets its title from the view', () => {
    for (const page of ['app/demo/page.tsx', 'app/demo/standings/page.tsx', 'app/demo/teams/[slot]/page.tsx', 'app/demo/trades/page.tsx']) {
      const src = read(page)
      expect(src, page).toMatch(/^export async function generateMetadata\(\) \{\n  return demoPageMetadata\(\)\n\}/m)
      expect(src, page).toContain("import { demoPageMetadata } from '@/lib/demo-league/demoPageMetadata'")
    }
  })

  it('the shared layout claims neither state and reads no database', () => {
    const layout = read('app/demo/layout.tsx')
    expect(layout).toMatch(/^export const metadata: Metadata = demoMetadata\('unknown'\)$/m)
    // The per-format samples render inside this layout without a database. Anchored to line starts:
    // the layout's own comment names the module the pages use, and prose is not an import.
    expect(layout).not.toMatch(/^import .*(demoPageMetadata|demo-league\/service)/m)
    expect(layout).not.toMatch(/^export (async )?function generateMetadata/m)
    expect(layout).toMatch(/^import \{ demoMetadata \} from '@\/lib\/demo-league\/demoTitle'$/m)
  })
})
