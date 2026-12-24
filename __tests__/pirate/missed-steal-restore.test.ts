// @vitest-environment node
/**
 * A commissioner can reopen a steal the winner forgot to make (owner's decision, 2026-12-23).
 *
 * docs/PIRATE_LEAGUE.md said a commissioner could select for an overdue winner, but a pick window that runs out
 * closes the claim as `passed`, and every commissioner action refused a passed claim. Real engine, in-memory store.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { createInMemoryPrisma } from '../helpers/inMemoryPrisma'
import { assertNotOpenToPirateSelection } from '@/lib/pirate/claimReservation'
import { MISSED_PICK_NOTE, NO_LIST_PICK_NOTE } from '@/lib/pirate/missedSteal'
import {
  commissionerRestorePirateClaim, getPirateDashboard, maintainPirateClaims, passPirateClaim, queuePirateClaimReminders, respondToPirateClaim,
  seedPirateClaims, selectPirateClaim,
} from '@/lib/pirate/service'

const hour = 3_600_000
const day = 24 * hour
const lockOf = (week: number) => new Date(new Date('2026-09-24T00:15:00Z').getTime() + (week - 3) * 7 * day)
const wonAt = new Date(lockOf(3).getTime() + 5 * day)
const missedAt = new Date(wonAt.getTime() + day)

type Options = { rules?: Record<string, unknown>; currentWeek?: number; status?: string; protectedPlayers?: string[]; weeks?: number }

/** Week 3: Ann beat Bob. Bob protected b1, so b2 and b3 can be taken. */
async function league({ rules = {}, currentWeek = 4, status = 'active', protectedPlayers = ['b1'], weeks = 18 }: Options = {}) {
  const { client: db, table } = createInMemoryPrisma()
  await db.league.create({ data: {
    id: 'league', userId: 'commish', platform: 'allfantasy', leagueType: 'pirate', leagueVariant: 'pirate', sport: 'NFL', rosterSize: 5,
    settings: { pirate: rules },
  } })
  await db.redraftSeason.create({ data: {
    id: 'season', leagueId: 'league', season: 2026, status, currentWeek, playoffStartWeek: 15, totalWeeks: 18,
  } })
  for (let week = 3; week <= weeks; week += 1) {
    await db.fantasyScheduleGame.create({ data: { sport: 'NFL', season: '2026', week, kickoffTime: lockOf(week) } })
  }
  await db.redraftMatchup.create({ data: {
    id: 'game3', leagueId: 'league', seasonId: 'season', week: 3, type: 'regular', isMedianMatchup: false, status: 'final',
    homeRosterId: 'ann', awayRosterId: 'bob', homeScore: 120, awayScore: 90,
  } })
  for (const [id, players] of [['ann', ['a1', 'a2']], ['bob', ['b1', 'b2', 'b3']]] as const) {
    await db.redraftRoster.create({ data: { id, seasonId: 'season', leagueId: 'league', ownerId: `${id}-user`, ownerName: id, teamName: `Team ${id}` } })
    await db.roster.create({ data: { id: `row-${id}`, redraftRosterId: id, leagueId: 'league', playerData: { players: [...players] } } })
    for (const playerId of players) {
      await db.redraftRosterPlayer.create({ data: { id: playerId, rosterId: id, playerId, playerName: `Player ${playerId}`, position: 'WR',
        addedAt: new Date(0), droppedAt: null, acquisitionType: 'draft', slotType: 'WR' } })
    }
  }
  await db.pirateProtectionSet.create({ data: {
    id: 'bob-3', leagueId: 'league', seasonId: 'season', week: 3, rosterId: 'bob', playerIds: protectedPlayers, status: 'active', lockAt: lockOf(3),
  } })
  const base = { leagueId: 'league', seasonId: 'season', winnerRosterId: 'ann', loserRosterId: 'bob',
    playerId: null, offeredPlayerId: null, counterPlayerId: null, resolutionNote: null, claimCycle: 0 }
  await db.pirateClaim.create({ data: { ...base, id: 'claim', week: 3, matchupId: 'game3', status: 'awaiting_selection',
    selectionDeadlineAt: missedAt, createdAt: wonAt } })
  return {
    db, table, base,
    claim: () => table('pirateClaim').find((row) => row.id === 'claim')!,
    owner: (playerId: string) => table('redraftRosterPlayer').filter((row) => row.playerId === playerId && !row.droppedAt).map((row) => row.rosterId),
    notices: (event: string) => table('notificationOutbox').filter((row) => row.eventType === event),
    miss: (at = missedAt) => maintainPirateClaims({ leagueId: 'league', now: at }, db),
    restore: (over: Record<string, unknown> = {}) => commissionerRestorePirateClaim({
      leagueId: 'league', claimId: 'claim', actorUserId: 'commish', reason: 'Ann was on a flight', now: new Date(missedAt.getTime() + hour), ...over,
    }, db),
  }
}

