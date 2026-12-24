import { expect, it, vi } from 'vitest'
import { benchComparison } from '../../lib/decision-os/playoff-push/positionReport'
import { readPushEvidence } from '../../lib/decision-os/playoff-push/evidence'

const db = vi.hoisted(()=>({
  $queryRaw: vi.fn(),
  transactionFact: {findMany:vi.fn()},
  redraftSeason: {findFirst:vi.fn()},
  redraftRosterMoveHistory: {findMany:vi.fn()},
}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/prisma',()=>({prisma:db}))

it('keeps only owner activity and finalized native scores, never a private actor id',async()=>{
  db.redraftRosterMoveHistory.findMany.mockResolvedValueOnce([
    {rosterId:'a',actorUserId:'owner',roster:{ownerId:'owner'}},
    {rosterId:'b',actorUserId:'commissioner',roster:{ownerId:'someone'}},
  ])
  db.redraftSeason.findFirst.mockResolvedValueOnce({
    playoffSeeds:[{seed:3}],
    playoffMatchups:[{homeRosterId:'a',awayRosterId:'b',round:{roundNumber:2},status:'live',
      winnerRosterId:'b',homeScore:30,awayScore:50}],
  })
  const r=await readPushEvidence('L',2026,'native',true,'a',11,['a','b'])
  expect(r).toEqual({seed:3,recent:['a'],rounds:[{round:2,opponent:'b',result:null,scored:null,allowed:null}]})
  expect(db.redraftRosterMoveHistory.findMany).toHaveBeenCalledWith(expect.objectContaining({
    where:expect.objectContaining({leagueId:'L',season:2026,week:{gte:9,lte:11}}),
  }))
})

it('uses only the title path and refuses to fabricate missing Sleeper scores or seed',async()=>{
  db.$queryRaw.mockResolvedValueOnce([{bracket:{winnersBracket:[
    {round:1,team1:2,team2:1,winner:2},{round:2,team1:1,team2:4,winner:1,placement:3},
  ]}}])
  const r=await readPushEvidence('L',2026,'sleeper',false,'1',undefined,['1','2','4'])
  expect(r).toEqual({seed:null,recent:[],rounds:[{round:1,opponent:'2',result:'L',scored:null,allowed:null}]})
})

it('keeps an unavailable activity read unknown and does not reuse another provider bracket',async()=>{
  db.$queryRaw.mockClear()
  db.transactionFact.findMany.mockRejectedValueOnce(new Error('offline'))
  expect(await readPushEvidence('L',2026,'yahoo',false,'1',8,['1'])).toEqual({seed:null,recent:[],rounds:[]})
  expect(db.$queryRaw).not.toHaveBeenCalled()
})

it('uses only finalized same-position bench comparisons with a reconciled starter score',()=>{
  const round={round:1,result:'L' as const,opponent:'x',scored:12,allowed:18,weeks:[2]}
  const a={week:2,playerId:'a',position:'G',name:'A',points:12,isFinalized:true,isStarter:true}
  const b={...a,playerId:'b',name:'B',isStarter:false,points:23}
  expect(benchComparison(round,[a,b])).toMatchObject({delta:11,starter:'A',reserve:'B'})
  for(const change of [{position:'C'},{week:3},{isFinalized:false},{points:10},{playerId:'a'}])
    expect(benchComparison(round,[a,{...b,...change}])).toBeUndefined()
  expect(benchComparison({...round,scored:13},[a,b])).toBeUndefined()
})
