// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * lib/league-health/leagueHealthSummary.ts — the one league-health read behind the Settings hub's meter, the Decide
 * tab's redraft panel and the League Intelligence page (2026-12-02). Format rules: best ball has no empty-starter
 * flags; an AllFantasy league between seasons gets no score and no quiet-manager flags, but its open teams.
 */

const m = vi.hoisted(() => ({
  league: vi.fn(),
  teams: vi.fn(async () => [] as unknown[]),
  // The league's season stage (weeklyChecklistService `seasonStage`).
  phase: vi.fn(async () => 'in_season'),
  hub: vi.fn(),
  managers: vi.fn(),
  orphans: vi.fn(async () => ({ totalTeams: 12, orphanCount: 2, ownedTeamNames: [], eliminatedTeamNames: [] })),
  // The league row the locked settings writes read and write (lib/league-health/leagueHealthSummary updateSettingsLocked).
  stored: { settings: {} as Record<string, unknown> },
  rosters: vi.fn(async () => [] as unknown[]),
  users: vi.fn(async () => [] as unknown[]),
  dispatch: vi.fn(async () => undefined),
  // An imported league's managers and their synced moves.
  moves: vi.fn(async () => ({ native: false, managers: null, window: null }) as unknown),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => {
  const tx = {
    $queryRaw: vi.fn(async () => []),
    league: {
      findUnique: vi.fn(async () => ({ settings: m.stored.settings })),
      update: vi.fn(async ({ data }: { data: { settings: Record<string, unknown> } }) => { m.stored.settings = data.settings }),
    },
  }
  return {
    prisma: {
      league: { findUnique: m.league },
      leagueTeam: { findMany: m.teams },
      roster: { findMany: m.rosters },
      appUser: { findMany: m.users },
      $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    },
  }
})
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: m.dispatch }))
vi.mock('@/lib/commissioner/weeklyChecklistService', async () => {
  const real = await vi.importActual<Record<string, unknown>>('@/lib/commissioner/weeklyChecklistService')
  return { ...real, nativeSeasonStages: async (ids: string[]) => new Map(await Promise.all(ids.map(async (id) => [id, await m.phase()] as const))) }
})
vi.mock('@/lib/commissioner-hub/commissionerHubHealth', () => ({ getCommissionerHubHealthForUser: m.hub }))
vi.mock('@/lib/commissioner-hub/managerHealth', () => ({ getLeagueManagerHealth: m.managers }))
vi.mock('@/lib/commissioner-workspace/rosterReads', () => ({ readOrphanTeamCounts: m.orphans }))
vi.mock('@/lib/core-app/commissioner/memberActivityReads', () => ({ readMemberActivityInputs: m.moves }))

import { buildLeagueHealthSummary, nudgeManagers, warnManager } from '@/lib/league-health/leagueHealthSummary'

const NATIVE = { id: 'L', name: 'Kingdom North', platform: 'allfantasy', settings: {}, sport: 'NFL', season: 2026, status: 'active', lastSyncedAt: null,
  leagueType: 'redraft', leagueVariant: null, isDynasty: false, bestBallMode: false, guillotineMode: false }

const snapshot = { leagueId: 'L', source: 'database', dataConfidence: 'high', healthScore: 76, overallStatus: 'healthy', engagementScore: 70, fairnessScore: 80,
  sustainabilityScore: 75, confidencePct: 90, summary: 'Lineups are set.', participation: { activeManagers: 11, totalManagers: 12, score: 88 },
  teamCount: 12,
  metrics: { activeManagers: 11, inactiveTeams: 1, lineupSubmissionRate: 0.92, tradeActivity: 2, waiverActivity: 9, chatMessagesLast7Days: 30 },
  scoreInputs: { waiverType: 'FAAB', tradeReviewProcess: 'commissioner', abandonedTeams: 0, disputeCount: 0, unresolvedDisputes: 0, departureSignals: 0 } }

const row = (over: Record<string, unknown>) => ({ rosterId: 'r', managerName: null, teamName: 'Team', lineupsSet: 7, expectedStarters: 9, lastActionAt: null, status: 'at_risk', ...over })

