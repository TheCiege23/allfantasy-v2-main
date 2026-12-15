/**
 * Season Wrapped (2026-12-15): the season recap told one slide at a time.
 *   - the slide model (lib/season-recap/seasonWrappedSlides.ts): one slide per award the recap HAS,
 *     worded exactly like that award's share card, building to the champion;
 *   - the deck (components/league/SeasonWrappedDeck.tsx): reader-driven, shareable, closable;
 *   - the Play button on the recap screen.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}))
const lang = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', async () => {
  const { translations } = await import('@/lib/i18n/translations')
  return {
    useOptionalLanguage: () => ({
      language: lang.language,
      tInterpolate: (key: string, vars: Record<string, string | number> = {}) => {
        const table = (translations as unknown as Record<string, Record<string, string>>)[lang.language]
        const raw = table[key] ?? key
        return raw.replace(/\{\{(\w+)\}\}/g, (_, k) => String(vars[k] ?? ''))
      },
    }),
  }
})
const share = vi.hoisted(() => ({ shareCardImage: vi.fn(async () => 'downloaded' as 'shared' | 'downloaded' | 'failed') }))
vi.mock('@/components/decide/shareCard', () => share)

import { SeasonRecapView } from '@/components/league/SeasonRecapView'
import { SeasonWrappedDeck } from '@/components/league/SeasonWrappedDeck'
import { buildSeasonWrappedSlides, seasonWrappedAwardOrder } from '@/lib/season-recap/seasonWrappedSlides'
import { SEASON_RECAP_CARD_AWARDS, seasonRecapCardAwards, seasonRecapCardView } from '@/lib/share/seasonRecapCard'
import { translations } from '@/lib/i18n/translations'
import { RECAP_LEAGUE_ID, RECAP_SEASON, recapFixture } from './recapFixture'

const recap = recapFixture()
const t = (key: string, vars: Record<string, string | number> = {}) =>
  ((translations as unknown as Record<string, Record<string, string>>).en[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, k) => String(vars[k] ?? ''))

beforeEach(() => {
  lang.language = 'en'
  share.shareCardImage.mockClear()
  share.shareCardImage.mockResolvedValue('downloaded')
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the slide model', () => {
  it('the telling order names every award exactly once, and ends runner-up then champion', () => {
    const order = seasonWrappedAwardOrder()
    expect([...order].sort()).toEqual([...SEASON_RECAP_CARD_AWARDS].sort())
    expect(new Set(order).size).toBe(order.length)
    expect(order.slice(-2)).toEqual(['runnerUp', 'champion'])
  })

  it('🛑 is a cover, then one slide per award the recap has — no more, no fewer — champion last', () => {
    const slides = buildSeasonWrappedSlides(recap)
    const has = seasonRecapCardAwards(recap)
    expect(has.length).toBeGreaterThan(5) // the fixture is a full season; an empty one would prove nothing
    expect(slides[0]).toMatchObject({ id: 'cover', award: null, kicker: '2026 SEASON WRAPPED', detail: '4 teams · 1 trade' })
    expect(slides.slice(1).map((s) => s.award).sort()).toEqual([...has].sort())
    expect(slides[slides.length - 1]).toMatchObject({ award: 'champion', title: 'Bears', champion: true })
    expect(slides[slides.length - 2]).toMatchObject({ award: 'runnerUp', title: 'Aces' })
  })

  it('🛑 words each slide exactly as that award’s share card does', () => {
    for (const slide of buildSeasonWrappedSlides(recap).slice(1)) {
      const card = seasonRecapCardView(recap, slide.award!)!
      expect({ kicker: slide.kicker, title: slide.title, value: slide.value, detail: slide.detail }).toEqual({
        kicker: card.kicker,
        title: card.title,
        value: card.value,
        detail: card.detail,
      })
    }
  })

  it('leaves out an award the season does not have, and has no deck at all for a recap with none', () => {
    const noTitle = recapFixture({ championRosterId: null, runnerUpRosterId: null })
    const awards = buildSeasonWrappedSlides(noTitle).map((s) => s.award)
    expect(awards).not.toContain('champion')
    expect(awards).not.toContain('runnerUp')
    const empty = { ...recap, champion: null, runnerUp: null, topSeed: null, mostPointsFor: null, highestScoringPlayer: null, playerOfTheYear: null,
      managerOfTheYear: null, worstToFirst: null, highestWeek: null, biggestBlowout: null, closestGame: null, bestTrade: null, worstTrade: null,
      bestPickup: null, mostImproved: null, lowerBracket: null }
    expect(buildSeasonWrappedSlides(empty)).toEqual([])
  })

  it('speaks Spanish when asked', () => {
    const slides = buildSeasonWrappedSlides(recap, 'es')
    expect(slides[0]).toMatchObject({ kicker: 'TEMPORADA 2026', detail: '4 equipos · 1 intercambio' })
    expect(slides[slides.length - 1]!.kicker).toBe('2026 CAMPEÓN')
  })
})

describe('the deck', () => {
  const slides = buildSeasonWrappedSlides(recap)
  const open = (onClose = vi.fn()) => {
    render(<SeasonWrappedDeck leagueId={RECAP_LEAGUE_ID} season={RECAP_SEASON} slides={slides} language="en" t={t} onClose={onClose} />)
    return onClose
  }
  const current = () => screen.getByTestId('season-wrapped-slide').getAttribute('data-slide')

  it('opens on the cover as a labelled dialog that holds focus, with nothing to share yet', () => {
    open()
    const dialog = screen.getByRole('dialog', { name: '2026 season wrapped' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(document.activeElement).toBe(dialog)
    expect(current()).toBe('cover')
    expect(screen.getByText(`1 of ${slides.length}`)).toBeTruthy()
    expect(screen.queryByTestId('season-wrapped-share')).toBeNull()
    expect((screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('Next and Back move one slide; the arrow keys do the same; it stops at both ends', () => {
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(current()).toBe(slides[1]!.id)
    expect(screen.getByText(`2 of ${slides.length}`)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(current()).toBe('cover')
    const dialog = screen.getByRole('dialog')
    fireEvent.keyDown(dialog, { key: 'ArrowLeft' })
    expect(current()).toBe('cover')
    for (let i = 0; i < slides.length + 3; i += 1) fireEvent.keyDown(dialog, { key: 'ArrowRight' })
    expect(current()).toBe('champion')
    expect(screen.getByText('Bears')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull()
  })

  it('🛑 shares the slide as THAT award’s card for THIS league and season, and says what happened', async () => {
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    const first = slides[1]!
    fireEvent.click(screen.getByTestId('season-wrapped-share'))
    expect(share.shareCardImage).toHaveBeenCalledWith(
      `/api/share/rivalry-card?kind=season_recap&leagueId=${RECAP_LEAGUE_ID}&season=${RECAP_SEASON}&award=${first.award}`,
      `allfantasy-${RECAP_SEASON}-${first.award}.png`,
      `${first.kicker}: ${first.title}`,
    )
    await waitFor(() => expect(screen.getByText('Card downloaded.')).toBeTruthy())
    // Moving on clears the message: it was about the last slide.
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.queryByText('Card downloaded.')).toBeNull()
  })

  it('says so and offers a retry when the card could not be made', async () => {
    share.shareCardImage.mockResolvedValueOnce('failed')
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByTestId('season-wrapped-share'))
    await waitFor(() => expect(screen.getByText('The card could not be made.')).toBeTruthy())
    expect(screen.getByRole('button', { name: 'Try sharing again' })).toBeTruthy()
  })

  it('closes from the close button, from Escape, and from Done on the last slide', () => {
    const onClose = open()
    fireEvent.click(screen.getByRole('button', { name: 'Close the season recap' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
    for (let i = 0; i < slides.length; i += 1) fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowRight' })
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it('stops the page behind from scrolling while open, and lets it go on close', () => {
    document.body.style.overflow = 'auto'
    const view = render(<SeasonWrappedDeck leagueId="l" season={2026} slides={slides} t={t} onClose={() => {}} />)
    expect(document.body.style.overflow).toBe('hidden')
    view.unmount()
    expect(document.body.style.overflow).toBe('auto')
  })
})

describe('the recap screen', () => {
  const stubRecap = (body: unknown, status = 200) =>
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })))

  it('offers Play the season, which opens the deck; closing returns to the recap', async () => {
    stubRecap({ recap, stored: true, writeup: null })
    render(<SeasonRecapView leagueId={RECAP_LEAGUE_ID} season={RECAP_SEASON} />)
    const play = await screen.findByRole('button', { name: 'Play the season' })
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(play)
    expect(screen.getByRole('dialog', { name: '2026 season wrapped' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close the season recap' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'Play the season' })).toBeTruthy()
  })

  it('in Spanish too', async () => {
    lang.language = 'es'
    stubRecap({ recap, stored: true, writeup: null })
    render(<SeasonRecapView leagueId={RECAP_LEAGUE_ID} season={RECAP_SEASON} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ver la temporada' }))
    expect(screen.getByRole('dialog', { name: 'Temporada 2026 en resumen' })).toBeTruthy()
    expect(screen.getByText('TEMPORADA 2026')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Siguiente' })).toBeTruthy()
  })
})
