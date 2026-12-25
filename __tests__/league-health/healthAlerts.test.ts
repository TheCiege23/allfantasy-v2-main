// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * League-health alerts (lib/league-health/healthAlerts.ts, 2026-12-02): the daily commissioner job tells
 * commissioners when the score drops a band or a manager newly goes quiet for 14 days. Changes only; the first run
 * per league records without sending; state is written only when it moved.
 */

const m = vi.hoisted(() => ({
  leagues: vi.fn(),
  teams: vi.fn(async () => [] as unknown[]),
  summary: vi.fn(),
  dispatch: vi.fn(async () => undefined),
  stored: {} as Record<string, Record<string, unknown>>,
  writes: 0,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => {
  const tx = {
    $queryRaw: vi.fn(async () => []),
    league: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({ settings: m.stored[where.id] ?? {} })),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: { settings: Record<string, unknown> } }) => {
        m.writes++
        m.stored[where.id] = data.settings
      }),
    },
  }
  return {
    prisma: {
      league: { findMany: m.leagues },
      leagueTeam: { findMany: m.teams },
      $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    },
  }
})
vi.mock('@/lib/league-health/leagueHealthSummary', () => ({ buildLeagueHealthSummary: m.summary }))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: m.dispatch }))

import {
  decideHealthAlerts,
  healthAlertMessage,
  readHealthAlertState,
  runLeagueHealthAlerts,
  stateChanged,
  type HealthAlertState,
} from '@/lib/league-health/healthAlerts'

const NOW = new Date('2026-12-03T08:40:00Z')
const state = (band: HealthAlertState['band'], quiet: string[] = []): HealthAlertState => ({ band, quiet, at: '2026-12-02T08:40:00Z' })
const mgr = (rosterId: string, status: string, name = rosterId) => ({ rosterId, name, status })

describe('decideHealthAlerts', () => {
  it('first run: records the state and sends nothing, however bad the league looks', () => {
    const d = decideHealthAlerts({ previous: null, score: 30, managers: [mgr('a', 'inactive')], now: NOW })
    expect(d).toEqual({ next: { band: 'bad', quiet: ['a'], at: NOW.toISOString() }, dropped: null, newlyQuiet: [] })
  })

  it('a drop of a band alerts; staying put or improving does not', () => {
    expect(decideHealthAlerts({ previous: state('good'), score: 60, managers: [], now: NOW }).dropped).toEqual({ from: 'good', to: 'warn', score: 60 })
    expect(decideHealthAlerts({ previous: state('warn'), score: 40, managers: [], now: NOW }).dropped).toEqual({ from: 'warn', to: 'bad', score: 40 })
    expect(decideHealthAlerts({ previous: state('warn'), score: 55, managers: [], now: NOW }).dropped).toBeNull()
    expect(decideHealthAlerts({ previous: state('bad'), score: 80, managers: [], now: NOW }).dropped).toBeNull()
    // No score today (withheld): nothing to compare, no alert.
    expect(decideHealthAlerts({ previous: state('good'), score: null, managers: [], now: NOW }).dropped).toBeNull()
  })

  it('only managers newly inactive alert; one who recovered and went quiet again alerts again', () => {
    const d = decideHealthAlerts({ previous: state('good', ['a']), score: 80, managers: [mgr('a', 'inactive'), mgr('b', 'inactive'), mgr('c', 'at_risk')], now: NOW })
    expect(d.newlyQuiet.map((x) => x.rosterId)).toEqual(['b'])
    expect(d.next.quiet).toEqual(['a', 'b'])
    // `a` recovered (not inactive today): forgotten, so a later lapse is news again.
    const recovered = decideHealthAlerts({ previous: d.next, score: 80, managers: [mgr('b', 'inactive')], now: NOW })
    expect(recovered.next.quiet).toEqual(['b'])
    expect(decideHealthAlerts({ previous: recovered.next, score: 80, managers: [mgr('a', 'inactive'), mgr('b', 'inactive')], now: NOW }).newlyQuiet.map((x) => x.rosterId)).toEqual(['a'])
  })

  it('stateChanged: only when the band or the quiet set moved', () => {
    expect(stateChanged(null, state('good'))).toBe(true)
    expect(stateChanged(state('good', ['a', 'b']), { ...state('good', ['b', 'a']), at: NOW.toISOString() })).toBe(false)
    expect(stateChanged(state('good'), state('warn'))).toBe(true)
    expect(stateChanged(state('good', ['a']), state('good'))).toBe(true)
  })

  it('reads back what it wrote, and nothing from garbage', () => {
    expect(readHealthAlertState({ health_alerts: { band: 'warn', quiet: ['a', 3], at: 'x' } })).toEqual({ band: 'warn', quiet: ['a'], at: 'x' })
    expect(readHealthAlertState({ health_alerts: { band: 'warn' } })).toBeNull()
    expect(readHealthAlertState(null)).toBeNull()
  })
})

describe('healthAlertMessage', () => {
  it('a drop names the new band and the two worst reasons', () => {
    const msg = healthAlertMessage('Kingdom North', { next: state('warn'), dropped: { from: 'good', to: 'warn', score: 61 }, newlyQuiet: [] }, [
      '2 teams have been quiet for over 14 days.',
      'Only 80% of lineups are set.',
      'third reason',
    ])
    expect(msg).toEqual({
      title: "Kingdom North's health dropped to 61",
      body: 'It is now Worth watching (was Healthy). 2 teams have been quiet for over 14 days. Only 80% of lineups are set. Open the Commissioner Hub to nudge them or see why.',
    })
  })

  it('quiet managers by name, summarised past two', () => {
    const one = healthAlertMessage('KN', { next: state('good'), dropped: null, newlyQuiet: [mgr('a', 'inactive', 'Taco Tuesday')] }, [])
    expect(one!.title).toBe('A manager has gone quiet in KN')
    expect(one!.body).toMatch(/^Taco Tuesday has not made a move in 14 days\./)
    const many = healthAlertMessage('KN', { next: state('good'), dropped: null, newlyQuiet: ['A', 'B', 'C', 'D'].map((n) => mgr(n, 'inactive', n)) }, [])
    expect(many!.title).toBe('4 managers have gone quiet in KN')
    expect(many!.body).toMatch(/^A, B and 2 more have not made a move/)
  })

  it('nothing changed: no message', () => {
    expect(healthAlertMessage('KN', { next: state('good'), dropped: null, newlyQuiet: [] }, [])).toBeNull()
  })
})

