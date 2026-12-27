/**
 * `GET /api/redraft/season?viewer=1` also says which roster is the signed-in manager's, in a league played on another
 * platform (2026-12-26). The Season Hub opened such a league on the first roster in the list, whoever was reading.
 *
 * Only that question gets the extra field: a league run on AllFantasy, and every caller that does not ask, get the
 * answer they always got.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  season: vi.fn(),
  league: vi.fn(),
  lookup: vi.fn(),
  writeLookup: vi.fn(),
  fantrax: vi.fn(),
}))

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'user-1' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: { redraftSeason: { findFirst: h.season }, league: { findUnique: h.league } } }))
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

  it.each([['allfantasy'], [null]])('[control] a league run on AllFantasy (%s) gets the answer it always got', async (platform) => {
    h.league.mockResolvedValue({ platform })
    const { season } = await ask('leagueId=lg&viewer=1')
    expect(season).toEqual({ ...stored, currentWeek: 7 })
    expect(h.lookup).not.toHaveBeenCalled()
  })

  it('[control] a caller that does not ask gets no extra field and no extra read', async () => {
    const { season } = await ask('leagueId=lg')
    expect(season).toEqual({ ...stored, currentWeek: 7 })
    expect(h.lookup).not.toHaveBeenCalled()
  })
})
