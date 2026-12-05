/**
 * Renewal's "remove these managers" takes them out of their team (best ball season-end audit 2026-12-04, finding 9).
 *
 * Before: the renew route marked the removed manager's `LeagueTeam` an orphan and wrote "Removed" over its name, after
 * the season engine had already copied every owner into next season. Next season's `RedraftRoster.ownerId`, the
 * draft room's `Roster.platformUserId`, `LeagueTeam.claimedByUserId` and `RedraftLeagueMember` all still named them,
 * so they kept their team, drafted for it and passed every member check. Every sport except NBA's own path.
 *
 * These run the REAL `releaseLeagueSeat` over an in-memory database, and judge membership by the four columns
 * `resolveLeagueMembership` reads (lib/league-access.ts).
 */
import { describe, expect, it } from 'vitest'
import { releaseRemovedManagers } from '@/lib/redraft/offseason/releaseRemovedManagers'
import { isLeagueMember, makeMemoryDb as makeDb } from '../helpers/memoryDb'

const isMember = (tables: Record<string, Array<Record<string, any>>>, userId: string) => isLeagueMember(tables, 'L1', userId)

/** A native NFL league after its 2026 season, renewed into 2027: next season's teams already copied from last. */
function renewedLeague() {
  return {
    league: [{ id: 'L1', platform: 'allfantasy', userId: 'commish' }],
    roster: [
      { id: 'R-a', leagueId: 'L1', platformUserId: 'commish', managerUserId: null, playerData: {} },
      { id: 'R-b', leagueId: 'L1', platformUserId: 'user-b', managerUserId: 'user-b', playerData: {} },
      { id: 'R-c', leagueId: 'L1', platformUserId: 'user-c', managerUserId: null, playerData: {} },
    ],
    leagueTeam: [
      { id: 'T-a', leagueId: 'L1', externalId: 'R-a', platformUserId: 'commish', claimedByUserId: 'commish', isCommissioner: true, isOrphan: false, ownerName: 'Commish' },
      { id: 'T-b', leagueId: 'L1', externalId: 'R-b', platformUserId: 'user-b', claimedByUserId: 'user-b', isCommissioner: false, isOrphan: false, ownerName: 'Bea' },
      { id: 'T-c', leagueId: 'L1', externalId: 'R-c', platformUserId: 'user-c', claimedByUserId: 'user-c', isCommissioner: false, isOrphan: false, ownerName: 'Cal' },
    ],
    redraftLeagueMember: [
      { leagueId: 'L1', userId: 'commish', teamNumber: 1 },
      { leagueId: 'L1', userId: 'user-b', teamNumber: 2 },
      { leagueId: 'L1', userId: 'user-c', teamNumber: 3 },
    ],
    redraftSeason: [
      { id: 'S2026', leagueId: 'L1', season: 2026, status: 'complete' },
      { id: 'S2027', leagueId: 'L1', season: 2027, status: 'setup' },
    ],
    redraftRoster: [
      { id: 'rr-a-26', leagueId: 'L1', seasonId: 'S2026', ownerId: 'commish', ownerName: 'Commish', managerUserId: null },
      { id: 'rr-b-26', leagueId: 'L1', seasonId: 'S2026', ownerId: 'user-b', ownerName: 'Bea', managerUserId: null },
      { id: 'rr-c-26', leagueId: 'L1', seasonId: 'S2026', ownerId: 'user-c', ownerName: 'Cal', managerUserId: null },
      // Next season, cloned from last by ensureNextRedraftSeasonShell: the removed manager is still the owner.
      { id: 'rr-a-27', leagueId: 'L1', seasonId: 'S2027', ownerId: 'commish', ownerName: 'Commish', managerUserId: null },
      { id: 'rr-b-27', leagueId: 'L1', seasonId: 'S2027', ownerId: 'user-b', ownerName: 'Bea', managerUserId: null },
      { id: 'rr-c-27', leagueId: 'L1', seasonId: 'S2027', ownerId: 'user-c', ownerName: 'Cal', managerUserId: null },
    ],
    leagueEntrySlot: [{ leagueId: 'L1', rosterId: 'R-b', status: 'FILLED' }],
    draftSession: [{
      id: 'D2027', leagueId: 'L1', status: 'pre_draft',
      slotOrder: [{ slot: 1, rosterId: 'R-c', displayName: 'Cal' }, { slot: 2, rosterId: 'R-b', displayName: 'Bea' }, { slot: 3, rosterId: 'R-a', displayName: 'Commish' }],
    }],
  }
}

