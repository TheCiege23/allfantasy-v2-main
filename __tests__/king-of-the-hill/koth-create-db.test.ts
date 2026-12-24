// @vitest-environment node
/**
 * A King of the Hill league, created for real, in every sport, on both bases.
 *
 * The wizard's own reducers pick the sport, the King of the Hill tile and the base; the wizard's own submit
 * builds the request; the real `POST /api/leagues` handler and transaction write the league; and this reads
 * the rows back from PostgreSQL. `koth-creation.test.ts` proves the request with no database; this proves
 * what the request writes: the league a manager lands in is a King of the Hill league the weekly crown run
 * will find, with the rules that were on screen, and FAAB waivers for the players a dethroned King loses.
 *
 * Who is signed in, the Meta conversion event and Next's page-cache refresh are the only stubs. Runs only against the disposable local
 * `createleague` database (.github/workflows/create-league-db.yml), exactly as create-every-format-db does.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
// The roster registry loads each sport with a CommonJS require vitest cannot resolve; the same registry over ESM imports.
vi.mock('@/lib/roster-engine/RosterEngineRegistry', async () => (await import('../dynasty-sim/rosterRegistryEsm')).buildEsmRosterRegistryModule())
import { randomUUID } from 'node:crypto'

const enabled = process.env.RUN_CREATE_LEAGUE_DB === '1'
if (enabled) {
  const target = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/createleague') {
    throw new Error('The King of the Hill create test needs the disposable local createleague database')
  }
}

const session = vi.hoisted(() => ({ user: null as null | { id: string; email: string } }))
vi.mock('next-auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getServerSession: async () => (session.user ? { user: session.user } : null),
}))
// A route's `revalidatePath` needs the Next.js server around it; here the route is called directly.
vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  revalidatePath: () => undefined,
  revalidateTag: () => undefined,
}))
vi.mock('@/lib/meta-capi', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  trackMetaServerEvent: async () => ({ ok: true, skipped: true }),
}))

const SPORTS = ['NFL', 'NBA', 'NHL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER'] as const
const BASES = ['redraft', 'keeper'] as const
/** What a new league in each sport starts on, written out: changing it should be a decision. */
const STARTING_BONUS = { NFL: 10, NCAAF: 10, NBA: 60, NCAAB: 35, MLB: 20, NHL: 15, SOCCER: 6 } as const
const PAIRS = SPORTS.flatMap((sport) => BASES.map((base) => [sport, base] as const))

