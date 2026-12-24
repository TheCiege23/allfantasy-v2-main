// @vitest-environment node
/**
 * The pasted-league route and the two gates it has to get through — the import routes' provider
 * gate and the commissioner gate. Real handlers, real store logic, an in-memory cache table, and the
 * AI extraction stubbed (its parsing is covered in yahoo-snapshot-model.test.ts).
 *
 * Copy-paste is open to every signed-in user (2026-12-23), so most of this runs with the switch that
 * closes it (`YAHOO_SNAPSHOT_IMPORT_OPEN=0`): closing it must still close all of it.
 *
 * What must hold:
 *   - while closed, only allowlisted users can use any of it, and a refused request never reaches the AI;
 *   - open or closed, one account cannot read pages without limit: each page is an AI call;
 *   - nor can the whole site: a daily ceiling across every account, which fails closed;
 *   - snapshots are per user: one user's `yahoo-snapshot:<id>` is invisible to another;
 *   - a page that prints another league's number is refused before it costs anything;
 *   - the import routes let a SNAPSHOT through, never a Yahoo API league;
 *   - a full import of a pasted league requires the commissioner's recorded confirmation.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockNextRequest } from '@/__tests__/helpers/createMockNextRequest'

const h = vi.hoisted(() => ({
  store: new Map<string, { data: unknown; expiresAt: Date }>(),
  requireVerifiedUser: vi.fn(),
  extract: vi.fn(),
  assertGate: vi.fn(),
  daily: vi.fn(),
  leagues: vi.fn(),
}))

/* Yahoo is live, so these run against the config with it switched off: closing it must still close it all. */
vi.mock('@/lib/league-import/provider-ui-config', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/league-import/provider-ui-config')>()
  real.IMPORT_PROVIDER_UI_OPTIONS.find((o) => o.provider === 'yahoo')!.available = false
  return real
})
vi.mock('@/lib/telemetry/usage', () => ({ withApiUsage: () => <T>(handler: T) => handler }))
vi.mock('@/lib/auth-guard', () => ({ requireVerifiedUser: h.requireVerifiedUser, requireAgeConfirmedUser: h.requireVerifiedUser }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    sportsDataCache: {
      findUnique: async ({ where }: { where: { cacheKey: string } }) => h.store.get(where.cacheKey) ?? null,
      upsert: async ({ where, create }: { where: { cacheKey: string }; create: { data: unknown; expiresAt: Date } }) => {
        h.store.set(where.cacheKey, { data: JSON.parse(JSON.stringify(create.data)), expiresAt: create.expiresAt })
      },
      deleteMany: async ({ where }: { where: { cacheKey: string } }) => {
        h.store.delete(where.cacheKey)
      },
    },
    league: { findMany: h.leagues },
    leagueTeam: { findFirst: async () => ({ externalId: '470.l.987654.t.3' }) },
  },
}))
vi.mock('@/lib/rate-limit-daily', () => ({ consumeDailyLimit: h.daily }))
vi.mock('@/lib/league-import/yahoo/snapshot/extractYahooSnapshotPage', async (orig) => ({
  ...(await orig<typeof import('@/lib/league-import/yahoo/snapshot/extractYahooSnapshotPage')>()),
  extractYahooSnapshotPage: h.extract,
}))

const OWNER = 'aaaaaaaa-0000-4000-8000-00000000beef'
const OTHER = 'bbbbbbbb-0000-4000-8000-00000000cafe'
const LEAGUE_URL = 'https://football.fantasysports.yahoo.com/f1/987654'
const ENDPOINT = 'http://localhost:3000/api/leagues/import/yahoo-snapshot'

const settingsPage = {
  kind: 'settings',
  leagueName: 'Sunday Funday',
  numTeams: 2,
  rosterPositions: [{ position: 'QB', count: 1 }],
  scoring: [{ group: 'offense', name: 'Passing Yards', points: 0.04 }],
}
const standingsPage = {
  kind: 'standings',
  teams: [
    { rank: 1, teamName: 'Turf Toe', wins: 1, losses: 0 },
    { rank: 2, teamName: 'Punt Club', wins: 0, losses: 1 },
  ],
}

