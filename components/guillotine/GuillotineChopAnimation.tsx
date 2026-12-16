'use client'

import { useEffect, useId, useRef } from 'react'
import { RotateCcw, X } from 'lucide-react'
import { usePrefersReducedMotion } from '@/components/league/specialty/SpecialtyShell'
import { GuillyRig, GuillySceneBox } from './GuillyStage'
import { useChopDrop } from './useChopDrop'
import './guilly-moment.css'

export interface GuillotineChopAnimationProps {
  /** While true the chop is on screen. The blade drops by itself. */
  play: boolean
  /** Who lost their head: a team name, or two joined for a double chop. */
  displayName?: string
  /** Whose ball the head is (lib/guillotine/guillyArt.ts). */
  sport?: string | null
  /** How many teams this chop took. */
  heads?: number
  /** Called when the viewer closes it. It never closes by itself: it is read at the viewer's own speed. */
  onComplete?: () => void
  /** Called once the blade has dropped: the chop has been seen, even if the tab is closed on it. */
  onLanded?: () => void
  /** Forces the still version. The viewer's own reduced-motion setting does too. */
  reducedMotion?: boolean
  className?: string
  /** "You've been chopped", for the chopped manager. Default: "Off with their head!". */
  headline?: string
  /** The line under the name. Default: "Chopped from the league." */
  subline?: string
}

/** How long the head waits under the blade before it drops by itself. */
const HOLD_MS = 900

/**
 * The chop, full screen: the head under the blade, the drop, the basket, and who it was. A dialog: focus goes to it,
 * Esc, the close button and a tap outside all close it, and Replay plays it again.
 */
export function GuillotineChopAnimation(props: GuillotineChopAnimationProps) {
  // Mounted only while it plays, so every play starts from the raised blade.
  return props.play ? <ChopDialog {...props} /> : null
}

function ChopDialog({ displayName, sport, heads = 1, onComplete, onLanded, reducedMotion = false, className = '', headline, subline }: GuillotineChopAnimationProps) {
  const prefersStill = usePrefersReducedMotion()
  const reduced = reducedMotion || prefersStill
  const { rig, drop, arm } = useChopDrop('armed', reduced)
  const titleId = useId()
  const boxRef = useRef<HTMLDivElement | null>(null)
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const done = rig !== 'armed'

  // Armed, a beat, then the drop. Replay arms it again and this runs again.
  useEffect(() => {
    if (rig !== 'armed') return
    const t = setTimeout(drop, reduced ? 0 : HOLD_MS)
    return () => clearTimeout(t)
  }, [rig, drop, reduced])

  const landed = useRef(onLanded)
  landed.current = onLanded
  useEffect(() => {
    if (done) landed.current?.()
  }, [done])

  const close = useRef(onComplete)
  close.current = onComplete
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    closeRef.current?.focus()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        close.current?.()
        return
      }
      if (e.key !== 'Tab' || !boxRef.current) return
      // Keep Tab inside: the page behind is covered.
      const stops = [...boxRef.current.querySelectorAll<HTMLElement>('button:not([disabled])')]
      const first = stops[0]
      const last = stops[stops.length - 1]
      if (!first || !last) return
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
      before?.focus?.()
    }
  }, [])

  return (
    <div
      className={`gcm-overlay ${className}`}
      data-testid="guillotine-chop-animation"
      data-state={done ? 'chopped' : 'armed'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onComplete?.()
      }}
    >
      <div ref={boxRef} role="dialog" aria-modal="true" aria-labelledby={titleId} className="gcm-dialog">
        <GuillySceneBox scene="square-night" state={rig} className="gcm-dialog-scene">
          <button ref={closeRef} type="button" className="gcm-close" onClick={() => onComplete?.()} aria-label="Close" data-testid="guillotine-chop-close">
            <X aria-hidden />
          </button>
          <GuillyRig sport={sport} state={rig} heads={heads} className="gcm-dialog-rig" />
          {/* In the page from the first frame, so a screen reader hears who it was without waiting for the blade. */}
          <div className="gcm-verdict" data-shown={done || undefined} data-still={reduced || undefined}>
            <h2 id={titleId} className="gcm-headline" data-testid="guillotine-chop-headline">{headline ?? 'Off with their head!'}</h2>
            {displayName ? <p className="gcm-name">{displayName}</p> : null}
            <p className="gcm-sub">{subline ?? 'Chopped from the league.'}</p>
          </div>
          <div className="gcm-dialog-actions">
            <button type="button" className="gcm-btn" onClick={arm} disabled={rig !== 'down'} data-testid="guillotine-chop-replay">
              <RotateCcw aria-hidden /> Replay
            </button>
            <button type="button" className="gcm-btn" data-primary onClick={() => onComplete?.()}>Back to the league</button>
          </div>
        </GuillySceneBox>
      </div>
    </div>
  )
}
