'use client'

/**
 * The rookie draft's own rules, on the Draft Pick Settings tab of a native dynasty league: rounds, draft
 * type, whether it opens by itself, a custom opening day and when picking starts.
 *
 * 🛑 THESE HAD NO SCREEN (found 2026-11-30). They were all on `components/app/settings/DynastySettingsPanel`,
 * which nothing mounts, while the next rookie draft (`createNextLeagueDraft`) and the opener
 * (`openRookieDraftsOnCalendar`) read every one of them. A commissioner could not change any of them.
 * Saves go through the same PUT /api/leagues/[id]/dynasty-settings the panel used.
 */
import { useCallback, useEffect, useState } from 'react'
import { tabsCopy, type TabsLang } from '@/lib/i18n/commish-settings-tabs-copy'
import { ROOKIE_DRAFT_ROUNDS_MAX, ROOKIE_DRAFT_TYPES, type RookieDraftType } from '@/lib/dynasty-core/rookieDraftTypes'
import { ROOKIE_DRAFT_AUTO_START_DAYS } from '@/lib/dynasty-core/rookieDraftCalendar'

type Rules = {
  rounds: number
  type: RookieDraftType
  autoOpen: boolean
  customOpenDate: string
  autoStartDays: number | null
}

const SELECT_CLASS =
  'mt-1 w-full rounded-lg border border-white/20 bg-white/5 px-3 py-2 text-[13px] text-white disabled:opacity-50'
const LABEL_CLASS = 'text-[12px] font-semibold text-white/80'

function toRules(e: Record<string, unknown>): Rules {
  const type = String(e.rookieDraftType ?? 'linear')
  return {
    rounds: Number(e.rookieDraftRounds) || 4,
    type: (ROOKIE_DRAFT_TYPES as readonly string[]).includes(type) ? (type as RookieDraftType) : 'linear',
    autoOpen: e.rookieDraftAutoOpen === true,
    customOpenDate: typeof e.rookieDraftCustomOpenDate === 'string' ? e.rookieDraftCustomOpenDate : '',
    autoStartDays: typeof e.rookieDraftAutoStartDays === 'number' ? e.rookieDraftAutoStartDays : null,
  }
}

/** Only what changed is sent, so an untouched auto-open keeps following the platform default. */
export function rookieDraftPatch(saved: Rules, next: Rules): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  if (next.rounds !== saved.rounds) patch.rookieDraftRounds = next.rounds
  if (next.type !== saved.type) patch.rookieDraftType = next.type
  if (next.autoOpen !== saved.autoOpen) patch.rookieDraftAutoOpen = next.autoOpen
  if (next.customOpenDate !== saved.customOpenDate) patch.rookieDraftCustomOpenDate = next.customOpenDate || null
  if (next.autoStartDays !== saved.autoStartDays) patch.rookieDraftAutoStartDays = next.autoStartDays
  return patch
}

