import { existsSync, readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const nextConfig = require('../next.config.js')

const resolveConfig = async () => {
  const config = typeof nextConfig === 'function' ? await nextConfig('phase-production-build', {}) : nextConfig
  return config as { htmlLimitedBots?: RegExp }
}

describe('page tags in <head>', () => {
  it('reach search crawlers, including the ones Next leaves out', async () => {
    const { htmlLimitedBots } = await resolveConfig()
    expect(htmlLimitedBots).toBeInstanceOf(RegExp)
    for (const ua of [
      'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X) Chrome/131 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
      'Mozilla/5.0 (compatible; OAI-SearchBot/1.0)',
      'Mozilla/5.0 (compatible; PerplexityBot/1.0)',
      'facebookexternalhit/1.1',
      'Twitterbot/1.0',
    ]) expect(ua).toMatch(htmlLimitedBots!)
  })

  it('leave people on the faster streamed page', async () => {
    const { htmlLimitedBots } = await resolveConfig()
    for (const ua of [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1',
      'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
    ]) expect(ua).not.toMatch(htmlLimitedBots!)
  })
})

describe('landing page weight', () => {
  const css = readFileSync('app/globals.css', 'utf8')
  const fonts = [...css.matchAll(/src: url\('(\/fonts\/landing\/[^']+\.woff2)'\) format\('woff2'\), url\('(\/fonts\/landing\/[^']+\.woff)'\)/g)]

  it('offers the smaller font file first, with the old one behind it', () => {
    expect(fonts.length).toBe((css.match(/\/fonts\/landing\/[^']+\.woff'/g) ?? []).length)
    expect(fonts.length).toBeGreaterThan(10)
    for (const [, small, fallback] of fonts) {
      expect(readFileSync(`public${small}`).subarray(0, 4).toString()).toBe('wOF2')
      expect(existsSync(`public${fallback}`)).toBe(true)
      expect(statSync(`public${small}`).size).toBeLessThan(statSync(`public${fallback}`).size)
    }
  })

  it('keeps the faint shield behind the hero under 20 KB', () => {
    const tour = readFileSync('components/core-app/screens/home-tour.css', 'utf8')
    const art = tour.match(/\.af-ghost\{[^}]*url\('([^']+)'\)/)?.[1]
    expect(art).toBeTruthy()
    expect(statSync(`public${art}`).size).toBeLessThan(20_000)
  })
})
