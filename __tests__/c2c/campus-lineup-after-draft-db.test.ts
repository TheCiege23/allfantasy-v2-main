// @vitest-environment node
/**
 * A college player drafted on AllFantasy can be started on campus, and his points count: football Campus to Canton,
 * basketball Campus to Canton, and a football Devy league whose college lineup scores.
 *
 * Each league is made by the wizard's own submit and drafted whole by the clock's auto-pick. Then the test does what a
 * manager does on the Team tab: read the roster route, start college players, save through the lineup route, and let the
 * week be scored by the code the score-sync job runs. Only the roster is shortened, through the settings route, so a
 * whole draft stays quick.
 *
 * Drafted college players have no row on the season roster. The campus panel, the save check and the football scorer
 * all looked for them there, so nobody could start one (2026-12-25).
 *
 * Runs only against the disposable local `createleague` database (.github/workflows/create-league-db.yml).
 */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const enabled = process.env.RUN_CAMPUS_LINEUP_DB === '1'
if (enabled) {
  for (const name of ['DATABASE_URL', 'DIRECT_URL'] as const) {
    const target = new URL(process.env[name] ?? 'http://invalid')
    if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/createleague') {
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
vi.mock('@/lib/meta-capi', async (load) => ({ ...(await load<Record<string, unknown>>()), trackMetaServerEvent: async () => ({ ok: true, skipped: true }) }))
vi.mock('@/lib/draft-notifications', async (load) =>
  Object.fromEntries(Object.keys(await load<Record<string, unknown>>()).map((name) => [name, vi.fn(async () => undefined)])),
)
vi.mock('@/lib/draft-room/postDraftPickChatEvent', () => ({ postDraftPickChatEvent: vi.fn(async () => undefined) }))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({
  dispatchNotification: vi.fn(async (p: { userIds: string[] }) => ({ requested: p.userIds.length, suppressed: 0, delivered: p.userIds.length, failed: 0 })),
}))
vi.mock('@/lib/roster-engine/RosterEngineRegistry', async () => (await import('../dynasty-sim/rosterRegistryEsm')).buildEsmRosterRegistryModule())

type Obj = Record<string, any>
type Slots = Record<string, number>
type Panel = import('@/lib/c2c/campusLineupView').CampusLineupView

/** Monday, before the week's college games. NBA week 3 is November 3 to 9; the football rows below make this NFL week 9. */
const SAVE_AT = new Date('2026-11-02T15:00:00Z')
const AFTER_GAMES = new Date('2026-11-08T12:00:00Z')
const LATER = new Date('2030-01-01T00:00:00Z')
const SEASON = 2026
const NFL_WEEK = 9
const CFB_WEEK = 10
const NBA_WEEK = 3
/** The fewest the wizard offers. */
const TEAMS = 8

describe.runIf(enabled)('college players drafted on AllFantasy start on campus and score', () => {
  let prisma: typeof import('@/lib/prisma').prisma
  let wizard: typeof import('@/components/create-league-v2/CreateLeagueWizard')
  let submitCreateLeagueV2: typeof import('@/lib/create-league-v2/submit').submitCreateLeagueV2
  let defaults: typeof import('@/lib/create-league-v2/state').DEFAULT_V2_STATE
  let order: typeof import('@/lib/draft-room/currentDraftSession').CURRENT_DRAFT_SESSION_ORDER
  let rosterSettings: typeof import('@/app/api/commissioner/leagues/[leagueId]/roster-settings/route')
  let rosterRoute: typeof import('@/app/api/league/roster/route')
  let saveRoute: typeof import('@/app/api/leagues/roster/save/route')
  const tag = randomUUID().slice(0, 8)
  const numericTag = Number(BigInt(`0x${randomUUID().replaceAll('-', '').slice(0, 8)}`))

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: SAVE_AT })
    ;({ prisma } = await import('@/lib/prisma'))
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    wizard = await import('@/components/create-league-v2/CreateLeagueWizard')
    ;({ submitCreateLeagueV2 } = await import('@/lib/create-league-v2/submit'))
    ;({ DEFAULT_V2_STATE: defaults } = await import('@/lib/create-league-v2/state'))
    ;({ CURRENT_DRAFT_SESSION_ORDER: order } = await import('@/lib/draft-room/currentDraftSession'))
    rosterSettings = await import('@/app/api/commissioner/leagues/[leagueId]/roster-settings/route')
    rosterRoute = await import('@/app/api/league/roster/route')
    saveRoute = await import('@/app/api/leagues/roster/save/route')
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Campus lineup' }, update: {} })
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = typeof input === 'string' ? input : input instanceof URL ? input.pathname : new URL(input.url).pathname
      if (path !== '/api/leagues') throw new Error(`unexpected request in test: ${path}`)
      return postCreateLeague(new Request('http://127.0.0.1/api/leagues', init))
    })
  }, 1_200_000)

  afterAll(async () => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
  })

  /** A league from the wizard with a short roster: these seats, and nothing else to draft. */
  async function createLeague(concept: 'devy' | 'c2c', sport: 'NFL' | 'NBA', seats: Slots) {
    const key = randomUUID().slice(0, 8)
    const user = await prisma.appUser.create({ data: { email: `campus-${key}@createleague.invalid`, username: `campus-${key}` } })
    session.user = { id: user.id, email: user.email! }
    let state = { ...defaults, ...wizard.nextStateForSport(defaults, sport as never) }
    state = { ...state, ...wizard.nextStateForLeagueType(state, concept as never), leagueTypeTouched: true, name: `Campus ${sport} ${concept} ${key}`, nameTouched: true, draftScheduleLater: true, teamCount: TEAMS }
    state = { ...state, dynasty: { ...state.dynasty, mergedCollegeDraft: true } }
    const created = await submitCreateLeagueV2(state)
    expect(created, JSON.stringify(created)).toMatchObject({ ok: true })
    const leagueId = (created as { leagueId: string }).leagueId
    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
    const saved = (league.settings as Obj)[`${sport.toLowerCase()}_roster_config`].slots as Slots
    const slots = Object.fromEntries(Object.keys(saved).map((slot) => [slot, seats[slot] ?? 0]))
    const res = await rosterSettings.PUT(new Request('http://127.0.0.1/x', { method: 'PUT', body: JSON.stringify({ templateKey: 'custom', slots }) }) as never, { params: Promise.resolve({ leagueId }) })
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200)
    expect(league.season).toBe(SEASON)
    return leagueId
  }

  /** Every pick by the clock's own auto-pick. */
  async function autoDraft(leagueId: string) {
    const { startDraftSession, buildSessionSnapshot } = await import('@/lib/live-draft-engine/DraftSessionService')
    const { submitBestAvailableAutopickForExpiredTimer } = await import('@/lib/live-draft-engine/autopickBestAvailableSubmit')
    const draft = await prisma.draftSession.findFirstOrThrow({ where: { leagueId }, orderBy: order })
    const started = await startDraftSession(leagueId)
    expect(started.ok, JSON.stringify(started)).toBe(true)
    for (let overall = 1; overall <= draft.rounds * draft.teamCount; overall++) {
      const current = (await buildSessionSnapshot(leagueId, new Date(), null, { skipRepair: true }))?.currentPick
      const auto = await submitBestAvailableAutopickForExpiredTimer(leagueId, current!.rosterId, overall)
      expect(auto.ok, JSON.stringify({ overall, round: current!.round, auto })).toBe(true)
    }
    expect((await prisma.draftSession.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe('completed')
  }

  /** The signed-in manager's own team, with the week being played. */
  async function myTeam(leagueId: string, week: number) {
    const mine = await prisma.roster.findFirstOrThrow({ where: { leagueId, platformUserId: session.user!.id } })
    const season = await prisma.redraftSeason.findFirstOrThrow({ where: { leagueId } })
    expect(season.season).toBe(SEASON)
    await prisma.redraftSeason.update({ where: { id: season.id }, data: { currentWeek: week } })
    const drafted = await prisma.draftPick.findMany({ where: { session: { leagueId }, rosterId: mine.id, assetType: { in: ['c2c_college', 'devy_pick'] } }, orderBy: { overall: 'asc' } })
    return { rosterId: mine.id, redraftRosterId: mine.redraftRosterId!, seasonId: season.id, drafted }
  }

  /** What the Team tab loads. */
  async function openTeamTab(leagueId: string) {
    const res = await rosterRoute.GET(new NextRequest(`http://127.0.0.1/api/league/roster?leagueId=${leagueId}`))
    const body = (await res.json()) as Obj
    expect(res.status, JSON.stringify(body).slice(0, 400)).toBe(200)
    return body as Obj & { campus: Panel | null }
  }

  /** What the Team tab posts when a college player is started or sat: the lineup it shows, and the campus list. */
  async function saveCampus(leagueId: string, rosterId: string, tab: Obj, campus: string[], week: number) {
    const { buildLineupListsFromPlayerData } = await import('@/lib/league/lineup-swap')
    const { buildLineupSaveRoster } = await import('@/app/league/[leagueId]/tabs/team-tab-roster-helpers')
    const { buildDisplayPlayerMap } = await import('@/lib/player-data/adapters/redraftDisplayPlayers')
    const lists = buildLineupListsFromPlayerData(tab.roster, tab.starterSlots.length)
    const roster = { ...buildLineupSaveRoster(lists, buildDisplayPlayerMap(null, tab.unifiedRoster), tab.roster), campus }
    const res = await saveRoute.POST(new NextRequest('http://127.0.0.1/api/leagues/roster/save', { method: 'POST', body: JSON.stringify({ leagueId, rosterId, week, roster }) }))
    return { status: res.status, body: (await res.json()) as Obj }
  }

  /** Taps "start" down the panel's list until the seats are full. */
  async function startEveryoneWhoFits(panel: Panel): Promise<string[]> {
    const { campusToggles } = await import('@/lib/c2c/campusLineup')
    const on: string[] = []
    for (const player of panel.players) {
      if (campusToggles(panel.seats, on, panel.players, panel.sport).find((t) => t.playerId === player.id)?.canStart) on.push(player.id)
    }
    return on
  }

  /** A trade sends a campus starter to another team: that team can start him, and nobody's pro roster changes size. */
  async function tradeAway(leagueId: string, rosterId: string, playerId: string) {
    const { applyTradeAssetsInTransaction } = await import('@/lib/league-trade-engine/tradeProcessor')
    const { loadCampusLineupView } = await import('@/lib/c2c/campusLineupView')
    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
    const partner = await prisma.roster.findFirstOrThrow({ where: { leagueId, id: { not: rosterId }, redraftRosterId: { not: null } } })
    const look = async (id: string) => {
      const roster = await prisma.roster.findUniqueOrThrow({ where: { id } })
      const panel = (await loadCampusLineupView(prisma, { league, playerData: roster.playerData, redraftRosterId: roster.redraftRosterId }))!
      const pros = await prisma.redraftRosterPlayer.findMany({ where: { rosterId: roster.redraftRosterId!, droppedAt: null }, select: { playerId: true }, orderBy: { playerId: 'asc' } })
      return { college: panel.players.map((p) => p.id), starters: panel.starterIds, bench: ((roster.playerData as Obj).lineup_sections.bench as unknown[]).length, pros: pros.map((p) => p.playerId) }
    }
    const before = { mine: await look(rosterId), theirs: await look(partner.id) }
    expect(before.mine.starters).toContain(playerId)
    await prisma.$transaction((tx) => applyTradeAssetsInTransaction(tx, {
      leagueId, proposerRosterId: rosterId, receiverRosterId: partner.id,
      assets: [{ fromRosterId: rosterId, toRosterId: partner.id, itemType: 'player', itemReference: playerId }],
    }), { timeout: 60_000 })
    const gone = (ids: string[]) => ids.filter((id) => id !== playerId)
    expect(await look(rosterId)).toEqual({ ...before.mine, college: gone(before.mine.college), starters: gone(before.mine.starters) })
    expect(await look(partner.id)).toEqual({ ...before.theirs, college: [...before.theirs.college, playerId] })
  }

  /** The league's second season: the team is on its new roster, and a saved lineup changes that season only. */
  async function secondSeason(leagueId: string, team: { rosterId: string; redraftRosterId: string; seasonId: string }) {
    const { startDynastyNewSeason } = await import('@/lib/redraft/offseason/startDynastyNewSeason')
    const { persistRosterLineupWithEngine } = await import('@/lib/roster-lineup-engine/lineupService')
    const { loadCampusLineupView } = await import('@/lib/c2c/campusLineupView')
    const rows = (rosterId: string) => prisma.redraftRosterPlayer.findMany({ where: { rosterId, droppedAt: null }, select: { playerId: true, slotType: true }, orderBy: { playerId: 'asc' } })
    await prisma.redraftSeason.update({ where: { id: team.seasonId }, data: { status: 'complete' } })
    await prisma.league.update({ where: { id: leagueId }, data: { lifecycleState: 'offseason' } })
    const started = await startDynastyNewSeason(leagueId, session.user!.id, { skipRookieDraft: true })
    expect(started, JSON.stringify(started)).toMatchObject({ ok: true })
    const mine = await prisma.roster.findUniqueOrThrow({ where: { id: team.rosterId }, include: { redraftRoster: { include: { season: true } } } })
    expect(mine.redraftRoster!.season.season, 'the team is on its new season\'s roster').toBe(SEASON + 1)
    const players = (await rows(team.redraftRosterId)).map((r) => r.playerId)
    expect((await rows(mine.redraftRosterId!)).map((r) => r.playerId)).toEqual(players)

    // Everyone sits in both seasons, so a save that starts them shows which season it wrote to.
    await prisma.redraftRosterPlayer.updateMany({ where: { rosterId: { in: [team.redraftRosterId, mine.redraftRosterId!] } }, data: { slotType: 'bench' } })
    const saved = await persistRosterLineupWithEngine({ leagueId, rosterId: team.rosterId, actorUserId: session.user!.id, nextPlayerData: mine.playerData as Obj, season: SEASON + 1, week: 1, source: 'commissioner_override', skipLockCheck: true })
    expect(saved, JSON.stringify(saved)).toMatchObject({ ok: true })
    expect((await rows(mine.redraftRosterId!)).filter((r) => r.slotType !== 'bench').length, 'the new season has the saved starters').toBeGreaterThan(0)
    expect((await rows(team.redraftRosterId)).filter((r) => r.slotType !== 'bench'), 'last season is untouched').toEqual([])
    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
    const panel = await loadCampusLineupView(prisma, { league, playerData: mine.playerData, redraftRosterId: mine.redraftRosterId })
    expect(panel!.players.length, 'the college players come along').toBeGreaterThan(0)
  }

  const forgetStoredPlayerLists = () => prisma.sportsDataCache.deleteMany({ where: { cacheKey: { startsWith: 'api:' } } })

  // ── Football ──────────────────────────────────────────────────────────────────────────────────────────

  /**
   * NFL players; college football players as the import job stores them (their own id, CFBD's id beside it) with the CFBD
   * player pool the kickoff lock reads; and one NFL week with the college Saturday inside it.
   */
  async function seedFootball() {
    await prisma.devyPlayer.deleteMany({ where: { sport: 'NCAAF' } })
    await prisma.sportsGame.deleteMany({ where: { sport: { in: ['NFL', 'NCAAF'] } } })
    const pros = Object.entries({ QB: 20, RB: 30, WR: 30, TE: 20 }).flatMap(([position, count]) => Array.from({ length: count }, (_, i) => ({ id: `campus-${tag}-${position.toLowerCase()}-${i}`, name: `Pro ${tag} ${position} ${i}`, position })))
    await prisma.sportsPlayer.createMany({ data: pros.map((p) => ({ id: p.id, sport: 'NFL', externalId: p.id, sleeperId: p.id, name: p.name, position: p.position, team: 'KC', source: 'simulation', status: 'ACTIVE', fetchedAt: SAVE_AT, expiresAt: LATER })) as never })
    let n = 0
    const college = Object.entries({ QB: 20, RB: 30, WR: 30, TE: 20 }).flatMap(([position, count]) => Array.from({ length: count }, (_, i) => {
      const name = `College ${tag} ${position} ${i}`
      return { name, normalizedName: name.toLowerCase(), position, school: i % 2 ? 'Alabama' : 'Georgia', sport: 'NCAAF', devyValue: 500 - i, cfbdId: String(numericTag + n++) }
    }))
    await prisma.devyPlayer.createMany({ data: college })
    await prisma.sportsPlayer.createMany({ data: college.map((p) => ({ sport: 'NCAAF', externalId: p.cfbdId, name: p.name, position: p.position, team: p.school, college: p.school, source: 'cfbd', status: 'ACTIVE', fetchedAt: SAVE_AT, expiresAt: LATER })) as never })
    await forgetStoredPlayerLists()
    const game = (sport: string, source: string, week: number, homeTeam: string, awayTeam: string, startTime: string) =>
      ({ sport, source, externalId: `${tag}-${sport}-${homeTeam}`, season: SEASON, seasonType: 'regular', week, homeTeam, awayTeam, startTime: new Date(startTime), status: 'scheduled', fetchedAt: SAVE_AT, expiresAt: LATER })
    await prisma.sportsGame.createMany({ data: [
      game('NFL', 'thesportsdb', NFL_WEEK, 'KC', 'BUF', '2026-11-08T18:00:00Z'),
      game('NCAAF', 'cfbd', CFB_WEEK, 'Alabama', 'LSU', '2026-11-07T20:00:00Z'),
      game('NCAAF', 'cfbd', CFB_WEEK, 'Georgia', 'Florida', '2026-11-07T17:00:00Z'),
    ] })
  }

  /** Saturday's box score for every college player on the team: 100 rushing yards and a touchdown, 16 points. */
  async function playSaturday(collegeIds: string[]) {
    const players = await prisma.devyPlayer.findMany({ where: { id: { in: collegeIds } }, select: { cfbdId: true } })
    // Both football leagues draft from one pool, so a player can already have his line.
    await prisma.playerGameStat.createMany({ skipDuplicates: true, data: players.map((p) => ({ playerId: p.cfbdId!, gameId: `${tag}-saturday`, season: SEASON, weekOrRound: CFB_WEEK, sportType: 'NCAAF', source: 'cfbd', statPayload: {}, normalizedStatMap: { 'rushing.YDS': 100, 'rushing.TD': 1 } })) })
  }
  const FOOTBALL_LINE = 16

  describe('football', () => {
    beforeAll(seedFootball, 900_000)

    it.each([
      ['c2c', { QB: 1, RB: 1, WR: 1, BN: 1, C2C_BN: 4 }],
      ['devy', { QB: 1, RB: 1, WR: 1, BN: 1, DEVY: 4 }],
    ] as const)('%s: panel, save, and the college week', async (concept, seats) => {
      const { runCampusSeasonTick } = await import('@/lib/c2c/campusSeason/runCampusSeason')
      const leagueId = await createLeague(concept, 'NFL', seats)
      await autoDraft(leagueId)
      const team = await myTeam(leagueId, NFL_WEEK)
      expect(team.drafted).toHaveLength(4)

      const tab = await openTeamTab(leagueId)
      expect(tab.campus, 'the panel shows').not.toBeNull()
      expect(tab.campus!.cfbWeeks).toEqual([CFB_WEEK])
      expect(tab.campus!.players.map((p) => p.name).sort(), 'the panel lists the college players this team drafted').toEqual(team.drafted.map((p) => p.playerName).sort())

      const starters = await startEveryoneWhoFits(tab.campus!)
      expect(starters.length).toBeGreaterThan(0)
      const saved = await saveCampus(leagueId, team.rosterId, tab, starters, NFL_WEEK)
      expect(saved, JSON.stringify(saved)).toMatchObject({ status: 200 })
      expect((await openTeamTab(leagueId)).campus!.starterIds.sort()).toEqual([...starters].sort())

      // The college season is scheduled before kickoff and scored after it, by the score-sync job's own tick.
      expect(await runCampusSeasonTick(leagueId, { now: SAVE_AT })).toMatchObject({ status: 'ok', created: true })
      await playSaturday(team.drafted.map((p) => p.playerId!))
      expect(await runCampusSeasonTick(leagueId, { now: AFTER_GAMES })).toMatchObject({ status: 'ok', weeksScored: [CFB_WEEK] })
      const matchup = await prisma.c2CCampusMatchup.findFirstOrThrow({ where: { campusSeason: { leagueId }, week: CFB_WEEK, OR: [{ homeRosterId: team.redraftRosterId }, { awayRosterId: team.redraftRosterId }] } })
      const mine = matchup.homeRosterId === team.redraftRosterId ? matchup.homeScore : matchup.awayScore
      expect(mine, 'the college matchup counts the campus starters').toBe(starters.length * FOOTBALL_LINE)

      if (concept === 'c2c') {
        // The commissioner's other option: one combined score. No pro has played, so it is the campus lineup's.
        const { updateMatchupScores } = await import('@/lib/redraft/scoringEngine')
        await prisma.c2CLeagueConfig.update({ where: { leagueId }, data: { standingsModel: 'unified' } })
        const game = await prisma.redraftMatchup.findFirstOrThrow({ where: { seasonId: team.seasonId, week: NFL_WEEK, awayRosterId: { not: null }, OR: [{ homeRosterId: team.redraftRosterId }, { awayRosterId: team.redraftRosterId }] } })
        await updateMatchupScores(game.id)
        const scored = await prisma.redraftMatchup.findUniqueOrThrow({ where: { id: game.id } })
        expect(game.homeRosterId === team.redraftRosterId ? scored.homeScore : scored.awayScore, 'the combined matchup counts them too').toBe(starters.length * FOOTBALL_LINE)
      }
      await tradeAway(leagueId, team.rosterId, starters[0]!)
      await secondSeason(leagueId, team)
    }, 1_800_000)
  })

  // ── Basketball ────────────────────────────────────────────────────────────────────────────────────────

  const SCHOOLS = 16
  const PER_SCHOOL = 12
  const espnTeam = (s: number) => String(numericTag + 9000 + s)
  const riTeam = (s: number) => String(numericTag + 90_000 + s)

  /**
   * NBA players; college basketball players through the import job's own writers (ESPN rosters, read into the pool);
   * and one college game for every school on November 5, in NBA week 3.
   */
  async function seedBasketball() {
    const { currentNcaabSeasonYear, makeEspnNcaabRosterSnapshot, storeEspnNcaabRosterSnapshot } = await import('@/lib/espn/ncaabRosterSnapshot')
    const { materializeNcaabRosterPool } = await import('@/lib/devy/ncaabRosterPool')
    const { scheduleKeyPrefix } = await import('@/lib/sports-data/riScheduleCache')
    await prisma.devyRights.deleteMany({ where: { league: { sport: 'NBA' } } })
    await prisma.devyPlayer.deleteMany({ where: { sport: 'NCAAB' } })
    await prisma.sportsDataCache.deleteMany({ where: { OR: ['espn:ncaab:', 'cbbd:', 'devy:ncaab:', 'espn:pro:', 'NCAAB:rischedule:', 'c2c:nba:games:'].map((key) => ({ cacheKey: { startsWith: key } })) } })
    const pros = ['PG', 'SG', 'SF', 'PF', 'C'].flatMap((position) => Array.from({ length: 20 }, (_, i) => ({ id: `campus-${tag}-nba-${position}-${i}`, name: `Pro ${tag} ${position} ${i}`, position })))
    await prisma.sportsPlayer.createMany({ data: pros.map((p) => ({ id: p.id, sport: 'NBA', externalId: p.id, name: p.name, position: p.position, team: 'BOS', source: 'simulation', status: 'ACTIVE', fetchedAt: SAVE_AT, expiresAt: LATER })) as never })
    await forgetStoredPlayerLists()
    for (let s = 0; s < SCHOOLS; s++) {
      const snapshot = makeEspnNcaabRosterSnapshot({
        seasonYear: currentNcaabSeasonYear(SAVE_AT), teamId: espnTeam(s), school: `School ${tag} ${s}`, now: SAVE_AT,
        athletes: Array.from({ length: PER_SCHOOL }, (_, i) => ({ id: String(numericTag + s * 100 + i), fullName: `College ${tag} ${s}-${i}`, jersey: String(i), position: ['G', 'F', 'C'][i % 3]!, classYear: (i % 4) + 1, headshotUrl: null })),
      })
      await storeEspnNcaabRosterSnapshot(prisma, snapshot!)
    }
    let made = 0
    for (let run = 0; run < 5 && made < SCHOOLS * PER_SCHOOL; run++) made += (await materializeNcaabRosterPool(prisma, { now: SAVE_AT, deadlineAt: SAVE_AT.getTime() + 60_000 })).created
    expect(made).toBe(SCHOOLS * PER_SCHOOL)

    await prisma.teamProviderIdentity.createMany({ data: Array.from({ length: SCHOOLS }, (_, s) => [
      { teamId: `${tag}-school-${s}`, sportKey: 'NCAAB', provider: 'espn', providerTeamId: espnTeam(s) },
      { teamId: `${tag}-school-${s}`, sportKey: 'NCAAB', provider: 'rolling_insights', providerTeamId: riTeam(s) },
    ]).flat() })
    const prefix = scheduleKeyPrefix('NCAAB', SEASON)
    await prisma.sportsDataCache.create({ data: { cacheKey: `${prefix}meta`, expiresAt: LATER, data: { firstDay: '2026-11-01', lastDay: '2027-03-07' } } })
    await storeSchedule('scheduled')
  }
  const games = (status: string) => Array.from({ length: SCHOOLS / 2 }, (_, g) => ({
    gameId: `${tag}-game-${g}`, day: '2026-11-05', startTime: '2026-11-05T23:00:00Z', status, seasonType: 'regular', eventName: null, replacedBy: null, homeTeamId: riTeam(g * 2), awayTeamId: riTeam(g * 2 + 1),
  }))
  async function storeSchedule(status: string) {
    const { scheduleKeyPrefix } = await import('@/lib/sports-data/riScheduleCache')
    const cacheKey = `${scheduleKeyPrefix('NCAAB', SEASON)}2026-11-05`
    await prisma.sportsDataCache.upsert({ where: { cacheKey }, create: { cacheKey, expiresAt: LATER, data: { games: games(status) } }, update: { data: { games: games(status) } } })
  }
  const BASKETBALL_LINE = { pts: 20, reb: 5, ast: 4, to: 1, stl: 1, blk: 1, threes: 2 }
  /** Every school's game is final, with the same line for every player on both teams. */
  async function playThursday() {
    const { nbaCampusGameMappingKey } = await import('@/lib/c2c/refreshNbaCampusWeek')
    const { ESPN_COLLEGE_BOX_KEY_PREFIX } = await import('@/lib/espn/ingestNcaabCollegeBoxes')
    await storeSchedule('final')
    const event = (g: number) => String(numericTag + 900_000 + g)
    await prisma.sportsDataCache.create({ data: { cacheKey: nbaCampusGameMappingKey(SEASON, NBA_WEEK), expiresAt: LATER, data: { season: SEASON, week: NBA_WEEK, mappings: games('final').map((g, i) => ({ gameId: g.gameId, eventId: event(i), day: g.day, homeTeamId: g.homeTeamId, awayTeamId: g.awayTeamId })) } } })
    await prisma.sportsDataCache.createMany({ data: games('final').map((_, g) => ({
      cacheKey: `${ESPN_COLLEGE_BOX_KEY_PREFIX}${event(g)}`, expiresAt: LATER,
      data: { eventId: event(g), status: 'final', complete: true, rejected: 0, players: [g * 2, g * 2 + 1].flatMap((s) => Array.from({ length: PER_SCHOOL }, (_, i) => ({ espnId: String(numericTag + s * 100 + i), teamId: espnTeam(s), didNotPlay: false, stats: BASKETBALL_LINE }))) },
    })) })
  }

  describe('basketball', () => {
    beforeAll(seedBasketball, 900_000)

    it('c2c: panel, save, and the combined week', async () => {
      const { buildLeagueStatScorer, updateMatchupScores } = await import('@/lib/redraft/scoringEngine')
      const leagueId = await createLeague('c2c', 'NBA', { PG: 1, C: 1, UTIL: 1, BN: 1, C2C_BN: 4 })
      await autoDraft(leagueId)
      const team = await myTeam(leagueId, NBA_WEEK)
      expect(team.drafted).toHaveLength(4)

      const tab = await openTeamTab(leagueId)
      expect(tab.campus, 'the panel shows').not.toBeNull()
      expect(tab.campus!.players.map((p) => p.name).sort(), 'the panel lists the college players this team drafted').toEqual(team.drafted.map((p) => p.playerName).sort())

      const starters = await startEveryoneWhoFits(tab.campus!)
      expect(starters.length).toBeGreaterThan(0)
      const saved = await saveCampus(leagueId, team.rosterId, tab, starters, NBA_WEEK)
      expect(saved, JSON.stringify(saved)).toMatchObject({ status: 200 })
      expect((await openTeamTab(leagueId)).campus!.starterIds.sort()).toEqual([...starters].sort())

      await playThursday()
      vi.setSystemTime(AFTER_GAMES)
      try {
        const away = await prisma.redraftRoster.findFirstOrThrow({ where: { seasonId: team.seasonId, id: { not: team.redraftRosterId } } })
        const matchup = await prisma.redraftMatchup.create({ data: { leagueId, seasonId: team.seasonId, week: NBA_WEEK, homeRosterId: team.redraftRosterId, awayRosterId: away.id } })
        await updateMatchupScores(matchup.id)
        const line = buildLeagueStatScorer({ sport: 'NCAAB', settings: null })!(BASKETBALL_LINE, 'G')
        expect(line).toBeGreaterThan(0)
        // Nobody's pro lineup has played, so the whole score is the campus lineup's.
        expect((await prisma.redraftMatchup.findUniqueOrThrow({ where: { id: matchup.id } })).homeScore, 'the matchup counts the campus starters').toBeCloseTo(starters.length * line, 1)
      } finally {
        vi.setSystemTime(SAVE_AT)
      }
      await tradeAway(leagueId, team.rosterId, starters[0]!)
    }, 1_800_000)
  })
})
