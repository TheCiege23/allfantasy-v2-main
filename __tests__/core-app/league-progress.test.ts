import { describe, expect, it, vi } from 'vitest'
import { commissionerRemoval, bracket, scoreCutoff, formatOf, out, sleeperBracket, survivor, tournament } from '@/lib/core-app/leagueProgress'
import { loadLeagueProgress } from '@/lib/core-app/loadLeagueProgress'

const db = vi.hoisted(() => ({
  survivorExileLeague: { findMany: vi.fn() }, survivorPlayer: { findMany: vi.fn() },
  $queryRaw: vi.fn(async (): Promise<unknown[]> => []),
  weeklyMatchup: { findMany: vi.fn(async () => []) }, userProfile: { findUnique: vi.fn() }, league: { findMany: vi.fn() }, tournamentLeagueParticipant: { findMany: vi.fn(async () => []) },
  bigBrotherCycle: { findMany: vi.fn() }, guillotineElimination: { findMany: vi.fn() },
  guillotineRosterState: { findMany: vi.fn(async () => []) },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/core-app/sleeperRailFeed', () => ({
  currentSleeperWeek: () => ({ season: 2026, week: 15 }),
  sleeperRailFeed: async (path: string) => path === 'league/archived' ? { missing: true }
    : path.endsWith('/users') ? [{ user_id: 'mine' }]
    : path.endsWith('/drafts') ? [{ league_id: 'archived', season: '2026', status: 'pre_draft' }]
    : path.endsWith('/matchups/15') ? [{roster_id: 1, matchup_id: 2}]
    : path.endsWith('/rosters') ? [{roster_id: 1, owner_id: 'mine'}]
    : path.endsWith('winners_bracket') ? [{r:1,t1:1,t2:2}] : [{r:1,t1:3,t2:4}],
}))

