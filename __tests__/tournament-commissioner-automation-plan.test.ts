import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const db = vi.hoisted(() => ({ findUnique: vi.fn(), update: vi.fn(), resolveSnapshot: vi.fn() }))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'owner' } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: { legacyTournament: db } }))
vi.mock('@/lib/tournament/legacyTournamentAccess', () => ({
  getLegacyTournamentAccess: async () => ({}), canEditHubSettings: () => true,
}))
vi.mock('@/lib/subscription/EntitlementResolver', () => ({
  EntitlementResolver: class { resolveSnapshot = db.resolveSnapshot },
}))

import { PATCH } from '@/app/api/tournament/[tournamentId]/legacy-settings/route'

const save = (hubSettings: Record<string, unknown>) => PATCH(new NextRequest('https://example.invalid', {
  method: 'PATCH', body: JSON.stringify({ hubSettings }), headers: { 'content-type': 'application/json' },
}), { params: Promise.resolve({ tournamentId: 'league-1' }) })

describe('tournament Commissioner automation access', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    db.findUnique.mockResolvedValue({ hubSettings: {}, settings: {}, lockedAt: null })
    db.resolveSnapshot.mockResolvedValue({ plans: [], status: 'none' })
  })

  it('keeps ordinary settings available without a plan check', async () => {
    expect((await save({ visibility: 'unlisted' })).status).toBe(200)
    expect(db.resolveSnapshot).not.toHaveBeenCalled()
    expect(db.update).toHaveBeenCalledOnce()
  })

  it('returns one actionable explanation for a manager without Commissioner access', async () => {
    const response = await save({ aiAutomationV1: { standings: true } })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'AF_COMMISSIONER_REQUIRED' })
    expect(db.update).not.toHaveBeenCalled()
  })

  it('keeps automation locked for an active AF Pro without AF Commissioner', async () => {
    db.resolveSnapshot.mockResolvedValue({ plans: ['pro'], status: 'active' })
    expect((await save({ aiAutomationV1: { standings: true } })).status).toBe(403)
    expect(db.update).not.toHaveBeenCalled()
  })

  it('saves the setting for an active AF Commissioner', async () => {
    db.resolveSnapshot.mockResolvedValue({ plans: ['commissioner'], status: 'active' })
    expect((await save({ aiAutomationV1: { standings: true } })).status).toBe(200)
    expect(db.update).toHaveBeenCalledOnce()
  })
})
