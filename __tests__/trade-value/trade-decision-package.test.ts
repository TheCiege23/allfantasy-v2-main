import {describe,it,expect} from 'vitest'
import {reviewPackageCost} from '@/lib/decision-os/trade/packageCost'
import {decisionSummary,counterDecision} from '@/lib/decision-os/trade/decisionSummary'
import {gradeTrade} from '@/lib/decision-os/trade/tradeGrade'
const p=(playerId:string,projectedPoints:number|null)=>({playerId,position:'RB',projectedPoints})
const args={roster:[p('starter',20),p('bench',8),p('ir',25)],sent:['bench'],incoming:[p('incoming1',22),p('incoming2',10)],slots:['RB'],reserveIds:['ir'],taxiIds:[],capacity:2}
describe('usable roster package economics',()=>{
  it('excludes reserve occupancy and counts incoming players as active rather than free IR slots',()=>{
    const result=reviewPackageCost(args)
    expect(result).toMatchObject({activeBefore:2,activeAfter:3,requiredDrops:1,displacedStarters:['starter']})
    expect(result.candidates).toEqual([{playerId:'starter',name:'starter',singleDropLineupCost:0}])
    expect(result.note).toContain('A zero only means no lineup points this week')
  })
  it('measures a retained starter’s loss and withholds costs with incomplete projection coverage',()=>{
    expect(reviewPackageCost({...args,sent:[],incoming:[p('in',5)]}).candidates.find(c=>c.playerId==='starter')?.singleDropLineupCost).toBe(12)
    expect(reviewPackageCost({...args,roster:[p('starter',20),p('bench',null)]}).candidates[0].singleDropLineupCost).toBeNull()
    expect(reviewPackageCost({...args,slots:['UNKNOWN']}).candidates[0].singleDropLineupCost).toBeNull()
  })
  it('does not infer capacity or count repeated identities twice',()=>{
    expect(reviewPackageCost({...args,capacity:null})).toMatchObject({capacity:null,requiredDrops:null,candidates:[]})
    expect(reviewPackageCost({...args,incoming:[p('incoming1',22),p('incoming1',22)]})).toMatchObject({activeAfter:2,requiredDrops:0})
  })
})
const grade=gradeTrade({giveValue:100,getValue:140,giveMarket:100,getMarket:140,unpriced:0,giveCount:1,getCount:1,basis:'Test market',scoringApplied:false,needApplied:false,needGap:null,moves:[],lines:[{side:'give',assetKind:'player',name:'Sent',marketValue:100,leagueValue:100,valueSource:'fantasycalc',valueAsOf:'2026-10-03'},{side:'get',assetKind:'player',name:'Received',marketValue:140,leagueValue:140,valueSource:'fantasycalc',valueAsOf:'2026-10-03'}]})
describe('actionable trade summaries',()=>{
  it('explains the evaluated one-player change without claiming a globally minimum counter',()=>{
    const next=grade.graded?{...grade,giveValue:130,getValue:140}:grade
    const text=counterDecision({before:grade,after:next,addTo:'give',cost:reviewPackageCost(args)})
    expect(text).toContain('from 40 to 10')
    expect(text).toContain('You have room for this player.')
    // It is one evaluated change, never presented as the smallest fair counter.
    expect(text).not.toMatch(/smallest|minimum|best possible/i)
  })
  it('does not equate a price win with a lineup win',()=>{
    const summary=decisionSummary({grade,evaluatedAt:'2026-10-03',visual:{impact:{unit:'league_points_week',week:5,startingPointsBefore:100,startingPointsAfter:90,startingPointsDelta:-10,blockedReason:null,unpricedExcluded:0,depthChanges:[]},reason:null,moved:[],returned:[],rostersStale:false,rostersSyncedAt:'2026-10-03',evaluatedAt:'2026-10-03',season:'2026'}})
    expect(summary.accept.join(' ')).toContain('gets 140 in value and sends 100')
    expect(summary.hesitate.join(' ')).toContain('10.0 points less')
    expect(summary.change.join(' ')).toContain('If values shift 10% either way')
  })
  it('never quotes a your-team percent beside league totals (2026-12-22)',()=>{
    if(!grade.graded)throw new Error('withheld')
    // Even on league value, +17% for this team.
    const market={letter:'C',partnerLetter:'C',label:'Even',giveValue:3200,getValue:3250,percentDiff:2} as never
    const yours={...grade,giveValue:3200,getValue:3250,percentDiff:17,letterBasis:'your_team' as const,market,rosterFit:{giveValue:3240,getValue:3918.7,percentDiff:17,moves:[]}}
    const text=decisionSummary({grade:yours}).accept.join(' ')
    expect(text).toContain('To your team, what you get is worth 3,919 and what you send is worth 3,240.')
    expect(text).not.toContain('17% more')
    // A plan without the roster detail reads the league's totals with the league's own percent.
    expect(decisionSummary({grade:{...yours,rosterFit:null}}).accept.join(' ')).toContain('gets 3,250 in value and sends 3,200 (2% more)')
    const worse=decisionSummary({grade:{...yours,percentDiff:-17,rosterFit:{giveValue:3918.7,getValue:3240,percentDiff:-17,moves:[]}}})
    expect(worse.hesitate.join(' ')).toContain('To your team, what you send is worth 679 more than what you get.')
    expect(worse.change.join(' ')).toContain('ask for about 679 more in value')
  })
  it('withholds a verdict and keeps generic analysis independent of league projections',()=>{
    expect(decisionSummary({grade:{graded:false,reason:'Missing asset',basis:null}})).toMatchObject({headline:'Not enough values to grade',hesitate:['Missing asset']})
    expect(decisionSummary({grade,generic:true}).hesitate.join(' ')).toContain('doesn’t check league rosters')
  })
})
