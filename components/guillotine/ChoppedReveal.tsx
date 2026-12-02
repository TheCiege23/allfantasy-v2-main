'use client'

import { useEffect, useState } from 'react'
import type { SurvivalBoard } from '@/lib/guillotine/survivalBoardModel'
import { GuillotineChopAnimation } from './GuillotineChopAnimation'

/**
 * The chop, played for the manager who was chopped (owner, 2026-12-02): the first time they open the league after
 * their chop, the blade drops on their own team. Once per league and chop week on this device, so it is a moment
 * and not a toll every visit. The replay button on the page still plays it on demand.
 *
 * The "seen" mark is browser storage, a per-viewer convenience: when storage is blocked the animation simply
 * plays again next visit, which is the safe direction.
 */
export function ChoppedReveal({ leagueId, board }: { leagueId: string; board: SurvivalBoard | null }) {
  const grave = board?.status === 'chopped' ? board.graveyard.find((g) => g.isMe) ?? null : null
  const key = grave ? `af:guilly-chopped-seen:${leagueId}:${grave.week ?? 'x'}` : null
  const [play, setPlay] = useState(false)
  const [reduced, setReduced] = useState(false)

  useEffect(() => {
    if (!key) return
    let seen = false
    try {
      seen = window.localStorage.getItem(key) === '1'
    } catch {
      seen = false
    }
    if (seen) return
    try {
      setReduced(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true)
    } catch {
      setReduced(false)
    }
    setPlay(true)
  }, [key])

  if (!grave || !key) return null
  return (
    <GuillotineChopAnimation
      play={play}
      displayName={grave.name}
      reducedMotion={reduced}
      holdMs={2600}
      solid
      headline="You've been chopped"
      subline={grave.week != null ? `Week ${grave.week} · ${grave.name} is out of the league` : `${grave.name} is out of the league`}
      onComplete={() => {
        setPlay(false)
        try {
          window.localStorage.setItem(key, '1')
        } catch {
          // Storage blocked: it plays again next visit.
        }
      }}
    />
  )
}
