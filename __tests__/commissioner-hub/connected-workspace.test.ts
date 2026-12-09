import { describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  allowed: vi.fn(async (leagueId: string, _userId?: string, scope?: string) => leagueId !== 'private' && (leagueId !== 'college' || scope !== 'league')),
  update: vi.fn(async () => ({ count: 1 })),
  audit: vi.fn(),
  workbookLeagues: vi.fn(),
  workbookUpdate: vi.fn(),
  signals: vi.fn(async (_leagues: unknown) => ({
    partial: false,
    byLeague: new Map([['exile', {
      tradeFlags: [{ id: 'flag', severity: 'high', summary: 'Review the transfers.' }],
      tradesAwaitingReview: 0, overdueWaiverClaims: 0,
    }]]),
  })),
}))
vi.mock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct: h.allowed }))
vi.mock('@/lib/core-app/commissioner/signalReads', () => ({ readReviewSignals: h.signals }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: {
      findUnique: async () => ({ name: 'Main', userId: 'owner', settings: { commissionerSharedWorkbook: 'league-sheet_1' } }),
      findMany: async ({ where }: { where: { id?: { in: string[] } } }) => {
        if (!where.id) return [{ id: 'main' }, { id: 'rtg' }]
        return where.id.in.map((id) => ({ id, name: id.toUpperCase(), sport: 'NFL', platform: 'allfantasy' }))
      },
    },
    survivorExileLeague: { findFirst: async () => ({ mainLeagueId: 'main', exileLeagueId: 'exile' }) },
    tournamentLeague: { findUnique: async () => ({ tournamentId: 'tournament' }), findMany: async () => [{ leagueId: 'main' }, { leagueId: 'private' }] },
    legacyTournamentLeague: { findUnique: async () => null },
    zombieLeague: { findUnique: async () => null },
    commissionerNetworkMember: { findFirst: async () => ({ network: { name: 'Devy and C2C', members: [{ leagueId: 'main' }, { leagueId: 'college' }] } }) },
    commissionerWorkspaceTask: { findMany: async () => [{ id: 'task', leagueId: 'exile', title: 'Review cut', priority: 'standard' }, { id: 'college-task', leagueId: 'college', title: 'Review prospect', priority: 'standard' }] },
    $transaction: async (fn: (tx: unknown) => unknown) => fn({
      commissionerWorkspaceTask: { updateMany: h.update }, leagueAuditLog: { create: h.audit },
      $queryRaw: async () => [],
      league: { findUnique: async () => (await h.workbookLeagues())[0], findMany: h.workbookLeagues, update: h.workbookUpdate },
    }),
  },
}))

import { completeConnectedTask, parseWorkbook, readConnectedWorkspace, saveWorkbook } from '@/lib/core-app/commissioner/connectedWorkspace'

describe('connected commissioner workspace permissions', () => {
  it('groups authorized Survivor, workbook, and Devy/C2C leagues while filtering private leagues before queue reads', async () => {
    const view = (await readConnectedWorkspace('main', 'owner'))!
    expect(view.groups.map((g) => [g.key, g.members.map((member) => member.id)])).toEqual([
      ['survivor', ['main', 'exile']], ['network', ['main', 'college']], ['workbook', ['main', 'rtg']],
    ])
    const called = h.signals.mock.calls[0][0] as Array<{ id: string }>
    expect(called.map((entry) => entry.id)).not.toContain('private')
    expect(view.queue.find((row) => row.id === 'flag')).toMatchObject({ leagueId: 'exile', href: '/league/exile/commissioner/integrity?flag=flag' })
  })
  it('completes a linked task only with write access in the target league', async () => {
    expect(await completeConnectedTask('main', 'owner', 'college-task')).toBe(false)
    expect(await completeConnectedTask('main', 'owner', 'task')).toBe(true)
    expect(h.update).toHaveBeenCalledTimes(1)
    expect(h.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'task', leagueId: 'exile', status: 'open' } }))
  })
  it('saves one connection for a league-wide pair and preserves independently connected books', async () => {
    const row = (id: string, otherLeagueId: string, role: string, workbook?: string) => ({
      id, userId: 'owner',
      settings: {
        collegeProPair: { role, otherLeagueId, linkedByUserId: 'owner' },
        ...(workbook ? { commissionerSharedWorkbook: workbook } : {}),
      },
    })
    const pro = row('pro', 'college', 'pro')
    const college = row('college', 'pro', 'college')
    h.workbookUpdate.mockClear()
    h.workbookLeagues.mockResolvedValue([pro, college])
    expect(await saveWorkbook('pro', 'owner', 'shared-book_1')).toEqual({ ok: true })
    expect(h.workbookUpdate.mock.calls.map(([input]) => input.where.id)).toEqual(['pro', 'college'])
    expect(h.workbookUpdate.mock.calls.map(([input]) => input.data.settings.commissionerSharedWorkbook)).toEqual(['shared-book_1', 'shared-book_1'])

    h.workbookUpdate.mockClear()
    h.workbookLeagues.mockResolvedValue([pro, row('college', 'pro', 'college', 'another-book_1')])
    expect(await saveWorkbook('pro', 'owner', 'shared-book_1')).toEqual({ ok: true })
    expect(h.workbookUpdate.mock.calls.map(([input]) => input.where.id)).toEqual(['pro'])
  })
  it('validates a workbook reference without opening the spreadsheet', () => {
    expect(parseWorkbook('https://docs.google.com/spreadsheets/d/league-sheet_1/edit?gid=0')).toBe('league-sheet_1')
    expect(parseWorkbook('https://docs.google.com.evil.test/spreadsheets/d/league-sheet_1/edit')).toBeNull()
    expect(parseWorkbook('not valid')).toBeNull()
  })
})
