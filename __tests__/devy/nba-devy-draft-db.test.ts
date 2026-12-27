// @vitest-environment node
/**
 * One NBA Devy league, end to end, in PostgreSQL: created by the wizard's own code, its pro startup draft
 * drafted to completion, the college (devy) draft that opens after it drafted to completion from the real
 * prospect pool, one drafted prospect graduated when the NBA drafts him, and one graduated when an NBA team signs him
 * after nobody does.
 *
 * Nothing here is mocked except who is signed in and the outbound notifications. The league, both draft
 * sessions, every pick, the devy rights and the graduation all go through the services production runs.
 *
 * Runs only against the disposable local `createleague` database (.github/workflows/create-league-db.yml).
 */
import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it, vi } from 'vitest'

const enabled = process.env.RUN_NBA_DEVY_DRAFT_DB === '1'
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
const notices = vi.hoisted(() => [] as Array<Record<string, any>>)
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({
  dispatchNotification: vi.fn(async (p: Record<string, any>) => {
    // The league's own phase announcements go through here too; only the promotion notices are under test.
    if (String(p.type).startsWith('devy_promotion_')) notices.push(p)
    return { requested: p.userIds.length, suppressed: 0, delivered: p.userIds.length, failed: 0 }
  }),
}))
vi.mock('next-auth', async (load) => ({
  ...(await load<Record<string, unknown>>()),
  getServerSession: async () => (session.user ? { user: session.user } : null),
}))
vi.mock('@/lib/meta-capi', async (load) => ({ ...(await load<Record<string, unknown>>()), trackMetaServerEvent: async () => ({ ok: true, skipped: true }) }))
vi.mock('@/lib/draft-notifications', async (load) =>
  Object.fromEntries(Object.keys(await load<Record<string, unknown>>()).map((name) => [name, vi.fn(async () => undefined)])),
)
vi.mock('@/lib/draft-room/postDraftPickChatEvent', () => ({ postDraftPickChatEvent: vi.fn(async () => undefined) }))
vi.mock('@/lib/roster-engine/RosterEngineRegistry', async () => (await import('../dynasty-sim/rosterRegistryEsm')).buildEsmRosterRegistryModule())

const TEAMS = 8
const SCHOOLS = ['Alpha State', 'Beta Tech', 'Gamma College', 'Delta University']
const PER_SCHOOL = 14

