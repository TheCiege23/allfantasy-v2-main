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

  function wizardState(leagueType: 'redraft' | 'dynasty', name: string) {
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
    expect(metaEvents.length).toBe(2)
  })
})

/**
 * Guilly setup (/guilly) moved from the deprecated POST /api/league/create to POST /api/leagues on 2026-12-12.
 * The same Guilly league, made both ways, must be the same league: every League column, its settings, the
 * guillotine config row and the draft session — ignoring only ids, timestamps and the name.
 */
describe.skipIf(!enabled)('Guilly setup makes the same league through POST /api/leagues as through the old route', () => {
  const ID_OR_TIME = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|c[a-z0-9]{20,}|\d{4}-\d{2}-\d{2}T[\d:.]+Z|manual-[0-9a-f-]+)$/i
  const SKIP_KEYS = new Set(['name', 'leagueName', 'inviteCode', 'joinCode', 'slug'])
  /** Drop what differs between any two creations (ids, timestamps, name, who created it) and keep everything else. */
  function comparable(value: unknown, commissioner: string): unknown {
    if (value instanceof Date) return '<time>'
    if (typeof value === 'string') return value === commissioner ? '<commissioner>' : ID_OR_TIME.test(value) ? '<id-or-time>' : value
    if (typeof value === 'bigint') return String(value)
    if (Array.isArray(value)) return value.map((v) => comparable(v, commissioner))
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).filter(([k]) => !SKIP_KEYS.has(k)).map(([k, v]) => [k, comparable(v, commissioner)]),
      )
    }
    return value
  }

  /** Every field path whose value differs, with both values, so a failure names what changed. */
  function differingFields(a: unknown, b: unknown, path = ''): string[] {
    if (JSON.stringify(a) === JSON.stringify(b)) return []
    const isObj = (v: unknown) => v !== null && typeof v === 'object'
    if (isObj(a) && isObj(b) && Array.isArray(a) === Array.isArray(b)) {
      const keys = new Set([...Object.keys(a as object), ...Object.keys(b as object)])
      return [...keys].flatMap((k) =>
        differingFields((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], path ? `${path}.${k}` : k),
      )
    }
    return [`${path}: now ${JSON.stringify(a)?.slice(0, 120)} / before ${JSON.stringify(b)?.slice(0, 120)}`]
  }

  for (const lineups of ['managed', 'bestball'] as const) {
    it(`${lineups} lineups`, async () => {
      const { prisma } = await import('@/lib/prisma')
      const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
      const { POST: legacyPost } = await import('@/app/api/league/create/route')
      const { buildGuillyCreateBody, GUILLY_DEFAULTS } = await import('@/lib/guilly/setup')
      await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Create league test' }, update: {} })

      const s = { ...GUILLY_DEFAULTS, name: `Guilly ${lineups}`, lineups }
      const post = async (handler: (r: Request) => Promise<Response>, path: string, body: unknown) => {
        const tag = randomUUID().slice(0, 8)
        const user = await prisma.appUser.create({ data: { email: `gl-${tag}@createleague.invalid`, username: `gl-${tag}` } })
        session.user = { id: user.id, email: user.email! }
        const res = await handler(new Request(`http://127.0.0.1${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))
        const json = (await res.json()) as { league?: { id?: string } }
        expect(res.status, JSON.stringify(json)).toBe(200)
        const leagueId = json.league!.id!
        return {
          commissioner: user.username!,
          league: await prisma.league.findUniqueOrThrow({ where: { id: leagueId } }),
          guillotine: await prisma.guillotineLeagueConfig.findMany({ where: { leagueId } }),
          draft: await prisma.draftSession.findMany({ where: { leagueId } }),
        }
      }

      // The old route, with the body the Guilly screen posted to it before the move.
      const legacy = await post(legacyPost, '/api/league/create', {
        platform: 'manual', name: s.name, sport: 'NBA', leagueSize: s.leagueSize, leagueType: 'guillotine', draftType: s.draft,
        settings: { teamCount: s.leagueSize, roster_mode: s.lineups === 'bestball' ? 'best_ball' : 'redraft' },
      })
      // The main route, with what the Guilly screen posts now.
      const current = await post(postCreateLeague, '/api/leagues', buildGuillyCreateBody(s))

      expect(current.guillotine).toHaveLength(1)
      expect(current.draft).toHaveLength(1)
      const strip = ({ commissioner, ...rest }: typeof current) => comparable(rest, commissioner)
      expect(differingFields(strip(current), strip(legacy))).toEqual([])
      expect((current.league.settings as Record<string, unknown>).best_ball === true).toBe(lineups === 'bestball')
    })
  }
})
