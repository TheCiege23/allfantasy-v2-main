/**
 * A chopped Guilly team is out for the season, and nobody new is seated on it.
 *
 * A chop marks a team out but leaves an unclaimed team exactly as open as it was (`openTeam`, an `open-slot-*`
 * owner). No join path looked at the chop, so a manager joining by code was handed the lowest-numbered open team
 * even when it had already been chopped: an empty roster that can never score. The one seat writer
 * (`assignLeagueSeat`) now refuses a chopped team whichever path asks, and the automatic claim skips it and takes
 * the next open team that is still playing.
 *
 * The controls matter as much as the refusals: taking over a LIVE open team mid-season is how an abandoned team
 * gets a manager back (lib/league-join/postDraftJoinLock.ts) and must keep working, a league that is not a native
 * Guilly league must not change at all, and last season's chops must not lock the next season's sign-up.
 */
import { describe, expect, it } from 'vitest'

import { claimPlaceholderRoster } from '@/lib/league-import/placeholderClaim'
import { assignLeagueSeat, choppedSeatRosterIds } from '@/lib/league/leagueSeats'

import { chop, CHOP_DAY, league, type Row } from './choppedGuillyLeagueDb'

const joiner = { appUserId: 'amy', displayName: 'Amy', sleeperUsername: null, email: 'amy@test.local' }

describe('assignLeagueSeat on a chopped Guilly team', () => {
  it('refuses to seat a new manager on a chopped open team, and writes nothing', async () => {
    const db = league()
    chop(db, 2)
    const seat = await assignLeagueSeat(db, { leagueId: 'G', rosterId: 'r2', userId: 'amy' })
    expect(seat).toMatchObject({ ok: false, code: 'TEAM_CHOPPED' })
    // The words a manager reads: "Guilly" is never spelled out as "Guillotine", and the adoption route maps
    // "no longer open" to a 409.
    expect((seat as { message: string }).message).toMatch(/chopped/)
    expect((seat as { message: string }).message).toMatch(/no longer open/)
    expect((seat as { message: string }).message).not.toMatch(/guillotine/i)
    expect(db.roster.rows.find((r: Row) => r.id === 'r2').platformUserId).toBe('open-slot-G-2')
    expect(db.leagueTeam.rows.find((t: Row) => t.id === 't2').claimedByUserId).toBeNull()
    expect(db.redraftLeagueMember.rows.some((m: Row) => m.userId === 'amy')).toBe(false)
  })

  it('refuses when the only mark is the season roster flag', async () => {
    const db = league()
    db.redraftRoster.rows.find((r: Row) => r.id === 'rr3').isEliminated = true
    expect(await assignLeagueSeat(db, { leagueId: 'G', rosterId: 'r3', userId: 'amy' })).toMatchObject({ ok: false, code: 'TEAM_CHOPPED' })
  })

  it('refuses when the chop row is keyed by the season roster instead of the league roster', async () => {
    const db = league()
    db.guillotineRosterState.rows.push({ leagueId: 'G', rosterId: 'rr4', choppedAt: CHOP_DAY, choppedInPeriod: 3 })
    expect(await assignLeagueSeat(db, { leagueId: 'G', rosterId: 'r4', userId: 'amy' })).toMatchObject({ ok: false, code: 'TEAM_CHOPPED' })
  })

  it('does not let a commissioner hand a chopped team to someone else', async () => {
    const db = league()
    db.roster.rows.find((r: Row) => r.id === 'r2').platformUserId = 'ben'
    chop(db, 2)
    const seat = await assignLeagueSeat(db, { leagueId: 'G', rosterId: 'r2', userId: 'amy', replaceExisting: true })
    expect(seat).toMatchObject({ ok: false, code: 'TEAM_CHOPPED' })
    expect(db.roster.rows.find((r: Row) => r.id === 'r2').platformUserId).toBe('ben')
  })

  // CONTROL. A chopped manager keeps their league; re-running the writer for them must not start failing.
  it('still answers for the manager who already holds the chopped team', async () => {
    const db = league()
    db.roster.rows.find((r: Row) => r.id === 'r2').platformUserId = 'ben'
    chop(db, 2)
    expect(await assignLeagueSeat(db, { leagueId: 'G', rosterId: 'r2', userId: 'ben' })).toMatchObject({ ok: true, alreadyHeld: true })
  })

  // CONTROL. Taking over a live open team mid-season is deliberate and stays exactly as it was.
  it('still seats a new manager on a live open team in the same league, mid-season', async () => {
    const db = league()
    chop(db, 2)
    const seat = await assignLeagueSeat(db, { leagueId: 'G', rosterId: 'r3', userId: 'amy' })
    expect(seat).toMatchObject({ ok: true, rosterId: 'r3', teamNumber: 3, alreadyHeld: false })
    expect(db.roster.rows.find((r: Row) => r.id === 'r3').platformUserId).toBe('amy')
    expect(db.leagueTeam.rows.find((t: Row) => t.id === 't3')).toMatchObject({ claimedByUserId: 'amy', isOrphan: false })
    expect(db.redraftRoster.rows.find((r: Row) => r.id === 'rr3').ownerId).toBe('amy')
  })

  // CONTROL. Last year's chops are cleared only after next year's draft; they must not lock the sign-up.
  it('ignores a chop from before the current season started', async () => {
    const db = league()
    db.guillotineRosterState.rows.push({ leagueId: 'G', rosterId: 'r2', choppedAt: new Date('2025-11-04T08:00:00Z'), choppedInPeriod: 9 })
    expect(await choppedSeatRosterIds(db, 'G')).toEqual(new Set())
    expect((await assignLeagueSeat(db, { leagueId: 'G', rosterId: 'r2', userId: 'amy' })).ok).toBe(true)
  })

  // CONTROL. Once the season is over every team but the champion is chopped; the offseason must stay joinable.
  it('ignores every chop once the season is complete', async () => {
    const db = league()
    chop(db, 2)
    db.redraftSeason.rows[0].status = 'complete'
    expect(await choppedSeatRosterIds(db, 'G')).toEqual(new Set())
    expect((await assignLeagueSeat(db, { leagueId: 'G', rosterId: 'r2', userId: 'amy' })).ok).toBe(true)
  })

  // CONTROL. The same rows in a league that is not a native Guilly league change nothing and are never read.
  it.each([
    ['a redraft league', { guillotineMode: false, leagueType: 'redraft' }],
    ['an imported Guilly league', { platform: 'sleeper' }],
    ['a Survivor league', { survivorMode: true }],
  ])('leaves %s alone, without reading the chop tables', async (_label, flags) => {
    const db = league(flags)
    chop(db, 2)
    expect(await choppedSeatRosterIds(db, 'G')).toEqual(new Set())
    expect((await assignLeagueSeat(db, { leagueId: 'G', rosterId: 'r2', userId: 'amy' })).ok).toBe(true)
    expect(db.guillotineRosterState.reads).toBe(0)
    expect(db.redraftSeason.reads).toBe(0)
  })
})

