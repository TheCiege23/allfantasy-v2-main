import { describe, expect, it, vi } from 'vitest'
import type { Dash34League } from '@/components/core-app/screens/Dashboard34'
import { buildHomeGlance } from '@/lib/core-app/homeGlance'
import { withActivity, type Activity } from '@/lib/core-app/homeActivity'
import { homeDecisions, rankDecisions } from '@/lib/core-app/decisionQueue'
import { groupByTier } from '@/lib/core-app/homeGuide'
import { issueText } from '@/lib/core-app/decisionQueueCopy'
import { tradeLead } from '@/lib/core-app/chimmyBriefing'
import { nativeHomeActivity } from '@/lib/core-app/nativeHomeActivity'
import type { CoreIssue } from '@/lib/core-app/outstandingIssues'

const db = vi.hoisted(() => ({
  afLeagueTrade: { findMany: vi.fn() }, waiverClaim: { groupBy: vi.fn() }, leagueWaiverState: { findMany: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))

const now = Date.parse('2026-12-13T12:00:00Z')
const league = (id: string, fields: Partial<Dash34League> = {}) =>
  ({ id, name: id, href: '/league/' + id, platform: 'manual', ...fields }) as Dash34League
const base = buildHomeGlance([league('A & B'), league('C'), league('D'),
  league('gone', { survival: { eliminated: true, guillotine: true, inSeason: true } })], now)
const signals: Activity = {
  offers: [{ id: 'A & B', count: 1, expiresAt: now + 60_000 }, { id: 'C', count: 3 },
    { id: 'gone', count: 80 }, { id: 'elsewhere', count: 99 }],
  windows: [{ id: 'D', claims: 2, runAt: now + 120_000 }, { id: 'C', runAt: now + 1000 }],
}

describe('shared Home decisions', () => {
  it('agrees across the first action, trade briefing and displayed queue without promoting a bare schedule', () => {
    const view = withActivity(base, signals, now)
    expect(view.needCount).toBe(3)
    expect(view.primary?.href).toBe('/core/trades?league=A%20%26%20B')
    const names = new Map([['C', 'C'], ['A & B', 'A & B']])
    expect(tradeLead(names, signals.offers, [], new Date(now))).toEqual({ id: 'A & B', count: 1 })
    const displayed = groupByTier(rankDecisions(homeDecisions([], view, now)), now).flatMap(t => t.issues)
    expect(displayed.map(i => i.leagueId)).toEqual(['A & B', 'D', 'C'])
    expect(displayed[0].action?.href).toBe(view.primary?.href)
    expect(issueText(displayed[0], 'es').title).toContain('oferta de intercambio')
    expect(issueText(displayed[1], 'es').meta).toContain('Procesamiento estimado')
    expect(base.needCount).toBe(0)
  })
  it('drops expired offers, recomputes the remaining count and never advertises an elapsed run', () => {
    const updated = withActivity(base, signals, now + 60_000)
    expect(updated.primary?.href).toBe('/core/waivers?league=D')
    expect(updated.needCount).toBe(2)
    const aged = withActivity(base, signals, now + 120_000)
    expect(aged.firstReason?.at).toBeNull()
    expect(homeDecisions([], aged, now + 120_000).every(i => i.deadline == null)).toBe(true)
    const view = withActivity(base, { windows: [], offers: [
      { id: 'C', count: 1, expiresAt: now }, { id: 'C', count: 1, expiresAt: NaN },
      { id: 'C', count: 1 }, { id: 'C', count: 1, expiresAt: now + 500 },
      { id: 'D', count: -4 },
    ] }, now)
    expect(view.firstReason).toMatchObject({ kind: 'trade', impact: 2, at: now + 500 })
  })
  it('keeps a single league row while preserving its separate actions behind the lineup fix', () => {
    const roster = buildHomeGlance([league('C', { emptyStarters: 2 })], now)
    const view = withActivity(roster, { offers: signals.offers, windows: [{ id: 'C', claims: 1, runAt: now + 300 }] }, now)
    expect(view.needCount).toBe(1)
    expect(view.primary?.href).toBe('/core/my-team?league=C')
    const row = { id: 'empty', leagueId: 'C', parts: { kind: 'empty-slot' }, severity: 'bad' } as CoreIssue
    expect(rankDecisions(homeDecisions([row], view, now)).map(i => i.priority?.kind)).toEqual(['lineup', 'waiver', 'trade'])
  })
  it('shares the schedule of the affected league only, including for automatic lineups', () => {
    const auto = buildHomeGlance([league('C', { needsWaivers: true, bestBallMissing: ['WR'] }), league('D')], now)
    const view = withActivity(auto, signals, now)
    expect(view.primary?.href).toBe('/core/waivers?league=C')
    const bestBall = { id: 'C:gap', leagueId: 'C', parts: { kind: 'best-ball', missing: ['WR'] } } as CoreIssue
    expect(rankDecisions(homeDecisions([bestBall], view, now))[0].deadline?.getTime()).toBe(now + 1000)
  })
  it('limits native reads to the viewer, held rosters and played leagues, tolerating one failed source', async () => {
    db.afLeagueTrade.findMany.mockResolvedValue([{ leagueId: 'D', expiresAt: new Date(now + 1000) }])
    db.waiverClaim.groupBy.mockResolvedValue([{ leagueId: 'D', _count: { _all: 2 } }])
    db.leagueWaiverState.findMany.mockRejectedValue(new Error('unavailable'))
    const result = await nativeHomeActivity('viewer', [league('D'), league('away', { platform: 'sleeper' })], new Date(now))
    const where = db.afLeagueTrade.findMany.mock.calls[0][0].where
    expect(where).toMatchObject({ leagueId: { in: ['D'] }, proposedByUserId: { not: 'viewer' },
      status: 'pending', receiverRoster: { OR: [{ managerUserId: 'viewer' }, { managerUserId: null, platformUserId: 'viewer' }] } })
    expect(db.waiverClaim.groupBy.mock.calls[0][0].where).toMatchObject({ userId: 'viewer', roster: where.receiverRoster, status: 'pending' })
    expect(result.offers[0].expiresAt).toBe(now + 1000)
    expect(result.windows[0]).toMatchObject({ id: 'D', claims: 2, runAt: undefined })
  })
})
