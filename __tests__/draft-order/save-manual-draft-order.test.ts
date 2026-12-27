import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  league: { leagueSize: 3 } as { leagueSize: number } | null,
  settings: null as { draftOrderLocked: boolean } | null,
  session: null as Record<string, unknown> | null,
  teams: [] as Array<Record<string, unknown>>,
  rosters: [] as Array<{ id: string; platformUserId: string }>,
  sessionUpdate: vi.fn(),
  settingsUpsert: vi.fn(),
  mode: 'manual' as string,
  setMode: vi.fn(),
}))
vi.mock('@/lib/prisma', () => {
  const prisma: any = {
    league: { findUnique: async () => m.league },
    leagueSettings: { findUnique: async () => m.settings, upsert: m.settingsUpsert },
    draftSession: { findFirst: async () => m.session, updateMany: m.sessionUpdate },
    leagueTeam: { findMany: async () => m.teams },
    roster: { findMany: async () => m.rosters },
  }
  prisma.$transaction = async (run: (tx: unknown) => unknown) => run(prisma)
  return { prisma }
})
vi.mock('@/lib/draft-lottery/lotteryConfigStorage', () => ({
  getDraftOrderModeAndLotteryConfig: async () => ({ draftOrderMode: m.mode }),
  setDraftOrderModeAndLotteryConfig: m.setMode,
}))
vi.mock('@/lib/draft-room/commissionerDraftActions', () => ({ SLEEPER_MIRRORED_DRAFT_CODE: 'SLEEPER_MIRRORED_DRAFT', SLEEPER_MIRRORED_DRAFT_ERROR: 'This draft runs on Sleeper.' }))

import { saveManualDraftOrder } from '@/lib/draft-order/saveManualDraftOrder'

const team = (n: number, over: Record<string, unknown> = {}) => ({ id: `t${n}`, externalId: `r${n}`, claimedByUserId: null, platformUserId: null, teamName: `Team ${n}`, ownerName: `Owner ${n}`, avatarUrl: null, ...over })
const seats = (...ids: string[]) => ids.map((rosterId, i) => ({ slot: i + 1, rosterId, displayName: rosterId }))
const save = (...ids: string[]) => saveManualDraftOrder('L', 'commish', ids)
const wrote = () => m.sessionUpdate.mock.calls.length + m.settingsUpsert.mock.calls.length

beforeEach(() => {
  vi.clearAllMocks()
  m.league = { leagueSize: 3 }
  m.settings = null
  m.mode = 'manual'
  m.teams = [team(1), team(2), team(3)]
  m.rosters = [1, 2, 3].map((n) => ({ id: `r${n}`, platformUserId: `u${n}` }))
  m.session = { id: 'ds', status: 'pre_draft', version: 4, teamCount: 3, slotOrder: seats('r1', 'r2', 'r3'), sleeperDraftId: null }
  m.sessionUpdate.mockResolvedValue({ count: 1 })
  m.settingsUpsert.mockResolvedValue({})
})

