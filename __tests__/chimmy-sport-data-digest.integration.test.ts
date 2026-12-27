import { beforeEach, describe, expect, it, vi } from 'vitest'

const getLatestNewsMock = vi.fn()
const sportsGameFindManyMock = vi.fn()
const sportsDataCacheFindManyMock = vi.fn()
const sportsNewsFindManyMock = vi.fn()
const sportsInjuryFindManyMock = vi.fn()
const playerSeasonStatsFindManyMock = vi.fn()
const weatherCacheFindManyMock = vi.fn()
const fantasyStatLineFindManyMock = vi.fn()
const fetchNewsAPIEverythingMock = vi.fn()

vi.mock('@/lib/data/news', () => ({
  getLatestNews: getLatestNewsMock,
}))

// Still stubbed so nothing it imports is loaded; `getInjuryReport` was deleted 2026-09-30 (no callers).
vi.mock('@/lib/data/players', () => ({}))

vi.mock('@/app/api/sports/news/sync-helper', () => ({
  fetchNewsAPIEverything: fetchNewsAPIEverythingMock,
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    sportsGame: { findMany: sportsGameFindManyMock },
    sportsDataCache: { findMany: sportsDataCacheFindManyMock },
    sportsNews: { findMany: sportsNewsFindManyMock },
    sportsInjury: { findMany: sportsInjuryFindManyMock },
    playerSeasonStats: { findMany: playerSeasonStatsFindManyMock },
    /*
     * ⚠ THE MODULE READS SIX DELEGATES; THIS FACTORY LISTED FOUR OF THEM.
     * `buildChimmySportDataDigest` grew calls to prisma.weatherCache (the games branch)
     * and prisma.fantasyStatLine (the player-line branch), and this mock was never
     * extended — so the games path died on `undefined.findMany` rather than on anything
     * it does. Same rot as any stale vi.mock: the module moved, the double did not.
     * If a seventh delegate appears, it belongs here too.
     */
    weatherCache: { findMany: weatherCacheFindManyMock },
    fantasyStatLine: { findMany: fantasyStatLineFindManyMock },
    // The seventh: the player-stats branch reads a namesake census before binding a name.
    sportsPlayer: { findMany: vi.fn(async () => []) },
  },
}))

