// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  assignments: vi.fn(),
  grant: vi.fn(),
  bindings: vi.fn(),
  completion: vi.fn(),
  messages: vi.fn(),
  pending: vi.fn(),
  receipts: vi.fn(),
  report: vi.fn(),
  writeReceipts: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRaw: db.pending,
    $transaction: (run: (tx: unknown) => unknown) => run({
      tournamentAuditLog: { findFirst: db.report, findMany: db.receipts, upsert: db.completion, createMany: db.writeReceipts },
      tournamentLeague: { findMany: db.bindings },
      tournamentShellGrant: { findUnique: db.grant },
      leagueChatMessage: { createMany: db.messages },
    }),
  },
}))
vi.mock('@/lib/tournament/seasonRoomStaff', () => ({ seasonRoomAssignments: db.assignments }))
vi.mock('@/lib/tournament/seasonRounds', () => ({ lockSeasonShell: async () => ({ commissionerId: 'owner' }) }))
vi.mock('@/lib/tournament/seasonReportPublication', () => ({ SEASON_REPORT_PUBLISHED: 'season_standings_report_published' }))

import { deliverPendingSeasonReports, deliverSeasonReport } from '@/lib/tournament/seasonReportChat'

const time = new Date('2026-11-14T12:00:00Z')
const leagues = [
  { id: 'a', key: 'key-a', name: 'Alpha', division: 'Black' },
  { id: 'b', key: 'key-b', name: 'Beta', division: 'Black' },
  { id: 'c', key: 'key-c', name: 'Gamma', division: 'Gold' },
]
const binding = (league: typeof leagues[number]) => ({ leagueId: league.id, slug: league.key, league: { userId: 'owner' } })

beforeEach(() => {
  vi.clearAllMocks()
  db.pending.mockResolvedValue([{ id: 'report', tournamentId: 'tournament' }])
  db.receipts.mockResolvedValue([])
  db.bindings.mockResolvedValue(leagues.map(binding))
  db.report.mockResolvedValue({
    id: 'report',
    targetId: 'round',
    data: {
      schemaVersion: 1, stage: 1, period: 8, revision: 1, status: 'final', tournamentName: 'Cup', leagues,
      rows: [
        { leagueId: 'a', manager: 'Alex', weekPoints: 99, standing: 'Bubble', reason: 'One place below the league berth' },
        { leagueId: 'b', manager: 'Blair', weekPoints: 120, standing: 'In' },
        { leagueId: 'c', manager: 'Casey', weekPoints: 300, standing: 'In' },
      ],
    },
  })
})

describe('native Tournament chat delivery', () => {
  it('includes the division period leaders and each league’s own bubble teams', async () => {
    expect(await deliverSeasonReport('tournament', 'report', { scope: 'stage' }, time)).toMatchObject({ posted: 3, unavailable: 0 })
    const messages = db.messages.mock.calls[0]![0].data
    expect(messages[0].message).toContain('Division leaders · Blair 120')
    expect(messages[0].message).toContain('On the bubble · Alex: One place below the league berth')
    expect(messages[0].message).not.toContain('Casey')
    expect(messages[2].message).toContain('Division leaders · Casey 300')
    expect(db.completion).toHaveBeenCalledOnce()
  })

  it('names the managers who switched advancement status in every corrected weekly update', async () => {
    const previous = await db.report()
    const priorRows = [
      { entrantId: 'one', leagueId: 'a', manager: 'Alex', weekPoints: 99, standing: 'Eliminated' },
      { entrantId: 'two', leagueId: 'b', manager: 'Blair', weekPoints: 120, standing: 'Advanced' },
      { entrantId: 'three', leagueId: 'c', manager: 'Casey', weekPoints: 300, standing: 'Advanced' },
    ]
    db.report.mockResolvedValueOnce({ ...previous, data: { ...previous.data, previousId: 'previous',
      revision: 2, status: 'corrected', official: true,
      rows: [{ ...priorRows[0], standing: 'Advanced' }, { ...priorRows[1], standing: 'Eliminated' }, priorRows[2]],
    } }).mockResolvedValueOnce({ data: { ...previous.data, rows: priorRows } })

    expect(await deliverPendingSeasonReports(time)).toEqual({ posted: 3, errors: [] })
    expect(db.report).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'previous', tournamentId: 'tournament', targetId: 'round' }),
    }))
    for (const { message } of db.messages.mock.calls[0]![0].data) {
      expect(message).toContain('Advanced after correction · Alex\nEliminated after correction · Blair')
      expect(message).not.toContain('Advanced after correction · Casey')
    }
  })

  it('holds provisional standings until the report is final', async () => {
    const complete = await db.report()
    db.report.mockResolvedValueOnce({ ...complete, data: { ...complete.data, status: 'provisional' } })
    await expect(deliverSeasonReport('tournament', 'report', { scope: 'stage' }, time)).resolves.toMatchObject({ ok: false, status: 409 })
    expect(db.messages).not.toHaveBeenCalled()
    expect(db.completion).not.toHaveBeenCalled()
  })

  it('only lets a room co-commissioner retry delivery for the assigned league', async () => {
    db.grant.mockResolvedValue(null)
    db.assignments.mockResolvedValue(new Map([['key-a', { userId: 'helper', username: 'helper' }]]))
    expect(await deliverSeasonReport('tournament', 'report', { scope: 'stage' }, time, 'helper')).toMatchObject({ ok: false, status: 404 })
    expect(await deliverSeasonReport('tournament', 'report', { scope: 'league', target: 'b' }, time, 'helper')).toMatchObject({ ok: false, status: 404 })
    expect(await deliverSeasonReport('tournament', 'report', { scope: 'league', target: 'a' }, time, 'helper')).toMatchObject({ ok: true, posted: 1 })
    expect(db.completion).not.toHaveBeenCalled()
  })

  it('keeps incomplete delivery pending and retries only the newly reachable league', async () => {
    db.bindings.mockResolvedValueOnce([binding(leagues[0]!), binding(leagues[2]!)])
    expect(await deliverPendingSeasonReports(time)).toEqual({ posted: 2, errors: ['report report chat delivery will retry.'] })
    expect(db.completion).not.toHaveBeenCalled()
    const receipts = db.writeReceipts.mock.calls[0]![0].data.map(({ id }: { id: string }) => ({ id }))
    db.receipts.mockResolvedValueOnce(receipts)
    expect(await deliverPendingSeasonReports(time)).toEqual({ posted: 1, errors: [] })
    expect(db.messages.mock.calls[1]![0].data).toEqual([expect.objectContaining({ leagueId: 'b' })])
    expect(db.completion).toHaveBeenCalledOnce()
  })
})
