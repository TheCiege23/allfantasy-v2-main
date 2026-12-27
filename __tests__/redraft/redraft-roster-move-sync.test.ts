import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  league: { findUnique: vi.fn() },
  roster: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  sportsPlayer: { findFirst: vi.fn() },
  waiverTransaction: { create: vi.fn() },
  redraftRosterPlayer: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  redraftSeason: { findFirst: vi.fn() },
  redraftRoster: { findMany: vi.fn() },
  devyRights: { findMany: vi.fn(), deleteMany: vi.fn(), updateMany: vi.fn() },
  $transaction: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/player-identity/findSportsPlayerByLeagueId', () => ({ findSportsPlayerByLeagueId: vi.fn(async () => null) }))
vi.mock('@/lib/survivor/survivorStealThreeWaivers', () => ({ assertStealThreeWaiverHoldCleared: vi.fn(async () => undefined) }))
vi.mock('@/lib/waiver-wire/transaction-eligibility', () => ({ assertWaiverClaimEligibility: vi.fn(async () => undefined) }))

import { applyRedraftRosterMoves, planRedraftRosterMoveWrites } from '@/lib/league-runtime/redraftRosterMoveSync'
import { executeImmediateAddDrop } from '@/lib/waiver-wire/free-agent-service'

/** Live rows keyed `${redraftRosterId}:${playerId}`, answering `findFirst` like the real table. */
function liveRows(rows: Record<string, { id: string; position?: string }>) {
  db.redraftRosterPlayer.findFirst.mockImplementation(async ({ where }: { where: { rosterId: string; playerId: string } }) => {
    const row = rows[`${where.rosterId}:${where.playerId}`]
    return row ? { id: row.id, position: row.position ?? 'WR' } : null
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  db.league.findUnique.mockResolvedValue({ platform: 'allfantasy', sport: 'NFL' })
  db.roster.findMany.mockResolvedValue([
    { id: 'r1', redraftRosterId: 'rd1' },
    { id: 'r2', redraftRosterId: 'rd2' },
  ])
  db.sportsPlayer.findFirst.mockResolvedValue({ name: 'Puka Nacua', position: 'WR', team: 'LAR' })
  db.redraftRosterPlayer.create.mockImplementation((args: unknown) => ({ op: 'create', args }))
  db.redraftRosterPlayer.updateMany.mockImplementation((args: unknown) => ({ op: 'updateMany', args }))
  liveRows({})
})

describe('planRedraftRosterMoveWrites', () => {
  it('creates a scoring row for a native waiver add and retires the dropped player', async () => {
    liveRows({ 'rd1:drop1': { id: 'row-drop1' } })
    const writes = await planRedraftRosterMoveWrites(db as never, {
      leagueId: 'L1',
      acquisitionType: 'waiver',
      moves: [
        { playerId: 'add1', fromRosterId: null, toRosterId: 'r1' },
        { playerId: 'drop1', fromRosterId: 'r1', toRosterId: null },
      ],
      playerDataByRoster: new Map([['r1', { players: ['add1'], starters: [] }]]),
    })

    expect(writes).toHaveLength(2)
    expect(db.redraftRosterPlayer.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        rosterId: 'rd1',
        playerId: 'add1',
        playerName: 'Puka Nacua',
        position: 'WR',
        team: 'LAR',
        sport: 'NFL',
        slotType: 'bench',
        acquisitionType: 'waiver',
      }),
    })
    expect(db.redraftRosterPlayer.updateMany).toHaveBeenCalledWith({
      where: { id: 'row-drop1', droppedAt: null },
      data: { droppedAt: expect.any(Date) },
    })
  })

  it('on a trade closes the sender’s row and opens one on the receiving roster at the same instant', async () => {
    // 2026-11-30: the row used to MOVE, which erased who held him; a re-score of an earlier week then
    // credited the receiver. Closing and opening keeps every past week's roster.
    liveRows({ 'rd1:p9': { id: 'row-p9', position: 'RB' } })
    await planRedraftRosterMoveWrites(db as never, {
      leagueId: 'L1',
      acquisitionType: 'trade',
      moves: [{ playerId: 'p9', fromRosterId: 'r1', toRosterId: 'r2' }],
      playerDataByRoster: new Map([['r2', { players: ['p9'] }]]),
    })

    expect(db.redraftRosterPlayer.updateMany).toHaveBeenCalledWith({
      where: { id: 'row-p9', droppedAt: null },
      data: { droppedAt: expect.any(Date) },
    })
    expect(db.redraftRosterPlayer.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ rosterId: 'rd2', playerId: 'p9', position: 'RB', acquisitionType: 'trade', slotType: 'bench', isLocked: false }),
    })
    const closedAt = db.redraftRosterPlayer.updateMany.mock.calls[0]![0].data.droppedAt as Date
    const openedAt = db.redraftRosterPlayer.create.mock.calls[0]![0].data.addedAt as Date
    expect(openedAt.getTime()).toBe(closedAt.getTime())
  })

  it('never writes redraft rows for an imported (shadow) league', async () => {
    db.league.findUnique.mockResolvedValue({ platform: 'sleeper', sport: 'NFL' })
    const writes = await planRedraftRosterMoveWrites(db as never, {
      leagueId: 'L1',
      acquisitionType: 'waiver',
      moves: [{ playerId: 'add1', fromRosterId: null, toRosterId: 'r1' }],
    })
    expect(writes).toEqual([])
    expect(db.roster.findMany).not.toHaveBeenCalled()
  })

  it('skips a roster with no linked RedraftRoster', async () => {
    db.roster.findMany.mockResolvedValue([{ id: 'r1', redraftRosterId: null }])
    const writes = await planRedraftRosterMoveWrites(db as never, {
      leagueId: 'L1',
      acquisitionType: 'waiver',
      moves: [{ playerId: 'add1', fromRosterId: null, toRosterId: 'r1' }],
    })
    expect(writes).toEqual([])
  })

  it('does not create a duplicate when the player is already live on the receiving roster', async () => {
    liveRows({ 'rd1:add1': { id: 'row-add1' } })
    const writes = await planRedraftRosterMoveWrites(db as never, {
      leagueId: 'L1',
      acquisitionType: 'free_agent',
      moves: [{ playerId: 'add1', fromRosterId: null, toRosterId: 'r1' }],
    })
    expect(writes).toEqual([])
    expect(db.redraftRosterPlayer.create).not.toHaveBeenCalled()
  })

  it('falls back to the id as the name when the player cannot be resolved', async () => {
    db.sportsPlayer.findFirst.mockResolvedValue(null)
    await applyRedraftRosterMoves(db as never, {
      leagueId: 'L1',
      acquisitionType: 'free_agent',
      moves: [{ playerId: 'mystery', fromRosterId: null, toRosterId: 'r1' }],
    })
    expect(db.redraftRosterPlayer.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ playerId: 'mystery', playerName: 'mystery', position: 'UNK' }),
    })
  })
})

