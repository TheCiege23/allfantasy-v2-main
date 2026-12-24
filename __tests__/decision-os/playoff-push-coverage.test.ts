import { beforeEach, expect, it, vi } from 'vitest'
import { tableRace } from '../../lib/decision-os/playoff-push/tableRace'
import { readAvailability, replacementDelta } from '../../lib/decision-os/playoff-push/availability'

const mocks = vi.hoisted(()=>({
  rosters:vi.fn(), teams:vi.fn(), translate:vi.fn(), injuries:vi.fn(),
}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/prisma',()=>({prisma:{
  roster:{findMany:mocks.rosters},leagueTeam:{findMany:mocks.teams},
}}))
vi.mock('@/lib/core-app/myRoster',()=>({myRosterCandidates:(t:{externalId:string})=>[t.externalId]}))
vi.mock('@/lib/player-match/verifiedNameMatch',()=>({normalizeMatchName:(s:string)=>s.toLowerCase()}))
vi.mock('@/lib/core-app/sportRosterTranslate',()=>({translateSportRosters:mocks.translate}))
vi.mock('@/lib/injuries/injuryReadPort',()=>({
  injuryCoverageFor:(s:string)=>({covered:['NBA','NHL','MLB'].includes(s)}),
  resolveInjuryFacts:mocks.injuries,
}))

const rows = [27,24.5,20].map((pointsFor,i)=>({
  currentRank:i+1,pointsFor,wins:7-i,losses:3+i,ties:0,teamName:'Club '+i,claimedByUserId:'u'+i,
}))
it('shows only standings evidence appropriate to the scoring format',()=>{
  expect(tableRace(rows,'u1','roto',2)).toMatchObject({rank:2,points:24.5,toTie:2.5,field:null,record:null})
  expect(tableRace(rows,'u1','categories',2)).toMatchObject({record:'6–4–0',field:2,points:null,toTie:null})
  expect(tableRace(rows,'u2','season-points',2)?.toTie).toBe(4.5)
  expect(tableRace(rows,'u2','points-only',2)?.field).toBe(2)
  expect(tableRace(rows,'u0','roto',null)?.toTie).toBeNull()
})
it('does not assign a rank from partial standings or infer a category point gap',()=>{
  expect(tableRace(rows,'other','roto',null)).toBeNull()
  expect(tableRace([...rows,rows[0]],'u0','roto',null)).toBeNull()
  expect(tableRace([{...rows[0],currentRank:null},...rows.slice(1)],'u1','roto',null)).toBeNull()
  expect(tableRace([{...rows[0],pointsFor:1},...rows.slice(1)],'u1','roto',null)?.points).toBeNull()
})

const now=new Date('2026-12-24T12:00:00Z')
const args={leagueId:'L',sport:'NBA',native:false,platform:'espn',ids:['t'],now}
const roster={id:'r',platformUserId:'t',redraftRosterId:'t',leagueId:'L',playerData:{starters:['a','b','c']},updatedAt:now}
const resolution={
  coverage:{sourceAvailable:true},newestFetchedAt:now,feedStale:false,
  byPlayer:new Map([['a',{status:'out'}],['b',{status:'questionable'}],['c',{status:'out',stale:true}]]),
}
beforeEach(()=>{
  vi.clearAllMocks()
  mocks.teams.mockResolvedValue([{externalId:'t'}])
  mocks.rosters.mockResolvedValue([roster])
  mocks.translate.mockImplementation(async ([{sport}]:Array<{sport:string}>)=>({
    rosters:new Map([['t',{starters:['a','b','c'],unidentified:0}]]),
    catalog:new Map(['a','b','c'].map(k=>[k,{sport,name:k}])),
  }))
  mocks.injuries.mockResolvedValue(resolution)
})
it.each(['NBA','NHL','MLB'])('shows current %s reports separately from stale or uncertain statuses',async sport=>{
  for (const native of [true,false]) {
    const result=await readAvailability({...args,native,sport})
    expect(result.teams).toEqual([{rosterId:'t',matched:2,missing:1,out:['a'],uncertain:['b']}])
    expect(mocks.injuries).toHaveBeenCalledWith(expect.objectContaining({sport}))
  }
})
it.each(['NCAAF','NCAAB','SOCCER'])('does not price %s from an unavailable feed',async sport=>{
  expect((await readAvailability({...args,sport})).state).toBe('unavailable')
  expect(mocks.rosters).not.toHaveBeenCalled()
})
it('rejects a stale roster or feed and hides ambiguous matches',async()=>{
  mocks.rosters.mockResolvedValueOnce([{...roster,updatedAt:new Date(0)}])
  expect((await readAvailability(args)).state).toBe('unmatched')
  mocks.injuries.mockResolvedValueOnce({...resolution,feedStale:true})
  expect((await readAvailability(args)).state).toBe('stale')
  mocks.translate.mockResolvedValueOnce({
    rosters:new Map([['t',{starters:['a','b'],unidentified:0}]]),
    catalog:new Map(['a','b'].map(k=>[k,{sport:'NBA',name:'a'}])),
  })
  expect((await readAvailability(args)).teams[0]).toMatchObject({missing:2,out:[]})
})

it('prices a replacement only once and requires sufficient same-position depth',()=>{
  const price=(k:string)=>({a:30,b:25,c:14,d:12,e:45} as Record<string,number>)[k]
  const pos=(k:string)=>k==='e'?'C':'G'
  expect(replacementDelta(['a','b'],['c','d','e'],pos,price)).toBe(-29)
  expect(replacementDelta(['a','b'],['c','e'],pos,price)).toBeNull()
  expect(replacementDelta(['a'],['unpriced'],pos,price)).toBeNull()
})
it('shows a rank range on ties and withholds incompatible category scenarios',()=>{
  expect(tableRace(rows,'u1','roto',2)?.scenarios?.at(-1)?.rank).toBe(1)
  expect(tableRace(rows,'u2','categories',2)?.scenarios?.at(-1)?.rank).toBe(2)
  expect(tableRace([{...rows[0],wins:0},...rows.slice(1)],'u1','categories',2)?.scenarios).toBeUndefined()
  expect(tableRace([{...rows[0],pointsFor:27.5},...rows.slice(1)],'u1','roto',2)?.scenarios?.at(-1)?.tied).toBe(1)
})

it('ignores assigned preseason ranks when the import has no recorded competition',()=>{
  const preseason=rows.map(r=>({...r,pointsFor:0,wins:0,losses:0,ties:0}))
  for(const mode of ['season-points','roto','categories','points-only'] as const)
    expect(tableRace(preseason,'u1',mode,2)).toBeNull()
})
