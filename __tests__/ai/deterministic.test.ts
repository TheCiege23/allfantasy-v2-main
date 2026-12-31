import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    gameSchedule: {
      count: vi.fn(),
    },
    sportsGame: {
      findMany: vi.fn(),
    },
    sportsInjury: {
      findMany: vi.fn(),
    },
    coachStint: { findMany: vi.fn() },
    worldCupBracketMatch: {
      findFirst: vi.fn(),
    },
  },
}))

const fetchFantasyCalcValuesMock = vi.hoisted(() => vi.fn())
const getEnrichedNewsFeedMock = vi.hoisted(() => vi.fn())
const getCachedGameWeatherMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/fantasycalc', () => ({
  fetchFantasyCalcValues: fetchFantasyCalcValuesMock,
  findPlayerByName: (players: any[], name: string) =>
    players.find((row) => row.player.name.toLowerCase() === name.toLowerCase()) ?? null,
  getValueTier: (value: number) => value >= 5000 ? 'high' : 'mid',
}))


// These modules read through the DB-first layer now, so mocking only the
// adapter stopped intercepting and the real prisma-backed path ran.
vi.mock('@/lib/fantasycalc-db', () => ({
  getFantasyCalcValuesDbFirst: fetchFantasyCalcValuesMock,
}))

vi.mock('@/lib/fantasy-news-aggregator/FantasyNewsAggregatorService', () => ({
  getEnrichedNewsFeed: getEnrichedNewsFeedMock,
}))

vi.mock('@/lib/weather/weatherService', () => ({
  getCachedGameWeather: getCachedGameWeatherMock,
}))

/*
 * The live feed, mocked at the SOURCE rather than at `readStatLeaders`, so the
 * real aggregation and the real name matching both run in these tests. Mocking
 * the reader would have made the per-player assertions test the mock.
 */
const readPlayByPlayFeedMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/live/playByPlayFeed', () => ({
  readPlayByPlayFeed: readPlayByPlayFeedMock,
}))

import { prisma } from '@/lib/prisma'
import {
  detectScheduleQuestion,
  detectLiveGamesQuestion,
  checkScheduleContextAvailable,
  tryDeterministicAnswer,
  tryDeterministicAnswerDetailed,
  DETERMINISTIC_SOURCE,
  isOwnRosterInjuryQuestion,
} from '@/lib/ai/deterministic'

const mockCount = prisma.gameSchedule.count as ReturnType<typeof vi.fn>
const mockSportsGameFindMany = (prisma as any).sportsGame.findMany as ReturnType<typeof vi.fn>
const mockSportsInjuryFindMany = (prisma as any).sportsInjury.findMany as ReturnType<typeof vi.fn>
const mockWorldCupMatchFindFirst = (prisma as any).worldCupBracketMatch.findFirst as ReturnType<typeof vi.fn>

/*
 * Injury answers now read through `listInjuryFacts`, which needs the two clocks every real
 * row carries: `fetchedAt` (our ingest) and `date` (the provider's report). A fixture without
 * them is not a row the port can ever receive.
 */
function freshInjury(hoursAgo = 2) {
  const at = new Date(Date.now() - hoursAgo * 3_600_000)
  return { source: 'rolling_insights', type: null, description: null, week: null, position: null, date: at, fetchedAt: at }
}

beforeEach(() => {
  vi.resetAllMocks()
  mockSportsGameFindMany.mockResolvedValue([])
  mockSportsInjuryFindMany.mockResolvedValue([])
  mockWorldCupMatchFindFirst.mockResolvedValue(null)
  getEnrichedNewsFeedMock.mockResolvedValue([])
  getCachedGameWeatherMock.mockResolvedValue(null)
  /* Default: no live games. `resetAllMocks` clears this, so it must be re-set. */
  readPlayByPlayFeedMock.mockResolvedValue([])
})

// ── detectScheduleQuestion ────────────────────────────────────────────────────

describe('analysis questions cannot be intercepted by factual shortcuts', () => {
  it.each([
    "What's the probability the Yankees win the World Series this year?",
    'What are the odds the Yankees win tonight?',
    'Should I trade for Bijan, what is his value?',
    'Rashee Rice is on the trade block, is he worth it?',
  ])('yields %s before any data lookup', async message => {
    vi.clearAllMocks()
    expect(await tryDeterministicAnswerDetailed(message)).toBeNull()
    expect(mockSportsGameFindMany).not.toHaveBeenCalled()
    expect(fetchFantasyCalcValuesMock).not.toHaveBeenCalled()
  })
})

describe('detectScheduleQuestion', () => {
  const shouldMatch = [
    'What sports games are being played today?',
    'what games are on today',
    'Are any games on tonight?',
    'games today',
    'What games are on tonight?',
    "tonight's games",
    "today's schedule",
    "today's matchups",
    'What sports are on today?',
    'What sports are happening tonight?',
    'NBA games today',
    'NFL games tonight',
    'Are there MLB games today?',
    "what's on tonight",
    "what is on today",
    'any games on now?',
    'games being played today',
    'NHL games tonight',
    'soccer games today',
    'ncaa games today',
    /* The production wording that was NOT recognised, and so reached the forward-only tool. */
    'what college football games are on right now?',
  ]

  const shouldNotMatch = [
    'What is my rank?',
    'Explain my bracket.',
    'Who should I start this week?',
    'How many points do I need to win?',
    'Who is the best quarterback?',
    'Trade advice?',
    'Tell me about my roster.',
    'What are the standings?',
  ]

  for (const msg of shouldMatch) {
    it(`matches: "${msg}"`, () => {
      expect(detectScheduleQuestion(msg)).toBe(true)
    })
  }

  for (const msg of shouldNotMatch) {
    it(`does not match: "${msg}"`, () => {
      expect(detectScheduleQuestion(msg)).toBe(false)
    })
  }
})

// ── detectLiveGamesQuestion ───────────────────────────────────────────────────

describe('detectLiveGamesQuestion', () => {
  it('recognizes the exact natural-language phrasing used by the current-games UI report', () => {
    expect(detectLiveGamesQuestion('what college football games are on right now?')).toBe(true)
    expect(detectLiveGamesQuestion('Who is playing now?')).toBe(true)
    expect(detectLiveGamesQuestion('Show me live NCAAF games')).toBe(true)
  })

  it('does not swallow ordinary forward-looking schedule questions', () => {
    expect(detectLiveGamesQuestion('What games are on Saturday?')).toBe(false)
    expect(detectLiveGamesQuestion('When is the next college football game?')).toBe(false)
  })
})

