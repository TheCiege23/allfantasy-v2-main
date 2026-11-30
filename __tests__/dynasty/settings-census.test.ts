/**
 * Dynasty settings census, 2026-11-30.
 *  - The rookie draft's rounds and type were written unchecked: `Number('x')` became NaN, any string became
 *    the draft type. Both are read by the next rookie draft (createNextLeagueDraft).
 *  - Fewer rounds removes every pick in the dropped rounds from the future-pick inventory, a TRADED one
 *    too, so a reduction is refused while a pick in a removed round sits with another team.
 *  - A dynasty save wrote its fields as `keys`, but the commissioner timeline lists `updatedFields`, so it
 *    read only "Changed league settings" where a redraft save names what changed.
 *  - A league whose type is dynasty/devy/c2c but whose `isDynasty` flag is false was refused as "Not a
 *    dynasty league" (2 such leagues in production).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'

const m = vi.hoisted(() => ({
  leagueFindUnique: vi.fn(),
  leagueUpdate: vi.fn(),
  dynastyFindUnique: vi.fn(),
  upsert: vi.fn(),
  publish: vi.fn(async () => undefined),
  picks: vi.fn(async () => [] as Array<Record<string, unknown>>),
  log: vi.fn(async () => undefined),
}))
vi.mock('@/server/services/auditService', () => ({ logAction: m.log }))
vi.mock('@/lib/league-rules-explainer/publishRuleChanges', () => ({ publishRuleChangesEvent: m.publish }))

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'commish' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: vi.fn(async () => true) }))
vi.mock('@/lib/commissioner/permissions', () => ({ isCommissioner: vi.fn(async () => true) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: m.leagueFindUnique, update: m.leagueUpdate },
    dynastyLeagueConfig: { findUnique: m.dynastyFindUnique },
    futureDraftPick: { findMany: m.picks },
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
// Routes ask lib/league/commissionerAccess.ts (2026-11-16); this defers to the old check this test mocks.
vi.mock('@/lib/league/commissionerAccess', async () => (await import('../helpers/commissionerAccessMock')).accessFromLegacyMocks())

import { PUT } from '@/app/api/leagues/[leagueId]/dynasty-settings/handler'

const ctx = { params: Promise.resolve({ leagueId: 'L1' }) }
const put = (body: unknown) =>
  PUT(new Request('http://x/api/leagues/L1/dynasty-settings', { method: 'PUT', body: JSON.stringify(body) }) as any, ctx)

beforeEach(() => {
  vi.clearAllMocks()
  m.leagueFindUnique.mockResolvedValue({
    id: 'L1',
    sport: 'MLB',
    isDynasty: true,
    leagueVariant: null,
    settings: { scoring_format_type: 'standard' },
  })
  m.leagueUpdate.mockResolvedValue({})
  m.dynastyFindUnique.mockResolvedValue(null)
  m.upsert.mockResolvedValue({ leagueId: 'L1' })
})


describe('rookie draft rounds and type', () => {
  it.each([[0], [11], [2.5], ['four']])('refuses %j rounds and writes nothing', async (rounds) => {
    const res = await put({ rookieDraftRounds: rounds })
    expect(res.status).toBe(400)
    expect(m.upsert).not.toHaveBeenCalled()
  })

  it('refuses a draft type the rookie draft cannot run', async () => {
    expect((await put({ rookieDraftType: 'keeper_auction' })).status).toBe(400)
    expect(m.upsert).not.toHaveBeenCalled()
  })

  it('saves valid rounds and type; a raise never reads the pick inventory', async () => {
    expect((await put({ rookieDraftRounds: 5, rookieDraftType: 'snake' })).status).toBe(200)
    expect(m.picks).not.toHaveBeenCalled()
    expect(m.upsert).toHaveBeenCalledWith('L1', expect.objectContaining({ rookieDraftRounds: 5, rookieDraftType: 'snake' }))
  })

  it('refuses fewer rounds while a TRADED pick sits in a removed round, and names it', async () => {
    m.picks.mockResolvedValue([
      { pickSeason: 2027, round: 4, originalRosterId: 'r1', currentOwnerId: 'r2' },
      { pickSeason: 2027, round: 4, originalRosterId: 'r3', currentOwnerId: 'r3' },
    ])
    const res = await put({ rookieDraftRounds: 3 })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('1 traded pick in round 4 would disappear. Keep at least 4 rounds, or undo those trades first.')
    expect(m.picks).toHaveBeenCalledWith(expect.objectContaining({ where: { leagueId: 'L1', status: 'active', round: { gt: 3 } } }))
    expect(m.upsert).not.toHaveBeenCalled()
  })

  it('allows fewer rounds when the removed picks were never traded', async () => {
    m.picks.mockResolvedValue([{ pickSeason: 2027, round: 4, originalRosterId: 'r3', currentOwnerId: 'r3' }])
    expect((await put({ rookieDraftRounds: 3 })).status).toBe(200)
  })
})

describe('the save is recorded like a redraft save', () => {
  it('the audit row names the changed fields for the commissioner timeline', async () => {
    await put({ rookieDraftRounds: 5 })
    expect(m.log).toHaveBeenCalledWith(expect.objectContaining({
      actionType: 'settings_patch',
      metadata: expect.objectContaining({ section: 'dynasty', updatedFields: ['rookieDraftRounds'] }),
    }))
  })
})

describe('which leagues may save', () => {
  it('a devy league whose isDynasty flag is false is still a dynasty-family league', async () => {
    m.leagueFindUnique.mockResolvedValue({ id: 'L1', sport: 'NFL', isDynasty: false, leagueType: 'devy', leagueVariant: null, settings: {} })
    expect((await put({ rookieDraftRounds: 5 })).status).toBe(200)
  })

  it('CONTROL: a redraft league is still refused', async () => {
    m.leagueFindUnique.mockResolvedValue({ id: 'L1', sport: 'NFL', isDynasty: false, leagueType: 'redraft', leagueVariant: null, settings: {} })
    expect((await put({ rookieDraftRounds: 5 })).status).toBe(400)
  })
})
