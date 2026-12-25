'use client'

import { useState } from 'react'
import type { PinnedRef } from '@/lib/chat-core/pinnedMessages'
import { censorProfanity } from '@/lib/chat-core/censorProfanity'
import { useMessages } from '@/components/i18n/useMessages'
import { chatListMessages } from '@/lib/core-app/messages/chatList'
import { MessageTime } from './MessageTime'

/**
 * The pinned board for a league chat.
 *
 * ⚠ COLLAPSED BY DEFAULT, AND ABSENT WHEN EMPTY. It sits above a conversation
 * in a narrow drawer; a board that expands to a dozen pins pushes the thing
 * people came for off the screen.
 */
export function PinnedBoard({
  pins,
  onJump,
  onUnpin,
  busy,
}: {
  pins: PinnedRef[]
  onJump: (messageId: string) => void
  /** Absent for a viewer who may not unpin: everyone reads the board, only the commissioners clear it. */
  onUnpin?: (pinId: string) => void
  busy?: boolean
}) {
  const words = useMessages(chatListMessages)
  const [open, setOpen] = useState(false)

  if (pins.length === 0) return null

  return (
    <div className="af-cm-pins">
      <button
        type="button"
        className="af-cm-pins-head"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        📌 {words.pinned(pins.length)}
      </button>

      {open ? (
        <ul className="af-cm-pins-list">
          {pins.map((p) => (
            <li key={p.pinId} className="af-cm-pin">
              <button
                type="button"
                className="af-cm-pin-jump"
                onClick={() => onJump(p.messageId)}
                title={words.pinnedBy(p.pinnedBy)}
              >
                {censorProfanity(p.snippet)}
              </button>
              <MessageTime value={p.pinnedAt} />
              {onUnpin ? (
                <button
                  type="button"
                  className="af-cm-pin-x"
                  disabled={busy}
                  onClick={() => onUnpin(p.pinId)}
                  aria-label={words.unpin}
                >
                  ×
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

