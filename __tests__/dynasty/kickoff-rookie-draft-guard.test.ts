/**
 * A dynasty season does not start over a traded rookie pick no draft ever used (lib/redraft/offseason/
 * kickoffRookieDraftGuard.ts; dynasty walkthrough, 2026-12-01). At kickoff with no rookie draft, a traded pick for
 * that year gets a draft created — once — and the commissioner is told.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  league: { lifecycleMetadata: {} as Record<string, unknown>, userId: 'commish', name: 'Dynasty Den' },
  picks: [] as Array<{ originalRosterId: string; currentOwnerId: string | null }>,
  update: vi.fn(async (_a: unknown) => ({})),
  createNext: vi.fn(async (_l: string, _u: string): Promise<unknown> => ({ ok: true, sessionId: 'rookie-2027' })),
  notify: vi.fn(async (_a: unknown) => undefined),
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn(async () => m.league), update: m.update },
    futureDraftPick: { findMany: vi.fn(async () => m.picks) },
  },
}))
vi.mock('@/lib/live-draft-engine/createNextLeagueDraft', () => ({ createNextLeagueDraft: m.createNext }))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: m.notify }))

import {
  ROOKIE_DRAFT_KICKOFF_CREATED_METADATA_KEY,
  createRookieDraftForTradedPicksAtKickoff,
  tradedRookiePickCount,
} from '@/lib/redraft/offseason/kickoffRookieDraftGuard'

const input = { leagueId: 'L', season: { id: 'y2', season: 2027 }, actorUserId: 'system:week-roller', now: new Date('2027-09-09T12:00:00Z') }

beforeEach(() => {
  vi.clearAllMocks()
  m.league = { lifecycleMetadata: {}, userId: 'commish', name: 'Dynasty Den' }
  m.picks = [
    { originalRosterId: 'R1', currentOwnerId: 'R2' },
    { originalRosterId: 'R3', currentOwnerId: 'R3' },
  ]
  m.createNext.mockResolvedValue({ ok: true, sessionId: 'rookie-2027' })
})

describe('the kickoff guard', () => {
  it('counts only picks held by another team', async () => {
    expect(await tradedRookiePickCount('L', 2027)).toBe(1)
  })

  it('a traded pick: creates the draft, marks the season, tells the commissioner', async () => {
    expect(await createRookieDraftForTradedPicksAtKickoff(input)).toEqual({ action: 'created', sessionId: 'rookie-2027', tradedPicks: 1 })
    expect(m.createNext).toHaveBeenCalledWith('L', 'system:week-roller')
    const written = (m.update.mock.calls[0]![0] as { data: { lifecycleMetadata: Record<string, unknown> } }).data.lifecycleMetadata
    expect(written[ROOKIE_DRAFT_KICKOFF_CREATED_METADATA_KEY]).toMatchObject({ seasonId: 'y2', season: 2027, sessionId: 'rookie-2027', tradedPicks: 1 })
    expect(m.notify).toHaveBeenCalledWith(expect.objectContaining({ userIds: ['commish'], type: 'rookie_draft_created_at_kickoff' }))
  })

  it('no traded pick: nothing is created', async () => {
    m.picks = [{ originalRosterId: 'R1', currentOwnerId: 'R1' }]
    expect(await createRookieDraftForTradedPicksAtKickoff(input)).toEqual({ action: 'none', reason: 'no_traded_picks' })
    expect(m.createNext).not.toHaveBeenCalled()
  })

  it('once per season: a draft the commissioner deleted is not re-created', async () => {
    m.league.lifecycleMetadata = { [ROOKIE_DRAFT_KICKOFF_CREATED_METADATA_KEY]: { seasonId: 'y2' } }
    expect(await createRookieDraftForTradedPicksAtKickoff(input)).toEqual({ action: 'none', reason: 'already_created_once' })
    expect(m.createNext).not.toHaveBeenCalled()
  })

  it('a draft that cannot be created is reported, so the season starts as before', async () => {
    m.createNext.mockResolvedValue({ ok: false, code: 'NO_PRIOR_DRAFT', message: 'x' })
    expect(await createRookieDraftForTradedPicksAtKickoff(input)).toEqual({ action: 'failed', code: 'NO_PRIOR_DRAFT' })
    expect(m.update).not.toHaveBeenCalled()
  })
})
