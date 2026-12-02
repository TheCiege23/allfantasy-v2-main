import type { CommishHealthSummary } from '@/lib/league-media/redraftDeck'

/**
 * The health summary, read once for the Commissioner Hub's two readers (2026-12-02): the League health card and
 * "Needs you"'s weekly jobs, which needs only whether the season is on. Both mount together, so they share the
 * request while it is in flight; once it settles the next read goes to the server again, so nothing stale is kept.
 */
const inflight = new Map<string, Promise<CommishHealthSummary | null>>()

export function readHealthSummary(leagueId: string): Promise<CommishHealthSummary | null> {
  const pending = inflight.get(leagueId)
  if (pending) return pending
  const p = fetch(`/api/commissioner/leagues/${encodeURIComponent(leagueId)}/health-summary`, { cache: 'no-store', credentials: 'same-origin' })
    .then((r) => (r.ok ? (r.json() as Promise<CommishHealthSummary>) : null))
    .catch(() => null)
    .finally(() => inflight.delete(leagueId))
  inflight.set(leagueId, p)
  return p
}
