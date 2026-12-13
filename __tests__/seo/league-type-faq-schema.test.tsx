import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { LEAGUE_TYPE_SLUGS } from '@/lib/seo-landing/league-type-pages'

/*
 * Work order 2026-12-12 §5.4: every format page carries FAQPage structured data, and it lists exactly
 * the questions the page shows. Google drops (and can penalise) FAQ markup that does not match the
 * visible text, so the two are compared on the rendered HTML, not on the shared helper.
 */
vi.mock('@/components/navigation/HomeTopNav', () => ({ default: () => null }))
vi.mock('@/components/landing/SeoLandingFooter', () => ({ default: () => null }))
vi.mock('next/image', () => ({ default: () => null }))

function decode(s: string): string {
  return s
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

describe('league type pages: FAQ structured data (§5.4)', () => {
  it.each(LEAGUE_TYPE_SLUGS)('%s: FAQPage lists exactly the questions on the page', async (slug) => {
    const { default: LeagueTypePage } = await import('@/app/league-types/[type]/page')
    const html = renderToStaticMarkup(await LeagueTypePage({ params: Promise.resolve({ type: slug }) }))

    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) =>
      JSON.parse(m[1]),
    )
    const faq = blocks.find((b) => b['@type'] === 'FAQPage')
    expect(faq, slug).toBeTruthy()
    const schemaQuestions: string[] = faq.mainEntity.map((q: { name: string }) => q.name)
    expect(schemaQuestions.length).toBeGreaterThan(2)

    // The questions a reader can open, in page order: each FAQ is a <details> whose <summary> is the question.
    const shownQuestions = [...html.matchAll(/<summary[^>]*>([\s\S]*?)<\/summary>/g)].map((m) =>
      decode(m[1].replace(/<[^>]+>/g, '')).trim(),
    )
    expect(schemaQuestions).toEqual(shownQuestions)

    const visible = decode(html.replace(/<script[\s\S]*?<\/script>/g, ''))
    for (const q of faq.mainEntity) expect(visible).toContain(q.acceptedAnswer.text)
  })
})
