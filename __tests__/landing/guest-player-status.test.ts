import { describe, expect, it } from 'vitest'
import { toGuestPlayerStatus } from '@/lib/landing/guestPlayerStatus'

const player = { id: 'p1', name: 'Marcus Vale', sport: 'NBA', position: 'G', team: 'BOS' }
const reportedAt = new Date('2026-12-03T23:41:00Z')

describe('guest "Is he playing?" answer', () => {
  it('a sport with no injury feed says "unknown", never "no report" — even when a row exists', () => {
    const r = toGuestPlayerStatus({
      player: { ...player, sport: 'NCAAB' },
      sourceAvailable: false,
      fact: { status: 'Out', type: 'Ankle', reportedAt, stale: false },
    })
    expect(r.status.kind).toBe('unknown')
    expect(r.status.designation).toBeNull()
  })

  it('namesakes on the report that his team and position cannot split are "unclear", never "none"', () => {
    // "None" would say he is fine when one of the namesakes, possibly him, is not.
    expect(toGuestPlayerStatus({ player, sourceAvailable: true, fact: undefined, ambiguous: true }).status).toEqual({
      kind: 'unclear',
      designation: null,
      detail: null,
      reportedAt: null,
    })
    // No feed for the sport still says that first: there is nothing to be unclear about.
    expect(toGuestPlayerStatus({ player, sourceAvailable: false, fact: undefined, ambiguous: true }).status.kind).toBe('unknown')
  })

  it('a covered sport with no row is "none"', () => {
    expect(toGuestPlayerStatus({ player, sourceAvailable: true, fact: undefined }).status.kind).toBe('none')
  })

  it('a STALE "Out" is "none": an old word is not shown as current', () => {
    const r = toGuestPlayerStatus({ player, sourceAvailable: true, fact: { status: 'Out', type: 'Knee', reportedAt, stale: true } })
    expect(r.status).toEqual({ kind: 'none', designation: null, detail: null, reportedAt: null })
  })

  it('a fresh "Out" carries the word, the reason and the report time', () => {
    const r = toGuestPlayerStatus({ player, sourceAvailable: true, fact: { status: 'Out', type: 'Ankle', reportedAt, stale: false } })
    expect(r.status).toEqual({ kind: 'out', designation: 'Out', detail: 'Ankle', reportedAt: reportedAt.toISOString() })
  })

  it('uses the roster board vocabulary: Day-To-Day is questionable, 60-day IL is ir', () => {
    const q = toGuestPlayerStatus({ player, sourceAvailable: true, fact: { status: 'Day-To-Day', type: null, reportedAt, stale: false } })
    const ir = toGuestPlayerStatus({ player, sourceAvailable: true, fact: { status: '60-day IL', type: null, reportedAt, stale: false } })
    expect(q.status.kind).toBe('questionable')
    expect(ir.status.kind).toBe('ir')
  })

  it('Probable and roster codes are not alerts', () => {
    for (const status of ['Probable', 'ACT', 'INACT']) {
      const r = toGuestPlayerStatus({ player, sourceAvailable: true, fact: { status, type: null, reportedAt, stale: false } })
      expect(r.status.kind, status).toBe('none')
    }
  })
})
