// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createInMemoryPrisma } from '../helpers/inMemoryPrisma'
import { assertPirateAcquisitionCapacity } from '@/lib/pirate/rosterCapacity'
import { assertPirateDropAllowed } from '@/lib/pirate/claimReservation'
import { assertPirateTradeAllowed } from '@/lib/pirate/tradeGuard'
import { planRedraftRosterMoveWrites } from '@/lib/league-runtime/redraftRosterMoveSync'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/player-identity/findSportsPlayerByLeagueId', () => ({ findSportsPlayerByLeagueId: async () => null }))

const leagueId = 'league'
const lockAt = new Date('2026-10-22T23:00Z')
const now = new Date('2026-10-23T02:00Z')
const add = (playerId: string) => ({ playerId, fromRosterId: null, toRosterId: 'g' })
const drop = (playerId: string) => ({ playerId, fromRosterId: 'g', toRosterId: null })

async function fixture(tradePolicy = 'open') {
  const { client: db, table } = createInMemoryPrisma()
  await db.league.create({ data: {
    id: leagueId, platform: 'allfantasy', sport: 'NFL', leagueVariant: 'pirate', rosterSize: 2,
    settings: { pirate: { tradePolicy } },
  } })
  await db.redraftSeason.create({ data: {
    leagueId, id: 's', status: 'active', season: 2026, currentWeek: 3, totalWeeks: 18, playoffStartWeek: 15,
  } })
  for (const [id, redraftRosterId] of [['g', 'lose'], ['h', 'win']] as const) {
    await db.roster.create({ data: { id, leagueId, redraftRosterId } })
    await db.redraftRoster.create({ data: { id: redraftRosterId, leagueId, seasonId: 's' } })
  }
  for (const playerId of ['exposed', 'safe']) {
    await db.redraftRosterPlayer.create({ data: { rosterId: 'lose', playerId, addedAt: new Date(0), droppedAt: null } })
  }
  await db.pirateProtectionSet.create({ data: { leagueId, seasonId: 's', week: 3, rosterId: 'lose', playerIds: ['safe'], lockAt } })
  const plan = (moves: Array<ReturnType<typeof add> | ReturnType<typeof drop>>) =>
    planRedraftRosterMoveWrites(db, { leagueId, moves, acquisitionType: 'free_agent' })
  const open = (status = 'awaiting_selection') => db.pirateClaim.create({ data: {
    leagueId, seasonId: 's', loserRosterId: 'lose', winnerRosterId: 'win', week: 3,
    status, playerId: 'exposed', offeredPlayerId: 'offered', settledReturnPlayerId: 'return',
    selectionDeadlineAt: new Date('2100-01-01'),
  } })
  return { db, plan, table, open }
}

describe('Pirate acquisition and reservation checks', () => {
  it.each(['disabled', 'open', 'protected_only'])('protects the losing pool in both trade paths and drops under %s', async policy => {
    const { db, open } = await fixture(policy)
    await open()
    for (const genericRosterIds of [true, false]) {
      const outgoing = [{ assetType: 'player', playerId: 'exposed', fromRosterId: genericRosterIds ? 'g' : 'lose' }]
      await expect(assertPirateTradeAllowed(leagueId, outgoing, db, now, { genericRosterIds, settle: true }))
        .rejects.toThrow(policy === 'disabled' ? /disabled/ : /still claim/)
    }
    await expect(assertPirateDropAllowed(db, 'lose', 'exposed', now)).rejects.toThrow(/still claim/)
  })

  it('keeps selected players and committed returns reserved, and releases a replaced offer', async () => {
    const { db, open } = await fixture()
    await open('pending')
    await expect(assertPirateDropAllowed(db, 'win', 'offered', now)).rejects.toThrow('reserved')
    await db.pirateClaim.updateMany({ data: { status: 'countered' } })
    await expect(assertPirateDropAllowed(db, 'win', 'offered', now)).resolves.toBeUndefined()
    await db.pirateClaim.updateMany({ data: { status: 'queued' } })
    await expect(assertPirateDropAllowed(db, 'win', 'return', now)).rejects.toThrow('reserved')
    await expect(assertPirateDropAllowed(db, 'lose', 'exposed', now)).rejects.toThrow('reserved')
  })

  it('counts one verified drop once across the whole batch and never spends a missing drop', async () => {
    const { db, plan, table } = await fixture()
    await expect(assertPirateAcquisitionCapacity(db, leagueId, 'lose')).rejects.toThrow('limit')
    await expect(plan([add('one'), add('two'), drop('safe'), drop('safe')])).rejects.toThrow('limit')
    await expect(plan([add('one'), drop('missing')])).rejects.toThrow('limit')
    await expect(plan([add('one'), add('one'), drop('safe')])).rejects.toThrow('Duplicate')
    expect(table('redraftRosterPlayer')).toHaveLength(2)
    await expect(plan([drop('safe'), add('one')])).resolves.toHaveLength(2)
    expect(table('redraftRosterPlayer').filter(r => !r.droppedAt).map(r => r.playerId).sort()).toEqual(['exposed', 'one'])
  })

  it('refuses ordinary additions during overflow or without a scoring link', async () => {
    const { db, plan } = await fixture()
    await db.redraftRosterPlayer.create({ data: { rosterId: 'lose', playerId: 'stolen', droppedAt: null } })
    await expect(plan([drop('safe'), add('one')])).rejects.toThrow('limit')
    await db.roster.update({ where: { id: 'g' }, data: { redraftRosterId: null } })
    await expect(plan([add('one')])).rejects.toThrow('linked scoring roster')
  })
})
