// @vitest-environment node
/**
 * An auction held in person, against PostgreSQL: the commissioner enters who was sold, to which team and for how much.
 *
 *   same as live   an entered sale leaves the same pick, budgets and rosters as the same sale bid online
 *   every limit    budget, roster spots, position limits, players already sold, and the two sides of a Devy or C2C roster
 *   undo, finish   an undone sale gives the money back, and the last sale ends the draft and starts the season
 *   who            only the commissioner; nobody nominates, bids or is timed online
 *
 * Nothing is mocked except who is signed in and the outbound notifications: the wizard's own submit creates the leagues,
 * and every sale, undo and pause goes through the route the draft room calls.
 *
 * Runs only against the disposable local `createleague` database (.github/workflows/create-league-db.yml).
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const enabled = process.env.RUN_OFFLINE_AUCTION_SALE_DB === '1'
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
type Player = { playerId: string; playerName: string; position: string; team: string }

const TEAMS = 8
const BUDGET = 20

/** Five pro spots, and two devy seats or three campus ones. */
const SIDED = {
  devy: { slots: { QB: 1, RB: 1, WR: 1, FLEX: 1, BN: 1, DEVY: 2 }, pro: 5, college: 2, full: 'college seats are full.' },
  c2c: { slots: { QB: 1, RB: 1, WR: 1, FLEX: 1, BN: 1, C2C_QB: 1, C2C_FLEX: 1, C2C_BN: 1 }, pro: 5, college: 3, full: 'college seats are full.' },
} as const

