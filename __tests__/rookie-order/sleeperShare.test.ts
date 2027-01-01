import { describe,it,expect,vi } from 'vitest'
import { sleeperBoard } from '@/lib/rookie-order/sleeperBoard'
import { prepareSleeperShare,readyForReminder } from '@/lib/rookie-order/sleeperShare'
import {runSleeperShareNotices} from '@/lib/rookie-order/sleeperShareNotices'
const h=vi.hoisted(()=>({send:vi.fn(), query:vi.fn(), load:vi.fn(), write:vi.fn(), find:vi.fn()}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/prisma',()=>({prisma:{$queryRaw:h.query,$executeRaw:h.write,userProfile:{findUnique:async()=>null},league:{findUnique:h.find}}}))
vi.mock('@/lib/notifications/NotificationDispatcher',()=>({dispatchNotification:h.send}))
vi.mock('@/lib/rookie-order/loadSleeperBoard',()=>({loadSleeperBoard:h.load}))

const input={
  league:{season:'2026',name:'A & B <test>',total_rosters:4,settings:{type:2,playoff_teams:2}},
  users:[],rosters:[1,2,3,4].map(id=>({roster_id:id,owner_id:null,settings:{wins:5-id,losses:id,ties:0,ppts:200-id,fpts:100}})),
  games:[{r:1,p:1,t1:1,t2:2,w:1,l:2}],
  trades:[{season:'2027',round:1,roster_id:4,owner_id:2},{season:'2027',round:2,roster_id:1,owner_id:3}],
  draft:{format:'snake',rounds:2},
}
const board=sleeperBoard(input)
const share=prepareSleeperShare(board,'123',{},true)!
describe('Sleeper final sharing',()=>{
  it('honors snake, traded rights and escapes user names in artwork',()=>{
    expect(share.url).toBe('https://sleeper.com/leagues/123/league')
    expect(share.announcement).toContain('1.01  Roster 4 → Roster 2')
    expect(share.announcement).toContain('2.01  Roster 1 → Roster 3')
    expect(share.graphic).toContain('A &amp; B &lt;test&gt;')
    expect(share.graphic).toContain('AllFantasy.ai')
    expect(share.graphic).toContain('2.01')
  })
  it('waits for the title even if the commissioner rule locks every playoff seed early',()=>{
    const pending=sleeperBoard({...input,games:[{...input.games[0],w:null,l:null}],config:{playoff:'reverse_record',nonPlayoff:'reverse_record',withinRound:'worse_seed'}})
    expect(prepareSleeperShare(pending,'123',{},true)).toBeNull()
  })
  it('requires known pick ownership in every round',()=>{
    expect(prepareSleeperShare(sleeperBoard({...input,trades:null}),'123',{},true)).toBeNull()
    expect(prepareSleeperShare(sleeperBoard({...input,draft:{rounds:1}}),'123',{},true)).toBeNull()
  })
  it('stops daily reminders on confirmation and restarts only for a new season',()=>{
    const time=Date.now()
    const receipt={season:2026,lastSent:new Date(time).toISOString()}
    expect(readyForReminder({sleeperRookieShare:receipt},2026,time+86399999)).toBe(false)
    expect(readyForReminder({sleeperRookieShare:receipt},2026,time+86400000)).toBe(true)
    const confirmed={sleeperRookieShare:{...receipt,sharedAt:'confirmed'}}
    expect(readyForReminder(confirmed,2026,time+86400000)).toBe(false)
    expect(readyForReminder(confirmed,2027,time+86400000)).toBe(true)
    for (const live of [{enabled:false},{roundNotices:{notify:false}}]) {
      expect(readyForReminder({rookie_draft_order:{live}},2026,time)).toBe(false)
    }
  })
  it('sends only the commissioner an in-app link and rechecks the receipt before delivery',async()=>{
    const league={id:'L',userId:'commish',season:2026,settings:{}}
    h.query.mockResolvedValue([league])
    h.find.mockResolvedValue(league)
    h.load.mockResolvedValue({...board,share})
    h.send.mockResolvedValue({delivered:1,failed:0})
    expect(await runSleeperShareNotices(Infinity)).toEqual({sent:1,failures:[]})
    expect(h.send).toHaveBeenCalledWith(expect.objectContaining({userIds:['commish'],actionHref:'/league/L/rookie-share',
      dedupePrefix:'rookie-sleeper-share:L:2026:ready',skipChannels:{email:true,sms:true,push:true}}))
    h.find.mockResolvedValue({...league,settings:{sleeperRookieShare:{season:2026,sharedAt:'ok'}}})
    expect(await runSleeperShareNotices(Infinity)).toEqual({sent:0,failures:[]})
    expect(h.send).toHaveBeenCalledTimes(1)
    expect(h.write).toHaveBeenCalledTimes(1)
  })
})
