import { describe, expect, it, vi } from 'vitest'
import { isPirateLeague, protectedIds, readPirateRules } from '@/lib/pirate/rules'
import { isDraftPickTradingAllowed } from '@/lib/league-trade-engine/tradeSettingsResolver'
import { pirateKeeperCostLabel } from '@/lib/pirate/tradeViewTypes'
import { assertPirateTradeAllowed } from '@/lib/pirate/tradeGuard'
import { runsStandardWeeklySeason } from '@/lib/season-week/standardSeasonScope'
import { assertNotReservedByPirateClaim } from '@/lib/pirate/claimReservation'
import { normalizeConceptToFormat } from '@/lib/league-creation/canonical/normalizeConcept'
import { commissionerRetryPirateClaim, commissionerRulePirateLineup, commissionerSelectPirateClaim, commissionerVoidPirateClaim, pirateOfferOnTimeout, pirateWindowEnd, queuePirateClaimReminders, respondToPirateClaim, savePirateProtections } from '@/lib/pirate/service'

const now = new Date('2026-10-27T18:00:00.000Z')

function tradeDb(startTime: Date) {
  return {
    pirateClaim: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]) },
    redraftRosterPlayer: { findFirst: vi.fn().mockResolvedValue({ addedAt: new Date('2026-09-01T00:00:00.000Z') }) },
    league: { findUnique: vi.fn().mockResolvedValue({ leagueType: 'pirate', leagueVariant: null, sport: 'NFL', season: 2026 }) },
    redraftSeason: { findFirst: vi.fn().mockResolvedValue({ id: 'season', season: 2026, currentWeek: 8, totalWeeks: 18, playoffStartWeek: 15 }) },
    redraftMatchup: { findMany: vi.fn().mockResolvedValue([{ status: 'in_progress' }]) },
    gameSchedule: { findFirst: vi.fn().mockResolvedValue({ startTime }) },
    fantasyScheduleGame: { findFirst: vi.fn().mockResolvedValue(null) },
    pirateProtectionSet: { findMany: vi.fn().mockResolvedValue([
      { rosterId: 'winner', status: 'active', playerIds: ['safe-a'] },
      { rosterId: 'loser', status: 'active', playerIds: ['safe-b'] },
    ]) },
  }
}

function protectionDb(existing: { status: string; playerIds: string[]; lockAt: Date } | null = null) {
  const db = {
    $transaction: vi.fn(async (apply: (tx: unknown) => Promise<unknown>) => apply(db)),
    redraftLeagueTransaction: { create: vi.fn().mockResolvedValue({}) },
    league: { findUnique: vi.fn().mockResolvedValue({ id: 'league', platform: 'manual', leagueType: 'pirate', leagueVariant: null, sport: 'NFL', season: 2026, settings: null, playoffStartWeek: 15 }) },
    redraftSeason: { findFirst: vi.fn().mockResolvedValue({ id: 'season', season: 2026, currentWeek: 8, totalWeeks: 18, playoffStartWeek: 15 }) },
    redraftMatchup: { findMany: vi.fn().mockResolvedValue([{ status: 'scheduled' }]) },
    gameSchedule: { findFirst: vi.fn().mockResolvedValue({ startTime: new Date('2026-10-28T18:00:00.000Z') }) },
    fantasyScheduleGame: { findFirst: vi.fn().mockResolvedValue(null) },
    redraftRoster: { findFirst: vi.fn().mockResolvedValue({ id: 'roster' }) },
    pirateProtectionSet: {
      findUnique: vi.fn().mockResolvedValue(existing),
      upsert: vi.fn().mockImplementation(async (args) => ({ ...args.create, ...args.update })),
    },
    redraftRosterPlayer: { findMany: vi.fn().mockImplementation(async (args) => args.where.playerId.in.map((playerId: string) => ({ playerId }))) },
  }
  return db
}

