// @vitest-environment node
/**
 * Playoff steals switched on during the playoffs start with the next round nobody has begun, so every team can
 * set locks first (owner's decision, 2026-12-24). Before, the switch reached back: every finished round paid a steal,
 * against teams whose locks had been closed all along.
 *
 * Locks also have to OPEN for that round. The stored week moves at the next round's first kickoff, which is when
 * locks close, so no playoff week after the first could ever be locked. Real engine, in-memory store.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { createInMemoryPrisma } from '../helpers/inMemoryPrisma'
import { MISSED_PICK_NOTE } from '@/lib/pirate/missedSteal'
import {
  commissionerRestorePirateClaim, getPirateDashboard, piratePlayoffStealsStart, pirateWeekState, savePirateProtections, seedPirateClaims,
} from '@/lib/pirate/service'

const hour = 3_600_000
const day = 24 * hour
const lockOf = (week: number) => new Date(new Date('2026-12-18T01:15:00Z').getTime() + (week - 15) * 7 * day)
const after = (week: number, ms = hour) => new Date(lockOf(week).getTime() + ms)
const before = (week: number, ms = hour) => new Date(lockOf(week).getTime() - ms)

type Options = {
  rules?: Record<string, unknown>
  settings?: Record<string, unknown>
  /** The week the scorer last moved the season to. */
  currentWeek?: number
  status?: string
  /** Rounds whose games are final. */
  finished?: number
  weeksPerRound?: number
  bracket?: boolean
  /** Weeks the sport's schedule is loaded for. */
  scheduled?: number[]
}

/** Four teams, three rounds: 1 = ann v bob and cat v dan, 2 = ann v cat, 3 = ann v cat again. Ann wins each by 20. */
async function league({
  rules = {}, settings = {}, currentWeek = 15, status = 'playoffs', finished = 0, weeksPerRound = 1, bracket = true,
  scheduled = [14, 15, 16, 17, 18],
}: Options = {}) {
  const { client: db, table } = createInMemoryPrisma()
  await db.league.create({ data: {
    id: 'league', userId: 'commish', platform: 'allfantasy', leagueType: 'pirate', leagueVariant: 'pirate', sport: 'NFL', rosterSize: 9,
    playoffWeeksPerRound: weeksPerRound, settings: { ...settings, pirate: rules },
  } })
  await db.redraftSeason.create({ data: {
    id: 'season', leagueId: 'league', season: 2026, status, currentWeek, playoffStartWeek: 15, totalWeeks: 17,
  } })
  for (const week of scheduled) {
    await db.fantasyScheduleGame.create({ data: { sport: 'NFL', season: '2026', week, kickoffTime: lockOf(week) } })
  }
  for (const id of ['ann', 'bob', 'cat', 'dan']) {
    await db.redraftRoster.create({ data: { id, seasonId: 'season', leagueId: 'league', ownerId: `${id}-user`, ownerName: id, teamName: `Team ${id}` } })
    for (const n of [1, 2, 3]) {
      await db.redraftRosterPlayer.create({ data: { id: `${id}${n}`, rosterId: id, playerId: `${id}${n}`, playerName: `${id} ${n}`, position: 'WR',
        addedAt: new Date(0), droppedAt: null, acquisitionType: 'draft', slotType: 'WR' } })
    }
  }
  if (bracket) {
    const games = [[['ann', 'bob'], ['cat', 'dan']], [['ann', 'cat']], [['ann', 'cat']]]
    for (const [index, pairs] of games.entries()) {
      const roundNumber = index + 1
      await db.redraftPlayoffRound.create({ data: { id: `round${roundNumber}`, seasonId: 'season', roundNumber, status: 'pending' } })
      for (const [n, [homeRosterId, awayRosterId]] of pairs.entries()) {
        const done = roundNumber <= finished
        await db.redraftPlayoffMatchup.create({ data: {
          id: `r${roundNumber}g${n + 1}`, seasonId: 'season', roundId: `round${roundNumber}`, matchupNumber: n + 1, homeRosterId, awayRosterId,
          status: done ? 'final' : 'scheduled', homeScore: done ? 120 : null, awayScore: done ? 100 : null, winnerRosterId: null, metadata: {},
        } })
      }
    }
  }
  return {
    db, table,
    claims: () => table('pirateClaim').map((row) => ({ game: row.playoffMatchupId, week: row.week, winner: row.winnerRosterId }))
      .sort((a, b) => String(a.game).localeCompare(String(b.game))),
    start: (now: Date) => piratePlayoffStealsStart('league', now, db),
    lock: (week: number, now: Date, player = 'cat1') => savePirateProtections({
      leagueId: 'league', actorUserId: 'cat-user', rosterId: 'cat', week, playerIds: [player], now,
    }, db),
  }
}