// ── the live-games fast path ──────────────────────────────────────────────────

/**
 * 🛑 THE BUG THESE PIN IS NOT A TIMEZONE BUG. A live ESPN college-football slate was
 * reported as "no games" because the wording was not recognised as a live-game request, so
 * the model reached for the only games tool available — a forward-looking schedule tool that
 * excludes anything already kicked off. An offset error moves games by hours; this dropped
 * exactly the games that had STARTED.
 */
describe('the live-games fast path answers from the score cache', () => {
  it('answers the reported college-football live-game wording from the DB without entering the model path', async () => {
    const now = new Date()
    const kickoff = new Date(now.getTime() - 90 * 60 * 1_000)
    /*
     * Two rows for ONE fixture, which is the normal shape: SportsGame is unique on
     * (sport, externalId, source). The `cfbd` row is NEWER and says `scheduled`; the `espn`
     * row is slightly older and says `in_progress`. Taking the newest row per fixture would
     * report a game at 20-48 in the second half as not yet started.
     */
    mockSportsGameFindMany.mockResolvedValueOnce([
      {
        sport: 'NCAAF', externalId: 'cfbd-1', awayTeam: 'Arizona State', homeTeam: 'Texas A&M',
        awayScore: null, homeScore: null, status: 'scheduled', startTime: kickoff,
        source: 'cfbd', fetchedAt: now,
      },
      {
        sport: 'NCAAF', externalId: 'espn-1', awayTeam: 'Arizona State', homeTeam: 'Texas A&M',
        awayScore: 20, homeScore: 48, status: 'in_progress', startTime: kickoff,
        source: 'espn', fetchedAt: new Date(now.getTime() - 30_000),
      },
    ])

    const result = await tryDeterministicAnswerDetailed('what college football games are on right now?')

    expect(result?.kind).toBe('answer')
    expect(result?.text).toContain('Live NCAAF games')
    expect(result?.text).toContain('Arizona State @ Texas A&M — 20-48')
    expect(mockSportsGameFindMany).toHaveBeenCalledOnce()
    /* `gameSchedule.count` is the schedule-availability probe: proving the slow path was skipped. */
    expect(mockCount).not.toHaveBeenCalled()
  })

  it('does not claim there are no live games when the score cache is stale', async () => {
    const now = new Date()
    mockSportsGameFindMany.mockResolvedValueOnce([{
      sport: 'NCAAF', externalId: 'espn-stale', awayTeam: 'Oklahoma', homeTeam: 'Michigan',
      awayScore: null, homeScore: null, status: 'scheduled',
      startTime: new Date(now.getTime() - 60 * 60 * 1_000),
      source: 'espn', fetchedAt: new Date(now.getTime() - 10 * 60 * 1_000),
    }])

    const result = await tryDeterministicAnswerDetailed('Are any college football games live currently?')

    expect(result?.kind).toBe('refusal')
    expect(result?.text).toContain('too old to say what is on right now')
    expect(result?.text).not.toContain('No live NCAAF games')
  })

  it('returns the next kickoff only after a fresh feed confirms no game is live', async () => {
    const now = new Date()
    mockSportsGameFindMany.mockResolvedValueOnce([{
      sport: 'NCAAF', externalId: 'espn-next', awayTeam: 'Ohio State', homeTeam: 'Texas',
      awayScore: null, homeScore: null, status: 'scheduled',
      startTime: new Date(now.getTime() + 60 * 60 * 1_000),
      source: 'espn', fetchedAt: new Date(now.getTime() - 30_000),
    }])

    const result = await tryDeterministicAnswerDetailed('Show me live college football games')

    expect(result?.kind).toBe('answer')
    expect(result?.text).toContain('No live NCAAF games are showing')
    expect(result?.text).toContain('Next scheduled:')
    expect(result?.text).toContain('Ohio State @ Texas')
  })

  /**
   * 🛑 THE PARTIAL-FEED CASE, IN PRODUCTION'S SHAPE. Measured 2026-09-12: for NCAAF week 2 `espn`
   * carried 24 of TheSportsDB's 131 games, and 27 of TheSportsDB's 33 games in progress were FCS
   * games `espn` did not carry at all. Before per-week, coverage-gated selection this answer took
   * `espn` wholesale and listed only the games `espn` had.
   *
   * ⚠ The mock ignores `where`, so it also returns `cfbd` rows — which is exactly what an unfiltered
   * caller would pass. `cfbd` has the most rows and no live status; it must not win, and it must
   * not be allowed to set the coverage bar that knocks TheSportsDB out.
   */
  it('lists every live game in a week the preferred feed only partly covers, and asks for ranked feeds only', async () => {
    const now = new Date()
    const kickoff = new Date(now.getTime() - 90 * 60 * 1_000)
    const later = new Date(now.getTime() + 3 * 60 * 60 * 1_000)
    const base = { sport: 'NCAAF', season: 2026, week: 2, fetchedAt: new Date(now.getTime() - 30_000) }
    const tsdb = (id: string, away: string, home: string, a: number | null, h: number | null, status: string, startTime: Date) =>
      ({ ...base, externalId: `tsdb-${id}`, awayTeam: away, homeTeam: home, awayScore: a, homeScore: h, status, startTime, source: 'thesportsdb' })

    mockSportsGameFindMany.mockResolvedValueOnce([
      // espn: the two FBS games it carries, named in its own mascot style.
      { ...base, externalId: 'espn-1', awayTeam: 'Oregon Ducks', homeTeam: 'Oklahoma State Cowboys', awayScore: 31, homeScore: 36, status: 'in_progress', startTime: kickoff, source: 'espn' },
      { ...base, externalId: 'espn-2', awayTeam: 'Utah State Aggies', homeTeam: 'Washington Huskies', awayScore: 7, homeScore: 10, status: 'in_progress', startTime: kickoff, source: 'espn' },
      // thesportsdb: the same two, plus FCS games espn does not carry, plus the rest of the day.
      tsdb('1', 'Oregon', 'Oklahoma State', 31, 36, 'in_progress', kickoff),
      tsdb('2', 'Utah State', 'Washington', 7, 10, 'in_progress', kickoff),
      tsdb('3', 'North Carolina A&T', 'North Carolina Central', 14, 30, 'in_progress', kickoff),
      tsdb('4', 'Stony Brook', 'Ball State', 3, 21, 'in_progress', kickoff),
      ...Array.from({ length: 6 }, (_, i) => tsdb(`s${i}`, `Visitor ${i}`, `Host ${i}`, null, null, 'scheduled', later)),
      // cfbd: more rows than anyone, and not one of them live.
      ...Array.from({ length: 20 }, (_, i) => ({
        ...base, externalId: `cfbd-${i}`, awayTeam: `Away ${i}`, homeTeam: `Home ${i}`,
        awayScore: null, homeScore: null, status: 'scheduled', startTime: kickoff, source: 'cfbd',
      })),
    ])

    const result = await tryDeterministicAnswerDetailed('what college football games are on right now?')

    expect(result?.kind).toBe('answer')
    expect(result?.text).toContain('Live NCAAF games')
    expect(result?.text).toContain('North Carolina A&T @ North Carolina Central — 14-30')
    expect(result?.text).toContain('Stony Brook @ Ball State — 3-21')
    expect(result?.text).toContain('Oregon @ Oklahoma State — 31-36')
    expect(result?.text).not.toContain('Oregon Ducks')
    expect(result?.text).not.toContain('Away 0')

    const query = mockSportsGameFindMany.mock.calls[0]?.[0]
    expect(query?.where?.source).toEqual({ in: ['espn', 'espn_live', 'thesportsdb', 'rolling_insights', 'api_sports'] })
    expect(query?.select).toEqual(expect.objectContaining({ season: true, week: true }))
  })
})

