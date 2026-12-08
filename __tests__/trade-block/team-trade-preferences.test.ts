// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyTradePreferences, tradeBlockPositions } from '@/lib/trade-block/teamTradePreferences'

const mocks = vi.hoisted(() => ({
  member: true, user: 'member', post: null as Record<string, unknown> | null,
  claim: 'member', held: ['pitcher'],
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/league-access', () => ({ resolveLeagueAccess: async () => ({ isMember: mocks.member }) }))
vi.mock('@/lib/platform/current-user', () => ({ resolvePlatformUser: async () => ({ appUserId: mocks.user }) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: async () => ({ id: 'league', sport: 'MLB', platform: 'fantrax', leagueType: 'dynasty' }) },
    roster: { findMany: async () => [
      { id: 'mine', platformUserId: 'host-manager', playerData: { source_team_id: 'host-team', players: mocks.held } },
      { id: 'other', platformUserId: 'other-manager', playerData: { source_team_id: 'other-team', players: ['other-player'] } },
    ] },
    leagueTeam: { findMany: async () => [
      { externalId: 'host-team', teamName: 'My team', platformUserId: 'host-manager', claimedByUserId: mocks.claim },
      { externalId: 'other-team', teamName: 'Other', platformUserId: 'other-manager', claimedByUserId: 'someone-else' },
    ] },
    leagueTradeBlockPost: {
      findMany: async () => mocks.post ? [mocks.post] : [],
      upsert: async ({ create }: { create: Record<string, unknown> }) => { mocks.post = create },
      deleteMany: async () => { mocks.post = null },
    },
  },
}))
vi.mock('@/lib/decision-os/trade/tradePlayers', () => ({
  playerIdSpaceFor: () => ({ provider: 'fantrax' }),
  rosteredIdsOf: (roster: { players: string[] }) => roster.players,
  resolveTradePlayers: async (ids: string[]) => new Map(ids.map((id) => [id, { ok: true, name: 'Player ' + id, position: 'SP' }])),
}))

import { GET, PUT, DELETE } from '@/app/api/leagues/[leagueId]/trades/block/route'

const ctx = { params: Promise.resolve({ leagueId: 'league' }) }
const url = 'https://example.test/api/leagues/league/trades/block'
const update = (rosterId: string, playerIds = ['pitcher']) => PUT(new Request(url, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ rosterId, details: { ...emptyTradePreferences, playerIds, offeringPositions: ['SP'],
    seekingPositions: ['RF', 'CF'], seekingAssets: ['picks', 'young'], note: '  Can add a pick.  ' } }),
}), ctx)

beforeEach(() => {
  mocks.member = true
  mocks.user = 'member'
  mocks.post = null
  mocks.claim = 'member'
  mocks.held = ['pitcher']
})

describe('team trade block', () => {
  it('publishes multiple preferences for a verified imported team and hides assets after they leave', async () => {
    expect((await update('mine')).status).toBe(200)
    const posted = (await (await GET(new Request(url), ctx)).json()).posts[0]
    expect(posted.details).toMatchObject({
      offeringPositions: ['SP'], seekingPositions: ['RF', 'CF'], seekingAssets: ['picks', 'young'], note: 'Can add a pick.',
    })
    expect(posted.players).toMatchObject([{ id: 'pitcher' }])
    expect(posted).not.toHaveProperty('publishedBy')
    mocks.held = []
    expect((await (await GET(new Request(url), ctx)).json()).posts[0].players).toEqual([])
    mocks.claim = 'new-manager'
    expect((await (await GET(new Request(url), ctx)).json()).posts).toEqual([])
  })
  it('requires membership, team ownership, and player ownership', async () => {
    expect((await update('other')).status).toBe(403)
    expect((await update('mine', ['other-player'])).status).toBe(409)
    mocks.member = false
    expect((await GET(new Request(url), ctx)).status).toBe(403)
    expect((await update('mine')).status).toBe(403)
  })
  it('lets the original manager remove their post', async () => {
    await update('mine')
    expect((await DELETE(new Request(url + '?rosterId=other'), ctx)).status).toBe(403)
    expect((await DELETE(new Request(url + '?rosterId=mine'), ctx)).status).toBe(200)
    expect(mocks.post).toBeNull()
  })
  it('offers distinct baseball outfield positions and football defense', () => {
    expect(tradeBlockPositions('MLB', ['IL', 'UT'])).toEqual(expect.arrayContaining(['SP', 'RF', 'CF', 'UT']))
    expect(tradeBlockPositions('NFL', ['BN', 'SFX'])).toEqual(expect.arrayContaining(['QB', 'RB', 'DL', 'SFX']))
    expect(tradeBlockPositions('NFL', ['BN'])).not.toContain('BN')
  })
})
