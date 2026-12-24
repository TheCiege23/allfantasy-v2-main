import { describe, expect, it } from 'vitest'
import { difficulty, race, winBounds } from '../../lib/decision-os/playoff-push/race'
import { titlePath, recap } from '../../lib/decision-os/playoff-push/postseason'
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
