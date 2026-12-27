// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it, vi } from 'vitest'

const enabled = process.env.RUN_DYNASTY_FULL_PATH_DB === '1'
if (enabled) {
  for (const name of ['DATABASE_URL', 'DIRECT_URL'] as const) {
    const connection = new URL(process.env[name] ?? '')
    if (connection.host !== '127.0.0.1:55479' || connection.pathname !== '/dynasty_full_path_audit') {
      throw new Error(name + ' must point to the disposable dynasty_full_path_audit database')
    }
  }
}

const fixture = vi.hoisted(() => ({ user: null as { id: string; name: string; email: string } | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next-auth', async (load) => ({
  ...(await load<typeof import('next-auth')>()),
  getServerSession: async () => fixture.user ? { user: fixture.user } : null,
}))
vi.mock('@/lib/meta-capi', () => ({ trackMetaServerEvent: vi.fn(async () => undefined) }))
vi.mock('@/lib/meta-client', () => ({ trackMetaEventsFromResponse: vi.fn() }))
vi.mock('@/lib/draft-notifications', async (load) =>
  Object.fromEntries(Object.keys(await load<Record<string, unknown>>()).map((name) => [name, vi.fn(async () => undefined)])),
)
vi.mock('@/lib/draft-room/postDraftPickChatEvent', () => ({ postDraftPickChatEvent: vi.fn(async () => undefined) }))
vi.mock('@/lib/roster-engine/RosterEngineRegistry', async () => (await import('../dynasty-sim/rosterRegistryEsm')).buildEsmRosterRegistryModule())

