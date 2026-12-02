// @vitest-environment node
/**
 * The guillotine summary route carries YOUR escapes (shareable moments, 2026-09-14) — for the
 * signed-in member only, and a failed escape read never fails the summary.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ session: vi.fn(), access: vi.fn(), isG: vi.fn(), config: vi.fn(), summary: vi.fn(), escapes: vi.fn(), week: vi.fn(), roster: vi.fn(), home: vi.fn() }))

vi.mock('next-auth', () => ({ getServerSession: h.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: h.access }))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ isGuillotineLeague: h.isG, getGuillotineConfig: h.config }))
vi.mock('@/lib/guillotine/GuillotineWeeklySummaryService', () => ({ buildWeeklySummary: h.summary }))
vi.mock('@/lib/share/guillotineEscape', () => ({ getGuillotineEscapesForUser: h.escapes }))
// The route now resolves the current week and the viewer's roster (2026-10-13); never reach a real DB.
vi.mock('@/lib/league-specialty/guillotineHome', () => ({ buildGuillotineHomeExtras: h.home }))
vi.mock('@/lib/guillotine/guillotineCurrentWeek', () => ({ resolveGuillotineCurrentWeek: h.week, resolveGuillotineLiveWeek: h.week, resolveGuillotineCalendarWeek: vi.fn(async () => null), findViewerRosterId: h.roster }))
/*
 * 🛑 EVERY OTHER MODULE THE ROUTE IMPORTS THAT TOUCHES THE DB IS MOCKED TOO (2026-11-07). The route grew
 * the advanced chop rules, Chop Watch, the commissioner check, "Who's next?" and the PATCH/POST helpers
 * after this file was written, and none of them were mocked. Each reached Prisma, which the vitest DB
 * guard pins to 127.0.0.1:1, and the Prisma retry wrapper retried every refused connection — so every
 * test ran out its timeout waiting on a database that cannot exist (measured: 8 of 9 timed out). The
 * rules-explainer snapshot also pulled ~30 modules into the import graph for a GET that never uses it.
 */
const extra = vi.hoisted(() => ({ advanced: vi.fn(), watch: vi.fn(), isCommish: vi.fn(), pick: vi.fn(), canEditPaid: vi.fn() }))
vi.mock('@/lib/commissioner/permissions', () => ({ assertCommissioner: vi.fn(), isCommissioner: extra.isCommish }))
vi.mock('@/lib/guillotine/guillotineFirstChopWeek', () => ({ updateGuillotineFirstChopWeek: vi.fn() }))
vi.mock('@/lib/guillotine/guillotineAdvancedSettings', () => ({ readGuillotineAdvanced: extra.advanced, saveGuillotineAdvanced: vi.fn() }))
vi.mock('@/lib/guillotine/guillotineRulesSave', () => ({ readGuillotineRules: vi.fn(), saveGuillotineRules: vi.fn(), viewerCanEditPaidGuillotineRules: extra.canEditPaid }))
vi.mock('@/lib/guillotine/chopPreviewLoad', () => ({ loadChopPreview: vi.fn() }))
vi.mock('@/lib/guillotine/chopWatchLoad', () => ({ loadChopWatch: extra.watch, loadChopPlan: vi.fn(async () => null) }))
vi.mock('@/lib/guillotine/nextChopPickStore', () => ({ loadNextChopPickState: extra.pick, saveNextChopPick: vi.fn() }))
vi.mock('@/lib/league-rules-explainer/snapshot', () => ({ guillotineAdvancedSnapshot: vi.fn(), guillotineRulesSnapshot: vi.fn() }))
vi.mock('@/lib/league-rules-explainer/changeKeys', () => ({ diffRuleSnapshots: vi.fn() }))
vi.mock('@/lib/league-rules-explainer/publishRuleChanges', () => ({ publishRuleChangesEvent: vi.fn() }))
vi.mock('@/lib/guillotine/importedLeagueGuard', () => ({ providerLabel: vi.fn() }))
// Backstop: anything that still reaches Prisma fails at once and names itself, instead of hanging.
vi.mock('@/lib/prisma', () => ({
  prisma: new Proxy({}, { get: (_t, model) => { throw new Error(`unmocked prisma.${String(model)} in the guillotine summary test`) } }),
}))

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/leagues/[leagueId]/guillotine/summary/route'

const call = (query = '?week=5') =>
  GET(new NextRequest(`https://allfantasy.test/api/leagues/lg1/guillotine/summary${query}`), { params: Promise.resolve({ leagueId: 'lg1' }) })

