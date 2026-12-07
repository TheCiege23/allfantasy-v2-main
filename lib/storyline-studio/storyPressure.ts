import type { StoryData, TeamKey } from './types'

export function storyPressure(data: StoryData, team: TeamKey) {
  if (data.window?.phase !== 'weekly') return null
  const format = data.window.format
  if (format === 'roto' || format === 'season-points') {
    const table = data.table ?? []
    const place = table.find((row) => row.team === team)
    if (!place || place.total == null) return null
    const next = table.filter((row) => row.total != null && row.total > place.total!)
      .sort((a, b) => a.total! - b.total!)[0]
    const distance = next && Number((next.total! - place.total).toFixed(2))
    if (distance != null && distance > 0 && (format === 'roto' ? distance <= 4 : distance <= Math.abs(next!.total!) * .03)) {
      return { kind: format === 'roto' ? 'roto' as const : 'total' as const, distance, source: place.source }
    }
    return null
  }
  if (format === 'elimination') {
    const active = data.elimination
    const row = active?.scores.find((entry) => entry.team === team)
    const bottom = active?.scores[0]
    if (!active || !row || !bottom || active.scores.length < 3 || row === bottom) return null
    const distance = Number((row.points - bottom.points).toFixed(2))
    return distance > 0 && distance <= 10 ? { kind: 'elimination' as const, distance, period: active.week, source: active.source } : null
  }
  const cut = data.playoffCut
  if (format !== 'head-to-head' || !cut || cut.slots < 2 || data.week == null || data.week >= cut.starts || cut.starts - data.week > 4) return null
  const rows = data.standings.filter((row) => row.wins + row.losses + row.ties > 0)
  if (rows.length !== data.teams.size || rows.length <= cut.slots) return null
  const played = (row: typeof rows[0]) => row.wins + row.losses + row.ties
  if (!rows.every((row) => played(row) === played(rows[0]))) return null
  const wins = (row: typeof rows[0]) => row.wins + row.ties / 2
  const sorted = [...rows].sort((a, b) => wins(b) - wins(a) || b.pointsFor - a.pointsFor)
  const row = sorted.find((entry) => entry.team === team)
  if (!row) return null
  const distance = Math.abs(wins(row) - wins(sorted[cut.slots - 1]))
  return distance <= 1 ? { kind: 'playoff' as const, distance, slots: cut.slots, source: data.sources.standings + ' and league playoff settings' } : null
}
