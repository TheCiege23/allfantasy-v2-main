'use client'

import { useLayoutEffect, useRef, useState } from 'react'

import { useMessages } from '@/components/i18n/useMessages'
import type { LineupSwapCaution } from '@/lib/chimmy/actions/lineupAction'
import type { ChimmyActionCard, LineupRefusalCode } from '@/lib/chimmy/actions/types'
import { confirmChimmyActionCard } from '@/lib/chimmy-chat/actionCards'
import { matchupDetailsMessages, statusLabel } from '@/lib/core-app/messages/matchupDetails'
import { swapNowMessages } from '@/lib/core-app/messages/swapNow'
import { playerStatusCode } from '@/lib/core-app/playerStatusTag'
import { useHoldUnsavedWork } from '@/lib/core-app/unsavedWork'
import './af-swap-now.css'

/**
 * "Swap now" — make the call's start/bench swap without leaving the player card.
 *
 * 🛑 TWO TAPS, AND ONLY THE SECOND WRITES. The first asks the server for a confirm card: the league, your
 * team, both kickoffs, the lock and the slot are checked there, and the card says exactly who moves. The
 * second sends only the card's signed token to the confirm route Chimmy's cards use, which checks all of
 * it again and runs a card once.
 *
 * Rendered only where AllFantasy sets the lineup (`LeagueCall.swapRosterId`). Sleeper, ESPN and Yahoo
 * lineups are changed there; the "Fix lineup" link beside this goes to them.
 */

type Card = { card: ChimmyActionCard; cautions: LineupSwapCaution[] }
type Phase =
  | { kind: 'idle' }
  | { kind: 'asking' }
  | { kind: 'card' | 'saving' | 'unanswered'; ready: Card }
  | { kind: 'refused'; text: string; next: 'retry' | 'refresh' | null }

/** The page is out of date rather than the swap wrong: a reload shows the lineup as it is now. */
const STALE: readonly LineupRefusalCode[] = ['not_on_roster', 'changed', 'week_moved', 'already_set']

/** The button that had focus is gone, so focus goes to what replaced it, not to the top of the page. */
export function focusOnMount(el: HTMLElement | null) {
  el?.focus({ preventScroll: true })
}

