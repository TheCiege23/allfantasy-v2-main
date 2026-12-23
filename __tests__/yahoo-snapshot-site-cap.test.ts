// @vitest-environment node
/**
 * The site-wide daily ceiling on pasted Yahoo pages, with the REAL daily counter running over an
 * in-memory `api_rate_limits` table.
 *
 * yahoo-snapshot-route.test.ts stubs the counter to pin each branch of the route. A stub can show
 * that the route ASKS; it cannot show that the ceiling HOLDS. This file does: the limit's worth of
 * pages is read, the next one is not, whoever sends it, and the count never passes the limit. It also
 * pins the one email the owner gets on a day the ceiling is reached.
 *
 * The fake table keeps the two properties the counter depends on in Postgres: one row per
 * (provider, endpoint, day), enforced by a P2002 on a second create, and an increment that only
 * lands while the row is under the limit it was asked about.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockNextRequest } from '@/__tests__/helpers/createMockNextRequest'
import { __resetYahooSnapshotSiteLimitAlertForTests } from '@/lib/league-import/yahoo/snapshot/yahooSnapshotSiteLimitAlert'
import {
  YAHOO_SNAPSHOT_SITE_DAILY_PAGES_DEFAULT,
  YAHOO_SNAPSHOT_SITE_DAILY_PAGES_MAX,
  yahooSnapshotSiteDailyPages,
} from '@/lib/yahoo/yahooAvailability'

type CounterRow = { provider: string; endpoint: string; windowStart: Date; windowEnd: Date; callsMade: number; callsLimit: number }
type CounterKey = Pick<CounterRow, 'provider' | 'endpoint' | 'windowStart' | 'windowEnd'>

const h = vi.hoisted(() => ({
  snapshots: new Map<string, { data: unknown; expiresAt: Date }>(),
  counters: new Map<string, { provider: string; endpoint: string; windowStart: Date; callsMade: number; callsLimit: number }>(),
  requireUser: vi.fn(),
  extract: vi.fn(),
  /** Counter keys (providers) whose writes fail, as they would with the database down. */
  counterDown: new Set<string>(),
  /** Every create attempted on the counter table, by provider. */
  counterWrites: [] as string[],
  realMail: vi.fn(),
}))

const counterKey = (r: CounterKey) =>
  [r.provider, r.endpoint, new Date(r.windowStart).toISOString(), new Date(r.windowEnd).toISOString()].join('|')

vi.mock('@/lib/telemetry/usage', () => ({ withApiUsage: () => <T>(handler: T) => handler }))
vi.mock('@/lib/auth-guard', () => ({ requireVerifiedUser: h.requireUser, requireAgeConfirmedUser: h.requireUser }))
/* The hourly limit is in memory and is not what this file is about; 120 pages in one test would trip it. */
vi.mock('@/lib/rate-limit', async (orig) => ({
  ...(await orig<typeof import('@/lib/rate-limit')>()),
  consumeRateLimit: () => ({ success: true, remaining: 1, retryAfterSec: 0, resetTimeMs: 0, key: 'test' }),
}))
vi.mock('@/lib/league-import/yahoo/snapshot/extractYahooSnapshotPage', async (orig) => ({
  ...(await orig<typeof import('@/lib/league-import/yahoo/snapshot/extractYahooSnapshotPage')>()),
  extractYahooSnapshotPage: h.extract,
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    sportsDataCache: {
      findUnique: async ({ where }: { where: { cacheKey: string } }) => h.snapshots.get(where.cacheKey) ?? null,
      upsert: async ({ where, create }: { where: { cacheKey: string }; create: { data: unknown; expiresAt: Date } }) => {
        h.snapshots.set(where.cacheKey, { data: JSON.parse(JSON.stringify(create.data)), expiresAt: create.expiresAt })
      },
      deleteMany: async ({ where }: { where: { cacheKey: string } }) => {
        h.snapshots.delete(where.cacheKey)
      },
    },
    apiRateLimitRecord: {
      create: async ({ data }: { data: CounterRow }) => {
        h.counterWrites.push(data.provider)
        if (h.counterDown.has(data.provider)) throw new Error('database unavailable')
        const key = counterKey(data)
        if (h.counters.has(key)) {
          const { Prisma } = await import('@prisma/client')
          throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' })
        }
        h.counters.set(key, {
          provider: data.provider,
          endpoint: data.endpoint,
          windowStart: data.windowStart,
          callsMade: data.callsMade,
          callsLimit: data.callsLimit,
        })
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: CounterKey & { callsMade: { lt: number } }
        data: { callsMade: { increment: number } }
      }) => {
        const row = h.counters.get(counterKey(where))
        if (!row || !(row.callsMade < where.callsMade.lt)) return { count: 0 }
        row.callsMade += data.callsMade.increment
        return { count: 1 }
      },
    },
  },
}))

