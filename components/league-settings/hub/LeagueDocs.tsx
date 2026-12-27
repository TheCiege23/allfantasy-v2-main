'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { idPart, useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import {
  LEAGUE_DOCS_MAX,
  LEAGUE_DOC_BODY_MAX,
  LEAGUE_DOC_KINDS,
  LEAGUE_DOC_TITLE_MAX,
  parseLeagueDocInput,
  type LeagueDoc,
  type LeagueDocInputError,
  type LeagueDocKind,
  type LeagueDocsView,
} from '@/lib/league-docs/leagueDocs'
import { leagueDocsMessages } from '@/lib/league-docs/leagueDocsMessages'

/**
 * Record Book › "League Docs and Lore" (2026-12-15).
 *
 * Every member reads; a commissioner or co-commissioner also writes, edits and deletes, in the same
 * place — there is no separate editor screen to find. Docs are plain text: the body is drawn as a
 * text node with its line breaks kept (`white-space: pre-wrap`), never as HTML.
 *
 * One thing is open for editing at a time, and a save that fails keeps what was typed.
 */

type Loaded = { k: 'loading' } | { k: 'error' } | { k: 'ready'; view: LeagueDocsView }
type Draft = { id: string | null; kind: LeagueDocKind; title: string; body: string }
type Notice = { tone: 'ok' | 'error'; text: string } | null

const endpoint = (leagueId: string) => `/api/leagues/${encodeURIComponent(leagueId)}/docs`