export function SwapNow({
  leagueId,
  rosterId,
  startId,
  benchId,
  onSaved,
  onStale,
}: {
  leagueId: string
  rosterId: string
  startId: string
  benchId: string
  /** The lineup was saved. The sentence is the parent's to show: this button goes away with the call. */
  onSaved: (message: string) => void
  /** Re-read the page: the lineup it was drawn from is not the one on file. */
  onStale?: () => void
}) {
  const m = useMessages(swapNowMessages)
  const status = useMessages(matchupDetailsMessages)
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const cardRef = useRef<HTMLDivElement | null>(null)
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const cancelled = useRef(false)
  const open = phase.kind === 'card' || phase.kind === 'saving' || phase.kind === 'unanswered'
  // No deploy reload while a confirm is on screen or in flight (lib/core-app/unsavedWork).
  useHoldUnsavedWork(open)
  // The button is replaced by the card, so focus follows it there, and back again on Cancel. A layout
  // effect, so it moves with the swap itself: in a plain effect the card could be on screen first, with
  // focus on nothing.
  useLayoutEffect(() => {
    if (open) cardRef.current?.focus()
    else if (cancelled.current) {
      cancelled.current = false
      buttonRef.current?.focus()
    }
  }, [open])

  const refuse = (code: LineupRefusalCode, players?: string[]) =>
    setPhase({
      kind: 'refused',
      text: m.refusal(code, (players ?? []).join(', ')),
      next: code === 'unavailable' ? 'retry' : STALE.includes(code) && onStale ? 'refresh' : null,
    })

  const ask = async () => {
    setPhase({ kind: 'asking' })
    try {
      const res = await fetch('/api/core/players/lineup-swap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leagueId, rosterId, startId, benchId }),
      })
      if (res.status === 401) return setPhase({ kind: 'refused', text: m.signIn, next: null })
      if (res.status === 429) return setPhase({ kind: 'refused', text: m.tooMany, next: 'retry' })
      const body = (await res.json().catch(() => null)) as
        | { ok: true; card: ChimmyActionCard; cautions?: LineupSwapCaution[] }
        | { ok: false; code?: LineupRefusalCode; players?: string[] }
        | null
      if (body?.ok && body.card?.token) setPhase({ kind: 'card', ready: { card: body.card, cautions: body.cautions ?? [] } })
      else refuse((body && !body.ok && body.code) || 'unavailable', body && !body.ok ? body.players : undefined)
    } catch {
      refuse('unavailable')
    }
  }

  const confirm = async (ready: Card) => {
    setPhase({ kind: 'saving', ready })
    const result = await confirmChimmyActionCard(ready.card)
    if (result.ok) {
      const { moveIn, moveOut } = ready.card.lineup!
      return onSaved(m.saved(moveIn[0]!.name, moveOut[0]!.name, ready.card.week))
    }
    // No verdict arrived, so it may have been saved. The card stays: asking again reports what happened.
    if (result.retryable) return setPhase({ kind: 'unanswered', ready })
    if (result.status === 'expired') return setPhase({ kind: 'refused', text: m.expired, next: 'retry' })
    refuse(result.code ?? 'unavailable', result.players)
  }

  if (phase.kind === 'card' || phase.kind === 'saving' || phase.kind === 'unanswered') {
    const { card, cautions } = phase.ready
    const saving = phase.kind === 'saving'
    const moves = [
      ...card.lineup!.moveIn.map((p) => ({ way: 'in', player: p, slot: p.slot })),
      ...card.lineup!.moveOut.map((p) => ({ way: 'out', player: p, slot: null })),
    ]
    const caution = (c: LineupSwapCaution) =>
      c.kind === 'injury'
        ? m.listed(c.name, statusLabel(c.status, playerStatusCode(c.status), status))
        : c.kind === 'empty_slots'
          ? m.emptySlots(c.count)
          : m.kickoffUnknown(c.name)
    return (
      <div ref={cardRef} className="af-swapnow-card" role="group" aria-label={m.cardLabel(card.week)} tabIndex={-1}>
        <p className="af-swapnow-title">{m.title(card.week)}</p>
        <ul className="af-swapnow-moves">
          {moves.map(({ way, player, slot }) => (
            <li key={way + player.name} data-move={way}>
              <span className="af-swapnow-way">{way === 'in' ? m.start : m.bench}</span>
              <span className="af-swapnow-who">
                <strong>{player.name}</strong>
                <small>{[player.position, player.team].filter(Boolean).join(' · ')}</small>
              </span>
              {slot ? <span className="af-swapnow-slot">{slot}</span> : null}
            </li>
          ))}
        </ul>
        {cautions.length > 0 ? (
          <ul className="af-swapnow-cautions">
            {cautions.map((c) => (
              <li key={caution(c)}>{caution(c)}</li>
            ))}
          </ul>
        ) : null}
        <div className="af-swapnow-actions">
          <button type="button" className="af-swapnow-go" onClick={() => confirm(phase.ready)} disabled={saving} aria-busy={saving}>
            {saving ? m.saving : m.confirm}
          </button>
          {/* Once a confirm was sent, Cancel could not take it back, so it is not offered. */}
          {phase.kind === 'card' ? (
            <button
              type="button"
              className="af-swapnow-plain"
              onClick={() => {
                cancelled.current = true
                setPhase({ kind: 'idle' })
              }}
            >
              {m.cancel}
            </button>
          ) : null}
        </div>
        <p className="af-swapnow-note" role={phase.kind === 'unanswered' ? 'alert' : undefined}>
          {phase.kind === 'unanswered' ? m.noAnswer : m.note}
        </p>
      </div>
    )
  }

  if (phase.kind === 'refused') {
    return (
      <div ref={focusOnMount} className="af-swapnow-refused" tabIndex={-1}>
        <p role="alert">{phase.text}</p>
        {phase.next ? (
          <button type="button" className="af-swapnow-plain" onClick={phase.next === 'retry' ? ask : onStale}>
            {phase.next === 'retry' ? m.tryAgain : m.refresh}
          </button>
        ) : null}
      </div>
    )
  }

  const asking = phase.kind === 'asking'
  return (
    <button ref={buttonRef} type="button" className="af-swapnow-go" onClick={ask} disabled={asking} aria-busy={asking}>
      {asking ? m.checking : m.swapNow}
    </button>
  )
}
