'use client'

import { useCallback, useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { idPart, useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import { positionLimitsMessages, positionLimitText } from '@/lib/core-app/messages/positionLimits'
import { messagesFor } from '@/lib/i18n/messages'
import type { PositionLimitsView } from '@/lib/league/positionLimitsView'

type View = Extract<PositionLimitsView, { applies: true }>

const sameLimits = (a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([position, limit]) => b[position] === limit)

/**
 * Position limits (lib/league/positionLimits.ts) on the Roster settings page: one menu per position the league's
 * lineup uses, "No limit" by default. Leagues hosted on AllFantasy only; members see the limits read-only, and see
 * nothing while none is set. Saves go to POST /api/leagues/[id]/position-limits.
 */
export function PositionLimitsPanel({ leagueId }: { leagueId: string }) {
  const { language } = useOptionalLanguage()
  const m = messagesFor(positionLimitsMessages, language)
  const id = useHydrationSafeId()
  const url = `/api/leagues/${encodeURIComponent(leagueId)}/position-limits`
  const [view, setView] = useState<View | null>(null)
  const [draft, setDraft] = useState<Record<string, number>>({})
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: 'no-store' })
      if (!res.ok) return
      const data = (await res.json()) as PositionLimitsView
      if (!data.applies) return
      setView(data)
      setDraft({ ...data.limits })
    } catch {
      // A settings card: the page renders without it.
    }
  }, [url])

  useEffect(() => {
    void load()
  }, [load])

  if (!view || (!view.canEdit && Object.keys(view.limits).length === 0)) return null
  const changed = !sameLimits(draft, view.limits)

  const set = (position: string, value: string) => {
    setMessage(null)
    setDraft(({ [position]: _old, ...rest }) => (value === '' ? rest : { ...rest, [position]: Number(value) }))
  }

  const save = async () => {
    setSaving(true)
    setMessage(null)
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ limits: draft }) })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setMessage({ tone: 'error', text: data.error ? positionLimitText(language, data.error) : m.failed })
        return
      }
      await load()
      setMessage({ tone: 'ok', text: m.saved })
    } catch {
      setMessage({ tone: 'error', text: m.failed })
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="af-ls-card space-y-3" data-testid="position-limits">
      <div>
        <h3 className="af-ls-card-title">{m.title}</h3>
        <p className="af-ls-card-sub">{m.intro} {m.appliesTo}</p>
      </div>

      <div>
        {view.choices.map(({ position, starters }) => {
          const name = m.name(view.sport, position)
          const limit = draft[position]
          // From the starters only this position can fill up to every spot a team has: anything lower could never work.
          const lowest = Math.max(1, starters)
          const options = Array.from({ length: Math.max(0, view.spots - lowest + 1) }, (_, i) => lowest + i)
          if (limit != null && !options.includes(limit)) options.unshift(limit)
          return (
            <div key={position} className="af-ls-stepper-row" data-testid={`position-limit-row-${position}`}>
              <label htmlFor={idPart(id, position)} className="flex min-w-0 items-center gap-2">
                <span className="w-8 shrink-0 font-mono text-[12px] font-bold text-white">{position}</span>
                <span className="min-w-0">
                  <span className="block text-[13px] leading-tight text-white/80">{name}</span>
                  {starters > 0 ? <span className="block text-[11px] leading-snug text-white/45">{m.starts(starters)}</span> : null}
                </span>
              </label>
              {view.canEdit ? (
                <span className="relative shrink-0">
                  <select
                    id={idPart(id, position)}
                    aria-label={m.limitFor(name)}
                    className="min-h-[44px] w-full appearance-none rounded-lg border border-white/15 bg-white/[0.04] pl-2.5 pr-7 text-[14px] font-semibold text-white disabled:opacity-60"
                    value={limit == null ? '' : String(limit)}
                    disabled={saving}
                    onChange={(e) => set(position, e.target.value)}
                    data-testid={`position-limit-${position}`}
                  >
                    <option value="">{m.noLimit}</option>
                    {options.map((n) => <option key={n} value={String(n)}>{n}</option>)}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-white/60" aria-hidden />
                </span>
              ) : (
                <span id={idPart(id, position)} className="shrink-0 px-2 text-[14px] font-semibold tabular-nums text-white" data-testid={`position-limit-${position}`}>{limit ?? m.noLimit}</span>
              )}
            </div>
          )
        })}
      </div>

      {view.over.length > 0 ? (
        <div role="note" className="rounded-xl border border-amber-500/20 bg-amber-950/20 px-3 py-2 text-xs text-amber-200" data-testid="position-limits-over">
          <p className="font-semibold">{m.overTitle}</p>
          <ul className="mt-1 space-y-0.5">
            {view.over.map((row) => <li key={`${row.team ?? ''}-${row.position}`} className="break-words">{m.over(row.team, row.count, row.position, row.limit)}</li>)}
          </ul>
          <p className="mt-1">{m.overNote}</p>
        </div>
      ) : null}

      {message ? (
        <p
          role={message.tone === 'error' ? 'alert' : 'status'}
          className={`rounded-xl border px-3 py-2 text-xs ${message.tone === 'error' ? 'border-red-500/20 bg-red-950/20 text-red-300' : 'border-emerald-500/20 bg-emerald-950/20 text-emerald-300'}`}
        >
          {message.text}
        </p>
      ) : null}

      {view.canEdit ? (
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || !changed}
          className="min-h-[44px] w-full rounded-lg border border-white/15 bg-white/[0.04] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-white/[0.08] disabled:opacity-50"
          data-testid="position-limits-save"
        >
          {saving ? m.saving : m.save}
        </button>
      ) : null}
    </section>
  )
}
