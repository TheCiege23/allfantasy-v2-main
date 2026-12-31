// @vitest-environment node
import { Suspense, isValidElement, type ReactElement } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { HomeReadFailure } from '@/components/core-app/home/HomePanels'
import { HomeFoot } from '@/components/core-app/home/HomeMore'

/**
 * The /core home streams each card on its own.
 *
 * 🛑 THE REGRESSION IS ONE `await` LONG, AND NOTHING ELSE CATCHES IT. Put any home read back in
 * line — `const dash34 = await getDash34Data(...)` — and every card waits for it again: the page
 * still renders, every card still appears, every other test stays green. So this suite holds EVERY
 * home read open individually and asserts, by running the real page:
 *
 *   1. The home body returns while every read is still pending, and each independent read has
 *      already STARTED (a read that is merely never awaited would also "not block" — so the reads
 *      that should have started are checked, and the ones that must wait for another are too).
 *   2. Each card resolves as soon as ITS reads land, while cards waiting on other reads do not.
 *   3. With the summary read failed — null OR rejected — the honest "could not read your leagues"
 *      panel still stands in the issues card, no summary card claims emptiness, and the shell's
 *      signals still settle rather than taking the screen down.
 *   4. No screen waits for its tab badges. Home badges wait for the lineup summary, while the
 *      trade scan and its pending-offers write proceed independently: lineup and offers now use
 *      separate cache rows, tested for both write completion orders in urgency-badges.test.ts.
 *   5. A trades read that cannot stand behind what it returned does not advance the "since your
 *      last visit" TRADE boundary — a total failure, and the three ways the read resolves while
 *      blind to part of the picture. The visit itself moves either way: the standings and injury
 *      snapshot in the same marker were read fine.
 *   6. A league whose home could not be read gets that league's failure panel, not a blank screen
 *      and not the account-wide "could not read your leagues" copy — and a league that DID load
 *      gets its screen, so 6 is a claim about the failure and not about the branch.
 */

const g = vi.hoisted(() => {
  type Gate = { promise: Promise<unknown>; open: (value: unknown) => void; fail: (error: unknown) => void }
  const gates = new Map<string, Gate>()
  const calls = new Map<string, number>()
  const fns = new Map<string, ReturnType<typeof import('vitest').vi.fn>>()
  const gate = (name: string): Gate => {
    let existing = gates.get(name)
    if (!existing) {
      let open!: (value: unknown) => void
      let fail!: (error: unknown) => void
      const promise = new Promise<unknown>((resolve, reject) => {
        open = resolve
        fail = reject
      })
      // A gate nobody awaits must never surface as an unhandled rejection when a test fails it.
      promise.catch(() => undefined)
      existing = { promise, open, fail }
      gates.set(name, existing)
    }
    return existing
  }
  /*
   * What the trades read reports back: the offers a scan found, and whether it admits to having
   * been blind to part of the picture. Both are per-test — the scan only reports offers when there
   * is a Sleeper identity to scan for, and an incomplete read must hold the TRADE boundary open.
   */
  const scan: { scanned: Array<{ leagueId: string; waiting: number }>; incomplete: string | null } = {
    scanned: [],
    incomplete: null,
  }
  const account: { viewerId: string; sleeperUserId: string | null; leagues: unknown[] | null; preferences: Record<string, unknown> } = { viewerId: 'u1', sleeperUserId: 's1', leagues: null, preferences: {} }
  /** The league home read: null is "could not read it", an object is a league that loaded. */
  const leagueHome: { data: unknown } = { data: null }
  return { gates, calls, fns, gate, scan, account, leagueHome }
})

/** A loader that records its call and settles only when its gate is opened or failed. */
function held(name: string) {
  const fn = vi.fn(() => {
    g.calls.set(name, (g.calls.get(name) ?? 0) + 1)
    return g.gate(name).promise
  })
  g.fns.set(name, fn)
  return fn
}
const called = (name: string) => g.calls.get(name) ?? 0

const LEAGUE = {
  id: 'L1',
  name: 'Ice Kings',
  platform: 'sleeper',
  sport: 'NFL',
  hasUnifiedRecord: true,
  platformLeagueId: 'p1',
  isCommissioner: false,
  settings: {},
  leagueType: 'redraft',
  leagueVariant: null,
  isDynasty: false,
  lastSyncedAt: null,
}

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: g.account.viewerId, email: g.account.viewerId + '@example.test' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: 'NEXT_REDIRECT' })
  }),
  useRouter: () => ({ push() {}, replace() {}, prefetch() {}, refresh() {} }),
  usePathname: () => '/core',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('next/headers', () => ({ cookies: () => ({ get: () => undefined }), headers: async () => new Headers() }))
vi.mock('@/lib/dashboard/get-dashboard-league-list', () => ({
  getDashboardLeagueListForUser: vi.fn(async () => ({ leagues: g.account.leagues ?? [LEAGUE], sleeperUserId: g.account.sleeperUserId })),
}))
vi.mock('@/lib/leagues/touchLeagueViewed', () => ({ touchLeagueViewed: vi.fn(async () => undefined) }))

// Shell reads: resolved at once — this suite is about what happens after the shell.
vi.mock('@/lib/core-app/coreActivity', () => ({
  getCoreActivitySnapshot: vi.fn(async () => ({ gameDayActive: false, liveGameCount: 0, draftLive: false, liveDraftLeagueIds: [] })),
}))
vi.mock('@/lib/core-app/leagueDataSignals', () => ({ getLeagueDataSignals: vi.fn(async () => ({ hasScoredWeek: true })) }))
vi.mock('@/lib/values/valueSurfaceEligibility', () => ({ resolveLeagueValueSurfaces: vi.fn(async () => ({ hasIdp: false })) }))
vi.mock('@/lib/core-app/devy', () => ({
  leagueDevyNav: vi.fn(async () => ({ devySlotCount: 0, devyFormat: false })),
  looksLikeDevyFormat: () => false,
  NO_DEVY_NAV: { devySlotCount: 0, devyFormat: false },
  getDevyCoreData: vi.fn(async () => null),
}))
vi.mock('@/lib/adminAuth', () => ({
  getAdminAccessState: vi.fn(async () => ({ status: 'denied' })),
  isAdminEmailAllowed: () => false,
}))
vi.mock('@/lib/chat-core/unreadCounts', () => ({ getChatUnread: vi.fn(async () => ({ total: 0, mentions: 0 })) }))
vi.mock('@/lib/core-app/railMatchups', () => ({ getRailMatchups: vi.fn(async () => null) }))
vi.mock('@/lib/ai-access/AIAccessResolver', () => ({ aiAccessResolver: { resolveForUser: vi.fn(async () => null) } }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    userSubscription: { findMany: vi.fn(async () => []) },
    adminSubscriptionGrant: { findMany: vi.fn(async () => []) },
    platformNotification: { count: vi.fn(async () => 0) },
    appUser: { findUnique: vi.fn(async () => ({ profile: { notificationPreferences: g.account.preferences } })) },
    league: { findUnique: vi.fn(async () => ({ settings: {}, platform: 'sleeper' })) },
  },
}))

