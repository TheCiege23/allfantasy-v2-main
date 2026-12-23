/**
 * /import/<platform> pages for a platform that is OFF in provider-ui-config must read as "coming
 * soon" everywhere a visitor or a crawler looks: <title>, description, h1, intro, and the FAQ that is
 * published as FAQPage structured data. A disclaimer above live copy was not enough — the FAQ told
 * Google "Can I import one Yahoo league by ID? Yes." about a path that refuses every request.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.doUnmock('@/lib/league-import/provider-ui-config')
  vi.resetModules()
})

describe('platform landing copy follows availability', () => {
  it('Yahoo, when switched off, renders the coming-soon block, with no claim that import works', async () => {
    vi.resetModules()
    vi.doMock('@/lib/league-import/provider-ui-config', async (importActual) => ({
      ...(await importActual<typeof import('@/lib/league-import/provider-ui-config')>()),
      isImportProviderAvailable: (p: string) => p !== 'yahoo',
    }))
    const { getPlatformLandingForDisplay } = await import('@/lib/league-import/platformLandingCopy')
    const yahoo = getPlatformLandingForDisplay('yahoo')!
    expect(yahoo.heading).toMatch(/coming soon/i)
    expect(yahoo.title).toMatch(/coming soon/i)
    expect(yahoo.description).toMatch(/testing its new Yahoo connection/i)
    const faqText = yahoo.faq.map((f) => `${f.q} ${f.a}`).join(' ')
    expect(faqText).not.toMatch(/by ID instead/i)
    expect(faqText).toMatch(/testing our new Yahoo connection/i)
  })

  it('a live platform keeps its live copy untouched', async () => {
    const { getPlatformLanding, getPlatformLandingForDisplay } = await import('@/lib/league-import/platformLandingCopy')
    expect(getPlatformLandingForDisplay('sleeper')).toEqual(getPlatformLanding('sleeper'))
  })

  it('Yahoo is live, so its live copy shows', async () => {
    const { getPlatformLandingForDisplay } = await import('@/lib/league-import/platformLandingCopy')
    expect(getPlatformLandingForDisplay('yahoo')!.heading).toBe('Import your Yahoo league')
  })
})
