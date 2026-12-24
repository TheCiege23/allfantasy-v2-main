/**
 * The night pause ("timer off from 10 PM to 8 AM"): the pick clock is frozen inside the window and put
 * back when it ends, while managers may still pick.
 *
 * Until 2026-12-23 `reconcileOvernightDraftTimerForLeague` was mocked in every suite that reached it, so
 * its clock arithmetic had no test at all. Two defects lived there:
 *  - a clock frozen at 0 seconds came back with NO deadline, so the draft stopped on that team for good;
 *  - a pick made during the window kept the previous manager's frozen seconds (the pick-side half is
 *    in expired-autopick.transaction.test.ts, which runs the real `submitPick`).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const hm = vi.hoisted(() => ({
  sessionFindFirst: vi.fn(),
  updateSessionWithArchive: vi.fn(),
  ui: vi.fn(),
  tournament: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: { draftSession: { findFirst: hm.sessionFindFirst } } }))
vi.mock('@/lib/draft-archive/events', () => ({ updateSessionWithArchive: hm.updateSessionWithArchive, recordArchiveEvent: vi.fn() }))
vi.mock('@/lib/tournament/seasonDraftRuntime', () => ({ loadSeasonDraftContext: vi.fn(async () => null) }))
vi.mock('@/lib/tournament/seasonDraftMutationGate', () => ({ isSeasonTournamentDraft: hm.tournament, SEASON_DRAFT_MUTATION_BLOCKED: 'frozen' }))
vi.mock('@/lib/draft-defaults/DraftUISettingsResolver', () => ({ getDraftUISettingsForLeague: hm.ui }))
vi.mock('@/lib/draft-defaults/DraftVariantSettingsHub', () => ({ updateDraftConfigForLeague: vi.fn() }))

import { reconcileOvernightDraftTimerForLeague } from '@/lib/live-draft-engine/DraftSessionService'
import { isInsidePauseWindow, resolveOvernightClockWrite } from '@/lib/live-draft-engine/DraftTimerService'

const WINDOW = { start: '22:00', end: '08:00', timezone: 'America/New_York' }
/** 11:00 PM Eastern on 23 December: inside the window. */
const NIGHT = new Date('2026-12-24T04:00:00.000Z')
/** One second past 8:00 AM Eastern on 24 December: the window has ended. */
const MORNING = new Date('2026-12-24T13:00:01.000Z')
const EIGHT_HOURS = 8 * 60 * 60

const session = (over: Record<string, unknown> = {}) => ({
  id: 'ds', leagueId: 'L', status: 'in_progress', draftType: 'snake',
  timerEndAt: null as Date | null, overnightFrozenPickSeconds: null as number | null, ...over,
})
/** The data and archive event of the one write the reconciler made. */
const written = () => {
  expect(hm.updateSessionWithArchive).toHaveBeenCalledTimes(1)
  const [, data, event, details] = hm.updateSessionWithArchive.mock.calls[0]
  return { data: data as { overnightFrozenPickSeconds: number | null; timerEndAt: Date | null; version: unknown }, event, details }
}

beforeEach(() => {
  vi.clearAllMocks()
  hm.tournament.mockResolvedValue(false)
  hm.ui.mockResolvedValue({ timerMode: 'overnight_pause', slowDraftPauseWindow: WINDOW })
})

describe('the test clock is where the comments say it is', () => {
  it('11 PM Eastern is inside a 10 PM to 8 AM window and 8:00:01 AM is outside it', () => {
    expect(isInsidePauseWindow(NIGHT, WINDOW)).toBe(true)
    expect(isInsidePauseWindow(MORNING, WINDOW)).toBe(false)
  })
})

describe('resolveOvernightClockWrite', () => {
  it('freezes a running clock inside the window with the seconds it had left', () => {
    const timerEndAt = new Date(NIGHT.getTime() + 300_000)
    expect(resolveOvernightClockWrite({ insideWindow: true, frozenSeconds: null, timerEndAt, now: NIGHT })).toEqual({
      event: 'pause', overnightFrozenPickSeconds: 300, timerEndAt: null,
    })
  })

  it('freezes a clock that already ran out at zero', () => {
    const timerEndAt = new Date(NIGHT.getTime() - 40_000)
    expect(resolveOvernightClockWrite({ insideWindow: true, frozenSeconds: null, timerEndAt, now: NIGHT })).toMatchObject({
      event: 'pause', overnightFrozenPickSeconds: 0,
    })
  })

  it('changes nothing for a clock already frozen, an untimed draft, or a running clock outside the window', () => {
    const timerEndAt = new Date(NIGHT.getTime() + 300_000)
    expect(resolveOvernightClockWrite({ insideWindow: true, frozenSeconds: 120, timerEndAt: null, now: NIGHT })).toBeNull()
    expect(resolveOvernightClockWrite({ insideWindow: true, frozenSeconds: 120, timerEndAt, now: NIGHT })).toBeNull()
    expect(resolveOvernightClockWrite({ insideWindow: true, frozenSeconds: null, timerEndAt: null, now: NIGHT })).toBeNull()
    expect(resolveOvernightClockWrite({ insideWindow: false, frozenSeconds: null, timerEndAt, now: MORNING })).toBeNull()
    expect(resolveOvernightClockWrite({ insideWindow: false, frozenSeconds: undefined, timerEndAt: null, now: MORNING })).toBeNull()
  })

  it('puts a frozen clock back when the window ends, counting from now', () => {
    expect(resolveOvernightClockWrite({ insideWindow: false, frozenSeconds: 300, timerEndAt: null, now: MORNING })).toEqual({
      event: 'resume', overnightFrozenPickSeconds: null, timerEndAt: new Date(MORNING.getTime() + 300_000),
    })
  })

  it('brings a clock frozen at zero back EXPIRED, not untimed: a deadline of now, never null', () => {
    const write = resolveOvernightClockWrite({ insideWindow: false, frozenSeconds: 0, timerEndAt: null, now: MORNING })
    expect(write).toEqual({ event: 'resume', overnightFrozenPickSeconds: null, timerEndAt: MORNING })
    // A negative value (a bad row) is read as zero, not as a deadline in the past by that many seconds.
    expect(resolveOvernightClockWrite({ insideWindow: false, frozenSeconds: -5, timerEndAt: null, now: MORNING })?.timerEndAt).toEqual(MORNING)
  })
})

