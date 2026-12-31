import type { LineupSlotSpec } from '@/lib/lineup-optimizer/optimalLineup'

export type Performance = { playerId: string; day: string; positions: string[]; points: number; week: number }

// Exact maximum-cost flow. A player has a weekly game budget, can occupy one
// seat per day, and shares each day's position limits with the other players.
// Reverse edges let a previous FLEX or game choice move to free a better seat.
export function optimalGames(lines: Performance[], slots: readonly LineupSlotSpec[], perWeek: number,
  caps?: Record<string, number>): number {
  type Edge = { to: number; back: number; capacity: number; cost: number }
  const graph: Edge[][] = [[], []]
  const nodes = new Map<string, number>()
  function node(key: string) {
    if (!nodes.has(key)) nodes.set(key, graph.push([]) - 1)
    return nodes.get(key)!
  }
  function connect(from: number, to: number, capacity: number, cost = 0) {
    graph[from].push({ to, capacity, cost, back: graph[to].length })
    graph[to].push({ to: from, capacity: 0, cost: -cost, back: graph[from].length - 1 })
  }
  const seen = new Set<string>()
  for (const line of lines) {
    if (!Number.isFinite(line.points) || line.points <= 0) continue
    const key = line.week + ':' + line.playerId
    const player = node('player:'+key)
    if (!graph[player].length) connect(0, player, perWeek)
    const day = node('game:'+key+':'+line.day)
    if (seen.has(String(day))) throw new Error('Duplicate daily player performance')
    seen.add(String(day))
    connect(player, day, 1, Math.round(line.points * 10000))
    slots.forEach((slot, i) => {
      if (!slot.eligible.some(pos => pos === '*' || line.positions.includes(pos.toUpperCase()))) return
      const seat = node('seat:'+line.day+':'+i)
      if (!graph[seat].length) {
        const season = node('season:'+i)
        if (!graph[season].length) connect(season, 1, (caps?.[slot.slot] ?? lines.length) * slot.count)
        connect(seat, season, slot.count)
      }
      connect(day, seat, 1)
    })
  }
  let total = 0
  for (;;) {
    const distance = graph.map(() => -Infinity)
    const prev = new Map<number, Edge>()
    const queue = [0], queued = new Set(queue)
    distance[0] = 0
    for (let i = 0; i < queue.length; i++) {
      const from = queue[i]
      queued.delete(from)
      for (const edge of graph[from]) {
        if (!edge.capacity || distance[edge.to] >= distance[from] + edge.cost) continue
        distance[edge.to] = distance[from] + edge.cost
        prev.set(edge.to, edge)
        if (!queued.has(edge.to)) { queued.add(edge.to); queue.push(edge.to) }
      }
    }
    if (distance[1] <= 0) break
    total += distance[1]
    for (let v = 1; v !== 0;) {
      const edge = prev.get(v)!
      const reverse = graph[v][edge.back]
      edge.capacity--
      reverse.capacity++
      v = reverse.to
    }
  }
  return Math.round(total / 100) / 100
}
