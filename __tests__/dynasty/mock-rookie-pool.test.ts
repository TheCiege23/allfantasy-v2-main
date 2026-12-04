/**
 * Dynasty rookie mock drafts (owner 2026-11-30: "for dynasty, also check rookie-only mocks").
 * Measured before this change: the session mock stored `poolType: 'rookies'` and never read it (CPU teams
 * drafted from the full pool); the mock room asked for a rookie pool only for NFL; every non-NFL entry came
 * back `isRookie: false`, so its "Rookies only" checkbox emptied the board.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const pool = vi.fn()
vi.mock('@/lib/sport-teams/SportPlayerPoolResolver', () => ({
  getPlayerPoolForSport: (...a: unknown[]) => pool(...a),
  getPlayerPoolForLeague: (...a: unknown[]) => pool(...a.slice(1)),
}))
vi.mock('@/lib/devy/devyPlayerReads', () => ({ getDevyStatsByNameFromDb: async () => new Map() }))
vi.mock('@/lib/draft-room/getResolvedDraftPoolForLeague', () => ({ loadLatestAveragedAdpRowsFromDb: vi.fn(async () => []) }))
vi.mock('@/lib/draft-room/nbaSurvivorRosterEligibility', () => ({
  loadNbaSurvivorRosterEligibility: vi.fn(async () => ({ ready: true })),
  nbaSurvivorPlayerIdMatches: vi.fn(() => true),
}))

import { loadSportAwareDraftPlayerPool } from '@/lib/mock-draft/sport-player-pool'
import { isRookiesOnlyMockPool } from '@/lib/mock-draft-engine/MockDraftRuntimeService'
import { mockPoolParam } from '@/components/mock-draft/MockDraftSleeperRoomClient'

const row = (full_name: string, position: string, extra: Record<string, unknown> = {}) =>
  ({ full_name, position, team_abbreviation: 'TM', external_source_id: `${full_name.length}${full_name}`.replace(/\D/g, '') || '1', player_id: full_name, ...extra })

beforeEach(() => { pool.mockReset() })

describe('a rookie mock pool holds rookies only, in every sport', () => {
  it.each([
    ['MLB', 'SS', 24, 25],
    ['NHL', 'C', 22, 23],
    ['SOCCER', 'MID', 21, 22],
  ] as const)('%s (%s): the age rule where experience is unknown', async (sport, position, young, old) => {
    // The veterans come first, as ADP orders them: a top-N cut before the filter would keep none of the rookies.
    pool.mockResolvedValue([
      ...Array.from({ length: 40 }, (_, i) => row(`Vet ${i}`, position, { age: old + 5 })),
      row('Young Prospect', position, { age: young }), row('No Age', position),
    ])
    const out = await loadSportAwareDraftPlayerPool({ sport, limit: 10, rookiesOnly: true })
    expect(out.map((p) => p.name)).toEqual(['Young Prospect'])
  })

  it('NBA: a stored first-year player is in; an older one is not', async () => {
    pool.mockResolvedValue([row('Rookie Guard', 'PG', { age: 20, experience: 0, external_source_id: '111' }), row('Vet Guard', 'PG', { age: 21, experience: 3, external_source_id: '222' })])
    const out = await loadSportAwareDraftPlayerPool({ sport: 'NBA', limit: 10, rookiesOnly: true })
    expect(out.map((p) => p.name)).toEqual(['Rookie Guard'])
  })

  it('CONTROL: without the rookie option the pool is everyone, as before', async () => {
    pool.mockResolvedValue([row('Vet', 'SS', { age: 33 }), row('Kid', 'SS', { age: 21 })])
    const out = await loadSportAwareDraftPlayerPool({ sport: 'MLB', limit: 10 })
    expect(out.map((p) => p.name)).toEqual(['Vet', 'Kid'])
  })
})

describe('the mock settings ask for that pool', () => {
  it('the session mock reads its stored rookies setting', () => {
    expect(['rookies', 'rookie', 'ROOKIES_ONLY'].map(isRookiesOnlyMockPool)).toEqual([true, true, true])
    expect(['all', 'vets', '', null].map(isRookiesOnlyMockPool)).toEqual([false, false, false, false])
  })

  it('the mock room requests the rookie pool when "Rookies only" is chosen', () => {
    expect(mockPoolParam('rookie', true)).toBe('rookie')
    expect(mockPoolParam('rookie', false)).toBe('rookie')
    expect(mockPoolParam('vet', true)).toBe('vet')
    expect(mockPoolParam('all', true)).toBe('combined')
    expect(mockPoolParam(undefined, false)).toBe('vet')
  })
})
