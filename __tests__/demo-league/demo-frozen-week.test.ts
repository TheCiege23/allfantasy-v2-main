// @vitest-environment node
/**
 * The frozen demo week: one finished week held still, so /demo shows it every day instead of
 * whatever the source league looks like right now (an empty Tuesday, a half-played Sunday, the
 * offseason).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SourceSnapshot } from '@/lib/demo-league/source'

const config = new Map<string, string>()
const state = {
  admin: { status: 'admin' as 'admin' | 'none', user: { id: 'usr-admin', email: 'owner@example.test' } as { id?: string; email?: string } },
  /** The AllFantasy account signed in to the same browser, as `getAppSessionAdminCandidate` reports it. */
  account: { status: 'unauthenticated', source: 'none' } as { status: 'admin' | 'forbidden' | 'unauthenticated'; source: string; user?: { id?: string; email?: string } },
  role: 'commissioner',
  /** What `loadDemoSource` returns, by league id. */
  live: {} as Record<string, SourceSnapshot | null>,
  nextWeekKickoff: null as Date | null,
}

const prisma = {
  platformConfig: {
    findUnique: vi.fn(async ({ where }: { where: { key: string } }) => (config.has(where.key) ? { value: config.get(where.key)! } : null)),
    upsert: vi.fn(async ({ where, create, update }: { where: { key: string }; create: { value: string }; update: { value: string } }) => {
      config.set(where.key, config.has(where.key) ? update.value : create.value)
      return {}
    }),
    deleteMany: vi.fn(async ({ where }: { where: { key: string } }) => {
      config.delete(where.key)
      return { count: 1 }
    }),
  },
  sportsGame: {
    findFirst: vi.fn(async ({ where }: { where: { week: number } }) =>
      state.nextWeekKickoff && where.week === 3 ? { startTime: state.nextWeekKickoff } : null,
    ),
  },
  league: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({ id: where.id, name: 'Real League', platform: 'sleeper', sport: 'NFL', season: 2026 })) },
  $executeRaw: vi.fn(async () => 0),
  $transaction: vi.fn(async (fn: (t: unknown) => unknown): Promise<unknown> => fn(prisma)),
}

const loadDemoSource = vi.fn(async (leagueId: string) => state.live[leagueId] ?? null)

vi.mock('@/lib/prisma', () => ({ prisma }))
vi.mock('@/lib/demo-league/source', () => ({ loadDemoSource }))
vi.mock('@/lib/adminAuth', () => ({
  requireAdmin: vi.fn(async () =>
    state.admin.status === 'admin'
      ? { ok: true, user: state.admin.user }
      : { ok: false, res: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) },
  ),
  // The route asks this when the admin session names no account (lib/demo-league/adminActor.ts).
  getAppSessionAdminCandidate: vi.fn(async () => state.account),
}))
// Nobody is signed in beside the admin session unless a test says so.
beforeEach(() => {
  state.account = { status: 'unauthenticated', source: 'none' }
})
vi.mock('@/lib/league/permissions', () => ({
  getLeagueRole: vi.fn(async () => state.role),
  isCommissionerRole: (r: string) => r === 'commissioner' || r === 'co_commissioner',
}))
// The freeze asks the one commissioner rule (lib/league/commissionerAccess), not the older role lookup above,
// which only PUT's league resolver still uses. Mock the module the route actually calls.
const canCommissionerAct = vi.fn(async (_leagueId: string, _userId: string, _need: string) => state.role === 'commissioner' || state.role === 'co_commissioner')
vi.mock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct }))

import { buildDemoLeagueView } from '@/lib/demo-league/view'
import { freezableWeeks, freezeSnapshotAtWeek, parseFrozenDemo, serializeFrozenDemo, type FrozenDemo } from '@/lib/demo-league/freezeWeek'

