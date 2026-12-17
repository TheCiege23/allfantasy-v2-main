/**
 * A Guilly league's deadlines have no "playoffs start" (Guilly audit, 2026-12-15). `League.playoffStartWeek`
 * defaults to 14, so every Guilly league was told its playoffs began that week.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ league: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { league: { findUnique: h.league }, leagueSettings: { findUnique: vi.fn(async () => null) } } }))
vi.mock('@/lib/chimmy-context/providers/_helpers/currentWeek', () => ({ resolveCurrentWeek: vi.fn(async () => ({ week: 10, season: 2026 })) }))

import { deriveLeagueDeadlineIntelligence } from '@/lib/decision-os/behavioral/deadlines/deadlineIntelligence'

const row = { tradeDeadlineWeek: null, playoffStartWeek: 14, waiverProcessTime: null, leagueType: 'redraft', guillotineMode: false, settings: {} }
beforeEach(() => h.league.mockReset())

describe('league deadlines', () => {
  it.each([
    ['flagged by AllFantasy', { guillotineMode: true }],
    ['typed Guilly', { leagueType: 'guillotine' }],
    ['confirmed as Guilly by its commissioner', { settings: { leagueTypeConfirmation: { type: 'guillotine' } } }],
  ])('no playoffs in a Guilly league %s', async (_name, over) => {
    h.league.mockResolvedValue({ ...row, ...over })
    const intel = await deriveLeagueDeadlineIntelligence('L1')
    expect([intel?.playoffsStart, intel?.nextActionableEvent]).toEqual([null, null])
    expect(h.league).toHaveBeenCalledWith(expect.objectContaining({ select: expect.objectContaining({ leagueType: true, guillotineMode: true, settings: true }) }))
  })

  it('an ordinary league keeps its playoff week', async () => {
    h.league.mockResolvedValue(row)
    expect((await deriveLeagueDeadlineIntelligence('L1'))?.playoffsStart).toMatchObject({ week: 14, weeksAway: 4 })
  })
})
