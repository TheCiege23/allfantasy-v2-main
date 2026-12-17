import { beforeEach, describe, expect, it, vi } from 'vitest'
import { drawSpecialRookieLottery, previewSpecialRookieOrder, setRookieLotterySchedule } from '@/lib/rookie-order/specialRookieOrderService'
import type { LoadedRookieOrderInput } from '@/lib/rookie-order/loadRookieOrderInput'

const db = vi.hoisted(() => {
  const league = { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn() }
  const tx = { league, $queryRaw: vi.fn() }
  return {
    league, redraftSeason: { findFirst: vi.fn() }, redraftRoster: { findMany: vi.fn() },
    $transaction: vi.fn(async (callback) => callback(tx)),
  }
})
const loadInput = vi.hoisted(() => vi.fn())
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/rookie-order/loadRookieOrderInput', () => ({ loadRookieOrderInput: loadInput }))
vi.mock('@/lib/league/league-settings-draft-sync', () => ({
  buildRosterIdResolver: () => (id: string) => id,
}))

const teams = ['a', 'b', 'c', 'd', 'e', 'f']
const completed: LoadedRookieOrderInput = {
  source: 'native',
  season: 2027,
  input: {
    regularSeasonComplete: true,
    teams: teams.map((teamId, i) => ({
      teamId, name: teamId.toUpperCase(), wins: i + 1, losses: 12 - i,
      ties: 0, pointsFor: i * 100, maxPf: null, playoffSeed: i < 4 ? null : 6 - i,
    })),
    playoffGames: [{ round: 1, teamA: 'e', teamB: 'f', winner: 'f', kind: 'championship' }],
    lowerBracket: { mode: 'consolation', playsForPick: false, finishOrder: ['c', 'd', 'a', 'b'], final: { winner: 'c', loser: 'd' } },
  },
  rosterIdForTeam: new Map(teams.map((id) => [id, id])),
  notes: [],
}

function league(config: Record<string, unknown> = {}) {
  return {
    season: 2027, settings: { rookie_draft_order: config },
    rosters: teams.map((id) => ({ id, platformUserId: 'manager-' + id })),
    teams: teams.map((id) => ({ id, externalId: id, teamName: id.toUpperCase(), ownerName: id, avatarUrl: null })),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  db.league.findUnique.mockResolvedValue(league())
  db.redraftSeason.findFirst.mockResolvedValue({ season: 2027, status: 'complete' })
  db.redraftRoster.findMany.mockResolvedValue([])
  loadInput.mockResolvedValue(completed)
})

