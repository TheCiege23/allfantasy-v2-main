// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const h = vi.hoisted(() => ({
  matchups: [] as Array<Record<string, unknown>>,
  facts: [] as Array<Record<string, unknown>>,
  teams: [] as Array<Record<string, unknown>>,
  cache: new Map<string, unknown>(),
  upsert: vi.fn(),
  focus: vi.fn(),
  leagueMetadata: {} as Record<string, unknown>,
  finishedWeeks: new Set<string>(),
  /** `lineupShareKey` → roster → share of the week still to play. Empty: no lineup could be read. */
  shares: new Map<string, Map<string, number>>(),
  /** Live starter sums by `${shareKey}|${rosterId}`; absent means the matchup row's points stand. */
  livePoints: new Map<string, number>(),
  /** Roster ids `getLeagueEliminations` reports as out; null for a league that eliminates nobody. */
  eliminated: null as string[] | null,
  /** One entry per whole-season simulation started: what was fixed, and how many seasons. */
  simulated: [] as string[],
}))

vi.mock('@/lib/core-app/outlookSim', async (orig) => {
  const real = await orig<typeof import('@/lib/core-app/outlookSim')>()
  return {
    ...real,
    simulateSeasonSteps: (...args: Parameters<typeof real.simulateSeasonSteps>) => {
      const forced = args[1].forced?.map((f) => `week ${f.week} to ${f.winner}`).join()
      h.simulated.push(`${args[1].iterations} seasons, ${forced ?? 'nothing fixed'}`)
      return real.simulateSeasonSteps(...args)
    },
  }
})

vi.mock('@/lib/core-app/scout', () => ({
  getLeagueEliminations: vi.fn(async () => (h.eliminated ? { eliminated: h.eliminated } : null)),
}))

vi.mock('@/lib/core-app/weeklyResultRows', async () =>
  (await import('@/__tests__/helpers/weeklyResultRowsMock')).weeklyResultRowsFromPrisma())
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRaw: vi.fn(async () => h.leagueMetadata.season != null ? [{ id: 'L1', platformLeagueId: 'sl-1', sport: 'NFL', ...h.leagueMetadata }] : []),
    weeklyMatchup: { findMany: vi.fn(async () => h.matchups) },
    matchupFact: { findMany: vi.fn(async () => h.facts) },
    leagueTeam: {
      findMany: vi.fn(async (args: { where: { claimedByUserId?: string } }) =>
        args.where.claimedByUserId
          ? h.teams.filter((t) => t.claimedByUserId === args.where.claimedByUserId)
          : h.teams,
      ),
    },
    league: { findMany: vi.fn(async () => [{ id: 'L1', sport: 'NFL', ...h.leagueMetadata }]) },
    sportsDataCache: {
      findMany: vi.fn(async (args: { where: { cacheKey: { in: string[] } } }) =>
        args.where.cacheKey.in.filter((k) => h.cache.has(k)).map((k) => ({ cacheKey: k, data: h.cache.get(k) })),
      ),
      upsert: h.upsert,
    },
  },
}))
vi.mock('@/lib/core-app/seasonPhase', () => ({ getFirstStatedKickoff: async () => null }))
vi.mock('@/lib/core-app/finishedNflWeeks', () => ({ loadFinishedNflWeeks: async () => h.finishedWeeks }))
vi.mock('@/lib/core-app/outlookLiveWeekLoader', async (orig) => ({
  ...(await orig<typeof import('@/lib/core-app/outlookLiveWeekLoader')>()),
  loadLineupBoards: vi.fn(async () =>
    new Map([...h.shares].map(([k, v]) => [k, new Map([...v].map(([id, share]) => [id, { share, points: h.livePoints.get(`${k}|${id}`) }]))])),
  ),
}))
vi.mock('@/lib/core-app/seasonOutlookFocus', () => ({
  BRANCH_ITERATIONS: 400,
  loadScenarioModel: h.focus,
  buildFocusInsights: () => ({ drivers: [], moves: [], durability: null, branchIterations: 400, notes: [] }),
}))