const SOURCE_KEY = 'demo_league.source.v1'
const FROZEN_KEY = 'demo_league.frozen.v1'
const REAL = ['Gridiron Goblins HQ', 'Marcus Delacroix', 'Real League', 'marcus.d@example.test', 'usr-real-1']

/**
 * Four teams. Weeks 1–3 are played (team 1 beats team 2, team 3 beats team 4, every week).
 * Week 4 is MID-PLAY and week 5 sits at 0–0. Two trades: one in week 2, one in week 4.
 */
function source(leagueId = 'lg-1'): SourceSnapshot {
  const teams = [1, 2, 3, 4].map((n) => ({
    key: `team-key-${n}`, externalId: String(n), ownerName: n === 1 ? 'Marcus Delacroix' : `Owner Person ${n}`,
    teamName: n === 1 ? 'Gridiron Goblins HQ' : `Real Team Name ${n}`, avatarUrl: null,
    platformUserId: null, claimedByUserId: n === 1 ? 'usr-real-1' : null, wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0,
    currentRank: null, isOrphan: false,
  }))
  const weekRows: SourceSnapshot['weekRows'] = []
  const game = (week: number, a: number, b: number, pa: number, pb: number, matchupId: number) => {
    weekRows.push({ seasonYear: 2026, week, rosterId: String(a), matchupId, pointsFor: pa, pointsAgainst: pb, win: pa > pb ? 1 : 0 })
    weekRows.push({ seasonYear: 2026, week, rosterId: String(b), matchupId, pointsFor: pb, pointsAgainst: pa, win: pb > pa ? 1 : 0 })
  }
  for (const w of [1, 2, 3]) { game(w, 1, 2, 130, 110, 1); game(w, 3, 4, 125, 100, 2) }
  game(4, 1, 2, 21.5, 38.2, 1); game(4, 3, 4, 12.1, 30.4, 2)
  game(5, 1, 3, 0, 0, 1); game(5, 2, 4, 0, 0, 2)
  const trade = (id: string, acceptedAt: string) => ({
    id, leagueId, leagueName: 'Real League', leagueAvatarUrl: null, platformLeagueId: 'pid-real-123456', acceptedAt, partial: false, verdict: null,
    sides: [
      { rosterId: '1', received: [{ kind: 'player', name: 'Sample Runner', position: 'RB', team: 'KC' }] },
      { rosterId: '2', received: [{ kind: 'player', name: 'Sample Catcher', position: 'WR', team: 'DAL' }] },
    ],
  })
  return {
    league: {
      id: leagueId, name: 'Real League', platform: 'sleeper', platformLeagueId: 'pid-real-123456', sport: 'NFL', season: 2026,
      scoring: 'ppr', leagueType: 'redraft', isDynasty: false, leagueSize: 4, starters: ['QB', 'RB'], playoffTeams: 2,
      playoffStartWeek: 15, tradeDeadlineWeek: 11, waiverType: 'FAAB', lastSyncedAt: new Date('2026-10-01T12:00:00.000Z'),
      avatarUrl: null, logoUrl: null, userId: 'usr-real-1',
    },
    teams,
    users: [{ id: 'usr-real-1', email: 'marcus.d@example.test', username: null, displayName: 'Marcus Delacroix' }],
    weekRows, inProgressWeek: 4, rosters: [],
    trades: [trade('t-early', '2026-09-16T18:00:00.000Z'), trade('t-late', '2026-10-02T18:00:00.000Z')],
    openAlertHeadlines: [], tradeCountThisSeason: 2,
  } as unknown as SourceSnapshot
}
const viewOf = (src: SourceSnapshot) => buildDemoLeagueView(src, new Map(src.teams.map((t, i) => [t.key, i]))).view
const frozenAt = (week: number, cutoff: Date | null = null) => {
  const r = freezeSnapshotAtWeek(source(), week, cutoff)
  if (!r.ok) throw new Error(`expected week ${week} to freeze, got ${r.reason}`)
  return r.snapshot
}