function signedIn(userId: string) {
  h.requireVerifiedUser.mockResolvedValue({ ok: true, userId, profile: {} })
}

function postPage(fields: Record<string, string | File>) {
  const form = new FormData()
  for (const [k, v] of Object.entries(fields)) form.set(k, v)
  return createMockNextRequest(ENDPOINT, { method: 'POST', body: form })
}

/** The wrapped handlers take (req, ctx). These read no ctx, so the tests call them with the request alone. */
type Handler = (req: never) => Promise<Response>
async function route() {
  return (await import('@/app/api/leagues/import/yahoo-snapshot/route')) as unknown as { GET: Handler; POST: Handler; DELETE: Handler }
}

let savedEnv: string | undefined
beforeEach(() => {
  savedEnv = process.env.YAHOO_PREVIEW_USER_IDS
  process.env.YAHOO_PREVIEW_USER_IDS = `${OWNER},${OTHER}`
  process.env.YAHOO_SNAPSHOT_IMPORT_OPEN = '0'
  h.store.clear()
  h.requireVerifiedUser.mockReset()
  h.extract.mockReset()
  h.daily.mockReset()
  h.daily.mockResolvedValue({ success: true, retryAfterSec: 0 })
  h.leagues.mockReset()
  h.leagues.mockResolvedValue([])
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  if (savedEnv === undefined) delete process.env.YAHOO_PREVIEW_USER_IDS
  else process.env.YAHOO_PREVIEW_USER_IDS = savedEnv
  delete process.env.YAHOO_SNAPSHOT_IMPORT_OPEN
  vi.restoreAllMocks()
})

describe('who may use it', () => {
  it('tells a user outside the rollout it is off, with a 200 so the panel just hides', async () => {
    signedIn('cccccccc-0000-4000-8000-000000000000')
    const { GET } = await route()
    const res = await GET(createMockNextRequest(`${ENDPOINT}?league=${encodeURIComponent(LEAGUE_URL)}`) as never)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ enabled: false })
  })

  it('refuses a POST from outside the rollout without spending an AI call', async () => {
    signedIn('cccccccc-0000-4000-8000-000000000000')
    const { POST } = await route()
    const res = await POST(postPage({ league: LEAGUE_URL, text: 'League Settings ...' }) as never)
    expect(res.status).toBe(403)
    expect(h.extract).not.toHaveBeenCalled()
  })

  it('is open to any signed-in user unless the switch closes it', async () => {
    delete process.env.YAHOO_SNAPSHOT_IMPORT_OPEN
    signedIn('cccccccc-0000-4000-8000-000000000000')
    const { GET, POST } = await route()
    expect(await (await GET(createMockNextRequest(ENDPOINT) as never)).json()).toEqual({ enabled: true })
    h.extract.mockResolvedValueOnce({ status: 'ok', page: settingsPage })
    const res = await POST(postPage({ league: LEAGUE_URL, text: 'settings page text' }) as never)
    expect(res.status).toBe(200)
    expect((await res.json()).page).toBe('settings')
  })
})

const ACCOUNT_COUNTER = 'yahoo_snapshot'
const SITE_COUNTER = 'yahoo_snapshot_site'
type LimiterCall = { provider: string; endpoint: string; callsLimit: number }

function limiterCalls(provider: string): LimiterCall[] {
  return h.daily.mock.calls.map((c) => c[0] as LimiterCall).filter((c) => c.provider === provider)
}

/** Answer each counter by name. One left out has room; `full` refuses; `down` is a database error. */
function limiters(answers: Record<string, 'full' | 'down'>) {
  h.daily.mockImplementation(async ({ provider }: LimiterCall) => {
    if (answers[provider] === 'down') throw new Error('database unavailable')
    return answers[provider] === 'full' ? { success: false, retryAfterSec: 12_000 } : { success: true, retryAfterSec: 0 }
  })
}

