import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET } from '@/app/api/commissioner/leagues/[leagueId]/deadline-autopilot/route'
import { previewDeadline } from '@/lib/deadline-autopilot/previewDeadline'
import { nextReminderWindow, type LeagueDeadline } from '@/lib/deadline-autopilot/autopilot'

const m = vi.hoisted(() => ({
  session: vi.fn(), access: vi.fn(), league: vi.fn(), teams: vi.fn(), keepers: vi.fn(), rosters: vi.fn(),
  records: vi.fn(), accounts: vi.fn(), email: vi.fn(), plan: vi.fn(), dispatch: vi.fn(), write: vi.fn(),
}))
vi.mock('next-auth', () => ({ getServerSession: m.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league/commissionerAccess', () => ({ commissionerAccessResponse: m.access }))
vi.mock('@/lib/user-settings', () => ({ getSettingsProfile: m.write }))
vi.mock('@/lib/subscription/FeatureGateService', () => ({
  FeatureGateService: class { evaluateUserFeatureAccess = m.plan },
}))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: m.dispatch }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: m.league, update: m.write }, leagueTeam: { findMany: m.teams },
    redraftRoster: { findMany: m.rosters }, redraftSeason: { findFirst: async () => ({ id: 'old' }) },
    keeperSelectionSession: { findMany: m.keepers }, keeperRecord: { findMany: m.records },
    appUser: { findMany: m.accounts }, emailPreference: { findMany: m.email }, $transaction: m.write,
  },
}))

const now = new Date('2027-03-14T06:30:00.000Z')
const at = '2027-03-15T07:30:00.000Z'
const custom = { id: 'T', kind: 'trade', label: 'Trade deadline', at }
const league = (enabled = true, sent = {}, rows = [custom]) => ({ id: 'L', userId: 'owner',
  settings: { deadline_autopilot: { enabled, custom: rows, sent } } })
const preview = () => previewDeadline('L', 'custom:T', at, now)
const user = (id: string, prefs: unknown = {}) => ({
  id, username: 'Manager ' + id, email: id + '@private.org', webPushSubscriptions: [] as { endpoint: string; userAgent: string }[],
  profile: { notificationPreferences: prefs, timezone: 'America/New_York', phone: '555-0123', phoneVerifiedAt: new Date() },
})
const prefs = (patch = {}) => ({ categories: { league_announcements:
  { enabled: true, inApp: false, sms: false, email: false, push: false, ...patch } } })
async function route() {
  const request = new NextRequest('https://example.org/api?preview=custom%3AT&at=' + encodeURIComponent(at))
  const response = await GET(request, { params: Promise.resolve({ leagueId: 'L' }) })
  if (!response) throw new Error('Missing deadline preview response')
  return response
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('DEADLINE_AUTOPILOT_ENABLED', '1')
  m.access.mockResolvedValue(null)
  m.session.mockResolvedValue({ user: { id: 'commissioner' } })
  m.league.mockResolvedValue(league())
  m.plan.mockResolvedValue({ allowed: true })
  m.keepers.mockResolvedValue([])
  m.teams.mockResolvedValue(['a', 'b', 'c', 'd', 'a'].map(claimedByUserId => ({ claimedByUserId })))
  m.accounts.mockResolvedValue([user('a'), user('b', { globalEnabled: false }),
    user('c', { leagues: { L: { mutedCategories: ['league_announcements'] } } })])
  m.email.mockResolvedValue([])
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  expect(m.write).not.toHaveBeenCalled()
  expect(m.dispatch).not.toHaveBeenCalled()
})

