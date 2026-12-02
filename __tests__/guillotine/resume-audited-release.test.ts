/**
 * A release resumed after the chop audit committed lists the chopped team's players (GuillotineWaiverRelease) before
 * dropping them — the same as a first-time chop. It used to drop them directly, leaving the chop with no release list.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  guillotineElimination: { findMany: vi.fn() },
  roster: { findMany: vi.fn() },
  redraftRosterPlayer: { updateMany: vi.fn() },
}))
const m = vi.hoisted(() => ({ recordChoppedReleases: vi.fn(), releaseChoppedRosters: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/guillotine/choppedReleases', () => ({ recordChoppedReleases: m.recordChoppedReleases }))
vi.mock('@/lib/guillotine/GuillotineRosterReleaseEngine', () => ({ releaseChoppedRosters: m.releaseChoppedRosters }))

import { resumeAuditedRosterRelease } from '@/lib/guillotine/resumeAuditedRosterRelease'

beforeEach(() => {
  vi.clearAllMocks()
  db.guillotineElimination.findMany.mockResolvedValue([{ eliminatedRosterId: 'rr-b' }])
  db.roster.findMany.mockResolvedValue([{ id: 'R-b', playerData: { players: ['p1'] } }])
  db.redraftRosterPlayer.updateMany.mockResolvedValue({ count: 1 })
  m.recordChoppedReleases.mockResolvedValue(1)
})

describe('resumeAuditedRosterRelease', () => {
  it('🛑 lists the released players, then drops them', async () => {
    await resumeAuditedRosterRelease('L1', 'g1', 4)
    expect(m.recordChoppedReleases).toHaveBeenCalledWith(expect.objectContaining({ leagueId: 'L1', guillotineSeasonId: 'g1', week: 4, redraftRosterIds: ['rr-b'] }))
    expect(m.recordChoppedReleases.mock.invocationCallOrder[0]).toBeLessThan(db.redraftRosterPlayer.updateMany.mock.invocationCallOrder[0]!)
    expect(db.redraftRosterPlayer.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { rosterId: { in: ['rr-b'] }, droppedAt: null } }))
  })

  it('[control] nothing audited for the week: nothing listed, nothing dropped', async () => {
    db.guillotineElimination.findMany.mockResolvedValue([])
    await resumeAuditedRosterRelease('L1', 'g1', 4)
    expect(m.recordChoppedReleases).not.toHaveBeenCalled()
    expect(db.redraftRosterPlayer.updateMany).not.toHaveBeenCalled()
  })
})