afterEach(() => { vi.useRealTimers() })

describe('a commissioner reopens a missed steal', () => {
  it('gives the winner a new window, writes it down and tells both managers', async () => {
    const { claim, table, notices, miss, restore } = await league()
    await miss()
    expect(claim()).toMatchObject({ status: 'passed', resolutionNote: MISSED_PICK_NOTE })

    const now = new Date(missedAt.getTime() + hour)
    await restore({ now })
    // Week 4 locks 23 hours from now, so the 24-hour window stops 3 hours before it.
    expect(lockOf(4).getTime() - now.getTime()).toBe(23 * hour)
    expect(claim()).toMatchObject({ status: 'awaiting_selection', playerId: null, selectionDeadlineAt: new Date(lockOf(4).getTime() - 3 * hour) })
    expect(claim().resolutionNote).toContain('Ann was on a flight')

    expect(table('redraftLeagueTransaction').filter((row) => row.type === 'pirate_claim_restored')).toMatchObject([
      { rosterId: 'ann', metadata: { pirateClaimId: 'claim', week: 3, loserRosterId: 'bob', actorUserId: 'commish', reason: 'Ann was on a flight', previousNote: MISSED_PICK_NOTE } },
    ])
    expect(notices('pirate_claim_restored')).toHaveLength(2) // push and in-app
    expect(notices('pirate_claim_restored')[0]).toMatchObject({ userId: 'ann-user', metadata: { pirateClaimId: 'claim', actionHref: '/league/league?tab=pirate' } })
    expect(notices('pirate_claim_restored')[0]!.body).toContain('Ann was on a flight')
    const against = notices('pirate_claim_restored_against')
    expect(against.map((row) => row.userId)).toEqual(['bob-user', 'bob-user'])
    expect(against[0]!.body).toContain('Team ann')
    expect(against[0]!.body).toContain('Ann was on a flight')
  })

  it('then plays out like any other steal', async () => {
    const { db, claim, owner, miss, restore } = await league()
    await miss()
    await restore()
    const pickAt = new Date(missedAt.getTime() + 2 * hour)
    await selectPirateClaim({ claimId: 'claim', actorUserId: 'ann-user', playerId: 'b2', now: pickAt }, db)
    await respondToPirateClaim({ claimId: 'claim', actorUserId: 'bob-user', action: 'accept', now: new Date(pickAt.getTime() + hour) }, db)
    expect(claim()).toMatchObject({ status: 'transferred', playerId: 'b2' })
    expect(owner('b2')).toEqual(['ann'])
  })

  it('holds the losing team’s unlocked players again until the pick', async () => {
    const { db, miss, restore } = await league()
    await miss()
    const later = new Date(missedAt.getTime() + 2 * hour)
    await expect(assertNotOpenToPirateSelection(db, 'bob', 'b2', later)).resolves.toBeUndefined()
    await restore()
    await expect(assertNotOpenToPirateSelection(db, 'bob', 'b2', later)).rejects.toThrow('can still claim')
    await expect(assertNotOpenToPirateSelection(db, 'bob', 'b1', later)).resolves.toBeUndefined()
  })

  it('can be missed and reopened again, with a fresh notice each time', async () => {
    const { claim, notices, miss, restore } = await league()
    await miss()
    await restore()
    await miss(claim().selectionDeadlineAt as Date)
    expect(claim().status).toBe('passed')
    await restore({ now: new Date((claim().selectionDeadlineAt as Date).getTime() + 60_000) })
    expect(claim().status).toBe('awaiting_selection')
    // The real outbox drops a repeated id, so each reopening needs its own.
    expect(new Set(notices('pirate_claim_restored').map((row) => row.id)).size).toBe(4)
  })

  it('is written once when two commissioners press it together', async () => {
    const { table, miss, restore } = await league()
    await miss()
    const results = await Promise.allSettled([restore(), restore()])
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(table('redraftLeagueTransaction').filter((row) => row.type === 'pirate_claim_restored')).toHaveLength(1)
  })
})

