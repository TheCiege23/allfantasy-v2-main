/**
 * @vitest-environment node
 *
 * Which season roster a viewer gets when their platform id runs two teams in one league.
 *
 * An id shared by several teams is never a new season roster's key (`seasonRosterOwnerKeys`), so those
 * teams are keyed by their own row — and an older row may still be keyed by the shared id. Asked for
 * both at once, the database answers with either: the viewer of team 10 opened team 5's lineup.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ db: null as any }))
vi.mock('@/lib/prisma', async () => {
  const { createInMemoryPrisma } = await import('../helpers/inMemoryPrisma')
  h.db = createInMemoryPrisma()
  return { prisma: h.db.client }
})

import { resolveRedraftRosterLookup, resolveRedraftRosterLookupReadOnly } from '@/lib/redraft/redraftRosterIdentity'

const L = 'league-1'
const ME = 'af-user'
const row = (id: string) => h.db.table('redraftRoster').find((r: any) => r.id === id)

function seed(claimed: '5' | '10' | null) {
  h.db.reset()
  h.db.table('redraftSeason').push({ id: 's', leagueId: L, createdAt: new Date() })
  for (const n of ['5', '10'] as const) {
    h.db.table('leagueTeam').push({
      id: `team-${n}`, leagueId: L, externalId: n, ownerName: 'Owner', teamName: `Team ${n}`, avatarUrl: null,
      platformUserId: 'swid', claimedByUserId: claimed === n ? ME : null,
    })
  }
  // The older row is stored first and holds the shared id; the added one is keyed by its team.
  h.db.table('redraftRoster').push(
    { id: 'row-5', seasonId: 's', leagueId: L, ownerId: 'swid', ownerName: 'Owner', teamName: 'Team 5', avatarUrl: null },
    { id: 'row-10', seasonId: 's', leagueId: L, ownerId: 'team-10', ownerName: 'Owner', teamName: 'Team 10', avatarUrl: null },
  )
}

describe('the viewer', () => {
  beforeEach(() => seed(null))

  it('🛑 who claimed the team keyed by its own row gets that team, not the other one under their id', async () => {
    seed('10')
    const out = await resolveRedraftRosterLookupReadOnly({ userId: ME, leagueId: L })
    expect(out.roster?.id).toBe('row-10')
  })

  it('who claimed the team keyed by the shared id gets that one', async () => {
    seed('5')
    expect((await resolveRedraftRosterLookupReadOnly({ userId: ME, leagueId: L })).roster?.id).toBe('row-5')
  })

  it("🛑 takes over a row keyed by their own team, so every reader that asks by account finds it", async () => {
    seed('10')
    const out = await resolveRedraftRosterLookup({ userId: ME, leagueId: L })
    expect(out).toMatchObject({ repairedOwnerId: ME, roster: { id: 'row-10', ownerId: ME } })
    expect(row('row-10').ownerId).toBe(ME)
    expect(row('row-5').ownerId).toBe('swid')
  })
})

describe('a team asked for by name', () => {
  it('🛑 is that team, whichever of the two holds the shared id', async () => {
    seed(null)
    expect((await resolveRedraftRosterLookup({ userId: ME, leagueId: L, requestedRosterId: 'team-10' })).roster?.id).toBe('row-10')
    expect((await resolveRedraftRosterLookup({ userId: ME, leagueId: L, requestedRosterId: 'team-5' })).roster?.id).toBe('row-5')
  })

  it('🛑 and with nobody claiming it, its own key is never swapped for the shared one', async () => {
    seed(null)
    h.db.table('redraftRoster').shift()
    await resolveRedraftRosterLookup({ userId: ME, leagueId: L, requestedRosterId: 'team-10' })
    expect(row('row-10').ownerId).toBe('team-10')
  })
})
