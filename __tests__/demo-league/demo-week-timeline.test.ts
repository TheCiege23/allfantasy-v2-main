// @vitest-environment node
/**
 * The recorded demo week: how one NFL week unfolded in the demo's source league, kept moment by
 * moment for a later replay. Capture only: no page shows any of it yet.
 *
 * Four things are pinned here:
 *   - what a moment IS (a stable, name-free frame) and how it reads back as a `SourceSnapshot`;
 *   - the job that records it (off by default, its cadence, what it refuses, how it stops itself);
 *   - THE WALL: a recorded moment reaches a visitor only through the same anonymizer as the live
 *     demo, and nothing else may import the modules that hold the real rows;
 *   - the admin switch and its three gates.
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SourcePlayer, SourceSnapshot } from '@/lib/demo-league/source'

const T = (iso: string) => new Date(iso)
/** Thursday of week 4, before any kickoff. Week 3 is long over; weeks 4 and 5 are still to play. */
const T0 = T('2026-10-01T12:00:00.000Z')

type FrameRow = { id: number; leagueId: string; season: number; week: number; kind: string; capturedAt: Date; contentHash: string; payload: unknown }
type GameRow = { sport: string; season: number; week: number; seasonType: string | null; source: string; homeTeam: string; awayTeam: string; homeScore: number | null; awayScore: number | null; status: string | null; startTime: Date | null; fetchedAt: Date }
type ScoreRow = { week: number; playerId: string; rosterId: number | null; isStarter: boolean; points: number; source: string }

const config = new Map<string, string>()
const frames: FrameRow[] = []
const state = {
  admin: { status: 'admin' as 'admin' | 'none', user: { id: 'usr-admin', email: 'owner@example.test' } as { id?: string; email?: string } },
  /** The AllFantasy account signed in to the same browser, as `getAppSessionAdminCandidate` reports it. */
  account: { status: 'unauthenticated', source: 'none' } as { status: 'admin' | 'forbidden' | 'unauthenticated'; source: string; user?: { id?: string; email?: string } },
  role: 'commissioner',
  live: {} as Record<string, SourceSnapshot | null>,
  league: { platform: 'sleeper', platformLeagueId: 'pid-real-123456', sport: 'NFL', season: 2026 } as { platform: string; platformLeagueId: string | null; sport: string; season: number; settings?: unknown },
  games: [] as GameRow[],
  scores: [] as ScoreRow[],
  liveGameIds: [] as string[],
  finalWeeks: new Set<number>(),
  /** Ids the name resolver knows. `null` = it knows everyone. */
  resolvable: null as Set<string> | null,
  /** Make the frames table throw, to see what a failure logs. */
  frameReadError: null as Error | null,
}

type Where = { leagueId?: string; season?: number; week?: number; kind?: string; capturedAt?: { lte?: Date } }
const frameMatches = (r: FrameRow, w: Where) =>
  (w.leagueId === undefined || r.leagueId === w.leagueId) &&
  (w.season === undefined || r.season === w.season) &&
  (w.week === undefined || r.week === w.week) &&
  (w.kind === undefined || r.kind === w.kind) &&
  (!w.capturedAt?.lte || r.capturedAt.getTime() <= w.capturedAt.lte.getTime())
const framesFor = (where: Where, dir: 'asc' | 'desc' = 'asc') => {
  if (state.frameReadError) throw state.frameReadError
  const rows = frames.filter((r) => frameMatches(r, where)).sort((a, b) => a.capturedAt.getTime() - b.capturedAt.getTime() || a.id - b.id)
  return dir === 'desc' ? rows.reverse() : rows
}

const prisma = {
  platformConfig: {
    findUnique: vi.fn(async ({ where }: { where: { key: string } }) => (config.has(where.key) ? { value: config.get(where.key)! } : null)),
    upsert: vi.fn(async ({ where, create, update }: { where: { key: string }; create: { value: string }; update: { value: string } }) => {
      config.set(where.key, config.has(where.key) ? update.value : create.value)
      return {}
    }),
    deleteMany: vi.fn(async ({ where }: { where: { key: string } }) => {
      config.delete(where.key)
      return { count: 1 }
    }),
  },
  demoWeekFrame: {
    findFirst: vi.fn(async ({ where, orderBy }: { where: Where; orderBy?: { capturedAt: 'asc' | 'desc' } }) => framesFor(where, orderBy?.capturedAt ?? 'asc')[0] ?? null),
    findMany: vi.fn(async ({ where, orderBy }: { where: Where; orderBy?: { capturedAt: 'asc' | 'desc' } }) => framesFor(where, orderBy?.capturedAt ?? 'asc')),
    create: vi.fn(async ({ data }: { data: Omit<FrameRow, 'id'> }) => {
      // Through JSON, as a JSONB column would store it.
      const row = { ...data, id: frames.length + 1, payload: JSON.parse(JSON.stringify(data.payload)) }
      frames.push(row)
      return row
    }),
    groupBy: vi.fn(async ({ where }: { where: Where }) => {
      const groups = new Map<string, FrameRow[]>()
      for (const r of framesFor(where)) groups.set(`${r.season}|${r.week}`, [...(groups.get(`${r.season}|${r.week}`) ?? []), r])
      return [...groups.values()].map((rows) => ({
        season: rows[0]!.season, week: rows[0]!.week, _count: { _all: rows.length },
        _min: { capturedAt: rows[0]!.capturedAt }, _max: { capturedAt: rows[rows.length - 1]!.capturedAt },
      }))
    }),
  },
  sportsGame: {
    findFirst: vi.fn(async () => null),
    findMany: vi.fn(async ({ where }: { where: { season: number; seasonType?: string; week: number | { gte: number; lte: number }; OR?: unknown } }) =>
      state.games.filter((g) => {
        const inWeek = typeof where.week === 'number' ? g.week === where.week : g.week >= where.week.gte && g.week <= where.week.lte
        const typed = where.seasonType === 'regular' ? g.seasonType === 'regular' : g.seasonType === 'regular' || g.seasonType === null
        return g.sport === 'NFL' && g.season === where.season && inWeek && typed
      }),
    ),
  },
  leaguePlayerWeeklyScore: {
    findMany: vi.fn(async ({ where }: { where: { week: number; source: string } }) => state.scores.filter((s) => s.week === where.week && s.source === where.source)),
  },
  weeklyMatchup: {
    findMany: vi.fn(async ({ where }: { where: { week: number } }) =>
      source().weekRows.filter((r) => r.week === where.week).map((r) => ({ rosterId: r.rosterId, matchupId: r.matchupId, pointsFor: r.pointsFor })),
    ),
  },
  league: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({ id: where.id, name: 'Real League', ...state.league })) },
  $executeRaw: vi.fn(async () => 0),
  $transaction: vi.fn(async (fn: (t: unknown) => unknown): Promise<unknown> => fn(prisma)),
}