describe('a league that ranks its picks before the matchup', () => {
  const rules = { claimTiming: 'before_matchup' }

  it('lets the winner of a reopened steal pick by hand, and the next sync leaves it open', async () => {
    const { db, claim, restore } = await league({ rules })
    await seedPirateClaims('league', db)
    expect(claim()).toMatchObject({ status: 'passed', resolutionNote: NO_LIST_PICK_NOTE })

    await restore()
    await seedPirateClaims('league', db)
    expect(claim().status).toBe('awaiting_selection')
    await selectPirateClaim({ claimId: 'claim', actorUserId: 'ann-user', playerId: 'b3', now: new Date(missedAt.getTime() + 2 * hour) }, db)
    expect(claim()).toMatchObject({ status: 'pending', playerId: 'b3' })
  })

  it('tells the winner once, not twice', async () => {
    const { db, notices, restore } = await league({ rules })
    await queuePirateClaimReminders('league', db)
    expect(notices('pirate_claim_created')).toHaveLength(2) // the control: an ordinary open claim is announced
    await db.notificationOutbox.deleteMany({ where: { eventType: 'pirate_claim_created' } })
    await seedPirateClaims('league', db)
    await restore()
    await queuePirateClaimReminders('league', db)
    expect(notices('pirate_claim_created')).toEqual([])
    expect(notices('pirate_claim_restored')).toHaveLength(2)
  })

  it('still refuses a hand pick on a steal nobody reopened', async () => {
    const { db } = await league({ rules })
    await expect(selectPirateClaim({ claimId: 'claim', actorUserId: 'ann-user', playerId: 'b3', now: wonAt }, db)).rejects.toThrow('private ranking')
  })
})

describe('what stays closed', () => {
  it('a steal the winner chose to pass on', async () => {
    const { db, claim, restore } = await league()
    await passPirateClaim({ claimId: 'claim', actorUserId: 'ann-user', now: wonAt }, db)
    await expect(restore()).rejects.toThrow('forgot to make')
    expect(claim().status).toBe('passed')
  })

  it.each(['awaiting_selection', 'pending', 'transferred', 'void', 'reversed', 'score_corrected'])('a claim that is %s', async (status) => {
    const { db, claim, restore } = await league()
    await db.pirateClaim.update({ where: { id: 'claim' }, data: { status } })
    await expect(restore()).rejects.toThrow('forgot to make')
    expect(claim().status).toBe(status)
  })

  it('a win the league’s steal limits did not pay', async () => {
    const { db, base, claim, restore } = await league({ rules: { maxStealsPerSeason: 1 } })
    await db.pirateClaim.update({ where: { id: 'claim' }, data: { status: 'passed', resolutionNote: 'This team already used its one steal this season.' } })
    await expect(restore()).rejects.toThrow('forgot to make')
    // Forgotten in week 3, then the season's one steal was used in week 4.
    await db.pirateClaim.update({ where: { id: 'claim' }, data: { resolutionNote: MISSED_PICK_NOTE } })
    await db.pirateClaim.create({ data: { ...base, id: 'later', week: 4, matchupId: 'game4', loserRosterId: 'cy', status: 'transferred' } })
    await expect(restore()).rejects.toThrow('already used its one steal')
    expect(claim().status).toBe('passed')
  })

  it('a steal whose final score now names somebody else', async () => {
    const { db, miss, restore } = await league()
    await miss()
    await db.redraftMatchup.update({ where: { id: 'game3' }, data: { awayScore: 130 } })
    await expect(restore()).rejects.toThrow('no longer names this winner')
  })

  it('a steal with nobody left to take', async () => {
    const { db, claim, miss, restore } = await league({ protectedPlayers: ['b1', 'b2'] })
    await miss()
    await db.redraftRosterPlayer.update({ where: { id: 'b3' }, data: { droppedAt: missedAt } })
    // Added after the week 3 lock, so he was never at risk from that game.
    await db.redraftRosterPlayer.create({ data: { id: 'b4', rosterId: 'bob', playerId: 'b4', playerName: 'Player b4', position: 'WR',
      addedAt: missedAt, droppedAt: null, acquisitionType: 'waiver', slotType: 'BENCH' } })
    await expect(restore()).rejects.toThrow('Nobody from that week can still be taken')
    expect(claim().status).toBe('passed')
  })

  it('another league’s claim, and a request without a real reason', async () => {
    const { miss, restore } = await league()
    await miss()
    await expect(restore({ leagueId: 'other' })).rejects.toThrow('not found')
    await expect(restore({ reason: ' ok ' })).rejects.toThrow('between 5 and 500')
  })
})

