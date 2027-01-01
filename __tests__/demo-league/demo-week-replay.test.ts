// @vitest-environment node
/**
 * The replay of a recorded demo week: a visitor presses play on the demo home and watches the week's
 * real scores arrive on the scoreboard.
 *
 * Five things are pinned here:
 *   - what a replay IS (the moments a team score moved, cut to a budget, in game windows, with a
 *     rule-made line for a lead change or a big play), and that it holds no id or name of the league;
 *   - how the page plays one (positions, the scoreboard at each, the clock, the key-moment line);
 *   - THE WALL: the replay is prepared from the recorded week through the same anonymizer and leak
 *     check as every other demo response, stored as exactly the text that passed, and nothing is
 *     stored when the check refuses;
 *   - the switch: freezing the demo on a recorded week turns its replay on, and leaving that week
 *     turns it off;
 *   - who may import what.
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SourcePlayer, SourceSnapshot } from '@/lib/demo-league/source'
import type { LeagueScoreboard } from '@/lib/core-app/leagueScoreboard'
import type { DemoReplay } from '@/lib/demo-league/types'
import type { PlayerDirectory, WeekFrame } from '@/lib/demo-league/weekTimeline'

const T = (iso: string) => new Date(iso)
/** Tuesday after week 4: every game is over. */
const NOW = T('2026-10-06T15:00:00.000Z')

type FrameRow = { id: number; leagueId: string; season: number; week: number; kind: string; capturedAt: Date; contentHash: string; payload: unknown }

const config = new Map<string, string>()
const frames: FrameRow[] = []
const state = {
  admin: { status: 'admin' as 'admin' | 'none', user: { id: 'usr-admin', email: 'owner@example.test' } as { id?: string; email?: string } },
  /** The AllFantasy account signed in to the same browser, as `getAppSessionAdminCandidate` reports it. */
  account: { status: 'unauthenticated', source: 'none' } as { status: 'admin' | 'forbidden' | 'unauthenticated'; source: string; user?: { id?: string; email?: string } },
  role: 'commissioner',
  live: {} as Record<string, SourceSnapshot | null>,
  /** Make the frames table throw, to see what a failure does. */
  frameReadError: null as Error | null,
}

type Where = { leagueId?: string; season?: number; week?: number; kind?: string; capturedAt?: { lte?: Date } }
const framesFor = (where: Where, dir: 'asc' | 'desc' = 'asc') => {
  if (state.frameReadError) throw state.frameReadError
  const rows = frames
    .filter((r) =>
      (where.leagueId === undefined || r.leagueId === where.leagueId) &&
      (where.season === undefined || r.season === where.season) &&
      (where.week === undefined || r.week === where.week) &&
      (where.kind === undefined || r.kind === where.kind) &&
      (!where.capturedAt?.lte || r.capturedAt.getTime() <= where.capturedAt.lte.getTime()),
    )
    .sort((a, b) => a.capturedAt.getTime() - b.capturedAt.getTime() || a.id - b.id)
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
      const row = { ...data, id: frames.length + 1, payload: JSON.parse(JSON.stringify(data.payload)) }
      frames.push(row)
      return row
    }),
    groupBy: vi.fn(async () => []),
  },
  sportsGame: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []) },
  league: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({ id: where.id, name: 'Real League', platform: 'sleeper', platformLeagueId: 'pid-real-123456', sport: 'NFL', season: 2026 })) },
  $executeRaw: vi.fn(async () => 0),
  $transaction: vi.fn(async (fn: (t: unknown) => unknown): Promise<unknown> => fn(prisma)),
}

const loadDemoSource = vi.fn(async (leagueId: string) => state.live[leagueId] ?? null)
const canCommissionerAct = vi.fn(async (_leagueId: string, _userId: string, _need: string) => state.role === 'commissioner')