describe.runIf(enabled)('an offline auction: the commissioner enters each sale', () => {
  let prisma: typeof import('@/lib/prisma').prisma
  let wizard: typeof import('@/components/create-league-v2/CreateLeagueWizard')
  let submitCreateLeagueV2: typeof import('@/lib/create-league-v2/submit').submitCreateLeagueV2
  let defaults: typeof import('@/lib/create-league-v2/state').DEFAULT_V2_STATE
  let order: typeof import('@/lib/draft-room/currentDraftSession').CURRENT_DRAFT_SESSION_ORDER
  let engine: typeof import('@/lib/live-draft-engine/auction/AuctionEngine')
  let automation: typeof import('@/lib/live-draft-engine/auction/AuctionAutomationService')
  let controls: typeof import('@/app/api/leagues/[leagueId]/draft/controls/route')
  let resolveRoute: typeof import('@/app/api/leagues/[leagueId]/draft/auction/resolve/route')
  const tag = randomUUID().slice(0, 8)
  let pros: Player[] = []
  let colleges: Player[] = []
  let commissioner: { id: string; email: string }

  beforeAll(async () => {
    ;({ prisma } = await import('@/lib/prisma'))
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    wizard = await import('@/components/create-league-v2/CreateLeagueWizard')
    ;({ submitCreateLeagueV2 } = await import('@/lib/create-league-v2/submit'))
    ;({ DEFAULT_V2_STATE: defaults } = await import('@/lib/create-league-v2/state'))
    ;({ CURRENT_DRAFT_SESSION_ORDER: order } = await import('@/lib/draft-room/currentDraftSession'))
    engine = await import('@/lib/live-draft-engine/auction/AuctionEngine')
    automation = await import('@/lib/live-draft-engine/auction/AuctionAutomationService')
    controls = await import('@/app/api/leagues/[leagueId]/draft/controls/route')
    resolveRoute = await import('@/app/api/leagues/[leagueId]/draft/auction/resolve/route')
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Offline auction' }, update: {} })
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = typeof input === 'string' ? input : input instanceof URL ? input.pathname : new URL(input.url).pathname
      if (path !== '/api/leagues') throw new Error(`unexpected request in test: ${path}`)
      return postCreateLeague(new Request('http://127.0.0.1/api/leagues', init))
    })

    const make = (kind: string, counts: Record<string, number>) => Object.entries(counts).flatMap(([position, count]) =>
      Array.from({ length: count }, (_, i): Player => ({ playerId: `sale-${tag}-${kind}-${position}-${i}`.toLowerCase(), playerName: `${kind} ${tag} ${position} ${i}`, position, team: 'KC' })))
    pros = make('Pro', { QB: 12, RB: 30, WR: 30, TE: 12 })
    await prisma.sportsPlayer.createMany({
      data: pros.map((p) => ({ id: p.playerId, sport: 'NFL', externalId: p.playerId, sleeperId: p.playerId, name: p.playerName, position: p.position, team: p.team, source: 'simulation', status: 'ACTIVE', fetchedAt: new Date(), expiresAt: new Date('2030-01-01T00:00:00Z') })) as never,
    })
    await prisma.devyPlayer.createMany({
      data: make('College', { QB: 10, RB: 15, WR: 20 }).map((p, i) => ({ name: p.playerName, normalizedName: p.playerName.toLowerCase(), position: p.position, school: 'Alabama', sport: 'NCAAF', devyValue: 500 - i })),
    })
    colleges = (await prisma.devyPlayer.findMany({ where: { name: { startsWith: `College ${tag} ` } }, orderBy: { name: 'asc' } }))
      .map((r) => ({ playerId: r.id, playerName: r.name, position: r.position, team: r.school }))
    expect(colleges).toHaveLength(45)
  }, 3_600_000)

  afterAll(async () => {
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
  })

  const current = (leagueId: string) => prisma.draftSession.findFirstOrThrow({ where: { leagueId }, orderBy: order, include: { picks: { orderBy: { overall: 'asc' } } } })
  const post = async (leagueId: string, body: Obj, route: { POST: (req: never, ctx: never) => Promise<Response> } = controls as never) => {
    const res = await route.POST(new Request('http://127.0.0.1/x', { method: 'POST', body: JSON.stringify(body) }) as never, { params: Promise.resolve({ leagueId }) } as never)
    return { status: res.status, body: (await res.json()) as Obj }
  }
  const enter = (leagueId: string, player: Player, rosterId: string, amount: unknown, more: Obj = {}) =>
    post(leagueId, { action: 'enter_sale', ...player, rosterId, amount, ...more })
  const sale = async (leagueId: string, player: Player, rosterId: string, amount: number) => {
    const res = await enter(leagueId, player, rosterId, amount)
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    return res.body
  }

  /** A league from the wizard with an auction, its draft started by the commissioner. */
  async function createLeague(input: { concept?: 'redraft' | 'devy' | 'c2c'; offline: boolean; rounds?: number; settings?: Obj }) {
    const { concept = 'redraft', offline } = input
    const key = randomUUID().slice(0, 8)
    const user = await prisma.appUser.create({ data: { email: `sale-${key}@createleague.invalid`, username: `sale-${key}` } })
    commissioner = { id: user.id, email: user.email! }
    session.user = commissioner
    let state = { ...defaults, ...wizard.nextStateForSport(defaults, 'NFL' as never) }
    state = {
      ...state, ...wizard.nextStateForLeagueType(state, concept as never), leagueTypeTouched: true, name: `Sale ${concept} ${key}`,
      nameTouched: true, draftScheduleLater: true, draftType: 'auction' as never, teamCount: TEAMS,
    }
    if (concept !== 'redraft') state = { ...state, dynasty: { ...state.dynasty, mergedCollegeDraft: true } }
    const created = await submitCreateLeagueV2(state)
    expect(created, JSON.stringify(created)).toMatchObject({ ok: true })
    const { leagueId } = created as { leagueId: string }

    if (concept !== 'redraft') {
      const saved = ((await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })).settings as Obj).nfl_roster_config.slots as Record<string, number>
      const roster = await import('@/app/api/commissioner/leagues/[leagueId]/roster-settings/route')
      const slots = { ...Object.fromEntries(Object.keys(saved).map((slot) => [slot, 0])), ...SIDED[concept].slots }
      const res = await roster.PUT(new Request('http://127.0.0.1/x', { method: 'PUT', body: JSON.stringify({ templateKey: 'custom', slots }) }) as never, { params: Promise.resolve({ leagueId }) })
      expect(res.status, JSON.stringify(await res.clone().json())).toBe(200)
    }
    const { updateDraftUISettings } = await import('@/lib/draft-defaults/DraftUISettingsResolver')
    await updateDraftUISettings(leagueId, { executionMode: offline ? 'offline' : 'live' })
    if (input.settings) {
      const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
      await prisma.league.update({ where: { id: leagueId }, data: { settings: { ...(league.settings as Obj), ...input.settings } } })
    }
    const draft = await current(leagueId)
    expect(draft.draftType).toBe('auction')
    await prisma.draftSession.update({ where: { id: draft.id }, data: { auctionBudgetPerTeam: BUDGET, ...(input.rounds ? { rounds: input.rounds } : {}) } })
    const { startDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
    const started = await startDraftSession(leagueId)
    expect(started.ok, JSON.stringify(started)).toBe(true)
    const seats = (await current(leagueId)).slotOrder as Array<{ rosterId: string; displayName: string }>
    return { leagueId, teams: seats.map((s) => s.rosterId), names: seats.map((s) => s.displayName) }
  }
  const budgets = async (leagueId: string, teams: string[]) => {
    const saved = (await current(leagueId)).auctionBudgets as Record<string, number>
    return teams.map((id) => saved[id])
  }

  beforeEach(() => vi.clearAllMocks())

  it('saves the pick, the price, the budgets and the rosters as the same sale bid online does', async () => {
    const live = await createLeague({ offline: false, rounds: 2 })
    const liveCommissioner = commissioner
    const offline = await createLeague({ offline: true, rounds: 2 })
    const offlineCommissioner = commissioner

    // The same three sales: outbid, a dollar for the team that put the player up, and outbid by a team that already won one.
    const sales = [[pros[0]!, 2, 7], [pros[20]!, 1, 1], [pros[50]!, 0, 12]] as const
    for (const [player, seat, amount] of sales) {
      session.user = liveCommissioner
      const draft = await current(live.leagueId)
      const by = live.teams[engine.getAuctionStateFromSession(draft)!.nominationOrderIndex]!
      expect(await engine.nominatePlayer(live.leagueId, player, by)).toEqual({ success: true })
      if (by !== live.teams[seat] || amount > 1) expect(await engine.placeBid(live.leagueId, live.teams[seat]!, amount)).toEqual({ success: true })
      const sold = await post(live.leagueId, { forceByCommissioner: true }, resolveRoute as never)
      expect(sold, JSON.stringify(sold.body)).toMatchObject({ status: 200, body: { sold: true, winnerRosterId: live.teams[seat], amount } })

      session.user = offlineCommissioner
      await sale(offline.leagueId, player, offline.teams[seat]!, amount)
    }

    const saved = async ({ leagueId, teams }: { leagueId: string; teams: string[] }) => {
      const draft = await current(leagueId)
      const seatOf = (id: string | null) => teams.indexOf(id ?? '')
      const rosters = await prisma.roster.findMany({ where: { id: { in: teams } } })
      const state = engine.getAuctionStateFromSession(draft)!
      // Two leagues, sold one after the other: only row ids, team ids and times may differ.
      const plain = (value: unknown) => JSON.parse(teams.reduce(
        (text, id, seat) => text.replaceAll(id, `team ${seat}`),
        JSON.stringify(value, (key, v) => (['eventId', 'capturedAt', 'openedAt', 'pickedAt', 'updatedAt', 'activeMs', 'elapsedMs'].includes(key) ? `any ${key}` : v)),
      )) as unknown
      return {
        status: draft.status,
        budgets: await budgets(leagueId, teams),
        nominationOrderIndex: state.nominationOrderIndex, currentNomination: state.currentNomination, currentBid: state.currentBid,
        picks: draft.picks.map(({ id: _id, sessionId: _session, createdAt: _at, displayName: _name, ...pick }) => ({
          playerName: pick.playerName, amount: pick.amount, seat: seatOf(pick.rosterId), saved: plain(pick),
        })),
        rosters: teams.map((id) => (rosters.find((r) => r.id === id)?.playerData as Obj | null)?.draftPicks ?? []),
      }
    }
    const [online, entered] = [await saved(live), await saved(offline)]
    expect(online.picks.map((p) => [p.playerName, p.seat, p.amount])).toEqual(sales.map(([player, seat, amount]) => [player.playerName, seat, amount]))
    expect(online.budgets).toEqual([8, 19, 13, 20, 20, 20, 20, 20])
    expect(entered).toEqual(online)
    expect((await current(live.leagueId)).timerEndAt, 'the online auction moves on to the next nomination clock').not.toBeNull()
    expect((await current(offline.leagueId)).timerEndAt, 'nobody is on a clock in the room').toBeNull()
  }, 1_200_000)

  it('refuses what the auction cannot allow, gives the money back on undo, and ends with the last sale', async () => {
    const { leagueId, teams, names } = await createLeague({ offline: true, rounds: 2, settings: { position_limits: { QB: 1 } } })
    const [qb, qb2, ...rest] = pros as [Player, Player, ...Player[]]
    const rbs = rest.filter((p) => p.position === 'RB')
    const wrs = rest.filter((p) => p.position === 'WR')
    expect(qb2.position).toBe('QB')
    const [first, second] = teams as [string, string]
    const refused = async (res: ReturnType<typeof enter>, error: string | RegExp, why: string) => {
      const { status, body } = await res
      expect.soft({ status, error: body.error }, why).toEqual({ status: 400, error: typeof error === 'string' ? error : expect.stringMatching(error) })
    }

    // What the form itself would not send, and the price limits: a dollar stays behind for the other open spot.
    await refused(enter(leagueId, qb, '', 5), 'Choose the winning team.', 'no team')
    await refused(enter(leagueId, qb, randomUUID(), 5), 'Choose the winning team.', 'a team that is not in this draft')
    await refused(post(leagueId, { action: 'enter_sale', rosterId: first, amount: 5 }), 'Choose a player.', 'no player')
    for (const amount of [0, -3, 2.5, '7', null]) await refused(enter(leagueId, qb, first, amount), 'Enter the price in whole dollars.', `price ${amount}`)
    await refused(enter(leagueId, qb, first, 20), `${names[0]} can pay $19 at most.`, 'more than the budget allows')
    expect((await current(leagueId)).picks).toEqual([])
    expect(await budgets(leagueId, teams)).toEqual(Array(TEAMS).fill(20))

    await sale(leagueId, qb, first, 15)
    await refused(enter(leagueId, qb, second, 5), 'Player already drafted', 'a player already sold')
    await refused(enter(leagueId, qb2, first, 1), new RegExp(`${names[0]}.*QB|${names[0]}.*quarterback`, 'i'), 'a second quarterback on a team limited to one')

    // Undo: the player is available again and the money is back, so the price can be corrected.
    const undone = await post(leagueId, { action: 'undo_pick', reason: 'Sale entered by mistake' })
    expect(undone.status, JSON.stringify(undone.body)).toBe(200)
    expect((await current(leagueId)).picks).toEqual([])
    expect(await budgets(leagueId, teams)).toEqual(Array(TEAMS).fill(20))
    await sale(leagueId, qb, second, 5)
    expect(await budgets(leagueId, teams)).toEqual([20, 15, 20, 20, 20, 20, 20, 20])

    // Paused: no sale until the commissioner resumes, and no clock starts when they do.
    expect((await post(leagueId, { action: 'pause' })).status).toBe(200)
    await refused(enter(leagueId, rbs[0]!, first, 1), 'Draft is not in progress', 'a paused draft')
    expect((await post(leagueId, { action: 'resume' })).status).toBe(200)
    expect((await current(leagueId)).timerEndAt).toBeNull()

    // The rest of the auction, in no particular order: a room sells players one after another, not team by team.
    await sale(leagueId, wrs.shift()!, second, 15)
    await refused(enter(leagueId, rbs[0]!, second, 1), `${names[1]}'s roster is full.`, 'a full roster')
    for (const id of [first, ...teams.slice(2)].flatMap((team) => [team, team])) {
      const last = await sale(leagueId, (rbs.length > 14 ? rbs : wrs).shift()!, id, 1)
      if ((await current(leagueId)).picks.length < TEAMS * 2) expect(last.session.status).toBe('in_progress')
    }
    const done = await current(leagueId)
    expect(done).toMatchObject({ status: 'completed', timerEndAt: null })
    expect(done.picks).toHaveLength(TEAMS * 2)
    expect(await budgets(leagueId, teams)).toEqual([18, 0, 18, 18, 18, 18, 18, 18])
    expect(await prisma.draftFinalization.findUnique({ where: { sessionId: done.id }, select: { state: true, issue: true } }), 'the season is ready').toEqual({ state: 'ready', issue: null })
    const rosters = await prisma.redraftRoster.findMany({ where: { leagueId }, include: { players: { where: { droppedAt: null } } } })
    expect(rosters.map((r) => r.players.length)).toEqual(Array(TEAMS).fill(2))

    const log = await prisma.leagueAuditLog.findMany({ where: { leagueId, actionType: 'draft_commissioner_action' } })
    expect(log.map((row) => row.metadata as Obj).filter((m) => m.action === 'enter_sale' && teams.includes(m.rosterId)), 'every saved sale is in the league log').toHaveLength(TEAMS * 2 + 1)
  }, 1_200_000)

  it('takes a sale from the commissioner only, and nobody nominates, bids, picks or is timed online', async () => {
    const { leagueId, teams } = await createLeague({ offline: true, rounds: 2 })
    const manager = await prisma.appUser.create({ data: { email: `manager-${tag}@createleague.invalid`, username: `manager-${tag}` } })
    await prisma.roster.update({ where: { id: teams[1]! }, data: { platformUserId: manager.id } })
    session.user = { id: manager.id, email: manager.email! }
    expect((await enter(leagueId, pros[0]!, teams[1]!, 1)).status).toBe(403)
    session.user = null
    expect((await enter(leagueId, pros[0]!, teams[1]!, 1)).status).toBe(401)
    session.user = commissioner

    const inPerson = expect.stringContaining('held in person')
    const start = await current(leagueId)
    expect(start.timerEndAt, 'no nomination clock').toBeNull()
    expect(await engine.nominatePlayer(leagueId, pros[0]!, teams[0]!)).toEqual({ success: false, error: inPerson })
    // A player left on the block from before the league went offline takes no bids either.
    await prisma.draftSession.update({ where: { id: start.id }, data: { auctionState: { ...(start.auctionState as Obj), currentNomination: { ...pros[1], byeWeek: null }, currentBid: 0 }, timerEndAt: new Date(Date.now() - 1000) } })
    expect(await engine.placeBid(leagueId, teams[0]!, 2)).toEqual({ success: false, error: inPerson })
    expect(await automation.runAuctionAutomationTick(leagueId, { settleChimmyBids: true })).toMatchObject({ changed: false, actions: [] })
    expect(await automation.completeAuctionDraftNow(leagueId, { deadlineAt: Date.now() + 60_000 })).toMatchObject({ completed: false })

    // The old way in: a commissioner's ordinary pick went to the team "on the clock", for nothing.
    const { submitPick } = await import('@/lib/live-draft-engine/PickSubmissionService')
    expect(await submitPick({ leagueId, ...pros[0]!, rosterId: teams[0]!, source: 'commissioner', madeByUserId: commissioner.id })).toMatchObject({ success: false, error: inPerson })
    expect((await current(leagueId)).picks).toEqual([])

    // And an online auction takes no entered sale.
    const live = await createLeague({ offline: false, rounds: 2 })
    expect(await enter(live.leagueId, pros[0]!, live.teams[0]!, 1)).toMatchObject({ status: 400, body: { error: 'Only an offline auction takes a sale the commissioner enters.' } })
    expect((await current(live.leagueId)).picks).toEqual([])
  }, 1_200_000)

  it.each(['devy', 'c2c'] as const)('%s: a team cannot be sold more pros or college players than it has seats', async (concept) => {
    const sided = SIDED[concept]
    const { leagueId, teams, names } = await createLeague({ concept, offline: true })
    const [proTeam, collegeTeam] = teams as [string, string]
    const pro = [...pros]
    const college = [...colleges]
    for (let i = 0; i < sided.pro; i++) await sale(leagueId, pro.shift()!, proTeam, 1)
    for (let i = 0; i < sided.college; i++) await sale(leagueId, college.shift()!, collegeTeam, 1)

    expect(await enter(leagueId, pro[0]!, proTeam, 1)).toMatchObject({ status: 400, body: { error: `${names[0]}'s pro spots are full.` } })
    expect(await enter(leagueId, college[0]!, collegeTeam, 1)).toMatchObject({ status: 400, body: { error: `${names[1]}'s ${sided.full}` } })
    const tags = (await current(leagueId)).picks.map((p) => p.assetType)
    expect(tags).toEqual([...Array(sided.pro).fill('player'), ...Array(sided.college).fill(concept === 'devy' ? 'devy_pick' : 'c2c_college')])

    // The other side is still open, and undoing a college sale gives up the right to him with the money.
    await sale(leagueId, college[0]!, proTeam, 3)
    expect(await prisma.devyRights.count({ where: { leagueId, rosterId: proTeam } })).toBe(1)
    expect((await post(leagueId, { action: 'undo_pick', reason: 'Sale entered by mistake' })).status).toBe(200)
    expect(await prisma.devyRights.count({ where: { leagueId, rosterId: proTeam } })).toBe(0)
    expect((await budgets(leagueId, teams))[0]).toBe(BUDGET - sided.pro)
  }, 1_200_000)
})
