/**
 * Commissioner add / drop for any team (owner, 2026-11-28, Commissioner Tools › Member Settings). The service writes
 * rosters, so its rules are pinned here with the database mocked:
 * - add goes through the manager's instant add (every legality rule), not around it;
 * - drop-only writes BOTH roster stores (generic playerData and the redraft roster) under the league lock;
 * - a locked roster, a missing team and a player not on the roster are refused without a write.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  team: null as null | { externalId: string | null; claimedByUserId: string | null; platformUserId: string | null; teamName: string },
  rosterRow: null as null | { id: string; playerData: unknown },
  locked: false,
  updates: [] as Array<{ id: string; playerData: unknown }>,
  redraftMoves: [] as unknown[],
  audit: [] as unknown[],
  addCalls: [] as unknown[],
  addThrows: null as null | string,
  leagueSettings: {} as unknown,
}))

vi.mock('@/lib/prisma', () => {
  const roster = {
    findFirst: vi.fn(async ({ where }: { where: { id?: string } }) => (h.rosterRow && (!where.id || where.id === h.rosterRow.id) ? h.rosterRow : null)),
    update: vi.fn(async ({ where, data }: { where: { id: string }; data: { playerData: unknown } }) => {
      h.updates.push({ id: where.id, playerData: data.playerData })
      return {}
    }),
  }
  const league = {
    findUnique: vi.fn(async () => ({ settings: h.leagueSettings })),
    update: vi.fn(async ({ data }: { data: { settings: unknown } }) => { h.leagueSettings = data.settings; return {} }),
  }
  const prisma = {
    leagueTeam: { findFirst: vi.fn(async () => h.team) },
    roster,
    redraftRosterPlayer: { findMany: vi.fn(async () => []) },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn({ roster, league })),
  }
  return { prisma }
})
vi.mock('@/lib/waiver-wire/leagueWaiverLock', () => ({
  WAIVER_RUN_IN_PROGRESS_MESSAGE: 'A waiver run is in progress.',
  withLeagueWaiverLock: vi.fn(async (_l: string, _label: string, fn: () => Promise<unknown>) => ({ ran: true, value: await fn() })),
}))
vi.mock('@/lib/league-runtime/reconcileRosterRedraftLinks', () => ({ ensureSeasonRosterLinksBeforeMove: vi.fn(async () => undefined) }))
vi.mock('@/lib/league-runtime/redraftRosterMoveSync', () => ({
  applyRedraftRosterMoves: vi.fn(async (_tx: unknown, input: unknown) => { h.redraftMoves.push(input); return { written: 1 } }),
}))
vi.mock('@/lib/league/commissioner-roster-lock', () => ({ isCommissionerRosterLocked: vi.fn(async () => h.locked) }))
vi.mock('@/server/services/auditService', () => ({ logAction: vi.fn(async (row: unknown) => { h.audit.push(row); return { id: 'a1' } }) }))
vi.mock('@/lib/waiver-wire/free-agent-service', () => ({
  executeImmediateAddDrop: vi.fn(async (...args: unknown[]) => {
    h.addCalls.push(args)
    if (h.addThrows) throw new Error(h.addThrows)
    return { ok: true, rosterPlayerIds: ['p1', 'p9'] }
  }),
}))

import { commissionerAddPlayer, commissionerDropPlayer, resolveTeamRoster } from '@/lib/commissioner/commissionerRosterMoves'

beforeEach(() => {
  h.team = { externalId: 'r1', claimedByUserId: 'u2', platformUserId: 'u2', teamName: 'Blitz' }
  h.rosterRow = { id: 'r1', playerData: ['p1', 'p2'] }
  h.locked = false
  h.updates = []
  h.redraftMoves = []
  h.audit = []
  h.addCalls = []
  h.addThrows = null
  h.leagueSettings = { other: 1 }
})

describe('resolveTeamRoster', () => {
  it('a native team plays with the roster its external id names', async () => {
    expect(await resolveTeamRoster('L1', 't1')).toEqual({ id: 'r1', teamName: 'Blitz' })
  })
  it('no team, no roster', async () => {
    h.team = null
    expect(await resolveTeamRoster('L1', 't1')).toBeNull()
  })
})

describe('commissionerAddPlayer', () => {
  it('adds through the manager’s instant add for that team’s roster, and audits it', async () => {
    const out = await commissionerAddPlayer({ leagueId: 'L1', teamId: 't1', actorUserId: 'boss', addPlayerId: 'p9' })
    expect(out).toEqual({ ok: true, rosterPlayerIds: ['p1', 'p9'] })
    expect(h.addCalls).toEqual([['L1', 'r1', { addPlayerId: 'p9', dropPlayerId: null }]])
    expect(h.audit).toEqual([expect.objectContaining({ actionType: 'commissioner_add_player', userId: 'boss', entityId: 'r1' })])
  })
  it('a legality refusal comes back in its own words, and nothing is audited', async () => {
    h.addThrows = 'You cannot add this player because your roster is already at the limit. Choose a player to drop.'
    const out = await commissionerAddPlayer({ leagueId: 'L1', teamId: 't1', actorUserId: 'boss', addPlayerId: 'p9' })
    expect(out).toEqual({ ok: false, status: 409, error: h.addThrows })
    expect(h.audit).toEqual([])
  })
})

describe('commissionerDropPlayer', () => {
  it('drops from BOTH roster stores under the league lock, and audits it', async () => {
    const out = await commissionerDropPlayer({ leagueId: 'L1', teamId: 't1', actorUserId: 'boss', dropPlayerId: 'p2' })
    expect(out).toMatchObject({ ok: true })
    expect(h.updates).toHaveLength(1)
    expect(h.updates[0]!.id).toBe('r1')
    expect(JSON.stringify(h.updates[0]!.playerData)).not.toContain('p2')
    expect(h.redraftMoves).toEqual([expect.objectContaining({ leagueId: 'L1', moves: [{ playerId: 'p2', fromRosterId: 'r1', toRosterId: null }] })])
    expect(h.audit).toEqual([expect.objectContaining({ actionType: 'commissioner_drop_player' })])
  })
  it('puts the dropped player on waivers like any drop: a release recorded on the league, its other settings kept', async () => {
    await commissionerDropPlayer({ leagueId: 'L1', teamId: 't1', actorUserId: 'boss', dropPlayerId: 'p2' })
    const s = h.leagueSettings as Record<string, unknown>
    expect(s.other).toBe(1)
    expect(s.commissioner_drop_releases).toEqual([{ playerId: 'p2', rosterId: 'r1', at: expect.any(String) }])
  })
  it('refuses a player who is not on the roster, writing nothing', async () => {
    const out = await commissionerDropPlayer({ leagueId: 'L1', teamId: 't1', actorUserId: 'boss', dropPlayerId: 'p7' })
    expect(out).toEqual({ ok: false, status: 409, error: 'That player is not on this roster.' })
    expect(h.updates).toEqual([])
    expect(h.redraftMoves).toEqual([])
    expect(h.audit).toEqual([])
  })
  it('refuses a roster the commissioner locked', async () => {
    h.locked = true
    const out = await commissionerDropPlayer({ leagueId: 'L1', teamId: 't1', actorUserId: 'boss', dropPlayerId: 'p2' })
    expect(out).toEqual({ ok: false, status: 409, error: 'This roster is locked. Unlock it first.' })
    expect(h.updates).toEqual([])
  })
  it('refuses an unknown team', async () => {
    h.team = null
    expect(await commissionerDropPlayer({ leagueId: 'L1', teamId: 'tX', actorUserId: 'boss', dropPlayerId: 'p2' })).toEqual({ ok: false, status: 404, error: 'Team not found.' })
  })
})

describe('team badges', () => {
  it('use word initials so numbered teams are told apart', async () => {
    const { teamInitials } = await import('@/components/league-settings/hub/CommissionerMemberTools')
    expect(teamInitials('Team 4')).toBe('T4')
    expect(teamInitials('Blitz Brigade')).toBe('BB')
    expect(teamInitials('TheCiege24')).toBe('TH')
  })
})
