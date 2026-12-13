// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { DELETE, GET, POST } from '@/app/api/leagues/[leagueId]/specialty-automation/schedule/route'

const h = vi.hoisted(() => ({ session: vi.fn(), access: vi.fn(), create: vi.fn(), list: vi.fn(), cancel: vi.fn() }))
vi.mock('next-auth', () => ({ getServerSession: h.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct: h.access }))
vi.mock('@/lib/specialty-automation/seasonActionJobs', () => ({
  scheduleSeasonAction: h.create, cancelSeasonAction: h.cancel, listSeasonActions: h.list,
}))
const ctx = { params: Promise.resolve({ leagueId: 'L' }) }
const request = (body: object) => new Request('https://example.test/schedule?id=job', { method: 'POST', body: JSON.stringify(body) })
beforeEach(() => { vi.resetAllMocks(); h.session.mockResolvedValue({ user: { id: 'owner' } }); h.access.mockResolvedValue(true) })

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
