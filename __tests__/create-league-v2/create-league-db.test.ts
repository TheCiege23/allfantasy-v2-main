// @vitest-environment node
/**
 * Create-a-league, end to end, against a real PostgreSQL: the wizard's own submit (`submitCreateLeagueV2`)
 * builds the request exactly as the browser does, the request goes to the real `POST /api/leagues` handler,
 * the league is written by the real transaction, and the test reads the rows back.
 *
 * ⚠ WHY THIS EXISTS. Until now no test ran a league creation for real: the g30 e2e mocks `POST /api/leagues`,
 * and every unit test stubs either the request builder or the transaction. So a mismatch between what the
 * wizard sends and what the server reads (a field under the wrong key, a rule only one side enforces) passed
 * every test. docs/STATUS.md §3 bug 8. NFL redraft and NFL dynasty are the build plan's first launch formats.
 *
 * Only two things are stubbed: who is signed in (next-auth) and the Meta conversion event, which must never
 * fire from a test — it trains the ad optimiser and cannot be taken back (CLAUDE.md).
 *
 * Runs only when RUN_CREATE_LEAGUE_DB=1 and DATABASE_URL names the disposable local `createleague` database
 * (.github/workflows/create-league-db.yml); skipped everywhere else.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
// The roster registry loads each sport with a CommonJS require vitest cannot resolve; the same registry over ESM imports.
vi.mock('@/lib/roster-engine/RosterEngineRegistry', async () => (await import('../dynasty-sim/rosterRegistryEsm')).buildEsmRosterRegistryModule())
import { randomUUID } from 'node:crypto'

const enabled = process.env.RUN_CREATE_LEAGUE_DB === '1'
if (enabled) {
  const target = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/createleague') {
    throw new Error('The create-league database test needs the disposable local createleague database')
  }
}

const session = vi.hoisted(() => ({ user: null as null | { id: string; email: string } }))
vi.mock('next-auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getServerSession: async () => (session.user ? { user: session.user } : null),
}))
const metaEvents = vi.hoisted(() => [] as unknown[])
vi.mock('@/lib/meta-capi', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  trackMetaServerEvent: async (event: unknown) => {
    metaEvents.push(event)
    return { ok: true, skipped: true }
  },
}))

describe.skipIf(!enabled)('create a league against a real database', () => {
  let prisma: typeof import('@/lib/prisma').prisma
  let postCreateLeague: typeof import('@/lib/league-creation/canonical/createLeagueHandler').postCreateLeague
  let submitCreateLeagueV2: typeof import('@/lib/create-league-v2/submit').submitCreateLeagueV2
  let DEFAULT_V2_STATE: typeof import('@/lib/create-league-v2/state').DEFAULT_V2_STATE
  let getDefaultDynastySetup: typeof import('@/lib/create-league-v2/state').getDefaultDynastySetup
  let getDefaultScoringPresetId: typeof import('@/lib/league-creation-preset/scoring-presets').getDefaultScoringPresetId
  const userIds: string[] = []

  beforeAll(async () => {
    ;({ prisma } = await import('@/lib/prisma'))
    ;({ postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler'))
    ;({ submitCreateLeagueV2 } = await import('@/lib/create-league-v2/submit'))
    ;({ DEFAULT_V2_STATE, getDefaultDynastySetup } = await import('@/lib/create-league-v2/state'))
    ;({ getDefaultScoringPresetId } = await import('@/lib/league-creation-preset/scoring-presets'))
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Create league test' }, update: {} })

    // The wizard posts to the relative `/api/leagues`; send that straight into the real handler.
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const path = typeof input === 'string' ? input : input instanceof URL ? input.pathname : new URL(input.url).pathname
      if (path !== '/api/leagues') throw new Error(`unexpected request in test: ${path}`)
      return postCreateLeague(new Request('http://127.0.0.1/api/leagues', init))
    })
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
  })

  async function signIn() {
    const tag = randomUUID().slice(0, 8)
    const user = await prisma.appUser.create({ data: { email: `cl-${tag}@createleague.invalid`, username: `cl-${tag}` } })
    userIds.push(user.id)
    session.user = { id: user.id, email: user.email! }
    return user
  }

  function wizardState(leagueType: 'redraft' | 'dynasty' | 'pirate', name: string) {
    return {
      ...DEFAULT_V2_STATE,
      leagueType,
      leagueTypeTouched: true,
      sport: 'NFL' as const,
      teamCount: 12,
      name,
      nameTouched: true,
      scoringPresetId: getDefaultScoringPresetId({ leagueType, sport: 'NFL', idpSelected: false }),
      dynasty: getDefaultDynastySetup('NFL', 'snake'),
    }
  }

  for (const draftType of ['snake', 'auction', 'offline', 'auto'] as const) {
    it('persists the Pirate draft mode from the wizard: ' + draftType, async () => {
      await signIn()
      const result = await submitCreateLeagueV2({
        ...wizardState('pirate', 'Pirate draft ' + draftType), teamCount: 14, draftType,
      })
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
      const leagueId = (result as { leagueId?: string }).leagueId!
      const draft = await prisma.redraftLeagueDraftProfile.findFirstOrThrow({ where: { leagueId } })
      expect(draft).toMatchObject({
        draftType, isAuto: draftType === 'auto', isOffline: draftType === 'offline',
        draftStatus: draftType === 'offline' ? 'offline' : 'pre_draft',
        orderMode: draftType === 'auction' ? 'auction' : 'snake',
        auctionBudget: draftType === 'auction' ? 200 : null,
      })
    })
  }

  it('NFL redraft: the wizard creates a 12-team league owned by the signed-in user', async () => {
    const user = await signIn()
    const result = await submitCreateLeagueV2(wizardState('redraft', 'DB Redraft League'))
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
    const leagueId = (result as { leagueId?: string }).leagueId
    expect(leagueId).toBeTruthy()

    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId! } })
    expect(league.name).toBe('DB Redraft League')
    expect(league.userId).toBe(user.id)
    expect(league.sport).toBe('NFL')
    expect(league.leagueSize).toBe(12)
    expect(league.isDynasty).toBe(false)
  })

  it('NFL dynasty: the wizard creates a dynasty league with its taxi squad and playoff size', async () => {
    const user = await signIn()
    const state = wizardState('dynasty', 'DB Dynasty League')
    const result = await submitCreateLeagueV2(state)
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
    const leagueId = (result as { leagueId?: string }).leagueId!

    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
    expect(league.name).toBe('DB Dynasty League')
    expect(league.userId).toBe(user.id)
    expect(league.leagueSize).toBe(12)
    expect(league.isDynasty).toBe(true)
    const settings = (league.settings ?? {}) as Record<string, unknown>
    expect(settings.playoff_team_count).toBe(state.dynasty.playoffTeamCount)
  })

  it('a name of only spaces is refused, and nothing is written', async () => {
    const user = await signIn()
    const before = await prisma.league.count({ where: { userId: user.id } })
    const result = await submitCreateLeagueV2(wizardState('redraft', '    '))
    expect(result.ok).toBe(false)
    expect((result as { fieldErrors?: Record<string, string> }).fieldErrors?.leagueName).toBeTruthy()
    expect(await prisma.league.count({ where: { userId: user.id } })).toBe(before)
  })

  it('the server itself refuses a spaces-only name sent without the wizard, and writes nothing', async () => {
    const user = await signIn()
    const before = await prisma.league.count({ where: { userId: user.id } })
    const res = await postCreateLeague(new Request('http://127.0.0.1/api/leagues', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        concept: 'redraft', sport: 'NFL', scoringPreset: 'fb_half_ppr', teamCount: 12, draftType: 'snake', leagueName: '   ',
      }),
    }))
    expect(res.status).toBe(400)
    expect(JSON.stringify(await res.json())).toContain('leagueName')
    expect(await prisma.league.count({ where: { userId: user.id } })).toBe(before)
  })

  it('never sends a real Meta conversion event (stubbed), one per league created', () => {
    expect(metaEvents.length).toBe(6) // Four Pirate draft modes, redraft and dynasty.
  })
})

/**
 * Guilly setup (/guilly) creates its league through POST /api/leagues (since 2026-12-12).
 *
 * Until POST /api/league/create was deleted the same day, this block created the same Guilly league through
 * both routes and found no differing field except ids, timestamps and the creator's name. That route and its
 * extra steps no longer exist, and __tests__/guilly/guilly-best-ball-both-paths.test.ts pins the screen's
 * request to the old route's exact translation for every option. What stays here is the real-database half:
 * the league the screen asks for is the league that gets saved.
 */
