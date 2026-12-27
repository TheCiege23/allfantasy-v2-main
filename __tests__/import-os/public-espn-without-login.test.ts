/** A public ESPN league syncs even when nobody saved an ESPN login. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ leagues: vi.fn(), teams: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: { league: { findMany: h.leagues }, leagueTeam: { findMany: h.teams }, leagueAuth: { findMany: vi.fn(async () => []) } },
}))

import { connectionReadableWithoutCredential } from '@/lib/import-os/collector/normalizedLoader'

const espn = { runKey: 'espn:1:2026', provider: 'espn', externalLeagueId: '1', season: 2026, sport: 'NFL' } as never
const league = (settings: unknown) => h.leagues.mockResolvedValue([{ id: 'l1', userId: 'u1', settings }])

beforeEach(() => {
  vi.clearAllMocks()
  h.teams.mockResolvedValue([])
})

describe('connectionReadableWithoutCredential', () => {
  it('reads a league ESPN marked public', async () => {
    league({ espn_settings: { isPublic: true } })
    expect(await connectionReadableWithoutCredential(espn)).toBe(true)
  })

  it.each([
    ['private', { espn_settings: { isPublic: false } }],
    ['unmarked', { espn_settings: {} }],
    ['not told', {}],
    ['without settings', null],
    ['marked with something other than true', { espn_settings: { isPublic: 'true' } }],
  ])('still needs a login for a league that is %s', async (_label, settings) => {
    league(settings)
    expect(await connectionReadableWithoutCredential(espn)).toBe(false)
  })

  it('never applies to another provider', async () => {
    league({ espn_settings: { isPublic: true } })
    expect(await connectionReadableWithoutCredential({ ...(espn as object), provider: 'yahoo' } as never)).toBe(false)
  })

  it('needs a login when the league cannot be read from our database', async () => {
    h.leagues.mockRejectedValue(new Error('db down'))
    expect(await connectionReadableWithoutCredential(espn)).toBe(false)
  })
})
