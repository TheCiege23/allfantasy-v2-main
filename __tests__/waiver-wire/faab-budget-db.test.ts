// @vitest-environment node
/**
 * A typed FAAB budget, for real, in every league on the create menu (owner, 2026-12-24: "input any number up to 1
 * million as FAAB ... and the system saves their choice ... for any league that allows FAAB").
 *
 * For each format and sport: the wizard's own state and submit create the league with $1,000,000 typed in the box, and
 * the League Settings save changes it. Read back from PostgreSQL: the league shows it, the waiver engine bids with it,
 * and every team's balance moved with it, keeping what it had spent.
 *
 * It also holds the box to the league it creates: `createLeagueStartsOnFaab` says whether the form shows the box, so it
 * has to give the answer the server gives, in every pair. A wrong yes is a budget nobody can spend; a wrong no is the
 * complaint this was built for.
 *
 * Runs only against the disposable local `createleague` database (.github/workflows/create-league-db.yml).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
// The roster registry loads each sport with a CommonJS require vitest cannot resolve; the same registry over ESM imports.
vi.mock('@/lib/roster-engine/RosterEngineRegistry', async () => (await import('../dynasty-sim/rosterRegistryEsm')).buildEsmRosterRegistryModule())
import { randomUUID } from 'node:crypto'
import { LEAGUE_CREATE_OPTIONS_CATALOG_V1 as CATALOG } from '@/lib/league-creation/options-catalog-seed-data'

const enabled = process.env.RUN_CREATE_LEAGUE_DB === '1'
if (enabled) {
  const target = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/createleague') {
    throw new Error('The FAAB budget database test needs the disposable local createleague database')
  }
}

const session = vi.hoisted(() => ({ user: null as null | { id: string; email: string } }))
vi.mock('next-auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getServerSession: async () => (session.user ? { user: session.user } : null),
}))
vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  revalidatePath: () => undefined,
  revalidateTag: () => undefined,
}))
vi.mock('@/lib/meta-capi', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  trackMetaServerEvent: async () => ({ ok: true, skipped: true }),
}))

// Tournament is made on its own screen, with its own budget per round.
const PAIRS = Object.entries(CATALOG.allowedSportsByConcept)
  .filter(([concept]) => concept !== 'tournament')
  .flatMap(([concept, sports]) => sports.map((sport) => [concept, sport] as const))

describe.skipIf(!enabled)('a typed FAAB budget is the league\'s budget', () => {
  let prisma: typeof import('@/lib/prisma').prisma
  let submit: typeof import('@/lib/create-league-v2/submit').submitCreateLeagueV2
  let analyze: typeof import('@/lib/create-league-v2/form-completion').analyzeCreateLeagueCompletion
  let defaults: typeof import('@/lib/create-league-v2/state').DEFAULT_V2_STATE
  let wizard: typeof import('@/components/create-league-v2/CreateLeagueWizard')
  let faab: typeof import('@/lib/create-league-v2/faabBudget')
  let patchSettings: typeof import('@/lib/league/execute-league-settings-patch').executeLeagueSettingsPatch
  type State = typeof defaults
  const onFaab: string[] = []
  const notOnFaab: string[] = []

  beforeAll(async () => {
    ;({ prisma } = await import('@/lib/prisma'))
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    ;({ submitCreateLeagueV2: submit } = await import('@/lib/create-league-v2/submit'))
    ;({ analyzeCreateLeagueCompletion: analyze } = await import('@/lib/create-league-v2/form-completion'))
    ;({ DEFAULT_V2_STATE: defaults } = await import('@/lib/create-league-v2/state'))
    ;({ executeLeagueSettingsPatch: patchSettings } = await import('@/lib/league/execute-league-settings-patch'))
    faab = await import('@/lib/create-league-v2/faabBudget')
    wizard = await import('@/components/create-league-v2/CreateLeagueWizard')
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Create league test' }, update: {} })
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
    const user = await prisma.appUser.create({ data: { email: `faab-${tag}@createleague.invalid`, username: `faab-${tag}` } })
    session.user = { id: user.id, email: user.email! }
    return user
  }

  function wizardState(concept: string, sport: string, patch: Partial<State> = {}): State {
    const state: State = { ...defaults, ...wizard.nextStateForSport(defaults, sport as never) }
    return {
      ...state,
      ...(concept === 'idp' ? wizard.nextStateForIdp(state)
        : concept === 'king_of_the_hill' ? wizard.nextStateForKingOfTheHill(state)
          : wizard.nextStateForLeagueType(state, concept as never)),
      leagueTypeTouched: true, name: `${concept} ${sport}`, nameTouched: true, draftScheduleLater: true, ...patch,
    }
  }

  async function budgets(leagueId: string) {
    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId }, select: { waiverType: true, waiverBudget: true, bbWaiversEnabled: true } })
    const engine = await prisma.leagueWaiverSettings.findUniqueOrThrow({ where: { leagueId }, select: { waiverType: true, faabBudget: true } })
    const rosters = await prisma.roster.findMany({ where: { leagueId }, select: { faabRemaining: true } })
    return { league, engine, balances: rosters.map((r) => r.faabRemaining) }
  }

  it.each(PAIRS)('%s in %s', async (concept, sport) => {
    const user = await signIn()
    const state = wizardState(concept, sport, { faabBudgetText: '1,000,000' })
    const problems = analyze(state).map((issue) => issue.code)
    // The only reason a pair on the menu may be shut is that its season cannot be planned yet.
    if (problems.length > 0) {
      expect(problems).toEqual(['survivor_unavailable'])
      return
    }
    const result = await submit(state)
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
    const leagueId = (result as { leagueId?: string }).leagueId!

    const made = await budgets(leagueId)
    // The box is shown exactly when teams in the league it creates bid with FAAB: on FAAB, and not a Best Ball league
    // with waivers off, where nobody claims anyone.
    const bids = made.league.waiverType === 'faab' && !(concept === 'best_ball' && made.league.bbWaiversEnabled !== true)
    expect(faab.createLeagueStartsOnFaab(state)).toBe(bids)
    expect(made.engine.waiverType).toBe(made.league.waiverType)
    if (!bids) {
      notOnFaab.push(`${concept} ${sport}`)
      return
    }
    onFaab.push(`${concept} ${sport}`)
    expect(made.league.waiverBudget).toBe(1_000_000)
    expect(made.engine.faabBudget).toBe(1_000_000)
    for (const balance of made.balances) expect([null, 1_000_000]).toContain(balance)

    // A season under way: every team has spent $40. The commissioner types a new budget in League Settings.
    await prisma.roster.updateMany({ where: { leagueId }, data: { faabRemaining: 999_960 } })
    const save = async (waiverBudget: unknown) => {
      const res = await patchSettings(user.id, { leagueId, waiverBudget } as never)
      return { status: res.status, body: await res.json() }
    }
    const saved = await save(250_000)
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    const changed = await budgets(leagueId)
    expect(changed.league.waiverBudget).toBe(250_000)
    expect(changed.engine.faabBudget).toBe(250_000)
    expect(new Set(changed.balances)).toEqual(new Set([249_960]))

    // One dollar over the limit is refused, in words, and nothing moves.
    const refused = await save(1_000_001)
    expect(refused.status).toBe(400)
    expect(refused.body.error).toBe('The FAAB budget must be a whole number from $0 to $1,000,000.')
    expect(await budgets(leagueId)).toEqual(changed)

    if (concept === 'survivor_guillotine') {
      // Its rules keep their own copy, which sets every balance again when they are saved.
      const rules = await prisma.survivorGuillotineLeague.findUniqueOrThrow({ where: { leagueId } })
      expect((rules.config as { faabBudget: number }).faabBudget).toBe(250_000)
    }
  })

  it('asked every pair on the menu', () => {
    console.info('FAAB budget coverage', { onFaab: onFaab.length, notOnFaab })
    // The formats that always bid, in every sport they are offered in.
    for (const concept of ['redraft', 'keeper', 'dynasty', 'guillotine', 'survivor_guillotine', 'king_of_the_hill']) {
      const sports = PAIRS.filter(([c]) => c === concept).map(([, sport]) => `${concept} ${sport}`)
      expect(sports.length, concept).toBeGreaterThan(0)
      expect(onFaab, concept).toEqual(expect.arrayContaining(sports))
    }
  })

  it('a Best Ball league takes a budget once its waivers are on', async () => {
    await signIn()
    const off = wizardState('best_ball', 'NFL', { faabBudgetText: '1,000,000' })
    expect(faab.createFaabBudget(off)).toBeNull()
    const { withBestBallWaivers } = await import('@/lib/create-league-v2/bestBallWizard')
    const on = { ...off, bestBall: withBestBallWaivers(off.bestBall!, true) }
    expect(faab.createFaabBudget(on)).toEqual({ ok: true, value: 1_000_000 })
    const result = await submit(on)
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
    const made = await budgets((result as { leagueId?: string }).leagueId!)
    expect(made.league).toMatchObject({ waiverType: 'faab', waiverBudget: 1_000_000, bbWaiversEnabled: true })
    expect(made.engine.faabBudget).toBe(1_000_000)
  })

  it('nothing typed keeps each format\'s own default', async () => {
    for (const [concept, budget] of [['redraft', 100], ['dynasty', 100], ['king_of_the_hill', 100], ['survivor_guillotine', 1000]] as const) {
      await signIn()
      const state = wizardState(concept, 'NBA')
      expect(faab.defaultCreateFaabBudget(state), concept).toBe(budget)
      const result = await submit(state)
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
      const made = await budgets((result as { leagueId?: string }).leagueId!)
      expect(made.league.waiverBudget, concept).toBe(budget)
      expect(made.engine.faabBudget, concept).toBe(budget)
    }
  })

  it('a budget sent past the form is checked by the server too', async () => {
    await signIn()
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    for (const faabBudget of [1_000_001, -1, 99.5, '500']) {
      const res = await postCreateLeague(new Request('http://127.0.0.1/api/leagues', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ concept: 'redraft', sport: 'NBA', scoringPreset: 'nba_points', teamCount: 10, draftType: 'snake', leagueName: 'Too rich', conceptSetup: { faabBudget } }),
      }))
      const body = await res.json()
      expect(res.status, String(faabBudget)).toBe(400)
      expect(JSON.stringify(body)).toContain('conceptSetup.faabBudget')
    }
  })
})
