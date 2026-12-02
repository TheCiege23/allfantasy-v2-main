'use client'

/**
 * The draft room's Keepers panel: who is kept, by which team, for which round.
 *
 * Keepers are chosen on the league's Keepers tab and reach this board by themselves when the keeper
 * window locks (lib/keeper/keeperAutoBoard.ts), so this panel only SHOWS them. It used to carry a
 * second way to enter keepers (free-text name / position / team, a round picker), a "Position caps
 * JSON" box and its own deadline next to the league's keeper deadline. The commissioner has one
 * action: put the locked keepers on the board again, after a trade or a rule change.
 */

import { useState, useCallback, useEffect, useMemo } from 'react'
import { Shield } from 'lucide-react'
import type { SlotOrderEntry } from '@/lib/live-draft-engine/types'
import { DraftPlayerFace } from './DraftPlayerFace'

type KeeperPanelProps = {
  leagueId: string
  isCommissioner: boolean
  slotOrder: SlotOrderEntry[]
  currentUserRosterId: string | null
  /** Kept for callers; the panel no longer asks for a round. */
  rounds?: number
  onSessionUpdate?: () => void
  /** The draft's sport, for each keeper's crest (registry crest, else the abbreviation). */
  sport?: string | null
}

type PlacedKeeper = {
  rosterId: string
  /** The round his pick is in; absent for an auction keeper. */
  roundCost?: number
  /** An auction keeper's price. */
  cost?: number
  playerName: string
  position: string
  team: string | null
  placementNote?: string
}

type KeeperApiState = {
  sessionStatus: string
  keepers: PlacedKeeper[]
  /** Keepers AF could not place; only the commissioner is shown these. */
  flagged: { playerName: string; message: string }[]
  currentUserRosterId: string | null
}

