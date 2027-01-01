import { describe, expect, it } from 'vitest'
import { weeklyPitcherMax } from '@/lib/rookie-order/weeklyPitcherMax'
import { thresholdGames } from '@/lib/rookie-order/optimalGames'

const seats = [{slot:'P',count:2,eligible:['P']}]
const score = (s:Record<string,number>) => (s.outs??0)+(s.hits??0)
function pitcher(playerId:string,day:string,outs:number,extra=0) {
  return {playerId,positions:['P'],stats:{gs:1,outs:outs+extra},days:[{day,stats:{gs:1,outs}}]}
}
describe('weekly pitcher starts',()=>{
  it('counts simultaneous starts, preserving relief and hitting after the cap',()=>{
    const a=pitcher('a','01',14)
    const b=pitcher('b','01',13)
    const c=pitcher('c','03',21,1)
    expect(weeklyPitcherMax([a,b,c],seats,1,score)).toBe(27)
    expect(weeklyPitcherMax([a,b,c],seats,2,score)).toBe(36)
    const hitter={...c,stats:{...c.stats,hits:11}}
    expect(weeklyPitcherMax([a,hitter],seats,1,score)).toBe(33)
    expect(weeklyPitcherMax([a,{...hitter,stats:{gs:1,outs:4,hits:11},days:[{day:'03',stats:{gs:1,outs:3}}]}],seats,1,score)).toBe(26)
  })
  it('keeps the same lineup all week and respects a second start by the same pitcher',()=>{
    const a=pitcher('a','01',4,12)
    a.days.push({day:'06',stats:{gs:1,outs:12}})
    expect(weeklyPitcherMax([a],[{...seats[0],count:1}],1,score)).toBe(4)
    expect(weeklyPitcherMax([a],seats,2,score)).toBe(16)
  })
})
describe('season and weekly limits together',()=>{
  const rows=[3,5,9,13].map((points,i)=>({week:i<2?1:2,playerId:'g',positions:['G'],count:1,day:String(i),points}))
  const slots=[{slot:'G',count:1,eligible:['G']},{slot:'C',count:1,eligible:['C']}]
  it('reserves limited season games for the higher scoring qualifying week',()=>{
    const all=[...rows,...rows.map(r=>({...r,playerId:'c',positions:['C'],count:undefined}))]
    expect(thresholdGames(all,slots,{goalieMinStarts:2,gamesPlayedCaps:{G:3,C:1}})).toBe(35)
    expect(thresholdGames(all,slots,{goalieMinStarts:3,gamesPlayedCaps:{G:4,C:1}})).toBe(13)
  })
  it('retains the full day reaching the cap and resets pitcher starts each week',()=>{
    const games=rows.map((r,i)=>({...r,positions:['P'],starts:1,points:i<2?10:15,day:i<2?String(i):'3',playerId:String(i)}))
    expect(thresholdGames(games,seats,{pitcherStartsMax:1,gamesPlayedCaps:{P:1}})).toBe(40)
  })
})
