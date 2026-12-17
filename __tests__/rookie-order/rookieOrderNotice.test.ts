import { describe, expect, it } from 'vitest'
import { rookieOrderNoticeChanges } from '@/lib/rookie-order/rookieOrderNotice'

const worst = { mode: 'worst_to_first', enabled: true }
const ball = { mode: 'nba_lottery', enabled: true }
const FIELD = 'Rookie Draft Order Mode'

/** A league whose saved order is `saved`, with the live rookie order on. */
const live = (saved: object, nonPlayoff?: string) => ({
  rookie_draft_order: { ...saved, live: { enabled: true, ...(nonPlayoff ? { config: { nonPlayoff } } : {}) } },
})
const changes = (settings: unknown, before: typeof worst, after: typeof worst, configMethod: string | null = 'max_pf') =>
  rookieOrderNoticeChanges({ configMethod, settings, before, after })

describe('the rookie order chat note names the order the draft is seated from', () => {
  it('🛑 leaving the ball lottery in a live-order league names the live order, not Worst to First', () => {
    expect(changes(live(ball, 'reverse_max_pf'), ball, worst)).toEqual([
      { field: FIELD, oldValue: 'NBA-style Ball Lottery', newValue: 'Live Rookie Order (lowest max PF first, then playoff teams)' },
    ])
  })

  it('says who picks first for each live-order setting', () => {
    const named = (nonPlayoff?: string) => changes(live(ball, nonPlayoff), ball, worst)[0]?.newValue
    expect(named('reverse_points_for')).toBe('Live Rookie Order (lowest points for first, then playoff teams)')
    expect(named('reverse_record')).toBe('Live Rookie Order (worst record first, then playoff teams)')
    // The live order's own default when nothing is stored.
    expect(named()).toBe('Live Rookie Order (lowest max PF first, then playoff teams)')
  })

  it('choosing the ball lottery over a live order names both', () => {
    expect(changes(live(worst), worst, ball)).toEqual([
      { field: FIELD, oldValue: 'Live Rookie Order (lowest max PF first, then playoff teams)', newValue: 'NBA-style Ball Lottery' },
    ])
  })

  it('says nothing when the live order or the weighted lottery still decides', () => {
    expect(changes(live(worst), worst, { mode: 'reverse_max_pf', enabled: true })).toEqual([])
    expect(changes(live(worst), worst, { ...worst, enabled: false })).toEqual([])
    expect(changes({ rookie_draft_order: worst }, worst, { mode: 'reverse_max_pf', enabled: true }, 'weighted_lottery')).toEqual([])
  })

  it('names the weighted lottery when that is what takes over', () => {
    expect(changes({ rookie_draft_order: ball }, ball, worst, 'weighted_lottery')).toEqual([
      { field: FIELD, oldValue: 'NBA-style Ball Lottery', newValue: 'Weighted lottery' },
    ])
  })

  it('a league without either keeps the note it had', () => {
    const settings = { rookie_draft_order: { ...ball, live: { enabled: false } } }
    expect(changes(settings, ball, worst)).toEqual([{ field: FIELD, oldValue: 'NBA-style Ball Lottery', newValue: 'Worst to First' }])
    expect(changes({}, worst, { mode: 'reverse_max_pf', enabled: false })).toEqual([
      { field: FIELD, oldValue: 'Worst to First', newValue: 'Reverse Max PF' },
      { field: 'Rookie Draft Auto-Order', oldValue: 'On', newValue: 'Off' },
    ])
    expect(changes({}, worst, worst)).toEqual([])
  })
})
