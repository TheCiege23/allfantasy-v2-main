'use client'

/**
 * Set the draft order by hand (2026-12-27). Opened from the Draft order section of the Draft settings screen.
 *
 * Two ways to move a team, neither of which needs a drag: choose its place from the number, or step it with the arrows.
 * The arrows are left out on the narrowest screens (a folded phone's cover), where the number does the same job and the
 * team's name needs the room.
 *
 * Its own Save stays at the bottom of the screen while the list is in view. The panel around it puts its "Save Draft
 * Settings" bar away meanwhile: that one does not save the order, and two bars left the wrong one pinned over the list.
 */
import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown } from 'lucide-react'
import { moveTeam } from '@/lib/draft-order/manualDraftOrder'
import { SettingsSaveRow } from '@/components/league-settings/home/SettingsSaveRow'

export interface DraftOrderRow {
  teamId?: string | null
  teamName: string | null
  ownerName: string | null
  avatarUrl: string | null
  isEmpty: boolean
}

const fill = (s: string, vars: Record<string, string | number>) =>
  Object.entries(vars).reduce((acc, [k, v]) => acc.split(`{{${k}}}`).join(String(v)), s)

export function DraftOrderEditor({ rows, saving, error, onSave, onCancel, t }: {
  /** The order on screen now, open seats included: they keep their place. */
  rows: readonly DraftOrderRow[]
  saving: boolean
  error: string | null
  onSave: (teamIds: string[]) => void
  onCancel: () => void
  t: (key: string) => string
}) {
  const isTeam = (r: DraftOrderRow) => !r.isEmpty && Boolean(r.teamId)
  const [order, setOrder] = useState<DraftOrderRow[]>(() => rows.filter(isTeam))
  const [moved, setMoved] = useState('')
  const listRef = useRef<HTMLOListElement>(null)
  const focusAfter = useRef<{ teamId: string; control: 'up' | 'down' | 'place' } | null>(null)

  // The place numbers the teams fill. An open seat between two teams keeps its own number.
  const places = rows.flatMap((r, i) => (isTeam(r) ? [i + 1] : []))
  const nameOf = (r: DraftOrderRow) => r.teamName ?? r.ownerName ?? t('lsEd.dr.hand.team')
  const start = rows.filter(isTeam)
  const changed = order.some((r, i) => r.teamId !== start[i]?.teamId)

  const move = (from: number, to: number, control: 'up' | 'down' | 'place') => {
    if (from === to || to < 0 || to >= order.length) return
    const team = order[from]!
    focusAfter.current = { teamId: team.teamId!, control }
    setOrder(moveTeam(order, from, to))
    setMoved(fill(t('lsEd.dr.hand.moved'), { team: nameOf(team), place: places[to]!, total: rows.length }))
  }

  // Keep the finger, or the keyboard, on the team that just moved.
  useEffect(() => {
    const want = focusAfter.current
    if (!want) return
    focusAfter.current = null
    const row = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-team-id]') ?? [])].find((el) => el.dataset.teamId === want.teamId)
    const usable = (control: string) => row?.querySelector<HTMLElement>(`[data-control="${control}"]:not(:disabled)`)
    ;(usable(want.control) ?? usable('place'))?.focus({ preventScroll: true })
    row?.scrollIntoView?.({ block: 'nearest' })
  }, [order])

  let next = 0
  return (
    <div className="space-y-3" data-testid="draft-order-editor">
      <p className="text-[13px] text-white/70">{t('lsEd.dr.hand.help')}</p>
      <ol ref={listRef} className="min-w-0 space-y-0.5 rounded-xl border border-white/10 bg-white/[0.02] p-1.5">
        {rows.map((row, i) => {
          if (!isTeam(row)) {
            return (
              <li key={`open-${i}`} className="flex min-h-[52px] min-w-0 items-center gap-2 rounded-lg px-1.5 py-1">
                <span className="w-[60px] shrink-0 text-center text-[13px] tabular-nums text-white/50">{i + 1}</span>
                <span className="text-[13px] text-white/50">{t('lsEd.dr.empty')}</span>
              </li>
            )
          }
          const at = next++
          const team = order[at]!
          const name = nameOf(team)
          return (
            <li key={team.teamId} data-team-id={team.teamId} className="flex min-h-[52px] min-w-0 scroll-mb-36 scroll-mt-20 items-center gap-2 rounded-lg px-1.5 py-1">
              <span className="relative w-[60px] shrink-0">
                <select
                  data-control="place" value={at} disabled={saving}
                  aria-label={fill(t('lsEd.dr.hand.placeFor'), { team: name })}
                  onChange={(e) => move(at, Number(e.target.value), 'place')}
                  className="min-h-[44px] w-full appearance-none rounded-lg border border-white/15 bg-[#0d1526] py-2 pl-2.5 pr-6 text-base font-semibold tabular-nums text-white disabled:opacity-50"
                >
                  {places.map((place, k) => <option key={place} value={k}>{place}</option>)}
                </select>
                <ChevronDown className="pointer-events-none absolute right-1.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/60" aria-hidden />
              </span>
              {team.avatarUrl ? (
                <img src={team.avatarUrl} alt="" className="hidden h-7 w-7 shrink-0 rounded-full border border-white/10 object-cover min-[420px]:block" />
              ) : null}
              <span className="min-w-0 flex-1 text-[13px] font-medium leading-snug text-white [overflow-wrap:anywhere]">
                <span className="line-clamp-2">{name}</span>
                {team.ownerName && team.teamName && team.ownerName !== team.teamName ? (
                  <span className="block truncate text-[12px] font-normal text-white/60">{team.ownerName}</span>
                ) : null}
              </span>
              <span className="hidden shrink-0 gap-1 min-[350px]:flex">
                <button type="button" data-control="up" disabled={saving || at === 0} onClick={() => move(at, at - 1, 'up')}
                  aria-label={fill(t('lsEd.dr.hand.up'), { team: name })}
                  className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/15 text-white/80 hover:bg-white/[0.06] disabled:opacity-30">
                  <ArrowUp className="h-4 w-4" aria-hidden />
                </button>
                <button type="button" data-control="down" disabled={saving || at === order.length - 1} onClick={() => move(at, at + 1, 'down')}
                  aria-label={fill(t('lsEd.dr.hand.down'), { team: name })}
                  className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/15 text-white/80 hover:bg-white/[0.06] disabled:opacity-30">
                  <ArrowDown className="h-4 w-4" aria-hidden />
                </button>
              </span>
            </li>
          )
        })}
      </ol>
      <p className="sr-only" role="status">{moved}</p>
      {/* In line with the list. The right side stays clear of the chat bubble at every width. */}
      <SettingsSaveRow className="space-y-2 !pl-0 !pr-11">
        {error ? <p role="alert" className="rounded-lg border border-red-500/20 bg-red-950/20 px-3 py-2 text-[13px] text-red-300">{error}</p> : null}
        <div className="flex min-w-0 flex-wrap gap-2">
          <button type="button" disabled={saving || !changed} onClick={() => onSave(order.map((r) => r.teamId!))} style={{ minHeight: 44 }}
            className="min-w-0 flex-auto rounded-lg bg-cyan-600/80 px-3 py-2 text-sm font-semibold text-white transition hover:bg-cyan-600 disabled:opacity-50">
            {saving ? t('scoring.saving') : t('lsEd.dr.hand.save')}
          </button>
          <button type="button" disabled={saving} onClick={onCancel} style={{ minHeight: 44 }}
            className="min-w-0 flex-auto rounded-lg border border-white/15 bg-white/[0.04] px-3 py-2 text-sm font-semibold text-white transition hover:bg-white/[0.08] disabled:opacity-50">
            {t('lsEd.dr.v2.cancel')}
          </button>
        </div>
      </SettingsSaveRow>
    </div>
  )
}
