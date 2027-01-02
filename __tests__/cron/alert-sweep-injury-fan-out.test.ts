import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  // Today's one designed player-news email (lib/notifications/playerNewsGate claimPlayerNewsEmailToday).
  emailClaims: new Set<string>(),
  profiles: vi.fn(async () => [] as Array<{ userId: string; notificationPreferences: unknown }>),
  language: vi.fn(async (): Promise<{ preferredLanguage: string | null } | null> => null),
  hydrate: vi.fn(),
  detect: vi.fn(),
  loadPrefs: vi.fn(),
  dispatch: vi.fn(),
  runLineupCheck: vi.fn(),
  runWaiverCheck: vi.fn(),
  runSportWaiverCheck: vi.fn(),
  recordSyncJobRun: vi.fn(),
  findFirst: vi.fn(),
  fanOut: vi.fn(),
  teamSweep: vi.fn(),
  outcome: vi.fn(),
  sendPush: vi.fn(),
  decidePush: vi.fn(),
  claimed: vi.fn(async (_query: { where: { league: { season: { in: number[] } } } }) => [{ claimedByUserId: 'u1' }]),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/app/api/cron/_auth', () => ({ requireCronAuth: () => true }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    // Outside any game window, so the live Sleeper fold returns before it fetches anything.
    sportsGame: { count: async () => 0 },
    webPushSubscription: { findMany: async () => [] },
    leagueTeam: { findMany: h.claimed },
    appUser: { count: async () => 1 },
    platformNotification: { findFirst: h.findFirst },
    userProfile: { findMany: h.profiles, findUnique: h.language },
    sportsDataCache: {
      create: async ({ data }: { data: { cacheKey: string } }) => {
        if (h.emailClaims.has(data.cacheKey)) throw Object.assign(new Error('unique'), { code: 'P2002' })
        h.emailClaims.add(data.cacheKey)
        return data
      },
    },
  },
}))
vi.mock('@/lib/autocoach/status-sources/SleeperStatusAdapter', () => ({ fetchSleeperStatuses: vi.fn(async () => ({})) }))
vi.mock('@/lib/chimmy-alerts/hydrateInjuredStarters', () => ({ hydrateInjuredStarters: h.hydrate }))
vi.mock('@/lib/chimmy-alerts/ChimmyAlertDetectors', () => ({ detectInjuredStarterAlerts: h.detect }))
vi.mock('@/lib/chimmy-alerts/ChimmyAlertPreferencesService', () => ({ loadChimmyAlertPreferences: h.loadPrefs }))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: h.dispatch }))
vi.mock('@/lib/push-notifications', () => ({ sendPushToUser: h.sendPush }))
vi.mock('@/lib/notifications/pushGate', () => ({ decidePushForUser: h.decidePush }))
vi.mock('@/lib/chimmy-alerts/injuryFanOut', () => ({ buildFanOutLeagues: h.fanOut }))
vi.mock('@/lib/chimmy-alerts/runLineupCheck', () => ({ runLineupCheck: h.runLineupCheck }))
// Mocked, not left real: unmocked, it ran against the stub prisma above and failed into
// `{ reason: 'error' }` on every test — green, and exercising nothing.
vi.mock('@/lib/chimmy-alerts/runWaiverCheck', () => ({ runWaiverCheck: h.runWaiverCheck }))
vi.mock('@/lib/chimmy-alerts/runSportWaiverCheck', () => ({ runSportWaiverCheck: h.runSportWaiverCheck }))
// The followed-player free-agent phase (2026-10-08): mocked, so it never runs against the stub prisma above.
vi.mock('@/lib/follows/followFreeAgentDeps', () => ({ followFreeAgentDeps: {} }))
vi.mock('@/lib/follows/followFreeAgentCheck', () => ({ runFollowFreeAgentCheck: async () => ({ ran: false, reason: 'no_follows' }) }))
vi.mock('@/lib/core-app/teamWorkspaceSweep',()=>({runTeamWorkspaceSweep:h.teamSweep}))
vi.mock('@/lib/production-health/syncJobRunTelemetry', () => ({
  withSyncJobRun: async (_ctx: unknown, fn: () => Promise<unknown>, summarize: (result: unknown) => unknown) => {const result=await fn();h.outcome(summarize(result));return result},
  recordSyncJobRun: h.recordSyncJobRun,
}))

