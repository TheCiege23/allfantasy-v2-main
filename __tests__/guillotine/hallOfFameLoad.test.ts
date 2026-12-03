// @vitest-environment node
/**
 * The Hall of Fame loader (lib/guillotine/hallOfFameLoad.ts) and its route (`GET ?view=hall_of_fame` on the
 * guillotine summary): stored rows in, records keyed by OWNER out — the same manager across two seasons whose
 * season rosters have different ids.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  league: { findUnique: vi.fn() },
  leagueChampionship: { findMany: vi.fn() },
  guillotineSeason: { findMany: vi.fn() },
  roster: { findMany: vi.fn() },
  guillotineEventLog: { findMany: vi.fn() },
  redraftRoster: { findMany: vi.fn() },
  guillotineSurvivalLog: { findMany: vi.fn() },
  guillotinePeriodScore: { findMany: vi.fn() },
  guillotineRosterState: { findMany: vi.fn() },
  appUser: { findMany: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/guillotine/rosterDisplayNames', () => ({ resolveRosterDisplayNames: vi.fn(async () => new Map()) }))

import { loadHallOfFame } from '@/lib/guillotine/hallOfFameLoad'

const log = (seasonId: string, rosterId: string, scoringPeriod: number, totalScore: number, eliminated = false, wasInDangerZone = false) => ({
  seasonId, rosterId, scoringPeriod, totalScore, survivalStatus: eliminated ? 'eliminated' : 'survived', wasInDangerZone,
})

beforeEach(() => {
  for (const m of Object.values(db)) for (const f of Object.values(m)) (f as ReturnType<typeof vi.fn>).mockReset()
  db.league.findUnique.mockResolvedValue({ season: 2026 })
  db.leagueChampionship.findMany.mockResolvedValue([{ season: 2025, championUserId: 'u-ann', pointsFor: 512.3 }])
  db.guillotineSeason.findMany.mockResolvedValue([
    { id: 'g25', season: 2025, status: 'complete', redraftSeasonId: 'rs25' },
    { id: 'g26', season: 2026, status: 'active', redraftSeasonId: 'rs26' },
  ])
  // League rosters: Bo's is managed by u-bo; its season roster this year is rr26-bo.
  db.roster.findMany.mockResolvedValue([
    { id: 'R-ann', platformUserId: 'u-ann', managerUserId: null, redraftRosterId: 'rr26-ann' },
    { id: 'R-bo', platformUserId: 'u-bo', managerUserId: null, redraftRosterId: 'rr26-bo' },
    { id: 'R-cy', platformUserId: 'u-cy', managerUserId: null, redraftRosterId: 'rr26-cy' },
  ])
  db.redraftRoster.findMany.mockResolvedValue([
    { id: 'rr25-ann', seasonId: 'rs25', ownerId: 'u-ann', managerUserId: null, ownerName: 'Ann', teamName: 'Axes' },
    { id: 'rr25-bo', seasonId: 'rs25', ownerId: 'u-bo', managerUserId: null, ownerName: 'bo@example.com', teamName: 'Blades' },
    { id: 'rr25-cy', seasonId: 'rs25', ownerId: 'u-cy', managerUserId: null, ownerName: 'Cy', teamName: null },
    { id: 'rr26-ann', seasonId: 'rs26', ownerId: 'u-ann', managerUserId: null, ownerName: 'Ann', teamName: 'Axes II' },
    { id: 'rr26-bo', seasonId: 'rs26', ownerId: 'u-bo', managerUserId: null, ownerName: 'bo@example.com', teamName: 'Blades II' },
    { id: 'rr26-cy', seasonId: 'rs26', ownerId: 'u-cy', managerUserId: null, ownerName: 'Cy', teamName: null },
  ])
  db.guillotineSurvivalLog.findMany.mockResolvedValue([
    log('g25', 'rr25-ann', 1, 120), log('g25', 'rr25-bo', 1, 100.4, false, true), log('g25', 'rr25-cy', 1, 100, true),
    log('g26', 'rr26-ann', 1, 90), log('g26', 'rr26-bo', 1, 85, false, true), log('g26', 'rr26-cy', 1, 50, true),
  ])
  db.guillotineEventLog.findMany.mockResolvedValue([
    { eventType: 'next_chop_pick', createdAt: new Date('2026-09-01'), metadata: { season: 2026, week: 1, pickerRosterId: 'R-ann', pickedRosterId: 'R-cy', userId: 'u-ann' } },
    { eventType: 'redemption_returned', createdAt: new Date('2026-10-01'), metadata: { week: 5, rosterIds: ['R-cy'], eliminations: [{ seasonId: 'g26' }] } },
  ])
  db.appUser.findMany.mockResolvedValue([{ id: 'u-cy', displayName: 'Cyrus', username: 'cy' }])
  db.guillotinePeriodScore.findMany.mockResolvedValue([])
  db.guillotineRosterState.findMany.mockResolvedValue([])
})

describe('loadHallOfFame', () => {
  it('🛑 joins a manager across seasons by owner, not by season-roster id', async () => {
    const h = await loadHallOfFame('lg1')
    // Bo escaped in the danger zone in BOTH years, under two different roster ids: one manager, two escapes.
    expect(h.dangerZoneEscapes).toEqual({ ownerKey: 'u-bo', name: 'Blades II', escapes: 2 })
    expect(h.champions).toEqual([{ ownerKey: 'u-ann', name: 'Ann', season: 2025, pointsFor: 512.3 }])
    expect(h.closestEscape).toMatchObject({ ownerKey: 'u-bo', season: 2025, margin: 0.4 })
  })

  it('names: profile first, never an email', async () => {
    const h = await loadHallOfFame('lg1')
    expect(h.comebacks).toEqual([{ ownerKey: 'u-cy', name: 'Cyrus', season: 2026, week: 5 }])
    expect(JSON.stringify(h)).not.toContain('@example.com')
  })

  it('the "Who\'s next?" picks translate league rosters to owners', async () => {
    const h = await loadHallOfFame('lg1')
    expect(h.pickemLeader).toEqual({ ownerKey: 'u-ann', name: 'Ann', correct: 1, settled: 1 })
  })

  it('a current season with no survival log falls back to its period scores and chops', async () => {
    db.guillotineSeason.findMany.mockResolvedValue([])
    db.redraftRoster.findMany.mockResolvedValue([])
    db.guillotineSurvivalLog.findMany.mockResolvedValue([])
    db.leagueChampionship.findMany.mockResolvedValue([])
    db.guillotinePeriodScore.findMany.mockResolvedValue([
      { rosterId: 'R-ann', weekOrPeriod: 1, periodPoints: 110 },
      { rosterId: 'R-bo', weekOrPeriod: 1, periodPoints: 101 },
      { rosterId: 'R-cy', weekOrPeriod: 1, periodPoints: 100 },
      { rosterId: 'R-cy', weekOrPeriod: 2, periodPoints: 300 }, // after its chop: not a week alive
    ])
    db.guillotineRosterState.findMany.mockResolvedValue([{ rosterId: 'R-cy', choppedInPeriod: 1 }])
    const h = await loadHallOfFame('lg1')
    expect(db.guillotinePeriodScore.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { leagueId: 'lg1', season: 2026 } }))
    expect(h.closestEscape).toMatchObject({ ownerKey: 'u-bo', season: 2026, week: 1, margin: 1 })
    expect(h.champions).toEqual([])
    expect(h.finishedSeasons).toBe(0)
  })

  it('a league with nothing stored is empty, not an error', async () => {
    db.leagueChampionship.findMany.mockResolvedValue([])
    db.guillotineSeason.findMany.mockResolvedValue([])
    db.guillotineEventLog.findMany.mockResolvedValue([])
    const h = await loadHallOfFame('lg1')
    expect(h.isEmpty).toBe(true)
    expect(db.redraftRoster.findMany).not.toHaveBeenCalled()
  })
})
