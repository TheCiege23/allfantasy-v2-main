// @vitest-environment node
/**
 * Position limits (lib/league/positionLimits.ts) in PostgreSQL: one football league, from the commissioner's save to
 * every door a player comes through. The wizard creates the league, the live draft engine drafts it, and the pickup,
 * the claim, the waiver run and both trade checks are the app's own functions reading the rows that draft wrote.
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
// The auction's player pool, in market order: every list the app would fetch is this one.
const market = vi.hoisted(() => ({ rows: [] as Array<{ name: string; position: string; team: string; adp: number }> }))
vi.mock('@/lib/adp-data', async (load) => ({ ...(await load<Record<string, unknown>>()), getLiveADP: async () => market.rows }))
// The roster registry loads each sport with a CommonJS require vitest cannot resolve; the same registry over ESM imports.
vi.mock('@/lib/roster-engine/RosterEngineRegistry', async () => (await import('../dynasty-sim/rosterRegistryEsm')).buildEsmRosterRegistryModule())

const TEAMS = 4
const CLUBS = ['KC', 'BUF', 'PHI', 'DET', 'SF', 'BAL']
/** One team's fifteen picks: two quarterbacks and one kicker, exactly at the limits set below. */
const BOARD = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'RB', 'K', 'DEF', 'QB', 'WR', 'RB', 'WR', 'TE', 'RB']