describe('a college player and the right to promote him', () => {
  const trade = {
    leagueId: 'L1',
    acquisitionType: 'trade',
    moves: [{ playerId: 'cfb-1', fromRosterId: 'r1', toRosterId: 'r2' as string | null }],
    playerDataByRoster: new Map([['r2', { lineup_sections: { devy: [{ id: 'cfb-1' }] } }]]),
  }
  beforeEach(() => {
    db.devyRights.findMany.mockResolvedValue([{ id: 'right-1', devyPlayerId: 'cfb-1', rosterId: 'r1' }])
    db.devyRights.deleteMany.mockImplementation((args: unknown) => ({ op: 'deleteRights', args }))
    db.devyRights.updateMany.mockImplementation((args: unknown) => ({ op: 'moveRight', args }))
  })

  it.each([
    { leagueType: 'devy', leagueVariant: null },
    { leagueType: 'dynasty', leagueVariant: 'devy_dynasty' },
    { leagueType: 'c2c', leagueVariant: 'merged_devy_c2c' },
  ])('go to his new team together ($leagueType, $leagueVariant)', async (shape) => {
    db.league.findUnique.mockResolvedValue({ platform: 'allfantasy', sport: 'NFL', ...shape })
    const writes = await planRedraftRosterMoveWrites(db as never, trade)
    // He has no season row, so his right is all there is to write.
    expect(writes).toEqual([expect.objectContaining({ op: 'deleteRights' }), expect.objectContaining({ op: 'moveRight' })])
    expect(db.devyRights.updateMany).toHaveBeenCalledWith({ where: { id: 'right-1', rosterId: 'r1' }, data: { rosterId: 'r2' } })
  })

  it('a team that drops him, a right already there, and any other league write nothing', async () => {
    db.league.findUnique.mockResolvedValue({ platform: 'allfantasy', sport: 'NFL', leagueType: 'devy' })
    await planRedraftRosterMoveWrites(db as never, { ...trade, moves: [{ playerId: 'cfb-1', fromRosterId: 'r1', toRosterId: null }] })
    expect(db.devyRights.findMany).not.toHaveBeenCalled()
    db.devyRights.findMany.mockResolvedValue([{ id: 'right-1', devyPlayerId: 'cfb-1', rosterId: 'r2' }])
    await planRedraftRosterMoveWrites(db as never, trade)
    db.league.findUnique.mockResolvedValue({ platform: 'allfantasy', sport: 'NFL', leagueType: 'dynasty' })
    db.devyRights.findMany.mockResolvedValue([{ id: 'right-1', devyPlayerId: 'cfb-1', rosterId: 'r1' }])
    await planRedraftRosterMoveWrites(db as never, trade)
    expect(db.devyRights.updateMany).not.toHaveBeenCalled()
  })
})

