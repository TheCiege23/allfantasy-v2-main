import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accountHelp, careerRecord, localSlate } from '@/lib/chimmy/intelligenceReads'
import { SPORTS, helpTopic } from '@/lib/chimmy/intelligence'
import { buildRealGameResults } from '@/lib/chimmy/tools/realGameResults'

const h = vi.hoisted(() => ({
  games: vi.fn(),
  profile: vi.fn(),
  career: vi.fn(),
  notices: vi.fn(),
  balance: vi.fn(),
  ledger: vi.fn(),
  allowance: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    userProfile: { findUnique: h.profile },
    sportsGame: { findMany: h.games },
    platformNotification: { findMany: h.notices },
  },
}))
vi.mock('@/lib/time-engine/resolveTimezone', () => ({ resolveUserTimezone: (tz: string) => tz }))
vi.mock('@/lib/time-engine/serverClock', () => ({ getServerNowUTC: () => new Date() }))
vi.mock('@/lib/core-app/careerScreen', () => ({ getCareerScreen: h.career }))
vi.mock('@/lib/core-app/careerModel', () => ({ NO_CAREER_FILTER: { league: null } }))
vi.mock('@/lib/chimmy/tools/realStatsTools', () => ({ normalizeStatsSport: (sport: string) => sport }))
vi.mock('@/lib/chimmy-alerts/ChimmyAlertPreferencesService', () => ({
  loadChimmyAlertPreferences: async () => ({ frequency: 'normal', mutedClasses: [], mutedTypes: [] }),
}))
vi.mock('@/lib/tokens/TokenBalanceResolver', () => ({
  TokenBalanceResolver: class {
    resolveForUser = h.balance
  },
}))
vi.mock('@/lib/tokens/TokenSpendService', () => ({
  TokenSpendService: class {
    listUsageHistory = h.ledger
  },
}))

const now = new Date('2026-11-02T03:30:00Z')
const game = {
  sport: 'NFL',
  homeTeam: 'Buffalo Bills',
  awayTeam: 'Pittsburgh Steelers',
  status: 'in_progress',
  startTime: now,
  fetchedAt: now,
  homeScore: 14,
  awayScore: 10,
  source: 'fixture',
}

beforeEach(() => {
  vi.clearAllMocks()
  h.profile.mockResolvedValue({ timezone: 'America/New_York' })
})

describe('Chimmy verified reads', () => {
  it.each(SPORTS)('counts %s after deduplication across the fall clock change', async (sport) => {
    h.games.mockResolvedValue([
      { ...game, sport },
      { ...game, sport, source: 'second feed' },
      { ...game, sport, startTime: new Date('2026-11-01T23:00:00Z') },
      { ...game, sport, startTime: new Date('2026-11-01T22:30:00Z'), status: 'postponed' },
    ])
    const text = await localSlate('How many ' + sport + ' games tonight?', 'viewer', now)
    expect(text).toContain('2 listed games')
    expect(h.games.mock.calls[0]![0].where).toMatchObject({
      sport: { in: [sport] },
      startTime: { gte: new Date('2026-11-01T22:00:00Z'), lte: new Date('2026-11-02T04:59:59.999Z') },
    })
    expect(h.profile).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'viewer' } }))
  })
  it.each(SPORTS)('never reports stale %s data as a live score', async (sport) => {
    h.games.mockResolvedValue([{ ...game, sport, fetchedAt: new Date(now.getTime() - 301000) }])
    expect(await buildRealGameResults({ sport }, now)).toContain('current status unverified')
    h.games.mockResolvedValue([{ ...game, sport }])
    expect(await buildRealGameResults({ sport }, now)).toContain('away 10, home 14')
  })
  it('does not fabricate empty schedules', async () => {
    h.games.mockResolvedValue([])
    expect(await localSlate('How many games today?', 'viewer', now)).toContain('No fixtures verified')
    h.games.mockResolvedValue(Array(5001).fill(game))
    expect(await localSlate('How many games today?', 'viewer', now)).toContain('Too many provider records')
  })
  it('scopes both imported and native records to the same viewer and year', async () => {
    h.career.mockResolvedValue({ data: { wins: 8, losses: 4, ties: 1, leaguesPlayed: 1, championships: 0 } })
    const answer = await careerRecord('My NFL record on Sleeper and AllFantasy in 2025', 'viewer')
    for (const platform of ['sleeper', 'allfantasy']) {
      expect(h.career).toHaveBeenCalledWith(
        'viewer',
        expect.objectContaining({ platform, sport: 'NFL', fromSeason: 2025, toSeason: 2025 }),
        'overview',
      )
    }
    expect(answer).toContain('8-4-1')
    h.career.mockResolvedValue({ data: { leaguesPlayed: 0 } })
    expect(await careerRecord('My career record', 'viewer')).toContain('No finished seasons')
  })
  it.each(['Free Chimmy', 'AF Pro', 'AF Legacy', 'AF Commissioner', 'AF Supreme'])(
    'displays resolved %s usage without spending',
    async (planName) => {
      const limit = planName === 'Free Chimmy' ? 2 : 100
      h.allowance.mockResolvedValue({ planName, limit, remaining: 0, resetsAt: '2026-12-31T00:00:00Z' })
      h.balance.mockResolvedValue({ balance: 42 })
      h.ledger.mockResolvedValue([
        {
          entryType: 'spend',
          tokenDelta: -10,
          createdAt: '2026-12-30T12:00:00Z',
          metadata: { secret: 'private' },
        },
      ])
      const text = await accountHelp('tokens', 'Show token history', 'viewer', null, null, h.allowance)
      expect(text).toContain(planName + ' • 0 of ' + limit)
      expect(text).toContain('Balance 42')
      expect(text).not.toContain('private')
      expect(h.ledger).toHaveBeenCalledWith('viewer', { limit: 5 })
    },
  )
  it('briefing counts only undismissed unique alerts for this account', async () => {
    expect(helpTopic('My daily briefing')).toBe('briefing')
    h.notices.mockResolvedValue([
      { meta: { alertType: 'injury', dedupeKey: 'one' } },
      { meta: { alertType: 'injury', dedupeKey: 'one' } },
      { meta: { lifecycleState: 'dismissed' } },
    ])
    const text = await accountHelp('briefing', 'My daily briefing', 'viewer', null, null, h.allowance)
    expect(h.notices.mock.calls[0]![0].where).toMatchObject({
      userId: 'viewer',
      type: 'chimmy_alert',
      readAt: null,
    })
    expect(text).toContain('injury • 1')
    expect(h.balance).not.toHaveBeenCalled()
  })
})