beforeEach(() => {
  vi.clearAllMocks()
  m.stored.settings = {}
  m.rosters.mockResolvedValue([])
  m.users.mockResolvedValue([])
  m.league.mockResolvedValue(NATIVE)
  m.phase.mockResolvedValue('in_season')
  m.hub.mockResolvedValue([snapshot])
  m.managers.mockResolvedValue({ rows: [row({ rosterId: 'a', lastActionAt: new Date(Date.now() - 2 * 86_400_000).toISOString() })] })
})

describe('in season', () => {
  it('an AllFantasy redraft league: the score, its format, and a manager with empty starters', async () => {
    const out = await buildLeagueHealthSummary('L', 'viewer')
    expect(out).toMatchObject({ source: { kind: 'native' }, format: 'redraft', phase: 'in_season', score: { available: true, score: expect.any(Number) } })
    expect(out!.managers).toEqual([expect.objectContaining({ rosterId: 'a', emptyStarters: 2 })])
  })

  it('best ball: no empty-starter flag, and a team at risk only for its lineup is not listed', async () => {
    m.league.mockResolvedValue({ ...NATIVE, bestBallMode: true })
    const out = await buildLeagueHealthSummary('L', 'viewer')
    expect(out!.format).toBe('best_ball')
    expect(out!.managers).toEqual([])
  })

  it('best ball still lists a manager who has genuinely gone quiet, without the lineup count', async () => {
    m.league.mockResolvedValue({ ...NATIVE, bestBallMode: true })
    m.managers.mockResolvedValue({ rows: [row({ rosterId: 'q', lastActionAt: new Date(Date.now() - 9 * 86_400_000).toISOString() })] })
    const out = await buildLeagueHealthSummary('L', 'viewer')
    expect(out!.managers).toEqual([expect.objectContaining({ rosterId: 'q', emptyStarters: 0, issues: ['No roster move in 9 days'] })])
  })

  it('a Guillotine league says so, so the meter can note chopped teams are not counted', async () => {
    m.league.mockResolvedValue({ ...NATIVE, guillotineMode: true })
    expect((await buildLeagueHealthSummary('L', 'viewer'))!.format).toBe('guillotine')
  })

  it('an imported league: scored from its sync, never asked for a season phase', async () => {
    const syncedAt = new Date(Date.now() - 3_600_000)
    m.league.mockResolvedValue({ ...NATIVE, platform: 'espn', lastSyncedAt: syncedAt })
    const out = await buildLeagueHealthSummary('L', 'viewer')
    expect(out).toMatchObject({ source: { kind: 'imported', platform: 'espn', syncedAt: syncedAt.toISOString() }, format: null, phase: 'in_season' })
    expect(m.phase).not.toHaveBeenCalled()
  })
})

/*
 * 2026-12-25: this read left an imported league's managers out of its score, so one with 8 of 12 gone quiet scored 74
 * here and 42 on /core's hub, and the "why" said "0 of 12 managers active" for every imported league.
 */
describe('an imported league', () => {
  const IMPORTED = { ...NATIVE, platform: 'sleeper', status: 'in_season', lastSyncedAt: new Date(Date.now() - 3_600_000) }
  const passed = async () => (m.hub.mock.calls[0]![2] as { importedActivity?: Promise<unknown> }).importedActivity

  it('is scored with its managers counted from the synced moves', async () => {
    m.league.mockResolvedValue(IMPORTED)
    m.teams.mockResolvedValue(['One', 'Two', 'Three'].map((teamName, i) => ({ id: `t${i}`, externalId: String(i + 1), teamName, ownerName: teamName, platformUserId: `u${i}`, claimedByUserId: null, isOrphan: false })))
    m.moves.mockResolvedValue({
      native: false, inactivityExpected: true, eliminated: null, windowDays: 14,
      managers: [{ managerName: 'One', currentCount: 3, priorCount: 0, lastActionAt: new Date() }],
      window: { lastActivityAt: new Date(), eventCount: 3 },
    })
    await buildLeagueHealthSummary('L', 'viewer')
    expect(await passed()).toEqual({ active: 1, inactive: 2 })
    // Its weekly score is marked as made this way, so an older one is never compared with it.
    expect((m.stored.settings.health_history as unknown[])[0]).toMatchObject({ score: 76, rules: 2 })
  })

  it('an AllFantasy league is untouched: no imported reads, and its scores carry no mark', async () => {
    await buildLeagueHealthSummary('L', 'viewer')
    expect(m.moves).not.toHaveBeenCalled()
    expect(await passed()).toBeUndefined()
    expect((m.stored.settings.health_history as unknown[])[0]).toEqual({ at: expect.any(String), score: 76 })
  })

  it('unreadable moves leave that part out rather than calling everyone idle', async () => {
    m.league.mockResolvedValue(IMPORTED)
    m.moves.mockRejectedValue(new Error('db down'))
    expect((await buildLeagueHealthSummary('L', 'viewer'))!.score.available).toBe(true)
    expect(await passed()).toBeNull()
  })

  it.each([
    ['its season is over', { status: 'complete' }, /not playing right now/],
    ['it has not drafted', { status: 'pre_draft' }, /not playing right now/],
    ['its sync stopped 5 days ago', { lastSyncedAt: new Date(Date.now() - 5 * 86_400_000) }, /last read this league 5 days ago/],
    ['it never synced', { lastSyncedAt: null }, /never synced/],
  ])('no score when %s, and none is saved', async (_why, over, reason) => {
    m.league.mockResolvedValue({ ...IMPORTED, ...over })
    const out = await buildLeagueHealthSummary('L', 'viewer')
    expect(out!.score).toEqual({ available: false, reason: expect.stringMatching(reason) })
    expect(m.hub).not.toHaveBeenCalled()
    expect(m.stored.settings.health_history).toBeUndefined()
  })
})

