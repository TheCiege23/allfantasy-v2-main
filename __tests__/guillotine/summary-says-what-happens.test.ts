// @vitest-environment node
/**
 * The Chop page's data request says what the engine will do, not what was saved (2026-12-16, audit findings 2.8 and
 * 4.5, and the no-wipe week): the league's own correction wait, capped before a bye day; "free agents at once" in a
 * first-come league; nobody in danger in a Wipeout week that wipes nobody.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ config: vi.fn(), advanced: vi.fn(), watch: vi.fn(), waivers: vi.fn(), league: vi.fn() }))

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u1' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: vi.fn(async () => true) }))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ isGuillotineLeague: vi.fn(async () => true), getGuillotineConfig: h.config }))
vi.mock('@/lib/guillotine/GuillotineWeeklySummaryService', () => ({ buildWeeklySummary: vi.fn(async () => ({ leagueId: 'lg1', weekOrPeriod: 5, recentChopEvents: [] })) }))
vi.mock('@/lib/share/guillotineEscape', () => ({ getGuillotineEscapesForUser: vi.fn(async () => []) }))
vi.mock('@/lib/league-specialty/guillotineHome', () => ({ buildGuillotineHomeExtras: vi.fn(async () => null) }))
vi.mock('@/lib/guillotine/guillotineCurrentWeek', () => ({ resolveGuillotineCurrentWeek: vi.fn(async () => 5), resolveGuillotineLiveWeek: vi.fn(async () => 5), resolveGuillotineCalendarWeek: vi.fn(async () => null), findViewerRosterId: vi.fn(async () => null) }))
vi.mock('@/lib/guillotine/chopWatchLoad', () => ({ loadChopWatch: h.watch, loadChopPlan: vi.fn(async () => null) }))
vi.mock('@/lib/commissioner/permissions', () => ({ isCommissioner: vi.fn(async () => false), assertCommissioner: vi.fn() }))
vi.mock('@/lib/guillotine/guillotineAdvancedSettings', () => ({ readGuillotineAdvanced: h.advanced, saveGuillotineAdvanced: vi.fn() }))
vi.mock('@/lib/guillotine/nextChopPickStore', () => ({ loadNextChopPickState: vi.fn(async () => null), saveNextChopPick: vi.fn(), saveTopScorerPick: vi.fn() }))
vi.mock('@/lib/guillotine/lastWordsStore', () => ({ loadLastWordsState: vi.fn(async () => null), saveLastWords: vi.fn(), removeLastWords: vi.fn() }))
vi.mock('@/lib/waiver-wire/settings-service', () => ({ getEffectiveLeagueWaiverSettings: h.waivers }))
vi.mock('@/lib/prisma', () => ({
  prisma: new Proxy({}, {
    get: (_t, model) => {
      if (model === 'league') return { findUnique: h.league }
      throw new Error(`unmocked prisma.${String(model)} in the summary test`)
    },
  }),
}))

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/leagues/[leagueId]/guillotine/summary/route'
import { DEFAULT_ADVANCED } from '@/lib/guillotine/chopSchedule'

const CONFIG = { sport: 'NBA', eliminationStartWeek: 1, eliminationEndWeek: 20, teamsPerChop: 1, tiebreakerOrder: [], dangerMarginPoints: 10, rosterReleaseTiming: 'next_waiver_run', statCorrectionHours: 24 }
const get = async () => (await GET(new NextRequest('https://allfantasy.test/api/leagues/lg1/guillotine/summary'), { params: Promise.resolve({ leagueId: 'lg1' }) })).json()
const league = (settings: Record<string, unknown> = {}) => h.league.mockResolvedValue({ settings, sport: 'NBA', season: 2026, guillotineEndgame: null })

beforeEach(() => {
  h.config.mockResolvedValue(CONFIG)
  h.advanced.mockResolvedValue(DEFAULT_ADVANCED)
  h.watch.mockResolvedValue(null)
  h.waivers.mockResolvedValue({ normalizedWaiverType: 'faab' })
  league()
})

describe('the wait for stat corrections', () => {
  it('is the league’s own number', async () => {
    expect((await get()).config.statCorrectionHours).toBe(24)
  })

  it('🛑 is at most 12 hours in a league with a bye day, as the chop runs it', async () => {
    league({ guillotine_bye_day: { enabled: true } })
    const { config } = await get()
    expect(config.byeDay).toBe(true)
    expect(config.statCorrectionHours).toBe(12)
    h.config.mockResolvedValue({ ...CONFIG, statCorrectionHours: 6 })
    expect((await get()).config.statCorrectionHours).toBe(6)
  })
})

describe('when chopped players can be picked up', () => {
  it('🛑 a first-come league: at once, whatever is saved', async () => {
    expect((await get()).config.rosterReleaseTiming).toBe('next_waiver_run')
    h.waivers.mockResolvedValue({ normalizedWaiverType: 'fcfs' })
    expect((await get()).config.rosterReleaseTiming).toBe('immediate')
  })

  it('an unreadable waiver setting keeps the saved rule and never fails the page', async () => {
    h.waivers.mockRejectedValue(new Error('db'))
    expect((await get()).config.rosterReleaseTiming).toBe('next_waiver_run')
  })
})

describe('Wipeout: how many are wiped this week', () => {
  beforeEach(() => {
    league({ guillotine_mode: 'wipeout' })
    h.watch.mockResolvedValue({ week: 3, dangerTiers: Array.from({ length: 10 }, (_, i) => ({ rosterId: `r${i}` })), scores: [] })
  })

  it('one more each period', async () => {
    expect((await get()).chopWatch.chopCount).toBe(3)
  })

  it('🛑 nobody in a week the commissioner set to no wipe', async () => {
    h.advanced.mockResolvedValue({ ...DEFAULT_ADVANCED, overrides: { 3: 0 } })
    expect((await get()).chopWatch.chopCount).toBe(0)
  })
})
