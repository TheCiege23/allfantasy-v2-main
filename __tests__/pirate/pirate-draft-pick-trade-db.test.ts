// @vitest-environment node
/**
 * Pirate drafts with pick trades, in PostgreSQL, in all seven sports: the league is made by the wizard's own code,
 * two managers trade picks through the routes the draft room calls, every pick goes through the live draft engine,
 * and the finished draft is finalized and graded by the production job.
 *
 * What it proves (owner, 2026-12-24: "turn on pick trading in Pirate drafts"):
 *   - pick trading is on in a new Pirate League, only the commissioner can turn it off, and off refuses offers;
 *   - a traded pick is made by its new team, lands on that team's season roster, and counts in that team's grade;
 *   - Pirate Keeper: a pick that holds a keeper cannot be offered or asked for, and the keeper stays with his team.
 *
 * Who is signed in, the clock and outbound notifications are the only stubs. Runs only against the disposable local
 * `createleague` database (.github/workflows/create-league-db.yml).
 */
import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const enabled = process.env.RUN_CREATE_LEAGUE_DB === '1'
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
vi.mock('next/cache', async (load) => ({ ...(await load<Record<string, unknown>>()), revalidatePath: () => undefined, revalidateTag: () => undefined }))
vi.mock('@/lib/meta-capi', async (load) => ({ ...(await load<Record<string, unknown>>()), trackMetaServerEvent: async () => ({ ok: true, skipped: true }) }))
vi.mock('@/lib/draft-notifications', async (load) =>
  Object.fromEntries(Object.keys(await load<Record<string, unknown>>()).map((name) => [name, vi.fn(async () => undefined)])),
)
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: vi.fn(async () => undefined) }))
vi.mock('@/lib/trade-ai-dm/TradeAIDMService', () => ({ sendPrivateTradeAIDM: vi.fn(async () => undefined) }))
vi.mock('@/lib/commentary-engine', () => ({ onTradeReaction: vi.fn(async () => undefined), onDraftPick: vi.fn(async () => undefined) }))
vi.mock('@/lib/chat-notifications/tradeOfferDm', () => ({ queueTradeStatusInDm: vi.fn(), postTradeOfferToDm: vi.fn(async () => undefined) }))
vi.mock('@/lib/draft-room/postDraftPickChatEvent', () => ({ postDraftPickChatEvent: vi.fn(async () => undefined) }))
vi.mock('@/lib/roster-engine/RosterEngineRegistry', async () => (await import('../dynasty-sim/rosterRegistryEsm')).buildEsmRosterRegistryModule())

/** Before each sport's season, on a team its players could be on, and the order each team drafts positions in. */
const SPORTS = {
  NFL: { day: Date.UTC(2026, 7, 20, 16), team: 'KC', board: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'RB', 'K', 'DEF', 'WR', 'RB', 'QB', 'TE', 'WR', 'RB', 'WR'] },
  NBA: { day: Date.UTC(2026, 9, 1, 16), team: 'BOS', board: ['PG', 'SG', 'SF', 'PF', 'C'] },
  NHL: { day: Date.UTC(2026, 8, 25, 16), team: 'BOS', board: ['C', 'LW', 'RW', 'D', 'G', 'C', 'LW', 'RW', 'D', 'D'] },
  MLB: { day: Date.UTC(2026, 2, 10, 16), team: 'BOS', board: ['C', '1B', '2B', '3B', 'SS', 'OF', 'OF', 'OF', 'SP', 'SP', 'RP', 'RP'] },
  NCAAF: { day: Date.UTC(2026, 7, 15, 16), team: 'Alabama', board: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'RB', 'WR'] },
  NCAAB: { day: Date.UTC(2026, 9, 20, 16), team: 'Duke', board: ['G', 'G', 'F', 'F', 'C'] },
  SOCCER: { day: Date.UTC(2026, 7, 1, 16), team: 'Arsenal', board: ['GK', 'DEF', 'DEF', 'DEF', 'MID', 'MID', 'MID', 'FWD', 'FWD'] },
} as const
type Sport = keyof typeof SPORTS