describe('read-only reminder preview', () => {
  it('requires league scope before reading any audience and prohibits caching', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
    m.session.mockResolvedValueOnce(null)
    expect((await route()).status).toBe(401)
    m.access.mockResolvedValueOnce(new Response(null, { status: 403 }))
    expect((await route()).status).toBe(403)
    expect(m.access).toHaveBeenCalledWith('L', 'commissioner', 'league')
    expect(m.league).not.toHaveBeenCalled()
    const ok = await route()
    expect(ok.status).toBe(200)
    expect(ok.headers.get('cache-control')).toContain('no-store')
    expect((await ok.json()).audience).toHaveLength(4)
    m.league.mockResolvedValueOnce(league(true, {}, []))
    expect((await route()).status).toBe(409)
  })

  it('deduplicates managers and returns reasons without contact details, settings or internal IDs', async () => {
    const result = await preview()
    expect(result?.audience.map(u => u.now)).toEqual(['custom', 'preferences', 'preferences', 'unavailable'])
    expect(result?.audience[0]).toEqual({ name: 'Manager a', now: 'custom', next: 'custom' })
    expect(JSON.stringify(result)).not.toMatch(/private.org|555-0123|userId|globalEnabled|mutedCategories|New_York/)
    expect(result?.next).toEqual({ stage: '72h', at: now.toISOString(), due: true })
  })

  it('respects category, consent, email opt-out and device switches', async () => {
    const desktop = { endpoint: 'https://push.invalid/private', userAgent: 'Desktop' }
    m.accounts.mockResolvedValue([
      user('a', prefs({ enabled: false, inApp: true })), user('b', prefs({ sms: true })),
      user('c', prefs({ email: true })), { ...user('d', { ...prefs({ push: true }), pushDevices: { desktop: false } }),
        webPushSubscriptions: [desktop] },
    ])
    m.email.mockResolvedValue([{ email: 'C@private.org', unsubscribedAt: now }])
    const result = await preview()
    expect(result?.audience.map(u => u.now)).toEqual(Array(4).fill('preferences'))
    expect(JSON.stringify(result)).not.toContain(desktop.endpoint)
  })

  it('evaluates quiet hours at both instants across spring forward and preserves in-app eligibility', async () => {
    // The 72-hour stage already ran. The next window opens at 03:30 EDT, one hour after 01:30 EST.
    m.league.mockResolvedValue(league(true, { 'custom:T:72h': '2027-03-12T07:30:00Z' }))
    const quietHours = { startHour: 22, endHour: 3 }
    m.accounts.mockResolvedValue([user('a', { ...prefs({ email: true }), quietHours }),
      user('b', { ...prefs({ inApp: true }), quietHours })])
    const result = await preview()
    expect(result?.next).toEqual({ stage: '24h', at: '2027-03-14T07:30:00.000Z', due: false })
    expect(result?.audience[0]).toMatchObject({ now: 'preferences', next: 'custom' })
    expect(result?.audience[1]).toMatchObject({ now: 'custom', next: 'custom' })
  })

  it('shows submitted keeper managers once and counts anyone with a pending roster as pending', async () => {
    m.keepers.mockResolvedValue([{ id: 's', seasonId: 'new', deadline: new Date(at) }])
    m.rosters.mockResolvedValue([{ id: '1', ownerId: 'a' }, { id: '2', ownerId: 'b' }, { id: '3', ownerId: 'a' }])
    m.records.mockResolvedValue([{ rosterId: '1' }, { rosterId: '2' }])
    const result = await previewDeadline('L', 'keeper:s', at, now)
    expect(m.records.mock.calls[0][0].where.seasonId.in).toEqual(['new', 'old'])
    expect(result?.audience.map(u => u.now)).toEqual(['keeper', 'submitted'])
    m.records.mockResolvedValue([{ rosterId: '1' }, { rosterId: '2' }, { rosterId: '3' }])
    expect(await previewDeadline('L', 'keeper:s', at, now)).toMatchObject({ hasPending: false, next: null })
  })

  it('rechecks owner access, opt-in, platform availability and the manual cooldown on every retry', async () => {
    const current = await preview()
    expect(current).toMatchObject({ enabled: true, entitled: true, sendEnabled: true, manualAllowed: true })
    vi.stubEnv('DEADLINE_AUTOPILOT_ENABLED', '0')
    m.plan.mockResolvedValue({ allowed: false })
    m.league.mockResolvedValue(league(false, { 'custom:T:manual': now.toISOString() }))
    expect(await preview()).toMatchObject({ enabled: false, entitled: false, sendEnabled: false, manualAllowed: false })
    expect(m.plan).toHaveBeenLastCalledWith('owner', 'commissioner_automation')
    expect(m.plan).toHaveBeenCalledTimes(2)
  })

  it('rejects deleted, edited, expired and ambiguous deadlines without querying profiles', async () => {
    for (const rows of [[], [{ ...custom, at: '2027-03-15T08:30:00Z' }], [custom, custom]]) {
      m.league.mockResolvedValueOnce(league(true, {}, rows))
      expect(await preview()).toBeNull()
    }
    expect(await previewDeadline('L', 'custom:T', at, new Date(at))).toBeNull()
    expect(m.accounts).not.toHaveBeenCalled()
  })

  it('reuses the tightest due window and existing markers without consuming any stage', () => {
    const deadline: LeagueDeadline = { key: 'custom:T', kind: 'trade', label: 'Trade', targeted: false, recipientUserIds: ['a'],
      at: new Date(now.getTime() + 6 * 3600000) }
    const sent = Object.freeze({ 'custom:T:72h': now.toISOString() })
    for (let i = 0; i < 2; i++) expect(nextReminderWindow(deadline, sent, now)).toMatchObject({ stage: '24h', due: true })
    const later = { ...sent, 'custom:T:24h': now.toISOString() }
    expect(nextReminderWindow(deadline, later, now)).toMatchObject({ stage: '1h', due: false })
    expect(nextReminderWindow(deadline, { ...later, 'custom:T:1h': now.toISOString() }, now)).toBeNull()
    expect(nextReminderWindow({ ...deadline, at: now }, {}, now)).toBeNull()
  })
})
