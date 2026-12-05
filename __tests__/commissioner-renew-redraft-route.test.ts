import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The renew route for a REDRAFT league runs the unified renew (roster reset + next season + next
 * draft) before any of its own writes, and refuses a second renew into the same season.
 */

const m = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  notify: vi.fn(),
  rating: vi.fn(),
  leagueFindUnique: vi.fn(),
  leagueUpdate: vi.fn(),
  leagueSeasonUpsert: vi.fn(),
  leagueTeamUpdateMany: vi.fn(),
  leagueTeamCount: vi.fn(),
  rosterUpdateMany: vi.fn(),
  renew: vi.fn(),
  nativeRenew: vi.fn(),
  waiverSettingsFindUnique: vi.fn(),
  transaction: vi.fn(),
  releaseRemoved: vi.fn(),
  applySwitch: vi.fn(),
}))

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/commissioner/CommissionerChangeNotifier', () => ({ notifyCommissionerChange: m.notify }))
vi.mock('@/lib/commissioner/CommissionerRatingTrigger', () => ({ checkAndTriggerRatingIfOffseason: m.rating }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    zombieLeague: { findUnique: vi.fn().mockResolvedValue(null) },
    league: { findUnique: m.leagueFindUnique, update: m.leagueUpdate },
    leagueSeason: { upsert: m.leagueSeasonUpsert, findUnique: vi.fn().mockResolvedValue(null) },
    redraftSeason: { findFirst: vi.fn().mockResolvedValue(null) },
    leagueTeam: { updateMany: m.leagueTeamUpdateMany, count: m.leagueTeamCount },
    roster: { updateMany: m.rosterUpdateMany },
    leagueWaiverSettings: { findUnique: m.waiverSettingsFindUnique },
    findLeagueListing: { upsert: vi.fn() },
    legacyTournamentLeague: { findFirst: vi.fn().mockResolvedValue(null) },
    $transaction: m.transaction,
  },
}))
vi.mock('@/lib/redraft/offseason/releaseRemovedManagers', () => ({ releaseRemovedManagers: m.releaseRemoved }))
vi.mock('@/lib/bestball/seasonTotalRenewal', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/bestball/seasonTotalRenewal')>()),
  applyNoPlayoffRenewalSwitch: m.applySwitch,
}))
vi.mock('@/lib/redraft/offseason/renewRedraftLeague', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/redraft/offseason/renewRedraftLeague')>()),
  renewRedraftLeague: m.renew,
}))
vi.mock('@/lib/redraft/offseason/renewNativeRedraft', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/redraft/offseason/renewNativeRedraft')>()),
  renewNativeRedraft: m.nativeRenew,
}))
vi.mock('@/lib/league/commissionerAccess', async () => (await import('./helpers/commissionerAccessMock')).accessFromOwner(() => 'commish'))

function redraftLeague(overrides: Record<string, unknown> = {}) {
  return {
    userId: 'commish',
    season: 2026,
    settings: {},
    leagueVariant: 'redraft',
    platform: 'manual',
    isDynasty: false,
    sport: 'NFL',
    name: 'Redraft',
    scoring: 'points',
    waiverBudget: 100,
    status: 'complete',
    lifecycleState: 'offseason',
    teams: [
      { id: 't1', teamName: 'One', ownerName: 'A', isOrphan: false, isCommissioner: true, wins: 10, losses: 4, pointsFor: 1500, platformUserId: 'u1', currentRank: 1 },
    ],
    ...overrides,
  }
}

