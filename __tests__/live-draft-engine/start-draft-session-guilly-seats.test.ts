// @vitest-environment node
/**
 * A draft started by hand sizes a Guilly league's seats first (2026-12-15).
 *
 * Only the scheduled start did. A commissioner pressing Start in week 10 kept every open seat, more than the
 * weeks left can chop, and the season finished with several teams standing. `startDraftSession` now runs the
 * same preparation, with one rule the scheduled start does not need: a person asked for this draft, so nothing
 * the preparation does or throws may stop it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/draft-room', () => ({ getManagerColorBySeed: () => '#ffffff' }))
const db = vi.hoisted(() => ({
  league: vi.fn(), session: vi.fn(), claim: vi.fn(), start: vi.fn(), emit: vi.fn(), keeperWindow: vi.fn(), prepare: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    draftSession: { findFirst: db.session, updateMany: db.claim },
    league: { findUnique: db.league },
    keeperSelectionSession: { findFirst: db.keeperWindow },
    leagueSettings: { findUnique: vi.fn(async () => ({ aiAutoPick: false, cpuAutoPick: true, playerPool: 'all', alphabeticalSort: false })) },
  },
}))
vi.mock('@/lib/guillotine/lateStartSeats', () => ({ prepareGuillotineSeatsForManualStart: db.prepare }))
// The Survivor cast check reads tables this file does not fake; it is not what is under test.
vi.mock('@/lib/survivor/survivorDraftStartReadiness', () => ({ getSurvivorDraftStartReadiness: vi.fn(async () => ({ ready: true })) }))
vi.mock('@/lib/draft-archive/events', () => ({ recordArchiveEvent: vi.fn(), updateSessionWithArchive: db.start }))
vi.mock('@/lib/league/league-roster-draft-gate', () => ({ isLeagueRosterDraftReady: vi.fn(async () => true) }))
vi.mock('@/lib/draft-defaults/DraftRoomConfigResolver', () => ({ getDraftConfigForLeague: vi.fn(async () => ({ timer_seconds: 90 })) }))
vi.mock('@/lib/draft-defaults/DraftUISettingsResolver', () => ({ getDraftUISettingsForLeague: vi.fn(async () => ({ timerMode: 'none' })) }))
vi.mock('@/lib/events', () => ({ EVENT: { DRAFT_STARTED: 'draft.started' }, getPlatformEvents: () => ({ emit: db.emit }) }))
vi.mock('@/server/services/leagueLifecycleService', () => ({ ensureDraftingLifecycleForActiveSession: vi.fn(), applyDraftingLifecycleOnDraftResetInTransaction: vi.fn(), applyPostDraftLifecycleInTransaction: vi.fn() }))
import { startDraftSession } from '@/lib/live-draft-engine/DraftSessionService'

const order = (n: number) => Array.from({ length: n }, (_, i) => ({ slot: i + 1, rosterId: `r${i + 1}`, displayName: `Team ${i + 1}` }))
const session = { id: 'd', leagueId: 'l', status: 'pre_draft', draftType: 'snake', teamCount: 4, rounds: 2, version: 7, slotOrder: order(4) }
const GUILLY = { settings: {}, guillotineMode: true, leagueVariant: 'guillotine', survivorMode: false }
const REDRAFT = { settings: {}, guillotineMode: false, leagueVariant: null, survivorMode: false }

/** How many times one start reads the draft session when no seat preparation runs (other steps read it too). */
async function sessionReadsOfAPlainStart(): Promise<number> {
  db.league.mockResolvedValue(REDRAFT)
  expect(await startDraftSession('l')).toEqual({ ok: true })
  const reads = db.session.mock.calls.length
  expect(reads).toBeGreaterThan(0)
  expect(db.prepare).not.toHaveBeenCalled()
  db.session.mockClear()
  db.claim.mockClear()
  db.start.mockClear()
  db.league.mockResolvedValue(GUILLY)
  return reads
}

