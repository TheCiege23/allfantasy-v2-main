import { describe, expect, it, vi } from 'vitest'
import { readPirateRules, resolvePirateReturn } from '@/lib/pirate/rules'
import { pirateSportDefaults } from '@/lib/pirate/creation'
import { assertPirateAcquisitionCapacity } from '@/lib/pirate/rosterCapacity'
import { oddTeamCountNeedsAfCommissioner } from '@/lib/league/oddTeamLeagues'

describe('Pirate settlement policy', () => {
  const pending = { status: 'pending', offeredPlayerId: 'return', settledReturnPlayerId: null }
  it('honors the offer at timeout unless the league requires express consent', () => {
    expect(resolvePirateReturn(pending, undefined, false)).toBe('return')
    expect(resolvePirateReturn(pending, undefined, true)).toBeNull()
    expect(resolvePirateReturn(pending, 'return', true)).toBe('return')
  })
  it('never treats a counter as consent and preserves a previously queued exchange', () => {
    const counter = { ...pending, status: 'countered' }
    expect(resolvePirateReturn(counter, undefined, false)).toBeNull()
    expect(resolvePirateReturn(counter, 'counter', false)).toBe('counter')
    expect(resolvePirateReturn({ ...pending, status: 'queued', settledReturnPlayerId: 'agreed' }, undefined, true)).toBe('agreed')
  })
  it('gates odd sizes and gives daily leagues shorter defaults while respecting saved values', () => {
    expect(oddTeamCountNeedsAfCommissioner('pirate', 13)).toBe(true)
    expect(oddTeamCountNeedsAfCommissioner('pirate', 14)).toBe(false)
    expect(pirateSportDefaults('MLB')).toMatchObject({ claimHours: 8, selectionHours: 8, forfeitIllegalLineup: false })
    expect(readPirateRules({ pirate: pirateSportDefaults('NBA'), conceptSetup: { pirate: { claimHours: 12 } } })).toMatchObject({ claimHours: 12, selectionHours: 8 })
  })
  it('blocks new adds at capacity and accepts an even swap', async () => {
    const db = { league: { findUnique: vi.fn().mockResolvedValue({ leagueType: 'pirate', rosterSize: 12 }) },
      redraftRosterPlayer: { count: vi.fn().mockResolvedValue(12) } }
    await expect(assertPirateAcquisitionCapacity(db as never, 'L', 'R')).rejects.toThrow('12/12')
    await expect(assertPirateAcquisitionCapacity(db as never, 'L', 'R', 0)).resolves.toBeUndefined()
    db.redraftRosterPlayer.count.mockResolvedValue(13)
    await expect(assertPirateAcquisitionCapacity(db as never, 'L', 'R', 0)).rejects.toThrow('13/12')
  })
})
