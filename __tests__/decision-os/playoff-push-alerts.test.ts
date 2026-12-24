import { expect, it, vi, beforeEach } from 'vitest'
import { completedImports, importAlerts } from '@/lib/decision-os/playoff-push/importAlerts'
const db=vi.hoisted(()=>({leagues:vi.fn(),teams:vi.fn(),sent:vi.fn(),inputs:vi.fn(),dispatch:vi.fn()}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/prisma',()=>({prisma:{league:{findMany:db.leagues},leagueTeam:{findMany:db.teams},platformNotification:{findMany:db.sent}}}))
vi.mock('@/lib/redraft/playoffStatusNotify',()=>({playoffStatusPrefix:()=> 'prefix',playoffStatusCopy:()=>({title:'in'})}))
vi.mock('@/lib/core-app/seasonOutlook',()=>({loadOutlookInputs:db.inputs}))
vi.mock('@/lib/core-app/outlookSim',()=>({mathStatus:()=> 'clinched'}))
vi.mock('@/lib/trade-intel/rebuildPlanNotice',()=>({rebuildNoticePrefix:()=> 'rebuild'}))
vi.mock('@/lib/notifications/NotificationDispatcher',()=>({dispatchNotification:db.dispatch}))
const run={runKey:'sleeper:123:2026',executed:true,status:'completed',advancedFreshness:true}
const league={id:'L',season:2026,settings:{leagueNotificationPrefs:{playoffRace:true}}}
beforeEach(()=>{
  vi.clearAllMocks()
  db.leagues.mockResolvedValue([league])
  db.teams.mockResolvedValue([{externalId:'4',claimedByUserId:'u',teamName:'Team'}])
  db.sent.mockResolvedValue([])
  db.inputs.mockResolvedValue({prepared:[{league,pid:'sleeper:123',season:2026,statusCanBeCertified:true,
    sim:{teams:[{rosterId:'4'}]}}],myRosters:new Set(['sleeper:123:4'])})
  db.dispatch.mockResolvedValue({delivered:1,failed:0})
})
it('only considers successful, fresh, distinct provider runs',()=>{
  expect(completedImports([run,run,{...run,status:'partial',runKey:'espn:a:2026'},{...run,advancedFreshness:false,runKey:'mfl:b:2026'}])).toHaveLength(1)
  for(const provider of ['sleeper','fantrax','espn','yahoo','mfl','fleaflicker'])
    expect(completedImports([{...run,runKey:provider+':id:a:2026'}])[0].platformLeagueId).toBe('id:a')
})
it('dispatches once for a certified viewer and skips prior notices',async()=>{
  expect((await importAlerts([run])).sent).toBe(1)
  expect(db.dispatch).toHaveBeenCalledWith(expect.objectContaining({userIds:['u'],dedupePrefix:'prefix:clinched'}))
  db.sent.mockResolvedValue([{sourceKey:'prefix:clinched:u'}])
  await importAlerts([run])
  expect(db.dispatch).toHaveBeenCalledTimes(1)
})
it('requires affirmative preferences and a matching viewer',async()=>{
  db.leagues.mockResolvedValueOnce([{...league,settings:{}}])
  await importAlerts([run])
  db.inputs.mockResolvedValueOnce({prepared:[]})
  await importAlerts([run])
  expect(db.dispatch).not.toHaveBeenCalled()
})