describe('a manager removed at renewal', () => {
  it('[control] before the release they own next season and pass the member check', () => {
    const { tables } = makeDb(renewedLeague())
    expect(isMember(tables, 'user-b')).toBe(true)
    expect(tables.redraftRoster.find((r) => r.id === 'rr-b-27')!.ownerId).toBe('user-b')
  })

  it('🛑 no longer owns the team next season, and is no longer a member', async () => {
    const { db, tables } = makeDb(renewedLeague())
    const r = await releaseRemovedManagers(db, { leagueId: 'L1', teamIds: ['T-b'] })
    expect(r).toEqual({ released: 1 })

    expect(tables.redraftRoster.find((x) => x.id === 'rr-b-27')).toMatchObject({ ownerId: 'roster:R-b', ownerName: 'Open team', managerUserId: null })
    expect(tables.roster.find((x) => x.id === 'R-b')).toMatchObject({ platformUserId: 'orphan-R-b', managerUserId: null })
    expect(tables.leagueTeam.find((x) => x.id === 'T-b')).toMatchObject({ claimedByUserId: null, isOrphan: true, ownerName: 'Open team' })
    expect(tables.redraftLeagueMember.some((x) => x.userId === 'user-b')).toBe(false)
    expect(isMember(tables, 'user-b')).toBe(false)
  })

  it('the team stays in the league, open for the next manager, with its draft seat labelled open', async () => {
    const { db, tables } = makeDb(renewedLeague())
    await releaseRemovedManagers(db, { leagueId: 'L1', teamIds: ['T-b'] })
    expect(tables.roster.map((x) => x.id)).toEqual(['R-a', 'R-b', 'R-c'])
    expect(tables.leagueEntrySlot[0]!.status).toBe('OPEN')
    expect(tables.draftSession[0]!.slotOrder[1]).toMatchObject({ rosterId: 'R-b', displayName: 'Open Team 2', open: true })
  })

  it('last season still reads as the season they played', async () => {
    const { db, tables } = makeDb(renewedLeague())
    await releaseRemovedManagers(db, { leagueId: 'L1', teamIds: ['T-b'] })
    // The owner key moves (it is how a team is matched season to season); the finished season's name does not.
    expect(tables.redraftRoster.find((x) => x.id === 'rr-b-26')).toMatchObject({ ownerId: 'roster:R-b', ownerName: 'Bea' })
  })

  it('everyone else is untouched', async () => {
    const { db, tables } = makeDb(renewedLeague())
    await releaseRemovedManagers(db, { leagueId: 'L1', teamIds: ['T-b'] })
    expect(isMember(tables, 'user-c')).toBe(true)
    expect(isMember(tables, 'commish')).toBe(true)
    expect(tables.redraftRoster.find((x) => x.id === 'rr-c-27')!.ownerId).toBe('user-c')
    expect(tables.leagueTeam.find((x) => x.id === 'T-c')).toMatchObject({ claimedByUserId: 'user-c', isOrphan: false, ownerName: 'Cal' })
  })

  it("the commissioner's own team is never released, even when its id is sent", async () => {
    const { db, tables, writes } = makeDb(renewedLeague())
    expect(await releaseRemovedManagers(db, { leagueId: 'L1', teamIds: ['T-a'] })).toEqual({ released: 0 })
    expect(writes).toEqual([])
    expect(tables.roster.find((x) => x.id === 'R-a')!.platformUserId).toBe('commish')
  })

  it("the league owner's team is kept even if it is not flagged as the commissioner's", async () => {
    const seed = renewedLeague()
    seed.leagueTeam[0]!.isCommissioner = false
    const { db, writes } = makeDb(seed)
    expect(await releaseRemovedManagers(db, { leagueId: 'L1', teamIds: ['T-a'] })).toEqual({ released: 0 })
    expect(writes).toEqual([])
  })

  it('a team matched by its holder when it does not name its roster (an older team row)', async () => {
    const seed = renewedLeague()
    seed.leagueTeam[1]!.externalId = 'legacy-ext-b'
    const { db, tables } = makeDb(seed)
    expect(await releaseRemovedManagers(db, { leagueId: 'L1', teamIds: ['T-b'] })).toEqual({ released: 1 })
    expect(tables.roster.find((x) => x.id === 'R-b')!.platformUserId).toBe('orphan-R-b')
    expect(tables.leagueTeam.find((x) => x.id === 'T-b')).toMatchObject({ claimedByUserId: null, isOrphan: true })
    expect(isMember(tables, 'user-b')).toBe(false)
  })

  it('nothing to remove, an unknown id, another league’s team or a non-string: no reads, no writes', async () => {
    const { db, writes } = makeDb(renewedLeague())
    expect(await releaseRemovedManagers(db, { leagueId: 'L1', teamIds: [] })).toEqual({ released: 0 })
    expect(await releaseRemovedManagers(db, { leagueId: 'L1', teamIds: undefined })).toEqual({ released: 0 })
    expect(await releaseRemovedManagers(db, { leagueId: 'L1', teamIds: ['nope', 42, null] })).toEqual({ released: 0 })
    expect(await releaseRemovedManagers(db, { leagueId: 'OTHER', teamIds: ['T-b'] })).toEqual({ released: 0 })
    expect(writes).toEqual([])
  })
})