describe('choppedSeatRosterIds', () => {
  it('names chopped teams by league roster id, whichever mark or key recorded the chop', async () => {
    const db = league()
    chop(db, 2)
    db.guillotineRosterState.rows.push({ leagueId: 'G', rosterId: 'rr3', choppedAt: CHOP_DAY, choppedInPeriod: 3 })
    // A row for a team that was never chopped is not a chop.
    db.guillotineRosterState.rows.push({ leagueId: 'G', rosterId: 'r4', choppedAt: null, choppedInPeriod: null })
    expect(await choppedSeatRosterIds(db, 'G')).toEqual(new Set(['r2', 'r3']))
  })
})

describe('claimPlaceholderRoster in a Guilly league with a chopped open team', () => {
  it('skips the chopped lowest-numbered open team and takes the next one still playing', async () => {
    const db = league()
    chop(db, 2)
    const claim = await claimPlaceholderRoster({ tx: db, leagueId: 'G', candidate: joiner })
    expect(claim).toEqual({ claimed: true, rosterId: 'r3', matchedBy: 'native_open_slot' })
    expect(db.roster.rows.find((r: Row) => r.id === 'r2').platformUserId).toBe('open-slot-G-2')
    expect(db.roster.rows.find((r: Row) => r.id === 'r3').platformUserId).toBe('amy')
  })

  it('claims nothing when every open team left has been chopped', async () => {
    const db = league()
    chop(db, 2)
    chop(db, 3)
    chop(db, 4)
    expect(await claimPlaceholderRoster({ tx: db, leagueId: 'G', candidate: joiner })).toEqual({ claimed: false })
    expect(db.roster.rows.filter((r: Row) => r.platformUserId === 'amy')).toEqual([])
  })

  it('does not match a returning manager back onto their chopped team by name', async () => {
    const db = league()
    chop(db, 2)
    db.leagueTeam.rows.find((t: Row) => t.id === 't2').ownerName = 'Amy'
    const claim = await claimPlaceholderRoster({ tx: db, leagueId: 'G', candidate: joiner })
    expect(claim).toMatchObject({ claimed: true, rosterId: 'r3' })
  })

  // CONTROL. With nothing chopped the lowest-numbered open team is still the one handed out.
  it('takes the lowest-numbered open team when nothing is chopped', async () => {
    const db = league()
    expect(await claimPlaceholderRoster({ tx: db, leagueId: 'G', candidate: joiner })).toMatchObject({ claimed: true, rosterId: 'r2' })
  })

  // CONTROL. A league that is not a native Guilly league hands out the lowest-numbered open team as before.
  it('is unchanged for a league that is not a Guilly league', async () => {
    const db = league({ guillotineMode: false, leagueType: 'redraft' })
    chop(db, 2)
    expect(await claimPlaceholderRoster({ tx: db, leagueId: 'G', candidate: joiner })).toMatchObject({ claimed: true, rosterId: 'r2' })
    expect(db.guillotineRosterState.reads).toBe(0)
  })
})
