import type { LineupSlotSpec } from '@/lib/lineup-optimizer/optimalLineup'

export type Performance = { playerId: string; day: string; positions: string[]; points: number; week: number; count?: number; starts?: number }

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

/** Scored goalie and pitcher days have a weekly qualification threshold. Group
 * possible daily lineups by the counts they spend, retaining only the best
 * value for each state. Limits are evaluated at the start of each day. */
export function thresholdGames(lines: Performance[], slots: readonly LineupSlotSpec[], limits: {
  goalieMinStarts?:number; inningsMin?:number; inningsMax?:number; pitcherStartsMax?:number
  gamesPlayedCaps?:Record<string, number>
}) {
  const min = limits.goalieMinStarts ?? (limits.inningsMin ?? 0)*3
  const max = limits.inningsMax == null ? Infinity : limits.inningsMax*3
  const startLimit = limits.pitcherStartsMax ?? Infinity
  const eligible = (l:Performance,j:number) => slots[j].eligible.some(p=>p==='*'||l.positions.includes(p.toUpperCase()))
  // Keep the independent batting/skating lineup in the flow optimizer. A
  // shared utility seat connects both groups, including multi-position players.
  const connected = new Set<number>()
  let changed = true
  while (changed) {
    changed = false
    for (const l of lines) {
      if (l.count == null && ![...connected].some(j=>eligible(l,j))) continue
      slots.forEach((_,j)=>{
        if (!connected.has(j) && eligible(l,j)) { connected.add(j); changed = true }
      })
    }
  }
  const related = (l:Performance) => [...connected].some(j=>eligible(l,j))
  const independent = optimalGames(lines.filter(l=>!related(l)),slots,1000,limits.gamesPlayedCaps)
  lines = lines.filter(related)
  const capped = [...connected].filter(j=>limits.gamesPlayedCaps?.[slots[j].slot] != null)
  const caps = capped.map(j=>limits.gamesPlayedCaps![slots[j].slot]*slots[j].count)
  let states = [{used:0, starts:0, value:0, season:caps.map(()=>0), played:false}]
  for (const week of [...new Set(lines.map(l=>l.week))].sort((a,b)=>a-b)) {
    const weekly = lines.filter(l=>l.week===week)
    for (const day of [...new Set(weekly.map(l=>l.day))].sort()) {
      const daily = weekly.filter(l=>l.day===day)
      const constrained = (l:Performance) => l.count!=null || capped.some(j=>eligible(l,j))
      const limited = daily.filter(constrained)
      const free = daily.filter(l=>!constrained(l))
      const next = new Map<string,typeof states[number]>()
      // Enumerate only the pitching or goalie seats. All remaining positions
      // are solved together so a multi-position player cannot be counted twice.
      const memo = new Map<string,number>()
      function visit(i:number, available: number[], used:number, starts:number, value:number, played=false) {
        const key=[i,used,starts,played,...available].join(':')
        if ((memo.get(key)??-Infinity)>=value) return
        memo.set(key,value)
        if (i<limited.length) {
          visit(i+1,available,used,starts,value,played)
          const player=limited[i]
          slots.forEach((s,j)=>{
            if (!available[j] || !s.eligible.some(p=>p==='*'||player.positions.includes(p.toUpperCase()))) return
            const rest=available.slice()
            rest[j]--
            visit(i+1,rest,used+(player.count??0),starts+(player.count==null?0:player.starts??0),value+player.points,played||player.count!=null)
          })
          return
        }
        const other=optimalGames(free,slots.map((s,j)=>({...s,count:available[j]})),1)
        const spent = capped.map(j=>slots[j].count-available[j])
        for(const state of states) {
          if ((state.used>=max && played) || (state.starts>=startLimit && starts)) continue
          if (spent.some((v,k)=>v && state.season[k]>=caps[k])) continue
          const season = spent.map((v,k)=>Math.min(caps[k],state.season[k]+v))
          const sum = state.value+value+other
          const u=Math.min(state.used+used,Number.isFinite(max)?max:min)
          const n=Number.isFinite(startLimit)?Math.min(state.starts+starts,startLimit):0
          const active=played || state.played
          const k=[u,n,active,...season].join(':')
          if ((next.get(k)?.value??-Infinity)<sum) next.set(k,{used:u,starts:n,value:sum,season,played:active})
        }
      }
      visit(0,slots.map(s=>s.count),0,0,0)
      states=[...next.values()]
    }
    // Failing a minimum zeroes that group's scoring. Benching all of it is
    // always at least as valuable and frees the seats for eligible substitutes.
    const carry = new Map<string,typeof states[number]>()
    for (const s of states) {
      if (s.played && s.used < min) continue
      const key=s.season.join(':')
      if ((carry.get(key)?.value??-Infinity)<s.value) carry.set(key,{...s,used:0,starts:0,played:false})
    }
    states=[...carry.values()]
  }
  return Math.round((independent+states.reduce((best,s)=>Math.max(best,s.value),0))*100)/100
}