beforeEach(() => {
  config.clear()
  state.admin = { status: 'admin', user: { id: 'usr-admin', email: 'owner@example.test' } }
  state.role = 'commissioner'
  state.live = { 'lg-1': source('lg-1'), 'lg-2': source('lg-2') }
  state.nextWeekKickoff = null
  loadDemoSource.mockClear()
  delete process.env.DEMO_LEAGUE_ADMIN_EMAILS
})

describe('freezeSnapshotAtWeek', () => {
  it('offers only finished weeks: not the one being played, not the ones at 0–0', () => {
    expect(freezableWeeks(source())).toEqual([1, 2, 3])
  })

  it('refuses the week being played, and a week the league does not have', () => {
    expect(freezeSnapshotAtWeek(source(), 4, null)).toEqual({ ok: false, reason: 'week_not_finished' })
    expect(freezeSnapshotAtWeek(source(), 5, null)).toEqual({ ok: false, reason: 'week_not_finished' })
    expect(freezeSnapshotAtWeek(source(), 9, null)).toEqual({ ok: false, reason: 'no_such_week' })
    expect(freezeSnapshotAtWeek(source(), 2.5, null)).toEqual({ ok: false, reason: 'no_such_week' })
  })

  it('keeps scores through the week, and only the PAIRINGS of later weeks', () => {
    const snap = frozenAt(2)
    const later = snap.weekRows.filter((r) => r.week > 2)
    expect(later.length).toBe(12)
    expect(later.every((r) => r.pointsFor === 0 && r.pointsAgainst === 0 && r.win === 0)).toBe(true)
    expect(later.every((r) => r.matchupId != null)).toBe(true)
    expect(snap.weekRows.filter((r) => r.week <= 2)).toEqual(source().weekRows.filter((r) => r.week <= 2))
    expect(snap.inProgressWeek).toBeNull()
    expect(snap.pinnedWeek).toBe(2)
  })

  it('does not change the snapshot it was given', () => {
    const src = source()
    const before = JSON.stringify(src)
    freezeSnapshotAtWeek(src, 2, new Date('2026-09-20T00:00:00.000Z'))
    expect(JSON.stringify(src)).toBe(before)
  })

  it('drops trades accepted after the cutoff, and keeps them all when there is no cutoff', () => {
    expect(frozenAt(2).trades.map((t) => t.id)).toEqual(['t-early', 't-late'])
    const cut = frozenAt(2, new Date('2026-09-20T00:00:00.000Z'))
    expect(cut.trades.map((t) => t.id)).toEqual(['t-early'])
    expect(cut.tradeCountThisSeason).toBe(1)
  })
})

describe('the demo view of a frozen week', () => {
  it('stays on the frozen week with final scores, and counts nothing after it', () => {
    const v = viewOf(frozenAt(2))
    expect(v.frozenWeek).toBe(2)
    expect(v.currentWeek).toBe(2)
    expect(v.matchups.length).toBe(2)
    expect(v.matchups.every((m) => m.status === 'final')).toBe(true)
    expect(v.matchups.find((m) => m.home.slot === 1)).toMatchObject({ home: { points: 130 }, away: { points: 110 } })
    expect(v.standings.find((s) => s.slot === 1)).toMatchObject({ wins: 2, losses: 0, pointsFor: 260 })
    expect(v.weeklyScores.map((w) => w.week)).toEqual([1, 2])
    // The rest of the schedule survives as pairings, so "who has clinched" still has games to count.
    expect((v.upcoming ?? []).map((u) => u.week)).toEqual([3, 4, 5])
  })

  it('CONTROL: the same rows without the pin move on to the next, unplayed week', () => {
    const v = viewOf({ ...frozenAt(2), pinnedWeek: null })
    expect(v.frozenWeek ?? null).toBeNull()
    expect(v.currentWeek).toBe(3)
    expect(v.matchups.every((m) => m.status === 'upcoming')).toBe(true)
  })

  it('CONTROL: the live source shows the week being played, not a frozen one', () => {
    const v = viewOf(source())
    expect(v.frozenWeek ?? null).toBeNull()
    expect(v.currentWeek).toBe(4)
    expect(v.matchups.every((m) => m.status === 'live')).toBe(true)
  })

  it('ignores a pin naming a week the source does not hold', () => {
    const v = viewOf({ ...source(), pinnedWeek: 40 })
    expect(v.frozenWeek ?? null).toBeNull()
    expect(v.currentWeek).toBe(4)
  })
})