describe('executeImmediateAddDrop', () => {
  it('writes the scoring row inside the same transaction as the roster update', async () => {
    db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db))
    db.roster.findFirst.mockResolvedValue({ id: 'r1', playerData: { players: ['drop1'] } })
    db.waiverTransaction.create.mockResolvedValue({ id: 't1', addPlayerId: 'add1', dropPlayerId: 'drop1', faabSpent: null, processedAt: new Date() })
    liveRows({ 'rd1:drop1': { id: 'row-drop1' } })

    await executeImmediateAddDrop('L1', 'r1', { addPlayerId: 'add1', dropPlayerId: 'drop1' })

    expect(db.redraftRosterPlayer.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ rosterId: 'rd1', playerId: 'add1', acquisitionType: 'free_agent' }),
    })
    expect(db.redraftRosterPlayer.updateMany).toHaveBeenCalledWith({
      where: { id: 'row-drop1', droppedAt: null },
      data: { droppedAt: expect.any(Date) },
    })
  })
})

/*
 * A dynasty team's `Roster.redraftRosterId` stays on its year-one roster after the year-two shell is
 * built and the roster carried there. An offseason (or year-two) move must land on the newest season,
 * or it is lost on a season nothing reads again.
 */
describe('dynasty: moves follow the team into the newest season', () => {
  function dynastyWorld(linkedSeasonStatus: string) {
    db.league.findUnique.mockResolvedValue({ platform: 'allfantasy', sport: 'NFL', leagueType: 'dynasty', isDynasty: true })
    db.redraftSeason.findFirst.mockResolvedValue({ id: 'season-2' })
    db.redraftRoster.findMany.mockImplementation(async ({ where }: { where: { id?: { in: string[] }; seasonId?: string } }) => {
      if (where.id) {
        return [
          { id: 'rd1', ownerId: 'user-a', seasonId: 'season-1', season: { status: linkedSeasonStatus } },
          { id: 'rd2', ownerId: 'user-b', seasonId: 'season-1', season: { status: linkedSeasonStatus } },
        ]
      }
      expect(where.seasonId).toBe('season-2')
      return [
        { id: 'next1', ownerId: 'user-a' },
        { id: 'next2', ownerId: 'user-b' },
      ]
    })
  }

  it('an offseason trade moves the carried player on next season, not the finished one', async () => {
    dynastyWorld('complete')
    // The carried copy lives on next season's roster; the year-one row is history.
    liveRows({ 'next1:p9': { id: 'carried-p9', position: 'RB' }, 'rd1:p9': { id: 'old-p9', position: 'RB' } })
    await planRedraftRosterMoveWrites(db as never, {
      leagueId: 'L1',
      acquisitionType: 'trade',
      moves: [{ playerId: 'p9', fromRosterId: 'r1', toRosterId: 'r2' }],
    })
    expect(db.redraftRosterPlayer.updateMany).toHaveBeenCalledTimes(1)
    expect(db.redraftRosterPlayer.updateMany).toHaveBeenCalledWith({
      where: { id: 'carried-p9', droppedAt: null },
      data: { droppedAt: expect.any(Date) },
    })
    expect(db.redraftRosterPlayer.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ rosterId: 'next2', playerId: 'p9', acquisitionType: 'trade' }),
    })
  })

  it('an offseason add lands on next season\'s roster', async () => {
    dynastyWorld('complete')
    await planRedraftRosterMoveWrites(db as never, {
      leagueId: 'L1',
      acquisitionType: 'free_agent',
      moves: [{ playerId: 'add1', fromRosterId: null, toRosterId: 'r1' }],
    })
    expect(db.redraftRosterPlayer.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ rosterId: 'next1', playerId: 'add1' }),
    })
  })

  it('a linked season that is still running keeps its moves', async () => {
    dynastyWorld('active')
    await planRedraftRosterMoveWrites(db as never, {
      leagueId: 'L1',
      acquisitionType: 'free_agent',
      moves: [{ playerId: 'add1', fromRosterId: null, toRosterId: 'r1' }],
    })
    expect(db.redraftRosterPlayer.create).toHaveBeenCalledWith({ data: expect.objectContaining({ rosterId: 'rd1' }) })
  })

  it('a redraft league is never redirected and never pays for the lookup', async () => {
    db.league.findUnique.mockResolvedValue({ platform: 'allfantasy', sport: 'NFL', leagueType: 'redraft', isDynasty: false })
    await planRedraftRosterMoveWrites(db as never, {
      leagueId: 'L1',
      acquisitionType: 'free_agent',
      moves: [{ playerId: 'add1', fromRosterId: null, toRosterId: 'r1' }],
    })
    expect(db.redraftSeason.findFirst).not.toHaveBeenCalled()
    expect(db.redraftRosterPlayer.create).toHaveBeenCalledWith({ data: expect.objectContaining({ rosterId: 'rd1' }) })
  })
})