// The home's reads, each held open by its own gate.
vi.mock('@/lib/core-app/dash34', () => ({ getDash34Data: held('dash34'), imageOf: () => null }))
vi.mock('@/lib/core-app/currentWeek', () => ({ resolveCurrentWeek: held('tradeWeek') }))
vi.mock('@/lib/core-app/weekAll', () => ({
  getWeekAll: held('week'),
  // A real scored league once there is a week to score, so win probability really prices one.
  scoredMatchupLeagueIds: vi.fn((_live: string[], week: unknown) => (week ? ['L1'] : [])),
}))
vi.mock('@/lib/core-app/weekBoard', () => ({ getHomeWeekBoard: held('schedule'), getWeekBoard: vi.fn(async () => null), getRivalryRadar: vi.fn(async () => null) }))
vi.mock('@/lib/core-app/career', () => ({ getCareerData: held('career') }))
vi.mock('@/lib/core-app/dash3aPanels', () => ({ getCrossLeagueExposure: held('exposure'), getRivalRecords: held('rivals') }))
vi.mock('@/lib/core-app/followingCard', () => ({ getFollowingCard: held('following') }))
vi.mock('@/lib/core-app/decisionReceipts', () => ({ getDecisionReceipts: held('receipts') }))
vi.mock('@/lib/core-app/weeklyRoutine', () => ({
  getRoutineFacts: held('routineFacts'),
  buildWeeklyRoutine: vi.fn(() => ({ marker: 'routine' })),
}))
vi.mock('@/lib/core-app/todayStrip', () => ({ getTodayStrip: held('strip') }))
vi.mock('@/lib/live/playFeedPresentation', () => ({ getPlayFeed: held('plays') }))
vi.mock('@/lib/core-app/seasonPhase', () => ({ hasRegularSeasonStarted: held('regularSeason') }))
/*
 * The trades read reports as it lands, the way the real one does — including the part the real one
 * couples: offers are only reported when there is a Sleeper identity to scan for, while an
 * incompleteness report needs no identity at all (its commonest cause is the grade-cache read,
 * which runs for every account).
 */
vi.mock('@/lib/core-app/recentTrades', () => ({
  getRecentTrades: vi.fn(
    (
      _leagues: unknown,
      _now: unknown,
      _limit: unknown,
      options?: {
        ownerSleeperId?: string | null
        onPendingOffers?: (scanned: Array<{ leagueId: string; waiting: number }>) => void
        onIncomplete?: (reason: string) => void
      },
    ) => {
      g.calls.set('trades', (g.calls.get('trades') ?? 0) + 1)
      return g.gate('trades').promise.then((value) => {
        if (g.scan.incomplete) options?.onIncomplete?.(g.scan.incomplete)
        if (options?.ownerSleeperId) options.onPendingOffers?.(g.scan.scanned)
        return value
      })
    },
  ),
}))
vi.mock('@/lib/core-app/nativeHomeActivity', () => ({
  nativeHomeActivity: vi.fn(async () => {
    g.calls.set('nativeActivity', (g.calls.get('nativeActivity') ?? 0) + 1)
    return { offers: [], windows: [] }
  }),
}))
vi.mock('@/lib/core-app/sinceLastVisit', () => ({ getSinceLastVisit: held('brief'), snapshotStandings: held('standings') }))
vi.mock('@/lib/core-app/commissionerOverview', () => ({ getCommissionerOverview: held('commish') }))
vi.mock('@/lib/core-app/matchup', () => ({ getMatchupData: held('matchup') }))
vi.mock('@/lib/core-app/draftHqAll', () => ({ getDraftHqAll: held('drafts') }))
vi.mock('@/lib/decision-os/userOs', () => ({ resolveUserOsSnapshot: held('userOs') }))
vi.mock('@/lib/core-app/urgencyBadges', () => ({ getUrgencyBadges: held('urgency'), recordPendingOffers: held('offersWrite') }))
/*
 * Screen summaries (lib/sports-os). Off by default here, so every case above is about the live
 * reads; the week- and portfolio-summary cases below switch the shared flag on. The summary readers
 * are stubbed: what they do is lib/core-app's own suites' business, WHEN the page uses them is this one's.
 */
const summaries = vi.hoisted(() => ({ on: false }))
// The real gate that holds the other reads behind the headline, remembered so each test can close its own.
const headlines = vi.hoisted(() => [] as Array<{ drawn: () => void }>)
vi.mock('@/lib/core-app/headlineFirst', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/core-app/headlineFirst')>()
  return {
    ...real,
    createHeadlineGate: () => {
      const gate = real.createHeadlineGate()
      headlines.push(gate)
      return gate
    },
  }
})
vi.mock('@/lib/sports-os/rollout', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/sports-os/rollout')>()),
  isEnabled: vi.fn(() => summaries.on),
}))
vi.mock('@/lib/core-app/weekAllSummary', () => ({ readWeekAllSummary: held('weekSummary') }))
vi.mock('@/lib/core-app/homePortfolioSummary', () => {
  const portfolio = held('portfolio') as (...args: unknown[]) => Promise<unknown>
  const saved = held('savedPortfolio')
  return {
    readHomePortfolio: portfolio,
    // The home opens the same record in two answers: the current portfolio, and the last one stored.
    openHomePortfolio: (...args: unknown[]) => ({ current: portfolio(...args), saved: saved() }),
    readHomeExposure: held('exposureSummary'),
    readHomeRivals: held('rivalsSummary'),
  }
})
vi.mock('@/lib/http/speculativeRequest', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/http/speculativeRequest')>()
  return { ...real, isSpeculativeRequestHeaders: vi.fn(real.isSpeculativeRequestHeaders) }
})
vi.mock('@/lib/analytics/recordDashboardActivation', () => ({ recordDashboardActivation: vi.fn(async () => undefined) }))
// The league home — its loader failing is case 6.
vi.mock('@/lib/core-app/leagueHome', () => ({ getLeagueHomeData: vi.fn(async () => g.leagueHome.data) }))
// A non-home screen for the badges case.
vi.mock('@/lib/core-app/trades', () => ({ getTradesData: vi.fn(async () => null), startTradesRead: vi.fn(async () => null) }))
vi.mock('@/lib/core-app/crossLeagueValueActions', () => ({ getCrossLeagueValueActions: vi.fn(async () => []) }))

type AnyElement = ReactElement<Record<string, unknown>>

/** Every element matching `match`, walking children, element props and plain-object props (slots). */
/**
 * The panel's props as text, for "does it say X". A component element's `type` is the component itself
 * (next/link's is a module object that refers to itself), which JSON cannot hold — and the text it renders
 * is in `children` anyway, so the type is dropped.
 */
const propsText = (els: AnyElement[]) =>
  JSON.stringify(els.map((el) => el.props), (key, value) => (key === 'type' && typeof value !== 'string' ? undefined : value))

function findAll(node: unknown, match: (el: AnyElement) => boolean, into: AnyElement[] = []): AnyElement[] {
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, match, into)
    return into
  }
  if (isValidElement(node)) {
    const el = node as AnyElement
    if (match(el)) into.push(el)
    for (const value of Object.values(el.props ?? {})) findAll(value, match, into)
    return into
  }
  if (node && typeof node === 'object' && !(node instanceof Promise) && !(node instanceof Date)) {
    for (const value of Object.values(node)) if (isValidElement(value) || Array.isArray(value)) findAll(value, match, into)
  }
  return into
}

/** Resolves to the value, or 'pending' if it has not settled within `ms`. */
async function within<T>(promise: Promise<T>, ms = 1_500): Promise<T | 'pending'> {
  return Promise.race([promise, new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), ms))])
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const render = (el: AnyElement) => (el.type as (props: unknown) => Promise<AnyElement | null>)(el.props)

const pageArgs = (screen: string[], searchParams: Record<string, string>) => ({
  params: Promise.resolve({ screen }),
  searchParams: Promise.resolve(searchParams),
})