// ── checkScheduleContextAvailable ────────────────────────────────────────────

describe('checkScheduleContextAvailable', () => {
  it('returns true when DB has games today', async () => {
    mockCount.mockResolvedValue(5)

    const result = await checkScheduleContextAvailable()

    expect(result).toBe(true)
  })

  it('returns false when DB has no games today', async () => {
    mockCount.mockResolvedValue(0)

    const result = await checkScheduleContextAvailable()

    expect(result).toBe(false)
  })

  it('returns false on DB error (fail-safe)', async () => {
    mockCount.mockRejectedValue(new Error('DB offline'))

    const result = await checkScheduleContextAvailable()

    expect(result).toBe(false)
  })

  it('queries with a UTC daily window', async () => {
    mockCount.mockResolvedValue(0)

    await checkScheduleContextAvailable()

    expect(mockCount).toHaveBeenCalledOnce()
    const where = mockCount.mock.calls[0][0].where
    const { gte, lt } = where.startTime
    // Window spans exactly 24 hours
    expect(lt.getTime() - gte.getTime()).toBe(24 * 60 * 60 * 1_000)
    // dayStart is midnight UTC
    expect(gte.getUTCHours()).toBe(0)
    expect(gte.getUTCMinutes()).toBe(0)
    expect(gte.getUTCSeconds()).toBe(0)
  })
})

// ── tryDeterministicAnswer ────────────────────────────────────────────────────

