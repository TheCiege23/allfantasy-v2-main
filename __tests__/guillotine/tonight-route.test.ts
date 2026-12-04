// @vitest-environment node
/**
 * The summary route's two doors to "What you need tonight" (lib/guillotine/tonightNeed.ts):
 *   - `?view=tonight` (the lineup screen) answers `{ tonight }` from `loadTonightNeed`, members only;
 *   - `?outlook=1` (the Chop page) asks the outlook for tonight's games and says whether the league scores daily
 *     lineups, so the page builds the same card from the summary it already polls.
 * And the walkthrough's rules ride along in `config`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  session: vi.fn(), access: vi.fn(), isG: vi.fn(), config: vi.fn(), summary: vi.fn(), tonight: vi.fn(), outlook: vi.fn(), daily: vi.fn(),
}))

vi.mock('next-auth', () => ({ getServerSession: h.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: h.access }))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ isGuillotineLeague: h.isG, getGuillotineConfig: h.config }))
vi.mock('@/lib/guillotine/GuillotineWeeklySummaryService', () => ({ buildWeeklySummary: h.summary }))
vi.mock('@/lib/share/guillotineEscape', () => ({ getGuillotineEscapesForUser: vi.fn(async () => []) }))
vi.mock('@/lib/league-specialty/guillotineHome', () => ({ buildGuillotineHomeExtras: vi.fn(async () => ({ scores: {}, chopped: [] })) }))
vi.mock('@/lib/guillotine/guillotineCurrentWeek', () => ({
  resolveGuillotineCurrentWeek: vi.fn(async () => 7),
  resolveGuillotineLiveWeek: vi.fn(async () => 7),
  resolveGuillotineCalendarWeek: vi.fn(async () => 7),
  findViewerRosterId: vi.fn(async () => 'a'),
}))
vi.mock('@/lib/guillotine/chopWatchLoad', () => ({ loadChopWatch: vi.fn(async () => null), loadChopPlan: vi.fn(async () => null) }))
vi.mock('@/lib/guillotine/guillotineField', () => ({ loadGuillotineField: vi.fn(async () => []) }))
vi.mock('@/lib/commissioner/permissions', () => ({ isCommissioner: vi.fn(async () => false), assertCommissioner: vi.fn() }))
vi.mock('@/lib/guillotine/guillotineAdvancedSettings', () => ({ readGuillotineAdvanced: vi.fn(async () => null), saveGuillotineAdvanced: vi.fn() }))
vi.mock('@/lib/guillotine/lastWordsStore', () => ({ loadLastWordsState: vi.fn(async () => null), saveLastWords: vi.fn(), removeLastWords: vi.fn() }))
vi.mock('@/lib/guillotine/nextChopPickStore', () => ({ loadNextChopPickState: vi.fn(async () => null), saveNextChopPick: vi.fn() }))
vi.mock('@/lib/guillotine/redemptionLoad', () => ({ loadRedemptionView: vi.fn(async () => null) }))
vi.mock('@/lib/guillotine/survivalOutlookLoad', () => ({ loadSurvivalOutlook: h.outlook }))
vi.mock('@/lib/guillotine/tonightNeedLoad', () => ({ loadTonightNeed: h.tonight }))
vi.mock('@/lib/redraft/dailyLineups', () => ({ isDailyLineupScoringEnabled: h.daily }))
vi.mock('@/lib/guillotine/byeDayLoad', () => ({ guillotineByeDayKey: vi.fn(async () => null) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: {
      findUnique: vi.fn(async () => ({
        sport: 'NBA',
        season: 2026,
        guillotineEndgame: 'final_four',
        settings: { guillotineFaabOnChop: 'split', guillotine_bye_day: { enabled: true, fromWeek: 1 } },
      })),
    },
  },
}))

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/leagues/[leagueId]/guillotine/summary/route'

const call = (query = '') =>
  GET(new NextRequest(`https://allfantasy.test/api/leagues/lg1/guillotine/summary${query}`), { params: Promise.resolve({ leagueId: 'lg1' }) })

beforeEach(() => {
  for (const f of Object.values(h)) f.mockReset()
  h.session.mockResolvedValue({ user: { id: 'u1' } })
  h.access.mockResolvedValue(true)
  h.isG.mockResolvedValue(true)
  h.config.mockResolvedValue({ sport: 'NBA', eliminationStartWeek: 2, eliminationEndWeek: 20, teamsPerChop: 1, tiebreakerOrder: [], dangerMarginPoints: 10, rosterReleaseTiming: 'next_waiver_run' })
  h.summary.mockResolvedValue({ leagueId: 'lg1', weekOrPeriod: 7, recentChopEvents: [], dangerTiers: [] })
  h.outlook.mockResolvedValue({ a: { playersLeft: 1, starters: 1, gamesLeft: 1, remainingProjection: 10, partial: false } })
  h.daily.mockReturnValue(true)
})

describe('GET summary — tonight', () => {
  it('?view=tonight answers the card for the viewer, and nothing else', async () => {
    const card = { state: 'on_pace', required: 12 }
    h.tonight.mockResolvedValue(card)
    const body = await (await call('?view=tonight')).json()
    expect(h.tonight).toHaveBeenCalledWith('lg1', 'u1')
    expect(body).toEqual({ tonight: card })
    expect(h.summary).not.toHaveBeenCalled()
  })

  it('?view=tonight with nothing to say is { tonight: null }', async () => {
    h.tonight.mockResolvedValue(null)
    expect(await (await call('?view=tonight')).json()).toEqual({ tonight: null })
  })

  it('a non-member never reaches it', async () => {
    h.access.mockResolvedValue(false)
    expect((await call('?view=tonight')).status).toBe(403)
    expect(h.tonight).not.toHaveBeenCalled()
  })

  it('🛑 ?outlook=1 asks for tonight\'s games and flags a daily-lineup league; the walkthrough rules ride along', async () => {
    const body = await (await call('?outlook=1')).json()
    expect(h.outlook).toHaveBeenCalledWith('lg1', 7, expect.any(Date), { tonight: true })
    expect(body.config).toMatchObject({ dailyLineups: true, endgame: 'final_four', faabOnChop: 'split', faabOnChopPercent: 100, byeDay: true, rotoCategories: [] })
    h.daily.mockReturnValue(false)
    expect((await (await call('?outlook=1')).json()).config.dailyLineups).toBe(false)
  })
})
