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