describe('between seasons', () => {
  it('no score, nobody flagged as quiet, and the open teams to fill', async () => {
    m.phase.mockResolvedValue('between_seasons')
    m.league.mockResolvedValue({ ...NATIVE, leagueType: 'dynasty', isDynasty: true })
    const out = await buildLeagueHealthSummary('L', 'viewer')
    expect(out).toMatchObject({ format: 'dynasty', phase: 'not_in_season', openTeams: 2, managers: [], score: { available: false, reason: expect.stringMatching(/between seasons/) } })
    // The activity score is never computed for a league that has no season to read.
    expect(m.hub).not.toHaveBeenCalled()
    expect(m.managers).not.toHaveBeenCalled()
  })

  it('before its first season a league is not told it is between seasons', async () => {
    m.phase.mockResolvedValue('before_first_season')
    m.league.mockResolvedValue(NATIVE)
    const out = await buildLeagueHealthSummary('L', 'viewer')
    expect(out).toMatchObject({ phase: 'not_in_season', firstSeason: true, managers: [], score: { available: false } })
    expect(out?.score.available === false && out.score.reason).not.toMatch(/between seasons|comes back/)
    expect(out?.score.available === false && out.score.reason).toMatch(/has not played yet/)
  })

  it('a league that has played is between seasons, not new', async () => {
    m.phase.mockResolvedValue('between_seasons')
    m.league.mockResolvedValue(NATIVE)
    expect(await buildLeagueHealthSummary('L', 'viewer')).toMatchObject({ firstSeason: false })
  })
})

describe('one read for every surface', () => {
  const src = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8')
  it('the health-summary route and the Intelligence page both use it', () => {
    expect(src('app/api/commissioner/leagues/[leagueId]/health-summary/route.ts')).toMatch(/buildLeagueHealthSummary\(leagueId, userId\)/)
    const page = src('app/league/[leagueId]/intelligence/page.tsx')
    expect(page).toMatch(/buildLeagueHealthSummary\(leagueId, userId\)/)
    // 🛑 The rule that blanked every AllFantasy league's score on that page.
    expect(page).not.toMatch(/withhold = snapshot\.dataConfidence === 'low' \|\| !league\.lastSyncedAt/)
  })
})

