'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { guillyHead, type GuillyMood } from '@/lib/guillotine/guillyArt'
import { walkthroughSeenKey, type WalkthroughCard } from '@/lib/guillotine/walkthroughModel'
import { GuillyRig, GuillySceneBox } from './GuillyStage'
import { useModalFocus } from './useModalFocus'
import './guilly-moment.css'

/**
 * "How this league works": the Guilly first-week walkthrough (lib/guillotine/walkthroughModel.ts builds the cards
 * from the league's own rules). A bottom sheet on a phone, a centred card on a wide screen; one card at a time, with
 * Back / Next, swipe, and the arrow keys.
 *
 * It sits alongside the two intros that already exist rather than replacing them: the league page's first-entry
 * video (./GuillotineFirstEntryModal.tsx) and the draft results' "what now" card (./GuillotinePostDraftIntro.tsx)
 * show the FORMAT; this shows THIS league's rules. It remembers being seen the way the first-entry modal does — a
 * localStorage flag, with an in-memory fallback for a WebView whose storage throws — keyed once per manager per
 * league per season (`walkthroughSeenKey`).
 */

/** Seen-state for browsers where localStorage throws (as GuillotineFirstEntryModal keeps it). */
const seenThisPageLoad = new Set<string>()

export function hasSeenWalkthrough(key: string): boolean {
  try {
    return Boolean(window.localStorage.getItem(key))
  } catch {
    // Storage that throws: remember for this page load only, so it is not shown on every tab switch.
    return seenThisPageLoad.has(key)
  }
}

export function markWalkthroughSeen(key: string): void {
  seenThisPageLoad.add(key)
  try {
    window.localStorage.setItem(key, '1')
  } catch {
    /* private mode or a full store: the in-memory flag still holds for this page load */
  }
}

/**
 * Open state for the walkthrough: opens by itself once (`autoShow`, when the viewer is a manager and the rules have
 * loaded), and on demand from the "How this league works" link. Closing marks it seen.
 */
export function useGuillotineWalkthrough(args: {
  leagueId: string
  season: number | string | null | undefined
  rosterId: string | null | undefined
  /** False until the summary has loaded: never decide on a half-known viewer. */
  ready: boolean
}) {
  const key = walkthroughSeenKey(args.leagueId, args.season, args.rosterId)
  const [open, setOpen] = useState(false)
  const decided = useRef<string | null>(null)
  useEffect(() => {
    // Only a manager with a team is walked through by itself; anyone can open it from the link.
    if (!args.ready || !args.rosterId || decided.current === key) return
    decided.current = key
    if (!hasSeenWalkthrough(key)) setOpen(true)
  }, [args.ready, args.rosterId, key])
  const show = useCallback(() => setOpen(true), [])
  const close = useCallback(() => {
    markWalkthroughSeen(key)
    setOpen(false)
  }, [key])
  return { open, show, close }
}

const SWIPE_PX = 50

/** Each card's picture. The chop and the released roster are the guillotine itself; the rest are the league's heads. */
const CARD_HEADS: Partial<Record<WalkthroughCard['id'], GuillyMood[]>> = {
  roto: ['calm', 'nervous', 'terrified'],
  endgame: ['ko', 'crown', 'ko'],
  bye_day: ['calm'],
  redemption: ['ko', 'calm'],
  ties: ['nervous', 'nervous'],
  where: ['calm'],
}

function CardPicture({ id, sport }: { id: WalkthroughCard['id']; sport: string | null | undefined }) {
  const heads = CARD_HEADS[id]
  /* eslint-disable @next/next/no-img-element */
  return (
    <GuillySceneBox scene={id === 'redemption' ? 'graveyard' : 'square-night'} className="gcm-card-art" aria-hidden="true">
      {id === 'chop' || id === 'players' ? <GuillyRig sport={sport} state={id === 'chop' ? 'armed' : 'down'} /> : null}
      {heads?.map((mood, i) => <img key={i} src={guillyHead(sport, mood)} alt="" data-mood={mood} />)}
    </GuillySceneBox>
  )
  /* eslint-enable @next/next/no-img-element */
}

export function GuillotineWalkthrough({ cards, open, onClose, sport }: {
  cards: readonly WalkthroughCard[]
  open: boolean
  onClose: () => void
  /** Whose ball the heads are (lib/guillotine/guillyArt.ts). */
  sport?: string | null
}) {
  const boxRef = useRef<HTMLDivElement | null>(null)
  useModalFocus(open && cards.length > 0, boxRef, onClose)
  const [step, setStep] = useState(0)
  const touchX = useRef<number | null>(null)
  const last = cards.length - 1

  // Back to card 1 in the SAME render that opens it. An effect here ran after the dialog was on screen, so a Next
  // press landing in between was undone (step + 1, then the late reset).
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setStep(0)
  }

  const next = useCallback(() => setStep((s) => Math.min(last, s + 1)), [last])
  const back = useCallback(() => setStep((s) => Math.max(0, s - 1)), [])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') next()
      else if (e.key === 'ArrowLeft') back()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, next, back])

  if (!open || cards.length === 0) return null
  const card = cards[Math.min(step, last)]!

  return (
    <div
      className="gl fixed inset-0 z-[90] flex items-end justify-center bg-black/70 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="How this league works"
      data-testid="guilly-walkthrough"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={boxRef}
        tabIndex={-1}
        className="gl-card max-h-full w-full max-w-md overflow-y-auto rounded-t-3xl border p-5 shadow-2xl sm:rounded-3xl"
        style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}
        onTouchStart={(e) => {
          touchX.current = e.touches[0]?.clientX ?? null
        }}
        onTouchEnd={(e) => {
          const start = touchX.current
          touchX.current = null
          const end = e.changedTouches[0]?.clientX
          if (start == null || end == null) return
          if (end - start <= -SWIPE_PX) next()
          else if (end - start >= SWIPE_PX) back()
        }}
      >
        <CardPicture id={card.id} sport={sport} />
        <div className="flex items-start justify-between gap-3">
          <p className="gl-muted text-xs font-semibold uppercase tracking-wide">
            How this league works · {step + 1} of {cards.length}
          </p>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="gl-muted -m-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
            data-testid="guilly-walkthrough-close"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <h2 className="gl-text mt-1 text-xl font-semibold" data-testid="guilly-walkthrough-title">
          {card.title}
        </h2>
        <ul className="gl-text2 mt-3 space-y-2 text-[15px] leading-relaxed" data-testid="guilly-walkthrough-lines">
          {card.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <div className="mt-4 flex justify-center gap-1.5" aria-hidden>
          {cards.map((c, i) => (
            <span key={c.id} className={`h-1.5 rounded-full ${i === step ? 'w-5 bg-current' : 'w-1.5 bg-current opacity-30'}`} />
          ))}
        </div>
        <div className="mt-4 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={back}
            disabled={step === 0}
            className="gl-btn-quiet min-h-[46px] rounded-full border px-5 text-[15px] font-semibold disabled:opacity-40"
            data-testid="guilly-walkthrough-back"
          >
            Back
          </button>
          {step < last ? (
            <button
              type="button"
              onClick={next}
              className="gl-btn-primary min-h-[46px] rounded-full px-7 text-[15px] font-semibold"
              data-testid="guilly-walkthrough-next"
            >
              Next
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="gl-btn-primary min-h-[46px] rounded-full px-7 text-[15px] font-semibold"
              data-testid="guilly-walkthrough-done"
            >
              Got it
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
