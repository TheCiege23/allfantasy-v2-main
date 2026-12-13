/**
 * The trade panel drops in-flight Chimmy reviews whenever this key changes, so it must change when
 * the board moves and ONLY then. It used to include `session.updatedAt`, which every session write
 * bumps; opening the draft room is one such write, so one manager loading the room threw away every
 * other manager's trade review.
 */
import { describe, expect, it } from 'vitest'
import { tradeDraftStateFingerprint } from '@/components/app/draft-room/tradeDraftStateFingerprint'

const base = {
  version: 7,
  picks: [{ overall: 1 }, { overall: 2 }],
  tradedPicks: [{ round: 2 }],
  updatedAt: '2026-12-12T20:00:00.000Z',
}

describe('tradeDraftStateFingerprint', () => {
  it('does not change for a write that leaves the board alone', () => {
    const before = tradeDraftStateFingerprint(base, 3)
    const afterPageLoad = tradeDraftStateFingerprint({ ...base, updatedAt: '2026-12-12T20:00:05.000Z' }, 3)
    expect(afterPageLoad).toBe(before)
  })

  it('changes when the board moves', () => {
    const before = tradeDraftStateFingerprint(base, 3)
    expect(tradeDraftStateFingerprint({ ...base, version: 8 }, 3)).not.toBe(before)
    expect(tradeDraftStateFingerprint({ ...base, picks: [...base.picks, { overall: 3 }] }, 3)).not.toBe(before)
    expect(tradeDraftStateFingerprint({ ...base, tradedPicks: [...base.tradedPicks, { round: 3 }] }, 3)).not.toBe(before)
    expect(tradeDraftStateFingerprint(base, 4)).not.toBe(before)
  })

  it('is empty with no session and tolerates a missing traded-pick list or clock', () => {
    expect(tradeDraftStateFingerprint(null, 3)).toBe('')
    expect(tradeDraftStateFingerprint({ ...base, tradedPicks: null }, null)).toBe('7-2-0')
  })
})