describe('page limits: one account', () => {
  it('stops at the daily limit before spending an AI call, and says when to come back', async () => {
    signedIn(OWNER)
    limiters({ [ACCOUNT_COUNTER]: 'full' })
    const { POST } = await route()
    const res = await POST(postPage({ league: LEAGUE_URL, text: 'settings page text' }) as never)
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBe('12000')
    expect((await res.json()).error).toMatch(/120 pages today/)
    expect(h.extract).not.toHaveBeenCalled()
    expect(h.store.size).toBe(0)
  })

  it('an account past its own limit never reaches the site-wide counter', async () => {
    signedIn(OWNER)
    limiters({ [ACCOUNT_COUNTER]: 'full' })
    const { POST } = await route()
    await POST(postPage({ league: LEAGUE_URL, text: 'settings page text' }) as never)
    await POST(postPage({ league: LEAGUE_URL, text: 'settings page text' }) as never)
    expect(limiterCalls(ACCOUNT_COUNTER)).toHaveLength(2)
    expect(limiterCalls(SITE_COUNTER)).toHaveLength(0)
  })

  it('counts per account, without writing the user id into the limiter key', async () => {
    signedIn(OWNER)
    h.extract.mockResolvedValueOnce({ status: 'ok', page: settingsPage })
    const { POST } = await route()
    await POST(postPage({ league: LEAGUE_URL, text: 'settings page text' }) as never)
    const [mine] = limiterCalls(ACCOUNT_COUNTER)
    expect(limiterCalls(ACCOUNT_COUNTER)).toHaveLength(1)
    expect(mine.callsLimit).toBe(120)
    expect(mine.endpoint).toMatch(/^extract:[0-9a-f]{20}$/)
    expect(mine.endpoint).not.toContain(OWNER)

    signedIn(OTHER)
    h.extract.mockResolvedValueOnce({ status: 'ok', page: settingsPage })
    await POST(postPage({ league: LEAGUE_URL, text: 'settings page text' }) as never)
    expect(limiterCalls(ACCOUNT_COUNTER)[1].endpoint).not.toBe(mine.endpoint)
  })

  it('does not count a request it refuses for its shape', async () => {
    signedIn(OWNER)
    const { POST } = await route()
    const res = await POST(postPage({ league: LEAGUE_URL }) as never)
    expect(res.status).toBe(400)
    expect(h.daily).not.toHaveBeenCalled()
  })

  it('an outage of the per-account counter does not take the import down, and the site-wide one still counts', async () => {
    signedIn(OWNER)
    limiters({ [ACCOUNT_COUNTER]: 'down' })
    h.extract.mockResolvedValueOnce({ status: 'ok', page: settingsPage })
    const { POST } = await route()
    const res = await POST(postPage({ league: LEAGUE_URL, text: 'settings page text' }) as never)
    expect(res.status).toBe(200)
    expect(limiterCalls(SITE_COUNTER)).toHaveLength(1)
  })
})