describe('runLeagueHealthAlerts', () => {
  const league = (id: string, settings: Record<string, unknown> = {}) => ({ id, name: 'Kingdom North', userId: 'owner', platform: 'allfantasy', settings })
  const summary = (score: number | null, managers: unknown[] = [], phase = 'in_season') => ({
    phase,
    managers,
    score: score == null ? { available: false, reason: 'x' } : { available: true, score, why: { activity: [{ text: 'Lineups set by 70% of teams.', tone: 'bad' }] } },
  })

  beforeEach(() => {
    vi.clearAllMocks()
    m.stored = {}
    m.writes = 0
    m.teams.mockResolvedValue([{ claimedByUserId: 'co' }])
  })

  it('first run records the state without sending; the next day a drop alerts owner and co-commissioner', async () => {
    m.leagues.mockResolvedValue([league('L')])
    m.summary.mockResolvedValue(summary(82))
    expect(await runLeagueHealthAlerts({ now: NOW })).toMatchObject({ checked: 1, alerted: 0, failed: 0 })
    expect(m.dispatch).not.toHaveBeenCalled()
    expect(m.stored.L.health_alerts).toMatchObject({ band: 'good' })

    m.leagues.mockResolvedValue([league('L', m.stored.L)])
    m.summary.mockResolvedValue(summary(58))
    expect(await runLeagueHealthAlerts({ now: NOW })).toMatchObject({ checked: 1, alerted: 1 })
    expect(m.dispatch).toHaveBeenCalledWith(expect.objectContaining({
      userIds: ['owner', 'co'],
      category: 'commissioner_alerts',
      type: 'league_health_alert',
      title: "Kingdom North's health dropped to 58",
      actionHref: '/league/L?view=commissioner',
    }))
    expect(String((m.dispatch.mock.calls[0] as unknown[])[0] && (m.dispatch.mock.calls[0][0] as { body: string }).body)).toMatch(/Lineups set by 70% of teams\./)
  })

  it('🛑 the same state again: no alert and no write (a daily write would reorder Find a League)', async () => {
    m.leagues.mockResolvedValue([league('L', { health_alerts: { band: 'warn', quiet: [], at: '2026-12-02T08:40:00Z' } })])
    m.summary.mockResolvedValue(summary(60))
    await runLeagueHealthAlerts({ now: NOW })
    expect(m.dispatch).not.toHaveBeenCalled()
    expect(m.writes).toBe(0)
  })

  it('between seasons: skipped, state untouched', async () => {
    m.leagues.mockResolvedValue([league('L', { health_alerts: { band: 'good', quiet: [], at: 'x' } })])
    m.summary.mockResolvedValue(summary(null, [], 'not_in_season'))
    expect(await runLeagueHealthAlerts({ now: NOW })).toMatchObject({ checked: 0, skipped: 1 })
    expect(m.writes).toBe(0)
  })

  it('a league that throws is counted and the run goes on', async () => {
    m.leagues.mockResolvedValue([league('BAD'), league('OK')])
    m.summary.mockImplementation(async (id: string) => {
      if (id === 'BAD') throw new Error('boom')
      return summary(80)
    })
    expect(await runLeagueHealthAlerts({ now: NOW })).toMatchObject({ failed: 1, checked: 1 })
  })

  it('imported leagues are never read (they are filtered to AllFantasy platforms)', async () => {
    m.leagues.mockResolvedValue([])
    await runLeagueHealthAlerts({ now: NOW })
    const where = (m.leagues.mock.calls[0][0] as { where: { platform: { in: string[] } } }).where
    expect(where.platform.in).not.toContain('sleeper')
    expect(where.platform.in.length).toBeGreaterThan(0)
  })
})

describe('wiring', () => {
  it('the daily commissioner job runs the alerts, and a failure there never takes the job down', () => {
    const src = readFileSync(resolve(process.cwd(), 'app/api/cron/commissioner-workspace-refresh/route.ts'), 'utf8')
    expect(src).toMatch(/const healthAlerts = await runLeagueHealthAlerts\(\{ leagueId \}\)\.catch\(/)
    expect(src).toMatch(/healthAlertsSent: r\.healthAlerts\.alerted/)
  })

  it('then scores imported leagues, last, in the time that is left, and a failure there never takes the job down', () => {
    const src = readFileSync(resolve(process.cwd(), 'app/api/cron/commissioner-workspace-refresh/route.ts'), 'utf8')
    expect(src).toMatch(/const importedHealth = await recordImportedHealthPoints\(\{\s*leagueId,\s*budgetMs: Math\.min\(60_000, 230_000 - \(Date\.now\(\) - startedAt\)\),\s*\}\)\.catch\(/)
    expect(src.indexOf('await recordImportedHealthPoints(')).toBeGreaterThan(src.indexOf('await runWeeklyCommishDigests('))
    expect(src).toMatch(/importedHealthScored: r\.importedHealth\.scored/)
  })
})
