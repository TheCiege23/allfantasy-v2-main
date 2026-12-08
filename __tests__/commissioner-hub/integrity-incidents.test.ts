import { describe, expect, it, vi } from 'vitest'
import { incidentWatermark, newPatternEvents, patternIncidentId } from '@/lib/integrity/patternIncidents'
import { reconcileFantraxTradeRows } from '@/lib/league-import/fantrax/readVerifiedTrades'

vi.mock('server-only', () => ({}))

function transfer(id: string, at: number) {
  return { id, at, player: id, from: 'a', to: 'b', kind: 'trade' as const }
}

describe('repeat integrity findings', () => {
  const first = [transfer('one', 100), transfer('two', 200), transfer('three', 300)]
  const watermark = incidentWatermark(first)
  it('preserves a reviewed case across retries and delayed old imports', () => {
    expect(newPatternEvents([...first, transfer('old', 270)], watermark, true)).toEqual([])
  })
  it('creates a single follow-up for new evidence and tracks it as the window rolls', () => {
    const fresh = transfer('four', 400)
    expect(newPatternEvents([...first, fresh], watermark, true)).toEqual([fresh])
    const next = incidentWatermark([fresh, first[2]], watermark)
    expect(patternIncidentId('key', next)).toBe(patternIncidentId('key', incidentWatermark([...first, fresh])))
    expect(patternIncidentId('key', next)).not.toBe(patternIncidentId('key', watermark))
    expect(newPatternEvents([first[2], fresh], next, true)).toEqual([])
  })
})

describe('Fantrax integrity evidence', () => {
  const sides = [{ id: 'team-a', platformUserId: 'a' }, { id: 'team-b', platformUserId: 'b' }]
  const base = { transactionId: 'fantrax-csv:trade', tradeDate: new Date('2026-11-10T00:00:00Z'), week: 10, picksReceived: [] }
  const given = { ...base, playersGiven: ['p1'], playersReceived: ['p2'], budgetGiven: 15, budgetReceived: null, history: { sleeperUsername: 'a' } }
  const received = { ...base, playersGiven: ['p2'], playersReceived: ['p1'], budgetGiven: null, budgetReceived: 15, history: { sleeperUsername: 'b' } }
  it('uses only complete matching exported sides with identifiable managers', () => {
    expect(reconcileFantraxTradeRows([given, received], sides)[0].sides[0]).toMatchObject({ from: 'team-a', to: 'team-b', players: ['p1'], budget: 15 })
    expect(reconcileFantraxTradeRows([given], sides)).toEqual([])
    expect(reconcileFantraxTradeRows([given, { ...received, playersReceived: ['different'] }], sides)).toEqual([])
    expect(reconcileFantraxTradeRows([given, received], [...sides, { id: 'other', platformUserId: 'a' }])).toEqual([])
    expect(reconcileFantraxTradeRows([given, received].map((row) => ({ ...row, transactionId: 'inferred' })), sides)).toEqual([])
  })
})