describe('page limits: the whole site', () => {
  let savedSiteLimit: string | undefined
  beforeEach(() => {
    savedSiteLimit = process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES
    delete process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    if (savedSiteLimit === undefined) delete process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES
    else process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = savedSiteLimit
  })

  it('stops at the site-wide limit before spending an AI call, and says when it reopens', async () => {
    signedIn(OWNER)
    limiters({ [SITE_COUNTER]: 'full' })
    const { POST } = await route()
    const res = await POST(postPage({ league: LEAGUE_URL, text: 'settings page text' }) as never)
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBe('12000')
    const body = await res.json()
    expect(body.code).toBe('site_daily_limit')
    expect(body.error).toMatch(/reached its daily limit/)
    // 12,000 seconds is 3h20m: rounded up, never down to a time that has not come yet.
    expect(body.error).toMatch(/reopens in about 4 hours\./)
    expect(body.error).toMatch(/Pages you've already pasted are saved\./)
    expect(h.extract).not.toHaveBeenCalled()
    expect(h.store.size).toBe(0)
  })

  it.each([
    [0, 'about a minute'],
    [45, 'about a minute'],
    [61, 'about 2 minutes'],
    [3599, 'about 60 minutes'],
    [3600, 'about an hour'],
    [3601, 'about 2 hours'],
    [86_400, 'about 24 hours'],
  ])('with %d seconds left it says it reopens in %s', async (retryAfterSec, phrase) => {
    signedIn(OWNER)
    h.daily.mockImplementation(async ({ provider }: LimiterCall) =>
      provider === SITE_COUNTER ? { success: false, retryAfterSec } : { success: true, retryAfterSec: 0 },
    )
    const { POST } = await route()
    const res = await POST(postPage({ league: LEAGUE_URL, text: 'x' }) as never)
    expect(res.headers.get('Retry-After')).toBe(String(retryAfterSec))
    expect((await res.json()).error).toContain(`reopens in ${phrase}.`)
  })

  it('points someone who can connect Yahoo at that, since connecting reads no pages', async () => {
    signedIn(OWNER) // on the preview list, so Yahoo's own connection is open to them in this file
    limiters({ [SITE_COUNTER]: 'full' })
    const { POST } = await route()
    const body = await (await POST(postPage({ league: LEAGUE_URL, text: 'x' }) as never)).json()
    expect(body.error).toMatch(/You can still import now by connecting your Yahoo account\./)
  })

  it('does not send someone to a Yahoo connection they cannot use', async () => {
    delete process.env.YAHOO_SNAPSHOT_IMPORT_OPEN // copy-paste open to all; Yahoo itself is off in this file
    signedIn('cccccccc-0000-4000-8000-000000000000')
    limiters({ [SITE_COUNTER]: 'full' })
    const { POST } = await route()
    const res = await POST(postPage({ league: LEAGUE_URL, text: 'x' }) as never)
    expect(res.status).toBe(429)
    const body = await res.json()
    expect(body.code).toBe('site_daily_limit')
    expect(body.error).not.toMatch(/connecting your Yahoo account/i)
    expect(body.error).toMatch(/Pages you've already pasted are saved\.$/)
  })

  it('counts every account on one key, against 500 pages a day unless told otherwise', async () => {
    const { POST } = await route()
    for (const user of [OWNER, OTHER]) {
      signedIn(user)
      h.extract.mockResolvedValueOnce({ status: 'ok', page: settingsPage })
      await POST(postPage({ league: LEAGUE_URL, text: 'settings page text' }) as never)
    }
    expect(limiterCalls(SITE_COUNTER)).toEqual([
      { provider: SITE_COUNTER, endpoint: 'extract', callsLimit: 500 },
      { provider: SITE_COUNTER, endpoint: 'extract', callsLimit: 500 },
    ])
  })

  it('takes the limit from YAHOO_SNAPSHOT_SITE_DAILY_PAGES', async () => {
    process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = '2,500'
    signedIn(OWNER)
    h.extract.mockResolvedValueOnce({ status: 'ok', page: settingsPage })
    const { POST } = await route()
    await POST(postPage({ league: LEAGUE_URL, text: 'settings page text' }) as never)
    expect(limiterCalls(SITE_COUNTER)[0].callsLimit).toBe(2500)
  })

  it('a limit of 0 pauses it: no page is read, nothing is counted, and no reopening time is promised', async () => {
    process.env.YAHOO_SNAPSHOT_SITE_DAILY_PAGES = '0'
    signedIn(OWNER)
    const { POST } = await route()
    const res = await POST(postPage({ league: LEAGUE_URL, text: 'settings page text' }) as never)
    expect(res.status).toBe(503)
    expect(res.headers.get('Retry-After')).toBeNull()
    const body = await res.json()
    expect(body.code).toBe('site_paused')
    expect(body.error).toMatch(/paused right now/)
    expect(body.error).not.toMatch(/reopens|daily limit/)
    // Refused before any counter: a paused request uses nobody's allowance.
    expect(h.daily).not.toHaveBeenCalled()
    expect(h.extract).not.toHaveBeenCalled()
  })

  it('fails closed: a page is not read when the site-wide count cannot be taken', async () => {
    signedIn(OWNER)
    limiters({ [SITE_COUNTER]: 'down' })
    const { POST } = await route()
    const res = await POST(postPage({ league: LEAGUE_URL, text: 'settings page text' }) as never)
    expect(res.status).toBe(503)
    expect((await res.json()).error).toMatch(/unavailable right now/)
    expect(h.extract).not.toHaveBeenCalled()
    expect(h.store.size).toBe(0)
  })
})

describe('building a snapshot', () => {
  it('folds pages in until the checklist is ready', async () => {
    signedIn(OWNER)
    const { GET, POST } = await route()

    const first = await GET(createMockNextRequest(`${ENDPOINT}?league=${encodeURIComponent(LEAGUE_URL)}`) as never)
    const firstBody = await first.json()
    expect(firstBody.sourceId).toBe('yahoo-snapshot:987654')
    expect(firstBody.checklist.ready).toBe(false)

    h.extract.mockResolvedValueOnce({ status: 'ok', page: settingsPage })
    const a = await (await POST(postPage({ league: LEAGUE_URL, text: 'settings page text' }) as never)).json()
    expect(a.page).toBe('settings')
    expect(a.checklist.missing).toEqual(['Standings'])

    h.extract.mockResolvedValueOnce({ status: 'ok', page: standingsPage })
    const b = await (await POST(postPage({ league: '987654', text: 'standings page text' }) as never)).json()
    expect(b.checklist.ready).toBe(true)
    expect(b.checklist.teams.map((t: { name: string }) => t.name)).toEqual(['Turf Toe', 'Punt Club'])
    // The account goes with the page, so the spend meter can say who each read was for.
    expect(h.extract).toHaveBeenCalledWith({ text: 'standings page text' }, { userId: OWNER })
  })

  it('keeps one user\'s snapshot invisible to another', async () => {
    signedIn(OWNER)
    const { GET, POST } = await route()
    h.extract.mockResolvedValueOnce({ status: 'ok', page: settingsPage })
    await POST(postPage({ league: LEAGUE_URL, text: 'x' }) as never)

    signedIn(OTHER)
    const other = await (await GET(createMockNextRequest(`${ENDPOINT}?league=987654`) as never)).json()
    expect(other.checklist.settings).toBe(false)
    expect([...h.store.keys()]).toEqual([`yahoo-snapshot:v1:${OWNER}:987654`])
  })

  it('DELETE starts over', async () => {
    signedIn(OWNER)
    const { POST, DELETE } = await route()
    h.extract.mockResolvedValueOnce({ status: 'ok', page: settingsPage })
    await POST(postPage({ league: LEAGUE_URL, text: 'x' }) as never)
    expect(h.store.size).toBe(1)
    await DELETE(createMockNextRequest(`${ENDPOINT}?league=987654`, { method: 'DELETE' }) as never)
    expect(h.store.size).toBe(0)
  })

  it.each([
    [{ league: 'https://basketball.fantasysports.yahoo.com/nba/1', text: 'x' }, 400],
    [{ league: LEAGUE_URL }, 400],
    [{ league: LEAGUE_URL, text: 'x'.repeat(200_001) }, 413],
  ])('rejects a bad request before any AI call (%#)', async (fields, status) => {
    signedIn(OWNER)
    const { POST } = await route()
    const res = await POST(postPage(fields as Record<string, string>) as never)
    expect(res.status).toBe(status)
    expect(h.extract).not.toHaveBeenCalled()
  })

  it.each([
    ['another league only', 'League Settings\nLeague ID#:\t123456\nLeague Name:\tOther League', 422],
    ['this league', 'League Settings\nLeague ID#:\t987654\nLeague Name:\tSunday Funday', 200],
    ['this league beside another', 'League ID#: 123456 was last year. League ID#: 987654', 200],
    ['none', 'Sunday Funday standings', 200],
  ])('checks the league number a page prints against the link: %s', async (_name, text, status) => {
    signedIn(OWNER)
    const { POST } = await route()
    h.extract.mockResolvedValueOnce({ status: 'ok', page: settingsPage })
    const res = await POST(postPage({ league: LEAGUE_URL, text }) as never)
    expect(res.status).toBe(status)
    if (status === 200) return
    const body = await res.json()
    expect(body.code).toBe('league_mismatch')
    expect(body.error).toContain('league 123456')
    expect(body.error).toContain('league 987654')
    // A slip of the finger costs no AI read, and none of the day's pages.
    expect(h.extract).not.toHaveBeenCalled()
    expect(h.daily).not.toHaveBeenCalled()
  })

  it('says when the account already has the league, from the link alone', async () => {
    signedIn(OWNER)
    h.leagues.mockImplementation(async ({ select }: { select: Record<string, boolean> }) =>
      select.settings
        ? [{ id: 'lg-1', userId: OWNER, name: 'Sunday Funday', settings: { yahoo_settings: { scoring_type: 'head' } } }]
        : [{ platformLeagueId: '470.l.987654' }],
    )
    const { GET } = await route()
    const body = await (await GET(createMockNextRequest(`${ENDPOINT}?league=987654`) as never)).json()
    expect(body.existing).toEqual({ leagueId: 'lg-1', name: 'Sunday Funday', live: true, runBy: 'me', teamId: '470.l.987654.t.3' })
    expect(h.leagues).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ platformLeagueId: { in: ['nfl.l.987654', '470.l.987654'] } }) }),
    )
  })

  it('a lookup that fails costs only the shortcut: the page still goes in', async () => {
    signedIn(OWNER)
    h.leagues.mockRejectedValue(new Error('database is busy'))
    const { POST } = await route()
    h.extract.mockResolvedValueOnce({ status: 'ok', page: settingsPage })
    const res = await POST(postPage({ league: LEAGUE_URL, text: 'x' }) as never)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ page: 'settings', existing: null, checklist: { settings: true } })
  })

  it('refuses a screenshot that is not an image', async () => {
    signedIn(OWNER)
    const { POST } = await route()
    const file = new File(['%PDF-1.7'], 'page.pdf', { type: 'application/pdf' })
    const res = await POST(postPage({ league: LEAGUE_URL, image: file }) as never)
    expect(res.status).toBe(415)
    expect(h.extract).not.toHaveBeenCalled()
  })

  it.each([
    [{ status: 'unrecognized', reason: 'This is the matchup page.' }, 422, /matchup page/],
    [{ status: 'invalid' }, 422, /Ctrl\+A/],
    [{ status: 'unavailable' }, 503, /unavailable/],
  ])('explains an unusable read and stores nothing (%#)', async (result, status, message) => {
    signedIn(OWNER)
    const { POST } = await route()
    h.extract.mockResolvedValueOnce(result)
    const res = await POST(postPage({ league: LEAGUE_URL, text: 'x' }) as never)
    expect(res.status).toBe(status)
    expect((await res.json()).error).toMatch(message)
    expect(h.store.size).toBe(0)
  })
})