describe('buildChimmySportDataDigest seeded fixture scenarios', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getLatestNewsMock.mockResolvedValue([])
    sportsGameFindManyMock.mockResolvedValue([])
    sportsDataCacheFindManyMock.mockResolvedValue([])
    sportsNewsFindManyMock.mockResolvedValue([])
    sportsInjuryFindManyMock.mockResolvedValue([])
    playerSeasonStatsFindManyMock.mockResolvedValue([])
    weatherCacheFindManyMock.mockResolvedValue([])
    fantasyStatLineFindManyMock.mockResolvedValue([])
    fetchNewsAPIEverythingMock.mockResolvedValue([])
  })

  it('builds NFL draft date context from seeded DB-backed news rows', async () => {
    getLatestNewsMock.mockResolvedValueOnce([
      {
        id: 'nfl-news-1',
        headline: 'NFL Draft starts April 30, 2026 in Detroit.',
        playerName: null,
        team: null,
        source: 'api_sports',
        publishedAt: new Date('2026-04-25T12:00:00.000Z'),
      },
    ])

    const { buildChimmySportDataDigest } = await import('@/lib/chimmy/chimmy-sport-data-digest')
    const digest = await buildChimmySportDataDigest({
      sport: 'NFL',
      question: 'When is the NFL Draft?',
      includeNewsApi: false,
      timezone: 'America/New_York',
    })

    expect(digest.text).toContain('NFL Draft starts April 30, 2026 in Detroit.')
    expect(digest.sources).toContain('player_news_NFL')
    expect(digest.freshness.perSource.player_news_NFL).toBe('2026-04-25T12:00:00.000Z')
    expect(digest.freshness.overallLastSyncedAt).toBe('2026-04-25T12:00:00.000Z')
  })

  it('bridges cached MLB SportsNews rows into Chimmy context when player-news rows are absent', async () => {
    sportsNewsFindManyMock.mockImplementation(async ({ where }: { where?: { sport?: string } }) => {
      if (where?.sport !== 'MLB') return []
      return [
        {
          title: 'Yankees game notes list two home runs from verified game recap.',
          playerName: null,
          team: 'NYY',
          source: 'newsapi',
          publishedAt: new Date('2026-06-04T13:00:00.000Z'),
          fetchedAt: new Date('2026-06-04T13:05:00.000Z'),
          updatedAt: new Date('2026-06-04T13:05:00.000Z'),
        },
      ]
    })

    const { buildChimmySportDataDigest } = await import('@/lib/chimmy/chimmy-sport-data-digest')
    const digest = await buildChimmySportDataDigest({
      sport: 'MLB',
      question: 'What MLB news is available?',
      includeNewsApi: false,
      timezone: 'America/New_York',
    })

    expect(digest.text).toContain('MLB - Sports news (DB cache)')
    expect(digest.text).toContain('Yankees game notes')
    expect(digest.sources).toContain('sports_news_MLB')
    expect(digest.freshness.perSource.sports_news_MLB).toBe('2026-06-04T13:00:00.000Z')
  })

  /*
   * ⚠ THIS TEST USED TO ASSERT THE BUG, AND IT IS INVERTED HERE ON PURPOSE.
   *
   * It required the digest to surface a cached SportsInjury row — the fixture below is dated
   * 2026-06-04 — under the heading "NBA - Injuries (DB cache)". That is exactly the behaviour
   * 3c784afe5 removed, and the reason it removed it is measured, not stylistic: in production
   * the newest injury_report_records row was 108 days old, and Chimmy rendered those rows with
   * no date attached, so the model stated April designations as today's news.
   *
   * Both Chimmy paths now read lib/injuries/injuryReadPort, which is TTL-respecting. The stale
   * fixture still reaches it through the mocked prisma — so this test now proves the port SEES
   * the row and REFUSES it, which is a stronger guarantee than the old assertion ever made.
   *
   * 🛑 DO NOT "FIX" THIS BY MAKING THE DIGEST EMIT THE ROW AGAIN. A green
   * `toContain('Example Guard')` here would mean a three-month-old injury designation is being
   * served as current, which is the incident #404 describes.
   */
  it('refuses a stale cached SportsInjury row rather than serving it as current', async () => {
    sportsInjuryFindManyMock.mockImplementation(async ({ where }: { where?: { sport?: string } }) => {
      if (where?.sport !== 'NBA') return []
      return [
        {
          playerName: 'Example Guard',
          team: 'NYK',
          status: 'Questionable',
          description: 'Ankle soreness',
          date: new Date('2026-06-04T10:00:00.000Z'),
          fetchedAt: new Date('2026-06-04T10:05:00.000Z'),
          updatedAt: new Date('2026-06-04T10:05:00.000Z'),
        },
      ]
    })

    const { buildChimmySportDataDigest } = await import('@/lib/chimmy/chimmy-sport-data-digest')
    const digest = await buildChimmySportDataDigest({
      sport: 'NBA',
      question: 'Any NBA injury updates?',
      includeNewsApi: false,
      timezone: 'America/New_York',
    })

    // The stale player must NOT appear, under any heading.
    expect(digest.text).not.toContain('Example Guard')
    expect(digest.text).not.toContain('Injuries (DB cache)')

    // And the digest must say so explicitly, rather than going quiet — a silent omission would
    // let the model fill the gap from its own priors, which is the same failure by another route.
    expect(digest.text).toContain('every row in the feed is past its freshness window')
    expect(digest.text).toContain("Do not state or imply any player's injury status for NBA")

    // The stale timestamp must never be published as this source's freshness.
    expect(digest.freshness.perSource.sports_injuries_NBA).not.toBe('2026-06-04T10:00:00.000Z')
  })

  it('builds NBA tonight games context from seeded sportsGame fixtures', async () => {
    sportsGameFindManyMock.mockImplementation(async ({ where }: { where?: { sport?: string } }) => {
      if (where?.sport !== 'NBA') return []
      return [
        {
          awayTeam: 'Lakers',
          homeTeam: 'Celtics',
          awayScore: 0,
          homeScore: 0,
          status: 'Scheduled',
          startTime: new Date('2026-04-25T23:30:00.000Z'),
          updatedAt: new Date('2026-04-25T20:00:00.000Z'),
        },
      ]
    })

    const { buildChimmySportDataDigest } = await import('@/lib/chimmy/chimmy-sport-data-digest')
    const digest = await buildChimmySportDataDigest({
      sport: 'NBA',
      question: 'What NBA games are tonight?',
      includeNewsApi: false,
      timezone: 'America/New_York',
    })

    expect(digest.text).toContain('NBA — Upcoming/recent games (DB)')
    expect(digest.text).toContain('Lakers @ Celtics')
    expect(digest.sources).toContain('games_NBA')
    expect(digest.freshness.perSource.games_NBA).toBe('2026-04-25T20:00:00.000Z')
    expect(digest.freshness.overallLastSyncedAt).toBe('2026-04-25T20:00:00.000Z')
  })

  it('builds playoff series/record context from seeded standings cache fixtures', async () => {
    sportsDataCacheFindManyMock.mockResolvedValueOnce([
      {
        cacheKey: 'NBA:standings:east',
        data: {
          teamName: 'Boston Celtics',
          position: 1,
          won: 58,
          lost: 24,
        },
        updatedAt: new Date('2026-04-25T18:30:00.000Z'),
      },
      {
        cacheKey: 'NBA:standings:east',
        data: {
          teamName: 'New York Knicks',
          position: 2,
          won: 54,
          lost: 28,
        },
        updatedAt: new Date('2026-04-25T18:30:00.000Z'),
      },
    ])

    const { buildChimmySportDataDigest } = await import('@/lib/chimmy/chimmy-sport-data-digest')
    const digest = await buildChimmySportDataDigest({
      sport: 'NBA',
      question: 'What is the playoff series record for Knicks vs Celtics?',
      includeNewsApi: false,
      timezone: 'America/New_York',
    })

    expect(digest.text).toContain('NBA — Standings snapshot (DB)')
    expect(digest.text).toContain('Boston Celtics')
    expect(digest.text).toContain('New York Knicks')
    expect(digest.sources).toContain('standings_NBA')
    expect(digest.freshness.perSource.standings_NBA).toBe('2026-04-25T18:30:00.000Z')
    expect(digest.freshness.overallLastSyncedAt).toBe('2026-04-25T18:30:00.000Z')
  })

  /*
   * 🛑 SportsDataCache HOLDS MILLIONS OF ROWS. A `contains` on the key read every unexpired one on
   * each chat request; only a prefix can use the key's index.
   */
  describe('standings lookup', () => {
    type KeyFilter = { startsWith?: string; contains?: string }
    type LookupArgs = {
      where: { OR: Array<{ cacheKey: KeyFilter }>; expiresAt: { gte: Date } }
      orderBy?: { cacheKey: 'asc' | 'desc' }
      take?: number
    }
    type Row = { cacheKey: string; expiresAt: Date; createdAt: Date; data: Record<string, unknown> }

    const LIVE = new Date('2999-01-01T00:00:00.000Z')
    const row = (cacheKey: string, teamName: string, position: number, expiresAt = LIVE): Row => ({
      cacheKey,
      expiresAt,
      createdAt: new Date('2026-12-25T04:00:00.000Z'),
      data: { teamName, position, won: 1, lost: 0 },
    })

    /** Applies the lookup's own filter, order and limit, and records what it returned. */
    function serveFrom(table: Row[]) {
      const returned: string[][] = []
      sportsDataCacheFindManyMock.mockImplementation(async ({ where, orderBy, take }: LookupArgs) => {
        const hit = (key: string, f: KeyFilter) =>
          f.startsWith !== undefined ? key.startsWith(f.startsWith) : key.includes(f.contains ?? '')
        const rows = table.filter(
          (r) => r.expiresAt >= where.expiresAt.gte && where.OR.some((o) => hit(r.cacheKey, o.cacheKey)),
        )
        if (orderBy) rows.sort((a, b) => (a.cacheKey < b.cacheKey ? -1 : 1))
        const kept = rows.slice(0, take)
        returned.push(kept.map((r) => r.cacheKey))
        return kept
      })
      return returned
    }

    /** A team as the ESPN standings writer stores it; `position` is its place in its own conference. */
    const team = (
      sport: string,
      abbrev: string,
      position: number,
      record: { won: number; lost: number | null; pointsFor?: number; pointsAgainst?: number },
      season = 2026,
    ): Row => ({
      ...row(`${sport}:standings:${season}:${abbrev}`, `${abbrev} team`, position),
      data: { teamName: `${abbrev} team`, position, pointsFor: 0, pointsAgainst: 0, ...record },
    })

    /** The standings section of the summary: its heading, then one line per team. */
    const standingsSection = (text: string) => {
      const section = text.split('\n\n').find((part) => part.includes('Standings snapshot')) ?? ''
      const [heading, ...lines] = section.split('\n')
      return { heading, lines }
    }

    async function digestFor(sport: 'NFL' | 'NBA' | 'MLB' | 'NCAAF' | 'NCAAB' | 'all') {
      const { buildChimmySportDataDigest } = await import('@/lib/chimmy/chimmy-sport-data-digest')
      return buildChimmySportDataDigest({ sport, question: 'standings', includeNewsApi: false })
    }

    it('looks every sport up by key prefix, in key order', async () => {
      await digestFor('all')
      const calls = sportsDataCacheFindManyMock.mock.calls.map(([args]) => args as LookupArgs)

      expect(calls.length).toBeGreaterThanOrEqual(7)
      for (const { where, orderBy } of calls) {
        expect(where.OR.length).toBeGreaterThan(0)
        for (const { cacheKey } of where.OR) {
          expect(cacheKey).toEqual({ startsWith: expect.stringMatching(/^[A-Za-z]+:standings:$/) })
        }
        expect(orderBy).toEqual({ cacheKey: 'asc' })
      }
    })

    it('finds the keys the writers store, and only that sport, unexpired', async () => {
      const returned = serveFrom([
        row('NBA:standings:2026:NYK', 'New York Knicks', 2),
        row('NBA:standings:2026:BOS', 'Boston Celtics', 1),
        row('NBA:standings:2025:DAL', 'Dallas Mavericks', 1, new Date('2026-10-21T02:00:07.000Z')),
        row('WNBA:standings:2026:NYL', 'New York Liberty', 1),
        row('NCAAB:standings:2026:DUKE', 'Duke Blue Devils', 1),
      ])

      const { text } = await digestFor('NBA')
      expect(returned).toEqual([['NBA:standings:2026:BOS', 'NBA:standings:2026:NYK']])
      expect(text).toContain('#1 Boston Celtics')
      expect(text).toContain('#2 New York Knicks')
      expect(text).not.toMatch(/Mavericks|Liberty|Duke/)
    })

    /*
     * 🛑 THE SUMMARY ONCE READ ONLY A SPORT'S FIRST 40 TEAMS BY KEY. College has far more, so most of
     * its conference leaders were never considered (2 of 11 in football, 4 of 32 in basketball).
     */
    it('considers every team a sport has, not the first 40 by key', async () => {
      const fillers = Array.from({ length: 80 }, (_, i) =>
        team('NCAAB', `A${String(i).padStart(2, '0')}`, 2 + (i % 14), { won: 5, lost: 5 }),
      )
      const returned = serveFrom([
        ...fillers,
        team('NCAAB', 'IU', 1, { won: 14, lost: 0 }),
        team('NCAAB', 'TEX', 1, { won: 13, lost: 0 }),
      ])

      const { lines } = standingsSection((await digestFor('NCAAB')).text)
      expect(returned.map((keys) => keys.length)).toEqual([82])
      expect(lines).toHaveLength(8)
      expect(lines.slice(0, 2)).toEqual(['- #1 IU team · W-L 14-0', '- #1 TEX team · W-L 13-0'])
    })

    it('lists the best records when college has more conference leaders than there are lines', async () => {
      serveFrom([
        ...['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF'].map((abbrev) => team('NCAAB', abbrev, 1, { won: 8, lost: 6 })),
        team('NCAAB', 'HOU', 1, { won: 12, lost: 1, pointsFor: 1153, pointsAgainst: 956 }),
        team('NCAAB', 'MUR', 1, { won: 13, lost: 1 }),
        team('NCAAB', 'TEX', 1, { won: 13, lost: 0 }),
        team('NCAAB', 'TXST', 1, { won: 14, lost: 2 }),
        team('NCAAB', 'UNCW', 1, { won: 12, lost: 1, pointsFor: 1085, pointsAgainst: 820 }),
        team('NCAAB', 'ZAG', 2, { won: 14, lost: 0 }),
      ])

      const { heading, lines } = standingsSection((await digestFor('NCAAB')).text)
      expect(heading).toBe('### NCAAB — Standings snapshot (DB) (# = place in own conference, not national rank)')
      // HOU and UNCW have the same record, so the larger point differential goes first.
      expect(lines.map((line) => line.split(' ')[2])).toEqual(['TEX', 'MUR', 'UNCW', 'HOU', 'TXST', 'AAA', 'BBB', 'CCC'])
    })

    it('ranks college football leaders by wins when the losses are missing', async () => {
      serveFrom([
        team('NCAAF', 'BOIS', 1, { won: 11, lost: null, pointsFor: 512, pointsAgainst: 379 }),
        team('NCAAF', 'ND', 1, { won: 11, lost: null, pointsFor: 471, pointsAgainst: 158 }),
        team('NCAAF', 'UGA', 1, { won: 12, lost: null, pointsFor: 549, pointsAgainst: 170 }),
        team('NCAAF', 'UTAH', 1, { won: 13, lost: null, pointsFor: 503, pointsAgainst: 264 }),
      ])

      const { lines } = standingsSection((await digestFor('NCAAF')).text)
      expect(lines).toEqual([
        '- #1 UTAH team · W-L 13-?',
        '- #1 UGA team · W-L 12-?',
        '- #1 ND team · W-L 11-?',
        '- #1 BOIS team · W-L 11-?',
      ])
    })

    it('leaves the pro leagues as they were: equal ranks stay in key order', async () => {
      serveFrom([
        team('NFL', 'SF', 1, { won: 13, lost: 1 }),
        team('NFL', 'BUF', 1, { won: 12, lost: 2 }),
        team('NFL', 'DEN', 2, { won: 11, lost: 3 }),
      ])

      expect(standingsSection((await digestFor('NFL')).text)).toEqual({
        heading: '### NFL — Standings snapshot (DB)',
        lines: ['- #1 BUF team · W-L 12-2', '- #1 SF team · W-L 13-1', '- #2 DEN team · W-L 11-3'],
      })
    })

    /*
     * 🛑 ROWS OUTLIVE THEIR SEASON BY UP TO SIX HOURS. On the day a season starts both are unexpired,
     * and the summary listed last season's leaders beside this season's.
     */
    it('lists only the new season while the old one has not expired yet', async () => {
      const oldSeason = [
        team('NBA', 'BOS', 1, { won: 64, lost: 18 }, 2025),
        team('NBA', 'OKC', 1, { won: 68, lost: 14 }, 2025),
      ].map((r) => ({ ...r, createdAt: new Date('2026-10-21T20:00:00.000Z') }))
      const newSeason = [
        team('NBA', 'BOS', 2, { won: 0, lost: 1 }),
        team('NBA', 'NYK', 1, { won: 1, lost: 0 }),
      ].map((r) => ({ ...r, createdAt: new Date('2026-10-21T00:05:00.000Z') }))
      const returned = serveFrom([...oldSeason, ...newSeason])

      const digest = await digestFor('NBA')
      expect(returned.map((keys) => keys.length)).toEqual([4])
      expect(standingsSection(digest.text).lines).toEqual(['- #1 NYK team · W-L 1-0', '- #2 BOS team · W-L 0-1'])
      // The date given for the standings is the listed rows' own, not the old season's.
      expect(digest.freshness.perSource.standings_NBA).toBe('2026-10-21T00:05:00.000Z')
    })

    it('still lists last season when it is the only one stored', async () => {
      serveFrom([
        team('MLB', 'LAD', 1, { won: 103, lost: 59 }, 2025),
        team('MLB', 'MIL', 2, { won: 97, lost: 65 }, 2025),
      ])

      const { lines } = standingsSection((await digestFor('MLB')).text)
      expect(lines).toEqual(['- #1 LAD team · W-L 103-59', '- #2 MIL team · W-L 97-65'])
    })
  })
})
