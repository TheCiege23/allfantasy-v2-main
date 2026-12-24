import type { Round } from './postseason'

type Line = { week:number; playerId:string; points:number; isFinalized:boolean; position:string | null }

// A point chart is defensible only when every scored period is present and
// every starter can be identified. A bonus or commissioner correction may
// explain a mismatch. Never attribute it to a position.
function totals(weeks:number[],lines:Line[],expected:number) {
  const byPosition = new Map<string,number>()
  let total = 0
  for (const week of weeks) {
    const players = new Set<string>()
    for (const line of lines.filter(l=>l.week===week)) {
      const pos = line.position?.trim().toUpperCase()
      if (!pos || !line.isFinalized || !Number.isFinite(line.points) || players.has(line.playerId)) return null
      players.add(line.playerId)
      byPosition.set(pos,(byPosition.get(pos)??0)+line.points)
      total+=line.points
    }
    if (!players.size) return null
  }
  return Math.abs(total-expected)<0.005 ? byPosition : null
}

export function positionReport(round:Round,mine:Line[],theirs:Line[]) {
  if (!round.result || !round.weeks?.length || round.scored==null || round.allowed==null) return []
  const a=totals(round.weeks,mine,round.scored)
  const b=totals(round.weeks,theirs,round.allowed)
  if (!a || !b) return []
  return [...new Set([...a.keys(),...b.keys()])].map(position=>({
    position,delta:Math.round(((a.get(position)??0)-(b.get(position)??0))*100)/100,
  })).sort((x,y)=>y.delta-x.delta || x.position.localeCompare(y.position))
}
