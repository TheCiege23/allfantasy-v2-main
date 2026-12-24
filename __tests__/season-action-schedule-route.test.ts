// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { ReviewRequired } from '@/lib/specialty-automation/seasonActions'
import { DELETE, GET, POST } from '@/app/api/leagues/[leagueId]/specialty-automation/schedule/route'

const h = vi.hoisted(() => ({ choices: vi.fn(), check: vi.fn(), session: vi.fn(), access: vi.fn(), create: vi.fn(), list: vi.fn(), cancel: vi.fn() }))
vi.mock('@/lib/season-week/checkLeagueWeek', () => ({ checkLeagueWeek: h.check }))
vi.mock('@/lib/specialty-automation/seasonChoices', () => ({ seasonChoices: h.choices }))
vi.mock('next-auth', () => ({ getServerSession: h.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct: h.access }))
vi.mock('@/lib/specialty-automation/seasonActionJobs', () => ({
  scheduleSeasonAction: h.create, cancelSeasonAction: h.cancel, listSeasonActions: h.list,
}))
const ctx = { params: Promise.resolve({ leagueId: 'L' }) }
const request = (body: object) => new Request('https://example.test/schedule?id=job', { method: 'POST', body: JSON.stringify(body) })
beforeEach(() => { vi.resetAllMocks(); h.session.mockResolvedValue({ user: { id: 'owner' } }); h.access.mockResolvedValue(true) })

it('keeps the week check private and independent from the owner schedule', async () => {
  h.check.mockResolvedValueOnce(null).mockResolvedValueOnce({ kind: 'period', period: 3 })
  const req = new Request('https://example.test/schedule?check=week')
  expect((await GET(req, ctx)).status).toBe(403)
  const res = await GET(req, ctx)
  expect(h.check).toHaveBeenCalledWith('L', 'owner')
  expect(res.headers.get('cache-control')).toContain('no-store')
  expect(await res.json()).toEqual({ check: { kind: 'period', period: 3 } })
  expect(h.list).not.toHaveBeenCalled()
})

it('loads options only for a valid season with verified owner scope', async () => {
  h.choices.mockRejectedValueOnce(new ReviewRequired('Owner changed')).mockResolvedValueOnce({ kind: 'vampire_swap', games: [], teams: [] })
  const req = new Request('https://example.test/schedule?season=2026')
  expect((await GET(new Request('https://example.test/schedule?season=0'), ctx)).status).toBe(400)
  expect((await GET(req, ctx)).status).toBe(403)
  expect(h.list).not.toHaveBeenCalled()
  h.list.mockResolvedValue([])
  const res = await GET(req, ctx)
  expect(h.list).toHaveBeenCalledWith('L', 'owner')
  expect(h.choices).toHaveBeenCalledWith('L', 'owner', 2026)
  expect(await res.json()).toEqual({ choices: { kind: 'vampire_swap', games: [], teams: [] }, jobs: [] })
})

it('rejects past times, duplicate selections and missing home leagues before writing', async () => {
  const scheduledFor = '2099-01-01T00:00:00Z'
  const action = { kind: 'royal_standings', season: 2026, rule: 'weighted_finish' }
  for (const ids of [['A', 'B'], ['L', 'L']]) {
    const legs = ids.map(leagueId => ({ leagueId, weight: 1 }))
    expect((await POST(request({ scheduledFor, action: { ...action, legs } }), ctx)).status).toBe(400)
  }
  const swap = { kind: 'vampire_swap', season: 2026, week: 2, rule: 'same_position_on_win',
    vampireRosterId: 'a', opponentRosterId: 'a', givePlayerId: 'p1', takePlayerId: 'p2' }
  expect((await POST(request({ scheduledFor, action: swap }), ctx)).status).toBe(400)
  expect((await POST(request({ scheduledFor: '2000-01-01T00:00:00Z',
    action: { kind: 'cap_rollover', season: 2026 } }), ctx)).status).toBe(400)
  expect(h.create).not.toHaveBeenCalled()
})

it.each([GET, POST, DELETE])('protects job details and changes', async route => {
  h.session.mockResolvedValueOnce(null)
  expect((await route(request({}), ctx)).status).toBe(401)
  h.access.mockResolvedValueOnce(false)
  expect((await route(request({}), ctx)).status).toBe(403)
  expect(h.access).toHaveBeenCalledWith('L', 'owner', 'head')
  for (const op of [h.create, h.cancel, h.list]) expect(op).not.toHaveBeenCalled()
})

it('rejects unknown rules and passes an explicit action with the authenticated owner', async () => {
  const scheduledFor = '2099-01-01T00:00:00Z'
  const action = { kind: 'cap_rollover', season: 2026 }
  expect((await POST(request({ scheduledFor, action: { ...action, force: true } }), ctx)).status).toBe(400)
  h.create.mockResolvedValue({ id: 'job' })
  expect((await POST(request({ scheduledFor, action }), ctx)).status).toBe(200)
  expect(h.create).toHaveBeenCalledWith('L', 'owner', action, new Date(scheduledFor))
})