// Cold compilation can outlive the first test and resume against the next
// test's gates. Finish module loading before starting any timed page reads.
let AfCorePage: typeof import('@/app/core/(shell)/[[...screen]]/page').default
beforeAll(async () => {
  AfCorePage = (await import('@/app/core/(shell)/[[...screen]]/page')).default
}, 900_000)

async function screenBody(screen: string[], searchParams: Record<string, string>, key: string) {
  const tree = await AfCorePage(pageArgs(screen, searchParams))
  const boundary = findAll(tree, (el) => el.type === Suspense && el.key === key)[0]
  expect(boundary, `the screen boundary ${key}`).toBeTruthy()
  return boundary.props.children as AnyElement
}

const homeBody = () => screenBody([], {}, '|')

/** The rendered home body, plus CoreHomeCards rendered: card name -> the async card element. */
async function homeCards() {
  const bodyTree = await render(await homeBody())
  const home = findAll(bodyTree, (el) => typeof el.props?.loads === 'object' && el.props?.resetKey !== undefined)[0]
  expect(home, 'CoreHomeCards in the home body').toBeTruthy()
  const cardsTree = (home.type as (props: unknown) => AnyElement)(home.props)
  const boundaries = findAll(cardsTree, (el) => typeof el.props?.card === 'string' && typeof el.props?.resetKey === 'string')
  const cards = new Map<string, AnyElement>()
  for (const boundary of boundaries) {
    const suspense = boundary.props.children as AnyElement
    expect(suspense.type, `card ${String(boundary.props.card)} streams behind a Suspense`).toBe(Suspense)
    cards.set(String(boundary.props.card), suspense.props.children as AnyElement)
  }
  const signals = findAll(bodyTree, (el) => el.props?.urgencyBadges instanceof Promise)[0]
  return { cards, signals }
}

/**
 * A home on summaries holds its other reads until the headline is drawn, unless there is nothing to draw yet
 * (lib/core-app/headlineFirst.ts). For the cases about those reads: no saved lineups, so they start.
 */
async function nothingSavedToShow() {
  g.gate('savedPortfolio').open(null)
  await vi.waitFor(() => expect(called('career'), 'the other reads started').toBe(1))
}

const SUMMARY = { leagues: [], allLeagues: [], totalLeagues: 1, weekLabel: 'Week 3', book: [], valueBasis: null, coverage: [] }

beforeEach(() => {
  g.gates.clear()
  g.calls.clear()
  // The loader mocks live for the whole file; their recorded arguments must not leak between tests.
  for (const fn of g.fns.values()) fn.mockClear()
  // The per-test knobs, back to the defaults every other case assumes.
  g.scan.scanned = []
  g.scan.incomplete = null
  g.account.sleeperUserId = 's1'
  g.account.viewerId = 'u1'
  g.account.leagues = null
  // Streaming tests exercise every card through the explicit "show everything" choice.
  g.account.preferences = { homeLayoutHiddenSections: [] }
  summaries.on = false
  g.leagueHome.data = null
})

afterEach(async () => {
  // A page whose headline this test never drew would start its reads seconds later, inside the next test.
  for (const headline of headlines.splice(0)) headline.drawn()
  for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setImmediate(resolve))
  // Open everything so no page promise outlives its test.
  for (const gate of g.gates.values()) gate.open(null)
})