describe('Pirate League rules', () => {
  it.each(['draft_pick', 'future_pick', 'rookie_pick', 'devy_pick'])('refuses %s even when Pirate trading is open', async (assetType) => {
    const db = tradeDb(new Date('2026-10-28T18:00:00.000Z'))
    db.league.findUnique.mockResolvedValue({ leagueType: 'keeper', leagueVariant: 'pirate', sport: 'NFL', settings: { pirate: { tradePolicy: 'open' } } })
    expect(isDraftPickTradingAllowed({ leagueType: 'keeper', leagueVariant: 'pirate', draftPickTrading: true })).toBe(false)
    await expect(assertPirateTradeAllowed('league', [{ fromRosterId: 'winner', assetType }], db as never, now)).rejects.toThrow('draft picks can only be traded in the draft room')
    expect(db.pirateClaim.findFirst).not.toHaveBeenCalled()
  })

  it('shows the next draft cost only if the incoming player can be kept', () => {
    expect(pirateKeeperCostLabel({ season: 2027, label: 'Round 2', canKeep: true })).toBe('Round 2 · 2027 draft · If kept')
    expect(pirateKeeperCostLabel({ season: 2027, label: '$18', canKeep: true })).toBe('$18 · 2027 draft · If kept')
    expect(pirateKeeperCostLabel({ season: 2027, label: 'Round 2', canKeep: false })).toBe('Ineligible to keep')
  })
  it('audits a commissioner lineup forfeiture, preserves locks for reversal, and can excuse it before selection', async () => {
    const claim = { id: 'claim', leagueId: 'league', seasonId: 'season', week: 8, matchupId: 'matchup', playoffMatchupId: null,
      loserRosterId: 'loser', winnerRosterId: 'winner', status: 'awaiting_selection' }
    const set = { id: 'set', status: 'active', voidReason: null as string | null, playerIds: ['star'] }
    const update = vi.fn().mockImplementation(async ({ data }) => { Object.assign(set, data); return set })
    const create = vi.fn().mockResolvedValue({ id: 'audit' })
    const db = {
      league: { findUnique: vi.fn().mockResolvedValue({ id: 'league', platform: 'manual', leagueType: 'pirate', sport: 'NFL', settings: null }) },
      redraftSeason: { findUnique: vi.fn().mockResolvedValue({ season: 2026 }) },
      redraftMatchup: { findUnique: vi.fn().mockResolvedValue({ status: 'final', homeRosterId: 'winner', awayRosterId: 'loser', homeScore: 100, awayScore: 90 }) },
      gameSchedule: { findFirst: vi.fn().mockResolvedValue({ startTime: new Date('2026-10-25T17:00:00Z') }) },
      fantasyScheduleGame: { findFirst: vi.fn().mockResolvedValue(null) },
      pirateClaim: { findFirst: vi.fn().mockResolvedValue(claim), findUnique: vi.fn().mockResolvedValue(claim) },
      pirateProtectionSet: { findUnique: vi.fn().mockImplementation(async () => set), update },
      redraftLeagueTransaction: { create, findFirst: vi.fn().mockResolvedValue({ id: 'existing-ruling' }) },
      $transaction: vi.fn().mockImplementation(async (fn) => fn(db)),
    }
    const base = { leagueId: 'league', claimId: 'claim', actorUserId: 'commish', reason: 'The QB was out, and an active bench QB could start before kickoff.' }
    await commissionerRulePirateLineup({ ...base, decision: 'forfeit' }, db as never)
    expect(set).toMatchObject({ status: 'void', voidReason: 'illegal_lineup', playerIds: ['star'] })
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ type: 'pirate_lineup_ruling', metadata: expect.objectContaining({ decision: 'forfeit', claimId: 'claim' }) }) }))
    await commissionerRulePirateLineup({ ...base, actorUserId: 'system:pirate-lineup', decision: 'forfeit', automaticEvidenceIds: ['before', 'after'] }, db as never)
    expect(update).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledTimes(1)
    await commissionerRulePirateLineup({ ...base, decision: 'excused', reason: 'No eligible QB was available from the roster or addable waivers.' }, db as never)
    expect(set).toMatchObject({ status: 'active', voidReason: null, playerIds: ['star'] })
    expect(update).toHaveBeenCalledTimes(2)
  })

  it('reopens an active claim when an excused ruling restores the selected player', async () => {
    const claim = { id: 'claim', leagueId: 'league', seasonId: 'season', week: 8, matchupId: 'matchup', playoffMatchupId: null,
      loserRosterId: 'loser', winnerRosterId: 'winner', status: 'pending', playerId: 'star', resolutionNote: null }
    const set = { id: 'set', status: 'void', voidReason: 'illegal_lineup', playerIds: ['star'] }
    const updateMany = vi.fn().mockResolvedValue({ count: 1 })
    const db = {
      league: { findUnique: vi.fn().mockResolvedValue({ id: 'league', platform: 'manual', leagueType: 'pirate', sport: 'NFL', settings: null }) },
      redraftSeason: { findUnique: vi.fn().mockResolvedValue({ season: 2026, totalWeeks: 18 }) },
      redraftMatchup: { findUnique: vi.fn().mockResolvedValue({ status: 'final', homeRosterId: 'winner', awayRosterId: 'loser', homeScore: 100, awayScore: 90 }) },
      gameSchedule: { findFirst: vi.fn().mockResolvedValue({ startTime: new Date('2026-10-28T06:00:00Z') }).mockResolvedValueOnce({ startTime: new Date('2026-10-25T17:00:00Z') }) },
      fantasyScheduleGame: { findFirst: vi.fn().mockResolvedValue(null) },
      pirateClaim: { findFirst: vi.fn().mockResolvedValue(claim), findUnique: vi.fn().mockResolvedValue(claim), updateMany },
      pirateProtectionSet: { findUnique: vi.fn().mockResolvedValue(set), update: vi.fn().mockResolvedValue({ ...set, status: 'active' }) },
      redraftLeagueTransaction: { create: vi.fn().mockResolvedValue({ id: 'audit' }) },
      $transaction: vi.fn().mockImplementation(async (fn) => fn(db)),
    }
    const result = await commissionerRulePirateLineup({ leagueId: 'league', claimId: 'claim', actorUserId: 'commish',
      decision: 'excused', reason: 'There was no addable active replacement before the slot lock.', now }, db as never)
    expect(result.reopenedSelection).toBe(true)
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'claim', status: 'pending' },
      data: expect.objectContaining({ status: 'awaiting_selection', playerId: null, deadlineAt: null,
        selectionDeadlineAt: new Date('2026-10-28T03:00:00.000Z') }),
    }))
  })

  it('tags claim reminders so push respects league notification preferences', async () => {
    const createMany = vi.fn().mockResolvedValue({ count: 2 })
    const db = {
      pirateClaim: { findMany: vi.fn().mockResolvedValue([{
        id: 'claim', status: 'awaiting_selection', winnerRosterId: 'winner', loserRosterId: 'loser',
        selectionDeadlineAt: new Date('2026-10-28T18:00:00.000Z'), deadlineAt: null,
      }]) },
      redraftRoster: { findMany: vi.fn().mockResolvedValue([{ id: 'winner', ownerId: 'manager' }]) },
      notificationOutbox: { createMany },
    }
    await queuePirateClaimReminders('league', db as never)
    expect(createMany).toHaveBeenCalledTimes(1)
    expect(createMany.mock.calls[0]![0].data).toEqual(expect.arrayContaining([
      expect.objectContaining({ channel: 'push', metadata: expect.objectContaining({ notificationCategory: 'league_announcements' }) }),
      expect.objectContaining({ channel: 'in_app', metadata: expect.objectContaining({ notificationCategory: 'league_announcements' }) }),
    ]))
  })

  it.each(['NFL', 'NBA', 'MLB', 'NHL'])('uses a weekly season for native %s', (sport) => {
    expect(runsStandardWeeklySeason(sport, 'pirate')).toBe(true)
  })
  it('accepts Pirate as a first-class league creation concept', () => {
    expect(normalizeConceptToFormat('pirate')?.formatId).toBe('pirate')
    expect(normalizeConceptToFormat('PIRATE')?.formatId).toBe('pirate')
  })
  it('recognizes the native format and keeps a partial set of locks', () => {
    expect(isPirateLeague({ leagueType: 'pirate' })).toBe(true)
    expect(readPirateRules({ conceptSetup: { pirate: { protectionLimit: 3, claimHours: 24 } } })).toMatchObject({
      protectionLimit: 3, claimHours: 24, playoffClaims: false,
    })
    expect(protectedIds({ status: 'active', playerIds: ['one', 'two'] })).toEqual(['one', 'two'])
    expect(protectedIds({ status: 'void', playerIds: ['one'] })).toEqual([])
  })

  it('allows ordinary trades before the first game', async () => {
    const db = tradeDb(new Date('2026-10-28T18:00:00.000Z'))
    await expect(assertPirateTradeAllowed('league', [
      { fromRosterId: 'winner', assetType: 'player', playerId: 'unsafe-a' },
      { fromRosterId: 'loser', assetType: 'player', playerId: 'unsafe-b' },
    ], db as never, now)).resolves.toBeUndefined()
    expect(db.pirateProtectionSet.findMany).not.toHaveBeenCalled()
  })

  it('blocks unprotected players once games start, but allows protected for protected', async () => {
    const db = tradeDb(new Date('2026-10-27T16:00:00.000Z'))
    await expect(assertPirateTradeAllowed('league', [
      { fromRosterId: 'winner', assetType: 'player', playerId: 'safe-a' },
      { fromRosterId: 'loser', assetType: 'player', playerId: 'unsafe-b' },
    ], db as never, now)).rejects.toThrow('protected-for-protected')
    await expect(assertPirateTradeAllowed('league', [
      { fromRosterId: 'winner', assetType: 'player', playerId: 'safe-a' },
      { fromRosterId: 'loser', assetType: 'player', playerId: 'safe-b' },
    ], db as never, now)).resolves.toBeUndefined()
  })

  it('reserves a selected player from waiver drops until the claim settles', async () => {
    const db = { pirateClaim: { findFirst: vi.fn().mockResolvedValue({ id: 'claim' }) } }
    await expect(assertNotReservedByPirateClaim(db as never, 'loser', 'star')).rejects.toThrow('reserved by a Pirate claim')
    db.pirateClaim.findFirst.mockResolvedValue(null)
    await expect(assertNotReservedByPirateClaim(db as never, 'loser', 'star')).resolves.toBeUndefined()
  })

  it('keeps fewer than three locks and rejects an oversized declaration without writing it', async () => {
    const db = protectionDb()
    const base = { leagueId: 'league', rosterId: 'roster', actorUserId: 'manager', week: 8, now }
    const partial = await savePirateProtections({ ...base, playerIds: ['one', 'two'] }, db as never)
    expect(partial.set.playerIds).toEqual(['one', 'two'])
    await expect(savePirateProtections({ ...base, playerIds: ['one', 'two', 'three', 'four'] }, db as never)).rejects.toThrow('Choose up to 3')
    expect(db.pirateProtectionSet.upsert).toHaveBeenCalledTimes(1)
  })

  it('rejects a changed post-lock declaration and preserves an identical retry', async () => {
    const existing = { status: 'active', playerIds: ['one'], lockAt: new Date('2026-10-27T16:00:00.000Z') }
    const db = protectionDb(existing)
    const base = { leagueId: 'league', rosterId: 'roster', actorUserId: 'manager', week: 8, now }
    const same = await savePirateProtections({ ...base, playerIds: ['one'] }, db as never)
    expect(same.set).toBe(existing)
    expect(db.pirateProtectionSet.upsert).not.toHaveBeenCalled()
    await expect(savePirateProtections({ ...base, playerIds: ['two'] }, db as never)).rejects.toThrow('saved protections are locked')
    expect(db.pirateProtectionSet.upsert).not.toHaveBeenCalled()
  })

  it('lets a commissioner select for an overdue winner and starts a full response window', async () => {
    const selectedAt = new Date('2026-10-30T12:00:00.000Z')
    const db = {
      league: { findUnique: vi.fn().mockResolvedValue({ id: 'league', platform: 'manual', leagueType: 'pirate', leagueVariant: null, sport: 'NFL', season: 2026, settings: null }) },
      pirateClaim: {
        // By its own id it is this claim. Asked for ANOTHER steal holding the player (id: { not }), there is none.
        findFirst: vi.fn(async ({ where }: { where: { id: unknown } }) => (where.id === 'claim' ? { id: 'claim' } : null)),
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn().mockResolvedValue({ id: 'claim', leagueId: 'league', seasonId: 'season', week: 8, matchupId: 'matchup', playoffMatchupId: null, loserRosterId: 'loser', winnerRosterId: 'winner', status: 'awaiting_selection' }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'claim', status: 'pending' }),
      },
      redraftSeason: { findUnique: vi.fn().mockResolvedValue({ season: 2026 }) },
      redraftMatchup: { findUnique: vi.fn().mockResolvedValue({ status: 'final', homeRosterId: 'winner', awayRosterId: 'loser', homeScore: 100, awayScore: 80 }) },
      gameSchedule: { findFirst: vi.fn().mockResolvedValue({ startTime: new Date('2026-10-29T16:00:00.000Z') }) },
      fantasyScheduleGame: { findFirst: vi.fn().mockResolvedValue(null) },
      redraftLeagueTransaction: { findUnique: vi.fn().mockResolvedValue({ metadata: { playerIds: ['star'] } }) },
      redraftRosterPlayer: { findFirst: vi.fn().mockResolvedValue({ id: 'player', playerName: 'Star' }) },
      pirateProtectionSet: { findUnique: vi.fn().mockResolvedValue({ status: 'active', playerIds: ['safe'] }) },
    }
    await commissionerSelectPirateClaim({ leagueId: 'league', claimId: 'claim', actorUserId: 'commissioner', playerId: 'star', now: selectedAt }, db as never)
    expect(db.pirateClaim.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'pending', deadlineAt: new Date('2026-10-31T12:00:00.000Z') }),
    }))
  })

  it('records a reason when a commissioner voids a claim and refuses early retry', async () => {
    const db = {
      pirateClaim: {
        findFirst: vi.fn().mockResolvedValue({ resolutionNote: 'Commissioner selected the player.' }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'claim', status: 'void' }),
      },
    }
    await expect(commissionerVoidPirateClaim({ leagueId: 'league', claimId: 'claim', actorUserId: 'commissioner', reason: 'Score correction' }, db as never)).resolves.toMatchObject({ status: 'void' })
    expect(db.pirateClaim.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ resolutionNote: expect.stringContaining('Commissioner selected the player. Commissioner commissioner voided the claim: Score correction') }),
    }))
    db.pirateClaim.findFirst.mockResolvedValue({ deadlineAt: new Date('2026-10-28T00:00:00.000Z') })
    await expect(commissionerRetryPirateClaim({ leagueId: 'league', claimId: 'claim', actorUserId: 'commissioner', now }, db as never)).rejects.toThrow('response window has not ended')
  })
})

