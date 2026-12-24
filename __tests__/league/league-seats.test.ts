/**
 * One seat, five records. `assignLeagueSeat` / `releaseLeagueSeat` must move all of them together,
 * and `countSeatsHeldByPeople` must count people rather than rosters.
 *
 * What each case guards, from the 2026-09-24 membership audit:
 *   - every invite code into a native league answered "League is full": the count excluded only
 *     `orphan-*` rosters, and a native league has an `open-slot-*` roster for every open seat;
 *   - a draft-room claim or commissioner assignment set only `Roster.platformUserId`, so after the
 *     draft the manager got 403 on their own team (the redraft routes check the team claim);
 *   - a seat taken after the draft never reached `RedraftRoster.ownerId`;
 *   - removing a manager only renamed the roster owner, leaving their claim and membership;
 *   - a new holder inherited the team's commissioner flag, which `getLeagueRole` trusts.
 */
import { describe, expect, it } from 'vitest'

import {
  assignLeagueSeat,
  countSeatsHeldByPeople,
  countSeatsHeldByPeopleByLeague,
  releaseLeagueSeat,
} from '@/lib/league/leagueSeats'
import { managedForOwner, readManagedLineups } from '@/lib/inactive-manager/inactiveManagerMode'

type Row = Record<string, any>

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'NOT') return !matches(row, cond as Row)
    if (key === 'OR') return (cond as Row[]).some((alt) => matches(row, alt))
    if (key === 'leagueId_userId') return row.leagueId === cond.leagueId && row.userId === cond.userId
    if (key === 'leagueId_externalId') return row.leagueId === cond.leagueId && row.externalId === cond.externalId
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      if ('in' in cond) return (cond.in as unknown[]).includes(row[key])
      if ('not' in cond) return row[key] !== cond.not
      if ('path' in cond) return row[key]?.[cond.path[0]] === cond.equals
    }
    return row[key] === cond
  })
}

function table(rows: Row[]) {
  return {
    rows,
    create: async ({ data }: { data: Row }) => { const row = { ...data }; rows.push(row); return row },
    findUnique: async ({ where }: { where: Row }) => rows.find((r) => matches(r, where)) ?? null,
    findFirst: async ({ where }: { where?: Row }) => rows.find((r) => matches(r, where)) ?? null,
    findMany: async ({ where }: { where?: Row } = {}) => rows.filter((r) => matches(r, where)),
    update: async ({ where, data }: { where: Row; data: Row }) => {
      const row = rows.find((r) => matches(r, where))
      if (!row) throw new Error(`no row for ${JSON.stringify(where)}`)
      Object.assign(row, data)
      return row
    },
    updateMany: async ({ where, data }: { where: Row; data: Row }) => {
      const hit = rows.filter((r) => matches(r, where))
      hit.forEach((r) => Object.assign(r, data))
      return { count: hit.length }
    },
    deleteMany: async ({ where }: { where: Row }) => {
      const keep = rows.filter((r) => !matches(r, where))
      const count = rows.length - keep.length
      rows.splice(0, rows.length, ...keep)
      return { count }
    },
    upsert: async ({ where, create, update }: { where: Row; create: Row; update: Row }) => {
      const row = rows.find((r) => matches(r, where))
      if (row) return Object.assign(row, update)
      // The real tables are unique on (leagueId, userId) / (leagueId, externalId); a second insert
      // would abort the txn.
      const key = 'externalId' in create ? 'externalId' : 'userId'
      if (rows.some((r) => r.leagueId === create.leagueId && r[key] === create[key])) {
        throw new Error('P2002 unique violation')
      }
      rows.push({ ...create })
      return create
    },
  }
}

