'use client'

import type { ReactNode } from 'react'
import { guillyHead, guillyRig, guillyScene, type GuillyMood, type GuillyScene } from '@/lib/guillotine/guillyArt'
import './guilly-stage.css'

/**
 * The guillotine itself, drawn once and used everywhere a Guilly league shows it: the Chop page's hero, the chop
 * moment and the full-screen reveal. Pictures only; the words belong to whoever draws it.
 *
 *   idle     the blade is up and nobody is under it (before the first chop, or a week with no chop)
 *   armed    the blade is up over a head
 *   falling  the drop: 0.45s of fall, the hit, the head over the side and into the basket
 *   down     the result. A static frame with the same final positions, so reduced motion and a return visit
 *            show exactly what the animation ends on.
 */
export type GuillyRigState = 'idle' | 'armed' | 'falling' | 'down'

export function GuillyRig({ sport, state, mood = 'terrified', heads = 1, className = '' }: {
  sport: string | null | undefined
  state: GuillyRigState
  /** The face of the head under the blade while it waits. */
  mood?: GuillyMood
  /** How many teams this chop takes. A double chop leaves the extra heads in the basket. */
  heads?: number
  className?: string
}) {
  const extra = Math.max(0, Math.min(2, heads - 1))
  const taken = state === 'falling' || state === 'down'
  /* eslint-disable @next/next/no-img-element */
  return (
    <span className={`gys-rig ${className}`} data-rig={state} aria-hidden="true">
      <img className="gys-layer" src={guillyRig('rig-back')} alt="" />
      {state === 'idle' ? null : (
        <span className="gys-head">
          <img className="gys-face" src={guillyHead(sport, mood)} alt="" />
          {taken ? <img className="gys-face gys-face-ko" src={guillyHead(sport, 'ko')} alt="" /> : null}
        </span>
      )}
      <img className="gys-blade" src={guillyRig('rig-blade')} alt="" />
      <img className="gys-layer" src={guillyRig('rig-front')} alt="" />
      {taken
        ? Array.from({ length: extra }, (_, i) => <img key={i} className="gys-extra" data-i={i} src={guillyHead(sport, 'ko')} alt="" />)
        : null}
      <img className="gys-layer gys-basket" src={guillyRig('basket')} alt="" />
      {taken ? <img className="gys-stars" src={guillyRig('stars')} alt="" /> : null}
    </span>
  )
  /* eslint-enable @next/next/no-img-element */
}

/** A scene with things standing in it. Always a night (or dawn) picture, in light mode too: text on it is light. */
export function GuillySceneBox({ scene, state, className = '', children, ...rest }: {
  scene: GuillyScene
  /** Set while the blade is falling, for the flash and the shake. */
  state?: GuillyRigState
  className?: string
  children: ReactNode
} & Omit<React.HTMLAttributes<HTMLDivElement>, 'children' | 'className'>) {
  return (
    <div {...rest} className={`gys-scene ${className}`} data-scene={scene} data-rig={state}>
      <span className="gys-sky" style={{ backgroundImage: `url(${guillyScene(scene)})` }} aria-hidden="true" />
      <span className="gys-flash" aria-hidden="true" />
      {children}
    </div>
  )
}