const loadDemoSource = vi.fn(async (leagueId: string) => state.live[leagueId] ?? null)
const resolvePlayers = vi.fn(async (_platform: string, _sport: string, ids: string[]) =>
  new Map<string, SourcePlayer>(ids.filter((id) => !state.resolvable || state.resolvable.has(id)).map((id) => [id, player(id)])),
)
const refreshScores = vi.fn(async (_pid: string, _season: number, _week: number): Promise<unknown> => ({}))
const canCommissionerAct = vi.fn(async (_leagueId: string, _userId: string, _need: string) => state.role === 'commissioner' || state.role === 'co_commissioner')

vi.mock('@/lib/prisma', () => ({ prisma }))
vi.mock('@/lib/demo-league/source', () => ({ loadDemoSource, resolvePlayers }))
vi.mock('@/lib/live/pointsRefreshGames', () => ({ pointsRefreshGameIds: vi.fn(async () => state.liveGameIds) }))
vi.mock('@/lib/sleeper/sync/ingestSleeperPlayerScores', () => ({ ingestSleeperPlayerScoresForWeek: refreshScores }))
vi.mock('@/lib/core-app/finishedNflWeeks', () => ({
  finishedWeekKey: (season: number, week: number) => `${season}:${week}`,
  loadFinishedNflWeeks: vi.fn(async (weeks: Array<{ season: number; week: number }>) =>
    new Set(weeks.filter((w) => state.finalWeeks.has(w.week)).map((w) => `${w.season}:${w.week}`)),
  ),
}))
vi.mock('@/lib/adminAuth', () => ({
  requireAdmin: vi.fn(async () =>
    state.admin.status === 'admin'
      ? { ok: true, user: state.admin.user }
      : { ok: false, res: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) },
  ),
  // The route asks this when the admin session names no account (lib/demo-league/adminActor.ts).
  getAppSessionAdminCandidate: vi.fn(async () => state.account),
}))
// Nobody is signed in beside the admin session unless a test says so.
beforeEach(() => {
  state.account = { status: 'unauthenticated', source: 'none' }
})
vi.mock('@/lib/league/permissions', () => ({
  getLeagueRole: vi.fn(async () => state.role),
  isCommissionerRole: (r: string) => r === 'commissioner' || r === 'co_commissioner',
}))
vi.mock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct }))

import { buildDemoLeagueView } from '@/lib/demo-league/view'
import {
  QUIET_FRAME_INTERVAL_MS,
  WEEK_CLOSES_AFTER_LAST_KICKOFF_MS,
  LAST_GAME_LENGTH_MS,
  activeRecordingWeek,
  buildWeekFrame,
  lastLeagueWeek,
  mergeFixtures,
  momentToSnapshot,
  parseRecording,
  parseWeekFrame,
  recordableWeeks,
  serializeRecording,
  teamPointsInFrame,
  type FrameInput,
  type PlayerDirectory,
  type WeekFrame,
} from '@/lib/demo-league/weekTimeline'

const SOURCE_KEY = 'demo_league.source.v1'
const RECORDING_KEY = 'demo_league.recording.v1'
/** Identifiers of the real league. None may reach a visitor, and none belongs in a frame. */
const REAL = ['Gridiron Goblins HQ', 'Marcus Delacroix', 'Real League', 'marcus.d@example.test', 'usr-real-1']

function player(id: string): SourcePlayer {
  return { name: `Player ${id}`, position: 'RB', team: 'KC', headshotUrl: null }
}

/**
 * Four teams. Weeks 1–3 are played (team 1 beats team 2, team 3 beats team 4, every week).
 * Week 4 is the one being recorded: pairings set, nothing scored. Week 5 sits at 0–0.
 * Every team's stored roster is two starters and one on the bench, as of the league's last sync.
 */
function source(leagueId = 'lg-1'): SourceSnapshot {
  const teams = [1, 2, 3, 4].map((n) => ({
    key: `team-key-${n}`, externalId: String(n), ownerName: n === 1 ? 'Marcus Delacroix' : `Owner Person ${n}`,
    teamName: n === 1 ? 'Gridiron Goblins HQ' : `Real Team Name ${n}`, avatarUrl: null,
    platformUserId: null, claimedByUserId: n === 1 ? 'usr-real-1' : null, wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0,
    currentRank: null, isOrphan: false,
  }))
  const weekRows: SourceSnapshot['weekRows'] = []
  const game = (week: number, a: number, b: number, pa: number, pb: number, matchupId: number) => {
    weekRows.push({ seasonYear: 2026, week, rosterId: String(a), matchupId, pointsFor: pa, pointsAgainst: pb, win: pa > pb ? 1 : 0 })
    weekRows.push({ seasonYear: 2026, week, rosterId: String(b), matchupId, pointsFor: pb, pointsAgainst: pa, win: pb > pa ? 1 : 0 })
  }
  for (const w of [1, 2, 3]) { game(w, 1, 2, 130, 110, 1); game(w, 3, 4, 125, 100, 2) }
  game(4, 1, 2, 0, 0, 1); game(4, 3, 4, 0, 0, 2)
  game(5, 1, 3, 0, 0, 1); game(5, 2, 4, 0, 0, 2)
  const stored = (name: string): SourcePlayer => ({ name, position: 'WR', team: 'DAL', headshotUrl: null })
  return {
    league: {
      id: leagueId, name: 'Real League', platform: 'sleeper', platformLeagueId: 'pid-real-123456', sport: 'NFL', season: 2026,
      scoring: 'ppr', leagueType: 'redraft', isDynasty: false, leagueSize: 4, starters: ['RB', 'RB'], playoffTeams: 2,
      playoffStartWeek: 15, tradeDeadlineWeek: 11, waiverType: 'FAAB', lastSyncedAt: new Date('2026-09-30T12:00:00.000Z'),
      avatarUrl: null, logoUrl: null, userId: 'usr-real-1',
    },
    teams,
    users: [{ id: 'usr-real-1', email: 'marcus.d@example.test', username: null, displayName: 'Marcus Delacroix' }],
    weekRows,
    inProgressWeek: null,
    rosters: teams.map((t, i) => ({
      teamKey: t.key,
      starters: [stored(`Stored Starter ${i + 1}A`), stored(`Stored Starter ${i + 1}B`)],
      bench: [stored(`Stored Bench ${i + 1}`)],
      emptyStarterSlots: 0,
    })),
    trades: [],
    openAlertHeadlines: [],
    tradeCountThisSeason: 0,
  } as unknown as SourceSnapshot
}

