// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSurvivorFullSeasonPlan, type SurvivorFullSeasonPlan } from '@/lib/survivor/survivorFullSeasonPlan'
import { planWeekWindow } from '@/lib/survivor/survivorPlanCalendar'

/**
 * 🛑 A SURVIVOR GAME SEALED ITS FIRST WEEK AND THEN NEVER ANOTHER (2026-12-24, live NBA league: season on
 * week 6, game on week 7, calendar on week 10). `advanceWeek` moved the game's week and nothing moved the
 * season's: the hourly roller refuses a league saved as `survivor`. The two readers that need both weeks to
 * agree then skipped the league on every tick: `finalizeSurvivorWeek` (`week_mismatch`) and the score job's
 * `syncWeeklyScores(leagueId, season.currentWeek)` (`skipped`, so no weekly scores were written).
 *
 * The rows below are shared state, so the REAL advance, score sync and seal run against each other.
 */
type Row = Record<string, unknown>
const store = vi.hoisted(() => ({
  game: {} as Record<string, unknown>,
  seasons: [] as Array<Record<string, unknown>>,
  league: {} as Record<string, unknown>,
  failSeasonWrite: false,
}))

/** The few Prisma `where` operators these paths use; an unknown one throws, so a new clause cannot pass unread. */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, want]) => {
    if (key === 'league') return true
    if (want === null || typeof want !== 'object') return row[key] === want
    return Object.entries(want as Row).every(([op, value]) => {
      if (op === 'lt') return Number(row[key]) < Number(value)
      if (op === 'in') return (value as unknown[]).includes(row[key])
      throw new Error(`unsupported where operator ${key}.${op}`)
    })
  })
}

const db = vi.hoisted(() => ({
  league: { findUnique: vi.fn() },
  survivorGameState: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  survivorAuditEntry: { findFirst: vi.fn(), findMany: vi.fn() },
  survivorPlayer: { findMany: vi.fn() },
  survivorWeeklyScore: { findMany: vi.fn() },
  redraftSeason: { findFirst: vi.fn(), updateMany: vi.fn() },
  redraftMatchup: { count: vi.fn() },
  redraftRoster: { updateMany: vi.fn() },
  $transaction: vi.fn(),
}))
const seal = vi.hoisted(() => vi.fn())
const council = vi.hoisted(() => ({ done: true }))

vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/redraft/weekFinalizer', () => ({ finalizeWeekWithRefresh: seal }))
vi.mock('@/lib/redraft/playerWeeklyScoreService', () => ({ syncPlayerWeeklyScoresForRedraftSeason: vi.fn() }))
vi.mock('@/lib/survivor/immunityEngine', () => ({ clearWeeklyImmunity: vi.fn() }))
vi.mock('@/lib/survivor/survivorTribeImmunity', () => ({ clearExpiredTribeImmunity: vi.fn(), awardTribeImmunity: vi.fn() }))
vi.mock('@/lib/survivor/SurvivorSitOutEngine', () => ({ applySurvivorSitOutToScoring: vi.fn() }))
vi.mock('@/lib/survivor/auditEntry', () => ({ logSurvivorAuditEntry: vi.fn() }))
vi.mock('@/lib/survivor/challengeEngine', () => ({ ensureSystemWeeklyChallenge: vi.fn(async () => undefined) }))
vi.mock('@/lib/survivor/survivorWeekCouncilProgress', () => ({ loadWeekCouncilProgress: vi.fn(async () => ({ done: council.done })) }))

import { advanceWeek, syncWeeklyScores } from '@/lib/survivor/gameStateMachine'
import { finalizeSurvivorWeek } from '@/lib/survivor/finalizeSurvivorWeek'

const season = () => store.seasons[0]!
let plan: SurvivorFullSeasonPlan

/** Noon UTC, `days` after a planned week ends: that week is over and the calendar is on a later one. */
function afterWeek(week: number, days = 1): Date {
  const window = planWeekWindow('NBA', 2026, week)
  if (!window) throw new Error(`no window for week ${week}`)
  return new Date(window.end.getTime() + days * 86_400_000)
}

beforeEach(() => {
  vi.clearAllMocks()
  plan = buildSurvivorFullSeasonPlan({ sport: 'NBA', season: 2026, castSize: 16, now: new Date('2026-11-18T12:00:00Z') })
  store.failSeasonWrite = false
  council.done = true
  store.league = { platform: 'manual', sport: 'NBA', season: 2026, survivorMode: true, survivorPhase: 'pre_merge', settings: { survivor_full_season_plan: plan } }
  store.game = { leagueId: 'L', phase: 'pre_merge', currentWeek: plan.startWeek, weekScoringFinalAt: new Date(), activeCouncilId: null, pausedSnapshot: null }
  store.seasons = [{ id: 'S', leagueId: 'L', sport: 'NBA', season: 2026, status: 'active', currentWeek: plan.startWeek }]

  db.league.findUnique.mockImplementation(async () => store.league)
  db.survivorGameState.findUnique.mockImplementation(async () => ({ ...store.game }))
  db.survivorGameState.update.mockImplementation(async ({ data }: { data: Row }) => Object.assign(store.game, data))
  db.survivorGameState.updateMany.mockImplementation(async ({ where, data }: { where: Row; data: Row }) => {
    if (!matches(store.game, where)) return { count: 0 }
    Object.assign(store.game, data)
    return { count: 1 }
  })
  db.redraftSeason.findFirst.mockImplementation(async ({ where }: { where: Row }) => {
    const row = store.seasons.find((s) => matches(s, where))
    return row ? { ...row, league: { ...store.league, survivorGameState: { ...store.game } } } : null
  })
  db.redraftSeason.updateMany.mockImplementation(async ({ where, data }: { where: Row; data: Row }) => {
    if (store.failSeasonWrite) throw new Error('season write failed')
    const rows = store.seasons.filter((s) => matches(s, where))
    rows.forEach((row) => Object.assign(row, data))
    return { count: rows.length }
  })
  db.survivorAuditEntry.findMany.mockResolvedValue([])
  db.survivorAuditEntry.findFirst.mockResolvedValue(null)
  db.survivorPlayer.findMany.mockResolvedValue([])
  db.survivorWeeklyScore.findMany.mockResolvedValue([])
  db.redraftMatchup.count.mockResolvedValue(0)
  // A transaction that throws puts both rows back, as Postgres would.
  db.$transaction.mockImplementation(async (run: (tx: typeof db) => Promise<unknown>) => {
    const before = { game: { ...store.game }, seasons: store.seasons.map((s) => ({ ...s })) }
    try {
      return await run(db)
    } catch (error) {
      store.game = before.game
      store.seasons = before.seasons
      throw error
    }
  })
  seal.mockResolvedValue({ finalized: true })
})
afterEach(() => { vi.useRealTimers() })

