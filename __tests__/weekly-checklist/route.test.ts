import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const m = vi.hoisted(() => ({ session: { user: { id: 'comm' } } as { user: { id: string } } | null, requireRole: vi.fn(), read: vi.fn() }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => m.session) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league/permissions', () => ({ requireCommissionerRole: m.requireRole }))
vi.mock('@/lib/commissioner/weeklyChecklistService', () => ({ readWeeklyChecklist: m.read }))

import { GET } from '@/app/api/commissioner/leagues/[leagueId]/weekly-checklist/route'

const ctx = { params: Promise.resolve({ leagueId: 'L' }) }
const req = () => new NextRequest('http://x/api/commissioner/leagues/L/weekly-checklist')

beforeEach(() => {
  vi.clearAllMocks()
  m.session = { user: { id: 'comm' } }
  m.requireRole.mockResolvedValue(undefined)
})

describe('GET weekly-checklist', () => {
  it('commissioners only: signed out 401, members refused, the service never reached', async () => {
    m.session = null
    expect((await GET(req(), ctx)).status).toBe(401)
    m.session = { user: { id: 'member' } }
    m.requireRole.mockRejectedValue(new Response(JSON.stringify({ error: 'no' }), { status: 403 }))
    expect((await GET(req(), ctx)).status).toBe(403)
    expect(m.read).not.toHaveBeenCalled()
  })

  it('returns the view, or 404 for an unknown league', async () => {
    m.read.mockResolvedValue({ applies: false, reason: 'not_redraft' })
    expect(await (await GET(req(), ctx)).json()).toEqual({ applies: false, reason: 'not_redraft' })
    m.read.mockResolvedValue(null)
    expect((await GET(req(), ctx)).status).toBe(404)
  })
})