export function RookieDraftSettingsCard({ leagueId, canEdit, lang }: { leagueId: string; canEdit: boolean; lang: TabsLang }) {
  const url = `/api/leagues/${encodeURIComponent(leagueId)}/dynasty-settings`
  const [saved, setSaved] = useState<Rules | null>(null)
  const [rules, setRules] = useState<Rules | null>(null)
  const [windowLabel, setWindowLabel] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: 'no-store' })
      if (!res.ok) return
      const data = (await res.json()) as { effective?: Record<string, unknown> | null }
      if (!data.effective) return
      const r = toRules(data.effective)
      setSaved(r)
      setRules(r)
      setWindowLabel(typeof data.effective.rookieDraftWindowLabel === 'string' ? data.effective.rookieDraftWindowLabel : null)
    } catch {
      // The rest of the tab still works.
    }
  }, [url])

  useEffect(() => {
    void load()
  }, [load])

  if (!rules || !saved) return null
  const patch = rookieDraftPatch(saved, rules)
  const dirty = Object.keys(patch).length > 0
  const disabled = !canEdit || busy
  const set = (next: Partial<Rules>) => setRules({ ...rules, ...next })

  const save = async () => {
    setBusy(true)
    setMessage(null)
    try {
      const res = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setMessage({ tone: 'error', text: data.error || tabsCopy('rookieFailed', lang) })
        return
      }
      setSaved(rules)
      setMessage({ tone: 'ok', text: tabsCopy('rookieSaved', lang) })
    } catch {
      setMessage({ tone: 'error', text: tabsCopy('rookieFailed', lang) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-4" data-testid="rookie-draft-settings">
      <div>
        <h4 className="text-[14px] font-semibold text-white">{tabsCopy('rookieTitle', lang)}</h4>
        <p className="mt-0.5 text-[11px] leading-relaxed text-white/45">{tabsCopy('rookieSub', lang)}</p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className={LABEL_CLASS}>{tabsCopy('rookieRounds', lang)}</span>
          <select
            data-testid="rookie-draft-rounds"
            value={rules.rounds}
            disabled={disabled}
            onChange={(e) => set({ rounds: Number(e.target.value) })}
            className={SELECT_CLASS}
          >
            {Array.from({ length: ROOKIE_DRAFT_ROUNDS_MAX }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n} className="bg-[#0d1117]">
                {n}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={LABEL_CLASS}>{tabsCopy('rookieType', lang)}</span>
          <select
            data-testid="rookie-draft-type"
            value={rules.type}
            disabled={disabled}
            onChange={(e) => set({ type: e.target.value as RookieDraftType })}
            className={SELECT_CLASS}
          >
            {ROOKIE_DRAFT_TYPES.map((t) => (
              <option key={t} value={t} className="bg-[#0d1117]">
                {tabsCopy(`rookieType_${t}`, lang)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block">
        <span className={LABEL_CLASS}>{tabsCopy('rookieAutoOpen', lang)}</span>
        <select
          data-testid="rookie-draft-auto-open"
          value={rules.autoOpen ? 'on' : 'off'}
          disabled={disabled}
          onChange={(e) => set({ autoOpen: e.target.value === 'on' })}
          className={SELECT_CLASS}
        >
          <option value="on" className="bg-[#0d1117]">{tabsCopy('rookieAutoOpenOn', lang)}</option>
          <option value="off" className="bg-[#0d1117]">{tabsCopy('rookieAutoOpenOff', lang)}</option>
        </select>
        {windowLabel ? <span className="mt-1 block text-[11px] text-white/45">{tabsCopy('rookieWindow', lang, { window: windowLabel })}</span> : null}
      </label>
      {rules.autoOpen ? (
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className={LABEL_CLASS}>{tabsCopy('rookieOpenDate', lang)}</span>
            <input
              type="date"
              data-testid="rookie-draft-open-date"
              value={rules.customOpenDate}
              disabled={disabled}
              onChange={(e) => set({ customOpenDate: e.target.value })}
              className={SELECT_CLASS}
            />
          </label>
          <label className="block">
            <span className={LABEL_CLASS}>{tabsCopy('rookieAutoStart', lang)}</span>
            <select
              data-testid="rookie-draft-auto-start"
              value={rules.autoStartDays ?? ''}
              disabled={disabled}
              onChange={(e) => set({ autoStartDays: e.target.value === '' ? null : Number(e.target.value) })}
              className={SELECT_CLASS}
            >
              <option value="" className="bg-[#0d1117]">{tabsCopy('rookieAutoStartManual', lang)}</option>
              {ROOKIE_DRAFT_AUTO_START_DAYS.map((n) => (
                <option key={n} value={n} className="bg-[#0d1117]">
                  {tabsCopy('rookieAutoStartDays', lang, { n })}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : null}
      {canEdit ? (
        <button
          type="button"
          data-testid="rookie-draft-save"
          disabled={busy || !dirty}
          onClick={() => void save()}
          className="rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-3 py-2 text-[12px] font-semibold text-[var(--badge-text-cyan)] hover:bg-cyan-500/20 disabled:opacity-50"
        >
          {tabsCopy('rookieSave', lang)}
        </button>
      ) : (
        <p className="text-[12px] text-white/45">{tabsCopy('readOnly', lang)}</p>
      )}
      {message ? (
        <p role="status" className={message.tone === 'ok' ? 'text-[12px] text-emerald-300' : 'text-[12px] text-red-300'}>
          {message.text}
        </p>
      ) : null}
    </section>
  )
}
