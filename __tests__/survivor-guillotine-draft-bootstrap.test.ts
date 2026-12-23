// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

const { db } = vi.hoisted(() => ({
  db: {
    league: { findUnique: vi.fn(async () => ({ leagueVariant: 'survivor_guillotine' })) },
    survivorGuillotineLeague: {
      findUnique: vi.fn(async (): Promise<Record<string, unknown> | null> => ({
        status: 'setup', currentPeriod: 0, revision: 1, tribes: [],
        config: { teamCount: 8, tribeCount: 2, tribeFormation: 'random', eliminationPlan: { firstPeriod: 1, overrides: {} } },
      })),
      findUniqueOrThrow: vi.fn(async () => ({
        currentPeriod: 0, revision: 1, config: { teamCount: 8, tribeCount: 2 },
      })),
      updateMany: vi.fn(async (_args: unknown) => ({ count: 1 })),
    },
    draftSession: { findFirst: vi.fn(async () => ({ id: 'completed-draft', status: 'completed', sessionKind: 'real' })) },
    roster: { findMany: vi.fn(async () => Array.from({ length: 8 }, (_, i) => ({ id: 'roster-' + i }))) },
    draftPick: { findMany: vi.fn() },
    survivorGuillotinePower: { count: vi.fn() },
  },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/survivor/survivorRenewalCalendar', () => ({ prepareRenewedSurvivorCalendar: vi.fn() }))
vi.mock('@/lib/platform/notification-service', () => ({ createPlatformNotification: vi.fn() }))
vi.mock('@/lib/survivor-guillotine/live', () => ({
  readSGTribes: vi.fn(() => []),
  readSGPeriodState: vi.fn(),
  executeSGLiveChop: vi.fn(),
  configureSGLivePeriod: vi.fn(),
}))

import { bootstrapSGAfterDraft } from '@/lib/survivor-guillotine/operations'

describe('Survivor Guillotine draft completion', () => {
  it('reports missing setup for a combined league with no rules row', async () => {
    db.survivorGuillotineLeague.findUnique.mockResolvedValueOnce(null)
    await expect(bootstrapSGAfterDraft('league')).resolves.toEqual({ status: 'missing_setup' })
    expect(db.survivorGuillotineLeague.updateMany).not.toHaveBeenCalled()
  })

  it('forms balanced tribes without adding drafted-player idols in a planned season', async () => {
    await expect(bootstrapSGAfterDraft('league')).resolves.toEqual({ status: 'ready' })
    expect(db.survivorGuillotineLeague.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ tribes: expect.arrayContaining([
        expect.objectContaining({ tribeId: 'tribe-0' }),
        expect.objectContaining({ tribeId: 'tribe-1' }),
      ]) }),
    }))
    const request = db.survivorGuillotineLeague.updateMany.mock.calls[0][0] as {
      data: { tribes: Array<{ tribeId: string }> }
    }
    expect(request.data.tribes.filter(tribe => tribe.tribeId === 'tribe-0')).toHaveLength(4)
    expect(request.data.tribes.filter(tribe => tribe.tribeId === 'tribe-1')).toHaveLength(4)
    expect(db.draftPick.findMany).not.toHaveBeenCalled()
    expect(db.survivorGuillotinePower.count).not.toHaveBeenCalled()
  })
})
