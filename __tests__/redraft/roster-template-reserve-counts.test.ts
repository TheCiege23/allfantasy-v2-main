/**
 * A commissioner's saved layout splits its non-starter spots into bench, injured/reserve, taxi and devy.
 * Readers add `reserveCount + taxiCount + devyCount`, so a TAXI or DEVY row must never land in
 * `reserveCount` too (it inflated the injured-reserve count and double-counted roster size). NHL's
 * IR and RESERVE rows are both injured/reserve spots (owner, 2026-12-01: "says 4 reserve but not showing").
 */
import { describe, expect, it, vi } from 'vitest'

const { leagueFindUnique } = vi.hoisted(() => ({ leagueFindUnique: vi.fn() }))
vi.mock('@/lib/prisma', () => ({
  prisma: { league: { findUnique: leagueFindUnique }, rosterTemplate: { findUnique: vi.fn() } },
}))

import { getRosterTemplate } from '@/lib/multi-sport/RosterTemplateService'

const sum = (t: Awaited<ReturnType<typeof getRosterTemplate>>, k: 'reserveCount' | 'taxiCount' | 'benchCount' | 'devyCount') =>
  t.slots.reduce((a, s) => a + (s[k] ?? 0), 0)

function league(sport: string, slots: Record<string, number>, extra: Record<string, unknown> = {}) {
  return {
    settings: { [`${sport.toLowerCase()}_roster_config`]: { slots } },
    sport, platform: 'manual', taxiSlots: 0, irSlots: 0, leagueType: 'redraft', isDynasty: false,
    leagueVariant: null, bestBallMode: false, guillotineMode: false, keeperPhaseActive: false, ...extra,
  }
}

describe('saved layout reserve counts', () => {
  it('counts NHL IR and RESERVE as injured/reserve spots', async () => {
    leagueFindUnique.mockResolvedValue(league('NHL', { C: 2, D: 4, G: 2, BN: 4, IR: 2, LW: 2, RW: 2, UTIL: 1, RESERVE: 4 }))
    const t = await getRosterTemplate('NHL', 'standard', 'L1')
    expect(sum(t, 'reserveCount')).toBe(6)
    expect(sum(t, 'benchCount')).toBe(4)
  })

  it('keeps taxi and devy out of the injured-reserve count', async () => {
    leagueFindUnique.mockResolvedValue(league('NFL', { QB: 1, RB: 2, WR: 2, BN: 6, IR: 2, TAXI: 4, DEVY: 3 }, { isDynasty: true, leagueType: 'dynasty' }))
    const t = await getRosterTemplate('NFL', 'standard', 'L2')
    expect(sum(t, 'reserveCount')).toBe(2)
    expect(sum(t, 'taxiCount')).toBe(4)
    expect(sum(t, 'devyCount')).toBe(3)
  })
})
