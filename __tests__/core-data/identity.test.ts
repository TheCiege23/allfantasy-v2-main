import { describe, expect, it, vi, beforeEach } from 'vitest'
import { InMemoryResolutionCache } from '@/lib/shared-services/player-identity/ResolutionCache'
import { resolvePlayer, resolvePlayers } from '@/lib/shared-services/player-identity/PlayerIdentityResolver'

const mocks = vi.hoisted(() => ({ map: vi.fn(), catalog: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { playerIdentityMap: { findMany: mocks.map }, sportsPlayer: { findMany: mocks.catalog } } }))
const base = { id: 'af1', canonicalName: 'Alex Jones', normalizedName: 'alex jones', position: 'WR',
  currentTeam: 'KC', sport: 'NFL', sleeperId: '1466', espnId: '16', fantraxId: 'f1' }

describe('sport and provider identity boundaries', () => {
  beforeEach(() => {
    mocks.map.mockReset().mockResolvedValue([])
    mocks.catalog.mockReset().mockResolvedValue([])
  })
  it('separates the same Sleeper number across two sports and cache hits', async () => {
    const opts = { cache: new InMemoryResolutionCache() }
    const refs = ['NFL', 'NBA'].map(sport => ({ sport, provider: 'sleeper' as const, sourceId: '1466' }))
    mocks.map.mockResolvedValueOnce([base]).mockResolvedValueOnce([{ ...base, id: 'nba', sport: 'NBA', sleeperId: null, sleeperNbaId: '1466' }])
    const results = await resolvePlayers(refs, opts)
    expect(results.map(r => r.player?.canonicalPlayerId)).toEqual(['af1', 'nba'])
    expect(mocks.map.mock.calls[1][0].where).toEqual({ sport: 'NBA', sleeperNbaId: { in: ['1466'] } })
    expect((await resolvePlayer(refs[1], opts)).player?.canonicalPlayerId).toBe('nba')
    expect(mocks.map).toHaveBeenCalledTimes(2)
  })
  it('retains the Fantrax column in the selected row', async () => {
    mocks.map.mockResolvedValueOnce([base])
    const result = await resolvePlayer({ provider: 'fantrax', sourceId: 'f1', sport: 'NFL' })
    expect(mocks.map.mock.calls[0][0].select.fantraxId).toBe(true)
    expect(result.player?.providerIds.fantrax).toBe('f1')
  })
  it('quarantines duplicate direct IDs even with a name hint', async () => {
    mocks.map.mockResolvedValueOnce([base, { ...base, id: 'af2' }])
    const result = await resolvePlayer({ provider: 'espn', sport: 'NFL', sourceId: '16', nameHint: 'Alex Jones' })
    expect(result.player).toBeNull()
    expect(result.diagnostics.tiedCandidates).toBe(2)
    expect(mocks.map).toHaveBeenCalledTimes(1)
  })
  it('does not reuse a name match when evidence changes', async () => {
    const rows = [{ ...base, dob: '1990-06-01' }, { ...base, id: 'af2', dob: '2000-06-01', espnId: null }]
    mocks.map.mockResolvedValue(rows)
    const ref = { provider: 'yahoo' as const, sport: 'NFL', sourceId: '10', nameHint: 'Alex Jones' }
    const candidates = await resolvePlayers([ref, { ...ref, birthDateHint: '2000-06-01' }, { ...ref, teamHint: 'NYJ' }])
    expect(candidates.map(r => r.player?.canonicalPlayerId)).toEqual([undefined, 'af2', undefined])
    expect(candidates[0].confidence).toBe('name_match_ambiguous')
    expect(mocks.map).toHaveBeenCalledTimes(1)
    expect((await resolvePlayer(ref)).player).toBeNull()
  })
  it('limits NFL club aliases to provisional matches within the same sport', async () => {
    const ref = { provider: 'fleaflicker' as const, sport: 'NFL', sourceId: 'unused',
      nameHint: 'Alex Jones', teamHint: 'JAC', positionHint: 'K' }
    mocks.map.mockResolvedValue([{ ...base, position: 'K', currentTeam: 'JAX' }])
    const [candidate, conflict] = await resolvePlayers([ref, { ...ref, teamHint: 'MIA' }])
    expect(candidate.source).toBe('player_identity_map_name_match')
    expect(conflict.player).toBeNull()
    mocks.map.mockResolvedValue([{ ...base, sport: 'NBA', position: 'PG', currentTeam: 'JAX' }])
    expect((await resolvePlayer({ ...ref, sport: 'NBA', positionHint: 'PG' })).player).toBeNull()
  })

  it('skips a Sleeper lookup with no sport', async () => {
    expect((await resolvePlayer({ provider: 'sleeper', sourceId: '1466' })).player).toBeNull()
    expect(mocks.map).not.toHaveBeenCalled()
  })
})
