import { beforeEach, describe, expect, it, vi } from 'vitest'

const reads = vi.hoisted(() => ({
  membership: vi.fn(),
  entitlement: vi.fn(),
  managerRecords: vi.fn(),
  teams: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/league-access', () => ({ resolveLeagueMembership: reads.membership }))
vi.mock('@/lib/competitive-edge/managerRecordLoader', () => ({ loadLeagueManagerRecords: reads.managerRecords }))
vi.mock('@/lib/subscription/EntitlementResolver', () => ({
  EntitlementResolver: class { resolveForUser = reads.entitlement },
}))
vi.mock('@/lib/prisma', () => ({ prisma: { leagueTeam: { findMany: reads.teams } } }))

import { readLeagueMockHistory } from '@/lib/mock-draft/historyLoader'

describe('history-backed mock access', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    reads.membership.mockResolvedValue({ ok: true })
    reads.entitlement.mockResolvedValue({ hasAccess: true })
    reads.managerRecords.mockResolvedValue({ available: true, data: { league: { platform: 'sleeper' }, records: [] } })
    reads.teams.mockResolvedValue([])
  })

  it('checks membership before plan or league history', async () => {
    reads.membership.mockResolvedValueOnce({ ok: false, status: 403 })
    expect(await readLeagueMockHistory('private-league', 'outsider')).toBeNull()
    expect(reads.entitlement).not.toHaveBeenCalled()
    expect(reads.managerRecords).not.toHaveBeenCalled()
    expect(reads.teams).not.toHaveBeenCalled()
  })

  it('withholds records and identifiers from a member without access', async () => {
    reads.entitlement.mockResolvedValueOnce({ hasAccess: false })
    expect(await readLeagueMockHistory('private-league', 'free-viewer')).toEqual({ status: 'locked' })
    expect(reads.entitlement).toHaveBeenCalledWith('free-viewer', 'pro_draft_ai')
    expect(reads.managerRecords).not.toHaveBeenCalled()
    expect(reads.teams).not.toHaveBeenCalled()
  })

  it('scopes both the records and their stable identifiers to the authorized league', async () => {
    expect(await readLeagueMockHistory('private-league', 'paid-viewer')).toEqual({
      status: 'ready', leagueId: 'private-league', profiles: {},
    })
    expect(reads.managerRecords).toHaveBeenCalledWith({ leagueId: 'private-league', userId: 'paid-viewer', includeViewer: true })
    expect(reads.teams).toHaveBeenCalledWith(expect.objectContaining({ where: { leagueId: 'private-league' } }))
  })
})
