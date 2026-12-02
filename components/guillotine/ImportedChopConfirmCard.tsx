'use client'

import { useState } from 'react'
import type { LikelyChop } from '@/lib/guillotine/importedLikelyChops'

/**
 * "Mark as chopped?" — the commissioner's card on an imported Guilly tab (app/league/[leagueId]/tabs/ImportedGuillyTab.tsx).
 * Lists teams whose roster the provider cleared but never reported as chopped (lib/guillotine/importedLikelyChops.ts).
 * Nothing is marked until the commissioner confirms; "Not chopped" hides that team for that week.
 *
 * Renders nothing unless `canConfirm` — the route only sends `likelyChops` to a commissioner, and this is the
 * second gate so a stray payload never shows a member the card.
 */
export function ImportedChopConfirmCard({
  leagueId,
  canConfirm,
  likelyChops,
  platform,
}: {
  leagueId: string
  canConfirm: boolean
  likelyChops: LikelyChop[] | null | undefined
  platform: string | null
}) {
  const [list, setList] = useState<LikelyChop[]>(likelyChops ?? [])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (!canConfirm || list.length === 0) return null

  const answer = async (c: LikelyChop, action: 'confirm_chop' | 'dismiss_chop') => {
    setBusy(`${c.sourceTeamId}:${c.week}`)
    setError(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/guillotine/imported`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, sourceTeamId: c.sourceTeamId, week: c.week }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) setError(typeof d?.error === 'string' ? d.error : 'Could not save that. Try again.')
      else setList(Array.isArray(d?.likelyChops) ? (d.likelyChops as LikelyChop[]) : list.filter((x) => x !== c))
    } catch {
      setError('Could not reach the server. Try again.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2.5" data-testid="imported-chop-confirm">
      <h3 className="text-[13px] font-semibold text-white">Mark as chopped?</h3>
      <p className="mt-0.5 text-[12px] text-white/60">
        {platform ?? 'Your platform'} cleared {list.length === 1 ? 'this team’s roster' : 'these teams’ rosters'} but didn’t tell us it was a chop. Until you confirm, AllFantasy still treats {list.length === 1 ? 'it' : 'them'} as alive.
      </p>
      <ul className="mt-2 flex flex-col gap-1.5">
        {list.map((c) => {
          const key = `${c.sourceTeamId}:${c.week}`
          return (
            <li key={key} className="flex flex-wrap items-center justify-between gap-2" data-testid={`imported-chop-${c.sourceTeamId}`}>
              <span className="text-[12px] text-white/90">
                <span className="font-semibold">{c.name}</span> <span className="text-white/50">— empty since week {c.week}</span>
              </span>
              <span className="flex gap-1.5">
                <button
                  type="button"
                  disabled={busy != null}
                  onClick={() => answer(c, 'confirm_chop')}
                  className="rounded-md bg-red-500/80 px-2.5 py-1 text-[12px] font-semibold text-white disabled:opacity-50"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  disabled={busy != null}
                  onClick={() => answer(c, 'dismiss_chop')}
                  className="rounded-md border border-white/20 px-2.5 py-1 text-[12px] text-white/80 disabled:opacity-50"
                >
                  Not chopped
                </button>
              </span>
            </li>
          )
        })}
      </ul>
      {error ? <p className="mt-1.5 text-[12px] text-amber-200" role="alert">{error}</p> : null}
    </section>
  )
}
