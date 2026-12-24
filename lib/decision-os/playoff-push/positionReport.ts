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

// A retrospective scoring comparison, never a claim about lineup eligibility
// or a different round winner. Compare one pair within one scoring period.
export function benchComparison(round:Round,lines:(Line & {isStarter:boolean; name:string|null})[]):Round['bench'] {
  if (!round.result || round.scored==null || !round.weeks?.length) return
  const starters=lines.filter(l=>l.isStarter)
  if (!totals(round.weeks,starters,round.scored)) return
  let best:Round['bench']
  for(const a of starters){
    if(!a.name || !a.position || !round.weeks.includes(a.week)) continue
    for(const b of lines){
      if(b.isStarter || !b.name || !b.isFinalized || b.week!==a.week || b.playerId===a.playerId ||
         !Number.isFinite(b.points) || b.position?.toUpperCase()!==a.position.toUpperCase() ||
         lines.filter(l=>l.week===b.week && l.playerId===b.playerId).length!==1) continue
      const delta=Math.round((b.points-a.points)*100)/100
      if(delta>(best?.delta??0)) best={week:a.week,position:a.position,starter:a.name,reserve:b.name,delta}
    }
  }
  return best
}
