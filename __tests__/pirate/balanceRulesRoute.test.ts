// @vitest-environment node
/** Saving the new Pirate rules: what is free, what needs AF Commissioner, and what is refused outright. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, updates: [] as Array<{ data: { settings: any } }>, plan: false }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'commish' } }) }))
vi.mock('@/lib/league/league-access', () => ({
  assertLeagueCommissioner: async () => ({ ok: true, league: { id: 'lg', settings: m.settings, leagueType: 'pirate', leagueVariant: 'pirate' } }),
}))
vi.mock('@/lib/league-access', () => ({ resolveLeagueMembership: async () => ({ ok: true }) }))
vi.mock('@/lib/pirate/service', () => ({ getPirateDashboard: vi.fn(), seedPirateClaims: vi.fn(), readPiratePlayoffNote: async () => null }))
vi.mock('@/lib/pirate/commissionerReport', () => ({ pirateCommissionerPlan: async () => m.plan, readPirateCommissionerReport: vi.fn() }))
vi.mock('@/lib/league/formatRulesGuard', () => ({ formatRulesLockedResponse: async () => null, logFormatRulesChange: async () => undefined }))
vi.mock('@/lib/prisma', () => ({ prisma: { league: { update: async (args: never) => { m.updates.push(args); return {} } } } }))

import { PATCH } from '@/app/api/leagues/[leagueId]/pirate/route'

const save = (body: unknown) => PATCH(
  new Request('https://allfantasy.ai/api/leagues/lg/pirate', { method: 'PATCH', body: JSON.stringify(body) }) as never,
  { params: Promise.resolve({ leagueId: 'lg' }) })
const stored = () => m.updates[0]!.data.settings.conceptRules.extensions.pirate

beforeEach(() => { m.settings = {}; m.updates.length = 0; m.plan = false })

describe('saving the new Pirate rules', () => {
  it('both weekly jobs are free', async () => {
    expect((await save({ keepLastWeekLocks: true, autoReverseCorrections: true })).status).toBe(200)
    expect(stored()).toMatchObject({ keepLastWeekLocks: true, autoReverseCorrections: true, maxStealsPerSeason: 0, protectionLimit: 3 })
  })

  it.each([{ maxStealsPerSeason: 4 }, { stealCooldownWeeks: 2 }, { standingsLocks: true }])('%o needs AF Commissioner', async (body) => {
    const refused = await save(body)
    expect(refused.status).toBe(403)
    expect(m.updates).toEqual([])
    m.plan = true
    expect((await save(body)).status).toBe(200)
    expect(stored()).toMatchObject(body)
  })

  it('a lapsed plan can still save other rules and switch these off', async () => {
    m.settings = { pirate: { maxStealsPerSeason: 4, stealCooldownWeeks: 2, standingsLocks: true } }
    expect((await save({ protectionLimit: 4, maxStealsPerSeason: 4, stealCooldownWeeks: 2, standingsLocks: true })).status).toBe(200)
    expect(stored()).toMatchObject({ protectionLimit: 4, maxStealsPerSeason: 4 })
    m.updates.length = 0
    expect((await save({ maxStealsPerSeason: 0, stealCooldownWeeks: 0, standingsLocks: false })).status).toBe(200)
    expect(stored()).toMatchObject({ maxStealsPerSeason: 0, stealCooldownWeeks: 0, standingsLocks: false })
  })

  it.each([{ maxStealsPerSeason: -1 }, { maxStealsPerSeason: 21 }, { stealCooldownWeeks: 1.5 }, { stealCooldownWeeks: 'soon' }, { keepLastWeekLocks: 'yes' }])(
    'refuses %o', async (body) => {
      m.plan = true
      expect((await save(body)).status).toBe(400)
      expect(m.updates).toEqual([])
    })
})
