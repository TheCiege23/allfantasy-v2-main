'use client'

import { useState } from 'react'
import type { BigBrotherSummary } from '@/components/big-brother/types'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'

export function VetoDecisionCard({
  leagueId,
  summary,
  onDone,
  deadlineText = null,
}: {
  leagueId: string
  summary: BigBrotherSummary
  onDone: () => void
  /** When the decision is due, in the reader's own time. */
  deadlineText?: string | null
}) {
  const cycle = summary.cycle
  const names = summary.rosterDisplayNames ?? {}
  const es = useOptionalLanguage().language === 'es'
  const nameOf = (id: string) => names[id] ?? (es ? 'Un participante' : 'A houseguest')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const n1 = cycle?.nominee1RosterId
  const n2 = cycle?.nominee2RosterId

  if (!n1 || !n2) return null
  // With nobody left to go up instead, the save cannot stand: say so rather than offer a button that is refused.
  const canUse = summary.vetoCanBeUsed !== false

  const act = async (action: 'use' | 'pass', saved?: string) => {
    setBusy(true)
    setErr(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/big-brother/veto-decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          action === 'use' ? { action: 'use', savedRosterId: saved } : { action: 'pass' }
        ),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error((data as { error?: string }).error ?? 'Failed')
      onDone()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-xl border border-[var(--accent-line)] bg-[var(--surface)] p-4" data-testid="bb-veto-decision-card">
      <h3 className="text-base font-bold text-[var(--text)]">{es ? '🏅 Tienes el Poder de Veto.' : '🏅 You hold the Power of Veto.'}</h3>
      <p className="mt-1 text-[13px] text-[var(--text2)]">
        {canUse
          ? `${es ? 'Salva a un nominado, o deja las nominaciones como están.' : 'Save one nominee, or leave the nominations as they are.'}${deadlineText ? ` ${es ? 'Tienes hasta' : 'You have until'} ${deadlineText}.` : ''}`
          : es ? 'No queda nadie para ocupar el lugar de un nominado, así que esta ronda no se puede usar.' : 'Nobody is left to go up instead, so it can’t be used this round.'}
      </p>
      <div className="mt-3 space-y-2">
        {canUse ? <>
        <button
          type="button"
          disabled={busy}
          onClick={() => void act('use', n1)}
          className="min-h-11 w-full rounded-xl border border-[var(--accent-line)] bg-[var(--accent-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--accent)] disabled:opacity-40"
        >
          {es ? 'Salvar a' : 'Save'} {nameOf(n1)}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void act('use', n2)}
          className="min-h-11 w-full rounded-xl border border-[var(--accent-line)] bg-[var(--accent-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--accent)] disabled:opacity-40"
        >
          {es ? 'Salvar a' : 'Save'} {nameOf(n2)}
        </button>
        </> : null}
        <button
          type="button"
          disabled={busy}
          onClick={() => void act('pass')}
          className="min-h-11 w-full rounded-xl border border-[var(--line)] bg-[var(--chip)] px-3 py-2.5 text-sm font-semibold text-[var(--text)] disabled:opacity-40"
        >
          {canUse ? (es ? 'No usarlo' : 'Don’t use it') : es ? 'Seguir a la votación' : 'Go to the vote'}
        </button>
      </div>
      {err ? <p className="mt-2 text-[12px] text-[var(--bad)]">{err}</p> : null}
    </div>
  )
}
