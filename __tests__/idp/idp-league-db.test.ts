// @vitest-environment node
/**
 * IDP leagues (individual defensive players) in PostgreSQL, from the wizard to a scored week.
 *
 * 🛑 A new IDP league used to save the plain Redraft lineup: no defensive spots to start anyone in, no defenders in the draft,
 * and 0 points for a defender who was rostered anyway. Its settings page showed defensive starters all the same. So this checks
 * the league itself: the lineup it saved, the players its draft lists, the lineup each team ends up with, and a week's points
 * added up here by hand.
 *
 * Who is signed in, the clock, outbound notifications and Next's page-cache refresh are the only stubs.
 * Runs only against the disposable local `createleague` database (.github/workflows/create-league-db.yml).
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const enabled = process.env.RUN_CREATE_LEAGUE_DB === '1'
if (enabled) {
  for (const name of ['DATABASE_URL', 'DIRECT_URL'] as const) {
    const target = new URL(process.env[name] ?? 'http://invalid')
    if (!['127.0.0.1', 'localhost'].includes(target.hostname) || !target.pathname.startsWith('/createleague')) {
      throw new Error(`${name} must point to the disposable local createleague database`)
    }
  }
}

const session = vi.hoisted(() => ({ user: null as null | { id: string; email: string } }))
vi.mock('server-only', () => ({}))
vi.mock('next-auth', async (load) => ({
  ...(await load<Record<string, unknown>>()),
  getServerSession: async () => (session.user ? { user: session.user } : null),
}))
vi.mock('next/cache', async (load) => ({
  ...(await load<Record<string, unknown>>()),
  revalidatePath: () => undefined,
  revalidateTag: () => undefined,
}))
vi.mock('@/lib/meta-capi', async (load) => ({ ...(await load<Record<string, unknown>>()), trackMetaServerEvent: async () => ({ ok: true, skipped: true }) }))
vi.mock('@/lib/draft-notifications', async (load) =>
  Object.fromEntries(Object.keys(await load<Record<string, unknown>>()).map((name) => [name, vi.fn(async () => undefined)])),
)
vi.mock('@/lib/draft-room/postDraftPickChatEvent', () => ({ postDraftPickChatEvent: vi.fn(async () => undefined) }))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({
  dispatchNotification: vi.fn(async (p: { userIds: string[] }) => ({ requested: p.userIds.length, suppressed: 0, delivered: p.userIds.length, failed: 0 })),
}))
// The roster registry loads each sport with a CommonJS require vitest cannot resolve; the same registry over ESM imports.
vi.mock('@/lib/roster-engine/RosterEngineRegistry', async () => (await import('../dynasty-sim/rosterRegistryEsm')).buildEsmRosterRegistryModule())

type Obj = Record<string, any>
type Slots = Record<string, number>
type Sport = 'NFL' | 'NCAAF'

/** The smallest league the wizard offers in each sport. */
const TEAMS: Record<Sport, number> = { NFL: 8, NCAAF: 4 }
/** What a new league saves, written out here so a change to the presets has to be made twice. */
const NEW_LEAGUE: Record<Sport, { slots: Slots; rounds: number }> = {
  NFL: { slots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DL: 2, LB: 2, DB: 2, IDP_FLEX: 2, BN: 6, IR: 1 }, rounds: 22 },
  NCAAF: { slots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, SUPERFLEX: 1, K: 1, DL: 2, LB: 2, DB: 2, IDP_FLEX: 2, BN: 8, IR: 1 }, rounds: 25 },
}
const DEFENDERS = ['DE', 'DT', 'LB', 'CB', 'S']
/** Players per position for every four teams: enough for a whole draft. */
const POOL: Record<string, number> = { QB: 16, RB: 24, WR: 28, TE: 12, K: 8, DE: 14, DT: 10, LB: 18, CB: 14, S: 12 }
const CLUB: Record<Sport, string> = { NFL: 'KC', NCAAF: 'Alabama' }
const nonZero = (slots: Slots) => Object.fromEntries(Object.entries(slots).filter(([, n]) => Number(n) > 0))