describe('startDraftSession prepares a Guilly league’s seats', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.league.mockResolvedValue(GUILLY)
    db.session.mockResolvedValue(session)
    db.claim.mockResolvedValue({ count: 1 })
    db.keeperWindow.mockResolvedValue(null)
    db.start.mockResolvedValue({})
    db.prepare.mockResolvedValue({ removed: 0, seats: 4 })
  })

  it('🛑 runs the seat preparation before it claims the session, and starts', async () => {
    expect(await startDraftSession('l')).toEqual({ ok: true })
    expect(db.prepare).toHaveBeenCalledOnce()
    expect(db.prepare.mock.calls[0][0]).toBe('l')
    expect(db.prepare.mock.invocationCallOrder[0]).toBeLessThan(db.claim.mock.invocationCallOrder[0])
    expect(db.start.mock.calls[0][1]).toMatchObject({ status: 'in_progress' })
  })

  it('starts on the board as it stands after seats were removed', async () => {
    const plainReads = await sessionReadsOfAPlainStart()
    // Removing a seat rewrites the stored session; every read after it sees the smaller board.
    let stored: Record<string, unknown> = session
    db.session.mockImplementation(async () => stored)
    db.prepare.mockImplementation(async () => {
      stored = { ...session, teamCount: 3, slotOrder: order(3), version: 9 }
      return { removed: 1, seats: 3 }
    })
    expect(await startDraftSession('l')).toEqual({ ok: true })
    expect(db.session).toHaveBeenCalledTimes(plainReads + 1)
    expect(db.claim.mock.calls[0][0].where).toEqual({ id: 'd', status: 'pre_draft', version: 9 })
    expect(db.start.mock.calls[0][0]).toMatchObject({ teamCount: 3, version: 9 })
    expect(db.start.mock.calls[0][4]).toBe(10)
  })

  it('does not read the session again when no seat was removed', async () => {
    const plainReads = await sessionReadsOfAPlainStart()
    expect(await startDraftSession('l')).toEqual({ ok: true })
    expect(db.prepare).toHaveBeenCalledOnce()
    expect(db.session).toHaveBeenCalledTimes(plainReads)
    expect(db.claim.mock.calls[0][0].where).toEqual({ id: 'd', status: 'pre_draft', version: 7 })
  })

  it('🛑 starts the draft anyway when the preparation throws, and logs it', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    db.prepare.mockRejectedValue(new Error('seat tables unavailable'))
    expect(await startDraftSession('l')).toEqual({ ok: true })
    expect(db.claim).toHaveBeenCalledOnce()
    expect(db.start.mock.calls[0][1]).toMatchObject({ status: 'in_progress' })
    expect(logged.mock.calls.some((call) => String(call[0]).includes('Guilly seat preparation failed'))).toBe(true)
    logged.mockRestore()
  })

  it('starts when the preparation has nothing to say (a league it does not size)', async () => {
    db.prepare.mockResolvedValue(null)
    expect(await startDraftSession('l')).toEqual({ ok: true })
    expect(db.claim.mock.calls[0][0].where).toEqual({ id: 'd', status: 'pre_draft', version: 7 })
  })

  it('removes no seat for a draft that is refused: the preparation runs only once the start is going ahead', async () => {
    db.keeperWindow.mockResolvedValue({ id: 'window' })
    expect(await startDraftSession('l')).toMatchObject({ ok: false, reason: 'KEEPERS_STILL_OPEN' })
    expect(db.prepare).not.toHaveBeenCalled()
    db.keeperWindow.mockResolvedValue(null)
    db.session.mockResolvedValue({ ...session, status: 'in_progress' })
    expect(await startDraftSession('l')).toEqual({ ok: false, reason: 'session_not_ready' })
    expect(db.prepare).not.toHaveBeenCalled()
  })

  it('reports not ready, without claiming, when another start took the session while seats were removed', async () => {
    let stored: Record<string, unknown> = session
    db.session.mockImplementation(async () => stored)
    db.prepare.mockImplementation(async () => {
      stored = { ...session, status: 'in_progress' }
      return { removed: 2, seats: 2 }
    })
    expect(await startDraftSession('l')).toEqual({ ok: false, reason: 'session_not_ready' })
    expect(db.claim).not.toHaveBeenCalled()
  })

  it.each([
    ['a mock draft', { sessionKind: 'mock' }],
    ['a board mirrored from Sleeper', { sleeperDraftId: 'sleeper-1' }],
  ])('[control] %s in a Guilly league resizes nothing', async (_name, extra) => {
    db.session.mockResolvedValue({ ...session, ...extra })
    expect(await startDraftSession('l')).toEqual({ ok: true })
    expect(db.prepare).not.toHaveBeenCalled()
  })

  it.each([
    ['a redraft league', REDRAFT],
    ['a dynasty league', { settings: {}, guillotineMode: null, leagueVariant: 'dynasty', survivorMode: null }],
    ['a Survivor league that carries the Guilly flag', { settings: {}, guillotineMode: true, leagueVariant: 'guillotine', survivorMode: true }],
    ['a league row that cannot be read', null],
  ])('[control] does nothing extra for %s', async (_name, league) => {
    db.league.mockResolvedValue(league)
    expect(await startDraftSession('l')).toEqual({ ok: true })
    expect(db.prepare).not.toHaveBeenCalled()
    expect(db.claim.mock.calls[0][0].where).toEqual({ id: 'd', status: 'pre_draft', version: 7 })
  })
})