describe('tryDeterministicAnswer', () => {
  it('returns refusal string for schedule question with no DB context', async () => {
    mockCount.mockResolvedValue(0)

    const result = await tryDeterministicAnswer('What games are on today?')

    expect(typeof result).toBe('string')
    expect(result!.length).toBeGreaterThan(10)
    expect(result).toContain("live schedule data")
  })

  it('returns null for schedule question when DB has games (pipeline should handle it)', async () => {
    mockCount.mockResolvedValue(3)

    const result = await tryDeterministicAnswer('What games are on today?')

    expect(result).toBeNull()
  })

  it('returns null for non-schedule questions without querying DB', async () => {
    const result = await tryDeterministicAnswer('What is my rank?')

    expect(result).toBeNull()
    expect(mockCount).not.toHaveBeenCalled()
  })

  it('returns null for "Explain my bracket" without querying DB', async () => {
    const result = await tryDeterministicAnswer('Explain my bracket.')

    expect(result).toBeNull()
    expect(mockCount).not.toHaveBeenCalled()
  })

  it('returns null for "Who should I start?" without querying DB', async () => {
    const result = await tryDeterministicAnswer('Who should I start this week?')

    expect(result).toBeNull()
    expect(mockCount).not.toHaveBeenCalled()
  })

  it('answers the World Cup start date without charging or calling AI', async () => {
    const result = await tryDeterministicAnswer('When does the World Cup start?')

    expect(result).toContain('June 11, 2026')
    expect(result).toContain('opening-match fixture cached')
  })

  it('distinguishes a live lead from a win and refuses a frozen team score', async () => {
    const live = { sport: 'NBA', awayTeam: 'New York Knicks', homeTeam: 'Boston Celtics',
      awayScore: 101, homeScore: 99, status: 'in_progress', startTime: new Date(), fetchedAt: new Date() }
    mockSportsGameFindMany.mockResolvedValueOnce([live])
    const current = await tryDeterministicAnswerDetailed('What is the Knicks score?')
    expect(current?.text).toContain('in progress')
    expect(current?.text).not.toMatch(/beat|lost to|tied/i)
    mockSportsGameFindMany.mockResolvedValueOnce([{ ...live, fetchedAt: new Date(Date.now()-360000) }])
    expect((await tryDeterministicAnswerDetailed('What is the Knicks score?'))?.kind).toBe('refusal')
  })

  it('answers a cached Knicks result from SportsGame rows', async () => {
    mockSportsGameFindMany.mockResolvedValueOnce([{
      sport: 'NBA',
      awayTeam: 'New York Knicks',
      homeTeam: 'Boston Celtics',
      awayScore: 101,
      homeScore: 99,
      status: 'Final',
      startTime: new Date('2026-06-05T23:30:00.000Z'),
    }])

    const result = await tryDeterministicAnswer('Did the Knicks win last night?')

    expect(result).toContain('Yes')
    expect(result).toContain('New York Knicks')
    expect(result).toContain('101-99')
    expect(result).toContain('cached SportsGame')
  })

  it('answers FantasyCalc trade value questions from the configured value feed', async () => {
    fetchFantasyCalcValuesMock.mockResolvedValueOnce([{
      player: { name: 'Patrick Mahomes', position: 'QB', maybeTeam: 'KC' },
      value: 6200,
      overallRank: 18,
      positionRank: 3,
      trend30Day: 120,
    }])

    const result = await tryDeterministicAnswer("What's the trade value on Patrick Mahomes?")

    expect(result).toContain("Patrick Mahomes")
    expect(result).toContain("6200")
    expect(result).toContain("FantasyCalc")
  })

  it('answers cached sports news without calling a paid model', async () => {
    getEnrichedNewsFeedMock.mockResolvedValueOnce([
      {
        headline: 'Chiefs update their depth chart',
        title: 'Chiefs update their depth chart',
        source: 'ESPN',
        publishedAt: '2026-06-06T12:00:00.000Z',
      },
    ])

    const result = await tryDeterministicAnswer('Any latest Chiefs news?')

    expect(result).toContain('Chiefs update their depth chart')
    expect(result).toContain('SportsNews cache')
    expect(getEnrichedNewsFeedMock).toHaveBeenCalledWith(expect.objectContaining({
      sport: 'NFL',
      refresh: false,
      enrich: false,
    }))
  })

  it('answers cached NFL weather from WeatherCache data', async () => {
    getCachedGameWeatherMock.mockResolvedValueOnce({
      venue: 'GEHA Field at Arrowhead Stadium',
      isDome: false,
      weather: {
        temp: 43,
        windSpeed: 17,
        description: 'light rain',
        fantasyImpact: 'Wind can reduce deep passing efficiency.',
      },
    })

    const result = await tryDeterministicAnswer('What is the weather for the Chiefs game?')

    expect(result).toContain('Kansas City Chiefs')
    expect(result).toContain('43F')
    expect(result).toContain('WeatherCache')
  })

  it('answers cached injury reports from SportsInjury rows', async () => {
    mockSportsInjuryFindMany.mockResolvedValueOnce([
      {
        ...freshInjury(),
        playerName: 'Patrick Mahomes',
        team: 'KC',
        status: 'Questionable',
        description: 'Limited practice',
      },
    ])

    const result = await tryDeterministicAnswer('Patrick Mahomes injury update')

    expect(result).toContain('Patrick Mahomes')
    expect(result).toContain('Questionable')
    expect(result).toContain('SportsInjury cache')
  })

  /*
   * ⚠ BOTH HALVES ARE LOAD-BEARING AND THEY PULL IN OPPOSITE DIRECTIONS.
   *
   * The MISS half is the bug that was shipped: "live World Cup odds and
   * injuries" was answered "I do not have cached SOCCER injury data" — typed
   * `answer` — because the injury builder matched the word "injuries", missed,
   * and ended the dispatch before the unsupported-live-data refusal. Typed
   * `answer`, it also suppressed the live-search escalation at
   * app/api/chat/chimmy/route.ts:1413, which only ever fires on a `refusal`.
   *
   * The HIT half is the guard against the obvious-looking fix. Hoisting the
   * route's category check above these builders passes the MISS half and breaks
   * this one — and in production it would refuse "Any injuries on the Chiefs
   * playoff bracket?" with a World Cup line, because the router's `isWorldCup`
   * is `WORLD_CUP_RE || BRACKET_RE` and "bracket" alone satisfies it. Data from
   * our own rows wins on every route; only a miss yields.
   */
  it('yields a cached MISS to the unsupported-live-data refusal but never a cached HIT', async () => {
    // The HIT is an NFL row on a "bracket" question — the case named above. It was a SOCCER row until
    // 2026-11-29, when soccer was marked as having no injury source (lib/injuries/injuryReadPort.ts:
    // no feed we carry publishes one, newest production row 2026-05-01), so a soccer row can no longer
    // be a hit and the guard needs a sport that still has one.
    mockSportsInjuryFindMany.mockResolvedValueOnce([
      {
        ...freshInjury(),
        sport: 'NFL',
        playerName: 'Patrick Mahomes',
        team: 'KC',
        status: 'Questionable',
        description: 'Ankle',
      },
    ])

    const hit = await tryDeterministicAnswerDetailed('Any injuries on the Chiefs playoff bracket?')

    expect(hit?.kind).toBe('answer')
    expect(hit?.text).toContain('Patrick Mahomes')
    expect(hit?.text).toContain('SportsInjury cache')

    mockSportsInjuryFindMany.mockResolvedValueOnce([])

    const miss = await tryDeterministicAnswerDetailed('What are the live World Cup injuries right now?')

    expect(miss?.kind).toBe('refusal')
    expect(miss?.text).toContain("I don't have fresh live provider data")
  })

  /*
   * ⚠ THE MISS CASE ON A MISROUTED QUESTION — the half the test above does not
   * cover, and the regression that shipped in 862fcd104 because of it.
   *
   * The router called this NFL question unsupported_live_data (BRACKET_RE alone
   * satisfied its isWorldCup), so the yield-on-miss guard fired and answered a
   * Chiefs injury question with "World Cup scoring rules, saved bracket picks,
   * pool standings". Nothing was charged and nothing was invented; it was simply
   * the wrong sport.
   *
   * Deliberately no assertion on `kind`. An empty NFL injury cache is currently
   * typed `answer`, which is the separate defect tracked for the nine
   * reliableUnavailable() misses — pinning it here would make this test fail
   * when that is fixed, for a reason that has nothing to do with what it guards.
   */
  it('answers a non-soccer bracket injury miss from the NFL cache, not with a World Cup refusal', async () => {
    mockSportsInjuryFindMany.mockResolvedValueOnce([])

    const result = await tryDeterministicAnswerDetailed('Any injuries on the Chiefs playoff bracket?')

    expect(result?.text).toContain('cached NFL injury data')
    expect(result?.text).not.toContain('fresh live provider data')
  })

  it('refuses exact stat-event questions when event data is unavailable', async () => {
    const result = await tryDeterministicAnswer('Who hit home runs across MLB yesterday?')

    expect(result).toContain("I don't have reliable data")
    expect(result).toContain('home runs')
    expect(result).toContain('not invent')
  })

  /*
   * ⚠ REGRESSION. "HRs" walked past the refusal and reached a model with no
   * baseball data behind it, because `\bhr\b` cannot match a plural. Nobody
   * types "HR" singular when asking who hit the most of them.
   */
  it('refuses the ABBREVIATED plural too, not just the spelled-out stat', async () => {
    for (const question of [
      'who hit the most HRs in the majors today?',
      'most HR in MLB today?',
      'how many RBIs did he have',
    ]) {
      const result = await tryDeterministicAnswer(question)
      expect(result, question).toContain("I don't have reliable data")
    }
  })

  it('still refuses a football stat question when the live feed is empty', async () => {
    readPlayByPlayFeedMock.mockResolvedValue([])

    const result = await tryDeterministicAnswer('How many TDs did Josh Allen have today?')

    expect(result).toContain("I don't have reliable data")
  })

  /*
   * A question about ONE player, which used to be refused while the answer sat
   * in the feed: the leader builder only fires on "most / top" phrasing, so
   * "how many TDs did X have" fell through to the blanket refusal.
   */
  const play = (over: Record<string, unknown> = {}) => ({
    gameId: 'g1',
    playerId: 'p-allen',
    playerName: 'Josh Allen',
    team: 'BUF',
    type: 'TOUCHDOWN',
    stat: 'rushing_touchdowns',
    delta: 1,
    value: 1,
    detectedAt: new Date('2026-08-27T23:30:00Z'),
    idempotencyKey: 'k1',
    detail: 'J.Allen 3 yd rush TOUCHDOWN',
    ...over,
  })

  it('answers with the total the feed actually holds', async () => {
    readPlayByPlayFeedMock.mockResolvedValue([
      play({ value: 1, idempotencyKey: 'k1' }),
      play({ value: 2, idempotencyKey: 'k2' }),
    ])

    const result = await tryDeterministicAnswer('How many TDs did Josh Allen have today?')

    expect(result).toContain('Josh Allen')
    expect(result).toContain('2')
    expect(result).toContain('touchdowns')
    expect(result).not.toContain("I don't have reliable data")
  })

  /* The window is at most a few hours; presenting it as a full day would lie. */
  it('says the number came from the live window, not a season total', async () => {
    readPlayByPlayFeedMock.mockResolvedValue([play()])

    const result = await tryDeterministicAnswer('how many touchdowns does Josh Allen have today')

    expect(result).toContain('live plays')
    expect(result).toMatch(/not a season total/i)
  })

  it('finds the player by surname when only one in the window carries it', async () => {
    readPlayByPlayFeedMock.mockResolvedValue([play({ value: 3 })])

    const result = await tryDeterministicAnswer('how many TDs did Allen have today?')

    expect(result).toContain('Josh Allen')
    expect(result).toContain('3')
  })

  /*
   * ⚠ THE IMPORTANT ONE. An absent player is NOT a zero — the window holds at
   * most 200 plays. Reporting "0 touchdowns" about a real player who simply is
   * not in it is the worst answer available, so this must refuse instead.
   */
  it('never reports a zero for a player it cannot see', async () => {
    readPlayByPlayFeedMock.mockResolvedValue([play()])

    const result = await tryDeterministicAnswer('How many TDs did Lamar Jackson have today?')

    expect(result).toContain("I don't have reliable data")
    expect(result).not.toContain('Lamar Jackson has 0')
    expect(result).not.toMatch(/\b0 touchdowns\b/)
  })

  /* Two named players is a comparison; guessing which one was meant is worse. */
  it('does not pick one of two named players', async () => {
    readPlayByPlayFeedMock.mockResolvedValue([
      play({ value: 2 }),
      play({ playerId: 'p-hurts', playerName: 'Jalen Hurts', team: 'PHI', value: 1 }),
    ])

    const result = await tryDeterministicAnswer(
      'how many TDs did Josh Allen and Jalen Hurts have today?',
    )

    expect(result).toContain("I don't have reliable data")
  })

  /* Leaderboard phrasing still belongs to the leader builder, not this one. */
  it('leaves "who has the most" to the leaderboard answer', async () => {
    readPlayByPlayFeedMock.mockResolvedValue([play({ value: 2 })])

    const result = await tryDeterministicAnswer('who has the most TDs today?')

    expect(result).toContain('Josh Allen')
    expect(result).toMatch(/leader|leads|most/i)
  })

  /*
   * ⚠ THE BIT THAT LETS A DEAD END BECOME A QUESTION SOMEBODY ELSE CAN ANSWER.
   * Both kinds used to come back as a bare string, so a caller holding "I have
   * no data" could not tell it apart from "here is the data" — and every
   * unanswerable sports question stopped there. Only a refusal may be looked up
   * elsewhere; an answer we can serve from our own rows must always win.
   */
  it('marks a data-backed reply as an answer and a no-data reply as a refusal', async () => {
    readPlayByPlayFeedMock.mockResolvedValue([play({ value: 2 })])
    const grounded = await tryDeterministicAnswerDetailed('how many TDs did Josh Allen have today?')
    expect(grounded?.kind).toBe('answer')
    expect(grounded?.text).toContain('Josh Allen')

    readPlayByPlayFeedMock.mockResolvedValue([])
    const empty = await tryDeterministicAnswerDetailed('who hit the most HRs in the majors today?')
    expect(empty?.kind).toBe('refusal')
    expect(empty?.text).toContain("I don't have reliable data")
  })

  /*
   * ⚠ EVERY "WE HAVE NOTHING" REPLY MUST BE TYPED `refusal`, NOT `answer`.
   *
   * Nine of the eleven such strings in deterministic.ts used to come back as `answer`,
   * because the builders return plain strings and the dispatcher wrapped every non-null
   * one identically. That is not cosmetic: app/api/chat/chimmy/route.ts escalates to the
   * citation-required live search ONLY on `kind === 'refusal'`, so a miss typed `answer`
   * is a dead end the caller cannot distinguish from data — which is the exact
   * distinction this result type exists to carry.
   *
   * Each row below is driven through a DIFFERENT builder, because the bug was per-builder
   * and a single representative case would have passed while eight others stayed broken.
   * The `answer` row at the end is the control: it fails if `classify` ever starts calling
   * everything a refusal, which would be the same bug with the sign flipped.
   */
  describe('a cache miss is a refusal, not an answer', () => {
    const prefix = "I don't have reliable data for that yet."

    it('types a cached INJURY miss as a refusal', async () => {
      mockSportsInjuryFindMany.mockResolvedValueOnce([])
      const r = await tryDeterministicAnswerDetailed('Any Chiefs injuries?')
      expect(r?.text.startsWith(prefix)).toBe(true)
      expect(r?.kind).toBe('refusal')
    })

    it('types a cached NEWS miss as a refusal', async () => {
      getEnrichedNewsFeedMock.mockResolvedValueOnce([])
      const r = await tryDeterministicAnswerDetailed('Any NFL news today?')
      expect(r?.text.startsWith(prefix)).toBe(true)
      expect(r?.kind).toBe('refusal')
    })

    it('types a cached WEATHER miss as a refusal', async () => {
      getCachedGameWeatherMock.mockResolvedValueOnce(null)
      const r = await tryDeterministicAnswerDetailed('What is the weather for the Chiefs game?')
      expect(r?.text.startsWith(prefix)).toBe(true)
      expect(r?.kind).toBe('refusal')
    })

    /*
     * This builder had NO locale parameter and its miss opened with its own sentence, so it
     * was invisible to the miss predicate however the dispatcher was written. Covered
     * explicitly because fixing the dispatcher alone would have left it an `answer`.
     */
    it('types a TEAM RESULT miss as a refusal', async () => {
      mockSportsGameFindMany.mockResolvedValue([])
      const r = await tryDeterministicAnswerDetailed('Did the Knicks win last night?')
      expect(r?.text.startsWith(prefix)).toBe(true)
      expect(r?.kind).toBe('refusal')
    })

    /* The control: real cached data must still be an answer. */
    it('still types a cached HIT as an answer', async () => {
      mockSportsInjuryFindMany.mockResolvedValueOnce([
        { ...freshInjury(), playerName: 'Patrick Mahomes', team: 'KC', status: 'Questionable' },
      ])
      const r = await tryDeterministicAnswerDetailed('Any Chiefs injuries?')
      expect(r?.kind).toBe('answer')
      expect(r?.text).toContain('Patrick Mahomes')
    })
  })

  it('still returns null for a question it has no shortcut for', async () => {
    mockCount.mockResolvedValue(0)
    expect(await tryDeterministicAnswerDetailed('tell me a joke about punters')).toBeNull()
  })

  /* The string wrapper must stay behaviourally identical for its 4 callers. */
  it('keeps the string wrapper agreeing with the detailed result', async () => {
    readPlayByPlayFeedMock.mockResolvedValue([])
    const question = 'who hit the most HRs in the majors today?'

    expect(await tryDeterministicAnswer(question)).toBe(
      (await tryDeterministicAnswerDetailed(question))?.text,
    )
  })

  it('returns refusal (not null) when DB errors on schedule question (fail-safe)', async () => {
    // checkScheduleContextAvailable returns false on DB error,
    // so a schedule question with a DB error returns the refusal.
    mockCount.mockRejectedValue(new Error('DB offline'))

    const result = await tryDeterministicAnswer('Any games on tonight?')

    expect(typeof result).toBe('string')
  })

  // ── Locale-aware refusals ──────────────────────────────────────────────────

  it('returns English refusal when no locale is provided', async () => {
    mockCount.mockResolvedValue(0)
    const result = await tryDeterministicAnswer('What games are on today?')
    expect(result).toContain('live schedule data')
  })

  it('returns English refusal for explicit en locale', async () => {
    mockCount.mockResolvedValue(0)
    const result = await tryDeterministicAnswer('What games are on today?', 'en')
    expect(result).toContain('live schedule data')
  })

  it('returns Spanish refusal for es locale', async () => {
    mockCount.mockResolvedValue(0)
    const result = await tryDeterministicAnswer('What games are on today?', 'es')
    expect(result).not.toBeNull()
    expect(result).toContain('Necesito')
    expect(result).not.toContain('live schedule data')
  })

  it('returns Traditional Chinese refusal for zh locale', async () => {
    mockCount.mockResolvedValue(0)
    const result = await tryDeterministicAnswer('What games are on today?', 'zh')
    expect(result).not.toBeNull()
    expect(result).toContain('賽程')
    expect(result).not.toContain('live schedule data')
  })

  it('returns Filipino refusal for fil locale', async () => {
    mockCount.mockResolvedValue(0)
    const result = await tryDeterministicAnswer('What games are on today?', 'fil')
    expect(result).not.toBeNull()
    expect(result).toContain('iskedyul')
    expect(result).not.toContain('live schedule data')
  })

  it('returns Vietnamese refusal for vi locale', async () => {
    mockCount.mockResolvedValue(0)
    const result = await tryDeterministicAnswer('What games are on today?', 'vi')
    expect(result).not.toBeNull()
    expect(result).toContain('lịch')
    expect(result).not.toContain('live schedule data')
  })

  it('returns French refusal for fr locale', async () => {
    mockCount.mockResolvedValue(0)
    const result = await tryDeterministicAnswer('What games are on today?', 'fr')
    expect(result).not.toBeNull()
    expect(result).toContain('calendrier')
    expect(result).not.toContain('live schedule data')
  })

  it('returns Arabic refusal for ar locale', async () => {
    mockCount.mockResolvedValue(0)
    const result = await tryDeterministicAnswer('What games are on today?', 'ar')
    expect(result).not.toBeNull()
    expect(result).toContain('بيانات')
    expect(result).not.toContain('live schedule data')
  })

  it('falls back to English for unknown locale', async () => {
    mockCount.mockResolvedValue(0)
    const result = await tryDeterministicAnswer('What games are on today?', 'de')
    expect(result).toContain('live schedule data')
  })

  it('returns null (AI proceeds) regardless of locale when schedule data is available', async () => {
    mockCount.mockResolvedValue(5)
    const result = await tryDeterministicAnswer('What games are on today?', 'es')
    expect(result).toBeNull()
  })

  it('does not call DB for non-schedule question regardless of locale', async () => {
    const result = await tryDeterministicAnswer('Should I trade my RB?', 'es')
    expect(result).toBeNull()
    expect(mockCount).not.toHaveBeenCalled()
  })
})

