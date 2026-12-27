// @vitest-environment node
/**
 * A Devy or Campus to Canton startup AUCTION, against PostgreSQL: no team can leave it with more pros than pro spots,
 * or more college players than college seats. A snake draft keeps the two apart by round; an auction has no rounds, so
 * the auction itself has to.
 *
 *   merged    one auction sells both kinds: the engine refuses the player who would put a team over either side, and an
 *             auction nobody attends still fills both sides exactly
 *   separate  the pro auction sells pros only, and the college draft opens when it ends
 *
 * A split dynasty startup is the other league with a second draft, and its rookie draft opens the same way.
 *
 * Seats are counted by hand from the roster the league SAVED. Nothing is mocked except who is signed in and the
 * outbound notifications: the wizard's own submit creates the league, and the engine a manager's bid uses sells it.
 *
 * Runs only against the disposable local `createleague` database (.github/workflows/create-league-db.yml).
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const enabled = process.env.RUN_STARTUP_AUCTION_SEATS_DB === '1'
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
type Concept = 'devy' | 'c2c'
type Player = { playerId: string; playerName: string; position: string; team: string }

/** The fewest the wizard offers. */
const TEAMS = 8
/** Small, so the teams nobody runs do not raise each other a dollar at a time to a star's price. */
const BUDGET = 30

/**
 * `finish` is how an auction nobody attends gets to its end: the clock job's own tick, or the "finish it now" runner.
 * Both choose players for a team by themselves, so both have to keep to its two sides.
 */
const LEAGUES = [
  ['football Devy', { concept: 'devy', sport: 'NFL', finish: 'clock' }],
  ['football C2C', { concept: 'c2c', sport: 'NFL', finish: 'now' }],
  ['basketball Devy', { concept: 'devy', sport: 'NBA', finish: 'now' }],
  ['basketball C2C', { concept: 'c2c', sport: 'NBA', finish: 'clock' }],
] as const

/** Short rosters: five pro spots, and two devy seats or three campus ones. The counts differ so a swapped side shows. */
const SLOTS: Record<string, Slots> = {
  'NFL devy': { QB: 1, RB: 1, WR: 1, FLEX: 1, BN: 1, DEVY: 2 },
  'NFL c2c': { QB: 1, RB: 1, WR: 1, FLEX: 1, BN: 1, C2C_QB: 1, C2C_FLEX: 1, C2C_BN: 1 },
  'NBA devy': { PG: 1, C: 1, UTIL: 1, BN: 2, DEVY: 2 },
  'NBA c2c': { PG: 1, C: 1, UTIL: 1, BN: 2, C2C_G: 1, C2C_UTIL: 1, C2C_BN: 1 },
}

/** The seats of a saved roster, counted by hand: injured reserve and taxi are never drafted into. */
function seatsOf(slots: Slots) {
  let pro = 0
  let college = 0
  for (const [slot, count] of Object.entries(slots)) {
    if (/^(IR|IL|TAXI)$/.test(slot)) continue
    if (/^(DEVY|CAMPUS|COLLEGE|C2C_.+)$/.test(slot)) college += count
    else pro += count
  }
  return { pro, college }
}

