/**
 * An auto-pick in a Devy or C2C draft chooses only from players its round accepts
 * (lib/live-draft-engine/draftRoundSideFilter.ts). A refused auto-pick is retried with the same player, so choosing a pro
 * in a college round stopped the draft until a person picked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ rows: [] as Array<{ name: string; normalizedName: string }>, findMany: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { devyPlayer: { findMany: h.findMany } } }))

import { filterCandidatesForRound } from '@/lib/live-draft-engine/draftRoundSideFilter'
import { ANNUAL_C2C_DRAFT } from '@/lib/live-draft-engine/annualC2CDraft'

const MERGED = { draftModeLabel: null, devyConfig: { enabled: true, devyRounds: [3, 4] } }
const PRO = { playerId: 'pro-1', playerName: 'Pro Player' }
const COLLEGE = { playerId: 'uuid-1', playerName: '  College Star ' }
const pick = async (round: number, session: unknown = MERGED, sport = 'NFL', board = [PRO, COLLEGE]) =>
  (await filterCandidatesForRound({ session: session as never, round, sport }, board, (p) => p)).map((p) => p.playerId)

beforeEach(() => {
  vi.clearAllMocks()
  h.rows = [{ name: 'College Star', normalizedName: 'college star' }]
  h.findMany.mockImplementation(async () => h.rows)
})

describe('filterCandidatesForRound', () => {
  it('football: a draft-eligible college player by name, on his own side only', async () => {
    expect(await pick(2)).toEqual(['pro-1'])
    expect(await pick(3)).toEqual(['uuid-1'])
    expect(h.findMany.mock.calls[0]![0].where).toMatchObject({ devyEligible: true, graduatedToNFL: false })
  })

  it('basketball: a college player is known by his id, and nothing is looked up', async () => {
    const board = [{ playerId: 'espn:ncaab:1', playerName: 'Same Name' }, { playerId: '99', playerName: 'Same Name' }]
    expect(await pick(1, MERGED, 'NBA', board)).toEqual(['99'])
    expect(await pick(4, MERGED, 'NBA', board)).toEqual(['espn:ncaab:1'])
    expect(h.findMany).not.toHaveBeenCalled()
  })

  it('a draft that takes any player keeps the whole board, and looks nothing up', async () => {
    for (const session of [{ draftModeLabel: null }, { draftModeLabel: null, devyConfig: { enabled: true } }, { draftModeLabel: ANNUAL_C2C_DRAFT, c2cConfig: { enabled: true, annualSeason: 2027 } }]) {
      expect(await pick(1, session)).toEqual(['pro-1', 'uuid-1'])
    }
    expect(h.findMany).not.toHaveBeenCalled()
  })

  it('a failed lookup keeps the board: pick validation still decides', async () => {
    h.findMany.mockRejectedValue(new Error('database down'))
    expect(await pick(3)).toEqual(['pro-1', 'uuid-1'])
  })
})