const from = (week: number | null, season = 2026) => ({ playoffClaims: true, playoffClaimsFrom: { season, week } })

describe('where playoff steals start when they are switched on', () => {
  it('covers every round when no playoff game has started', async () => {
    expect(await (await league({ currentWeek: 15 })).start(before(15))).toBeNull()
    expect(await (await league({ currentWeek: 14, status: 'active', bracket: false })).start(before(15))).toBeNull()
    expect(await (await league({ currentWeek: 1, status: 'active', bracket: false, scheduled: [] })).start(before(15))).toBeNull()
  })

  it('🛑 skips a round already under way', async () => {
    expect(await (await league()).start(after(15))).toEqual({ season: 2026, week: 16 })
    expect(await (await league({ currentWeek: 16, finished: 1 })).start(after(16))).toEqual({ season: 2026, week: 17 })
  })

  it('counts the next round while it can still be locked, and not from its first kickoff on', async () => {
    const { start } = await league({ finished: 1 })
    expect(await start(before(16, 1))).toEqual({ season: 2026, week: 16 })
    expect(await start(lockOf(16))).toEqual({ season: 2026, week: 17 })
  })

  it('has no round left once the last one starts, or the season is over', async () => {
    expect(await (await league({ currentWeek: 17, finished: 2 })).start(after(17))).toEqual({ season: 2026, week: null })
    expect(await (await league({ currentWeek: 17, finished: 3, status: 'complete' })).start(after(17, 9 * day))).toEqual({ season: 2026, week: null })
  })

  it('goes by the first kickoff even when the league is still on its last regular-season week', async () => {
    expect(await (await league({ currentWeek: 14, status: 'active', bracket: false })).start(after(15))).toEqual({ season: 2026, week: 16 })
  })

  it('treats the week being played as started when its schedule is missing, but not a later round', async () => {
    expect(await (await league({ scheduled: [] })).start(before(15))).toEqual({ season: 2026, week: 16 })
  })

  it('uses the first week of a longer round', async () => {
    const { start } = await league({ weeksPerRound: 2, currentWeek: 16 })
    expect(await start(after(16))).toEqual({ season: 2026, week: 17 })
  })

  it('has nothing to work out before the season exists', async () => {
    const { client } = createInMemoryPrisma()
    expect(await piratePlayoffStealsStart('league', after(15), client)).toBeNull()
  })
})

describe('which playoff wins pay a steal', () => {
  it('🛑 none from a round that began before the switch, and every one after it', async () => {
    const { db, claims, table } = await league({ rules: from(16), finished: 1 })
    expect(await seedPirateClaims('league', db)).toBe(0)
    expect(claims()).toEqual([])

    Object.assign(table('redraftPlayoffMatchup').find((row) => row.id === 'r2g1')!, { status: 'final', homeScore: 90, awayScore: 110 })
    expect(await seedPirateClaims('league', db)).toBe(1)
    expect(claims()).toEqual([{ game: 'r2g1', week: 16, winner: 'cat' }])
  })

  it('[control] every round when the rule was on before the playoffs', async () => {
    const { db, claims } = await league({ rules: { playoffClaims: true }, finished: 2 })
    await seedPirateClaims('league', db)
    expect(claims().map((claim) => claim.game)).toEqual(['r1g1', 'r1g2', 'r2g1'])
  })

  it('none at all when no round was left', async () => {
    const { db } = await league({ rules: from(null), finished: 3 })
    expect(await seedPirateClaims('league', db)).toBe(0)
  })

  it('every round again the next season', async () => {
    const { db, claims } = await league({ rules: from(17, 2025), finished: 1 })
    await seedPirateClaims('league', db)
    expect(claims()).toHaveLength(2)
  })

  it('keeps replacing a steal already awarded when its score is corrected', async () => {
    const { db, table, claims } = await league({ rules: { playoffClaims: true }, finished: 1 })
    await seedPirateClaims('league', db)
    // Switched off and back on in round 2; then round 1's first game is corrected the other way.
    Object.assign(table('league')[0]!, { settings: { pirate: from(17) } })
    Object.assign(table('pirateClaim').find((row) => row.playoffMatchupId === 'r1g1')!, { status: 'score_corrected' })
    Object.assign(table('redraftPlayoffMatchup').find((row) => row.id === 'r1g1')!, { homeScore: 80 })
    expect(await seedPirateClaims('league', db)).toBe(1)
    expect(claims()).toContainEqual({ game: 'r1g1', week: 15, winner: 'bob' })
  })

  it('🛑 a best-of series pays the team that won it, in the week it was decided, not the team with more points', async () => {
    const { db, table, claims } = await league({ rules: { playoffClaims: true }, settings: { playoff_series: { mode: 'series', lengths: [3, 1] } } })
    Object.assign(table('redraftPlayoffMatchup').find((row) => row.id === 'r1g1')!, { status: 'final', homeScore: 300, awayScore: 250, metadata: {
      series: { bestOf: 3, winsNeeded: 2, homeWins: 0, awayWins: 2, winnerRosterId: 'bob', clinchedWeek: 16, games: [
        { week: 15, homePoints: 100, awayPoints: 101, winnerRosterId: 'bob' }, { week: 16, homePoints: 100, awayPoints: 101, winnerRosterId: 'bob' }] } } })
    await seedPirateClaims('league', db)
    expect(claims()).toEqual([{ game: 'r1g1', week: 16, winner: 'bob' }])
    const deck = await getPirateDashboard('league', 'bob-user', db)
    expect(deck.claims[0]).toMatchObject({ winnerRosterId: 'bob', scoreCorrectionNeedsReversal: false })
  })
})

