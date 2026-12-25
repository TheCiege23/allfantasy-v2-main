// @vitest-environment node
/**
 * Every format, in every sport the wizard offers it in, created for real.
 *
 * `create-league-db.test.ts` proves NFL redraft and dynasty in depth. This proves breadth: for each pair in the
 * create catalog it picks the format and sport with the wizard's own reducers, submits through the wizard's own
 * `submitCreateLeagueV2` to the real `POST /api/leagues` handler, and reads the league back from PostgreSQL.
 *
 * The rule is the one a person relies on: if the wizard shows no problem, pressing Create makes the league; if the
 * wizard says the format is unavailable, nothing is written. Which pairs are unavailable moves with the calendar
 * (Survivor needs the season's schedule on file), so the test asks the wizard instead of listing them.
 *
 * Tournament is not here: it has its own create flow. Who is signed in and the Meta conversion event are the only
 * stubs. Runs only against the disposable local `createleague` database (.github/workflows/create-league-db.yml).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
// The roster registry loads each sport with a CommonJS require vitest cannot resolve; the same registry over ESM imports.
vi.mock('@/lib/roster-engine/RosterEngineRegistry', async () => (await import('../dynasty-sim/rosterRegistryEsm')).buildEsmRosterRegistryModule())
import { resolveHubKind } from '@/lib/league-settings-hub/hubModel'
import { createPositionLimits } from '@/lib/create-league-v2/positionLimits'
import { positionLimitChoices } from '@/lib/league/positionLimitsFit'
import { randomUUID } from 'node:crypto'
import { LEAGUE_CREATE_OPTIONS_CATALOG_V1 as CATALOG } from '@/lib/league-creation/options-catalog-seed-data'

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
vi.mock('@/lib/meta-capi', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  trackMetaServerEvent: async () => ({ ok: true, skipped: true }),
}))

const PAIRS = Object.entries(CATALOG.allowedSportsByConcept)
  .filter(([concept]) => concept !== 'tournament')
  .flatMap(([concept, sports]) => sports.map((sport) => [concept, sport] as const))

describe.skipIf(!enabled)('every format and sport the wizard offers', () => {
  let prisma: typeof import('@/lib/prisma').prisma
  let submit: typeof import('@/lib/create-league-v2/submit').submitCreateLeagueV2
  let analyze: typeof import('@/lib/create-league-v2/form-completion').analyzeCreateLeagueCompletion
  let defaults: typeof import('@/lib/create-league-v2/state').DEFAULT_V2_STATE
  let wizard: typeof import('@/components/create-league-v2/CreateLeagueWizard')
  let settings: typeof import('@/app/api/league/settings/route')
  let NextRequest: typeof import('next/server').NextRequest
  let viewer: NonNullable<typeof session.user>
  const created: string[] = []
  const refused: string[] = []

  beforeAll(async () => {
    ;({ prisma } = await import('@/lib/prisma'))
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    ;({ submitCreateLeagueV2: submit } = await import('@/lib/create-league-v2/submit'))
    ;({ analyzeCreateLeagueCompletion: analyze } = await import('@/lib/create-league-v2/form-completion'))
    ;({ DEFAULT_V2_STATE: defaults } = await import('@/lib/create-league-v2/state'))
    wizard = await import('@/components/create-league-v2/CreateLeagueWizard')
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Create league test' }, update: {} })
    settings = await import('@/app/api/league/settings/route')
    ;({ NextRequest } = await import('next/server'))
    const tag = randomUUID().slice(0, 8)
    const guest = await prisma.appUser.create({ data: { email: `guest-${tag}@createleague.invalid`, username: `guest-${tag}` } })
    viewer = { id: guest.id, email: guest.email! }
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

  it.each(PAIRS)('%s in %s', async (concept, sport) => {
    const tag = randomUUID().slice(0, 8)
    const user = await prisma.appUser.create({ data: { email: `ef-${tag}@createleague.invalid`, username: `ef-${tag}` } })
    session.user = { id: user.id, email: user.email! }

    let state = { ...defaults, ...wizard.nextStateForSport(defaults, sport as never) }
    state = {
      ...state,
      ...(concept === 'idp' ? wizard.nextStateForIdp(state)
        : concept === 'king_of_the_hill' ? wizard.nextStateForKingOfTheHill(state)
          : wizard.nextStateForLeagueType(state, concept as never)),
      leagueTypeTouched: true,
      name: `${concept} ${sport}`,
      nameTouched: true,
      draftScheduleLater: true,
    }

    const problems = analyze(state).map((issue) => issue.code)
    const result = await submit(state)

    if (problems.length > 0) {
      // The only reason a pair on the menu may be shut is that its season cannot be planned yet.
      expect(problems).toEqual(['survivor_unavailable'])
      expect(result.ok, JSON.stringify(result)).toBe(false)
      expect(await prisma.league.count({ where: { userId: user.id } })).toBe(0)
      refused.push(`${concept} ${sport}`)
      return
    }

    expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
    const leagueId = (result as { leagueId?: string }).leagueId!
    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId }, include: { _count: { select: { teams: true, rosters: true } } } })
    // The create form offers position limits from the roster it expects; this is the roster the league really saved.
    const offered = createPositionLimits(state)!
    expect({ choices: offered.choices, spots: offered.spots }).toEqual(positionLimitChoices(sport, league.settings))
    expect(league.settings).not.toHaveProperty('position_limits')
    expect(league.userId).toBe(user.id)
    expect(league.sport).toBe(sport)
    // IDP, Survivor Guilly and King of the Hill are stored as a variant of redraft; the rest under their own type.
    expect([league.leagueType, league.leagueVariant]).toContain(concept)
    expect(league.leagueSize).toBe(state.teamCount)
    expect(league._count).toEqual({ teams: state.teamCount, rosters: state.teamCount })

    const draft = await prisma.draftSession.findFirstOrThrow({ where: { leagueId } })
    expect(Array.isArray(draft.slotOrder) ? draft.slotOrder.length : null).toBe(state.teamCount)
    expect(draft.rounds).toBeGreaterThan(0)
    if (concept === 'salary_cap') expect(draft.draftType).toBe('auction')

    if (concept === 'survivor_guillotine') {
      const rules = await prisma.survivorGuillotineLeague.findUniqueOrThrow({ where: { leagueId } })
      expect(rules.status).toBe('setup')
      // The roster-change ledger starts with the league, so later history is never reconstructed.
      const epochs = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM redraft_lineup_history_epochs WHERE "leagueId" = ${leagueId}`
      expect(epochs[0]!.n).toBe(1)
    }
    const url = `http://127.0.0.1/api/league/settings?leagueId=${leagueId}`
    const read = () => settings.GET(new NextRequest(url))
    const rename = (name: string) => settings.PATCH(new NextRequest(url, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ leagueId, name }),
    }))
    const owner = session.user
    const initial = await read()
    expect(initial.status).toBe(200)
    const identity = { id: leagueId, sport, teamCount: state.teamCount, leagueVariant: league.leagueVariant }
    const details = await initial.json()
    // A King of the Hill league's settings are its base league's (Redraft here), with the crown card on top.
    expect(resolveHubKind({ ...details.league, settings: details.settings })).toBe(concept === 'king_of_the_hill' ? 'redraft' : concept)
    expect(details).toMatchObject({ canEdit: true, userRole: 'commissioner', league: identity })
    const name = `Updated ${concept} ${sport}`
    for (let attempt = 0; attempt < 2; attempt++) {
      const saved = await rename(name)
      expect(saved.status, await saved.text()).toBe(200)
    }

    session.user = null
    expect((await read()).status).toBe(401)
    expect((await rename('Anonymous')).status).toBe(401)
    session.user = viewer
    expect((await read()).status).toBe(403)
    expect((await rename('Outsider')).status).toBe(403)
    const seat = await prisma.leagueTeam.findFirstOrThrow({ where: { leagueId, claimedByUserId: null, isCommissioner: false } })
    await prisma.leagueTeam.update({ where: { id: seat.id }, data: { claimedByUserId: viewer.id } })
    const member = await read()
    expect(member.status).toBe(200)
    expect(await member.json()).toMatchObject({ canEdit: false, viewerHasTeam: true, league: { ...identity, name } })
    expect((await rename('Member')).status).toBe(403)

    session.user = owner
    const updated = await prisma.league.findUniqueOrThrow({ where: { id: leagueId }, include: { _count: { select: { teams: true, rosters: true } } } })
    expect(updated).toMatchObject({
      name, sport, userId: user.id, leagueType: league.leagueType, leagueVariant: league.leagueVariant,
      leagueSize: state.teamCount, _count: league._count,
    })
    const after = await prisma.draftSession.findMany({ where: { leagueId } })
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({ id: draft.id, draftType: draft.draftType, rounds: draft.rounds, slotOrder: draft.slotOrder })
    created.push(`${concept} ${sport}`)
  })

  it('covered the whole menu', () => {
    console.info('League settings coverage', { managed: created.length, refused })
    expect(created.length + refused.length).toBe(PAIRS.length)
    // Survivor is the only format whose season can be unplannable, so everything else must have been created.
    expect(refused.filter((pair) => !pair.startsWith('survivor '))).toEqual([])
  })
})