const { getSeasonOutlook } = await import('@/lib/core-app/seasonOutlook')
const { leagueSimCacheKey } = await import('@/lib/core-app/seasonOutlookSims')
const { swingRunCacheKey } = await import('@/lib/core-app/seasonOutlookSwing')
const { __resetSimShareForTests } = await import('@/lib/core-app/simShare')

const PID = 'sl-1'
const IDS = ['1', '2', '3', '4', '5', '6', '7', '8']

/** Three completed weeks and three to play, plus a paired playoff week that must NOT count. */
function seed() {
  h.matchups = []
  const pairs = [
    ['1', '8'],
    ['2', '7'],
    ['3', '6'],
    ['4', '5'],
  ]
  for (let week = 1; week <= 7; week += 1) {
    pairs.forEach(([a, b], m) => {
      const played = week <= 3
      const sa = played ? 100 + Number(a) * 3 + week : 0
      const sb = played ? 100 + Number(b) * 3 : 0
      for (const [id, pf, pa] of [
        [a, sa, sb],
        [b, sb, sa],
      ] as const) {
        h.matchups.push({
          leagueId: PID,
          seasonYear: 2026,
          week,
          rosterId: id,
          matchupId: m + 1,
          pointsFor: pf,
          pointsAgainst: pa,
          win: played && pf > pa ? 1 : 0,
        })
      }
    })
  }
  h.teams = IDS.map((id) => ({
    externalId: id,
    teamName: `Team ${id}`,
    ownerName: null,
    claimedByUserId: id === '5' ? 'me' : null,
    league: { platformLeagueId: PID },
  }))
  h.facts = []
}

const LEAGUE = {
  id: 'L1',
  name: 'Test League',
  platform: 'sleeper',
  platformLeagueId: PID,
  settings: { playoff_teams: 4, playoffSettings: { playoffStartWeek: 7 } },
}

beforeEach(() => {
  vi.clearAllMocks()
  h.cache.clear()
  h.leagueMetadata = {}
  h.finishedWeeks.clear()
  h.shares = new Map()
  h.livePoints = new Map()
  h.eliminated = null
  h.simulated = []
  __resetSimShareForTests()
  h.upsert.mockImplementation(async (args: { create: { cacheKey: string; data: unknown } }) => {
    h.cache.set(args.create.cacheKey, args.create.data)
    return {}
  })
  h.focus.mockResolvedValue(null)
  seed()
})

