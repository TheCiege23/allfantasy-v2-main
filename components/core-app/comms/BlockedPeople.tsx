'use client'

import { useEffect, useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { avatarToneFor, initialsFor } from './chatLayout'
import { chatFailure } from './chatFailure'

/**
 * Everyone you have blocked, with a way back, under the DM list.
 *
 * ⚠ THIS IS THE ONLY PLACE TO UNDO A BLOCK. The message menu blocks someone in two taps and their
 * messages vanish with it, so there is nothing left to press to undo it. The old inbox had this
 * list and the chat did not; the Messages buttons open the chat now (2026-12-23), so it moved here.
 *
 * Drawn only when there is somebody on it, and nothing is said when the list cannot be read: an
 * empty "Blocked people" row would be noise for almost everyone. Read once each time the DM list
 * comes up, which includes coming back from the conversation where you just blocked someone.
 */

type BlockedPerson = { userId: string; username: string | null; displayName: string | null }

const nameOf = (p: BlockedPerson) => p.displayName?.trim() || p.username?.trim() || 'Manager'

export function BlockedPeople({ onUnblocked }: { onUnblocked: (userId: string) => void }) {
  const { language } = useOptionalLanguage()
  const t = (label: string) => coreUiCopy(label, language)
  const [people, setPeople] = useState<BlockedPerson[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const res = await fetch('/api/shared/chat/blocked', { cache: 'no-store' })
        const data = (await res.json()) as { blockedUsers?: unknown } | null
        if (!alive || !res.ok || !Array.isArray(data?.blockedUsers)) return
        setPeople((data.blockedUsers as BlockedPerson[]).filter((p) => p && typeof p.userId === 'string'))
      } catch {
        // Not readable: nothing is drawn, and the next time the list opens asks again.
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  const unblock = async (person: BlockedPerson) => {
    if (busyId) return
    setBusyId(person.userId)
    setError(null)
    setDone(null)
    try {
      const res = await fetch('/api/shared/chat/unblock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ blockedUserId: person.userId }),
      })
      if (!res.ok) throw await chatFailure(res, 'Still blocked', 'Still blocked. Try again in a moment.')
      setPeople((prev) => prev.filter((p) => p.userId !== person.userId))
      setDone(nameOf(person))
      onUnblocked(person.userId)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Still blocked. Try again in a moment.')
    } finally {
      setBusyId(null)
    }
  }

  if (people.length === 0 && !done) return null
  return (
    <div className="af-cm-blocked">
      {people.length > 0 ? (
        <details className="af-cm-disclosure">
          <summary>
            {t('Blocked people')} <span>{people.length}</span>
          </summary>
          <ul className="af-cm-members af-cm-blocked-list">
            {people.map((p) => (
              <li key={p.userId} className="af-cm-member">
                <span className="af-cm-dmrow-av" data-tone={avatarToneFor(nameOf(p))} aria-hidden="true">
                  <span className="af-cm-dmrow-initials">{initialsFor(nameOf(p))}</span>
                </span>
                <span className="af-cm-member-name">{nameOf(p)}</span>
                <button
                  type="button"
                  className="af-cm-unblock"
                  disabled={busyId !== null}
                  aria-label={`${t('Unblock')} ${nameOf(p)}`}
                  onClick={() => void unblock(p)}
                >
                  {t(busyId === p.userId ? 'Unblocking…' : 'Unblock')}
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {error ? (
        <p className="af-cm-error" role="alert">
          {error}
        </p>
      ) : null}
      {done ? (
        <p className="af-cm-blocked-done" role="status">
          {t('Unblocked')}: {done}
        </p>
      ) : null}
    </div>
  )
}

export default BlockedPeople