/** The typed schedule: two games a week, and one cancelled listing far in the future that must not count. */
function schedule(): GameRow[] {
  const typed = (week: number, homeTeam: string, awayTeam: string, start: string, status = 'scheduled', src = 'rolling_insights'): GameRow => ({
    sport: 'NFL', season: 2026, week, seasonType: 'regular', source: src, homeTeam, awayTeam, homeScore: null, awayScore: null,
    status, startTime: T(start), fetchedAt: T('2026-09-01T00:00:00.000Z'),
  })
  return [
    typed(3, 'KC', 'DAL', '2026-09-25T00:15:00.000Z', 'final'), typed(3, 'GB', 'MIA', '2026-09-29T00:15:00.000Z', 'final'),
    typed(4, 'KC', 'DAL', '2026-10-02T00:15:00.000Z'), typed(4, 'GB', 'MIA', '2026-10-06T00:15:00.000Z'),
    typed(4, 'KC', 'DAL', '2026-10-02T00:15:00.000Z', 'scheduled', 'api_sports'),
    typed(4, 'IND', 'NYJ', '2026-10-20T00:15:00.000Z', 'cancelled'),
    typed(5, 'KC', 'GB', '2026-10-09T00:15:00.000Z'), typed(5, 'DAL', 'MIA', '2026-10-13T00:15:00.000Z'),
  ]
}
const liveScore = (homeTeam: string, awayTeam: string, homeScore: number, awayScore: number, status: string, fetchedAt: string, src = 'espn_live'): GameRow => ({
  sport: 'NFL', season: 2026, week: 4, seasonType: null, source: src, homeTeam, awayTeam, homeScore, awayScore, status, startTime: T('2026-10-02T00:15:00.000Z'), fetchedAt: T(fetchedAt),
})

/** Team n's players are p{n}1 and p{n}2 (starters) and p{n}3 (bench). */
const scoresFor = (team: number, a: number, b: number, bench = 0): ScoreRow[] => [
  { week: 4, playerId: `p${team}1`, rosterId: team, isStarter: true, points: a, source: 'sleeper' },
  { week: 4, playerId: `p${team}2`, rosterId: team, isStarter: true, points: b, source: 'sleeper' },
  { week: 4, playerId: `p${team}3`, rosterId: team, isStarter: false, points: bench, source: 'sleeper' },
]

const setSource = (leagueId = 'lg-1') => config.set(SOURCE_KEY, JSON.stringify({ leagueId, setByUserId: 'usr-admin', setAt: '2026-09-01T00:00:00.000Z' }))
const setRecording = (fromWeek = 4, toWeek = 5, leagueId = 'lg-1') =>
  config.set(RECORDING_KEY, serializeRecording({ v: 1, leagueId, fromWeek, toWeek, startedAt: T0.toISOString(), startedByUserId: 'usr-admin' }))
const rowsOf = (kind: string) => frames.filter((r) => r.kind === kind)
const capture = async (now: Date) => (await import('@/lib/demo-league/weekTimelineCapture')).captureDemoWeekFrame(now)