import { GET } from '@/app/api/cron/alert-sweep/route'

/**
 * The injury fan-out in the sweep: ONE message per player covering every league he starts in, and
 * the first player not yet sent today — not only the most urgent one, which starved the rest.
 */

const alert = (leagueId: string, player: string, urgencySignal: number) => ({
  id: `a-${leagueId}-${player}`,
  class: 'lineup',
  type: 'injured_starter_before_lock',
  title: `${player} is Out and still starting`,
  message: `${player} starts for you in ${leagueId}.`,
  leagueId,
  urgencySignal,
  metadata: { playerName: player, designation: 'Out', minutesToLock: 45 },
})

const call = (qs: string) => GET(new NextRequest(`https://allfantasy.ai/api/cron/alert-sweep?${qs}`))

beforeEach(() => {
  vi.clearAllMocks()
  h.emailClaims.clear()
  h.profiles.mockResolvedValue([])
  h.language.mockResolvedValue(null)
  h.teamSweep.mockResolvedValue({nativeLeagues:0,swaps:0,alertsEvaluated:0,errors:0,budgetStopped:false,deliveryReceiptsChecked:0})
  h.hydrate.mockResolvedValue({ injuredStarters: [{}], leaguesScanned: 3, feedStale: false })
  h.loadPrefs.mockResolvedValue(null)
  h.findFirst.mockResolvedValue(null)
  h.dispatch.mockResolvedValue(undefined)
  h.fanOut.mockResolvedValue([])
  h.sendPush.mockResolvedValue([])
  h.decidePush.mockResolvedValue({ allowed: false, reason: 'test' })
  h.runLineupCheck.mockResolvedValue({ ran: false, reason: 'early', week: null, mainSlate: null })
  h.runWaiverCheck.mockResolvedValue({ ran: false, reason: 'early', week: null, firstKickoff: null })
  h.runSportWaiverCheck.mockResolvedValue({ ran: false, reason: 'closed', day: '2026-09-29', sports: {} })
})

