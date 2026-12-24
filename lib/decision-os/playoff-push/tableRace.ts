export type TableMode = 'roto' | 'categories' | 'season-points' | 'points-only'
type Row = {
  currentRank: number | null; teamName: string | null; pointsFor: number
  claimedByUserId: string | null; wins: number; losses: number; ties: number
}

export type TableRace = {
  mode: TableMode
  rank: number
  size: number
  field: number | null
  nextRank: number | null
  toTie: number | null
  points: number | null
  scenarios?: { delta:number; rank:number; tied:number }[]
  record: string | null
}

// An ordinal table never justifies a clinch. Refuse missing or ambiguous
// viewer identities, unranked teams, or fields with no recorded competition.
export function tableRace(rows: Row[], userId: string, mode: TableMode, spots: number | null): TableRace | null {
  const mine = rows.filter(r=>r.claimedByUserId===userId)
  if (!userId || mine.length!==1 || rows.length<2) return null
  if (rows.some(t=>!t.currentRank || t.currentRank<1 || !Number.isInteger(t.currentRank) || t.currentRank>rows.length)) return null
  if (!rows.some(t=>t.currentRank===1) || !rows.some(t=>t.currentRank!>1)) return null
  // Some imports assign ordinal ranks before any games have been scored.
  if (!rows.some(r=>r.wins>0 || r.losses>0 || r.ties>0 ||
      (mode!=='categories' && Number.isFinite(r.pointsFor) && r.pointsFor!==0))) return null
  const me = mine[0]
  const rank = me.currentRank!
  const field = (mode==='categories'||mode==='points-only') && spots && spots>0 && spots<rows.length ? spots : null
  const nextRank = rank===1 ? null : Math.max(...rows.filter(r=>r.currentRank!<rank).map(r=>r.currentRank!))
  const scores = mode!=='categories' && rows.every(r=>Number.isFinite(r.pointsFor)) &&
    rows.some(r=>r.pointsFor!==0) && rows.every(a=>!rows.some(b=>b.currentRank!>a.currentRank! && b.pointsFor>a.pointsFor))
  const target = rows.filter(r=>r.currentRank===nextRank)
  const delta = scores && target.length ? Math.min(...target.map(r=>r.pointsFor))-me.pointsFor : 0
  // Hold rival records fixed. Show a category sensitivity only if the
  // published order agrees with record percentage throughout the league.
  const pct=(r:Row,delta=0)=>(r.wins+r.ties/2+Math.max(0,delta))/(r.wins+r.ties+r.losses+Math.abs(delta))
  const byRecord=mode==='categories' && rows.every(a=>Number.isFinite(pct(a)) &&
    !rows.some(b=>b.currentRank!>a.currentRank! && pct(b)>pct(a)))
  const scenarios=scores || byRecord ? [-3,-1,1,3].map(delta=>{
    const value=byRecord?pct(me,delta):me.pointsFor+delta
    const others=rows.filter(r=>r!==me).map(r=>byRecord?pct(r):r.pointsFor)
    return {delta,rank:1+others.filter(x=>x>value).length,tied:others.filter(x=>x===value).length}
  }) : undefined
  return {
    scenarios, mode, rank, size:rows.length, field, nextRank,
    toTie: delta>0 ? Math.round(delta*100)/100 : null,
    points: scores ? me.pointsFor : null,
    record: mode==='categories' && me.wins+me.losses+me.ties>0 ? [me.wins,me.losses,me.ties].join('–') : null,
  }
}