describe('trend, why and nudges (2026-12-02)', () => {
  const NOWISH = Date.now()
  const ago = (d: number) => new Date(NOWISH - d * 86_400_000).toISOString()

  it('saves this week’s point under the row lock, and reports the change from last week', async () => {
    m.league.mockResolvedValue({ ...NATIVE, settings: { health_history: [{ at: ago(14), score: 60 }, { at: ago(7), score: 66 }] } })
    m.stored.settings = { keep: 'me', health_history: [{ at: ago(14), score: 60 }, { at: ago(7), score: 66 }] }
    const out = await buildLeagueHealthSummary('L', 'viewer')
    const score = (out!.score as { score: number }).score
    expect(out!.score).toMatchObject({ available: true, history: [60, 66], change: { change: score - 66, days: 7 } })
    // Appended, other settings untouched.
    expect(m.stored.settings.keep).toBe('me')
    expect((m.stored.settings.health_history as unknown[]).length).toBe(3)
  })

  it('no second point inside the week', async () => {
    m.league.mockResolvedValue({ ...NATIVE, settings: { health_history: [{ at: ago(2), score: 70 }] } })
    m.stored.settings = { health_history: [{ at: ago(2), score: 70 }] }
    await buildLeagueHealthSummary('L', 'viewer')
    expect((m.stored.settings.health_history as unknown[]).length).toBe(1)
  })

  it('each bar carries its facts', async () => {
    const out = await buildLeagueHealthSummary('L', 'viewer')
    const why = (out!.score as { why: Record<string, Array<{ text: string }>> }).why
    expect(why.activity.map((f) => f.text)).toContain('2 trades and 9 waiver claims in the last 7 days.')
    expect(why.fairness.map((f) => f.text)).toContain('Trades are reviewed before they go through.')
  })

  it('managers carry a nudge state: available, sent today, or unreachable (no AllFantasy account, or the viewer)', async () => {
    m.managers.mockResolvedValue({ rows: [
      row({ rosterId: 'a', lastActionAt: ago(9) }),
      row({ rosterId: 'b', lastActionAt: ago(10) }),
      row({ rosterId: 'c', lastActionAt: ago(11) }),
      row({ rosterId: 'd', lastActionAt: ago(12) }),
    ] })
    m.rosters.mockResolvedValue([
      { id: 'a', managerUserId: 'ua', platformUserId: 'x' },
      { id: 'b', managerUserId: null, platformUserId: 'ub' },
      { id: 'c', managerUserId: null, platformUserId: 'ghost' },
      { id: 'd', managerUserId: 'viewer', platformUserId: 'viewer' },
    ])
    m.users.mockResolvedValue([{ id: 'ua' }, { id: 'ub' }, { id: 'viewer' }])
    m.league.mockResolvedValue({ ...NATIVE, settings: { health_nudges: { ub: ago(0.2) } } })
    const out = await buildLeagueHealthSummary('L', 'viewer')
    expect(Object.fromEntries(out!.managers.map((c) => [c.rosterId, c.nudge]))).toEqual({ a: 'available', b: 'sent', c: 'unavailable', d: 'unavailable' })
  })

  it('an imported league offers no nudges', async () => {
    m.league.mockResolvedValue({ ...NATIVE, platform: 'sleeper', lastSyncedAt: new Date() })
    const out = await buildLeagueHealthSummary('L', 'viewer')
    expect(out!.managers.every((c) => c.nudge === undefined)).toBe(true)
  })
})

describe('nudgeManagers', () => {
  beforeEach(() => {
    m.league.mockResolvedValue({ ...NATIVE, name: 'Kingdom North' })
    m.rosters.mockResolvedValue([
      { id: 'a', managerUserId: 'ua', platformUserId: 'x' },
      { id: 'b', managerUserId: 'ub', platformUserId: 'y' },
      { id: 'me', managerUserId: 'viewer', platformUserId: 'viewer' },
    ])
    m.users.mockResolvedValue([{ id: 'ua' }, { id: 'ub' }, { id: 'viewer' }])
    m.managers.mockResolvedValue({ rows: [row({ rosterId: 'a', lineupsSet: 7, expectedStarters: 9 }), row({ rosterId: 'b', lineupsSet: 9, expectedStarters: 9 })] })
  })

  it('records then notifies each manager once, with what they are missing; never the commissioner', async () => {
    const out = await nudgeManagers('L', 'viewer', ['a', 'b', 'me'])
    expect(out).toEqual({ sent: 2, alreadyNudged: 0, unreachable: 1 })
    expect(Object.keys(m.stored.settings.health_nudges as object).sort()).toEqual(['ua', 'ub'])
    expect(m.dispatch).toHaveBeenCalledTimes(2)
    const toA = m.dispatch.mock.calls.find((c) => (c[0] as { userIds: string[] }).userIds[0] === 'ua')![0] as Record<string, unknown>
    expect(toA).toMatchObject({ category: 'league_announcements', type: 'league_health_nudge', title: 'Your commissioner in Kingdom North is checking in', actionLabel: 'Set lineup' })
    expect(String(toA.body)).toMatch(/2 empty starters/)
    const toB = m.dispatch.mock.calls.find((c) => (c[0] as { userIds: string[] }).userIds[0] === 'ub')![0] as Record<string, unknown>
    expect(String(toB.body)).toMatch(/since your last move/)
  })

  it('🛑 a second press the same day sends nothing', async () => {
    await nudgeManagers('L', 'viewer', ['a'])
    m.dispatch.mockClear()
    expect(await nudgeManagers('L', 'viewer', ['a'])).toEqual({ sent: 0, alreadyNudged: 1, unreachable: 0 })
    expect(m.dispatch).not.toHaveBeenCalled()
  })

  it('imported leagues: refused', async () => {
    m.league.mockResolvedValue({ ...NATIVE, platform: 'sleeper' })
    expect(await nudgeManagers('L', 'viewer', ['a'])).toBeNull()
    expect(m.dispatch).not.toHaveBeenCalled()
  })
})