describe('Pirate claim fixes (2026-12 audit)', () => {
  const loserSelection = (db: ReturnType<typeof tradeDb>, lockAt = new Date('2026-10-22T00:00:00.000Z')) => {
    db.pirateClaim.findMany.mockImplementation(async (args: { where: { loserRosterId: string } }) =>
      args.where.loserRosterId === 'loser' ? [{ leagueId: 'league', seasonId: 'season', week: 7 }] : [])
    db.pirateProtectionSet.findMany.mockResolvedValue([{ seasonId: 'season', week: 7, rosterId: 'loser', lockAt, status: 'active', playerIds: ['safe-b'] }])
  }
  const swap = (playerId: string) => [
    { fromRosterId: 'loser', assetType: 'player', playerId },
    { fromRosterId: 'winner', assetType: 'player', playerId: 'safe-a' },
  ]

  it.each(['open', 'protected_only'])('refuses a trade of the loser\'s unprotected player before the winner picks (%s)', async (tradePolicy) => {
    const db = tradeDb(new Date('2026-10-28T18:00:00.000Z'))
    db.league.findUnique.mockResolvedValue({ leagueType: 'pirate', leagueVariant: null, sport: 'NFL', settings: { pirate: { tradePolicy } } })
    loserSelection(db)
    await expect(assertPirateTradeAllowed('league', swap('star'), db as never, now)).rejects.toThrow('can still claim this unprotected player')
  })

  it('still lets the loser trade a protected player, or one added after that week locked', async () => {
    const db = tradeDb(new Date('2026-10-28T18:00:00.000Z'))
    db.league.findUnique.mockResolvedValue({ leagueType: 'pirate', leagueVariant: null, sport: 'NFL', settings: { pirate: { tradePolicy: 'open' } } })
    loserSelection(db)
    await expect(assertPirateTradeAllowed('league', swap('safe-b'), db as never, now)).resolves.toBeUndefined()
    db.redraftRosterPlayer.findFirst.mockResolvedValue({ addedAt: new Date('2026-10-23T00:00:00.000Z') })
    await expect(assertPirateTradeAllowed('league', swap('waiver-add'), db as never, now)).resolves.toBeUndefined()
  })

  function lockDb(lockAt: Date) {
    return {
      gameSchedule: { findFirst: vi.fn().mockResolvedValue({ startTime: lockAt }) },
      fantasyScheduleGame: { findFirst: vi.fn().mockResolvedValue(null) },
    }
  }
  const window = { sport: 'NFL', season: 2026, week: 8, totalWeeks: 18, hours: 24, now, leadMs: 3 * 3_600_000, floorMs: 2 * 3_600_000 }

  it('never stretches a one-hour selection to the two-hour floor', async () => {
    const lock = new Date(now.getTime() + 10 * 3_600_000)
    await expect(pirateWindowEnd({ ...window, hours: 1 }, lockDb(lock) as never))
      .resolves.toEqual(new Date(now.getTime() + 3_600_000))
  })

  it('ends a claim window before the next lock so the steal lands that week', async () => {
    const lock = new Date(now.getTime() + 10 * 3_600_000)
    await expect(pirateWindowEnd(window, lockDb(lock) as never)).resolves.toEqual(new Date(now.getTime() + 7 * 3_600_000))
  })

  it('keeps the configured window when the next lock is far off, or already out of reach', async () => {
    await expect(pirateWindowEnd(window, lockDb(new Date(now.getTime() + 60 * 3_600_000)) as never)).resolves.toEqual(new Date(now.getTime() + 24 * 3_600_000))
    await expect(pirateWindowEnd(window, lockDb(new Date(now.getTime() + 3_600_000)) as never)).resolves.toEqual(new Date(now.getTime() + 24 * 3_600_000))
    await expect(pirateWindowEnd({ ...window, week: 18 }, lockDb(new Date(now.getTime() + 10 * 3_600_000)) as never)).resolves.toEqual(new Date(now.getTime() + 24 * 3_600_000))
  })

  it('sends the winner\'s offered player when the loser never answers', async () => {
    const db = { redraftRosterPlayer: { findFirst: vi.fn().mockResolvedValue({ id: 'row' }) } }
    const claim = { status: 'pending', winnerRosterId: 'winner', offeredPlayerId: 'backup' }
    await expect(pirateOfferOnTimeout(claim, db as never)).resolves.toBe('backup')
    await expect(pirateOfferOnTimeout({ ...claim, status: 'countered' }, db as never)).resolves.toBeNull()
    await expect(pirateOfferOnTimeout({ ...claim, offeredPlayerId: null }, db as never)).resolves.toBeNull()
    db.redraftRosterPlayer.findFirst.mockResolvedValue(null)
    await expect(pirateOfferOnTimeout(claim, db as never)).resolves.toBeNull()
  })

  it('refuses a counter that asks for one of the winner\'s protected players', async () => {
    const claim = { id: 'claim', leagueId: 'league', seasonId: 'season', week: 8, status: 'pending', playerId: 'star',
      winnerRosterId: 'winner', loserRosterId: 'loser', deadlineAt: new Date(now.getTime() + 3_600_000) }
    const updateMany = vi.fn().mockResolvedValue({ count: 1 })
    const db = {
      pirateClaim: { findUnique: vi.fn().mockResolvedValue(claim), updateMany, findUniqueOrThrow: vi.fn().mockResolvedValue(claim) },
      redraftRoster: { findFirst: vi.fn().mockResolvedValue({ id: 'loser' }) },
      redraftRosterPlayer: { findFirst: vi.fn().mockResolvedValue({ id: 'row' }) },
      pirateProtectionSet: { findUnique: vi.fn().mockResolvedValue({ status: 'active', playerIds: ['winner-star'] }) },
      redraftLeagueTransaction: { create: vi.fn().mockResolvedValue({}) },
    }
    await expect(respondToPirateClaim({ claimId: 'claim', actorUserId: 'loser-owner', action: 'counter', counterPlayerId: 'winner-star', now }, db as never))
      .rejects.toThrow('was protected this week')
    expect(updateMany).not.toHaveBeenCalled()
    await respondToPirateClaim({ claimId: 'claim', actorUserId: 'loser-owner', action: 'counter', counterPlayerId: 'winner-bench', now }, db as never)
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ counterPlayerId: 'winner-bench', status: 'countered' }) }))
  })
})
