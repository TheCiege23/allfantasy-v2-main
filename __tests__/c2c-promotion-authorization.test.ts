/**
 * Who may promote a Campus to Canton player, and to whom. The whole path runs in PostgreSQL in
 * __tests__/c2c/c2c-promotion-db.test.ts; this is the part that must hold on every change.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  allowed: vi.fn(), commissioner: vi.fn(), coOwned: vi.fn(), right: vi.fn(), team: vi.fn(), known: vi.fn(),
  eligibility: vi.fn(), execute: vi.fn(), setMatch: vi.fn(),
}))
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'manager' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn(async () => ({ sport: 'NBA' })) },
    devyRights: { findUnique: h.right },
    leagueTeam: { findMany: h.team },
    playerIdentityMap: { findMany: h.known },
  },
}))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: h.allowed }))
vi.mock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct: h.commissioner }))
vi.mock('@/lib/team-coowners/access', () => ({ acceptedCoOwnerRosterId: h.coOwned }))
vi.mock('@/lib/merged-devy-c2c/C2CLeagueConfig', () => ({ isC2CLeague: vi.fn(async () => true) }))
vi.mock('@/lib/merged-devy-c2c/promotion/C2CPromotionService', () => ({ checkC2CPromotionEligibility: h.eligibility, executeC2CPromotion: h.execute }))
vi.mock('@/lib/devy/promotion/DevyPromotionService', () => ({ setProMatch: h.setMatch }))

import { GET, PATCH, POST } from '@/app/api/leagues/[leagueId]/merged-devy-c2c/promotion/route'

const ctx = { params: Promise.resolve({ leagueId: 'league' }) }
const request = (method: string, body?: object, query = '') =>
  new NextRequest(`http://localhost/api/test${query}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) })
const promote = (promotedProPlayerId = 'player') => POST(request('POST', { rightsId: 'right', promotedProPlayerId }), ctx)
const right = (over: object = {}) => ({
  id: 'right', leagueId: 'league', rosterId: 'roster', state: 'PROMOTION_ELIGIBLE', promotedProPlayerId: 'player',
  roster: { id: 'roster', platformUserId: 'someone-else', managerUserId: null }, ...over,
})
const held = { roster: { id: 'roster', platformUserId: 'manager', managerUserId: null } }

beforeEach(() => {
  vi.clearAllMocks()
  h.allowed.mockResolvedValue(true)
  h.commissioner.mockResolvedValue(false)
  h.coOwned.mockResolvedValue(null)
  h.team.mockResolvedValue([])
  h.right.mockResolvedValue(right(held))
  h.known.mockResolvedValue([{ rollingInsightsId: 'player', sleeperId: null, canonicalName: 'Sam Rivers', position: 'SF', currentTeam: 'DAL' }])
  h.eligibility.mockResolvedValue({ canPromote: true, rosterLegal: true, underPromotionCap: true })
  h.execute.mockResolvedValue({ ok: true })
  h.setMatch.mockResolvedValue({ ok: true })
})

describe('who may promote', () => {
  it('not a league member who does not run the team', async () => {
    h.right.mockResolvedValue(right())
    expect((await promote()).status).toBe(403)
    expect(h.eligibility).not.toHaveBeenCalled()
    expect(h.execute).not.toHaveBeenCalled()
  })

  it.each([
    ['its manager', () => {}],
    ['its accepted co-owner', () => { h.right.mockResolvedValue(right()); h.coOwned.mockResolvedValue('roster') }],
    ['the person who claimed exactly that team', () => { h.right.mockResolvedValue(right()); h.team.mockResolvedValue([{ externalId: 'roster' }]) }],
    ['the commissioner', () => { h.right.mockResolvedValue(right()); h.commissioner.mockResolvedValue(true) }],
  ])('%s may, and he goes onto the pro roster', async (_who, set) => {
    set()
    expect((await promote()).status).toBe(200)
    expect(h.execute).toHaveBeenCalledExactlyOnceWith({ rightsId: 'right', promotedProPlayerId: 'player', addToRoster: true })
  })

  it('claiming another team in the league is not enough', async () => {
    h.right.mockResolvedValue(right())
    h.team.mockResolvedValue([{ externalId: 'other' }])
    h.coOwned.mockResolvedValue('another')
    expect((await promote()).status).toBe(403)
  })

  it('rights from a different league are not found', async () => {
    h.right.mockResolvedValue(right({ ...held, leagueId: 'other' }))
    expect((await promote()).status).toBe(404)
    expect(h.execute).not.toHaveBeenCalled()
  })
})

describe('to whom', () => {
  // The id comes from the browser. Until 2026-12-24 it was used as sent.
  it.each([false, true])('only the pro player stored on the rights (commissioner: %s)', async (commissioner) => {
    h.commissioner.mockResolvedValue(commissioner)
    const response = await promote('a-superstar')
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'not_matched' })
    expect(h.execute).not.toHaveBeenCalled()
  })

  it('nobody, while he has no match', async () => {
    h.right.mockResolvedValue(right({ ...held, promotedProPlayerId: null }))
    expect((await promote()).status).toBe(403)
    expect((await promote('null')).status).toBe(403)
    expect(h.execute).not.toHaveBeenCalled()
  })

  it.each([
    ['full', { canPromote: false, rosterLegal: false, underPromotionCap: true }],
    ['limit', { canPromote: false, rosterLegal: true, underPromotionCap: false }],
  ])('and not past the league rules, for the commissioner either (%s)', async (code, verdict) => {
    h.commissioner.mockResolvedValue(true)
    h.eligibility.mockResolvedValue(verdict)
    const response = await promote()
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code })
    expect(h.execute).not.toHaveBeenCalled()
  })
})

describe('choosing the match', () => {
  const choose = (proPlayerId = 'player') => PATCH(request('PATCH', { rightsId: 'right', proPlayerId }), ctx)

  it('is the commissioner’s: a manager may neither search nor choose', async () => {
    expect((await choose()).status).toBe(403)
    expect((await GET(request('GET', undefined, '?search=rivers'), ctx)).status).toBe(403)
    expect(h.setMatch).not.toHaveBeenCalled()
    expect(h.known).not.toHaveBeenCalled()
  })

  it('saves a player we know, and refuses an id we do not', async () => {
    h.commissioner.mockResolvedValue(true)
    expect((await choose()).status).toBe(200)
    expect(h.setMatch).toHaveBeenCalledExactlyOnceWith({ leagueId: 'league', rightsId: 'right', proPlayerId: 'player' })
    h.known.mockResolvedValue([])
    expect((await choose('typed-by-hand')).status).toBe(400)
    expect(h.setMatch).toHaveBeenCalledTimes(1)
  })
})