vi.mock('@/lib/prisma', () => ({ prisma }))
vi.mock('@/lib/demo-league/source', () => ({ loadDemoSource, resolvePlayers: vi.fn(async () => new Map()) }))
vi.mock('@/lib/core-app/finishedNflWeeks', () => ({
  finishedWeekKey: (season: number, week: number) => `${season}:${week}`,
  loadFinishedNflWeeks: vi.fn(async () => new Set<string>()),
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

import { buildDemoLeagueView, seatOfRoster } from '@/lib/demo-league/view'
import { freezeSnapshotAtWeek } from '@/lib/demo-league/freezeWeek'
import { demoLeagueHome } from '@/lib/demo-league/coreHome'
import { NOTE_HOLD_MS, REPLAY_MAX_STEPS, REPLAY_MIN_STEPS, buildWeekReplay, spaceNotes, type RecordedFrame, windowLabel } from '@/lib/demo-league/weekReplay'
import {
  clampPosition,
  noteAt,
  noteText,
  stepMsFor,
  parseDemoReplay,
  replayClock,
  replaySeconds,
  replayStepMs,
  scoreboardAt,
  secondsFor,
  windowAt,
  windowStart,
} from '@/lib/demo-league/replayPlayback'

const SOURCE_KEY = 'demo_league.source.v1'
const FROZEN_KEY = 'demo_league.frozen.v1'
const REPLAY_KEY = 'demo_league.replay.v1'
const ALIAS_KEY = 'demo_league.aliases.v1.lg-1'
/** Identifiers of the real league. None may be in a replay. */
const REAL = ['Gridiron Goblins HQ', 'Marcus Delacroix', 'Real League', 'marcus.d@example.test', 'usr-real-1', 'pid-real-123456', 'team-key-']

// ── a recorded week ─────────────────────────────────────────────────────────────────────────

/** Week 4 of 2026, US Eastern: Thursday night, Sunday 9:30 AM, 1:00, 4:05, 4:25 and 8:20 PM, Monday night. */
const KICKOFFS = [
  '2026-10-02T00:15:00.000Z', '2026-10-04T13:30:00.000Z', '2026-10-04T17:00:00.000Z', '2026-10-04T20:05:00.000Z',
  '2026-10-04T20:25:00.000Z', '2026-10-05T00:20:00.000Z', '2026-10-06T00:15:00.000Z',
]

type Play = [at: string, playerId: string, add: number]
type TeamDef = { rosterId: string; matchupId: number | null; players: string[] }

/** One frame per play, each holding every starter's running total, as the recorder stores a moment. */
function framesOf(teams: TeamDef[], plays: Play[], kickoffs: string[] = KICKOFFS): RecordedFrame[] {
  const totals = new Map<string, number>()
  return plays.map(([at, playerId, add], i) => {
    totals.set(playerId, Math.round(((totals.get(playerId) ?? 0) + add) * 100) / 100)
    const frame: WeekFrame = {
      v: 1,
      final: i === plays.length - 1,
      teams: teams.map((t) => ({ rosterId: t.rosterId, matchupId: t.matchupId, pointsFor: 0 })),
      // A lineup appears once one of its players has scored; until then the team is only in `teams`.
      rosters: teams
        .filter((t) => t.players.some((p) => totals.has(p)))
        .map((t) => ({ rosterId: t.rosterId, starters: t.players.map((p): [string, number] => [p, totals.get(p) ?? 0]), bench: [] })),
      games: kickoffs.map((k, g) => ({ home: `H${g}`, away: `A${g}`, startTime: k, status: 'scheduled', homeScore: null, awayScore: null })),
    }
    return { capturedAt: T(at), frame }
  })
}

const teamsOf = (ids: [string, string, string, string]): TeamDef[] =>
  ids.map((rosterId, i) => ({ rosterId, matchupId: i < 2 ? 1 : 2, players: [`p${i + 1}1`, `p${i + 1}2`] }))

/**
 * Fourteen plays across four windows. Team 1 plays team 2, team 3 plays team 4.
 * Final: team 1 19.1, team 2 22.9, team 3 12.1, team 4 13.2.
 */
const PLAYS: Play[] = [
  ['2026-10-02T00:30:00.000Z', 'p11', 7],     //  1  T1 7.0
  ['2026-10-02T00:50:00.000Z', 'p21', 3],     //  2  T2 3.0
  ['2026-10-02T01:20:00.000Z', 'p22', 6.5],   //  3  T2 9.5, takes the lead by 2.5
  ['2026-10-04T17:10:00.000Z', 'p31', 4],     //  4  T3 4.0
  ['2026-10-04T17:30:00.000Z', 'p41', 9],     //  5  T4 9.0, takes the lead by 5.0
  ['2026-10-04T17:50:00.000Z', 'p12', 8.2],   //  6  T1 15.2, takes the lead by 5.7
  ['2026-10-04T18:14:00.000Z', 'p32', 2.1],   //  7  T3 6.1
  ['2026-10-04T18:30:00.000Z', 'p21', 1.4],   //  8  T2 10.9
  ['2026-10-04T20:40:00.000Z', 'p31', 6],     //  9  T3 12.1, takes the lead by 3.1
  ['2026-10-04T21:00:00.000Z', 'p42', 2.3],   // 10  T4 11.3
  ['2026-10-04T21:30:00.000Z', 'p11', 3.3],   // 11  T1 18.5
  ['2026-10-06T00:40:00.000Z', 'p22', 12],    // 12  T2 22.9, takes the lead by 4.4
  ['2026-10-06T01:10:00.000Z', 'p41', 1.9],   // 13  T4 13.2, takes the lead by 1.1 on a small gain
  ['2026-10-06T02:00:00.000Z', 'p12', 0.6],   // 14  T1 19.1
]
const FINAL = { 1: 19.1, 2: 22.9, 3: 12.1, 4: 13.2 } as const

const PLAYER_IDS = ['p11', 'p12', 'p21', 'p22', 'p31', 'p32', 'p41', 'p42']
const player = (id: string, name = `Player ${id}`): SourcePlayer => ({ name, position: 'RB', team: 'KC', headshotUrl: null })
const directory = (over: Record<string, string> = {}): PlayerDirectory => Object.fromEntries(PLAYER_IDS.map((id) => [id, player(id, over[id])]))

// The builder's own tests use roster ids that could not be mistaken for a score or a seat.
const RIDS: [string, string, string, string] = ['RID-ALPHA', 'RID-BRAVO', 'RID-CHARLIE', 'RID-DELTA']
/** Seats deliberately out of roster order: ALPHA sits in seat 3, BRAVO 1, CHARLIE 4, DELTA 2. */
const SEATS: Record<string, number> = { 'RID-ALPHA': 3, 'RID-BRAVO': 1, 'RID-CHARLIE': 4, 'RID-DELTA': 2 }
const seatOf = (rosterId: string): number | null => SEATS[rosterId] ?? null
/** Keeps every key moment (`noteHoldMs: 0`), so a test about what a moment SAYS is not about which ones are kept. */
const build = (plays: Play[] = PLAYS, over: Partial<Parameters<typeof buildWeekReplay>[0]> = {}) =>
  buildWeekReplay({ season: 2026, week: 4, frames: framesOf(teamsOf(RIDS), plays), players: directory(), seatOf, noteHoldMs: 0, ...over })

/** Plays that each move one team by a little: `count` score changes starting at `from`, five seconds apart. */
const manyPlays = (from: string, count: number, playerId: string): Play[] =>
  Array.from({ length: count }, (_, i): Play => [new Date(T(from).getTime() + i * 5_000).toISOString(), playerId, 0.1])

// ── the league the week belongs to ──────────────────────────────────────────────────────────

/**
 * Four teams. Weeks 1–3 are played. `week4` gives week 4 its scores (it is 0–0 when omitted), and
 * week 5 is always still to play.
 */
function source(leagueId = 'lg-1', week4: Record<number, number> | null = null): SourceSnapshot {
  const teams = [1, 2, 3, 4].map((n) => ({
    key: `team-key-${n}`, externalId: String(n), ownerName: n === 1 ? 'Marcus Delacroix' : `Owner Person ${n}`,
    teamName: n === 1 ? 'Gridiron Goblins HQ' : `Real Team Name ${n}`, avatarUrl: null,
    platformUserId: null as string | null, claimedByUserId: n === 1 ? 'usr-real-1' : null, wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0,
    currentRank: null, isOrphan: false,
  }))
  const weekRows: SourceSnapshot['weekRows'] = []
  const game = (week: number, a: number, b: number, pa: number, pb: number, matchupId: number) => {
    weekRows.push({ seasonYear: 2026, week, rosterId: String(a), matchupId, pointsFor: pa, pointsAgainst: pb, win: pa > pb ? 1 : 0 })
    weekRows.push({ seasonYear: 2026, week, rosterId: String(b), matchupId, pointsFor: pb, pointsAgainst: pa, win: pb > pa ? 1 : 0 })
  }
  for (const w of [1, 2, 3]) { game(w, 1, 2, 130, 110, 1); game(w, 3, 4, 125, 100, 2) }
  game(4, 1, 2, week4?.[1] ?? 0, week4?.[2] ?? 0, 1); game(4, 3, 4, week4?.[3] ?? 0, week4?.[4] ?? 0, 2)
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
    rosters: teams.map((t, i) => ({ teamKey: t.key, starters: [stored(`Stored Starter ${i + 1}A`), stored(`Stored Starter ${i + 1}B`)], bench: [], emptyStarterSlots: 0 })),
    trades: [],
    openAlertHeadlines: [],
    tradeCountThisSeason: 0,
  } as unknown as SourceSnapshot
}

const setSource = (leagueId = 'lg-1') => config.set(SOURCE_KEY, JSON.stringify({ leagueId, setByUserId: 'usr-admin', setAt: '2026-09-01T00:00:00.000Z' }))
/** Real team → alias index, out of order: team 1 sits in seat 3, team 2 in seat 1, team 3 in seat 4, team 4 in seat 2. */
const setAliases = () => config.set(ALIAS_KEY, JSON.stringify({ next: 4, teams: { 'team-key-1': 2, 'team-key-2': 0, 'team-key-3': 3, 'team-key-4': 1 } }))

/** Write a recorded week into the frames table the way the recorder does: the league, the names, the moments. */
async function record(plays: Play[] = PLAYS, opts: { week?: number; leagueId?: string; base?: SourceSnapshot; players?: PlayerDirectory } = {}) {
  const { saveRow, basePayload } = await import('@/lib/demo-league/weekTimelineStore')
  const ref = { leagueId: opts.leagueId ?? 'lg-1', season: 2026, week: opts.week ?? 4 }
  const at = T('2026-10-01T12:00:00.000Z')
  await saveRow(ref, 'base', at, basePayload(ref, opts.base ?? source(ref.leagueId), at, 'usr-admin'))
  await saveRow(ref, 'players', at, opts.players ?? directory())
  for (const f of framesOf(teamsOf(['1', '2', '3', '4']), plays)) await saveRow(ref, 'frame', f.capturedAt, f.frame)
}

const service = () => import('@/lib/demo-league/service')
const storedText = () => config.get(REPLAY_KEY) ?? null
const storedReplay = async (): Promise<DemoReplay | null> => (await import('@/lib/demo-league/replayStore')).parseStoredReplay(storedText())?.replay ?? null

beforeEach(async () => {
  config.clear()
  frames.length = 0
  state.admin = { status: 'admin', user: { id: 'usr-admin', email: 'owner@example.test' } }
  state.role = 'commissioner'
  state.live = { 'lg-1': source('lg-1', FINAL), 'lg-2': source('lg-2', FINAL) }
  state.frameReadError = null
  vi.clearAllMocks()
  delete process.env.DEMO_LEAGUE_ADMIN_EMAILS
  ;(await service()).resetDemoCache()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// ── what a replay is ────────────────────────────────────────────────────────────────────────

describe('a replay, built from a recorded week', () => {
  it('names a window by the day and part of the day it kicked off, US Eastern', () => {
    expect(KICKOFFS.map((k) => windowLabel(Date.parse(k)))).toEqual(['Thu night', 'Sun early', 'Sun early', 'Sun late', 'Sun late', 'Sun night', 'Mon night'])
  })

  it('is the moments a team score moved, in order, however the frames arrive and however many showed no change', () => {
    const moved = framesOf(teamsOf(RIDS), PLAYS)
    // Three more frames in which nothing moved (an injury report, a game going final), and the lot out of order.
    const quiet = [5, 5, 13].map((i, n) => ({ capturedAt: new Date(moved[i]!.capturedAt.getTime() + (n + 1) * 1000), frame: moved[i]!.frame }))
    const replay = buildWeekReplay({ season: 2026, week: 4, frames: [...quiet, ...moved].reverse(), players: directory(), seatOf })!
    expect(replay.steps).toHaveLength(PLAYS.length)
    expect(replay.steps.map((s) => s.t)).toEqual(PLAYS.map(([at]) => Date.parse(at)))
    // Seats 1, 2, 3, 4 are BRAVO (team 2), DELTA (team 4), ALPHA (team 1), CHARLIE (team 3).
    expect(replay.slots).toEqual([1, 2, 3, 4])
    expect(replay.steps[0]!.points).toEqual([0, 0, 7, 0])
    expect(replay.steps[5]!.points).toEqual([9.5, 9, 15.2, 4])
    expect(replay.steps.at(-1)!.points).toEqual([FINAL[2], FINAL[4], FINAL[1], FINAL[3]])
    expect(replay).toMatchObject({ v: 1, season: 2026, week: 4 })
  })

  it('opens a window per set of kickoffs: the 4:05 and 4:25 games are one, and a window nothing scored in is left out', () => {
    const replay = build()!
    // Sunday 9:30 AM and 1:00 PM are both "Sun early"; nothing was scored in "Sun night".
    expect(replay.windows).toEqual([
      { label: 'Thu night', from: 0 },
      { label: 'Sun early', from: 3 },
      { label: 'Sun late', from: 8 },
      { label: 'Mon night', from: 11 },
    ])
    // A score during the Sunday 9:30 AM game and the scores of the 1:00 PM games are ONE "Sun early"
    // window, not two with the same name.
    const morning: Play[] = [...PLAYS.slice(0, 3), ['2026-10-04T14:00:00.000Z', 'p32', 1], ...PLAYS.slice(3)]
    expect(build(morning)!.windows).toEqual([
      { label: 'Thu night', from: 0 },
      { label: 'Sun early', from: 3 },
      { label: 'Sun late', from: 9 },
      { label: 'Mon night', from: 12 },
    ])
    // Kickoffs 40 minutes apart are one window even when the clock puts them either side of a label:
    // 6:30 PM is "late" and 7:10 PM is "night", and everything after belongs to the one that opened first.
    const straddling = framesOf(teamsOf(RIDS), PLAYS, ['2026-10-02T00:15:00.000Z', '2026-10-04T22:30:00.000Z', '2026-10-04T23:10:00.000Z'])
    expect(buildWeekReplay({ season: 2026, week: 4, frames: straddling, players: directory(), seatOf })!.windows).toEqual([
      { label: 'Thu night', from: 0 },
      { label: 'Sun late', from: 11 },
    ])
  })

  it('still plays a week whose schedule could not be read, as one window', () => {
    const frames = framesOf(teamsOf(RIDS), PLAYS, [])
    expect(buildWeekReplay({ season: 2026, week: 4, frames, players: directory(), seatOf })!.windows).toEqual([{ label: 'Games', from: 0 }])
  })

  it('cuts a long week down to the budget, each window keeping its share and ending on its own last score', () => {
    const plays = [
      ...manyPlays('2026-10-02T00:30:00.000Z', 100, 'p11'),
      ...manyPlays('2026-10-04T17:10:00.000Z', 500, 'p21'),
      ...manyPlays('2026-10-06T00:40:00.000Z', 100, 'p31'),
    ]
    const replay = build(plays)!
    expect(replay.steps.length).toBeLessThanOrEqual(REPLAY_MAX_STEPS)
    expect(replay.steps.length).toBeGreaterThan(200)
    expect(replay.windows).toEqual([{ label: 'Thu night', from: 0 }, { label: 'Sun early', from: 34 }, { label: 'Mon night', from: 205 }])
    // Seat 3 is team 1 (p11), seat 1 team 2 (p21), seat 4 team 3 (p31).
    expect(replay.steps[33]!.points).toEqual([0, 0, 10, 0])
    expect(replay.steps[204]!.points).toEqual([50, 0, 10, 0])
    expect(replay.steps.at(-1)!.points).toEqual([50, 0, 10, 10])
    expect(replay.steps.every((s, i) => i === 0 || s.t > replay.steps[i - 1]!.t)).toBe(true)
  })

  it('never goes over the budget, even when small windows each keep their one step', () => {
    // Four windows of one score change and one of two thousand: a share each would be 243.
    const plays: Play[] = [
      ['2026-10-02T00:30:00.000Z', 'p11', 1],
      ['2026-10-04T14:00:00.000Z', 'p31', 1],
      ['2026-10-04T20:40:00.000Z', 'p41', 1],
      ['2026-10-05T00:40:00.000Z', 'p12', 1],
      ...manyPlays('2026-10-06T00:40:00.000Z', 2000, 'p21'),
    ]
    const replay = build(plays)!
    expect(replay.steps).toHaveLength(REPLAY_MAX_STEPS)
    expect(replay.windows.map((w) => w.label)).toEqual(['Thu night', 'Sun early', 'Sun late', 'Sun night', 'Mon night'])
    expect(replay.steps.at(-1)!.points).toEqual([200, 1, 2, 1])
  })

  it('is no replay at all when there is too little to play, or fewer than two teams the demo shows', () => {
    expect(build(PLAYS.slice(0, REPLAY_MIN_STEPS - 1))).toBeNull()
    expect(build(PLAYS.slice(0, REPLAY_MIN_STEPS))).not.toBeNull()
    expect(build(PLAYS, { frames: [] })).toBeNull()
    // One team with plenty of score changes is still not a scoreboard.
    const oneTeam = [...PLAYS, ...manyPlays('2026-10-06T02:10:00.000Z', 20, 'p11')]
    expect(build(oneTeam, { seatOf: (id) => (id === 'RID-ALPHA' ? 1 : null) })).toBeNull()
    expect(build(oneTeam)).not.toBeNull()
  })

  it('leaves out a team the demo has no seat for', () => {
    // Three more plays for team 1: without team 4's own plays the week would be too short to replay.
    const plays = [...PLAYS, ...manyPlays('2026-10-06T02:10:00.000Z', 3, 'p11')]
    const replay = build(plays, { seatOf: (id) => (id === 'RID-DELTA' ? null : seatOf(id)) })!
    expect(replay.slots).toEqual([1, 3, 4])
    expect(replay.steps).toHaveLength(plays.length - 3)
    expect(replay.steps.at(-1)!.points).toEqual([FINAL[2], 19.4, FINAL[3]])
    // Team 3's opponent is gone, so nothing can change hands in that game.
    expect(replay.steps.filter((s) => s.note?.kind === 'lead').every((s) => s.note!.slot !== 4)).toBe(true)
  })

  it('says when a lead changed hands: who took it, by how much, and the player behind it when one was', () => {
    const notes = build()!.steps.map((s) => s.note ?? null)
    // Play 3: team 2 (seat 1) goes from 3.0 to 9.5 against team 1's 7.0.
    expect(notes[2]).toEqual({ kind: 'lead', slot: 1, up: 2.5, player: 'Player p22', added: 6.5 })
    expect(notes[4]).toEqual({ kind: 'lead', slot: 2, up: 5, player: 'Player p41', added: 9 })
    expect(notes[5]).toEqual({ kind: 'lead', slot: 3, up: 5.7, player: 'Player p12', added: 8.2 })
    expect(notes[11]).toEqual({ kind: 'lead', slot: 1, up: 4.4, player: 'Player p22', added: 12 })
    // Play 13: team 4 edges ahead on 1.9, too little to credit one player with.
    expect(notes[12]).toEqual({ kind: 'lead', slot: 2, up: 1.1 })
  })

  it('gives one big play a line, and nothing to a small gain or to the first moment', () => {
    const plays: Play[] = [
      ['2026-10-02T00:30:00.000Z', 'p11', 9],   // the first moment: nothing to compare it with
      ['2026-10-02T00:40:00.000Z', 'p12', 10],  // a long touchdown: a line
      ['2026-10-02T00:50:00.000Z', 'p12', 9.9], // just short of that: none
      ...manyPlays('2026-10-02T01:00:00.000Z', 10, 'p31'),
    ]
    const notes = build(plays)!.steps.map((s) => s.note ?? null)
    expect(notes[0]).toBeNull()
    expect(notes[1]).toEqual({ kind: 'play', slot: 3, player: 'Player p12', added: 10 })
    expect(notes[2]).toBeNull()
    expect(notes.slice(3).every((n) => n === null)).toBe(true)
  })

  it('names no player it has no name for', () => {
    const { p22: _gone, p12: _alsoGone, ...known } = directory()
    const notes = build(PLAYS, { players: known })!.steps.map((s) => s.note ?? null)
    expect(notes[2]).toEqual({ kind: 'lead', slot: 1, up: 2.5 })
    const plays: Play[] = [['2026-10-02T00:30:00.000Z', 'p31', 1], ['2026-10-02T00:40:00.000Z', 'p12', 12], ...manyPlays('2026-10-02T01:00:00.000Z', 10, 'p31')]
    // CONTROL: with his name known, the same play has a line.
    expect(build(plays)!.steps[1]!.note).toMatchObject({ kind: 'play', player: 'Player p12' })
    expect(build(plays, { players: known })!.steps[1]!.note).toBeUndefined()
  })

  it('names its windows by the kickoffs it is given: a game that was moved is not under its old slot', () => {
    // The frames were recorded with Monday's game at its old kickoff, Saturday night.
    const recorded = framesOf(teamsOf(RIDS), PLAYS, ['2026-10-02T00:15:00.000Z', '2026-10-04T00:00:00.000Z', '2026-10-04T17:00:00.000Z', '2026-10-04T20:25:00.000Z'])
    const now = ['2026-10-02T00:15:00.000Z', '2026-10-04T17:00:00.000Z', '2026-10-04T20:25:00.000Z', '2026-10-06T00:15:00.000Z'].map((k) => Date.parse(k))
    const labels = (kickoffs?: number[]) => build(PLAYS, { frames: recorded, kickoffs })!.windows.map((w) => w.label)
    expect(labels(now)).toEqual(['Thu night', 'Sun early', 'Sun late', 'Mon night'])
    // CONTROL: on the recorded kickoffs, Monday's scores sit under "Sun late". So they do when the schedule has nothing to say.
    expect(labels()).toEqual(['Thu night', 'Sun early', 'Sun late'])
    expect(labels([])).toEqual(labels())
  })

  it('holds seats, scores, times and player names: no roster id, player id or matchup number', () => {
    const replay = build()!
    expect(Object.keys(replay).sort()).toEqual(['season', 'slots', 'steps', 'v', 'week', 'windows'])
    for (const s of replay.steps) expect(Object.keys(s).filter((k) => k !== 'note').sort()).toEqual(['points', 't'])
    for (const w of replay.windows) expect(Object.keys(w).sort()).toEqual(['from', 'label'])
    const text = JSON.stringify(replay)
    for (const id of [...RIDS, 'RID-', 'matchup', 'roster']) expect(text, id).not.toContain(id)
    for (const id of PLAYER_IDS) expect(text.replaceAll(`Player ${id}`, ''), id).not.toContain(id)
    // CONTROL: the frames it was built from are full of them.
    expect(JSON.stringify(framesOf(teamsOf(RIDS), PLAYS))).toContain('RID-ALPHA')
  })
})

describe('key moments a visitor has time to read', () => {
  type Step = DemoReplay['steps'][number]
  /** 240 steps play at 313 ms each, so two seconds is seven of them. */
  const STEPS = 240
  const GAP = 7
  const steps = (notes: Record<number, Step['note']>): Step[] =>
    Array.from({ length: STEPS }, (_, i) => (notes[i] ? { t: i, points: [i, 0], note: notes[i] } : { t: i, points: [i, 0] }))
  const lead = (up: number): Step['note'] => ({ kind: 'lead', slot: 1, up })
  const play = (added: number): Step['note'] => ({ kind: 'play', slot: 2, player: 'Player p11', added })
  const keptAt = (notes: Record<number, Step['note']>) => spaceNotes(steps(notes), NOTE_HOLD_MS).flatMap((s, i) => (s.note ? [i] : []))

  it('leaves two seconds between any two, and before the end of the week', () => {
    expect(Math.ceil(NOTE_HOLD_MS / stepMsFor(STEPS))).toBe(GAP)
    // A crowded week: a moment on every other step.
    const crowded = Object.fromEntries(Array.from({ length: STEPS / 2 }, (_, k) => [k * 2, k % 5 === 0 ? lead(k) : play(10 + (k % 9))]))
    const kept = keptAt(crowded)
    expect(kept.length).toBeGreaterThan(20)
    kept.forEach((at, k) => expect((kept[k + 1] ?? STEPS - 1) - at, `moment at ${at}`).toBeGreaterThanOrEqual(GAP))
  })

  it('keeps a lead change over a bigger play beside it, and the last of two lead changes', () => {
    expect(keptAt({ 50: lead(1), 53: play(30) })).toEqual([50])
    expect(keptAt({ 50: lead(9), 53: lead(1) })).toEqual([53])
    expect(keptAt({ 50: lead(9), 57: lead(1) })).toEqual([50, 57])
  })

  it('keeps the biggest of the plays that crowd each other', () => {
    expect(keptAt({ 50: play(11), 53: play(21), 56: play(12), 90: play(10) })).toEqual([53, 90])
  })

  it('drops only the line: every score is still there', () => {
    const before = steps({ 50: play(11), 53: play(21) })
    const after = spaceNotes(before, NOTE_HOLD_MS)
    expect(after.map((s) => [s.t, s.points])).toEqual(before.map((s) => [s.t, s.points]))
    expect(Object.keys(after[50]!).sort()).toEqual(['points', 't'])
  })

  it('is what the builder does unless told otherwise', () => {
    const at = (r: DemoReplay | null) => r!.steps.flatMap((s, i) => (s.note ? [i] : []))
    // Fourteen steps at 600 ms: four steps hold a line for two seconds.
    expect(at(build(PLAYS, { noteHoldMs: undefined }))).toEqual([4, 8])
    expect(at(build())).toEqual([2, 4, 5, 8, 11, 12])
  })
})

describe('the seat a recorded team sits in', () => {
  it('is the seat the demo view gives that team, whatever order the aliases were handed out in', () => {
    const src = source('lg-1', FINAL)
    const aliasIndex = new Map([['team-key-1', 2], ['team-key-2', 0], ['team-key-3', 3], ['team-key-4', 1]])
    const seat = seatOfRoster(src, aliasIndex)
    expect(['1', '2', '3', '4'].map(seat)).toEqual([3, 1, 4, 2])
    expect(seat('99')).toBeNull()
    // The view's own week-4 scores, by seat, are the scores of the rosters `seatOfRoster` puts there.
    const { view } = buildDemoLeagueView(src, aliasIndex)
    const week4 = view.weeklyScores.find((w) => w.week === 4)!.scores
    for (const n of [1, 2, 3, 4] as const) expect(week4.find((s) => s.slot === seat(String(n)))!.points).toBe(FINAL[n])
  })

  it('has no seat for a team the aliases do not know', () => {
    expect(seatOfRoster(source(), new Map([['team-key-1', 0]]))('2')).toBeNull()
  })
})

// ── playing one ─────────────────────────────────────────────────────────────────────────────

/** Four steps in two windows. Seat 1 plays seat 2, seat 3 plays seat 4. */
const TINY: DemoReplay = {
  v: 1, season: 2026, week: 3, slots: [1, 2, 3, 4],
  windows: [{ label: 'Thu night', from: 0 }, { label: 'Sun early', from: 2 }],
  steps: [
    { t: Date.parse('2026-09-25T00:30:00.000Z'), points: [7, 0, 0, 0] },
    { t: Date.parse('2026-09-25T01:05:00.000Z'), points: [7, 9.5, 0, 0], note: { kind: 'lead', slot: 2, up: 2.5, player: 'Bijan Robinson', added: 6.5 } },
    { t: Date.parse('2026-09-27T18:14:00.000Z'), points: [7, 9.5, 12.4, 0] },
    { t: Date.parse('2026-09-27T19:40:00.000Z'), points: [7, 9.5, 12.4, 6], note: { kind: 'play', slot: 4, player: 'Josh Allen', added: 6 } },
  ],
}

/** The frozen week-3 scoreboard of the sample league, exactly as the demo home is given it. */
function frozenBoard(): LeagueScoreboard {
  const frozen = freezeSnapshotAtWeek(source(), 3, null)
  if (!frozen.ok) throw new Error(frozen.reason)
  const { view } = buildDemoLeagueView(frozen.snapshot, new Map(frozen.snapshot.teams.map((t, i) => [t.key, i])))
  const board = demoLeagueHome(view).scoreboard
  if (!board.available) throw new Error('no scoreboard')
  return board.data
}
const scores = (board: LeagueScoreboard) => Object.fromEntries(board.games.flatMap((g) => g.teams).map((t) => [t.rosterId, t.points]))

describe('playing a replay on the scoreboard', () => {
  it('starts every team on zero, shows each step in turn, and ends on the frozen week it began with', () => {
    const board = frozenBoard()
    expect(scores(board)).toEqual({ 'demo-1': 130, 'demo-2': 110, 'demo-3': 125, 'demo-4': 100 })
    expect(scores(scoreboardAt(board, TINY, 0))).toEqual({ 'demo-1': 0, 'demo-2': 0, 'demo-3': 0, 'demo-4': 0 })
    expect(scores(scoreboardAt(board, TINY, 1))).toEqual({ 'demo-1': 7, 'demo-2': 0, 'demo-3': 0, 'demo-4': 0 })
    expect(scores(scoreboardAt(board, TINY, 3))).toEqual({ 'demo-1': 7, 'demo-2': 9.5, 'demo-3': 12.4, 'demo-4': 0 })
    // The end is the board itself: the scores the standings beside it were built from.
    expect(scoreboardAt(board, TINY, TINY.steps.length)).toBe(board)
    expect(scoreboardAt(board, TINY, 99)).toBe(board)
  })

  it('reworks each game’s margin, marks the week as being played, and leaves the board it was given alone', () => {
    const board = frozenBoard()
    const before = JSON.stringify(board)
    const mid = scoreboardAt(board, TINY, 3)
    expect(mid.games.map((g) => g.margin)).toEqual([2.5, 12.4])
    expect(mid.games.every((g) => g.unplayed === false)).toBe(true)
    expect(mid.allUnplayed).toBe(false)
    expect(scoreboardAt(board, TINY, 0).games.map((g) => g.margin)).toEqual([0, 0])
    expect(mid.week).toBe(board.week)
    expect(JSON.stringify(board)).toBe(before)
  })

  it('keeps the score of a team the replay does not know', () => {
    const board = frozenBoard()
    const three: DemoReplay = { ...TINY, slots: [1, 2, 3], steps: TINY.steps.map((s) => ({ t: s.t, points: s.points.slice(0, 3) })) }
    expect(scores(scoreboardAt(board, three, 2))).toEqual({ 'demo-1': 7, 'demo-2': 9.5, 'demo-3': 0, 'demo-4': 100 })
  })

  it('knows where it is: the window, the clock, and where a window starts', () => {
    expect([0, 1, 2, 3, 4].map((p) => windowAt(TINY, p))).toEqual([-1, 0, 0, 1, -1])
    expect([0, 1].map((w) => windowStart(TINY, w))).toEqual([1, 3])
    expect(replayClock(TINY, 0)).toBeNull()
    expect(replayClock(TINY, 1)).toBe('Thursday 8:30 PM ET')
    expect(replayClock(TINY, 3)).toBe('Sunday 2:14 PM ET')
    expect(replayClock(TINY, 4)).toBeNull()
    expect([-3, 0, 2.4, 4, 9].map((p) => clampPosition(TINY, p))).toEqual([0, 0, 2, 4, 4])
  })

  it('keeps the newest key moment on screen until the next one, and words it plainly', () => {
    expect([0, 1, 2, 3, 4].map((p) => noteAt(TINY, p)?.kind ?? null)).toEqual([null, null, 'lead', 'lead', null])
    expect(noteText(TINY.steps[1]!.note!, 'Demo Team Two')).toBe('Lead change: Demo Team Two now up 2.5 after Bijan Robinson added 6.5.')
    expect(noteText({ kind: 'lead', slot: 2, up: 1 }, 'Demo Team Two')).toBe('Lead change: Demo Team Two now up 1.0.')
    expect(noteText(TINY.steps[3]!.note!, 'Demo Team Four')).toBe('Big play: Josh Allen adds 6.0 for Demo Team Four.')
    // Rule-made lines: they are not put in Chimmy’s mouth, and never call themselves AI.
    for (const s of TINY.steps) if (s.note) expect(noteText(s.note, 'X')).not.toMatch(/chimmy|\bAI\b/i)
  })

  it('takes about 75 seconds whatever the number of steps, within a readable pace', () => {
    const withSteps = (n: number): DemoReplay => ({ ...TINY, steps: Array.from({ length: n }, (_, i) => ({ t: i, points: [0, 0, 0, 0] })) })
    expect([4, 125, 240, 1000].map((n) => replayStepMs(withSteps(n)))).toEqual([600, 600, 313, 150])
    expect(replaySeconds(withSteps(240))).toBe(75)
    expect(replaySeconds(withSteps(4))).toBe(2)
    // The admin screen is told only how many steps there are, and says the same number of seconds.
    expect([4, 214, 240].map(secondsFor)).toEqual([2, 75, 75])
  })
})

describe('a stored replay, read back', () => {
  const wire = (r: unknown) => JSON.parse(JSON.stringify(r)) as Record<string, unknown>

  it('comes back whole', () => {
    expect(parseDemoReplay(wire(TINY))).toEqual(TINY)
    expect(parseDemoReplay(wire(build()))).toEqual(build())
  })

  it('carries nothing but the fields a replay has', () => {
    const padded = wire(TINY) as { steps: Array<Record<string, unknown>>; leagueName?: string }
    padded.leagueName = 'Real League'
    padded.steps[0]!.rosterId = 'RID-ALPHA'
    ;(padded.steps[1]!.note as Record<string, unknown>).teamName = 'Gridiron Goblins HQ'
    const parsed = parseDemoReplay(padded)
    expect(parsed).toEqual(TINY)
    expect(JSON.stringify(parsed)).not.toMatch(/Real League|RID-ALPHA|Gridiron/)
  })

  it('is no replay at all when any part of it is damaged', () => {
    type Loose = {
      v: number; week?: number; slots: number[]
      steps: Array<{ t: number; points: Array<number | string>; note: { slot: number; kind: string; player?: string } }>
      windows: Array<{ from: number }>
    }
    const broken: Array<[string, (r: Loose) => void]> = [
      ['another version', (r) => { r.v = 2 }],
      ['no week', (r) => { delete r.week }],
      ['one seat', (r) => { r.slots = [1] }],
      ['a seat twice', (r) => { r.slots = [1, 2, 2, 4] }],
      ['a seat that is not a seat', (r) => { r.slots = [0, 2, 3, 4] }],
      ['no steps', (r) => { r.steps = [] }],
      ['a step missing a score', (r) => { r.steps[2].points = [7, 9.5, 12.4] }],
      ['a score that is not a number', (r) => { r.steps[2].points[0] = '7' }],
      ['time running backwards', (r) => { r.steps[3].t = r.steps[0].t - 1 }],
      ['a key moment for a seat it does not have', (r) => { r.steps[1].note.slot = 9 }],
      ['a key moment of an unknown kind', (r) => { r.steps[1].note.kind = 'rumour' }],
      ['a big play with no player', (r) => { delete r.steps[3].note.player }],
      ['no windows', (r) => { r.windows = [] }],
      ['a first window that does not start at the start', (r) => { r.windows[0].from = 1 }],
      ['windows out of order', (r) => { r.windows[1].from = 0 }],
      ['a window past the end', (r) => { r.windows[1].from = 4 }],
    ]
    for (const [what, damage] of broken) {
      const r = wire(TINY)
      damage(r as unknown as Loose)
      expect(parseDemoReplay(r), what).toBeNull()
    }
    for (const junk of [null, 'replay', 7, []]) expect(parseDemoReplay(junk)).toBeNull()
  })
})

// ── the wall ────────────────────────────────────────────────────────────────────────────────

describe('preparing the replay of a recorded week', () => {
  it('CONTROL: the recorded week it is built from holds the REAL league, names and all', async () => {
    await record()
    const week = (await (await import('@/lib/demo-league/weekTimelineStore')).readRecordedWeek('lg-1', 2026, 4))!
    expect(week.frames).toHaveLength(PLAYS.length)
    const text = JSON.stringify(week.base)
    for (const real of REAL) expect(text, real).toContain(real)
  })

  it('stores seats, scores, times and player names, and not one identifier of the league', async () => {
    setSource()
    setAliases()
    await record()
    const { prepareDemoReplay } = await service()
    expect(await prepareDemoReplay(2026, 4, NOW)).toEqual({ ok: true, week: 4, steps: PLAYS.length })

    const text = storedText()!
    for (const real of REAL) expect(text, real).not.toContain(real)
    expect(text).toContain('Player p31')
    const envelope = JSON.parse(text) as Record<string, unknown>
    // The envelope names the league it was prepared for by its AllFantasy id, which is never served.
    expect(Object.keys(envelope).sort()).toEqual(['builtAt', 'leagueId', 'replay', 'v'])
    expect(envelope).toMatchObject({ v: 1, leagueId: 'lg-1', builtAt: NOW.toISOString() })
    expect(await storedReplay()).toMatchObject({ season: 2026, week: 4, slots: [1, 2, 3, 4] })
  })

  it('puts each team in the seat the demo shows it in', async () => {
    setSource()
    setAliases()
    await record()
    const { prepareDemoReplay, getDemoContextAtRecordedMoment } = await service()
    await prepareDemoReplay(2026, 4, NOW)
    const replay = (await storedReplay())!
    // Team 2 sits in seat 1, team 4 in seat 2, team 1 in seat 3, team 3 in seat 4.
    expect(replay.steps.at(-1)!.points).toEqual([FINAL[2], FINAL[4], FINAL[1], FINAL[3]])
    // And that is the demo's own view of the same moment, seat by seat.
    const ctx = await getDemoContextAtRecordedMoment(2026, 4)
    if (!('view' in ctx)) throw new Error(`unavailable: ${ctx.reason}`)
    const bySeat = Object.fromEntries(ctx.view.matchups.flatMap((m) => [m.home, ...(m.away ? [m.away] : [])]).map((s) => [s.slot, s.points]))
    expect(replay.slots.map((slot) => bySeat[slot])).toEqual(replay.steps.at(-1)!.points)
    // A key moment names the same seat: team 3 took the lead on play 9.
    expect(replay.steps[8]!.note).toEqual({ kind: 'lead', slot: 4, up: 3.1, player: 'Player p31', added: 6 })
  })

  it('stores the text the leak check passed: a player who shares a manager’s name is not stored under it', async () => {
    setSource()
    await record(PLAYS, { players: directory({ p31: 'Marcus Delacroix' }) })
    const { prepareDemoReplay } = await service()
    expect(await prepareDemoReplay(2026, 4, NOW)).toMatchObject({ ok: true })
    expect(storedText()!).not.toContain('Marcus Delacroix')
    // The key moment is still there, under the name the demo shows for that manager.
    const note = (await storedReplay())!.steps[8]!.note
    expect(note).toMatchObject({ kind: 'lead', up: 3.1, added: 6 })
    expect(typeof (note as { player?: string }).player).toBe('string')
  })

  it('stores NOTHING when the leak check refuses it, and drops the replay that was there', async () => {
    setSource()
    await record()
    const { prepareDemoReplay } = await service()
    expect(await prepareDemoReplay(2026, 4, NOW)).toMatchObject({ ok: true })
    expect(storedText()).not.toBeNull()

    // Sleeper user ids are long numbers. Record the week again with a manager whose id happens to be
    // the millisecond one of the moments was taken: a number the scrubber cannot rewrite, so the
    // assert on the final bytes is all that stands between it and the store.
    frames.length = 0
    const base = source()
    ;(base.teams[1] as { platformUserId: string | null }).platformUserId = String(Date.parse(PLAYS[6]![0]))
    await record(PLAYS, { base })
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await prepareDemoReplay(2026, 4, NOW)).toEqual({ ok: false, reason: 'blocked' })
    expect(storedText()).toBeNull()
    expect(JSON.stringify(quiet.mock.calls)).not.toContain(String(Date.parse(PLAYS[6]![0])))
  })

  it('leaves no replay behind for a week that was not recorded, or has too little to play', async () => {
    setSource()
    await record()
    const { prepareDemoReplay } = await service()
    await prepareDemoReplay(2026, 4, NOW)
    expect(storedText()).not.toBeNull()
    // Week 3 was never recorded: the week-4 replay must not survive to play under week 3.
    expect(await prepareDemoReplay(2026, 3, NOW)).toEqual({ ok: false, reason: 'not_recorded' })
    expect(storedText()).toBeNull()

    await record(PLAYS.slice(0, 5), { week: 5 })
    expect(await prepareDemoReplay(2026, 5, NOW)).toEqual({ ok: false, reason: 'too_short' })
    expect(storedText()).toBeNull()
  })

  it('is nothing without a demo league, and reads a week recorded from another league as not recorded', async () => {
    await record()
    const { prepareDemoReplay } = await service()
    expect(await prepareDemoReplay(2026, 4, NOW)).toEqual({ ok: false, reason: 'not_configured' })
    setSource('lg-2')
    expect(await prepareDemoReplay(2026, 4, NOW)).toEqual({ ok: false, reason: 'not_recorded' })
    expect(storedText()).toBeNull()
  })

  it('never throws, and logs the kind of failure without a word of the data', async () => {
    setSource()
    await record()
    state.frameReadError = new Error('connection lost while reading Gridiron Goblins HQ')
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await (await service()).prepareDemoReplay(2026, 4, NOW)).toEqual({ ok: false, reason: 'error' })
    expect(storedText()).toBeNull()
    expect(logged).toHaveBeenCalled()
    expect(JSON.stringify(logged.mock.calls)).not.toContain('Gridiron')
  })
})

describe('the replay a visitor is given', () => {
  const frozenView = (week: number | null) => {
    const src = source('lg-1', FINAL)
    const frozen = week == null ? null : freezeSnapshotAtWeek(src, week, null)
    if (frozen && !frozen.ok) throw new Error(frozen.reason)
    return buildDemoLeagueView(frozen ? frozen.snapshot : src, new Map(src.teams.map((t, i) => [t.key, i]))).view
  }
  const prepare = async () => {
    setSource()
    await record()
    expect(await (await service()).prepareDemoReplay(2026, 4, NOW)).toMatchObject({ ok: true })
  }

  it('is the stored one when the demo is frozen on the week it was prepared for', async () => {
    await prepare()
    const { getDemoReplayForView, describeDemoReplay } = await service()
    expect(frozenView(4).frozenWeek).toBe(4)
    expect(await getDemoReplayForView(frozenView(4))).toEqual(await storedReplay())
    expect(await describeDemoReplay()).toEqual({ week: 4, season: 2026, steps: PLAYS.length, builtAt: NOW.toISOString() })
  })

  it('is none for a live demo, a demo frozen on another week, or a replay prepared from another league', async () => {
    await prepare()
    const { getDemoReplayForView, describeDemoReplay } = await service()
    expect(await getDemoReplayForView(frozenView(null))).toBeNull()
    expect(await getDemoReplayForView(frozenView(3))).toBeNull()
    setSource('lg-2')
    expect(await getDemoReplayForView(frozenView(4))).toBeNull()
    expect(await describeDemoReplay()).toBeNull()
    config.delete(SOURCE_KEY)
    expect(await getDemoReplayForView(frozenView(4))).toBeNull()
  })

  it('is none when what is stored is damaged, or cannot be read', async () => {
    await prepare()
    const { getDemoReplayForView } = await service()
    const damaged = JSON.parse(storedText()!) as { replay: { steps: Array<{ points: number[] }> } }
    damaged.replay.steps[3]!.points.pop()
    config.set(REPLAY_KEY, JSON.stringify(damaged))
    expect(await getDemoReplayForView(frozenView(4))).toBeNull()
    config.set(REPLAY_KEY, '{not json')
    expect(await getDemoReplayForView(frozenView(4))).toBeNull()

    await prepare()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const working = prisma.platformConfig.findUnique.getMockImplementation()!
    prisma.platformConfig.findUnique.mockImplementation(async () => { throw new Error('down') })
    try {
      expect(await getDemoReplayForView(frozenView(4))).toBeNull()
    } finally {
      prisma.platformConfig.findUnique.mockImplementation(working)
    }
    // CONTROL: with the database back, the same call hands the replay over.
    expect(await getDemoReplayForView(frozenView(4))).not.toBeNull()
  })
})

// ── the switch ──────────────────────────────────────────────────────────────────────────────

describe('/api/admin/demo-league — the replay turns on with the freeze', () => {
  const req = (method: string, body?: unknown) =>
    new Request('http://localhost/api/admin/demo-league', { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json' } })
  const route = () => import('@/app/api/admin/demo-league/route')
  type Screen = { frozen: { week: number } | null; replay: { week: number; steps: number } | null }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  })

  it('freezing on a recorded week prepares its replay, and the screen is told how long it is and nothing else', async () => {
    setSource()
    await record()
    const { POST, GET } = await route()
    const res = await POST(req('POST', { week: 4 }))
    expect(res.status).toBe(200)
    const body = (await res.json()) as Screen
    expect(body.frozen).toMatchObject({ week: 4 })
    expect(body.replay).toEqual({ week: 4, steps: PLAYS.length })
    expect((await storedReplay())!.week).toBe(4)
    expect(((await (await GET()).json()) as Screen).replay).toEqual({ week: 4, steps: PLAYS.length })
    expect(JSON.stringify(body)).not.toContain('Player p')
  })

  it('freezing on a week that was not recorded works as it always has, with no replay', async () => {
    setSource()
    await record()
    const { POST } = await route()
    await POST(req('POST', { week: 4 }))
    expect(storedText()).not.toBeNull()
    const res = await POST(req('POST', { week: 3 }))
    expect(res.status).toBe(200)
    const body = (await res.json()) as Screen
    expect(body.frozen).toMatchObject({ week: 3 })
    expect(body.replay).toBeNull()
    // The week-4 replay is gone: it must never play under the week-3 scoreboard.
    expect(storedText()).toBeNull()
  })

  it('a replay that cannot be prepared never fails the freeze', async () => {
    setSource()
    await record()
    state.frameReadError = new Error('down')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { POST } = await route()
    const res = await POST(req('POST', { week: 4 }))
    expect(res.status).toBe(200)
    expect(((await res.json()) as Screen)).toMatchObject({ frozen: { week: 4 }, replay: null })
    expect(config.has(FROZEN_KEY)).toBe(true)
    expect(storedText()).toBeNull()
  })

  it('a refused freeze prepares nothing', async () => {
    setSource()
    await record(PLAYS, { week: 5 })
    const { POST } = await route()
    expect((await POST(req('POST', { week: 5 }))).status).toBe(409)
    expect(storedText()).toBeNull()
    state.role = 'member'
    expect((await POST(req('POST', { week: 4 }))).status).toBe(403)
    expect(storedText()).toBeNull()
  })

  it('going back to live, changing the source league, or turning the demo off drops the replay', async () => {
    const { POST, PUT, DELETE } = await route()
    const freeze = async () => {
      setSource()
      frames.length = 0
      await record()
      expect((await POST(req('POST', { week: 4 }))).status).toBe(200)
      expect(storedText()).not.toBeNull()
    }
    await freeze()
    expect((await POST(req('POST', { week: null }))).status).toBe(200)
    expect(storedText()).toBeNull()

    await freeze()
    expect((await PUT(req('PUT', { leagueId: 'lg-2' }))).status).toBe(200)
    expect(storedText()).toBeNull()

    await freeze()
    expect((await DELETE()).status).toBe(200)
    expect(storedText()).toBeNull()
  })
})

// ── who may import what ─────────────────────────────────────────────────────────────────────

describe('/api/admin/demo-league — refreshing the replay without freezing the week again', () => {
  const post = async (body: unknown) =>
    (await import('@/app/api/admin/demo-league/route')).POST(
      new Request('http://localhost/api/admin/demo-league', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
    )
  const LATER = T('2026-10-13T15:00:00.000Z')

  /** Frozen on week 4 with its replay; a week later the league has other rosters. */
  const frozenAWeekAgo = async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    setSource()
    await record()
    expect((await post({ week: 4 })).status).toBe(200)
    vi.setSystemTime(LATER)
    const today = source('lg-1', FINAL)
    today.rosters[0]!.starters = [player('new', 'Picked Up Since')]
    state.live['lg-1'] = today
    return { frozen: config.get(FROZEN_KEY)!, replay: storedText()! }
  }

  it('builds the replay again and leaves the frozen week exactly as it was', async () => {
    const before = await frozenAWeekAgo()
    const res = await post({ replay: 'refresh' })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ frozen: { week: 4 }, replay: { week: 4, steps: PLAYS.length } })
    expect(config.get(FROZEN_KEY)).toBe(before.frozen)
    expect(JSON.parse(storedText()!)).toMatchObject({ builtAt: LATER.toISOString() })
    expect(JSON.parse(before.replay)).toMatchObject({ builtAt: NOW.toISOString() })

    // CONTROL: freezing the week again is NOT the same. It takes today's rosters.
    expect((await post({ week: 4 })).status).toBe(200)
    expect(config.get(FROZEN_KEY)).toContain('Picked Up Since')
    expect(before.frozen).not.toContain('Picked Up Since')
  })

  it('keeps the replay visitors have when the new one cannot be built', async () => {
    const before = await frozenAWeekAgo()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    state.frameReadError = new Error('down')
    const res = await post({ replay: 'refresh' })
    expect(res.status).toBe(409)
    expect(((await res.json()) as { error: string }).error).toBe('The replay could not be built again. Visitors still have the one they had.')
    expect(storedText()).toBe(before.replay)
  })

  it('names the windows from today’s schedule, and still builds when the schedule cannot be read', async () => {
    await frozenAWeekAgo()
    const labels = async () => (await storedReplay())!.windows.map((w) => w.label)
    const recorded = await labels()
    prisma.sportsGame.findMany.mockResolvedValueOnce([
      { homeTeam: 'KC', awayTeam: 'DAL', homeScore: null, awayScore: null, status: 'final', startTime: T('2026-10-03T20:30:00.000Z'), seasonType: 'regular', fetchedAt: LATER },
    ] as never)
    // The freeze's own list of finished weeks reads the schedule too, so take the replay read alone.
    const { refreshDemoReplay } = await service()
    expect(await refreshDemoReplay(LATER)).toMatchObject({ ok: true })
    expect(await labels()).toEqual(['Sat late'])

    prisma.sportsGame.findMany.mockRejectedValueOnce(new Error('down'))
    expect(await refreshDemoReplay(LATER)).toMatchObject({ ok: true })
    expect(await labels()).toEqual(recorded)
  })

  it('refuses when nothing is frozen, when asked for anything else, and for anyone who may not freeze', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    setSource()
    await record()
    expect((await post({ replay: 'refresh' })).status).toBe(409)
    expect(storedText()).toBeNull()
    const before = await frozenAWeekAgo()
    expect((await post({ replay: 'delete' })).status).toBe(400)
    state.role = 'member'
    expect((await post({ replay: 'refresh' })).status).toBe(403)
    state.role = 'commissioner'
    state.admin = { status: 'none', user: {} }
    expect((await post({ replay: 'refresh' })).status).toBeGreaterThanOrEqual(401)
    expect(storedText()).toBe(before.replay)
  })
})

