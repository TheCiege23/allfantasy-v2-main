'use client'

import { useEffect, useState } from 'react'
import { isTracking, readDuesConfig, teamPaid } from '@/lib/dues/duesTracker'

/**
 * The teams whose dues are paid this season (owner, 2026-11-28: "put a green P somewhere on the managers image …
 * in the upper left hand corner"). Read from the dues tracker the commissioner and LeagueSafe both write; keyed by
 * every id a league screen uses for a team (LeagueTeam.id and its roster/external id). Empty when the league does
 * not track dues, so no badge ever shows by default.
 */
export function usePaidTeamIds(leagueId: string | null | undefined): ReadonlySet<string> {
  const [paid, setPaid] = useState<ReadonlySet<string>>(() => new Set())
  useEffect(() => {
    if (!leagueId) return
    let cancelled = false
    fetch(`/api/commissioner/leagues/${encodeURIComponent(leagueId)}/dues`, { credentials: 'include', cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { config?: unknown; teams?: Array<{ id: string; externalId?: string | null }>; currentSeason?: number | null; isMultiSeason?: boolean } | null) => {
        if (cancelled || !j) return
        const config = readDuesConfig(j.config)
        if (!isTracking(config)) return
        const season = j.currentSeason ?? new Date().getUTCFullYear()
        const ids = new Set<string>()
        for (const t of j.teams ?? []) {
          if (!teamPaid(config, t.id, season, Boolean(j.isMultiSeason))) continue
          ids.add(t.id)
          if (t.externalId) ids.add(String(t.externalId))
        }
        setPaid(ids)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [leagueId])
  return paid
}

/** A small green "P" pinned to the upper-left of a manager's picture. Wrap the picture in `position: relative`. */
export function PaidBadge({ show }: { show: boolean }) {
  if (!show) return null
  return (
    <span className="af-paid-badge" title="Dues paid" aria-label="Dues paid" data-testid="paid-badge">
      P
    </span>
  )
}