describe('saving an order set by hand', () => {
  it('writes the draft board and the saved order together, and says who picks where', async () => {
    const out = await save('t3', 't1', 't2')
    expect(out).toMatchObject({ ok: true, changed: true, chatMessage: '📋 The commissioner set the draft order:\n1. Team 3\n2. Team 1\n3. Team 2' })
    const write = m.sessionUpdate.mock.calls[0]![0]
    expect(write.data.slotOrder.map((s: any) => [s.slot, s.rosterId])).toEqual([[1, 'r3'], [2, 'r1'], [3, 'r2']])
    // Only onto the draft as it was read: not one that has just started, or that someone else has just changed.
    expect(write.where).toEqual({ id: 'ds', version: 4, status: 'pre_draft' })
    expect(write.data.version).toEqual({ increment: 1 })
    const saved = m.settingsUpsert.mock.calls[0]![0]
    for (const side of [saved.create, saved.update]) {
      expect(side).toMatchObject({ draftOrderMethod: 'manual', updatedBy: 'commish' })
      expect(side.draftOrderSlots.map((s: any) => [s.slot, s.ownerId])).toEqual([[1, 't3'], [2, 't1'], [3, 't2']])
    }
  })

  it('works before a draft board exists: the board built later reads the saved order', async () => {
    m.session = null
    expect(await save('t2', 't1', 't3')).toMatchObject({ ok: true, changed: true })
    expect(m.sessionUpdate).not.toHaveBeenCalled()
    expect(m.settingsUpsert.mock.calls[0]![0].create.draftOrderSlots.map((s: any) => s.ownerId)).toEqual(['t2', 't1', 't3'])
  })

  it('an imported league’s teams are matched to their rosters by manager', async () => {
    m.teams = [team(1, { externalId: '7', claimedByUserId: 'u1' }), team(2, { externalId: '8', platformUserId: 'u2' }), team(3)]
    expect(await save('t2', 't1', 't3')).toMatchObject({ ok: true })
    expect(m.sessionUpdate.mock.calls[0]![0].data.slotOrder.map((s: any) => s.rosterId)).toEqual(['r2', 'r1', 'r3'])
  })

  it('an open seat keeps its number, on the board and in the saved order', async () => {
    m.league = { leagueSize: 4 }
    m.session = { ...m.session!, teamCount: 4, slotOrder: seats('r1', 'placeholder-2', 'r2', 'r3') }
    await save('t3', 't2', 't1')
    expect(m.sessionUpdate.mock.calls[0]![0].data.slotOrder.map((s: any) => s.rosterId)).toEqual(['r3', 'placeholder-2', 'r2', 'r1'])
    expect(m.settingsUpsert.mock.calls[0]![0].update.draftOrderSlots.map((s: any) => [s.slot, s.ownerId])).toEqual([[1, 't3'], [3, 't2'], [4, 't1']])
  })

  it('the same order again: kept as the commissioner’s own, with no new board and nothing to announce', async () => {
    expect(await save('t1', 't2', 't3')).toMatchObject({ ok: true, changed: false })
    expect(m.sessionUpdate).not.toHaveBeenCalled()
    expect(m.settingsUpsert).toHaveBeenCalledTimes(1)
  })

  it('turns the lottery off, which would have drawn over it, and leaves any other method alone', async () => {
    m.mode = 'weighted_lottery'
    await save('t2', 't1', 't3')
    expect(m.setMode).toHaveBeenCalledWith('L', { draftOrderMode: 'manual' })
    m.setMode.mockClear()
    m.mode = 'randomize'
    await save('t2', 't1', 't3')
    expect(m.setMode).not.toHaveBeenCalled()
  })
})

describe('refused, with nothing written', () => {
  it.each([
    ['the order is locked', () => { m.settings = { draftOrderLocked: true } }, 'DRAFT_ORDER_LOCKED'],
    ['the draft runs on Sleeper', () => { m.session!.sleeperDraftId = 's1' }, 'SLEEPER_MIRRORED_DRAFT'],
    ['the draft has started', () => { m.session!.status = 'in_progress' }, 'DRAFT_STARTED'],
    ['the draft is paused', () => { m.session!.status = 'paused' }, 'DRAFT_STARTED'],
    ['the draft is over', () => { m.session!.status = 'completed' }, 'DRAFT_STARTED'],
    ['a team joined since the page was opened', () => { m.teams.push(team(4)) }, 'TEAMS_CHANGED'],
    ['a team left since the page was opened', () => { m.teams.pop() }, 'TEAMS_CHANGED'],
    ['a team has no roster', () => { m.rosters.pop() }, 'TEAM_HAS_NO_ROSTER'],
    ['the draft has fewer places than teams', () => { m.session = { ...m.session!, teamCount: 2, slotOrder: [] } }, 'TOO_MANY_TEAMS'],
  ])('%s', async (_why, given, code) => {
    given()
    expect(await save('t3', 't2', 't1')).toMatchObject({ ok: false, status: 409, code })
    expect(wrote()).toBe(0)
  })

  it('a team listed twice, or one from another league', async () => {
    expect(await save('t1', 't1', 't2')).toMatchObject({ ok: false, code: 'TEAMS_CHANGED' })
    expect(await save('t1', 't2', 'elsewhere')).toMatchObject({ ok: false, code: 'TEAMS_CHANGED' })
    expect(wrote()).toBe(0)
  })

  it('🛑 the draft started while the order was being saved: neither the board nor the saved order changes', async () => {
    m.sessionUpdate.mockResolvedValueOnce({ count: 0 })
    expect(await save('t3', 't2', 't1')).toMatchObject({ ok: false, status: 409, code: 'DRAFT_CHANGED' })
    expect(m.settingsUpsert).not.toHaveBeenCalled()
  })

  it('a league that is not there', async () => {
    m.league = null
    expect(await save('t1', 't2', 't3')).toMatchObject({ ok: false, status: 404 })
  })
})