beforeEach(async () => {
  config.clear()
  frames.length = 0
  state.admin = { status: 'admin', user: { id: 'usr-admin', email: 'owner@example.test' } }
  state.role = 'commissioner'
  state.live = { 'lg-1': source('lg-1'), 'lg-2': source('lg-2') }
  state.league = { platform: 'sleeper', platformLeagueId: 'pid-real-123456', sport: 'NFL', season: 2026 }
  state.games = schedule()
  state.scores = []
  state.liveGameIds = []
  state.finalWeeks = new Set()
  state.resolvable = null
  state.frameReadError = null
  vi.clearAllMocks()
  delete process.env.DEMO_LEAGUE_ADMIN_EMAILS
  ;(await import('@/lib/demo-league/weekTimelineCapture')).resetDemoFrameCadenceForTests()
  ;(await import('@/lib/demo-league/service')).resetDemoCache()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// ── what a moment is ────────────────────────────────────────────────────────────────────────

const frameInput = (over: Partial<FrameInput> = {}): FrameInput => ({
  scores: [...scoresFor(1, 12.5, 8.9, 3), ...scoresFor(2, 6, 4.1)],
  matchups: source().weekRows.filter((r) => r.week === 4).map((r) => ({ rosterId: r.rosterId, matchupId: r.matchupId, pointsFor: r.pointsFor })),
  games: [],
  final: false,
  ...over,
})
const directory = (...ids: string[]): PlayerDirectory => Object.fromEntries(ids.map((id) => [id, player(id)]))

describe('one NFL game, merged from every source that describes it', () => {
  // The shape production holds for a played week: two typed schedule rows with no score (one of
  // them "scheduled" for good), an untyped live row with the score, an untyped row in full names.
  // The stale "scheduled" rows come LAST on purpose: a merge that let the last row win would read
  // both games as not started.
  // The newest score is neither the first scored row nor the last, for the same reason.
  const rows = [
    { ...schedule()[3]!, status: 'final' },
    liveScore('Kansas City Chiefs', 'Dallas Cowboys', 21, 14, 'FT', '2026-10-02T01:00:00.000Z', 'thesportsdb'),
    liveScore('DAL', 'KC', 17, 24, 'in_progress', '2026-10-02T02:00:00.000Z'),
    liveScore('KC', 'DAL', 7, 0, 'in_progress', '2026-10-02T00:30:00.000Z', 'older_feed'),
    ...schedule().filter((g) => g.week === 4),
  ]

  it('is one entry per pair of clubs, whatever each source calls them, without the cancelled listing', () => {
    const games = mergeFixtures(rows)
    expect(games.map((g) => [g.home, g.away].sort().join('-'))).toEqual(['DAL-KC', 'GB-MIA'])
  })

  it('takes the furthest-along status any source reports, so a stale "scheduled" never undoes a "final"', () => {
    const [kc, gb] = mergeFixtures(rows)
    expect(kc!.status).toBe('final') // thesportsdb says FT; api_sports still says scheduled
    expect(gb!.status).toBe('final')
  })

  it('takes the score from the most recently fetched row that has one, with that row’s sides', () => {
    const kc = mergeFixtures(rows)[0]!
    expect(kc).toMatchObject({ home: 'DAL', away: 'KC', homeScore: 17, awayScore: 24, startTime: '2026-10-02T00:15:00.000Z' })
  })

  it('takes a moved game’s kickoff from the schedule row that kept updating, whatever order the rows come in', () => {
    // NFL week 16 of 2026: one source stopped at Saturday 7:00 PM, the other moved the game to 4:30 PM.
    const row = (startTime: string, status: string, fetchedAt: string, seasonType: string | null = 'regular') => ({
      homeTeam: 'IND', awayTeam: 'CIN', homeScore: null, awayScore: null, status, seasonType, startTime: new Date(startTime), fetchedAt: new Date(fetchedAt),
    })
    const old = row('2026-12-27T00:00:00.000Z', 'scheduled', '2026-12-08T07:01:50.000Z')
    const moved = row('2026-12-26T21:30:00.000Z', 'final', '2026-12-31T04:47:08.000Z')
    const cancelled = row('2026-12-28T01:00:00.000Z', 'cancelled', '2026-12-31T04:47:08.000Z')
    const untyped = row('2026-12-26T21:31:00.000Z', 'final', '2026-12-31T09:00:00.000Z', null)
    for (const order of [[old, moved, cancelled, untyped], [untyped, cancelled, moved, old], [moved, untyped, old, cancelled]]) {
      const games = mergeFixtures(order)
      expect(games).toHaveLength(1)
      expect(games[0]).toMatchObject({ startTime: '2026-12-26T21:30:00.000Z', status: 'final' })
    }
    // With no schedule row at all, the untyped one is all there is.
    expect(mergeFixtures([untyped])[0]!.startTime).toBe('2026-12-26T21:31:00.000Z')
  })

  it('has no score for a game no source has scored', () => {
    expect(mergeFixtures(schedule().filter((g) => g.week === 5)).every((g) => g.homeScore === null && g.status === 'scheduled')).toBe(true)
  })
})

describe('a frame', () => {
  it('serializes identically however the database returned the rows', () => {
    const a = frameInput({ games: schedule().filter((g) => g.week === 4) })
    const b = { ...a, scores: [...a.scores].reverse(), matchups: [...a.matchups].reverse(), games: [...a.games].reverse() }
    expect(JSON.stringify(buildWeekFrame(b))).toBe(JSON.stringify(buildWeekFrame(a)))
  })

  it('CONTROL: one point moving changes it', () => {
    const moved = frameInput({ scores: [...scoresFor(1, 12.6, 8.9, 3), ...scoresFor(2, 6, 4.1)] })
    expect(JSON.stringify(buildWeekFrame(moved))).not.toBe(JSON.stringify(buildWeekFrame(frameInput())))
  })

  it('holds ids, clubs and numbers: no manager, team or league name', () => {
    const text = JSON.stringify(buildWeekFrame(frameInput({ games: schedule() })))
    for (const real of [...REAL, 'Owner Person', 'Real Team Name', 'Player p11']) expect(text, real).not.toContain(real)
    expect(text).toContain('"p11"')
  })

  it('scores a team by its starters, and falls back to the synced total when it has no lineup yet', () => {
    const frame = buildWeekFrame(frameInput())
    expect(teamPointsInFrame(frame, '1')).toBe(21.4) // 12.5 + 8.9; the 3 on the bench does not count
    expect(teamPointsInFrame(frame, '3')).toBe(0) // no rows yet: the WeeklyMatchup total
  })

  it('is refused when it is not whole', () => {
    expect(parseWeekFrame(JSON.parse(JSON.stringify(buildWeekFrame(frameInput()))))).not.toBeNull()
    for (const bad of [null, {}, { v: 1, rosters: [], teams: [], games: [] }, { v: 1, final: false, rosters: [{}], teams: [], games: [] }]) {
      expect(parseWeekFrame(bad)).toBeNull()
    }
  })
})

describe('a moment read back as the league', () => {
  const mid = () => momentToSnapshot(source(), directory('p11', 'p12', 'p13', 'p21', 'p22'), buildWeekFrame(frameInput()), 4)

  it('puts the frame’s scores on the recorded week and marks it as still being played', () => {
    const s = mid()
    const week4 = s.weekRows.filter((r) => r.week === 4)
    expect(week4.find((r) => r.rosterId === '1')).toMatchObject({ pointsFor: 21.4, pointsAgainst: 10.1, win: 0, matchupId: 1 })
    expect(week4.find((r) => r.rosterId === '2')).toMatchObject({ pointsFor: 10.1, pointsAgainst: 21.4, win: 0 })
    expect(week4).toHaveLength(4)
    expect(s.inProgressWeek).toBe(4)
    expect(s.pinnedWeek).toBe(4)
  })

  it('keeps earlier weeks as they were and only the pairings of later ones', () => {
    const s = mid()
    expect(s.weekRows.filter((r) => r.week === 3)).toEqual(source().weekRows.filter((r) => r.week === 3))
    expect(s.weekRows.filter((r) => r.week === 5).every((r) => r.pointsFor === 0 && r.matchupId != null)).toBe(true)
  })

  it('shows the lineup the frame has, names an unknown id as unlisted, and keeps the stored roster of a team yet to play', () => {
    const s = mid()
    const byTeam = (n: number) => s.rosters.find((r) => r.teamKey === `team-key-${n}`)!
    expect(byTeam(1).starters.map((p) => p.name)).toEqual(['Player p11', 'Player p12'])
    expect(byTeam(1).bench.map((p) => p.name)).toEqual(['Player p13'])
    expect(byTeam(2).bench.map((p) => p.name)).toEqual(['Unlisted player']) // p23 is not in the directory
    expect(byTeam(3).starters.map((p) => p.name)).toEqual(['Stored Starter 3A', 'Stored Starter 3B'])
  })

  it('names the winners only once the week is final', () => {
    const s = momentToSnapshot(source(), {}, buildWeekFrame(frameInput({ final: true })), 4)
    expect(s.weekRows.filter((r) => r.week === 4).map((r) => [r.rosterId, r.win])).toEqual(expect.arrayContaining([['1', 1], ['2', 0]]))
    expect(s.inProgressWeek).toBeNull()
  })

  it('does not change the snapshot it was built from', () => {
    const base = source()
    const before = JSON.stringify(base)
    momentToSnapshot(base, {}, buildWeekFrame(frameInput()), 4)
    expect(JSON.stringify(base)).toBe(before)
  })

  it('goes through the existing view builder unchanged: the demo sits on the week, uncounted while it is played', () => {
    const viewOf = (src: SourceSnapshot) => buildDemoLeagueView(src, new Map(src.teams.map((t, i) => [t.key, i]))).view
    const playing = viewOf(mid())
    expect(playing.currentWeek).toBe(4)
    expect(JSON.stringify(playing)).toContain('21.4')
    expect(JSON.stringify(playing)).toContain('Player p11')
    const record = (v: ReturnType<typeof viewOf>) => v.standings.map((r) => r.wins).sort((a, b) => b - a)
    expect(record(playing)).toEqual([3, 3, 0, 0])
    const over = viewOf(momentToSnapshot(source(), {}, buildWeekFrame(frameInput({ final: true, scores: [...scoresFor(1, 12.5, 8.9), ...scoresFor(2, 6, 4.1), ...scoresFor(3, 9, 9), ...scoresFor(4, 20, 5)] })), 4))
    expect(record(over)).toEqual([4, 3, 1, 0])
  })
})

describe('which week a recording is on', () => {
  const windows = [
    { week: 4, firstKickoff: T('2026-10-02T00:15:00.000Z'), lastKickoff: T('2026-10-06T00:15:00.000Z') },
    { week: 5, firstKickoff: T('2026-10-09T00:15:00.000Z'), lastKickoff: T('2026-10-13T00:15:00.000Z') },
  ]
  const closes4 = T('2026-10-06T00:15:00.000Z').getTime() + WEEK_CLOSES_AFTER_LAST_KICKOFF_MS
  const rec = { fromWeek: 4, toWeek: 5 }

  it('is the earliest week that has not closed, and a week stays open through its stat corrections', () => {
    expect(activeRecordingWeek(rec, windows, T0)).toEqual({ kind: 'week', week: 4 })
    expect(activeRecordingWeek(rec, windows, new Date(closes4))).toEqual({ kind: 'week', week: 4 })
    expect(activeRecordingWeek(rec, windows, new Date(closes4 + 1))).toEqual({ kind: 'week', week: 5 })
  })

  it('is finished once the last week has closed', () => {
    expect(activeRecordingWeek(rec, windows, T('2026-10-20T00:00:00.000Z'))).toEqual({ kind: 'finished' })
  })

  it('is unknown, NOT finished, when the schedule has nothing for the range', () => {
    expect(activeRecordingWeek(rec, [], T0)).toEqual({ kind: 'unknown' })
    expect(activeRecordingWeek({ fromWeek: 8, toWeek: 9 }, windows, T0)).toEqual({ kind: 'unknown' })
  })

  it('offers only weeks with games left to play, though a running recording goes on through stat corrections', () => {
    expect(recordableWeeks(windows, T0)).toEqual([4, 5])
    const lastKickoff4 = windows[0]!.lastKickoff.getTime()
    // Monday night, during the last game: still worth starting.
    expect(recordableWeeks(windows, new Date(lastKickoff4 + LAST_GAME_LENGTH_MS))).toEqual([4, 5])
    // Tuesday: the football is over, so week 4 is no longer offered, but a recording of it still runs.
    const tuesday = new Date(lastKickoff4 + LAST_GAME_LENGTH_MS + 1)
    expect(recordableWeeks(windows, tuesday)).toEqual([5])
    expect(activeRecordingWeek(rec, windows, tuesday)).toEqual({ kind: 'week', week: 4 })
    expect(recordableWeeks(windows, new Date(closes4 + 1))).toEqual([5])
  })

  it('does not offer an NFL week the fantasy league does not play', () => {
    expect(recordableWeeks(windows, T0, 4)).toEqual([4])
    expect(recordableWeeks(windows, T0, 5)).toEqual([4, 5])
    // A league that does not say when it ends hides nothing.
    expect(recordableWeeks(windows, T0, null)).toEqual([4, 5])
  })

  it('reads when a Sleeper league ends from its own playoff settings', () => {
    const six = { playoff_start_week: 15, playoff_team_count: 6 }
    expect(lastLeagueWeek({ ...six, playoff_round_type: 0 })).toBe(17)
    expect(lastLeagueWeek(six)).toBe(17)
    expect(lastLeagueWeek({ playoff_week_start: '15', playoff_teams: '4' })).toBe(16)
    // A two-week final, and two weeks a round.
    expect(lastLeagueWeek({ playoff_start_week: 15, playoff_teams: 6, playoff_round_type: 1 })).toBe(18)
    expect(lastLeagueWeek({ playoff_start_week: 14, playoff_teams: 4, playoff_round_type: 2 })).toBe(17)
    for (const silent of [null, undefined, 'x', [], {}, { playoff_start_week: 15 }, { playoff_teams: 6 }, { playoff_start_week: 0, playoff_teams: 6 }, { playoff_start_week: 15, playoff_teams: 1 }]) {
      expect(lastLeagueWeek(silent), JSON.stringify(silent)).toBeNull()
    }
  })

  it('reads an unreadable switch as off', () => {
    const ok = serializeRecording({ v: 1, leagueId: 'lg-1', fromWeek: 4, toWeek: 5, startedAt: T0.toISOString(), startedByUserId: 'usr-admin' })
    expect(parseRecording(ok)).toMatchObject({ leagueId: 'lg-1', fromWeek: 4, toWeek: 5 })
    for (const bad of [null, '', '{', '{"v":1}', ok.replace('"fromWeek":4', '"fromWeek":9'), ok.replace('"v":1', '"v":2')]) expect(parseRecording(bad)).toBeNull()
  })
})

// ── the job that records ────────────────────────────────────────────────────────────────────

describe('recording a week', () => {
  /** Thursday night of week 4, a game on. */
  const KICKOFF = T('2026-10-02T01:00:00.000Z')
  const goLive = () => {
    state.liveGameIds = ['g-kc-dal']
    state.scores = [...scoresFor(1, 12.5, 8.9, 3), ...scoresFor(2, 6, 4.1)]
    state.games = [...schedule(), liveScore('KC', 'DAL', 14, 7, 'in_progress', '2026-10-02T01:00:00.000Z')]
  }

  it('is OFF by default: one read of the switch, and nothing else is touched', async () => {
    setSource()
    goLive()
    expect(await capture(KICKOFF)).toMatchObject({ status: 'off', week: null })
    expect(prisma.platformConfig.findUnique).toHaveBeenCalledTimes(1)
    for (const untouched of [prisma.league.findUnique, prisma.sportsGame.findMany, prisma.leaguePlayerWeeklyScore.findMany, prisma.demoWeekFrame.findFirst, prisma.demoWeekFrame.create, refreshScores, loadDemoSource]) {
      expect(untouched).not.toHaveBeenCalled()
    }
    expect(frames).toHaveLength(0)
  })

  it('while games are on: refreshes the demo league’s own week first, then stores the league, the names and the moment', async () => {
    setSource()
    setRecording()
    goLive()
    expect(await capture(KICKOFF)).toEqual({ status: 'saved', week: 4, live: true, refreshed: true, baseSaved: true })
    expect(refreshScores).toHaveBeenCalledTimes(1)
    expect(refreshScores).toHaveBeenCalledWith('pid-real-123456', 2026, 4)
    expect(refreshScores.mock.invocationCallOrder[0]!).toBeLessThan(prisma.leaguePlayerWeeklyScore.findMany.mock.invocationCallOrder[0]!)
    expect(rowsOf('base')).toHaveLength(1)
    expect(rowsOf('players')).toHaveLength(1)
    expect(rowsOf('frame')).toHaveLength(1)

    const frame = rowsOf('frame')[0]!.payload as WeekFrame
    expect(teamPointsInFrame(frame, '1')).toBe(21.4)
    expect(frame.games.find((g) => g.home === 'KC')).toMatchObject({ homeScore: 14, awayScore: 7, status: 'in_progress' })
    // The moment itself is name-free. The league snapshot beside it is not, by design.
    for (const real of REAL) expect(JSON.stringify(frame), real).not.toContain(real)
    expect(JSON.stringify(rowsOf('base')[0]!.payload)).toContain('Marcus Delacroix')
    expect(Object.keys(rowsOf('players')[0]!.payload as object).sort()).toEqual(['p11', 'p12', 'p13', 'p21', 'p22', 'p23'])
  })

  it('stores a moment only when something moved, and a fresh league snapshot once a day', async () => {
    setSource()
    setRecording()
    goLive()
    const at = (minutes: number) => new Date(KICKOFF.getTime() + minutes * 60_000)
    expect((await capture(at(0))).status).toBe('saved')
    expect(await capture(at(2))).toMatchObject({ status: 'unchanged', baseSaved: false })
    expect(rowsOf('frame')).toHaveLength(1)

    state.scores = [...scoresFor(1, 18.5, 8.9, 3), ...scoresFor(2, 6, 4.1)]
    expect((await capture(at(4))).status).toBe('saved')
    expect(rowsOf('frame')).toHaveLength(2)
    expect(rowsOf('base')).toHaveLength(1)
    expect(rowsOf('players')).toHaveLength(1)

    expect(await capture(at(24 * 60 + 5))).toMatchObject({ baseSaved: true })
    expect(rowsOf('base')).toHaveLength(2)
  })

  it('in quiet time looks once every half hour, and asks no provider for anything', async () => {
    setSource()
    setRecording()
    const at = (ms: number) => new Date(T0.getTime() + ms)
    expect(await capture(at(0))).toMatchObject({ status: 'saved', live: false, refreshed: false })
    prisma.league.findUnique.mockClear()
    expect((await capture(at(10 * 60_000))).status).toBe('not-due')
    expect((await capture(at(QUIET_FRAME_INTERVAL_MS - 1))).status).toBe('not-due')
    expect(prisma.league.findUnique).not.toHaveBeenCalled()
    expect((await capture(at(QUIET_FRAME_INTERVAL_MS))).status).toBe('unchanged')
    expect(refreshScores).not.toHaveBeenCalled()
  })

  it('does not wait on a refresh that hangs: it records what is already stored', async () => {
    setSource()
    setRecording()
    goLive()
    refreshScores.mockImplementationOnce(() => new Promise(() => {}))
    vi.useFakeTimers()
    const pending = capture(KICKOFF)
    await vi.advanceTimersByTimeAsync(10_001)
    expect(await pending).toMatchObject({ status: 'saved', refreshed: false })
  }, 20_000)

  it('writes only the names it resolved, so an outage is retried instead of naming a player "unlisted" for good', async () => {
    setSource()
    setRecording()
    goLive()
    state.resolvable = new Set()
    await capture(KICKOFF)
    expect(rowsOf('players')).toHaveLength(0)
    expect(rowsOf('frame')).toHaveLength(1)

    state.resolvable = new Set(['p11', 'p12'])
    await capture(new Date(KICKOFF.getTime() + 120_000))
    expect(Object.keys(rowsOf('players')[0]!.payload as object).sort()).toEqual(['p11', 'p12'])

    state.resolvable = null
    await capture(new Date(KICKOFF.getTime() + 240_000))
    const last = rowsOf('players').at(-1)!.payload as Record<string, SourcePlayer>
    expect(Object.keys(last).sort()).toEqual(['p11', 'p12', 'p13', 'p21', 'p22', 'p23'])
    expect(Object.values(last).some((p) => p.name === 'Unlisted player')).toBe(false)
  })

  it('moves on to the next week when one closes, then switches itself off after the last', async () => {
    setSource()
    setRecording()
    expect(await capture(T('2026-10-08T00:00:00.000Z'))).toMatchObject({ status: 'saved', week: 5 })
    expect(config.has(RECORDING_KEY)).toBe(true)

    const { resetDemoFrameCadenceForTests } = await import('@/lib/demo-league/weekTimelineCapture')
    resetDemoFrameCadenceForTests()
    expect(await capture(T('2026-10-20T00:00:00.000Z'))).toMatchObject({ status: 'finished' })
    expect(config.has(RECORDING_KEY)).toBe(false)
    resetDemoFrameCadenceForTests()
    expect((await capture(T('2026-10-20T00:30:00.000Z'))).status).toBe('off')
  })

  it('does NOT switch itself off when the schedule cannot be read', async () => {
    setSource()
    setRecording()
    state.games = []
    expect((await capture(T0)).status).toBe('schedule-unknown')
    expect(config.has(RECORDING_KEY)).toBe(true)
    expect(frames).toHaveLength(0)
  })

  it('records nothing once the demo points at another league, or at one that cannot be recorded', async () => {
    setSource('lg-2')
    setRecording(4, 5, 'lg-1')
    goLive()
    expect((await capture(KICKOFF)).status).toBe('source-changed')

    setSource('lg-1')
    state.league = { ...state.league, platform: 'espn' }
    expect((await capture(KICKOFF)).status).toBe('unsupported')
    expect(frames).toHaveLength(0)
    expect(refreshScores).not.toHaveBeenCalled()
  })

  it('never throws, and logs the kind of failure without a word of the data', async () => {
    setSource()
    setRecording()
    goLive()
    state.frameReadError = new Error('row for Marcus Delacroix <marcus.d@example.test> could not be read')
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await capture(KICKOFF)).status).toBe('error')
    expect(logged).toHaveBeenCalledTimes(1)
    for (const real of REAL) expect(JSON.stringify(logged.mock.calls), real).not.toContain(real)
  })
})

