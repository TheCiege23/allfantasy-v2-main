'use client'

import { useCallback, useRef, useState } from 'react'
import { applyPollVote } from '@/lib/chat-core/messagePolls'

type Metadata = Record<string, unknown> | null | undefined

/**
 * A poll vote that shows on the tap.
 *
 * Every chat tab used to send the vote, wait for the server, reload the whole conversation and only
 * then move the bar: half a second or more with nothing happening under the thumb, and in league
 * chat a second tap during that wait was thrown away (owner, 2026-12-23: "it still feels formulaic
 * and stiff"). The same rule the server applies (`applyPollVote`) is applied to the copy on screen
 * first, so the result of a tap is what the reload will say.
 *
 * The moved poll is held as an OVERRIDE beside the messages, not written into them, for the reason
 * reactions are: the conversation re-reads every few seconds, and a read that left the server just
 * before the vote landed would snap the bar back for one tick. The override is dropped when the
 * last vote in flight for that message has settled and the conversation has been read again.
 */
export function useOptimisticPollVotes({
  viewerId,
  send,
  reload,
  onError,
}: {
  viewerId: string | null | undefined
  /** POST the vote. Reject (or resolve false) when the server refused it. */
  send: (messageId: string, optionId: string) => Promise<boolean | void>
  /** Read the conversation again; the server's poll replaces the override. */
  reload: () => Promise<unknown>
  onError: (message: string) => void
}) {
  const [overrides, setOverrides] = useState<Record<string, Record<string, unknown>>>({})
  const overridesRef = useRef(overrides)
  overridesRef.current = overrides
  const inFlight = useRef(new Map<string, number>())

  /** The metadata to draw: the message's own, with the poll as the viewer just left it. */
  const metadataFor = useCallback(
    <M extends Metadata>(messageId: string, metadata: M): M => {
      const poll = overrides[messageId]
      if (!poll || !metadata) return metadata
      return { ...metadata, poll } as M
    },
    [overrides],
  )

  const vote = useCallback(
    (messageId: string, metadata: Metadata, optionId: string) => {
      if (!viewerId) return
      const current = overridesRef.current[messageId] ?? (metadata ? metadata.poll : null)
      const voted = applyPollVote(current, optionId, viewerId)
      /* Closed, or not an option: nothing to show and nothing worth a request. */
      if (!voted.ok) return

      setOverrides((prev) => ({ ...prev, [messageId]: voted.poll }))
      inFlight.current.set(messageId, (inFlight.current.get(messageId) ?? 0) + 1)

      let refused = false
      void send(messageId, optionId)
        .then(
          (ok) => {
            if (ok === false) refused = true
          },
          () => {
            refused = true
          },
        )
        .then(() => reload().catch(() => undefined))
        .then(() => {
          /*
           * Said AFTER the reload, never before it: both panels clear their error line when they
           * start reading messages, so a refusal reported first was wiped by the very reload that
           * puts the poll back (caught by the test that votes on a closed poll).
           */
          if (refused) onError('Your vote did not save. The poll may have closed.')
          const left = (inFlight.current.get(messageId) ?? 1) - 1
          if (left > 0) {
            inFlight.current.set(messageId, left)
            return
          }
          inFlight.current.delete(messageId)
          setOverrides((prev) => {
            if (!(messageId in prev)) return prev
            const next = { ...prev }
            delete next[messageId]
            return next
          })
        })
    },
    [viewerId, send, reload, onError],
  )

  /** Another conversation was opened: its votes are not this one's. */
  const reset = useCallback(() => {
    inFlight.current.clear()
    setOverrides({})
  }, [])

  return { metadataFor, vote, reset }
}
