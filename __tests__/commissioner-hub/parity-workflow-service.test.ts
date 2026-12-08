import { beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => {
  const league = { id: 'L', platform: 'allfantasy', leagueType: 'dynasty', leagueVariant: null as string | null, medianGame: false, settings: {} as Record<string, unknown> }
  const upcoming = { id: 'S27', season: 2027, status: 'setup', currentWeek: 0, playoffStartWeek: 15 }
  const completed = { id: 'S26', season: 2026, status: 'complete', currentWeek: 17, playoffStartWeek: 15 }
  const offers: Map<string, Record<string, unknown>> = new Map()
  const games = [1, 2, 3].flatMap((week) => [
    { week, status: 'final', homeRosterId: 'A', awayRosterId: 'B', homeScore: 100, awayScore: 90 },
    { week, status: 'final', homeRosterId: 'C', awayRosterId: 'D', homeScore: 80, awayScore: 70 },
  ])
  const db = {
    $queryRaw: vi.fn(),
    league: {
      findUnique: vi.fn(async () => league), findMany: vi.fn(async () => [league]),
      update: vi.fn(async ({ data }: { data: Partial<typeof league> }) => { Object.assign(league, data) }),
    },
    redraftSeason: {
      findMany: vi.fn(async () => [upcoming, completed]), findFirst: vi.fn(async () => upcoming), update: vi.fn(async () => ({})),
    },
    redraftMatchup: { findFirst: vi.fn(async () => null), findMany: vi.fn(async ({ where }: { where: { seasonId: string } }) => where.seasonId === completed.id ? games : []) },
    leagueSeason: { findFirst: vi.fn() },
    matchupFact: { findMany: vi.fn() },
    leagueTeam: {
      findMany: vi.fn(async () => ['a', 'b', 'c', 'd'].map((claimedByUserId) => ({ claimedByUserId }))),
      findFirst: vi.fn(async () => ({ id: 'seat' })),
    },
    leagueChatMessage: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { if (typeof data.id === 'string') offers.set(data.id, data); return data }),
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) => offers.get(where.id) ?? null),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        offers.set(where.id, { ...offers.get(where.id), ...data })
      }),
    },
    leagueAuditLog: { create: vi.fn(async () => ({})) },
  }
  return {
    league, upcoming, offers, db,
    allowed: vi.fn(async () => true), entitled: vi.fn(async () => true), blocked: vi.fn(async (): Promise<unknown> => null),
    run: Object.assign(db, { $transaction: async <T>(callback: (tx: typeof db) => Promise<T>) => callback(db) }),
  }
})

vi.mock('@/lib/prisma', () => ({ prisma: mock.run }))
vi.mock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct: mock.allowed }))
vi.mock('@/lib/storyline-studio/storylineService', () => ({ storylineEntitled: mock.entitled }))
vi.mock('@/lib/redraft/medianGameSwitch', () => ({ medianGameChangeRefusal: mock.blocked }))

import { decideParity, readParityWorkflow, settleDueParities, voteBindingRulePoll } from '@/lib/core-app/commissioner/parityWorkflowService'
import { readParityDecision } from '@/lib/core-app/commissioner/parityWorkflow'

