// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createInMemoryPrisma } from '../helpers/inMemoryPrisma'
import { daysOnRoster } from '@/lib/redraft/dailyLineups'
import { heldAtLock } from '@/lib/redraft/bestBallWeekRoster'
import {
  commissionerRetryPirateClaim, commissionerRulePirateLineup, commissionerVoidPirateClaim,
  maintainPirateClaims, respondToPirateClaim, seedPirateClaims, selectPirateClaim,
} from '@/lib/pirate/service'

vi.mock('server-only', () => ({}))

const hour = 3_600_000
const now = new Date('2026-10-23T02:00:00Z')
const lock = new Date(now.getTime() - 7 * 24 * hour)
const kickoff = new Date(now.getTime() - hour)
const earlier = new Date(now.getTime() - 2 * hour)
const scope = { leagueId: 'league', seasonId: 'season', week: 3 }
const retry = { leagueId: 'league', claimId: 'claim', actorUserId: 'commissioner', now }
const schedule = { sport: 'NFL', season: '2026', week: 4, kickoffTime: kickoff }

async function fixture(consent?: boolean, next = true) {
  const { client: db, table } = createInMemoryPrisma()
  await db.league.create({ data: {
    id: 'league', platform: 'allfantasy', leagueType: 'pirate', sport: 'NFL', rosterSize: 2,
    settings: { pirate: { exchangeRequiresConsent: consent } },
  } })
  await db.redraftSeason.create({ data: {
    id: 'season', leagueId: 'league', season: 2026, status: 'active', currentWeek: 4, playoffStartWeek: 15, totalWeeks: 18,
  } })
  await db.fantasyScheduleGame.create({ data: { ...schedule, week: 3, kickoffTime: lock } })
  if (next) await db.fantasyScheduleGame.create({ data: schedule })
  await db.redraftMatchup.create({ data: {
    ...scope, id: 'game', type: 'regular', status: 'final', isMedianMatchup: false,
    homeRosterId: 'win', awayRosterId: 'lose', homeScore: 120, awayScore: 90,
  } })
  for (const [id, players] of [['win', ['offer', 'ask']], ['lose', ['star', 'safe']]] as const) {
    await db.redraftRoster.create({ data: { id, seasonId: 'season', leagueId: 'league', ownerId: id } })
    await db.roster.create({ data: { id: 'mirror-' + id, redraftRosterId: id, leagueId: 'league', playerData: { players: [...players] } } })
    await db.pirateProtectionSet.create({ data: { ...scope, id, rosterId: id, lockAt: lock, playerIds: id === 'lose' ? ['safe'] : [] } })
    for (const playerId of players) {
      await db.redraftRosterPlayer.create({ data: {
        id: playerId, rosterId: id, playerId, addedAt: new Date(0), droppedAt: null,
        isKept: true, acquisitionType: 'draft', slotType: 'WR',
      } })
    }
  }
  await db.pirateClaim.create({ data: {
    ...scope, id: 'claim', matchupId: 'game', winnerRosterId: 'win', loserRosterId: 'lose',
    playerId: 'star', offeredPlayerId: 'offer', status: 'pending', selectedAt: earlier, deadlineAt: now,
  } })
  return {
    db, table, claim: () => table('pirateClaim')[0]!,
    live: (id: string) => table('redraftRosterPlayer').filter(p => p.playerId === id && !p.droppedAt),
    transfers: () => table('redraftLeagueTransaction').filter(t => ['pirate_claim', 'pirate_loss'].includes(t.type)),
  }
}