async function post(body: unknown) {
  const { POST } = await import('@/app/api/commissioner/leagues/[leagueId]/renew/route')
  const req = new Request('http://localhost/api/commissioner/leagues/L1/renew', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return POST(req as never, { params: Promise.resolve({ leagueId: 'L1' }) })
}

beforeEach(() => {
  vi.clearAllMocks()
  m.getServerSession.mockResolvedValue({ user: { id: 'commish' } })
  m.notify.mockResolvedValue(undefined)
  m.rating.mockResolvedValue(undefined)
  m.leagueSeasonUpsert.mockResolvedValue({})
  m.leagueTeamUpdateMany.mockResolvedValue({ count: 0 })
  m.leagueTeamCount.mockResolvedValue(0)
  m.rosterUpdateMany.mockResolvedValue({ count: 0 })
  m.leagueUpdate.mockResolvedValue({})
  m.leagueFindUnique.mockResolvedValue(redraftLeague())
  m.waiverSettingsFindUnique.mockResolvedValue(null)
  m.transaction.mockImplementation(async (cb: (t: unknown) => unknown) => cb('route-tx'))
  m.releaseRemoved.mockResolvedValue({ released: 1 })
  m.nativeRenew.mockResolvedValue({ ok: true, completedSeason: 2026, nextSeason: 2027, seasonId: 'nba-season-2', draftSessionId: 'nba-draft-2',
    draft: { sessionId: 'nba-draft-2', orderMode: 'manual', slotOrder: [{ slot: 1, rosterId: 'R-1', displayName: 'One' }] }, alreadyRenewed: false })
  m.renew.mockResolvedValue({
    ok: true,
    sessionId: 'draft-2',
    seasonId: 'season-2',
    season: 2027,
    orderMode: 'manual',
    slotOrder: [{ slot: 1, rosterId: 'R-1', displayName: 'One' }],
    rostersReset: 1,
    waiverClaimsCancelled: 2,
    tradesCancelled: 1,
  })
})

describe('POST renew — native NBA archive-first renewal', () => {
  beforeEach(() => m.leagueFindUnique.mockResolvedValue(redraftLeague({ sport: 'NBA' })))

  it('passes the completed season and commissioner draft order to the atomic NBA engine', async () => {
    const res = await post({ expectedSeason: 2026, draftOrder: 'manual', manualOrder: ['R-1'] })
    expect(res.status).toBe(200)
    expect(m.nativeRenew).toHaveBeenCalledWith(expect.objectContaining({ leagueId: 'L1', userId: 'commish', expectedSeason: 2026,
      draftOrder: 'manual', manualOrder: ['R-1'] }))
    expect(await res.json()).toMatchObject({ nextSeason: 2027, draft: { sessionId: 'nba-draft-2' } })
    expect(m.renew).not.toHaveBeenCalled()
    expect(m.rosterUpdateMany).not.toHaveBeenCalled()
    expect(m.leagueUpdate).not.toHaveBeenCalled()
  })

  it('surfaces native validation failures without a legacy roster reset', async () => {
    const { RedraftRenewalError } = await import('@/lib/redraft/offseason/renewNativeRedraft')
    m.nativeRenew.mockRejectedValueOnce(new RedraftRenewalError('List each team once.', 400))
    const res = await post({ expectedSeason: 2026, draftOrder: 'manual', manualOrder: [] })
    expect(res.status).toBe(400)
    expect(m.rosterUpdateMany).not.toHaveBeenCalled()
    expect(m.leagueUpdate).not.toHaveBeenCalled()
  })

  it('returns the receipt for a retry that still names the completed season', async () => {
    m.leagueFindUnique.mockResolvedValue(redraftLeague({ sport: 'NBA', season: 2027, status: 'pre_draft', lifecycleState: 'pre_draft' }))
    m.nativeRenew.mockResolvedValueOnce({ ok: true, nextSeason: 2027, seasonId: 'nba-season-2', alreadyRenewed: true })
    const res = await post({ expectedSeason: 2026 })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ nextSeason: 2027, alreadyRenewed: true })
    expect(m.nativeRenew).toHaveBeenCalledWith(expect.objectContaining({ expectedSeason: 2026 }))
    expect(m.rosterUpdateMany).not.toHaveBeenCalled()
  })

  it('does not fall back to a roster-only reset when the native season archive is unavailable', async () => {
    const { RedraftRenewalError } = await import('@/lib/redraft/offseason/renewNativeRedraft')
    m.nativeRenew.mockRejectedValueOnce(new RedraftRenewalError('A completed native season is required before renewal.'))
    expect((await post({ expectedSeason: 2026 })).status).toBe(409)
    expect(m.renew).not.toHaveBeenCalled()
    expect(m.rosterUpdateMany).not.toHaveBeenCalled()
  })
})

