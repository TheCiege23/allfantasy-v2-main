/**
 * `GET /api/redraft/season?viewer=1` also says which roster is the signed-in manager's (2026-12-26 for a league played
 * on another platform, 2026-12-27 for one run on AllFantasy). The Season Hub opened on the first roster in the list,
 * whoever was reading.
 *
 * Only that question gets the extra field: every caller that does not ask gets the answer it always got.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  season: vi.fn(),
  league: vi.fn(),
  lookup: vi.fn(),
  writeLookup: vi.fn(),
  fantrax: vi.fn(),
  held: vi.fn(),
  generic: vi.fn(),
  coOwned: vi.fn(),
  cookie: vi.fn(),
}))

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'user-1' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: h.cookie }) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    redraftSeason: { findFirst: h.season },
    league: { findUnique: h.league },
    roster: { findMany: h.held, findFirst: h.generic },
  },
}))
vi.mock('@/lib/team-coowners/access', () => ({ acceptedCoOwnerRosterId: h.coOwned }))
vi.mock('@/lib/league/league-access', () => ({ assertLeagueMember: vi.fn(async () => ({ ok: true })), assertLeagueCommissioner: vi.fn() }))
vi.mock('@/lib/post-draft', () => ({ ensurePostDraftFinalized: vi.fn() }))
vi.mock('@/lib/season-week', () => ({ resolveEffectiveRedraftWeek: vi.fn(async () => 7) }))
vi.mock('@/lib/redraft/fantraxNativePresentation', () => ({ loadFantraxNativePresentation: h.fantrax }))
vi.mock('@/lib/redraft/redraftRosterIdentity', () => ({
  resolveRedraftRosterLookupReadOnly: h.lookup,
  resolveRedraftRosterLookup: h.writeLookup,
}))

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/redraft/season/route'

const stored = { id: 'season-1', leagueId: 'lg', season: 2026, sport: 'NBA', currentWeek: 1, playoffStartWeek: 15, rosters: [{ id: 'r0' }, { id: 'r2' }] }
const ask = async (query: string) => {
  const res = await GET(new NextRequest(`http://localhost/api/redraft/season?${query}`))
  return { status: res.status, season: (await res.json()).season }
}

beforeEach(() => {
  vi.clearAllMocks()
  h.season.mockResolvedValue(stored)
  h.league.mockResolvedValue({ platform: 'sleeper' })
  h.lookup.mockResolvedValue({ roster: { id: 'r2' } })
  h.fantrax.mockResolvedValue(null)
  h.held.mockResolvedValue([])
  h.generic.mockResolvedValue(null)
  h.coOwned.mockResolvedValue(null)
  h.cookie.mockReturnValue(undefined)
})

describe('GET /api/redraft/season, the reader’s own roster', () => {
  it('🛑 names it when a league from another platform is asked with viewer=1', async () => {
    const { status, season } = await ask('leagueId=lg&viewer=1')
    expect(status).toBe(200)
    expect(season).toEqual({ ...stored, currentWeek: 7, viewerRosterId: 'r2' })
    expect(h.lookup).toHaveBeenCalledWith({ userId: 'user-1', seasonId: 'season-1', leagueId: 'lg' })
  })

  it('🛑 only looks: opening the page never repairs who owns a roster', async () => {
    await ask('leagueId=lg&viewer=1')
    expect(h.writeLookup).not.toHaveBeenCalled()
  })

  it('names it for a Fantrax league, which is answered from its own presentation', async () => {
    h.league.mockResolvedValue({ platform: 'fantrax' })
    h.fantrax.mockResolvedValue({ source: 'fantrax', currentWeek: 9, playoffStartWeek: 20 })
    const { season } = await ask('leagueId=lg&viewer=1')
    expect(season).toMatchObject({ source: 'fantrax', currentWeek: 9, playoffStartWeek: 20, viewerRosterId: 'r2' })
  })

  it.each([
    ['no roster is theirs', () => h.lookup.mockResolvedValue({ roster: null })],
    ['the lookup fails', () => h.lookup.mockRejectedValue(new Error('timeout'))],
  ])('answers the season with no roster named when %s', async (_name, arrange) => {
    arrange()
    const { status, season } = await ask('leagueId=lg&viewer=1')
    expect(status).toBe(200)
    expect(season).toEqual({ ...stored, currentWeek: 7, viewerRosterId: null })
  })

  it.each([['sleeper'], ['allfantasy']])('[control] a caller that does not ask (%s) gets no extra field and no extra read', async (platform) => {
    h.league.mockResolvedValue({ platform })
    const { season } = await ask('leagueId=lg')
    expect(season).toEqual({ ...stored, currentWeek: 7 })
    expect(h.lookup).not.toHaveBeenCalled()
    expect(h.held).not.toHaveBeenCalled()
  })
})

describe('GET /api/redraft/season, the reader’s own roster in a league run on AllFantasy', () => {
  const mine = async () => (await ask('leagueId=lg&viewer=1')).season.viewerRosterId
  beforeEach(() => {
    h.league.mockResolvedValue({ platform: 'allfantasy' })
  })

  it.each([['allfantasy'], [null]])('🛑 names the team they run (platform %s)', async (platform) => {
    h.league.mockResolvedValue({ platform })
    h.lookup.mockResolvedValue({ roster: null })
    h.held.mockResolvedValue([{ id: 'generic-2', redraftRosterId: 'r2' }])
    const { season } = await ask('leagueId=lg&viewer=1')
    expect(season).toEqual({ ...stored, currentWeek: 7, viewerRosterId: 'r2' })
    expect(h.writeLookup).not.toHaveBeenCalled()
  })

  it('🛑 with two teams, names the one they last switched to in the league header', async () => {
    h.lookup.mockResolvedValue({ roster: { id: 'r0' } })
    h.held.mockResolvedValue([{ id: 'generic-0', redraftRosterId: 'r0' }, { id: 'generic-2', redraftRosterId: 'r2' }])
    h.cookie.mockReturnValue({ value: 'generic-2' })
    expect(await mine()).toBe('r2')
  })

  it('names the team they co-own when they run none', async () => {
    h.lookup.mockResolvedValue({ roster: null })
    h.coOwned.mockResolvedValue('generic-2')
    h.generic.mockResolvedValue({ redraftRosterId: 'r2' })
    expect(await mine()).toBe('r2')
  })

  it('🛑 never names a roster this season does not have', async () => {
    h.lookup.mockResolvedValue({ roster: { id: 'r2' } })
    h.held.mockResolvedValue([{ id: 'generic-2', redraftRosterId: 'last-seasons-row' }])
    expect(await mine()).toBe('r2')
  })

  it.each([
    ['they have no team here', () => h.held.mockResolvedValue([])],
    ['the read fails', () => h.held.mockRejectedValue(new Error('timeout'))],
  ])('names none, and still answers the season, when %s', async (_name, arrange) => {
    h.lookup.mockResolvedValue({ roster: null })
    arrange()
    const { status, season } = await ask('leagueId=lg&viewer=1')
    expect(status).toBe(200)
    expect(season).toEqual({ ...stored, currentWeek: 7, viewerRosterId: null })
  })
})
