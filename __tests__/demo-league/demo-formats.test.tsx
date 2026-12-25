// @vitest-environment node
/**
 * Per-format sample demos (/demo/formats/*).
 *
 * These pages must work with NO database: prisma is mocked to throw, which proves no format
 * page reaches it. They must also be deterministic (same sample every visit), cover every
 * format the create-league wizard offers, and link "Create a league like this" to a format
 * the wizard accepts.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { demoHrefFor } from '@/lib/demo-league/demoLinks'

// Every access is RECORDED as well as thrown: some demo code catches errors (the source-config
// read returns null on failure), so a throw alone could be swallowed and the test still pass.
const dbTouches = vi.hoisted(() => [] as string[])
vi.mock('@/lib/prisma', () => ({
  prisma: new Proxy({}, {
    get: (_t, prop) => {
      dbTouches.push(String(prop))
      throw new Error('format demos must not touch the database')
    },
  }),
}))
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => React.createElement('a', { href, ...rest }, children),
}))
// Nobody is signed in: the demo header only reads the session to choose its way out.
vi.mock('next-auth/react', () => ({ useSession: () => ({ status: 'unauthenticated', data: null }) }))
let pathname = '/demo/formats'
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  // The demo frame and the app's own League Home (rendered on every format page) read these.
  useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {}, back: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND')
  },
}))

const CATALOG_IDS = ['redraft', 'pirate', 'dynasty', 'keeper', 'best_ball', 'idp', 'salary_cap', 'devy', 'c2c', 'guillotine', 'survivor_guillotine', 'zombie', 'survivor', 'big_brother', 'king_of_the_hill']

describe('format demos', () => {
  it('cover every create-league concept, each with a wizard type the wizard accepts', async () => {
    const { FORMAT_DEMO_META } = await import('@/lib/demo-league/formats/registry')
    const { parseRequestedFormat } = await import('@/lib/create-league-v2/requestedFormat')
    expect(FORMAT_DEMO_META.map((f) => f.wizardType).sort()).toEqual([...CATALOG_IDS].sort())
    for (const f of FORMAT_DEMO_META) {
      expect(parseRequestedFormat(f.wizardType), f.id).toBe(f.wizardType)
      expect(fs.existsSync(path.join(process.cwd(), 'public', f.poster)), `${f.id} poster ${f.poster}`).toBe(true)
    }
    // Drift guard: a concept added to the create-league catalog needs a demo here.
    const catalog = fs.readFileSync(path.join(process.cwd(), 'lib/league-creation/options-catalog-seed-data.ts'), 'utf8')
    const conceptBlock = catalog.slice(catalog.indexOf('concepts: ['), catalog.indexOf('sports: ALL_SPORTS'))
    const catalogIds = [...conceptBlock.matchAll(/id: '([a-z0-9_]+)'/g)].map((m) => m[1]).filter((id) => id !== 'tournament')
    expect([...new Set(catalogIds)].sort()).toEqual([...CATALOG_IDS].sort())
    // First in the file, so it pays the cold transform of the registry and the real format screens it
    // now reaches — 30s+ on a loaded machine (measured 2026-11-15), for a check that itself is instant.
  }, 60_000)

  it('are deterministic: the same sample on every build', async () => {
    const { FORMAT_DEMO_META } = await import('@/lib/demo-league/formats/registry')
    const { buildSampleBase } = await import('@/lib/demo-league/formats/sample')
    for (const f of FORMAT_DEMO_META) {
      const a = buildSampleBase({ seed: f.id })
      const b = buildSampleBase({ seed: f.id })
      expect(JSON.stringify(a.view)).toBe(JSON.stringify(b.view))
    }
  })

  it('render every format page without a database, labelled as example data', async () => {
    const Layout = (await import('@/app/demo/layout')).default
    const FormatPage = (await import('@/app/demo/formats/[format]/page')).default
    const StandingsPage = (await import('@/app/demo/formats/[format]/standings/page')).default
    const { FORMAT_DEMO_META } = await import('@/lib/demo-league/formats/registry')

    // The grid at /demo/formats was retired to /league-types (the /demo census, 2026-12-04). The rail
    // is how the demo reaches every type now: all of them, with redraft as the redraft league itself.
    const { demoRailItems } = await import('@/lib/demo-league/demoRail')
    const railHrefs = demoRailItems().map((r) => r.href)
    for (const f of FORMAT_DEMO_META) expect(railHrefs).toContain(f.id === 'redraft' ? '/demo/redraft' : `/demo/formats/${f.id}`)
    expect(railHrefs).not.toContain('/demo/formats/redraft')

    for (const f of FORMAT_DEMO_META) {
      pathname = `/demo/formats/${f.id}`
      const html = renderToStaticMarkup(React.createElement(Layout, null, await FormatPage({ params: Promise.resolve({ format: f.id }) })))
      expect(html, f.id).toContain('Demo league — example data')
      expect(html, f.id).toContain(`/create-league?type=${f.wizardType}`)
      // Sample team names come from the alias pool, never the generator's internal labels.
      expect(html, f.id).not.toMatch(/sample (owner|team) \d/i)
      // A sample has no team pages behind it.
      expect(html, f.id).not.toContain('/demo/teams/')

      // Its standings, on the app's own Standings screen.
      pathname = `/demo/formats/${f.id}/standings`
      const st = renderToStaticMarkup(React.createElement(Layout, null, await StandingsPage({ params: Promise.resolve({ format: f.id }) })))
      expect(st, `${f.id} standings`).toContain('Demo league — example data')
      expect(st, `${f.id} standings`).not.toMatch(/sample (owner|team) \d/i)
    }
    expect(dbTouches, 'prisma accessed while rendering format demos').toEqual([])
    // 28 pages through the app's real screens; a cold first render takes well over the default 30s.
  }, 120_000)

  it('five types show their own app screen, and no type page links into a signed-in page', async () => {
    const FormatPage = (await import('@/app/demo/formats/[format]/page')).default
    const { FORMAT_DEMO_META } = await import('@/lib/demo-league/formats/registry')
    const withReal: Record<string, string> = {
      devy: 'devy', zombie: 'zombie', 'salary-cap': 'salary-cap', 'big-brother': 'big-brother', 'survivor-guilly': 'survivor-guilly',
    }
    for (const f of FORMAT_DEMO_META) {
      pathname = `/demo/formats/${f.id}`
      const html = renderToStaticMarkup(await FormatPage({ params: Promise.resolve({ format: f.id }) }))
      if (withReal[f.id]) expect(html, f.id).toContain(`data-testid="format-real-screen-${withReal[f.id]}"`)
      else expect(html, f.id).not.toContain('data-testid="format-real-screen-')
      // An href into the signed-in app would send a visitor to a login wall for a league that does not
      // exist. The real Home renders some (/core/standings?league=…); DemoCoreShell rewrites those in the
      // browser via demoHrefFor — so every signed-in href on the page must be one it rewrites.
      const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, '&'))
      const signedIn = hrefs.filter((h) => /^\/(league|core|api|settings|dashboard)(\/|\?|$)/.test(h))
      expect(signedIn.filter((h) => demoHrefFor(h, `/demo/formats/${f.id}`) == null), f.id).toEqual([])
    }
  })

  it('elimination formats draw Eliminated / On the bubble on the standings, never a playoff line', async () => {
    const StandingsPage = (await import('@/app/demo/formats/[format]/standings/page')).default
    for (const id of ['guillotine', 'survivor', 'survivor-guilly']) {
      pathname = `/demo/formats/${id}/standings`
      const html = renderToStaticMarkup(await StandingsPage({ params: Promise.resolve({ format: id }) }))
      expect(html, id).toContain('Eliminated')
      expect(html, id).not.toMatch(/PLAYOFF LINE|Playoff line/)
    }
  })

  it('404s an unknown format', async () => {
    const FormatPage = (await import('@/app/demo/formats/[format]/page')).default
    await expect(FormatPage({ params: Promise.resolve({ format: 'not-a-format' }) })).rejects.toThrow('NEXT_NOT_FOUND')
  })

  it('elimination formats rank by season points, not a made-up W-L record', async () => {
    const { getFormatDemo } = await import('@/lib/demo-league/formats/registry')
    for (const id of ['guillotine', 'survivor', 'survivor-guilly']) expect(getFormatDemo(id)!.standingsMode, id).toBe('points')
  })
})

describe('?type= on create-league', () => {
  it('parses only real formats', async () => {
    const { parseRequestedFormat } = await import('@/lib/create-league-v2/requestedFormat')
    expect(parseRequestedFormat('Guillotine')).toBe('guillotine')
    expect(parseRequestedFormat('tournament')).toBeNull()
    expect(parseRequestedFormat('<script>')).toBeNull()
    expect(parseRequestedFormat(undefined)).toBeNull()
  })

  it('applies the format with the same transition a tile tap runs, keeping the rest of a draft', async () => {
    const { applyRequestedFormat } = await import('@/lib/create-league-v2/requestedFormat')
    const { DEFAULT_V2_STATE } = await import('@/lib/create-league-v2/state')
    const { freshCreateLeagueState } = await import('@/components/create-league-v2/CreateLeagueWizard')
    const start = { ...freshCreateLeagueState(DEFAULT_V2_STATE), name: 'My half-filled draft' }
    const formats = ['redraft', 'keeper', 'dynasty', 'best_ball', 'guillotine', 'zombie', 'big_brother', 'pirate', 'salary_cap', 'devy', 'c2c', 'survivor', 'survivor_guillotine'] as const
    for (const f of formats) {
      const next = applyRequestedFormat(start, f)
      expect(next.leagueType, f).toBe(f)
      expect(next.name, f).toBe('My half-filled draft')
      expect(next.scoringPresetId, f).toBeTruthy()
    }
    const idp = applyRequestedFormat(start, 'idp')
    expect(idp.leagueType).toBe('redraft')
    expect(idp.idpSelected).toBe(true)
  })
})