describe.skipIf(!enabled)('position limits, from the commissioner’s save to every way in', () => {
  const tag = randomUUID().slice(0, 8)
  let prisma: typeof import('@/lib/prisma').prisma
  let commissioner: { id: string }
  let leagueId: string
  /** Roster ids in draft order. */
  const teams: string[] = []

  const pid = (team: number, n: number) => `pl-${tag}-t${team}-p${n}`
  const free = (position: string, n = 1) => `pl-${tag}-fa-${position}-${n}`
  const heldBy = async (rosterId: string) => {
    const { getRosterPlayerIds } = await import('@/lib/waiver-wire/roster-utils')
    return getRosterPlayerIds((await prisma.roster.findUniqueOrThrow({ where: { id: rosterId } })).playerData)
  }
  /** A football redraft league from the wizard's own code. */
  const newLeague = async (name: string, patch: object = {}) => {
    const { submitCreateLeagueV2 } = await import('@/lib/create-league-v2/submit')
    const { DEFAULT_V2_STATE } = await import('@/lib/create-league-v2/state')
    const wizard = await import('@/components/create-league-v2/CreateLeagueWizard')
    let state = { ...DEFAULT_V2_STATE, ...wizard.nextStateForSport(DEFAULT_V2_STATE, 'NFL' as never) }
    state = { ...state, ...wizard.nextStateForLeagueType(state, 'redraft' as never), leagueTypeTouched: true }
    const created = await submitCreateLeagueV2({ ...state, name, nameTouched: true, draftScheduleLater: true, teamCount: TEAMS, ...patch })
    expect(created, JSON.stringify(created)).toMatchObject({ ok: true })
    return (created as { leagueId: string }).leagueId
  }
  const save = async (limits: unknown, userId = commissioner.id, id = leagueId) => {
    const { executeLeagueSettingsPatch } = await import('@/lib/league/execute-league-settings-patch')
    const res = await executeLeagueSettingsPatch(userId, { leagueId: id, settingsMerge: { position_limits: limits } } as never)
    return { status: res.status, body: (await res.json()) as { error?: string } }
  }
  const stored = async () => ((await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })).settings as Record<string, unknown>).position_limits

  beforeAll(async () => {
    ;({ prisma } = await import('@/lib/prisma'))
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(Date.UTC(2026, 7, 20, 16)))
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Create league test' }, update: {} })
    commissioner = await prisma.appUser.create({ data: { email: `limits-${tag}@createleague.invalid`, username: `limits-${tag}` } })
    session.user = { id: commissioner.id, email: `limits-${tag}@createleague.invalid` }
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const path = typeof input === 'string' ? input : input instanceof URL ? input.pathname : new URL(input.url).pathname
      if (path !== '/api/leagues') throw new Error(`unexpected request in test: ${path}`)
      return postCreateLeague(new Request('http://127.0.0.1/api/leagues', init))
    })
    leagueId = await newLeague(`Limits ${tag}`)

    const player = (id: string, name: string, position: string, i: number) => ({
      id, name, position, sport: 'NFL', team: CLUBS[i % CLUBS.length]!, externalId: id, source: 'test', status: 'Active', expiresAt: new Date(Date.UTC(2030, 0, 1)),
    })
    await prisma.sportsPlayer.createMany({
      data: [
        ...Array.from({ length: TEAMS }, (_, t) => BOARD.map((position, n) => player(pid(t, n), `Player ${tag} ${t}-${n}`, position, t + n))).flat(),
        ...['QB', 'QB', 'K', 'RB', 'RB'].map((position, i) => player(free(position, (i % 2) + 1), `Free ${tag} ${position} ${i}`, position, i)),
      ],
      skipDuplicates: true,
    })
  })

  afterAll(async () => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    // The later tests in this job share the database, and a draft's player list is saved for five minutes: left here,
    // these few players are all the next football draft finds.
    await prisma?.sportsPlayer.deleteMany({ where: { sport: 'NFL', source: 'test', name: { contains: ` ${tag} ` } } })
    await prisma?.$disconnect()
  })

  it('saves only limits a team can be built inside, and only for a commissioner', async () => {
    const { readPositionLimitsView } = await import('@/lib/league/positionLimitsView')
    const before = await readPositionLimitsView(leagueId, commissioner.id)
    expect(before).toMatchObject({ ok: true, view: { applies: true, canEdit: true, limits: {}, over: [] } })
    if (!before.ok || !before.view.applies) throw new Error('unreachable')
    // The league starts no defensive players, so it is offered no limits on them.
    expect(before.view.choices.map((c) => c.position)).toEqual(['QB', 'RB', 'WR', 'TE', 'K', 'DEF'])
    expect(before.view.choices.find((c) => c.position === 'RB')!.starters).toBe(2)

    expect(await save({ RB: 1 })).toMatchObject({ status: 400, body: { error: expect.stringContaining('could not fill every starting spot') } })
    expect(await save({ QB: 1, RB: 3, WR: 3, TE: 1, K: 1, DEF: 1 })).toMatchObject({ status: 400, body: { error: expect.stringContaining('allow 10 players in all, but a team has 15 spots') } })
    expect(await save({ QB: 'three' })).toMatchObject({ status: 400 })
    expect(await save({ GOALIE: 2 })).toMatchObject({ status: 400 })
    expect(await stored()).toBeUndefined()

    const stranger = await prisma.appUser.create({ data: { email: `other-${tag}@createleague.invalid`, username: `other-${tag}` } })
    expect((await save({ QB: 2 }, stranger.id)).status).toBeGreaterThanOrEqual(401)
    expect(await stored()).toBeUndefined()

    expect(await save({ K: 1, QB: 2 }), 'the commissioner').toMatchObject({ status: 200 })
    expect(await stored()).toEqual({ QB: 2, K: 1 })
  })

  it('a roster layout the limits cannot fill is refused, and one they can is not', async () => {
    const { rosterChangeRefusedByLimits } = await import('@/lib/league/positionLimitsFit')
    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
    const slots = { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DEF: 1, BN: 6 }
    expect(rosterChangeRefusedByLimits(league, slots)).toBeNull()
    expect(rosterChangeRefusedByLimits(league, { ...slots, QB: 3 })).toContain('could not fill every starting spot (QB)')
  })

  it('drafts: a manager’s third quarterback is refused, and the clock is never stuck', async () => {
    const { buildSessionSnapshot, startDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
    const { submitPick } = await import('@/lib/live-draft-engine/PickSubmissionService')
    const { loadStarterGuard } = await import('@/lib/live-draft-engine/autopickStarterGuard')
    const { CURRENT_DRAFT_SESSION_ORDER } = await import('@/lib/draft-room/currentDraftSession')
    const draft = await prisma.draftSession.findFirstOrThrow({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
    expect(draft.rounds).toBe(BOARD.length)
    expect(await startDraftSession(leagueId)).toMatchObject({ ok: true })

    const made = new Map<string, number>()
    let refusals = 0
    for (let overall = 1; overall <= draft.rounds * TEAMS; overall++) {
      const rosterId = (await buildSessionSnapshot(leagueId, new Date(), null, { skipRepair: true }))!.currentPick!.rosterId
      if (!teams.includes(rosterId)) teams.push(rosterId)
      const team = teams.indexOf(rosterId)
      const n = made.get(rosterId) ?? 0
      made.set(rosterId, n + 1)
      const pick = (playerId: string, position: string, as: object = { madeByUserId: commissioner.id, source: 'user' as const }) =>
        submitPick({ leagueId, rosterId, playerId, playerName: `Player ${playerId}`, position, team: 'KC', expectedOverall: overall, ...as } as Parameters<typeof submitPick>[0])
      if (n === 10) {
        // Two quarterbacks already: the manager is told why, and picks someone else.
        const third = await pick(free('QB'), 'QB')
        expect(third).toMatchObject({ success: false, error: 'Position limit: You would have 3 at QB, and this league allows 2.' })
        refusals += 1
        // The pick the clock would make passes quarterbacks by, on the same rule.
        const own = await prisma.draftPick.findMany({ where: { sessionId: draft.id, rosterId }, select: { position: true } })
        const guard = await loadStarterGuard(leagueId, own.map((p) => p.position ?? ''), draft.rounds, await prisma.draftSession.findUniqueOrThrow({ where: { id: draft.id } }))
        expect([guard.withinLimits('QB'), guard.withinLimits('K'), guard.withinLimits('RB')]).toEqual([false, false, true])
      }
      expect(await pick(pid(team, n), BOARD[n]!), JSON.stringify({ overall })).toMatchObject({ success: true })
    }
    expect(refusals).toBe(TEAMS)
    expect((await prisma.draftSession.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe('completed')
  })

  it('pickups: one more quarterback needs a quarterback out', async () => {
    const { executeImmediateAddDrop } = await import('@/lib/waiver-wire/free-agent-service')
    const { mapAddDropErrorCode } = await import('@/lib/waiver-wire/addDropErrors')
    const held = await heldBy(teams[0]!)
    expect(held).toHaveLength(BOARD.length)
    const add = (addPlayerId: string, dropPlayerId: string) => executeImmediateAddDrop(leagueId, teams[0]!, { addPlayerId, dropPlayerId })

    const refused = await add(free('QB'), pid(0, 14)).then(() => null, (e: Error) => e.message)
    expect(refused).toBe('Position limit: You would have 3 at QB, and this league allows 2.')
    expect(mapAddDropErrorCode(refused!, { hasDrop: true })).toBe('POSITION_LIMIT')
    expect(await heldBy(teams[0]!)).toEqual(held)

    await add(free('QB'), pid(0, 9))
    expect(await heldBy(teams[0]!)).toContain(free('QB'))
    // A position with no limit is untouched.
    await add(free('RB'), pid(0, 14))
    expect(await heldBy(teams[0]!)).toContain(free('RB'))
  })

  it('claims: refused when filed, and again when they run if the spot has gone', async () => {
    const { createClaim } = await import('@/lib/waiver-wire/claim-service')
    const { processWaiverClaimsForLeague } = await import('@/lib/waiver-wire/process-engine')
    const claim = (dropPlayerId: string) => createClaim(leagueId, teams[1]!, { addPlayerId: free('QB', 2), dropPlayerId, faabBid: 5, userId: commissioner.id } as never)
    await expect(claim(pid(1, 14))).rejects.toThrow('Position limit: You would have 3 at QB, and this league allows 2.')

    // Filed while the league had no limit on quarterbacks; the limit is back before the run.
    expect(await save({ K: 1 })).toMatchObject({ status: 200 })
    const filed = await claim(pid(1, 14))
    expect(await save({ QB: 2, K: 1 })).toMatchObject({ status: 200 })
    const results = await processWaiverClaimsForLeague(leagueId)
    expect(results.find((r) => r.claimId === filed.id)).toMatchObject({ success: false })
    expect(await prisma.waiverClaim.findUniqueOrThrow({ where: { id: filed.id } })).toMatchObject({ status: 'failed' })
    expect(await heldBy(teams[1]!)).not.toContain(free('QB', 2))

    // The same claim with a quarterback going out is won.
    const fair = await claim(pid(1, 9))
    const won = await processWaiverClaimsForLeague(leagueId)
    expect(won.find((r) => r.claimId === fair.id), JSON.stringify(won)).toMatchObject({ success: true })
    expect(await heldBy(teams[1]!)).toContain(free('QB', 2))
  })

  it('trades: both trade systems count what each team would end up with', async () => {
    const { tradePositionLimitRefusal } = await import('@/lib/league-trade-engine/tradePositionLimits')
    const { validateRedraftTradeProposalAtCreation } = await import('@/lib/redraft/tradeProposalValidation')
    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
    const [a, b] = [teams[2]!, teams[3]!]
    const rosters = await prisma.roster.findMany({ where: { id: { in: [a, b] } }, select: { id: true, playerData: true } })
    const move = (from: string, to: string, playerId: string) => ({ itemType: 'player', itemReference: playerId, fromRosterId: from, toRosterId: to })
    const ask = (items: ReturnType<typeof move>[], actingRosterId = a) => tradePositionLimitRefusal({ leagueId, league, rosters, items, actingRosterId })

    // My running back for his quarterback: I would hold three.
    expect(await ask([move(a, b, pid(2, 1)), move(b, a, pid(3, 0))])).toBe('Position limit: You would have 3 at QB, and this league allows 2.')
    // The other way round it is his team, by name.
    expect(await ask([move(a, b, pid(2, 0)), move(b, a, pid(3, 1))])).toMatch(/^Position limit: .+ would have 3 at QB, and this league allows 2\.$/)
    // Quarterback for quarterback changes nobody's count.
    expect(await ask([move(a, b, pid(2, 0)), move(b, a, pid(3, 0))])).toBeNull()

    // The same two deals, sent and answered as the managers would. Trades open once the season starts
    // (lib/league/postDraftRosterLock.ts), which this league has no games on file to work out.
    await prisma.league.update({ where: { id: leagueId }, data: { lifecycleState: 'in_season' } })
    const { acceptAfLeagueTrade, createAfLeagueTrade } = await import('@/lib/league-trade-engine/tradeService')
    const managers: string[] = []
    for (const [i, rosterId] of [a, b].entries()) {
      const user = await prisma.appUser.create({ data: { email: `manager${i}-${tag}@createleague.invalid`, username: `manager${i}-${tag}` } })
      await prisma.roster.update({ where: { id: rosterId }, data: { platformUserId: user.id } })
      managers.push(user.id)
    }
    const deal = (give: string, get: string) => ({
      leagueId, proposedByUserId: managers[0]!, proposerRosterId: a, receiverRosterId: b,
      assets: [{ itemType: 'player' as const, itemReference: give, fromRosterId: a, toRosterId: b }, { itemType: 'player' as const, itemReference: get, fromRosterId: b, toRosterId: a }],
    })
    await expect(createAfLeagueTrade(deal(pid(2, 1), pid(3, 0)))).rejects.toMatchObject({ code: 'POSITION_LIMIT', message: 'Position limit: You would have 3 at QB, and this league allows 2.' })
    // Too many quarterbacks for the other team: that is theirs to see when they answer, with a drop in hand.
    const { id: tradeId } = await createAfLeagueTrade(deal(pid(2, 0), pid(3, 1)))
    await expect(acceptAfLeagueTrade({ tradeId, leagueId, userId: managers[1]! })).rejects.toMatchObject({ code: 'POSITION_LIMIT', message: 'Position limit: You would have 3 at QB, and this league allows 2.' })
    expect(await prisma.afLeagueTrade.findUniqueOrThrow({ where: { id: tradeId } })).toMatchObject({ status: 'pending' })

    const season = await prisma.redraftRoster.findMany({ where: { leagueId }, include: { players: { where: { droppedAt: null } } } })
    const holder = (playerId: string) => season.find((r) => r.players.some((p) => p.playerId === playerId))!
    const [ra, rb] = [holder(pid(2, 0)), holder(pid(3, 0))]
    const offer = (give: string, get: string) =>
      validateRedraftTradeProposalAtCreation({
        leagueId, seasonId: ra.seasonId, proposerRosterId: ra.id, receiverRosterId: rb.id, actorUserId: commissioner.id,
        assets: [
          { assetType: 'player', playerId: give, fromRosterId: ra.id, toRosterId: rb.id },
          { assetType: 'player', playerId: get, fromRosterId: rb.id, toRosterId: ra.id },
        ],
      } as never)
    expect(await offer(pid(2, 1), pid(3, 0))).toMatchObject({ ok: false, code: 'POSITION_LIMIT' })
    expect(await offer(pid(2, 0), pid(3, 0))).not.toMatchObject({ code: 'POSITION_LIMIT' })
  })

  it('a limit set below what a team holds takes nobody off it, and stops the next one', async () => {
    const { readPositionLimitsView } = await import('@/lib/league/positionLimitsView')
    const { executeImmediateAddDrop } = await import('@/lib/waiver-wire/free-agent-service')
    const held = await heldBy(teams[2]!)
    expect(await save({ QB: 1 })).toMatchObject({ status: 200 })
    expect(await heldBy(teams[2]!)).toEqual(held)
    const read = await readPositionLimitsView(leagueId, commissioner.id)
    if (!read.ok || !read.view.applies) throw new Error('unreachable')
    expect(read.view.over).toHaveLength(TEAMS)
    expect(read.view.over.every((row) => row.position === 'QB' && row.count === 2 && row.limit === 1 && Boolean(row.team))).toBe(true)

    // Still over the limit, and still free to make every move that does not add a quarterback.
    await executeImmediateAddDrop(leagueId, teams[2]!, { addPlayerId: free('RB', 2), dropPlayerId: pid(2, 14) })
    expect(await heldBy(teams[2]!)).toContain(free('RB', 2))

    // Turning the rule off is an empty save.
    expect(await save({})).toMatchObject({ status: 200 })
    expect(await readPositionLimitsView(leagueId, commissioner.id)).toMatchObject({ view: { limits: {}, over: [] } })
  })

  it('auctions: a full position can be put up but not won, and the room still finishes', async () => {
    const { startDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
    const { initializeAuctionForSession, nominatePlayer, placeBid, resolveAuctionWin, getAuctionStateFromSession } = await import('@/lib/live-draft-engine/auction/AuctionEngine')
    const { completeAuctionDraftNow } = await import('@/lib/live-draft-engine/auction/AuctionAutomationService')
    const { CURRENT_DRAFT_SESSION_ORDER } = await import('@/lib/draft-room/currentDraftSession')
    const id = await newLeague(`Auction ${tag}`, { draftType: 'auction' })
    expect(await save({ QB: 1, K: 1, DEF: 1 }, commissioner.id, id)).toMatchObject({ status: 200 })
    // Quarterbacks are the most wanted players in this room, so only the limit keeps a team to one.
    const order = ['QB', 'QB', 'RB', 'WR', 'QB', 'TE', 'RB', 'WR', 'K', 'DEF']
    market.rows = Array.from({ length: 150 }, (_, i) => ({ name: `Lot ${tag} ${i}`, position: order[i % order.length]!, team: CLUBS[i % CLUBS.length]!, adp: i + 1 }))
    expect(await startDraftSession(id)).toMatchObject({ ok: true })
    const read = () => prisma.draftSession.findFirstOrThrow({ where: { leagueId: id }, orderBy: CURRENT_DRAFT_SESSION_ORDER, include: { picks: true } })
    if (!getAuctionStateFromSession(await read())) expect(await initializeAuctionForSession(id)).toBe(true)
    const rosterIds = (((await read()).slotOrder ?? []) as Array<{ rosterId: string }>).map((slot) => slot.rosterId)
    const lot = (i: number) => ({ playerName: market.rows[i]!.name, position: market.rows[i]!.position, team: market.rows[i]!.team, playerId: `lot-${tag}-${i}`, byeWeek: null })
    const onClock = async () => {
      const session = await read()
      return rosterIds[(getAuctionStateFromSession(session)!.nominationOrderIndex ?? 0) % rosterIds.length]!
    }

    // One quarterback each: every nominator's own opening bid wins him.
    for (let i = 0; i < TEAMS; i++) {
      const quarterback = [0, 1, 4, 10][i]!
      expect(await nominatePlayer(id, lot(quarterback), await onClock())).toMatchObject({ success: true })
      expect(await resolveAuctionWin(id, { force: true })).toMatchObject({ success: true, sold: true })
    }
    // Everyone is at the limit. The next quarterback can be put up, at no bid, and nobody may bid on him.
    const nominator = await onClock()
    expect(await nominatePlayer(id, lot(11), nominator)).toMatchObject({ success: true })
    expect(getAuctionStateFromSession(await read())).toMatchObject({ currentBid: 0, currentBidderRosterId: null })
    for (const rosterId of rosterIds) {
      expect(await placeBid(id, rosterId, 1)).toEqual({ success: false, error: 'Position limit: You would have 2 at QB, and this league allows 1.' })
    }
    expect(await resolveAuctionWin(id, { force: true })).toMatchObject({ success: true, sold: false })

    // The rest of the draft with nobody there: it ends, full, and inside every limit.
    const done = await completeAuctionDraftNow(id, { deadlineAt: Date.now() + 10 * 60_000 })
    expect(done, JSON.stringify(done)).toMatchObject({ completed: true })
    const picks = (await read()).picks
    for (const rosterId of rosterIds) {
      const own = picks.filter((pick) => pick.rosterId === rosterId).map((pick) => pick.position)
      expect(own).toHaveLength(BOARD.length)
      for (const position of ['QB', 'K', 'DEF']) expect(own.filter((p) => p === position).length, `${position} on ${rosterId}`).toBeLessThanOrEqual(1)
    }
  })
})