describe('league list results', () => {
  it('requires a complete commissioner drop of this roster in the last scoring week', () => {
    const games = [{ roster_id: 3, players: ['a', 'b'] }]
    const action = { type: 'commissioner', status: 'complete', creator: 'admin', leg: 9, roster_ids: [3], drops: { a: 3, b: 3 } }
    const cleared = (changes: object) => commissionerRemoval(games, [{ ...action, ...changes }], '3', 'me', 9)
    expect(cleared({})).toBe(true)
    for (const change of [{ leg: 8 }, { creator: 'me' }, { drops: { a: 3 } }, { drops: { a: 3, b: 4 } },
      { adds: { c: 3 } }, { roster_ids: [4] }, { status: 'pending' }]) expect(cleared(change)).toBe(false)
  })
  it('scopes island occupancy to a parent member and leaves pasted standings unclaimed', async () => {
    db.league.findMany.mockResolvedValue([{ id: 'y', platform: 'yahoo', userId: 'me', teams: [], rosters: [],
      settings: { yahoo_settings: { source: 'yahoo_paste_snapshot' } }, redraftSeasons: [] }])
    db.survivorExileLeague.findMany.mockResolvedValue([{ mainLeagueId: 'parent', exileLeagueId: 'island' }])
    db.survivorPlayer.findMany.mockResolvedValue([{ leagueId: 'parent', userId: 'me', playerState: 'active' }])
    const read = (user: string) => loadLeagueProgress(user, ['island', 'y'])
    expect(await read('me')).toMatchObject({ island: { label: 'Island Empty' }, y: { label: 'Team Unlinked' } })
    expect(await read('other')).toEqual({})
  })
  it('respects pre-draft league status over a stale season', async () => {
    db.league.findMany.mockResolvedValue(['manual', 'fantrax'].map(platform => ({
      platform, id: platform, status: 'pre_draft', teams: [{}], redraftSeasons: [{ status: 'in_season' }],
    })))
    expect(await loadLeagueProgress('me', ['manual', 'fantrax'])).toMatchObject({
      manual: { label: 'Pre-Draft' }, fantrax: { label: 'Pre-Draft' },
    })
  })
  it('requires matching membership and season before using an archived sleeper draft', async () => {
    const read = async (platformUserId: string, season: number) => {
      db.league.findMany.mockResolvedValue([{ id: 'a', platform: 'sleeper', platformLeagueId: 'archived',
        season, sport: 'NFL', status: 'pre_draft', teams: [{ platformUserId }], redraftSeasons: [] }])
      return (await loadLeagueProgress('me', ['a'])).a.label
    }
    expect(await read('mine', 2026)).toBe('Pre-Draft')
    expect(await read('other', 2026)).toBe('Unavailable')
    expect(await read('mine', 2027)).toBe('Unavailable')
  })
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
  it('follows the owned season bridge for Survivor and excludes a different roster', async () => {
    const player = { playerState: 'active', redraftRosterId: 'link' }
    const league = { id: 'a', platform: 'manual', status: 'in_season', leagueType: 'survivor',
      season: 2026, teams: [], survivorPlayers: [player], rosters: [{ id: 'link', redraftRosterId: 'me' }],
      redraftSeasons: [{ season: 2026, status: 'active', currentWeek: 6, rosters: [{ id: 'me' }] }] }
    db.league.findMany.mockResolvedValue([league])
    expect((await loadLeagueProgress('user', ['a'])).a.label).toBe('Still Active')
    player.redraftRosterId = 'other'
    expect(await loadLeagueProgress('user', ['a'])).toEqual({})
  })
  it('checks live NBA fixtures and the linked Sleeper owner when local claims overlap', async () => {
    const league = { id: 'a', platform: 'sleeper', sport: 'NBA', status: 'in_season', season: 2026,
      settings: { playoff_start_week: 19 }, platformLeagueId: 'nba', redraftSeasons: [],
      teams: [{ externalId: '4' }, { externalId: '1' }] }
    db.userProfile.findUnique.mockResolvedValue({ sleeperUserId: 'mine' })
    db.league.findMany.mockResolvedValue([league])
    expect((await loadLeagueProgress('user', ['a'])).a.label).toBe('Week 15')
    league.teams = [{ externalId: '4' }]
    expect(await loadLeagueProgress('user', ['a'])).toEqual({})
  })
  it('shows the final Fantrax record or all managed teams without picking the first', async () => {
    const team = { externalId: '1', teamName: 'East', wins: 9, losses: 2, ties: 1 }
    const league = { id: 'f', status: 'complete', platform: 'fantrax', redraftSeasons: [], teams: [team] }
    db.league.findMany.mockResolvedValue([league])
    expect((await loadLeagueProgress('user', ['f'])).f.label).toBe('Final 9-2-1')
    league.teams.push({ ...team, teamName: 'West', externalId: '2' })
    expect((await loadLeagueProgress('user', ['f'])).f).toMatchObject({
      label: 'Final · 2 Teams', detail: 'East 9-2-1 · West 9-2-1',
    })
  })
  it('🛑 a Fantrax league is on the week its own dates say, not the week it last synced in', async () => {
    const day = 86_400_000
    // Period 9 is being played today. The last sync was in period 8.
    const scoringPeriods = Array.from({ length: 12 }, (_, i) => {
      const start = Date.now() + ((i - 8) * 7 - 3) * day
      return { number: i + 1, startDate: new Date(start).toISOString(), endDate: new Date(start + 7 * day - 1000).toISOString() }
    })
    const fixtures = [8, 9].map(week => ({ leagueId: 'fx', seasonYear: 2026, week, rosterId: '1' }))
    db.weeklyMatchup.findMany.mockImplementation((async ({ where }: { where: { OR: Array<{ week: number }> } }) =>
      fixtures.filter(f => where.OR.some(key => key.week === f.week))) as never)
    const team = { externalId: '1', teamName: 'East', wins: 5, losses: 2, ties: 0 }
    const league = { id: 'f', status: 'in_season', platform: 'fantrax', platformLeagueId: 'fx', sport: 'NBA', season: 2026,
      settings: { current_week: 8, fantrax_settings: { scoringPeriods } } as Record<string, unknown>, redraftSeasons: [], teams: [team] }
    db.league.findMany.mockResolvedValue([league])
    const label = async () => (await loadLeagueProgress('user', ['f'])).f.label
    expect(await label()).toBe('Week 9')
    league.teams = [team, { ...team, teamName: 'West', externalId: '2' }]
    expect(await label()).toBe('W9 · 2 Teams')
    // [control] With no dates stored, the last sync is all there is.
    league.teams = [team]
    league.settings = { current_week: 8 }
    expect(await label()).toBe('Week 8')
    db.weeklyMatchup.findMany.mockImplementation(async () => [])
  })
  it('rejects a missing week, tied bottom score and unfinished scoring period as chop evidence', () => {
    const field = [{ week: 1, rosterId: 'a', pointsFor: 10 }, { week: 1, rosterId: 'b', pointsFor: 10 }]
    expect(scoreCutoff(field, 'a', 1)).toBeNull()
    expect(scoreCutoff(field, 'a', 2)?.lowest).toBe(false)
    field[1].pointsFor = 11
    expect(scoreCutoff(field, 'a', 2)?.lowest).toBe(true)
    expect(scoreCutoff(field, 'a', 3)).toBeNull()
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