// ── the wall ────────────────────────────────────────────────────────────────────────────────

describe('a recorded moment on its way to a visitor', () => {
  const EARLY = T('2026-10-02T01:00:00.000Z')
  const LATE = T('2026-10-02T02:00:00.000Z')
  /** Two moments of week 4: 21.4–10.1 early, 30.4–10.1 an hour later. */
  const recordTwo = async () => {
    setSource()
    setRecording()
    state.liveGameIds = ['g-kc-dal']
    state.scores = [...scoresFor(1, 12.5, 8.9, 3), ...scoresFor(2, 6, 4.1)]
    await capture(EARLY)
    state.scores = [...scoresFor(1, 21.5, 8.9, 3), ...scoresFor(2, 6, 4.1)]
    await capture(LATE)
    loadDemoSource.mockClear()
  }
  const team1 = (s: SourceSnapshot) => s.weekRows.find((r) => r.week === 4 && r.rosterId === '1')!.pointsFor

  it('reads back as the league at that moment: the newest moment by default, an earlier one when asked', async () => {
    await recordTwo()
    const { readRecordedMoment, listRecordedMoments } = await import('@/lib/demo-league/weekTimelineStore')
    expect(team1((await readRecordedMoment('lg-1', 2026, 4))!.snapshot)).toBe(30.4)
    expect(team1((await readRecordedMoment('lg-1', 2026, 4, new Date(EARLY.getTime() + 60_000)))!.snapshot)).toBe(21.4)
    expect(await listRecordedMoments('lg-1', 2026, 4)).toEqual([EARLY, LATE])
    expect(await readRecordedMoment('lg-1', 2026, 9)).toBeNull()
    expect(await readRecordedMoment('lg-2', 2026, 4)).toBeNull()
    expect(loadDemoSource).not.toHaveBeenCalled()
  })

  it('CONTROL: what the store hands back is the REAL league, names and all', async () => {
    await recordTwo()
    const { readRecordedMoment } = await import('@/lib/demo-league/weekTimelineStore')
    const text = JSON.stringify((await readRecordedMoment('lg-1', 2026, 4))!.snapshot)
    for (const real of REAL) expect(text, real).toContain(real)
  })

  it('leaves the server anonymized exactly like the live demo: no real name, email or id', async () => {
    await recordTwo()
    const { getDemoContextAtRecordedMoment } = await import('@/lib/demo-league/service')
    const ctx = await getDemoContextAtRecordedMoment(2026, 4)
    if (!('view' in ctx)) throw new Error(`unavailable: ${ctx.reason}`)
    const text = JSON.stringify(ctx.view)
    for (const real of REAL) expect(text, real).not.toContain(real)
    // And it IS the recorded moment, not the live league: its score and its lineup are there.
    expect(ctx.view.currentWeek).toBe(4)
    expect(text).toContain('30.4')
    expect(text).toContain('Player p11')
    expect(loadDemoSource).not.toHaveBeenCalled()
  })

  it('is unavailable, never raw, when the week was not recorded or no demo league is set', async () => {
    await recordTwo()
    const { getDemoContextAtRecordedMoment } = await import('@/lib/demo-league/service')
    expect(await getDemoContextAtRecordedMoment(2026, 9)).toEqual({ demo: true, available: false, reason: 'source_missing' })
    config.delete(SOURCE_KEY)
    expect(await getDemoContextAtRecordedMoment(2026, 4)).toEqual({ demo: true, available: false, reason: 'not_configured' })
  })

  /**
   * The modules that hold recorded rows may be imported by exactly these files. A new page, component
   * or route that reaches for them fails here — every import form, not only `from '@/lib/…'`: a
   * census that looked for one form has given the wrong answer in this repo before (CLAUDE.md).
   */
  it('nothing but the wall, the recorder and the admin switch may import the modules that hold recorded rows', () => {
    const root = process.cwd()
    const ALLOWED: Record<string, string[]> = {
      weekTimelineStore: ['app/api/admin/demo-league/route.ts', 'lib/demo-league/service.ts', 'lib/demo-league/weekTimelineCapture.ts'],
      weekTimelineCapture: ['app/api/cron/live-score-tick/route.ts'],
    }
    const SKIP = new Set(['node_modules', '__tests__', 'tests', 'e2e', 'coverage', 'public', 'prisma', 'docs', 'contracts', 'agent-tester'])
    const SOURCE = /\.(tsx?|jsx?|mjs|cjs)$/

    /** Every source file that mentions either module, repo-relative. git's own search when there is a repo (fast), else a walk. */
    const candidates = (): string[] => {
      try {
        const out = execFileSync('git', ['grep', '--untracked', '-l', '-E', 'weekTimeline(Store|Capture)', '--', '.'], { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
        return out.split('\n').map((l) => l.trim()).filter(Boolean)
      } catch (e) {
        // Exit 1 is "no file matched", which is an answer. Anything else: no usable git here, so walk.
        if ((e as { status?: number }).status === 1) return []
      }
      const hits: string[] = []
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entry.name.startsWith('.') || SKIP.has(entry.name)) continue
          const full = path.join(dir, entry.name)
          if (entry.isDirectory()) walk(full)
          else if (SOURCE.test(entry.name) && /weekTimeline(Store|Capture)/.test(fs.readFileSync(full, 'utf8'))) hits.push(path.relative(root, full).split(path.sep).join('/'))
        }
      }
      walk(root)
      return hits
    }

    const found: Record<string, string[]> = { weekTimelineStore: [], weekTimelineCapture: [] }
    for (const rel of candidates()) {
      if (!SOURCE.test(rel) || rel.split('/').some((part) => part.startsWith('.') || SKIP.has(part))) continue
      const text = fs.readFileSync(path.join(root, rel), 'utf8')
      for (const mod of Object.keys(found)) {
        // `…/weekTimelineStore'` in a static, dynamic or require import, relative or aliased.
        if (new RegExp(`['"\`][^'"\`]*/${mod}(\\.ts)?['"\`]`).test(text) && !rel.endsWith(`/${mod}.ts`)) found[mod]!.push(rel)
      }
    }
    // The scan sees every allowed importer (so it CAN see an import), and nothing else imports them.
    expect(found.weekTimelineStore!.sort()).toEqual(ALLOWED.weekTimelineStore)
    expect(found.weekTimelineCapture!.sort()).toEqual(ALLOWED.weekTimelineCapture)

    // The admin route may switch recording on and off and count rows. It may not read one.
    const adminRoute = fs.readFileSync(path.join(root, 'app/api/admin/demo-league/route.ts'), 'utf8')
    for (const reader of ['readRecordedMoment', 'readRecordedWeek', 'listRecordedMoments', 'latestPlayerDirectory', 'momentToSnapshot']) expect(adminRoute, reader).not.toContain(reader)
    // And the service hands a recorded snapshot to the wall, and to nothing else.
    const service = fs.readFileSync(path.join(root, 'lib/demo-league/service.ts'), 'utf8')
    expect(service.match(/moment\.snapshot/g)).toEqual(['moment.snapshot'])
    expect(service).toMatch(/getDemoContextForSnapshot\(cfg\.leagueId, moment\.snapshot, moment\.capturedAt\)/)
  }, 120_000)
})

