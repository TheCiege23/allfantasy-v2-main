// @vitest-environment node
/**
 * A manager hears, once, that his college player reached the pros. The league, its rosters and its rights live in a small
 * in-memory store; who may promote (roster space, the yearly limit) is stubbed, since DevyPromotionService has its own
 * tests. Nothing is sent: the dispatcher is a recorder.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Right = { id: string; rosterId: string; devyPlayerId: string; state: string; seasonYear: number | null; promotedProPlayerId: string | null }

const h = vi.hoisted(() => ({
  claims: new Set<string>(),
  sent: [] as Array<Record<string, any>>,
  rights: [] as any[],
  rosters: {} as Record<string, { platformUserId: string; managerUserId: string | null }>,
  invited: [] as Array<{ rosterId: string; userId: string; acceptedAt: Date | null }>,
  stillCoOwner: new Set<string>(),
  accounts: new Set<string>(),
  languages: {} as Record<string, string>,
  timing: 'manager_choice_before_rookie_draft',
  format: 'devy',
  league: { name: 'Cream City', sport: 'NBA', season: 2026 },
  check: { canPromote: true, rosterLegal: true, underPromotionCap: true },
  dispatch: { delivered: 1, suppressed: 0, failed: 0 },
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    devyRights: {
      findMany: vi.fn(async ({ where }: any) =>
        h.rights
          .filter((r) => r.promotedProPlayerId != null && where.OR.some((o: any) => o.state === r.state && (!o.id || o.id.in.includes(r.id))))
          .map((r) => ({ ...r, roster: h.rosters[r.rosterId] }))),
    },
    sportsDataCache: {
      findMany: vi.fn(async ({ where }: any) => where.cacheKey.in.filter((k: string) => h.claims.has(k)).map((cacheKey: string) => ({ cacheKey }))),
      create: vi.fn(async ({ data }: any) => {
        if (h.claims.has(data.cacheKey)) throw Object.assign(new Error('dup'), { code: 'P2002' })
        h.claims.add(data.cacheKey)
        return {}
      }),
      deleteMany: vi.fn(async ({ where }: any) => ({ count: h.claims.delete(where.cacheKey) ? 1 : 0 })),
    },
    league: { findUnique: vi.fn(async () => h.league) },
    devyPlayer: { findMany: vi.fn(async ({ where }: any) => where.id.in.map((id: string) => ({ id, name: id === 'flagg' ? 'Cooper Flagg' : id }))) },
    teamCoOwner: { findMany: vi.fn(async ({ where }: any) => h.invited.filter((c) => c.rosterId === where.rosterId && c.acceptedAt).map(({ userId }) => ({ userId }))) },
    appUser: { findMany: vi.fn(async ({ where }: any) => where.id.in.filter((id: string) => h.accounts.has(id)).map((id: string) => ({ id }))) },
    userProfile: { findUnique: vi.fn(async ({ where }: any) => ({ preferredLanguage: h.languages[where.userId] ?? 'en' })) },
  },
}))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({
  dispatchNotification: vi.fn(async (p: Record<string, any>) => {
    h.sent.push(p)
    return { requested: p.userIds.length, ...h.dispatch }
  }),
}))
vi.mock('@/lib/team-coowners/access', () => ({
  coOwnerTableMissing: () => false,
  isAcceptedCoOwnerForRoster: vi.fn(async (_league: string, rosterId: string, userId: string) => h.stillCoOwner.has(`${rosterId}:${userId}`)),
}))
vi.mock('@/lib/devy/promotion/promotionRules', () => ({ getPromotionRules: vi.fn(async () => ({ format: h.format, timing: h.timing, maxPerYear: null })) }))
vi.mock('@/lib/devy/promotion/DevyPromotionService', () => ({ checkPromotionEligibility: vi.fn(async () => h.check) }))

import { sendPromotionNotices } from '@/lib/devy/lifecycle/promotionNotices'

const NOW = new Date('2027-07-02T17:00:00Z')
const right = (over: Partial<Right> = {}): Right => ({
  id: 'r1', rosterId: 'team-a', devyPlayerId: 'flagg', state: 'PROMOTION_ELIGIBLE', seasonYear: 2026, promotedProPlayerId: '900', ...over,
})
const run = (justPromoted: string[] = []) => sendPromotionNotices({ leagueId: 'lg', now: NOW, justPromoted })

beforeEach(() => {
  Object.assign(h, {
    claims: new Set(), sent: [], rights: [right()], invited: [], stillCoOwner: new Set(), languages: {},
    rosters: { 'team-a': { platformUserId: 'ann', managerUserId: null } },
    accounts: new Set(['ann', 'bo', 'cy']),
    timing: 'manager_choice_before_rookie_draft',
    format: 'devy',
    league: { name: 'Cream City', sport: 'NBA', season: 2026 },
    check: { canPromote: true, rosterLegal: true, underPromotionCap: true },
    dispatch: { delivered: 1, suppressed: 0, failed: 0 },
  })
})

describe('telling a manager his prospect is in the pros', () => {
  it('ready to promote: says so and links straight to his Promote button', async () => {
    expect(await run()).toEqual({ sent: 1, errors: [] })
    expect(h.sent).toHaveLength(1)
    expect(h.sent[0]).toMatchObject({
      userIds: ['ann'], category: 'league_announcements', leagueId: 'lg', type: 'devy_promotion_ready',
      title: 'Cooper Flagg is ready to promote',
      body: 'Cooper Flagg is in the NBA. Promote him to your roster in Cream City.',
      actionHref: '/league/lg?view=devy&promote=r1', actionLabel: 'Promote',
    })
  })

  it('once per player: a rerun, two runs at once and a spot opening later send nothing more', async () => {
    h.check = { canPromote: false, rosterLegal: false, underPromotionCap: true }
    await Promise.all([run(), run()])
    await run()
    h.check = { canPromote: true, rosterLegal: true, underPromotionCap: true }
    await run()
    expect(h.sent).toHaveLength(1)
  })

  it('a full roster: says a spot is needed and links to the roster', async () => {
    h.check = { canPromote: false, rosterLegal: false, underPromotionCap: true }
    await run()
    expect(h.sent[0]).toMatchObject({
      title: 'Cooper Flagg needs a roster spot',
      body: 'Cooper Flagg is in the NBA, but your roster in Cream City is full. Open a spot, then promote him.',
      actionHref: '/league/lg?view=team',
    })
  })

  it('the yearly limit is not called a full roster', async () => {
    h.check = { canPromote: false, rosterLegal: true, underPromotionCap: false }
    await run()
    expect(h.sent[0]).toMatchObject({ type: 'devy_promotion_limit', title: 'Cooper Flagg is in the NBA' })
    expect(h.sent[0]!.body).toMatch(/used its promotions for this year/)
  })

  it('automatic promotion: he has joined the roster, said once, and nobody is asked to promote him', async () => {
    h.timing = 'immediate_after_pro_draft'
    h.rights = [right({ state: 'PROMOTED_TO_PRO' })]
    await run(['r1'])
    await run(['r1'])
    expect(h.sent).toHaveLength(1)
    expect(h.sent[0]).toMatchObject({ title: 'Cooper Flagg joined your roster', actionHref: '/league/lg?view=team' })
    expect(h.sent[0]!.body).toBe('Cooper Flagg is in the NBA, so he moved from your devy spots to your roster in Cream City.')
  })

  it('automatic promotion held back by a full roster: told why, then told when he joins', async () => {
    h.timing = 'immediate_after_pro_draft'
    h.check = { canPromote: false, rosterLegal: false, underPromotionCap: true }
    await run()
    expect(h.sent[0]!.body).toBe('Cooper Flagg is in the NBA, but your roster in Cream City is full. Open a spot and he joins on his own.')
    h.rights = [right({ state: 'PROMOTED_TO_PRO' })]
    await run(['r1'])
    expect(h.sent.map((s) => s.type)).toEqual(['devy_promotion_full', 'devy_promotion_joined'])
  })

  it('a league that promotes at its new year says when, not "promote him"', async () => {
    h.timing = 'rollover'
    h.rights = [right({ seasonYear: 2027 })]
    await run()
    expect(h.sent[0]).toMatchObject({ type: 'devy_promotion_new_year', body: 'He joins your roster when Cream City starts its new season.' })
  })

  it('a player his manager promoted by hand is no news', async () => {
    h.rights = [right({ state: 'PROMOTED_TO_PRO' })]
    expect(await run()).toEqual({ sent: 0, errors: [] })
    expect(h.sent).toEqual([])
  })

  it('no pro player matched yet (or the match was reversed): nothing to say', async () => {
    h.rights = [right({ promotedProPlayerId: null })]
    await run()
    expect(h.sent).toEqual([])
  })

  it('co-owners hear it too, each in their own language; an unanswered or ended invitation does not', async () => {
    h.invited = [
      { rosterId: 'team-a', userId: 'bo', acceptedAt: NOW },
      { rosterId: 'team-a', userId: 'cy', acceptedAt: NOW }, // accepted once, no longer a co-owner
      { rosterId: 'team-a', userId: 'dee', acceptedAt: null },
    ]
    h.stillCoOwner = new Set(['team-a:bo'])
    h.languages = { bo: 'es' }
    expect(await run()).toEqual({ sent: 1, errors: [] })
    expect(h.sent.map((s) => [s.userIds, s.title])).toEqual([
      [['ann'], 'Cooper Flagg is ready to promote'],
      [['bo'], 'Cooper Flagg está listo para subir'],
    ])
  })

  it('a hosted seat is addressed to the person who claimed it; an open seat to nobody', async () => {
    h.rosters = { 'team-a': { platformUserId: 'open-slot-lg-1', managerUserId: 'bo' }, 'team-b': { platformUserId: 'open-slot-lg-2', managerUserId: null }, 'team-c': { platformUserId: 'orphan-9', managerUserId: null } }
    h.rights = [right(), right({ id: 'r2', rosterId: 'team-b' }), right({ id: 'r3', rosterId: 'team-c' })]
    await run()
    expect(h.sent.map((s) => s.userIds)).toEqual([['bo']])
    // Unclaimed seats are not used up: whoever takes the team over is still told.
    expect([...h.claims]).toEqual(['devy-promotion-notice:r1:waiting'])
  })

  it('Campus to Canton: every notice opens My Team, where he is promoted, and none says "devy"', async () => {
    h.format = 'c2c'
    for (const check of [
      { canPromote: true, rosterLegal: true, underPromotionCap: true },
      { canPromote: false, rosterLegal: false, underPromotionCap: true },
      { canPromote: false, rosterLegal: true, underPromotionCap: false },
    ]) {
      h.check = check
      h.claims.clear()
      await run()
    }
    h.timing = 'rollover'
    h.rights = [right({ seasonYear: 2027 })]
    h.claims.clear()
    await run()
    h.rights = [right({ state: 'PROMOTED_TO_PRO' })]
    await run(['r1'])
    expect(h.sent.map((s) => s.type.replace('devy_promotion_', ''))).toEqual(['ready', 'full', 'limit', 'new_year', 'joined'])
    for (const s of h.sent) {
      expect(s.actionHref).toBe('/league/lg?view=team')
      expect(`${s.title} ${s.body} ${s.actionLabel}`).not.toMatch(/devy/i)
    }
  })

  it('football reads NFL', async () => {
    h.league = { name: 'Peach', sport: 'NFL', season: 2026 }
    await run()
    expect(h.sent[0]!.body).toBe('Cooper Flagg is in the NFL. Promote him to your roster in Peach.')
  })

  it('a send that fails is reported and tried again; one the reader switched off is not', async () => {
    h.dispatch = { delivered: 0, suppressed: 0, failed: 1 }
    expect(await run()).toMatchObject({ sent: 0, errors: [expect.stringContaining('r1')] })
    h.dispatch = { delivered: 0, suppressed: 1, failed: 0 }
    expect(await run()).toEqual({ sent: 1, errors: [] })
    await run()
    expect(h.sent).toHaveLength(2)
  })
})
