// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { StorylineStudio } from '@/components/core-app/commissioner/StorylineStudio'
import { GET, PUT } from '@/app/api/leagues/[leagueId]/storylines/handler'
import { runStorylineAutoPost } from '@/lib/storyline-studio/storylineService'
import { loadLeagueEvidence } from '@/lib/storyline-studio/leagueEvidence'
import { buildWeeklyHooks } from '@/lib/storyline-studio/hookEngine'
import { parseSettingsPatch } from '@/lib/storyline-studio/storylineSettings'
import type { StoryData } from '@/lib/storyline-studio/types'

const { db, loaded, notify, rewrite } = vi.hoisted(() => ({
  db: {} as Record<string,unknown>, loaded: vi.fn(), notify: vi.fn(), rewrite: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma:db }))
vi.mock('@/lib/prisma-json', () => ({ toPrismaNullableJsonInput:(v:unknown)=>v }))
vi.mock('@/lib/league/permissions', () => ({ getLeagueRole:async ()=>'commissioner' }))
vi.mock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct:async ()=>true }))
vi.mock('@/lib/commissioner/broadcastAccess', () => ({ broadcastRefusal:async ()=>null }))
vi.mock('@/lib/storyline-studio/loadStoryData', () => ({ loadStoryData:loaded }))
vi.mock('@/lib/subscription/FeatureGateService', () => ({
  FeatureGateService:class { async evaluateUserFeatureAccess(){return {allowed:true}} },
}))
vi.mock('@/lib/league-chat/predictionPolls', () => ({ defaultAfterPost:()=>notify }))
vi.mock('@/lib/league-story-ai/leagueStoryAiGate', () => ({checkLeagueStoryAiGate:async()=>({ok:true})}))
vi.mock('@/lib/league-story-creator/OneBrainNarrativeComposer', () => ({rewriteHookInTone:rewrite}))
vi.mock('next-auth', () => ({getServerSession:async()=>({user:{id:'comm'}})}))
vi.mock('@/lib/auth', () => ({authOptions:{}}))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({useOptionalLanguage:()=>({language:'en'})}))
vi.mock('@/lib/tokens/clientTokenConfirm', () => ({postWithTokenConfirm:vi.fn()}))

