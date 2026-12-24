/**
 * `GET /api/redraft/schedule` for a league whose format sets its own weeks (2026-12-24).
 *
 * Two callers with different needs share this route. The Schedule tab only reads, so it asks with
 * `readOnly=1` and gets the stored weeks. The commissioner's cards (swap two teams, custom week,
 * rivalry week) treat an answer as "this schedule can be edited", and their saves check nothing about
 * the format — so an un-flagged read must keep refusing, or those cards would appear on a Zombie league.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockNextRequest } from '../helpers/createMockNextRequest'

const h = vi.hoisted(() => ({ resolve: vi.fn(), member: vi.fn() }))

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u1' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    redraftSeason: { findFirst: vi.fn(async () => ({ id: 'season-1', leagueId: 'league-1', currentWeek: 16, season: 2026 })) },
    league: { findUnique: vi.fn(async () => ({ settings: null, sport: 'NFL' })) },
  },
}))
vi.mock('@/lib/league/league-access', () => ({ assertLeagueMember: h.member, assertLeagueCommissioner: vi.fn() }))
vi.mock('@/lib/schedule-runtime', () => ({
  resolveNflRedraftScheduleRuntime: h.resolve,
  advanceNflRedraftScheduleWeek: vi.fn(),
  generateNflRedraftScheduleForSeason: vi.fn(),
  buildScheduleRuntimeEvent: vi.fn(),
}))
vi.mock('@/lib/schedule-runtime/matchupSwapService', () => ({ swapTeamsInWeek: vi.fn() }))
vi.mock('@/lib/schedule-runtime/rivalryWeekService', () => ({ applyRivalryWeek: vi.fn(), previewRivalryWeek: vi.fn() }))
vi.mock('@/lib/schedule-runtime/scheduleToolsService', () => ({ keepWeekAsCustom: vi.fn(), randomizeSchedule: vi.fn(), setCustomWeek: vi.fn() }))
vi.mock('@/lib/league/copyLeagueScheduleService', () => ({ applyRealSchedule: vi.fn(), previewRealSchedule: vi.fn() }))
vi.mock('@/lib/redraft/standingsEngine', () => ({ updateStandings: vi.fn() }))
vi.mock('@/lib/decision-os/league-os', () => ({ createLeagueOsLoaders: () => ({ loadRules: vi.fn(), drainOutcomes: () => [] }) }))
vi.mock('@/lib/decision-os/core/parity', () => ({ emitFeedOutcomes: vi.fn() }))

const get = async (query: string) => {
  const { GET } = await import('../../app/api/redraft/schedule/route')
  const res = await GET(createMockNextRequest(`http://localhost/api/redraft/schedule?${query}`) as never)
  return { status: res.status, body: (await res.json()) as Record<string, any> }
}

beforeEach(() => {
  h.resolve.mockReset()
  h.member.mockResolvedValue({ ok: true })
})

describe('GET /api/redraft/schedule', () => {
  it('asks for own-week formats only when the caller says it is only reading', async () => {
    h.resolve.mockResolvedValue({ ok: true, state: { readOnly: true, weeks: [] }, coverage: {} })
    const out = await get('seasonId=season-1&readOnly=1')
    expect(out.status).toBe(200)
    expect(out.body.schedule).toMatchObject({ readOnly: true })
    expect(h.resolve.mock.calls[0]![0]).toMatchObject({ seasonId: 'season-1', includeOwnWeekFormats: true })

    await get('seasonId=season-1')
    expect(h.resolve.mock.calls[1]![0].includeOwnWeekFormats ?? false).toBe(false)
  })

  it.each([
    ['guillotine', 'NFL', /Guillotine.*no weekly opponents.*Chop/s],
    ['survivor', 'NFL', /Survivor.*no weekly opponents.*Island/s],
    ['zombie', 'NFL', /no matchups/i],
    ['redraft', 'PGA', /golf/i],
  ])('a refused %s (%s) league is told why, in words a manager can use', async (format, sport, expected) => {
    h.resolve.mockResolvedValue({ ok: false, reason: 'not_nfl_redraft', format, sport })
    const { status, body } = await get('seasonId=season-1&readOnly=1')
    expect(status).toBe(409)
    expect(body.code).toBe('not_nfl_redraft')
    expect(body.error).toMatch(expected)
    expect(body.error).not.toMatch(/refresh|try again|nfl_redraft/i)
  })

  it.each(['rosters_unavailable', 'season_not_found', 'league_not_found', 'not_nfl_redraft'])(
    '%s never reaches a manager as a code',
    async (reason) => {
      h.resolve.mockResolvedValue({ ok: false, reason })
      const { status, body } = await get('seasonId=season-1')
      expect(status).toBe(409)
      expect(body.code).toBe(reason)
      expect(body.error).not.toContain('_')
      expect(body.error).toMatch(/\.$/)
    },
  )

  it('a caller that did not ask for the stored weeks is not told there are none', async () => {
    h.resolve.mockResolvedValue({ ok: false, reason: 'not_nfl_redraft' })
    const { body } = await get('seasonId=season-1')
    expect(body.error).toMatch(/Schedule tab/)
    expect(body.error).not.toMatch(/no matchups/i)
  })
})
