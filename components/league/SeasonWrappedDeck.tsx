'use client'

/**
 * Season Wrapped: the season recap as a full-screen deck, one award per slide, each one shareable as
 * the same image its recap card makes. Slides come from `buildSeasonWrappedSlides`.
 *
 * The reader drives it: Back and Next buttons, the arrow keys, Escape to close. Nothing advances on a
 * timer, so there is nothing to pause and nothing that moves for someone who asked for less motion.
 * It is always dark, on its own surface, like the share cards it hands out.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { shareCardImage } from '@/components/decide/shareCard'
import { seasonRecapCardHref } from '@/lib/share/seasonRecapCard'
import type { WrappedSlide } from '@/lib/season-recap/seasonWrappedSlides'

type T = (key: string, vars?: Record<string, string | number>) => string

type Props = {
  leagueId: string
  season: number
  slides: WrappedSlide[]
  language?: string | null
  t: T
  onClose: () => void
}

type ShareState = 'idle' | 'busy' | 'shared' | 'downloaded' | 'failed'

const BTN = 'min-h-[44px] rounded-xl px-4 text-[15px] font-bold disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300'

export function SeasonWrappedDeck({ leagueId, season, slides, language, t, onClose }: Props) {
  const [index, setIndex] = useState(0)
  const [share, setShare] = useState<ShareState>('idle')
  const [mounted, setMounted] = useState(false)
  const dialog = useRef<HTMLDivElement>(null)

  // Open: remember what had focus, move focus in, stop the page behind from scrolling. Close: undo all three.
  useEffect(() => {
    setMounted(true)
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = overflow
      before?.focus?.()
    }
  }, [])
  useEffect(() => {
    if (mounted) dialog.current?.focus()
  }, [mounted])

  const last = slides.length - 1
  const go = useCallback(
    (step: number) => {
      setShare('idle')
      setIndex((i) => Math.min(last, Math.max(0, i + step)))
    },
    [last],
  )

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onClose()
    } else if (e.key === 'ArrowRight') go(1)
    else if (e.key === 'ArrowLeft') go(-1)
    else if (e.key === 'Tab') {
      // Keep Tab inside the deck while it covers the page.
      const stops = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? [])
      if (stops.length === 0) return
      const first = stops[0]!
      const final = stops[stops.length - 1]!
      const active = document.activeElement
      if (e.shiftKey && (active === first || active === dialog.current)) {
        e.preventDefault()
        final.focus()
      } else if (!e.shiftKey && active === final) {
        e.preventDefault()
        first.focus()
      }
    }
  }

  const slide = slides[index]
  if (!mounted || !slide) return null

  const shareSlide = async () => {
    if (!slide.award || share === 'busy') return
    setShare('busy')
    const result = await shareCardImage(
      seasonRecapCardHref(leagueId, season, slide.award, language),
      `allfantasy-${season}-${slide.award}.png`,
      `${slide.kicker}: ${slide.title}`,
    )
    setShare(result)
  }

  const title = t('seasonRecap.wrapped.title', { season })
  const count = t('seasonRecap.wrapped.count', { n: index + 1, total: slides.length })

  return createPortal(
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      data-testid="season-wrapped-deck"
      className="fixed inset-0 z-[1000] flex flex-col bg-gradient-to-b from-[#141a3a] via-[#0b1026] to-[#05070f] text-white outline-none"
      style={{ paddingTop: 'max(12px, env(safe-area-inset-top))', paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
    >
      <div className="flex items-center gap-3 px-4">
        <div className="flex min-w-0 flex-1 gap-1" aria-hidden="true">
          {slides.map((s, i) => (
            <span key={s.id} className={`h-1 min-w-0 flex-1 rounded-full ${i <= index ? 'bg-white' : 'bg-white/25'}`} />
          ))}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('seasonRecap.wrapped.close')}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-xl leading-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
        >
          <span aria-hidden="true">×</span>
        </button>
      </div>

      {/*
        A phone held sideways leaves the slide about 200px. The type scales with the height as well as
        the width, the gaps tighten, and "safe center" keeps the top reachable if a very long name still
        runs over (plain centering would cut the top off where no scroll can reach it).
      */}
      <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-5 text-center [justify-content:safe_center]" aria-live="polite" data-testid="season-wrapped-slide" data-slide={slide.id}>
        <p className="text-[13px] font-bold uppercase tracking-[0.14em] text-cyan-200">{slide.kicker}</p>
        <h2 className="mt-3 max-w-full break-words text-[clamp(min(1.6rem,8vh),min(8vw,8vh),3rem)] font-black leading-tight [@media(max-height:480px)]:mt-1">
          {slide.champion ? <span aria-hidden="true">🏆 </span> : null}
          {slide.title}
        </h2>
        {slide.value ? <p className="mt-4 max-w-full break-words text-[clamp(min(2rem,12vh),min(13vw,12vh),4.5rem)] font-black leading-none text-amber-300 [@media(max-height:480px)]:mt-1.5">{slide.value}</p> : null}
        {slide.detail ? <p className="mt-4 max-w-[34rem] break-words text-[15px] leading-snug text-white/85 [@media(max-height:480px)]:mt-1.5">{slide.detail}</p> : null}
      </div>

      <div className="mx-auto w-full max-w-[34rem] px-4">
        <p className="mb-2 min-h-[20px] text-center text-[13px] text-white/85" role="status">
          {share === 'busy'
            ? t('seasonRecap.wrapped.sharing')
            : share === 'shared'
              ? t('seasonRecap.card.shared')
              : share === 'downloaded'
                ? t('seasonRecap.card.downloaded')
                : share === 'failed'
                  ? t('seasonRecap.card.error')
                  : count}
        </p>
        {slide.award ? (
          <button type="button" onClick={shareSlide} disabled={share === 'busy'} className={`${BTN} mb-2 w-full bg-white/10`} data-testid="season-wrapped-share">
            {share === 'failed' ? t('seasonRecap.wrapped.retry') : t('seasonRecap.wrapped.share')}
          </button>
        ) : null}
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => go(-1)} disabled={index === 0} className={`${BTN} bg-white/10`}>
            {t('seasonRecap.wrapped.back')}
          </button>
          {index === last ? (
            <button type="button" onClick={onClose} className={`${BTN} bg-cyan-300 text-slate-950`}>
              {t('seasonRecap.wrapped.done')}
            </button>
          ) : (
            <button type="button" onClick={() => go(1)} className={`${BTN} bg-cyan-300 text-slate-950`}>
              {t('seasonRecap.wrapped.next')}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

export default SeasonWrappedDeck
