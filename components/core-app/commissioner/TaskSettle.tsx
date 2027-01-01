'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useMessages } from '@/components/i18n/useMessages'
import { defineMessages } from '@/lib/i18n/messages'

/**
 * Taking one card off the to-do list by hand: Done for a job the commissioner wrote for themself, Hide for one the
 * daily scan found (it also clears on its own once it is dealt with). Both commissioner screens use it, so the separate
 * task tracker that used to hold these buttons is gone (2026-12-31).
 *
 * ⚠ The stored row is read again at the press. Every check of the league touches its `updatedAt`, so the time this page
 * was drawn with is nearly always out of date, and the save would be refused for a change nobody made.
 */
const messages = defineMessages({
  en: { done: 'Done', hide: 'Hide', isDone: 'Done.', isHidden: 'Hidden.', undo: 'Undo', failed: 'That did not save. Try again.' },
  es: { done: 'Listo', hide: 'Ocultar', isDone: 'Hecho.', isHidden: 'Oculto.', undo: 'Deshacer', failed: 'No se guardó. Inténtalo de nuevo.' },
})

type QueueRow = { id: string; status: string; updatedAt: string }

const queueUrl = (leagueId: string) => `/api/core/commissioner-queue?league=${encodeURIComponent(leagueId)}`

/** Sets one stored row's status from whatever it is now. Returns the status it had, or null when it could not be saved. */
async function setStatus(leagueId: string, id: string, status: string): Promise<string | null> {
  try {
    const read = await fetch(queueUrl(leagueId), { cache: 'no-store' })
    if (!read.ok) return null
    const row = ((await read.json()) as { tasks?: QueueRow[] }).tasks?.find((t) => t.id === id)
    if (!row) return null
    if (row.status === status) return row.status
    const saved = await fetch(queueUrl(leagueId), {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, expectedStatus: row.status, expectedUpdatedAt: row.updatedAt, status }),
    })
    return saved.ok ? row.status : null
  } catch {
    return null
  }
}

export function TaskSettle({ leagueId, settle, title, className }: {
  leagueId: string
  settle: { id: string; as: 'done' | 'hide' }
  /** The card's title, so a screen reader hears which one. */
  title: string
  className: string
}) {
  const m = useMessages(messages)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  /** The status it had before, once settled: what Undo puts back. */
  const [before, setBefore] = useState<string | null>(null)
  const act = async (status: string, settled: boolean) => {
    setBusy(true)
    setFailed(false)
    const was = await setStatus(leagueId, settle.id, status)
    setBusy(false)
    if (was === null) setFailed(true)
    else setBefore(settled ? was : null)
  }
  const label = settle.as === 'done' ? m.done : m.hide
  // The card stays where it is, saying what happened, until the page is next read: an Undo that vanished with it is no Undo.
  return (
    <span className="af-task-settle" role="status">
      {before === null ? (
        <button type="button" className={className} disabled={busy} aria-label={`${label}: ${title}`} onClick={() => void act(settle.as === 'done' ? 'completed' : 'archived', true)}>
          {label}
        </button>
      ) : (
        <>
          <span>{settle.as === 'done' ? m.isDone : m.isHidden}</span>
          <button type="button" className={className} disabled={busy} aria-label={`${m.undo}: ${title}`} onClick={() => void act(before, false)}>{m.undo}</button>
        </>
      )}
      {failed ? <span role="alert">{m.failed}</span> : null}
    </span>
  )
}

const CHECK_EVERY_MS = 10 * 60_000

/**
 * The daily scan reaches a league about every three weeks, so a stored finding can be long out of date. Opening the
 * commissioner screen checks this one league now, at most once in ten minutes, and calls `onChanged` only when
 * something on the list moved. A null league checks nothing.
 */
export function useFreshQueue(leagueId: string | null, onChanged: () => void): void {
  const changed = useRef(onChanged)
  changed.current = onChanged
  useEffect(() => {
    if (!leagueId) return
    const key = `af-queue-checked:${leagueId}`
    try {
      if (Date.now() - Number(window.sessionStorage.getItem(key) ?? 0) < CHECK_EVERY_MS) return
      window.sessionStorage.setItem(key, String(Date.now()))
    } catch {
      // Storage blocked: check each time the screen opens.
    }
    const controller = new AbortController()
    void fetch(queueUrl(leagueId), { cache: 'no-store', signal: controller.signal })
      .then(async (r) => (r.ok ? ((await r.json()) as { changed?: boolean }) : null))
      .then((v) => { if (v?.changed && !controller.signal.aborted) changed.current() })
      .catch(() => undefined)
    return () => controller.abort()
  }, [leagueId])
}

/** The same check on /core, whose list is drawn on the server; "Your week" adding a job draws it again too. */
export function QueueRefresh({ leagueId }: { leagueId: string }) {
  const router = useRouter()
  useFreshQueue(leagueId, () => router.refresh())
  useEffect(() => {
    const onEvent = (e: Event) => {
      if ((e as CustomEvent<{ leagueId?: string }>).detail?.leagueId === leagueId) router.refresh()
    }
    window.addEventListener('af-commissioner-queue-refresh', onEvent)
    return () => window.removeEventListener('af-commissioner-queue-refresh', onEvent)
  }, [leagueId, router])
  return null
}
