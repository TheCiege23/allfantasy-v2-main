// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { executeDraftPick } from '@/lib/draft/execute-pick'

const { transaction, createPick, loadBoard } = vi.hoisted(() => ({
  transaction: vi.fn(), createPick: vi.fn(), loadBoard: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    draftRoomStateRow: { findUnique: async () => ({
      status: 'active', numTeams: 2, numRounds: 2, timerSeconds: 30, pickOrder: [{ id: 'manager' }, { id: 'cpu-1' }],
    }) },
    draftRoomPickRecord: { count: async () => 0 },
    mockDraftRoom: { findUnique: async () => ({ sport: 'MLB' }) },
    draftRoomChatMessage: { create: async () => {} },
    $transaction: transaction,
  },
}))
vi.mock('@/lib/draft/legacyMockBoard', () => ({
  getLegacyMockRoom: async () => ({ sport: 'MLB', playerPool: 'rookies_only' }),
  loadLegacyMockBoard: loadBoard,
}))
vi.mock('@/lib/ai-learning-system/recordEvent', () => ({ recordAfLearningEvent: async () => {} }))
vi.mock('@/lib/live-draft-engine/DraftSessionService', () => ({ buildSessionSnapshot: vi.fn() }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canSubmitPickForRoster: vi.fn() }))
vi.mock('@/lib/live-draft-engine/PickSubmissionService', () => ({ submitPick: vi.fn() }))

const pick = {
  sessionId: 'mock:room', userId: 'manager', playerId: 'rookie', playerName: 'Sample Player',
  position: 'SS', team: 'BAL', autopicked: false,
}

beforeEach(() => {
  vi.clearAllMocks()
  loadBoard.mockResolvedValue({ players: [{ id: 'rookie' }] })
  transaction.mockImplementation(async (write) => write({
    draftRoomPickRecord: { create: createPick },
    draftRoomStateRow: { update: async () => {} },
    mockDraftRoom: { update: async () => {} },
  }))
})

describe('legacy rookie mock pick', () => {
  it('requires a player eligible in the room before recording a pick', async () => {
    await expect(executeDraftPick({ ...pick, playerId: 'veteran' })).resolves.toEqual({
      ok: false, error: 'Choose an eligible rookie from this mock draft board.', status: 400,
    })
    expect(loadBoard).toHaveBeenCalledWith(
      expect.objectContaining({ sport: 'MLB', playerPool: 'rookies_only' }),
      expect.objectContaining({ includeDetails: false }),
    )
    expect(transaction).not.toHaveBeenCalled()
  })

  it('records a valid rookie with the original pick shape', async () => {
    await expect(executeDraftPick(pick)).resolves.toEqual({ ok: true, overallPick: 1 })
    expect(createPick).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ roomId: 'room', playerId: 'rookie', overallPick: 1 }),
    }))
  })
})