describe('POST renew — redraft', () => {
  it('runs the unified renew with the commissioner’s order and returns the new draft', async () => {
    const res = await post({ draftOrder: 'manual', manualOrder: ['R-1'] })
    expect(res.status).toBe(200)
    expect(m.renew).toHaveBeenCalledWith('L1', 'commish', { draftOrder: 'manual', manualOrder: ['R-1'], faabFamily: 'redraft', removeTeamIds: [] })
    const json = await res.json()
    expect(json).toMatchObject({ ok: true, nextSeason: 2027, draft: { sessionId: 'draft-2', orderMode: 'manual' } })
    // The unified renew did the roster reset inside its transaction; the legacy reset does not run again.
    expect(m.rosterUpdateMany).not.toHaveBeenCalled()
    const last = m.leagueUpdate.mock.calls.at(-1)![0]
    expect(last.data).toMatchObject({ season: 2027, status: 'pre_draft' })
    expect(last.data.settings.renewal_completed_for_season).toBe(2027)
  })

  it('a refused renew (bad manual order) writes NOTHING — not even last season’s history', async () => {
    m.renew.mockResolvedValue({ ok: false, code: 'INVALID_MANUAL_ORDER', message: 'list each team once' })
    const res = await post({ draftOrder: 'manual', manualOrder: [] })
    expect(res.status).toBe(400)
    expect(m.leagueSeasonUpsert).not.toHaveBeenCalled()
    expect(m.leagueTeamUpdateMany).not.toHaveBeenCalled()
    expect(m.leagueUpdate).not.toHaveBeenCalled()
  })

  it('🛑 a second renew into the same season is refused before any write', async () => {
    // What the first renew left behind: season advanced, marker + timestamp set, league pre-draft.
    // The unified renew stamps `lastTransitionAt` INSIDE the renew — before the route writes
    // `renewal_completed_at` — so it must not read as "the season has moved on since".
    m.leagueFindUnique.mockResolvedValue(
      redraftLeague({
        season: 2027,
        status: 'pre_draft',
        lifecycleState: 'pre_draft',
        lifecycleMetadata: { lastTransitionAt: '2026-12-01T10:00:00.000Z', renewedIntoSeason: 2027 },
        settings: { renewal_completed_for_season: 2027, renewal_completed_at: '2026-12-01T10:00:00.250Z', season_phase: 'pre_season' },
      }),
    )
    const res = await post({ draftOrder: 'random' })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('already_renewed')
    expect(m.renew).not.toHaveBeenCalled()
    expect(m.leagueSeasonUpsert).not.toHaveBeenCalled()
    expect(m.leagueTeamUpdateMany).not.toHaveBeenCalled()
    expect(m.leagueUpdate).not.toHaveBeenCalled()
  })

  it('the unified renew’s own ALREADY_RENEWED is surfaced as 409 already_renewed', async () => {
    m.renew.mockResolvedValue({ ok: false, code: 'ALREADY_RENEWED', message: 'already' })
    const res = await post({ draftOrder: 'random' })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('already_renewed')
    expect(m.leagueUpdate).not.toHaveBeenCalled()
  })

  it('next offseason, with the marked season played out, renewing is allowed again', async () => {
    m.leagueFindUnique.mockResolvedValue(
      redraftLeague({
        season: 2027,
        status: 'complete',
        lifecycleState: 'offseason',
        lifecycleMetadata: { lastTransitionAt: '2027-12-20T00:00:00.000Z' },
        settings: { renewal_completed_for_season: 2027, renewal_completed_at: '2026-12-01T10:00:00.250Z' },
      }),
    )
    m.renew.mockResolvedValue({ ok: true, sessionId: 'd3', seasonId: 's3', season: 2028, orderMode: 'random', slotOrder: [], rostersReset: 1, waiverClaimsCancelled: 0, tradesCancelled: 0 })
    const res = await post({ draftOrder: 'random' })
    expect(res.status).toBe(200)
    expect((await res.json()).nextSeason).toBe(2028)
  })

  it('the renew stamps a timestamp that the route guard reads on the next POST', async () => {
    await post({ draftOrder: 'random' })
    const written = m.leagueUpdate.mock.calls.at(-1)![0].data.settings
    expect(written.renewal_completed_for_season).toBe(2027)
    expect(typeof written.renewal_completed_at).toBe('string')
  })

  it('a league with no RedraftSeason keeps the legacy roster-only reset', async () => {
    m.renew.mockResolvedValue({ ok: false, code: 'NO_SEASON', message: 'no season' })
    const res = await post({})
    expect(res.status).toBe(200)
    expect(m.rosterUpdateMany).toHaveBeenCalledTimes(1)
    expect((await res.json()).draft).toBeNull()
  })

  it('a dynasty renew never runs the redraft reset', async () => {
    m.leagueFindUnique.mockResolvedValue(redraftLeague({ leagueVariant: 'dynasty', isDynasty: true }))
    const res = await post({})
    expect(res.status).toBe(200)
    expect(m.renew).not.toHaveBeenCalled()
  })
})