const now = new Date('2026-10-28T18:00:00Z')
const a='owner:a', b='owner:b'
const ctx={params:Promise.resolve({leagueId:'l'})}
function fixture() {
  const data: StoryData = {
    leagueId:'l', sport:'NFL', season:2026, week:7,
    window:{phase:'weekly',format:'head-to-head',now:+now,since:+now-604800000,bestBall:false},
    teams:new Map([[a,{key:a,name:'Lions'}],[b,{key:b,name:'Bears'}]]),
    matchups:[{a,b,matchupId:'pair'}], fixtures:[{a,b,season:2025,week:3,scoreA:60,scoreB:90,final:true}],
    standings:[], playoffs:[], playerNames:new Map([['p','Parker']]), draftPicks:[], playerWeeks:[],
    events:[{kind:'trade',id:'deal',at:Date.parse('2023-10-01'),source:'trade',team:a,from:b,playerId:'p',assetCount:2,season:2023}],
    projections:new Map([['pair',[101,94]]]),sources:{fixtures:'results',draftPicks:'draft',standings:'table',playoffs:'bracket',playerWeeks:'box'},
  }
  const league = {id:'l',platform:'allfantasy',userId:'comm',settings:{storyline_studio:{autoPost:true,enabledByUserId:'comm',mode:'review',mentionManagers:true}}}
  const messages: Array<{message:string;mentionedUserIds:string[];id:string}> = []
  Object.assign(db,{
    $transaction:(fn:(db:unknown)=>unknown)=>fn(db), $queryRaw:async()=>[],
    league:{findMany:async()=>[league],findUnique:async()=>league,update:async({data}:{data:object})=>Object.assign(league,data)},
    leagueTeam:{findMany:async()=>['a','b','c'].map(id=>({claimedByUserId:id,externalId:id}))},
    appUser:{findMany:async({where}:{where:{id:{in:string[]}}})=>where.id.in.map(id=>({id,username:'manager'+id}))},
    leagueChatMessage:{findUnique:async({where}:{where:{id:string}})=>messages.find(m=>m.id===where.id),
      create:async({data}:{data:typeof messages[number]})=>{messages.push(data);return {...data,createdAt:now}}},
  })
  loaded.mockResolvedValue({league,data})
  const request=(body:unknown)=>PUT(new Request('https://test/api',{method:'PUT',body:JSON.stringify(body)}),ctx)
  vi.stubGlobal('fetch',async (url:string,init:RequestInit)=>init?.method==='PUT' ? request(JSON.parse(String(init.body))) : GET(new Request('https://test'+url),ctx))
  return {data,league,messages,request}
}
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.clearAllMocks()})
describe('commissioner desk through league chat',()=>{
  it('reviews a three-year trade matchup in the Hub, pauses the week, resumes, tags actual managers and deduplicates',async()=>{
    const {messages,request}=fixture()
    render(<StorylineStudio leagueId="l"/>)
    const approve=(await screen.findAllByText('Approve'))[0]
    expect((await runStorylineAutoPost({now})).posted).toBe(0)
    fireEvent.click(approve)
    await waitFor(()=>expect(screen.getByText('✓ Approved')).toBeDefined())
    expect((await request({pause:{week:'2026-w07',paused:true}})).ok).toBe(true)
    expect((await runStorylineAutoPost({now})).posted).toBe(0)
    await request({pause:{week:'2026-w07',paused:false}})
    expect((await runStorylineAutoPost({now})).posted).toBe(1)
    expect(messages[0].mentionedUserIds).toEqual(['a','b'])
    expect(messages[0].message).toContain('2023')
    expect(messages[0].message).toContain('101.0–94.0')
    expect(notify).toHaveBeenCalledOnce()
    expect((await runStorylineAutoPost({now})).posted).toBe(0)
  })
  it('requires renewed review after a correction and stops season approvals at rollover', async()=>{
    const {data,request}=fixture()
    const view=await (await GET(new Request('https://test/api'),ctx)).json()
    const review={ids:[view.preview?.reviewId ?? view.hooks.byMatchup[0].hooks[0].reviewId],action:'approve'}
    expect((await request({review})).ok).toBe(true)
    data.projections!.set('pair',[121,111])
    expect((await request({review})).status).toBe(409)
    expect((await runStorylineAutoPost({now})).posted).toBe(0)
    await request({mode:'all',seasonOnly:2025})
    expect((await runStorylineAutoPost({now})).posted).toBe(0)
    expect(parseSettingsPatch({review:{ids:['foreign'],action:'approve'}}).ok).toBe(false)
  })
  it('posts a significant offseason trade to members and discards a fabricated Chimmy score',async()=>{
    const {data,league,messages}=fixture()
    data.window!.phase='offseason'
    data.week=null
    data.events=[{kind:'trade',id:'new',source:'trade',at:+now-100,season:2026,team:a,from:b,playerId:'p',assetCount:2}]
    Object.assign(league.settings.storyline_studio,{mode:'top',everyoneTrades:true,offseasonAutoPostAt:new Date(+now-5000).toISOString(),tone:'announcer'})
    rewrite.mockResolvedValue('Lions Bears Parker 99999')
    expect((await runStorylineAutoPost({now})).posted).toBe(1)
    expect(rewrite).toHaveBeenCalledOnce()
    expect(messages[0].message).toMatch(/^@everyone .*Parker/)
    expect(messages[0].message).not.toContain('99999')
    expect(messages[0].mentionedUserIds).toEqual(['a','b','c'])
    expect((await runStorylineAutoPost({now})).posted).toBe(0)
  })
  it('uses real cap and crown fields and waits for the public verdict',async()=>{
    const {data}=fixture()
    const table=(...rows:unknown[])=>({findMany:vi.fn(async()=>rows)})
    const source={
      salaryCapTeamLedger:table({rosterId:'ra',capSpace:17,deadMoneyHit:8,updatedAt:now}),
      specialtyPhaseState:table({metadata:{kingOfTheHill:{season:2026,seasonId:'s',version:1,king:'rb',entries:[
        {week:6,kingAfter:'rb',outcome:'retained',drops:[],decidedAt:now.toISOString(),bonus:{rosterId:'rb',points:5}},
      ]}}}),
      survivorAuditEntry:table(),
      survivorTribalCouncil:table({id:'tribal',week:6,eliminatedUserId:'other',revealSequence:[{status:'blocked_by_shot',targetUserId:'a'}]}),
    }
    const load=()=>loadLeagueEvidence(source as never,data,new Map([['ra',a],['rb',b]]),new Map([['s',2026]]))
    await load()
    expect(source.survivorTribalCouncil.findMany).not.toHaveBeenCalled()
    expect(buildWeeklyHooks(data).league.map(h=>h.kind)).toEqual(expect.arrayContaining(['cap','crown']))
    source.survivorAuditEntry=table({relatedEntityId:'tribal',createdAt:now})
    await load()
    expect(buildWeeklyHooks(data).league.find(h=>h.kind==='council')?.text).toContain('Shot in the Dark')
  })
  it('covers the bracket, traded picks, a later trade, and a pirate rematch only for the scheduled pair',async()=>{
    const {data}=fixture()
    data.playoffPhase=true
    data.draftPicks=[{season:2024,team:a,round:1,pick:4,playerId:'p'}]
    data.events=[{kind:'picks',id:'old',at:0,season:2023,team:a,from:b,pickYear:2024,pickNumber:4,round:1,source:'trade'},
      {kind:'trade',id:'later',at:2,season:2025,team:b,from:a,playerId:'p',assetCount:2,source:'trade'}]
    data.playerWeeks=[{team:a,season:2024,playerId:'p',week:1,starter:true,points:25}]
    await loadLeagueEvidence({pirateClaim:{findMany:async()=>[{id:'r',winnerRosterId:'ra',loserRosterId:'rb',seasonId:'s',week:3,playerId:'p',transferredAt:new Date('2024-10-01')}]}} as never,
      data,new Map([['ra',a],['rb',b]]),new Map([['s',2024]]))
    const stories=buildWeeklyHooks(data)
    const feature=stories.byMatchup[0].hooks.find(h=>h.kind==='feature')
    expect(feature?.text).toContain('Playoff showdown')
    expect(feature?.text).toContain('2024 R1 → Parker (25.0 starter pts) → Bears')
    expect(stories.byMatchup[0].hooks.some(h=>h.kind==='raid')).toBe(true)
    data.matchups=[]
    expect(buildWeeklyHooks(data).league.some(h=>['feature','raid'].includes(h.kind))).toBe(false)
  })
  it('keeps the chopped roster out of bottom-three survival stories',async()=>{
    const {data}=fixture()
    data.window!.format='elimination'
    const rows=['ra','rb'].map(rosterId=>({rosterId,scoringPeriod:6,teamsActiveThisPeriod:10,rankAmongActive:9,marginAboveChopLine:1.75}))
    await loadLeagueEvidence({guillotineElimination:{findMany:async()=>[{scoringPeriod:6,eliminatedRosterId:'rb'}]},
      guillotineSurvivalLog:{findMany:async()=>rows}} as never,data,new Map([['ra',a],['rb',b]]),new Map())
    const escapes=buildWeeklyHooks(data).league.filter(h=>h.kind==='escape')
    expect(escapes).toHaveLength(1)
    expect(escapes[0].text).toContain('Lions survived period 6 by 1.75')
  })
  it('restricts the schedule to the approved season and honors batch exclusions and week titles',async()=>{
    const {data,request,messages}=fixture()
    await request({mode:'all',seasonOnly:2026,theme:{week:'2026-w07',name:'Bad Trade Bowl'}})
    const view=await (await GET(new Request('https://test/api'),ctx)).json()
    const pair=view.hooks.byMatchup[0].hooks
    const ids=pair.slice(1).map((h:{reviewId:string})=>h.reviewId)
    expect(ids.length).toBeGreaterThan(0)
    await request({review:{ids,action:'reject'}})
    await runStorylineAutoPost({now})
    expect(messages.filter(m=>m.message.includes('Bad Trade Bowl'))).toHaveLength(1)
    data.season++
    expect((await runStorylineAutoPost({now})).posted).toBe(0)
  })
  it('runs the real native loader through playoff review, the sweep and chat persistence',async()=>{
    const {league,messages}=fixture()
    Object.assign(league,{season:2026,sport:'NFL',leagueType:'keeper',status:'playoffs'})
    const {nativeRosterSeat}=await import('@/lib/redraft/nativePlayerWeeklyScores')
    const {loadStoryData}=await vi.importActual<typeof import('@/lib/storyline-studio/loadStoryData')>('@/lib/storyline-studio/loadStoryData')
    const table=(...values:unknown[])=>({findMany:async()=>values})
    Object.assign(db,{
      redraftSeason:table({id:'s',season:2026,currentWeek:15,playoffStartWeek:15,sport:'NFL',status:'playoffs'}),
      redraftRoster:table(...['a','b'].map((id,i)=>({id:'r'+id,ownerId:id,teamName:i?'Owls':'Hawks',seasonId:'s',wins:10,losses:4,ties:0,pointsFor:1620}))),
      redraftMatchup:table(),
      redraftPlayoffMatchup:table({seasonId:'s',homeRosterId:'ra',awayRosterId:'rb',winnerRosterId:null,round:{roundNumber:1}}),
      leaguePlayerWeeklyScore:table({rosterId:nativeRosterSeat('ra'),seasonYear:2026,week:14,isStarter:true,points:18,playerId:'lb'}),
      redraftRosterPlayer:table({rosterId:'ra',playerId:'lb',playerName:'Harper',position:'LB',isKept:true}),
      sportsPlayer:table(),playerNewsRecord:table(),
    })
    loaded.mockImplementation(()=>loadStoryData(db as never,'l',now))
    render(<StorylineStudio leagueId="l"/>)
    await screen.findByDisplayValue(/Playoff showdown/)
    await screen.findByDisplayValue(/IDP spotlight/)
    await screen.findByDisplayValue(/Keeper watch/)
    fireEvent.click(screen.getAllByText('Approve')[0])
    await screen.findByText('✓ Approved')
    const report = await runStorylineAutoPost({now})
    expect(report.errors).toEqual([])
    expect(messages).toHaveLength(1)
    expect(messages[0].message).toContain('Playoff showdown')
    expect(messages[0].mentionedUserIds).toEqual(['a','b'])
  })
  it('attempts only the requested processed trade immediately and leaves retry idempotent',async()=>{
    const {data,league,messages}=fixture()
    const at=Date.now()
    data.window={...data.window!,phase:'offseason',now:at,since:at-900000}
    data.week=null
    data.events=['older','target'].map(id=>({kind:'trade' as const,id,team:a,from:b,season:2026,playerId:'p',
      assetCount:2,source:'af_league_trades and af_league_trade_items',at:at-100}))
    Object.assign(league.settings.storyline_studio,{mode:'top',allMoves:true,offseasonAutoPostAt:new Date(at-1000).toISOString()})
    const {onStudioTradeProcessed}=await import('@/lib/storyline-studio/storylineService')
    await onStudioTradeProcessed('l','target')
    await onStudioTradeProcessed('l','target')
    expect(messages).toHaveLength(1)
    expect((await runStorylineAutoPost()).posted).toBe(1)
  })
  it('uses published callbacks and playoff status, never an old chat body',()=>{
    const {data}=fixture()
    data.previousStories=[{teams:[a,b],season:2025,week:3,kind:'rivalry_record'}]
    data.playoffPhase=true
    expect(buildWeeklyHooks(data).byMatchup[0].hooks[0].text).toContain('Last featured in league chat')
    data.playoffs=[{season:2026,round:3,winner:b,loser:a,title:true}]
    data.week=null
    data.window!.phase='offseason'
    expect(buildWeeklyHooks(data).league.find(h=>h.kind==='champion')?.text).toContain('Bears took the 2026 title')
  })
  it('includes hybrid escapes, evictions, best ball and prospect activity when their records are present',async()=>{
    const {data}=fixture()
    data.window!.format='elimination'
    data.window!.bestBall=true
    data.playerWeeks=[{team:a,season:2026,week:6,playerId:'p',points:20,starter:true}]
    data.events=[{kind:'prospect_move',id:'devy',at:+now,source:'devy_rookie_transitions',season:2026,team:a,playerId:'p',bucket:'active'},
      {kind:'zombie_infection',id:'z',at:+now,source:'zombie_infection_events',week:6,season:2026,team:a,infector:b}]
    await loadLeagueEvidence({
      survivorGuillotineChop:{findMany:async()=>[{id:'sg',period:6,rosterId:'rb',score:13,createdAt:now}]},
      teamWeekResult:{findMany:async()=>[{rosterId:'rb',totalPoints:13},{rosterId:'ra',totalPoints:14}]},
      bigBrotherCycle:{findMany:async()=>[{id:'bb',week:6,evictedRosterId:'rb',closedAt:now}]},
    } as never,data,new Map([['ra',a],['rb',b]]),new Map())
    const hooks=buildWeeklyHooks(data).league
    expect(hooks.map(h=>h.kind)).toEqual(expect.arrayContaining(['escape','house','elimination','best_ball','prospect_move','zombie_infection']))
  })
})
