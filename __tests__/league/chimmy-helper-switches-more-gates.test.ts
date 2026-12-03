/**
 * The commissioner "Chimmy helpers" switches on the league-scoped Chimmy features that were still
 * ungated: the trade finder and Partner Match (keyed by a Sleeper league id), Waiver Chimmy
 * (`/api/waiver-ai`, also a Sleeper id), the coaching plan, matchup coaching and the trade goal
 * Chimmy's trade ideas are built on. Each: refused with the one line when its switch is off, refused
 * when the master is off, and carrying on to its next step when on.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextResponse } from 'next/server'

const m = vi.hoisted(() => ({
  leagueFindUnique: vi.fn(),
  leagueFindFirst: vi.fn(),
  member: vi.fn(),
  rateLimitOk: { value: true },
  costGate: vi.fn(),
  entitlementOk: { value: true },
  matchupEngine: vi.fn(async () => ({ summary: 'ok' })),
  strategy: vi.fn(async () => null),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: { league: { findUnique: m.leagueFindUnique, findFirst: m.leagueFindFirst } },
}))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'u1', email: null } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/telemetry/usage', () => ({ withApiUsage: () => (handler: unknown) => handler }))
vi.mock('@/lib/rate-limit', () => ({
  getClientIp: () => '1.1.1.1',
  rateLimit: () => ({ success: m.rateLimitOk.value }),
  consumeRateLimit: () => ({ success: m.rateLimitOk.value, remaining: 0, retryAfterSec: 1 }),
}))
vi.mock('@/lib/ai-protection/costGate', () => ({ aiCostGate: m.costGate }))
vi.mock('@/lib/subscription/requireEntitlement', () => ({ requireEntitlement: async () => 'af_pro' }))
vi.mock('@/lib/subscription/entitlement-middleware', () => ({
  requireFeatureEntitlement: async () =>
    m.entitlementOk.value
      ? { ok: true }
      : { ok: false, response: NextResponse.json({ code: 'feature_not_entitled' }, { status: 402 }) },
}))
// No provider is ever reached: the "on" paths stop at the first step after the gate.
vi.mock('@/lib/sleeper-client', () => ({
  getLeagueInfo: async () => null,
  getLeagueRosters: async () => [],
  getLeagueUsers: async () => [],
  getLeagueTransactions: async () => [],
  getTradedDraftPicks: async () => [],
  getAllPlayers: async () => ({}),
}))
vi.mock('@/lib/league/league-access', () => ({ assertLeagueMember: m.member }))
vi.mock('@/server/services/matchupCenterService', () => ({ buildMatchupCenterPayload: async () => ({ season: 2026, week: 3 }) }))
vi.mock('@/lib/ai-matchup-engine/runLeagueMatchupAiEngine', () => ({ runLeagueMatchupAiEngine: m.matchupEngine }))
vi.mock('@/lib/scoring-defaults/LeagueScoringConfigResolver', () => ({ buildLeagueScoringContextForAi: async () => 'PPR' }))
vi.mock('@/lib/analytics/recordAnalyticsEvent', () => ({ recordProductEvent: vi.fn() }))
vi.mock('@/lib/league-trade-engine/managerStrategy', () => ({
  getTradeManagerStrategy: m.strategy,
  isTradeManagerStrategy: (v: unknown) => v === 'win-now' || v === 'balanced' || v === 'rebuild',
  saveTradeManagerStrategy: vi.fn(),
}))

import { CHIMMY_HELPER_CHOICES_SETTINGS_KEY, CHIMMY_HELPER_OFF_MESSAGE, CHIMMY_HELPER_OFF_MESSAGE_ES, chimmyHelperOffLine } from '@/lib/league/chimmyHelperSwitches'

const UNTOUCHED = {
  aiChimmyEnabled: true,
  aiWaiverSuggestions: false,
  aiTradeAnalysis: false,
  aiLineupHelp: false,
  aiDraftRecs: false,
  settings: {},
}
const chose = (column: string) => ({ ...UNTOUCHED, settings: { [CHIMMY_HELPER_CHOICES_SETTINGS_KEY]: [column] } })
const MASTER_OFF = { ...UNTOUCHED, aiChimmyEnabled: false, aiWaiverSuggestions: true, aiTradeAnalysis: true, aiLineupHelp: true }

/** The viewer's AllFantasy copy of Sleeper league S1 is L1; it has no copy of any other league. */
function viewerCopy(where: { AND?: Array<{ OR?: Array<{ id?: string; platformLeagueId?: string }> }> }) {
  const ids = where.AND?.[0]?.OR ?? []
  return ids.some((o) => o.platformLeagueId === 'S1' || o.id === 'L1') ? { id: 'L1' } : null
}
function switches(row: Record<string, unknown> | null) {
  m.leagueFindUnique.mockResolvedValue(row)
}
const json = (url: string, body: unknown, method = 'POST') =>
  new Request(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) as never
