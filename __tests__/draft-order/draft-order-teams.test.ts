import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ teams: [] as Array<Record<string, unknown>>, rosters: [] as Array<{ id: string; platformUserId: string }>, rosterRead: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { leagueTeam: { findMany: async () => m.teams }, roster: { findMany: async () => { m.rosterRead(); return m.rosters } } } }))
import { loadDraftOrderTeams } from '@/lib/draft-order/draftOrderTeams'

const team = (n: number, over: Record<string, unknown> = {}) => ({ id: `t${n}`, externalId: `r${n}`, claimedByUserId: null, platformUserId: null, teamName: `Team ${n}`, ownerName: null, avatarUrl: null, ...over })
const board = (status: string, ...ids: string[]) => ({ status, slotOrder: ids.map((rosterId, i) => ({ slot: i + 1, rosterId, displayName: rosterId })) })
const listed = async (...args: Parameters<typeof loadDraftOrderTeams>) => (await loadDraftOrderTeams(...args)).map((s) => s.teamId)

beforeEach(() => { m.teams = [team(1), team(2), team(3)]; m.rosters = []; m.rosterRead.mockClear() })

describe('the draft order the settings screen lists', () => {
  it('🛑 is the board’s own order, even when another one is saved', async () => {
    const saved = [{ slot: 1, ownerId: 't2' }, { slot: 2, ownerId: 't1' }, { slot: 3, ownerId: 't3' }]
    expect(await listed('L', saved, 3, board('pre_draft', 'r3', 'r1', 'r2'))).toEqual(['t3', 't1', 't2'])
    // A native league needs no roster read to match a seat to its team.
    expect(m.rosterRead).not.toHaveBeenCalled()
  })

  it('without a board, is the saved order, whether it names teams or rosters', async () => {
    expect(await listed('L', [{ slot: 2, ownerId: 't1' }, { slot: 1, ownerId: 't3' }], 3, null)).toEqual(['t3', 't1', 't2'])
    expect(await listed('L', [{ slot: 1, ownerId: 'r2' }, { slot: 2, ownerId: 'r1' }], 3, null)).toEqual(['t2', 't1', 't3'])
  })

  it('without either, is the teams, then empty seats up to the league size', async () => {
    const rows = await loadDraftOrderTeams('L', null, 5, null)
    expect(rows.map((r) => r.teamId)).toEqual(['t1', 't2', 't3', null, null])
    expect(rows.map((r) => r.position)).toEqual([1, 2, 3, 4, 5])
    expect(rows.map((r) => r.isEmpty)).toEqual([false, false, false, true, true])
  })

  it('an imported league’s seats are matched to its teams by manager', async () => {
    m.teams = [team(1, { externalId: '7', claimedByUserId: 'u1' }), team(2, { externalId: '8', platformUserId: 'u2' })]
    m.rosters = [{ id: 'ra', platformUserId: 'u1' }, { id: 'rb', platformUserId: 'u2' }]
    expect(await listed('L', null, 2, board('pre_draft', 'rb', 'ra'))).toEqual(['t2', 't1'])
  })

  it('an open seat keeps its number, and a team that has joined since takes it', async () => {
    m.teams = [team(1), team(2)]
    expect(await listed('L', null, 3, board('pre_draft', 'r2', 'placeholder-2', 'r1'))).toEqual(['t2', null, 't1'])
    m.teams = [team(1), team(2), team(3)]
    expect(await listed('L', null, 3, board('pre_draft', 'r2', 'placeholder-2', 'r1'))).toEqual(['t2', 't3', 't1'])
  })

  it('every team is listed once, whatever the board says', async () => {
    for (const ids of [['r1', 'r1', 'r2'], ['r1'], ['nobody', 'r2', 'r1'], ['x', 'y', 'z']]) {
      const out = (await listed('L', null, 3, board('pre_draft', ...ids))).filter(Boolean)
      expect([...out].sort()).toEqual(['t1', 't2', 't3'])
    }
  })
})
