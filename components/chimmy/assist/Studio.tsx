'use client'

import { useEffect, useRef, useState } from 'react'
import { messagesFor } from '@/lib/i18n/messages'
import { studioCopy } from './copy'
import { Badge } from './Badge'
import styles from './Studio.module.css'

const actions = ['announcement', 'summary', 'draft', 'extract', 'art'] as const
type Action = typeof actions[number] | 'health'
type Props = {
  language?: string | null
  initial?: Action
  seed?: string
  summarySeed?: string
  leagueId?: string
  disabled?: boolean
  onInsert?: (text: string) => void
}

export function Studio({ language, initial, seed, summarySeed, leagueId, disabled, onInsert }: Props) {
  const m = messagesFor(studioCopy, language)
  const dialog = useRef<HTMLDialogElement>(null)
  const current = useRef<AbortController | null>(null)
  const [action, setAction] = useState<Action | null>(null)
  const [notes, setNotes] = useState('')
  const [result, setResult] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState(false)
  const [open, setOpen] = useState(false)
  useEffect(() => { if (open && !dialog.current?.open) dialog.current?.showModal() }, [open])
  useEffect(() => () => current.current?.abort(), [])

  function reset() {
    current.current?.abort()
    setPending(false)
    setNotice('')
    setResult(null)
    setNotes('')
    setAction(null)
  }

  function close() {
    reset()
    dialog.current?.close()
    setOpen(false)
  }

  function choose(value: Action) {
    const source = value === 'summary' && summarySeed ? summarySeed : seed
    setNotes((source ?? '').slice(0, 1800))
    setAction(value)
  }

  async function run() {
    if (!action || !notes.trim() || pending) return
    const controller = new AbortController()
    current.current = controller
    setPending(true)
    setNotice('')
    setResult(null)
    try {
      const response = await fetch('/api/chimmy/assist', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-chimmy-tool': 'assist' },
        body: JSON.stringify({ task: action, text: notes, language }), signal: controller.signal, redirect: 'error',
      })
      if (controller.signal.aborted) return
      if (!response.ok) {
        return setNotice(response.status === 429 ? m.limit : [402, 403].includes(response.status)
          ? m.plan : response.status === 400 ? m.invalid : m.error)
      }
      const data = await response.json()
      if (controller.signal.aborted) return
      const labels: Record<string, string> = { 'sports team': m.team, player: m.player, 'league name': m.league, 'draft pick': m.pick }
      const answer = action === 'extract'
        ? data.entities.map((e: { text: string; label: string }) => labels[e.label] + ' · ' + e.text).join('\n')
        : data.text
      if (answer) setResult(answer)
      else setNotice(m.empty)
    } catch {
      if (!controller.signal.aborted) setNotice(m.error)
    } finally { if (!controller.signal.aborted) setPending(false) }
  }

  return <>
    <button type="button" className={initial ? styles.trigger : undefined} disabled={disabled}
      aria-haspopup="dialog" onClick={() => { if (initial) choose(initial); setOpen(true) }}>
      {!initial && <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M12 4v16M4 12h16" /></svg>}
      {initial ? m[initial] : m.menu}
    </button>
    {open && <dialog ref={dialog} className={styles.modal} onCancel={e => { e.preventDefault(); close() }}
      aria-label={action ? m[action] : m.title}>
      <div className={styles.line} role="group">
        {!initial && action && <button type="button" onClick={reset}>{m.back}</button>}
        <strong>{action ? m[action] : m.title}</strong>
        <button type="button" onClick={close}>{m.close}</button>
      </div>
      {!action ? !initial && <div className={styles.menu}>
        {actions.map(a => <button key={a} type="button" onClick={() => choose(a)}>{m[a]}</button>)}
        <a href="/create-league" target="_blank" rel="noopener noreferrer">{m.create}</a>
      </div> : action === 'art' ? <Badge m={m} leagueId={leagueId} /> : <>
        <label>{action === 'extract' ? m.importPrompt : m.notes}
          <textarea rows={5} value={notes} maxLength={1800} disabled={pending} readOnly={action === 'health'}
            onChange={e => { setNotes(e.target.value); setNotice(''); setResult(null) }} />
        </label>
        <p>{m.reviewNote}</p>
        <button type="button" disabled={pending || !notes.trim()} className={styles.primary} onClick={run}>{m[action]}</button>
        {pending && <p role="status">{m.generating}</p>}
        {result != null && <>
          <label>{m.review}<textarea rows={5} value={result} onChange={e => { setResult(e.target.value); setNotice('') }} /></label>
          <div className={styles.actions}>
            <button type="button" disabled={!result.trim()}
              onClick={async () => {
                try { await navigator.clipboard.writeText(result); setNotice(m.copied) }
                catch { setNotice(m.error) }
              }}>{m.copy}</button>
            {onInsert && <button type="button" disabled={disabled || !result.trim()} onClick={() => { onInsert(result.trim()); close() }}>{m.add}</button>}
          </div>
        </>}
        {notice && <p role="status">{notice}</p>}
      </>}
    </dialog>}
  </>
}
