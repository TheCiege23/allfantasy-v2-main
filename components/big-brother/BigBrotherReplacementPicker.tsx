'use client'

import { useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'

/**
 * The Head of Household names who goes up after the Veto saved a nominee.
 *
 * 🛑 THERE WAS NO WAY TO DO THIS IN THE LEAGUE. The house said a replacement was due and had nothing to press; the one
 * card that could do it lived on a separate page and listed only the season's finalists, so mid-season it was empty.
 */
export function BigBrotherReplacementPicker({ leagueId, candidates, nameOf, deadlineText, onDone }: {
  leagueId: string
  candidates: string[]
  nameOf: (id: string) => string
  deadlineText?: string | null
  onDone?: () => void
}) {
  const es = useOptionalLanguage().language === 'es'
  const [picked, setPicked] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const failed = es ? 'No se pudo guardar el reemplazo. Inténtalo de nuevo.' : 'Could not save the replacement. Try again.'

  const save = async () => {
    if (!picked) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/big-brother/replacement`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ replacementRosterId: picked }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) return setError(!es && data.error ? data.error : failed)
      onDone?.()
    } catch {
      setError(failed)
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="rounded-xl border border-[var(--line2)] bg-[var(--surface)] p-4" data-testid="bb-replacement-picker" aria-labelledby="bb-replacement-title">
      <h3 id="bb-replacement-title" className="text-base font-bold text-[var(--text)]">{es ? 'Nombra al reemplazo' : 'Name the replacement'}</h3>
      <p className="mt-1 text-sm text-[var(--text2)]">
        {es ? 'El Veto salvó a un nominado. Elige quién ocupa su lugar.' : 'The Veto saved a nominee. Pick who goes up instead.'}
        {deadlineText ? ` ${es ? 'Tienes hasta' : 'You have until'} ${deadlineText}.` : ''}
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3" role="radiogroup" aria-labelledby="bb-replacement-title">
        {candidates.map((id) => (
          <label key={id} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm text-[var(--text)] ${picked === id ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--line)] bg-[var(--chip)]'}`}>
            <input type="radio" name="bb-replacement" className="h-4 w-4 shrink-0" checked={picked === id} onChange={() => setPicked(id)} />
            <span className="min-w-0 break-words font-semibold">{nameOf(id)}</span>
          </label>
        ))}
      </div>
      {error ? <p role="alert" className="mt-2 text-sm text-[var(--bad)]">{error}</p> : null}
      <button
        type="button"
        disabled={!picked || saving}
        onClick={() => void save()}
        className="mt-3 min-h-11 w-full rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] disabled:opacity-50 sm:w-auto"
        data-testid="bb-save-replacement"
      >
        {saving ? (es ? 'Guardando…' : 'Saving…') : picked ? (es ? `Nominar a ${nameOf(picked)}` : `Put ${nameOf(picked)} on the block`) : es ? 'Elige un equipo' : 'Pick a team'}
      </button>
    </section>
  )
}