describe('/core home cards stream independently', () => {
  it('renders the simpler default layout when no personal layout is saved', { timeout: 180_000 }, async () => {
    g.account.preferences = {}
    const { cards } = await homeCards()
    /*
     * The 2026-11-12 trim: the trade evaluator, chimmy, career and rivals start hidden too
     * (lib/core-app/homeSections.ts). The streak stays on by the owner's call. The same day's
     * "simplify /core" pass: the headline leads (the streak is a pill inside it), "Your team"
     * (user-os) starts hidden, and the two guide cards follow the bands — each renders nothing for a
     * reader it does not apply to.
     */
    expect([...cards.keys()]).toEqual([
      // The headline carries every league, so the five-league card is gone (2026-12-03); everything after it sits
      // behind "More" (2026-12-30), the briefing and shortcuts first.
      'connect', 'headline', 'tools', 'issues', 'triage', 'trade-band', 'commish',
      'following', 'season-pulse', 'calendar', 'formats', 'coverage',
    ])
  })

  it('returns the home while every read is pending — with the independent reads already started', { timeout: 180_000 }, async () => {
    const body = await homeBody()
    const outcome = await within(render(body).then(() => 'resolved'), 20_000)
    expect(outcome, 'the home body waited for a card read').toBe('resolved')

    for (const name of ['dash34', 'tradeWeek', 'week', 'schedule', 'career', 'exposure', 'rivals', 'following', 'strip', 'plays', 'regularSeason', 'drafts']) {
      expect(called(name), `${name} should start at once`).toBe(1)
    }
    // Each of these needs another read first; none may start before it lands, or be started twice.
    for (const name of ['trades', 'receipts', 'routineFacts', 'brief', 'userOs', 'urgency', 'matchup']) {
      expect(called(name), `${name} started before the read it needs`).toBe(0)
    }
  })

  it('puts every card behind its own boundary', { timeout: 180_000 }, async () => {
    const { cards } = await homeCards()
    expect([...cards.keys()]).toEqual([
      // "Connect your league" (2026-09-25) — above everything, and renders nothing once a team is
      // claimed; see components/core-app/home/ConnectLeagueCard.tsx.
      'connect',
      // What needs you today (2026-12-30).
      'headline',
      // Inside "More" from here on: the briefing, the streak and the shortcuts, then the decision queue.
      'tools',
      'issues',
      'since-last-visit',
      'game-day',
      'drafts',
      'triage',
      'trade-band',
      'carryover',
      'user-os',
      'schedule',
      // The guide card (2026-11-12): leagues you run.
      'commish',
      'routine',
      'matchups',
      'chimmy',
      'career',
      'rivals',
      'portfolio-chart',
      'exposure',
      'following',
      'receipts',
      // The league card went (2026-12-03): the headline lists every league. The old "More detail"
      // cards close the "Around your leagues" fold: where you stand, when things happen, what each
      // format means, the folded trade evaluator, and the coverage disclosure.
      'season-pulse',
      'calendar',
      'formats',
      'trade-evaluator',
      'coverage',
    ])
  })

  it('lets each card through as soon as its own reads land, and holds the rest', { timeout: 180_000 }, async () => {
    const { cards } = await homeCards()
    const career = render(cards.get('career')!)
    const issues = render(cards.get('issues')!)
    const matchups = render(cards.get('matchups')!)

    expect(await within(career, 100)).toBe('pending')
    g.gate('career').open({ marker: 'career' })
    const careerCard = (await within(career)) as AnyElement
    expect(careerCard, 'career renders once its read lands').not.toBe('pending')
    expect(careerCard.props.career).toEqual({ marker: 'career' })

    // The summary is still held: issues and matchups must still be waiting.
    expect(await within(issues, 100)).toBe('pending')
    g.gate('dash34').open(SUMMARY)
    const issuesCard = (await within(issues)) as AnyElement
    expect(issuesCard).not.toBe('pending')
    expect(Array.isArray(issuesCard.props.issues)).toBe(true)

    // Matchups also needs the week, and then the win probability priced for the scored league.
    expect(await within(matchups, 100)).toBe('pending')
    g.gate('week').open({ rows: [] })
    await tick()
    expect(called('matchup'), 'win probability prices the scored league once the week lands').toBe(1)
    expect(await within(matchups, 100)).toBe('pending')
    g.gate('matchup').open(null)
    const matchupsCard = (await within(matchups)) as AnyElement
    expect(matchupsCard).not.toBe('pending')
    expect(matchupsCard.props.weekLabel).toBe('Week 3')
    // Across the client boundary goes the league list, never the whole summary.
    expect(matchupsCard.props).not.toHaveProperty('data')
    expect(matchupsCard.props.leagues).toEqual([])
  })

  it.each([
    ['comes back empty', (gate: { open: (v: unknown) => void }) => gate.open(null)],
    ['rejects', (gate: { fail: (e: unknown) => void }) => gate.fail(new Error('summary read failed'))],
  ])('keeps the honest panel when the summary read %s, and nothing else claims emptiness', { timeout: 180_000 }, async (_label, settle) => {
    const { cards, signals } = await homeCards()
    settle(g.gate('dash34'))
    g.gate('week').open(null)
    g.gate('career').open({ marker: 'career' })

    const issues = (await within(render(cards.get('issues')!))) as AnyElement
    // The panel's words are said by a client component now (2026-10-04, Spanish) — assert the panel,
    // then what it says in English, so the check still fails if the card renders anything else.
    expect(issues.type).toBe(HomeReadFailure)
    expect(renderToStaticMarkup(issues)).toContain('We could not read your leagues just now')

    // The headline leads the page now (2026-12-03), with the queue folded below: it says the same thing,
    // and never "Every league is set" about leagues it could not read.
    const headline = (await within(render(cards.get('headline')!))) as AnyElement
    expect(headline.type).toBe(HomeReadFailure)

    for (const name of ['chimmy', 'portfolio-chart', 'matchups', 'triage']) {
      expect(await within(render(cards.get(name)!)), `${name} rendered without the summary`).toBeNull()
    }
    // A card with its own read is not hidden by the summary's failure.
    const career = (await within(render(cards.get('career')!))) as AnyElement
    expect(career.props.career).toEqual({ marker: 'career' })

    // The shell's signals still settle — a failed summary must not reach the screen's boundary.
    g.gate('tradeWeek').open(null)
    g.gate('trades').open([])
    g.gate('offersWrite').open(undefined)
    g.gate('urgency').open(null)
    const published = (await within(render(signals))) as AnyElement
    expect(published, 'the shell signals settled').not.toBe('pending')
    expect(published.props.weekLabel).toBeNull()
  })

  /*
   * The league list's scores can mean building a board per league (178 on one account, 20 s of the server). They waited
   * for four cards and a 20 s limit, so they were built beside the slower ones (2026-12-25).
   */
  it('starts the league list scores only once every card has landed', { timeout: 180_000 }, async () => {
    const { getRailMatchups } = await import('@/lib/core-app/railMatchups')
    const rail = vi.mocked(getRailMatchups).mockClear()
    await homeCards()
    // Reads that wait for another start as it lands, so keep opening until nothing new appears.
    const landAllBut = async (held: string | null) => {
      for (let i = 0; i < 20; i += 1) {
        for (const [name, gate] of g.gates) if (name !== held) gate.open(name === 'dash34' ? SUMMARY : null)
        await tick()
      }
    }
    await landAllBut('following')
    for (const name of ['dash34', 'trades', 'brief', 'userOs']) expect(called(name), `${name} has run`).toBe(1)
    expect(rail, 'one card is still loading').not.toHaveBeenCalled()
    await landAllBut(null)
    expect(rail).toHaveBeenCalledTimes(1)
  })

  it('does not hold the league list back when the home itself fails to render', { timeout: 180_000 }, async () => {
    const { getRailMatchups } = await import('@/lib/core-app/railMatchups')
    const rail = vi.mocked(getRailMatchups).mockClear()
    const body = await homeBody()
    const { isSpeculativeRequestHeaders } = await import('@/lib/http/speculativeRequest')
    vi.mocked(isSpeculativeRequestHeaders).mockImplementationOnce(() => { throw new Error('home broke') })
    await expect(render(body)).rejects.toThrow('home broke')
    await tick()
    expect(rail).toHaveBeenCalledTimes(1)
  })

  it('streams home badges after the summary while the trade scan and offers write remain pending', { timeout: 180_000 }, async () => {
    await render(await homeBody())
    expect(called('urgency'), 'the lineup summary is still unknown').toBe(0)
    g.gate('dash34').open(SUMMARY)
    await tick()
    await tick()
    expect(called('urgency'), 'badges should not wait for the trade scan').toBe(1)
    expect(called('trades')).toBe(0)
    expect(called('offersWrite')).toBe(0)

    g.gate('tradeWeek').open(3)
    await tick()
    g.gate('trades').open([])
    await tick()
    expect(called('offersWrite'), 'the scan still reports its pending offers').toBe(1)
    expect(called('urgency'), 'an in-flight offer write must not block or repeat the badge read').toBe(1)

    g.gate('offersWrite').open(undefined)
    await tick()
    await tick()
    expect(called('urgency')).toBe(1)
  })

  // The same independence holds without a Sleeper identity, when no offers write is coming.
  it('does not make the badges wait for a pending-offers write that is never coming', { timeout: 180_000 }, async () => {
    g.account.sleeperUserId = null
    await render(await homeBody())
    g.gate('dash34').open(SUMMARY)
    await tick()
    await tick()
    expect(called('urgency'), 'badges waited on a trade scan that writes nothing').toBe(1)
    expect(called('offersWrite'), 'no identity, so nothing to record').toBe(0)
    // The trades read is still in flight — the point is that the badges did not wait for it.
    expect(called('trades')).toBe(0)
  })

  it.each([
    ['lands complete', (gate: { open: (v: unknown) => void; fail: (e: unknown) => void }) => gate.open([]), null, true],
    ['fails outright', (gate: { open: (v: unknown) => void; fail: (e: unknown) => void }) => gate.fail(new Error('scan failed')), null, false],
    /*
     * 🛑 THE ONES A REJECTION CHECK MISSES, AND THEY ARE THE COMMON CASE. Every source inside the
     * read degrades instead of throwing, so it RESOLVES with trades simply absent: the grade cache
     * — the primary source, and the only one that runs without a Sleeper identity — falls back to
     * `[]`; a league's scan catches its own failure; a scan that answered one of three weeks still
     * reports success. Closing the trade boundary on any of those loses those trades from every
     * future brief.
     */
    ['cannot read the grade cache', (gate: { open: (v: unknown) => void; fail: (e: unknown) => void }) => gate.open([]), 'grade-cache-unreadable', false],
    ['has a league that never answered', (gate: { open: (v: unknown) => void; fail: (e: unknown) => void }) => gate.open([]), 'league-scan-unanswered', false],
    ['has a scan missing weeks', (gate: { open: (v: unknown) => void; fail: (e: unknown) => void }) => gate.open([]), 'league-scan-partial-weeks', false],
  ])('reports the trades read to the brief when it %s', { timeout: 180_000 }, async (_label, settle, incomplete, tradesComplete) => {
    g.scan.incomplete = incomplete
    await render(await homeBody())
    g.gate('tradeWeek').open(3)
    await tick()
    settle(g.gate('trades'))
    await tick()
    await tick()
    expect(called('brief')).toBe(1)
    /*
     * ⚠ AND THE VISIT ITSELF MOVES EITHER WAY. Holding the whole marker back would freeze the
     * standings and injury baselines — which this read got right — over a trade problem.
     */
    expect(g.fns.get('brief')!.mock.calls[0][0]).toMatchObject({ recordVisit: true, tradesComplete })
  })

  /*
   * A scoped home (lib/core-app/homeScope.ts) reads only the leagues in scope — and must not write
   * whole-portfolio state from that partial read: the "since your last visit" marker's baselines, and
   * the tab badges' lineup cache. The badges themselves still count every league.
   */
  it('streams scoped counts and starts only the in-scope commissioner read before lineups settle', async () => {
    g.account.leagues = [
      { ...LEAGUE, isCommissioner: true },
      { ...LEAGUE, id: 'L2', platform: 'espn', platformLeagueId: 'p2', isCommissioner: true },
      { ...LEAGUE, id: 'L3', platform: 'espn', platformLeagueId: 'p3', isCommissioner: false },
    ]
    const body = await render(await screenBody([], { scope: 'platform:espn' }, '|'))
    const home = findAll(body, el => typeof el.props.loads === 'object' && el.props.resetKey !== undefined)[0]!
    expect(home.props.scope).toMatchObject({ scoped: true, count: 2, managed: 1, total: 3 })
    const tree = (home.type as (props: unknown) => AnyElement)(home.props)
    const headline = findAll(tree, el => el.props.card === 'headline')[0]!.props.children as AnyElement
    const pending = renderToStaticMarkup(headline.props.fallback as AnyElement)
    expect(pending).toContain('Checking which teams need attention')
    expect(called('commish')).toBe(1)
    const request = g.fns.get('commish')!.mock.calls[0][0] as { candidateLeagueIds: string[]; issues: Promise<unknown> }
    expect(request.candidateLeagueIds).toEqual(['L2'])
    expect(await within(request.issues, 100)).toBe('pending')
    g.gate('dash34').open(SUMMARY)
    await expect(request.issues).resolves.toEqual(expect.any(Array))
    expect(called('commish')).toBe(1)
  }, 180_000)

  it('scopes every home read to the chosen leagues, and writes no whole-portfolio state from them', { timeout: 180_000 }, async () => {
    const ESPN = { ...LEAGUE, id: 'L2', name: 'Hoops', platform: 'espn', sport: 'NBA', platformLeagueId: 'p2' }
    g.account.leagues = [LEAGUE, ESPN]
    const ids = (list: unknown) => (list as Array<{ id: string }>).map((l) => l.id)

    await render(await screenBody([], { scope: 'platform:espn' }, '|'))
    expect(ids(g.fns.get('dash34')!.mock.calls[0][1])).toEqual(['L2'])
    expect(ids(g.fns.get('week')!.mock.calls[0][1])).toEqual(['L2'])
    expect(ids(g.fns.get('schedule')!.mock.calls[0][1])).toEqual(['L2'])
    expect(g.fns.get('exposure')!.mock.calls[0][1]).toEqual(['L2'])
    expect(g.fns.get('rivals')!.mock.calls[0][1]).toEqual(['L2'])
    expect(ids(g.fns.get('drafts')!.mock.calls[0][1])).toEqual(['L2'])

    g.gate('tradeWeek').open(3)
    await tick()
    g.gate('trades').open([])
    await tick()
    await tick()
    expect(g.fns.get('brief')!.mock.calls[0][0]).toMatchObject({ recordVisit: false })
    expect(ids((g.fns.get('brief')!.mock.calls[0][0] as { leagues: unknown }).leagues)).toEqual(['L2'])

    g.gate('dash34').open({ ...SUMMARY, allLeagues: [{ id: 'L2', emptyStarters: 1 }] })
    g.gate('offersWrite').open(undefined)
    for (let i = 0; i < 4; i += 1) await tick()
    expect(called('urgency')).toBe(1)
    const badges = g.fns.get('urgency')!.mock.calls[0][0] as { leagues: unknown; lineupLeagues: unknown }
    expect(badges.lineupLeagues, 'a scoped summary refreshed the whole-portfolio lineup cache').toBeNull()
    expect(ids(badges.leagues).sort(), 'the badges count every league, not the scope').toEqual(['L1', 'L2'])
  })

  it('reads nothing at all for a scope that matches no league', { timeout: 180_000 }, async () => {
    // LEAGUE is NFL; nothing is NBA.
    const bodyTree = await render(await screenBody([], { scope: 'sport:NBA' }, '|'))
    await tick()
    for (const name of ['dash34', 'tradeWeek', 'trades', 'week', 'schedule', 'career', 'exposure', 'rivals', 'following', 'receipts', 'routineFacts', 'strip', 'plays', 'regularSeason', 'drafts', 'brief', 'userOs', 'matchup']) {
      expect(called(name), `${name} ran for an empty scope`).toBe(0)
    }
    const home = findAll(bodyTree, (el) => typeof el.props?.loads === 'object' && el.props?.resetKey !== undefined)[0]
    expect((home.props.scope as { count: number; scoped: boolean }).count).toBe(0)
  })

  // The positive control for the case above: unscoped, the same reads see every league.
  it('reads every league, moves the visit and refreshes the lineup cache when the home is not scoped', { timeout: 180_000 }, async () => {
    g.account.leagues = [LEAGUE, { ...LEAGUE, id: 'L2', name: 'Hoops', platform: 'espn', sport: 'NBA', platformLeagueId: 'p2' }]
    const ids = (list: unknown) => (list as Array<{ id: string }>).map((l) => l.id).sort()

    await render(await homeBody())
    expect(ids(g.fns.get('dash34')!.mock.calls[0][1])).toEqual(['L1', 'L2'])
    g.gate('tradeWeek').open(3)
    await tick()
    g.gate('trades').open([])
    await tick()
    await tick()
    expect(g.fns.get('brief')!.mock.calls[0][0]).toMatchObject({ recordVisit: true })

    const allLeagues = [{ id: 'L2', emptyStarters: 1 }]
    g.gate('dash34').open({ ...SUMMARY, allLeagues })
    g.gate('offersWrite').open(undefined)
    for (let i = 0; i < 4; i += 1) await tick()
    expect((g.fns.get('urgency')!.mock.calls[0][0] as { lineupLeagues: unknown }).lineupLeagues).toEqual(allLeagues)
  })

  /*
   * The week card's summary is the user's WHOLE portfolio (lib/core-app/weekAllSummary.ts re-derives
   * the league list itself). On a home scoped to a sport or platform it would show every league's
   * scores under the scope note — so a scoped home reads its own leagues, live.
   */
  it('serves the week card from its summary on an unscoped home, for a user on summaries', { timeout: 180_000 }, async () => {
    summaries.on = true
    await render(await homeBody())
    await nothingSavedToShow()
    expect(called('weekSummary')).toBe(1)
    expect(called('week'), 'the live week read ran beside its summary').toBe(0)
  })

  it('reads the week live, for the scoped leagues only, on a scoped home — even on summaries', { timeout: 180_000 }, async () => {
    summaries.on = true
    g.account.leagues = [LEAGUE, { ...LEAGUE, id: 'L2', name: 'Hoops', platform: 'espn', sport: 'NBA', platformLeagueId: 'p2' }]
    await render(await screenBody([], { scope: 'platform:espn' }, '|'))
    expect(called('weekSummary'), 'a scoped home read the whole-portfolio week summary').toBe(0)
    expect(called('week')).toBe(1)
    expect((g.fns.get('week')!.mock.calls[0][1] as Array<{ id: string }>).map((l) => l.id)).toEqual(['L2'])
  })

  /* ── The portfolio summary (lib/core-app/homePortfolioSummary.ts) ─────────────────────────── */

  it('serves the whole-portfolio home from the portfolio summary, not a live join', { timeout: 180_000 }, async () => {
    summaries.on = true
    await render(await homeBody())
    expect(called('portfolio')).toBe(1)
    expect(called('dash34'), 'the live join ran beside the summary').toBe(0)
    const [userId, rows] = g.fns.get('portfolio')!.mock.calls[0] as [string, Array<{ id: string }>]
    expect(userId).toBe('u1')
    expect(rows.map((l) => l.id)).toEqual(['L1'])
  })

  /*
   * The saved lineups are the headline's Suspense FALLBACK, with their own Suspense inside it. So this runs
   * the real streaming renderer over the real page's headline, and reads what a browser would be sent.
   *
   * ⚠ THE <div> IS LOAD-BEARING. A Suspense at the very root may still turn out to hold the document's own
   * <html>, so React sends NOTHING until it settles. On the page the headline is inside <body>.
   */
  it('sends the saved lineups first, then the checked ones, on the same response', { timeout: 180_000 }, async () => {
    summaries.on = true
    const { renderToPipeableStream } = await import('react-dom/server')
    const { PassThrough } = await import('node:stream')
    const bodyTree = await render(await homeBody())
    const home = findAll(bodyTree, (el) => typeof el.props?.loads === 'object' && el.props?.resetKey !== undefined)[0]
    const tree = (home.type as (props: unknown) => AnyElement)(home.props)
    const headline = findAll(tree, (el) => el.props?.card === 'headline')[0]!.props.children as AnyElement
    const list = (hurtStarters: number) => [{ id: 'L1', name: 'Ice Kings', platform: 'sleeper', sport: 'NFL', href: '/core?league=L1', hurtStarters }]

    let html = ''
    let sentWhenReadsStarted: string | null = null
    g.fns.get('career')!.mockImplementationOnce(() => {
      g.calls.set('career', 1)
      sentWhenReadsStarted = html
      return g.gate('career').promise
    })
    const sink = new PassThrough()
    sink.on('data', (chunk) => { html += String(chunk) })
    const failures: unknown[] = []
    const stream = renderToPipeableStream(<div>{headline}</div>, { onError: (error) => { failures.push(error) } })
    stream.pipe(sink)

    await vi.waitFor(() => expect(html).toContain('Checking which teams need attention'), { timeout: 20_000 })
    expect(html, 'nothing is claimed before either answer').not.toContain('Ice Kings')

    g.gate('savedPortfolio').open({ data: { ...SUMMARY, allLeagues: list(1) }, savedAt: new Date(Date.now() - 20 * 60_000).toISOString() })
    await vi.waitFor(() => expect(html).toContain('Checking lineups…'), { timeout: 20_000 })
    expect(html).toContain('1 lineup to fix')
    expect(called('dash34')).toBe(0)
    // The other cards' reads start behind it: the browser already had the saved headline, and the check still runs.
    await vi.waitFor(() => expect(sentWhenReadsStarted).not.toBeNull(), { timeout: 20_000 })
    expect(sentWhenReadsStarted, 'the other reads started before the headline was sent').toContain('1 lineup to fix')
    const sentWhileChecking = html.length

    // The check comes back with that starter healthy again.
    g.gate('portfolio').open({ ...SUMMARY, allLeagues: list(0), summary: { builtAt: 'x', source: 'live' } })
    await vi.waitFor(() => expect(html.slice(sentWhileChecking)).toContain('All set'), { timeout: 20_000 })
    expect(html.slice(sentWhileChecking)).not.toContain('Checking lineups…')
    expect(failures).toEqual([])
    // Not `await` the end: later reads (the briefing's) start only once these settle, and stay held here.
    stream.abort()
  })

  /*
   * About 30 reads on one server thread, started together, kept a finished headline waiting in line (2026-12-30). Every
   * read the home makes is recorded here, so a new card that starts its read beside the headline fails this too.
   */
  it('starts no other read until a headline that has its answer is drawn', { timeout: 180_000 }, async () => {
    summaries.on = true
    g.account.leagues = [{ ...LEAGUE, isCommissioner: true }]
    const { cards } = await homeCards()
    g.gate('portfolio').open({ ...SUMMARY, summary: { builtAt: new Date().toISOString(), source: 'cache' } })
    g.gate('savedPortfolio').open(null)
    for (let i = 0; i < 10; i += 1) await tick()
    expect([...g.calls.keys()].sort()).toEqual(['portfolio', 'savedPortfolio'])

    await render(cards.get('headline')!)
    await vi.waitFor(() => expect(called('career')).toBe(1))
    await tick()
    for (const name of ['tradeWeek', 'weekSummary', 'schedule', 'exposureSummary', 'rivalsSummary', 'following', 'strip', 'plays', 'regularSeason', 'drafts', 'standings', 'commish', 'nativeActivity', 'userOs', 'urgency']) {
      expect(called(name), `${name} should start once the headline is drawn`).toBe(1)
    }
  })

  it('does not hold the other reads for lineups that are still being checked with nothing saved', { timeout: 180_000 }, async () => {
    summaries.on = true
    await render(await homeBody())
    await nothingSavedToShow()
    expect(called('tradeWeek')).toBe(1)
    expect(called('schedule')).toBe(1)
  })

  it('keeps the saved lineups, marked unchecked, when the check fails', { timeout: 180_000 }, async () => {
    summaries.on = true
    const { cards } = await homeCards()
    const headline = render(cards.get('headline')!)
    g.gate('savedPortfolio').open({ data: { ...SUMMARY, allLeagues: [{ id: 'L1', name: 'Ice Kings', platform: 'sleeper' }] }, savedAt: new Date().toISOString() })
    expect(await within(headline, 100), 'only the check decides').toBe('pending')
    g.gate('portfolio').fail(new Error('sleeper down'))
    const kept = (await within(headline)) as AnyElement
    expect(kept.type).not.toBe(HomeReadFailure)
    expect(kept.props.saved).toMatchObject({ checking: false })
    // And it is for the headline alone: a card that acts on lineups still says it could not read them.
    expect(((await within(render(cards.get('issues')!))) as AnyElement).type).toBe(HomeReadFailure)
  })

  it('has nothing saved to show on a filtered home', { timeout: 180_000 }, async () => {
    summaries.on = true
    g.account.leagues = [LEAGUE, { ...LEAGUE, id: 'L2', name: 'Hoops', platform: 'espn', sport: 'NBA', platformLeagueId: 'p2' }]
    const body = await render(await screenBody([], { scope: 'platform:espn' }, '|'))
    const home = findAll(body, (el) => typeof el.props.loads === 'object' && el.props.resetKey !== undefined)[0]!
    expect((home.props.loads as { saved?: unknown }).saved).toBeUndefined()
    expect(called('savedPortfolio')).toBe(0)
  })

  it('serves exposure and rivals from their own records — so each card still streams on its own', { timeout: 180_000 }, async () => {
    summaries.on = true
    const { cards } = await homeCards()
    await nothingSavedToShow()
    expect(called('exposureSummary')).toBe(1)
    expect(called('rivalsSummary')).toBe(1)
    expect(called('exposure'), 'the live exposure join ran beside its record').toBe(0)
    expect(called('rivals'), 'the live rivals join ran beside its record').toBe(0)
    // The exposure card waits for ITS record only — not the portfolio's.
    const exposure = render(cards.get('exposure')!)
    g.gate('exposureSummary').open({ available: false, reason: 'no rosters' })
    expect(await within(exposure, 1_000)).not.toBe('pending')
    expect(called('portfolio')).toBe(1)
  })

  it('joins live on a scoped home even for a user on summaries — a subset is not a filter of the whole', { timeout: 180_000 }, async () => {
    summaries.on = true
    g.account.leagues = [LEAGUE, { ...LEAGUE, id: 'L2', name: 'Hoops', platform: 'espn', sport: 'NBA', platformLeagueId: 'p2' }]
    await render(await screenBody([], { scope: 'platform:espn' }, '|'))
    expect(called('portfolio')).toBe(0)
    expect(called('dash34')).toBe(1)
    expect(called('exposureSummary') + called('rivalsSummary')).toBe(0)
    expect(called('exposure')).toBe(1)
    expect(called('rivals')).toBe(1)
  })

  it('reads the summary, not the live join, when another screen refreshes its tab badges', { timeout: 180_000 }, async () => {
    summaries.on = true
    await render(await screenBody(['trades'], { league: 'L1' }, 'trades|L1'))
    await tick()
    expect(called('urgency')).toBe(1)
    const { loadLineupLeagues } = g.fns.get('urgency')!.mock.calls[0][0] as { loadLineupLeagues: () => Promise<unknown> }
    const loaded = loadLineupLeagues()
    g.gate('portfolio').open({ ...SUMMARY, allLeagues: [{ id: 'L1', emptyStarters: 1 }], summary: { builtAt: 'x', source: 'cache' } })
    expect(await loaded).toEqual([{ id: 'L1', emptyStarters: 1 }])
    expect(called('dash34'), 'the badges re-ran the whole join').toBe(0)
  })

  it('does not stamp a summary past its TTL into the badge cache as fresh', { timeout: 180_000 }, async () => {
    summaries.on = true
    await render(await homeBody())
    await nothingSavedToShow()
    g.gate('portfolio').open({ ...SUMMARY, allLeagues: [{ id: 'L1', emptyStarters: 1 }], summary: { builtAt: 'x', source: 'last-known' } })
    g.gate('tradeWeek').open(3)
    await tick()
    g.gate('trades').open([])
    g.gate('offersWrite').open(undefined)
    for (let i = 0; i < 5; i += 1) await tick()
    expect(called('urgency')).toBe(1)
    expect((g.fns.get('urgency')!.mock.calls[0][0] as { lineupLeagues: unknown }).lineupLeagues).toBeNull()
  })

  it('never makes a screen wait for its tab badges', { timeout: 180_000 }, async () => {
    const body = await screenBody(['trades'], { league: 'L1' }, 'trades|L1')
    const outcome = await within(render(body).then(() => 'resolved'), 20_000)
    expect(outcome, 'the trades screen waited for its badges').toBe('resolved')
    // Positive control: the badges read did start — it just did not hold the screen.
    await tick()
    expect(called('urgency')).toBe(1)
  })

  it('shows the failure panel, not a blank screen, when a league home cannot be read', { timeout: 180_000 }, async () => {
    const body = await screenBody([], { league: 'L1' }, '|L1')
    const tree = await render(body)
    const panels = propsText(findAll(tree, (el) => el.type === 'div' && el.props?.className === 'af-frame'))
    expect(panels).toContain('We could not read this league just now')
    // It names the league it failed to read, and says the OTHERS are fine — the rail beside this
    // panel is showing them, so the account-wide copy this branch first reused contradicted the page.
    expect(panels).toContain('Ice Kings')
    expect(panels).toContain('your other leagues are unaffected')
    expect(panels).not.toContain('We could not read your leagues just now')
    // …and the account-wide panel is its own component now, so look for IT as well: the string check
    // above can no longer see it, and would pass with the league branch rendering it.
    expect(findAll(tree, (el) => el.type === HomeReadFailure)).toHaveLength(0)
    expect(findAll(tree, (el) => typeof el.props?.loads === 'object')).toHaveLength(0)
  })

  /*
   * The positive control for the case above. `getLeagueHomeData` is mocked null for every other
   * test in this file, so without this the panel assertion would pass with the league branch
   * deleted entirely — it would be asserting about the only outcome the mock can produce.
   */
  it('renders the league screen, not the failure panel, when that league home did load', { timeout: 180_000 }, async () => {
    g.leagueHome.data = { league: { id: 'L1', name: 'Ice Kings' } }
    const body = await screenBody([], { league: 'L1' }, '|L1')
    const tree = await render(body)
    const league = findAll(tree, (el) => (el.props?.data as { league?: { id?: string } } | undefined)?.league?.id === 'L1')
    expect(league, 'the league home rendered').toHaveLength(1)
    expect(propsText(findAll(tree, (el) => el.type === 'div' && el.props?.className === 'af-frame'))).not.toContain(
      'We could not read this league just now',
    )
  })
})

