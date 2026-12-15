import { beforeEach, describe, expect, it, vi } from 'vitest'
import { completedReceipts, productivity, readTimings, trackerWork, type EventRow } from '@/lib/commissioner-hub/productivity'
import { readProductivity } from '@/lib/commissioner-hub/productivityService'
import { GET } from '@/app/api/core/commissioner-productivity/route'

const mock = vi.hoisted(() => ({
  access: vi.fn(), session: vi.fn(), league: vi.fn(), audit: vi.fn(), automation: vi.fn(), picks: vi.fn(), tasks: vi.fn(),
}))
vi.mock('next-auth', () => ({ getServerSession: mock.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct: mock.access }))
vi.mock('@/lib/commissioner-workspace/taskStore', () => ({ readLeagueTasks: mock.tasks }))
vi.mock('@/lib/prisma', () => ({ prisma: {
  league: { findUnique: mock.league }, automationAuditLog: { findMany: mock.automation },
  leagueAuditLog: { findMany: mock.audit }, draftPick: { findMany: mock.picks },
} }))

const start = new Date('2026-12-14T00:00:00Z')
const now = new Date('2026-12-15T16:00:00Z')
const row: EventRow = { id: 'a', source: 'automation', action: 'auto_bench_bye.applied',
  createdAt: start, entityId: 'team', metadata: { week: 15, bid: 'private' }, jobId: 'run' }
const pick = { id: 'p', sessionId: 'draft', overall: 9, createdAt: start }
const task = { id: 't', title: 'Review', sourceKey: 'weekly:a', dueAt: null, resolvedAt: start,
  autoResolvedAt: null, status: 'completed' }

describe('weekly evidence', () => {
  it('keeps separate teams and drafts, collapsing retries and duplicate picks', () => {
    const receipts = completedReceipts([row, { ...row, id: 'retry' }, { ...row, id: 'b', entityId: 'next' }],
      [pick, { ...pick, id: 'repeat' }, { ...pick, sessionId: 'later', id: 'q' }], new Set())
    expect(receipts.map(r => r.id)).toEqual(['a', 'b', 'p', 'q'])
    expect(receipts[0].week).toBe(15)
    expect(JSON.stringify(receipts)).not.toContain('private')
  })
  it('matches snapshots across logs and removes every copy after undo', () => {
    const first = { ...row, metadata: { undo: { afterHash: 'hash', season: 2026, week: 14 } } }
    const second = { ...first, id: 'second', source: 'league' as const, jobId: null }
    expect(completedReceipts([first, second], [], new Set())).toHaveLength(1)
    expect(completedReceipts([first, second], [], new Set(['a']))).toEqual([])
  })
  it('omits manual strikes, simulations, failed attempts and unrecognized actions', () => {
    const metadata = [{ dryRun: true }, { preview: true }, { success: false }, { skipped: true },
      { status: 'failed' }, { status: 'retry' }, { status: 'pending' }]
    expect(completedReceipts([...metadata.map(m => ({ ...row, metadata: m })),
      { ...row, action: 'integrity.tanking_strike' }, { ...row, action: 'unrelated' },
      { ...row, action: 'constructor' }], [], new Set())).toEqual([])
  })
  it('counts only manually completed tracker rows within the half-open week, keeping open work current', () => {
    const result = trackerWork([task, task, { ...task, sourceKey: 'weekly:end', resolvedAt: now },
      { ...task, sourceKey: 'weekly:auto', autoResolvedAt: start }, { ...task, sourceKey: 'other' },
      { ...task, sourceKey: 'operational:b', status: 'waiting_on_manager', resolvedAt: null },
      { ...task, sourceKey: 'weekly:archive', status: 'archived' }], start, now)
    expect(result.completed).toEqual([{ title: task.title, at: start.toISOString(), id: 't' }])
    expect(result.pending).toEqual([{ title: task.title, status: 'waiting_on_manager', due: null }])
  })
  it('estimates only measured categories from paired observations, including zero and negative differences', () => {
    const receipts = completedReceipts([row], [pick, { ...pick, id: 'second', overall: 10 }], new Set())
    expect(productivity(receipts, [])).toMatchObject({ covered: 0, seconds: null })
    const sample = { kind: 'autoPicks', manual: 60, review: 30 }
    const valid = readTimings([sample, { ...sample, manual: 90, review: 0 }, null,
      { ...sample, manual: 0 }, { ...sample, review: -1 }, { ...sample, kind: 'other' }, { ...sample, manual: Infinity }])
    expect(valid).toHaveLength(2)
    expect(productivity(receipts, valid)).toMatchObject({ covered: 2, seconds: 120 })
    for (const review of [60, 80]) {
      expect(productivity(receipts, readTimings([{ ...sample, review }])).seconds).toBe((60 - review) * 2)
    }
  })
})

