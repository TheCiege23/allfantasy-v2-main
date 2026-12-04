// @vitest-environment node
/**
 * `GET /api/leagues/[leagueId]/guillotine/summary?view=hall_of_fame` (lib/guillotine/hallOfFameLoad.ts): any member
 * reads the league's records; the weekly summary is not built for it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ session: vi.fn(), access: vi.fn(), isG: vi.fn(), load: vi.fn(), summary: vi.fn() }))

vi.mock('next-auth', () => ({ getServerSession: h.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: h.access }))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ isGuillotineLeague: h.isG, getGuillotineConfig: vi.fn(async () => null) }))
vi.mock('@/lib/guillotine/GuillotineWeeklySummaryService', () => ({ buildWeeklySummary: h.summary }))
vi.mock('@/lib/guillotine/hallOfFameLoad', () => ({ loadHallOfFame: h.load }))

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/leagues/[leagueId]/guillotine/summary/route'

const get = () =>
  GET(new NextRequest('https://allfantasy.test/api/leagues/lg1/guillotine/summary?view=hall_of_fame'), { params: Promise.resolve({ leagueId: 'lg1' }) })

beforeEach(() => {
  for (const f of Object.values(h)) f.mockReset()
  h.session.mockResolvedValue({ user: { id: 'u1' } })
  h.access.mockResolvedValue(true)
  h.isG.mockResolvedValue(true)
  h.load.mockResolvedValue({ isEmpty: true, champions: [] })
})

describe('GET ?view=hall_of_fame', () => {
  it('returns the records for a member, without building the weekly summary', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ hallOfFame: { isEmpty: true, champions: [] } })
    expect(h.load).toHaveBeenCalledWith('lg1')
    expect(h.summary).not.toHaveBeenCalled()
  })

  it('refuses someone outside the league', async () => {
    h.access.mockResolvedValue(false)
    expect((await get()).status).toBe(403)
    expect(h.load).not.toHaveBeenCalled()
  })

  it('a failed read is a 500, not a crash', async () => {
    h.load.mockRejectedValue(new Error('db down'))
    expect((await get()).status).toBe(500)
  })
})