function nativeLeague() {
  const db = {
    $queryRaw: async () => [],
    league: table([{ id: 'L', platform: 'manual', userId: 'commish' }]),
    appUser: table([
      { id: 'commish', username: 'commish' },
      { id: 'amy', username: 'amy' },
      { id: 'ben', username: 'ben' },
    ]),
    userProfile: table([{ userId: 'amy', displayName: 'Amy' }, { userId: 'ben', displayName: 'Ben' }]),
    roster: table([
      { id: 'r1', leagueId: 'L', platformUserId: 'commish', playerData: {}, settings: { commissioner: true } },
      ...[2, 3, 4].map((n) => ({
        id: `r${n}`,
        leagueId: 'L',
        platformUserId: `open-slot-L-${n}`,
        playerData: { foundation: { slotNumber: n, openTeam: true } },
        settings: { openSlot: true, aiManaged: false },
      })),
    ]),
    leagueTeam: table([
      { id: 't1', leagueId: 'L', externalId: 'r1', claimedByUserId: 'commish', platformUserId: 'commish', isCommissioner: true, isCoCommissioner: false, role: 'commissioner', isOrphan: false, teamName: "Commish's Team" },
      ...[2, 3, 4].map((n) => ({
        id: `t${n}`, leagueId: 'L', externalId: `r${n}`, claimedByUserId: null, platformUserId: `open-slot-L-${n}`,
        isCommissioner: false, isCoCommissioner: false, role: 'member', isOrphan: true, teamName: `Open Team ${n}`,
      })),
    ]),
    leagueEntrySlot: table([1, 2, 3, 4].map((n) => ({ id: `s${n}`, leagueId: 'L', slotNumber: n, rosterId: `r${n}`, status: n === 1 ? 'FILLED' : 'OPEN' }))),
    redraftLeagueMember: table([{ leagueId: 'L', userId: 'commish', role: 'COMMISSIONER', teamNumber: 1 }]),
    draftSession: table([]),
    leagueAuditLog: table([]),
    waiverClaim: table([]),
    afLeagueTrade: table([]),
    redraftRoster: table([
      { id: 'rr1', leagueId: 'L', seasonId: 'S', ownerId: 'commish', ownerName: 'Commish' },
      ...[2, 3, 4].map((n) => ({ id: `rr${n}`, leagueId: 'L', seasonId: 'S', ownerId: `open-slot-L-${n}`, ownerName: `Open Team ${n}` })),
    ]),
  }
  return db as any
}

describe('countSeatsHeldByPeople', () => {
  it('counts people, not the open-seat rosters a native league is created with', async () => {
    const db = nativeLeague()
    expect(db.roster.rows).toHaveLength(4)
    expect(await countSeatsHeldByPeople(db, 'L')).toBe(1)
  })
})

describe('countSeatsHeldByPeopleByLeague', () => {
  // League discovery counted rosters, so every native league showed as Full with no Join button.
  it('counts people per league, gives 0 to a league nobody has joined, and ignores open seats', async () => {
    const db = nativeLeague()
    db.league.rows.push({ id: 'M', platform: 'manual', userId: 'amy' })
    db.roster.rows.push(
      { id: 'm1', leagueId: 'M', platformUserId: 'amy', playerData: {}, settings: {} },
      { id: 'm2', leagueId: 'M', platformUserId: 'ben', playerData: {}, settings: {} },
      { id: 'm3', leagueId: 'M', platformUserId: 'open-slot-M-3', playerData: {}, settings: { openSlot: true } },
    )
    const counts = await countSeatsHeldByPeopleByLeague(db, ['L', 'M', 'EMPTY'])
    expect(Object.fromEntries(counts)).toEqual({ L: 1, M: 2, EMPTY: 0 })
  })
})