describe('getSeasonOutlook', () => {
  it('tags the model with Week 5 when the delayed Week 4 marker is final and Week 5 is scheduled', async () => {
    h.leagueMetadata = { season: 2026, status: 'in_season', settings: { leg: 4 } }
    for (const r of h.matchups) if (r.week === 4) { r.pointsFor = 100 + Number(r.rosterId); r.pointsAgainst = 90; r.win = 1 }
    h.finishedWeeks.add('2026:4')
    const out = await getSeasonOutlook('me', [LEAGUE], 'L1')
    expect(out.leagues[0]).toMatchObject({ season: 2026, period: 5, weeksRemaining: 2 })
    expect(out.swingByLeague['L1']?.week).toBe(5)
  })
  it('withholds exact status when any regular-season period is missing',async()=>{
    const fullField={...LEAGUE,settings:{...LEAGUE.settings,playoff_teams:8}}
    expect((await getSeasonOutlook('me',[fullField])).leagues[0].you?.status).toBe('clinched')
    h.matchups=h.matchups.filter(r=>r.week!==6)
    const partial=await getSeasonOutlook('me',[fullField])
    expect(partial.leagues[0].you).toMatchObject({playoffPct:100,status:null})
    expect(partial.summary.clinched).toBe(0)
  })
  it('withholds both the incomplete forecast and exact status when a known team has no schedule rows',async()=>{
    h.teams.push({externalId:'9',teamName:null,claimedByUserId:null,league:{id:'L1',platformLeagueId:PID}})
    const fullField={...LEAGUE,settings:{...LEAGUE.settings,playoff_teams:8}}
    const partial=await getSeasonOutlook('me',[fullField])
    expect(partial.leagues).toHaveLength(0)
    expect(partial.summary.clinched).toBe(0)
    expect(partial.withheld).toEqual([expect.objectContaining({
      leagueId:LEAGUE.id, kind:'unavailable', reason:expect.stringContaining('missing teams'),
    })])
  })
  it('never calls a 100% sampled forecast mathematically clinched',async()=>{
    await getSeasonOutlook('me',[LEAGUE])
    const held=h.cache.get(leagueSimCacheKey(`sleeper:${PID}`)) as {iterations:number;counts:Record<string,{playoff:number}>}
    held.counts['5'].playoff=held.iterations
    const out=await getSeasonOutlook('me',[LEAGUE])
    expect(out.leagues[0].you).toMatchObject({playoffPct:100,status:null})
    expect(out.summary.clinched).toBe(0)
  })
  it('keeps a partially scored current week in the remaining schedule', async () => {
    h.leagueMetadata = { season: 2026, settings: { leg: 4 } }
    for (const r of h.matchups) {
      if (r.week === 4) { r.pointsFor = 29; r.pointsAgainst = 47; r.win = 0 }
    }
    const out = await getSeasonOutlook('me', [LEAGUE])
    expect(out.leagues[0].you!.schedule?.pastGames).toBe(3)
    expect(out.leagues[0].weeksRemaining).toBe(3)
    expect(out.leagues[0].assumptions.remainingGames).toBe(12)
  })
  /*
   * Production 2026-09-28 (Monday): the swing card asked "win week 3?" of a league 110 points down
   * on the scoreboard. A game with points on the board is in progress, not a game to swing.
   */
  it('puts the swing game on the first week nobody has scored in, not the one in progress', async () => {
    h.leagueMetadata = { season: 2026, settings: { leg: 4 } }
    for (const r of h.matchups) {
      if (r.week === 4) { r.pointsFor = 29; r.pointsAgainst = 47; r.win = 0 }
    }
    const out = await getSeasonOutlook('me', [LEAGUE], 'L1')
    expect(out.swingByLeague['L1']?.week).toBe(5)
    expect(out.leagues[0].period).toBe(4)
  })
  /*
   * HailShiva, week 4 of 2026: a game already won on the board was still simulated from the pre-game
   * fits. Roster 5 (you) is the weakest fit in this league and meets roster 4 in week 4.
   */
  it('counts a week under way as its board: a finished win is a win in every run', async () => {
    h.leagueMetadata = { season: 2026, settings: { leg: 4 } }
    const board = () => { for (const r of h.matchups) if (r.week === 4) { r.pointsFor = r.rosterId === '5' ? 160 : 90; r.pointsAgainst = r.rosterId === '5' ? 90 : 160; r.win = 0 } }
    board()
    const unread = await getSeasonOutlook('me', [LEAGUE], 'L1')
    expect(unread.leagues[0].assumptions.missing.join(' ')).toMatch(/Week 4 has started, but not every lineup could be read/)

    h.shares = new Map([[`${PID}|2026|4`, new Map(IDS.map((id) => [id, 0]))]])
    h.cache.clear()
    const settled = await getSeasonOutlook('me', [LEAGUE], 'L1')
    expect(settled.leagues[0].assumptions.missing.join(' ')).toMatch(/Week 4 is under way: points already scored count/)
    expect(settled.leagues[0].you!.playoffPct).toBeGreaterThan(unread.leagues[0].you!.playoffPct)
    // The record still counts only final weeks; the board enters the simulation, not the standings.
    expect(settled.leagues[0].you).toMatchObject({ wins: unread.leagues[0].you!.wins, losses: unread.leagues[0].you!.losses })
    expect(settled.leagues[0].weeksRemaining).toBe(3)
  })
  it('reads the live starter rows for the current week even while its matchup rows still read zero', async () => {
    // The live tick writes per-player points minutes after kickoff; the matchup rows wait for their sync.
    h.leagueMetadata = { season: 2026, settings: { leg: 4 } }
    const before = await getSeasonOutlook('me', [LEAGUE], 'L1')
    h.shares = new Map([[`${PID}|2026|4`, new Map(IDS.map((id) => [id, 0]))]])
    h.livePoints = new Map(IDS.map((id) => [`${PID}|2026|4|${id}`, id === '5' ? 160 : 90]))
    h.cache.clear()
    const live = await getSeasonOutlook('me', [LEAGUE], 'L1')
    expect(live.leagues[0].assumptions.missing.join(' ')).toMatch(/Week 4 is under way/)
    expect(live.leagues[0].you!.playoffPct).toBeGreaterThan(before.leagues[0].you!.playoffPct)
  })
  it('still swings the current week before anybody has scored in it', async () => {
    const out = await getSeasonOutlook('me', [LEAGUE], 'L1')
    expect(out.swingByLeague['L1']?.week).toBe(4)
  })
  it('uses the league-stated field and stops the schedule at the last regular week', async () => {
    const out = await getSeasonOutlook('me', [LEAGUE])
    const l = out.leagues[0]
    expect(l.playoffTeams).toBe(4)
    expect(l.assumptions.playoffTeams.source).toBe('league')
    expect(l.byeTeams).toBe(0)
    expect(l.assumptions.regularSeasonEndWeek).toBe(6)
    // Weeks 4-6 remain; week 7 is a playoff week even though the platform paired it.
    expect(l.weeksRemaining).toBe(3)
    expect(l.assumptions.remainingGames).toBe(12)
  })

  it('identifies you, gives ranges, milestones and a condition that names a win total', async () => {
    const out = await getSeasonOutlook('me', [LEAGUE])
    const you = out.leagues[0].you!
    expect(you.rosterId).toBe('5')
    expect(you.range).not.toBeNull()
    expect(you.range!.playoff.lo).toBeLessThanOrEqual(you.playoffPct)
    expect(you.range!.playoff.hi).toBeGreaterThanOrEqual(you.playoffPct)
    expect(you.missPct).toBeCloseTo(100 - you.playoffPct)
    expect(out.leagues[0].milestones?.totalGames).toBe(6)
    expect(you.schedule?.pastGames).toBe(3)
    expect(you.schedule?.remainingGames).toBe(3)
    expect(you.expectedWins).not.toBeNull()
  })

  it('🛑 stores each league run and reuses it while the inputs are unchanged', async () => {
    const first = await getSeasonOutlook('me', [LEAGUE])
    expect(first.runs).toEqual({ reused: 0, computed: 1 })
    expect(h.cache.has(leagueSimCacheKey(`sleeper:${PID}`))).toBe(true)

    const second = await getSeasonOutlook('me', [LEAGUE])
    expect(second.runs).toEqual({ reused: 1, computed: 0 })
    expect(second.leagues[0].assumptions.reused).toBe(true)
    // Same inputs, same numbers — reuse cannot change what the page says.
    expect(second.leagues[0].you!.playoffPct).toBe(first.leagues[0].you!.playoffPct)
  })

  it('🛑 re-runs a league once a week is scored', async () => {
    await getSeasonOutlook('me', [LEAGUE])
    for (const r of h.matchups) {
      if (r.week !== 4) continue
      r.pointsFor = 100 + Number(r.rosterId)
      r.pointsAgainst = 90
      r.win = Number(r.rosterId) % 2
    }
    const after = await getSeasonOutlook('me', [LEAGUE])
    expect(after.runs).toEqual({ reused: 0, computed: 1 })
    expect(after.leagues[0].weeksRemaining).toBe(2)
  })

  it('🛑 stores the "week that matters" runs too, and reuses them while the league is unchanged', async () => {
    const key = swingRunCacheKey(`sleeper:${PID}`, '5')
    const first = await getSeasonOutlook('me', [LEAGUE], 'L1')
    const card = first.swingByLeague['L1']
    expect(card).toMatchObject({ week: 4, opponentName: 'Team 4' })
    expect(card.ifWin).toBeGreaterThan(card.ifLose)

    h.upsert.mockClear()
    const second = await getSeasonOutlook('me', [LEAGUE], 'L1')
    expect(second.swingByLeague).toEqual(first.swingByLeague)
    expect(second.weekThatMatters).toEqual(first.weekThatMatters)
    /* Nothing was run, so nothing was written. */
    expect(h.upsert).not.toHaveBeenCalled()
    /* And the card really is read from the row: a different row shows. */
    const held = h.cache.get(key) as { winIn: number }
    h.cache.set(key, { ...held, winIn: 0 })
    expect((await getSeasonOutlook('me', [LEAGUE], 'L1')).swingByLeague['L1'].ifWin).toBe(0)
  })

  it('🛑 redoes them once a score moves, a week is played or the opponent changes', async () => {
    const key = swingRunCacheKey(`sleeper:${PID}`, '5')
    const hashOf = () => (h.cache.get(key) as { hash: string }).hash
    await getSeasonOutlook('me', [LEAGUE], 'L1')
    const before = hashOf()
    for (const r of h.matchups) if (r.week === 1 && r.rosterId === '5') r.pointsFor = Number(r.pointsFor) + 1
    await getSeasonOutlook('me', [LEAGUE], 'L1')
    expect(hashOf()).not.toBe(before)

    for (const r of h.matchups) if (r.week === 5 && r.rosterId === '3') r.matchupId = 4
    for (const r of h.matchups) if (r.week === 5 && r.rosterId === '4') r.matchupId = 3
    for (const r of h.matchups) if (r.week === 4) { r.pointsFor = 100 + Number(r.rosterId); r.pointsAgainst = 90; r.win = Number(r.rosterId) % 2 }
    const after = await getSeasonOutlook('me', [LEAGUE], 'L1')
    expect(after.swingByLeague['L1']).toMatchObject({ week: 5, opponentName: 'Team 3' })
    expect(h.cache.get(key)).toMatchObject({ week: 5, opponent: '3' })
  })

  it('🛑 keeps serving other visitors while it simulates', async () => {
    /*
     * Count the event loop's passes from the first reading of the clock, when a simulation starts, to the last. The
     * clock moves 1 ms each time it is read, so a turn holds the same work on any machine; with the real one this
     * was a test of how fast the machine is, and a quick one failed it.
     */
    let passes = 0
    let running = true
    const visitors = (async () => {
      while (running) {
        await new Promise<void>((resolve) => setImmediate(resolve))
        passes += 1
      }
    })()
    const readings: number[] = []
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => readings.push(passes))
    await getSeasonOutlook('me', [LEAGUE], 'L1').finally(() => clock.mockRestore())
    running = false
    await visitors
    /* Turns are about 10 ms. A pass at least every 20 ms, not one long block. */
    expect(readings.at(-1)! - readings[0]!).toBeGreaterThan(readings.length / 20)
  })

  /** The league itself, then the "week that matters" card's win and loss. */
  const ONE_PAGE = ['10000 seasons, nothing fixed', '400 seasons, week 4 to 5', '400 seasons, week 4 to 4']
  /** Everything on the page except when it was built. */
  const shown = (o: Awaited<ReturnType<typeof getSeasonOutlook>>) =>
    JSON.parse(JSON.stringify(o, (k, v) => (k === 'generatedAt' || k === 'computedAt' ? undefined : v)))

  it('🛑 the page with a league and the page without one, opened together, simulate once', async () => {
    const [withLeague, without] = await Promise.all([
      getSeasonOutlook('me', [LEAGUE], 'L1'),
      getSeasonOutlook('me', [LEAGUE], null),
    ])
    expect(h.simulated).toEqual(ONE_PAGE)

    /* And each says exactly what it says when opened on its own. */
    for (const [together, focus] of [[withLeague, 'L1'], [without, null]] as const) {
      h.cache.clear()
      h.simulated = []
      __resetSimShareForTests()
      expect(shown(together)).toEqual(shown(await getSeasonOutlook('me', [LEAGUE], focus)))
      expect(h.simulated).toEqual(ONE_PAGE)
    }
  })

  /** Hold every page at its first save, league worked out and nothing stored, until the returned function is called. */
  const holdSaves = () => {
    let save!: () => void
    const saving = new Promise<void>((resolve) => (save = resolve))
    h.upsert.mockImplementation(async (args: { create: { cacheKey: string; data: unknown } }) => {
      await saving
      h.cache.set(args.create.cacheKey, args.create.data)
      return {}
    })
    return save
  }

  it('🛑 a page a few seconds behind uses what the first has worked out but not yet saved', async () => {
    const save = holdSaves()
    const first = getSeasonOutlook('me', [LEAGUE], 'L1')
    await vi.waitFor(() => expect(h.upsert).toHaveBeenCalled())
    /* The league is done and nothing is saved: this is the moment the second page used to start over. */
    expect(h.simulated).toEqual(ONE_PAGE.slice(0, 1))
    expect(h.cache.size).toBe(0)
    const second = getSeasonOutlook('me', [LEAGUE], null)
    await vi.waitFor(() => expect(h.upsert).toHaveBeenCalledTimes(2))
    save()
    await Promise.all([first, second])
    expect(h.simulated).toEqual(ONE_PAGE)
  })

  it('🛑 two pages topping up the same short run do it once', async () => {
    await getSeasonOutlook('me', [LEAGUE], 'L1')
    const key = leagueSimCacheKey(`sleeper:${PID}`)
    h.cache.set(key, { ...(h.cache.get(key) as object), iterations: 2_000 })
    h.simulated = []
    __resetSimShareForTests()
    const pages = await Promise.all([getSeasonOutlook('me', [LEAGUE], 'L1'), getSeasonOutlook('me', [LEAGUE], null)])
    expect(h.simulated).toEqual(ONE_PAGE.slice(0, 1))
    for (const page of pages) expect(page.leagues[0].assumptions.iterations).toBe(10_000)
  })

  it('🛑 a page opened after a score moves never gets the run from before it', async () => {
    /* The score moves while the first page is held at its save. Watching for its first run to start missed it on a quick machine. */
    const save = holdSaves()
    const before = getSeasonOutlook('me', [LEAGUE], null)
    await vi.waitFor(() => expect(h.upsert).toHaveBeenCalled())
    expect(h.simulated).toEqual(ONE_PAGE.slice(0, 1))
    h.matchups = h.matchups.map((r) => (r.week === 1 && r.rosterId === '5' ? { ...r, pointsFor: Number(r.pointsFor) + 40, win: 1 } : r))
    const after = getSeasonOutlook('me', [LEAGUE], null)
    await vi.waitFor(() => expect(h.upsert).toHaveBeenCalledTimes(2))
    save()
    const [a, b] = await Promise.all([before, after])
    expect(h.simulated.filter((s) => s === ONE_PAGE[0])).toHaveLength(2)
    expect(b.leagues[0].you!.playoffPct).toBeGreaterThan(a.leagues[0].you!.playoffPct)
  })

  it('only builds the roster focus for the league on screen', async () => {
    await getSeasonOutlook('me', [LEAGUE])
    expect(h.focus).not.toHaveBeenCalled()
    await getSeasonOutlook('me', [LEAGUE], 'L1')
    expect(h.focus).toHaveBeenCalledTimes(1)
  })

  /*
   * Production 2026-09-28: a Fantrax league four weeks in read "Settled — the regular season is over"
   * because its writer stores only played weeks — no placeholder rows for the weeks ahead.
   */
  it('withholds a league whose remaining schedule is simply not on file, instead of calling it over', async () => {
    h.matchups = h.matchups.filter((r) => (r.week as number) <= 3)
    const fantrax = { ...LEAGUE, platform: 'fantrax', settings: { playoff_teams: 4 } }
    const out = await getSeasonOutlook('me', [fantrax])
    expect(out.leagues).toEqual([])
    expect(out.withheld[0].reason).toMatch(/rest of the schedule is not on file — Fantrax .*through week 3/)
  })

  it('still settles a league that states its last regular week and has played through it', async () => {
    for (const r of h.matchups) {
      if ((r.week as number) >= 4 && (r.week as number) <= 6) {
        r.pointsFor = 100 + Number(r.rosterId); r.pointsAgainst = 90; r.win = 1
      }
    }
    const out = await getSeasonOutlook('me', [LEAGUE])
    expect(out.withheld.map((w) => w.reason).join(' ')).not.toMatch(/not on file/)
    expect(out.leagues[0]?.weeksRemaining).toBe(0)
  })

  /*
   * Sleeper median leagues (`league_average_match = 1`) play the week's median as a second game. In
   * this seed roster 5 is 2-0-1 head to head and finishes 4th, 4th and level-4th of eight: two median
   * wins and a median tie. The platform's record is 4-0-2; the outlook must say the same.
   */
  it('counts the median game in the current record when the league states it', async () => {
    const median = { ...LEAGUE, settings: { ...LEAGUE.settings, league_average_match: 1 } }
    const out = await getSeasonOutlook('me', [median])
    expect(out.leagues[0].you).toMatchObject({ wins: 4, losses: 0, ties: 2 })
    // Three weeks left, each two games.
    expect(out.leagues[0].milestones?.totalGames).toBe(12)
  })

  it('infers the median game from platform records that played two games a week', async () => {
    for (const t of h.teams) Object.assign(t, { wins: 3, losses: 2, ties: 1 })
    const you = (await getSeasonOutlook('me', [LEAGUE])).leagues[0].you!
    expect(you).toMatchObject({ wins: 4, losses: 0, ties: 2 })
  })

  it('leaves a league without the median game at its head-to-head record', async () => {
    for (const t of h.teams) Object.assign(t, { wins: 2, losses: 0, ties: 1 })
    const out = await getSeasonOutlook('me', [LEAGUE])
    expect(out.leagues[0].you).toMatchObject({ wins: 2, losses: 0, ties: 1 })
    expect(out.leagues[0].milestones?.totalGames).toBe(6)
  })

  /*
   * `WeeklyMatchup.win` is not a result. Rows written before the Sleeper fix store a roster with no
   * opponent as `win = 1` with `pointsAgainst = 0`. Here roster 5's week-1 game is such a row (its own
   * matchupId, no partner): it has no head-to-head result, so the record is 1-0-1, not 2-0-1.
   */
  it('reads the normal record from paired scores: 2-0-1 with the tie counted', async () => {
    const out = await getSeasonOutlook('me', [LEAGUE])
    expect(out.leagues[0].you).toMatchObject({ wins: 2, losses: 0, ties: 1 })
  })

  it('never counts an unpaired row stored as win = 1 as a head-to-head win', async () => {
    for (const r of h.matchups) {
      if (r.week !== 1) continue
      if (r.rosterId === '5') Object.assign(r, { matchupId: 99, pointsAgainst: 0, win: 1 })
      if (r.rosterId === '4') Object.assign(r, { matchupId: 98, pointsAgainst: 0, win: 1 })
    }
    const out = await getSeasonOutlook('me', [LEAGUE])
    expect(out.leagues[0].you).toMatchObject({ wins: 1, losses: 0, ties: 1 })
  })

  it('shows a league with no scored week yet at equal ratings, and says so — never withholds it', async () => {
    h.matchups = h.matchups.filter((r) => (r.week as number) > 3)
    const out = await getSeasonOutlook('me', [LEAGUE])
    expect(out.withheld).toEqual([])
    expect(out.leagues).toHaveLength(1)
    const league = out.leagues[0]!
    // Rated from a prior, so no team is "modelled" and no milestone or clinch claim is made.
    expect(league.teams.every((t) => !t.modelled && t.status == null)).toBe(true)
    expect(league.milestones).toBeNull()
    expect(league.assumptions.missing.join(' ')).toMatch(/every team is rated equally/)
    // 4 of 8 make it; equal teams sit near half.
    expect(league.you!.playoffPct).toBeGreaterThan(25)
    expect(league.you!.playoffPct).toBeLessThan(75)
  })

  it('rates an early-season team from the league average blended with its own weeks', async () => {
    h.matchups = h.matchups.filter((r) => (r.week as number) !== 2 && (r.week as number) !== 3)
    const out = await getSeasonOutlook('me', [LEAGUE])
    expect(out.leagues).toHaveLength(1)
    expect(out.leagues[0]!.assumptions.missing.join(' ')).toMatch(/rated at the league average/)
    expect(out.leagues[0]!.assumptions.modelledTeams).toBe(0)
  })

  it('reports a league that has not drafted as a not-started row, in its own terms', async () => {
    h.matchups = []
    h.leagueMetadata = { status: 'pre_draft' }
    const out = await getSeasonOutlook('me', [LEAGUE])
    expect(out.leagues).toEqual([])
    expect(out.withheld).toEqual([
      expect.objectContaining({ leagueId: 'L1', kind: 'not-started', reason: expect.stringMatching(/^Pre-draft/) }),
    ])
  })

  it('reports a guillotine league as an elimination row with your survival status', async () => {
    h.leagueMetadata = { leagueType: 'guillotine', status: 'in_season' }
    h.eliminated = ['5']
    const out = await getSeasonOutlook('me', [LEAGUE])
    expect(out.leagues).toEqual([])
    expect(out.withheld).toEqual([
      expect.objectContaining({
        leagueId: 'L1',
        kind: 'elimination',
        format: 'guillotine',
        survival: { status: 'eliminated', remaining: 7, field: 8 },
        reason: 'Guillotine — you have been eliminated (7 of 8 teams left).',
      }),
    ])
  })

  it('treats every copy of one provider league as the guillotine league one copy says it is', async () => {
    h.leagueMetadata = { leagueType: 'guillotine', status: 'in_season' }
    h.eliminated = ['5']
    // A second importer's copy of the same Sleeper league, typed `redraft` — Scout answers nothing for it.
    const copy = { ...LEAGUE, id: 'L2', leagueType: 'redraft' }
    const { getLeagueEliminations } = await import('@/lib/core-app/scout')
    vi.mocked(getLeagueEliminations).mockImplementation(async (id: string) => (id === 'L1' ? { eliminated: ['5'] } : null))
    const out = await getSeasonOutlook('me', [copy, LEAGUE]).finally(() =>
      vi.mocked(getLeagueEliminations).mockImplementation(async () => (h.eliminated ? { eliminated: h.eliminated } : null)),
    )
    expect(out.leagues).toEqual([])
    expect(out.withheld.map((w) => [w.leagueId, w.kind, w.survival?.status])).toEqual([
      ['L2', 'elimination', 'eliminated'],
      ['L1', 'elimination', 'eliminated'],
    ])
  })

  it('says you are alive in a guillotine league you have not been chopped from', async () => {
    h.leagueMetadata = { leagueType: 'guillotine', status: 'in_season' }
    h.eliminated = ['1', '2']
    const out = await getSeasonOutlook('me', [LEAGUE])
    expect(out.withheld[0]).toEqual(
      expect.objectContaining({ survival: { status: 'alive', remaining: 6, field: 8 }, reason: 'Guillotine — you are still alive, 6 of 8 teams left.' }),
    )
  })
})
