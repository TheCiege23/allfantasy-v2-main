// @vitest-environment node
/** Saving "Allow steals in playoffs": the server, not the request, decides which round they start in. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, saved: [] as any[], logged: [] as string[][], start: vi.fn(), season: 2026 }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'commish' } }) }))
vi.mock('@/lib/league/league-access', () => ({
  assertLeagueCommissioner: async () => ({ ok: true, league: { id: 'lg', settings: m.settings, leagueType: 'pirate', leagueVariant: 'pirate' } }),
}))
vi.mock('@/lib/league-access', () => ({ resolveLeagueMembership: async () => ({ ok: true }) }))
vi.mock('@/lib/pirate/service', async () => {
  const { piratePlayoffStartNote } = await vi.importActual<typeof import('@/lib/pirate/rules')>('@/lib/pirate/rules')
  return {
    piratePlayoffStealsStart: m.start,
    readPiratePlayoffNote: async (_league: string, rules: never) => piratePlayoffStartNote(rules, m.season),
  }
})
vi.mock('@/lib/pirate/commissionerReport', () => ({ pirateCommissionerPlan: async () => false, readPirateCommissionerReport: vi.fn() }))
vi.mock('@/lib/league/formatRulesGuard', () => ({
  formatRulesLockedResponse: async () => null, logFormatRulesChange: async ({ fields }: { fields: string[] }) => { m.logged.push(fields) },
}))
vi.mock('@/lib/prisma', () => ({ prisma: { league: {
  update: async ({ data }: any) => { m.settings = data.settings; m.saved.push(data.settings.conceptRules.extensions.pirate); return {} },
  findUnique: async () => ({ leagueType: 'pirate', leagueVariant: 'pirate', settings: m.settings, lifecycleState: null }),
} } }))

import { GET, PATCH } from '@/app/api/leagues/[leagueId]/pirate/route'
import { NextRequest } from 'next/server'
import { newPirateLeagueRuleSettings, readPirateRules } from '@/lib/pirate/rules'

const ctx = { params: Promise.resolve({ leagueId: 'lg' }) }
const save = async (body: unknown) => {
  const response = await PATCH(new Request('https://allfantasy.ai/api/leagues/lg/pirate', { method: 'PATCH', body: JSON.stringify(body) }) as never, ctx)
  return { status: response.status, body: await response.json() }
}
const week16 = { season: 2026, week: 16 }

beforeEach(() => {
  m.settings = { pirate: { playoffClaims: false } }; m.saved.length = 0; m.logged.length = 0; m.season = 2026
  m.start.mockReset().mockResolvedValue(week16)
})

describe('turning playoff steals on', () => {
  it('🛑 stores the round the server worked out, and says so', async () => {
    const { status, body } = await save({ playoffClaims: true })
    expect(status).toBe(200)
    expect(m.start).toHaveBeenCalledWith('lg')
    expect(m.saved[0]).toMatchObject({ playoffClaims: true, playoffClaimsFrom: week16 })
    expect(body.rules.playoffClaimsFrom).toEqual(week16)
    expect(body.playoffStealsNote).toBe('Playoff steals count from Week 16 on, so every team can set locks first.')
  })

  it('🛑 ignores a start the request names', async () => {
    await save({ playoffClaims: true, playoffClaimsFrom: null })
    await save({ playoffClaims: true, playoffClaimsFrom: { season: 2026, week: 15 } })
    expect(m.saved.map((rules) => rules.playoffClaimsFrom)).toEqual([week16, week16])
  })

  it('keeps that round when other rules are saved, and works it out again after an off and on', async () => {
    await save({ playoffClaims: true })
    m.start.mockResolvedValue({ season: 2026, week: 17 })
    await save({ ...m.saved[0], protectionLimit: 4 })
    expect(m.saved[1]).toMatchObject({ protectionLimit: 4, playoffClaimsFrom: week16 })
    await save({ playoffClaims: false })
    expect(m.saved[2]).toMatchObject({ playoffClaims: false, playoffClaimsFrom: null })
    await save({ playoffClaims: true })
    expect(m.saved[3]).toMatchObject({ playoffClaimsFrom: { season: 2026, week: 17 } })
    expect(m.start).toHaveBeenCalledTimes(2)
  })

  it('says nothing extra when the whole postseason counts', async () => {
    m.start.mockResolvedValue(null)
    const { body } = await save({ playoffClaims: true })
    expect(m.saved[0]).toMatchObject({ playoffClaims: true, playoffClaimsFrom: null })
    expect(body.playoffStealsNote).toBeNull()
  })

  it('says it waits for next season when no round is left', async () => {
    m.start.mockResolvedValue({ season: 2026, week: null })
    expect((await save({ playoffClaims: true })).body.playoffStealsNote).toBe('Every playoff round has already started, so playoff steals begin next season.')
  })

  it('leaves the start out of the change log the league reads', async () => {
    await save({ playoffClaims: true, playoffClaimsFrom: null })
    expect(m.logged[0]).toEqual(['playoffClaims'])
  })
})

describe('reading it back', () => {
  const read = async () => (await GET(new NextRequest('https://allfantasy.ai/api/leagues/lg/pirate?view=rules'), ctx)).json()

  it('shows the note for the season it was saved in, and not after the league renews', async () => {
    await save({ playoffClaims: true })
    expect((await read()).playoffStealsNote).toContain('Week 16')
    m.season = 2027
    expect((await read()).playoffStealsNote).toBeNull()
  })

  it('a new league never starts with one, whatever the create request says', () => {
    const conceptSetup = { pirate: { playoffClaims: true, playoffClaimsFrom: { season: 2027, week: null } } }
    const { conceptRules, conceptSetup: setup } = newPirateLeagueRuleSettings({ conceptSetup, conceptRules: { extensions: conceptSetup }, baseFormat: 'redraft' })
    expect(readPirateRules({ conceptRules, conceptSetup: setup })).toMatchObject({ playoffClaims: true, playoffClaimsFrom: null })
  })

  it.each([undefined, 'soon', 16, [], { week: 16 }, { season: '2026', week: 16 }])('reads a stored %o as every round', (playoffClaimsFrom) => {
    expect(readPirateRules({ pirate: { playoffClaims: true, playoffClaimsFrom } }).playoffClaimsFrom).toBeNull()
  })
})
