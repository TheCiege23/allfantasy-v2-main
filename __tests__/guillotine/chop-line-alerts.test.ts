/**
 * Live chop-line alerts (lib/guillotine/chopLineAlertRules.ts, chopLineAlerts.ts): a team that crosses into the
 * chop zone or the bottom two during a live week is told once, told once more when it climbs back above the line,
 * and a manager who switched the category off is not told at all. The event log and the lock are in-memory
 * stand-ins; the rules, the words and the sender are the real ones.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  events: [] as Array<{ eventType: string; metadata: Record<string, unknown> }>,
  locks: new Map<string, number>(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    guillotineEventLog: {
      findMany: vi.fn(async ({ where }: { where: { eventType: string; metadata?: { equals?: string } } }) =>
        db.events.filter((e) => e.eventType === where.eventType && (!where.metadata?.equals || e.metadata.key === where.metadata.equals)),
      ),
      create: vi.fn(async ({ data }: { data: { eventType: string; metadata: Record<string, unknown> } }) => {
        db.events.push({ eventType: data.eventType, metadata: data.metadata })
        return {}
      }),
    },
    redraftSeason: { findUnique: vi.fn(async () => ({ leagueId: 'L', sport: 'NBA', season: 2026 })) },
    league: { findUnique: vi.fn(async () => ({ settings: {} })) },
  },
}))
vi.mock('@/lib/automation/locks', () => ({
  acquireAutomationLock: vi.fn(async (key: string, opts: { ttlMs: number; owner: string }) => {
    const at = Number(opts.owner.split(':').pop())
    const until = db.locks.get(key)
    if (until != null && until > at) return { ok: false, reason: 'held' }
    db.locks.set(key, at + opts.ttlMs)
    return { ok: true, backend: 'postgres' }
  }),
}))
vi.mock('@/lib/guillotine/chopAlerts', () => ({
  CHOP_ZONE_WARNING_LEAD_MS: 24 * 3600_000,
  chopAlertUsersByRoster: vi.fn(async (_leagueId: string, ids: string[]) => new Map(ids.map((id) => [id, `user-${id}`]))),
  chopAlertLeagueName: vi.fn(async () => 'Hoops Guilly'),
  lastGameStartOfWeek: vi.fn(async () => null),
}))
vi.mock('@/lib/guillotine/chopWatchLoad', () => ({ loadChopWatch: vi.fn() }))

import { CHOP_LINE_ALERT_EVENT, CHOP_LINE_RECHECK_MS, sendChopLineAlerts, sendChopLineAlertsForSeason } from '@/lib/guillotine/chopLineAlerts'
import { chopLineAlertCopy, chopLineAlertsDue, chopLinePositions } from '@/lib/guillotine/chopLineAlertRules'
import type { ChopWatch } from '@/lib/guillotine/chopWatch'

/** A live board, lowest first, in the watch's own shape. `[rosterId, points, tier]`; the chop line is the chop-zone score. */
function watch(rows: Array<[string, number, 'chop_zone' | 'danger' | 'safe', true?]>, over: Partial<ChopWatch> = {}): ChopWatch {
  const line = Math.max(...rows.filter((r) => r[2] === 'chop_zone').map((r) => r[1]))
  return {
    week: 6,
    chopCount: 1,
    chopLine: line,
    dangerTiers: rows.map(([rosterId, points, tier, immune]) => ({ rosterId, displayName: rosterId, tier, pointsFromChopZone: points - line, ...(immune ? { immune } : {}) })),
    scores: Object.fromEntries(rows.map(([id, p]) => [id, p])),
    seasonPoints: {},
    ...over,
  }
}

const MONDAY = new Date('2026-11-16T15:00:00Z')
const LAST_GAME = new Date('2026-11-23T00:00:00Z')
const input = { leagueId: 'L', seasonId: 's1', sport: 'NBA', season: 2026, week: 6 }
let dispatch: ReturnType<typeof vi.fn>
const everyoneOn = vi.fn(async () => ({ notificationPreferences: null }))
const deps = (over: Record<string, unknown> = {}) => ({
  now: () => MONDAY,
  dispatch,
  lastGameStart: vi.fn(async () => LAST_GAME),
  loadOutlook: vi.fn(async () => ({ a: { playersLeft: 3 }, b: { playersLeft: 4 }, c: { playersLeft: 5 }, d: { playersLeft: 2 } })),
  loadProfile: everyoneOn,
  ...over,
})
const at = (ms: number) => () => new Date(ms)

// a is chopped if the week ended now, b one spot above, c and d safe.
const START = watch([['a', 80, 'chop_zone'], ['b', 86.5, 'danger'], ['c', 120, 'safe'], ['d', 140, 'safe']])

beforeEach(() => {
  db.events.length = 0
  db.locks.clear()
  dispatch = vi.fn(async () => ({}))
})