describe('POST renew — FAAB at rollover (lib/waiver-wire/faab-rollover.ts)', () => {
  const dynasty = () => redraftLeague({ leagueVariant: 'dynasty', isDynasty: true, waiverBudget: 200 })

  it('a dynasty league with no rule keeps every balance, as before', async () => {
    m.leagueFindUnique.mockResolvedValue(dynasty())
    const res = await post({})
    expect(res.status).toBe(200)
    expect(m.renew).not.toHaveBeenCalled()
    expect(m.rosterUpdateMany).not.toHaveBeenCalled()
  })

  it("a dynasty league that chose 'reset' starts the season on the full budget", async () => {
    m.leagueFindUnique.mockResolvedValue(dynasty())
    m.waiverSettingsFindUnique.mockResolvedValue({ waiverEngineConfig: { faab_rollover_rule: 'reset' } })
    const res = await post({})
    expect(res.status).toBe(200)
    expect(m.rosterUpdateMany).toHaveBeenCalledWith({ where: { leagueId: 'L1' }, data: { faabRemaining: 200 } })
  })

  // An IDP keeper league: created with leagueVariant 'idp', so the renewal classifier reads it as redraft.
  const idpKeeper = () => redraftLeague({ leagueType: 'keeper', leagueVariant: 'idp', settings: { league_type: 'keeper' }, waiverBudget: 200 })

  it('the league\'s own format reaches the redraft renew: keeper → carry_rosters, redraft → redraft', async () => {
    m.leagueFindUnique.mockResolvedValue(idpKeeper())
    expect((await post({})).status).toBe(200)
    expect(m.renew).toHaveBeenCalledWith('L1', 'commish', expect.objectContaining({ faabFamily: 'carry_rosters' }))
    m.renew.mockClear()
    m.leagueFindUnique.mockResolvedValue(redraftLeague({ leagueType: 'redraft' }))
    expect((await post({})).status).toBe(200)
    expect(m.renew).toHaveBeenCalledWith('L1', 'commish', expect.objectContaining({ faabFamily: 'redraft' }))
  })

  it('a format chosen in the modal decides instead: a keeper league renewed as redraft resets by default', async () => {
    m.leagueFindUnique.mockResolvedValue(idpKeeper())
    expect((await post({ leagueType: 'redraft' })).status).toBe(200)
    expect(m.renew).toHaveBeenCalledWith('L1', 'commish', expect.objectContaining({ faabFamily: 'redraft' }))
  })

  it('legacy roster-only reset (no season): an IDP keeper league keeps its balances; only an empty one is seeded', async () => {
    m.leagueFindUnique.mockResolvedValue(idpKeeper())
    m.renew.mockResolvedValue({ ok: false, code: 'NO_SEASON', message: 'no season' })
    expect((await post({})).status).toBe(200)
    expect(m.rosterUpdateMany).toHaveBeenNthCalledWith(1, { where: { leagueId: 'L1' }, data: { playerData: {} } })
    expect(m.rosterUpdateMany).toHaveBeenNthCalledWith(2, { where: { leagueId: 'L1', faabRemaining: null }, data: { faabRemaining: 200 } })
  })

  it("legacy roster-only reset: the same keeper league that chose 'reset' gets the full budget", async () => {
    m.leagueFindUnique.mockResolvedValue(idpKeeper())
    m.renew.mockResolvedValue({ ok: false, code: 'NO_SEASON', message: 'no season' })
    m.waiverSettingsFindUnique.mockResolvedValue({ waiverEngineConfig: { faab_rollover_rule: 'reset' } })
    expect((await post({})).status).toBe(200)
    expect(m.rosterUpdateMany).toHaveBeenCalledTimes(1)
    expect(m.rosterUpdateMany).toHaveBeenCalledWith({ where: { leagueId: 'L1' }, data: { playerData: {}, faabRemaining: 200 } })
  })

  it('native NBA renew gets the family too', async () => {
    m.leagueFindUnique.mockResolvedValue({ ...idpKeeper(), sport: 'NBA' })
    expect((await post({ expectedSeason: 2026 })).status).toBe(200)
    expect(m.nativeRenew).toHaveBeenCalledWith(expect.objectContaining({ faabFamily: 'carry_rosters' }))
  })

  it('an unreadable rule falls back to the family default rather than failing the renewal', async () => {
    m.leagueFindUnique.mockResolvedValue(dynasty())
    m.waiverSettingsFindUnique.mockRejectedValue(new Error('db down'))
    expect((await post({})).status).toBe(200)
    expect(m.rosterUpdateMany).not.toHaveBeenCalled()
  })
})

