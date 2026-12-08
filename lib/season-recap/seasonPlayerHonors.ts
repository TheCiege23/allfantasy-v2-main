import { nativeSeatMap } from '@/lib/redraft/nativePlayerWeeklyScores'

export type SeasonPlayerHonors = {
  highestScoringPlayer: { playerName: string; points: number } | null
  playerOfTheYear: { playerName: string; weeksLed: number } | null
}

type FinalScore = { rosterId: string; week: number; points: number }
type Starter = { rosterId: number | null; week: number; playerId: string; points: number }

/** Compare finalized starter rows to the official team totals before issuing season-long awards. */
export function seasonPlayerHonors(
  finals: readonly FinalScore[],
  starters: readonly Starter[],
  names: ReadonlyMap<string, string>,
  seats: ReadonlyMap<number, string> = nativeSeatMap(finals.map(({ rosterId }) => rosterId)),
): SeasonPlayerHonors | null {
  const keyFor = (week: number, rosterId: string) => `${week}:${rosterId}`
  const teamWeeks = new Map<string, { points: number; starters: Starter[] }>()
  for (const final of finals) {
    const key = keyFor(final.week, final.rosterId)
    const current = teamWeeks.get(key)
    if (current && Math.abs(current.points - final.points) > 0.01) return null
    if (!current) teamWeeks.set(key, { points: final.points, starters: [] })
  }

  for (const row of starters) {
    const roster = row.rosterId == null ? undefined : seats.get(row.rosterId)
    if (roster) teamWeeks.get(keyFor(row.week, roster))?.starters.push(row)
  }

  const totals = new Map<string, number>()
  const weeks = new Map<number, { points: number; players: Set<string> }>()
  for (const { points, starters: lineup } of teamWeeks.values()) {
    if (!lineup.length && points === 0) continue
    const total = lineup.reduce((sum, row) => sum + row.points, 0)
    if (!lineup.length || !Number.isFinite(total) || !Number.isFinite(points)
      || Math.abs(total - points) > 0.01 * (lineup.length + 1)) return null
    for (const row of lineup) {
      const cents = Math.round(row.points * 100)
      totals.set(row.playerId, (totals.get(row.playerId) ?? 0) + cents)
      const leading = weeks.get(row.week)
      if (!leading || cents > leading.points) weeks.set(row.week, { points: cents, players: new Set([row.playerId]) })
      else if (cents === leading.points) leading.players.add(row.playerId)
    }
  }
  if (!totals.size) return null

  const timesLed = new Map<string, number>()
  for (const { points, players } of weeks.values()) {
    if (points > 0) for (const id of players) timesLed.set(id, (timesLed.get(id) ?? 0) + 1)
  }
  const [top, next] = [...totals].sort((a, b) => b[1] - a[1])
  const [mvp, mvpNext] = [...timesLed].sort((a, b) => b[1] - a[1] || totals.get(b[0])! - totals.get(a[0])!)
  const topName = names.get(top[0])
  const mvpName = mvp && names.get(mvp[0])
  return {
    highestScoringPlayer: topName && top[1] > 0 && top[1] !== next?.[1] ? { playerName: topName, points: top[1] / 100 } : null,
    playerOfTheYear: mvpName && (mvp[1] !== mvpNext?.[1] || totals.get(mvp[0]) !== totals.get(mvpNext[0]))
      ? { playerName: mvpName, weeksLed: mvp[1] }
      : null,
  }
}
