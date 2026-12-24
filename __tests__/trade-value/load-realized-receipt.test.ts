import {beforeEach,describe,it,expect,vi} from 'vitest'
const m=vi.hoisted(()=>({find:vi.fn()}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/prisma',()=>({prisma:{sportsDataCache:{findUnique:m.find}}}))
vi.mock('@/lib/trade-intel/sleeperTradeGradeService',()=>({TRADE_GRADES_CACHE_PREFIX:'trade-grades:v2:'}))
import {loadRealizedReceipt} from '@/lib/decision-os/trade/loadRealizedReceipt'

const asset=(name:string,points:number)=>({name,creditedBySeason:{'2023':points},departed:null})
const side=(ownerId:string,got:number,gave:number)=>({ownerId,playersIn:[asset('Got',got)],playersOut:[asset('Gave',gave)],picksIn:[],picksOut:[],seasonNets:[{season:'2023',net:got-gave,partial:false}]})
/** A ledger row as the cache stores it: `ledger` is the season it was built for, `tradeLeague` the season the trade was made in. */
const row=(ledger:string,tradeLeague:string)=>({expiresAt:new Date(Date.now()+3600_000),data:{version:2,sleeperLeagueId:ledger,fetchedAt:new Date().toISOString(),staleAsOf:null,missing:[],contextNotes:[],
  trades:[{id:`${tradeLeague}:tx`,multiTeam:false,sides:[side('owner',120,80),side('partner',80,120)]}]}})
const keyOf=(call:unknown[])=>(call[0] as {where:{cacheKey:string}}).where.cacheKey

describe('results for a completed trade, read from the saved ledger',()=>{
  beforeEach(()=>{m.find.mockReset()})

  it('reads a trade made this season from this season’s ledger, in one read',async()=>{
    m.find.mockResolvedValue(row('league-2026','league-2026'))
    const receipt=await loadRealizedReceipt({leagueId:'league-2026',transactionId:'tx',ownerId:'owner',currentLeagueId:'league-2026'})
    expect(receipt).toMatchObject({receivedPoints:120,sentPoints:80})
    expect(m.find.mock.calls.map(keyOf)).toEqual(['trade-grades:v2:league-2026'])
  })

  it('finds a trade from an earlier season in the newest season’s ledger',async()=>{
    // The earlier season has no ledger of its own, which is the usual case.
    m.find.mockImplementation(async({where}:{where:{cacheKey:string}})=>where.cacheKey==='trade-grades:v2:league-2026'?row('league-2026','league-2023'):null)
    const receipt=await loadRealizedReceipt({leagueId:'league-2023',transactionId:'tx',ownerId:'owner',currentLeagueId:'league-2026'})
    expect(receipt).toMatchObject({receivedPoints:120,sentPoints:80})
    expect(m.find.mock.calls.map(keyOf)).toEqual(['trade-grades:v2:league-2023','trade-grades:v2:league-2026'])
  })

  it('still gives the other manager their own side, and a stranger nothing',async()=>{
    m.find.mockImplementation(async({where}:{where:{cacheKey:string}})=>where.cacheKey==='trade-grades:v2:league-2026'?row('league-2026','league-2023'):null)
    expect(await loadRealizedReceipt({leagueId:'league-2023',transactionId:'tx',ownerId:'partner',currentLeagueId:'league-2026'})).toMatchObject({receivedPoints:80,sentPoints:120})
    expect(await loadRealizedReceipt({leagueId:'league-2023',transactionId:'tx',ownerId:'stranger',currentLeagueId:'league-2026'})).toBeNull()
  })

  it('prefers the earlier season’s own ledger when it has the trade, and does not read further',async()=>{
    m.find.mockResolvedValue(row('league-2023','league-2023'))
    expect(await loadRealizedReceipt({leagueId:'league-2023',transactionId:'tx',ownerId:'owner',currentLeagueId:'league-2026'})).toMatchObject({receivedPoints:120})
    expect(m.find).toHaveBeenCalledTimes(1)
  })

  it('reads only the trade’s own season when no newest season is named, as before',async()=>{
    m.find.mockResolvedValue(null)
    expect(await loadRealizedReceipt({leagueId:'league-2023',transactionId:'tx',ownerId:'owner'})).toBeNull()
    expect(m.find.mock.calls.map(keyOf)).toEqual(['trade-grades:v2:league-2023'])
  })

  it('gives nothing when neither ledger has the trade',async()=>{
    m.find.mockImplementation(async({where}:{where:{cacheKey:string}})=>where.cacheKey==='trade-grades:v2:league-2026'?row('league-2026','league-2025'):null)
    expect(await loadRealizedReceipt({leagueId:'league-2023',transactionId:'tx',ownerId:'owner',currentLeagueId:'league-2026'})).toBeNull()
  })
})