// Each case re-imports the whole import route (vi.resetModules), ~25s cold under a busy box.
describe('the import routes let a snapshot through', { timeout: 120_000 }, () => {
  beforeEach(() => {
    vi.doMock('@/lib/league-import/commissionerGate', () => ({
      // Reaching the commissioner gate at all proves the provider gate let the request through.
      assertImportCommissioner: h.assertGate.mockResolvedValue({ ok: false, reason: 'REACHED_COMMISSIONER_GATE' }),
      attestationFromRequestBody: () => undefined,
      gateAllowsCommissionerConfirm: () => false,
    }))
  })
  afterEach(() => {
    vi.doUnmock('@/lib/league-import/commissionerGate')
  })

  async function preview(sourceId: string) {
    vi.resetModules()
    const { POST } = await import('@/app/api/leagues/import/preview/route')
    const res = await POST(
      createMockNextRequest('http://localhost:3000/api/leagues/import/preview', {
        method: 'POST',
        body: { provider: 'yahoo', sourceId },
      }) as never,
    )
    return { status: res.status, body: await res.json() }
  }

  it('an allowlisted user\'s snapshot reaches the commissioner gate', async () => {
    signedIn(OWNER)
    const r = await preview('yahoo-snapshot:987654')
    expect(r.body.error).toBe('REACHED_COMMISSIONER_GATE')
  })

  it('a Yahoo API league is refused as coming soon for a user outside the preview', async () => {
    signedIn('cccccccc-0000-4000-8000-000000000000')
    const r = await preview('nfl.l.987654')
    expect(r.body.code).toBe('coming_soon')
  })

  it('a snapshot from a user outside the rollout is refused as coming soon', async () => {
    signedIn('cccccccc-0000-4000-8000-000000000000')
    const r = await preview('yahoo-snapshot:987654')
    expect(r.body.code).toBe('coming_soon')
  })
})