describe('Pirate recovery after the next kickoff', () => {
  for (const path of ['worker', 'commissioner', 'late response']) {
    it.each([undefined, false, true])(`${path} honors exchange consent %s exactly at the deadline`, async consent => {
      const { db, claim, transfers, live, table } = await fixture(consent)
      const before = structuredClone(table('redraftMatchup'))
      if (path === 'worker') await maintainPirateClaims({ leagueId: 'league', now }, db)
      else if (path === 'commissioner') await commissionerRetryPirateClaim(retry, db)
      else await respondToPirateClaim({ claimId: 'claim', actorUserId: 'lose', action: 'accept', now }, db)
      expect(claim()).toMatchObject({ status: 'transferred', settledReturnPlayerId: consent ? null : 'offer' })
      expect(live('star')).toMatchObject([{ rosterId: 'win', slotType: 'BENCH', addedAt: now }])
      expect(live('offer')).toMatchObject([{ rosterId: consent ? 'win' : 'lose' }])
      expect(Boolean(claim().overflowGraceUntil)).toBe(Boolean(consent))
      expect(table('redraftRosterPlayer').filter(r => !r.droppedAt)).toHaveLength(4)
      for (const mirror of table('roster')) {
        const native = table('redraftRosterPlayer').filter(r => r.rosterId === mirror.redraftRosterId && !r.droppedAt)
        expect([...mirror.playerData.players].sort()).toEqual(native.map(r => r.playerId).sort())
      }
      for (const at of [lock, kickoff, now]) {
        const owners = (id: string) => table('redraftRosterPlayer').filter(r => r.playerId === id && heldAtLock(r as never, at)).map(r => r.rosterId)
        expect(owners('star')).toEqual(['lose'])
        expect(owners('offer')).toEqual(['win'])
      }
      expect(table('redraftMatchup')).toEqual(before)
      await expect(commissionerRetryPirateClaim(retry, db)).rejects.toThrow()
      await expect(maintainPirateClaims({ now }, db)).resolves.toMatchObject({ considered: 0 })
      expect(transfers()).toHaveLength(2)
    })
  }

  it('preserves an accepted return across schedule failures and a later commissioner retry', async () => {
    const { db, claim, transfers } = await fixture(true, false)
    await respondToPirateClaim({ claimId: 'claim', actorUserId: 'lose', action: 'accept', now: earlier }, db)
    expect(claim()).toMatchObject({ status: 'queued', settledReturnPlayerId: 'offer' })
    expect(transfers()).toEqual([])
    await expect(commissionerRetryPirateClaim({ ...retry, now: earlier }, db)).rejects.toThrow('window has not ended')
    await db.fantasyScheduleGame.create({ data: schedule })
    await commissionerRetryPirateClaim(retry, db)
    expect(claim()).toMatchObject({ status: 'transferred', settledReturnPlayerId: 'offer' })
    expect(transfers()).toHaveLength(2)
    expect(claim().resolutionNote).toContain('Accepted by losing manager')
  })

  it('allows a reasoned cancellation while waiting for a missing schedule', async () => {
    const { db, claim, transfers } = await fixture(false, false)
    await maintainPirateClaims({ now }, db)
    expect(claim().status).toBe('queued')
    await commissionerVoidPirateClaim({ ...retry, reason: 'Schedule dispute' }, db)
    expect(claim().status).toBe('void')
    expect(transfers()).toEqual([])
  })

  it('requires a fresh decision when the Deck still shows the old offer', async () => {
    const { db, transfers } = await fixture()
    await expect(respondToPirateClaim({ claimId: 'claim', actorUserId: 'lose', action: 'accept',
      expectedUpdatedAt: new Date(0).toISOString(), now: earlier }, db)).rejects.toThrow('Refresh the Pirate Deck')
    expect(transfers()).toEqual([])
  })

  it('refuses a stale acceptance after an intervening counter', async () => {
    const { db, transfers, claim } = await fixture()
    const snapshot = structuredClone(claim())
    await db.pirateClaim.update({ where: { id: 'claim' }, data: { status: 'countered', counterPlayerId: 'ask' } })
    vi.spyOn(db.pirateClaim, 'findUnique').mockResolvedValueOnce(snapshot)
    await expect(respondToPirateClaim({ claimId: 'claim', actorUserId: 'lose', action: 'accept', now: earlier }, db))
      .rejects.toThrow('claim changed')
    expect(transfers()).toEqual([])
    expect(claim().status).toBe('countered')
  })

  it('rechecks protection on acceptance and leaves an unanswered counter one-way', async () => {
    const { db, claim, live } = await fixture()
    await respondToPirateClaim({ claimId: 'claim', actorUserId: 'lose', action: 'counter', counterPlayerId: 'ask', now: earlier }, db)
    await db.pirateProtectionSet.update({ where: { id: 'win' }, data: { playerIds: ['ask'] } })
    await expect(respondToPirateClaim({ claimId: 'claim', actorUserId: 'win', action: 'accept_counter', now: earlier }, db))
      .rejects.toThrow('protected')
    await maintainPirateClaims({ now }, db)
    expect(claim()).toMatchObject({ status: 'transferred', settledReturnPlayerId: null })
    expect(live('ask')[0]!.rosterId).toBe('win')
    expect(live('offer')[0]!.rosterId).toBe('win')
  })

  it('discards both proposals on a restored protection and refuses a late addition', async () => {
    const { db, claim, transfers } = await fixture()
    await db.pirateProtectionSet.update({ where: { id: 'lose' }, data: { status: 'void', voidReason: 'illegal_lineup', playerIds: ['star'] } })
    await db.pirateClaim.update({ where: { id: 'claim' }, data: { status: 'countered', counterPlayerId: 'ask' } })
    await commissionerRulePirateLineup({ ...retry, decision: 'excused', reason: 'No eligible substitute at lock' }, db)
    expect(claim()).toMatchObject({ status: 'awaiting_selection', playerId: null, offeredPlayerId: null, counterPlayerId: null, deadlineAt: null })
    await db.redraftRosterPlayer.create({ data: { rosterId: 'lose', playerId: 'late', addedAt: earlier, droppedAt: null } })
    for (const playerId of ['star', 'late']) {
      await expect(selectPirateClaim({ claimId: 'claim', actorUserId: 'win', playerId, now }, db)).rejects.toThrow(/protected|matchup lock/)
    }
    expect(transfers()).toEqual([])
  })

  it('never seeds a claim from a pre-league result or settles an old one', async () => {
    const { db, table, transfers } = await fixture()
    await db.redraftMatchup.update({ where: { id: 'game' }, data: { type: 'pre_league' } })
    await expect(commissionerRetryPirateClaim(retry, db)).rejects.toThrow('finalized matchup')
    expect(transfers()).toEqual([])
    table('pirateClaim').length = 0
    expect(await seedPirateClaims('league', db)).toBe(0)
  })

  it.each(['pirate', 'pirate_trade', 'pirate_reversal'])('keeps one scoring owner per day for %s', acquisitionType => {
    const days = [new Date('2026-10-22T00:00Z'), new Date('2026-10-23T00:00Z')]
    const sender = { addedAt: lock, droppedAt: now }
    const receiver = { addedAt: now, acquisitionType }
    // 02:00 UTC is still the 22nd in the league's Eastern scoring calendar.
    for (const start of [null, kickoff, now, new Date(now.getTime() + hour)]) {
      const home = daysOnRoster(sender, days, () => start)
      const away = daysOnRoster(receiver, days, () => start)
      expect(home).toEqual(start && start > now ? [] : [days[0]])
      expect(away).toEqual(start && start > now ? days : [days[1]])
    }
  })

  it.each(['pirate', 'pirate_trade', 'pirate_reversal'])('does not backdate a keeper acquired through %s', acquisitionType => {
    const player = { playerId: 'p', team: 'SIM', isKept: true, acquisitionType, addedAt: now }
    expect(heldAtLock(player, kickoff)).toBe(false)
    expect(heldAtLock(player, new Date(now.getTime() + 1))).toBe(true)
  })
})