describe('where each team stands', () => {
  it('the chop zone and the spot above it are below the line; the rest are not', () => {
    const p = chopLinePositions(START)
    expect(p.map((x) => [x.rosterId, x.belowLine, x.inChopZone])).toEqual([['a', true, true], ['b', true, false], ['c', false, false], ['d', false, false]])
    // a needs b's 86.5 to climb out.
    expect(p[0]!.pointsToSafety).toBe(6.5)
  })

  it('an immune team is never below the line, and the bottom two are counted without it', () => {
    const p = chopLinePositions(watch([['i', 60, 'safe', true], ['a', 80, 'chop_zone'], ['b', 86, 'danger'], ['c', 120, 'safe']]))
    expect(p.find((x) => x.rosterId === 'i')!.belowLine).toBe(false)
    expect(p.filter((x) => x.belowLine).map((x) => x.rosterId)).toEqual(['a', 'b'])
  })

  it('a double chop\'s zone is the bottom two already', () => {
    const p = chopLinePositions(watch([['a', 80, 'chop_zone'], ['b', 82, 'chop_zone'], ['c', 90, 'danger'], ['d', 120, 'safe']], { chopCount: 2 }))
    expect(p.filter((x) => x.belowLine).map((x) => x.rosterId)).toEqual(['a', 'b'])
  })

  it('down once, up once, and up only for a team that was told it was down', () => {
    const p = chopLinePositions(START)
    expect(chopLineAlertsDue(p, new Map(), { allowDown: true }).map((d) => [d.position.rosterId, d.direction])).toEqual([['a', 'down'], ['b', 'down']])
    expect(chopLineAlertsDue(p, new Map([['a', ['down']], ['b', ['down']]]), { allowDown: true })).toEqual([])
    // c was told down earlier and is now safe: back above the line. d never was: nothing.
    expect(chopLineAlertsDue(p, new Map([['a', ['down']], ['b', ['down']], ['c', ['down']]]), { allowDown: true }).map((d) => [d.position.rosterId, d.direction])).toEqual([['c', 'up']])
    // In the last day "down" belongs to the chop-zone warning.
    expect(chopLineAlertsDue(p, new Map(), { allowDown: false })).toEqual([])
  })
})

describe('the words', () => {
  const [a, b, c] = chopLinePositions(START)

  it('the chop zone: what it would take, from how many players', () => {
    expect(chopLineAlertCopy({ leagueName: 'L', week: 6, direction: 'down', position: a!, playersLeft: 3 })).toEqual({
      title: '🪓 You just dropped into the chop zone — L',
      body: 'If week 6 ended now, your team would be chopped. You need 6.5 points from your 3 players left to climb out.',
      severity: 'high',
    })
    expect(chopLineAlertCopy({ leagueName: 'L', week: 6, direction: 'down', position: a!, playersLeft: 0 }).body).toBe(
      "If week 6 ended now, your team would be chopped. You're 6.5 points short, and none of your starters has a game left.",
    )
  })

  it('the bottom two, and back above the line', () => {
    expect(chopLineAlertCopy({ leagueName: 'L', week: 6, direction: 'down', position: b!, playersLeft: 1 })).toMatchObject({
      title: "⚠️ You've dropped into the bottom 2 — L",
      body: 'One spot above the chop in week 6: only 6.5 points above the chop line. 1 of your players still has a game to play.',
    })
    expect(chopLineAlertCopy({ leagueName: 'L', week: 6, direction: 'up', position: c!, playersLeft: null })).toEqual({
      title: '✅ Back above the chop line — L',
      body: "You've climbed out of the bottom 2 in week 6. You're 40 points clear of the chop line. Keep it there.",
      severity: 'low',
    })
  })
})

