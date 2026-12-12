'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { checkAmbushPairing, type AmbushRole, type AmbushSlotPair } from '@/lib/zombie/ambushSchedule'
import { useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import { zombieIcon } from '@/lib/zombie/zombieArt'
import { zombieRoleAccentClasses } from '@/lib/zombie/zombie-visual-system'

export type AmbushPreviewMatch = {
  id: string; homeRosterId: string; awayRosterId: string; homeName: string; awayName: string
  homeRole?: AmbushRole | null; awayRole?: AmbushRole | null; locked: boolean
}
export type AmbushPreview = { week: number; previewHash: string; remaining: number; matches: AmbushPreviewMatch[]; periodLabel?: string; sport?: string; byes?: Array<{ rosterId: string; name: string }> }

const ROLE_ICON: Record<AmbushRole, string> = { Whisperer: '🧙', Zombie: '🧟', Survivor: '🛡️' }
const ROLE_TEXT: Record<AmbushRole, string> = { Whisperer: 'text-fuchsia-200 bg-fuchsia-500/15', Zombie: 'text-lime-200 bg-lime-500/15', Survivor: 'text-sky-200 bg-sky-500/15' }

function RoleBadge({ role }: { role: AmbushRole | null | undefined }) {
  if (!role) return null
  return <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${zombieRoleAccentClasses(role).border} ${ROLE_TEXT[role]}`}>
    <span aria-hidden>{ROLE_ICON[role]}</span>{role}
  </span>
}

/**
 * Whisperer-only schedule picker for the current unlocked week. Any team can face any team; every team
 * must be paired exactly once. Native `<dialog>.showModal()` makes the page behind inert (focus stays
 * inside), Escape closes it, and focus returns to the Ambush button on close.
 */
export function AmbushSchedulePicker({ preview, busy, serverError, onFinalize, onClose }: {
  preview: AmbushPreview
  busy: boolean
  serverError: string
  onFinalize: (pairs: AmbushSlotPair[]) => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useHydrationSafeId('zombie-ambush-title')
  const current = useMemo(() => preview.matches.map(m => ({ homeRosterId: m.homeRosterId, awayRosterId: m.awayRosterId })), [preview])
  const [slots, setSlots] = useState<string[]>(() => current.flatMap(p => [p.homeRosterId, p.awayRosterId]))
  const [touched, setTouched] = useState(false)
  const teams = useMemo(() => preview.matches.flatMap(m => [
    { id: m.homeRosterId, name: m.homeName, role: m.homeRole ?? null, locked: m.locked },
    { id: m.awayRosterId, name: m.awayName, role: m.awayRole ?? null, locked: m.locked },
  ]), [preview])
  const team = useMemo(() => new Map(teams.map(t => [t.id, t])), [teams])
  const lockedRows = useMemo(() => new Set(preview.matches.flatMap((m, i) => m.locked ? [i] : [])), [preview])
  const proposed = preview.matches.map((_, i) => ({ homeRosterId: slots[i * 2] || null, awayRosterId: slots[i * 2 + 1] || null }))
  const check = checkAmbushPairing({ teamIds: teams.map(t => t.id), current, proposed, lockedRows })

  useEffect(() => {
    const el = dialog.current
    if (el && !el.open) el.showModal()
    return () => { if (el?.open && typeof el.close === 'function') el.close() }
  }, [])

  // Picking a team that already sits in another unlocked slot swaps the two, so the plan stays complete;
  // "Clear" empties the board for a fully free re-pairing, with inline errors until every team is placed.
  const setSlot = (index: number, id: string) => {
    const next = [...slots]
    const other = id ? next.indexOf(id) : -1
    if (other >= 0 && other !== index && !lockedRows.has(other >> 1)) next[other] = next[index] ?? ''
    next[index] = id
    setSlots(next); setTouched(true)
  }
  const reset = () => { setSlots(current.flatMap(p => [p.homeRosterId, p.awayRosterId])); setTouched(false) }
  const clearUnlocked = () => { setSlots(slots.map((id, i) => lockedRows.has(i >> 1) ? id : '')); setTouched(true) }
  const choosable = teams.filter(t => !t.locked)
  const showErrors = touched

  // A `close` event that arrives while the dialog is open again is stale: React's dev double-mount closes
  // and reopens it, and the queued event used to shut the picker the moment it opened.
  return <dialog ref={dialog} aria-labelledby={titleId} onClose={() => { if (!dialog.current?.open) onClose() }} onCancel={e => { if (busy) e.preventDefault() }}
    className="m-auto max-h-[92dvh] w-[calc(100%-1rem)] max-w-[44rem] overflow-hidden rounded-2xl border border-rose-400/40 bg-gradient-to-b from-[#1d1020] to-[#0a0c14] p-0 text-white shadow-[0_0_40px_rgba(244,63,94,0.25)] backdrop:bg-black/80">
    <div className="flex max-h-[92dvh] flex-col">
      <header className="flex items-start justify-between gap-3 border-b border-white/10 px-4 py-3 sm:px-5">
        <div>
          <h3 id={titleId} className="text-lg font-black tracking-tight">🧟 Ambush · {preview.periodLabel ?? 'Week'} {preview.week}</h3>
          <p className="text-xs text-white/60">Pair any unlocked teams. Byes stay in place.</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full border border-rose-300/40 bg-rose-500/15 px-2.5 py-1 text-xs font-bold text-rose-100" aria-label={`${preview.remaining} ambushes left`}>{preview.remaining} left</span>
          <button type="button" className="min-h-11 min-w-11 rounded-xl text-xl text-white/70 hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-300" aria-label="Close ambush editor" disabled={busy} onClick={() => dialog.current?.close()}>×</button>
        </div>
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
        <img src={zombieIcon('ambush')} alt="" className="aspect-[4/1] w-full rounded-lg object-cover object-[center_42%]" />
        {!preview.matches.length ? <p role="status" className="rounded-xl border border-white/10 bg-black/30 p-4 text-sm text-white/70">No matchups to rewrite this {(preview.periodLabel ?? 'Week').toLowerCase()}.</p> : <>
          <section aria-label="Teams">
            <ul className="flex flex-wrap gap-2">
              {teams.map(t => {
                const unpaired = check.unpaired.includes(t.id)
                return <li key={t.id} className={`flex items-center gap-1.5 rounded-xl border px-2 py-1 text-xs ${unpaired ? 'border-amber-400/60 bg-amber-500/10' : 'border-white/10 bg-white/[0.04]'}`}>
                  <span className="max-w-[9rem] truncate">{t.name}</span><RoleBadge role={t.role} />
                  {t.locked && <span aria-label="locked" title="Matchup locked">🔒</span>}
                  {unpaired && <span className="sr-only">not paired</span>}
                </li>
              })}
            </ul>
          </section>

          <ol className="space-y-2">
            {preview.matches.map((m, row) => <li key={m.id} className={`rounded-xl border p-3 ${m.locked ? 'border-white/10 bg-black/30 opacity-80' : 'border-rose-300/20 bg-black/20'}`}>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-white/50">Matchup {row + 1}{m.locked ? ' · 🔒 Locked' : ''}</p>
              <div className="grid items-start gap-2 sm:grid-cols-[1fr_auto_1fr]">
                {[0, 1].map(side => {
                  const index = row * 2 + side
                  const value = slots[index] ?? ''
                  const error = showErrors ? check.slotErrors[index] : undefined
                  const errorId = `${titleId}-slot-${index}`
                  const field = <div key={side} className="min-w-0">
                    <label className="sr-only" htmlFor={`${errorId}-select`}>{`Matchup ${row + 1} ${side ? 'away' : 'home'}`}</label>
                    <select id={`${errorId}-select`} value={value} disabled={busy || m.locked} aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
                      onChange={e => setSlot(index, e.target.value)}
                      className={`min-h-11 w-full rounded-xl border bg-[#081016] px-3 py-2 text-sm text-white disabled:cursor-not-allowed ${error ? 'border-rose-400' : 'border-white/15'} focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-300`}>
                      <option value="">Pick a team</option>
                      {(m.locked ? teams.filter(t => t.id === value) : choosable).map(t => <option key={t.id} value={t.id}>{t.role ? `${ROLE_ICON[t.role]} ` : ''}{t.name}</option>)}
                    </select>
                    <div className="mt-1 flex min-h-5 items-center gap-2">
                      <RoleBadge role={team.get(value)?.role} />
                      {error && <p id={errorId} className="text-xs text-rose-300">{error}</p>}
                    </div>
                  </div>
                  return side === 0 ? field : [<span key="vs" aria-hidden className="self-center pb-6 text-center text-xs font-black text-rose-300/80">VS</span>, field]
                })}
              </div>
            </li>)}
          </ol>
          {!!preview.byes?.length && <p className="text-xs text-white/55">Bye: {preview.byes.map(b => b.name).join(', ')}</p>}
        </>}
      </div>

      <footer className="space-y-2 border-t border-white/10 px-4 py-3 sm:px-5">
        {(showErrors && check.error) && <p role="alert" className="text-sm text-amber-200">{check.error}{check.unpaired.length ? ` Unpaired: ${check.unpaired.map(id => team.get(id)?.name ?? 'Team').join(', ')}.` : ''}</p>}
        {serverError && <p role="status" aria-live="assertive" className="text-sm text-rose-300">{serverError}</p>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" className="min-h-11 rounded-xl px-3 text-sm text-white/70 hover:bg-white/10" disabled={busy} onClick={clearUnlocked}>Clear</button>
          <button type="button" className="min-h-11 rounded-xl px-3 text-sm text-white/70 hover:bg-white/10" disabled={busy || !touched} onClick={reset}>Reset</button>
          <button type="button" aria-busy={busy} disabled={busy || !check.ok || !preview.matches.length}
            onClick={() => onFinalize(proposed.map(p => ({ homeRosterId: p.homeRosterId!, awayRosterId: p.awayRosterId! })))}
            className="min-h-11 rounded-xl bg-rose-600 px-4 text-sm font-bold text-white shadow-[0_0_18px_rgba(244,63,94,0.35)] hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50">
            {busy ? 'Finalizing…' : 'Finalize schedule'}
          </button>
        </div>
      </footer>
    </div>
  </dialog>
}