const params = { params: Promise.resolve({ leagueId: 'L1' }) }

async function expectRefused(res: Response, helper: string) {
  expect(res.status).toBe(403)
  expect(await res.json()).toMatchObject({ code: 'chimmy_helper_off', helper, error: CHIMMY_HELPER_OFF_MESSAGE, messageEs: CHIMMY_HELPER_OFF_MESSAGE_ES })
}

beforeEach(() => {
  m.leagueFindUnique.mockReset()
  m.leagueFindFirst.mockReset()
  m.leagueFindFirst.mockImplementation(async ({ where }: { where: never }) => viewerCopy(where))
  m.member.mockReset()
  m.member.mockResolvedValue({ ok: true, league: { id: 'L1' } })
  m.rateLimitOk.value = true
  m.entitlementOk.value = true
  m.costGate.mockReset()
  m.costGate.mockResolvedValue(NextResponse.json({ code: 'sign_in_required' }, { status: 401 }))
  m.matchupEngine.mockClear()
  m.strategy.mockClear()
})

describe('trade finder (aiTradeAnalysis), keyed by a Sleeper league id', () => {
  const req = (leagueId = 'S1') => json('http://localhost/api/trade-finder', { league_id: leagueId, user_roster_id: 1 })

  it('off: refused before the cost gate; on: carries on to it', async () => {
    const { POST } = await import('@/app/api/trade-finder/route')
    switches(chose('aiTradeAnalysis'))
    await expectRefused(await (POST as (r: never) => Promise<Response>)(req()), 'trade')
    expect(m.costGate).not.toHaveBeenCalled()

    switches(UNTOUCHED)
    expect((await (POST as (r: never) => Promise<Response>)(req())).status).toBe(401)
    expect(m.costGate).toHaveBeenCalledTimes(1)
  })

  it('master off refuses; a league the viewer has no copy of here stays ungated', async () => {
    const { POST } = await import('@/app/api/trade-finder/route')
    switches(MASTER_OFF)
    await expectRefused(await (POST as (r: never) => Promise<Response>)(req()), 'trade')
    expect((await (POST as (r: never) => Promise<Response>)(req('S-other'))).status).toBe(401)
  })
})

describe('Partner Match (aiTradeAnalysis)', () => {
  const req = () => json('http://localhost/api/trade-finder/matchmaking', { leagueId: 'S1', username: 'me', goal: 'win_now' })

  it('off and master off: refused; on: goes on to read the league', async () => {
    const { POST } = await import('@/app/api/trade-finder/matchmaking/route')
    const run = POST as (r: never) => Promise<Response>
    switches(chose('aiTradeAnalysis'))
    await expectRefused(await run(req()), 'trade')
    switches(MASTER_OFF)
    await expectRefused(await run(req()), 'trade')
    switches(UNTOUCHED)
    expect((await run(req())).status).toBe(502)
  })
})

describe('Waiver Chimmy /api/waiver-ai (aiWaiverSuggestions)', () => {
  const req = () => json('http://localhost/api/waiver-ai', { league: { league_id: 'S1' } })

  it('off and master off: refused before the rate limit; on: reaches it', async () => {
    const { POST } = await import('@/app/api/waiver-ai/route')
    const run = POST as (r: never) => Promise<Response>
    m.rateLimitOk.value = false
    switches(chose('aiWaiverSuggestions'))
    await expectRefused(await run(req()), 'waiver')
    switches(MASTER_OFF)
    await expectRefused(await run(req()), 'waiver')
    switches(UNTOUCHED)
    expect((await run(req())).status).toBe(429)
  })
})