describe('commissioner gate for a pasted league', { timeout: 120_000 }, () => {
  async function gate() {
    vi.resetModules()
    vi.doMock('@/lib/league-sync-core', () => ({ getDecryptedAuth: vi.fn() }))
    return import('@/lib/league-import/commissionerGate')
  }

  async function seed(userId: string) {
    const { saveYahooSnapshot } = await import('@/lib/league-import/yahoo/snapshot/yahooSnapshotStore')
    const { emptyYahooSnapshot } = await import('@/lib/league-import/yahoo/snapshot/yahooSnapshotTypes')
    await saveYahooSnapshot(userId, { ...emptyYahooSnapshot('987654'), settings: settingsPage as never })
  }

  it('lets the paster preview, but a full import needs their confirmation', async () => {
    await seed(OWNER)
    const { assertImportCommissioner } = await gate()
    const args = { appUserId: OWNER, provider: 'yahoo' as const, sourceLeagueId: 'yahoo-snapshot:987654' }

    expect((await assertImportCommissioner(args)).ok).toBe(true)

    const unconfirmed = await assertImportCommissioner({ ...args, requireCommissioner: true })
    expect(unconfirmed).toMatchObject({ ok: false, requiresAttestation: true })

    const confirmed = await assertImportCommissioner({
      ...args,
      requireCommissioner: true,
      attestation: { accepted: true, confirmedProvider: 'yahoo', confirmedSourceLeagueId: 'yahoo-snapshot:987654' },
    })
    expect(confirmed).toMatchObject({ ok: true, verification: 'attestation' })
  })

  it('refuses a confirmation made for a different league', async () => {
    await seed(OWNER)
    const { assertImportCommissioner } = await gate()
    const r = await assertImportCommissioner({
      appUserId: OWNER,
      provider: 'yahoo',
      sourceLeagueId: 'yahoo-snapshot:987654',
      requireCommissioner: true,
      attestation: { accepted: true, confirmedProvider: 'yahoo', confirmedSourceLeagueId: 'yahoo-snapshot:111' },
    })
    expect(r.ok).toBe(false)
  })

  it('another user\'s snapshot id is simply not found', async () => {
    await seed(OWNER)
    const { assertImportCommissioner } = await gate()
    const r = await assertImportCommissioner({ appUserId: OTHER, provider: 'yahoo', sourceLeagueId: 'yahoo-snapshot:987654' })
    expect(r).toMatchObject({ ok: false, notFound: true })
  })
})
