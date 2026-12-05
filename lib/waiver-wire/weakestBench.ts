/**
 * The bench players a manager is most likely to drop: lowest projection this week first.
 *
 * Players screen ("who goes?", simplify plan, approved 2026-12-05): when the roster is full, Add opens
 * a sheet that offers these first, with the rest of the roster one tap further away.
 *
 * The bench is `lineup_sections.bench` where the roster carries it; otherwise every player who is not a
 * starter and not on IR or the taxi squad. A player with no projection counts as zero.
 */

export type BenchCandidate = {
  id: string
  name: string
  position: string | null
  team: string | null
  projectedPoints: number | null
}

type UnifiedLike = { id: string; name?: string | null; position?: string | null; team?: string | null; projectedPoints?: number | null }

function rowId(row: unknown): string {
  if (typeof row === 'string') return row
  const o = (row && typeof row === 'object' ? row : {}) as { id?: unknown; player_id?: unknown }
  return String(o.id ?? o.player_id ?? '')
}

function ids(rows: unknown): string[] {
  return Array.isArray(rows) ? rows.map(rowId).filter(Boolean) : []
}

/** The ids on the bench, or null when the roster says nothing about who starts (then no suggestion is made). */
export function benchPlayerIds(playerData: unknown): string[] | null {
  if (!playerData || typeof playerData !== 'object' || Array.isArray(playerData)) return null
  const data = playerData as Record<string, unknown>
  const sections = data.lineup_sections
  if (sections && typeof sections === 'object' && !Array.isArray(sections) && Array.isArray((sections as Record<string, unknown>).bench)) {
    return ids((sections as Record<string, unknown>).bench)
  }
  if (!Array.isArray(data.starters)) return null
  const away = new Set([...ids(data.starters), ...ids(data.reserve), ...ids(data.ir), ...ids(data.taxi)])
  return ids(data.players).filter((id) => !away.has(id))
}

export function weakestBenchPlayers(playerData: unknown, unified: readonly UnifiedLike[], count = 3): BenchCandidate[] {
  const bench = benchPlayerIds(playerData)
  if (!bench?.length) return []
  const byId = new Map(unified.map((u) => [u.id, u]))
  const proj = (p: BenchCandidate) => (typeof p.projectedPoints === 'number' && Number.isFinite(p.projectedPoints) ? p.projectedPoints : 0)
  return bench
    .map((id) => {
      const u = byId.get(id)
      // A player the server could not name is left out: "Drop 4017" would mean nothing to anyone.
      if (!u?.name) return null
      return { id, name: u.name, position: u.position ?? null, team: u.team ?? null, projectedPoints: u.projectedPoints ?? null }
    })
    .filter((p): p is BenchCandidate => p != null)
    .sort((a, b) => proj(a) - proj(b))
    .slice(0, count)
}
