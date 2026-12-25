'use client'

import { useCallback, useEffect, useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { hubText } from '@/lib/league-settings-hub/hubI18n'
import { SettingsSaveRow } from '@/components/league-settings/home/SettingsSaveRow'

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
type LegacyRules = {
  name: string
  description: string
  advancementPerLeague: number
  benchSpotsElimination: number
  faabBudgetDefault: number
  faabResetByRound: boolean
  bubbleEnabled: boolean
  bubbleSize: number
  draftType: 'snake' | 'auction'
}
type Read =
  | { inTournament: false }
  | { inTournament: true; system?: 'shell' | 'legacy'; tournamentId: string; name: string; hubHref: string; owner: false }
  | { inTournament: true; system?: 'shell'; tournamentId: string; name: string; hubHref: string; owner: true; frozen?: boolean; rules: Rules | null }
  | { inTournament: true; system: 'legacy'; tournamentId: string; name: string; hubHref: string; owner: true; locked: boolean; live: boolean; rules: LegacyRules }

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
      if (body && body.inTournament && body.owner && body.system !== 'legacy' && body.rules) {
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
  if (read.system === 'legacy') return <LegacyTournamentRules key={read.tournamentId} read={read} onSaved={() => void load()} />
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
      <SettingsSaveRow active={!read.frozen}>
        <button type="button" className="af-lsh-btn" data-variant="primary" disabled={busy || read.frozen} onClick={() => void save()} data-testid="tournament-rules-save">
          {busy ? t('Saving…') : t('Save tournament rules')}
        </button>
        {note ? <p className="af-lsh-note" data-tone={note.tone === 'error' ? 'error' : undefined} role={note.tone === 'error' ? 'alert' : 'status'}>{t(note.text)}</p> : null}
      </SettingsSaveRow>
    </div>
  )
}

/**
 * A Create League → Tournament tournament's own rules (LegacyTournament, /tournament/[id]) — the fields its pop-up's
 * General, Playoffs and Advanced tabs edited — in the hub's style, through the same PATCH
 * /api/tournament/[id]/settings/update. Only what changed is sent: the route refuses ANY draft type or bubble field
 * once elimination is live, even an unchanged one.
 */
function LegacyTournamentRules({
  read,
  onSaved,
}: {
  read: { tournamentId: string; locked: boolean; live: boolean; rules: LegacyRules }
  onSaved: () => void
}) {
  const { language } = useOptionalLanguage()
  const t = (s: string) => hubText(language, s, null)
  const [form, setForm] = useState<LegacyRules>(read.rules)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const set = <K extends keyof LegacyRules>(k: K, v: LegacyRules[K]) => setForm((f) => ({ ...f, [k]: v }))
  const changed = (Object.keys(form) as Array<keyof LegacyRules>).filter((k) => form[k] !== read.rules[k])

  async function save() {
    if (changed.length === 0) {
      setNote({ tone: 'ok', text: 'Nothing changed.' })
      return
    }
    setBusy(true)
    setNote(null)
    try {
      const body = Object.fromEntries(changed.map((k) => [k, form[k]]))
      const res = await fetch(`/api/tournament/${encodeURIComponent(read.tournamentId)}/settings/update`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(body),
      })
      const out = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) throw new Error(out.error ?? 'Could not save those settings.')
      setNote({ tone: 'ok', text: 'Saved.' })
      onSaved()
    } catch (err) {
      setNote({ tone: 'error', text: err instanceof Error ? err.message : 'Could not save those settings.' })
    } finally {
      setBusy(false)
    }
  }

  const numField = (key: 'advancementPerLeague' | 'benchSpotsElimination' | 'faabBudgetDefault' | 'bubbleSize', label: string, sub: string, disabled = false) => (
    <label className="af-lsh-field" key={key}>
      <span className="af-lsh-label">{t(label)}</span>
      <input
        className="af-lsh-input"
        inputMode="numeric"
        value={String(form[key])}
        disabled={busy || disabled}
        onChange={(e) => set(key, Number(e.target.value.replace(/[^0-9]/g, '')) || 0)}
        data-testid={`tournament-rules-${key}`}
      />
      <small className="af-lsh-note" style={{ margin: 0 }}>{t(sub)}</small>
    </label>
  )

  return (
    <div className="af-lsh-card-body" data-testid="tournament-rules-editor" data-system="legacy" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {read.locked ? <p className="af-lsh-note" data-testid="tournament-rules-locked">{t('The tournament is locked, so its name and description can no longer change.')}</p> : null}
      {read.live ? <p className="af-lsh-note" data-testid="tournament-rules-live">{t('Elimination has started, so the draft type and the bubble round can no longer change.')}</p> : null}
      <label className="af-lsh-field">
        <span className="af-lsh-label">{t('Tournament name')}</span>
        <input className="af-lsh-input" value={form.name} disabled={busy || read.locked} onChange={(e) => set('name', e.target.value)} data-testid="tournament-rules-name" />
      </label>
      <label className="af-lsh-field">
        <span className="af-lsh-label">{t('Description')}</span>
        <textarea className="af-lsh-input" rows={3} style={{ paddingTop: 10, paddingBottom: 10 }} value={form.description} disabled={busy || read.locked} onChange={(e) => set('description', e.target.value)} data-testid="tournament-rules-description" />
      </label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        {numField('advancementPerLeague', 'Advancing per league', 'How many from each league move on to the next round.')}
        {numField('benchSpotsElimination', 'Bench spots in elimination rounds', 'Roster bench size once rounds become elimination.')}
        {numField('faabBudgetDefault', 'FAAB budget per round', 'The waiver budget each team starts a round with.')}
      </div>
      <label className="af-lsh-row" style={{ gap: 12, justifyContent: 'flex-start' }}>
        <input type="checkbox" checked={form.faabResetByRound} disabled={busy} onChange={(e) => set('faabResetByRound', e.target.checked)} data-testid="tournament-rules-faabResetByRound" />
        <span className="af-lsh-row-copy"><span>{t('Reset FAAB every round')}</span></span>
      </label>
      <label className="af-lsh-row" style={{ gap: 12, justifyContent: 'flex-start' }}>
        <input type="checkbox" checked={form.bubbleEnabled} disabled={busy || read.live} onChange={(e) => set('bubbleEnabled', e.target.checked)} data-testid="tournament-rules-bubbleEnabled" />
        <span className="af-lsh-row-copy"><span>{t('Run a bubble round')}</span></span>
      </label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        {numField('bubbleSize', 'Bubble size per conference', 'Teams just under the line who play for the last spots.', read.live)}
        <label className="af-lsh-field">
          <span className="af-lsh-label">{t('Draft type')}</span>
          <select className="af-lsh-input" value={form.draftType} disabled={busy || read.live} onChange={(e) => set('draftType', e.target.value === 'auction' ? 'auction' : 'snake')} data-testid="tournament-rules-draftType">
            <option value="snake">{t('Snake')}</option>
            <option value="auction">{t('Auction')}</option>
          </select>
          <small className="af-lsh-note" style={{ margin: 0 }}>{t('Every redraft from here on uses it.')}</small>
        </label>
      </div>
      <SettingsSaveRow>
        <button type="button" className="af-lsh-btn" data-variant="primary" disabled={busy} onClick={() => void save()} data-testid="tournament-rules-save">
          {busy ? t('Saving…') : t('Save tournament rules')}
        </button>
        {note ? <p className="af-lsh-note" data-tone={note.tone === 'error' ? 'error' : undefined} role={note.tone === 'error' ? 'alert' : 'status'}>{t(note.text)}</p> : null}
      </SettingsSaveRow>
    </div>
  )
}