describe('/core home — "More" and pinned cards', () => {
  async function homeTree() {
    const bodyTree = await render(await homeBody())
    const home = findAll(bodyTree, (el) => typeof el.props?.loads === 'object' && el.props?.resetKey !== undefined)[0]
    const tree = (home.type as (props: unknown) => AnyElement)(home.props)
    const names = (node: unknown) =>
      findAll(node, (el) => typeof el.props?.card === 'string' && typeof el.props?.resetKey === 'string').map((b) => String(b.props.card))
    const foot = findAll(tree, (el) => el.type === HomeFoot)
    return {
      all: names(tree), foot: foot.length,
      folded: names(foot[0]?.props.children), pinned: names(foot[0]?.props.pinned),
    }
  }

  it('does not gate the league summary on a pending streak and drops failed streaks', async () => {
    const { cards } = await homeCards()
    const card = cards.get('tools')!
    let fail!: () => void
    const streak = new Promise<never>((_, reject) => { fail = () => reject(new Error('offline')) })
    const loads = { ...(card.props.loads as object), dash34: Promise.resolve(SUMMARY), streak }
    const tools = await render({ ...card, props: { ...card.props, loads, showStreak: true } })
    expect(tools!.props.streakDays).toBeInstanceOf(Promise)
    fail()
    await expect(tools!.props.streakDays).resolves.toBeNull()
    // The headline never even asks for it.
    expect((await render(cards.get('headline')!.props.loads ? { ...cards.get('headline')!, props: { ...cards.get('headline')!.props, loads } } : null))!.props).not.toHaveProperty('streakDays')
  })

  it('leads with the headline and folds every other card', { timeout: 180_000 }, async () => {
    const { all, folded, pinned, foot } = await homeTree()
    expect(foot).toBe(1)
    expect(pinned).toEqual([])
    expect(all.filter((n) => !folded.includes(n))).toEqual(['connect', 'headline'])
    expect(folded[0]).toBe('tools')
    expect(folded).toContain('issues')
    expect(folded).toContain('commish')
    expect(folded).toContain('matchups')
  })

  it('keeps a pinned section on top, outside the fold', { timeout: 180_000 }, async () => {
    g.account.preferences = { homeLayoutHiddenSections: [], pinnedHomeSections: ['commish', 'matchups', 'not-a-section'] }
    const { folded, pinned } = await homeTree()
    expect(pinned).toEqual(['commish', 'matchups'])
    expect(folded).toContain('issues')
    expect(folded).not.toContain('commish')
    expect(folded).not.toContain('matchups')
  })

  it('a hidden section stays hidden even when pinned', { timeout: 180_000 }, async () => {
    g.account.preferences = { homeLayoutHiddenSections: ['commish'], pinnedHomeSections: ['commish'] }
    const { all } = await homeTree()
    expect(all).not.toContain('commish')
  })

  it('someone with no league gets the one question, and none of the cards', { timeout: 180_000 }, async () => {
    g.account.leagues = []
    const { HomeStartCard } = await import('@/components/core-app/home/HomeStartCard')
    const bodyTree = await render(await homeBody())
    const home = findAll(bodyTree, (el) => typeof el.props?.loads === 'object' && el.props?.resetKey !== undefined)[0]
    const tree = (home.type as (props: unknown) => AnyElement)(home.props)
    expect(findAll(tree, (el) => el.type === HomeStartCard)).toHaveLength(1)
    expect(findAll(tree, (el) => el.type === HomeFoot || el.props?.card === 'headline')).toHaveLength(0)
  })

  it('reads the chance to win only for the lineups to fix, at most five, without waiting for the league list', { timeout: 180_000 }, async () => {
    const { getRailMatchups } = await import('@/lib/core-app/railMatchups')
    const rail = vi.mocked(getRailMatchups).mockClear()
    const ids = Array.from({ length: 9 }, (_, i) => `L${i + 1}`)
    g.account.leagues = ids.map((id) => ({ ...LEAGUE, id, platformLeagueId: `p-${id}` }))
    await render(await homeBody())
    await tick()
    expect(rail).not.toHaveBeenCalled()
    const start = { name: 'Bench', position: 'TE', team: 'PIT', imageUrl: null, points: 9 }
    g.gate('dash34').open({ ...SUMMARY, allLeagues: ids.map((id, i) => ({
      id, name: id, platform: 'sleeper', sport: 'NFL', href: '/', stage: 'season', hurtStarters: i < 7 ? 1 : 0,
      ...(i < 7 ? { fixes: [{ kind: 'out', slot: 'TE', sit: null, start, slide: null, benchEmpty: false, lockAt: null }] } : {}),
    })) })
    await vi.waitFor(() => expect(rail).toHaveBeenCalledTimes(1))
    expect(rail.mock.calls[0]![1].map((l) => l.id)).toEqual(['L1', 'L2', 'L3', 'L4', 'L5'])
    expect(rail.mock.calls[0]![2]).toEqual({ chances: true })
  })
})


