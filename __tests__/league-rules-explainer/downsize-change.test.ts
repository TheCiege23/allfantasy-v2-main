import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The old downsizing tool is retired (2026-12-30). It read a roster only when it was stored as a plain list and wrote
 * an empty one otherwise, so merging two teams could erase both. Its route may now read which site runs the league and
 * nothing else: this database stand-in records every other read and every write, and each test expects none.
 */
const m = vi.hoisted(() => ({ platform: 'native', touched: [] as string[], publish: vi.fn(), assert: vi.fn(), session: vi.fn() }))
vi.mock('@/lib/prisma', () => {
  const model = (name: string) => new Proxy({}, {
    get: (_t, method: string) => async () => {
      if (name === 'league' && method === 'findFirst') return { id: 'L', platform: m.platform, leagueSize: 12, settings: {}, isDynasty: true }
      m.touched.push(`${name}.${method}`)
      return method === 'count' ? 12 : null
    },
  })
  return { prisma: new Proxy({}, { get: (_t, name: string) => model(name) }) }
})
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next-auth', () => ({ getServerSession: m.session }))
vi.mock('@/lib/league/commissionerAccess', () => ({ assertCommissionerAccess: m.assert }))
vi.mock('@/lib/subscription/requireEntitlement', () => ({ requireEntitlement: vi.fn(async () => 'commish') }))
vi.mock('@/lib/league-rules-explainer/publishRuleChanges', () => ({ publishRuleChangesEvent: m.publish }))

import { GET, POST } from '@/app/api/leagues/[leagueId]/downsize/handler'

const ctx = { params: Promise.resolve({ leagueId: 'L' }) }
const get = () => GET(new Request('http://localhost') as never, ctx)
const post = (body: unknown) => POST(new Request('http://localhost', { method: 'POST', body: JSON.stringify(body) }) as never, ctx)

beforeEach(() => {
  vi.clearAllMocks()
  m.platform = 'native'
  m.touched = []
  m.assert.mockResolvedValue(undefined)
  m.session.mockResolvedValue({ user: { id: 'commish' } })
})

describe('the retired downsizing tool', () => {
  it.each([
    ['merging two teams', { newTeamCount: 11, mergePairs: [{ keepRosterId: 'r1', dissolveRosterId: 'r2' }] }],
    ['a plain new team count', { newTeamCount: 10 }],
  ])('🛑 refuses %s and touches no roster, team or league', async (_name, body) => {
    const res = await post(body)
    expect(m.touched).toEqual([])
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ code: 'DOWNSIZE_TOOL_RETIRED', error: 'Change the number of teams in League settings, under General.' })
    expect(m.publish).not.toHaveBeenCalled()
  })

  it('sends an imported league back to the site that runs it', async () => {
    m.platform = 'sleeper'
    expect(await (await get()).json()).toEqual({ hosted: false, dynasty: true, platform: 'Sleeper' })
    expect((await (await post({ newTeamCount: 10 })).json()).error).toBe('Remove teams on Sleeper. AllFantasy picks up the change.')
    expect(m.touched).toEqual([])
  })

  it('answers a hosted league’s commissioner, and nobody else', async () => {
    expect(await (await get()).json()).toEqual({ hosted: true, dynasty: true, platform: null })
    m.assert.mockRejectedValue(new Error('Forbidden'))
    expect((await get()).status).toBe(403)
    m.session.mockResolvedValue(null)
    expect((await post({ newTeamCount: 10 })).status).toBe(401)
  })
})