describe('the season week follows the Survivor game week', () => {
  it('seals the week after the first one', async () => {
    const next = plan.startWeek + 1
    vi.setSystemTime(afterWeek(plan.startWeek))
    await advanceWeek('L')
    expect(store.game.currentWeek).toBe(next)

    vi.setSystemTime(afterWeek(next))
    expect(await finalizeSurvivorWeek('L', 'S', next + 1)).toBe('sealed')
    expect(seal.mock.calls[0]![0]).toMatchObject({ seasonId: 'S', week: next })
  })

  it('scores the week after the first one', async () => {
    vi.setSystemTime(afterWeek(plan.startWeek))
    await advanceWeek('L')
    // The score job passes the season's week, so a stale one skipped the league on every tick.
    expect(await syncWeeklyScores('L', Number(season().currentWeek))).not.toBe('skipped')
  })

  it('keeps the two weeks together for several weeks in a row', async () => {
    for (let week = plan.startWeek; week < plan.startWeek + 4; week++) {
      store.game.weekScoringFinalAt = new Date()
      vi.setSystemTime(afterWeek(week))
      await advanceWeek('L')
      expect([store.game.currentWeek, season().currentWeek]).toEqual([week + 1, week + 1])
    }
  })

  it('moves both weeks or neither', async () => {
    vi.setSystemTime(afterWeek(plan.startWeek))
    store.failSeasonWrite = true
    await expect(advanceWeek('L')).rejects.toThrow('season write failed')
    expect([store.game.currentWeek, season().currentWeek]).toEqual([plan.startWeek, plan.startWeek])
  })

  it('never moves the season into a week that has not started', async () => {
    // The window's end is a UTC date key; the week turns over at midnight Eastern, five hours later.
    const { end } = planWeekWindow('NBA', 2026, plan.startWeek)!
    vi.setSystemTime(new Date(end.getTime() + 4.9 * 3_600_000))
    await advanceWeek('L')
    expect([store.game.currentWeek, season().currentWeek]).toEqual([plan.startWeek, plan.startWeek])

    vi.setSystemTime(new Date(end.getTime() + 5.1 * 3_600_000))
    await advanceWeek('L')
    expect([store.game.currentWeek, season().currentWeek]).toEqual([plan.startWeek + 1, plan.startWeek + 1])
  })

  it.each([
    ['a council is open', () => { store.game.activeCouncilId = 'council-1' }],
    ['the week is not scored', () => { store.game.weekScoringFinalAt = null }],
  ])('holds both weeks while %s', async (_label, arrange) => {
    vi.setSystemTime(afterWeek(plan.startWeek))
    arrange()
    await advanceWeek('L')
    expect([store.game.currentWeek, season().currentWeek]).toEqual([plan.startWeek, plan.startWeek])
    expect(db.redraftSeason.updateMany).not.toHaveBeenCalled()
  })

  it('holds both weeks while a planned elimination is still owed', async () => {
    const week = plan.eliminationWeeks[0]!
    store.game.currentWeek = week
    season().currentWeek = week
    council.done = false
    vi.setSystemTime(afterWeek(week))
    await advanceWeek('L')
    expect([store.game.currentWeek, season().currentWeek]).toEqual([week, week])
  })

  it('leaves last season, a finished season and a season already further on alone', async () => {
    const week = plan.startWeek
    store.seasons.push(
      { id: 'old', leagueId: 'L', sport: 'NBA', season: 2025, status: 'active', currentWeek: 1 },
      { id: 'other', leagueId: 'M', sport: 'NBA', season: 2026, status: 'active', currentWeek: 1 },
    )
    vi.setSystemTime(afterWeek(week))
    await advanceWeek('L')
    expect(store.seasons.map((s) => s.currentWeek)).toEqual([week + 1, 1, 1])

    store.game.weekScoringFinalAt = new Date()
    season().status = 'complete'
    vi.setSystemTime(afterWeek(week + 1))
    await advanceWeek('L')
    expect(season().currentWeek).toBe(week + 1)

    store.game.weekScoringFinalAt = new Date()
    Object.assign(season(), { status: 'active', currentWeek: week + 5 })
    vi.setSystemTime(afterWeek(week + 2))
    await advanceWeek('L')
    expect(season().currentWeek).toBe(week + 5)
  })

  it('leaves the season to the standard roller when the league has no season plan', async () => {
    // Without a plan nothing ties the game's week to the calendar, so it may run ahead of it.
    store.league.settings = {}
    vi.setSystemTime(afterWeek(plan.startWeek))
    await advanceWeek('L')
    expect(store.game.currentWeek).toBe(plan.startWeek + 1)
    expect(season().currentWeek).toBe(plan.startWeek)
  })
})