describe.skipIf(!enabled)('King of the Hill, created against a real database', () => {
  let prisma: typeof import('@/lib/prisma').prisma
  let postCreateLeague: typeof import('@/lib/league-creation/canonical/createLeagueHandler').postCreateLeague
  let submit: typeof import('@/lib/create-league-v2/submit').submitCreateLeagueV2
  let analyze: typeof import('@/lib/create-league-v2/form-completion').analyzeCreateLeagueCompletion
  let defaults: typeof import('@/lib/create-league-v2/state').DEFAULT_V2_STATE
  let wizard: typeof import('@/components/create-league-v2/CreateLeagueWizard')
  let rules: typeof import('@/lib/king-of-the-hill/rules')
  let service: typeof import('@/lib/king-of-the-hill/service')
  type State = typeof defaults

  beforeAll(async () => {
    ;({ prisma } = await import('@/lib/prisma'))
    ;({ postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler'))
    ;({ submitCreateLeagueV2: submit } = await import('@/lib/create-league-v2/submit'))
    ;({ analyzeCreateLeagueCompletion: analyze } = await import('@/lib/create-league-v2/form-completion'))
    ;({ DEFAULT_V2_STATE: defaults } = await import('@/lib/create-league-v2/state'))
    wizard = await import('@/components/create-league-v2/CreateLeagueWizard')
    rules = await import('@/lib/king-of-the-hill/rules')
    service = await import('@/lib/king-of-the-hill/service')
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
    const user = await prisma.appUser.create({ data: { email: `koth-${tag}@createleague.invalid`, username: `koth-${tag}` } })
    session.user = { id: user.id, email: user.email! }
    return user
  }

  function wizardState(sport: (typeof SPORTS)[number], base: (typeof BASES)[number], patch: Partial<State> = {}): State {
    let state: State = { ...defaults, ...wizard.nextStateForSport(defaults, sport as never) }
    state = { ...state, ...wizard.nextStateForKingOfTheHill(state), leagueTypeTouched: true }
    if (base !== 'redraft') state = { ...state, ...wizard.nextStateForKingOfTheHill(state, base) }
    return { ...state, name: `King ${sport} ${base}`, nameTouched: true, draftScheduleLater: true, ...patch }
  }

  it.each(PAIRS)('%s on a %s base', async (sport, base) => {
    const user = await signIn()
    const state = wizardState(sport, base)
    expect(analyze(state)).toEqual([])

    const result = await submit(state)
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
    const leagueId = (result as { leagueId?: string }).leagueId!

    const league = await prisma.league.findUniqueOrThrow({
      where: { id: leagueId },
      include: { _count: { select: { teams: true, rosters: true } } },
    })
    // The league is the Redraft or Keeper league it was built on, marked King of the Hill.
    expect(league).toMatchObject({ userId: user.id, sport, leagueType: base, leagueVariant: 'king_of_the_hill', leagueSize: state.teamCount })
    expect(league._count).toEqual({ teams: state.teamCount, rosters: state.teamCount })
    expect(league.isDynasty).toBe(false)

    // The weekly crown run finds it, and plays the rules that were on screen: the sport's own bonus, win the matchup, three players.
    expect(rules.isKingOfTheHillLeague(league)).toBe(true)
    const stored = rules.readKingOfTheHillRules(league.settings)
    const starting = { ...rules.KOTH_DEFAULT_RULES, baseFormat: base, crownBonus: STARTING_BONUS[sport] }
    expect(stored).toEqual(starting)
    expect(stored).toMatchObject({ crownMode: 'matchup', dropCount: 3, playoffDrops: false, playoffBonus: true })
    // The record of what the league was created with, which later rule edits never overwrite: it is what keeps
    // the base (Redraft or Keeper) fixed for the life of the league.
    const settings = league.settings as { conceptSetup?: Record<string, unknown> }
    expect(settings.conceptSetup?.kingOfTheHill).toEqual(starting)

    // A dethroned King's players go to waivers for FAAB bids, so the league is a FAAB league with a waiver hold.
    expect(league.waiverType).toBe('faab')
    expect(league.waiverBudget ?? 0).toBeGreaterThan(0)
    expect(league.waiverHours ?? 0).toBeGreaterThan(0)
    const waivers = await prisma.leagueWaiverSettings.findUniqueOrThrow({ where: { leagueId } })
    expect(waivers.waiverType).toBe('faab')
    expect(waivers.faabBudget ?? 0).toBeGreaterThan(0)

    // It drafts like its base league.
    const draft = await prisma.draftSession.findFirstOrThrow({ where: { leagueId } })
    expect(draft.rounds).toBeGreaterThan(0)
    expect(Array.isArray(draft.slotOrder) ? draft.slotOrder.length : null).toBe(state.teamCount)

    // Before the season there is no King yet, and the status says so instead of failing.
    const status = await service.readKingOfTheHillStatus(leagueId)
    expect(status).not.toBeNull()
    expect(status!.rules).toEqual(stored)
    expect(status!.king).toBeNull()
    expect(status!.champion).toBeNull()
    expect(status!.history).toEqual([])
  })

  it('stores the rules a commissioner chose instead of the defaults', async () => {
    await signIn()
    const chosen = { crownMode: 'top_score', crownBonus: 7.5, dropCount: 2, playoffDrops: true, playoffBonus: false } as const
    const result = await submit(wizardState('NFL', 'keeper', { kingOfTheHill: chosen }))
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
    const league = await prisma.league.findUniqueOrThrow({ where: { id: (result as { leagueId?: string }).leagueId! } })
    expect(league.leagueType).toBe('keeper')
    expect(rules.readKingOfTheHillRules(league.settings)).toEqual({ baseFormat: 'keeper', ...chosen, bestBall: false })
    expect((league.settings as Record<string, unknown>).best_ball).toBeUndefined()
  })

  it.each(PAIRS)('%s on a %s base with best ball lineups: the same league, and only its lineups set themselves', async (sport, base) => {
    await signIn()
    const state = wizardState(sport, base)
    const result = await submit({ ...state, kingOfTheHill: { ...state.kingOfTheHill!, bestBall: true } })
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
    const league = await prisma.league.findUniqueOrThrow({ where: { id: (result as { leagueId?: string }).leagueId! } })
    // Not a Best Ball league: its own type, its crown, its waivers for the players a dethroned King loses, its trades.
    expect(league).toMatchObject({ leagueType: base, leagueVariant: 'king_of_the_hill', bestBallMode: false, waiverType: 'faab' })
    const { resolveBestBallLeagueState } = await import('@/lib/bestball/bestBallLeagueState')
    expect(resolveBestBallLeagueState(league)).toEqual({
      shape: 'king_of_the_hill', lineupSetsItself: true, scoringPeriod: 'weekly', competition: 'head_to_head',
      transactions: { waivers: null, freeAgency: null, trades: null },
    })
    const { leagueIsBestBall } = await import('@/lib/redraft/scoringEngine')
    expect(leagueIsBestBall(league)).toBe(true)
    const { resolveLeagueTradeSettings } = await import('@/lib/league-trade-engine/tradeSettingsResolver')
    expect(resolveLeagueTradeSettings(league).tradesAllowed).toBe(true)
  })

  it('fills in every rule a request left out, and keeps the rest of the setup it was sent', async () => {
    await signIn()
    const response = await postCreateLeague(new Request('http://127.0.0.1/api/leagues', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        concept: 'king_of_the_hill', sport: 'NBA', scoringPreset: 'nba_points', teamCount: 10, draftType: 'snake',
        leagueName: 'Partial crown', conceptSetup: { visibility: 'private', kingOfTheHill: { baseFormat: 'keeper', crownBonus: 12 } },
      }),
    }))
    const body = await response.json()
    expect(response.status, JSON.stringify(body)).toBe(200)
    const league = await prisma.league.findUniqueOrThrow({ where: { id: body.league.id } })
    expect(league).toMatchObject({ leagueType: 'keeper', leagueVariant: 'king_of_the_hill', sport: 'NBA' })
    const settings = league.settings as { conceptSetup?: Record<string, unknown> }
    // Stored complete: a rule that was not sent is the default, written down, not left to be guessed later.
    expect(settings.conceptSetup?.kingOfTheHill).toEqual({ ...rules.KOTH_DEFAULT_RULES, baseFormat: 'keeper', crownBonus: 12 })
    expect(settings.conceptSetup?.visibility).toBe('private')
    expect(rules.readKingOfTheHillRules(league.settings)).toEqual({ ...rules.KOTH_DEFAULT_RULES, baseFormat: 'keeper', crownBonus: 12 })
  })

  it.each(SPORTS)('%s: a request that names no bonus starts on the sport’s own', async (sport) => {
    await signIn()
    const state = wizardState(sport, 'redraft')
    const response = await postCreateLeague(new Request('http://127.0.0.1/api/leagues', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        concept: 'king_of_the_hill', sport, scoringPreset: state.scoringPresetId, teamCount: state.teamCount, draftType: 'snake',
        leagueName: `Quiet crown ${sport}`, conceptSetup: { kingOfTheHill: { baseFormat: 'redraft' } },
        ...(sport === 'SOCCER' ? { soccerPipeline: 'mls' } : {}),
      }),
    }))
    const body = await response.json()
    expect(response.status, JSON.stringify(body)).toBe(200)
    const league = await prisma.league.findUniqueOrThrow({ where: { id: body.league.id } })
    expect(rules.readKingOfTheHillRules(league.settings)).toEqual({ ...rules.KOTH_DEFAULT_RULES, crownBonus: STARTING_BONUS[sport] })
  })

  /*
   * The rule: a dethroned King's players go to waivers "where any manager can bid on them using FAAB". Several
   * sports default to rolling, reverse-standings or first-come waivers (SportDefaultsRegistry), and the wizard
   * happens to send FAAB itself, so only a request that says nothing about waivers shows whether the SERVER
   * puts the league on FAAB.
   */
  it.each(SPORTS)('🛑 %s: a request that says nothing about waivers still creates a FAAB league', async (sport) => {
    await signIn()
    const creation = await import('@/lib/king-of-the-hill/creation')
    const response = await postCreateLeague(new Request('http://127.0.0.1/api/leagues', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        concept: 'king_of_the_hill', sport, scoringPreset: creation.KOTH_SCORING_PRESETS[sport][0], teamCount: 10, draftType: 'snake',
        leagueName: `Bare ${sport} crown`, conceptSetup: { kingOfTheHill: { baseFormat: 'redraft' } },
        // Every soccer league names its competition; nothing to do with the crown.
        ...(sport === 'SOCCER' ? { soccerPipeline: 'mls' } : {}),
      }),
    }))
    const body = await response.json()
    expect(response.status, JSON.stringify(body)).toBe(200)
    const league = await prisma.league.findUniqueOrThrow({ where: { id: body.league.id } })
    expect(league.waiverType).toBe('faab')
    expect(league.waiverBudget ?? 0).toBeGreaterThan(0)
    const waivers = await prisma.leagueWaiverSettings.findUniqueOrThrow({ where: { leagueId: league.id } })
    expect(waivers.waiverType).toBe('faab')
    expect(waivers.faabBudget ?? 0).toBeGreaterThan(0)
    // And the claims engine agrees: this is what a dethroned King's players are released into.
    const { getEffectiveLeagueWaiverSettings } = await import('@/lib/waiver-wire/settings-service')
    expect((await getEffectiveLeagueWaiverSettings(league.id)).normalizedWaiverType).toBe('faab')
  })

  it('a plain Redraft league is not a King of the Hill league', async () => {
    await signIn()
    const base = { ...defaults, ...wizard.nextStateForSport(defaults, 'NFL' as never) }
    const state = { ...base, ...wizard.nextStateForLeagueType(base, 'redraft'), leagueTypeTouched: true, name: 'Plain redraft', nameTouched: true, draftScheduleLater: true }
    const result = await submit(state)
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
    const league = await prisma.league.findUniqueOrThrow({ where: { id: (result as { leagueId?: string }).leagueId! } })
    expect(league.leagueVariant).not.toBe('king_of_the_hill')
    expect(rules.isKingOfTheHillLeague(league)).toBe(false)
    expect(await service.readKingOfTheHillStatus(league.id)).toBeNull()
  })

  it('writes nothing when the rules are refused', async () => {
    const user = await signIn()
    const response = await postCreateLeague(new Request('http://127.0.0.1/api/leagues', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        concept: 'king_of_the_hill', sport: 'NFL', scoringPreset: 'fb_half_ppr', teamCount: 12, draftType: 'snake',
        leagueName: 'Refused crown', conceptSetup: { kingOfTheHill: { baseFormat: 'redraft', crownBonus: 101 } },
      }),
    }))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ errors: [{ path: 'conceptSetup.kingOfTheHill.crownBonus' }] })
    expect(await prisma.league.count({ where: { userId: user.id } })).toBe(0)
  })

  it('an odd-size league is refused without AF Commissioner, and nothing is written', async () => {
    const user = await signIn()
    const result = await submit(wizardState('NFL', 'redraft', { teamCount: 13 }))
    expect(result.ok).toBe(false)
    expect(await prisma.league.count({ where: { userId: user.id } })).toBe(0)
  })

  /*
   * After creation: the commissioner's King of the Hill settings, against the same database, with the real
   * permission rules, the real season lock and the real league log. (koth-settings.test.ts covers every refusal
   * with the database stubbed; this proves what is actually written, and by whom.)
   */
  describe('the commissioner’s settings on a created league', () => {
    const ctx = (leagueId: string) => ({ params: Promise.resolve({ leagueId }) })
    const request = (leagueId: string, body?: unknown) => new Request(`http://127.0.0.1/api/leagues/${leagueId}/king-of-the-hill`, body === undefined
      ? undefined
      : { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    let route: typeof import('@/app/api/leagues/[leagueId]/king-of-the-hill/route')
    const crownLogs = (leagueId: string) => prisma.leagueAuditLog.count({ where: { leagueId, actionType: 'settings_patch' } })

    async function createLeague(sport: (typeof SPORTS)[number], base: (typeof BASES)[number]) {
      const commissioner = await signIn()
      const result = await submit(wizardState(sport, base))
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
      return { commissioner, leagueId: (result as { leagueId?: string }).leagueId! }
    }

    beforeAll(async () => {
      route = await import('@/app/api/leagues/[leagueId]/king-of-the-hill/route')
    })

    it('the commissioner reads the rules, changes them, and the league plays the new ones', async () => {
      const { commissioner, leagueId } = await createLeague('NFL', 'redraft')
      const before = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
      const logsBefore = await crownLogs(leagueId)

      const read = await route.GET(request(leagueId) as never, ctx(leagueId))
      expect(read.status).toBe(200)
      expect(await read.json()).toMatchObject({ canEdit: true, king: null, rules: { ...rules.KOTH_DEFAULT_RULES, baseFormat: 'redraft' } })

      const edits = { crownMode: 'top_score', crownBonus: 15, dropCount: 2, playoffDrops: true, playoffBonus: false }
      const saved = await route.PATCH(request(leagueId, edits) as never, ctx(leagueId))
      const body = await saved.json()
      expect(saved.status, JSON.stringify(body)).toBe(200)
      expect(body.rules).toEqual({ baseFormat: 'redraft', ...edits, bestBall: false })
      expect(body.lines).toEqual(rules.kingOfTheHillRuleLines({ baseFormat: 'redraft', ...edits, bestBall: false } as never))

      const after = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
      // What the weekly crown run reads from the row is what was saved.
      expect(rules.readKingOfTheHillRules(after.settings)).toEqual({ baseFormat: 'redraft', ...edits, bestBall: false })
      expect((await service.readKingOfTheHillStatus(leagueId))!.rules).toEqual({ baseFormat: 'redraft', ...edits, bestBall: false })
      // The edit sits beside the creation record, which is untouched, and nothing else on the league moved.
      const settingsBefore = before.settings as Record<string, any>
      const settingsAfter = after.settings as Record<string, any>
      expect(settingsAfter.conceptSetup).toEqual(settingsBefore.conceptSetup)
      // Creation writes the rules into this block too; the save changes the five rules and nothing else in it.
      expect(settingsAfter.conceptRules.extensions.kingOfTheHill).toEqual({ ...settingsBefore.conceptRules.extensions.kingOfTheHill, ...edits })
      expect(settingsAfter.conceptRules.extensions.kingOfTheHill.baseFormat ?? 'redraft').toBe('redraft')
      const { extensions: _x, ...rulesAfter } = settingsAfter.conceptRules
      const { extensions: _y, ...rulesBefore } = settingsBefore.conceptRules
      expect(rulesAfter).toEqual(rulesBefore)
      const { conceptRules: _a, ...restAfter } = settingsAfter
      const { conceptRules: _b, ...restBefore } = settingsBefore
      expect(restAfter).toEqual(restBefore)
      expect(after).toMatchObject({ leagueType: 'redraft', leagueVariant: 'king_of_the_hill', waiverType: before.waiverType, scoring: before.scoring, userId: commissioner.id })
      // One line in the league log, by the commissioner.
      expect(await crownLogs(leagueId)).toBe(logsBefore + 1)
      const log = await prisma.leagueAuditLog.findFirstOrThrow({ where: { leagueId, actionType: 'settings_patch' }, orderBy: { createdAt: 'desc' } })
      expect(log).toMatchObject({ userId: commissioner.id, metadata: { section: 'conceptRules', format: 'king_of_the_hill' } })

      // Saving the same rules again writes nothing and logs nothing.
      const again = await route.PATCH(request(leagueId, edits) as never, ctx(leagueId))
      expect(await again.json()).toMatchObject({ changed: [] })
      expect(await crownLogs(leagueId)).toBe(logsBefore + 1)
    })

    it('🛑 refuses a bad value and a change of base, and writes nothing', async () => {
      const { leagueId } = await createLeague('NBA', 'keeper')
      const before = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
      for (const [body, field] of [[{ crownBonus: 180 }, 'crownBonus'], [{ dropCount: 4 }, 'dropCount'], [{ crownMode: 'x' }, 'crownMode'], [{ baseFormat: 'redraft', crownBonus: 5 }, 'baseFormat']] as const) {
        const res = await route.PATCH(request(leagueId, body) as never, ctx(leagueId))
        expect(res.status, field).toBe(400)
        expect((await res.json()).field).toBe(field)
      }
      const after = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
      expect(after.settings).toEqual(before.settings)
      expect(after.updatedAt).toEqual(before.updatedAt)
    })

    it('🛑 someone who is not in the league can neither read nor change its crown', async () => {
      const { leagueId } = await createLeague('NFL', 'redraft')
      const before = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
      await signIn() // a different manager, with no team here
      const read = await route.GET(request(leagueId) as never, ctx(leagueId))
      expect([403, 404]).toContain(read.status)
      const write = await route.PATCH(request(leagueId, { crownBonus: 50 }) as never, ctx(leagueId))
      expect([403, 404]).toContain(write.status)
      session.user = null
      expect((await route.GET(request(leagueId) as never, ctx(leagueId))).status).toBe(401)
      expect((await route.PATCH(request(leagueId, { crownBonus: 50 }) as never, ctx(leagueId))).status).toBe(401)
      expect((await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })).settings).toEqual(before.settings)
    })

    it('a plain Redraft league has no crown to read or change', async () => {
      await signIn()
      const base = { ...defaults, ...wizard.nextStateForSport(defaults, 'NFL' as never) }
      const result = await submit({ ...base, ...wizard.nextStateForLeagueType(base, 'redraft'), leagueTypeTouched: true, name: 'No crown here', nameTouched: true, draftScheduleLater: true })
      const leagueId = (result as { leagueId?: string }).leagueId!
      expect((await route.GET(request(leagueId) as never, ctx(leagueId))).status).toBe(404)
      expect((await route.PATCH(request(leagueId, { crownBonus: 15 }) as never, ctx(leagueId))).status).toBe(400)
    })

    it('🛑 the league stays on points scoring and on FAAB waivers', async () => {
      const { commissioner, leagueId } = await createLeague('NBA', 'redraft')
      const before = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
      expect(before.waiverType).toBe('faab')

      const { switchLeagueScoringType } = await import('@/lib/league/scoringTypeSwitch')
      for (const mode of ['h2h_category', 'roto']) {
        expect(await switchLeagueScoringType({ leagueId, userId: commissioner.id, input: { mode }, midSeason: false }), mode)
          .toMatchObject({ ok: false, status: 409, code: 'king_of_the_hill_points_only' })
      }

      const waivers = await import('@/app/api/waiver-wire/leagues/[leagueId]/settings/route')
      const put = (body: unknown) => waivers.PUT(new Request('http://127.0.0.1/x', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) as never, { params: Promise.resolve({ leagueId }) })
      for (const waiverType of ['rolling', 'reverse_standings', 'fcfs', 'standard']) {
        const res = await put({ waiverType })
        expect(res.status, waiverType).toBe(400)
        expect((await res.json()).code, waiverType).toBe('king_of_the_hill_faab_only')
      }
      // The budget is still the commissioner's to set, and FAAB may be re-saved.
      expect((await put({ waiverType: 'faab', faabBudget: 250 })).status).toBe(200)

      // The same answer from the other two places a waiver type can be saved: the commissioner Waivers panel...
      const panel = await import('@/app/api/commissioner/leagues/[leagueId]/waivers/route')
      const { NextRequest } = await import('next/server')
      const panelPut = (body: unknown) => panel.PUT(new NextRequest(`http://127.0.0.1/api/commissioner/leagues/${leagueId}/waivers`, { method: 'PUT', body: JSON.stringify(body) }), { params: Promise.resolve({ leagueId }) })
      for (const waiverType of ['rolling', 'fcfs', 'reverse_standings']) {
        const res = await panelPut({ waiverType })
        expect(res.status, `panel ${waiverType}`).toBe(400)
        expect((await res.json()).code, `panel ${waiverType}`).toBe('king_of_the_hill_faab_only')
      }
      // ...and the League Settings save.
      const { executeLeagueSettingsPatch } = await import('@/lib/league/execute-league-settings-patch')
      for (const waiverType of ['rolling', 'fcfs', 'reverse_standings']) {
        const res = await executeLeagueSettingsPatch(commissioner.id, { leagueId, waiverType } as never)
        expect(res.status, `settings ${waiverType}`).toBe(400)
        expect((await res.json()).code, `settings ${waiverType}`).toBe('king_of_the_hill_faab_only')
      }

      const after = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
      expect((after.settings as Record<string, unknown>).scoring_mode ?? 'points').toBe('points')
      const waiverSettings = await prisma.leagueWaiverSettings.findUniqueOrThrow({ where: { leagueId } })
      expect(waiverSettings.waiverType).toBe('faab')
      expect(waiverSettings.faabBudget).toBe(250)
    })

    /*
     * A King of the Hill league is a Redraft or Keeper league, so everything else in League Settings is the
     * base's own: what each stat is worth, and the draft clock, including a different clock from a later round.
     * Proven per sport because each sport has its own scoring table.
     */
    it.each(SPORTS)('%s: the commissioner changes what a stat is worth and the pick clock by round', async (sport) => {
      const base = sport === 'NBA' || sport === 'MLB' || sport === 'SOCCER' ? 'keeper' : 'redraft'
      const { leagueId } = await createLeague(sport, base)
      const { NextRequest } = await import('next/server')
      const params = { params: Promise.resolve({ leagueId }) }

      const scoring = await import('@/app/api/commissioner/leagues/[leagueId]/scoring/route')
      const scoringUrl = `http://127.0.0.1/api/commissioner/leagues/${leagueId}/scoring`
      const read = await scoring.GET(new NextRequest(scoringUrl), params)
      expect(read.status).toBe(200)
      const config = await read.json() as { categoryScoring?: boolean; rules: Array<{ statKey: string; pointsValue: number; enabled: boolean }> }
      expect(config.categoryScoring ?? false).toBe(false)
      expect(config.rules.length).toBeGreaterThan(5)
      const rule = config.rules.find((r) => r.enabled && Number.isFinite(r.pointsValue) && r.pointsValue !== 0)!
      const saved = await scoring.PUT(new NextRequest(scoringUrl, { method: 'PUT', body: JSON.stringify({ rules: [{ statKey: rule.statKey, pointsValue: rule.pointsValue + 1.5 }] }) }), params)
      const savedBody = await saved.json()
      expect(saved.status, JSON.stringify(savedBody).slice(0, 300)).toBe(200)
      const again = await (await scoring.GET(new NextRequest(scoringUrl), params)).json() as typeof config
      expect(again.rules.find((r) => r.statKey === rule.statKey)!.pointsValue).toBeCloseTo(rule.pointsValue + 1.5, 5)
      // Every other stat is as it was.
      for (const other of config.rules.filter((r) => r.statKey !== rule.statKey)) {
        expect(again.rules.find((r) => r.statKey === other.statKey)!.pointsValue, other.statKey).toBe(other.pointsValue)
      }

      const draft = await import('@/app/api/leagues/[leagueId]/draft/settings/route')
      const draftUrl = `http://127.0.0.1/api/leagues/${leagueId}/draft/settings`
      const patch = (body: unknown) => draft.PATCH(new NextRequest(draftUrl, { method: 'PATCH', body: JSON.stringify(body) }), params)
      const clock = await patch({ timer_seconds: 120 })
      expect(clock.status, JSON.stringify(await clock.clone().json()).slice(0, 300)).toBe(200)
      // 60 seconds from round 3, 30 from round 8.
      const byRound = await patch({ timer_rules: [{ fromRound: 3, seconds: 60 }, { fromRound: 8, seconds: 30 }] })
      expect(byRound.status, JSON.stringify(await byRound.clone().json()).slice(0, 300)).toBe(200)
      const settings = await (await draft.GET(new NextRequest(draftUrl), params)).json() as { isCommissioner: boolean; config: { timer_seconds: number; timer_rules: unknown } }
      expect(settings.isCommissioner).toBe(true)
      expect(settings.config.timer_seconds).toBe(120)
      expect(settings.config.timer_rules).toEqual([{ fromRound: 3, seconds: 60 }, { fromRound: 8, seconds: 30 }])
      // The live draft reads the same rules: round 1 runs the base clock, round 3 the first change, round 9 the second.
      const { pickClockSecondsForRound } = await import('@/lib/draft-order/pickTimer')
      const rulesNow = settings.config.timer_rules as Array<{ fromRound: number; seconds: number }>
      expect([1, 2, 3, 7, 8, 9].map((round) => pickClockSecondsForRound(settings.config.timer_seconds, rulesNow, round))).toEqual([120, 120, 60, 60, 30, 30])
      // A change that names round 1, or no clock, is refused and the saved rules stand.
      expect((await patch({ timer_rules: [{ fromRound: 1, seconds: 60 }] })).status).toBe(400)
      expect((await patch({ timer_rules: [{ fromRound: 4, seconds: 0 }] })).status).toBe(400)
      const kept = await (await draft.GET(new NextRequest(draftUrl), params)).json() as typeof settings
      expect(kept.config.timer_rules).toEqual(rulesNow)

      // None of it touched the crown.
      const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
      expect(league).toMatchObject({ leagueType: base, leagueVariant: 'king_of_the_hill', sport })
      expect(rules.readKingOfTheHillRules(league.settings)).toEqual({ ...rules.KOTH_DEFAULT_RULES, baseFormat: base, crownBonus: STARTING_BONUS[sport] })
    })

    it.each(BASES)('🛑 confirming a %s-based league as its own type keeps it a King of the Hill league', async (base) => {
      const { commissioner, leagueId } = await createLeague('NFL', base)
      await route.PATCH(request(leagueId, { crownBonus: 20 }) as never, ctx(leagueId))
      const { confirmLeagueType } = await import('@/lib/career/leagueTypeConfirmation')
      const result = await confirmLeagueType({ leagueId, type: base, userId: commissioner.id })
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
      const after = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
      expect(after).toMatchObject({ leagueType: base, leagueVariant: 'king_of_the_hill' })
      expect(rules.isKingOfTheHillLeague(after)).toBe(true)
      expect(rules.readKingOfTheHillRules(after.settings)).toEqual({ ...rules.KOTH_DEFAULT_RULES, baseFormat: base, crownBonus: 20 })
      expect((await service.readKingOfTheHillStatus(leagueId))!.rules.crownBonus).toBe(20)
    })
  })
})