describe('when playoff locks open', () => {
  it('🛑 stay closed through the round being played, then open for the first round that counts', async () => {
    const playing = await league({ rules: from(16) })
    expect(await pirateWeekState('league', playing.db)).toMatchObject({ week: 15, enabled: false })
    await expect(playing.lock(15, after(15))).rejects.toThrow('closed')

    // Round 1 is final. The season still says week 15 until week 16 kicks off.
    const next = await league({ rules: from(16), finished: 1 })
    expect(await pirateWeekState('league', next.db)).toMatchObject({ week: 16, enabled: true, lockAt: lockOf(16) })
    await expect(next.lock(16, before(16))).resolves.toMatchObject({ message: '1 of 3 players protected.' })
    await expect(next.lock(16, after(16), 'cat2')).rejects.toThrow('locked')
  })

  it('open for the next round in a league that always played steals on', async () => {
    const { lock } = await league({ rules: { playoffClaims: true }, finished: 1 })
    await expect(lock(16, before(16))).resolves.toMatchObject({ message: '1 of 3 players protected.' })
  })

  it('wait for every game in the round', async () => {
    const { db, table } = await league({ rules: { playoffClaims: true }, finished: 1 })
    Object.assign(table('redraftPlayoffMatchup').find((row) => row.id === 'r1g2')!, { status: 'scheduled' })
    expect((await pirateWeekState('league', db)).week).toBe(15)
  })

  it('open for the second week of a longer round once the first week’s scores are final', async () => {
    const { db, table } = await league({ rules: { playoffClaims: true }, settings: { playoff_structure: { championship_length: 2 } }, currentWeek: 17, finished: 2 })
    table('redraftSeason')[0]!.totalWeeks = 18
    expect((await pirateWeekState('league', db)).week).toBe(17)
    table('redraftPlayoffMatchup').find((row) => row.id === 'r3g1')!.metadata = { live: { weeks: [17], sealedWeeks: [17] } }
    expect(await pirateWeekState('league', db)).toMatchObject({ week: 18, enabled: true })
  })

  it('never move past the final', async () => {
    const { db } = await league({ rules: { playoffClaims: true }, currentWeek: 17, finished: 3 })
    expect((await pirateWeekState('league', db)).week).toBe(17)
  })
})

describe('reopening a missed regular-season steal during the playoffs', () => {
  async function reopen(options: Options, now: Date) {
    const { db } = await league(options)
    await db.redraftMatchup.create({ data: { id: 'game14', leagueId: 'league', seasonId: 'season', week: 14, type: 'regular', isMedianMatchup: false,
      status: 'final', homeRosterId: 'ann', awayRosterId: 'bob', homeScore: 120, awayScore: 90 } })
    await db.pirateClaim.create({ data: { id: 'missed', leagueId: 'league', seasonId: 'season', week: 14, matchupId: 'game14', playoffMatchupId: null,
      winnerRosterId: 'ann', loserRosterId: 'bob', playerId: null, status: 'passed', resolutionNote: MISSED_PICK_NOTE, claimCycle: 0 } })
    return commissionerRestorePirateClaim({ leagueId: 'league', claimId: 'missed', actorUserId: 'commish', reason: 'Ann was on a flight', now }, db)
  }

  it('says when steals come back while they are paused', async () => {
    await expect(reopen({ rules: from(16) }, after(15))).rejects.toThrow('Steals are paused until Week 16')
  })

  it('🛑 stays refused between rounds when steals ended with the regular season', async () => {
    await expect(reopen({ finished: 1 }, after(15, 5 * day))).rejects.toThrow('Steals ended with the regular season')
  })

  it('[control] is allowed again once steals are back', async () => {
    await expect(reopen({ rules: from(16), finished: 1 }, after(15, 5 * day))).resolves.toBeTruthy()
  })
})