describe('warnManager — the commissioner\u2019s own words, once a week (2026-12-05)', () => {
  beforeEach(() => {
    m.league.mockResolvedValue({ ...NATIVE, name: 'Kingdom North' })
    m.rosters.mockResolvedValue([
      { id: 'a', managerUserId: 'ua', platformUserId: 'x' },
      { id: 'me', managerUserId: 'viewer', platformUserId: 'viewer' },
      { id: 'ghost', managerUserId: null, platformUserId: 'nobody' },
    ])
    m.users.mockResolvedValue([{ id: 'ua' }, { id: 'viewer' }])
  })

  it('records, then sends the message as written, with the spaces tidied', async () => {
    const out = await warnManager('L', 'viewer', 'a', '  Set your lineup,\n  please.  ')
    expect(out).toEqual({ sent: true, alreadyWarned: false })
    expect(Object.keys(m.stored.settings.health_warns as object)).toEqual(['ua'])
    // A warning is not a nudge: the nudge record is untouched.
    expect(m.stored.settings.health_nudges).toBeUndefined()
    expect(m.dispatch).toHaveBeenCalledTimes(1)
    expect(m.dispatch.mock.calls[0]![0]).toMatchObject({
      userIds: ['ua'], type: 'league_health_warn', title: 'A message from your commissioner in Kingdom North', body: 'Set your lineup, please.',
    })
  })

  it('🛑 a second warning inside the week sends nothing', async () => {
    await warnManager('L', 'viewer', 'a', 'One')
    m.dispatch.mockClear()
    expect(await warnManager('L', 'viewer', 'a', 'Two')).toEqual({ sent: false, alreadyWarned: true })
    expect(m.dispatch).not.toHaveBeenCalled()
  })

  it('refuses an empty or too-long message, the commissioner\u2019s own team, and a team with no account', async () => {
    expect(await warnManager('L', 'viewer', 'a', '   ')).toEqual({ error: 'Write a message first.' })
    expect(await warnManager('L', 'viewer', 'a', 'x'.repeat(601))).toEqual({ error: 'Keep the message under 600 characters.' })
    expect(await warnManager('L', 'viewer', 'me', 'Hi')).toEqual({ error: 'That team has no AllFantasy account to send to.' })
    expect(await warnManager('L', 'viewer', 'ghost', 'Hi')).toEqual({ error: 'That team has no AllFantasy account to send to.' })
    expect(m.dispatch).not.toHaveBeenCalled()
  })

  it('imported leagues: refused', async () => {
    m.league.mockResolvedValue({ ...NATIVE, platform: 'sleeper' })
    expect(await warnManager('L', 'viewer', 'a', 'Hi')).toBeNull()
    expect(m.dispatch).not.toHaveBeenCalled()
  })

  it('a manager warned this week reads `warned` on the meter', async () => {
    m.managers.mockResolvedValue({ rows: [row({ rosterId: 'a', status: 'inactive', lastActionAt: new Date(Date.now() - 9 * 86_400_000).toISOString() })] })
    m.league.mockResolvedValue({ ...NATIVE, settings: { health_warns: { ua: new Date(Date.now() - 3 * 86_400_000).toISOString() } } })
    const out = await buildLeagueHealthSummary('L', 'viewer')
    expect(out!.managers[0]).toMatchObject({ rosterId: 'a', warned: true, idleDays: 9 })
  })
})