describe.skipIf(!enabled)('IDP leagues start, draft and score individual defenders', () => {
  const tag = randomUUID().slice(0, 8)
  let prisma: typeof import('@/lib/prisma').prisma
  let commissioner: { id: string; email: string }
  /** The weeks of stats this file saved, removed at the end. */
  const weeks: Array<{ playerId: { in: string[] }; season: number; week: number }> = []
  let order: typeof import('@/lib/draft-room/currentDraftSession').CURRENT_DRAFT_SESSION_ORDER

  beforeAll(async () => {
    ;({ prisma } = await import('@/lib/prisma'))
    ;({ CURRENT_DRAFT_SESSION_ORDER: order } = await import('@/lib/draft-room/currentDraftSession'))
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(Date.UTC(2026, 7, 15, 16)))
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Create league test' }, update: {} })
    const user = await prisma.appUser.create({ data: { email: `idp-${tag}@createleague.invalid`, username: `idp-${tag}` } })
    commissioner = { id: user.id, email: user.email! }
    session.user = commissioner
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const path = typeof input === 'string' ? input : input instanceof URL ? input.pathname : new URL(input.url).pathname
      if (path !== '/api/leagues') throw new Error(`unexpected request in test: ${path}`)
      return postCreateLeague(new Request('http://127.0.0.1/api/leagues', init))
    })
    // A sport's whole player list is saved for five minutes, so one saved before these players existed would list no defender.
    await prisma.sportsDataCache.deleteMany({})
    const expiresAt = new Date(Date.UTC(2030, 0, 1))
    await prisma.sportsPlayer.createMany({
      data: (['NFL', 'NCAAF'] as const).flatMap((sport) =>
        Object.entries(POOL).flatMap(([position, count]) =>
          Array.from({ length: (count * TEAMS[sport]) / 4 }, (_, i) => {
            const id = `idp-${tag}-${sport}-${position}-${i}`.toLowerCase()
            return { id, sport, externalId: id, sleeperId: sport === 'NFL' ? id : null, name: `Idp ${tag} ${position} ${i}`, position, team: CLUB[sport], source: 'idp-test', status: 'Active', expiresAt }
          }),
        ),
      ),
    })
  }, 300_000)

  afterAll(async () => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    // The later tests in this job share the database.
    await prisma?.sportsPlayer.deleteMany({ where: { source: 'idp-test' } })
    for (const where of weeks) await prisma.playerWeeklyScore.deleteMany({ where })
    await prisma?.sportsDataCache.deleteMany({})
    await prisma?.$disconnect()
  })

  async function createLeague(sport: Sport) {
    const { submitCreateLeagueV2 } = await import('@/lib/create-league-v2/submit')
    const { DEFAULT_V2_STATE } = await import('@/lib/create-league-v2/state')
    const { analyzeCreateLeagueCompletion } = await import('@/lib/create-league-v2/form-completion')
    const wizard = await import('@/components/create-league-v2/CreateLeagueWizard')
    let state = { ...DEFAULT_V2_STATE, ...wizard.nextStateForSport(DEFAULT_V2_STATE, sport as never) }
    state = { ...state, ...wizard.nextStateForIdp(state), leagueTypeTouched: true, name: `IDP ${sport} ${tag}`, nameTouched: true, draftScheduleLater: true, teamCount: TEAMS[sport] }
    expect(analyzeCreateLeagueCompletion(state).map((issue) => issue.code)).toEqual([])
    const created = await submitCreateLeagueV2(state)
    expect(created, JSON.stringify(created)).toMatchObject({ ok: true })
    return (created as { leagueId: string }).leagueId
  }
  const read = async (leagueId: string) => {
    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
    const settings = league.settings as Obj
    const draft = await prisma.draftSession.findFirstOrThrow({ where: { leagueId }, orderBy: order })
    return { league, settings, draft, slots: nonZero(settings[`${league.sport.toLowerCase()}_roster_config`].slots) }
  }
  const params = (leagueId: string) => ({ params: Promise.resolve({ leagueId }) })
  /** The IDP settings page's own two requests. */
  const page = async (leagueId: string) => {
    const { GET } = await import('@/app/api/leagues/[leagueId]/idp/config/route')
    return (await (await GET(new Request('http://127.0.0.1/x'), params(leagueId))).json()) as Obj
  }
  const pick = async (leagueId: string, body: object) => {
    const { PATCH } = await import('@/app/api/leagues/[leagueId]/idp/config/route')
    const res = await PATCH(new Request('http://127.0.0.1/x', { method: 'PATCH', body: JSON.stringify(body) }), params(leagueId))
    return { status: res.status, body: (await res.json()) as Obj }
  }
  const saveRoster = async (leagueId: string, slots: Slots) => {
    const { PUT } = await import('@/app/api/commissioner/leagues/[leagueId]/roster-settings/route')
    const res = await PUT(new Request('http://127.0.0.1/x', { method: 'PUT', body: JSON.stringify({ templateKey: 'custom', slots }) }) as never, params(leagueId))
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200)
  }
  /** The spots the Team screen offers and the spots a saved lineup is checked against. */
  const lineupSpots = async (leagueId: string, sport: Sport) => {
    const { getRosterTemplate } = await import('@/lib/multi-sport/RosterTemplateService')
    const { resolveRedraftRosterConfig } = await import('@/lib/redraft/rosterConfigResolver')
    const { settings } = await read(leagueId)
    const team = (await getRosterTemplate(sport, 'IDP', leagueId)).slots.filter((s) => s.starterCount > 0)
    const checked = resolveRedraftRosterConfig(sport, settings).starterCapacities
    const defensive = /^(DL|DE|DT|LB|DB|CB|S|IDP|IDP_FLEX)$/
    const count = (rows: Array<[string, number]>) => rows.filter(([slot]) => defensive.test(slot)).reduce((n, [, c]) => n + c, 0)
    return { team: count(team.map((s) => [s.slotName, s.starterCount])), checked: count([...checked.entries()]) }
  }

  describe.each(['NFL', 'NCAAF'] as const)('%s', (sport) => {
    let leagueId: string
    const { slots: wanted, rounds } = NEW_LEAGUE[sport]

    it('is created with defensive spots, and a first draft long enough to fill them', async () => {
      leagueId = await createLeague(sport)
      const now = await read(leagueId)
      expect(now.league).toMatchObject({ leagueType: 'redraft', leagueVariant: 'idp', rosterSize: rounds + 1 })
      expect(now.slots).toEqual(wanted)
      expect({ draft: now.draft.rounds, settings: now.settings.roster_size }).toEqual({ draft: rounds, settings: rounds })
      expect(await lineupSpots(leagueId, sport)).toEqual({ team: 8, checked: 8 })
      const shown = await page(leagueId)
      expect(shown.rosterPreview).toMatchObject({ matchesPreset: true, benchSlots: wanted.BN, irSlots: 1 })
      const { BN: _bench, IR: _ir, ...starters } = wanted
      expect(shown.rosterPreview.starterSlots).toEqual(starters)
    }, 300_000)

    it('the settings page changes the lineup itself, and the draft with it', async () => {
      // Six defenders, not eight: two rounds fewer. Offense, bench and IR stay as they are.
      expect(await pick(leagueId, { rosterPreset: 'beginner' })).toMatchObject({ status: 200 })
      let now = await read(leagueId)
      expect(now.slots).toEqual({ ...wanted, DL: 1, LB: 2, DB: 2, IDP_FLEX: 1 })
      expect(now.draft.rounds).toBe(rounds - 2)
      expect(await lineupSpots(leagueId, sport)).toEqual({ team: 6, checked: 6 })

      // Split positions start the same number of defenders.
      expect(await pick(leagueId, { positionMode: 'advanced' })).toMatchObject({ status: 200 })
      now = await read(leagueId)
      const { DL: _dl, DB: _db, ...rest } = wanted
      expect(now.slots).toEqual({ ...rest, DE: 1, LB: 2, CB: 1, S: 1, IDP_FLEX: 1 })
      expect(await lineupSpots(leagueId, sport)).toEqual({ team: 6, checked: 6 })

      // Somebody who does not run the league changes nothing.
      const other = await prisma.appUser.create({ data: { email: `other-${randomUUID().slice(0, 8)}@createleague.invalid`, username: `other-${randomUUID().slice(0, 8)}` } })
      session.user = { id: other.id, email: other.email! }
      expect((await pick(leagueId, { rosterPreset: 'advanced' })).status).toBe(403)
      session.user = commissioner
      expect((await read(leagueId)).slots).toEqual(now.slots)

      expect(await pick(leagueId, { positionMode: 'standard', rosterPreset: 'standard' })).toMatchObject({ status: 200 })
      now = await read(leagueId)
      expect([now.slots, now.draft.rounds]).toEqual([wanted, rounds])
    }, 300_000)

    it('a league made before this has no defensive spots: the page says so, and a preset adds them', async () => {
      const { leagueStartsDefenders } = await import('@/lib/idp/defenderScoring')
      const plain = Object.fromEntries(Object.entries(wanted).map(([slot, n]) => [slot, /^(DL|LB|DB|IDP_FLEX)$/.test(slot) ? 0 : n]))
      await saveRoster(leagueId, plain)
      const bare = await read(leagueId)
      expect(leagueStartsDefenders(sport, bare.settings)).toBe(false)
      const shown = await page(leagueId)
      expect(shown.config.rosterPreset).toBe('standard')
      expect(shown.rosterPreview.matchesPreset).toBe(false)
      expect(Object.keys(shown.rosterPreview.starterSlots).sort()).toEqual(Object.keys(wanted).filter((s) => !/^(DL|LB|DB|IDP_FLEX|BN|IR)$/.test(s)).sort())

      expect(await pick(leagueId, { rosterPreset: 'standard' })).toMatchObject({ status: 200 })
      let now = await read(leagueId)
      expect([now.slots, now.draft.rounds]).toEqual([wanted, rounds])
      expect(leagueStartsDefenders(sport, now.settings)).toBe(true)

      // "Reset to default" in the roster editor gives an IDP league its own default, not the Redraft one.
      await saveRoster(leagueId, plain)
      const { POST } = await import('@/app/api/commissioner/leagues/[leagueId]/roster-settings/reset-default/route')
      const reset = await POST(new Request('http://127.0.0.1/x', { method: 'POST', body: '{}' }) as never, params(leagueId))
      expect(reset.status, JSON.stringify(await reset.clone().json())).toBe(200)
      now = await read(leagueId)
      expect([now.slots, now.draft.rounds]).toEqual([wanted, rounds])
    }, 300_000)

    it('the draft lists defenders, and the clock’s own picks leave every team a legal defense', async () => {
      const { startDraftSession, buildSessionSnapshot } = await import('@/lib/live-draft-engine/DraftSessionService')
      const { submitBestAvailableAutopickForExpiredTimer } = await import('@/lib/live-draft-engine/autopickBestAvailableSubmit')
      const { getResolvedDraftPoolForLeague } = await import('@/lib/draft-room/getResolvedDraftPoolForLeague')
      const pool = (await getResolvedDraftPoolForLeague(leagueId, {} as never)) as Obj
      const listed = new Set((pool.entries ?? pool.players ?? []).map((p: Obj) => String(p.position ?? p.display?.position ?? '').toUpperCase()))
      expect(DEFENDERS.filter((p) => !listed.has(p)), `positions listed: ${[...listed].join(' ')}`).toEqual([])

      const started = await startDraftSession(leagueId)
      expect(started.ok, JSON.stringify(started)).toBe(true)
      for (let overall = 1; overall <= rounds * TEAMS[sport]; overall++) {
        const current = (await buildSessionSnapshot(leagueId, new Date(), null, { skipRepair: true }))?.currentPick
        expect(current?.overall, 'the pick on the clock').toBe(overall)
        const auto = await submitBestAvailableAutopickForExpiredTimer(leagueId, current!.rosterId, overall)
        expect(auto.ok, JSON.stringify({ overall, auto })).toBe(true)
      }
      const { settings, draft } = await read(leagueId)
      expect(draft.status).toBe('completed')

      const { validateRedraftLineup } = await import('@/lib/redraft/lineupValidation')
      const { resolveRedraftRosterConfig } = await import('@/lib/redraft/rosterConfigResolver')
      const rosters = await prisma.redraftRoster.findMany({ where: { leagueId }, include: { players: { where: { droppedAt: null } } } })
      expect(rosters).toHaveLength(TEAMS[sport])
      for (const roster of rosters) {
        expect(roster.players).toHaveLength(rounds)
        const starting = roster.players.filter((p) => !/^(BN|BENCH|IR)$/i.test(p.slotType ?? 'BN'))
        expect(starting.filter((p) => DEFENDERS.includes(p.position)).length, `defenders started: ${starting.map((p) => `${p.slotType}=${p.position}`).join(' ')}`).toBe(8)
        const checked = validateRedraftLineup({ sport, week: 1, players: roster.players as never, rosterConfig: resolveRedraftRosterConfig(sport, settings) })
        expect(checked.issues.filter((i) => i.severity === 'error')).toEqual([])
      }
    }, 900_000)

    it('a week counts what the defenders did, at the points on the scoring page', async () => {
      const { recalculateMatchupsForSeasonWeek, scoreRosterForWeek } = await import('@/lib/redraft/scoringEngine')
      const { normalizeNflWeeklyStats } = await import('@/lib/scoring-runtime/nflStatNormalization')
      const { aggregateNcaafWeek } = await import('@/lib/scoring-runtime/ncaafStatNormalization')
      const season = await prisma.redraftSeason.findFirstOrThrow({ where: { leagueId } })
      const rosters = await prisma.redraftRoster.findMany({ where: { leagueId }, include: { players: { where: { droppedAt: null } } }, orderBy: { id: 'asc' } })
      vi.setSystemTime(new Date(Date.UTC(2026, 8, 15, 12)))
      await prisma.redraftRosterPlayer.updateMany({ where: { roster: { seasonId: season.id } }, data: { addedAt: new Date(Date.UTC(2026, 7, 15)) } })

      const { league, settings } = await read(leagueId)
      const rules = settings[`${sport.toLowerCase()}_scoring_config`].rules as Record<string, number>
      /*
       * The provider's raw row for the week, and what it is worth here. A defender: 5 solo tackles, a sack and an interception.
       * A running back: 50 yards, and his own fumble picked back up, which the feed files under the same name as a defender's
       * recovery and which must not pay him for one.
       */
      const raw = (position: string): Record<string, number> => {
        if (sport === 'NFL') {
          if (DEFENDERS.includes(position)) return { idp_tkl_solo: 5, idp_sack: 1, idp_int: 1 }
          return position === 'RB' ? { rush_yd: 50, fum_rec: 1 } : { rec: 0 }
        }
        return DEFENDERS.includes(position) ? { 'defensive.SOLO': 5, 'defensive.SACKS': 1, 'interceptions.INT': 1 } : position === 'RB' ? { 'rushing.YDS': 50 } : { 'receiving.REC': 0 }
      }
      const points = (rule: RegExp) => {
        const found = Object.entries(rules).filter(([key]) => rule.test(key))
        expect(found.map(([key]) => key), `one rule for ${rule}`).toHaveLength(1)
        return found[0]![1]
      }
      const defender = 5 * points(/^idp_(solo_tackle|solo|tackle_solo)$/) + points(/^idp_sack$/) + points(/^idp_(interception|int)$/)
      const back = 50 * points(/^rush(ing)?_(yards|yds)$/)
      expect(defender).toBeGreaterThan(8)

      const played = rosters.flatMap((r) => r.players)
      const line = { playerId: { in: played.map((p) => p.playerId) }, season: league.season!, week: 1 }
      weeks.push(line)
      await prisma.playerWeeklyScore.deleteMany({ where: line })
      await prisma.playerWeeklyScore.createMany({
        data: played.map((p) => ({
          playerId: p.playerId, sport: p.sport, season: league.season!, week: 1, isFinalized: true,
          stats: sport === 'NFL' ? normalizeNflWeeklyStats(raw(p.position)) : aggregateNcaafWeek([raw(p.position)]).stats,
        })),
      })
      await recalculateMatchupsForSeasonWeek(season.id, 1)
      const game = await prisma.redraftMatchup.findFirstOrThrow({ where: { seasonId: season.id, week: 1, homeRosterId: { in: rosters.map((r) => r.id) } } })
      for (const roster of rosters) {
        const starting = roster.players.filter((p) => !/^(BN|BENCH|IR)$/i.test(p.slotType ?? 'BN'))
        const byHand = starting.reduce((sum, p) => sum + (DEFENDERS.includes(p.position) ? defender : p.position === 'RB' ? back : 0), 0)
        expect(byHand).toBeGreaterThan(8 * defender - 0.01)
        expect((await scoreRosterForWeek({ leagueId, rosterId: roster.id, week: 1, seasonYear: league.season! })).points).toBeCloseTo(byHand, 2)
        if (roster.id === game.homeRosterId) expect(Number(game.homeScore)).toBeCloseTo(byHand, 2)
      }
    }, 300_000)

    it('mid-season the page asks first, and a refusal changes neither the lineup nor the preset', async () => {
      await prisma.redraftSeason.updateMany({ where: { leagueId }, data: { status: 'active', currentWeek: 2 } })
      const before = await read(leagueId)
      expect(await pick(leagueId, { rosterPreset: 'beginner' })).toMatchObject({ status: 409, body: { code: 'mid_season_confirmation_required' } })
      expect((await read(leagueId)).slots).toEqual(before.slots)
      expect((await page(leagueId)).config.rosterPreset).toBe('standard')

      expect(await pick(leagueId, { rosterPreset: 'beginner', confirmMidSeasonChange: true })).toMatchObject({ status: 200 })
      expect((await read(leagueId)).slots).toEqual({ ...wanted, DL: 1, LB: 2, DB: 2, IDP_FLEX: 1 })
      expect(await page(leagueId)).toMatchObject({ config: { rosterPreset: 'beginner' }, rosterPreview: { matchesPreset: true } })
    }, 300_000)
  })
})
