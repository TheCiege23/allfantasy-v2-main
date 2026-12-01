/**
 * The dynasty settings page's trade deadline is the one trades obey (owner's list, 2026-12-01: "the dynasty
 * settings page saves its trade deadline only to DynastyLeagueConfig, which the trade checks don't read").
 *
 * Every trade gate reads `League.tradeDeadlineWeek` (lib/trade-deadline/tradeDeadlineWindow.ts). This save wrote
 * only `DynastyLeagueConfig.tradeDeadlineWeek`, so a week typed here closed nothing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  leagueFindUnique: vi.fn(),
  leagueUpdate: vi.fn(),
  dynastyFindUnique: vi.fn(),
  upsert: vi.fn(),
  publish: vi.fn(async (_e: unknown) => undefined),
}))
vi.mock('@/lib/league-rules-explainer/publishRuleChanges', () => ({ publishRuleChangesEvent: m.publish }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'commish' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: vi.fn(async () => true) }))
vi.mock('@/lib/commissioner/permissions', () => ({ isCommissioner: vi.fn(async () => true) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: m.leagueFindUnique, update: m.leagueUpdate },
    dynastyLeagueConfig: { findUnique: m.dynastyFindUnique },
  },
}))
vi.mock('@/lib/dynasty-core/DynastySettingsService', () => ({
  getEffectiveDynastySettings: vi.fn(),
  getDynastyRosterPresets: vi.fn(() => []),
  getDynastyScoringPresets: vi.fn(() => []),
  getDynastyPlayoffPresets: vi.fn(() => []),
  upsertDynastyConfig: m.upsert,
  getDraftOrderAuditLog: vi.fn(async () => []),
  ROOKIE_PICK_ORDER_METHODS: [],
}))
vi.mock('@/lib/draft-lottery/dynastyYearGuard', () => ({ checkDynastyLotteryEligibility: vi.fn() }))
vi.mock('@/lib/draft-lottery/lotteryConfigStorage', () => ({
  getDraftOrderModeAndLotteryConfig: vi.fn(),
  setDraftOrderModeAndLotteryConfig: vi.fn(),
}))
vi.mock('@/lib/league/commissionerAccess', async () => (await import('../helpers/commissionerAccessMock')).accessFromLegacyMocks())

import { PUT, parseDynastyTradeDeadlineWeek } from '@/app/api/leagues/[leagueId]/dynasty-settings/handler'

const ctx = { params: Promise.resolve({ leagueId: 'L1' }) }
const put = (body: unknown) =>
  PUT(new Request('http://x/api/leagues/L1/dynasty-settings', { method: 'PUT', body: JSON.stringify(body) }) as never, ctx)
const columnWrites = () =>
  m.leagueUpdate.mock.calls.map((c) => (c[0] as { data: Record<string, unknown> }).data).filter((d) => 'tradeDeadlineWeek' in d)

beforeEach(() => {
  vi.clearAllMocks()
  // A native dynasty league is created with a deadline on the league (13 here) and none in its dynasty config.
  m.leagueFindUnique.mockResolvedValue({ id: 'L1', sport: 'NFL', isDynasty: true, leagueVariant: null, leagueType: 'dynasty', settings: {}, tradeDeadlineWeek: 13 })
  m.leagueUpdate.mockResolvedValue({})
  m.dynastyFindUnique.mockResolvedValue(null)
  m.upsert.mockResolvedValue({ leagueId: 'L1' })
})

describe('saving the trade deadline from the dynasty settings page', () => {
  it('writes the league\'s deadline, the one trades are checked against, and keeps the config in step', async () => {
    const res = await put({ tradeDeadlineWeek: 11 })
    expect(res.status).toBe(200)
    expect(columnWrites()).toEqual([{ tradeDeadlineWeek: 11 }])
    expect(m.upsert.mock.calls[0][1]).toMatchObject({ tradeDeadlineWeek: 11 })
  })

  it('empty clears it: no deadline', async () => {
    for (const raw of [null, '', 0]) {
      vi.clearAllMocks()
      await put({ tradeDeadlineWeek: raw })
      expect(columnWrites(), String(raw)).toEqual([{ tradeDeadlineWeek: null }])
      expect(m.upsert.mock.calls[0][1]).toMatchObject({ tradeDeadlineWeek: null })
    }
  })

  it('refuses a value that is not a week, and writes nothing', async () => {
    for (const raw of ['abc', 31, -2, 4.5]) {
      vi.clearAllMocks()
      const res = await put({ tradeDeadlineWeek: raw })
      expect(res.status, String(raw)).toBe(400)
      expect(m.leagueUpdate).not.toHaveBeenCalled()
      expect(m.upsert).not.toHaveBeenCalled()
    }
  })

  it('the same week, or a save without it, leaves the league\'s deadline alone', async () => {
    await put({ tradeDeadlineWeek: 13 })
    await put({ divisionsEnabled: true })
    expect(columnWrites()).toEqual([])
  })

  it('the league\'s "What changed" card names the new deadline', async () => {
    await put({ tradeDeadlineWeek: 9 })
    const event = m.publish.mock.calls[0][0] as { changes: Array<{ key: string }> }
    expect(event.changes.map((c) => c.key)).toContain('tradeDeadlineWeek')
  })

  it('parses a week', () => {
    expect(parseDynastyTradeDeadlineWeek('12')).toBe(12)
    expect(parseDynastyTradeDeadlineWeek(30)).toBe(30)
    expect(parseDynastyTradeDeadlineWeek('0')).toBeNull()
    expect(parseDynastyTradeDeadlineWeek(31)).toBeUndefined()
  })
})