describe('steals end with the regular season', () => {
  const duringPlayoffs = new Date(lockOf(15).getTime() + hour)

  it('refuses once the playoffs are being played', async () => {
    const { claim, miss, restore } = await league({ currentWeek: 15, status: 'playoffs' })
    await miss()
    await expect(restore({ now: duringPlayoffs })).rejects.toThrow('ended with the regular season')
    expect(claim().status).toBe('passed')
  })

  it('refuses when too little time is left to pick and answer before the first playoff game', async () => {
    const { miss, restore } = await league({ currentWeek: 15 })
    await miss()
    await expect(restore({ now: new Date(lockOf(15).getTime() - 2 * hour) })).rejects.toThrow('ended with the regular season')
  })

  it('allows it before the first playoff game, and the whole steal finishes by then', async () => {
    const { db, claim, owner, miss, restore } = await league({ currentWeek: 15 })
    await miss()
    const now = new Date(lockOf(15).getTime() - 3 * hour)
    await restore({ now })
    const pickBy = claim().selectionDeadlineAt as Date
    await selectPirateClaim({ claimId: 'claim', actorUserId: 'ann-user', playerId: 'b2', now: new Date(pickBy.getTime() - 60_000) }, db)
    const settlesAt = claim().deadlineAt as Date
    expect(settlesAt.getTime()).toBeLessThanOrEqual(lockOf(15).getTime())
    await maintainPirateClaims({ leagueId: 'league', now: settlesAt }, db)
    expect(owner('b2')).toEqual(['ann'])
  })

  it('allows it in the playoffs when the commissioner lets steals continue', async () => {
    const { claim, miss, restore } = await league({ currentWeek: 15, status: 'playoffs', rules: { playoffClaims: true } })
    await miss()
    await restore({ now: duringPlayoffs })
    expect(claim().status).toBe('awaiting_selection')
  })

  it('refuses a steal from last season once the league has renewed', async () => {
    const { db, claim, miss, restore } = await league({ rules: { playoffClaims: true } })
    await miss()
    await db.redraftSeason.create({ data: { id: 'next', leagueId: 'league', season: 2027, status: 'active', currentWeek: 1, playoffStartWeek: 15, totalWeeks: 18 } })
    await expect(restore()).rejects.toThrow('season is over')
    expect(claim().status).toBe('passed')
  })

  it('refuses in a finished season', async () => {
    const { miss, restore } = await league({ status: 'complete', rules: { playoffClaims: true }, currentWeek: 18 })
    await miss()
    await expect(restore()).rejects.toThrow('season is over')
  })
})

describe('a steal reopened weeks later', () => {
  it('measures both windows from the week being played, not the week it was won', async () => {
    const { db, claim, miss, restore } = await league({ currentWeek: 8 })
    await miss()
    const now = new Date(lockOf(8).getTime() - 10 * hour)
    await restore({ now })
    expect(claim().selectionDeadlineAt).toEqual(new Date(lockOf(8).getTime() - 3 * hour))
    await selectPirateClaim({ claimId: 'claim', actorUserId: 'ann-user', playerId: 'b2', now }, db)
    expect(claim().deadlineAt).toEqual(new Date(lockOf(8).getTime() - hour / 2))
  })

  it('does not offer a player who is already part of another steal', async () => {
    const { db, base, claim, miss, restore } = await league({ currentWeek: 8 })
    await miss()
    await db.pirateClaim.create({ data: { ...base, id: 'other', week: 7, matchupId: 'game7', winnerRosterId: 'cy', playerId: 'b2', status: 'pending', deadlineAt: lockOf(8) } })
    const now = new Date(lockOf(8).getTime() - 10 * hour)
    await restore({ now })
    const board = await getPirateDashboard('league', 'ann-user', db)
    expect(board.claimEligibility.claim).toEqual(['b3'])
    await expect(selectPirateClaim({ claimId: 'claim', actorUserId: 'ann-user', playerId: 'b2', now }, db)).rejects.toThrow('already part of another steal')
    await selectPirateClaim({ claimId: 'claim', actorUserId: 'ann-user', playerId: 'b3', now }, db)
    expect(claim()).toMatchObject({ status: 'pending', playerId: 'b3' })
  })
})

describe('what the Deck offers', () => {
  const flags = async (db: Awaited<ReturnType<typeof league>>['db']) =>
    Object.fromEntries((await getPirateDashboard('league', 'ann-user', db)).claims.map((row) => [row.id, row.missedSteal]))

  it('marks only a forgotten steal that can still be reopened', async () => {
    const { db, base, miss } = await league()
    await miss()
    await db.pirateClaim.create({ data: { ...base, id: 'own-pass', week: 3, matchupId: 'game3', claimCycle: 1, status: 'passed', resolutionNote: 'Winner passed on the claim.' } })
    expect(await flags(db)).toEqual({ claim: true, 'own-pass': false })
    await db.redraftMatchup.update({ where: { id: 'game3' }, data: { awayScore: 130 } })
    expect(await flags(db)).toEqual({ claim: false, 'own-pass': false })
  })

  it('marks nothing once steals are over', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(lockOf(15).getTime() + hour))
    const { db, miss } = await league({ currentWeek: 15, status: 'playoffs' })
    await miss()
    expect(await flags(db)).toEqual({ claim: false })
  })
})