/*
 * The mail client and the owner's address are only ever loaded to send for real, which a test run must
 * never do. Both are stand-ins here, so the one test that walks the real send path cannot reach either.
 */
vi.mock('@/lib/resend-client', () => ({ sendNotificationEmail: h.realMail }))
vi.mock('@/lib/notifications/notifyOwnerOfNewSignup', () => ({ OWNER_EMAIL: 'owner@example.test' }))

const ENDPOINT = 'http://localhost:3000/api/leagues/import/yahoo-snapshot'
const LEAGUE_URL = 'https://football.fantasysports.yahoo.com/f1/987654'
const SITE_COUNTER = 'yahoo_snapshot_site'
const ACCOUNT_COUNTER = 'yahoo_snapshot'
const ALERT_COUNTER = 'yahoo_snapshot_alert'
const user = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`

const settingsPage = {
  kind: 'settings',
  leagueName: 'Sunday Funday',
  numTeams: 2,
  rosterPositions: [{ position: 'QB', count: 1 }],
  scoring: [{ group: 'offense', name: 'Passing Yards', points: 0.04 }],
}

/** One page pasted by one account, through the real route. */
async function paste(userId: string) {
  h.requireUser.mockResolvedValue({ ok: true, userId, profile: {} })
  const form = new FormData()
  form.set('league', LEAGUE_URL)
  form.set('text', 'League settings page text')
  const { POST } = await import('@/app/api/leagues/import/yahoo-snapshot/route')
  const res = await POST(createMockNextRequest(ENDPOINT, { method: 'POST', body: form }) as never, {})
  return { status: res.status, retryAfter: res.headers.get('Retry-After'), body: (await res.json()) as { error?: string; code?: string; page?: string } }
}

function rowsFor(provider: string) {
  return [...h.counters.values()].filter((r) => r.provider === provider)
}
function siteCount(): number {
  return rowsFor(SITE_COUNTER).reduce((sum, r) => sum + r.callsMade, 0)
}

const ENV = ['YAHOO_SNAPSHOT_SITE_DAILY_PAGES', 'YAHOO_SNAPSHOT_IMPORT_OPEN', 'YAHOO_PREVIEW_USER_IDS'] as const
let savedEnv: Record<string, string | undefined>

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV.map((name) => [name, process.env[name]]))
  for (const name of ENV) delete process.env[name]
  h.snapshots.clear()
  h.counters.clear()
  h.counterDown.clear()
  h.counterWrites.length = 0
  h.realMail.mockReset()
  __resetYahooSnapshotSiteLimitAlertForTests(null)
  h.requireUser.mockReset()
  h.extract.mockReset()
  h.extract.mockResolvedValue({ status: 'ok', page: settingsPage })
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-23T18:00:00.000Z'))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  for (const name of ENV) {
    if (savedEnv[name] === undefined) delete process.env[name]
    else process.env[name] = savedEnv[name]
  }
  vi.useRealTimers()
  vi.restoreAllMocks()
  __resetYahooSnapshotSiteLimitAlertForTests(null)
})

describe('the site-wide daily ceiling holds', () => {
  it('reads the limit worth of pages, then refuses the next one whoever sends it', async () => {
    process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = '3'

    for (const n of [1, 2, 3]) {
      const ok = await paste(user(n))
      expect(ok.status).toBe(200)
      expect(ok.body.page).toBe('settings')
    }
    expect(h.extract).toHaveBeenCalledTimes(3)

    // A fourth account, which has used none of its own allowance.
    const fresh = await paste(user(4))
    expect(fresh.status).toBe(429)
    expect(fresh.body.code).toBe('site_daily_limit')
    // 18:00 UTC, so the day turns in six hours. Yahoo's own connection is open to everyone, so it is offered.
    expect(fresh.retryAfter).toBe(String(6 * 3600))
    expect(fresh.body.error).toBe(
      "Copy-paste import has reached its daily limit and reopens in about 6 hours. Pages you've already pasted are saved. " +
        'You can still import now by connecting your Yahoo account.',
    )

    // And an account that was let through earlier.
    expect((await paste(user(1))).body.code).toBe('site_daily_limit')

    expect(h.extract).toHaveBeenCalledTimes(3)
  })

  it('never counts past the limit, however many pages are refused', async () => {
    process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = '2'
    for (const n of [1, 2, 3, 4, 5, 6, 7]) await paste(user(n))
    expect(siteCount()).toBe(2)
    expect(rowsFor(SITE_COUNTER)).toHaveLength(1)
    expect(h.extract).toHaveBeenCalledTimes(2)
  })

  it('keeps one count for the whole site and one for each account', async () => {
    process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = '50'
    await paste(user(1))
    await paste(user(1))
    await paste(user(2))
    expect(siteCount()).toBe(3)
    expect(rowsFor(ACCOUNT_COUNTER).map((r) => r.callsMade).sort()).toEqual([1, 2])
    // The two kinds of count never share a provider, so a sum over one cannot include the other.
    expect(rowsFor(SITE_COUNTER).map((r) => r.endpoint)).toEqual(['extract'])
  })

  it('an account past its own limit does not use up the site-wide count', async () => {
    // The default site limit (500) is far above one account's 120.
    for (let page = 1; page <= 120; page += 1) {
      const ok = await paste(user(1))
      if (ok.status !== 200) throw new Error(`page ${page} was refused with ${ok.status}: ${ok.body.error}`)
    }
    expect(siteCount()).toBe(120)

    for (let extra = 0; extra < 5; extra += 1) {
      const refused = await paste(user(1))
      expect(refused.status).toBe(429)
      expect(refused.body.error).toMatch(/120 pages today/)
      expect(refused.body.code).toBeUndefined()
    }
    expect(siteCount()).toBe(120)
    expect(h.extract).toHaveBeenCalledTimes(120)

    // Everyone else still has the rest of the day's pages.
    expect((await paste(user(2))).status).toBe(200)
    expect(siteCount()).toBe(121)
  })

  it('reopens at the next UTC midnight', async () => {
    process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = '1'
    expect((await paste(user(1))).status).toBe(200)
    expect((await paste(user(2))).status).toBe(429)

    vi.setSystemTime(new Date('2026-12-23T23:59:59.000Z'))
    expect((await paste(user(2))).status).toBe(429)

    vi.setSystemTime(new Date('2026-12-24T00:00:01.000Z'))
    expect((await paste(user(2))).status).toBe(200)
    expect(rowsFor(SITE_COUNTER)).toHaveLength(2)
  })

  it('a raised limit applies to the day already under way', async () => {
    process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = '1'
    expect((await paste(user(1))).status).toBe(200)
    expect((await paste(user(2))).status).toBe(429)

    process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = '2'
    expect((await paste(user(2))).status).toBe(200)
    expect((await paste(user(3))).status).toBe(429)
    expect(siteCount()).toBe(2)
  })

  it('a limit of 0 pauses it: nothing is read and no count is written', async () => {
    process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = '0'
    const refused = await paste(user(1))
    expect(refused.status).toBe(503)
    expect(refused.body.code).toBe('site_paused')
    expect(refused.body.error).toBe('Copy-paste import is paused right now. You can still import by connecting your Yahoo account.')
    // Not the site's count, and not the account's own either.
    expect(h.counters.size).toBe(0)
    expect(h.extract).not.toHaveBeenCalled()
  })

  it('the pages already pasted are still there after the ceiling is reached', async () => {
    process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = '1'
    expect((await paste(user(1))).status).toBe(200)
    expect((await paste(user(1))).status).toBe(429)

    const { GET } = await import('@/app/api/leagues/import/yahoo-snapshot/route')
    const res = await GET(createMockNextRequest(`${ENDPOINT}?league=${encodeURIComponent(LEAGUE_URL)}`) as never, {})
    const body = (await res.json()) as { checklist?: { settings?: boolean } }
    expect(res.status).toBe(200)
    expect(body.checklist?.settings).toBe(true)
  })
})

describe('the owner is told when the ceiling is reached', () => {
  type Mail = { subject: string; body: string }
  let mail: Mail[]
  const sender = async (subject: string, body: string) => {
    mail.push({ subject, body })
  }
  const alertGateWrites = () => h.counterWrites.filter((provider) => provider === ALERT_COUNTER).length

  beforeEach(() => {
    mail = []
    __resetYahooSnapshotSiteLimitAlertForTests(sender)
  })

  it('sends one email, on the first page refused that day, and none before', async () => {
    process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = '2'
    await paste(user(1))
    await paste(user(2))
    expect(mail).toHaveLength(0)

    for (const n of [3, 4, 5, 6]) expect((await paste(user(n))).status).toBe(429)

    expect(mail).toHaveLength(1)
    expect(mail[0].subject).toBe('AllFantasy: Yahoo copy-paste import reached its daily limit')
    expect(mail[0].body).toContain('has read 2 pasted Yahoo pages today')
    expect(mail[0].body).toContain('until midnight UTC, about 6 hours from now')
    expect(mail[0].body).toContain('raise YAHOO_SNAPSHOT_SITE_DAILY_PAGES')
    expect(mail[0].body).toContain('set YAHOO_SNAPSHOT_IMPORT_OPEN to 0')
    expect(mail[0].body).toContain('You will not get another email about this today.')
    // No account id, league id or pasted text belongs in it.
    expect(mail[0].body).not.toMatch(/00000001|987654|League settings page text/)
  })

  it('asks the database once, not on every refusal', async () => {
    process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = '1'
    await paste(user(1))
    for (const n of [2, 3, 4, 5]) await paste(user(n))
    expect(alertGateWrites()).toBe(1)
  })

  it('a restart in the middle of the day does not send a second one', async () => {
    process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = '1'
    await paste(user(1))
    await paste(user(2))
    expect(mail).toHaveLength(1)

    // A new process has forgotten the day; the row in the database has not.
    __resetYahooSnapshotSiteLimitAlertForTests(sender)
    await paste(user(3))
    await paste(user(4))
    expect(mail).toHaveLength(1)
    expect(rowsFor(ALERT_COUNTER)).toHaveLength(1)
  })

  it('sends again when the ceiling is reached on another day', async () => {
    process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = '1'
    await paste(user(1))
    await paste(user(2))
    vi.setSystemTime(new Date('2026-12-24T09:00:00.000Z'))
    await paste(user(1))
    expect(mail).toHaveLength(1)
    await paste(user(2))
    expect(mail).toHaveLength(2)
    expect(mail[1].body).toContain('about 15 hours from now')
  })

  it('sends nothing on a day the ceiling is not reached, or when pasting is paused', async () => {
    process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = '50'
    for (const n of [1, 2, 3]) await paste(user(n))
    process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = '0'
    expect((await paste(user(4))).status).toBe(503)
    expect(mail).toHaveLength(0)
    expect(alertGateWrites()).toBe(0)
  })

  it('an account stopped by its own limit is not a reason to write', async () => {
    for (let page = 1; page <= 121; page += 1) await paste(user(1))
    expect(mail).toHaveLength(0)
    expect(alertGateWrites()).toBe(0)
  })

  it.each([
    ['rejects', () => Promise.reject(new Error('mail provider down'))],
    [
      'throws',
      () => {
        throw new Error('mail client misconfigured')
      },
    ],
  ])('the manager gets the same answer when the email %s', async (_how, failing) => {
    __resetYahooSnapshotSiteLimitAlertForTests(failing as never)
    process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = '1'
    await paste(user(1))
    const refused = await paste(user(2))
    expect(refused.status).toBe(429)
    expect(refused.body.code).toBe('site_daily_limit')
    expect(refused.retryAfter).toBe(String(6 * 3600))
    // Let the rejected send settle inside the test, where an unhandled rejection would fail it.
    await new Promise((resolve) => setImmediate(resolve))
  })

  it('tries again on the next refusal when the once-a-day marker could not be written', async () => {
    process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = '1'
    await paste(user(1))
    h.counterDown.add(ALERT_COUNTER)
    expect((await paste(user(2))).status).toBe(429)
    expect(mail).toHaveLength(0)

    h.counterDown.delete(ALERT_COUNTER)
    expect((await paste(user(3))).status).toBe(429)
    expect(mail).toHaveLength(1)
  })

  it('outside a test run, the email goes to the owner through the site mail client', async () => {
    __resetYahooSnapshotSiteLimitAlertForTests(null)
    process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = '2'
    h.realMail.mockResolvedValue({ ok: true })
    // The guard reads this flag. Everything past it is a stand-in in this file: database, mail client, address.
    const vitestFlag = process.env.VITEST
    delete process.env.VITEST
    try {
      await paste(user(1))
      await paste(user(2))
      expect((await paste(user(3))).status).toBe(429)
      expect((await paste(user(4))).status).toBe(429)
      await vi.waitFor(() => expect(h.realMail).toHaveBeenCalled())
    } finally {
      process.env.VITEST = vitestFlag
    }
    expect(h.realMail).toHaveBeenCalledTimes(1)
    expect(h.realMail).toHaveBeenCalledWith({
      to: 'owner@example.test',
      subject: 'AllFantasy: Yahoo copy-paste import reached its daily limit',
      bodyHtml: expect.stringContaining('has read 2 pasted Yahoo pages today'),
    })
  })

  it('never sends for real, or writes the marker, from a test run with no sender installed', async () => {
    __resetYahooSnapshotSiteLimitAlertForTests(null)
    process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = '1'
    await paste(user(1))
    expect((await paste(user(2))).status).toBe(429)
    await new Promise((resolve) => setImmediate(resolve))
    expect(h.realMail).not.toHaveBeenCalled()
    expect(alertGateWrites()).toBe(0)
  })
})

describe('yahooSnapshotSiteDailyPages', () => {
  const read = (value: string | undefined) => {
    if (value === undefined) delete process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES
    else process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = value
    return yahooSnapshotSiteDailyPages()
  }

  it('is 500 pages a day when nothing is set', () => {
    expect(YAHOO_SNAPSHOT_SITE_DAILY_PAGES_DEFAULT).toBe(500)
    expect(read(undefined)).toBe(500)
    expect(read('')).toBe(500)
    expect(read('   ')).toBe(500)
  })

  it.each([
    ['300', 300],
    [' 300 ', 300],
    ['2,500', 2500],
    ['1_500', 1500],
    ['1 500', 1500],
    ['0', 0],
    ['007', 7],
  ])('reads %j as %d', (value, pages) => {
    expect(read(value)).toBe(pages)
  })

  it.each(['-5', 'abc', '12.5', '1e3', '500 pages', 'unlimited', '0x10', '+50'])(
    'keeps the default for %j: a typo must not remove the ceiling',
    (value) => {
      expect(read(value)).toBe(YAHOO_SNAPSHOT_SITE_DAILY_PAGES_DEFAULT)
    },
  )

  it('never exceeds what the counter column can hold', () => {
    expect(read('99999999999')).toBe(YAHOO_SNAPSHOT_SITE_DAILY_PAGES_MAX)
    expect(YAHOO_SNAPSHOT_SITE_DAILY_PAGES_MAX).toBeLessThan(2 ** 31)
    // Past the largest safe integer the digits no longer mean a number at all.
    expect(read('9'.repeat(40))).toBe(YAHOO_SNAPSHOT_SITE_DAILY_PAGES_DEFAULT)
  })
})