describe.skipIf(!enabled)('Guilly setup creates its league through POST /api/leagues', () => {
  for (const lineups of ['managed', 'bestball'] as const) {
    it(`${lineups} lineups`, async () => {
      const { prisma } = await import('@/lib/prisma')
      const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
      const { buildGuillyCreateBody, GUILLY_DEFAULTS } = await import('@/lib/guilly/setup')
      await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Create league test' }, update: {} })

      const tag = randomUUID().slice(0, 8)
      const user = await prisma.appUser.create({ data: { email: `gl-${tag}@createleague.invalid`, username: `gl-${tag}` } })
      session.user = { id: user.id, email: user.email! }

      const s = { ...GUILLY_DEFAULTS, name: `Guilly ${lineups}`, lineups }
      const res = await postCreateLeague(
        new Request('http://127.0.0.1/api/leagues', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(buildGuillyCreateBody(s)) }),
      )
      const json = (await res.json()) as { league?: { id?: string } }
      expect(res.status, JSON.stringify(json)).toBe(200)
      const leagueId = json.league!.id!

      const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
      expect(league.name).toBe(`Guilly ${lineups}`)
      expect(String(league.sport)).toBe('NBA')
      expect(league.leagueType).toBe('guillotine')
      expect(league.leagueSize).toBe(s.leagueSize)
      expect(league.timezone).toBe('America/New_York')
      expect((league.settings as Record<string, unknown>).best_ball === true).toBe(lineups === 'bestball')
      expect(league.bestBallMode).not.toBe(true)
      expect(await prisma.guillotineLeagueConfig.count({ where: { leagueId } })).toBe(1)
      const drafts = await prisma.draftSession.findMany({ where: { leagueId } })
      expect(drafts).toHaveLength(1)
      expect(Array.isArray(drafts[0].slotOrder) ? drafts[0].slotOrder.length : 0).toBe(s.leagueSize)
    })
  }
})
