// @vitest-environment node
/**
 * Position limits set on the create form, all the way to PostgreSQL: saved on the league, offered back by League
 * Settings, and applied to its first draft. An impossible set makes no league. That the form offers what each format
 * and sport really starts with is in create-every-format-db.test.ts, which makes them all.
 *
 * Runs only against the disposable local `createleague` database (.github/workflows/create-league-db.yml).
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
// The roster registry loads each sport with a CommonJS require vitest cannot resolve; the same registry over ESM imports.
vi.mock('@/lib/roster-engine/RosterEngineRegistry', async () => (await import('../dynasty-sim/rosterRegistryEsm')).buildEsmRosterRegistryModule())
import { createPositionLimits } from '@/lib/create-league-v2/positionLimits'
import { positionLimitChoices } from '@/lib/league/positionLimitsFit'

const enabled = process.env.RUN_CREATE_LEAGUE_DB === '1'
if (enabled) {
  const target = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/createleague') {
    throw new Error('The position limits database test needs the disposable local createleague database')
  }
}

const session = vi.hoisted(() => ({ user: null as null | { id: string; email: string } }))
vi.mock('next-auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getServerSession: async () => (session.user ? { user: session.user } : null),
}))
vi.mock('@/lib/meta-capi', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  trackMetaServerEvent: async () => ({ ok: true, skipped: true }),
}))

describe.skipIf(!enabled)('position limits set on the create form', () => {
  let prisma: typeof import('@/lib/prisma').prisma
  let submit: typeof import('@/lib/create-league-v2/submit').submitCreateLeagueV2
  let defaults: typeof import('@/lib/create-league-v2/state').DEFAULT_V2_STATE
  let wizard: typeof import('@/components/create-league-v2/CreateLeagueWizard')
  type State = typeof defaults
  let editBody: ((body: { conceptSetup: Record<string, unknown> }) => void) | null = null

  beforeAll(async () => {
    ;({ prisma } = await import('@/lib/prisma'))
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    ;({ submitCreateLeagueV2: submit } = await import('@/lib/create-league-v2/submit'))
    ;({ DEFAULT_V2_STATE: defaults } = await import('@/lib/create-league-v2/state'))
    wizard = await import('@/components/create-league-v2/CreateLeagueWizard')
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Create league test' }, update: {} })
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const path = typeof input === 'string' ? input : input instanceof URL ? input.pathname : new URL(input.url).pathname
      if (path !== '/api/leagues') throw new Error(`unexpected request in test: ${path}`)
      const body = JSON.parse(String(init?.body))
      editBody?.(body)
      return postCreateLeague(new Request('http://127.0.0.1/api/leagues', { ...init, body: JSON.stringify(body) }))
    })
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
  })

  async function signIn() {
    const tag = randomUUID().slice(0, 8)
    const user = await prisma.appUser.create({ data: { email: `pl-${tag}@createleague.invalid`, username: `pl-${tag}` } })
    session.user = { id: user.id, email: user.email! }
    return user
  }

  function form(concept: string, sport: string, patch: (state: State) => Partial<State>): State {
    const state: State = { ...defaults, ...wizard.nextStateForSport(defaults, sport as never) }
    const made: State = {
      ...state,
      ...(concept === 'king_of_the_hill' ? wizard.nextStateForKingOfTheHill(state, 'keeper') : wizard.nextStateForLeagueType(state, concept as never)),
      leagueTypeTouched: true, name: `${concept} ${sport}`, nameTouched: true, draftScheduleLater: true,
    }
    return { ...made, ...patch(made) }
  }

  it.each<[string, string, string, (state: State) => Partial<State>, Record<string, number>]>([
    ['redraft', 'NFL', 'a plain league', () => ({}), { QB: 3, K: 1 }],
    ['best_ball', 'NHL', 'a sport with combined positions', () => ({}), { W: 9, G: 3 }],
    ['dynasty', 'NFL', 'Superflex and a chosen bench', (s) => ({ scoringPresetId: 'fb_superflex', dynasty: { ...s.dynasty, benchCount: 20 } }), { QB: 4, TE: 4 }],
    ['dynasty', 'NCAAF', 'college rounds off', (s) => ({ dynasty: { ...s.dynasty, benchCount: 12 } }), { QB: 3 }],
    ['pirate', 'NFL', 'a Best Ball base', () => ({ pirateBaseFormat: 'best_ball' }), { QB: 3 }],
    ['pirate', 'NBA', 'a Keeper base', () => ({ pirateBaseFormat: 'keeper' }), { C: 4 }],
    ['king_of_the_hill', 'MLB', 'a Keeper base', () => ({}), { C: 2, P: 12 }],
  ])('%s in %s, %s: saved, and offered as the form offered them', async (concept, sport, _what, patch, limits) => {
    await signIn()
    const state = form(concept, sport, (made) => ({ ...patch(made), positionLimits: limits }))
    const result = await submit(state)
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
    const league = await prisma.league.findUniqueOrThrow({ where: { id: (result as { leagueId: string }).leagueId }, select: { settings: true } })
    expect((league.settings as Record<string, unknown>).position_limits).toEqual(limits)
    const offered = createPositionLimits(state)!
    expect({ choices: offered.choices, spots: offered.spots }).toEqual(positionLimitChoices(sport, league.settings))
  })

  it('applies them to the league’s first draft', async () => {
    await signIn()
    const result = await submit(form('redraft', 'NFL', () => ({ positionLimits: { QB: 2 } })))
    const { loadDraftPositionRule } = await import('@/lib/live-draft-engine/draftPositionLimits')
    const rule = await loadDraftPositionRule((result as { leagueId: string }).leagueId)
    expect(rule?.allows(['QB', 'RB'], 'QB')).toBe(true)
    expect(rule?.refusal(['QB', 'QB'], 'QB')).toBe('Position limit: You would have 3 at QB, and this league allows 2.')
  })

  it('reaches every league of a Zombie universe', async () => {
    const user = await signIn()
    const result = await submit(form('zombie', 'NBA', () => ({ zombieLeagueCount: 2, positionLimits: { C: 4 } })))
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
    const leagues = await prisma.league.findMany({ where: { userId: user.id }, select: { settings: true } })
    expect(leagues.map((l) => (l.settings as Record<string, unknown>).position_limits)).toEqual([{ C: 4 }, { C: 4 }])
  })

  it.each([
    ['fewer running backs than start', { RB: 1 }, '(RB)'],
    ['a position this sport does not have', { GK: 2 }, 'whole numbers'],
  ])('%s: refused, and no league is made', async (_what, bad, reason) => {
    const user = await signIn()
    // Sent past the form, which would have stopped it.
    editBody = (body) => { body.conceptSetup.positionLimits = bad }
    const result = await submit(form('redraft', 'NFL', () => ({}))).finally(() => { editBody = null })
    expect(result.ok).toBe(false)
    expect(result.fieldErrors?.positionLimits).toContain(reason)
    expect(await prisma.league.count({ where: { userId: user.id } })).toBe(0)
  })
})