function KeeperPanel({
  leagueId,
  isCommissioner,
  slotOrder,
  currentUserRosterId,
  onSessionUpdate,
  sport,
}: KeeperPanelProps) {
  const [data, setData] = useState<KeeperApiState | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [placing, setPlacing] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  const fetchKeepers = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/keepers`)
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'Could not load keepers')
        setData(null)
        return
      }
      const config = (json.config ?? {}) as { auctionKeepers?: PlacedKeeper[]; autoPlacement?: { flagged?: { playerName: string; message: string }[] } }
      const flagged = Array.isArray(config.autoPlacement?.flagged) ? config.autoPlacement?.flagged : []
      setData({
        sessionStatus: json.sessionStatus ?? 'pre_draft',
        keepers: [
          ...(Array.isArray(json.selections) ? (json.selections as PlacedKeeper[]) : []),
          ...(Array.isArray(config.auctionKeepers) ? config.auctionKeepers : []),
        ],
        flagged: flagged ?? [],
        currentUserRosterId: json.currentUserRosterId ?? null,
      })
    } catch {
      setError('Could not load keepers')
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [leagueId])

  useEffect(() => {
    fetchKeepers()
  }, [fetchKeepers])

  /** Put every locked keeper on his team's pick, under the league's keeper rules. */
  const handlePlace = useCallback(async () => {
    if (!isCommissioner || placing) return
    setPlacing(true)
    setNote(null)
    setError(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/keepers/auto-place`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || json.message || 'Could not place keepers')
        return
      }
      const s = json.summary as { placed: number; flagged: unknown[] } | undefined
      setNote(
        s
          ? `${s.placed} keeper${s.placed === 1 ? '' : 's'} on the board${s.flagged.length ? `. ${s.flagged.length} could not be placed.` : '.'}`
          : 'Keepers are on the board.',
      )
      await fetchKeepers()
      onSessionUpdate?.()
    } catch {
      setError('Could not place keepers')
    } finally {
      setPlacing(false)
    }
  }, [leagueId, isCommissioner, placing, fetchKeepers, onSessionUpdate])

  const myRosterId = currentUserRosterId ?? data?.currentUserRosterId ?? null
  // One block per team, in draft order, the viewer's own team first.
  const teams = useMemo(() => {
    const keepers = data?.keepers ?? []
    const seats = slotOrder.map((s) => ({ rosterId: s.rosterId, name: s.displayName || `Team ${s.slot}` }))
    const seated = new Set(seats.map((s) => s.rosterId))
    for (const k of keepers) {
      if (!seated.has(k.rosterId)) {
        seated.add(k.rosterId)
        seats.push({ rosterId: k.rosterId, name: 'Team' })
      }
    }
    return seats
      .map((seat) => ({
        ...seat,
        mine: seat.rosterId === myRosterId,
        keepers: keepers
          .filter((k) => k.rosterId === seat.rosterId)
          .sort((a, b) => (a.roundCost ?? 0) - (b.roundCost ?? 0) || (b.cost ?? 0) - (a.cost ?? 0) || a.playerName.localeCompare(b.playerName)),
      }))
      .filter((t) => t.keepers.length > 0)
      .sort((a, b) => Number(b.mine) - Number(a.mine))
  }, [data, slotOrder, myRosterId])

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-sm text-white/50">
        Loading keepers…
      </div>
    )
  }

  if (error && !data) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-sm">
        <p className="text-red-400">{error}</p>
        <button type="button" onClick={fetchKeepers} className="rounded bg-white/10 px-3 py-1.5 text-white hover:bg-white/20">
          Try again
        </button>
      </div>
    )
  }

  const preDraft = (data?.sessionStatus ?? 'pre_draft') === 'pre_draft'
  const total = data?.keepers.length ?? 0

  return (
    <div className="flex h-full flex-col overflow-auto p-3 text-sm" data-testid="draft-keeper-panel">
      <h3 className="mb-1 flex items-center gap-2 font-semibold text-white">
        <Shield className="h-4 w-4 text-emerald-400" aria-hidden />
        Keepers
      </h3>
      <p className="mb-3 text-xs text-white/60" data-testid="draft-keeper-summary">
        {total === 0
          ? 'No keepers on the board yet. They appear here when keepers lock.'
          : `${total} kept player${total === 1 ? '' : 's'}. Each one already used the pick shown.`}
      </p>

      {error ? <p className="mb-2 text-xs text-red-400" role="alert">{error}</p> : null}

      {isCommissioner && preDraft ? (
        <div className="mb-4" data-testid="draft-keeper-auto-place">
          <button
            type="button"
            onClick={handlePlace}
            disabled={placing}
            data-testid="draft-keeper-auto-place-button"
            className="w-full rounded-lg bg-emerald-500/20 px-3 py-2 text-sm font-semibold text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-50"
          >
            {placing ? 'Placing…' : 'Place keepers on the board'}
          </button>
          {note ? <p className="mt-2 text-xs text-emerald-300" role="status">{note}</p> : null}
          {(data?.flagged ?? []).map((f) => (
            <p key={f.playerName} className="mt-2 text-xs text-amber-300" role="alert" data-testid="draft-keeper-flagged">
              {f.message}
            </p>
          ))}
        </div>
      ) : null}

      <div className="space-y-4">
        {teams.map((team) => (
          <section key={team.rosterId} data-testid={`draft-keeper-team-${team.rosterId}`}>
            <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-white/55">
              {team.name}{team.mine ? ' · You' : ''}
            </h4>
            <ul className="space-y-1">
              {team.keepers.map((k, i) => (
                <li
                  key={`${k.playerName}-${i}`}
                  className="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-2 py-1.5"
                  data-testid="draft-keeper-row"
                  title={k.placementNote}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <DraftPlayerFace name={k.playerName} team={k.team} position={k.position} sport={sport} size={24} testIdBase={`draft-keeper-face-${team.rosterId}-${i}`} />
                    <span className="min-w-0">
                      <span className="block truncate text-white">{k.playerName}</span>
                      <span className="block truncate text-[11px] text-white/50">
                        {[k.position, k.team].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                  </span>
                  <span className="shrink-0 rounded-md bg-white/10 px-2 py-0.5 text-xs font-semibold text-white/90">
                    {k.roundCost != null ? `Round ${k.roundCost}` : `$${Math.round(k.cost ?? 0)}`}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}

export default KeeperPanel
