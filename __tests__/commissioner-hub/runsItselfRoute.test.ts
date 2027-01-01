/** GET /api/leagues/[leagueId]/runs-itself: who may read it, and that one unreadable record never takes the page with it. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  session: { user: { id: 'u1' } } as { user?: { id?: string } } | null,
  allowed: true,
  league: null as Record<string, unknown> | null,
  /** Every model read, as `model.method`, and the ones that throw. */
  reads: [] as string[],
  broken: [] as string[],
  answers: {} as Record<string, unknown>,
}))
vi.mock('next-auth', () => ({ getServerSession: async () => h.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct: vi.fn(async () => h.allowed) }))
vi.mock('@/lib/prisma', () => {
  const answer = (name: string) => async () => {
    h.reads.push(name)
    if (h.broken.includes(name) || h.broken.includes('*')) throw new Error(`no ${name}`)
    if (name in h.answers) return h.answers[name]
    return /find(First|Unique)/.test(name) ? null : []
  }
  const prisma = new Proxy({}, {
    get: (_t, model: string) => {
      if (model === 'then') return undefined
      if (model === '$queryRaw') return answer('$queryRaw')
      return new Proxy({}, { get: (_m, method: string) => (model === 'league' && method === 'findUnique' ? async () => h.league : answer(`${model}.${method}`)) })
    },
  })
  return { prisma, default: prisma }
})
vi.mock('@/lib/commissioner-hub/automationOverviewService', async (original) => ({
  ...(await original<typeof import('@/lib/commissioner-hub/automationOverviewService')>()),
  readAutomationFacts: async () => null,
}))

import { GET } from '@/app/api/leagues/[leagueId]/runs-itself/handler'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import type { RunsItselfView } from '@/lib/commissioner-hub/runsItself'

const call = () => GET({} as never, { params: Promise.resolve({ leagueId: 'L1' }) })
const row = (over: Record<string, unknown> = {}) => ({
  id: 'L1', userId: 'owner', platform: 'manual', sport: 'NFL', leagueType: 'redraft', leagueVariant: null, settings: {}, lastSyncedAt: null, isDynasty: false, ...over,
})
const at = new Date(Date.now() - 86_400_000)

beforeEach(() => {
  h.session = { user: { id: 'u1' } }
  h.allowed = true
  h.league = row()
  h.reads = []
  h.broken = []
  h.answers = {}
  vi.mocked(canCommissionerAct).mockClear()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

describe('who may read it', () => {
  it.each([
    ['signed out', () => { h.session = null }, 401],
    ['not a commissioner of this league', () => { h.allowed = false }, 403],
    ['no such league', () => { h.league = null }, 404],
    ['a commissioner', () => undefined, 200],
  ] as const)('%s', async (_who, set, status) => {
    set()
    const res = await call()
    expect(res.status).toBe(status)
    if (status === 401 || status === 403) expect(h.reads).toEqual([])
  })

  it('asks for the right to view this league, which a co-commissioner has', async () => {
    await call()
    expect(canCommissionerAct).toHaveBeenCalledWith('L1', 'u1', 'view')
  })

  it('is never kept by a shared cache', async () => {
    expect((await call()).headers.get('cache-control')).toBe('private, no-store')
  })
})

describe('what it reads', () => {
  const read = async () => (await (await call()).json()) as RunsItselfView
  const text = (v: RunsItselfView) => v.done.map((d) => d.text.en)

  it('an AllFantasy league: its own waiver runs and posts, newest first', async () => {
    h.answers = { 'waiverRun.findMany': [{ runAt: new Date(at.getTime() - 1000) }], $queryRaw: [{ kind: 'weekly_awards', n: 1, at }] }
    const v = await read()
    expect(v.host).toBeNull()
    expect(text(v)).toEqual(['Posted the weekly awards in league chat.', 'Ran waivers.'])
  })

  it('an imported league reads nothing only an AllFantasy league has', async () => {
    h.league = row({ platform: 'sleeper', lastSyncedAt: at })
    const v = await read()
    expect(v.host).toBe('Sleeper')
    expect(text(v)).toEqual(['Updated the league from Sleeper.'])
    expect(h.reads.filter((r) => /^(waiverRun|redraftSeason|redraftMatchup|leagueEvent)\./.test(r))).toEqual([])
  })

  it('🛑 a record that cannot be read leaves out its own line, never the page', async () => {
    h.answers = { $queryRaw: [{ kind: 'weekly_awards', n: 1, at }] }
    h.broken = ['waiverRun.findMany', 'waiverRun.findFirst', 'leagueEvent.findMany', 'redraftSeason.findFirst', 'leagueAuditLog.findMany', 'leagueAuditLog.findFirst']
    const v = await read()
    expect(text(v)).toEqual(['Posted the weekly awards in league chat.'])
    expect(v.chores.map((c) => c.key)).toContain('waivers')
  })

  it('with every record unreadable, the switches are still there', async () => {
    h.broken = ['*']
    const res = await call()
    expect(res.status).toBe(200)
    const v = (await res.json()) as RunsItselfView
    expect(v.done).toEqual([])
    expect(v.chores.length).toBeGreaterThan(2)
  })
})
