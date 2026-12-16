// @vitest-environment node
/**
 * 2026-12-15: the older Chimmy endpoints under /api/guillotine/ai checked only the caller's plan. The storyline
 * one reads real chops, scores and waiver bids, so any paying user could read another league's by id. All five
 * now require the caller to be in the season's league, and a roster / chop id to belong to it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  sub: vi.fn(), access: vi.fn(),
  season: vi.fn(), roster: vi.fn(), seasonRoster: vi.fn(), elimination: vi.fn(),
  risk: vi.fn(), faab: vi.fn(), late: vi.fn(), floor: vi.fn(),
  recap: vi.fn(), page: vi.fn(), waiver: vi.fn(), finals: vi.fn(),
}))

vi.mock('@/lib/redraft/ai/requireAfSub', () => ({ requireAfSub: h.sub }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: h.access }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    guillotineSeason: { findFirst: h.season },
    roster: { findFirst: h.roster },
    redraftRoster: { findFirst: h.seasonRoster },
    guillotineElimination: { findFirst: h.elimination },
  },
}))
vi.mock('@/app/api/cron/_auth', () => ({ requireCronAuth: vi.fn(() => false) }))
vi.mock('@/lib/guillotine/ai/eliminationRiskModel', () => ({ generateLeagueRiskRankings: h.risk }))
vi.mock('@/lib/guillotine/ai/faabCoach', () => ({ generateFaabRecommendations: h.faab }))
vi.mock('@/lib/guillotine/ai/lateStageRebuildEngine', () => ({ generateLateStageStrategy: h.late }))
vi.mock('@/lib/guillotine/ai/lineupFloorOptimizer', () => ({ generateFloorLineupRec: h.floor }))
vi.mock('@/lib/guillotine/ai/storylineGenerator', () => ({
  generateWeeklyGuillotineRecap: h.recap,
  generateEliminationPage: h.page,
  generateChopWeekWaiverRecap: h.waiver,
  generateFinalStagePreview: h.finals,
}))

import { NextRequest } from 'next/server'
import { POST as risk } from '@/app/api/guillotine/ai/risk-rankings/route'
import { POST as faab } from '@/app/api/guillotine/ai/faab/route'
import { POST as late } from '@/app/api/guillotine/ai/late-stage/route'
import { POST as floor } from '@/app/api/guillotine/ai/lineup-floor/route'
import { POST as storyline } from '@/app/api/guillotine/ai/storyline/route'

const req = (body: unknown) =>
  new NextRequest('https://allfantasy.test/api/guillotine/ai/x', { method: 'POST', body: JSON.stringify(body) })

const ENGINES = [h.risk, h.faab, h.late, h.floor, h.recap, h.page, h.waiver, h.finals]

beforeEach(() => {
  vi.clearAllMocks()
  h.sub.mockResolvedValue('user-1')
  // Season "s-mine" is in league "lg-mine"; "s-other" is in a league the caller is not in.
  h.season.mockImplementation(async ({ where }: any) =>
    where.id === 's-mine' ? { leagueId: 'lg-mine' } : where.id === 's-other' ? { leagueId: 'lg-other' } : null)
  h.access.mockImplementation(async (leagueId: string) => leagueId === 'lg-mine')
  h.roster.mockImplementation(async ({ where }: any) => (where.id === 'r-mine' && where.leagueId === 'lg-mine' ? { id: 'r-mine' } : null))
  h.seasonRoster.mockImplementation(async ({ where }: any) => (where.id === 'sr-mine' && where.leagueId === 'lg-mine' ? { id: 'sr-mine' } : null))
  h.elimination.mockImplementation(async ({ where }: any) => (where.id === 'e-mine' && where.seasonId === 's-mine' ? { id: 'e-mine' } : null))
  for (const engine of ENGINES) engine.mockResolvedValue({ ok: true })
})

describe('a season in a league the caller is not in', () => {
  const cases: Array<[string, (r: NextRequest) => Promise<Response>, Record<string, unknown>]> = [
    ['risk-rankings', risk, { seasonId: 's-other', scoringPeriod: 3 }],
    ['faab', faab, { seasonId: 's-other', rosterId: 'r-mine', scoringPeriod: 3 }],
    ['late-stage', late, { seasonId: 's-other', rosterId: 'r-mine' }],
    ['lineup-floor', floor, { seasonId: 's-other', rosterId: 'r-mine', scoringPeriod: 3 }],
    ['storyline weekly recap', storyline, { seasonId: 's-other', scoringPeriod: 3 }],
    ['storyline waiver recap', storyline, { seasonId: 's-other', type: 'waiver_war', scoringPeriod: 3 }],
    ['storyline final preview', storyline, { seasonId: 's-other', type: 'finals_preview' }],
    ['storyline chop page', storyline, { seasonId: 's-other', type: 'elimination_page', eliminationId: 'e-mine' }],
  ]
  it.each(cases)('%s answers 404 and reads nothing', async (_name, handler, body) => {
    const res = await handler(req(body))
    expect(res.status).toBe(404)
    for (const engine of ENGINES) expect(engine).not.toHaveBeenCalled()
  })

  it('a season that does not exist reads the same as one that is not yours', async () => {
    const res = await storyline(req({ seasonId: 'nope', scoringPeriod: 3 }))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'Season not found' })
    expect(h.access).not.toHaveBeenCalled()
  })
})

describe('the caller’s own league', () => {
  it('every endpoint still answers', async () => {
    expect((await risk(req({ seasonId: 's-mine', scoringPeriod: 3 }))).status).toBe(200)
    expect((await faab(req({ seasonId: 's-mine', rosterId: 'r-mine', scoringPeriod: 3 }))).status).toBe(200)
    expect((await late(req({ seasonId: 's-mine', rosterId: 'sr-mine' }))).status).toBe(200)
    expect((await floor(req({ seasonId: 's-mine', rosterId: 'r-mine', scoringPeriod: 3 }))).status).toBe(200)
    expect((await storyline(req({ seasonId: 's-mine', scoringPeriod: 3 }))).status).toBe(200)
    expect((await storyline(req({ seasonId: 's-mine', type: 'elimination_page', eliminationId: 'e-mine' }))).status).toBe(200)
    expect(h.risk).toHaveBeenCalledWith('s-mine', 3)
    expect(h.faab).toHaveBeenCalledWith('r-mine', 's-mine', 3)
    expect(h.late).toHaveBeenCalledWith('sr-mine', 's-mine')
    expect(h.page).toHaveBeenCalledWith('e-mine')
  })

  it('a team from another league is refused', async () => {
    for (const handler of [faab, floor]) {
      const res = await handler(req({ seasonId: 's-mine', rosterId: 'r-elsewhere', scoringPeriod: 3 }))
      expect(res.status).toBe(404)
    }
    expect((await late(req({ seasonId: 's-mine', rosterId: 'r-elsewhere' }))).status).toBe(404)
    expect(h.faab).not.toHaveBeenCalled()
    expect(h.floor).not.toHaveBeenCalled()
    expect(h.late).not.toHaveBeenCalled()
  })

  it('a chop from another season is refused', async () => {
    const res = await storyline(req({ seasonId: 's-mine', type: 'elimination_page', eliminationId: 'e-elsewhere' }))
    expect(res.status).toBe(404)
    expect(h.page).not.toHaveBeenCalled()
  })
})

it('the plan check still comes first', async () => {
  h.sub.mockResolvedValue(new Response(null, { status: 402 }))
  const res = await storyline(req({ seasonId: 's-mine', scoringPeriod: 3 }))
  expect(res.status).toBe(402)
  expect(h.season).not.toHaveBeenCalled()
})
