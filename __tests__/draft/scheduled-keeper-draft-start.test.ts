/**
 * A keeper league's draft (Pirate Keeper is stored as one) starts at its scheduled time when the
 * commissioner turned "Autostart Draft" on (2026-12-23). The switch was saved and nothing read it:
 * `leagueType: 'keeper'` was in neither the redraft, the dynasty nor the Survivor starter.
 *
 * The keeper deadline and the draft time are separate settings. While keepers are open the start is
 * refused and retried, so the draft begins on the first tick after keepers lock.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  due: vi.fn(), session: vi.fn(), finished: vi.fn(), pool: vi.fn(), prewarm: vi.fn(), start: vi.fn(), lock: vi.fn(),
  notifyStart: vi.fn(), buildOrder: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    leagueSettings: { findMany: m.due },
    draftSession: { findFirst: vi.fn((args: { where: { status?: string } }) => (args.where.status === 'completed' ? m.finished(args) : m.session(args))) },
  },
}))
vi.mock('@/lib/draft-notifications', () => ({ notifyDraftStartingSoon: m.notifyStart }))
vi.mock('@/lib/draft-room/ensureDraftPoolReady', () => ({ getDraftPoolReadiness: m.pool, triggerDraftPoolPrewarmBackground: m.prewarm }))
vi.mock('@/lib/live-draft-engine/DraftSessionService', () => ({ startDraftSession: m.start, buildSlotOrderForLeague: m.buildOrder }))
vi.mock('@/lib/draft/draftLock', () => ({ withControlLock: m.lock }))

import { startScheduledKeeperDrafts } from '@/lib/draft/startScheduledRedraftDrafts'

const NOW = new Date('2027-08-20T00:01:00Z')
const order = (n: number) => Array.from({ length: n }, (_, i) => ({ slot: i + 1, rosterId: `r${i + 1}`, displayName: `T${i + 1}` }))
const row = (league: Record<string, unknown> = {}, over: Record<string, unknown> = {}) => ({
  leagueId: 'keep-1',
  draftDateUtc: new Date('2027-08-20T00:00:00Z'),
  league: {
    platform: 'manual', settings: {}, sport: 'NFL', leagueType: 'keeper', isDynasty: false,
    survivorMode: false, guillotineMode: false, leagueVariant: null, ...league,
  },
  ...over,
})

beforeEach(() => {
  vi.resetAllMocks()
  m.due.mockResolvedValue([row()])
  m.session.mockResolvedValue({ status: 'pre_draft', sessionKind: 'live', sleeperDraftId: null, teamCount: 4, slotOrder: order(4) })
  m.finished.mockResolvedValue(null)
  m.pool.mockResolvedValue({ ready: true })
  m.start.mockResolvedValue({ ok: true })
  m.buildOrder.mockResolvedValue([])
  m.lock.mockImplementation(async (_id: string, action: () => Promise<unknown>) => ({ acquired: true, value: await action() }))
  m.notifyStart.mockResolvedValue(undefined)
})

describe('scheduled keeper draft start', () => {
  it('starts a due keeper draft whose commissioner turned Autostart on, through the Start-button path', async () => {
    expect(await startScheduledKeeperDrafts(NOW)).toMatchObject({ scanned: 1, started: 1, errors: [] })
    expect(m.start).toHaveBeenCalledOnce()
    expect(m.start).toHaveBeenCalledWith('keep-1')
    // startDraftSession owns the lifecycle alert; the scheduler must not duplicate it.
    expect(m.notifyStart).not.toHaveBeenCalled()
  })

  it('reads only leagues with Autostart on, a keeper type and a draft time in the last week', async () => {
    await startScheduledKeeperDrafts(NOW)
    const where = m.due.mock.calls[0][0].where
    expect(where.autostart).toBe(true)
    expect(where.draftDateUtc).toEqual({ lte: NOW, gte: expect.any(Date) })
    expect(NOW.getTime() - (where.draftDateUtc.gte as Date).getTime()).toBe(7 * 24 * 60 * 60 * 1000)
    expect(where.league.is.OR).toEqual([{ leagueType: { equals: 'keeper', mode: 'insensitive' } }])
  })

  it.each(['NFL', 'NBA', 'NHL', 'MLB', 'NCAAB', 'NCAAF', 'SOCCER'])('starts a due Pirate Keeper %s draft', async (sport) => {
    m.due.mockResolvedValue([row({ sport, leagueVariant: 'pirate' })])
    expect(await startScheduledKeeperDrafts(NOW)).toMatchObject({ scanned: 1, started: 1, errors: [] })
    expect(m.start).toHaveBeenCalledWith('keep-1')
  })

  it('waits while keepers are still open, names the reason, and starts on the tick after they lock', async () => {
    m.start.mockResolvedValue({ ok: false, reason: 'KEEPERS_STILL_OPEN', error: 'Keepers are still open. Lock keepers first, then start the draft.' })
    expect(await startScheduledKeeperDrafts(NOW)).toMatchObject({
      started: 0, skips: [{ leagueId: 'keep-1', reason: 'KEEPERS_STILL_OPEN' }], errors: [],
    })

    m.start.mockResolvedValue({ ok: true })
    expect(await startScheduledKeeperDrafts(new Date(NOW.getTime() + 60_000))).toMatchObject({ started: 1, skips: [] })
  })

  it('leaves imported, dynasty-flagged, Survivor and Guillotine keeper leagues alone', async () => {
    m.due.mockResolvedValue([
      row({ platform: 'sleeper' }), row({ isDynasty: true }), row({ survivorMode: true }), row({ leagueVariant: 'guillotine' }),
    ])
    expect(await startScheduledKeeperDrafts(NOW)).toMatchObject({ scanned: 0, started: 0 })
    expect(m.start).not.toHaveBeenCalled()
  })

  it('ignores a date that belonged to a draft already finished since: last season’s, not this one', async () => {
    m.finished.mockResolvedValue({ id: 'old-draft' })
    expect(await startScheduledKeeperDrafts(NOW)).toMatchObject({ started: 0, skipped: 1 })
    expect(m.start).not.toHaveBeenCalled()
  })

  it('does nothing for a draft already running, and waits with the reason while a seat is empty', async () => {
    m.session.mockResolvedValue({ status: 'in_progress', sessionKind: 'live', sleeperDraftId: null, teamCount: 4, slotOrder: order(4) })
    expect(await startScheduledKeeperDrafts(NOW)).toMatchObject({ started: 0, skips: [] })

    m.session.mockResolvedValue({ status: 'pre_draft', sessionKind: 'live', sleeperDraftId: null, teamCount: 4, slotOrder: [...order(3), { slot: 4, rosterId: 'placeholder-4' }] })
    expect(await startScheduledKeeperDrafts(NOW)).toMatchObject({ started: 0, skips: [{ leagueId: 'keep-1', reason: 'not_enough_teams' }] })
    expect(m.start).not.toHaveBeenCalled()
  })

  it('never starts a draft scheduled in the future', async () => {
    m.due.mockResolvedValue([row({}, { draftDateUtc: new Date('2027-08-21T00:00:00Z') })])
    expect(await startScheduledKeeperDrafts(NOW)).toMatchObject({ started: 0 })
    expect(m.start).not.toHaveBeenCalled()
  })
})
