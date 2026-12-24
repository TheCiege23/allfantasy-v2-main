// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * A user was told to start four players, three of them inactive. A released player drops off the injury
 * reports the same way a healed one does, so "no report" read as healthy, and he can still carry a projection.
 * The alerts learned to check the NFL roster list; these are the answers that had not.
 */
const h = vi.hoisted(() => ({
  injury: vi.fn(async (..._args: unknown[]) => new Map<string, string>()),
  getAllPlayers: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/core-app/injuryStatusById', () => ({ readInjuryStatusById: h.injury }))
vi.mock('@/lib/api-cache/SleeperCacheLayer', () => ({ getAllPlayers: h.getAllPlayers }))

import { enrichLineupAvailability, unavailableForLineup } from '@/lib/chimmy/lineupAvailability'
import { nflRosterGap } from '@/lib/sports-data/notificationPlayerRoster'

const DIRECTORY = {
  BUF: { team: 'BUF' }, SF: { team: 'SF' }, MIA: { team: 'MIA' },
  released: { team: null, active: true, status: 'Active' },
  unsigned: { team: 'FA', status: 'Active' },
  practice: { team: 'DAL', active: true, status: 'Practice Squad' },
  retired: { team: 'NYG', active: false, status: 'Inactive' },
  playing: { team: 'KC', active: true, status: 'Active' },
}
const meta = (ids: string[]) => new Map(ids.map((id) => [id, { name: id, position: 'LB', team: 'SEA', injury: null as string | null }]))
const out = async (ids: string[], sport = 'NFL') => enrichLineupAvailability(sport, meta(ids))

beforeEach(() => {
  vi.clearAllMocks()
  h.injury.mockResolvedValue(new Map())
  h.getAllPlayers.mockResolvedValue(DIRECTORY)
})

describe('who the NFL roster list rules out', () => {
  it('tells no team from not active, and says nothing about a player it does not list', () => {
    expect(nflRosterGap(DIRECTORY, 'released')).toBe('no_team')
    expect(nflRosterGap(DIRECTORY, 'sleeper:unsigned')).toBe('no_team')
    expect(nflRosterGap(DIRECTORY, 'practice')).toBe('inactive')
    expect(nflRosterGap(DIRECTORY, 'retired')).toBe('inactive')
    expect(nflRosterGap(DIRECTORY, 'playing')).toBeNull()
    expect(nflRosterGap(DIRECTORY, 'BUF')).toBeNull()
    expect(nflRosterGap(DIRECTORY, 'nobody-we-know')).toBeNull()
  })

  it('makes a player with no team unavailable even though our own record still names his last club', async () => {
    const result = await out(['released', 'unsigned', 'practice', 'retired', 'playing', 'nobody-we-know'])
    const startable = [...result].filter(([, p]) => !unavailableForLineup(p.injury)).map(([id]) => id)
    expect(startable).toEqual(['playing', 'nobody-we-know'])
    expect(result.get('released')).toMatchObject({ injury: 'Inactive', noTeam: true })
    expect(result.get('practice')?.noTeam).toBeUndefined()
  })

  it('outranks a report that would let him play, and keeps a report that already says why he cannot', async () => {
    h.injury.mockResolvedValue(new Map([['released', 'Questionable'], ['retired', 'IR'], ['playing', 'Questionable']]))
    const result = await out(['released', 'retired', 'playing'])
    expect(result.get('released')?.injury).toBe('Inactive')
    expect(result.get('retired')?.injury).toBe('IR')
    expect(result.get('playing')?.injury).toBe('Questionable')
  })

  it('leaves other sports alone, and does not read the list for a caller that already did', async () => {
    const nba = await out(['released'], 'NBA')
    expect(nba.get('released')?.injury).toBeNull()
    const checked = await enrichLineupAvailability('NFL', meta(['released']), null)
    expect(checked.get('released')?.injury).toBeNull()
    expect(h.getAllPlayers).not.toHaveBeenCalled()
  })
})

describe('when the list cannot be refreshed', () => {
  it('uses the last good copy: it still knows who has been off every roster for weeks', async () => {
    h.getAllPlayers.mockImplementation(async (opts?: { allowStale?: boolean }) => {
      if (opts?.allowStale === false) throw new Error('Sleeper is down')
      return DIRECTORY
    })
    expect((await out(['released'])).get('released')?.injury).toBe('Inactive')
  })

  it('answers from the injury reports alone when there is no copy, rather than failing', async () => {
    h.getAllPlayers.mockRejectedValue(new Error('no copy'))
    h.injury.mockResolvedValue(new Map([['playing', 'Out']]))
    const result = await out(['released', 'playing'])
    expect(result.get('released')?.injury).toBeNull()
    expect(unavailableForLineup(result.get('playing')?.injury)).toBe(true)
  })
})