describe('reconcileOvernightDraftTimerForLeague', () => {
  it('freezes the running clock on the first pass inside the window', async () => {
    hm.sessionFindFirst.mockResolvedValue(session({ timerEndAt: new Date(NIGHT.getTime() + 300_000) }))
    await reconcileOvernightDraftTimerForLeague('L', NIGHT)
    const w = written()
    expect(w.data).toMatchObject({ overnightFrozenPickSeconds: 300, timerEndAt: null, version: { increment: 1 } })
    expect(w.event).toBe('pause')
    expect(w.details).toEqual({ overnight: true })
  })

  it('leaves a frozen clock alone for the rest of the night', async () => {
    hm.sessionFindFirst.mockResolvedValue(session({ overnightFrozenPickSeconds: 300 }))
    await reconcileOvernightDraftTimerForLeague('L', NIGHT)
    expect(hm.updateSessionWithArchive).not.toHaveBeenCalled()
  })

  it('restores the frozen seconds when the window ends', async () => {
    hm.sessionFindFirst.mockResolvedValue(session({ overnightFrozenPickSeconds: 300 }))
    await reconcileOvernightDraftTimerForLeague('L', MORNING)
    const w = written()
    expect(w.data.overnightFrozenPickSeconds).toBeNull()
    expect(w.data.timerEndAt).toEqual(new Date(MORNING.getTime() + 300_000))
    expect(w.event).toBe('resume')
  })

  it('a clock that ran out just before the window comes back expired in the morning, so the tick can pick', async () => {
    hm.sessionFindFirst.mockResolvedValue(session({ overnightFrozenPickSeconds: 0 }))
    await reconcileOvernightDraftTimerForLeague('L', MORNING)
    const w = written()
    // It was `null`: no deadline, an untimed session, and nothing ever auto-picked for that team.
    expect(w.data.timerEndAt).toBeInstanceOf(Date)
    expect(w.data.timerEndAt).toEqual(MORNING)
    expect(w.data.overnightFrozenPickSeconds).toBeNull()
  })

  it('does the same when the commissioner switches the night pause off while a clock is frozen at zero', async () => {
    hm.ui.mockResolvedValue({ timerMode: 'per_pick', slowDraftPauseWindow: null })
    hm.sessionFindFirst.mockResolvedValue(session({ overnightFrozenPickSeconds: 0 }))
    await reconcileOvernightDraftTimerForLeague('L', NIGHT)
    expect(written().data.timerEndAt).toEqual(NIGHT)
  })

  it('a pick made during the night gets the next manager their own full clock in the morning', async () => {
    // What submitPick writes for the next manager at 11 PM: a fresh 8-hour clock and NO frozen value.
    hm.sessionFindFirst.mockResolvedValue(session({ timerEndAt: new Date(NIGHT.getTime() + EIGHT_HOURS * 1000) }))
    // The minute tick, 60 seconds later, freezes that fresh clock.
    const tick = new Date(NIGHT.getTime() + 60_000)
    await reconcileOvernightDraftTimerForLeague('L', tick)
    const frozen = written().data.overnightFrozenPickSeconds as number
    expect(frozen).toBe(EIGHT_HOURS - 60)

    hm.updateSessionWithArchive.mockClear()
    hm.sessionFindFirst.mockResolvedValue(session({ overnightFrozenPickSeconds: frozen }))
    await reconcileOvernightDraftTimerForLeague('L', MORNING)
    const deadline = written().data.timerEndAt as Date
    expect((deadline.getTime() - MORNING.getTime()) / 1000).toBe(EIGHT_HOURS - 60)
  })

  it.each([
    ['a paused draft', { status: 'paused' }],
    ['a draft not started', { status: 'pre_draft' }],
    ['an auction, whose clock is a bid timer', { draftType: 'auction' }],
  ])('never touches %s', async (_name, over) => {
    hm.sessionFindFirst.mockResolvedValue(session({ timerEndAt: new Date(NIGHT.getTime() + 300_000), ...over }))
    await reconcileOvernightDraftTimerForLeague('L', NIGHT)
    expect(hm.updateSessionWithArchive).not.toHaveBeenCalled()
  })

  it('never touches a tournament season draft or a league with no draft', async () => {
    hm.tournament.mockResolvedValue(true)
    hm.sessionFindFirst.mockResolvedValue(session({ timerEndAt: new Date(NIGHT.getTime() + 300_000) }))
    await reconcileOvernightDraftTimerForLeague('L', NIGHT)
    hm.tournament.mockResolvedValue(false)
    hm.sessionFindFirst.mockResolvedValue(null)
    await reconcileOvernightDraftTimerForLeague('L', NIGHT)
    expect(hm.updateSessionWithArchive).not.toHaveBeenCalled()
  })
})
