/**
 * The same player on two teams, through a draft (owner, 2026-11-30, dynasty list). A follow-up draft (rookie,
 * supplemental, dispersal) drops every rostered player by id and by name. A rostered prospect (`fantrax:` /
 * `apifootball:`) since linked to a pro IS that pro, but his stored name can differ from the pool's ("JP Dorval" vs
 * "Jean-Pierre Dorval") — measured: the name check alone left that pro on the board. The board now also drops the
 * linked pro's ids, read through the same bridge scoring uses.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { linkedProIdsForRosteredProspects } from '@/lib/devy/prospectCallUps'
import { applyDraftModePoolFiltersWithState } from '@/lib/draft-room/getResolvedDraftPoolForLeague'
import { SOCCER_YOUTH_LINKS_CACHE_KEY } from '@/lib/redraft/rosterGameLogIdBridge'

type Identity = { id: string; rollingInsightsId: string | null; sleeperId: string | null; fantraxId?: string | null }
function fakeDb(identities: Identity[], links: Record<string, string> = {}) {
  return {
    sportsDataCache: { findUnique: vi.fn(async ({ where }: { where: { cacheKey: string } }) => (where.cacheKey === SOCCER_YOUTH_LINKS_CACHE_KEY ? { data: { links } } : null)) },
    playerIdentityMap: {
      findMany: vi.fn(async ({ where }: { where: { fantraxId?: { in: string[] }; id?: { in: string[] } } }) =>
        identities.filter((r) => (where.fantraxId ? where.fantraxId.in.includes(r.fantraxId ?? '') : where.id ? where.id.in.includes(r.id) : false))),
    },
  }
}

describe('linkedProIdsForRosteredProspects (real bridge)', () => {
  it('an MLB/NHL prospect linked by Fantrax id → his identity, Rolling Insights and Sleeper ids', async () => {
    const db = fakeDb([{ id: 'p-dorval', rollingInsightsId: '4300', sleeperId: '77', fantraxId: 'zz' }])
    expect([...(await linkedProIdsForRosteredProspects(db as never, 'NHL', ['fantrax:zz', 'fantrax:nope', '1234']))].sort()).toEqual(['4300', '77', 'p-dorval'])
  })

  it('a SOCCER youth linked through the stored link map', async () => {
    const db = fakeDb([{ id: 'p-nwaneri', rollingInsightsId: '4100', sleeperId: null }], { '11': 'p-nwaneri' })
    expect([...(await linkedProIdsForRosteredProspects(db as never, 'SOCCER', ['apifootball:11']))].sort()).toEqual(['4100', 'p-nwaneri'])
  })

  it('CONTROL: an unlinked prospect, a sport with no call-ups, or no prospects adds nothing', async () => {
    const db = fakeDb([])
    expect((await linkedProIdsForRosteredProspects(db as never, 'NHL', ['fantrax:zz'])).size).toBe(0)
    expect((await linkedProIdsForRosteredProspects(fakeDb([{ id: 'x', rollingInsightsId: '1', sleeperId: null, fantraxId: 'zz' }]) as never, 'NFL', ['fantrax:zz'])).size).toBe(0)
    expect((await linkedProIdsForRosteredProspects(db as never, 'MLB', ['660271'])).size).toBe(0)
  })
})

describe('the follow-up draft board', () => {
  const e = (playerId: string, name: string) => ({ playerId, name, position: 'C', team: 'MTL' }) as never
  const board = [e('4300', 'Jean-Pierre Dorval'), e('4400', 'Someone Else')]
  const rostered = [{ playerId: 'fantrax:zz', playerName: 'JP Dorval' }]

  it('🛑 by name alone the linked pro stays listed; with his linked ids he is off the board', () => {
    const nameOnly = applyDraftModePoolFiltersWithState(board, { draftModeLabel: 'rookie' }, rostered, 'NHL')
    expect(nameOnly.entries.map((x: { name: string }) => x.name)).toEqual(['Jean-Pierre Dorval', 'Someone Else'])
    const withLinks = applyDraftModePoolFiltersWithState(board, { draftModeLabel: 'rookie' }, [...rostered, { playerId: '4300', playerName: null }], 'NHL')
    expect(withLinks.entries.map((x: { name: string }) => x.name)).toEqual(['Someone Else'])
  })

  it('the board builder passes the linked pro ids into that filter', () => {
    expect(readFileSync('lib/draft-room/getResolvedDraftPoolForLeague.ts', 'utf8')).toMatch(
      /const linkedPros = await linkedProIdsForRosteredProspects\(prisma as never, sport, rostered\.map\(\(r\) => r\.playerId\)\)[\s\S]{0,300}\.\.\.\[\.\.\.linkedPros\]\.map\(\(playerId\) => \(\{ playerId, playerName: null \}\)\)/,
    )
  })
})
