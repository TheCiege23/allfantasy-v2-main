// @vitest-environment node
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'

/**
 * The starter and deadline alerts name a time the manager has to act by. They used to print it in UTC, so a
 * 1:00 PM Eastern kickoff read "6:00 PM UTC" and looked five hours away.
 *
 * These run the real sender up to the hand-off and read the text it hands over.
 */
const m = vi.hoisted(() => ({
  team: vi.fn(), league: vi.fn(), players: vi.fn(), profile: vi.fn(), claim: vi.fn(), dispatch: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: m.league },
    userProfile: { findUnique: m.profile },
    playerIdentityMap: { findFirst: vi.fn().mockResolvedValue({ id: 'identity' }) },
    automationAuditLog: { create: m.claim },
    platformNotification: { findMany: vi.fn().mockResolvedValue([]) },
  },
}))
vi.mock('@/lib/core-app/myTeam', () => ({ getMyTeamData: m.team }))
vi.mock('@/lib/player-identity/findSportsPlayerByLeagueId', () => ({ findSportsPlayersForLeague: m.players }))
vi.mock('@/lib/core-app/teamDeliveryReceipts', () => ({ dispatchTeamNotification: m.dispatch }))
vi.mock('@/lib/notifications/playerNewsGate', () => ({
  planPlayerNews: vi.fn(async (ids: string[]) => ({ instant: ids, digest: [], suppressed: [] })),
  markPlayerNewsTold: vi.fn(),
  playerNewsDispatches: vi.fn((params: unknown) => [params]),
}))
import { reconcileTeamAlertNotifications } from '@/lib/core-app/teamAlertService'

// The saved player record must say OUT before anything is sent; the alert prints the lineup's own label, IR.
/** A Sunday 1:00 PM Eastern kickoff, and the day before it. */
const KICKOFF = '2027-01-03T18:00:00.000Z'
const NOW = new Date('2027-01-02T20:00:00.000Z')

const sentBody = () => {
  expect(m.dispatch).toHaveBeenCalledTimes(1)
  return String(m.dispatch.mock.calls[0][0].body)
}
const starterOut = (kickoff = KICKOFF) => m.team.mockResolvedValue({
  league: { id: 'a', name: 'Alpha', platform: 'manual', sport: 'NFL' },
  starters: { available: true, data: [{ slotLabel: 'RB', player: { sleeperId: 'p', name: 'Player', position: 'RB', ruledOut: true, kickoff, injuryStatus: 'IR' } }] },
  bench: { available: false },
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  vi.clearAllMocks()
  starterOut()
  m.league.mockResolvedValue({ settings: {}, lastSyncedAt: NOW })
  m.players.mockResolvedValue(new Map([['p', { source: 'sleeper', fetchedAt: NOW, expiresAt: new Date(NOW.getTime() + 3600_000), status: 'OUT' }]]))
  m.claim.mockResolvedValue({})
})
afterEach(() => vi.useRealTimers())

