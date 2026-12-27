// @vitest-environment node
/**
 * From its second season on, a Devy league holds a devy draft after the rookie draft, and a Campus to Canton league a
 * college draft. Until 2026-12-27 nothing opened one, so a spot a promoted player left stayed empty for good.
 *
 * Each league is made by the wizard's own submit and every draft is run by the clock's auto-pick, except one pick: a team
 * takes a prospect another team dropped. Only the roster and the round counts are shortened, so three drafts stay quick.
 *
 * Runs only against the disposable local `createleague` database (.github/workflows/create-league-db.yml).
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const enabled = process.env.RUN_YEARLY_DEVY_DRAFT_DB === '1'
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

const NOW = new Date('2026-11-02T15:00:00Z')
/** The next spring, when a rookie draft is held. A day apart, so neither league reads a player list the other loaded. */
const SPRING = { devy: new Date('2027-06-01T15:00:00Z'), c2c: new Date('2027-06-03T15:00:00Z') }
const LATER = new Date('2030-01-01T00:00:00Z')
/** The fewest the wizard offers. */
const TEAMS = 8

describe.runIf(enabled)('the devy or college draft that follows a rookie draft', () => {
  let prisma: typeof import('@/lib/prisma').prisma
  let wizard: typeof import('@/components/create-league-v2/CreateLeagueWizard')
  let submitCreateLeagueV2: typeof import('@/lib/create-league-v2/submit').submitCreateLeagueV2
  let defaults: typeof import('@/lib/create-league-v2/state').DEFAULT_V2_STATE
  let order: typeof import('@/lib/draft-room/currentDraftSession').CURRENT_DRAFT_SESSION_ORDER
  let rosterSettings: typeof import('@/app/api/commissioner/leagues/[leagueId]/roster-settings/route')
  const tag = randomUUID().slice(0, 8)
  const numericTag = Number(BigInt(`0x${tag}`))

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    ;({ prisma } = await import('@/lib/prisma'))
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    wizard = await import('@/components/create-league-v2/CreateLeagueWizard')
    ;({ submitCreateLeagueV2 } = await import('@/lib/create-league-v2/submit'))
    ;({ DEFAULT_V2_STATE: defaults } = await import('@/lib/create-league-v2/state'))
    ;({ CURRENT_DRAFT_SESSION_ORDER: order } = await import('@/lib/draft-room/currentDraftSession'))
    rosterSettings = await import('@/app/api/commissioner/leagues/[leagueId]/roster-settings/route')
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Yearly devy draft' }, update: {} })
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = typeof input === 'string' ? input : input instanceof URL ? input.pathname : new URL(input.url).pathname
      if (path !== '/api/leagues') throw new Error(`unexpected request in test: ${path}`)
      return postCreateLeague(new Request('http://127.0.0.1/api/leagues', init))
    })
    await seedPlayers()
  }, 1_200_000)

  afterAll(async () => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
  })

  /** Sleeper's player ids are digits only; a rookie with any other id is not recognised as one. */
  let nextSleeperId = 90_000_000_000 + numericTag * 10
  const pro = (name: string, position: string, yearsExp: number) => {
    const id = String(nextSleeperId++)
    return { id, sport: 'NFL', externalId: id, sleeperId: id, name, position, team: 'KC', yearsExp, source: 'sleeper', status: 'ACTIVE', fetchedAt: NOW, expiresAt: LATER }
  }
  const forgetStoredPlayerLists = () => prisma.sportsDataCache.deleteMany({ where: { cacheKey: { startsWith: 'api:' } } })

  async function seedPlayers() {
    await prisma.devyRights.deleteMany({ where: { league: { sport: 'NFL' } } })
    await prisma.devyPlayer.deleteMany({ where: { sport: 'NCAAF' } })
    await prisma.sportsPlayer.createMany({
      data: ['QB', 'RB', 'WR', 'TE'].flatMap((position) => Array.from({ length: 30 }, (_, i) => pro(`Pro ${tag} ${position} ${i}`, position, 4))) as never,
    })
    let n = 0
    await prisma.devyPlayer.createMany({
      data: ['QB', 'RB', 'WR', 'TE'].flatMap((position) => Array.from({ length: 15 }, (_, i) => {
        const name = `College ${tag} ${position} ${i}`
        return { name, normalizedName: name.toLowerCase(), position, school: 'Georgia', sport: 'NCAAF', devyValue: 500 - i, devyAdp: i + 1, cfbdId: String(numericTag + n++) }
      })),
    })
    await forgetStoredPlayerLists()
  }

  /** The year's rookies, as the Sleeper import stores them. A rookie draft takes nobody else. */
  async function seedRookieClass(key: string, year: number) {
    const { NFL_CLASS_KEY } = await import('@/lib/draft-room/nflDraftClass')
    const rookies = ['QB', 'RB', 'WR', 'TE'].flatMap((position) => Array.from({ length: 6 }, (_, i) => pro(`Rookie ${key} ${position} ${i}`, position, 0)))
    await prisma.sportsPlayer.createMany({ data: rookies as never })
    const stored = { data: rookies.map((p) => ({ id: p.id, name: p.name, year })), expiresAt: LATER }
    await prisma.sportsDataCache.upsert({ where: { cacheKey: NFL_CLASS_KEY }, create: { cacheKey: NFL_CLASS_KEY, ...stored }, update: stored })
    await forgetStoredPlayerLists()
    return new Set(rookies.map((p) => p.id))
  }

  async function createLeague(concept: 'devy' | 'c2c', seats: Slots) {
    const key = randomUUID().slice(0, 8)
    const user = await prisma.appUser.create({ data: { email: `yearly-${key}@createleague.invalid`, username: `yearly-${key}` } })
    session.user = { id: user.id, email: user.email! }
    let state = { ...defaults, ...wizard.nextStateForSport(defaults, 'NFL' as never) }
    state = { ...state, ...wizard.nextStateForLeagueType(state, concept as never), leagueTypeTouched: true, name: `Yearly ${concept} ${key}`, nameTouched: true, draftScheduleLater: true, teamCount: TEAMS }
    state = { ...state, dynasty: { ...state.dynasty, mergedCollegeDraft: true } }
    const created = await submitCreateLeagueV2(state)
    expect(created, JSON.stringify(created)).toMatchObject({ ok: true })
    const leagueId = (created as { leagueId: string }).leagueId
    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
    const saved = (league.settings as Obj).nfl_roster_config.slots as Slots
    const slots = Object.fromEntries(Object.keys(saved).map((slot) => [slot, seats[slot] ?? 0]))
    const res = await rosterSettings.PUT(new Request('http://127.0.0.1/x', { method: 'PUT', body: JSON.stringify({ templateKey: 'custom', slots }) }) as never, { params: Promise.resolve({ leagueId }) })
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200)
    // One round of each yearly draft.
    expect((await prisma.dynastyLeagueConfig.updateMany({ where: { leagueId }, data: { rookieDraftRounds: 1 } })).count).toBe(1)
    const rounds = concept === 'devy'
      ? await prisma.devyLeagueConfig.updateMany({ where: { leagueId }, data: { devyDraftRounds: 1 } })
      : await prisma.c2CLeagueConfig.updateMany({ where: { leagueId }, data: { collegeDraftRounds: 1, mergedRookieCollegeDraft: false } })
    expect(rounds.count).toBe(1)
    return { leagueId, key, userId: user.id, year: league.season! }
  }

  const newestDraft = (leagueId: string) => prisma.draftSession.findFirstOrThrow({ where: { leagueId }, orderBy: order })

  /** Every pick by the clock's own auto-pick. `firstPick` makes the first one instead. */
  async function runDraft(leagueId: string, firstPick?: (rosterId: string) => Promise<void>) {
    const { startDraftSession, buildSessionSnapshot } = await import('@/lib/live-draft-engine/DraftSessionService')
    const { submitBestAvailableAutopickForExpiredTimer } = await import('@/lib/live-draft-engine/autopickBestAvailableSubmit')
    const draft = await newestDraft(leagueId)
    const started = await startDraftSession(leagueId)
    expect(started.ok, JSON.stringify(started)).toBe(true)
    for (let overall = 1; overall <= draft.rounds * draft.teamCount; overall++) {
      const current = (await buildSessionSnapshot(leagueId, new Date(), null, { skipRepair: true }))?.currentPick
      if (overall === 1 && firstPick) {
        await firstPick(current!.rosterId)
        continue
      }
      const auto = await submitBestAvailableAutopickForExpiredTimer(leagueId, current!.rosterId, overall)
      expect(auto.ok, JSON.stringify({ overall, round: current!.round, label: draft.draftModeLabel, auto })).toBe(true)
    }
    const done = await prisma.draftSession.findUniqueOrThrow({ where: { id: draft.id }, include: { picks: { orderBy: { overall: 'asc' } } } })
    expect(done.status).toBe('completed')
    return done
  }

  /** What a manager does on the Team page: the player leaves the league roster and the season roster. */
  async function drop(leagueId: string, rosterId: string, playerId: string) {
    const { removePlayerFromRosterData } = await import('@/lib/waiver-wire/roster-utils')
    const roster = await prisma.roster.findUniqueOrThrow({ where: { id: rosterId } })
    await prisma.roster.update({ where: { id: rosterId }, data: { playerData: removePlayerFromRosterData(roster.playerData, playerId) as never } })
    await prisma.redraftRosterPlayer.updateMany({ where: { playerId, droppedAt: null, roster: { leagueId } }, data: { droppedAt: new Date() } })
  }

  const collegeOf = async (leagueId: string) => {
    const { collegePlayerIds } = await import('@/lib/c2c/campusLineup')
    const rosters = await prisma.roster.findMany({ where: { leagueId }, select: { id: true, playerData: true } })
    return new Map(rosters.map((r) => [r.id, [...collegePlayerIds(r.playerData)]]))
  }
  /** Active season players by id, with the season team that has each. */
  const prosIn = async (seasonId: string) =>
    new Map((await prisma.redraftRosterPlayer.findMany({ where: { droppedAt: null, roster: { seasonId } }, select: { playerId: true, rosterId: true } })).map((r) => [r.playerId, r.rosterId]))

  async function openRookieDraft(leagueId: string, userId: string, finishedSeasonId: string) {
    const { createNextLeagueDraft } = await import('@/lib/live-draft-engine/createNextLeagueDraft')
    await prisma.redraftSeason.update({ where: { id: finishedSeasonId }, data: { status: 'complete' } })
    await prisma.league.update({ where: { id: leagueId }, data: { lifecycleState: 'offseason', status: 'complete' } })
    return createNextLeagueDraft(leagueId, userId)
  }

  it.each([
    ['devy', { QB: 1, RB: 1, WR: 1, BN: 3, DEVY: 3 }, 'devy_pick'],
    ['c2c', { QB: 1, RB: 1, WR: 1, BN: 3, C2C_BN: 3 }, 'c2c_college'],
  ] as const)('%s: opens after the rookie draft, offers only free prospects, and starts the season', async (concept, seats, assetType) => {
    const { submitPick } = await import('@/lib/live-draft-engine/PickSubmissionService')
    const { getResolvedDraftPoolForLeague } = await import('@/lib/draft-room/getResolvedDraftPoolForLeague')
    vi.setSystemTime(NOW)
    const { leagueId, key, userId, year } = await createLeague(concept, seats)

    await runDraft(leagueId)
    expect(await prisma.draftSession.count({ where: { leagueId } }), 'a first season has its own college rounds, and no yearly draft').toBe(1)
    const first = await prisma.redraftSeason.findFirstOrThrow({ where: { leagueId } })
    expect(first.status).toBe('active')
    const startup = await collegeOf(leagueId)
    expect([...startup.values()].map((ids) => ids.length)).toEqual(Array(TEAMS).fill(3))

    // ── Year two: the rookie draft ──────────────────────────────────────────────────────────────────────
    vi.setSystemTime(SPRING[concept])
    const rookieClass = await seedRookieClass(key, year + 1)
    expect(await openRookieDraft(leagueId, userId, first.id)).toMatchObject({ ok: true, kind: 'rookie', season: year + 1 })
    // A date the commissioner set for the rookie draft must not start the next one.
    await prisma.leagueSettings.updateMany({ where: { leagueId }, data: { draftDateUtc: new Date(SPRING[concept].getTime() + 60_000) } })
    const rookieDraft = await runDraft(leagueId)
    expect(rookieDraft.picks.map((p) => rookieClass.has(p.playerId!))).toEqual(Array(TEAMS).fill(true))

    // ── It opens the devy draft ─────────────────────────────────────────────────────────────────────────
    const opened = await newestDraft(leagueId)
    const draftType = concept === 'devy'
      ? (await prisma.devyLeagueConfig.findUniqueOrThrow({ where: { leagueId } })).devyDraftType
      : (await prisma.c2CLeagueConfig.findUniqueOrThrow({ where: { leagueId } })).collegeDraftType
    expect(opened, 'with the league\'s own rounds and draft type').toMatchObject({ status: 'pre_draft', draftModeLabel: 'college', draftType, rounds: 1, teamCount: TEAMS })
    expect(concept === 'devy' ? opened.devyConfig : opened.c2cConfig).toMatchObject({ enabled: true, annualSeason: year + 1 })
    const slots = (value: unknown) => (value as Array<{ rosterId: string }>).map((s) => s.rosterId)
    expect(slots(opened.slotOrder), 'in the rookie draft\'s order').toEqual(slots(rookieDraft.slotOrder))
    expect((await prisma.leagueSettings.findUnique({ where: { leagueId } }))?.draftDateUtc ?? null).toBeNull()
    expect(await prisma.leagueEvent.count({ where: { leagueId, eventType: 'yearly_college_draft_opened' } }), 'members are told once').toBe(1)

    // The rookies are on their teams already, and the season still waits.
    const second = await prisma.redraftSeason.findFirstOrThrow({ where: { leagueId, season: year + 1 } })
    expect(second.status).toBe('setup')
    expect((await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })).lifecycleState).toBe('pre_draft')
    const afterRookies = await prosIn(second.id)
    expect(rookieDraft.picks.every((p) => afterRookies.has(p.playerId!)), 'every rookie joined the season').toBe(true)
    expect(afterRookies.size, 'with everyone who carried over').toBe(TEAMS * 7)

    // ── Moves before it: a rookie is dropped, a rookie is traded, and a prospect is dropped ─────────────
    const [cut, moved] = rookieDraft.picks
    await drop(leagueId, cut!.rosterId, cut!.playerId!)
    const otherTeam = [...afterRookies.values()].find((id) => id !== afterRookies.get(moved!.playerId!))!
    await prisma.redraftRosterPlayer.updateMany({ where: { playerId: moved!.playerId!, droppedAt: null, roster: { seasonId: second.id } }, data: { rosterId: otherTeam } })
    const onClock = slots(opened.slotOrder)[0]!
    const dropper = slots(opened.slotOrder)[1]!
    const free = startup.get(dropper)![0]!
    await drop(leagueId, dropper, free)

    // ── The board: nobody a team holds, and the prospect who was dropped ────────────────────────────────
    const heldNow = [...(await collegeOf(leagueId)).values()].flat()
    expect(heldNow).toHaveLength(TEAMS * 3 - 1)
    const pool = await getResolvedDraftPoolForLeague(leagueId, { limit: 500 })
    const board = (pool.entries as Obj[]).map((e) => String(e.playerId ?? e.id))
    expect(board.filter((id) => heldNow.includes(id)), 'held prospects on the board').toEqual([])
    expect(board).toContain(free)
    // This league starts no tight end, so the board leaves them off, as it does in its first draft.
    const prospects = await prisma.devyPlayer.findMany({ where: { sport: 'NCAAF', position: { in: ['QB', 'RB', 'WR'] } }, select: { id: true } })
    expect([...board].sort(), 'every free prospect this league can play, and nobody else').toEqual(prospects.map((p) => p.id).filter((id) => !heldNow.includes(id)).sort())

    // ── The draft ───────────────────────────────────────────────────────────────────────────────────────
    const held = await prisma.devyPlayer.findUniqueOrThrow({ where: { id: startup.get(dropper)![1]! } })
    const target = await prisma.devyPlayer.findUniqueOrThrow({ where: { id: free } })
    const devyDraft = await runDraft(leagueId, async (rosterId) => {
      expect(rosterId).toBe(onClock)
      const take = (p: typeof target) => submitPick({ leagueId, rosterId, playerId: p.id, playerName: p.name, position: p.position, team: p.school, madeByUserId: userId, source: 'user', expectedOverall: 1 })
      expect(await take(held), 'a prospect another team holds').toMatchObject({ success: false })
      const taken = await take(target)
      expect(taken.success, JSON.stringify(taken)).toBe(true)
    })
    expect(devyDraft.id).toBe(opened.id)
    expect(devyDraft.picks.map((p) => p.assetType)).toEqual(Array(TEAMS).fill(assetType))
    expect(new Set([...heldNow, ...devyDraft.picks.map((p) => p.playerId!)]).size, 'nobody was drafted twice').toBe(TEAMS * 4 - 1)

    // Every prospect is on the team that drafted him, with one right, and the season has started.
    const college = await collegeOf(leagueId)
    for (const pick of devyDraft.picks) expect(college.get(pick.rosterId), pick.playerName).toContain(pick.playerId)
    const rights = await prisma.devyRights.findMany({ where: { leagueId } })
    for (const [rosterId, ids] of college) for (const id of ids) expect(rights.filter((r) => r.devyPlayerId === id).map((r) => r.rosterId)).toEqual([rosterId])
    expect(await prisma.draftFinalization.findUnique({ where: { sessionId: devyDraft.id }, select: { state: true, issue: true } })).toEqual({ state: 'ready', issue: null })
    expect((await prisma.redraftSeason.findUniqueOrThrow({ where: { id: second.id } })).status).toBe('active')
    expect(await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })).toMatchObject({ season: year + 1 })

    // The moves made between the two drafts stand.
    const started = await prosIn(second.id)
    expect(started.has(cut!.playerId!), 'the dropped rookie is a free agent').toBe(false)
    expect(started.get(moved!.playerId!), 'the traded rookie stays traded').toBe(otherTeam)
    expect(started.size).toBe(TEAMS * 7 - 1)
    expect([...started.keys()].some((id) => devyDraft.picks.some((p) => p.playerId === id)), 'a prospect is not a season player').toBe(false)
    const links = await prisma.roster.findMany({ where: { leagueId }, select: { redraftRoster: { select: { seasonId: true } } } })
    expect(new Set(links.map((l) => l.redraftRoster?.seasonId))).toEqual(new Set([second.id]))

    // ── Year three opens with a rookie draft again, not a copy of the devy draft ────────────────────────
    expect(await openRookieDraft(leagueId, userId, second.id)).toMatchObject({ ok: true, kind: 'rookie', season: year + 2 })
    const third = await newestDraft(leagueId)
    expect(third).toMatchObject({ draftModeLabel: 'rookie', rounds: 1, devyConfig: null })
  }, 1_800_000)
})