describe.runIf(enabled)('an NBA Devy league, from Create to a graduated prospect', () => {
  afterAll(async () => {
    vi.unstubAllGlobals()
    await (await import('@/lib/prisma')).prisma.$disconnect()
  })

  it('creates the league, drafts pros, drafts college prospects, and graduates one', async () => {
    const { prisma } = await import('@/lib/prisma')
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    const { submitCreateLeagueV2 } = await import('@/lib/create-league-v2/submit')
    const { analyzeCreateLeagueCompletion } = await import('@/lib/create-league-v2/form-completion')
    const { DEFAULT_V2_STATE } = await import('@/lib/create-league-v2/state')
    const wizard = await import('@/components/create-league-v2/CreateLeagueWizard')
    const { buildSessionSnapshot, startDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
    const { CURRENT_DRAFT_SESSION_ORDER } = await import('@/lib/draft-room/currentDraftSession')
    const { submitPick } = await import('@/lib/live-draft-engine/PickSubmissionService')
    const { submitBestAvailableAutopickForExpiredTimer } = await import('@/lib/live-draft-engine/autopickBestAvailableSubmit')
    const { executeDraftPickForOrphan } = await import('@/lib/orphan-ai-manager/OrphanAIManagerService')
    const { getResolvedDraftPoolForLeague } = await import('@/lib/draft-room/getResolvedDraftPoolForLeague')
    const { currentNcaabSeasonYear, makeEspnNcaabRosterSnapshot, storeEspnNcaabRosterSnapshot } = await import('@/lib/espn/ncaabRosterSnapshot')
    const { materializeNcaabRosterPool } = await import('@/lib/devy/ncaabRosterPool')
    const { refreshNcaabProspectProfiles } = await import('@/lib/devy/ncaabProspectProfile')
    const { markNcaabDraftedProspects } = await import('@/lib/devy/ncaabDraftGraduation')
    const { runLifecycleAutomationSync } = await import('@/lib/devy/lifecycle/DevyLifecycleAutomation')
    const { checkPromotionEligibility, executePromotion, forcePromote, revokePromotion } = await import('@/lib/devy/promotion/DevyPromotionService')
    const { sweepNbaGraduations } = await import('@/lib/devy/nbaGraduationSweep')
    const { heldNbaRookies, assertNotHeldNbaRookie } = await import('@/lib/devy/nbaProLink')
    const { PROMOTION_LEAGUE_SELECT, proRosterSpace } = await import('@/lib/devy/promotion/proRosterSpace')
    const { removePlayerFromRosterData } = await import('@/lib/waiver-wire/roster-utils')
    const { isDevyLeague } = await import('@/lib/devy')

    const tag = randomUUID().slice(0, 8)
    const now = new Date()
    const seasonYear = currentNcaabSeasonYear(now)

    // A re-run starts from no prospects: this database is disposable and the guard above pins it to localhost.
    await prisma.devyRights.deleteMany({})
    await prisma.devyPlayer.deleteMany({ where: { sport: 'NCAAB' } })
    await prisma.sportsDataCache.deleteMany({ where: { OR: [{ cacheKey: { startsWith: 'espn:ncaab:roster:' } }, { cacheKey: { startsWith: 'cbbd:' } }, { cacheKey: { startsWith: 'devy:ncaab:' } }, { cacheKey: { startsWith: 'espn:pro:' } }] } })

    // ── 1. Create the league the way the wizard does ────────────────────────────────────────────────────
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'NBA devy draft test' }, update: {} })
    const user = await prisma.appUser.create({ data: { email: `nbadevy-${tag}@createleague.invalid`, username: `nbadevy-${tag}` } })
    session.user = { id: user.id, email: user.email! }
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = typeof input === 'string' ? input : input instanceof URL ? input.pathname : new URL(input.url).pathname
      if (path !== '/api/leagues') throw new Error(`unexpected request in test: ${path}`)
      return postCreateLeague(new Request('http://127.0.0.1/api/leagues', init))
    })
    let state = { ...DEFAULT_V2_STATE, ...wizard.nextStateForSport(DEFAULT_V2_STATE, 'NBA' as never) }
    state = { ...state, ...wizard.nextStateForLeagueType(state, 'devy' as never), leagueTypeTouched: true, name: `NBA Devy ${tag}`, nameTouched: true, draftScheduleLater: true, teamCount: TEAMS }
    expect(analyzeCreateLeagueCompletion(state).map((issue) => issue.code)).toEqual([])
    const created = await submitCreateLeagueV2(state)
    expect(created, JSON.stringify(created)).toMatchObject({ ok: true })
    const leagueId = (created as { leagueId: string }).leagueId

    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId }, include: { _count: { select: { rosters: true } } } })
    expect(league.sport).toBe('NBA')
    expect(league._count.rosters).toBe(TEAMS)
    expect(await isDevyLeague(leagueId)).toBe(true)
    const config = await prisma.devyLeagueConfig.findUniqueOrThrow({ where: { leagueId } })
    expect(config.collegeSports).toEqual(['NCAAB'])
    const currentDraft = () => prisma.draftSession.findFirstOrThrow({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
    const proSession = await currentDraft()
    expect(proSession.draftModeLabel).toBe('startup_pro')
    const collegePlan = (league.settings as Record<string, any>).startupCollegeDraft
    expect(collegePlan).toMatchObject({ mode: 'separate', format: 'devy', status: 'pending' })
    // One roster shape: the template the league plays on, its devy settings and both draft lengths agree.
    const slots = (league.settings as Record<string, any>).nba_roster_config.slots as Record<string, number>
    const activeSpots = Object.entries(slots).filter(([key]) => !['IL', 'TAXI', 'DEVY'].includes(key)).reduce((n, [, count]) => n + count, 0)
    expect(proSession.rounds, 'one pro round per active spot').toBe(activeSpots)
    expect(slots).toMatchObject({ DEVY: config.devySlotCount, TAXI: config.taxiSize })
    expect(collegePlan.collegeRounds).toBe(config.devySlotCount)
    console.info('NBA_DEVY', 'created', { teams: TEAMS, proRounds: proSession.rounds, collegeRounds: collegePlan.collegeRounds, devySlots: config.devySlotCount })

    // Chimmy tells the league chat these same settings (lib/devy/devyRuleAnswers.ts).
    const { processDevyLeagueChatInput } = await import('@/lib/devy/devyChimmyLeagueChat')
    const askChimmy = async (command: string, userId = user.id) => {
      const reply = await processDevyLeagueChatInput(leagueId, userId, `@chimmy ${command}`)
      if (reply?.outcome !== 'post_user_and_chimmy') throw new Error(`no public reply to "${command}": ${JSON.stringify(reply)}`)
      return reply.chimmyMessages[0].text
    }
    expect(await askChimmy('devy rules')).toContain(`Each team has ${config.devySlotCount} devy spots`)
    expect(await askChimmy('devy rules')).toContain('After the NBA draft')
    expect(await askChimmy('taxi rules')).toContain(`up to ${config.taxiSize} young players`)
    const format = await askChimmy('draft format')
    expect(format).toContain(`snake draft with ${activeSpots} rounds`)
    expect(format).toContain(`College players have their own draft after it, with ${config.devySlotCount} rounds.`)
    expect(format).toContain(`The rookie draft has ${config.rookieDraftRounds} rounds`)
    console.info('NBA_DEVY', 'Chimmy says', [await askChimmy('devy rules'), await askChimmy('taxi rules'), format].join('\n'))

    // ── 2. The pro startup draft, every pick ────────────────────────────────────────────────────────────
    async function runDraft(choose: (overall: number, rosterId: string) => Promise<{ playerId: string; playerName: string; position: string; team?: string }>) {
      const draft = await currentDraft()
      const started = await startDraftSession(leagueId)
      expect(started.ok, JSON.stringify(started)).toBe(true)
      const picks = draft.rounds * draft.teamCount
      for (let overall = 1; overall <= picks; overall++) {
        const current = (await buildSessionSnapshot(leagueId, new Date(), null, { skipRepair: true }))?.currentPick
        expect(current?.overall, 'pick on the clock').toBe(overall)
        const player = await choose(overall, current!.rosterId)
        const result = await submitPick({ leagueId, rosterId: current!.rosterId, ...player, madeByUserId: user.id, source: 'user', expectedOverall: overall })
        expect(result.success, JSON.stringify({ overall, result, player })).toBe(true)
      }
      const done = await prisma.draftSession.findUniqueOrThrow({ where: { id: draft.id } })
      expect(done.status).toBe('completed')
      expect(await prisma.draftPick.count({ where: { sessionId: draft.id } })).toBe(picks)
      return { draft, picks }
    }
    const PRO_POSITIONS = ['PG', 'SG', 'SF', 'PF', 'C']
    const pro = await runDraft(async (overall) => ({
      playerId: `nbadevy-${tag}-pro-${overall}`, playerName: `Pro Player ${tag} ${overall}`, position: PRO_POSITIONS[overall % PRO_POSITIONS.length]!, team: 'BOS',
    }))
    console.info('NBA_DEVY', 'pro draft complete', { picks: pro.picks })
    // The pro board is on every roster the moment it completes, although the college draft is now the current one.
    const playersOf = (data: unknown) => ((data ?? {}) as Record<string, any>).players as unknown[] | undefined
    for (const roster of await prisma.roster.findMany({ where: { leagueId }, select: { id: true, playerData: true } })) {
      expect(playersOf(roster.playerData)?.length, `pro players on roster ${roster.id}`).toBe(pro.draft.rounds)
    }

    // ── 3. The college draft opened by itself ──────────────────────────────────────────────────────────
    const college = await currentDraft()
    expect(college.id).not.toBe(pro.draft.id)
    expect(college.draftModeLabel).toBe('college')
    expect(college.status).toBe('pre_draft')
    expect(college.devyConfig).toMatchObject({ enabled: true })
    // One round per devy seat: a 4-round draft into 5 seats left a seat on every team that no draft could fill.
    expect(college.rounds).toBe(config.devySlotCount)
    expect(((await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })).settings as Record<string, any>).startupCollegeDraft.status).toBe('open')

    // ── 4. College prospects, through the same writers the import job uses ─────────────────────────────
    const base = Number(BigInt(`0x${randomUUID().replaceAll('-', '').slice(0, 9)}`))
    const prospects: Array<{ espnId: string; name: string; position: string; school: string }> = []
    for (const [s, school] of SCHOOLS.entries()) {
      const athletes = Array.from({ length: PER_SCHOOL }, (_, i) => {
        const espnId = String(base + s * 100 + i)
        const position = ['G', 'F', 'C'][i % 3]!
        prospects.push({ espnId, name: `Prospect ${tag} ${s}-${i}`, position, school })
        return { id: espnId, fullName: `Prospect ${tag} ${s}-${i}`, jersey: String(i), position, classYear: (i % 4) + 1, headshotUrl: null }
      })
      const snapshot = makeEspnNcaabRosterSnapshot({ seasonYear, teamId: String(base + 9000 + s), school, athletes, now })
      expect(snapshot, school).not.toBeNull()
      await storeEspnNcaabRosterSnapshot(prisma, snapshot!)
    }
    const pooled = await materializeNcaabRosterPool(prisma, { now, deadlineAt: Date.now() + 60_000 })
    expect(pooled.created).toBe(prospects.length)
    // Recruiting ranks for ten of them, by id, the way production links them: recruit -> athlete id -> ESPN id.
    // No center is ranked, so the best of the board are all guards and forwards: an auto-pick that still
    // filled the pro lineup's open C spot (the bug) would have to pass every one of them for an unranked center.
    const ranked = prospects.filter((p) => p.position !== 'C').slice(0, 10)
    await prisma.sportsDataCache.create({ data: { cacheKey: `cbbd:recruits:v1:${seasonYear - 2}`, expiresAt: new Date(now.getTime() + 86_400_000), data: { classYear: seasonYear - 2, fetchedAt: now.toISOString(), source: 'test', recruits: ranked.map((p, i) => ({ athleteId: 700000 + i, name: p.name, position: p.position, nationalRank: 60 - i * 5 })) } } })
    await prisma.sportsDataCache.create({ data: { cacheKey: `cbbd:athlete-espn:v1:${seasonYear}`, expiresAt: new Date(now.getTime() + 86_400_000), data: { season: seasonYear, fetchedAt: now.toISOString(), schoolsRead: SCHOOLS.length, schoolsUnread: [], links: ranked.map((p, i) => [700000 + i, p.espnId]), conflicts: 0 } } })
    const profiles = await refreshNcaabProspectProfiles(prisma, { now })
    expect(profiles).toMatchObject({ rows: prospects.length, withClassYear: prospects.length, ranked: ranked.length })

    // Two of the four schools have a stored crest, each the way production keeps one: a college
    // basketball team row for the first, and for the second ESPN's own display name in the identity
    // tables, which is the name the prospect pool stores. Earlier runs' rows go first: one school name
    // under two crests would leave the answer to row order.
    const crestOf = (school: string) => `https://crests.test/${tag}/${school.replaceAll(' ', '-').toLowerCase()}.png`
    await prisma.teamImage.deleteMany({ where: { url: { startsWith: 'https://crests.test/' } } })
    await prisma.teamProviderIdentity.deleteMany({ where: { providerTeamId: { startsWith: 'devy-e2e-crest-' } } })
    await prisma.team.deleteMany({ where: { sportKey: 'NCAAB', normalizedName: { startsWith: 'devy-e2e-crest ' } } })
    await prisma.sportsTeam.deleteMany({ where: { sport: 'NCAAB', externalId: { startsWith: 'devy-e2e-crest-' } } })
    await prisma.sportsTeam.create({
      data: { sport: 'NCAAB', externalId: `devy-e2e-crest-${tag}`, name: SCHOOLS[0]!, logo: crestOf(SCHOOLS[0]!), source: 'thesportsdb', expiresAt: new Date(now.getTime() + 86_400_000) },
    })
    const crestTeam = await prisma.team.create({ data: { sportKey: 'NCAAB', canonicalName: `Crest Test University (${tag})`, normalizedName: `devy-e2e-crest ${tag}` } })
    await prisma.teamProviderIdentity.create({ data: { teamId: crestTeam.id, sportKey: 'NCAAB', provider: 'espn', providerTeamId: `devy-e2e-crest-${tag}`, displayName: SCHOOLS[1]! } })
    await prisma.teamImage.create({ data: { teamId: crestTeam.id, sportKey: 'NCAAB', imageType: 'logo', url: crestOf(SCHOOLS[1]!), isPrimary: true, fetchedAt: now } })
    ;(await import('@/lib/draft-room/draftPoolTeamLogos')).clearCollegeSchoolLogoCache()

    // ── 5. The board: this league's own college sport, best recruit first ──────────────────────────────
    const pool = await getResolvedDraftPoolForLeague(leagueId, { limit: 500 })
    expect(pool.rosterConfigurationIncomplete).toBe(false)
    expect(pool.poolType).toBe('devy')
    const board = pool.entries as Array<Record<string, any>>
    const idOf = (e: Record<string, any>) => String(e.playerId ?? e.id ?? e.devyPlayerId ?? '')
    const mine = new Set(prospects.map((p) => `espn:ncaab:${p.espnId}`))
    const onBoard = board.filter((e) => mine.has(idOf(e)))
    expect(onBoard.length, JSON.stringify(board.slice(0, 2))).toBe(prospects.length)
    // Each prospect carries his school's crest, looked up under the league's COLLEGE sport: from the
    // stored team row for one school, from ESPN's identity name for another. A school with neither
    // keeps what the draft sport's lookup gave it, which is never a stored college crest.
    const crestUrl = (e: Record<string, any>) => String(e.display?.assets?.teamLogoUrl ?? '')
    const from = (school: string) => onBoard.filter((e) => e.team === school)
    expect(from(SCHOOLS[0]!), 'prospects at the school with a stored team row').toHaveLength(PER_SCHOOL)
    expect(from(SCHOOLS[1]!), 'prospects at the school known by its identity name').toHaveLength(PER_SCHOOL)
    expect(from(SCHOOLS[0]!).every((e) => crestUrl(e) === crestOf(SCHOOLS[0]!)), `stored team row crest, got ${crestUrl(from(SCHOOLS[0]!)[0]!)}`).toBe(true)
    expect(from(SCHOOLS[1]!).every((e) => crestUrl(e) === crestOf(SCHOOLS[1]!)), `identity name crest, got ${crestUrl(from(SCHOOLS[1]!)[0]!)}`).toBe(true)
    expect(from(SCHOOLS[1]!).every((e) => e.display?.team?.logoUrl === crestOf(SCHOOLS[1]!)), 'the team block carries the crest too').toBe(true)
    expect([...from(SCHOOLS[2]!), ...from(SCHOOLS[3]!)].some((e) => crestUrl(e).startsWith('https://crests.test/')), 'no crest for a school without one').toBe(false)
    expect(board.every((e) => idOf(e).startsWith('espn:ncaab:')), 'college draft shows college players only').toBe(true)
    // The likelier draftee first (the measured outlook, or a lower rank band's as a floor), then the better
    // recruit, then everyone with neither. Checked as a rule, not as one name, so a re-measured rate table
    // cannot break it.
    const outlookOf = (e: Record<string, any>) => (typeof e.draftOutlookPct === 'number' ? e.draftOutlookPct : -1)
    const rankOf = (e: Record<string, any>) => (typeof e.recruitingRank === 'number' ? e.recruitingRank : Number.POSITIVE_INFINITY)
    for (let i = 1; i < onBoard.length; i++) {
      const a = onBoard[i - 1]!
      const b = onBoard[i]!
      const inOrder = outlookOf(a) > outlookOf(b) || (outlookOf(a) === outlookOf(b) && rankOf(a) <= rankOf(b))
      expect(inOrder, `board order at ${i}: ${JSON.stringify([a.name, outlookOf(a), rankOf(a), b.name, outlookOf(b), rankOf(b)])}`).toBe(true)
    }
    expect(onBoard.filter((e) => typeof e.recruitingRank === 'number'), 'every ranked prospect carries his rank').toHaveLength(ranked.length)
    expect(onBoard.filter((e) => typeof e.draftOutlookPct === 'number').length, 'ranked prospects carry a draft outlook').toBeGreaterThan(0)
    const rankedIds = new Set(ranked.map((p) => `espn:ncaab:${p.espnId}`))
    expect(onBoard.slice(0, ranked.length).every((e) => rankedIds.has(idOf(e))), 'the ranked ten lead the board').toBe(true)
    console.info('NBA_DEVY', 'college board', { poolType: pool.poolType, shown: board.length, first: onBoard[0]!.name })

    // ── 6. The college draft, every pick; and what it must refuse ──────────────────────────────────────
    const collegeStarted = await startDraftSession(leagueId)
    expect(collegeStarted.ok, JSON.stringify(collegeStarted)).toBe(true)
    const first = (await buildSessionSnapshot(leagueId, new Date(), null, { skipRepair: true }))!.currentPick!
    const refusePro = await submitPick({ leagueId, rosterId: first.rosterId, playerId: `nbadevy-${tag}-pro-late`, playerName: `Late Pro ${tag}`, position: 'PG', source: 'user', expectedOverall: 1 })
    expect(refusePro.success, 'a pro player in the college draft').toBe(false)
    const refuseUnknown = await submitPick({ leagueId, rosterId: first.rosterId, playerId: 'espn:ncaab:1', playerName: 'Nobody', position: 'G', source: 'user', expectedOverall: 1 })
    expect(refuseUnknown.success, 'a college id that is on no current roster').toBe(false)
    console.info('NBA_DEVY', 'refusals', { pro: refusePro.error, unknown: refuseUnknown.error })

    const collegePicks = college.rounds * college.teamCount
    // The draft room sends the prospect's school with the pick, so the pick can carry its crest.
    const order = onBoard.map((e) => ({ playerId: idOf(e), playerName: String(e.name), position: String(e.position), team: String(e.team) }))
    expect(order.length).toBeGreaterThanOrEqual(collegePicks)
    const AUTO_PICKS = 3
    const ORPHAN_PICK = AUTO_PICKS + 1
    const autoPicked: Array<{ playerId: string | null; position: string }> = []
    for (let overall = 1; overall <= collegePicks; overall++) {
      const current = (await buildSessionSnapshot(leagueId, new Date(), null, { skipRepair: true }))?.currentPick
      expect(current?.overall, 'college pick on the clock').toBe(overall)
      const player = order[overall - 1]!
      if (overall <= AUTO_PICKS) {
        // The clock's own auto-pick, not this test, makes the first picks: it must go down the board, best
        // recruit first, whatever his position. It took centers by name (the starter guard read a DEVY seat
        // as a starting spot, and a college G or F fits no NBA guard or forward slot), then the alphabet.
        const auto = await submitBestAvailableAutopickForExpiredTimer(leagueId, current!.rosterId, overall)
        expect(auto.ok, JSON.stringify({ overall, auto })).toBe(true)
        if (auto.ok) autoPicked.push({ playerId: auto.pick.playerId, position: auto.pick.position })
        expect(auto.ok ? auto.pick.playerId : null, `auto-pick ${overall} is board entry ${overall}`).toBe(player.playerId)
        continue
      }
      if (overall === ORPHAN_PICK) {
        // A team with no manager, drafted for by Chimmy. Its drafter built candidates from the NBA pro pool,
        // which a college round refuses; here it must take the next prospect on the board, at once.
        const rosterId = current!.rosterId
        const before = await prisma.roster.findUniqueOrThrow({ where: { id: rosterId }, select: { platformUserId: true } })
        const settings = ((await prisma.league.findUniqueOrThrow({ where: { id: leagueId }, select: { settings: true } })).settings ?? {}) as Record<string, unknown>
        await prisma.roster.update({ where: { id: rosterId }, data: { platformUserId: `orphan-${rosterId}` } })
        await prisma.league.update({ where: { id: leagueId }, data: { settings: { ...settings, draft_orphan_team_ai_manager_enabled: true } } })
        const orphan = await executeDraftPickForOrphan({ leagueId, triggeredByUserId: user.id, expectedOverall: overall })
        await prisma.roster.update({ where: { id: rosterId }, data: { platformUserId: before.platformUserId } })
        expect(orphan.success, JSON.stringify({ overall, orphan })).toBe(true)
        expect(orphan.pick?.playerName, 'a team with no manager takes the next prospect on the board').toBe(player.playerName)
        console.info('NBA_DEVY', 'unmanaged team pick', orphan.pick)
        continue
      }
      const result = await submitPick({ leagueId, rosterId: current!.rosterId, ...player, madeByUserId: user.id, source: 'user', expectedOverall: overall })
      expect(result.success, JSON.stringify({ overall, result, player })).toBe(true)
      if (overall === ORPHAN_PICK + 1) {
        const again = await submitPick({ leagueId, rosterId: current!.rosterId, ...player, source: 'user' })
        expect(again.success, 'the same prospect twice').toBe(false)
      }
    }
    // The best of the board are guards and forwards (no center is ranked), and those are who was taken.
    expect(autoPicked.every((p) => p.position !== 'C'), JSON.stringify(autoPicked)).toBe(true)
    console.info('NBA_DEVY', 'auto-picks', autoPicked)
    expect((await prisma.draftSession.findUniqueOrThrow({ where: { id: college.id } })).status).toBe('completed')
    const picks = await prisma.draftPick.findMany({ where: { sessionId: college.id }, orderBy: { overall: 'asc' } })
    expect(picks).toHaveLength(collegePicks)
    expect(new Set(picks.map((p) => p.assetType))).toEqual(new Set(['devy_pick']))
    // Drafted prospects carry their school's crest on the pick itself: the board tile, the "picked"
    // banner and the roster lists all draw a drafted player from the pick, not from the pool.
    const drafted = (await buildSessionSnapshot(leagueId, new Date(), null, { skipRepair: true }))!.picks
    const draftedAt = (school: string) => drafted.filter((p) => p.team === school)
    expect(drafted).toHaveLength(collegePicks)
    expect(draftedAt(SCHOOLS[0]!).length + draftedAt(SCHOOLS[1]!).length, 'drafted prospects at the two schools with a crest').toBeGreaterThan(0)
    expect(draftedAt(SCHOOLS[0]!).every((p) => p.teamLogoUrl === crestOf(SCHOOLS[0]!)), 'stored team row crest on the pick').toBe(true)
    expect(draftedAt(SCHOOLS[1]!).every((p) => p.teamLogoUrl === crestOf(SCHOOLS[1]!)), 'identity name crest on the pick').toBe(true)
    expect([...draftedAt(SCHOOLS[2]!), ...draftedAt(SCHOOLS[3]!)].some((p) => p.teamLogoUrl), 'no crest on a pick whose school has none').toBe(false)

    // Each pick's chat card is handed the crest too. The chat post is stubbed in this file, so read what
    // it was called with. It runs in the background after the pick: wait for it.
    const { postDraftPickChatEvent } = await import('@/lib/draft-room/postDraftPickChatEvent')
    const crestPicks = [...draftedAt(SCHOOLS[0]!), ...draftedAt(SCHOOLS[1]!)]
    const chatEvents = () => vi.mocked(postDraftPickChatEvent).mock.calls.map(([event]) => event).filter((e) => e.leagueId === leagueId)
    const withCrest = () => chatEvents().filter((e) => e.teamLogoUrl)
    for (let i = 0; i < 40 && withCrest().length < crestPicks.length; i++) await new Promise((resolve) => setTimeout(resolve, 250))
    const chatCrestByPlayer = new Map(withCrest().map((e) => [e.playerName, e.teamLogoUrl]))
    expect(chatEvents().length, 'chat posts for the college picks').toBeGreaterThanOrEqual(collegePicks)
    expect(crestPicks.filter((p) => chatCrestByPlayer.get(p.playerName) !== p.teamLogoUrl).map((p) => p.playerName), 'drafted prospects whose chat card lacks the crest').toEqual([])
    expect(chatCrestByPlayer.size, 'no chat card of a pro, or of a prospect whose school has no crest, gets one').toBe(crestPicks.length)
    const rights = await prisma.devyRights.findMany({ where: { leagueId } })
    expect(rights).toHaveLength(collegePicks)
    expect(new Set(rights.map((r) => r.state))).toEqual(new Set(['NCAA_DEVY_ACTIVE']))
    expect(new Set(rights.map((r) => r.devyPlayerId))).toEqual(new Set(picks.map((p) => p.playerId)))
    for (const p of picks) expect(rights.find((r) => r.devyPlayerId === p.playerId)?.rosterId, `rights owner of pick ${p.overall}`).toBe(p.rosterId)
    const perRoster = new Map<string, number>()
    for (const r of rights) perRoster.set(r.rosterId, (perRoster.get(r.rosterId) ?? 0) + 1)
    expect([...perRoster.values()].every((n) => n === college.rounds)).toBe(true)
    console.info('NBA_DEVY', 'college draft complete', { picks: collegePicks, rights: rights.length, perTeam: college.rounds })

    // Where the drafted players ended up on a roster.
    const rosters = await prisma.roster.findMany({ where: { leagueId }, select: { id: true, playerData: true } })
    const firstRoster = rosters.find((r) => r.id === picks[0]!.rosterId)!
    const data = (firstRoster.playerData ?? {}) as Record<string, any>
    const devyOnRoster = (data.lineup_sections?.devy ?? data.devy ?? []) as unknown[]
    const proOnRoster = (data.players ?? []) as unknown[]
    console.info('NBA_DEVY', 'first roster after both drafts', { keys: Object.keys(data), devy: devyOnRoster.length, players: proOnRoster.length })
    expect(devyOnRoster.length, 'drafted prospects are on the roster devy section').toBe(college.rounds)
    // Both boards are on every roster.
    for (const roster of rosters) expect(playersOf(roster.playerData)?.length, `players on roster ${roster.id}`).toBe(pro.draft.rounds + college.rounds)
    // The season roster, which lineups and scoring read, holds every pro. The season is built when the COLLEGE
    // draft completes, so it must reach back to the pro board: built from the newest draft alone it held nobody.
    // Prospects are not season players: they are held as rights and on the roster's devy section
    // (syncCompletedDraftToRedraftSeason skips `devy_pick`).
    // Every freshly drafted roster is legal as it stands: nobody has to be dropped before the first lineup.
    const { validateRedraftLineup } = await import('@/lib/redraft/lineupValidation')
    const { resolveRedraftRosterConfig } = await import('@/lib/redraft/rosterConfigResolver')
    const rosterConfig = resolveRedraftRosterConfig('NBA', (await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })).settings)
    const seasonRosters = await prisma.redraftRoster.findMany({ where: { leagueId }, include: { players: { where: { droppedAt: null } } } })
    expect(seasonRosters).toHaveLength(TEAMS)
    for (const roster of seasonRosters) {
      expect(roster.players).toHaveLength(activeSpots)
      const checked = validateRedraftLineup({ sport: 'NBA', week: 1, players: roster.players as never, rosterConfig })
      expect(checked.issues.filter((i) => i.severity === 'error'), `lineup of ${roster.id}`).toEqual([])
    }
    const seasonPlayers = await prisma.redraftRosterPlayer.findMany({ where: { roster: { leagueId } }, select: { slotType: true, playerId: true } })
    expect(seasonPlayers.filter((p) => p.playerId.startsWith(`nbadevy-${tag}-pro-`))).toHaveLength(pro.picks)
    expect(seasonPlayers).toHaveLength(pro.picks)
    expect(seasonPlayers.some((p) => p.playerId.startsWith('espn:ncaab:'))).toBe(false)

    // A drafted prospect is off the board for everyone.
    const after = await getResolvedDraftPoolForLeague(leagueId, { limit: 500, modeOverride: { draftModeLabel: 'college', playerPool: 'all' } })
    const stillShown = (after.entries as Array<Record<string, any>>).filter((e) => picks.some((p) => p.playerId === idOf(e)))
    console.info('NBA_DEVY', 'drafted prospects still on the board', stillShown.length)

    // ── 7. The NBA drafts a held prospect: he graduates ────────────────────────────────────────────────
    const held = picks[0]!
    const heldEspnId = held.playerId!.slice('espn:ncaab:'.length)
    const undrafted = prospects.find((p) => !picks.some((k) => k.playerId === `espn:ncaab:${p.espnId}`))!
    await prisma.sportsDataCache.create({ data: { cacheKey: `cbbd:draft-picks:v1:${seasonYear}`, expiresAt: new Date(now.getTime() + 86_400_000), data: { year: seasonYear, fetchedAt: now.toISOString(), unlinked: [], picks: [
      { collegeAthleteId: heldEspnId, name: held.playerName, position: held.position, collegeTeam: 'Alpha State', nflTeam: 'Spurs', round: 1, pick: 3, overall: 3 },
      { collegeAthleteId: undrafted.espnId, name: undrafted.name, position: undrafted.position, collegeTeam: undrafted.school, nflTeam: 'Jazz', round: 2, pick: 5, overall: 35 },
    ] } } })
    const marked = await markNcaabDraftedProspects(prisma, { now })
    expect(marked).toMatchObject({ picks: 2, inPool: 2, stillInCollege: 0, marked: 2, complete: true })
    expect(await prisma.devyPlayer.findUniqueOrThrow({ where: { id: held.playerId! } })).toMatchObject({ draftStatus: 'drafted', draftYear: seasonYear, devyEligible: false, league: 'NBA', nflDraftRound: 1, nflDraftPick: 3, nflTeam: 'Spurs' })

    const sync = await runLifecycleAutomationSync({ leagueId, sport: 'NBA', seasonYear, enableAutoPromotion: false, enableExpiration: false })
    expect(sync.errors).toEqual([])
    const heldRight = await prisma.devyRights.findFirstOrThrow({ where: { leagueId, devyPlayerId: held.playerId! } })
    expect(heldRight.state).toBe('DRAFTED_RIGHTS_HELD')
    expect(await prisma.devyRights.count({ where: { leagueId, state: 'NCAA_DEVY_ACTIVE' } })).toBe(collegePicks - 1)
    // His manager, asking Chimmy who is turning pro, hears about him and nobody else.
    const holder = await prisma.roster.findUniqueOrThrow({ where: { id: heldRight.rosterId }, select: { platformUserId: true } })
    const him = await prisma.devyPlayer.findUniqueOrThrow({ where: { id: held.playerId! }, select: { name: true, position: true, school: true } })
    expect((await askChimmy('rookie transition', holder.platformUserId)).split('\n').slice(1)).toEqual([`• ${him.name} (${him.position}, ${him.school}): Drafted`])

    // The undrafted-by-anyone prospect the NBA took is gone from the next devy board.
    const next = await getResolvedDraftPoolForLeague(leagueId, { limit: 500, modeOverride: { draftModeLabel: 'college', playerPool: 'all' } })
    expect((next.entries as Array<Record<string, any>>).some((e) => idOf(e) === `espn:ncaab:${undrafted.espnId}`), 'an NBA draftee on the devy board').toBe(false)

    // ── 8. His NBA player is found by id, and his manager moves him to the pro roster ──────────────────
    await prisma.playerIdentityMap.deleteMany({ where: { sport: 'NBA', status: 'devy-e2e' } })
    const sweep = () => sweepNbaGraduations({ now, deadlineAt: Date.now() + 120_000 })
    const rightOf = (devyPlayerId: string) => prisma.devyRights.findFirstOrThrow({ where: { leagueId, devyPlayerId } })
    const rosterOf = async (id: string) => (await prisma.roster.findUniqueOrThrow({ where: { id } })).playerData as Record<string, any>
    const seasonRow = (playerId: string) => prisma.redraftRosterPlayer.findMany({ where: { roster: { leagueId }, playerId, droppedAt: null } })
    const signsWithNba = async (pick: { playerId: string | null; playerName: string; position: string }, n: number) => {
      const proId = String(base + 50_000 + n)
      await prisma.playerIdentityMap.create({ data: { sport: 'NBA', status: 'devy-e2e', canonicalName: `${pick.playerName} Jr.`, normalizedName: `${pick.playerName} ${n}`.toLowerCase(), espnId: pick.playerId!.slice('espn:ncaab:'.length), rollingInsightsId: proId } })
      await prisma.sportsPlayer.create({ data: { externalId: proId, name: pick.playerName, position: pick.position, sport: 'NBA', team: 'SAS', source: 'rolling_insights', expiresAt: new Date(now.getTime() + 86_400_000) } })
      return proId
    }
    // Drops pros until one spot is open by the league's own limit, the one waivers and trades use.
    const openOneProSpot = async (rosterId: string) => {
      const limitOf = await prisma.league.findUniqueOrThrow({ where: { id: leagueId }, select: PROMOTION_LEAGUE_SELECT })
      const collegeIds = (await prisma.devyRights.findMany({ where: { leagueId, rosterId, state: { not: 'PROMOTED_TO_PRO' } }, select: { devyPlayerId: true } })).map((r) => r.devyPlayerId)
      let data = await rosterOf(rosterId)
      let space = proRosterSpace(limitOf, data, collegeIds)
      expect(space.used, 'the startup draft filled every pro spot, and no more').toBe(space.limit)
      if (space.used >= space.limit) {
        const gone = (data.players as string[]).find((id) => id.startsWith(`nbadevy-${tag}-pro-`))!
        data = removePlayerFromRosterData(data, gone) as Record<string, any>
        space = proRosterSpace(limitOf, data, collegeIds)
      }
      expect(space.used).toBe(space.limit - 1)
      await prisma.roster.update({ where: { id: rosterId }, data: { playerData: data as never } })
    }

    // A graduate's team gets a person, so there is somebody to tell. Notices are recorded, never sent.
    const managers = new Map<string, string>()
    const giveManager = async (rosterId: string) => {
      const name = `nbadevy-${tag}-m${managers.size}`
      const manager = await prisma.appUser.create({ data: { email: `${name}@createleague.invalid`, username: name } })
      await prisma.roster.update({ where: { id: rosterId }, data: { managerUserId: manager.id } })
      managers.set(rosterId, manager.id)
    }
    const told = (rosterId: string) => notices.filter((n) => n.leagueId === leagueId && n.userIds.includes(managers.get(rosterId))).map((n) => n.type)
    await giveManager(heldRight.rosterId)

    // On no NBA roster yet: he waits, and is asked again on the next run.
    expect(await sweep()).toMatchObject({ leagues: 1, linked: 0, promoted: 0, waiting: { no_nba_player: 1 }, errors: [], complete: true })
    expect((await rightOf(held.playerId!)).state).toBe('DRAFTED_RIGHTS_HELD')
    expect(notices, 'nobody can be promoted yet').toEqual([])

    const proId = await signsWithNba(held, 1)
    const beforeMatch = await rosterOf(heldRight.rosterId)
    expect(await sweep()).toMatchObject({ linked: 1, promoted: 0, notified: 1, waiting: {}, errors: [] })
    expect(notices).toMatchObject([{ userIds: [managers.get(heldRight.rosterId)], type: 'devy_promotion_full', title: `${held.playerName} needs a roster spot`, actionHref: `/league/${leagueId}?view=team` }])
    expect(await rightOf(held.playerId!)).toMatchObject({ state: 'PROMOTION_ELIGIBLE', promotedProPlayerId: proId, seasonYear })
    // This league leaves the choice to the manager, so nothing has moved, and running again changes nothing.
    expect(await rosterOf(heldRight.rosterId)).toEqual(beforeMatch)
    expect(await sweep()).toMatchObject({ linked: 0, promoted: 0, notified: 0, errors: [] })

    // While his manager decides, he is nobody else's to take.
    const rival = rosters.find((r) => r.id !== heldRight.rosterId)!
    expect([...(await heldNbaRookies(prisma, leagueId))]).toEqual([[proId, { rosterId: heldRight.rosterId, name: held.playerName }]])
    await expect(assertNotHeldNbaRookie(prisma, { leagueId, sport: 'NBA', rosterId: rival.id, playerId: proId })).rejects.toThrow(/holds the devy rights/)
    await expect(assertNotHeldNbaRookie(prisma, { leagueId, sport: 'NBA', rosterId: rival.id, playerId: String(base + 60_000) })).resolves.toBeUndefined()

    // The startup draft filled every pro spot. His prospects do not count against it; one open spot is the room.
    const ask = { leagueId, rosterId: heldRight.rosterId, rightsId: heldRight.id, seasonYear: now.getFullYear() }
    expect(await checkPromotionEligibility(ask)).toMatchObject({ canPromote: false, rosterLegal: false })
    await openOneProSpot(heldRight.rosterId)
    expect(await checkPromotionEligibility(ask)).toMatchObject({ canPromote: true, rosterLegal: true })

    // A rival already has him: refused, and nothing is half done.
    const rivalData = await rosterOf(rival.id)
    await prisma.roster.update({ where: { id: rival.id }, data: { playerData: { ...rivalData, players: [...rivalData.players, proId] } } })
    expect(await executePromotion({ rightsId: heldRight.id, promotedProPlayerId: proId, addToRoster: true })).toMatchObject({ ok: false, error: expect.stringMatching(/another team/i) })
    expect(await rightOf(held.playerId!)).toMatchObject({ state: 'PROMOTION_ELIGIBLE', promotedAt: null })
    await prisma.roster.update({ where: { id: rival.id }, data: { playerData: rivalData } })

    // Promote, pressed twice at once: one promotion.
    const press = () => executePromotion({ rightsId: heldRight.id, promotedProPlayerId: proId, addToRoster: true })
    const pressed = await Promise.all([press(), press()])
    expect(pressed.filter((r) => r.ok), JSON.stringify(pressed)).toHaveLength(1)
    expect(await rightOf(held.playerId!)).toMatchObject({ state: 'PROMOTED_TO_PRO', promotedProPlayerId: proId })
    const promotedData = await rosterOf(heldRight.rosterId)
    expect((promotedData.players as string[]).filter((id) => id === proId)).toHaveLength(1)
    expect((promotedData.lineup_sections.bench as Array<{ id: string }>).map((r) => r.id)).toContain(proId)
    // `draftPicks` is the record of who was drafted. It keeps every name, a dropped player's too.
    const { draftPicks: _drafted, ...lists } = promotedData
    expect(JSON.stringify(lists), 'his college row is gone from every list').not.toContain(held.playerId!)
    expect(promotedData.lineup_sections.devy, 'the other prospects stay').toHaveLength(college.rounds - 1)
    // Lineups and scoring read the season roster: he is on it, under his name.
    expect(await seasonRow(proId)).toMatchObject([{ playerName: held.playerName, acquisitionType: 'college_promotion' }])
    expect((await heldNbaRookies(prisma, leagueId)).size).toBe(0)

    // The commissioner takes it back: everything returns, and the next run leaves that decision alone.
    expect(await revokePromotion({ leagueId, rightsId: heldRight.id })).toEqual({ ok: true })
    const revoked = await rosterOf(heldRight.rosterId)
    expect(revoked.players).not.toContain(proId)
    expect(revoked.players).toContain(held.playerId!)
    expect((revoked.lineup_sections.devy as Array<{ id: string }>).map((r) => r.id)).toContain(held.playerId!)
    expect(await seasonRow(proId)).toEqual([])
    expect(await sweep()).toMatchObject({ linked: 0, promoted: 0, errors: [] })
    expect(await rightOf(held.playerId!)).toMatchObject({ state: 'PROMOTION_ELIGIBLE', promotedProPlayerId: null })

    // And puts him back by hand.
    expect(await forcePromote({ leagueId, rightsId: heldRight.id, promotedProPlayerId: proId, addToRoster: true })).toEqual({ ok: true })
    expect((await rosterOf(heldRight.rosterId)).players).toContain(proId)
    expect(await seasonRow(proId)).toHaveLength(1)
    const events = (await prisma.devyLifecycleEvent.findMany({ where: { leagueId, devyPlayerId: held.playerId! }, orderBy: { createdAt: 'asc' } })).map((e) => e.eventType)
    expect(events).toEqual(['declare_detected', 'draft_detected', 'graduation', 'promotion', 'revoke_promotion', 'promotion', 'force_promote'])
    expect(told(heldRight.rosterId), 'told once, and not about what he did himself').toEqual(['devy_promotion_full'])
    console.info('NBA_DEVY', 'graduated and promoted', { prospect: held.playerName, events })

    // ── 9. Leagues that chose automatic promotion ───────────────────────────────────────────────────────
    const others = picks.filter((p) => p.rosterId !== heldRight.rosterId)
    const second = others[0]!
    const third = others.find((p) => p.rosterId !== second.rosterId)!
    const nbaDrafts = async (pick: typeof second, overall: number) => {
      const row = await prisma.sportsDataCache.findUniqueOrThrow({ where: { cacheKey: `cbbd:draft-picks:v1:${seasonYear}` } })
      const data = row.data as { picks: unknown[] }
      await prisma.sportsDataCache.update({ where: { cacheKey: row.cacheKey }, data: { data: { ...data, picks: [...data.picks, {
        collegeAthleteId: pick.playerId!.slice('espn:ncaab:'.length), name: pick.playerName, position: pick.position, collegeTeam: 'Beta Tech', nflTeam: 'Kings', round: 1, pick: overall, overall,
      }] } as never } })
    }
    // Right after the pro draft: from college to the pro roster in one run, but never past a full roster.
    await prisma.devyLeagueConfig.update({ where: { leagueId }, data: { promotionTiming: 'immediate_after_pro_draft' } })
    await giveManager(second.rosterId)
    await nbaDrafts(second, 4)
    const secondPro = await signsWithNba(second, 2)
    expect(await sweep()).toMatchObject({ marked: { marked: 1 }, drafted: 1, linked: 1, promoted: 0, blocked: 1, errors: [] })
    await openOneProSpot(second.rosterId)
    expect(await sweep()).toMatchObject({ linked: 0, promoted: 1, blocked: 0, errors: [] })
    expect((await rosterOf(second.rosterId)).players).toContain(secondPro)
    expect(await seasonRow(secondPro)).toHaveLength(1)
    expect(told(second.rosterId)).toEqual(['devy_promotion_full', 'devy_promotion_joined'])

    // At the league new year: held until the league's own season reaches his draft year.
    await prisma.devyLeagueConfig.update({ where: { leagueId }, data: { promotionTiming: 'rollover' } })
    await prisma.league.update({ where: { id: leagueId }, data: { season: seasonYear - 1 } })
    await giveManager(third.rosterId)
    await nbaDrafts(third, 5)
    const thirdPro = await signsWithNba(third, 3)
    await openOneProSpot(third.rosterId)
    expect(await sweep()).toMatchObject({ drafted: 1, linked: 1, promoted: 0, blocked: 0, errors: [] })
    await prisma.league.update({ where: { id: leagueId }, data: { season: seasonYear } })
    expect(await sweep()).toMatchObject({ linked: 0, promoted: 1, errors: [] })
    expect((await rosterOf(third.rosterId)).players).toContain(thirdPro)
    expect(told(third.rosterId)).toEqual(['devy_promotion_new_year', 'devy_promotion_joined'])
    console.info('NBA_DEVY', 'automatic promotion', { immediate: secondPro, rollover: thirdPro })

    // ── 10. A held prospect nobody drafts signs with an NBA team ────────────────────────────────────────
    const { syncEspnProHeadshots } = await import('@/lib/espn/proEspnHeadshotIngest')
    const { latestNbaDraftYear } = await import('@/lib/devy/nbaDraftCalendar')
    const signee = others.find((p) => ![second.rosterId, third.rosterId].includes(p.rosterId))!
    const signeePro = String(base + 50_004)
    await giveManager(signee.rosterId)
    await openOneProSpot(signee.rosterId)
    await prisma.devyLeagueConfig.update({ where: { leagueId }, data: { promotionTiming: 'manager_choice_before_rookie_draft' } })
    // His NBA player exists, but nothing ties the two together yet.
    await prisma.playerIdentityMap.create({ data: { sport: 'NBA', status: 'devy-e2e', canonicalName: signee.playerName, normalizedName: `${signee.playerName} 4`.toLowerCase(), rollingInsightsId: signeePro } })
    await prisma.sportsPlayer.create({ data: { externalId: signeePro, name: signee.playerName, position: signee.position, number: 30, status: 'ACT', sport: 'NBA', team: 'SAS', source: 'rolling_insights', expiresAt: new Date(now.getTime() + 86_400_000) } })
    expect(await sweep()).toMatchObject({ signed: { onRosters: 0, marked: 0 }, drafted: 0, linked: 0, errors: [] })
    expect((await rightOf(signee.playerId!)).state).toBe('NCAA_DEVY_ACTIVE')

    // The daily roster read, answered by a stand-in for ESPN: his number, and no photo yet.
    const espn = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/nba/teams/24/roster')) return Response.json({ season: { year: seasonYear }, athletes: [{ id: signee.playerId!.slice('espn:ncaab:'.length), fullName: signee.playerName, jersey: '30' }] })
      return Response.json({ sports: [{ leagues: [{ teams: url.includes('/nba/') ? [{ team: { id: '24', abbreviation: 'SA', location: 'San Antonio', displayName: 'San Antonio Spurs' } }] : [] }] }] })
    }) as typeof fetch
    expect(await syncEspnProHeadshots({ deadlineAt: Date.now() + 60_000, teamsPerSport: 1, now, fetchImpl: espn }))
      .toMatchObject({ errors: 0, bySport: { NBA: { athletes: 1, linked: 1, espnIdsLinked: 1, photosWritten: 0 } } })

    // The next run does the rest, in one pass, and the choice is his manager's.
    expect(await sweep()).toMatchObject({ marked: { marked: 0 }, signed: { onRosters: 1, inPool: 1, marked: 1 }, drafted: 1, linked: 1, promoted: 0, notified: 1, errors: [], complete: true })
    expect(await prisma.devyPlayer.findUniqueOrThrow({ where: { id: signee.playerId! } })).toMatchObject({ draftStatus: 'nba_active', draftYear: null, devyEligible: false, league: 'NBA', nflTeam: 'SA' })
    const signeeRight = await rightOf(signee.playerId!)
    expect(signeeRight).toMatchObject({ state: 'PROMOTION_ELIGIBLE', promotedProPlayerId: signeePro, seasonYear: latestNbaDraftYear(now) })
    expect(told(signee.rosterId)).toEqual(['devy_promotion_ready'])
    await expect(assertNotHeldNbaRookie(prisma, { leagueId, sport: 'NBA', rosterId: heldRight.rosterId, playerId: signeePro })).rejects.toThrow(/holds the devy rights/)
    expect(await sweep()).toMatchObject({ signed: { marked: 0 }, drafted: 0, linked: 0, notified: 0, errors: [] })

    expect(await executePromotion({ rightsId: signeeRight.id, promotedProPlayerId: signeePro, addToRoster: true })).toMatchObject({ ok: true })
    const signedData = await rosterOf(signee.rosterId)
    expect(signedData.players).toContain(signeePro)
    expect(signedData.players).not.toContain(signee.playerId!)
    expect(await seasonRow(signeePro)).toMatchObject([{ playerName: signee.playerName, acquisitionType: 'college_promotion' }])
    console.info('NBA_DEVY', 'undrafted signing promoted', { prospect: signee.playerName, pro: signeePro })
  }, 2_400_000)
})
