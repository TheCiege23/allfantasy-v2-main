// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * A Survivor Guilly season AllFantasy runs by itself, past the draft: a week still opens after a whole tribe has been
 * chopped, and a draft that finishes late does not start the season on games already played.
 */
const db = vi.hoisted(() => ({
  row: {} as Record<string, unknown>,
  rosterCount: 0,
  chopped: [] as string[],
  saves: [] as Array<{ where: Record<string, unknown>; data: Record<string, unknown> }>,
}))

vi.mock('@/lib/prisma', () => {
  const models = {
    survivorGuillotineLeague: {
      findUnique: async () => ({ ...db.row }),
      findUniqueOrThrow: async () => ({ ...db.row }),
      updateMany: async (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        if (args.where.revision !== undefined && args.where.revision !== db.row.revision) return { count: 0 }
        db.saves.push(args)
        Object.assign(db.row, args.data, { revision: Number(db.row.revision) + 1 })
        return { count: 1 }
      },
    },
    league: {
      findUnique: async () => ({ leagueVariant: 'survivor_guillotine', season: 2026, settings: {} }),
      findUniqueOrThrow: async () => ({ settings: {} }),
      update: async () => ({}),
    },
    draftSession: { findFirst: async () => ({ id: 'd', status: 'completed', sessionKind: 'real' }) },
    roster: { findMany: async () => Array.from({ length: db.rosterCount }, (_, i) => ({ id: `r${i}`, playerData: { players: [] } })) },
    survivorGuillotineChop: { findMany: async () => db.chopped.map((rosterId) => ({ rosterId })) },
    survivorGuillotinePower: { count: async () => 0, findFirst: async () => ({ id: 'p', playerId: 'x' }), updateMany: async () => ({ count: 0 }) },
    redraftSeason: { updateMany: async () => ({ count: 1 }) },
  }
  return { prisma: { ...models, $transaction: async (fn: (tx: unknown) => unknown) => fn(models) } }
})
vi.mock('@/lib/survivor/survivorRenewalCalendar', () => ({ prepareRenewedSurvivorCalendar: vi.fn(async () => false) }))
vi.mock('@/lib/platform/notification-service', () => ({ createPlatformNotification: vi.fn() }))
vi.mock('@/lib/survivor-guillotine/rosterExpansionService', () => ({ applySGRosterExpansion: vi.fn() }))
vi.mock('@/lib/survivor-guillotine/gauntletIdolService', () => ({ activateSGRetiredIdol: vi.fn(), prepareSGRetiredIdol: vi.fn() }))

import { buildSGSchedule } from '@/lib/survivor-guillotine/config'
import { fitSGConfigForCreate, planSGSeason } from '@/lib/survivor-guillotine/createFit'
import { configureSGLivePeriod, type SGLivePeriod } from '@/lib/survivor-guillotine/live'
import { bootstrapSGAfterDraft } from '@/lib/survivor-guillotine/operations'
import type { SGConfig } from '@/lib/survivor-guillotine/types'

const CREATED = new Date('2026-12-30T15:00:00Z')
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(CREATED)
  db.saves = []
  db.chopped = []
})
afterEach(() => { vi.useRealTimers() })

/** The league as the week before `period` left it: `period`'s survivors, all of them in `tribeCount` tribes. */
function openWeek(config: SGConfig, period: number, tribeCount: number) {
  const entering = buildSGSchedule(config).periods.find((row) => row.period === period)!.teamsEntering
  db.rosterCount = config.teamCount
  db.chopped = Array.from({ length: config.teamCount - entering }, (_, i) => `r${entering + i}`)
  db.row = { leagueId: 'L', revision: 4, status: 'active', currentPeriod: period - 1, config, periodState: { period: period - 1, ceremonyStarted: true, matchups: [], champions: [], sitOuts: [], priorSitOuts: [] }, tribes: [] }
  const tribes = Array.from({ length: entering }, (_, i) => ({ rosterId: `r${i}`, tribeId: `tribe-${i % tribeCount}` }))
  const state = { period, matchups: [], champions: [], sitOuts: [], priorSitOuts: [], ceremonyStarted: false,
    scoringStartsAt: '2027-01-11T05:00:00.000Z', scoringEndsAt: '2027-01-18T05:00:00.000Z', ceremonyAt: '2027-01-18T07:00:00.000Z' } as unknown as SGLivePeriod
  return configureSGLivePeriod('L', tribes, state, 4)
}