export function LeagueDocs({ leagueId, preload }: { leagueId: string; preload?: LeagueDocsView }) {
  const m = useMessages(leagueDocsMessages)
  const { language } = useOptionalLanguage()
  const baseId = useHydrationSafeId()
  const [state, setState] = useState<Loaded>(preload ? { k: 'ready', view: preload } : { k: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [fieldError, setFieldError] = useState<LeagueDocInputError | 'limit_reached' | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice>(null)
  const titleRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (preload) return
    let live = true
    setState({ k: 'loading' })
    fetch(endpoint(leagueId), { credentials: 'same-origin', cache: 'no-store' })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as LeagueDocsView | null
        if (!res.ok || !body || !Array.isArray(body.docs)) throw new Error('docs: unreadable answer')
        if (live) setState({ k: 'ready', view: body })
      })
      .catch(() => live && setState({ k: 'error' }))
    return () => {
      live = false
    }
  }, [leagueId, preload, attempt])

  // The form's first field takes focus when it opens, so a keyboard user lands in it.
  const draftKey = draft ? (draft.id ?? 'new') : null
  useEffect(() => {
    if (draftKey) titleRef.current?.focus()
  }, [draftKey])

  const setDocs = useCallback((change: (docs: LeagueDoc[]) => LeagueDoc[]) => {
    setState((cur) => {
      if (cur.k !== 'ready') return cur
      const docs = change(cur.view.docs)
      return { k: 'ready', view: { ...cur.view, docs, remaining: Math.max(0, LEAGUE_DOCS_MAX - docs.length) } }
    })
  }, [])

  if (state.k === 'loading') {
    return (
      <div className="af-lsh-card-body" data-testid="hub-league-docs">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} aria-busy="true" aria-label={m.loading}>
          <div className="af-lsh-skeleton" style={{ width: '64%' }} />
          <div className="af-lsh-skeleton" style={{ width: '48%' }} />
        </div>
      </div>
    )
  }
  if (state.k === 'error') {
    return (
      <div className="af-lsh-card-body" data-testid="hub-league-docs">
        <p className="af-lsh-note" data-tone="error" role="alert" style={{ marginTop: 0 }}>{m.loadFailed}</p>
        <div className="af-lsh-docs-actions">
          <button type="button" className="af-lsh-btn" onClick={() => setAttempt((n) => n + 1)}>{m.retry}</button>
        </div>
      </div>
    )
  }

  const { docs, canEdit, remaining } = state.view
  const dateOf = (iso: string) => {
    const d = new Date(iso)
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(language === 'es' ? 'es-US' : 'en', { year: 'numeric', month: 'short', day: 'numeric' })
  }

  const open = (next: Draft) => {
    setDraft(next)
    setFieldError(null)
    setConfirming(null)
    setNotice(null)
  }

  const save = async () => {
    if (!draft || busy) return
    const parsed = parseLeagueDocInput(draft)
    if (!parsed.ok) return setFieldError(parsed.error)
    setBusy(true)
    setFieldError(null)
    setNotice(null)
    try {
      const res = await fetch(endpoint(leagueId), {
        method: draft.id ? 'PATCH' : 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(draft.id ? { id: draft.id, ...parsed.value } : parsed.value),
      })
      const body = (await res.json().catch(() => null)) as { doc?: LeagueDoc; error?: string } | null
      if (!res.ok || !body?.doc) {
        const code = body?.error
        if (code === 'limit_reached' || code === 'title_required' || code === 'title_too_long' || code === 'body_required' || code === 'body_too_long' || code === 'invalid_kind') {
          setFieldError(code)
        } else setNotice({ tone: 'error', text: m.saveFailed })
        return
      }
      const saved = body.doc
      setDocs((list) => (draft.id ? list.map((d) => (d.id === saved.id ? saved : d)) : [...list, saved]))
      setDraft(null)
      setNotice({ tone: 'ok', text: m.saved })
    } catch {
      setNotice({ tone: 'error', text: m.saveFailed })
    } finally {
      setBusy(false)
    }
  }

  const remove = async (doc: LeagueDoc) => {
    if (busy) return
    setBusy(true)
    setNotice(null)
    try {
      const res = await fetch(`${endpoint(leagueId)}?id=${encodeURIComponent(doc.id)}`, { method: 'DELETE', credentials: 'same-origin' })
      if (!res.ok) return setNotice({ tone: 'error', text: m.removeFailed })
      setDocs((list) => list.filter((d) => d.id !== doc.id))
      setConfirming(null)
      setNotice({ tone: 'ok', text: m.removed })
    } catch {
      setNotice({ tone: 'error', text: m.removeFailed })
    } finally {
      setBusy(false)
    }
  }

  const form = (d: Draft) => {
    const kindId = idPart(baseId, 'kind')
    const titleId = idPart(baseId, 'title')
    const bodyId = idPart(baseId, 'body')
    const hintId = idPart(baseId, 'hint')
    const room = LEAGUE_DOC_BODY_MAX - d.body.length
    return (
      <form
        className="af-lsh-docs-form"
        aria-label={d.id ? m.formEdit : m.formNew}
        data-testid="hub-league-docs-form"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div className="af-lsh-field">
          <label htmlFor={titleId}>{m.fieldTitle}</label>
          <input
            id={titleId}
            ref={titleRef}
            className="af-lsh-input"
            value={d.title}
            maxLength={LEAGUE_DOC_TITLE_MAX}
            onChange={(e) => setDraft({ ...d, title: e.target.value })}
            autoComplete="off"
          />
        </div>
        <div className="af-lsh-field">
          <label htmlFor={kindId}>{m.fieldKind}</label>
          <select id={kindId} className="af-lsh-input" value={d.kind} onChange={(e) => setDraft({ ...d, kind: e.target.value as LeagueDocKind })}>
            {LEAGUE_DOC_KINDS.map((k) => (
              <option key={k} value={k}>{m.kindOption(k)}</option>
            ))}
          </select>
        </div>
        <div className="af-lsh-field">
          <label htmlFor={bodyId}>{m.fieldBody}</label>
          <textarea
            id={bodyId}
            className="af-lsh-input af-lsh-docs-text"
            value={d.body}
            rows={8}
            aria-describedby={hintId}
            onChange={(e) => setDraft({ ...d, body: e.target.value })}
          />
          <span id={hintId} className="af-lsh-note" style={{ marginTop: 0 }} data-tone={room < 0 ? 'error' : undefined}>
            {m.bodyHint} {room < 0 ? m.over(-room) : m.left(room)}
          </span>
        </div>
        {fieldError ? <p className="af-lsh-note" data-tone="error" role="alert" style={{ marginTop: 0 }}>{m.inputError(fieldError)}</p> : null}
        <div className="af-lsh-docs-actions">
          <button type="submit" className="af-lsh-btn" data-variant="primary" disabled={busy}>{busy ? m.saving : m.save}</button>
          <button type="button" className="af-lsh-btn" data-variant="ghost" disabled={busy} onClick={() => setDraft(null)}>{m.cancel}</button>
        </div>
      </form>
    )
  }

  return (
    <div className="af-lsh-card-body" data-testid="hub-league-docs">
      {docs.length === 0 && !draft ? (
        <p className="af-lsh-note" style={{ marginTop: 0 }} data-testid="hub-league-docs-empty">{canEdit ? m.emptyCommish : m.emptyMember}</p>
      ) : null}

      {LEAGUE_DOC_KINDS.map((kind) => {
        const group = docs.filter((d) => d.kind === kind)
        if (group.length === 0) return null
        return (
          <section key={kind} className="af-lsh-docs-group" aria-label={m.kindHeading(kind)}>
            <h4 className="af-lsh-eyebrow af-lsh-docs-kind">{m.kindHeading(kind)}</h4>
            <ul className="af-lsh-docs-list">
              {group.map((doc) =>
                draft?.id === doc.id ? (
                  <li key={doc.id}>{form(draft)}</li>
                ) : (
                  <li key={doc.id}>
                    <details className="af-lsh-doc" data-testid="hub-league-doc">
                      <summary>
                        <span className="af-lsh-doc-title">{doc.title}</span>
                        <small>{m.updated(dateOf(doc.updatedAt))}</small>
                      </summary>
                      <p className="af-lsh-doc-body">{doc.body}</p>
                      {canEdit ? (
                        confirming === doc.id ? (
                          <div className="af-lsh-docs-actions" role="group" aria-label={m.confirmRemove(doc.title)}>
                            <span className="af-lsh-note" style={{ marginTop: 0, flexBasis: '100%' }}>{m.confirmRemove(doc.title)}</span>
                            <button type="button" className="af-lsh-btn" data-variant="danger" disabled={busy} onClick={() => void remove(doc)}>{m.confirmYes}</button>
                            <button type="button" className="af-lsh-btn" data-variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>{m.cancel}</button>
                          </div>
                        ) : (
                          <div className="af-lsh-docs-actions">
                            <button type="button" className="af-lsh-btn" aria-label={m.editNamed(doc.title)} onClick={() => open({ id: doc.id, kind: doc.kind, title: doc.title, body: doc.body })}>{m.edit}</button>
                            <button type="button" className="af-lsh-btn" data-variant="ghost" aria-label={m.removeNamed(doc.title)} onClick={() => { setConfirming(doc.id); setNotice(null) }}>{m.remove}</button>
                          </div>
                        )
                      ) : null}
                    </details>
                  </li>
                ),
              )}
            </ul>
          </section>
        )
      })}

      {draft && draft.id === null ? form(draft) : null}

      {canEdit && !draft ? (
        remaining > 0 ? (
          <div className="af-lsh-docs-actions">
            <button type="button" className="af-lsh-btn" data-variant="primary" data-testid="hub-league-docs-add" onClick={() => open({ id: null, kind: 'doc', title: '', body: '' })}>
              {m.add}
            </button>
          </div>
        ) : (
          <p className="af-lsh-note">{m.limitReached(LEAGUE_DOCS_MAX)}</p>
        )
      ) : null}

      {notice ? (
        <p className="af-lsh-note" data-tone={notice.tone} role={notice.tone === 'error' ? 'alert' : 'status'}>{notice.text}</p>
      ) : null}
    </div>
  )
}