describe.skipIf(!enabled)('a Pirate draft with pick trades, in a real database', () => {
  afterEach(() => vi.useRealTimers())
  afterAll(async () => {
    vi.unstubAllGlobals()
    await (await import('@/lib/prisma')).prisma.$disconnect()
  })

  async function open(sport: Sport, base: 'redraft' | 'keeper') {
    const { prisma } = await import('@/lib/prisma')
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    const { submitCreateLeagueV2 } = await import('@/lib/create-league-v2/submit')
    const { analyzeCreateLeagueCompletion } = await import('@/lib/create-league-v2/form-completion')
    const { DEFAULT_V2_STATE } = await import('@/lib/create-league-v2/state')
    const wizard = await import('@/components/create-league-v2/CreateLeagueWizard')
    const { buildSessionSnapshot, startDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
    const { CURRENT_DRAFT_SESSION_ORDER } = await import('@/lib/draft-room/currentDraftSession')
    const { submitPick } = await import('@/lib/live-draft-engine/PickSubmissionService')
    const { runKeeperAutomationTick } = await import('@/lib/live-draft-engine/keeper')
    const { PIRATE_TEAM_COUNT_OPTIONS } = await import('@/lib/pirate/creation')
    const { assignLeagueSeat } = await import('@/lib/league/leagueSeats')
    const proposals = await import('@/app/api/leagues/[leagueId]/draft/trade-proposals/route')
    const responses = await import('@/app/api/leagues/[leagueId]/draft/trade-proposals/[proposalId]/respond/route')
    const inventory = await import('@/app/api/leagues/[leagueId]/draft/trade-builder/inventory/route')
    const draftSettings = await import('@/app/api/leagues/[leagueId]/draft/settings/route')
    const leagueSettings = await import('@/app/api/league/settings/route')

    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(SPORTS[sport].day))
    const tag = randomUUID().slice(0, 8)
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Create league test' }, update: {} })
    const person = async (name: string) => {
      const row = await prisma.appUser.create({ data: { email: `${name}-${tag}@createleague.invalid`, username: `${name}-${tag}` } })
      return { id: row.id, email: row.email! }
    }
    const commish = await person('commish')
    const rival = await person('rival')
    session.user = commish
    // Nothing else may be called: a mail, a text or a model request would throw here.
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = typeof input === 'string' ? input : input instanceof URL ? input.pathname : new URL(input.url).pathname
      if (path !== '/api/leagues') throw new Error(`unexpected request in test: ${path}`)
      return postCreateLeague(new Request('http://127.0.0.1/api/leagues', init))
    })

    let state = { ...DEFAULT_V2_STATE, ...wizard.nextStateForSport(DEFAULT_V2_STATE, sport as never) }
    state = { ...state, ...wizard.nextStateForLeagueType(state, 'pirate' as never), leagueTypeTouched: true }
    state = { ...state, pirateBaseFormat: base, name: `Pirate ${sport} ${tag}`, nameTouched: true, draftScheduleLater: true, teamCount: PIRATE_TEAM_COUNT_OPTIONS[sport][0]! }
    expect(analyzeCreateLeagueCompletion(state).map((issue) => issue.code)).toEqual([])
    const created = await submitCreateLeagueV2(state)
    expect(created, JSON.stringify(created)).toMatchObject({ ok: true })
    const leagueId = (created as { leagueId: string }).leagueId

    const seats = (await prisma.draftSession.findFirstOrThrow({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })).slotOrder as Array<{ slot: number; rosterId: string }>
    const mine = (await prisma.roster.findFirstOrThrow({ where: { leagueId, platformUserId: commish.id } })).id
    const theirs = seats.find((s) => s.rosterId !== mine)!.rosterId
    const seated = await prisma.$transaction((tx) => assignLeagueSeat(tx, { leagueId, rosterId: theirs, userId: rival.id }))
    expect(seated, JSON.stringify(seated)).toMatchObject({ ok: true })
    const slotOf = (rosterId: string) => seats.find((s) => s.rosterId === rosterId)!.slot

    const ctx = { params: Promise.resolve({ leagueId }) }
    const url = `http://127.0.0.1/api/leagues/${leagueId}`
    const send = (path: string, method: string, body?: unknown) =>
      new NextRequest(`${url}${path}`, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) })
    const as = async <T,>(user: typeof commish, run: () => Promise<T>) => {
      session.user = user
      try { return await run() } finally { session.user = commish }
    }
    return {
      prisma, leagueId, commish, rival, mine, theirs, tag,
      draft: () => prisma.draftSession.findFirstOrThrow({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER }),
      start: async () => {
        const started = await startDraftSession(leagueId)
        expect(started.ok, JSON.stringify(started)).toBe(true)
      },
      onTheClock: async () => (await buildSessionSnapshot(leagueId, new Date(), null, { skipRepair: true }))?.currentPick ?? null,
      switchTo: (user: typeof commish, on: boolean) =>
        as(user, async () => (await draftSettings.PATCH(send('/draft/settings', 'PATCH', { pickTradeEnabled: on }), ctx)).status),
      /** What League Settings shows, read the way the hub reads it. */
      hubSwitch: async () => {
        const res = await leagueSettings.GET(new NextRequest(`http://127.0.0.1/api/league/settings?leagueId=${leagueId}`))
        return ((await res.json()) as { league: { draftRoomPickTrading?: boolean } }).league.draftRoomPickTrading
      },
      /** The commissioner's team offers its pick in `give` for the rival's pick in `get`. */
      offer: async (give: number, get: number) => {
        const res = await proposals.POST(send('/draft/trade-proposals', 'POST', {
          giveRound: give, giveSlot: slotOf(mine), receiveRound: get, receiveSlot: slotOf(theirs), receiverRosterId: theirs,
        }), ctx)
        const json = (await res.json()) as { error?: string; proposal?: { id: string } }
        return { status: res.status, error: json.error, id: json.proposal?.id }
      },
      accept: (proposalId: string) =>
        as(rival, async () => {
          const res = await responses.POST(send(`/draft/trade-proposals/${proposalId}/respond`, 'POST', { action: 'accept' }), { params: Promise.resolve({ leagueId, proposalId }) })
          return { status: res.status, error: ((await res.json()) as { error?: string }).error }
        }),
      tradable: async () => {
        const res = await inventory.GET(send('/draft/trade-builder/inventory', 'GET'), ctx)
        return ((await res.json()) as { mine: Array<{ round: number }> }).mine.map((p) => p.round)
      },
      /** Picks until the board reaches `until`, a kept player going in by himself when his pick comes up. */
      pickThrough: async (until: number, count: Map<string, number>) => {
        for (;;) {
          if (base === 'keeper') await runKeeperAutomationTick(leagueId)
          const current = await buildSessionSnapshot(leagueId, new Date(), null, { skipRepair: true })
          if (!current?.currentPick || current.currentPick.overall > until) return
          const { overall, rosterId } = current.currentPick
          const n = count.get(rosterId) ?? 0
          count.set(rosterId, n + 1)
          const board = SPORTS[sport].board
          const result = await submitPick({
            leagueId, rosterId, playerId: `${tag}-${overall}`, playerName: `Player ${tag} ${overall}`, position: board[n % board.length]!, team: SPORTS[sport].team,
            madeByUserId: commish.id, source: 'user', expectedOverall: overall,
          })
          expect(result.success, JSON.stringify({ sport, overall, result })).toBe(true)
        }
      },
    }
  }

  /** The production job for a finished draft: rosters, season, then grades. */
  async function finish(prisma: Awaited<ReturnType<typeof open>>['prisma'], leagueId: string, sessionId: string) {
    const { prepareLeague, retryGrades } = await import('@/lib/live-draft-engine/finalizationJob')
    const { getDraftResults } = await import('@/lib/post-draft-manager-ranking')
    // The last pick starts the job in the background; this waits for it, and runs whatever it has not reached.
    for (let i = 0; i < 60; i++) {
      const job = await prisma.draftFinalization.findFirst({ where: { leagueId, sessionId } })
      if (job?.gradedAt) break
      if (job?.state === 'ready') await retryGrades(leagueId, sessionId)
      else if (job?.state !== 'processing') await prepareLeague(leagueId, sessionId)
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    const job = await prisma.draftFinalization.findFirstOrThrow({ where: { leagueId, sessionId } })
    expect({ state: job.state, issue: job.issue, graded: Boolean(job.gradedAt) }).toEqual({ state: 'ready', issue: null, graded: true })
    return (await getDraftResults(leagueId))!
  }

  /** The players on a team's season roster. */
  async function seasonPlayers(prisma: Awaited<ReturnType<typeof open>>['prisma'], rosterId: string) {
    const { redraftRosterId } = await prisma.roster.findUniqueOrThrow({ where: { id: rosterId }, select: { redraftRosterId: true } })
    return (await prisma.redraftRosterPlayer.findMany({ where: { rosterId: redraftRosterId!, droppedAt: null }, select: { playerId: true } })).map((p) => p.playerId)
  }

  it.each(Object.keys(SPORTS) as Sport[])('%s: picks are traded, made by their new teams, finalized and graded', async (sport) => {
    const d = await open(sport, 'redraft')
    const league = await d.prisma.league.findUniqueOrThrow({ where: { id: d.leagueId } })
    expect(league.leagueType).toBe('pirate')

    // The switch: on in a new league, the commissioner's alone, and off means off.
    expect(await d.hubSwitch()).toBe(true)
    await d.start()
    expect(await d.switchTo(d.rival, false)).toBe(403)
    expect(await d.switchTo(d.commish, false)).toBe(200)
    expect(await d.hubSwitch()).toBe(false)
    expect(await d.offer(1, 1)).toMatchObject({ status: 403, error: 'Draft pick trading is disabled in draft settings.' })
    expect(await d.switchTo(d.commish, true)).toBe(200)
    expect(await d.hubSwitch()).toBe(true)

    // Before the first pick: first-rounder for first-rounder. The clock follows the pick.
    const slots = (await d.draft()).slotOrder as Array<{ slot: number; rosterId: string }>
    const first = await d.offer(1, 1)
    expect(first, first.error).toMatchObject({ status: 200 })
    expect(await d.accept(first.id!)).toMatchObject({ status: 200 })
    const openerOwner = slots.find((s) => s.slot === 1)!.rosterId
    const expectedOpener = openerOwner === d.mine ? d.theirs : openerOwner === d.theirs ? d.mine : openerOwner
    expect((await d.onTheClock())?.rosterId).toBe(expectedOpener)

    // Turned off while an offer waits: it cannot be accepted until the commissioner turns it back on.
    const count = new Map<string, number>()
    const { teamCount, rounds, id: sessionId } = await d.draft()
    await d.pickThrough(teamCount * 2, count)
    expect((await d.offer(1, 3)).error).toMatch(/only offer picks|already on the board/)
    const second = await d.offer(4, 3)
    expect(second, second.error).toMatchObject({ status: 200 })
    expect(await d.switchTo(d.commish, false)).toBe(200)
    expect(await d.accept(second.id!)).toMatchObject({ status: 403 })
    expect(await d.switchTo(d.commish, true)).toBe(200)
    expect(await d.accept(second.id!)).toMatchObject({ status: 200 })

    await d.pickThrough(teamCount * rounds, count)
    expect((await d.draft()).status).toBe('completed')
    const picks = await d.prisma.draftPick.findMany({ where: { sessionId }, orderBy: { overall: 'asc' } })
    expect(picks).toHaveLength(teamCount * rounds)
    const slotOf = (rosterId: string) => slots.find((s) => s.rosterId === rosterId)!.slot
    const madeWith = (round: number, original: string) => picks.find((p) => p.round === round && p.slot === slotOf(original))!
    const moved = [
      { pick: madeWith(1, d.mine), to: d.theirs }, { pick: madeWith(1, d.theirs), to: d.mine },
      { pick: madeWith(4, d.mine), to: d.theirs }, { pick: madeWith(3, d.theirs), to: d.mine },
    ]
    for (const { pick, to } of moved) expect(pick.rosterId, `pick ${pick.overall}`).toBe(to)

    // Finalized: every team has its full season roster, the traded picks on their new teams.
    const results = await finish(d.prisma, d.leagueId, sessionId)
    for (const { rosterId } of slots) {
      const drafted = picks.filter((p) => p.rosterId === rosterId).map((p) => p.playerId!)
      expect(drafted).toHaveLength(rounds)
      expect((await seasonPlayers(d.prisma, rosterId)).sort()).toEqual([...drafted].sort())
    }

    // Graded: every team, each on the picks it made.
    expect(results.managerRankings.map((r) => r.rosterId).sort()).toEqual(slots.map((s) => s.rosterId).sort())
    for (const { pick, to } of moved) {
      const graded = results.managerRankings.find((r) => r.picks.some((p) => p.overall === pick.overall))
      expect(graded?.rosterId, `grade for pick ${pick.overall}`).toBe(to)
    }
    expect(results.managerRankings.every((r) => r.grade && r.pickCount === rounds)).toBe(true)
    expect(await d.prisma.draftGrade.count({ where: { leagueId: d.leagueId } })).toBe(teamCount)
  })

  it('Pirate Keeper: a pick that holds a keeper stays put, and its keeper stays with his team', async () => {
    const d = await open('NFL', 'keeper')
    const league = await d.prisma.league.findUniqueOrThrow({ where: { id: d.leagueId } })
    expect(league).toMatchObject({ leagueType: 'keeper', leagueVariant: 'pirate' })
    expect(await d.hubSwitch()).toBe(true)

    // One keeper a team, the commissioner's in round 2 and the rival's in round 3, as the keeper placement writes them.
    const { id: sessionId } = await d.draft()
    const keep = (rosterId: string, roundCost: number, name: string) => ({ rosterId, roundCost, playerName: `${name} ${d.tag}`, position: 'RB', team: 'KC', playerId: `${d.tag}-${name}` })
    await d.prisma.draftSession.update({
      where: { id: sessionId },
      data: { keeperConfig: { maxKeepers: 1 }, keeperSelections: [keep(d.mine, 2, 'keeper-mine'), keep(d.theirs, 3, 'keeper-theirs')] },
    })
    await d.start()

    const refusal = { status: 400, error: 'That pick holds a keeper, so it cannot be traded.' }
    expect(await d.offer(2, 1)).toMatchObject(refusal)
    expect(await d.offer(1, 3)).toMatchObject(refusal)
    expect(await d.prisma.draftPickTradeProposal.count({ where: { sessionId } })).toBe(0)
    expect(await d.tradable()).not.toContain(2)
    expect(await d.tradable()).toContain(3)

    const fair = await d.offer(3, 2)
    expect(fair, fair.error).toMatchObject({ status: 200 })
    expect(await d.accept(fair.id!)).toMatchObject({ status: 200 })

    const count = new Map<string, number>()
    const { teamCount, rounds } = await d.draft()
    await d.pickThrough(teamCount * rounds, count)
    expect((await d.draft()).status).toBe('completed')
    await finish(d.prisma, d.leagueId, sessionId)
    expect(await seasonPlayers(d.prisma, d.mine)).toContain(`${d.tag}-keeper-mine`)
    expect(await seasonPlayers(d.prisma, d.theirs)).toContain(`${d.tag}-keeper-theirs`)
    for (const rosterId of [d.mine, d.theirs]) expect(await seasonPlayers(d.prisma, rosterId)).toHaveLength(rounds)
  })
})