describe('starter alerts give the deadline on the manager’s own clock', () => {
  it.each([
    ['America/New_York', 'Sun, Jan 3, 1:00 PM EST'],
    ['America/Chicago', 'Sun, Jan 3, 12:00 PM CST'],
    ['America/Phoenix', 'Sun, Jan 3, 11:00 AM MST'],
    ['America/Los_Angeles', 'Sun, Jan 3, 10:00 AM PST'],
  ])('%s', async (timezone, text) => {
    m.profile.mockResolvedValue({ preferredLanguage: 'en', timezone })
    await reconcileTeamAlertNotifications('a', 'owner')
    expect(sentBody()).toBe(`Recorded inactive (IR). Deadline: ${text}. Eligible backup: none verified.`)
  })

  it('asks the profile for the time zone', async () => {
    m.profile.mockResolvedValue({ preferredLanguage: 'en', timezone: 'America/Chicago' })
    await reconcileTeamAlertNotifications('a', 'owner')
    expect(m.profile.mock.calls[0][0].select).toMatchObject({ timezone: true })
  })

  it('keeps the day right when the game is on the next day in UTC', async () => {
    starterOut('2027-01-04T01:20:00.000Z') // Sunday night, 8:20 PM Eastern
    m.profile.mockResolvedValue({ preferredLanguage: 'en', timezone: 'America/New_York' })
    await reconcileTeamAlertNotifications('a', 'owner')
    expect(sentBody()).toContain('Deadline: Sun, Jan 3, 8:20 PM EST.')
  })

  it('follows daylight time', async () => {
    vi.setSystemTime(new Date('2026-09-12T20:00:00.000Z'))
    const now = new Date()
    m.league.mockResolvedValue({ settings: {}, lastSyncedAt: now })
    m.players.mockResolvedValue(new Map([['p', { source: 'sleeper', fetchedAt: now, expiresAt: new Date(now.getTime() + 3600_000), status: 'OUT' }]]))
    starterOut('2026-09-13T17:00:00.000Z')
    m.profile.mockResolvedValue({ preferredLanguage: 'en', timezone: 'America/New_York' })
    await reconcileTeamAlertNotifications('a', 'owner')
    expect(sentBody()).toContain('Deadline: Sun, Sep 13, 1:00 PM EDT.')
  })

  it.each([null, { preferredLanguage: null, timezone: null }, { preferredLanguage: 'en', timezone: 'Not/AZone' }])(
    'falls back to Eastern, and says so, when no usable zone is saved (%j)', async (profile) => {
      m.profile.mockResolvedValue(profile)
      await reconcileTeamAlertNotifications('a', 'owner')
      expect(sentBody()).toContain('Deadline: Sun, Jan 3, 1:00 PM EST.')
    })

  it('reads the same way in Spanish', async () => {
    m.profile.mockResolvedValue({ preferredLanguage: 'es', timezone: 'America/Los_Angeles' })
    await reconcileTeamAlertNotifications('a', 'owner')
    // Some Node versions put a narrow space inside "a.m."
    expect(sentBody().replace(/\s/g, ' ')).toMatch(/^Baja registrada \(IR\)\. Plazo: dom, 3 de ene, 10:00 a\. ?m\. PST\. Reserva elegible: ninguna verificada\.$/)
  })

  it('still records the exact moment for the app', async () => {
    m.profile.mockResolvedValue({ preferredLanguage: 'en', timezone: 'America/Los_Angeles' })
    await reconcileTeamAlertNotifications('a', 'owner')
    expect(m.dispatch.mock.calls[0][0].meta.deadline).toBe(KICKOFF)
  })
})

describe('league deadline alerts do the same', () => {
  const tradeDeadline = () => {
    m.team.mockResolvedValue({ league: { id: 'a', name: 'Alpha', platform: 'manual', sport: 'NFL' }, starters: { available: true, data: [] }, bench: { available: false } })
    m.league.mockResolvedValue({ settings: { tradeDeadlineAt: KICKOFF }, lastSyncedAt: NOW })
  }
  it('English', async () => {
    tradeDeadline()
    m.profile.mockResolvedValue({ preferredLanguage: 'en', timezone: 'America/Chicago' })
    await reconcileTeamAlertNotifications('a', 'owner')
    expect(sentBody()).toBe("Recorded deadline: Sun, Jan 3, 12:00 PM CST. Review this league's rules.")
  })
  it('Spanish', async () => {
    tradeDeadline()
    m.profile.mockResolvedValue({ preferredLanguage: 'es', timezone: 'America/Chicago' })
    await reconcileTeamAlertNotifications('a', 'owner')
    expect(sentBody().replace(/\s/g, ' ')).toMatch(/^Plazo registrado: dom, 3 de ene, 12:00 p\. ?m\. CST\. Revisa las reglas de esta liga\.$/)
  })
})
