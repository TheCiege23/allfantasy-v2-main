/**
 * A large league can always go back to its standard schedule (2026-12-16, audit finding 5.5).
 *
 * "Back to the standard schedule" sent one chop a week. A 22-team NFL league cannot finish that way, so the save
 * refused it, and the plan creation had made for that league counted as a paid schedule: a league whose AF
 * Commissioner plan had lapsed could not get back to the rules it was created with.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { state, paid, scope } = vi.hoisted(() => ({
  state: { settings: {} as Record<string, unknown>, calendar: null as unknown },
  paid: vi.fn(async () => false),
  scope: vi.fn(async (): Promise<unknown> => null),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => {
  const league = { findUnique: async () => ({ settings: state.settings }), update: async ({ data }: { data: { settings: Record<string, unknown> } }) => { state.settings = data.settings } }
  const tx = { league, $queryRaw: async () => [] }
  return { prisma: { ...tx, $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } }
})
vi.mock('@/lib/guillotine/leagueCalendar', () => ({ loadLeagueCalendar: async () => state.calendar }))
vi.mock('@/lib/guillotine/guillotinePaidAccess', () => ({ leagueHasPaidGuillotineRules: paid }))
vi.mock('@/lib/guillotine/guillySeasonScope', () => ({ resolveGuillySeasonScope: scope }))

import { standardChopSchedule } from '@/lib/guillotine/calendarFit'
import { DEFAULT_ADVANCED } from '@/lib/guillotine/chopSchedule'
import { saveGuillotineAdvanced } from '@/lib/guillotine/guillotineAdvancedSettings'
import { DEFAULT_REDEMPTION } from '@/lib/guillotine/redemption'

const calendar = (teamCount: number) => ({ teamCount, startWeek: 1, endWeek: 18, baseChops: 1, advanced: DEFAULT_ADVANCED, threshold: 1, finalPeriods: 0, periodWeeks: 1, returning: null })
const PLAN_22 = standardChopSchedule(calendar(22))!
const CUSTOM = { ...DEFAULT_ADVANCED, steps: [{ fromWeek: 1, chops: 3 }, { fromWeek: 8, chops: 1 }] }

beforeEach(() => {
  vi.clearAllMocks()
  paid.mockResolvedValue(false)
  scope.mockResolvedValue(null)
  state.settings = { keep: 'me', guillotine_advanced: CUSTOM }
  state.calendar = { calendar: calendar(22), redemption: DEFAULT_REDEMPTION, wipeout: false }
})

describe('without AF Commissioner', () => {
  it('🛑 a 22-team league that asks for the plain schedule gets the plan it was created with', async () => {
    expect(await saveGuillotineAdvanced('L1', 'u1', DEFAULT_ADVANCED)).toEqual({ ok: true, value: PLAN_22 })
    expect(state.settings).toEqual({ keep: 'me', guillotine_advanced: PLAN_22 })
  })

  it('🛑 and can send that plan itself', async () => {
    expect(await saveGuillotineAdvanced('L1', 'u1', PLAN_22)).toMatchObject({ ok: true })
  })

  it('[control] any other schedule is still AF Commissioner, and nothing is written', async () => {
    expect(await saveGuillotineAdvanced('L1', 'u1', CUSTOM)).toEqual({ ok: false, error: 'not_entitled' })
    expect(state.settings).toEqual({ keep: 'me', guillotine_advanced: CUSTOM })
  })

  it('a small league goes back to one a week, and the saved key is removed', async () => {
    state.calendar = { calendar: calendar(12), redemption: DEFAULT_REDEMPTION, wipeout: false }
    expect(await saveGuillotineAdvanced('L1', 'u1', DEFAULT_ADVANCED)).toMatchObject({ ok: true })
    expect(state.settings).toEqual({ keep: 'me' })
  })
})

it('a Wipeout league is never told its schedule is too short: nobody is eliminated', async () => {
  paid.mockResolvedValue(true)
  const late = { ...DEFAULT_ADVANCED, overrides: { 5: 0, 6: 0 } }
  expect(await saveGuillotineAdvanced('L1', 'u1', late)).toMatchObject({ ok: false, error: 'calendar_too_short' })
  state.calendar = { calendar: calendar(22), redemption: DEFAULT_REDEMPTION, wipeout: true }
  expect(await saveGuillotineAdvanced('L1', 'u1', late)).toMatchObject({ ok: true })
})

it('a week already decided keeps its saved count, whatever the request says', async () => {
  paid.mockResolvedValue(true)
  scope.mockResolvedValue({ currentScoringPeriod: 4 })
  state.calendar = { calendar: calendar(12), redemption: DEFAULT_REDEMPTION, wipeout: false }
  state.settings = { guillotine_advanced: { ...DEFAULT_ADVANCED, overrides: { 4: 0 } } }
  const r = await saveGuillotineAdvanced('L1', 'u1', { ...DEFAULT_ADVANCED, overrides: { 3: 0, 9: 2 } })
  expect(r.ok && r.value.overrides).toEqual({ 4: 0, 9: 2 })
})