describe('storing a frozen week', () => {
  const frozen = (over: Partial<FrozenDemo> = {}): FrozenDemo => ({
    v: 1, leagueId: 'lg-1', week: 2, season: 2026, capturedAt: '2026-09-22T09:00:00.000Z', frozenByUserId: 'usr-admin', snapshot: frozenAt(2), ...over,
  })

  it('round-trips, and gives the sync time back as a Date', () => {
    const back = parseFrozenDemo(serializeFrozenDemo(frozen()))
    expect(back).not.toBeNull()
    expect(back!.snapshot.league.lastSyncedAt).toBeInstanceOf(Date)
    expect(JSON.stringify(viewOf(back!.snapshot))).toBe(JSON.stringify(viewOf(frozenAt(2))))
  })

  it('refuses anything that is not a whole frozen demo', () => {
    const raw = (f: unknown) => JSON.stringify(f)
    expect(parseFrozenDemo(null)).toBeNull()
    expect(parseFrozenDemo('{not json')).toBeNull()
    expect(parseFrozenDemo(raw({ ...frozen(), v: 2 }))).toBeNull()
    expect(parseFrozenDemo(raw({ ...frozen(), leagueId: 'lg-other' }))).toBeNull()
    expect(parseFrozenDemo(raw({ ...frozen(), week: 3 }))).toBeNull()
    expect(parseFrozenDemo(raw({ ...frozen(), capturedAt: 'yesterday' }))).toBeNull()
    // No team list means no list of names to hide: it must never be served.
    expect(parseFrozenDemo(raw({ ...frozen(), snapshot: { ...frozenAt(2), teams: [] } }))).toBeNull()
    expect(parseFrozenDemo(raw({ ...frozen(), snapshot: { ...frozenAt(2), users: undefined } }))).toBeNull()
  })
})

describe('the demo service', () => {
  const setSource = (leagueId: string) => config.set(SOURCE_KEY, JSON.stringify({ leagueId, setByUserId: 'usr-admin', setAt: '2026-09-01T00:00:00.000Z' }))
  const store = (leagueId: string, week = 2) =>
    config.set(FROZEN_KEY, serializeFrozenDemo({
      v: 1, leagueId, week, season: 2026, capturedAt: '2026-09-22T09:00:00.000Z', frozenByUserId: 'usr-admin',
      snapshot: (() => { const r = freezeSnapshotAtWeek(source(leagueId), week, null); if (!r.ok) throw new Error(r.reason); return r.snapshot })(),
    }))
  const view = async () => {
    const svc = await import('@/lib/demo-league/service')
    svc.resetDemoCache()
    const v = await svc.getDemoLeagueView()
    if (svc.isDemoUnavailable(v)) throw new Error(`demo unavailable: ${v.reason}`)
    return v
  }

  it('serves the frozen week without reading the live league', async () => {
    setSource('lg-1')
    store('lg-1')
    const v = await view()
    expect(v.frozenWeek).toBe(2)
    expect(v.currentWeek).toBe(2)
    expect(loadDemoSource).not.toHaveBeenCalled()
  })

  it('anonymizes a frozen week like a live one: no real name, email or id in the view', async () => {
    setSource('lg-1')
    store('lg-1')
    const text = JSON.stringify(await view())
    for (const real of REAL) expect(text, real).not.toContain(real)
    expect(text).toContain('Sample Runner')
  })

  it('CONTROL: with nothing frozen it reads the live league', async () => {
    setSource('lg-1')
    const v = await view()
    expect(v.frozenWeek ?? null).toBeNull()
    expect(v.currentWeek).toBe(4)
    expect(loadDemoSource).toHaveBeenCalledWith('lg-1')
  })

  it('ignores a week frozen for a different source league', async () => {
    setSource('lg-2')
    store('lg-1')
    const v = await view()
    expect(v.frozenWeek ?? null).toBeNull()
    expect(loadDemoSource).toHaveBeenCalledWith('lg-2')
  })

  it('goes back to live when the stored week cannot be read', async () => {
    setSource('lg-1')
    config.set(FROZEN_KEY, '{"v":1,"leagueId":"lg-1"')
    const v = await view()
    expect(v.frozenWeek ?? null).toBeNull()
    expect(loadDemoSource).toHaveBeenCalledWith('lg-1')
  })
})

