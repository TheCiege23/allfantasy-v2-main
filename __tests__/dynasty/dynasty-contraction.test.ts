// @vitest-environment node
/**
 * Removing teams from a dynasty league after year one (dynasty walkthrough item 5, owner's decisions 2026-12-02):
 * in the offseason the commissioner removes teams; their players and held picks go into a dispersal draft among
 * the remaining teams; their OWN picks that another team holds stay with that team, drafted from the removed
 * team's "ghost" slot (where it finished last season), every other round of which is forfeited and skipped
 * (lib/redraft/offseason/dynastyContraction.ts). Real engines, in-memory database.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createInMemoryPrisma } from '../redraft-season-simulation/inMemoryPrisma'

const h = vi.hoisted(() => ({ db: null as any }))
vi.mock('server-only', () => ({}))
// A stable handle that forwards to this test's database: the dispersal engine keeps the client it loaded with.
vi.mock('@/lib/prisma', () => {
  const live = new Proxy({}, { get: (_t, key) => h.db[key as string] })
  return { prisma: live, default: live }
})
vi.mock('@/lib/rookie-order/liveRookieOrderService', async (load) => ({
  ...(await load<typeof import('@/lib/rookie-order/liveRookieOrderService')>()),
  resolveLiveRookieDraftSlots: async () => null,
}))
vi.mock('@/lib/analytics/recordAnalyticsEvent', () => ({ recordEngineTelemetrySample: vi.fn(), recordProductEvent: vi.fn() }))
vi.mock('@/server/services/auditService', () => ({ logAction: vi.fn(async () => undefined) }))

import {
  contractDynastyLeague,
  finalizeDynastyContraction,
  pendingContraction,
  readDynastyContractions,
  withGhostSlots,
} from '@/lib/redraft/offseason/dynastyContraction'

const L = 'league'
const TEAMS = ['t1', 't2', 't3', 't4', 't5', 't6']
// Last season: t1 best … t6 worst. Worst first, t5 picks 2nd.
const RECORD: Record<string, [number, number]> = { t1: [12, 2], t2: [10, 4], t3: [8, 6], t4: [6, 8], t5: [4, 10], t6: [2, 12] }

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
      leagueSize: 6, lifecycleState: 'offseason', status: 'in_season', season: 2027, settings: {}, playoffStartWeek: 15, ...over,
    },
  })
  await db.redraftSeason.create({ data: { id: 's2026', leagueId: L, sport: 'NFL', season: 2026, status: 'complete', totalWeeks: 17, playoffStartWeek: 15, createdAt: new Date('2026-08-01') } })
  await db.draftSession.create({ data: { id: 'startup', leagueId: L, sportType: 'NFL', status: 'completed', draftModeLabel: 'startup', draftType: 'snake', rounds: 15, teamCount: 6, createdAt: new Date('2026-08-15') } })
  await db.redraftSeason.create({ data: { id: 's2027', leagueId: L, sport: 'NFL', season: 2027, status: 'setup', totalWeeks: 17, playoffStartWeek: 15, createdAt: new Date('2026-11-01') } })
  for (const [i, t] of TEAMS.entries()) {
    await db.appUser.create({ data: { id: `u-${t}`, email: `${t}@test.allfantasy`, username: t } })
    await db.roster.create({ data: { id: t, leagueId: L, platformUserId: `u-${t}`, playerData: { players: [`${t}-p1`, `${t}-p2`] } } })
    await db.leagueTeam.create({ data: { id: `lt-${t}`, leagueId: L, externalId: t, platformUserId: `u-${t}`, ownerName: t, teamName: `Team ${t}`, claimedByUserId: `u-${t}` } })
    await db.leagueEntrySlot.create({ data: { leagueId: L, slotNumber: i + 1, rosterId: t, status: 'FILLED' } })
    const [wins, losses] = RECORD[t]!
    await db.redraftRoster.create({ data: { id: `old-${t}`, leagueId: L, seasonId: 's2026', ownerId: `u-${t}`, ownerName: t, teamName: `Team ${t}`, wins, losses, pointsFor: wins * 100 } })
    await db.redraftRoster.create({ data: { id: `new-${t}`, leagueId: L, seasonId: 's2027', ownerId: `u-${t}`, ownerName: t, teamName: `Team ${t}` } })
    for (const p of [`${t}-p1`, `${t}-p2`]) {
      await db.redraftRosterPlayer.create({ data: { rosterId: `new-${t}`, playerId: p, playerName: p, position: 'WR', team: 'DAL', sport: 'NFL', slotType: 'BENCH' } })
    }
  }
  // t5 traded its 2027 1st to t1 last season.
  await db.futureDraftPick.create({ data: { id: 't5-2027-1', leagueId: L, pickSeason: 2027, round: 1, originalRosterId: 't5', currentOwnerId: 't1', traded: true, status: 'active' } })
}

const league = () => h.db.league.findUnique({ where: { id: L } })

describe('withGhostSlots', () => {
  const order = ['a', 'b', 'g', 'c'].map((id, i) => ({ slot: i + 1, rosterId: id, displayName: id }))
  it('🛑 a removed team sits at its ghost slot only when another team holds its pick', () => {
    const ghosts = [{ rosterId: 'g', slot: 1, displayName: 'G (removed)' }]
    expect(withGhostSlots(order, ghosts, new Set(['g'])).map((o) => [o.slot, o.rosterId])).toEqual([[1, 'g'], [2, 'a'], [3, 'b'], [4, 'c']])
    expect(withGhostSlots(order, ghosts, new Set()).map((o) => o.rosterId)).toEqual(['a', 'b', 'c'])
  })
  it('a slot past the end of a smaller draft lands last', () => {
    expect(withGhostSlots(order, [{ rosterId: 'g', slot: 9, displayName: 'G' }], new Set(['g'])).at(-1)?.rosterId).toBe('g')
  })
})

describe('removing a team in the offseason', () => {
  it('🛑 the seat is released, nobody can join it, the size drops, and a dispersal draft opens for the rest', async () => {
    await seed()
    const out = await contractDynastyLeague({ leagueId: L, rosterIds: ['t5'], actorUserId: 'u-t1' })
    expect(out).toMatchObject({ removedRosterIds: ['t5'], leagueSize: 5, finalized: false })
    expect(out.dispersalDraftId).toBeTruthy()

    const db = h.db
    expect((await db.roster.findUnique({ where: { id: 't5' } })).platformUserId).toBe('orphan-t5')
    expect(await db.leagueEntrySlot.count({ where: { rosterId: 't5' } })).toBe(0)
    const after = await league()
    expect(after.leagueSize).toBe(5)
    const record = pendingContraction(after.settings)!
    expect(record).toMatchObject({ season: 2027, rosterIds: ['t5'], ghostSlots: { t5: 2 }, dispersalDraftId: out.dispersalDraftId })

    const draft = await db.dispersalDraft.findUnique({ where: { id: out.dispersalDraftId } })
    expect(draft.sourceRosterIds).toEqual(['t5'])
    expect([...draft.participantRosterIds].sort()).toEqual(['t1', 't2', 't3', 't4', 't6'])
  })

  it('🛑 the rookie draft waits for the dispersal draft; when it ends the team leaves next season', async () => {
    await seed()
    const { dispersalDraftId } = await contractDynastyLeague({ leagueId: L, rosterIds: ['t5'], actorUserId: 'u-t1' })
    const { createNextLeagueDraft } = await import('@/lib/live-draft-engine/createNextLeagueDraft')
    expect(await createNextLeagueDraft(L, 'u-t1')).toMatchObject({ ok: false, code: 'CONTRACTION_PENDING' })

    const { DispersalDraftEngine } = await import('@/lib/dispersal-draft/DispersalDraftEngine')
    await DispersalDraftEngine.startDraft(dispersalDraftId!, 'u-t1')
    expect(await DispersalDraftEngine.forceComplete(dispersalDraftId!, L)).toEqual({ ok: true })

    const db = h.db
    expect(pendingContraction((await league()).settings)).toBeNull()
    expect(readDynastyContractions((await league()).settings)[0]?.finalizedAt).toBeTruthy()
    expect(await db.redraftRoster.count({ where: { seasonId: 's2027' } })).toBe(5)
    expect(await db.redraftRoster.findFirst({ where: { seasonId: 's2027', ownerId: 'roster:t5' } })).toBeNull()
    expect(await db.redraftRosterPlayer.count({ where: { playerId: { in: ['t5-p1', 't5-p2'] } } })).toBe(0)
    expect((await db.leagueTeam.findFirst({ where: { externalId: 't5' } })).lifecycleState).toBe('ARCHIVED')
    // Last season keeps the team's record.
    expect(await db.redraftRoster.count({ where: { seasonId: 's2026' } })).toBe(6)
    // Next season's schedule: five teams, nobody from the removed one.
    const games = await db.redraftMatchup.findMany({ where: { seasonId: 's2027' } })
    expect(games.length).toBeGreaterThan(0)
    const ids = new Set(games.flatMap((g: any) => [g.homeRosterId, g.awayRosterId]).filter(Boolean))
    expect(ids.size).toBe(5)
  })

  it('🛑 the rookie draft: t1 drafts with t5’s 1st from t5’s slot (2nd); t5’s other rounds are forfeited', async () => {
    await seed()
    const { dispersalDraftId } = await contractDynastyLeague({ leagueId: L, rosterIds: ['t5'], actorUserId: 'u-t1' })
    const { DispersalDraftEngine } = await import('@/lib/dispersal-draft/DispersalDraftEngine')
    await DispersalDraftEngine.startDraft(dispersalDraftId!, 'u-t1')
    await DispersalDraftEngine.forceComplete(dispersalDraftId!, L)

    const { createNextLeagueDraft } = await import('@/lib/live-draft-engine/createNextLeagueDraft')
    const created = await createNextLeagueDraft(L, 'u-t1')
    if (!created.ok) throw new Error(created.message)
    const session = await h.db.draftSession.findUnique({ where: { id: created.sessionId } })
    const order = (session.slotOrder as Array<{ rosterId: string }>).map((s) => s.rosterId)
    expect(order).toEqual(['t6', 't5', 't4', 't3', 't2', 't1'])
    expect(session.teamCount).toBe(6)
    expect(session.tradedPicks).toEqual([expect.objectContaining({ round: 1, originalRosterId: 't5', newRosterId: 't1' })])

    const forfeited = await h.db.futureDraftPick.findMany({ where: { leagueId: L, pickSeason: 2027, originalRosterId: 't5', status: 'forfeited' } })
    expect(forfeited.map((p: any) => p.round).sort()).toEqual(Array.from({ length: session.rounds - 1 }, (_, i) => i + 2))
    expect(forfeited.every((p: any) => p.usedInDraftSessionId === created.sessionId)).toBe(true)
  })

  it('a removed team none of whose picks another team holds has no slot at all', async () => {
    await seed()
    await h.db.futureDraftPick.delete({ where: { id: 't5-2027-1' } })
    const { dispersalDraftId } = await contractDynastyLeague({ leagueId: L, rosterIds: ['t5'], actorUserId: 'u-t1' })
    const { DispersalDraftEngine } = await import('@/lib/dispersal-draft/DispersalDraftEngine')
    await DispersalDraftEngine.startDraft(dispersalDraftId!, 'u-t1')
    await DispersalDraftEngine.forceComplete(dispersalDraftId!, L)
    const { createNextLeagueDraft } = await import('@/lib/live-draft-engine/createNextLeagueDraft')
    const created = await createNextLeagueDraft(L, 'u-t1')
    if (!created.ok) throw new Error(created.message)
    const session = await h.db.draftSession.findUnique({ where: { id: created.sessionId } })
    expect((session.slotOrder as Array<{ rosterId: string }>).map((s) => s.rosterId)).toEqual(['t6', 't4', 't3', 't2', 't1'])
  })

  it('a cancelled dispersal draft still lets the removal finish', async () => {
    await seed()
    const { dispersalDraftId } = await contractDynastyLeague({ leagueId: L, rosterIds: ['t5'], actorUserId: 'u-t1' })
    const { DispersalDraftEngine } = await import('@/lib/dispersal-draft/DispersalDraftEngine')
    expect(await DispersalDraftEngine.cancelDraft(dispersalDraftId!, L)).toEqual({ ok: true })
    expect(await finalizeDynastyContraction(L)).toBe(true)
    expect(await h.db.redraftRoster.count({ where: { seasonId: 's2027' } })).toBe(5)
  })
})

describe('when teams cannot be removed', () => {
  it('fewer than four would remain, a team not in the league, or nothing chosen: refused, nothing written', async () => {
    await seed()
    await expect(contractDynastyLeague({ leagueId: L, rosterIds: ['t3', 't4', 't5'], actorUserId: 'u-t1' })).rejects.toMatchObject({ code: 'TOO_FEW' })
    await expect(contractDynastyLeague({ leagueId: L, rosterIds: ['nope'], actorUserId: 'u-t1' })).rejects.toMatchObject({ code: 'NOT_IN_LEAGUE' })
    await expect(contractDynastyLeague({ leagueId: L, rosterIds: [], actorUserId: 'u-t1' })).rejects.toMatchObject({ code: 'NO_TEAMS' })
    expect((await league()).leagueSize).toBe(6)
    expect((await h.db.roster.findUnique({ where: { id: 't3' } })).platformUserId).toBe('u-t3')
  })

  it('a rookie draft that has started: refused', async () => {
    await seed()
    await h.db.draftSession.create({ data: { id: 'rookie', leagueId: L, sportType: 'NFL', status: 'in_progress', draftModeLabel: 'rookie', rounds: 4, teamCount: 6, createdAt: new Date('2027-02-01') } })
    await expect(contractDynastyLeague({ leagueId: L, rosterIds: ['t5'], actorUserId: 'u-t1' })).rejects.toMatchObject({ code: 'OUT_OF_WINDOW', message: expect.stringMatching(/has started/) })
  })

  it('🛑 a rookie draft not started yet is undone, and created again — ghost slot and all — once the removal finishes', async () => {
    await seed()
    const { createNextLeagueDraft } = await import('@/lib/live-draft-engine/createNextLeagueDraft')
    const first = await createNextLeagueDraft(L, 'u-t1')
    if (!first.ok) throw new Error(first.message)
    expect((await league()).lifecycleState).toBe('pre_draft')

    const { dispersalDraftId } = await contractDynastyLeague({ leagueId: L, rosterIds: ['t5'], actorUserId: 'u-t1' })
    expect(await h.db.draftSession.findUnique({ where: { id: first.sessionId } })).toBeNull()
    // Back to where the draft found it, and t5's traded 1st is live again for the redo.
    expect((await league()).lifecycleState).toBe('offseason')
    expect((await h.db.futureDraftPick.findUnique({ where: { id: 't5-2027-1' } })).status).toBe('active')

    const { DispersalDraftEngine } = await import('@/lib/dispersal-draft/DispersalDraftEngine')
    await DispersalDraftEngine.startDraft(dispersalDraftId!, 'u-t1')
    await DispersalDraftEngine.forceComplete(dispersalDraftId!, L)

    const sessions = await h.db.draftSession.findMany({ where: { leagueId: L, draftModeLabel: 'rookie' } })
    expect(sessions).toHaveLength(1)
    expect((sessions[0].slotOrder as Array<{ rosterId: string }>).map((e) => e.rosterId)).toEqual(['t6', 't5', 't4', 't3', 't2', 't1'])
    expect(sessions[0].tradedPicks).toEqual([expect.objectContaining({ round: 1, originalRosterId: 't5', newRosterId: 't1' })])
  })

  it('a second removal while the first is still in its dispersal draft: refused', async () => {
    await seed()
    await contractDynastyLeague({ leagueId: L, rosterIds: ['t5'], actorUserId: 'u-t1' })
    await expect(contractDynastyLeague({ leagueId: L, rosterIds: ['t6'], actorUserId: 'u-t1' })).rejects.toMatchObject({ code: 'DRAFT_RUNNING' })
  })

  it('🛑 divisions: a removal that unbalances them is refused until the commissioner moves a team, then it goes through', async () => {
    await seed()
    await h.db.league.update({
      where: { id: L },
      data: { settings: { division_config: { count: 2, names: ['East', 'West'], teamAssignments: { 'lt-t1': 0, 'lt-t2': 0, 'lt-t3': 0, 'lt-t4': 1, 'lt-t5': 1, 'lt-t6': 1 } } } },
    })
    // Removing t5 and t6 (both West) leaves East 3, West 1.
    await expect(contractDynastyLeague({ leagueId: L, rosterIds: ['t5', 't6'], actorUserId: 'u-t1' })).rejects.toMatchObject({ code: 'DIVISIONS' })
    expect((await h.db.roster.findUnique({ where: { id: 't5' } })).platformUserId).toBe('u-t5')
    await contractDynastyLeague({ leagueId: L, rosterIds: ['t5', 't6'], actorUserId: 'u-t1', divisionMoves: { 'lt-t3': 1 } })
    expect((await league()).settings.division_config.teamAssignments).toEqual({ 'lt-t1': 0, 'lt-t2': 0, 'lt-t3': 1, 'lt-t4': 1 })
  })
})
