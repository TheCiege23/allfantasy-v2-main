// @vitest-environment node
import { it, vi, expect, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { PUT } from '@/app/api/leagues/[leagueId]/autocoach-settings/handler'
import { GET, POST } from '@/app/api/user/autocoach/route'

const db = vi.hoisted(() => ({
  league: { findUnique: vi.fn(), update: vi.fn() },
  autoCoachSetting: { findMany: vi.fn(), updateMany: vi.fn(), upsert: vi.fn() },
  userProfile: { findUnique: vi.fn() },
  $transaction: vi.fn(),
}))
const access = vi.hoisted(() => ({ commissioner: vi.fn(), member: vi.fn(), plan: vi.fn() }))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'U' } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/league/commissionerAccess', () => ({ assertCommissionerAccess: access.commissioner }))
vi.mock('@/lib/league/league-access', () => ({ assertLeagueMember: access.member }))
vi.mock('@/lib/subscription/requireEntitlement', () => ({ requireEntitlement: access.plan }))
vi.mock('@/lib/lineup-automation/aiSwapPolicy', () => ({ readAiSwapPreference: async () => ({ on: true }) }))
vi.mock('@/lib/autocoach/autoCoachRosterPlayers', () => ({ listAutoCoachRosterPlayers: vi.fn() }))
const url = 'http://localhost/api/user/autocoach?leagueId=L'
const put = (body: unknown) => PUT(new NextRequest('http://localhost/api/leagues/L/autocoach-settings', {
  method: 'PUT', body: JSON.stringify(body),
}), { params: Promise.resolve({ leagueId: 'L' }) })
beforeEach(() => {
  vi.clearAllMocks()
  access.member.mockResolvedValue({ ok: true })
  access.plan.mockResolvedValue('U')
  db.league.findUnique.mockResolvedValue({ leagueType: 'pirate', autoCoachEnabled: false })
  db.autoCoachSetting.findMany.mockResolvedValue([])
})
it('rejects malformed overrides without re-enabling a league', async () => {
  for (const value of [null, {}, { autoCoachEnabled: 'false' }]) expect((await put(value)).status).toBe(400)
  expect(db.$transaction).not.toHaveBeenCalled()
})
it('requires roster permission and updates the league and blocks together', async () => {
  access.commissioner.mockRejectedValueOnce(new Error())
  expect((await put({ autoCoachEnabled: false })).status).toBe(403)
  expect(access.commissioner).toHaveBeenCalledWith('L', 'U', 'rosters')
  expect(db.$transaction).not.toHaveBeenCalled()
  for (const next of [false, true]) {
    expect((await put({ autoCoachEnabled: next })).ok).toBe(true)
    expect(db.league.update).toHaveBeenLastCalledWith({ where: { id: 'L' }, data: { autoCoachEnabled: next } })
    expect(db.autoCoachSetting.updateMany).toHaveBeenLastCalledWith({ where: { leagueId: 'L' }, data: { blockedByCommissioner: !next } })
  }
  expect(db.$transaction).toHaveBeenCalledTimes(2)
})
it('checks membership before showing policy, including for first-time managers', async () => {
  access.member.mockResolvedValueOnce({ ok: false, status: 403 })
  expect((await GET(new NextRequest(url))).status).toBe(403)
  expect(db.league.findUnique).not.toHaveBeenCalled()
  const response = await GET(new NextRequest(url))
  expect(await response.json()).toMatchObject({ settings: [], policy: { leagueOn: false, aiSwapOn: true } })
  expect(db.autoCoachSetting.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'U', leagueId: 'L' } }))
})
it('blocks direct manager saves when the league is off or plan is ineligible', async () => {
  const post = () => POST(new NextRequest(url, { method: 'POST', body: JSON.stringify({ leagueId: 'L', enabled: true }) }))
  expect((await post()).status).toBe(403)
  access.plan.mockResolvedValueOnce(new Response(null, { status: 402 }))
  expect((await post()).status).toBe(402)
  expect(access.plan).toHaveBeenCalledWith('pro_autocoach')
  expect(db.autoCoachSetting.upsert).not.toHaveBeenCalled()
})
