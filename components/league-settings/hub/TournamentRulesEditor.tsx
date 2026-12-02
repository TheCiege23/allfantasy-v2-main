'use client'

import { useCallback, useEffect, useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { hubText } from '@/lib/league-settings-hub/hubI18n'

/**
 * A tournament's rules, edited on the shared Settings page (2026-12-02): the Commissioner Hub's Tournament card opens
 * this in place (`tournament-rules`). The same fields as the tournament hub's own Settings panel
 * (app/tournament-hub/[id]/SettingsPanel), saved through the same PATCH, drawn in the hub's own style so a tournament
 * commissioner does not land on a differently styled form.
 *
 * Reads GET /api/leagues/[leagueId]/tournament-settings. Only the tournament's commissioner sees the values; anyone else
 * is told who runs them. Published rules are frozen until the season planner opens them, and say so.
 */

type Rules = {
  name: string
  advancersPerLeague: number
  wildcardCount: number
  bubbleEnabled: boolean
  bubbleSize: number
  conferences: Array<{ id: string; name: string }>
}
type Read =
  | { inTournament: false }
  | { inTournament: true; tournamentId: string; name: string; hubHref: string; owner: false }
  | { inTournament: true; tournamentId: string; name: string; hubHref: string; owner: true; frozen?: boolean; rules: Rules | null }

export function TournamentRulesEditor({ leagueId }: { leagueId: string }) {
  const { language } = useOptionalLanguage()
  const t = (s: string) => hubText(language, s, null)
  const [read, setRead] = useState<Read | null | undefined>(undefined)
  const [form, setForm] = useState<Record<string, string>>({})
  const [bubble, setBubble] = useState(false)
  const [names, setNames] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/tournament-settings`, { cache: 'no-store', credentials: 'same-origin' })
      const body = res.ok ? ((await res.json()) as Read) : null
      setRead(body)
      if (body && body.inTournament && body.owner && body.rules) {
        const r = body.rules
        setForm({ name: r.name, advancersPerLeague: String(r.advancersPerLeague), wildcardCount: String(r.wildcardCount), bubbleSize: String(r.bubbleSize) })
        setBubble(r.bubbleEnabled)
        setNames(Object.fromEntries(r.conferences.map((c) => [c.id, c.name])))
      }
    } catch {
      setRead(null)
    }
  }, [leagueId])

  useEffect(() => {
    void load()
  }, [load])

  if (read === undefined) return <div className="af-lsh-card-body"><div className="af-lsh-skeleton" /></div>
  if (read === null) return <p className="af-lsh-empty">{t('Could not load the tournament rules. Try again in a minute.')}</p>
  if (!read.inTournament) return <p className="af-lsh-empty" data-testid="tournament-rules-none">{t('This league is not part of a tournament.')}</p>
  if (!read.owner) {
    return (
      <div className="af-lsh-card-body" data-testid="tournament-rules-not-owner">
        <p className="af-lsh-empty" style={{ paddingTop: 0 }}>{t(`The rules for ${read.name} are set by the tournament’s commissioner.`)}</p>
      </div>
    )
  }
  if (!read.rules) return <p className="af-lsh-empty">{t('Could not load the tournament rules. Try again in a minute.')}</p>
  const tournamentId = read.tournamentId
  const rules = read.rules

  async function save() {
    setBusy(true)
    setNote(null)
    try {
      const res = await fetch(`/api/tournament/${encodeURIComponent(tournamentId)}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          name: form.name,
          advancersPerLeague: Number(form.advancersPerLeague),
          wildcardCount: Number(form.wildcardCount),
          bubbleEnabled: bubble,
          bubbleSize: Number(form.bubbleSize),
          conferenceNames: rules.conferences.map((c) => ({ id: c.id, name: names[c.id] ?? c.name })),
        }),
      })
      const body = (await res.json().catch(() => ({}))) as { error?: string; note?: string }
      if (!res.ok) throw new Error(body.error ?? 'Could not save those settings.')
      setNote({ tone: 'ok', text: body.note ?? 'Saved.' })
      void load()
    } catch (err) {
      setNote({ tone: 'error', text: err instanceof Error ? err.message : 'Could not save those settings.' })
    } finally {
      setBusy(false)
    }
  }

  const num = (key: string, label: string, sub: string) => (
    <label className="af-lsh-field" key={key}>
      <span className="af-lsh-label">{t(label)}</span>
      <input
        className="af-lsh-input"
        inputMode="numeric"
        value={form[key] ?? ''}
        disabled={busy || read.frozen}
        onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
        data-testid={`tournament-rules-${key}`}
      />
      <small className="af-lsh-note" style={{ margin: 0 }}>{t(sub)}</small>
    </label>
  )

  return (
    <div className="af-lsh-card-body" data-testid="tournament-rules-editor" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {read.frozen ? (
        <p className="af-lsh-note" data-testid="tournament-rules-frozen">{t('These rules are published and frozen. Change them in the season tournament planner.')}</p>
      ) : null}
      <label className="af-lsh-field">
        <span className="af-lsh-label">{t('Tournament name')}</span>
        <input className="af-lsh-input" value={form.name ?? ''} disabled={busy || read.frozen} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} data-testid="tournament-rules-name" />
      </label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        {num('advancersPerLeague', 'Auto-advance per league', 'The top teams in each league move on.')}
        {num('wildcardCount', 'Advance per conference', 'Wild cards from each conference, by points.')}
        {num('bubbleSize', 'Bubble spots', 'Teams just under the line who play for the last spots.')}
      </div>
      <label className="af-lsh-row" style={{ gap: 12, justifyContent: 'flex-start' }}>
        <input type="checkbox" checked={bubble} disabled={busy || read.frozen} onChange={(e) => setBubble(e.target.checked)} data-testid="tournament-rules-bubble" />
        <span className="af-lsh-row-copy"><span>{t('Run a bubble round')}</span></span>
      </label>
      {rules.conferences.length ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
          {rules.conferences.map((c) => (
            <label className="af-lsh-field" key={c.id}>
              <span className="af-lsh-label">{t('Conference name')}</span>
              <input className="af-lsh-input" value={names[c.id] ?? c.name} disabled={busy || read.frozen} onChange={(e) => setNames((n) => ({ ...n, [c.id]: e.target.value }))} />
            </label>
          ))}
        </div>
      ) : null}
      {/* Said before saving: a new cut redraws the line; it does not move anyone already advanced or eliminated. */}
      <p className="af-lsh-note" style={{ margin: 0 }}>{t('Changing these redraws the line. It does not move anyone who has already been advanced or eliminated.')}</p>
      <div className="af-lsh-row" style={{ justifyContent: 'flex-start', gap: 12 }}>
        <button type="button" className="af-lsh-btn" data-variant="primary" disabled={busy || read.frozen} onClick={() => void save()} data-testid="tournament-rules-save">
          {busy ? t('Saving…') : t('Save tournament rules')}
        </button>
      </div>
      {note ? <p className="af-lsh-note" data-tone={note.tone === 'error' ? 'error' : undefined} role={note.tone === 'error' ? 'alert' : 'status'}>{t(note.text)}</p> : null}
    </div>
  )
}
