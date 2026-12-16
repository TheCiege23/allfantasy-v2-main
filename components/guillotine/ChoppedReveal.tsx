'use client'

import { useEffect, useRef, useState } from 'react'
import type { SurvivalBoard } from '@/lib/guillotine/survivalBoardModel'
import { GuillotineChopAnimation } from './GuillotineChopAnimation'
import { hasSeenOwnChop, rememberOwnChop } from './chopSeen'

/**
 * The chop, played for the manager who was chopped (owner, 2026-12-02): the first time they open the league after
 * their chop, the blade drops on their own team. Once per league and chop week on this device, so it is a moment
 * and not a toll every visit. The replay button on the page still plays it on demand.
 *
 * The mark (./chopSeen.ts) is set when the blade lands, and it also settles the chop moment further down the page,
 * which is the same chop.
 */
export function ChoppedReveal({ leagueId, board, sport, onOpenChange }: {
  leagueId: string
  board: SurvivalBoard | null
  sport?: string | null
  /** True while the reveal is on screen, so the page can hold its other first-visit screens back. */
  onOpenChange?: (open: boolean) => void
}) {
  const grave = board?.status === 'chopped' ? board.graveyard.find((g) => g.isMe) ?? null : null
  const week = grave?.week ?? null
  const key = grave ? `${leagueId}:${week ?? 'x'}` : null
  const [play, setPlay] = useState(false)
  const notify = useRef(onOpenChange)
  notify.current = onOpenChange

  useEffect(() => {
    if (!key || hasSeenOwnChop(leagueId, week)) return
    setPlay(true)
    notify.current?.(true)
  }, [key, leagueId, week])

  if (!grave || !key) return null
  return (
    <GuillotineChopAnimation
      play={play}
      displayName={grave.name}
      sport={sport}
      headline="You've been chopped"
      subline={week != null ? `Out of the league in week ${week}` : 'Out of the league'}
      onLanded={() => rememberOwnChop(leagueId, week)}
      onComplete={() => {
        setPlay(false)
        notify.current?.(false)
      }}
    />
  )
}
