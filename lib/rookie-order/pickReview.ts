export type ReviewTeam = { id: string; name: string; pending: boolean }
export type ReviewTrade = { round: number; original: string; owner: string }
export type PickReview = {
  teams: ReviewTeam[]
  rounds: number
  format: 'linear' | 'snake' | 'auction'
  trades: ReviewTrade[] | null
  viewer?: string
  finalists: string[]
  baseline?: string[]
  warning?: string
}

export function reviewRounds(review: PickReview, champion = '') {
  const {teams,format,rounds,finalists,trades} = review
  const byId = new Map(teams.map(t=>[t.id,t]))
  const scenario = finalists.length === 2 && finalists.includes(champion)
  const order = scenario
    ? [...teams.filter(t=>!finalists.includes(t.id)), ...teams.filter(t=>finalists.includes(t.id) && t.id!==champion), byId.get(champion)!]
    : teams
  const ownership = new Map<string,string>()
  let known = trades !== null
  for (const trade of trades ?? []) {
    const key = trade.round+':'+trade.original
    if (!byId.has(trade.owner) || !byId.has(trade.original) || ownership.has(key) ||
        !Number.isInteger(trade.round) || trade.round < 1 || trade.round > rounds) known = false
    ownership.set(key, trade.owner)
  }
  const picks = Array.from({length: rounds}, (_,i) => {
    const round = i+1
    const reverse = format==='snake' && round%2===0
    return (reverse ? [...order].reverse() : order).map((team,index)=>{
      const owner = known ? byId.get(ownership.get(round+':'+team.id) ?? team.id) : undefined
      const old = review.baseline?.indexOf(team.id) ?? -1
      const previous = old < 0 ? null : reverse ? order.length-old : old+1
      const label = round+'.'+String(index+1).padStart(2,'0')
      return {round, label, team, owner, previous, position:index+1, pending:team.pending, traded:owner && owner.id!==team.id}
    })
  })
  return {picks, known, scenario}
}