describe.runIf(enabled)('native NFL dynasty from an invite through year-two scoring in PostgreSQL', () => {
  afterAll(async () => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    await (await import('@/lib/prisma')).prisma.$disconnect()
  })

  it('joins by invite, drafts, settles every regular week and playoffs, and scores year two', async () => {
    const { prisma } = await import('@/lib/prisma')
    const { NextRequest } = await import('next/server')
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    const { submitCreateLeagueV2 } = await import('@/lib/create-league-v2/submit')
    const { DEFAULT_V2_STATE, getDefaultDynastySetup } = await import('@/lib/create-league-v2/state')
    const { getScoringPresetOptionsForSelection } = await import('@/lib/create-league-v2/rules-engine')
    const { POST: join } = await import('@/app/api/leagues/join/route')
    const { buildSessionSnapshot, startDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
    const { CURRENT_DRAFT_SESSION_ORDER } = await import('@/lib/draft-room/currentDraftSession')
    const { submitPick } = await import('@/lib/live-draft-engine/PickSubmissionService')
    const { isScoringStarterSlot, buildLeagueStatScorer } = await import('@/lib/redraft/scoringEngine')
    const { finalizeWeekWithRefresh } = await import('@/lib/redraft/weekFinalizer')
    const { advanceNflRedraftScheduleWeek } = await import('@/lib/schedule-runtime/resolveNflRedraftScheduleRuntime')
    const { generateNflRedraftPlayoffRuntimeBracket, advanceNflRedraftPlayoffRuntimeRound } = await import('@/lib/playoff-runtime/resolveNflRedraftPlayoffRuntime')
    const { scoreActivePlayoffRound } = await import('@/lib/playoff-runtime/playoffRoundScoring')
    const { finalizeSeasonAndEnterOffseason } = await import('@/lib/redraft/offseason/finalizeSeasonAndEnterOffseason')
    const { createNextLeagueDraft } = await import('@/lib/live-draft-engine/createNextLeagueDraft')
    const { NFL_CLASS_KEY } = await import('@/lib/draft-room/nflDraftClass')
    const { getLeagueDraftTemplatePayload, getDraftEligiblePositionsFromPayload } = await import('@/lib/league/league-draft-template-payload')

    vi.setSystemTime(new Date('2026-08-28T12:00:00Z'))
    const id = 'full-dynasty-' + randomUUID().slice(0, 12)
    const managers = [0, 1, 2, 3].map((i) => ({
      id: id + '-' + i, email: id + '-' + i + '@audit.invalid', name: 'Audit Manager ' + i,
    }))
    const commissioner = managers[0]!
    await prisma.tenant.upsert({
      where: { id: 'allfantasy' },
      create: { id: 'allfantasy', slug: 'allfantasy', name: 'Disposable dynasty lifecycle' },
      update: {},
    })
    await prisma.appUser.createMany({ data: managers.map((m) => ({ id: m.id, email: m.email, username: m.id })) })
    fixture.user = commissioner
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url === '/api/leagues' && init?.method === 'POST') return postCreateLeague(new Request('http://dynasty.audit.invalid/api/leagues', init))
      throw new Error('External fetch disabled during dynasty rehearsal')
    })
    const presets = getScoringPresetOptionsForSelection({ leagueType: 'dynasty', sport: 'NFL', idpSelected: false } as never)
    const created = await submitCreateLeagueV2({
      ...DEFAULT_V2_STATE,
      leagueType: 'dynasty',
      leagueTypeTouched: true,
      sport: 'NFL',
      teamCount: managers.length,
      draftType: 'snake',
      draftScheduleLater: true,
      name: 'Dynasty audit ' + id,
      nameTouched: true,
      scoringPresetId: presets[0]?.id ?? '',
      dynasty: { ...getDefaultDynastySetup('NFL'), playoffTeamCount: 4, playoffByeCount: 0, rookieDraftRounds: 2 },
    })
    expect(created.ok, JSON.stringify(created)).toBe(true)
    if (!created.ok || !created.leagueId) throw new Error('No dynasty league ID')
    const leagueId = created.leagueId
    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
    const code = (league.settings as { inviteCode?: string }).inviteCode
    expect(code).toBeTruthy()
    for (const manager of managers.slice(1)) {
      fixture.user = manager
      const response = await join(new NextRequest('http://dynasty.audit.invalid/api/leagues/join', {
        method: 'POST', body: JSON.stringify({ code }),
      }))
      expect(response.status, await response.text()).toBe(200)
    }
    expect((await prisma.roster.findMany({ where: { leagueId } })).map((r) => r.platformUserId).sort()).toEqual(managers.map(m => m.id).sort())
    console.info('DYNASTY_PATH invite accepted by three managers')

    async function currentDraft() {
      return prisma.draftSession.findFirstOrThrow({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
    }

    const firstDraft = await currentDraft()
    const template = await getLeagueDraftTemplatePayload(leagueId)
    const positions = [...getDraftEligiblePositionsFromPayload(template)]
    expect(positions.length).toBeGreaterThan(0)
    type Player = { id: string; name: string; position: string; team: string; rookie: boolean }
    const pool: Player[] = [false, true].flatMap((rookie) => positions.flatMap((position, pi) =>
      Array.from({ length: rookie ? 10 : firstDraft.rounds * 2 }, (_, i) => ({
        id: [id, rookie ? 'rookie' : 'veteran', pi, i].join('-'),
        name: [rookie ? 'Rookie' : 'Veteran', position, pi, i].join(' '),
        position,
        team: i % 2 ? 'BUF' : 'KC',
        rookie,
      })),
    ))
    await prisma.sportsPlayer.createMany({
      data: pool.map((p) => ({
        id: p.id, sport: 'NFL', externalId: p.id, sleeperId: p.id, name: p.name, position: p.position,
        team: p.team, yearsExp: p.rookie ? 0 : 4, source: 'sleeper', status: 'ACTIVE', expiresAt: new Date('2030-01-01'),
      })),
    })
    await prisma.adpDataRecord.createMany({
      data: ['ppr', 'halfPPR', 'standard'].flatMap((scoring) => pool.map((p, i) => ({
        sport: 'NFL', format: 'dynasty', scoring, playerId: p.id, playerName: p.name, position: p.position,
        team: p.team, adp: i + 1, week: 1, season: league.season ?? 2026, source: 'sleeper',
      }))),
    })

    const used = new Set<string>()
    const takenVeterans = new Map<string, string>()
    async function draft(rookiesOnly: boolean) {
      fixture.user = commissioner
      const session = await currentDraft()
      const started = await startDraftSession(leagueId)
      expect(started.ok, JSON.stringify(started)).toBe(true)
      const teamPositions = new Map<string, Map<string, number>>()
      const firstPositionNeeds = Object.entries(template.template?.slots?.reduce<Record<string, number>>((counts, slot) => {
        if (slot.starterCount && slot.allowedPositions.length === 1) {
          const position = slot.allowedPositions[0]!
          counts[position] = (counts[position] ?? 0) + slot.starterCount
        }
        return counts
      }, {}) ?? {})
      const picks = session.rounds * session.teamCount
      for (let overall = 1; overall <= picks; overall++) {
        const snapshot = await buildSessionSnapshot(leagueId, new Date(), null, { skipRepair: true })
        const current = snapshot?.currentPick
        expect(current?.overall, 'pick on the clock').toBe(overall)
        if (!current?.rosterId) throw new Error('Missing current roster')
        const owner = await prisma.roster.findUniqueOrThrow({ where: { id: current.rosterId } })
        const manager = managers.find((m) => m.id === owner.platformUserId)
        expect(manager, 'roster belongs to a joined manager').toBeDefined()
        fixture.user = manager!
        const submit = (player: Player) => submitPick({
          leagueId, rosterId: owner.id, playerId: player.id, playerName: player.name, position: player.position,
          team: player.team, madeByUserId: manager!.id, source: 'user', expectedOverall: overall,
        })
        if (rookiesOnly && overall === 1) {
          const veteran = pool.find((p) => !p.rookie && !used.has(p.id))!
          expect((await submit(veteran)).success).toBe(false)
        }
        const mine = teamPositions.get(owner.id) ?? new Map<string, number>()
        const missing = firstPositionNeeds.find(([pos, count]) => (mine.get(pos) ?? 0) < count)?.[0]
        const open = pool.filter(p => p.rookie === rookiesOnly && !used.has(p.id))
        const chosen = (!rookiesOnly && missing ? open.find((p) => p.position === missing) : null)
          ?? [...open].sort((a,b) => (mine.get(a.position) ?? 0) - (mine.get(b.position) ?? 0))[0]
        expect(chosen).toBeDefined()
        const result = await submit(chosen!)
        expect(result.success, JSON.stringify({ overall, result, position: chosen!.position })).toBe(true)
        used.add(chosen!.id)
        mine.set(chosen!.position, (mine.get(chosen!.position) ?? 0) + 1)
        teamPositions.set(owner.id, mine)
        if (!rookiesOnly) takenVeterans.set(chosen!.id, manager!.id)
      }
      expect((await currentDraft()).status).toBe('completed')
      expect(await prisma.draftFinalization.findUnique({ where: { sessionId: session.id }, select: { state: true, step: true, issue: true } }), 'the draft was finished off').toEqual({ state: 'ready', step: 'done', issue: null })
      expect(await prisma.draftPick.count({ where: { sessionId: session.id } })).toBe(picks)
      console.info('DYNASTY_PATH', rookiesOnly ? 'rookie draft' : 'startup draft', picks)
    }

    await draft(false)
    const yearOne = await prisma.redraftSeason.findFirstOrThrow({ where: { leagueId, status: 'active' } })
    const firstRosters = await prisma.redraftRoster.findMany({ where: { seasonId: yearOne.id }, include: { players: true } })
    expect(firstRosters).toHaveLength(managers.length)
    expect(firstRosters.reduce((n, r) => n + r.players.length, 0)).toBe(takenVeterans.size)
    const scorer = buildLeagueStatScorer({ sport: 'NFL', settings: league.settings })
    expect(scorer).toBeTruthy()

    const noNotify = async () => undefined
    const closeWeek = (seasonId: string, week: number, now: Date, extra?: Parameters<typeof finalizeWeekWithRefresh>[0]) =>
      finalizeWeekWithRefresh({
        ...extra, seasonId, week,
      }, { now: () => now, notifyResults: noNotify, notifyRebuildPlans: noNotify, notifyPlayoffStatus: noNotify, postStoryline: noNotify })

    async function seedWeek(season: { id: string; season: number }, week: number) {
      const kickoff = new Date(Date.UTC(season.season, 8, 6 + (week - 1) * 7, 18))
      const now = new Date(kickoff.getTime() + 50 * 60 * 60 * 1000)
      vi.setSystemTime(now)
      await prisma.sportsGame.create({
        data: {
          sport: 'NFL', externalId: id + '-' + season.season + '-' + week, season: season.season, week,
          seasonType: 'regular', homeTeam: 'KC', awayTeam: 'BUF', homeScore: 31, awayScore: 17,
          source: 'espn', status: 'final', startTime: kickoff, expiresAt: new Date('2030-01-01'),
        },
      })
      const rosters = await prisma.redraftRoster.findMany({ where: { seasonId: season.id }, include: { players: { where: { droppedAt: null } } } })
      const strength = (ownerId: string) => 5 - managers.findIndex((m) => m.id === ownerId)
      const stats = (slot: string, factor: number) => ({ rush_yds: isScoringStarterSlot(slot) ? factor * 10 : 1230, pass_yds: 0, rec: 0 })
      await prisma.playerWeeklyScore.createMany({
        data: rosters.flatMap((r) => r.players.map((p) => ({
          season: season.season, sport: p.sport, week, playerId: p.playerId,
          stats: stats(p.slotType, strength(r.ownerId)), isFinalized: false,
        }))),
      })
      const expected = new Map(rosters.map((r) => [r.id, r.players.filter((p) => isScoringStarterSlot(p.slotType))
        .reduce((n, p) => n + scorer!(stats(p.slotType, strength(r.ownerId)), p.position), 0)]))
      expect([...expected.values()].every((n) => n > 0)).toBe(true)
      return { expected, now }
    }

    async function scoreRegular(season: { id: string; season: number }, week: number) {
      const { expected, now } = await seedWeek(season, week)
      const closed = await closeWeek(season.id, week, now)
      expect(closed.finalized, JSON.stringify(closed)).toBe(true)
      const matches = await prisma.redraftMatchup.findMany({ where: { seasonId: season.id, week, type: 'regular' } })
      expect(matches).toHaveLength(2)
      for (const match of matches) {
        expect(match.status).toBe('final')
        expect(match.homeScore).toBeCloseTo(expected.get(match.homeRosterId)!, 2)
        expect(match.awayScore).toBeCloseTo(expected.get(match.awayRosterId!)!, 2)
      }
      const next = await advanceNflRedraftScheduleWeek({ seasonId: season.id, action: 'advance_week', week, actorUserId: commissioner.id })
      expect(next.ok, JSON.stringify(next)).toBe(true)
    }

    for (let week = 1; week < yearOne.playoffStartWeek; week++) await scoreRegular(yearOne, week)
    const standings = await prisma.redraftRoster.findMany({ where: { seasonId: yearOne.id } })
    expect(standings.reduce((n, r) => n + r.wins + r.losses + r.ties, 0)).toBe((yearOne.playoffStartWeek - 1) * managers.length)
    expect(standings.every((r) => r.pointsFor > 0)).toBe(true)
    console.info('DYNASTY_PATH regular weeks', yearOne.playoffStartWeek - 1)
    const bracketCount = await prisma.redraftPlayoffRound.count({ where: { seasonId: yearOne.id } })
    if (!bracketCount) await generateNflRedraftPlayoffRuntimeBracket({ seasonId: yearOne.id, actorUserId: commissioner.id, lockBracket: true })
    let playoffWeeks = 0
    for (let week = yearOne.playoffStartWeek; week <= yearOne.totalWeeks; week++) {
      const { now } = await seedWeek(yearOne, week)
      const scored = await scoreActivePlayoffRound({ seasonId: yearOne.id, calendarWeek: week }, {
        finalizeWeek: (params) => closeWeek(yearOne.id, params.week, now, params),
      })
      expect(scored.outcome, JSON.stringify(scored)).toBe('scored')
      expect(scored.matchupsScored).toBeGreaterThan(0)
      playoffWeeks++
      const next = await advanceNflRedraftPlayoffRuntimeRound({ seasonId: yearOne.id, week, actorUserId: commissioner.id })
      expect(next.ok, JSON.stringify(next)).toBe(true)
    }
    expect(playoffWeeks).toBeGreaterThan(0)
    const completedPlayoffGames = await prisma.redraftPlayoffMatchup.count({
      where: { seasonId: yearOne.id, winnerRosterId: { not: null }, homeScore: { gt: 0 }, awayScore: { gt: 0 } },
    })
    expect(completedPlayoffGames).toBeGreaterThanOrEqual(3)

    fixture.user = commissioner
    const closed = await finalizeSeasonAndEnterOffseason({ leagueId, seasonId: yearOne.id, actorUserId: commissioner.id })
    expect(closed.ok, JSON.stringify(closed)).toBe(true)
    if (!closed.ok) throw new Error(closed.message)
    expect(closed.championRosterId).toBeTruthy()
    expect(closed.offseasonEntered).toBe(true)
    expect(await prisma.franchiseSeason.count({ where: { leagueId } })).toBe(managers.length)
    const yearTwo = await prisma.redraftSeason.findFirstOrThrow({ where: { leagueId, season: yearOne.season + 1, status: 'setup' } })
    const finishedSeason = () => prisma.redraftRosterPlayer.findMany({ where: { roster: { seasonId: yearOne.id } }, orderBy: { id: 'asc' }, select: { id: true, slotType: true, droppedAt: true } })
    const lastYear = await finishedSeason()
    console.info('DYNASTY_PATH playoffs scored', completedPlayoffGames, 'offseason archived', yearOne.season)

    /** The seasons the league's teams point at. Lineups, trades and scoring reach a team's season through that link. */
    const linkedSeasons = async () => {
      const teams = await prisma.roster.findMany({ where: { leagueId }, select: { redraftRoster: { select: { season: { select: { season: true } } } } } })
      return [...new Set(teams.map((team) => team.redraftRoster?.season.season ?? null))]
    }
    /** Whether a player is a starter, by season. */
    const startsIn = async (playerId: string) => {
      const rows = await prisma.redraftRosterPlayer.findMany({ where: { playerId, droppedAt: null, roster: { leagueId } }, select: { slotType: true, roster: { select: { season: { select: { season: true } } } } } })
      return Object.fromEntries(rows.map((row) => [row.roster.season.season, isScoringStarterSlot(row.slotType)]))
    }
    /**
     * What the Team tab saves when a starter and a bench player at his position trade places. `toTaxi`: bench players
     * the manager moves to the taxi squad in the same save.
     */
    async function swapOneStarter(toTaxi: string[] = []) {
      const { POST } = await import('@/app/api/leagues/roster/save/route')
      fixture.user = commissioner
      const mine = await prisma.roster.findFirstOrThrow({ where: { leagueId, platformUserId: commissioner.id } })
      type Entry = { id: string; position: string; slotIndex?: number }
      const sections = (mine.playerData as unknown as { lineup_sections: Record<string, Entry[]> }).lineup_sections
      const stashed = sections.bench!.filter((b) => toTaxi.includes(b.id))
      const bench = sections.bench!.filter((b) => !toTaxi.includes(b.id))
      const out = sections.starters!.find((s) => bench.some((b) => b.position === s.position))!
      const into = bench.find((b) => b.position === out.position)!
      const roster = {
        ...sections,
        starters: sections.starters!.map((s) => (s.id === out.id ? { ...into, slotIndex: s.slotIndex } : s)),
        bench: bench.map((b) => (b.id === into.id ? { ...out, slotIndex: undefined } : b)),
        taxi: [...(sections.taxi ?? []), ...stashed],
      }
      const response = await POST(new NextRequest('http://dynasty.audit.invalid/api/leagues/roster/save', {
        method: 'POST', body: JSON.stringify({ leagueId, rosterId: mine.id, week: 1, roster }),
      }))
      expect(response.status, await response.clone().text()).toBe(200)
      return { out: out.id, into: into.id }
    }

    // In the offseason a saved lineup is next season's. The finished season keeps the lineups it was played with.
    // A Thursday in March: the playoffs left the clock on a Tuesday, when football lineups are locked.
    vi.setSystemTime(new Date(Date.UTC(yearTwo.season, 2, 4, 15)))
    const offseason = await swapOneStarter()
    expect(await startsIn(offseason.out)).toEqual({ [yearOne.season]: true, [yearTwo.season]: false })
    expect(await startsIn(offseason.into)).toEqual({ [yearOne.season]: false, [yearTwo.season]: true })
    // The rookie order is worked out from the finished season's teams, so the link waits for the new season to start.
    expect(await linkedSeasons()).toEqual([yearOne.season])

    // The year's rookies, as the Sleeper import stores them. A rookie draft takes nobody else.
    const rookieClass = pool.filter((p) => p.rookie).map((p) => ({ id: p.id, name: p.name, year: yearTwo.season }))
    const stored = { data: rookieClass, expiresAt: new Date('2030-01-01') }
    await prisma.sportsDataCache.upsert({ where: { cacheKey: NFL_CLASS_KEY }, create: { cacheKey: NFL_CLASS_KEY, ...stored }, update: stored })
    const rookie = await createNextLeagueDraft(leagueId, commissioner.id)
    expect(rookie.ok, JSON.stringify(rookie)).toBe(true)
    await draft(true)
    const secondRosters = await prisma.redraftRoster.findMany({ where: { seasonId: yearTwo.id }, include: { players: true } })
    for (const r of secondRosters) {
      const carried = r.players.filter(p => takenVeterans.has(p.playerId))
      expect(carried.map(p => p.playerId).sort()).toEqual(
        [...takenVeterans].filter(([, owner]) => owner === r.ownerId).map(([playerId]) => playerId).sort(),
      )
      expect(r.players.filter(p => !takenVeterans.has(p.playerId) && p.slotType === 'taxi')).toHaveLength(2)
    }
    expect((await prisma.redraftSeason.findUniqueOrThrow({ where: { id: yearTwo.id } })).status).toBe('active')
    expect(await linkedSeasons(), 'every team moved into the new season').toEqual([yearTwo.season])
    // The Thursday before its first week.
    vi.setSystemTime(new Date(Date.UTC(yearTwo.season, 8, 2, 15)))
    // The two drafted rookies put his bench over its limit, so he stashes them before he can save.
    const inSeason = await swapOneStarter(rookieClass.map((p) => p.id))
    expect(await startsIn(inSeason.out)).toMatchObject({ [yearTwo.season]: false })
    expect(await startsIn(inSeason.into)).toMatchObject({ [yearTwo.season]: true })
    expect(await finishedSeason(), 'the finished season is untouched').toEqual(lastYear)
    await scoreRegular(yearTwo, 1)
    expect(await prisma.redraftMatchup.count({ where: { seasonId: yearTwo.id, week: 1, status: 'final' } })).toBe(2)
    console.info('DYNASTY_PATH year two scored and final', yearTwo.season)
  }, 1_200_000)
})