// ── the admin switch ────────────────────────────────────────────────────────────────────────

describe('/api/admin/demo-league — recording', () => {
  const req = (method: string, body?: unknown) =>
    new Request('http://localhost/api/admin/demo-league', { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json' } })
  const route = () => import('@/app/api/admin/demo-league/route')
  type Overview = { recording: { recording: { fromWeek: number; toWeek: number } | null; recorded: Array<{ week: number; moments: number }>; recordableWeeks: number[]; supported: boolean } | null }
  const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: T0 })
  })

  it('refuses a non-admin, a password-only session, and an admin who does not commission the league', async () => {
    setSource()
    const { POST } = await route()
    const start = () => POST(req('POST', { record: { fromWeek: 4, toWeek: 5 } }))
    state.admin.status = 'none'
    expect((await start()).status).toBe(401)
    state.admin = { status: 'admin', user: {} }
    const passwordOnly = await start()
    expect(passwordOnly.status).toBe(403)
    // It says what is missing (an account), where it used to say "not only the admin password".
    expect(await errorOf(passwordOnly)).toMatch(/not signed in to an AllFantasy account/)
    state.admin = { status: 'admin', user: { id: 'usr-admin', email: 'owner@example.test' } }
    state.role = 'member'
    const refused = await start()
    expect(refused.status).toBe(403)
    expect(await errorOf(refused)).toBe('You can only record a league you commission.')
    expect(canCommissionerAct).toHaveBeenCalledWith('lg-1', 'usr-admin', 'view')
    expect(config.has(RECORDING_KEY)).toBe(false)
  })

  it('switches recording on for weeks still to be played, and reports it without a row or a name', async () => {
    setSource()
    const { POST } = await route()
    const res = await POST(req('POST', { record: { fromWeek: 4, toWeek: 5 } }))
    expect(res.status).toBe(200)
    const body = (await res.json()) as Overview
    expect(body.recording).toMatchObject({ recording: { fromWeek: 4, toWeek: 5 }, recordableWeeks: [4, 5], supported: true, recorded: [] })
    expect(parseRecording(config.get(RECORDING_KEY))).toMatchObject({ leagueId: 'lg-1', fromWeek: 4, toWeek: 5, startedByUserId: 'usr-admin' })
    expect(JSON.stringify(body.recording)).not.toContain('usr-admin')
  })

  it('refuses a week that is over, a league that cannot be recorded, and a request that names no weeks', async () => {
    const { POST } = await route()
    expect((await POST(req('POST', { record: { fromWeek: 4, toWeek: 5 } }))).status).toBe(409) // no source yet
    setSource()
    const over = await POST(req('POST', { record: { fromWeek: 3, toWeek: 4 } }))
    expect(over.status).toBe(409)
    expect(await errorOf(over)).toContain('Weeks that can still be recorded: 4, 5')
    for (const bad of [{}, { fromWeek: 5, toWeek: 4 }, { fromWeek: '4', toWeek: 5 }, { fromWeek: 4.5, toWeek: 5 }]) {
      expect((await POST(req('POST', { record: bad }))).status, JSON.stringify(bad)).toBe(400)
    }
    state.league = { ...state.league, platform: 'espn' }
    const espn = await POST(req('POST', { record: { fromWeek: 4, toWeek: 5 } }))
    expect(espn.status).toBe(409)
    expect(await errorOf(espn)).toContain('Sleeper NFL')
    expect(config.has(RECORDING_KEY)).toBe(false)
  })

  it('neither offers nor accepts a week after the league’s own season', async () => {
    setSource()
    const before = state.league
    state.league = { ...before, settings: { playoff_start_week: 4, playoff_teams: 2, playoff_round_type: 0 } } // ends in week 4
    try {
      const { POST, GET } = await route()
      expect(((await (await GET()).json()) as Overview).recording?.recordableWeeks).toEqual([4])
      const refused = await POST(req('POST', { record: { fromWeek: 4, toWeek: 5 } }))
      expect(refused.status).toBe(409)
      expect(await errorOf(refused)).toMatch(/part of this league’s season.*Weeks that can still be recorded: 4\./)
      expect(config.has(RECORDING_KEY)).toBe(false)
      expect((await POST(req('POST', { record: { fromWeek: 4, toWeek: 4 } }))).status).toBe(200)
    } finally {
      state.league = before
    }
  })

  it('stops on request and keeps what was recorded, which the screen lists as counts', async () => {
    setSource()
    setRecording()
    await capture(T0)
    const { POST, GET } = await route()
    const res = await POST(req('POST', { record: null }))
    expect(res.status).toBe(200)
    expect(config.has(RECORDING_KEY)).toBe(false)
    expect(rowsOf('frame')).toHaveLength(1)
    const body = (await (await GET()).json()) as Overview
    expect(body.recording).toMatchObject({ recording: null, recorded: [{ week: 4, moments: 1 }] })
    for (const real of REAL.filter((r) => r !== 'Real League')) expect(JSON.stringify(body), real).not.toContain(real)
  })

  it('stops when the source league changes or the demo is turned off, and leaves the freeze switch as it was', async () => {
    setSource()
    const { POST, PUT, DELETE } = await route()
    await POST(req('POST', { record: { fromWeek: 4, toWeek: 5 } }))
    expect(config.has(RECORDING_KEY)).toBe(true)
    expect((await PUT(req('PUT', { leagueId: 'lg-2' }))).status).toBe(200)
    expect(config.has(RECORDING_KEY)).toBe(false)

    await POST(req('POST', { record: { fromWeek: 4, toWeek: 5 } }))
    expect(config.has(RECORDING_KEY)).toBe(true)
    // A freeze request is still a freeze request: it does not touch the recording.
    expect((await POST(req('POST', { week: 2 }))).status).toBe(200)
    expect(config.has(RECORDING_KEY)).toBe(true)
    expect((await DELETE()).status).toBe(200)
    expect(config.has(RECORDING_KEY)).toBe(false)
  })
})