// ── DETERMINISTIC_SOURCE marker ───────────────────────────────────────────────

describe('DETERMINISTIC_SOURCE', () => {
  it('is a non-empty string literal', () => {
    expect(typeof DETERMINISTIC_SOURCE).toBe('string')
    expect(DETERMINISTIC_SOURCE.length).toBeGreaterThan(0)
  })
})

// ── Injury short-circuit: scope, trigger words, freshness ─────────────────────

/*
 * 🛑 THE INJURY BUILDER ANSWERED QUESTIONS IT HAS NO DATA FOR.
 *
 * It matched a bare `out`, so phrasal verbs ("figure out", "check out") became injury
 * questions, and it answered first-person roster questions with sport-wide rows — the six
 * newest NFL injuries, nobody's roster in particular — as a finished `answer`, before the
 * tool loop that can read the asker's roster ever ran. Each case below was a wrong answer.
 */
describe('injury short-circuit', () => {
  const sampleRow = () => ({ ...freshInjury(), playerName: 'Patrick Mahomes', team: 'KC', status: 'Questionable' })

  describe('does not treat "out" as a verb particle', () => {
    it.each([
      'help me figure out my flex spot',
      'check out this trade offer',
      'can you break out the scoring for week 3',
      'who should I pick up if I sell out on RBs',
    ])('%s', async (q) => {
      mockSportsInjuryFindMany.mockResolvedValue([sampleRow()])
      const r = await tryDeterministicAnswerDetailed(q)
      expect(r?.text ?? '').not.toContain('injury report')
      expect(mockSportsInjuryFindMany).not.toHaveBeenCalled()
    })
  })

  describe('still treats "out" as a status', () => {
    it.each([
      'Is Patrick Mahomes out this week?',
      "who's out for the Chiefs",
      'Chiefs players ruled out',
      'is anyone on the Chiefs out tonight',
    ])('%s', async (q) => {
      mockSportsInjuryFindMany.mockResolvedValue([sampleRow()])
      await tryDeterministicAnswerDetailed(q)
      expect(mockSportsInjuryFindMany).toHaveBeenCalled()
    })
  })

  describe("yields a question about the asker's own roster", () => {
    it('does not parse a scoped league name as a player during a roster review', async () => {
      const question = 'Review my BB Dynasty League 26! Best Ball roster using Decision OS. Focus on current injuries, roster depth and missing data.'
      const result = await tryDeterministicAnswerDetailed(question, 'en', 'authorized-league', true)
      expect(result).toBeNull()
      expect(mockSportsInjuryFindMany).not.toHaveBeenCalled()
      expect(getEnrichedNewsFeedMock).not.toHaveBeenCalled()
    })
    it.each([
      "who's out in my leagues",
      'any injuries on my team?',
      'injury updates for my roster',
      'who should I pick up since my RB is out',
      'are any of my starters hurt',
      'which of my players are questionable',
    ])('%s', async (q) => {
      mockSportsInjuryFindMany.mockResolvedValue([sampleRow()])
      const r = await tryDeterministicAnswerDetailed(q)
      /* Null lets the pipeline answer from the user's rosters; the sport-wide list must never stand in. */
      expect(r?.text ?? '').not.toContain('Patrick Mahomes')
      expect(mockSportsInjuryFindMany).not.toHaveBeenCalled()
    })
  })

  it('does not hand an own-roster question to the sport-wide NEWS feed either', async () => {
    getEnrichedNewsFeedMock.mockResolvedValue([
      { headline: 'League-wide headline', source: 'x', publishedAt: new Date().toISOString() },
    ])
    const r = await tryDeterministicAnswerDetailed('injury updates for my roster')
    expect(r?.text ?? '').not.toContain('League-wide headline')
    expect(getEnrichedNewsFeedMock).not.toHaveBeenCalled()
  })

  it('still answers a NAMED player asked about in the first person', async () => {
    mockSportsInjuryFindMany.mockResolvedValue([sampleRow()])
    const r = await tryDeterministicAnswerDetailed('is my guy Patrick Mahomes hurt?')
    expect(r?.kind).toBe('answer')
    expect(r?.text).toContain('Patrick Mahomes')
  })

  it('reads only unexpired rows', async () => {
    mockSportsInjuryFindMany.mockResolvedValue([sampleRow()])
    await tryDeterministicAnswerDetailed('Any Chiefs injuries?')
    const where = mockSportsInjuryFindMany.mock.calls[0]?.[0]?.where
    expect(where?.expiresAt?.gt).toBeInstanceOf(Date)
  })

  it('dates every line and flags a stale claim', async () => {
    mockSportsInjuryFindMany.mockResolvedValue([
      { ...freshInjury(2), playerName: 'Patrick Mahomes', team: 'KC', status: 'Questionable' },
      // NFL claims go stale after one game week (`injuryStaleAfterHours`): a Friday "Out" still
      // holds on Monday night, so the stale case has to be older than seven days.
      { ...freshInjury(24 * 8), playerName: 'Travis Kelce', team: 'KC', status: 'Out' },
    ])
    const r = await tryDeterministicAnswerDetailed('Any Chiefs injuries?')
    const lines = (r?.text ?? '').split('\n').filter((l) => l.startsWith('- '))
    expect(lines).toHaveLength(2)
    for (const line of lines) expect(line).toMatch(/\(reported \d{4}-\d{2}-\d{2}/)
    expect(lines.find((l) => l.includes('Kelce'))).toContain('may be out of date')
    expect(lines.find((l) => l.includes('Mahomes'))).not.toContain('may be out of date')
  })

  it('says a sport-wide list is not filtered to the rosters', async () => {
    mockSportsInjuryFindMany.mockResolvedValue([sampleRow()])
    const r = await tryDeterministicAnswerDetailed('any NFL injuries today?')
    expect(r?.text).toContain('not filtered to your rosters')
  })

  it('says the feed is behind when nothing has been fetched recently', async () => {
    mockSportsInjuryFindMany.mockResolvedValue([
      { ...freshInjury(24 * 4), playerName: 'Patrick Mahomes', team: 'KC', status: 'Questionable' },
    ])
    const r = await tryDeterministicAnswerDetailed('Any Chiefs injuries?')
    expect(r?.text).toContain('has not refreshed since')
  })

  it('says "we cannot know" for a sport with no injury source, without querying', async () => {
    mockSportsInjuryFindMany.mockResolvedValue([sampleRow()])
    const r = await tryDeterministicAnswerDetailed('any college football injuries?')
    expect(r?.kind).toBe('refusal')
    expect(r?.text).toContain('No live college injury source')
    expect(mockSportsInjuryFindMany).not.toHaveBeenCalled()
  })
})

/*
 * The ONE predicate two callers share: the injury builder yields on it, and the chat route runs
 * the cross-league roster injury check on it. If they disagreed, a question could be yielded by
 * one and never picked up by the other — answered by nobody.
 */
describe('isOwnRosterInjuryQuestion', () => {
  const completeRosterPrompt = 'Count my complete roster by position and explain injury risks using current Decision OS evidence. Respect Best Ball rules and disclose missing data or unverified swap eligibility.'

  it('recognizes the reported complete-roster prompt as a personal injury request', () => {
    expect(isOwnRosterInjuryQuestion(completeRosterPrompt)).toBe(true)
  })

  it('yields the reported complete-roster prompt before a generic injury lookup', async () => {
    const result = await tryDeterministicAnswerDetailed(completeRosterPrompt, 'en', 'authorized-league', true)
    expect(result).toBeNull()
    expect(mockSportsInjuryFindMany).not.toHaveBeenCalled()
    expect(getEnrichedNewsFeedMock).not.toHaveBeenCalled()
  })

  it.each([
    'Count my complete Best Ball roster by position and explain injury risks.',
    'Count our current league roster by position. Patrick Mahomes is hurt; include every injured player.',
    'Review my starting lineup using the live NFL games right now and current injuries.',
    'Break down my complete selected-league roster and injury reports using Decision OS.',
    'How many RBs and TEs are on my team? Include injury risks.',
    'Review my roster depth and compare Patrick Mahomes with my other quarterbacks.',
  ])('keeps a complete roster analysis out of individual cache shortcuts: %s', async (question) => {
    mockSportsInjuryFindMany.mockResolvedValue([{
      ...freshInjury(), playerName: 'Patrick Mahomes', team: 'KC', status: 'Questionable',
    }])
    const result = await tryDeterministicAnswerDetailed(question, 'en', 'authorized-league', true)
    expect(result).toBeNull()
    expect(mockSportsInjuryFindMany).not.toHaveBeenCalled()
    expect(mockSportsGameFindMany).not.toHaveBeenCalled()
    expect(getEnrichedNewsFeedMock).not.toHaveBeenCalled()
  })

  it.each([
    'Respect Best Ball. Any injuries on my roster?',
    'Any injuries on my Best Ball roster using Decision OS?',
  ])('does not treat a format label as an athlete: %s', async (question) => {
    expect(isOwnRosterInjuryQuestion(question)).toBe(true)
    expect(await tryDeterministicAnswerDetailed(question)).toBeNull()
    expect(mockSportsInjuryFindMany).not.toHaveBeenCalled()
  })

  it.each([
    'Best Ball: is my guy Patrick Mahomes hurt?',
    'Best Ball Patrick Mahomes injury update',
    'Decision OS: Patrick Mahomes injury update',
  ])('preserves a direct named-player injury lookup: %s', async (question) => {
    mockSportsInjuryFindMany.mockResolvedValue([{
      ...freshInjury(), playerName: 'Patrick Mahomes', team: 'KC', status: 'Questionable',
    }])
    expect(isOwnRosterInjuryQuestion(question)).toBe(false)
    const result = await tryDeterministicAnswerDetailed(question)
    expect(result?.kind).toBe('answer')
    expect(result?.text).toContain('Patrick Mahomes')
    const where = mockSportsInjuryFindMany.mock.calls[0]?.[0]?.where
    expect(where?.playerName?.contains).toBe('Patrick Mahomes')
  })

  it.each([
    "who's out in my leagues",
    'any injuries on my team?',
    'is anyone on my roster hurt',
    'which of my starters are questionable',
  ])('true: %s', (q) => expect(isOwnRosterInjuryQuestion(q)).toBe(true))

  it.each([
    /* A named player is a question about that player; the cache answers it. */
    'is my guy Patrick Mahomes hurt?',
    /* World questions. */
    'any NFL injuries today?',
    'Chiefs players ruled out',
    /* Own-roster, but not about injuries. */
    'help me figure out my flex spot',
    'who should I start on my team',
  ])('false: %s', (q) => expect(isOwnRosterInjuryQuestion(q)).toBe(false))
})


describe('evidence-required public sports events', () => {
  it.each([
    ['Who owns the Dallas Cowboys?', 'ownership'],
    ['Who is the new head coach of a named NCAA football team?', 'coaching'],
    ['What were the coaching changes in college basketball?', 'coaching'],
    ['When did this NHL goalie retire?', 'retirement'],
    ['Who picked this player in the real NFL draft?', 'draft'],
    ['List the MLB trades at the deadline', 'transaction'],
    ['Did this NBA player just get traded or is it a rumor?', 'transaction'],
    ['¿Qué jugador fichó el club de la Premier League?', 'transaction'],
    ['Did this Premier League transfer go through?', 'transaction'],
    ['What is the biggest breaking news in all seven sports?', 'breaking'],
  ])('takes the evidence-required route for %s', async (question, event) => {
    expect(await tryDeterministicAnswerDetailed(question)).toMatchObject({
      kind: 'refusal', publicEvent: event,
    })
  })

  it('reads every recorded head coach for a named NFL franchise and closed season', async () => {
    const coachRows = vi.mocked(prisma.coachStint.findMany)
    coachRows.mockResolvedValueOnce([
      { teamRaw: 'DET', coach: { fullName: 'Coach A' } },
      { teamRaw: 'DET', coach: { fullName: 'Coach B' } },
    ] as never)
    const result = await tryDeterministicAnswerDetailed('Who was the head coach of the Detroit Lions in 2020?')
    expect(result).toMatchObject({ kind: 'answer', text: expect.stringContaining('Coach A, Coach B') })
    expect(result?.text).toContain('Lions (DET)')
    expect(result?.text).toContain('nflverse')
    expect(coachRows).toHaveBeenCalledWith(expect.objectContaining({
      where: { teamId: 'DET', season: 2020, role: 'HC', source: 'NFLVERSE', sourceConfidence: 'HIGH' },
    }))
  })

  it('does not turn seasonal records into week-level or current coaching answers', async () => {
    const coachRows = vi.mocked(prisma.coachStint.findMany)
    expect(await tryDeterministicAnswerDetailed('Who was the head coach of the Detroit Lions in Week 1 of 2020?'))
      .toMatchObject({ kind: 'refusal', publicEvent: 'coaching' })
    expect(await tryDeterministicAnswerDetailed('Who is the Detroit Lions head coach now?'))
      .toMatchObject({ kind: 'refusal', publicEvent: 'coaching' })
    expect(coachRows).not.toHaveBeenCalled()
  })

  it('localizes a missing answer and preserves fantasy advice routing', async () => {
    expect(await tryDeterministicAnswerDetailed('¿Quién es el dueño de un equipo de la NBA?', 'es')).toEqual({
      kind: 'refusal', publicEvent: 'ownership', text: 'No encontré una fuente verificada para responder esta pregunta.',
    })
    const fantasyTrade = await tryDeterministicAnswerDetailed('Should I trade my NBA first-round pick?', 'en', 'league')
    expect(fantasyTrade).toBeNull()
    expect(await tryDeterministicAnswerDetailed('Who owns this software company?')).toBeNull()
  })
})
