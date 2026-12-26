import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { keeperAdvice, type KeeperCandidate } from '@/lib/keeper/keeperAdvice'
import { importedKeeperLimit } from '@/lib/keeper/keeperAdviceLoader'
import { resolveKeeperRules } from '@/lib/keeper/keeperRules'

/** Who to keep for next year (the Keepers screen). A keeper league in the league list opens on this. */

const rules = resolveKeeperRules({ keeperCostSystem: 'round_based', keeperRoundPenalty: 0 })
const player = (playerId: string, marketRank: number | null, costRound: number | null): KeeperCandidate => ({
  playerId, name: playerId, position: 'RB', marketRank, costRound,
})
const base = { teams: 12, rules, totalRounds: 16, waiverStack: true, showCosts: true, limit: 2, basis: 'cost' as const }
const names = (list: Array<{ name: string }>) => list.map((p) => p.name)

describe('keeperAdvice', () => {
  const roster = [
    player('late steal', 14, 10),
    player('fair star', 3, 1),
    player('overpriced', 90, 2),
    player('good value', 30, 8),
    player('unknown', null, 9),
  ]

  it('keeps the players worth most over the pick they cost', () => {
    const a = keeperAdvice({ ...base, candidates: roster })
    if (a.state !== 'ready') throw new Error(a.why)
    expect(names(a.keep)).toEqual(['late steal', 'good value'])
    expect(a.keep[0]).toMatchObject({ costRound: 10, worthRound: 2 })
    expect(names(a.next)).toEqual(['fair star'])
  })

  it('names nobody when every pick is worth more than the player', () => {
    const a = keeperAdvice({ ...base, candidates: [player('overpriced', 90, 2)] })
    expect(a).toMatchObject({ state: 'ready', keep: [], next: [] })
  })

  it('falls back to the most valuable players when costs are not on file, and shows no round', () => {
    const a = keeperAdvice({ ...base, basis: 'value', candidates: roster.map((p) => ({ ...p, costRound: null })) })
    if (a.state !== 'ready') throw new Error(a.why)
    expect(names(a.keep)).toEqual(['fair star', 'late steal'])
    expect(a.keep[0]!.costRound).toBeNull()
    expect(a.costsHidden).toBe(false)
  })

  it('names the same players without the rounds when the plan does not show costs', () => {
    const a = keeperAdvice({ ...base, showCosts: false, candidates: roster })
    if (a.state !== 'ready') throw new Error(a.why)
    expect(names(a.keep)).toEqual(['late steal', 'good value'])
    expect(a.keep.every((p) => p.costRound == null && p.worthRound == null)).toBe(true)
    expect(a.costsHidden).toBe(true)
  })

  it('says why it cannot name anyone', () => {
    expect(keeperAdvice({ ...base, candidates: [] })).toEqual({ state: 'none', why: 'no_players' })
    expect(keeperAdvice({ ...base, candidates: [player('x', null, 3)] })).toEqual({ state: 'none', why: 'no_values' })
  })
})

describe('how many an imported league keeps', () => {
  it('reads Sleeper’s limit only on a league Sleeper calls keeper', () => {
    expect(importedKeeperLimit({ sleeper_league_type: 1, max_keepers: 4 })).toBe(4)
    expect(importedKeeperLimit({ sleeper_league_type: 0, max_keepers: 1 })).toBeNull()
  })
  it('is unknown when the league never said', () => {
    expect(importedKeeperLimit(null)).toBeNull()
    expect(importedKeeperLimit({ keeper_max_keepers: 5 })).toBe(5)
  })
})