describe.runIf(enabled)('a Devy or C2C startup auction fills each side of the roster and no more', () => {
  let prisma: typeof import('@/lib/prisma').prisma
  let wizard: typeof import('@/components/create-league-v2/CreateLeagueWizard')
  let submitCreateLeagueV2: typeof import('@/lib/create-league-v2/submit').submitCreateLeagueV2
  let defaults: typeof import('@/lib/create-league-v2/state').DEFAULT_V2_STATE
  let order: typeof import('@/lib/draft-room/currentDraftSession').CURRENT_DRAFT_SESSION_ORDER
  let engine: typeof import('@/lib/live-draft-engine/auction/AuctionEngine')
  let automation: typeof import('@/lib/live-draft-engine/auction/AuctionAutomationService')
  let sessions: typeof import('@/lib/live-draft-engine/DraftSessionService')
  const tag = randomUUID().slice(0, 8)
  /** Every player in the test, by the sport of the league that drafts him. */
  const pros: Record<string, Player[]> = {}
  const colleges: Record<string, Player[]> = {}
  const isCollege = (playerName: string) => playerName.startsWith(`College ${tag} `)

  beforeAll(async () => {
    ;({ prisma } = await import('@/lib/prisma'))
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    wizard = await import('@/components/create-league-v2/CreateLeagueWizard')
    ;({ submitCreateLeagueV2 } = await import('@/lib/create-league-v2/submit'))
    ;({ DEFAULT_V2_STATE: defaults } = await import('@/lib/create-league-v2/state'))
    ;({ CURRENT_DRAFT_SESSION_ORDER: order } = await import('@/lib/draft-room/currentDraftSession'))
    engine = await import('@/lib/live-draft-engine/auction/AuctionEngine')
    automation = await import('@/lib/live-draft-engine/auction/AuctionAutomationService')
    sessions = await import('@/lib/live-draft-engine/DraftSessionService')
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Startup auction seats' }, update: {} })
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = typeof input === 'string' ? input : input instanceof URL ? input.pathname : new URL(input.url).pathname
      if (path !== '/api/leagues') throw new Error(`unexpected request in test: ${path}`)
      return postCreateLeague(new Request('http://127.0.0.1/api/leagues', init))
    })
    await seedPlayers()
  }, 1_200_000)

  afterAll(async () => {
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
  })

  /** Pros the way the player table holds them, college players through the import jobs' own shapes and writers. */
  async function seedPlayers() {
    const now = new Date()
    const later = new Date('2030-01-01T00:00:00Z')
    await prisma.devyRights.deleteMany({})
    await prisma.devyPlayer.deleteMany({ where: { sport: { in: ['NCAAF', 'NCAAB'] } } })
    await prisma.sportsDataCache.deleteMany({ where: { cacheKey: { startsWith: 'espn:ncaab:roster:' } } })
    const make = (sport: string, team: string, counts: Record<string, number>) =>
      Object.entries(counts).flatMap(([position, count]) => Array.from({ length: count }, (_, i): Player => {
        const id = `seat-${tag}-${sport}-${position}-${i}`.toLowerCase()
        return { playerId: id, playerName: `Pro ${tag} ${position} ${i}`, position, team }
      }))
    pros.NFL = make('NFL', 'KC', { QB: 20, RB: 25, WR: 30, TE: 15 })
    pros.NBA = make('NBA', 'BOS', { PG: 20, SG: 20, SF: 20, PF: 20, C: 20 })
    for (const sport of ['NFL', 'NBA']) {
      await prisma.sportsPlayer.createMany({
        data: pros[sport]!.map((p) => ({ id: p.playerId, sport, externalId: p.playerId, sleeperId: p.playerId, name: p.playerName, position: p.position, team: p.team, source: 'simulation', status: 'ACTIVE', fetchedAt: now, expiresAt: later })) as never,
      })
    }

    await prisma.devyPlayer.createMany({
      data: Object.entries({ QB: 10, RB: 15, WR: 20, TE: 10 }).flatMap(([position, count]) => Array.from({ length: count }, (_, i) => {
        const name = `College ${tag} ${position} ${i}`
        return { name, normalizedName: name.toLowerCase(), position, school: 'Alabama', sport: 'NCAAF', devyValue: 500 - i }
      })),
    })
    const { currentNcaabSeasonYear, makeEspnNcaabRosterSnapshot, storeEspnNcaabRosterSnapshot } = await import('@/lib/espn/ncaabRosterSnapshot')
    const { materializeNcaabRosterPool } = await import('@/lib/devy/ncaabRosterPool')
    const base = Number(BigInt(`0x${randomUUID().replaceAll('-', '').slice(0, 9)}`))
    for (const [s, school] of ['Alpha State', 'Beta Tech', 'Gamma College', 'Delta University'].entries()) {
      const athletes = Array.from({ length: 14 }, (_, i) => ({
        id: String(base + s * 100 + i), fullName: `College ${tag} ${s}-${i}`, jersey: String(i), position: ['G', 'F', 'C'][i % 3]!, classYear: (i % 4) + 1, headshotUrl: null,
      }))
      const snapshot = makeEspnNcaabRosterSnapshot({ seasonYear: currentNcaabSeasonYear(now), teamId: String(base + 9000 + s), school, athletes, now })
      expect(snapshot, school).not.toBeNull()
      await storeEspnNcaabRosterSnapshot(prisma, snapshot!)
    }
    await materializeNcaabRosterPool(prisma, { now, deadlineAt: Date.now() + 60_000 })
    for (const [sport, college] of [['NFL', 'NCAAF'], ['NBA', 'NCAAB']] as const) {
      const rows = await prisma.devyPlayer.findMany({ where: { sport: college }, orderBy: { name: 'asc' } })
      colleges[sport] = rows.map((r) => ({ playerId: r.id, playerName: r.name, position: r.position, team: r.school }))
      expect(colleges[sport]!.length, `${college} players`).toBe(sport === 'NFL' ? 55 : 56)
    }
  }

  /** A league with an auction startup, from the wizard. */
  async function fromWizard(concept: Concept | 'dynasty', sport: string, dynasty: Partial<typeof defaults.dynasty>) {
    const key = randomUUID().slice(0, 8)
    const user = await prisma.appUser.create({ data: { email: `seats-${key}@createleague.invalid`, username: `seats-${key}` } })
    session.user = { id: user.id, email: user.email! }
    let state = { ...defaults, ...wizard.nextStateForSport(defaults, sport as never) }
    state = {
      ...state, ...wizard.nextStateForLeagueType(state, concept as never), leagueTypeTouched: true, name: `${sport} ${concept} ${key}`,
      nameTouched: true, draftScheduleLater: true, draftType: 'auction' as never, teamCount: TEAMS,
    }
    state = { ...state, dynasty: { ...state.dynasty, ...dynasty } }
    const created = await submitCreateLeagueV2(state)
    expect(created, JSON.stringify(created)).toMatchObject({ ok: true })
    return (created as { leagueId: string }).leagueId
  }

  /** A Devy or C2C league on a short roster, put there through the commissioner's own roster settings, its auction started. */
  async function createLeague(concept: Concept, sport: string, merged: boolean) {
    const leagueId = await fromWizard(concept, sport, merged ? { mergedCollegeDraft: true } : {})
    const roster = await import('@/app/api/commissioner/leagues/[leagueId]/roster-settings/route')
    const slots = { ...Object.fromEntries(Object.keys(await savedSlots(leagueId)).map((slot) => [slot, 0])), ...SLOTS[`${sport} ${concept}`] }
    const saved = await roster.PUT(new Request('http://127.0.0.1/x', { method: 'PUT', body: JSON.stringify({ templateKey: 'custom', slots }) }) as never, { params: Promise.resolve({ leagueId }) })
    expect(saved.status, JSON.stringify(await saved.clone().json())).toBe(200)

    const seats = seatsOf(await savedSlots(leagueId))
    expect(seats).toEqual({ pro: 5, college: concept === 'devy' ? 2 : 3 })
    const draft = await current(leagueId)
    expect(draft).toMatchObject({ draftType: 'auction', draftModeLabel: merged ? null : 'startup_pro', rounds: merged ? seats.pro + seats.college : seats.pro })
    await prisma.draftSession.update({ where: { id: draft.id }, data: { auctionBudgetPerTeam: BUDGET } })
    const started = await sessions.startDraftSession(leagueId)
    expect(started.ok, JSON.stringify(started)).toBe(true)
    return { leagueId, seats, sport, concept, teams: (draft.slotOrder as Array<{ rosterId: string }>).map((e) => e.rosterId) }
  }
  type League = Awaited<ReturnType<typeof createLeague>>

  async function savedSlots(leagueId: string) {
    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
    return (league.settings as Obj)[`${String(league.sport).toLowerCase()}_roster_config`].slots as Slots
  }
  const current = (leagueId: string) => prisma.draftSession.findFirstOrThrow({ where: { leagueId }, orderBy: order, include: { picks: { orderBy: { overall: 'asc' } } } })
  async function nominator(leagueId: string) {
    const draft = await current(leagueId)
    const state = engine.getAuctionStateFromSession(draft)!
    return (draft.slotOrder as Array<{ rosterId: string }>)[state.nominationOrderIndex]!.rosterId
  }

  /** One lot, sold to `winner`: whoever's turn it is puts the player up, and the winner outbids them if that is not them. */
  async function sell(league: { leagueId: string }, player: Player, winner: string) {
    const by = await nominator(league.leagueId)
    expect(await engine.nominatePlayer(league.leagueId, player, by), `${player.playerName} nominated`).toEqual({ success: true })
    if (by !== winner) expect(await engine.placeBid(league.leagueId, winner, 2), `${player.playerName} bid`).toEqual({ success: true })
    expect(await engine.resolveAuctionWin(league.leagueId, { force: true }), player.playerName).toMatchObject({ success: true, sold: true, winnerRosterId: winner })
  }

  async function finishNow({ leagueId }: League) {
    const done = await automation.completeAuctionDraftNow(leagueId, { deadlineAt: Date.now() + 1_500_000 })
    expect(done).toMatchObject({ completed: true, stopped: 'completed' })
  }

  /** Nobody in the room: every clock runs out, and the job that ticks auctions nominates, bids for Chimmy's team and sells. */
  async function runOnTheClock({ leagueId, seats, teams }: League) {
    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
    const since = new Date().toISOString()
    await prisma.league.update({ where: { id: leagueId }, data: { settings: { ...(league.settings as Obj), af_managed_lineups: { [teams[2]!]: { since, byUserId: 'test', autopilot: { since, byUserId: 'test', style: 'dynasty_owner' } } } } } })
    const lots = TEAMS * (seats.pro + seats.college)
    // A team that is done still takes its turn, and a player nobody bids on is passed, so allow for more lots than sales.
    for (let tick = 0; tick < lots * 6; tick++) {
      const draft = await current(leagueId)
      if (draft.status === 'completed') break
      await prisma.draftSession.update({ where: { id: draft.id }, data: { timerEndAt: new Date(Date.now() - 1000) } })
      const { actions } = await automation.runAuctionAutomationTick(leagueId, { settleChimmyBids: true })
      expect(actions.length, `nothing happened after ${draft.picks.length} of ${lots} sales`).toBeGreaterThan(0)
    }
    expect(await current(leagueId)).toMatchObject({ status: 'completed' })
  }

  const sidesOf = (picks: Array<{ rosterId: string; playerName: string }>, rosterId: string) => {
    const own = picks.filter((p) => p.rosterId === rosterId)
    return { pro: own.filter((p) => !isCollege(p.playerName)).length, college: own.filter((p) => isCollege(p.playerName)).length }
  }

  /** The end of the startup: each team exactly full on both sides, every college player held as a right, the season on. */
  async function expectFull(league: League) {
    const { leagueId, seats, concept, teams } = league
    const collegeTag = concept === 'devy' ? 'devy_pick' : 'c2c_college'
    const picks = await prisma.draftPick.findMany({ where: { session: { leagueId } } })
    expect(Object.fromEntries(teams.map((id) => [id, sidesOf(picks, id)]))).toEqual(Object.fromEntries(teams.map((id) => [id, seats])))
    expect(picks.filter((p) => isCollege(p.playerName) !== (p.assetType === collegeTag)).map((p) => [p.playerName, p.assetType]), 'picks filed on the wrong side').toEqual([])
    const rights = await prisma.devyRights.groupBy({ by: ['rosterId', 'state'], where: { leagueId }, _count: true })
    expect(rights.map((r) => [r.state, r._count]), 'college rights per team').toEqual(Array(TEAMS).fill([concept === 'devy' ? 'NCAA_DEVY_ACTIVE' : 'COLLEGE_ACTIVE', seats.college]))
    const last = await current(leagueId)
    expect(last.status).toBe('completed')
    expect(await prisma.draftFinalization.findUnique({ where: { sessionId: last.id }, select: { state: true, issue: true } }), 'the season is ready').toEqual({ state: 'ready', issue: null })
    const rosters = await prisma.redraftRoster.findMany({ where: { leagueId }, include: { players: { where: { droppedAt: null } } } })
    expect(rosters.map((r) => r.players.length), 'pros on each season roster').toEqual(Array(TEAMS).fill(seats.pro))
  }

  describe.each(LEAGUES)('%s, one merged auction', (_name, { concept, sport, finish }) => {
    it('refuses the nomination, the bid and the win that would put a team over either side', async () => {
      const league = await createLeague(concept, sport, true)
      const { leagueId, seats, teams } = league
      const pro = [...pros[sport]!]
      const college = [...colleges[sport]!]
      const [proTeam, collegeTeam, ...others] = teams as [string, string, ...string[]]
      const collegeTag = concept === 'devy' ? 'devy_pick' : 'c2c_college'

      for (let i = 0; i < seats.pro; i++) await sell(league, pro.shift()!, proTeam)
      for (let i = 0; i < seats.college; i++) await sell(league, college.shift()!, collegeTeam)
      let { picks } = await current(leagueId)
      expect(sidesOf(picks, proTeam)).toEqual({ pro: seats.pro, college: 0 })
      expect(sidesOf(picks, collegeTeam)).toEqual({ pro: 0, college: seats.college })
      expect.soft([...new Set(picks.map((p) => `${isCollege(p.playerName) ? 'college' : 'pro'} ${p.assetType}`))].sort()).toEqual([`college ${collegeTag}`, 'pro player'])
      expect.soft(await prisma.devyRights.count({ where: { leagueId, rosterId: collegeTeam } }), 'college players held as rights').toBe(seats.college)

      /** Lots for the other teams until it is the turn of one we want. Each puts up, and keeps, a player it has a seat for. */
      const passTurnTo = async (wanted: readonly string[]) => {
        for (let by = await nominator(leagueId); !wanted.includes(by); by = await nominator(leagueId)) {
          const sold = (await current(leagueId)).picks
          const hasSeat = (id: string, side: 'pro' | 'college') => sidesOf(sold, id)[side] < seats[side]
          const side = hasSeat(by, 'pro') ? 'pro' : 'college'
          await sell(league, (side === 'pro' ? pro : college).shift()!, others.includes(by) ? by : others.find((id) => hasSeat(id, side))!)
        }
      }

      /** What the draft room is told. Its two counts are the seats less the wins, for every team, whatever else is going on. */
      const roomView = async () => {
        const shown = (await sessions.buildSessionSnapshot(leagueId, new Date(), null, { skipRepair: true }))!
        const view = shown.auction!.seatSides!
        for (const id of teams) {
          const have = sidesOf(shown.picks, id)
          expect.soft(view.teams[id], `the counts shown for ${id}`).toMatchObject({ pro: seats.pro - have.pro, college: seats.college - have.college })
        }
        expect.soft(shown.picks.filter((p) => isCollege(p.playerName) !== (p.assetType === collegeTag)).map((p) => p.playerName), 'picks shown on the wrong side').toEqual([])
        return view
      }
      const sideNamed = (player: Player) => (isCollege(player.playerName) ? 'college' : 'pro')

      // Somebody else's lot: a team with that side full cannot bid on it, and the lot is not lost.
      for (const [player, full] of [[pro.shift()!, proTeam], [college.shift()!, collegeTeam]] as const) {
        await passTurnTo(others)
        const by = await nominator(leagueId)
        expect(await engine.nominatePlayer(leagueId, player, by)).toMatchObject({ success: true })
        expect.soft(await engine.placeBid(leagueId, full, 2), `${player.playerName}: a bid from a team full on his side`).toMatchObject({ success: false, error: expect.stringMatching(/spots are full|seats are full/) })
        const onBlock = await roomView()
        expect.soft([onBlock.lot, onBlock.teams[full]![sideNamed(player)]], 'the room knows that bid is refused').toEqual([sideNamed(player), 0])
        // A high bid already standing when the side filled does not win him either.
        const draft = await current(leagueId)
        await prisma.draftSession.update({ where: { id: draft.id }, data: { auctionState: { ...(draft.auctionState as Obj), currentBid: 5, currentBidderRosterId: full } } })
        expect.soft(await engine.resolveAuctionWin(leagueId, { force: true }), `${player.playerName}: the win`).toMatchObject({ success: true, sold: true, winnerRosterId: by })
      }
      ;({ picks } = await current(leagueId))
      expect.soft(sidesOf(picks, proTeam), 'the team with every pro spot full').toEqual({ pro: seats.pro, college: 0 })
      expect.soft(sidesOf(picks, collegeTeam), 'the team with every college seat full').toEqual({ pro: 0, college: seats.college })

      // Nor does the commissioner's ordinary pick, entered straight onto the auction's board.
      const { submitPick } = await import('@/lib/live-draft-engine/PickSubmissionService')
      expect.soft(await submitPick({ leagueId, ...pro.shift()!, rosterId: proTeam, source: 'commissioner', madeByUserId: session.user!.id }), 'a pick entered for a team full on his side').toMatchObject({ success: false, error: 'Your pro spots are full.' })

      // Their own turn: the full side is refused, the other side opens.
      for (const [full, refused, taken] of [[proTeam, pro.shift()!, college.shift()!], [collegeTeam, college.shift()!, pro.shift()!]] as const) {
        await passTurnTo([full])
        expect.soft((await roomView()).nominate, 'the room blocks that nomination and no other').toEqual({ [sideNamed(refused)]: 'own_full', [sideNamed(taken)]: null })
        expect(await engine.nominatePlayer(leagueId, refused, full)).toMatchObject({ success: false, error: expect.stringMatching(/spots are full|seats are full/) })
        await sell(league, taken, full)
      }
      ;({ picks } = await current(leagueId))
      for (const id of teams) {
        expect(sidesOf(picks, id).pro, id).toBeLessThanOrEqual(seats.pro)
        expect(sidesOf(picks, id).college, id).toBeLessThanOrEqual(seats.college)
      }

      // The clock runs out on a team whose pro side is full: the automatic nomination names a college player.
      await passTurnTo([proTeam])
      await prisma.draftSession.update({ where: { id: (await current(leagueId)).id }, data: { timerEndAt: new Date(Date.now() - 1000) } })
      const tick = await automation.runAuctionAutomationTick(leagueId)
      expect(tick.actions, JSON.stringify(tick)).toEqual([expect.objectContaining({ type: 'auto_nominate', rosterId: proTeam, playerName: expect.stringContaining(`College ${tag} `) })])
    }, 1_800_000)

    it('an auction nobody attends ends with every roster exactly full on both sides', async () => {
      const league = await createLeague(concept, sport, true)
      await (finish === 'clock' ? runOnTheClock(league) : finishNow(league))
      await expectFull(league)
    }, 1_800_000)
  })

  it.each(LEAGUES)('%s, a pro auction and then a college draft: pros only, then every college seat', async (_name, { concept, sport }) => {
    const league = await createLeague(concept, sport, false)
    const { leagueId, seats } = league
    expect.soft(await engine.nominatePlayer(leagueId, colleges[sport]![0]!, await nominator(leagueId)), 'a college player in the pro auction').toMatchObject({ success: false })
    expect.soft((await sessions.buildSessionSnapshot(leagueId, new Date(), null, { skipRepair: true }))!.auction, 'one side only, so the room shows one count').not.toHaveProperty('seatSides')
    await finishNow(league)

    const college = await current(leagueId)
    expect(college, 'the college draft opened').toMatchObject({ draftModeLabel: 'college', draftType: 'snake', status: 'pre_draft', rounds: seats.college })
    const { submitBestAvailableAutopickForExpiredTimer } = await import('@/lib/live-draft-engine/autopickBestAvailableSubmit')
    const started = await sessions.startDraftSession(leagueId)
    expect(started.ok, JSON.stringify(started)).toBe(true)
    for (let overall = 1; overall <= seats.college * TEAMS; overall++) {
      const clock = (await sessions.buildSessionSnapshot(leagueId, new Date(), null, { skipRepair: true }))!.currentPick!
      const auto = await submitBestAvailableAutopickForExpiredTimer(leagueId, clock.rosterId, overall)
      expect(auto.ok, JSON.stringify({ overall, auto })).toBe(true)
    }
    await expectFull(league)
  }, 1_800_000)

  it('football dynasty split in two: the veterans auction opens the rookie draft, and the season waits for it', async () => {
    const leagueId = await fromWizard('dynasty', 'NFL', { splitStartupDraft: true })
    const veterans = await current(leagueId)
    expect(veterans).toMatchObject({ draftType: 'auction', draftModeLabel: 'startup_veteran', playerPool: 'veterans_only' })
    // One lot a team, and any player: who is a veteran is not what this test is about.
    await prisma.draftSession.update({ where: { id: veterans.id }, data: { rounds: 1, playerPool: 'all' } })
    const started = await sessions.startDraftSession(leagueId)
    expect(started.ok, JSON.stringify(started)).toBe(true)
    for (const player of pros.NFL!.slice(0, TEAMS)) await sell({ leagueId }, player, await nominator(leagueId))

    expect(await prisma.draftSession.findUnique({ where: { id: veterans.id }, select: { status: true } })).toEqual({ status: 'completed' })
    expect(await current(leagueId), 'the rookie draft opened').toMatchObject({ draftModeLabel: 'rookie', draftType: 'linear', status: 'pre_draft', playerPool: 'rookies_only' })
    expect(await prisma.draftFinalization.count({ where: { sessionId: veterans.id } }), 'the first draft does not start the season').toBe(0)
  }, 600_000)
})