describe('a week opens after a whole tribe is gone', () => {
  const planned = () => planSGSeason({ sport: 'NBA', teamCount: 22, tribeCount: 2, now: CREATED }).config
  const week = (config: SGConfig) => buildSGSchedule(config).periods.filter((row) => row.mode === 'tribe_score')[1]!.period

  it('opens with both tribes, as before (control)', async () => {
    const config = planned()
    await expect(openWeek(config, week(config), 2)).resolves.toBeTruthy()
  })

  it('🛑 opens with one tribe left in a season AllFantasy runs', async () => {
    const config = planned()
    await expect(openWeek(config, week(config), 1)).resolves.toBeTruthy()
    expect(db.saves).toHaveLength(1)
  })

  it('never opens with more tribes than the season started with', async () => {
    const config = planned()
    await expect(openWeek(config, week(config), 3)).rejects.toThrow('This phase requires 2 tribes.')
  })

  it('keeps the exact check in a season the commissioner runs', async () => {
    const config = fitSGConfigForCreate('NBA', 22)!
    const second = buildSGSchedule(config).periods.filter((row) => ['match_play', 'tribe_champion', 'tribe_score'].includes(row.mode))[1]!
    await expect(openWeek(config, second.period, 1)).rejects.toThrow('This phase requires 2 tribes.')
  })
})

describe('a draft that finishes after the planned first week began', () => {
  function drafted(overrides: Record<number, number> = {}) {
    const plan = planSGSeason({ sport: 'NBA', teamCount: 12, tribeCount: 2, now: CREATED })
    const config = { ...plan.config, eliminationPlan: { ...plan.config.eliminationPlan!, overrides } }
    db.rosterCount = 12
    db.row = { leagueId: 'L', status: 'setup', currentPeriod: 0, revision: 1, tribes: [], config, periodCalendar: plan.calendar }
    return plan
  }
  const firstPeriod = () => (db.row.config as SGConfig).eliminationPlan!.firstPeriod
  const startOf = (period: number) => Date.parse((db.row.periodCalendar as Record<string, { scoringStartsAt: string }>)[String(period)]!.scoringStartsAt)

  it('🛑 starts the season in the next full week, and still ends with one winner', async () => {
    const before = drafted().config.eliminationPlan!.firstPeriod
    const late = new Date(startOf(before) + 3 * 86_400_000)
    vi.setSystemTime(late)
    await expect(bootstrapSGAfterDraft('L')).resolves.toEqual({ status: 'ready' })
    expect(firstPeriod()).toBeGreaterThan(before)
    expect(startOf(firstPeriod())).toBeGreaterThan(late.getTime())
    const schedule = buildSGSchedule(db.row.config as SGConfig)
    expect(schedule.errors).toEqual([])
    const last = schedule.periods[schedule.periods.length - 1]!
    expect(last.teamsLeaving).toBe(1)
    // Every week the new plan plays has its dates.
    for (const row of schedule.periods.filter((p) => p.period >= firstPeriod())) expect(startOf(row.period)).toBeGreaterThan(0)
  })

  it('leaves a draft that finished in time alone (control)', async () => {
    const plan = drafted()
    await expect(bootstrapSGAfterDraft('L')).resolves.toEqual({ status: 'ready' })
    expect(firstPeriod()).toBe(plan.config.eliminationPlan!.firstPeriod)
    expect(db.saves.filter((save) => 'periodCalendar' in save.data)).toEqual([])
  })

  it('keeps the plan it has when the weeks left are too few', async () => {
    const plan = drafted()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.setSystemTime(new Date('2027-04-10T12:00:00Z'))
    await expect(bootstrapSGAfterDraft('L')).resolves.toEqual({ status: 'ready' })
    expect(firstPeriod()).toBe(plan.config.eliminationPlan!.firstPeriod)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
