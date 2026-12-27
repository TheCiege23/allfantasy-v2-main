// @vitest-environment jsdom
/**
 * The tool intro pages (/tools/<slug>) and the footer they share.
 *
 * Career Share has Spanish text, so its whole page is Spanish. A tool without it keeps an English page:
 * Spanish headings over English paragraphs would be worse than either language.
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

describe('Career Share intro page', () => {
  it('has a Spanish line for every English one', () => {
    expect(missingMessages(toolLandingMessages, 'es')).toEqual([])
    expect(missingMessages(landingFooterMessages, 'es')).toEqual([])
    const en = TOOL_CONFIG['career-share']
    const es = toolLandingText(en, 'es')
    expect(es.examples).toHaveLength(en.examples.length)
    expect(es.faqs).toHaveLength(en.faqs!.length)
    expect(Object.keys(es.relatedNames!).sort()).toEqual([...en.relatedToolSlugs].sort())
  })

  it('is in Spanish from top to bottom, footer included', () => {
    const el = page('career-share', 'es')
    expect(el.querySelector('h1')!.textContent).toBe('Comparte tu trayectoria')
    expect(screen.getAllByRole('link', { name: 'Abrir la herramienta' }).map((a) => a.getAttribute('href'))).toEqual(['/career-share', '/career-share'])
    expect(screen.getByRole('link', { name: 'Compartir en Facebook' })).not.toBeNull()
    expect(screen.getByRole('link', { name: 'Comparar mánagers' }).getAttribute('href')).toBe('/tools/manager-compare')
    const leaves = [...el.querySelectorAll('*')].flatMap((n) => [...n.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent!.trim()))
    const attributes = [...el.querySelectorAll('[aria-label],[alt],[title]')].flatMap((n) => [n.getAttribute('aria-label'), n.getAttribute('alt'), n.getAttribute('title')])
    const english = [...leaves, ...attributes].filter((s): s is string => !!s && !s.startsWith('t:') && ENGLISH.test(s))
    expect(english).toEqual([])
  })

  it('keeps the visit report in English, so one tool is one name in the numbers', () => {
    page('career-share', 'es')
    expect(trackLandingToolVisit).toHaveBeenCalledWith({ path: '/tools/career-share', tool_name: 'Career Share' })
  })

  it('names the browser tab in the reader’s language, and in English for a crawler', async () => {
    const params = Promise.resolve({ tool: 'career-share' })
    expect(JSON.stringify((await generateMetadata({ params })).title)).toContain('Career Share – AI Fantasy Social Captions')
    cookieLanguage.value = 'es'
    const es = await generateMetadata({ params })
    expect(JSON.stringify(es.title)).toContain('Comparte tu trayectoria')
    expect(JSON.stringify(es.alternates)).toContain('/tools/career-share')
  })
})

describe('the other tools’ intro pages', () => {
  it.each(TOOL_SLUGS.filter((s) => s !== 'career-share'))('%s stays in one language: its article is the English one', (slug) => {
    const english = page(slug, 'en').querySelector('article')!.textContent
    cleanup()
    const spanish = page(slug, 'es').querySelector('article')!.textContent
    // The share label follows the reader on its own, as the page's top bar does.
    expect(spanish!.replace('Compartir:', 'Share:')).toBe(english)
  })

  it('writes the sport links as their address in English', () => {
    expect(SPORT_SLUGS.map((s) => sportLinkName(s, 'en'))).toEqual(SPORT_SLUGS.map((s) => s.replace(/-/g, ' ')))
  })
})
