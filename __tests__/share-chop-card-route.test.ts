// @vitest-environment node
/**
 * The Guilly chop card, folded into /api/share/rivalry-card as `?kind=chop` (owner's list, 2026-12-02). The
 * access check is the Chop page's own; the card names only the chopped team(s), the margin and the teams left,
 * from the stored chop — never a survivor's name, never an email.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  session: vi.fn(),
  canAccess: vi.fn(),
  isGuilly: vi.fn(),
  leagueFind: vi.fn(),
  rosterCount: vi.fn(),
  states: vi.fn(),
  scores: vi.fn(),
  names: vi.fn(),
  events: vi.fn(),
  images: [] as unknown[],
}))

vi.mock('next-auth', () => ({ getServerSession: h.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: h.leagueFind, findFirst: vi.fn() },
    roster: { findFirst: vi.fn(), count: h.rosterCount },
    guillotineRosterState: { findMany: h.states },
    guillotinePeriodScore: { findMany: h.scores },
  },
}))
vi.mock('@/lib/league-history/sleeperH2HService', () => ({ getLeagueH2H: vi.fn() }))
vi.mock('@/lib/league-history/importedFactsH2HService', () => ({ getImportedLeagueH2H: vi.fn() }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: h.canAccess }))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ isGuillotineLeague: h.isGuilly, getGuillotineConfig: vi.fn() }))
vi.mock('@/lib/guillotine/GuillotineEventLog', () => ({ getRecentEvents: h.events }))
vi.mock('@/lib/guillotine/rosterDisplayNames', () => ({ resolveRosterDisplayNames: h.names }))
vi.mock('next/og', () => ({
  ImageResponse: class {
    status = 200
    constructor(element: unknown) {
      h.images.push(element)
    }
  },
}))

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/share/rivalry-card/route'
import { chopCardView, chopMarginLine } from '@/lib/share/guillotineChopCard'

const req = (qs: string) => new NextRequest(`https://allfantasy.test/api/share/rivalry-card?${qs}`)
const text = (node: unknown): string => {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  const el = node as { type?: unknown; props?: { children?: unknown } }
  if (typeof el.type === 'function') return text((el.type as (p: unknown) => unknown)(el.props))
  return text(el.props?.children)
}

beforeEach(() => {
  for (const f of [h.session, h.canAccess, h.isGuilly, h.leagueFind, h.rosterCount, h.states, h.scores, h.names, h.events]) f.mockReset()
  h.images.length = 0
  h.session.mockResolvedValue({ user: { id: 'u1' } })
  h.canAccess.mockResolvedValue(true)
  h.isGuilly.mockResolvedValue(true)
  h.leagueFind.mockResolvedValue({ name: 'Blade League', settings: {}, season: 2026 })
  h.rosterCount.mockResolvedValue(12)
  h.states.mockResolvedValue([
    { rosterId: 'r-a', choppedInPeriod: 6 },
    { rosterId: 'r-b', choppedInPeriod: 7 },
  ])
  h.scores.mockResolvedValue([
    { rosterId: 'r-b', periodPoints: 88.1 },
    { rosterId: 'r-c', periodPoints: 88.5 },
    { rosterId: 'r-d', periodPoints: 120 },
  ])
  h.names.mockResolvedValue(new Map([['r-b', 'Taco Tuesday']]))
  h.events.mockResolvedValue([])
})

describe('/api/share/rivalry-card?kind=chop', () => {
  it('🛑 renders the latest chop: league, week, the chopped team, the margin and the teams left', async () => {
    const res = (await GET(req('kind=chop&leagueId=lg1'))) as { status: number }
    expect(res.status).toBe(200)
    expect(h.canAccess).toHaveBeenCalledWith('lg1', 'u1')
    expect(h.scores.mock.calls[0][0].where).toMatchObject({ leagueId: 'lg1', weekOrPeriod: 7, season: 2026 })
    const card = text(h.images[0])
    expect(card).toContain('WEEK 7 CHOP')
    expect(card).toContain('Blade League')
    expect(card).toContain('Taco Tuesday')
    expect(card).toContain('Chopped by 0.4')
    expect(card).toContain('10teams left')
    // Only the chopped team is named: a survivor's name is never asked for.
    expect(h.names).toHaveBeenCalledWith('lg1', ['r-b'])
  })

  it('a chosen week draws that chop', async () => {
    h.scores.mockResolvedValue([{ rosterId: 'r-a', periodPoints: 70 }, { rosterId: 'r-c', periodPoints: 80 }])
    h.names.mockResolvedValue(new Map([['r-a', 'First Out']]))
    await GET(req('kind=chop&leagueId=lg1&week=6'))
    const card = text(h.images[0])
    expect(card).toContain('WEEK 6 CHOP')
    expect(card).toContain('First Out')
    expect(card).toContain('11teams left')
  })

  it('🛑 the Chop page’s access: signed out 401, no access 403 before any read, not a Guilly league 404', async () => {
    h.session.mockResolvedValue(null)
    expect(((await GET(req('kind=chop&leagueId=lg1'))) as Response).status).toBe(401)
    h.session.mockResolvedValue({ user: { id: 'u1' } })
    h.canAccess.mockResolvedValue(false)
    expect(((await GET(req('kind=chop&leagueId=lg1'))) as Response).status).toBe(403)
    expect(h.states).not.toHaveBeenCalled()
    expect(h.images).toHaveLength(0)
    h.canAccess.mockResolvedValue(true)
    h.isGuilly.mockResolvedValue(false)
    expect(((await GET(req('kind=chop&leagueId=lg1'))) as Response).status).toBe(404)
  })

  it('no chop yet, or a week with no chop, is a 404; a bad week is a 400', async () => {
    expect(((await GET(req('kind=chop&leagueId=lg1&week=0'))) as Response).status).toBe(400)
    expect(((await GET(req('kind=chop&leagueId=lg1&week=3'))) as Response).status).toBe(404)
    h.states.mockResolvedValue([])
    expect(((await GET(req('kind=chop&leagueId=lg1'))) as Response).status).toBe(404)
    expect(h.images).toHaveLength(0)
  })

  it('a commissioner-overridden chop shows no margin', async () => {
    h.events.mockResolvedValue([{ metadata: { weekOrPeriod: 7, choppedRosterIds: ['r-b'], commissionerOverride: true } }])
    await GET(req('kind=chop&leagueId=lg1'))
    const card = text(h.images[0])
    expect(card).not.toContain('Chopped by')
    expect(card).toContain('Chopped')
  })
})

describe('chopCardView', () => {
  const names = new Map([['a', 'Alpha'], ['b', 'Bravo']])
  it('a double chop: both names, margin from the highest chopped to the lowest survivor', () => {
    const v = chopCardView({ leagueName: 'L', week: 9, choppedRosterIds: ['a', 'b'], scores: [{ rosterId: 'a', periodPoints: 60 }, { rosterId: 'b', periodPoints: 75.2 }, { rosterId: 'c', periodPoints: 80 }], names, teamsLeft: 5 })
    expect(v).toMatchObject({ choppedNames: ['Alpha', 'Bravo'], margin: 4.8, teamsLeft: 5, unit: 'week' })
  })
  it('a tie is the tiebreaker; a missing chopped score gives no margin; a two-week league says period', () => {
    expect(chopMarginLine(chopCardView({ leagueName: 'L', week: 4, choppedRosterIds: ['a'], scores: [{ rosterId: 'a', periodPoints: 80 }, { rosterId: 'c', periodPoints: 80 }], names, teamsLeft: 3 })!)).toBe('Chopped on the tiebreaker')
    expect(chopCardView({ leagueName: 'L', week: 4, choppedRosterIds: ['a'], scores: [{ rosterId: 'c', periodPoints: 80 }], names, teamsLeft: 3 })!.margin).toBeNull()
    expect(chopCardView({ leagueName: 'L', week: 4, periodWeeks: 2, choppedRosterIds: ['a'], scores: [], names, teamsLeft: 3 })!.unit).toBe('period')
  })
})
