import {beforeEach,describe,it,expect,vi} from 'vitest'
const m=vi.hoisted(()=>({query:vi.fn()}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/prisma',()=>({prisma:{$queryRaw:m.query}}))
vi.mock('@/lib/trade-intel/sleeperTradeGradeService',()=>({TRADE_GRADES_CACHE_PREFIX:'trade-grades:v2:'}))
import {ledgerKey,loadLedgerSidesForTrades} from '@/lib/core-app/archivedPickOutcomes'

const sides=(drafted:string)=>[{rosterId:1,picksIn:[{label:'2024 R1',pending:false,rerouted:false,resolved:{name:drafted}}],picksOut:[]}]
/** A row as the query returns it: `ledger` is the season the ledger was built for, `tradeLeague` the season the trade was made in. */
const row=(ledger:string,tradeLeague:string,drafted:string)=>({sleeperLeagueId:ledger,tradeLeagueId:tradeLeague,transactionId:'tx',sides:sides(drafted)})
/** The ledger keys the query was asked to read. */
const keysRead=()=>(m.query.mock.calls[0]![0] as {values:unknown[]}).values.find((v)=>Array.isArray(v)&&v.every((k)=>String(k).startsWith('trade-grades:v2:'))) as string[]

describe('what a traded pick became, for a trade from an earlier season',()=>{
  beforeEach(()=>{m.query.mockReset()})

  it('reads the newest season’s ledger too, and answers under the season the trade was made in',async()=>{
    m.query.mockResolvedValue([row('league-2026','league-2023','Drafted Player')])
    const out=await loadLedgerSidesForTrades([{sleeperLeagueId:'league-2023',transactionId:'tx',ledgerLeagueId:'league-2026'}])
    expect(keysRead().sort()).toEqual(['trade-grades:v2:league-2023','trade-grades:v2:league-2026'])
    expect(out.get(ledgerKey('league-2023','tx'))).toEqual(sides('Drafted Player'))
    // The key callers already used for a current-season request keeps working.
    expect(out.get(ledgerKey('league-2026','tx'))).toEqual(sides('Drafted Player'))
  })

  it('reads only the trade’s own season when no newest season is named, as before',async()=>{
    m.query.mockResolvedValue([])
    const out=await loadLedgerSidesForTrades([{sleeperLeagueId:'league-2023',transactionId:'tx'}])
    expect(keysRead()).toEqual(['trade-grades:v2:league-2023'])
    expect(out.size).toBe(0)
  })

  it('does not answer under another season’s id for a ledger nobody named as the newest',async()=>{
    // A current-season request whose ledger also holds this transaction from an earlier season.
    m.query.mockResolvedValue([row('league-2026','league-2023','Drafted Player')])
    const out=await loadLedgerSidesForTrades([{sleeperLeagueId:'league-2026',transactionId:'tx'}])
    expect(out.get(ledgerKey('league-2026','tx'))).toBeDefined()
    expect(out.has(ledgerKey('league-2023','tx'))).toBe(false)
  })

  it('lets the newest ledger win over an old one that still exists',async()=>{
    // The 2023 ledger was built before the 2024 draft, so it cannot know who the pick became.
    m.query.mockResolvedValue([row('league-2026','league-2023','Drafted Player'),row('league-2023','league-2023','Unknown In 2023')])
    const out=await loadLedgerSidesForTrades([{sleeperLeagueId:'league-2023',transactionId:'tx',ledgerLeagueId:'league-2026'}])
    expect(out.get(ledgerKey('league-2023','tx'))).toEqual(sides('Drafted Player'))
  })

  it('costs the drafted names, never the page, when the ledger cannot be read',async()=>{
    m.query.mockRejectedValue(new Error('database unavailable'))
    const warn=vi.spyOn(console,'warn').mockImplementation(()=>{})
    const out=await loadLedgerSidesForTrades([{sleeperLeagueId:'league-2023',transactionId:'tx',ledgerLeagueId:'league-2026'}])
    expect(out.size).toBe(0)
    warn.mockRestore()
  })
})
