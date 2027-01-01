import {it,expect,vi,beforeEach} from 'vitest'
const h=vi.hoisted(()=>({access:vi.fn(),load:vi.fn(),write:vi.fn()}))
vi.mock('next-auth',()=>({getServerSession:async()=>({user:{id:'commissioner'}})}))
vi.mock('@/lib/auth',()=>({authOptions:{}}))
vi.mock('@/lib/prisma',()=>({prisma:{$executeRaw:h.write}}))
vi.mock('@/lib/league/commissionerAccess',()=>({commissionerAccessResponse:h.access,canCommissionerAct:async()=>true}))
vi.mock('@/lib/rookie-order/loadSleeperBoard',()=>({loadSleeperBoard:h.load}))
import {POST} from '@/app/api/commissioner/leagues/[leagueId]/rookie-draft-order/sleeper/route'
const post=(version='latest',shared=true)=>POST(new Request('https://example.com',{method:'POST',
  body:JSON.stringify({season:2026,version,shared})}),{params:Promise.resolve({leagueId:'L'})})
beforeEach(()=>{
  vi.clearAllMocks()
  h.access.mockResolvedValue(null)
  h.load.mockResolvedValue({season:2026,share:{version:'latest'}})
  h.write.mockResolvedValue(1)
})
it('requires league management access before reading or changing the receipt',async()=>{
  h.access.mockResolvedValue(new Response(null,{status:403}))
  expect((await post()).status).toBe(403)
  expect(h.access).toHaveBeenCalledWith('L','commissioner','league')
  expect(h.load).not.toHaveBeenCalled()
  expect(h.write).not.toHaveBeenCalled()
})
it('refuses changed trades, an old season or a still-pending championship',async()=>{
  expect((await post('stale')).status).toBe(409)
  h.load.mockResolvedValueOnce({season:2027,share:{version:'latest'}})
  expect((await post()).status).toBe(409)
  h.load.mockResolvedValueOnce({season:2026,share:null})
  expect((await post()).status).toBe(409)
  expect(h.write).not.toHaveBeenCalled()
})
it('can confirm or undo only the current announcement',async()=>{
  for(const mark of [true,false]){
    expect(await (await post('latest',mark)).json()).toEqual({shared:mark})
    expect(!!JSON.parse(h.write.mock.calls.at(-1)![1]).sharedAt).toBe(mark)
  }
})