describe('commissioner productivity report', () => {
  const request = (params = 'league=L') => GET(new Request('https://example.test/?' + params))
  beforeEach(() => {
    vi.resetAllMocks()
    mock.session.mockResolvedValue({ user: { id: 'u' } })
    mock.access.mockResolvedValue(true)
    mock.league.mockResolvedValue({ name: 'League', platform: 'manual', settings: {} })
    for (const fn of [mock.audit, mock.automation, mock.tasks, mock.picks]) fn.mockResolvedValue([])
  })
  it('requires a session, a league and a valid week', async () => {
    mock.session.mockResolvedValueOnce(null)
    expect((await request()).status).toBe(401)
    expect((await request('')).status).toBe(400)
    expect((await request('league=L&period=year')).status).toBe(400)
    expect(mock.access).not.toHaveBeenCalled()
  })
  it('rejects non-commissioners and shadow leagues before fetching activity', async () => {
    mock.access.mockResolvedValueOnce(false)
    expect((await request()).status).toBe(403)
    expect(mock.access).toHaveBeenCalledWith('L', 'u', 'view')
    mock.league.mockResolvedValueOnce({ platform: 'sleeper', settings: {} })
    expect((await request()).status).toBe(403)
    expect(mock.tasks).not.toHaveBeenCalled()
    expect(mock.automation).not.toHaveBeenCalled()
  })
  it('scopes every read to the league, checks later reversals and starts weeks on Monday UTC', async () => {
    mock.automation.mockResolvedValueOnce([row])
    mock.audit.mockResolvedValueOnce([]).mockResolvedValueOnce([{ entityId: row.id }])
    const current = await readProductivity('L', 'u', false, now)
    expect(current).toMatchObject({ receipts: [], start: start.toISOString(), end: now.toISOString() })
    const createdAt = { gte: start, lt: now }
    for (const fn of [mock.audit, mock.automation]) expect(fn.mock.calls[0][0].where).toMatchObject({ leagueId: 'L', createdAt })
    expect(mock.picks.mock.calls[0][0].where).toEqual({ session: { leagueId: 'L' }, source: 'auto', createdAt })
    expect(mock.tasks).toHaveBeenCalledWith('L')
    expect(mock.audit.mock.calls[1][0].where).toEqual({ leagueId: 'L', actionType: 'automatic_lineup_change.undone', entityId: { in: ['a'] } })
    const last = await readProductivity('L', 'u', true, now)
    expect(last).toMatchObject({ start: '2026-12-07T00:00:00.000Z', end: start.toISOString(), scope: current!.scope })
    expect((await readProductivity('L', 'v', false, now))!.scope).not.toBe(current!.scope)
    expect((await readProductivity('M', 'u', false, now))!.scope).not.toBe(current!.scope)
  })
  it('returns private receipts without exposing metadata or user identifiers', async () => {
    mock.automation.mockResolvedValueOnce([row])
    const res = await request('league=L&period=previous')
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const data = await res.json()
    expect(data).toMatchObject({ leagueId: 'L', previous: true, receipts: [{ id: 'a', kind: 'byesBenched' }] })
    expect(data).not.toHaveProperty('userId')
    expect(data.receipts[0]).not.toHaveProperty('metadata')
  })
})
