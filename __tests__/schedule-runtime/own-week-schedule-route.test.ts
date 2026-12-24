/**
 * `GET /api/redraft/schedule` for a league whose format sets its own weeks (2026-12-24).
 *
 * Two callers with different needs share this route. The Schedule tab only reads, so it asks with
 * `readOnly=1` and gets the stored weeks. The commissioner's cards (swap two teams, custom week,
 * rivalry week) treat an answer as "this schedule can be edited" — so an un-flagged read must keep
 * refusing, or those cards would appear on a Zombie league.
 *
 * Hiding the cards was the only thing that stopped those saves: the POST never looked at the format, so any
 * request from the commissioner could rewrite matchups a Zombie league's own engine had made.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockNextRequest } from '../helpers/createMockNextRequest'

const h = vi.hoisted(() => ({
  resolve: vi.fn(), member: vi.fn(), commissioner: vi.fn(), league: vi.fn(), standings: vi.fn(), advance: vi.fn(), generate: vi.fn(),
  swap: vi.fn(), rivalry: vi.fn(), rivalryPreview: vi.fn(), keepCustom: vi.fn(), randomize: vi.fn(), custom: vi.fn(), real: vi.fn(), realPreview: vi.fn(),
  seasonStart: vi.fn(async () => null),
}))

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u1' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    redraftSeason: { findFirst: vi.fn(async () => ({ id: 'season-1', leagueId: 'league-1', currentWeek: 16, season: 2026 })) },
    league: { findUnique: h.league },
  },
}))
vi.mock('@/lib/league/league-access', () => ({ assertLeagueMember: h.member, assertLeagueCommissioner: h.commissioner }))
vi.mock('@/lib/schedule-runtime', () => ({
  resolveNflRedraftScheduleRuntime: h.resolve,
  advanceNflRedraftScheduleWeek: h.advance,
  generateNflRedraftScheduleForSeason: h.generate,
  buildScheduleRuntimeEvent: vi.fn(),
}))
vi.mock('@/lib/schedule-runtime/matchupSwapService', () => ({ swapTeamsInWeek: h.swap }))
vi.mock('@/lib/schedule-runtime/rivalryWeekService', () => ({ applyRivalryWeek: h.rivalry, previewRivalryWeek: h.rivalryPreview }))
vi.mock('@/lib/schedule-runtime/scheduleToolsService', () => ({ keepWeekAsCustom: h.keepCustom, randomizeSchedule: h.randomize, setCustomWeek: h.custom }))
vi.mock('@/lib/league/copyLeagueScheduleService', () => ({ applyRealSchedule: h.real, previewRealSchedule: h.realPreview }))
vi.mock('@/lib/redraft/standingsEngine', () => ({ updateStandings: h.standings }))
vi.mock('@/lib/decision-os/league-os', () => ({ createLeagueOsLoaders: () => ({ loadRules: vi.fn(), drainOutcomes: () => [] }) }))
vi.mock('@/lib/season-week/deriveDailySportSeasonStart', () => ({ ensureDailySportSeasonStart: h.seasonStart }))
vi.mock('@/lib/decision-os/core/parity', () => ({ emitFeedOutcomes: vi.fn() }))

const get = async (query: string) => {
  const { GET } = await import('../../app/api/redraft/schedule/route')
  const res = await GET(createMockNextRequest(`http://localhost/api/redraft/schedule?${query}`) as never)
  return { status: res.status, body: (await res.json()) as Record<string, any> }
}

const post = async (body: Record<string, unknown>) => {
  const { POST } = await import('../../app/api/redraft/schedule/route')
  const res = await POST(createMockNextRequest('http://localhost/api/redraft/schedule', { method: 'POST', body: { seasonId: 'season-1', ...body } }) as never)
  return { status: res.status, body: (await res.json()) as Record<string, any> }
}

const league = (over: Record<string, unknown> = {}) =>
  ({ settings: null, sport: 'NFL', leagueType: 'redraft', leagueVariant: null, isDynasty: false, ...over })

beforeEach(() => {
  vi.clearAllMocks()
  h.resolve.mockReset()
  h.member.mockResolvedValue({ ok: true })
  h.commissioner.mockResolvedValue({ ok: true })
  h.league.mockResolvedValue(league())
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
    ['survivor_guillotine', 'NFL', /no weekly opponents.*league island/s],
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

describe('POST /api/redraft/schedule on a league whose format sets its own weeks', () => {
  const writers = () => [h.advance, h.generate, h.swap, h.rivalry, h.rivalryPreview, h.keepCustom, h.randomize, h.custom, h.real, h.realPreview]
  const edits: Array<[string, Record<string, unknown>]> = [
    ['swap_teams', { week: 17, rosterA: 'r1', rosterB: 'r2' }],
    ['set_custom_week', { week: 17, pairs: [{ home: 'r1', away: 'r2' }] }],
    ['clear_custom_week', { week: 17 }],
    ['rivalry_week_preview', { week: 17 }],
    ['rivalry_week_apply', { week: 17 }],
    ['real_schedule_preview', {}],
    ['real_schedule_apply', {}],
    ['randomize', { times: 3 }],
    ['generate', {}],
    ['regenerate', { confirmMidSeasonChange: true }],
    ['open_week', { week: 17 }],
    ['complete_week', { week: 16 }],
    ['advance_week', { week: 16, commissionerOverride: true }],
    ['lock_schedule', {}],
  ]

  // What each service answers when it saves, so a red run shows the save going through rather than a crash.
  beforeEach(() => {
    for (const save of [h.swap, h.rivalry, h.rivalryPreview, h.custom, h.real, h.realPreview, h.randomize, h.generate, h.advance]) {
      save.mockResolvedValue({ ok: true, week: 17, weeks: [], pairs: [] })
    }
    h.resolve.mockResolvedValue({ ok: true, state: { weeks: [] } })
  })

  it.each(edits)('%s is refused in a plain sentence and writes nothing', async (action, body) => {
    h.league.mockResolvedValue(league({ leagueType: 'zombie', leagueVariant: 'zombie' }))
    const out = await post({ action, ...body })
    expect(out.status).toBe(409)
    expect(out.body.code).toBe('not_nfl_redraft')
    expect(out.body.error).toMatch(/sets its own weeks/)
    expect(out.body.error).toMatch(/\.$/)
    expect(out.body.error).not.toMatch(/_|refresh|try again/i)
    for (const writer of writers()) expect(writer).not.toHaveBeenCalled()
  })

  it.each([
    ['zombie', null], ['redraft', 'zombie'], ['redraft', 'survivor_guillotine'], ['redraft', 'season_tournament'], ['guillotine', null],
    ['survivor', 'survivor'], ['redraft', 'survivor'], ['tournament', null], ['big_brother', null],
  ])('a swap is refused on %s + %s', async (leagueType, leagueVariant) => {
    h.league.mockResolvedValue(league({ leagueType, leagueVariant }))
    expect((await post({ action: 'swap_teams', week: 17, rosterA: 'r1', rosterB: 'r2' })).status).toBe(409)
    expect(h.swap).not.toHaveBeenCalled()
  })

  it.each([
    ['redraft', null], ['keeper', null], ['dynasty', null], ['best_ball', null], ['redraft', 'king_of_the_hill'], ['pirate', 'pirate'],
    ['redraft', 'pirate'], [null, null],
  ])('[control] a swap still saves on %s + %s', async (leagueType, leagueVariant) => {
    h.league.mockResolvedValue(league({ leagueType, leagueVariant }))
    expect((await post({ action: 'swap_teams', week: 17, rosterA: 'r1', rosterB: 'r2' })).status).toBe(200)
    expect(h.swap).toHaveBeenCalledTimes(1)
  })

  it('[control] soccer: its season dates are loaded before the format is judged', async () => {
    h.league.mockResolvedValue(league({ sport: 'SOCCER' }))
    expect((await post({ action: 'swap_teams', week: 17, rosterA: 'r1', rosterB: 'r2' })).status).toBe(200)
    expect(h.seasonStart).toHaveBeenCalledWith('SOCCER', 2026, expect.anything())
  })

  it('recounting the standings changes no matchup, so it is still allowed', async () => {
    h.league.mockResolvedValue(league({ leagueType: 'zombie', leagueVariant: 'zombie' }))
    h.resolve.mockResolvedValue({ ok: false, reason: 'not_nfl_redraft' })
    expect((await post({ action: 'recalculate_standings', week: 16 })).status).toBe(200)
    expect(h.standings).toHaveBeenCalledWith('season-1', 16)
  })

  it('a member who is not the commissioner is still told Forbidden first', async () => {
    h.commissioner.mockResolvedValue({ ok: false, status: 403 })
    h.league.mockResolvedValue(league({ leagueType: 'zombie' }))
    expect((await post({ action: 'swap_teams', week: 17 })).status).toBe(403)
  })
})
