import { describe, expect, it } from 'vitest'
import { difficulty, race, winBounds } from '../../lib/decision-os/playoff-push/race'
import type { PlayoffBoard } from '../../lib/core-app/playoffBoardModel'
import { positionReport } from '../../lib/decision-os/playoff-push/positionReport'
import { importedPath, titlePath, recap, scoringDetails } from '../../lib/decision-os/playoff-push/postseason'
import { weeklyScopeKey, weeklyFormat, canCertifyWeeklyPlayoffStatus } from '../../lib/core-app/weeklyCapabilities'
import type { SimInput } from '../../lib/core-app/outlookSim'

function fixture(mu = 100): SimInput {
  return {
    teams: ['me','rival','leader','other'].map((rosterId,i) => ({
      rosterId, wins:[5,6,8,2][i], losses:[5,4,2,8][i], pointsFor:10*mu, profile:{mu,sigma:mu/5,n:10},
    })),
    remaining:[{week:11,a:'me',b:'leader'},{week:11,a:'other',b:'rival'}],
    playoffTeams:2, byeTeams:0,
  }
}

describe('Playoff Push', () => {
  for (const [sport,mu] of Object.entries({NFL:110,NBA:800,MLB:320,NHL:90,NCAAF:125,NCAAB:410,SOCCER:65})) {
    it(sport + ' H2H schedule across native and provider namespaces', () => {
      const scopes = ['native','sleeper','yahoo','fantrax','espn','mfl','fleaflicker'].map(platform =>
        weeklyScopeKey({platform,id:sport,platformLeagueId:'123'}))
      expect(new Set(scopes).size).toBe(7)
      const sim = fixture(mu)
      const r = race(sim,'me',22)!
      expect(r.weeks[0].others[0].root).toBe('other')
      expect(r.seeds.reduce((s,n)=>s+n,0)).toBeCloseTo(100)
      expect(race(sim,'me',22,[{...sim.remaining[1],winner:'rival'}])!.playoff).toBe(0)
      expect(race(sim,'me',22)).toEqual(r)
    })
  }
  it('requires help, distinguishes favorable ties from guaranteed advancement', () => {
    const s = fixture()
    expect(winBounds(s,'me',true)).toMatchObject({minimum:1,sufficient:null,required:[{winner:'me'},{winner:'other'}]})
    expect(winBounds(s,'leader',true)?.sufficient).toBe(0)
    expect(winBounds(s,'other',true)?.minimum).toBeNull()
    expect(winBounds(s,'me',false)).toBeNull()
    expect(winBounds({...s,medianGame:true},'me',true)).toBeNull()
    expect(canCertifyWeeklyPlayoffStatus({division_count:2},'league')).toBe(false)
    expect(canCertifyWeeklyPlayoffStatus({},'default')).toBe(false)
    expect(weeklyFormat({settings:{scoringType:'roto'}})).not.toBe('head-to-head')
  })
  it('proves long-schedule minimums against independent enumeration with ties and shared opponents', () => {
    const s = fixture()
    s.teams[1].ties = 1
    const ids = s.teams.map(t => t.rosterId)
    const pairs = [[0,1],[2,3],[0,2],[1,3],[0,3],[1,2]]
    const games = Array.from({length: 18}, (_,i) => pairs[i % pairs.length])
    s.remaining = games.map(([a,b],i) => ({week:11+Math.floor(i/2),a:ids[a],b:ids[b]}))
    const initial = s.teams.map(t => t.wins + (t.ties ?? 0)/2)
    const best = ids.map(() => Infinity)
    for (let mask=0; mask < 2 ** games.length; mask++) {
      const totals = initial.slice()
      games.forEach((pair,i) => totals[pair[(mask >> i) & 1]]++)
      totals.forEach((score,i) => {
        if (totals.filter(x => x > score).length < s.playoffTeams)
          best[i] = Math.min(best[i], score - initial[i])
      })
    }
    for (const [i,id] of ids.entries()) expect(winBounds(s,id,true)?.minimum).toBe(best[i])
  })
  it('falls back safely for long schedules and missing data', () => {
    const s = fixture()
    s.remaining = Array.from({length:18},(_,i)=>({...s.remaining[i%2],week:11+Math.floor(i/2)}))
    expect(winBounds(s,'me',true)?.exhaustive).toBe(false)
    expect(race(s,'unknown',42)).toBeNull()
    expect(race({...s,remaining:[]},'me',42)).toBeNull()
    const t = s.teams[0]
    expect(difficulty(t,100,20,10)!).toBeLessThan(difficulty(t,100,20,null)!)
    expect(difficulty({...t,profile:null},100,20,10)).toBeNull()
  })
  it('orders rounds, ignores later placement games and never infers a winner from points', () => {
    const game = {round:1,a:'me',b:'them',scoreA:15,scoreB:14,winner:'me'}
    const path = titlePath([{...game,round:2,winner:'them',scoreA:12},game,{...game,round:3}],'me')
    expect(path.map(g=>g.result)).toEqual(['W','L'])
    expect(recap(path[1],14)).toEqual({margin:-2,vsNormal:-2})
    expect(recap(titlePath([{...game,winner:null}],'me')[0],14)).toBeNull()
    expect(titlePath([{...game,b:null}],'me')).toEqual([])
  })
})

it('checks season, claimed team, actual bracket state and placement before attaching an imported path',()=>{
  const slot = (id:string,score:number)=>({team:{id,isYou:id==='1'},score})
  const game = {a:slot('1',95),b:slot('2',90),winnerId:'1',isYours:true,state:'final'}
  const board = {season:2026,state:'live',published:false,you:{in:'championship',seed:4,winsToTitle:1},
    championship:{rounds:[{round:1,byes:[],games:[game,{...game,place:3}]}]}} as unknown as PlayoffBoard
  expect(importedPath(board,2026,'1')).toEqual({
    bracket:{source:'pairings',estimatedSeed:4,winsToTitle:1,nextOpponents:[]},
    rounds:[{round:1,opponent:'2',result:'W',scored:95,allowed:90}],
  })
  expect(importedPath(board,2025,'1')).toBeNull()
  expect(importedPath(board,2026,'2')).toBeNull()
  expect(importedPath({...board,state:'projected'},2026,'1')).toBeNull()
})

it('compares scores per period and respects the official series winner despite aggregate points',()=>{
  const [round]=titlePath([{round:1,a:'a',b:'b',winner:'b',scoreA:310,scoreB:305,
    ...scoringDetails({scoredWeeks:[9,10,11],series:{homeWins:1,awayWins:2}})}],'b')
  expect(round.series).toEqual({wins:2,losses:1})
  expect(round.result).toBe('W')
  expect(recap(round,100)?.vsNormal).toBeCloseTo(1.6667)
})
it('requires complete finalized position totals for both sides',()=>{
  const r={round:1,result:'L' as const,opponent:'b',weeks:[7],scored:65,allowed:69}
  const line=(position:string,points:number)=>({week:7,playerId:position,position,points,isFinalized:true})
  const mine=[line('QB',35),line('WR',30)]
  const theirs=[line('QB',20),line('WR',49)]
  expect(positionReport(r,mine,theirs)).toEqual([{position:'QB',delta:15},{position:'WR',delta:-19}])
  expect(positionReport({...r,allowed:70},mine,theirs)).toEqual([])
  expect(positionReport({...r,weeks:[7,8]},mine,theirs)).toEqual([])
  expect(positionReport(r,mine,[theirs[0],{...theirs[1],isFinalized:false}])).toEqual([])
})