describe('Zombie renewal history protection',()=>{
  it.each(['NFL','NBA','NHL','MLB'])('%s uses dedicated season renewal before any generic reset',async sport=>{
    m.leagueFindUnique.mockResolvedValue(redraftLeague({sport,leagueVariant:'zombie',leagueType:'zombie'}))
    const response=await post({})
    expect(response.status).toBe(409)
    expect((await response.json()).error).toBe('zombie_season_renewal_required')
    expect(m.nativeRenew).not.toHaveBeenCalled();expect(m.renew).not.toHaveBeenCalled()
    expect(m.leagueUpdate).not.toHaveBeenCalled();expect(m.rosterUpdateMany).not.toHaveBeenCalled()
  })
})

describe('POST renew — removed managers leave their team (season-end audit, finding 9)', () => {
  const removedNote = () => (m.notify.mock.calls[0]?.[3] ?? []).find((c: { field: string }) => c.field === 'Members Removed')
  const wroteRemovedLabel = () => m.leagueTeamUpdateMany.mock.calls.some((c) => c[0]?.data?.ownerName === 'Removed')

  it('🛑 redraft: the ids go into the renewal transaction, and the route writes nothing of its own for them', async () => {
    m.renew.mockResolvedValue({ ok: true, sessionId: 'draft-2', seasonId: 'season-2', season: 2027,
      orderMode: 'random', slotOrder: [], rostersReset: 2, waiverClaimsCancelled: 0, tradesCancelled: 0, managersRemoved: 1 })
    const res = await post({ removeMemberIds: ['t2'] })
    expect(res.status).toBe(200)
    expect(m.renew).toHaveBeenCalledWith('L1', 'commish', expect.objectContaining({ removeTeamIds: ['t2'] }))
    expect(m.transaction).not.toHaveBeenCalled()
    expect(m.releaseRemoved).not.toHaveBeenCalled()
    expect(wroteRemovedLabel()).toBe(false)
    expect(removedNote()).toMatchObject({ newValue: '1 member(s)' })
  })

  it('dynasty (no redraft reset): released by the route, in a transaction', async () => {
    m.leagueFindUnique.mockResolvedValue(redraftLeague({ leagueVariant: 'dynasty', isDynasty: true }))
    const res = await post({ removeMemberIds: ['t2', 't3'] })
    expect(res.status).toBe(200)
    expect(m.renew).not.toHaveBeenCalled()
    expect(m.transaction).toHaveBeenCalledTimes(1)
    expect(m.releaseRemoved).toHaveBeenCalledWith('route-tx', { leagueId: 'L1', teamIds: ['t2', 't3'] })
    expect(wroteRemovedLabel()).toBe(false)
    expect(removedNote()).toMatchObject({ newValue: '1 member(s)' })
  })

  it('a league with no season engine (legacy reset): released by the route', async () => {
    m.renew.mockResolvedValue({ ok: false, code: 'NO_SEASON', message: 'no season' })
    const res = await post({ removeMemberIds: ['t2'] })
    expect(res.status).toBe(200)
    expect(m.releaseRemoved).toHaveBeenCalledWith('route-tx', { leagueId: 'L1', teamIds: ['t2'] })
  })

  it('nobody removed: no transaction, no "Members Removed" note', async () => {
    m.leagueFindUnique.mockResolvedValue(redraftLeague({ leagueVariant: 'dynasty', isDynasty: true }))
    const res = await post({})
    expect(res.status).toBe(200)
    expect(m.transaction).not.toHaveBeenCalled()
    expect(removedNote()).toBeUndefined()
  })

  it('only the commissioner was sent (so nobody was released): no "Members Removed" note', async () => {
    m.leagueFindUnique.mockResolvedValue(redraftLeague({ leagueVariant: 'dynasty', isDynasty: true }))
    m.releaseRemoved.mockResolvedValue({ released: 0 })
    await post({ removeMemberIds: ['t1'] })
    expect(removedNote()).toBeUndefined()
  })
})

