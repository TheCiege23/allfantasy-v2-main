// @vitest-environment jsdom
/**
 * The tool intro pages (/tools/<slug>) and the footer they share.
 *
 * Every tool has Spanish text (lib/seo-landing/toolTextEs.ts), so every page is Spanish from top to bottom.
 */
import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const lang = vi.hoisted(() => ({ language: 'en' }))
const trackLandingToolVisit = vi.hoisted(() => vi.fn())
vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useLanguage: () => ({ language: lang.language, t: (k: string) => `t:${k}` }),
  useOptionalLanguage: () => ({ language: lang.language, t: (k: string) => `t:${k}` }),
}))
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'unauthenticated' }) }))
vi.mock('@/components/auth/useOptionalSession', () => ({ useOptionalSession: () => ({ data: null, status: 'unauthenticated' }) }))
vi.mock('@/components/i18n/LanguageToggle', () => ({ default: () => null }))
vi.mock('@/components/navigation/HomeTopNav', () => ({ default: () => null }))
vi.mock('@/lib/landing-analytics', () => ({ trackLandingToolVisit }))
const cookieLanguage = vi.hoisted(() => ({ value: undefined as string | undefined }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => (cookieLanguage.value ? { value: cookieLanguage.value } : undefined) }) }))

import ToolLandingClient from '@/app/tools/[tool]/ToolLandingClient'
import { generateMetadata } from '@/app/tools/[tool]/page'
import { SPORT_SLUGS, TOOL_CONFIG, TOOL_SLUGS } from '@/lib/seo-landing/config'
import { landingFooterMessages } from '@/lib/seo-landing/landingFooterCopy'
import { sportLinkName, toolLandingMessages, toolLandingText } from '@/lib/seo-landing/toolLandingCopy'
import { missingMessages } from '@/lib/i18n/messages'

afterEach(() => {
  cleanup()
  trackLandingToolVisit.mockClear()
  lang.language = 'en'
  cookieLanguage.value = undefined
})

const page = (slug: (typeof TOOL_SLUGS)[number], language: string) => {
  lang.language = language
  return render(<ToolLandingClient config={TOOL_CONFIG[slug]} />).container
}
/** English that has no business on a Spanish page. Product names and game terms are not in it. */
const ENGLISH = /\b(the|your|what|with|for|and|open|share|back|home|sports|leagues?|tools?|captions?|report|supported|related|company|mission|contact|privacy|find|more|does|how|can|do|all|who|rights)\b/i

/** Names that stay as they are in Spanish. */
const NAMES = /AllFantasy Home|AllFantasy|Social Pulse|Power Rankings|NCAA Bracket Challenge|Bracket Challenge|March Madness|Legacy|X y en la web/g

describe('the shared copy', () => {
  it('has a Spanish line for every English one', () => {
    expect(missingMessages(toolLandingMessages, 'es')).toEqual([])
    expect(missingMessages(landingFooterMessages, 'es')).toEqual([])
  })

  it('writes the sport links as their address in English', () => {
    expect(SPORT_SLUGS.map((s) => sportLinkName(s, 'en'))).toEqual(SPORT_SLUGS.map((s) => s.replace(/-/g, ' ')))
  })
})

describe.each(TOOL_SLUGS)('the %s intro page', (slug) => {
  const en = TOOL_CONFIG[slug]
  const es = toolLandingText(en, 'es')

  it('says everything the English page says', () => {
    expect(es.examples).toHaveLength(en.examples.length)
    expect(es.faqs ?? []).toHaveLength((en.faqs ?? []).length)
    for (const key of ['title', 'description', 'benefitSummary'] as const) expect(es[key], key).not.toBe(en[key])
    expect(es.title).toMatch(/ \| AllFantasy$/)
    // The address, the tool it opens and what search engines match on are not translated.
    expect([es.slug, es.openToolHref, es.keywords, es.relatedToolSlugs]).toEqual([en.slug, en.openToolHref, en.keywords, en.relatedToolSlugs])
  })

  it('is in Spanish from top to bottom, footer included', () => {
    const el = page(slug, 'es')
    expect(el.querySelector('h1')!.textContent).toBe(es.headline)
    expect(screen.getAllByRole('link', { name: 'Abrir la herramienta' }).map((a) => a.getAttribute('href'))).toEqual([en.openToolHref, en.openToolHref])
    for (const related of en.relatedToolSlugs) {
      expect(screen.getByTestId(`tool-landing-related-link-${related}`).textContent).toBe(toolLandingText(TOOL_CONFIG[related], 'es').headline)
    }
    const leaves = [...el.querySelectorAll('*')].flatMap((n) => [...n.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent!.trim()))
    const attributes = [...el.querySelectorAll('[aria-label],[alt],[title]')].flatMap((n) => [n.getAttribute('aria-label'), n.getAttribute('alt'), n.getAttribute('title')])
    const english = [...leaves, ...attributes].filter((s): s is string => !!s && !s.startsWith('t:') && ENGLISH.test(s.replace(NAMES, '')))
    expect(english).toEqual([])
  })

  it('is unchanged in English', () => {
    const text = page(slug, 'en').querySelector('article')!.textContent!
    for (const line of [en.headline, en.benefitSummary, ...en.examples, ...(en.faqs ?? []).flatMap((f) => [f.q, f.a]), 'What this tool does', "Who it's for"]) {
      expect(text).toContain(line)
    }
  })

  it('reports the visit in English, so one tool is one name in the numbers', () => {
    page(slug, 'es')
    expect(trackLandingToolVisit).toHaveBeenCalledWith({ path: `/tools/${slug}`, tool_name: en.headline })
  })

  it('names the browser tab in the reader’s language, and in English for a crawler', async () => {
    const params = Promise.resolve({ tool: slug })
    expect(JSON.stringify((await generateMetadata({ params })).title)).toContain(JSON.stringify(en.title).slice(1, -1))
    cookieLanguage.value = 'es'
    const meta = await generateMetadata({ params })
    expect(JSON.stringify(meta.title)).toContain(JSON.stringify(es.title).slice(1, -1))
    expect(JSON.stringify(meta.alternates)).toContain(`/tools/${slug}`)
  })
})

describe('moving a league', () => {
  it('names the platforms the English page names, joined in Spanish', () => {
    const names = (text: string) => ['Sleeper', 'ESPN', 'Yahoo', 'Fantrax', 'MFL', 'Fleaflicker'].filter((n) => text.includes(n))
    const es = toolLandingText(TOOL_CONFIG['league-transfer'], 'es').description
    expect(names(es)).toEqual(names(TOOL_CONFIG['league-transfer'].description))
    expect(es).not.toMatch(/ or /)
  })
})