describe('/api/admin/demo-league — freezing', () => {
  const req = (method: string, body?: unknown) =>
    new Request('http://localhost/api/admin/demo-league', { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json' } })
  const route = () => import('@/app/api/admin/demo-league/route')
  const setSource = () => config.set(SOURCE_KEY, JSON.stringify({ leagueId: 'lg-1', setByUserId: 'usr-admin', setAt: '2026-09-01T00:00:00.000Z' }))

  it('refuses a non-admin, a password-only session, and an admin who does not commission the league', async () => {
    setSource()
    const { POST } = await route()
    state.admin.status = 'none'
    expect((await POST(req('POST', { week: 2 }))).status).toBe(401)
    state.admin = { status: 'admin', user: {} }
    const passwordOnly = await POST(req('POST', { week: 2 }))
    expect(passwordOnly.status).toBe(403)
    // It says what is missing: an account, not "the admin password".
    expect(((await passwordOnly.json()) as { error: string }).error).toMatch(/not signed in to an AllFantasy account/)
    state.admin = { status: 'admin', user: { id: 'usr-admin', email: 'owner@example.test' } }
    state.role = 'member'
    canCommissionerAct.mockClear()
    const refused = await POST(req('POST', { week: 2 }))
    expect(refused.status).toBe(403)
    // This 403 is the commissioner gate's own, not one of the two before it, and it asked the shared rule.
    expect(((await refused.json()) as { error: string }).error).toBe('You can only freeze a league you commission.')
    expect(canCommissionerAct).toHaveBeenCalledWith('lg-1', 'usr-admin', 'view')
    expect(config.has(FROZEN_KEY)).toBe(false)
  })

  it('takes the account from the browser when the admin session names none (the 2026-12-22 trap)', async () => {
    setSource()
    const { POST } = await route()
    // An admin session from the admin sign-in alone: an email, no account id.
    state.admin = { status: 'admin', user: { email: 'owner@example.test' } }

    // An ordinary account signed in beside it is not enough.
    state.account = { status: 'forbidden', source: 'app_session', user: { id: 'usr-member', email: 'member@example.test' } }
    const ordinary = await POST(req('POST', { week: 2 }))
    expect(ordinary.status).toBe(403)
    expect(((await ordinary.json()) as { error: string }).error).toMatch(/not an admin account/)
    expect(config.has(FROZEN_KEY)).toBe(false)

    // The owner's admin account is: no second admin code needed.
    state.account = { status: 'admin', source: 'app_session', user: { id: 'usr-owner', email: 'owner-account@example.test' } }
    canCommissionerAct.mockClear()
    const ok = await POST(req('POST', { week: 2 }))
    expect(ok.status).toBe(200)
    // The league rule was asked about THAT account, and the freeze is recorded against it.
    expect(canCommissionerAct).toHaveBeenCalledWith('lg-1', 'usr-owner', 'view')
    expect(parseFrozenDemo(config.get(FROZEN_KEY))?.frozenByUserId).toBe('usr-owner')
  })

  it('still refuses a browser account that does not commission the league', async () => {
    setSource()
    const { POST } = await route()
    state.admin = { status: 'admin', user: { email: 'owner@example.test' } }
    state.account = { status: 'admin', source: 'app_session', user: { id: 'usr-owner', email: 'owner-account@example.test' } }
    state.role = 'member'
    const refused = await POST(req('POST', { week: 2 }))
    expect(refused.status).toBe(403)
    expect(((await refused.json()) as { error: string }).error).toBe('You can only freeze a league you commission.')
    expect(config.has(FROZEN_KEY)).toBe(false)
  })

  it('refuses when no source is set, a week that is not finished, and a week that is not a number', async () => {
    const { POST } = await route()
    expect((await POST(req('POST', { week: 2 }))).status).toBe(409)
    setSource()
    const midPlay = await POST(req('POST', { week: 4 }))
    expect(midPlay.status).toBe(409)
    expect(((await midPlay.json()) as { error: string }).error).toContain('Finished weeks: 1, 2, 3')
    expect((await POST(req('POST', { week: '2' }))).status).toBe(400)
    expect((await POST(req('POST', {}))).status).toBe(400)
    expect(config.has(FROZEN_KEY)).toBe(false)
  })

  it('freezes a finished week, reports it without the snapshot, and unfreezes', async () => {
    setSource()
    const { POST, GET } = await route()
    const res = await POST(req('POST', { week: 3 }))
    expect(res.status).toBe(200)
    const body = (await res.json()) as { frozen: { week: number; season: number } | null; finishedWeeks: number[] }
    expect(body.frozen).toMatchObject({ week: 3, season: 2026 })
    expect(body.finishedWeeks).toEqual([1, 2, 3])
    expect(JSON.stringify(body)).not.toContain('Marcus Delacroix')
    expect(parseFrozenDemo(config.get(FROZEN_KEY))?.snapshot.pinnedWeek).toBe(3)

    const off = await POST(req('POST', { week: null }))
    expect(off.status).toBe(200)
    expect(config.has(FROZEN_KEY)).toBe(false)
    expect(((await (await GET()).json()) as { frozen: unknown }).frozen).toBeNull()
  })

  it('cuts trades at the next week’s first kickoff when the schedule knows it', async () => {
    setSource()
    state.nextWeekKickoff = new Date('2026-09-24T00:15:00.000Z')
    const { POST } = await route()
    expect((await POST(req('POST', { week: 2 }))).status).toBe(200)
    expect(parseFrozenDemo(config.get(FROZEN_KEY))?.snapshot.trades.map((t) => t.id)).toEqual(['t-early'])
  })

  it('drops the frozen week when the source league changes or the demo is turned off', async () => {
    setSource()
    const { POST, PUT, DELETE } = await route()
    await POST(req('POST', { week: 2 }))
    expect(config.has(FROZEN_KEY)).toBe(true)
    expect((await PUT(req('PUT', { leagueId: 'lg-2' }))).status).toBe(200)
    expect(config.has(FROZEN_KEY)).toBe(false)

    await POST(req('POST', { week: 2 }))
    expect(config.has(FROZEN_KEY)).toBe(true)
    expect((await DELETE()).status).toBe(200)
    expect(config.has(FROZEN_KEY)).toBe(false)
  })
})

describe('the banner line', () => {
  it('a frozen page drops the mark the banner CSS swaps on; a live page drops nothing', async () => {
    const React = (await import('react')).default
    const { renderToStaticMarkup } = await import('react-dom/server')
    const { DemoFrozenMark } = await import('@/components/demo-league/DemoBanner')
    expect(renderToStaticMarkup(React.createElement(DemoFrozenMark, { week: 12 }))).toContain('data-demo-frozen-week="12"')
    expect(renderToStaticMarkup(React.createElement(DemoFrozenMark, { week: null }))).toBe('')
    expect(renderToStaticMarkup(React.createElement(DemoFrozenMark, { week: undefined }))).toBe('')
  })
})
