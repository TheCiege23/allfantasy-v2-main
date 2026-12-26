import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { isPrivatePage } from '@/lib/seo/privatePages'

vi.mock('@/lib/prisma', () => ({
  prisma: {
    blogArticle: { findMany: async () => [] },
    sportsPlayer: { findMany: async () => [{ name: 'Puka Nacua', sport: 'NFL', sleeperId: '9493' }] },
  },
}))

/** Every page as a URL path, with `[param]` kept, so a new screen is checked the day it is added. */
function pages(dir = 'app', url = ''): string[] {
  return readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((e) => {
    if (e.isFile()) return e.name === 'page.tsx' ? [url || '/'] : []
    if (!e.isDirectory() || (url === '' && (e.name === 'api' || e.name === 'e2e'))) return []
    return pages(`${dir}/${e.name}`, /^\(.*\)$/.test(e.name) ? url : `${url}/${e.name}`)
  })
}

describe('private pages stay out of search', () => {
  it('covers every screen that belongs to one league', () => {
    const league = pages().filter((p) => /\[(leagueId|bblId)\]/.test(p))
    expect(league.length).toBeGreaterThan(80)
    // Public on purpose: a commissioner publishes this page, and it has its own noindex until they do.
    expect(league.filter((p) => !isPrivatePage(p))).toEqual(['/standings/[leagueId]'])
  })

  it('never covers a page the sitemap asks search engines to list', async () => {
    const { GET } = await import('@/app/sitemap.xml/route')
    const xml = await (await GET()).text()
    const paths = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]!).pathname)
    expect(paths.length).toBeGreaterThan(40)
    expect(paths.filter(isPrivatePage)).toEqual([])
    expect(paths).not.toContain('/world-cup')
  })

  it('matches whole path segments, so a similar public name is safe', () => {
    for (const p of ['/', '/login', '/signup', '/zombie-league', '/league-types/zombie', '/creators', '/drafting', '/standings/x', '/players/a-b-1', '/blog/draft-tips', '/support', '/league-health', '/league-health/']) {
      expect(isPrivatePage(p), p).toBe(false)
    }
    for (const p of ['/app', '/app/coach', '/Survivor/x/intel', '/blog/draft/x', '/wallet/', '/zombie/universe/x', '/league-health/1000001', '/league-health/save']) {
      expect(isPrivatePage(p), p).toBe(true)
    }
  })

  it('is sent by the middleware on the private page only', async () => {
    const { middleware } = await import('@/middleware')
    const tag = async (path: string) => (await middleware(new NextRequest(`https://www.allfantasy.ai${path}`))).headers.get('x-robots-tag')
    expect(await tag('/survivor/x/intel')).toBe('noindex')
    expect(await tag('/zombie-league')).toBeNull()
  })
})

describe('the home page in two languages', () => {
  it('gives each language its own address after Next resolves it', async () => {
    const { generateMetadata } = await import('@/app/page')
    const { resolveAlternates } = await import('next/dist/lib/metadata/resolvers/resolve-basics')
    const canonical = async (lang?: string) => {
      const meta = await generateMetadata({ searchParams: Promise.resolve(lang ? { lang } : {}) })
      const out = await (resolveAlternates as any)(meta.alternates, meta.metadataBase, Promise.resolve('/'), { trailingSlash: false })
      return { canonical: String(out.canonical.url), es: String(out.languages.es[0].url) }
    }
    const es = 'https://www.allfantasy.ai/?lang=es'
    expect(await canonical('es')).toEqual({ canonical: es, es })
    expect(await canonical()).toEqual({ canonical: 'https://www.allfantasy.ai/', es })
  })
})
