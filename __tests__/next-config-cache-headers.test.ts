import path from 'node:path'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * Work order 2026-12-12 §3.7 and §3.8: optimized images are cached 30 days, and /public media is
 * cached a day with a week of stale-while-revalidate, without touching /_next/static's immutable
 * rule. The source pattern is checked with Next's own path matcher, not a hand-written regex.
 */
const require = createRequire(import.meta.url)
const { pathToRegexp } = require('next/dist/compiled/path-to-regexp') as {
  pathToRegexp: (p: string, keys?: unknown[]) => RegExp
}

type HeaderRule = { source: string; headers: { key: string; value: string }[] }

async function load(nodeEnv: string) {
  vi.resetModules()
  vi.stubEnv('NODE_ENV', nodeEnv)
  const configPath = path.join(process.cwd(), 'next.config.js')
  delete require.cache[configPath]
  const loaded = require(configPath)
  const config = typeof loaded === 'function' ? loaded('phase-production-server', { defaultConfig: {} }) : loaded
  return config as { images: { minimumCacheTTL?: number }; headers: () => Promise<HeaderRule[]> }
}

/** The Cache-Control a path ends up with: Next applies every matching rule, the last one wins. */
function cacheControlFor(rules: HeaderRule[], pathname: string): string | undefined {
  let value: string | undefined
  for (const r of rules) {
    if (!pathToRegexp(r.source, []).test(pathname)) continue
    const h = r.headers.find((x) => x.key === 'Cache-Control')
    if (h) value = h.value
  }
  return value
}

afterEach(() => vi.unstubAllEnvs())

describe('cache headers in production', () => {
  it('keeps optimized images for 30 days', async () => {
    expect((await load('production')).images.minimumCacheTTL).toBe(2592000)
  })

  it('caches /public media for a day, keeps _next/static immutable and leaves pages and the service worker alone', async () => {
    const rules = await (await load('production')).headers()
    const day = 'public, max-age=86400, stale-while-revalidate=604800'
    expect(cacheControlFor(rules, '/league-type-devy-intro.mp4')).toBe(day)
    expect(cacheControlFor(rules, '/crests/af-crest.svg')).toBe(day)
    expect(cacheControlFor(rules, '/badges/rookie.webp')).toBe(day)
    expect(cacheControlFor(rules, '/Football.PNG')).toBe(day)
    expect(cacheControlFor(rules, '/_next/static/chunks/app-abc123.svg')).toBe('public, max-age=31536000, immutable')
    expect(cacheControlFor(rules, '/sw.js')).toBe('no-cache, no-store, must-revalidate')
    expect(cacheControlFor(rules, '/league/abc')).toBeUndefined()
    expect(cacheControlFor(rules, '/_next/image')).toBeUndefined()
  })
})
