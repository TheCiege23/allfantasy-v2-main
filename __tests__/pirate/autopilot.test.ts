// @vitest-environment node
/**
 * Pirate rules that run themselves (audit, December 2026): locks that carry over, steals undone after a
 * scoring correction, the season cap, the wait before robbing the same team, locks by standing, the
 * overdue-roster count and what Chimmy is told about whom to protect. Real engines, in-memory store.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', async () => {
  const { inMemoryPrisma } = await import('../helpers/inMemoryPrisma')
  return { prisma: inMemoryPrisma.client, default: inMemoryPrisma.client }
})

import { createInMemoryPrisma, inMemoryPrisma } from '../helpers/inMemoryPrisma'
import {
  CARRYOVER_ACTOR, carryOverPirateLocks, CORRECTION_ACTOR, countOverduePirateRosters, reverseCorrectedPirateSteals, runPirateAutopilot,
} from '@/lib/pirate/autopilot'
import { lockLimitForStanding, stealLimitReason } from '@/lib/pirate/balance'
import { readPirateLockAdvice } from '@/lib/pirate/lockAdvice'
import { readHostedPirateShield } from '@/lib/pirate/shield'
import { readPirateRules } from '@/lib/pirate/rules'
import { savePirateProtections, seedPirateClaims, selectPirateClaim, settlePirateClaim } from '@/lib/pirate/service'
import { NATIVE_PLAYER_SCORE_SOURCE } from '@/lib/redraft/nativePlayerWeeklyScores'

const hour = 3_600_000
const day = 24 * hour
const week3 = new Date('2026-09-24T00:15:00Z')
const week4 = new Date(week3.getTime() + 7 * day)
const betweenWeeks = new Date(week3.getTime() + 5 * day)
const duringWeek4 = new Date(week4.getTime() + hour)

type Store = ReturnType<typeof createInMemoryPrisma>

async function seed(store: Store, rules: Record<string, unknown> = {}, options: { currentWeek?: number; week3Final?: boolean } = {}) {
  const db = store.client
  await db.league.create({ data: {
    id: 'league', userId: 'commish', platform: 'allfantasy', leagueType: 'pirate', sport: 'NFL', rosterSize: 3, settings: { pirate: rules },
  } })
  await db.redraftSeason.create({ data: {
    id: 'season', leagueId: 'league', season: 2026, status: 'active', currentWeek: options.currentWeek ?? 4, playoffStartWeek: 15, totalWeeks: 18,
  } })
  for (const [week, kickoffTime] of [[3, week3], [4, week4], [5, new Date(week4.getTime() + 7 * day)]] as const) {
    await db.fantasyScheduleGame.create({ data: { sport: 'NFL', season: '2026', week, kickoffTime } })
  }
  await db.redraftMatchup.create({ data: {
    id: 'game3', leagueId: 'league', seasonId: 'season', week: 3, type: 'regular', isMedianMatchup: false,
    status: options.week3Final === false ? 'active' : 'final', homeRosterId: 'ann', awayRosterId: 'bob', homeScore: 120, awayScore: 90,
  } })
  for (const [id, players] of [['ann', ['a1', 'a2', 'a3']], ['bob', ['b1', 'b2', 'b3']]] as const) {
    await db.redraftRoster.create({ data: { id, seasonId: 'season', leagueId: 'league', ownerId: `${id}-user`, ownerName: id } })
    await db.roster.create({ data: { id: `row-${id}`, redraftRosterId: id, leagueId: 'league', playerData: { players: [...players] } } })
    for (const playerId of players) {
      await db.redraftRosterPlayer.create({ data: { id: playerId, rosterId: id, playerId, playerName: `Player ${playerId}`, position: 'WR',
        addedAt: new Date(0), droppedAt: null, acquisitionType: 'draft', slotType: 'WR' } })
    }
  }
  const locks = (rosterId: string, playerIds: string[], week = 3, status = 'active') => db.pirateProtectionSet.create({ data: {
    id: `${rosterId}-${week}`, leagueId: 'league', seasonId: 'season', week, rosterId, playerIds, status, lockAt: week === 3 ? week3 : week4,
  } })
  return {
    db, locks, table: store.table,
    set: (rosterId: string, week: number) => store.table('pirateProtectionSet').find((row) => row.rosterId === rosterId && row.week === week),
    owner: (playerId: string) => store.table('redraftRosterPlayer').filter((row) => row.playerId === playerId && !row.droppedAt).map((row) => row.rosterId),
  }
}

const fresh = (rules?: Record<string, unknown>, options?: Parameters<typeof seed>[2]) => seed(createInMemoryPrisma(), rules, options)

describe('last week’s locks carry over', () => {
  const on = { keepLastWeekLocks: true, protectionLimit: 2 }

  it('copies them for a manager who saved nothing, once games start, and only once', async () => {
    const { db, locks, set, table } = await fresh(on)
    await locks('bob', ['b1', 'b2'])
    expect(await carryOverPirateLocks('league', duringWeek4, db)).toBe(1)
    expect(set('bob', 4)).toMatchObject({ playerIds: ['b1', 'b2'], lockAt: week4, actorUserId: CARRYOVER_ACTOR })
    expect(await carryOverPirateLocks('league', duringWeek4, db)).toBe(0)
    expect(table('pirateProtectionSet').filter((row) => row.week === 4)).toHaveLength(1)
    expect(table('redraftLeagueTransaction').filter((row) => row.type === 'pirate_locks_carried')).toMatchObject([{ rosterId: 'bob', metadata: { week: 4, fromWeek: 3 } }])
  })

  it('never runs while the manager can still choose', async () => {
    const { db, locks, set } = await fresh(on)
    await locks('bob', ['b1'])
    expect(await carryOverPirateLocks('league', betweenWeeks, db)).toBe(0)
    expect(set('bob', 4)).toBeUndefined()
  })

  it('leaves a saved choice alone, even an empty one', async () => {
    const { db, locks, set } = await fresh(on)
    await locks('bob', ['b1'])
    await savePirateProtections({ leagueId: 'league', actorUserId: 'bob-user', rosterId: 'bob', week: 4, playerIds: [], now: betweenWeeks }, db)
    expect(await carryOverPirateLocks('league', duringWeek4, db)).toBe(0)
    expect(set('bob', 4)!.playerIds).toEqual([])
  })

  it('drops players who left, who arrived after the lock, or who no longer fit the limit', async () => {
    const { db, locks, set } = await fresh(on)
    await locks('bob', ['b1', 'b2', 'b3', 'gone'])
    await db.redraftRosterPlayer.update({ where: { id: 'b1' }, data: { droppedAt: betweenWeeks } })
    expect(await carryOverPirateLocks('league', duringWeek4, db)).toBe(1)
    expect(set('bob', 4)!.playerIds).toEqual(['b2', 'b3'])

    const late = await fresh(on)
    await late.locks('bob', ['b1'])
    await late.db.redraftRosterPlayer.update({ where: { id: 'b1' }, data: { addedAt: duringWeek4 } })
    expect(await carryOverPirateLocks('league', new Date(duringWeek4.getTime() + hour), late.db)).toBe(0)
  })

  it('looks past a week the commissioner forfeited', async () => {
    const { db, locks, set } = await fresh(on)
    await locks('bob', ['b2'], 2)
    await locks('bob', ['b1'], 3, 'void')
    await carryOverPirateLocks('league', duringWeek4, db)
    expect(set('bob', 4)!.playerIds).toEqual(['b2'])
  })

  it('does nothing in a league that has not turned it on', async () => {
    const { db, locks } = await fresh({ protectionLimit: 2 })
    await locks('bob', ['b1'])
    expect(await runPirateAutopilot('league', duringWeek4, db)).toEqual({ carried: 0, reversed: 0 })
  })
})

describe('a scoring correction undoes the steal', () => {
  async function stolen(rules: Record<string, unknown> = { autoReverseCorrections: true }) {
    const league = await fresh(rules)
    await league.db.pirateClaim.create({ data: { id: 'claim', leagueId: 'league', seasonId: 'season', week: 3, matchupId: 'game3',
      winnerRosterId: 'ann', loserRosterId: 'bob', playerId: 'b1', offeredPlayerId: 'a3', status: 'pending',
      selectedAt: week3, deadlineAt: betweenWeeks } })
    await settlePirateClaim({ claimId: 'claim', timeout: true, note: 'test', now: betweenWeeks }, league.db)
    expect(league.owner('b1')).toEqual(['ann'])
    expect(league.owner('a3')).toEqual(['bob'])
    const later = new Date(betweenWeeks.getTime() + hour)
    return { ...league, later, rescore: (homeScore: number | null, awayScore: number | null, status = 'final') =>
      league.db.redraftMatchup.update({ where: { id: 'game3' }, data: { homeScore, awayScore, status } }) }
  }

  it('sends both players home, tells both managers and opens the real winner’s claim', async () => {
    const { db, rescore, later, owner, table } = await stolen()
    await rescore(90, 91)
    expect(await reverseCorrectedPirateSteals('league', later, db)).toBe(1)
    expect(owner('b1')).toEqual(['bob'])
    expect(owner('a3')).toEqual(['ann'])
    const claims = table('pirateClaim')
    expect(claims.find((row) => row.id === 'claim')).toMatchObject({ status: 'reversed', reversedByUserId: CORRECTION_ACTOR })
    expect(claims.find((row) => row.id !== 'claim')).toMatchObject({ winnerRosterId: 'bob', loserRosterId: 'ann', claimCycle: 1 })
    expect(table('notificationOutbox').filter((row) => row.eventType === 'pirate_steal_undone').map((row) => `${row.userId}:${row.channel}`).sort())
      .toEqual(['ann-user:in_app', 'ann-user:push', 'bob-user:in_app', 'bob-user:push'])
    expect(await reverseCorrectedPirateSteals('league', later, db)).toBe(0)
    expect(table('pirateClaim')).toHaveLength(2)
  })

  it('a tie undoes it and opens nothing', async () => {
    const { db, rescore, later, owner, table } = await stolen()
    await rescore(100, 100)
    expect(await reverseCorrectedPirateSteals('league', later, db)).toBe(1)
    expect(owner('b1')).toEqual(['bob'])
    expect(table('pirateClaim')).toHaveLength(1)
  })

  it.each([
    ['the winner still won', 95, 94, 'final'],
    ['a score is missing', null, 91, 'final'],
    ['the game was reopened', 90, 91, 'active'],
  ])('does nothing when %s', async (_name, home, away, status) => {
    const { db, rescore, later, owner } = await stolen()
    await rescore(home, away, status)
    expect(await reverseCorrectedPirateSteals('league', later, db)).toBe(0)
    expect(owner('b1')).toEqual(['ann'])
  })

  it('waits while games are on, and leaves a player who moved on to the commissioner', async () => {
    const { db, rescore, later, owner, table } = await stolen()
    await rescore(90, 91)
    expect(await reverseCorrectedPirateSteals('league', duringWeek4, db)).toBe(0)
    await db.redraftRosterPlayer.updateMany({ where: { playerId: 'b1', rosterId: 'ann' }, data: { droppedAt: later } })
    expect(await reverseCorrectedPirateSteals('league', later, db)).toBe(0)
    expect(owner('a3')).toEqual(['bob'])
    expect(table('pirateClaim')[0]).toMatchObject({ status: 'transferred' })
  })

  it('is the commissioner’s job in a league that has not turned it on', async () => {
    const { db, rescore, later, owner } = await stolen({})
    await rescore(90, 91)
    expect(await reverseCorrectedPirateSteals('league', later, db)).toBe(0)
    expect(owner('b1')).toEqual(['ann'])
  })
})

describe('limits on stealing', () => {
  const past = (week: number, loserRosterId: string, status = 'transferred', id = `past-${week}`) => ({
    id, leagueId: 'league', seasonId: 'season', week, matchupId: `old-${id}`, winnerRosterId: 'ann', loserRosterId, status, playerId: 'x',
  })

  it('closes a win past the season cap with the reason on it', async () => {
    const { db, table } = await fresh({ maxStealsPerSeason: 1 })
    await db.pirateClaim.create({ data: past(1, 'cat') })
    await seedPirateClaims('league', db)
    expect(table('pirateClaim').find((row) => row.matchupId === 'game3')).toMatchObject({
      status: 'passed', resolutionNote: 'This team already used its one steal this season.' })
    expect(table('notificationOutbox').filter((row) => row.eventType === 'pirate_claim_created')).toHaveLength(0)
  })

  it.each(['reversed', 'void', 'passed', 'awaiting_selection'])('a %s claim does not use up a steal', async (status) => {
    const { db, table } = await fresh({ maxStealsPerSeason: 1 })
    await db.pirateClaim.create({ data: past(1, 'cat', status) })
    await seedPirateClaims('league', db)
    expect(table('pirateClaim').find((row) => row.matchupId === 'game3')!.status).toBe('awaiting_selection')
  })

  it('waits before the same team can be robbed again, and only the same team', async () => {
    const rules = { maxStealsPerSeason: 0, stealCooldownWeeks: 2 }
    const history = [{ week: 1, winnerRosterId: 'ann', loserRosterId: 'bob' }]
    const claim = (week: number, loserRosterId = 'bob', winnerRosterId = 'ann') => stealLimitReason(rules, { week, winnerRosterId, loserRosterId }, history)
    expect(claim(2)).toContain('wait 2 weeks')
    expect(claim(3)).toContain('wait 2 weeks')
    expect(claim(4)).toBeNull()
    expect(claim(3, 'cat')).toBeNull()
    expect(claim(3, 'ann', 'bob')).toBeNull()
  })

  it('refuses the second of two open picks when the first one used the last steal', async () => {
    const { db } = await fresh({ maxStealsPerSeason: 1 })
    await seedPirateClaims('league', db)
    const open = (await db.pirateClaim.findMany({ where: { status: 'awaiting_selection' } }))[0]!
    await db.pirateClaim.create({ data: past(2, 'cat', 'pending') })
    await expect(selectPirateClaim({ claimId: open.id, actorUserId: 'ann-user', playerId: 'b1', now: betweenWeeks }, db)).rejects.toThrow('already used')
  })

  it('changes nothing in a league without limits', async () => {
    const { db, table } = await fresh({})
    for (let week = 1; week <= 2; week++) await db.pirateClaim.create({ data: past(week, 'bob') })
    await seedPirateClaims('league', db)
    expect(table('pirateClaim').find((row) => row.matchupId === 'game3')!.status).toBe('awaiting_selection')
  })
})

describe('locks by standing', () => {
  const table = [5, 4, 3, 2, 1, 0].map((wins, i) => ({ id: `t${i + 1}`, wins, losses: 5 - wins, ties: 0, pointsFor: 500 - i }))

  it('takes one from the top third, gives one to the bottom third and leaves the middle', () => {
    expect(table.map((team) => lockLimitForStanding(3, 4, table, team.id))).toEqual([2, 2, 3, 3, 4, 4])
  })
  it('stays between two and five', () => {
    expect(lockLimitForStanding(2, 4, table, 't1')).toBe(2)
    expect(lockLimitForStanding(5, 4, table, 't6')).toBe(5)
  })
  it('waits for three finished weeks and breaks a level record on points', () => {
    expect(lockLimitForStanding(3, 3, table, 't6')).toBe(3)
    const level = table.map((team, i) => ({ ...team, wins: 2, losses: 2, pointsFor: i }))
    expect(lockLimitForStanding(3, 5, level, 't6')).toBe(2)
  })
  it('is the limit a save is checked against', async () => {
    const store = createInMemoryPrisma()
    const { db } = await seed(store, { standingsLocks: true, protectionLimit: 2 })
    await db.redraftRoster.create({ data: { id: 'cat', seasonId: 'season', leagueId: 'league', ownerId: 'cat-user', ownerName: 'cat' } })
    for (const [id, wins] of [['cat', 3], ['ann', 2], ['bob', 0]] as const) await db.redraftRoster.update({ where: { id }, data: { wins, losses: 3 - wins } })
    const save = (id: string, playerIds: string[]) =>
      savePirateProtections({ leagueId: 'league', actorUserId: `${id}-user`, rosterId: id, week: 4, playerIds, now: betweenWeeks }, db)
    await expect(save('ann', ['a1', 'a2', 'a3'])).rejects.toThrow('up to 2')
    await expect(save('bob', ['b1', 'b2', 'b3'])).resolves.toMatchObject({ message: '3 of 3 players protected.' })
  })
})

describe('what the commissioner, trade advice and Chimmy are told', () => {
  it('counts a team once its time to drop someone has run out and it is still over', async () => {
    const { db } = await fresh({})
    const league = { id: 'league', sport: 'NFL', settings: {}, rosterSize: 3 }
    const claim = { leagueId: 'league', seasonId: 'season', week: 2, winnerRosterId: 'ann', loserRosterId: 'bob', status: 'transferred' }
    await db.pirateClaim.create({ data: { ...claim, id: 'over', overflowGraceUntil: week3 } })
    expect(await countOverduePirateRosters(league, 'season', betweenWeeks, db)).toBe(0)
    await db.redraftRosterPlayer.create({ data: { id: 'a4', rosterId: 'ann', playerId: 'a4', droppedAt: null } })
    expect(await countOverduePirateRosters(league, 'season', betweenWeeks, db)).toBe(1)
    expect(await countOverduePirateRosters(league, 'season', new Date(week3.getTime() - hour), db)).toBe(0)
  })

  it('ranks the manager’s players on finished league scores only, and stops at the lock', async () => {
    const { db, locks } = await fresh({ protectionLimit: 2 })
    await locks('bob', ['b2'], 4)
    const score = (playerId: string, week: number, points: number, isFinalized = true) => db.leaguePlayerWeeklyScore.create({ data: {
      id: `${playerId}-${week}`, leagueId: 'league', seasonYear: 2026, source: NATIVE_PLAYER_SCORE_SOURCE, playerId, week, points, isFinalized } })
    await score('b1', 2, 10); await score('b1', 3, 20); await score('b2', 3, 18); await score('b3', 3, 99, false); await score('a1', 3, 50)
    const advice = await readPirateLockAdvice('league', 'bob-user', betweenWeeks, db)
    expect(advice).toContain('may lock 2 players for week 4. Locked now: Player b2.')
    expect(advice).toContain('Player b2 (WR) 18.0 in 1; Player b1 (WR) 15.0 in 2.')
    expect(advice).not.toContain('99')
    expect(advice).not.toContain('Player a1')
    expect(await readPirateLockAdvice('league', 'bob-user', duringWeek4, db)).toBeNull()
    expect(await readPirateLockAdvice('league', 'stranger', betweenWeeks, db)).toBeNull()
  })

  describe('a hosted team’s real locks', () => {
    beforeEach(() => {
      for (const model of ['league', 'redraftSeason', 'fantasyScheduleGame', 'redraftMatchup', 'redraftRoster', 'roster', 'redraftRosterPlayer', 'pirateProtectionSet']) {
        inMemoryPrisma.table(model).length = 0
      }
    })
    it('come from the saved set, with the league’s own lock count', async () => {
      const { locks } = await seed(inMemoryPrisma as Store, { protectionLimit: 4 })
      await locks('bob', ['b1', 'b2'], 4)
      expect(await readHostedPirateShield('league', 'row-bob', betweenWeeks)).toEqual({ protectedIds: ['b1', 'b2'], limit: 4, basis: null })
    })
    it('say nothing is saved yet before the lock, and that nobody is safe after it', async () => {
      await seed(inMemoryPrisma as Store, {})
      expect(await readHostedPirateShield('league', 'row-bob', betweenWeeks)).toMatchObject({ protectedIds: null, basis: expect.stringContaining('not saved yet') })
      expect(await readHostedPirateShield('league', 'row-bob', duringWeek4)).toMatchObject({ protectedIds: [], basis: expect.stringContaining('every player on this roster') })
    })
    it('leave a connected league to its own house rules', async () => {
      const { db } = await seed(inMemoryPrisma as Store, {})
      await db.league.update({ where: { id: 'league' }, data: { platform: 'sleeper' } })
      expect(await readHostedPirateShield('league', 'row-bob', betweenWeeks)).toBeNull()
    })
  })
})

it('reads every new rule as off until a league sets it', () => {
  expect(readPirateRules({})).toMatchObject({ keepLastWeekLocks: false, autoReverseCorrections: false, maxStealsPerSeason: 0, stealCooldownWeeks: 0, standingsLocks: false })
  expect(readPirateRules({ pirate: { maxStealsPerSeason: 999, stealCooldownWeeks: -3 } })).toMatchObject({ maxStealsPerSeason: 20, stealCooldownWeeks: 0 })
})