describe('coaching plan (aiLineupHelp)', () => {
  const req = () => json('http://localhost/api/ai/coaching/plan', { leagueId: 'L1-league', timelineYears: 3 })

  it('off and master off: refused for a member; on: carries on to the plan check', async () => {
    const { POST } = await import('@/app/api/ai/coaching/plan/route')
    const run = POST as (r: never) => Promise<Response>
    m.entitlementOk.value = false
    switches(chose('aiLineupHelp'))
    await expectRefused(await run(req()), 'lineup')
    switches(MASTER_OFF)
    await expectRefused(await run(req()), 'lineup')
    switches(UNTOUCHED)
    expect((await run(req())).status).toBe(402)
  })

  it('never reads the switches for a non-member', async () => {
    const { POST } = await import('@/app/api/ai/coaching/plan/route')
    m.member.mockResolvedValue({ ok: false, status: 403 })
    m.entitlementOk.value = false
    switches(chose('aiLineupHelp'))
    expect((await (POST as (r: never) => Promise<Response>)(req())).status).toBe(402)
    expect(m.leagueFindUnique).not.toHaveBeenCalled()
  })
})

describe('matchup coaching (aiLineupHelp)', () => {
  it('off and master off: refused before the model; on: Chimmy reads the matchup', async () => {
    const { POST } = await import('@/app/api/leagues/[leagueId]/ai/matchup/route')
    const req = () => json('http://localhost/api/leagues/L1/ai/matchup', { week: 3 })
    switches(chose('aiLineupHelp'))
    await expectRefused(await POST(req(), params), 'lineup')
    switches(MASTER_OFF)
    await expectRefused(await POST(req(), params), 'lineup')
    expect(m.matchupEngine).not.toHaveBeenCalled()
    switches(UNTOUCHED)
    const on = await POST(req(), params)
    expect(on.status).toBe(200)
    expect(m.matchupEngine).toHaveBeenCalledTimes(1)
  })
})

describe('trade goal for Chimmy ideas, /trades/strategy (aiTradeAnalysis)', () => {
  it('off and master off: refused; on: reads the saved goal', async () => {
    const { GET, PUT } = await import('@/app/api/leagues/[leagueId]/trades/strategy/route')
    const get = () => new Request('http://localhost/api/leagues/L1/trades/strategy') as never
    switches(chose('aiTradeAnalysis'))
    await expectRefused(await GET(get(), params), 'trade')
    await expectRefused(await PUT(json('http://localhost/x', { active: 'rebuild' }, 'PUT'), params), 'trade')
    switches(MASTER_OFF)
    await expectRefused(await GET(get(), params), 'trade')
    expect(m.strategy).not.toHaveBeenCalled()
    switches(UNTOUCHED)
    expect((await GET(get(), params)).status).toBe(200)
    expect(m.strategy).toHaveBeenCalledTimes(1)
  })
})

describe('the line a screen shows', () => {
  it('is the server line, in Spanish on a Spanish screen, and nothing for any other failure', () => {
    const body = { code: 'chimmy_helper_off', error: CHIMMY_HELPER_OFF_MESSAGE, messageEs: CHIMMY_HELPER_OFF_MESSAGE_ES }
    expect(chimmyHelperOffLine(body)).toBe(CHIMMY_HELPER_OFF_MESSAGE)
    expect(chimmyHelperOffLine(body, 'en')).toBe(CHIMMY_HELPER_OFF_MESSAGE)
    expect(chimmyHelperOffLine(body, 'es')).toBe(CHIMMY_HELPER_OFF_MESSAGE_ES)
    expect(chimmyHelperOffLine({ code: 'chimmy_helper_off' }, 'es')).toBe(CHIMMY_HELPER_OFF_MESSAGE_ES)
    expect(chimmyHelperOffLine({ error: 'Forbidden' }, 'es')).toBeNull()
    expect(chimmyHelperOffLine(null)).toBeNull()
  })
})