describe('where the replay may come from', () => {
  const root = process.cwd()
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')
  /** Every module a file imports, statically or dynamically. */
  const importsOf = (rel: string) => [...read(rel).matchAll(/(?:from|import\()\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!)
  /** Source files under the given folders, repo-relative. */
  const filesUnder = (...dirs: string[]): string[] => {
    const out: string[] = []
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
        const rel = `${dir}/${entry.name}`
        if (entry.isDirectory()) walk(rel)
        else if (/\.(tsx?|mjs|cjs|jsx?)$/.test(entry.name)) out.push(rel)
      }
    }
    dirs.forEach(walk)
    return out
  }

  it('only the service reads or writes the stored replay', () => {
    const dirs = ['app', 'components', 'lib', 'server', 'scripts']
    /** Files that mention the module at all: git's own search when there is a repo (fast), else a walk. */
    const candidates = (): string[] => {
      try {
        const out = execFileSync('git', ['grep', '--untracked', '-l', 'replayStore', '--', ...dirs], { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
        return out.split('\n').map((l) => l.trim()).filter(Boolean)
      } catch (e) {
        // Exit 1 is "no file matched", which is an answer. Anything else: no usable git here, so walk.
        if ((e as { status?: number }).status === 1) return []
      }
      return filesUnder(...dirs).filter((rel) => read(rel).includes('replayStore'))
    }
    // Every import form: static, dynamic and require, aliased or relative.
    const importers = candidates().filter((rel) => /['"`][^'"`]*\/replayStore(\.ts)?['"`]/.test(read(rel)) && !rel.endsWith('/replayStore.ts'))
    expect(importers).toEqual(['lib/demo-league/service.ts'])
  }, 120_000)

  it('the demo page asks the service for it, and the control that plays it reaches nothing on the server', () => {
    const page = read('app/demo/page.tsx')
    expect(page).toMatch(/^\s*const replay = await getDemoReplayForView\(view\)$/m)
    expect(importsOf('app/demo/page.tsx').filter((m) => m.includes('demo-league')).sort()).toEqual([
      '@/components/demo-league/DemoBanner',
      '@/components/demo-league/DemoReplayHome',
      '@/components/demo-league/DemoScreens',
      '@/components/demo-league/DemoUnavailable',
      '@/lib/demo-league/coreHome',
      // The tab title. It asks the same service for the same view (lib/demo-league/demoPageMetadata.ts).
      '@/lib/demo-league/demoPageMetadata',
      '@/lib/demo-league/service',
    ])
    // A client component: what it imports ships to the browser. Types, and the pure playback helpers.
    const control = read('components/demo-league/DemoReplayHome.tsx')
    expect(control.startsWith("'use client'")).toBe(true)
    expect(importsOf('components/demo-league/DemoReplayHome.tsx').sort()).toEqual([
      '@/components/core-app/screens/LeagueHome',
      '@/lib/core-app/leagueHome',
      '@/lib/demo-league/replayPlayback',
      '@/lib/demo-league/types',
      '@/lib/league/leagueSections',
      'react',
    ])
    expect(control).toMatch(/^import type \{ LeagueHomeData \} from '@\/lib\/core-app\/leagueHome'$/m)
    expect(control).toMatch(/^import type \{ DemoReplay \} from '@\/lib\/demo-league\/types'$/m)
    expect(importsOf('lib/demo-league/replayPlayback.ts').sort()).toEqual(['./types', '@/lib/core-app/leagueScoreboard'])
    expect(read('lib/demo-league/replayPlayback.ts')).toMatch(/^import type \{ LeagueScoreboard \} from '@\/lib\/core-app\/leagueScoreboard'$/m)
  })

  it('the builder is handed frames, names and seats, never the league', () => {
    // Its imports are the check: without `./source` or `./view` it has no league, team or manager type to hold.
    // `./replayPlayback` is the pure speed of a replay, which decides how far apart its key moments must be.
    expect(importsOf('lib/demo-league/weekReplay.ts').sort()).toEqual(['./replayPlayback', './types', './weekTimeline'])
  })

  it('the service checks the replay before it stores it, and stores the checked text', () => {
    const service = read('lib/demo-league/service.ts')
    const check = service.search(/^\s*const body = demoJsonBody\(ctx, replay\)$/m)
    const refuse = service.search(/^\s*if \(!body\.ok\) return \{ ok: false, reason: 'blocked' \}$/m)
    const store = service.search(/^\s*const stored = await saveStoredReplay\(cfg\.leagueId, body\.text, now\)$/m)
    expect(check).toBeGreaterThan(0)
    expect(refuse).toBeGreaterThan(check)
    expect(store).toBeGreaterThan(refuse)
    expect(service.match(/saveStoredReplay\(/g)).toHaveLength(1)
    // The admin route switches the replay on and off and reports its length. It may not build or read one.
    const adminRoute = read('app/api/admin/demo-league/route.ts')
    for (const reader of ['readRecordedWeek', 'buildWeekReplay', 'getStoredReplay', 'getDemoReplayForView']) expect(adminRoute, reader).not.toContain(reader)
  })
})