beforeEach(() => {
  for (const f of [...Object.values(h), ...Object.values(extra)]) f.mockReset()
  extra.advanced.mockResolvedValue(null)
  extra.watch.mockResolvedValue(null)
  extra.isCommish.mockResolvedValue(false)
  extra.pick.mockResolvedValue(null)
  extra.canEditPaid.mockResolvedValue(false)
  h.session.mockResolvedValue({ user: { id: 'u1' } })
  h.access.mockResolvedValue(true)
  h.isG.mockResolvedValue(true)
  h.config.mockResolvedValue(null)
  h.summary.mockResolvedValue({ leagueId: 'lg1', weekOrPeriod: 5, recentChopEvents: [] })
  h.week.mockResolvedValue(7)
  h.roster.mockResolvedValue('roster-me')
})

describe('GET /api/leagues/[leagueId]/guillotine/summary — myEscapes', () => {
  it('🛑 includes the signed-in user’s escapes', async () => {
    const escapes = [{ weekOrPeriod: 4, myPoints: 93.5, chopLine: 90.3, margin: 3.2, choppedCount: 1 }]
    h.escapes.mockResolvedValue(escapes)
    const res = await call()
    expect(res.status).toBe(200)
    expect((await res.json()).myEscapes).toEqual(escapes)
    expect(h.escapes).toHaveBeenCalledWith('lg1', 'u1')
  })

  it('🛑 a failed escape read is none — the summary still returns', async () => {
    h.escapes.mockRejectedValue(new Error('db'))
    const res = await call()
    expect(res.status).toBe(200)
    expect((await res.json()).myEscapes).toEqual([])
  })

  it('no escape read for a non-member or a signed-out caller', async () => {
    h.access.mockResolvedValue(false)
    expect((await call()).status).toBe(403)
    h.session.mockResolvedValue(null)
    expect((await call()).status).toBe(401)
    expect(h.escapes).not.toHaveBeenCalled()
  })
})

describe('GET /api/leagues/[leagueId]/guillotine/summary — the current week and your roster (2026-10-13)', () => {
  beforeEach(() => h.escapes.mockResolvedValue([]))

  it('🛑 no ?week= means the CURRENT week, not week 1', async () => {
    h.config.mockResolvedValue({ eliminationStartWeek: 3 })
    await call('')
    expect(h.week).toHaveBeenCalledWith('lg1', { eliminationStartWeek: 3 })
    expect(h.summary).toHaveBeenCalledWith(expect.objectContaining({ weekOrPeriod: 7 }))
  })

  it('an explicit ?week= still wins, without resolving', async () => {
    await call('?week=5')
    expect(h.week).not.toHaveBeenCalled()
    expect(h.summary).toHaveBeenCalledWith(expect.objectContaining({ weekOrPeriod: 5 }))
  })

  it("carries the viewer's roster id, and a failed lookup is just null", async () => {
    expect((await (await call()).json()).myRosterId).toBe('roster-me')
    expect(h.roster).toHaveBeenCalledWith('lg1', 'u1')
    h.roster.mockRejectedValue(new Error('db'))
    const res = await call()
    expect(res.status).toBe(200)
    expect((await res.json()).myRosterId).toBeNull()
  })
})

describe('GET /api/leagues/[leagueId]/guillotine/summary — specialty home extras (2026-10-18)', () => {
  beforeEach(() => h.escapes.mockResolvedValue([]))
  const cfg = { sport: 'NFL', eliminationStartWeek: 1, eliminationEndWeek: null, teamsPerChop: 1, tiebreakerOrder: [], dangerMarginPoints: 12, rosterReleaseTiming: 'next_waiver_run' }

  it('carries the home extras, built for the league sport', async () => {
    h.config.mockResolvedValue(cfg)
    h.home.mockResolvedValue({ teamCount: 14, aliveCount: 9 })
    const body = await (await call()).json()
    expect(body.home).toEqual({ teamCount: 14, aliveCount: 9 })
    expect(h.home).toHaveBeenCalledWith('lg1', 'NFL', 5)
  })

  it('🛑 a failed extras read is null — the summary still returns', async () => {
    h.config.mockResolvedValue(cfg)
    h.home.mockRejectedValue(new Error('db'))
    const res = await call()
    expect(res.status).toBe(200)
    expect((await res.json()).home).toBeNull()
  })

  it('says whether the sport plays several games a week (the Chop page’s games-left edge)', async () => {
    h.config.mockResolvedValue(cfg)
    expect((await (await call()).json()).config.dailyGames).toBe(false)
    h.config.mockResolvedValue({ ...cfg, sport: 'NBA' })
    expect((await (await call()).json()).config.dailyGames).toBe(true)
  })

  it('no config, no extras read', async () => {
    const body = await (await call()).json()
    expect(body.home).toBeNull()
    expect(h.home).not.toHaveBeenCalled()
  })
})