describe('alert sweep — who it looks at', () => {
  it('🛑 in January it still looks at managers of the football season being played', async () => {
    vi.useFakeTimers({ now: new Date('2027-01-02T15:00:00.000Z'), toFake: ['Date'] })
    try {
      h.detect.mockReturnValue([])
      await call('')
      expect(h.claimed.mock.calls[0]![0].where.league.season.in).toContain(2026)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('alert sweep — injury fan-out', () => {
  it('one player in two leagues is ONE message naming both, with the backup and fix link per league', async () => {
    h.detect.mockReturnValue([alert('L1', 'Tank Dell', 90), alert('L2', 'Tank Dell', 80)])
    h.fanOut.mockResolvedValue([
      { leagueId: 'L1', leagueName: 'KBFL', startName: 'Nico Collins', fixHref: 'https://sleeper.com/leagues/1/team', fixLabel: 'Open in Sleeper' },
      { leagueId: 'L2', leagueName: 'Home League', startName: null, fixHref: '/league/L2?view=team', fixLabel: 'Lineup' },
    ])
    await call('userId=u1')
    expect(h.dispatch).toHaveBeenCalledTimes(1)
    const sent = h.dispatch.mock.calls[0]![0]
    expect(sent.title).toBe('Tank Dell is Out — still starting in 2 of your leagues')
    expect(sent.body).toContain('KBFL: start Nico Collins.')
    expect(sent.body).toContain('Home League: no bench player can come in for him.')
    expect(sent.emailOverride.html).toContain('Fix your lineup in KBFL')
    expect(h.fanOut.mock.calls[0]![1].map((a: { leagueId: string }) => a.leagueId)).toEqual(['L1', 'L2'])
  })

  it('a manager who reads AllFantasy in Spanish gets the message, the links and the email in Spanish', async () => {
    h.language.mockResolvedValue({ preferredLanguage: 'es-MX' })
    h.detect.mockReturnValue([alert('L1', 'Tank Dell', 90), alert('L2', 'Tank Dell', 80)])
    h.fanOut.mockResolvedValue([
      { leagueId: 'L1', leagueName: 'KBFL', startName: 'Nico Collins', fixHref: 'https://sleeper.com/leagues/1/team', fixLabel: 'Open in Sleeper' },
      { leagueId: 'L2', leagueName: 'Los Lobos', startName: null, fixHref: '/league/L2?view=team', fixLabel: 'Lineup', freeAgent: { name: 'Chris Rodriguez', projectedPoints: 9.4 }, claimHref: 'https://sleeper.com/leagues/2/players' },
    ])
    await call('userId=u1')
    const sent = h.dispatch.mock.calls[0]![0]
    expect(sent.title).toMatch(/^Tank Dell figura como «.+»: sigue de titular en 2 de tus ligas$/)
    expect(sent.body).toContain('KBFL: alinea a Nico Collins.')
    expect(sent.body).toContain('añade a Chris Rodriguez (9.4 pts proyectados), es agente libre.')
    expect(sent.emailOverride.subject).toBe(sent.title)
    for (const words of ['Alerta de lesión', 'Corregir tu alineación en KBFL', 'Añadir a Chris Rodriguez en Los Lobos']) expect(sent.emailOverride.html).toContain(words)
    expect(`${sent.title} ${sent.body} ${sent.emailOverride.html.replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, ' ')}`).not.toMatch(/still starting|bench player|Fix your lineup|Injury alert|free agent|needs? attention/i)
  })

  it('the language cannot be read: the message still goes out, in English', async () => {
    h.language.mockRejectedValue(new Error('db'))
    h.detect.mockReturnValue([alert('L1', 'Tank Dell', 90)])
    await call('userId=u1')
    expect(h.dispatch.mock.calls[0]![0].title).toBe('Tank Dell is Out and still starting')
  })

  it('sends the designed injury email once a day: a later sweep that day writes the bell without it', async () => {
    h.detect.mockReturnValue([alert('L1', 'Tank Dell', 90)])
    h.fanOut.mockResolvedValue([])
    await call('userId=u1')
    expect(h.dispatch.mock.calls[0]![0].emailOverride).toBeDefined()
    h.dispatch.mockClear()
    h.detect.mockReturnValue([alert('L1', 'Nico Collins', 90)])
    await call('userId=u1')
    expect(h.dispatch).toHaveBeenCalledTimes(1)
    expect(h.dispatch.mock.calls[0]![0].emailOverride).toBeUndefined()
    expect(h.dispatch.mock.calls[0]![0].skipChannels.email).toBe(true)
  })

  it('Player news "Off" sends nothing from the sweep', async () => {
    h.profiles.mockResolvedValue([{ userId: 'u1', notificationPreferences: { playerNewsLevel: 'off' } }])
    h.detect.mockReturnValue([alert('L1', 'Tank Dell', 90)])
    await call('userId=u1')
    expect(h.dispatch).not.toHaveBeenCalled()
  })

  it('no bench player in a league: the message names the free agent and the email links his claim screen (2026-10-09)', async () => {
    h.detect.mockReturnValue([alert('L1', 'Kyle Monangai', 90)])
    h.fanOut.mockResolvedValue([
      { leagueId: 'L1', leagueName: 'Jacksonville', startName: null, fixHref: 'https://sleeper.com/leagues/2/team', fixLabel: 'Open in Sleeper', freeAgent: { name: 'Chris Rodriguez', projectedPoints: 9.4 }, claimHref: 'https://sleeper.com/leagues/2/players' },
    ])
    await call('userId=u1')
    const sent = h.dispatch.mock.calls[0]![0]
    expect(sent.body).toContain("Jacksonville: no bench player can come in — add Chris Rodriguez (9.4 proj), he's a free agent.")
    expect(sent.emailOverride.html).toContain('Fix your lineup in Jacksonville')
    expect(sent.emailOverride.html).toContain('Add Chris Rodriguez in Jacksonville')
    expect(sent.emailOverride.html).toContain('https://sleeper.com/leagues/2/players')
  })

  it('🛑 the most urgent player already sent today does not starve the next one', async () => {
    h.detect.mockReturnValue([alert('L1', 'Jayden Reed', 95), alert('L2', 'Tank Dell', 70)])
    h.findFirst.mockImplementation(async ({ where }: { where: { sourceKey: string } }) =>
      where.sourceKey.includes('jayden-reed') ? { id: 'sent-earlier' } : null,
    )
    await call('userId=u1')
    expect(h.dispatch).toHaveBeenCalledTimes(1)
    expect(h.dispatch.mock.calls[0]![0].title).toBe('Tank Dell is Out and still starting')
  })

  it('every player already sent today: nothing goes out', async () => {
    h.detect.mockReturnValue([alert('L1', 'Jayden Reed', 95), alert('L2', 'Tank Dell', 70)])
    h.findFirst.mockResolvedValue({ id: 'sent-earlier' })
    await call('userId=u1')
    expect(h.dispatch).not.toHaveBeenCalled()
    expect(h.fanOut).not.toHaveBeenCalled()
  })

  it('the per-league lookup failing still sends the detector message', async () => {
    h.detect.mockReturnValue([alert('L1', 'Tank Dell', 90)])
    h.fanOut.mockRejectedValue(new Error('impact read failed'))
    await call('userId=u1')
    expect(h.dispatch).toHaveBeenCalledTimes(1)
    expect(h.dispatch.mock.calls[0]![0]).toMatchObject({ title: 'Tank Dell is Out and still starting', body: 'Tank Dell starts for you in L1.' })
  })
})

/*
 * The game-day digest and every sport (Guap, 2026-10-08): every flagged starter not yet told about
 * today goes out in this sweep — one in-app row each, the email once, ONE push naming them all —
 * and a daily sport speaks only on its game day.
 */
describe('alert sweep — game-day digest', () => {
  it('two players out: an in-app row each, the email once, and ONE push naming both and their leagues', async () => {
    vi.stubEnv('VAPID_PUBLIC_KEY', 'test-public')
    vi.stubEnv('VAPID_PRIVATE_KEY', 'test-private')
    try {
      h.decidePush.mockResolvedValue({ allowed: true })
      h.sendPush.mockResolvedValue([{ ok: true }])
      const a = (leagueId: string, leagueName: string, player: string, urgencySignal: number, inactive = false) => ({
        ...alert(leagueId, player, urgencySignal),
        metadata: { playerName: player, designation: 'Out', leagueName, inactive, minutesToLock: 45 },
      })
      h.detect.mockReturnValue([a('L1', 'KBFL', 'Josh Allen', 99, true), a('L2', 'Maye 26', 'Josh Allen', 99, true), a('L3', 'Dynasty', 'Travis Kelce', 80)])

      await call('userId=u1')

      expect(h.dispatch).toHaveBeenCalledTimes(2)
      const [first, second] = h.dispatch.mock.calls.map((c) => c[0])
      // Both are inside the lock window, so the first row carries the ONE shared text (2026-10-17).
      expect(first.skipChannels).toEqual({ email: false, sms: false, push: true })
      expect(first.smsBody).toMatch(/^Final call: 2 of your starters are out/)
      expect(first.emailOverride.html).toContain('Travis Kelce')
      expect(second.skipChannels).toEqual({ email: true, sms: true, push: true })
      expect(second.emailOverride).toBeUndefined()
      expect([first.dedupePrefix, second.dedupePrefix]).toEqual([expect.stringContaining('josh-allen'), expect.stringContaining('travis-kelce')])

      expect(h.sendPush).toHaveBeenCalledTimes(1)
      const push = h.sendPush.mock.calls[0]![1]
      expect(push.title).toBe('2 of your starters are out — fix 3 lineups')
      expect(push.body).toBe('Josh Allen (inactive): KBFL, Maye 26. Travis Kelce (Out): Dynasty.')
      expect(push.href).toBe('/core/players')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('a muted league keeps its player out of the push, and one player left is his own card', async () => {
    vi.stubEnv('VAPID_PUBLIC_KEY', 'test-public')
    vi.stubEnv('VAPID_PRIVATE_KEY', 'test-private')
    try {
      h.decidePush.mockImplementation(async (_u: string, { leagueId }: { leagueId: string }) => (leagueId === 'L2' ? { allowed: false, reason: 'league_muted' } : { allowed: true }))
      h.sendPush.mockResolvedValue([{ ok: true }])
      h.detect.mockReturnValue([alert('L1', 'Jayden Reed', 95), alert('L2', 'Tank Dell', 70)])
      await call('userId=u1')
      expect(h.sendPush).toHaveBeenCalledTimes(1)
      expect(h.sendPush.mock.calls[0]![1].title).toBe('Jayden Reed is Out and still starting')
      expect(h.sendPush.mock.calls[0]![1].href).toContain('Jayden%20Reed')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('reads every sport, and INJURY_ALERTS_NFL_ONLY=1 puts it back to the NFL', async () => {
    h.detect.mockReturnValue([])
    await call('userId=u1')
    expect(h.hydrate).toHaveBeenCalledWith({ appUserId: 'u1', sport: null })
    vi.stubEnv('INJURY_ALERTS_NFL_ONLY', '1')
    try {
      h.hydrate.mockClear()
      await call('userId=u1')
      expect(h.hydrate).toHaveBeenCalledWith({ appUserId: 'u1', sport: 'NFL' })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('🛑 a daily-sport starter with no game today says nothing; one tipping off tonight does', async () => {
    const soon = new Date(Date.now() + 3 * 3_600_000).toISOString()
    const nextWeek = new Date(Date.now() + 5 * 24 * 3_600_000).toISOString()
    h.hydrate.mockResolvedValue({
      injuredStarters: [
        { playerName: 'A', sport: 'NBA', lockAt: nextWeek },
        { playerName: 'B', sport: 'NHL', lockAt: null },
      ],
      leaguesScanned: 2,
      feedStale: false,
    })
    await call('userId=u1')
    expect(h.detect).not.toHaveBeenCalled()

    h.hydrate.mockResolvedValue({ injuredStarters: [{ playerName: 'C', sport: 'NBA', lockAt: soon }], leaguesScanned: 1, feedStale: false })
    h.detect.mockReturnValue([])
    await call('userId=u1')
    expect(h.detect).toHaveBeenCalledTimes(1)
    expect(h.detect.mock.calls[0]![0].signalBundle.injuredStarters.map((s: { playerName: string }) => s.playerName)).toEqual(['C'])
  })
})

it.each([[0,'success'],[1,'partial']])('persists Team sweep counters and marks %i internal errors as %s',async(errors,status)=>{
 vi.stubEnv('VAPID_PUBLIC_KEY','test-public')
 vi.stubEnv('VAPID_PRIVATE_KEY','test-private')
 h.detect.mockReturnValue([])
 h.teamSweep.mockResolvedValue({nativeLeagues:2,swaps:1,alertsEvaluated:3,errors,budgetStopped:true,deliveryReceiptsChecked:4,userId:'private-user'})
 try{
  const response=await call('')
  expect(response.status).toBe(200)
  expect(h.outcome).toHaveBeenCalledWith(expect.objectContaining({status,metadata:{teamWorkspace:{nativeLeagues:2,swaps:1,alertsEvaluated:3,errors,budgetStopped:true,deliveryReceiptsChecked:4}}}))
  expect(JSON.stringify(h.outcome.mock.calls)).not.toContain('private-user')
 }finally{vi.unstubAllEnvs()}
})

describe('alert sweep — the near-lock text (2026-10-17)', () => {
  const smsOf = (n: number) => h.dispatch.mock.calls[n]![0] as { title: string; skipChannels: { sms?: boolean; email?: boolean }; smsBody?: string; meta: Record<string, unknown>; dedupePrefix: string }

  it('first told inside the lock window: the regular row carries ONE shared text and is stamped texted', async () => {
    h.detect.mockReturnValue([alert('L1', 'Tank Dell', 90), alert('L2', 'Jayden Reed', 88)])
    await call('userId=u1')
    expect(h.dispatch).toHaveBeenCalledTimes(2)
    expect(smsOf(0).skipChannels.sms).toBe(false)
    expect(smsOf(0).smsBody).toMatch(/^Final call: 2 of your starters/)
    expect(smsOf(1).skipChannels.sms).toBe(true)
    expect(smsOf(0).meta.texted).toBe(true)
    expect(smsOf(1).meta.texted).toBe(true)
  })

  it('far from lock: no text', async () => {
    h.detect.mockReturnValue([alert('L1', 'Tank Dell', 60)])
    await call('userId=u1')
    expect(smsOf(0).skipChannels.sms).toBe(true)
    expect(smsOf(0).smsBody).toBeUndefined()
  })

  it('told this morning, still starting near lock: a FINAL CALL row with the text, once', async () => {
    h.detect.mockReturnValue([alert('L1', 'Tank Dell', 90)])
    h.findFirst.mockImplementation(async ({ where }: { where: { sourceKey: string } }) =>
      where.sourceKey.includes(':final:') ? null : { id: 'morning', meta: {} },
    )
    await call('userId=u1')
    expect(h.dispatch).toHaveBeenCalledTimes(1)
    expect(smsOf(0).title).toMatch(/^Final call: /)
    expect(smsOf(0).dedupePrefix).toMatch(/:final$/)
    expect(smsOf(0).skipChannels).toEqual({ email: true, sms: false })
    expect(smsOf(0).smsBody).toMatch(/^Final call: Tank Dell/)

    vi.clearAllMocks()
    h.findFirst.mockResolvedValue({ id: 'said', meta: {} })
    h.detect.mockReturnValue([alert('L1', 'Tank Dell', 90)])
    await call('userId=u1')
    expect(h.dispatch).not.toHaveBeenCalled()
  })

  it('the morning row already carried the text: no final call', async () => {
    h.detect.mockReturnValue([alert('L1', 'Tank Dell', 90)])
    h.findFirst.mockImplementation(async ({ where }: { where: { sourceKey: string } }) =>
      where.sourceKey.includes(':final:') ? null : { id: 'texted-row', meta: { texted: true } },
    )
    await call('userId=u1')
    expect(h.dispatch).not.toHaveBeenCalled()
  })

  it('INJURY_ALERTS_SMS=off: no text and no final call, the regular alert unchanged', async () => {
    const before = process.env.INJURY_ALERTS_SMS
    process.env.INJURY_ALERTS_SMS = 'off'
    try {
      h.detect.mockReturnValue([alert('L1', 'Tank Dell', 90)])
      await call('userId=u1')
      expect(smsOf(0).skipChannels.sms).toBe(true)
      expect(smsOf(0).smsBody).toBeUndefined()
      expect(smsOf(0).meta.texted).toBeUndefined()
    } finally {
      if (before === undefined) delete process.env.INJURY_ALERTS_SMS
      else process.env.INJURY_ALERTS_SMS = before
    }
  })
})
