// @vitest-environment node
/**
 * Adding teams to a dynasty league after year one (dynasty walkthrough item 5, owner's decisions 2026-12-02):
 * in the offseason — after the championship, before next season's rookie draft is created — the commissioner
 * raises the team count; the new teams start empty, join next season's schedule, own their future picks, and pick
 * FIRST in the coming rookie draft (lib/redraft/offseason/dynastyExpansion.ts). Runs the real engines against the
 * in-memory database.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createInMemoryPrisma } from '../redraft-season-simulation/inMemoryPrisma'

const h = vi.hoisted(() => ({ db: null as any, schedule: null as any }))
vi.mock('server-only', () => ({}))
// The real schedule engine, watched: what it is handed is what decides whether rivals are kept together.
vi.mock('@/lib/redraft/scheduleEngine', async (load) => {
  const real = await load<typeof import('@/lib/redraft/scheduleEngine')>()
  h.schedule = vi.fn(real.generateSchedule)
  return { ...real, generateSchedule: h.schedule }
})
vi.mock('@/lib/prisma', () => ({ get prisma() { return h.db }, get default() { return h.db } }))
vi.mock('@/lib/rookie-order/liveRookieOrderService', async (load) => ({
  ...(await load<typeof import('@/lib/rookie-order/liveRookieOrderService')>()),
  resolveLiveRookieDraftSlots: async () => null,
}))
vi.mock('@/lib/analytics/recordAnalyticsEvent', () => ({ recordEngineTelemetrySample: vi.fn(), recordProductEvent: vi.fn() }))
vi.mock('@/server/services/auditService', () => ({ logAction: vi.fn(async () => undefined) }))
// The settings save: the caller is the commissioner; plan and side-syncs are not what is under test.
vi.mock('@/lib/league/permissions', async (load) => ({ ...(await load<typeof import('@/lib/league/permissions')>()), requireCommissionerRole: vi.fn(async () => undefined) }))
vi.mock('@/lib/entitlements/afCommissionerPlan', async (load) => ({ ...(await load<typeof import('@/lib/entitlements/afCommissionerPlan')>()), hasAfCommissionerPlan: vi.fn(async () => false) }))
vi.mock('@/lib/league/league-settings-draft-sync', async (load) => ({ ...(await load<typeof import('@/lib/league/league-settings-draft-sync')>()), syncDraftSessionFromLeagueSettings: vi.fn(async () => undefined) }))
vi.mock('@/lib/league/commissioner-settings-derived-sync', () => ({ syncCommissionerDerivedLeagueState: vi.fn(async () => undefined) }))
vi.mock('@/lib/league-events/publisher', () => ({ publishLeagueFanoutEvent: vi.fn(async () => undefined) }))

import {
  DYNASTY_EXPANSION_KEY,
  dynastyTeamCountWindow,
  expandDynastyLeague,
  readDynastyExpansion,
  withExpansionFirst,
} from '@/lib/redraft/offseason/dynastyExpansion'

const L = 'league'
const TEAMS = ['t1', 't2', 't3', 't4']
// Last season's finish: t4 worst … t1 champion.
const RECORD: Record<string, [number, number]> = { t1: [11, 3], t2: [9, 5], t3: [6, 8], t4: [2, 12] }

beforeEach(() => {
  h.db = createInMemoryPrisma()
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Network disabled') }))
})
afterEach(() => vi.unstubAllGlobals())

async function seed(over: Record<string, unknown> = {}) {
  const db = h.db
  await db.league.create({
    data: {
      id: L, platform: 'manual', platformLeagueId: L, userId: 'u-t1', sport: 'NFL', leagueType: 'dynasty', isDynasty: true,
      leagueSize: 4, lifecycleState: 'offseason', status: 'in_season', season: 2027, settings: {}, playoffStartWeek: 15, ...over,
    },
  })
  await db.redraftSeason.create({ data: { id: 's2026', leagueId: L, sport: 'NFL', season: 2026, status: 'complete', totalWeeks: 17, playoffStartWeek: 15, createdAt: new Date('2026-08-01') } })
  await db.draftSession.create({ data: { id: 'startup', leagueId: L, sportType: 'NFL', status: 'completed', draftModeLabel: 'startup', draftType: 'snake', rounds: 15, teamCount: 4, createdAt: new Date('2026-08-15') } })
  await db.redraftSeason.create({ data: { id: 's2027', leagueId: L, sport: 'NFL', season: 2027, status: 'setup', totalWeeks: 17, playoffStartWeek: 15, createdAt: new Date('2026-11-01') } })
  for (const [i, t] of TEAMS.entries()) {
    await db.roster.create({ data: { id: t, leagueId: L, platformUserId: `u-${t}`, playerData: {} } })
    await db.leagueTeam.create({ data: { id: `lt-${t}`, leagueId: L, externalId: t, platformUserId: `u-${t}`, ownerName: t, teamName: `Team ${t}`, claimedByUserId: `u-${t}` } })
    await db.leagueEntrySlot.create({ data: { leagueId: L, slotNumber: i + 1, rosterId: t, status: 'FILLED' } })
    const [wins, losses] = RECORD[t]!
    await db.redraftRoster.create({ data: { id: `old-${t}`, leagueId: L, seasonId: 's2026', ownerId: `u-${t}`, ownerName: t, teamName: `Team ${t}`, wins, losses, pointsFor: wins * 100 } })
    await db.redraftRoster.create({ data: { id: `new-${t}`, leagueId: L, seasonId: 's2027', ownerId: `u-${t}`, ownerName: t, teamName: `Team ${t}` } })
  }
}

const league = () => h.db.league.findUnique({ where: { id: L } })

describe('the order helpers', () => {
  it('reads only this season’s expansion teams', () => {
    const settings = { [DYNASTY_EXPANSION_KEY]: { season: 2027, rosterIds: ['x', 'y', 7] } }
    expect(readDynastyExpansion(settings, 2027)).toEqual(['x', 'y'])
    expect(readDynastyExpansion(settings, 2028)).toEqual([])
    expect(readDynastyExpansion(null, 2027)).toEqual([])
  })

  it('🛑 puts expansion teams first — adding the ones an order never knew, moving the ones it did', () => {
    const order = [{ slot: 1, rosterId: 'a', displayName: 'A' }, { slot: 2, rosterId: 'y', displayName: 'Y' }, { slot: 3, rosterId: 'b', displayName: 'B' }]
    expect(withExpansionFirst(order, [{ rosterId: 'x', displayName: 'X' }, { rosterId: 'y', displayName: 'Y' }])?.map((o) => [o.slot, o.rosterId]))
      .toEqual([[1, 'x'], [2, 'y'], [3, 'a'], [4, 'b']])
    expect(withExpansionFirst(order, [])).toEqual(order)
    expect(withExpansionFirst(null, [{ rosterId: 'x', displayName: 'X' }])).toBeNull()
  })
})

describe('adding teams in the offseason', () => {
  it('🛑 two new empty teams: seats, next season’s teams and schedule, and the league size', async () => {
    await seed()
    const out = await expandDynastyLeague(L, 6)
    expect(out.addedRosterIds).toHaveLength(2)
    expect(out.leagueSize).toBe(6)

    const db = h.db
    for (const [i, id] of out.addedRosterIds.entries()) {
      expect(await db.roster.findUnique({ where: { id } })).toMatchObject({ leagueId: L, platformUserId: `open-slot-${L}-${5 + i}` })
      expect(await db.leagueTeam.findFirst({ where: { externalId: id } })).toMatchObject({ claimedByUserId: null, isOrphan: true, teamName: `Open Team ${5 + i}` })
      expect(await db.leagueEntrySlot.findFirst({ where: { rosterId: id } })).toMatchObject({ slotNumber: 5 + i, status: 'OPEN' })
      expect(await db.redraftRoster.findFirst({ where: { seasonId: 's2027', ownerId: `roster:${id}` } })).toBeTruthy()
    }
    // Last season is untouched.
    expect(await db.redraftRoster.count({ where: { seasonId: 's2026' } })).toBe(4)
    expect(await db.redraftRoster.count({ where: { seasonId: 's2027' } })).toBe(6)

    // Every one of the six plays exactly once each regular-season week.
    const games = await db.redraftMatchup.findMany({ where: { seasonId: 's2027' } })
    expect(out.matchups).toBe(games.length)
    for (let week = 1; week < 15; week++) {
      const playing = games.filter((g: any) => g.week === week).flatMap((g: any) => [g.homeRosterId, g.awayRosterId])
      expect(new Set(playing).size, `week ${week}`).toBe(6)
    }

    const after = await league()
    expect(after.leagueSize).toBe(6)
    expect(readDynastyExpansion(after.settings, 2027)).toEqual(out.addedRosterIds)
  })

  it('🛑 the new teams pick first in the rookie draft, ahead of last season’s worst team', async () => {
    await seed()
    const { addedRosterIds } = await expandDynastyLeague(L, 6)
    const { createNextLeagueDraft } = await import('@/lib/live-draft-engine/createNextLeagueDraft')
    const created = await createNextLeagueDraft(L, 'u-t1')
    if (!created.ok) throw new Error(created.message)
    const session = await h.db.draftSession.findUnique({ where: { id: created.sessionId } })
    const order = (session.slotOrder as Array<{ rosterId: string }>).map((s) => s.rosterId)
    expect(order).toHaveLength(6)
    expect(session.teamCount).toBe(6)
    expect(order.slice(0, 2)).toEqual(addedRosterIds)
    expect(order.slice(2)).toEqual(['t4', 't3', 't2', 't1'])
  })

  it('a new team owns its own future picks from the moment it exists', async () => {
    await seed()
    const { addedRosterIds } = await expandDynastyLeague(L, 5)
    const { loadNativeFuturePicks } = await import('@/lib/league-trade-engine/nativeFuturePicks')
    const picks = await loadNativeFuturePicks(L)
    const theirs = [...(picks?.ownerByPickId.entries() ?? [])].filter(([, owner]) => owner === addedRosterIds[0])
    expect(theirs.length).toBeGreaterThan(0)
  })

  it('a second expansion the same offseason adds to the record', async () => {
    await seed()
    const first = await expandDynastyLeague(L, 5)
    const second = await expandDynastyLeague(L, 6)
    expect(readDynastyExpansion((await league()).settings, 2027)).toEqual([...first.addedRosterIds, ...second.addedRosterIds])
  })
})

describe('when the team count cannot change', () => {
  it('🛑 a rookie draft already created but not started is redone: the new teams pick first, traded picks still apply', async () => {
    await seed()
    // t4 traded its 2027 1st to t1; the rookie draft opens (as the calendar would) and applies it.
    await h.db.futureDraftPick.create({ data: { id: 't4-2027-1', leagueId: L, pickSeason: 2027, round: 1, originalRosterId: 't4', currentOwnerId: 't1', traded: true, status: 'active' } })
    const { createNextLeagueDraft } = await import('@/lib/live-draft-engine/createNextLeagueDraft')
    const first = await createNextLeagueDraft(L, 'u-t1')
    if (!first.ok) throw new Error(first.message)
    expect((await h.db.futureDraftPick.findUnique({ where: { id: 't4-2027-1' } })).status).toBe('used')

    const out = await expandDynastyLeague(L, 6, {}, { actorUserId: 'u-t1' })
    expect(out.rookieDraftRecreated).toBe(true)
    expect(await h.db.draftSession.findUnique({ where: { id: first.sessionId } })).toBeNull()
    const sessions = await h.db.draftSession.findMany({ where: { leagueId: L, draftModeLabel: 'rookie' } })
    expect(sessions).toHaveLength(1)
    const order = (sessions[0].slotOrder as Array<{ rosterId: string }>).map((e) => e.rosterId)
    expect(order).toEqual([...out.addedRosterIds, 't4', 't3', 't2', 't1'])
    expect(sessions[0].tradedPicks).toEqual([expect.objectContaining({ round: 1, originalRosterId: 't4', newRosterId: 't1' })])
    expect((await h.db.futureDraftPick.findUnique({ where: { id: 't4-2027-1' } })).usedInDraftSessionId).toBe(sessions[0].id)
  })

  it('🛑 a rookie draft with a pick on its board: refused, nothing written', async () => {
    await seed()
    const { createNextLeagueDraft } = await import('@/lib/live-draft-engine/createNextLeagueDraft')
    const first = await createNextLeagueDraft(L, 'u-t1')
    if (!first.ok) throw new Error(first.message)
    await h.db.draftPick.create({ data: { sessionId: first.sessionId, overall: 1, round: 1, slot: 1, rosterId: 't4', displayName: 'Team t4', playerName: 'Rook', position: 'WR', sportType: 'NFL' } })
    await expect(expandDynastyLeague(L, 6)).rejects.toThrow(/already has a pick on its board/)
    expect(await h.db.roster.count({ where: { leagueId: L } })).toBe(4)
    expect(await h.db.draftSession.findUnique({ where: { id: first.sessionId } })).toBeTruthy()
  })

  it('in season (no setup season after a completed one): refused', async () => {
    await seed()
    await h.db.redraftSeason.update({ where: { id: 's2027' }, data: { status: 'active' } })
    await expect(expandDynastyLeague(L, 6)).rejects.toThrow(/in the offseason/)
  })

  it('a redraft league, or a league run on another platform: refused', async () => {
    await seed({ leagueType: 'redraft', isDynasty: false })
    const w = await dynastyTeamCountWindow(await league())
    expect(w).toMatchObject({ ok: false, reason: expect.stringMatching(/Only a dynasty league run on AllFantasy/) })
    expect(await dynastyTeamCountWindow({ ...(await league()), leagueType: 'dynasty', isDynasty: true, platform: 'sleeper' })).toMatchObject({ ok: false })
  })

  it('fewer or the same number of teams: refused', async () => {
    await seed()
    await expect(expandDynastyLeague(L, 4)).rejects.toThrow(/Choose more to add teams/)
  })

  it('🛑 a league with divisions: each new team joins the smallest division, and the schedule keeps rivals together', async () => {
    await seed()
    // East holds three teams, West one: the next two new teams both go West.
    await h.db.league.update({
      where: { id: L },
      data: { settings: { division_config: { count: 2, names: ['East', 'West'], teamAssignments: { 'lt-t1': 0, 'lt-t2': 0, 'lt-t3': 1, 'lt-t4': 1 }, rivalsTwice: true } } },
    })
    const { addedRosterIds } = await expandDynastyLeague(L, 6)
    const teams = await h.db.leagueTeam.findMany({ where: { externalId: { in: addedRosterIds } } })
    const assignments = (await league()).settings.division_config.teamAssignments
    expect(teams.map((t: any) => assignments[t.id]).sort()).toEqual([0, 1])
    expect(Object.values(assignments).filter((v) => v === 0)).toHaveLength(3)
    expect(Object.values(assignments).filter((v) => v === 1)).toHaveLength(3)
    // Next season's schedule is rebuilt with the divisions: all six play every regular-season week.
    const games = await h.db.redraftMatchup.findMany({ where: { seasonId: 's2027' } })
    for (let week = 1; week < 15; week++) {
      expect(new Set(games.filter((g: any) => g.week === week).flatMap((g: any) => [g.homeRosterId, g.awayRosterId])).size, `week ${week}`).toBe(6)
    }
    // …built WITH the divisions: the schedule engine is handed every one of the six teams' divisions, rivals twice.
    const call = h.schedule.mock.calls.at(-1) as unknown as [unknown, unknown, unknown, unknown, { divisionByRoster: Map<string, { index: number }> | null; divisionRivalsTwice: boolean }]
    const opts = call[4]
    expect(opts.divisionRivalsTwice).toBe(true)
    expect(opts.divisionByRoster?.size).toBe(6)
    expect([...(opts.divisionByRoster?.values() ?? [])].map((d) => d.index).sort()).toEqual([0, 0, 0, 1, 1, 1])
  })

  it('the window is open in the offseason, and reports the current team count', async () => {
    await seed()
    expect(await dynastyTeamCountWindow(await league())).toEqual({ ok: true, setupSeasonId: 's2027', setupSeason: 2027, teamCount: 4, redoDraftSessionId: null })
  })
})

describe('the team count setting (League settings › General)', () => {
  const save = async (leagueSize: number) => {
    const { executeLeagueSettingsPatch } = await import('@/lib/league/execute-league-settings-patch')
    const res = await executeLeagueSettingsPatch('u-t1', { leagueId: L, leagueSize })
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> }
  }

  it('🛑 raising it in the offseason adds the teams — it used to be refused once any season existed', async () => {
    await seed()
    const out = await save(6)
    expect(out.status, JSON.stringify(out.body)).toBe(200)
    expect((await league()).leagueSize).toBe(6)
    expect(await h.db.redraftRoster.count({ where: { seasonId: 's2027' } })).toBe(6)
  })

  it('lowering it is refused here, and points to Remove teams, which asks which teams', async () => {
    await seed()
    const out = await save(3)
    expect(out.status).toBe(409)
    expect(String(out.body.error)).toMatch(/To remove teams, choose which ones under Team count › Remove teams/)
    expect((await league()).leagueSize).toBe(4)
  })

  it('in season it stays locked, with the reason', async () => {
    await seed()
    await h.db.redraftSeason.update({ where: { id: 's2027' }, data: { status: 'active' } })
    const out = await save(6)
    expect(out.status).toBe(409)
    expect(String(out.body.error)).toMatch(/in the offseason/)
    expect((await league()).leagueSize).toBe(4)
  })

  it('a redraft league keeps the lock exactly as before', async () => {
    await seed({ leagueType: 'redraft', isDynasty: false })
    const out = await save(6)
    expect(out.status).toBe(409)
    expect(String(out.body.error)).toMatch(/leagueSize cannot change/)
  })
})