describe('assignLeagueSeat', () => {
  // The dynasty simulation (2026-11-09) found every joined manager still labelled "Open Team N" in a
  // dynasty draft room: the relabel ran for Survivor leagues only.
  it('updates the reserved draft slot in a native league that is NOT Survivor, on join and on leave', async () => {
    const db = nativeLeague()
    expect(db.league.rows[0].survivorMode).toBeFalsy()
    db.draftSession = table([{ id: 'draft', leagueId: 'L', status: 'pre_draft',
      slotOrder: [{ slot: 2, rosterId: 'r2', displayName: 'Open Team 2', open: true }, { slot: 3, rosterId: 'r3', displayName: 'Open Team 3', open: true }] }])
    expect((await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r2', userId: 'amy' })).ok).toBe(true)
    expect(db.draftSession.rows[0].slotOrder[0]).toMatchObject({ rosterId: 'r2', displayName: 'Amy', open: false })
    // Only the claimed seat changes.
    expect(db.draftSession.rows[0].slotOrder[1]).toMatchObject({ rosterId: 'r3', displayName: 'Open Team 3', open: true })
    expect((await releaseLeagueSeat(db, { leagueId: 'L', rosterId: 'r2' })).ok).toBe(true)
    expect(db.draftSession.rows[0].slotOrder[0]).toMatchObject({ rosterId: 'r2', displayName: 'Open Team 2', open: true })
  })

  // This used to read "leaves a draft that has started alone". Seen live on 2026-11-25: two managers
  // who had claimed seats were still "Open Team 2" and "Open Team 3" on the board and on the clock for a
  // whole draft. Owner's call: the label follows the seat during a draft too.
  it.each(['in_progress', 'paused'])('relabels the seat in a draft that is %s, on join and on leave', async (status) => {
    const db = nativeLeague()
    db.draftSession = table([{ id: 'draft', leagueId: 'L', status,
      slotOrder: [{ slot: 2, rosterId: 'r2', displayName: 'Open Team 2', open: true }, { slot: 3, rosterId: 'r3', displayName: 'Open Team 3', open: true }] }])
    expect((await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r2', userId: 'amy' })).ok).toBe(true)
    expect(db.draftSession.rows[0].slotOrder[0]).toMatchObject({ rosterId: 'r2', displayName: 'Amy', open: false })
    expect(db.draftSession.rows[0].slotOrder[1]).toMatchObject({ rosterId: 'r3', displayName: 'Open Team 3', open: true })
    expect(db.draftSession.rows[0].status).toBe(status)
    expect((await releaseLeagueSeat(db, { leagueId: 'L', rosterId: 'r2' })).ok).toBe(true)
    expect(db.draftSession.rows[0].slotOrder[0]).toMatchObject({ rosterId: 'r2', displayName: 'Open Team 2', open: true })
  })

  it('leaves a finished draft alone: its board is the record of who drafted', async () => {
    const db = nativeLeague()
    db.draftSession = table([{ id: 'draft', leagueId: 'L', status: 'completed',
      slotOrder: [{ slot: 2, rosterId: 'r2', displayName: 'Open Team 2', open: true }] }])
    expect((await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r2', userId: 'amy' })).ok).toBe(true)
    expect(db.draftSession.rows[0].slotOrder[0]).toMatchObject({ displayName: 'Open Team 2', open: true })
  })

  it('updates the reserved Survivor draft slot when a manager joins or leaves before the draft', async () => {
    const db = nativeLeague()
    db.league.rows[0].survivorMode = true
    db.draftSession = table([{ id: 'draft', leagueId: 'L', status: 'pre_draft',
      slotOrder: [{ slot: 2, rosterId: 'r2', displayName: 'Open Team 2', open: true }] }])
    expect((await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r2', userId: 'amy' })).ok).toBe(true)
    expect(db.draftSession.rows[0].slotOrder[0]).toMatchObject({ rosterId: 'r2', displayName: 'Amy', open: false })
    expect((await releaseLeagueSeat(db, { leagueId: 'L', rosterId: 'r2' })).ok).toBe(true)
    expect(db.draftSession.rows[0].slotOrder[0]).toMatchObject({ rosterId: 'r2', displayName: 'Open Team 2', open: true })
  })

  it('refuses an ownership change committed after the initial read', async () => {
    const db = nativeLeague()
    const original = db.roster.updateMany
    db.roster.updateMany = async (args: { where: Row; data: Row }) => {
      db.roster.rows.find((r: Row) => r.id === 'r2').platformUserId = 'ben'
      return original(args)
    }
    expect(await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r2', userId: 'amy' })).toMatchObject({ ok: false, code: 'ROSTER_TAKEN' })
    expect(db.roster.rows.find((r: Row) => r.id === 'r2').platformUserId).toBe('ben')
    expect(db.leagueTeam.rows.find((r: Row) => r.id === 't2').claimedByUserId).toBeNull()
    expect(db.redraftLeagueMember.rows.some((r: Row) => r.userId === 'amy')).toBe(false)
  })

  it('writes the roster, team, entry slot, membership and season roster together', async () => {
    const db = nativeLeague()
    const result = await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r3', userId: 'amy' })
    expect(result).toMatchObject({ ok: true, rosterId: 'r3', teamNumber: 3 })

    expect(db.roster.rows.find((r: Row) => r.id === 'r3')).toMatchObject({ platformUserId: 'amy' })
    expect(db.roster.rows.find((r: Row) => r.id === 'r3').playerData.foundation.openTeam).toBe(false)
    expect(db.leagueTeam.rows.find((t: Row) => t.id === 't3')).toMatchObject({
      claimedByUserId: 'amy', platformUserId: 'amy', isOrphan: false, ownerName: 'Amy', teamName: "Amy's Team",
    })
    expect(db.leagueEntrySlot.rows.find((s: Row) => s.id === 's3').status).toBe('FILLED')
    expect(db.redraftLeagueMember.rows.find((m: Row) => m.userId === 'amy')).toMatchObject({ role: 'MEMBER', teamNumber: 3 })
    expect(db.redraftRoster.rows.find((r: Row) => r.id === 'rr3')).toMatchObject({ ownerId: 'amy', ownerName: 'Amy' })
    expect(await countSeatsHeldByPeople(db, 'L')).toBe(2)
  })

  it('writes the manager avatar onto a native open team at claim', async () => {
    const db = nativeLeague()
    db.appUser.rows.find((u: Row) => u.id === 'amy').avatarUrl = 'https://cdn.allfantasy.ai/avatars/amy.png'
    expect(await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r3', userId: 'amy' })).toMatchObject({ ok: true })
    expect(db.leagueTeam.rows.find((t: Row) => t.id === 't3')).toMatchObject({ claimedByUserId: 'amy', avatarUrl: 'https://cdn.allfantasy.ai/avatars/amy.png' })
  })

  it('is safe to run after a membership row already exists (no duplicate insert)', async () => {
    const db = nativeLeague()
    db.redraftLeagueMember.rows.push({ leagueId: 'L', userId: 'amy', role: 'MEMBER', teamNumber: null })
    const result = await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r2', userId: 'amy' })
    expect(result.ok).toBe(true)
    expect(db.redraftLeagueMember.rows.filter((m: Row) => m.userId === 'amy')).toHaveLength(1)
  })

  it('refuses a seat a person holds, and a second seat for the same person', async () => {
    const db = nativeLeague()
    expect(await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r1', userId: 'amy' })).toMatchObject({ ok: false, code: 'ROSTER_TAKEN' })
    await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r2', userId: 'amy' })
    expect(await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r3', userId: 'amy' })).toMatchObject({ ok: false, code: 'ALREADY_HOLDS_ROSTER' })
  })

  it('a league that allows it gives a manager a second team under a key of its own', async () => {
    const db = nativeLeague()
    db.league.rows[0]!.settings = { allow_multi_team_managers: true }
    await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r2', userId: 'amy' })
    const second = await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r3', userId: 'amy' })
    expect(second).toMatchObject({ ok: true, rosterId: 'r3', alreadyHeld: false })
    // The first team keeps her user id as its key; the second has its own and names her as manager.
    expect(db.roster.rows.find((r: Row) => r.id === 'r2')).toMatchObject({ platformUserId: 'amy', managerUserId: 'amy' })
    expect(db.roster.rows.find((r: Row) => r.id === 'r3')).toMatchObject({ platformUserId: 'mgr:amy:r3', managerUserId: 'amy' })
    expect(db.leagueTeam.rows.find((t: Row) => t.externalId === 'r3')).toMatchObject({ claimedByUserId: 'amy', platformUserId: 'mgr:amy:r3', isOrphan: false })
    // Assigning the same team again is a no-op, not a third team.
    expect(await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r3', userId: 'amy' })).toMatchObject({ ok: true, alreadyHeld: true })
    expect(db.roster.rows.find((r: Row) => r.id === 'r3')).toMatchObject({ platformUserId: 'mgr:amy:r3', managerUserId: 'amy' })
  })

  it('a one-seat-per-person format refuses a second team even with the setting stored', async () => {
    const db = nativeLeague()
    db.league.rows[0]!.settings = { allow_multi_team_managers: true }
    db.league.rows[0]!.leagueVariant = 'survivor'
    await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r2', userId: 'amy' })
    expect(await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r3', userId: 'amy' })).toMatchObject({ ok: false, code: 'ALREADY_HOLDS_ROSTER' })
  })

  it('a commissioner hand-off does not pass the commissioner flag to the new holder', async () => {
    const db = nativeLeague()
    const result = await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r1', userId: 'ben', replaceExisting: true })
    expect(result.ok).toBe(true)
    expect(db.leagueTeam.rows.find((t: Row) => t.id === 't1')).toMatchObject({ claimedByUserId: 'ben', isCommissioner: false, role: 'member' })
    // The league owner stays a member (commissioner by League.userId), just without a team.
    expect(db.redraftLeagueMember.rows.find((m: Row) => m.userId === 'commish')).toBeTruthy()
  })

  it('refuses a user id that is not a person', async () => {
    const db = nativeLeague()
    expect(await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r2', userId: 'nobody' })).toMatchObject({ ok: false, code: 'USER_NOT_FOUND' })
  })
})

describe('assignLeagueSeat — a native seat with no team row (2026-10-01)', () => {
  /*
   * Production: 33 of 120 native rosters had no `LeagueTeam`, and this function only UPDATED one, so
   * a claim left the manager with no team for the member check, the Career Wire or the standings.
   */
  const withoutTeam = (db: any, rosterId: string) => {
    db.leagueTeam.rows.splice(db.leagueTeam.rows.findIndex((t: Row) => t.externalId === rosterId), 1)
    return db
  }

  it('🛑 creates the team row, claimed by the new holder', async () => {
    const db = withoutTeam(nativeLeague(), 'r3')
    expect(await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r3', userId: 'amy' })).toMatchObject({ ok: true })
    expect(db.leagueTeam.rows.filter((t: Row) => t.externalId === 'r3')).toEqual([
      expect.objectContaining({
        leagueId: 'L', claimedByUserId: 'amy', platformUserId: 'amy', isOrphan: false,
        isCommissioner: false, role: 'member', ownerName: 'Amy', teamName: "Amy's Team",
      }),
    ])
  })

  it('the league owner taking a team-less seat gets the commissioner role on it', async () => {
    const db = withoutTeam(nativeLeague(), 'r1')
    db.roster.rows.find((r: Row) => r.id === 'r1').platformUserId = 'open-slot-L-1'
    await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r1', userId: 'commish' })
    expect(db.leagueTeam.rows.find((t: Row) => t.externalId === 'r1')).toMatchObject({ isCommissioner: true, role: 'commissioner' })
  })

  it('re-asserting a seat already held repairs an UNCLAIMED team row (the join route used to write one)', async () => {
    const db = nativeLeague()
    db.roster.rows.find((r: Row) => r.id === 'r2').platformUserId = 'amy'
    Object.assign(db.leagueTeam.rows.find((t: Row) => t.id === 't2'), { claimedByUserId: null, platformUserId: null, isOrphan: false })
    expect(await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r2', userId: 'amy' })).toMatchObject({ ok: true, alreadyHeld: true })
    expect(db.leagueTeam.rows.filter((t: Row) => t.externalId === 'r2')).toEqual([
      expect.objectContaining({ id: 't2', claimedByUserId: 'amy', platformUserId: 'amy' }),
    ])
  })

  it('an IMPORTED seat with no team row is left without one — its provider sync owns those rows', async () => {
    const db = withoutTeam(nativeLeague(), 'r3')
    db.league.rows[0].platform = 'sleeper'
    expect(await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r3', userId: 'amy' })).toMatchObject({ ok: true })
    expect(db.leagueTeam.rows.some((t: Row) => t.externalId === 'r3')).toBe(false)
  })
})

describe('assignLeagueSeat — a team Chimmy was running', () => {
  const CHIMMY = { source: 'chimmy_autopilot' }

  it('drops the bids and offers Chimmy left waiting, and nobody else’s', async () => {
    const db = nativeLeague()
    await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r2', userId: 'amy' })
    await releaseLeagueSeat(db, { leagueId: 'L', rosterId: 'r2' })
    db.waiverClaim.rows.push(
      { id: 'chimmy', leagueId: 'L', rosterId: 'r2', status: 'pending', metadata: CHIMMY },
      { id: 'done', leagueId: 'L', rosterId: 'r2', status: 'processed', metadata: CHIMMY },
      { id: 'other-team', leagueId: 'L', rosterId: 'r3', status: 'pending', metadata: CHIMMY },
      { id: 'person', leagueId: 'L', rosterId: 'r2', status: 'pending', metadata: null },
    )
    db.afLeagueTrade.rows.push(
      { id: 'sent', leagueId: 'L', proposerRosterId: 'r2', status: 'pending', metadata: CHIMMY },
      { id: 'received', leagueId: 'L', proposerRosterId: 'r3', receiverRosterId: 'r2', status: 'pending', metadata: null },
    )
    expect((await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r2', userId: 'ben' })).ok).toBe(true)
    expect(Object.fromEntries(db.waiverClaim.rows.map((r: Row) => [r.id, r.status]))).toEqual({ chimmy: 'cancelled', done: 'processed', 'other-team': 'pending', person: 'pending' })
    expect(Object.fromEntries(db.afLeagueTrade.rows.map((r: Row) => [r.id, r.status]))).toEqual({ sent: 'cancelled', received: 'pending' })
  })

  it('leaves Chimmy’s entry for the hourly run, which tells the commissioner and then removes it', async () => {
    const db = nativeLeague()
    await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r2', userId: 'amy' })
    await releaseLeagueSeat(db, { leagueId: 'L', rosterId: 'r2' })
    const entry = { since: 's', byUserId: 'commish', ownerUserId: 'orphan-r2', autopilot: { style: 'win_now', since: 's', byUserId: 'commish' } }
    db.league.rows[0].settings = { af_managed_lineups: { r2: entry } }
    await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r2', userId: 'ben' })
    const kept = readManagedLineups(db.league.rows[0].settings).r2!
    // Still there to be reported, and already not Chimmy's to run: it names the empty seat, not Ben.
    expect(managedForOwner(kept, db.roster.rows.find((r: Row) => r.id === 'r2')!.platformUserId)).toBe('new_owner')
  })
})

describe('releaseLeagueSeat', () => {
  it('keeps a record of who left a native team, so Chimmy can follow how they ran it', async () => {
    const db = nativeLeague()
    await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r2', userId: 'amy' })
    expect((await releaseLeagueSeat(db, { leagueId: 'L', rosterId: 'r2' })).ok).toBe(true)
    expect(db.leagueAuditLog.rows).toEqual([expect.objectContaining({
      leagueId: 'L', entityType: 'roster', entityId: 'r2', actionType: 'chimmy.former_manager_seat_released',
      metadata: { managerUserId: 'amy', teamName: "Amy's Team" },
    })])
    // Emptying a seat nobody has says nothing about a manager.
    expect((await releaseLeagueSeat(db, { leagueId: 'L', rosterId: 'r2' })).ok).toBe(true)
    expect(db.leagueAuditLog.rows).toHaveLength(1)
  })

  it('takes the person out of every record and leaves the seat open for the next join', async () => {
    const db = nativeLeague()
    await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r2', userId: 'amy' })
    const released = await releaseLeagueSeat(db, { leagueId: 'L', rosterId: 'r2' })
    expect(released).toMatchObject({ ok: true, previousOwner: 'amy' })

    expect(db.roster.rows.find((r: Row) => r.id === 'r2')).toMatchObject({ platformUserId: 'orphan-r2' })
    expect(db.roster.rows.find((r: Row) => r.id === 'r2').playerData.foundation.openTeam).toBe(true)
    expect(db.leagueTeam.rows.find((t: Row) => t.id === 't2')).toMatchObject({ claimedByUserId: null, isOrphan: true })
    expect(db.leagueEntrySlot.rows.find((s: Row) => s.id === 's2').status).toBe('OPEN')
    expect(db.redraftLeagueMember.rows.find((m: Row) => m.userId === 'amy')).toBeUndefined()
    expect(db.redraftRoster.rows.find((r: Row) => r.id === 'rr2').ownerId).toBe('roster:r2')

    // And the next person to take it inherits the season roster.
    await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r2', userId: 'ben' })
    expect(db.redraftRoster.rows.find((r: Row) => r.id === 'rr2').ownerId).toBe('ben')
  })
})

describe('a finished season keeps the names it was played under (dynasty walkthrough, 2026-12-01)', () => {
  it('a takeover moves the team on every season, but last season still shows who played it', async () => {
    const db = nativeLeague()
    db.redraftRoster.rows.push({
      id: 'rr2-2025', leagueId: 'L', seasonId: 'S2025', ownerId: 'open-slot-L-2', ownerName: 'Dana', teamName: 'Dana Dynasty', season: { status: 'complete' },
    })
    await assignLeagueSeat(db, { leagueId: 'L', rosterId: 'r2', userId: 'amy' })
    // The team is still one team across seasons: the id moves.
    expect(db.redraftRoster.rows.find((r: Row) => r.id === 'rr2-2025')).toMatchObject({ ownerId: 'amy', ownerName: 'Dana', teamName: 'Dana Dynasty' })
    expect(db.redraftRoster.rows.find((r: Row) => r.id === 'rr2')).toMatchObject({ ownerId: 'amy', ownerName: 'Amy' })

    // Released: the open seat's label goes on the current season only.
    await releaseLeagueSeat(db, { leagueId: 'L', rosterId: 'r2' })
    expect(db.redraftRoster.rows.find((r: Row) => r.id === 'rr2-2025')).toMatchObject({ ownerId: 'roster:r2', ownerName: 'Dana', teamName: 'Dana Dynasty' })
  })
})