describe('special rookie draft preview and seating', () => {
  it('does not decide consolation slots before the bracket finishes', async () => {
    db.redraftSeason.findFirst.mockResolvedValue({ season: 2027, status: 'playoffs' })
    expect(await previewSpecialRookieOrder('league', 'consolation_finish', 2028)).toMatchObject({ ready: false, slots: [] })
  })

  it('seats the entire consolation finish and places the champion last', async () => {
    const preview = await previewSpecialRookieOrder('league', 'consolation_finish', 2028)
    expect(preview.ready).toBe(true)
    expect(preview.slots.map((slot) => slot.rosterId)).toEqual(['c', 'd', 'a', 'b', 'e', 'f'])
  })

  it('rotates using the saved franchise schedule without reading standings', async () => {
    db.league.findUnique.mockResolvedValue(league({ wheel: { firstSeason: 2027, franchises: teams } }))
    const preview = await previewSpecialRookieOrder('league', 'draft_wheel', 2028)
    expect(preview.slots.map((slot) => slot.rosterId)).toEqual(['b', 'c', 'd', 'e', 'f', 'a'])
    expect(loadInput).not.toHaveBeenCalled()
  })

  it('shows odds before the draw, then uses the same official winning balls and board on retry', async () => {
    let current = league({ enabled: true, mode: 'nba_lottery' })
    db.league.findUnique.mockImplementation(async () => current)
    db.league.findUniqueOrThrow.mockImplementation(async () => current)
    db.league.update.mockImplementation(async ({ data }) => { current = { ...current, settings: data.settings } })
    const before = await previewSpecialRookieOrder('league', 'nba_lottery', 2028)
    expect(before.odds).toHaveLength(4)
    expect(before).toMatchObject({ ready: true, lottery: null, slots: [] })
    expect(db.league.update).not.toHaveBeenCalled()

    const first = await drawSpecialRookieLottery('league')
    const retry = await drawSpecialRookieLottery('league')
    expect(first.lottery?.lotteryDraws).toHaveLength(4)
    expect(retry.lottery).toEqual(first.lottery)
    expect(retry.slots).toEqual(first.slots)
    expect(retry.slots.at(-1)?.rosterId).toBe('f')
    expect(db.league.update).toHaveBeenCalledTimes(1)
  })

  function stateful(config: Record<string, unknown>) {
    let current = league({ enabled: true, mode: 'nba_lottery', ...config })
    db.league.findUnique.mockImplementation(async () => current)
    db.league.findUniqueOrThrow.mockImplementation(async () => current)
    db.league.update.mockImplementation(async ({ data }) => { current = { ...current, settings: data.settings } })
  }
  const withTeams = (patch: Record<string, object>, input: object = {}) => ({
    ...completed,
    input: { ...completed.input, ...input, teams: completed.input.teams.map((team) => ({ ...team, ...patch[team.teamId] })) },
  })

  it('says what each finish earns before any game is played', async () => {
    const fresh = withTeams(Object.fromEntries(teams.map((id) => [id, { wins: 0, losses: 0 }])), { regularSeasonComplete: false, playoffGames: [] })
    loadInput.mockResolvedValue(fresh)
    db.redraftSeason.findFirst.mockResolvedValue({ season: 2027, status: 'active' })
    const read = async (patch: object) => {
      db.league.findUnique.mockResolvedValue({ ...league({ enabled: true, mode: 'nba_lottery' }), ...patch })
      return previewSpecialRookieOrder('league', 'nba_lottery')
    }
    // Six teams, four of them in the playoffs.
    expect(await read({ playoffTeams: 4 })).toMatchObject({ ready: false, odds: [], finishBalls: expect.objectContaining({ length: 2 }) })
    // Seats still open count, because they fill before the draft.
    const open = await read({ playoffTeams: 4, leagueSize: 12 })
    expect(open.finishBalls).toHaveLength(8)
    expect(open.ballCount).toBe(open.finishBalls.reduce((sum, balls) => sum + balls, 0))
    expect(open.protectedFloor).toBe(6)
    expect((await read({ playoffTeams: 6 })).finishBalls).toEqual([])
    // Once games are played the teams' own odds take over.
    loadInput.mockResolvedValue(withTeams({}, { regularSeasonComplete: false, playoffGames: [] }))
    const later = await read({ playoffTeams: 4 })
    expect(later).toMatchObject({ projected: true, finishBalls: [] })
    expect(later.odds).toHaveLength(2)
  })

  it('defaults to the 2027 format, and a league on the old classic odds draws the weighted lottery', async () => {
    stateful({})
    expect(await previewSpecialRookieOrder('league', 'nba_lottery')).toMatchObject({ format: 'nba_2027', ranking: 'record', ballCount: 8, drawCount: 4 })
    stateful({ lotteryFormat: 'classic' })
    const weighted = await previewSpecialRookieOrder('league', 'nba_lottery')
    expect(weighted).toMatchObject({ format: 'weighted', protectedTeams: 1, protectedFloor: 3 })
    expect(weighted.odds.map((row) => row.weight)).toEqual([14, 14, 14, 13])
    expect((await drawSpecialRookieLottery('league')).lottery).toMatchObject({ format: 'weighted', ballCount: 55 })
  })

  it('ranks by record, then head-to-head, then points for', async () => {
    stateful({})
    // b scored more than a, but a won their game.
    loadInput.mockResolvedValue(withTeams({ a: { wins: 2, losses: 11, pointsFor: 900 }, b: { wins: 2, losses: 11, pointsFor: 1000 } }))
    const order = async () => (await previewSpecialRookieOrder('league', 'nba_lottery')).odds.map((row) => row.rosterId)
    expect(await order()).toEqual(['a', 'b', 'c', 'd'])
    const game = (week: number) => ({ week, homeRosterId: 'a', awayRosterId: 'b', homeScore: 100, awayScore: 90 })
    db.redraftSeason.findFirst.mockResolvedValue({ season: 2027, status: 'complete', playoffStartWeek: 15, schedule: [game(3)] })
    expect(await order()).toEqual(['b', 'a', 'c', 'd'])
    db.redraftSeason.findFirst.mockResolvedValue({ season: 2027, status: 'complete', playoffStartWeek: 15, schedule: [game(16)] })
    expect(await order()).toEqual(['a', 'b', 'c', 'd'])
  })

  it('ranks by Max PF when chosen, and says so when a team has none', async () => {
    stateful({ lotteryRanking: 'max_pf' })
    const values = { a: { maxPf: 1900 }, b: { maxPf: 1500 }, c: { maxPf: 1700 }, d: { maxPf: 1600 }, e: { maxPf: 2000 }, f: { maxPf: 2100 } }
    loadInput.mockResolvedValue(withTeams(values))
    const preview = await previewSpecialRookieOrder('league', 'nba_lottery')
    expect(loadInput).toHaveBeenCalledWith('league', { skipMaxPf: false })
    expect(preview.odds.map((row) => row.rosterId)).toEqual(['b', 'd', 'c', 'a'])
    expect(preview).toMatchObject({ ranking: 'max_pf', rankedByPointsFor: false })
    loadInput.mockResolvedValue(withTeams({ ...values, c: { maxPf: null } }))
    expect(await previewSpecialRookieOrder('league', 'nba_lottery')).toMatchObject({ rankedByPointsFor: true })
  })

  it('can draw before the playoffs end, and the playoff slots follow the bracket afterwards', async () => {
    stateful({})
    db.redraftSeason.findFirst.mockResolvedValue({ season: 2027, status: 'playoffs', playoffStartWeek: 15, schedule: [] })
    loadInput.mockResolvedValue(withTeams({}, { playoffGames: [] }))
    const early = await drawSpecialRookieLottery('league')
    expect(early).toMatchObject({ ready: false, lottery: { playoffPending: true } })
    const drawn = early.slots.slice(0, 4).map((slot) => slot.rosterId)

    // The lower seed wins the title, so it now picks last.
    db.redraftSeason.findFirst.mockResolvedValue({ season: 2027, status: 'complete', playoffStartWeek: 15, schedule: [] })
    loadInput.mockResolvedValue(withTeams({}, { playoffGames: [{ round: 1, teamA: 'e', teamB: 'f', winner: 'e', kind: 'championship' }] }))
    const final = await previewSpecialRookieOrder('league', 'nba_lottery')
    expect(final).toMatchObject({ ready: true, lottery: { playoffPending: false } })
    expect(final.slots.map((slot) => slot.rosterId)).toEqual([...drawn, 'f', 'e'])
    expect(db.league.update).toHaveBeenCalledTimes(1)
  })

  it('shows where the balls stand during the season and refuses to draw', async () => {
    stateful({})
    db.league.findUnique.mockImplementation(async () => ({ ...league({ enabled: true, mode: 'nba_lottery' }), playoffTeams: 2 }))
    db.redraftSeason.findFirst.mockResolvedValue({ season: 2027, status: 'active', playoffStartWeek: 15, schedule: [] })
    loadInput.mockResolvedValue(withTeams({ e: { playoffSeed: null }, f: { playoffSeed: null } }, { regularSeasonComplete: false, playoffGames: [] }))
    const preview = await drawSpecialRookieLottery('league')
    expect(preview).toMatchObject({ projected: true, ready: false, lottery: null })
    expect(preview.odds.map((row) => row.rosterId)).toEqual(['a', 'b', 'c', 'd'])
    expect(db.league.update).not.toHaveBeenCalled()
  })

  it('stores the time and waits for Draw even after the scheduled time', async () => {
    const now = Date.now()
    const scheduledAt = new Date(now + 60_000).toISOString()
    let current = league({ enabled: true, mode: 'nba_lottery' })
    db.league.findUnique.mockImplementation(async () => current)
    db.league.findUniqueOrThrow.mockImplementation(async () => current)
    db.league.update.mockImplementation(async ({ data }) => { current = { ...current, settings: data.settings } })
    expect(await setRookieLotterySchedule('league', scheduledAt)).toEqual({ season: 2028, changed: true })
    await expect(drawSpecialRookieLottery('league')).resolves.toMatchObject({ ready: false, scheduledAt, lottery: null })
    vi.useFakeTimers()
    vi.setSystemTime(now + 61_000)
    try {
      expect(await previewSpecialRookieOrder('league', 'nba_lottery', 2028)).toMatchObject({ ready: true, scheduledAt, lottery: null, slots: [] })
      expect(db.league.update).toHaveBeenCalledTimes(1)
      const draw = await drawSpecialRookieLottery('league')
      expect(draw.lottery?.lotteryDraws).toHaveLength(4)
      expect(db.league.update).toHaveBeenCalledTimes(2)
      expect(await setRookieLotterySchedule('league', null)).toBeNull()
    } finally { vi.useRealTimers() }
  })
})