describe('sending', () => {
  it('tells each team that crossed, through the dispatcher, with its own dedupe key per direction', async () => {
    const d = deps({ loadWatch: vi.fn(async () => START) })
    expect(await sendChopLineAlerts(input, d)).toEqual({ outcome: 'sent', sent: 2 })
    const sent = dispatch.mock.calls.map(([p]) => p)
    expect(sent.map((p) => [p.userIds, p.type, p.category, p.severity])).toEqual([
      [['user-a'], 'guillotine_chop_line_down', 'matchup_results', 'high'],
      [['user-b'], 'guillotine_bottom_two', 'matchup_results', 'medium'],
    ])
    expect(sent[0].body).toBe('If week 6 ended now, your team would be chopped. You need 6.5 points from your 3 players left to climb out.')
    expect(sent[0]).toMatchObject({ dedupePrefix: 'guillotine-chop-line:L:2026:w6:down', actionHref: '/league/L?tab=guillotine', leagueId: 'L' })
    expect(db.events).toEqual([{ eventType: CHOP_LINE_ALERT_EVENT, metadata: expect.objectContaining({ key: '2026:w6', sent: { a: 'down', b: 'down' } }) }])
  })

  it('🛑 dedup: the same board again sends nothing, even once the throttle has passed', async () => {
    await sendChopLineAlerts(input, deps({ loadWatch: async () => START }))
    dispatch.mockClear()
    expect(await sendChopLineAlerts(input, deps({ now: at(MONDAY.getTime() + 60_000), loadWatch: async () => START }))).toEqual({ outcome: 'throttled' })
    expect(await sendChopLineAlerts(input, deps({ now: at(MONDAY.getTime() + CHOP_LINE_RECHECK_MS), loadWatch: async () => START }))).toEqual({ outcome: 'no_change' })
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('back above the line: a team told it was down hears once more when it climbs out, and the team it passed is told', async () => {
    await sendChopLineAlerts(input, deps({ loadWatch: async () => START }))
    dispatch.mockClear()
    // b's players went off: b climbs to the middle, c drops into the bottom two.
    const later = watch([['a', 95, 'chop_zone'], ['c', 121, 'danger'], ['b', 130, 'safe'], ['d', 141, 'safe']])
    expect(await sendChopLineAlerts(input, deps({ now: at(MONDAY.getTime() + CHOP_LINE_RECHECK_MS), loadWatch: async () => later }))).toEqual({ outcome: 'sent', sent: 2 })
    expect(dispatch.mock.calls.map(([p]) => [p.userIds[0], p.type, p.dedupePrefix])).toEqual([
      ['user-c', 'guillotine_bottom_two', 'guillotine-chop-line:L:2026:w6:down'],
      ['user-b', 'guillotine_chop_line_up', 'guillotine-chop-line:L:2026:w6:up'],
    ])
    // b falls back in: told nothing more this week. c climbs back out, and hears that once.
    dispatch.mockClear()
    expect(await sendChopLineAlerts(input, deps({ now: at(MONDAY.getTime() + 2 * CHOP_LINE_RECHECK_MS), loadWatch: async () => START }))).toEqual({ outcome: 'sent', sent: 1 })
    expect(dispatch.mock.calls.map(([p]) => [p.userIds[0], p.type])).toEqual([['user-c', 'guillotine_chop_line_up']])
    dispatch.mockClear()
    expect(await sendChopLineAlerts(input, deps({ now: at(MONDAY.getTime() + 3 * CHOP_LINE_RECHECK_MS), loadWatch: async () => later }))).toEqual({ outcome: 'no_change' })
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('a manager who switched matchup results off is not told, and is not recorded as told', async () => {
    const loadProfile = vi.fn(async (userId: string) => ({
      notificationPreferences: userId === 'user-a' ? { categories: { matchup_results: { enabled: false, inApp: true, email: true, sms: false } } } : null,
    }))
    expect(await sendChopLineAlerts(input, deps({ loadWatch: async () => START, loadProfile }))).toEqual({ outcome: 'sent', sent: 1 })
    expect(dispatch.mock.calls.map(([p]) => p.userIds[0])).toEqual(['user-b'])
    expect(db.events[0]!.metadata.sent).toEqual({ b: 'down' })
  })

  it('a league muted for this category is not told either', async () => {
    const loadProfile = vi.fn(async () => ({ notificationPreferences: { leagues: { L: { enabled: false } } } }))
    expect(await sendChopLineAlerts(input, deps({ loadWatch: async () => START, loadProfile }))).toEqual({ outcome: 'no_change' })
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('control: nothing sends before anyone has scored, after the last game starts, or for another week', async () => {
    let t = MONDAY.getTime()
    const next = () => at((t += CHOP_LINE_RECHECK_MS))
    expect(await sendChopLineAlerts(input, deps({ now: next(), loadWatch: async () => null }))).toEqual({ outcome: 'no_watch' })
    expect(await sendChopLineAlerts(input, deps({ now: next(), loadWatch: async () => ({ ...START, week: 7 }) }))).toEqual({ outcome: 'week_mismatch' })
    expect(await sendChopLineAlerts(input, deps({ now: at(LAST_GAME.getTime() + 60_000), loadWatch: async () => START }))).toEqual({ outcome: 'too_late' })
    expect(dispatch).not.toHaveBeenCalled()
    expect(db.events).toHaveLength(0)
  })

  it('🛑 hands "down" to the last-day warning, and treats a team it warned as told — so it can still hear "back above"', async () => {
    const lastDay = at(LAST_GAME.getTime() - 3 * 3600_000)
    db.events.push({ eventType: 'chop_zone_warning', metadata: { key: '2026:w6', warned: { c: 'chopped' } } })
    // a and b are below the line, but in the last day the warning owns that; c, warned by it, is now safe.
    expect(await sendChopLineAlerts(input, deps({ now: lastDay, loadWatch: async () => START }))).toEqual({ outcome: 'sent', sent: 1 })
    expect(dispatch.mock.calls.map(([p]) => [p.userIds[0], p.type])).toEqual([['user-c', 'guillotine_chop_line_up']])
  })

  it('score-sync\'s entry reads the league, sport and year off the season', async () => {
    const d = deps({ loadWatch: vi.fn(async () => START) })
    expect(await sendChopLineAlertsForSeason({ seasonId: 's1', week: 6 }, d)).toEqual({ outcome: 'sent', sent: 2 })
    expect(d.lastGameStart).toHaveBeenCalledWith(expect.objectContaining({ sport: 'NBA', season: 2026, week: 6 }))
    expect(d.loadWatch).toHaveBeenCalledWith('L', 6)
  })
})
