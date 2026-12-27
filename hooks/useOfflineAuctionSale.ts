'use client'

import { useCallback, useRef, useState } from 'react'
import type { PlayerEntry } from '@/components/app/draft-room/PlayerPanel'
import type { DraftPickSnapshot, DraftSessionSnapshot } from '@/lib/live-draft-engine/types'
import { offlineAuctionMessages } from '@/lib/core-app/messages/offlineAuction'
import { useMessages } from '@/components/i18n/useMessages'

export type SalePlayer = { playerName: string; position: string; team: string | null; playerId: string | null; byeWeek: number | null }

type SaleForm = { player: SalePlayer | null; rosterId: string; price: string; years: number | null }

const EMPTY: SaleForm = { player: null, rosterId: '', price: '', years: null }

/** The sale being entered in an offline auction. Held here because the room draws its panel twice, for phone and desktop. */
export function useOfflineAuctionSale(input: { leagueId: string; onSession: (session: DraftSessionSnapshot) => void; onSaved: () => void }) {
  const { leagueId, onSession, onSaved } = input
  const m = useMessages(offlineAuctionMessages)
  const [form, setForm] = useState<SaleForm>(EMPTY)
  const [saving, setSaving] = useState<'sale' | 'undo' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const inFlight = useRef(false)

  const change = useCallback((next: Partial<SaleForm>) => {
    setError(null)
    setForm((prev) => ({ ...prev, ...next }))
  }, [])

  const choose = useCallback(
    (player: PlayerEntry) =>
      change({
        player: {
          playerName: player.name,
          position: player.position,
          team: player.team ?? null,
          playerId: player.display?.playerId ?? player.playerId ?? null,
          byeWeek: player.byeWeek ?? null,
        },
      }),
    [change],
  )

  const send = useCallback(
    async (kind: 'sale' | 'undo', body: Record<string, unknown>): Promise<DraftSessionSnapshot | null> => {
      if (inFlight.current) return null
      inFlight.current = true
      setSaving(kind)
      setError(null)
      try {
        const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/controls`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok || !data.session) {
          setError(typeof data?.error === 'string' ? data.error : m.failed)
          return null
        }
        onSession(data.session as DraftSessionSnapshot)
        onSaved()
        return data.session as DraftSessionSnapshot
      } catch {
        setError(m.network)
        return null
      } finally {
        inFlight.current = false
        setSaving(null)
      }
    },
    [leagueId, m, onSession, onSaved],
  )

  const save = useCallback(async () => {
    if (!form.player || !form.rosterId) return
    const { player, rosterId, price, years } = form
    const saved = await send('sale', { action: 'enter_sale', ...player, rosterId, amount: Number(price), ...(years != null ? { contractYears: years } : {}) })
    if (saved) setForm(EMPTY)
  }, [form, send])

  /** Take the last sale back and put it in the form again, so a wrong price is one change away from right. */
  const undo = useCallback(
    async (last: DraftPickSnapshot) => {
      const session = await send('undo', { action: 'undo_pick', reason: 'Sale entered by mistake' })
      // Someone else may have entered a sale since: only the sale that was really taken back is refilled.
      if (!session || session.picks.some((pick) => pick.id === last.id)) return
      setForm({
        player: { playerName: last.playerName, position: last.position, team: last.team, playerId: last.playerId, byeWeek: last.byeWeek },
        rosterId: last.rosterId,
        price: last.amount != null ? String(last.amount) : '',
        years: null,
      })
    },
    [send],
  )

  return { ...form, saving, error, change, choose, save, undo }
}

export type OfflineAuctionSale = ReturnType<typeof useOfflineAuctionSale>
