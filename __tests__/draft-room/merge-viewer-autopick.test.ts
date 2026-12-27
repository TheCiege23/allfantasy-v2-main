import { describe, expect, it } from 'vitest'
import { mergeDraftSessionSnapshot } from '@/lib/draft-room/mergeDraftSessionSnapshot'
import type { DraftSessionSnapshot } from '@/lib/live-draft-engine/types'

/**
 * A missed clock turns the viewer's "Auto-pick me" on from the server. Seen live on 2026-11-25: the
 * seat read AUTO while the room still held `viewerAutopick.enabled: false`.
 */
const off = { enabled: false, mode: 'standard' as const, isProEligible: true, updatedAt: null }
const on = { enabled: true, mode: 'standard' as const, isProEligible: true, updatedAt: '2026-11-25T14:08:38.000Z' }

function session(overrides: Partial<DraftSessionSnapshot> = {}): DraftSessionSnapshot {
  return {
    id: 'sess-1',
    leagueId: 'lg-1',
    status: 'in_progress',
    draftType: 'snake',
    rounds: 3,
    teamCount: 2,
    thirdRoundReversal: false,
    onClockTradeTimerBehavior: 'inherit_remaining',
    inDraftPlayerTradesEnabled: false,
    customRankingsEnabled: false,
    timerSeconds: 60,
    timerEndAt: null,
    pausedRemainingSeconds: null,
    slotOrder: [
      { slot: 1, rosterId: 'roster-1', displayName: 'Team 1' },
      { slot: 2, rosterId: 'roster-2', displayName: 'Team 2' },
    ],
    tradedPicks: [],
    version: 1,
    picks: [],
    currentPick: { overall: 1, round: 1, slot: 1, rosterId: 'roster-1', displayName: 'Team 1', pickLabel: '1.01' },
    timer: { status: 'running', remainingSeconds: 55, timerEndAt: null },
    updatedAt: '2026-01-01T00:00:00Z',
    viewerAutopick: off,
    ...overrides,
  } as DraftSessionSnapshot
}

describe('mergeDraftSessionSnapshot — viewerAutopick', () => {
  it('applies a change that arrives with no change to the board', () => {
    const prev = session()
    const merged = mergeDraftSessionSnapshot(prev, session({ viewerAutopick: on }))!
    expect(merged.viewerAutopick).toEqual(on)
  })

  it('returns the same object when the incoming value only looks new', () => {
    const prev = session()
    expect(mergeDraftSessionSnapshot(prev, session({ viewerAutopick: { ...off } }))).toBe(prev)
  })

  it('keeps the known value when a snapshot carries none for this viewer', () => {
    const prev = session({ viewerAutopick: on })
    expect(mergeDraftSessionSnapshot(prev, session({ viewerAutopick: null }))!.viewerAutopick).toEqual(on)
    // The same on a snapshot that also moves the board, where the incoming one is taken whole.
    const moved = { version: 2, updatedAt: '2026-01-01T00:01:00Z', currentPick: { overall: 2, round: 1, slot: 2, rosterId: 'roster-2', displayName: 'Team 2', pickLabel: '1.02' } }
    expect(mergeDraftSessionSnapshot(prev, session({ ...moved, viewerAutopick: null }))!.viewerAutopick).toEqual(on)
    expect(mergeDraftSessionSnapshot(prev, session({ ...moved, viewerAutopick: undefined }))!.viewerAutopick).toEqual(on)
  })
})

/**
 * Soft pause (2026-12-27). The server answers "stopped, 47 seconds left, no deadline". The room took "no deadline" for
 * a missing clock, put the old one back, and went on counting down.
 */
describe('mergeDraftSessionSnapshot — a clock the commissioner stopped', () => {
  const deadline = '2026-01-01T00:01:00.000Z'
  const running = { timerEndAt: deadline, timer: { status: 'running' as const, remainingSeconds: 47, timerEndAt: deadline } }
  const stopped = { timerEndAt: null, version: 2, updatedAt: '2026-01-01T00:00:10Z', timer: { status: 'paused' as const, remainingSeconds: 47, timerEndAt: null, pauseReason: 'soft_pause' as const } }

  it('replaces the running clock, and the old deadline does not come back', () => {
    const merged = mergeDraftSessionSnapshot(session(running), session(stopped))!
    expect(merged.timerEndAt).toBeNull()
    expect(merged.timer).toMatchObject({ status: 'paused', remainingSeconds: 47, pauseReason: 'soft_pause' })
    // Nor on the poll after it, which brings nothing new.
    const again = mergeDraftSessionSnapshot(merged, session(stopped))!
    expect(again.timerEndAt).toBeNull()
    expect(again.timer?.status).toBe('paused')
  })

  it('starts again when the server sends a deadline', () => {
    const merged = mergeDraftSessionSnapshot(session(stopped), session({ ...running, version: 3, updatedAt: '2026-01-01T00:00:20Z' }))!
    expect(merged.timer?.status).toBe('running')
    expect(merged.timerEndAt).toBe(deadline)
  })

  it('[control] a snapshot with no clock at all still keeps the one the room has', () => {
    const merged = mergeDraftSessionSnapshot(session(running), session({ version: 2, updatedAt: '2026-01-01T00:00:10Z', timerEndAt: null, timer: { status: 'none', remainingSeconds: null, timerEndAt: null } }))!
    expect(merged.timerEndAt).toBe(deadline)
  })
})
