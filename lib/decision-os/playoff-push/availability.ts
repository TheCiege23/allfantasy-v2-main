import 'server-only'
import { prisma } from '@/lib/prisma'
import { injuryCoverageFor, resolveInjuryFacts } from '@/lib/injuries/injuryReadPort'
import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'
import { resolveRostersForTeams } from '@/lib/leagues/rosterTeamIdentity'
import { myRosterCandidates } from '@/lib/core-app/myRoster'
import { translateSportRosters } from '@/lib/core-app/sportRosterTranslate'
import { isAtRisk, isRuledOut } from '@/lib/core-app/injuryStatus'

export type Availability = {
  state: 'unavailable' | 'stale' | 'reported' | 'unmatched'
  estimates?: Array<{ rosterId:string; points:number; fromWeek:number; toWeek:number }>
  teams: Array<{ rosterId: string; matched: number; missing: number; out: string[]; uncertain: string[] }>
}

export async function readAvailability(args: {
  leagueId: string; platform: string; native: boolean; sport: string; ids: string[]; now: Date; season?:number; period?:number; external?:string
}): Promise<Availability> {
  const { leagueId, platform, native, ids, now } = args
  const sport = args.sport.toUpperCase()
  const blank = (state: Availability['state']): Availability => ({ state, teams: [] })
  if (!['NBA','NHL','MLB','SOCCER','NCAAF','NCAAB'].includes(sport) ||
      !injuryCoverageFor(sport).covered) return blank('unavailable')

  const [teams, rosters] = await Promise.all([
    native ? [] : prisma.leagueTeam.findMany({
      where: { leagueId, externalId: { in: ids } },
      select: { externalId: true, platformUserId: true, claimedByUserId: true, teamName: true, ownerName: true },
    }),
    prisma.roster.findMany({
      where: { leagueId, ...(native ? { redraftRosterId: { in: ids } } : {}) },
      select: { id: true, leagueId: true, redraftRosterId: true, platformUserId: true, playerData: true, updatedAt: true },
    }),
  ])
  const byTeam = native
    ? new Map(rosters.flatMap(r => r.redraftRosterId && rosters.filter(x=>x.redraftRosterId===r.redraftRosterId).length === 1
      ? [[r.redraftRosterId,r] as const] : []))
    : resolveRostersForTeams(teams,rosters,t=>myRosterCandidates(t,t.claimedByUserId ?? ''))
  // The translator batches across its input keys. Use the season roster id as
  // the local key here so different teams in one league are kept distinct.
  const inputs = new Map<string,unknown>()
  for (const [id,r] of byTeam) {
    if (!native && (!r.updatedAt || now.getTime()-r.updatedAt.getTime()>48*3600_000)) continue
    const data = r.playerData as { starters?: unknown } | null
    if (Array.isArray(data?.starters) && data.starters.length) inputs.set(id,data)
  }
  if (!inputs.size) return blank('unmatched')
  const raw = new Map<string,string[]>()
  const { catalog, rosters: resolved } = await translateSportRosters(
    [...inputs.keys()].map(id=>({ id,sport,platform:native?'allfantasy':platform })),inputs,(team,id,key)=>{
      const k=JSON.stringify([team,key])
      raw.set(k,[...(raw.get(k)??[]),id])
    })
  const players = [...new Set([...resolved.values()].flatMap(r=>[...r.starters,...(r.players??[])]))].flatMap(key=>{
    const p = catalog.get(key)
    return p && p.sport === sport ? [p] : []
  })
  if (!players.length) return blank('unmatched')
  const counts = new Map<string,number>()
  for (const p of players) {
    const key=normalizeMatchName(p.name)
    counts.set(key,(counts.get(key)??0)+1)
  }
  const facts = await resolveInjuryFacts({sport,players,now})
  if (!facts.coverage.sourceAvailable) return blank('unavailable')
  if (facts.feedStale || !facts.newestFetchedAt) return blank('stale')
  const result: Availability = { state:'reported', teams:[] }
  for (const [rosterId,r] of resolved) {
    const row: Availability['teams'][number] = { rosterId, matched:0, missing:r.unidentified, out:[], uncertain:[] }
    for (const id of r.starters) {
      const p = catalog.get(id)
      if (!p || p.sport!==sport) { row.missing++; continue }
      const key=normalizeMatchName(p.name)
      if (counts.get(key)!==1) { row.missing++; continue }
      const fact = facts.byPlayer.get(key)
      if (fact?.stale) { row.missing++; continue }
      row.matched++
      if (!fact?.status) continue
      if (isRuledOut(fact.status)) row.out.push(p.name)
      else if (isAtRisk(fact.status)) row.uncertain.push(p.name)
    }
    result.teams.push(row)
  }
  const { season,period,external } = args
  if (!period || period < 4 || !season || !result.teams.some(r=>r.out.length)) return result
  const source=native?'allfantasy':platform.toLowerCase()
  if (!native && (!external || !['sleeper','fantrax'].includes(source))) return result
  const scores=await prisma.leaguePlayerWeeklyScore.findMany({
    where:{ leagueId:native?leagueId:external!, seasonYear:season, source, isFinalized:true,
      week:{gte:period-5,lt:period} },
    select:{playerId:true,points:true,week:true},
  }).catch(()=>[])
  const means=new Map<string,number>()
  for(const id of new Set(scores.map(s=>s.playerId))){
    const history=scores.filter(s=>s.playerId===id)
    if(history.length>=3 && new Set(history.map(s=>s.week)).size===history.length)
      means.set(id,history.reduce((sum,s)=>sum+s.points,0)/history.length)
  }
  result.estimates=[]
  for(const row of result.teams){
    const r=resolved.get(row.rosterId)
    if(!r || !row.out.length || row.missing || !r.players?.length) continue
    const priced=(key:string)=>{
      const ids=raw.get(JSON.stringify([row.rosterId,key]))
      return ids?.length===1 ? means.get(ids[0]) : undefined
    }
    const bench=r.players.filter(k=>{
      const player=catalog.get(k)
      if(!player || !player.position || [...r.starters,...r.reserve,...r.taxi].includes(k)) return false
      const name=normalizeMatchName(player.name)
      const report=facts.byPlayer.get(name)
      return counts.get(name)===1 && !report?.stale && (!report?.status || (!isRuledOut(report.status) && !isAtRisk(report.status)))
    })
    const change=replacementDelta(r.starters.filter(k=>row.out.includes(catalog.get(k)!.name)),bench,
      k=>catalog.get(k)?.position,priced)
    if(change!=null && change<0) result.estimates.push({rosterId:row.rosterId,points:change,fromWeek:period,toWeek:period})
  }
  return result
}

// Price each replacement once, using only exact position matches. Withhold
// a team estimate when a candidate is unpriced or a vacancy is unresolved.
export function replacementDelta(out:string[],bench:string[],position:(key:string)=>string|null|undefined,
  price:(key:string)=>number|undefined){
  const unused=new Set(bench)
  let delta=0
  for(const key of out){
    const pos=position(key), before=price(key)
    if(!pos || before==null || !Number.isFinite(before)) return null
    const pool=[...unused].filter(k=>position(k)===pos)
    if(!pool.length || pool.some(k=>!Number.isFinite(price(k)))) return null
    const best=pool.sort((a,b)=>price(b)!-price(a)!)[0]
    unused.delete(best)
    delta+=Math.min(0,price(best)!-before)
  }
  return delta
}