// Each role represents a different account. Closing a DOM is not a fresh JS
// module: the league-view store intentionally retains offline changes by viewer.
describe('Core route with a saved filter and the commissioner section disabled', () => {
  it.each(['manager', 'commissioner', 'mixed'])('isolated role %s', async role => {
    const offline = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 503 }))
    onTestFinished(() => { offline.mockRestore() })
    const viewerId = 'home-route-' + role
    g.account.viewerId = viewerId
    const run = role !== 'manager'
    const leagues = [
      { ...LEAGUE, isCommissioner: run, draftDate: new Date(Date.now() + 7_200_000), lastSyncedAt: new Date() },
      { ...LEAGUE, id: 'L2', name: 'Second', platformLeagueId: 'p2', isCommissioner: role === 'commissioner', lastSyncedAt: new Date(), sport: 'NBA' },
    ]
    g.account.leagues = leagues
    g.account.preferences = { homeLayoutHiddenSections: ['commish', 'streak'], pinnedHomeSections: ['commish'] }

    const { cards } = await homeCards()
    expect(cards.has('commish')).toBe(false)
    expect(called('commish')).toBe(0)
    const list = leagues.map((l, i) => ({
      ...l, href: '/core?league=' + l.id, hurtStarters: i, score: null,
      lineupVerification: i ? null : { checkedAt: new Date().toISOString(), source: 'Sleeper', week: 15, slots: [] },
    }))
    g.gate('dash34').open({ ...SUMMARY, leagues: list, allLeagues: list, totalLeagues: 2 })
    const headline = await render(cards.get('headline')!)
    expect(headline!.props.leagueCount).toBe(2)
    const tools = await render(cards.get('tools')!)
    expect(tools!.props.viewerId).toBe(viewerId)
    expect(tools!.props.streakDays).toBeNull()
    const brief = await render(tools!.props.briefing as AnyElement)
    const { HomeRunSignals } = await import('@/components/core-app/home/ChimmyBriefing')
    const fallback = findAll(brief, el => el.type === HomeRunSignals)
    expect(fallback).toHaveLength(1)
    const signal = await render(fallback[0])
    expect(Boolean(signal)).toBe(run)
    if (run) expect(signal!.props.signals).toContainEqual(expect.objectContaining({ kind: 'draft', id: 'L1' }))

    const { prisma } = await import('@/lib/prisma')
    for (const model of [prisma.userSubscription, prisma.adminSubscriptionGrant]) {
      expect(model.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ userId: viewerId }) }))
    }

    // Keep the route in the node environment, then mount the resolved client
    // boundary with only its real fallback publisher in the briefing slot.
    const { JSDOM } = require('jsdom') as { JSDOM: new (html: string, options: { url: string }) => { window: Window & typeof globalThis } }
    const { createRoot } = await import('react-dom/client')
    const { act } = await import('react')
    const { LeagueTaskContext } = await import('@/components/core-app/RoleOverview')
    const { HomeToday } = await import('@/components/core-app/home/HomeToday')
    const { HomeTools } = await import('@/components/core-app/home/HomeMore')
    expect(headline!.type).toBe(HomeToday)
    expect(tools!.type).toBe(HomeTools)
    const win = new JSDOM('<main></main>', { url: 'https://example.test/core' }).window
    const target = win.document.querySelector('main')!
    const key = 'af-league-view:' + viewerId
    const saved = run ? { rail: 'commissioner' } : { sport: 'NFL' }
    win.localStorage.setItem(key, JSON.stringify({ current: saved }))
    const publish = vi.fn()
    const globals = { window: win, document: win.document, localStorage: win.localStorage, sessionStorage: win.sessionStorage,
      HTMLElement: win.HTMLElement, HTMLAnchorElement: win.HTMLAnchorElement, Node: win.Node,
      MutationObserver: win.MutationObserver, IS_REACT_ACT_ENVIRONMENT: true }
    const originals = new Map(Object.keys(globals).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
    try {
      for (const [k, value] of Object.entries(globals)) Object.defineProperty(globalThis, k, { configurable: true, writable: true, value })
      const root = createRoot(target)
      try {
        const today = headline!.props as unknown as React.ComponentProps<typeof HomeToday>
        const props = tools!.props as unknown as React.ComponentProps<typeof HomeTools>
        await act(async () => root.render(<LeagueTaskContext.Provider value={publish}>
          <HomeToday {...today} /><HomeTools {...props} briefing={signal} />
        </LeagueTaskContext.Provider>))
        // A filter saved for another list never hides a league here: the home shows every one it covers.
        const text = target.querySelector('[data-testid=home-today]')!.textContent!
        for (const l of leagues) expect(text).toContain(l.name)
        expect(target.querySelector('h1')!.textContent).toBe('1 lineup to fix')
        expect(target.querySelector('.af-week-checks')!.textContent).toContain('1 read in 24h')
        expect(target.querySelector('.af-week-checks')!.textContent).toContain('1 unknown')
        if (run) expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ leagueId: 'L1', fallback: true }))
        else expect(publish).not.toHaveBeenCalled()
      } finally {
        await act(async () => root.unmount())
      }
    } finally {
      win.close()
      for (const [k, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, k, descriptor)
        else Reflect.deleteProperty(globalThis, k)
      }
    }
  }, 30_000)
})

vi.mock('@/lib/core-app/attachLeagueHubs', () => ({ attachLeagueHubs: vi.fn(async () => {}) }))
vi.mock('@/lib/core-app/attachSurvivorExileLinks', () => ({ attachSurvivorExileLinks: vi.fn(async () => {}) }))
