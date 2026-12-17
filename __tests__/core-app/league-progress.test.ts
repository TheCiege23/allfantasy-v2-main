import { describe, expect, it, vi } from 'vitest'
import { bracket, formatOf, out, sleeperBracket, survivor, tournament } from '@/lib/core-app/leagueProgress'
import { loadLeagueProgress } from '@/lib/core-app/loadLeagueProgress'

const db = vi.hoisted(() => ({
  $queryRaw: vi.fn(async (): Promise<unknown[]> => []),
  league: { findMany: vi.fn() }, tournamentLeagueParticipant: { findMany: vi.fn(async () => []) },
  bigBrotherCycle: { findMany: vi.fn() }, guillotineElimination: { findMany: vi.fn() },
  guillotineRosterState: { findMany: vi.fn(async () => []) },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/core-app/sleeperRailFeed', () => ({
  currentSleeperWeek: () => ({ season: 2026, week: 15 }),
  sleeperRailFeed: async (path: string) => path.endsWith('winners_bracket') ? [{r:1,t1:1,t2:2}] : [{r:1,t1:3,t2:4}],
}))

describe('league list results', () => {
  it('keeps two managers and two identical roster numbers in different leagues separate', async () => {
    db.league.findMany.mockImplementation(({where}) => {
      const user = where.OR[0].teams.some.claimedByUserId
      expect(where.OR[1].redraftSeasons.some.rosters.some.OR[0].ownerId).toBe(user)
      return ['a','b'].map(id => ({ id, platform: 'sleeper', platformLeagueId: id, sport:'NFL', season:2026,redraftSeasons:[],
        teams:[{externalId: (user === 'one') === (id === 'a') ? '1' : '3'}], settings:{playoff_week_start:15} }))
    })
    const one = await loadLeagueProgress('one', ['a','b'])
    const two = await loadLeagueProgress('two', ['a','b'])
    expect([one.a.label,one.b.label,two.a.label,two.b.label]).toEqual(['1st Round','Bowl 1st Round','Bowl 1st Round','1st Round'])
  })
  it('rechecks imported NFL byes and bracket assignments after reseeding', async () => {
    db.league.findMany.mockResolvedValue(['1','3'].map(id => ({
      id, platform: 'sleeper', platformLeagueId: id, sport: 'NFL', season: 2026,
      teams: [{externalId: id}], redraftSeasons: [],
    })))
    db.$queryRaw.mockResolvedValueOnce(['1','3'].map(id => ({
      leagueId: id, platformLeagueId: id, season: 2026,
      ps: { playoffWeekStart: 15, winnersBracket: [{r:1,t1:3,t2:4},{r:2,t1:1}], losersBracket: [] },
    })))
    const results = await loadLeagueProgress('user', ['1','3'])
    expect(results['1'].label).toBe('1st Round')
    expect(results['3'].label).toBe('Bowl 1st Round')
  })
  it('only treats a directly seeded second-round team as on bye', () => {
    const games = [{r:1,t1:1,t2:2},{r:2,t1:3,t2:4,t2_from:{w:2}}]
    expect(sleeperBracket('dynasty','3',games,false,1)?.label).toBe('Bye Week')
    expect(sleeperBracket('dynasty','4',games,false,1)).toBeNull()
    expect(sleeperBracket('dynasty','9',games,false,1)).toBeNull()
    expect(sleeperBracket('dynasty','1',games,false,0)).toBeNull()
  })
  it('uses confirmed placements, never a score projection', () => {
    const game = {round:2,home:'a',away:'b',winner:'b',title:true}
    expect(bracket('keeper','b',[game],2)?.label).toBe('Champion')
    expect(bracket('keeper','a',[game],2)?.label).toBe('Eliminated')
    expect(bracket('keeper','b',[{...game,placement:3}],2)?.label).toBe('3rd Place')
    expect(bracket('keeper','a',[{...game,away:null}],2)).toBeNull()
  })
  it('does not override a returning survivor with an old elimination week', () => {
    const p = {playerState:'jury',eliminatedWeek:9,hasImmunityThisWeek:false}
    expect(survivor(p)?.label).toBe('Voted Out')
    expect(survivor({...p,playerState:'active'})).toBeNull()
    expect(survivor({...p,playerState:'survivor_winner'})?.state).toBe('won')
  })
  it('resolves tournament and future format outcomes without guessing', () => {
    expect(tournament('eliminated',2,'complete')?.label).toBe('Eliminated')
    expect(tournament('qualified',2,'complete')?.label).toBe('Advanced')
    expect(tournament('competing',1,'pending')).toBeNull()
    expect(out(formatOf({leagueVariant:'New Mode'})).label).toBe('Eliminated')
    expect(out(formatOf({leagueType:'Big Brother'})).label).toBe('Evicted')
  })
  it('uses the correct native season, bowl offset, explicit bye and multi-week rounds', async () => {
    const match = {homeRosterId:'me',awayRosterId:'other',status:'scheduled'}
    const league = {id:'native',platform:'manual',season:2026,teams:[],rosters:[],playoffWeeksPerRound:2,
      redraftSeasons:[{season:2026, currentWeek:16,playoffStartWeek:15,rosters:[{id:'me',isEliminated:true}],
        playoffRounds:[{roundNumber:101,matchups:[match]},{roundNumber:102,matchups:[]}]}]}
    db.league.findMany.mockResolvedValue([league])
    const read = async () => (await loadLeagueProgress('user',['native'])).native
    expect((await read()).label).toBe('Bowl 1st Round')
    match.status='bye'
    expect((await read()).label).toBe('Bye Week')
    league.season++
    expect(await read()).toBeUndefined()
  })
  it('checks config and roster identity before an eviction', async () => {
    db.league.findMany.mockResolvedValue([{id:'bb',platform:'native',teams:[],bigBrotherConfig:{id:'current'},
      redraftSeasons:[],rosters:[{id:'me'}]}])
    const cycle={leagueId:'bb',configId:'current',week:3,evictedRosterId:'other'}
    db.bigBrotherCycle.findMany.mockResolvedValue([cycle,{...cycle,configId:'old',evictedRosterId:'me'}])
    expect(await loadLeagueProgress('user',['bb'])).toEqual({})
    cycle.evictedRosterId='me'
    expect((await loadLeagueProgress('user',['bb'])).bb).toMatchObject({label:'Evicted',detail:'Week 3'})
  })
  it('uses a recorded chop for the right owner and season', async () => {
    db.league.findMany.mockResolvedValue([{id:'g',platform:'af',teams:[],guillotineMode:true,season:2026,redraftSeasons:[],rosters:[{id:'me'}]}])
    db.guillotineElimination.findMany.mockResolvedValue([{leagueId:'g',season:{season:2025},scoringPeriod:3},
      {leagueId:'g',season:{season:2026},scoringPeriod:7}])
    expect((await loadLeagueProgress('user',['g'])).g).toMatchObject({label:'Chopped',detail:'Week 7'})
    expect(db.guillotineElimination.findMany).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({eliminatedOwnerId:'user'})}))
  })
})
