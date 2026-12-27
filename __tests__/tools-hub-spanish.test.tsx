import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

/** The Tools Hub in Spanish: every card carries the name of the page it opens, and no heading is left in English. */
const h = vi.hoisted(() => ({ language: 'en' }))
vi.mock('@/components/i18n/LanguageProviderClient', async () => {
  const { translations } = await import('@/lib/i18n/translations')
  const value = () => ({ language: h.language, t: (k: string) => (translations as Record<string, Record<string, string>>)[h.language]?.[k] ?? k })
  return { useLanguage: value, useOptionalLanguage: value }
})
const cookie = vi.hoisted(() => ({ value: undefined as string | undefined }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => (cookie.value ? { value: cookie.value } : undefined) }) }))
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push() {}, replace() {} }), usePathname: () => '/tools-hub' }))
vi.mock('@/components/navigation/HomeTopNav', () => ({ default: () => null }))
vi.mock('@/components/landing/SeoLandingFooter', () => ({ default: () => null }))

import ToolsHubClient from '@/app/tools-hub/ToolsHubClient'
import { generateMetadata } from '@/app/tools-hub/page'
import { missingMessages } from '@/lib/i18n/messages'
import { TOOL_CONFIG, TOOL_SLUGS, TOOLS_HUB_TITLE } from '@/lib/seo-landing/config'
import { toolLandingText } from '@/lib/seo-landing/toolLandingCopy'
import { getAllSports, getAllTools } from '@/lib/tool-hub'
import { toolsHubMessages } from '@/lib/tool-hub/toolsHubMessages'
import { translations } from '@/lib/i18n/translations'

afterEach(() => {
  cleanup()
  h.language = 'en'
})
const hub = (language: string) => {
  h.language = language
  return render(<ToolsHubClient sports={getAllSports()} tools={getAllTools()} />).container
}
const lines = (root: ParentNode) => new Set([...root.querySelectorAll('*')].flatMap((el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent!.trim())).filter((s) => /[A-Za-z]{3}/.test(s)))

describe('Tools Hub in Spanish', () => {
  it('has a Spanish line for every one of its own', () => expect(missingMessages(toolsHubMessages, 'es')).toEqual([]))

  it('names each tool as its own page does', () => {
    hub('es')
    for (const slug of TOOL_SLUGS) {
      const name = toolLandingText(TOOL_CONFIG[slug], 'es').headline
      expect(screen.getByTestId(`tools-hub-tool-detail-${slug}`).textContent, slug).toBe(name)
      const shared = (translations.es as Record<string, string>)[`toolsHub.tool.${slug}.headline`]
      if (shared) expect(shared, slug).toBe(name)
    }
  })

  it('leaves no heading, badge or description in English', () => {
    const en = lines(hub('en'))
    cleanup()
    const es = lines(hub('es'))
    expect(es.size).toBeGreaterThan(40)
    // Names, and the addresses the cards print.
    const shared = /^\/|^(Chimmy|Draft|Bracket|Bracket Challenge|NCAA Bracket Challenge|Power Rankings|Social Pulse|AllFantasy Legacy|Sports App|NFL|NBA|MLB|NHL)$/
    expect([...es].filter((s) => en.has(s) && !shared.test(s))).toEqual([])
  })

  it('names the browser tab in Spanish, and in English for a crawler', async () => {
    expect(JSON.stringify((await generateMetadata()).title)).toContain(TOOLS_HUB_TITLE)
    cookie.value = 'es'
    expect(JSON.stringify((await generateMetadata()).title)).toContain('Herramientas de fantasy')
    cookie.value = undefined
  })

  it('is unchanged in English', () => {
    const en = lines(hub('en'))
    for (const s of ['Trending tools', 'Trending', 'Quick launch', 'Best tool for me', 'Live', 'Season Strategy Planner', TOOL_CONFIG['season-strategy'].description]) expect(en, s).toContain(s)
  })
})