/*
 * A season-total best ball league renews with no playoffs (lib/bestball/seasonTotalRenewal.ts). The route writes
 * the settings it read at the top of the request back in step 6, so without care it would put the playoffs back
 * over the switch the redraft renewal just made.
 */
describe('POST renew — a season-total best ball league switches to no playoffs', () => {
  const seasonTotal = { matchupFormat: 'cumulative', cumulativeScoring: true, playoffFormat: 'advancement', playoffTeams: 6, regularSeasonLength: 14 }
  const bestBall = (bb: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    redraftLeague({ leagueVariant: 'best_ball', leagueType: 'best_ball', bestBallMode: true, settings: { league_type: 'best_ball', best_ball_settings: bb, playoff_structure: { playoff_start_week: 15 } }, ...extra })
  const written = () => m.leagueUpdate.mock.calls.at(-1)![0].data.settings
  const playoffsNote = () => (m.notify.mock.calls.at(-1)?.[3] as Array<{ field: string }> | undefined)?.find((c) => c.field === 'Playoffs')

  it('🛑 redraft: the settings written in step 6 have no playoffs — the switch made inside the renewal is not undone', async () => {
    m.leagueFindUnique.mockResolvedValue(bestBall(seasonTotal))
    const res = await post({ draftOrder: 'random' })
    expect(res.status).toBe(200)
    expect(written().best_ball_settings).toMatchObject({ playoffFormat: 'none', playoffTeams: 0, regularSeasonLength: 17 })
    expect(written().playoff_structure.playoff_start_week).toBeNull()
    expect(written().renewal_completed_for_season).toBe(2027)
    // The renewal's own transaction switched the league and its next season; the route does not do it twice.
    expect(m.applySwitch).not.toHaveBeenCalled()
    expect(playoffsNote()).toMatchObject({ newValue: 'None: most points over the season wins' })
  })

  it('🛑 dynasty: next season was built when last season closed, so the route switches it, in a transaction', async () => {
    m.leagueFindUnique.mockResolvedValue(bestBall(seasonTotal, { leagueVariant: 'dynasty', isDynasty: true }))
    const res = await post({})
    expect(res.status).toBe(200)
    expect(m.renew).not.toHaveBeenCalled()
    expect(m.applySwitch).toHaveBeenCalledWith('route-tx', 'L1', expect.objectContaining({ weeks: 17 }))
    expect(written().best_ball_settings).toMatchObject({ playoffFormat: 'none', playoffTeams: 0 })
  })

  it('a refused renewal switches nothing', async () => {
    m.leagueFindUnique.mockResolvedValue(bestBall(seasonTotal))
    m.renew.mockResolvedValue({ ok: false, code: 'DRAFT_STILL_OPEN', message: 'open' })
    await post({ draftOrder: 'random' })
    expect(m.applySwitch).not.toHaveBeenCalled()
    expect(m.leagueUpdate).not.toHaveBeenCalled()
  })

  it('[control] a head-to-head best ball league keeps its playoffs and gets no Playoffs note', async () => {
    const h2h = { matchupFormat: 'h2h', cumulativeScoring: false, playoffFormat: 'bracket', playoffTeams: 6, regularSeasonLength: 14 }
    m.leagueFindUnique.mockResolvedValue(bestBall(h2h))
    await post({ draftOrder: 'random' })
    expect(written().best_ball_settings).toEqual(h2h)
    expect(written().playoff_structure.playoff_start_week).toBe(15)
    expect(m.applySwitch).not.toHaveBeenCalled()
    expect(playoffsNote()).toBeUndefined()
  })
})