describe('commissioner rule decisions through the service', () => {
  const opens = new Date('2026-12-07T16:15:00Z')
  beforeEach(() => {
    vi.clearAllMocks()
    vi.setSystemTime(opens)
    mock.league.settings = {}
    mock.league.leagueType = 'dynasty'
    mock.league.platform = 'allfantasy'
    mock.league.leagueVariant = null
    mock.league.medianGame = false
    mock.upcoming.status = 'setup'
    mock.upcoming.currentWeek = 0
    mock.offers.clear()
    mock.allowed.mockResolvedValue(true)
    mock.entitled.mockResolvedValue(true)
    mock.blocked.mockResolvedValue(null)
  })

  it('withholds the median-game rule for a Survivor Guillotine variant stored as redraft', async () => {
    mock.league.leagueType = 'redraft'
    mock.league.leagueVariant = 'survivor_guillotine'
    expect(await readParityWorkflow('L', 'commissioner')).toMatchObject({ supported: false, recommendation: null })
    expect(mock.db.redraftSeason.findMany).not.toHaveBeenCalled()
  })

  it('offers advisory replay for completed imported results and keeps the provider in control', async () => {
    mock.league.platform = 'yahoo'
    mock.db.leagueSeason.findFirst.mockResolvedValue({
      season: 2026, status: 'complete', scoringFormat: 'points',
      teamRecords: ['A', 'B', 'C', 'D'].map((rosterId) => ({ rosterId, playoffStartWeek: 4 })),
    })
    mock.db.matchupFact.findMany.mockResolvedValue([1, 2, 3].flatMap((weekOrPeriod) => [
      { weekOrPeriod, teamA: 'A', teamB: 'B', scoreA: 100, scoreB: 90, winnerTeamId: 'A' },
      { weekOrPeriod, teamA: 'C', teamB: 'D', scoreA: 80, scoreB: 70, winnerTeamId: 'C' },
    ]))
    expect(await readParityWorkflow('L', 'commissioner')).toMatchObject({
      supported: false, recommendation: null, providerAdvice: { provider: 'yahoo', season: 2026, weeks: 3 },
    })
    expect(await decideParity('L', 'commissioner', 'fake-imported-proposal', 'accept', opens)).toMatchObject({ ok: false, status: 409 })
    expect(mock.db.league.update).not.toHaveBeenCalled()
  })

  it('applies an accepted rule to the right season and announces it once', async () => {
    mock.upcoming.status = 'active'
    mock.upcoming.currentWeek = 1
    const advise = (await readParityWorkflow('L', 'commissioner'))!.recommendation!
    expect(advise.targetSeason).toBe(2027)
    expect(await decideParity('L', 'commissioner', advise.id, 'accept', opens)).toEqual({ ok: true })
    expect(mock.league.medianGame).toBe(true)
    expect(mock.db.redraftSeason.update).toHaveBeenCalledWith({ where: { id: 'S27' }, data: { medianGame: true } })
    expect(mock.db.leagueChatMessage.create).toHaveBeenCalledTimes(1)
    expect(readParityDecision(mock.league.settings)?.state).toBe('applied')
    expect(await settleDueParities(opens)).toMatchObject({ updated: 0 })
  })

  it('uses the league vote after the deadline, with per-manager voting authorization', async () => {
    const advise = (await readParityWorkflow('L', 'commissioner'))!.recommendation!
    expect(await decideParity('L', 'commissioner', advise.id, 'poll', opens)).toEqual({ ok: true })
    const poll = readParityDecision(mock.league.settings)?.poll
    expect(poll).toBeDefined()
    expect(await voteBindingRulePoll('L', poll!.id, 'outside', 'approve')).toBe(403)
    expect(await voteBindingRulePoll('L', poll!.id, 'a', 'approve')).toBe(200)
    expect(await voteBindingRulePoll('L', poll!.id, 'b', 'approve')).toBe(200)
    expect(await settleDueParities(opens)).toMatchObject({ updated: 0 })
    const closes = new Date(poll!.closesAt)
    vi.setSystemTime(closes)
    expect(await voteBindingRulePoll('L', poll!.id, 'c', 'approve')).toBe(409)
    expect(await settleDueParities(closes)).toMatchObject({ updated: 1 })
    expect(mock.league.medianGame).toBe(true)
    expect(mock.db.leagueChatMessage.create).toHaveBeenLastCalledWith({ data: expect.objectContaining({
      messageSubtype: 'commissioner_rule_result',
      message: expect.stringContaining('2 in favor, 0 to keep the current rule. Rule update for 2027: the league median game is enabled.'),
    }) })
    expect(await settleDueParities(closes)).toMatchObject({ updated: 0 })
    expect(mock.db.leagueChatMessage.create).toHaveBeenCalledTimes(2)
  })

  it('explains a passed vote that expired before the rule could apply', async () => {
    const advice = (await readParityWorkflow('L', 'commissioner'))!.recommendation!
    await decideParity('L', 'commissioner', advice.id, 'poll', opens)
    const poll = readParityDecision(mock.league.settings)!.poll!
    await voteBindingRulePoll('L', poll.id, 'a', 'approve')
    await voteBindingRulePoll('L', poll.id, 'b', 'approve')
    mock.blocked.mockResolvedValue({ status: 409 })

    expect(await settleDueParities(new Date(poll.closesAt))).toMatchObject({ updated: 1 })
    expect(readParityDecision(mock.league.settings)?.state).toBe('expired')
    expect(mock.league.medianGame).toBe(false)
    expect(mock.db.leagueChatMessage.create).toHaveBeenCalledTimes(2)
    expect(mock.db.leagueChatMessage.create).toHaveBeenLastCalledWith({ data: expect.objectContaining({
      message: expect.stringContaining('The vote passed, but the rule change could not be applied.'),
    }) })
  })

  it('keeps a declined proposal journaled and never revises a season already underway', async () => {
    const advise = (await readParityWorkflow('L', 'commissioner'))!.recommendation!
    await decideParity('L', 'commissioner', advise.id, 'decline', opens)
    expect(readParityDecision(mock.league.settings)?.state).toBe('declined')
    expect(mock.db.redraftSeason.update).not.toHaveBeenCalled()
    expect(mock.db.leagueChatMessage.create).not.toHaveBeenCalled()
    mock.league.settings = {}
    mock.blocked.mockResolvedValue({ status: 409 })
    await decideParity('L', 'commissioner', advise.id, 'accept', opens)
    expect(readParityDecision(mock.league.settings)?.state).toBe('expired')
    expect(mock.league.medianGame).toBe(false)
  })
})
