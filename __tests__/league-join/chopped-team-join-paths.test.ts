// @vitest-environment node
/**
 * The join paths around the seat writer, in a Guilly league where a team has been chopped (2026-12-15).
 *
 * `assignLeagueSeat` refuses a chopped team whoever asks; these are the places that LIST or PICK open teams, which
 * must not offer one in the first place: the team picker a code join falls back to, and the invite-link join,
 * which creates a brand-new team when it finds nothing to claim. A new team in a league that has started chopping
 * has no season roster, and a league roster with no season roster stops the weekly chop for the whole league.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { chop, league, type Row } from '../league/choppedGuillyLeagueDb'

const h = vi.hoisted(() => ({
  db: null as any,
  userId: 'amy' as string | null,
}))

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => (h.userId ? { user: { id: h.userId } } : null)) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({
  // Every model is read off the test's league at call time, and a transaction runs against the same tables.
  prisma: new Proxy({}, {
    get: (_target, key: string) =>
      key === '$transaction' ? async (fn: (tx: unknown) => unknown) => fn(h.db) : h.db[key],
  }),
}))
vi.mock('@/lib/league-finance/joinGate', () => ({
  assertPaidJoinAllowed: vi.fn(async () => ({ ok: true })),
  linkDuesToRoster: vi.fn(async () => undefined),
}))
vi.mock('@/lib/identity/DuplicateManagerRiskService', () => ({
  assessLeagueJoinRisk: vi.fn(async () => ({ riskLevel: 'low', topScore: 0, comparisons: [] })),
}))
vi.mock('@/lib/identity/DuplicateManagerFlagService', () => ({ createDuplicateManagerFlag: vi.fn() }))
vi.mock('@/lib/league-join/notifyCommissionerOfJoin', () => ({ notifyCommissionerOfInviteRankGap: vi.fn() }))

import { GET, POST } from '@/app/api/leagues/[leagueId]/claim-roster/handler'
import { createFantasyLeagueRoster } from '@/lib/invite-engine/InviteEngine'

const params = { params: Promise.resolve({ leagueId: 'G' }) }
const post = (body: unknown) => ({ json: async () => body }) as never

/** The league, with the joining manager already a member (the picker admits only members). */
function setLeague(flags: Row = {}) {
  h.db = league(flags)
  h.db.redraftLeagueMember.rows.push({ leagueId: 'G', userId: 'amy', role: 'MEMBER', teamNumber: null })
  h.db.$queryRaw = async () => []
  h.db.roster.create = vi.fn(async ({ data }: { data: Row }) => {
    const row = { id: 'r-new', ...data }
    h.db.roster.rows.push(row)
    return row
  })
  h.db.leagueTeam.count = async () => h.db.leagueTeam.rows.length
  h.db.leagueTeam.create = vi.fn(() => Promise.resolve({}))
  h.db.growthAttribution = { upsert: vi.fn(async () => ({})) }
}

beforeEach(() => {
  h.userId = 'amy'
  setLeague()
})

describe('the team picker (GET /api/leagues/[leagueId]/claim-roster)', () => {
  it('does not offer a chopped team', async () => {
    chop(h.db, 2)
    const body = await (await GET({} as never, params)).json()
    expect(body.rosters.map((r: Row) => r.rosterId)).toEqual(['r3', 'r4'])
  })

  // CONTROL. Nothing chopped: every open team is offered, as before.
  it('offers every open team when nothing is chopped', async () => {
    const body = await (await GET({} as never, params)).json()
    expect(body.rosters.map((r: Row) => r.rosterId)).toEqual(['r2', 'r3', 'r4'])
  })

  // CONTROL. The same chop rows in a redraft league hide nothing.
  it('hides nothing in a league that is not a Guilly league', async () => {
    setLeague({ guillotineMode: false, leagueType: 'redraft' })
    chop(h.db, 2)
    const body = await (await GET({} as never, params)).json()
    expect(body.rosters.map((r: Row) => r.rosterId)).toEqual(['r2', 'r3', 'r4'])
  })
})

describe('picking a team (POST /api/leagues/[leagueId]/claim-roster)', () => {
  it('refuses a chopped team by id with a 409 and leaves it unclaimed', async () => {
    chop(h.db, 2)
    const res = await POST(post({ rosterId: 'r2' }), params)
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'TEAM_CHOPPED', error: expect.stringMatching(/chopped/) })
    expect(h.db.roster.rows.find((r: Row) => r.id === 'r2').platformUserId).toBe('open-slot-G-2')
  })

  // CONTROL. A live open team in the same league is still claimed mid-season.
  it('still claims a live open team', async () => {
    chop(h.db, 2)
    const res = await POST(post({ rosterId: 'r3' }), params)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, rosterId: 'r3' })
    expect(h.db.roster.rows.find((r: Row) => r.id === 'r3').platformUserId).toBe('amy')
  })
})

describe('an invite-link join (createFantasyLeagueRoster)', () => {
  it('takes the next live open team when the lowest-numbered one was chopped', async () => {
    chop(h.db, 2)
    expect(await createFantasyLeagueRoster('G', 'amy')).toMatchObject({ ok: true, alreadyMember: false })
    expect(h.db.roster.rows.find((r: Row) => r.id === 'r3').platformUserId).toBe('amy')
    expect(h.db.roster.rows.find((r: Row) => r.id === 'r2').platformUserId).toBe('open-slot-G-2')
    expect(h.db.roster.create).not.toHaveBeenCalled()
  })

  it('refuses, and creates no new team, when every open team left was chopped', async () => {
    chop(h.db, 2)
    chop(h.db, 3)
    chop(h.db, 4)
    const result = await createFantasyLeagueRoster('G', 'amy')
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/no open team left to join/) })
    expect((result as { error: string }).error).not.toMatch(/guillotine/i)
    expect(h.db.roster.create).not.toHaveBeenCalled()
    expect(h.db.roster.rows).toHaveLength(4)
  })

  // CONTROL. A redraft league with no team to claim still gets a new roster, exactly as before.
  it('still creates a roster in a redraft league that has no open team to claim', async () => {
    setLeague({ guillotineMode: false, leagueType: 'redraft', leagueSize: 12 })
    h.db.roster.rows.splice(1)
    h.db.guillotineRosterState.rows.push({ leagueId: 'G', rosterId: 'r1', choppedAt: new Date(), choppedInPeriod: 1 })
    expect(await createFantasyLeagueRoster('G', 'amy')).toMatchObject({ ok: true, alreadyMember: false })
    expect(h.db.roster.create).toHaveBeenCalledTimes(1)
    expect(h.db.guillotineRosterState.reads).toBe(0)
  })
})
