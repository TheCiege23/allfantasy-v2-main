import { describe, expect, it, vi } from 'vitest'
import { runDraft } from '@/lib/mock-draft-simulator/MockDraftEngine'
import { summarizeDraftValidation } from '@/lib/mock-draft/draft-engine'
import { predictWithMeta } from '@/lib/mock-draft-simulator/MetaDraftPredictor'

vi.mock('@/lib/mock-draft-simulator/MetaDraftPredictor', () => ({
  predictWithMeta: vi.fn(async () => ({ playerScores: [] })),
}))

describe('large imported mock drafts', () => {
  it('completes a 140-team college board with one meta snapshot and unique eligible picks', async () => {
    const numTeams = 140
    const rounds = 15
    const playerPool = Array.from({ length: numTeams * rounds }, (_, index) => ({
      name: index < 2 ? 'Shared name' : `Athlete ${index}`,
      position: ['G', 'F', 'C'][index % 3],
      playerId: `NCAAB-${index}`,
      imageUrl: `https://example.test/athletes/${index}.png`,
      adp: index + 1,
    }))
    const userPick = playerPool[0]
    const { picks } = await runDraft({
      config: {
        sport: 'NCAAB', numTeams, rounds, draftType: 'snake',
        teamNames: Array.from({ length: numTeams }, (_, i) => `Franchise ${i + 1}`),
        userSlot: 0,
        userPicks: [userPick, userPick, { ...userPick, playerId: 'unavailable' }],
      },
      playerPool: [...playerPool, playerPool[1]],
    })
    expect(picks).toHaveLength(2100)
    expect(picks[0]).toMatchObject({ playerId: userPick.playerId, imageUrl: userPick.imageUrl, manager: 'Franchise 1' })
    expect(picks[139].slot).toBe(140)
    expect(picks[140]).toMatchObject({ round: 2, slot: 140, manager: 'Franchise 140' })
    expect(new Set(picks.map((pick) => pick.playerId)).size).toBe(2100)
    const validation = summarizeDraftValidation({
      picks: picks.map((pick) => ({ ...pick, pick: ((pick.overall - 1) % numTeams) + 1 })),
      constraints: { strict: true, footballPositionCaps: false },
    })
    expect(validation.valid).toBe(true)
    expect(predictWithMeta).toHaveBeenCalledTimes(1)
  })
})
