import { describe, expect, it } from 'vitest'
import { bindMockPlayerNews, mockNewsAdjustment } from '@/lib/mock-draft/mockPlayerNews'

describe('news in paid mock picks', () => {
  it('handles explicit availability changes and ignores general headlines', () => {
    expect(mockNewsAdjustment('Receiver placed on injured reserve')).toBe(-6)
    expect(mockNewsAdjustment('Receiver activated from injured reserve')).toBe(0)
    expect(mockNewsAdjustment('Receiver signs long-term deal after injury')).toBeNull()
  })

  it('does not affect namesakes and gives the newest report priority', () => {
    const players = [{ id: '1', name: 'Example Player', team: 'BUF' }, { id: '2', name: 'Example Player', team: 'CHI' }]
    const base = { playerId: null, playerName: 'Example Player', team: null, adjustment: -6 }
    expect(bindMockPlayerNews([base], players).size).toBe(0)
    expect([...bindMockPlayerNews([{ ...base, team: 'BUF', adjustment: 0 }, { ...base, team: 'BUF' }], players)]).toEqual([['1', 0]])
    expect([...bindMockPlayerNews([{ ...base, playerId: '2' }], players)]).toEqual([['2', -6]])
  })
})
