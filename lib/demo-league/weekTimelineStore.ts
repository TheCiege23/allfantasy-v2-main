/**
 * Where a recorded demo week lives: the admin switch, the rows, and the readers.
 *
 *   platform_config  demo_league.recording.v1 → RecordingConfig (absent = off, the default)
 *   demo_week_frames                           → the recorded rows (see weekTimeline.ts)
 *
 * ⚠ SERVER-ONLY, and what the readers return is REAL, identifying league data, exactly like a live
 * `SourceSnapshot` or the frozen week. `readRecordedMoment` must only ever be handed to
 * `getDemoContextForSnapshot` (service.ts), which is the one wall between it and a visitor. A guard
 * test (`demo-week-timeline.test.ts`) fails when any page, component or other route imports this
 * module. Never log a payload.
 *
 * DB-only: nothing here calls a provider. The job that WRITES frames is `weekTimelineCapture.ts`,
 * which runs on the worker's live tick and is the only place a refresh is asked for.
 */
import 'server-only'
import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { SourceSnapshot } from './source'
import { parseFrozenDemo, serializeFrozenDemo } from './freezeWeek'
import {
  gamePhase,
  isWeek,
  lastLeagueWeek,
  mergeFixtures,
  momentToSnapshot,
  parseRecording,
  parseWeekFrame,
  recordableWeeks,
  serializeRecording,
  type PlayerDirectory,
  type RecordingConfig,
  type WeekFrame,
  type WeekWindow,
} from './weekTimeline'

const RECORDING_KEY = 'demo_league.recording.v1'

export type FrameRowKind = 'base' | 'players' | 'frame'
export type WeekRef = { leagueId: string; season: number; week: number }

// ── the switch ──────────────────────────────────────────────────────────────────────────────

export async function getRecording(): Promise<RecordingConfig | null> {
  const row = await prisma.platformConfig.findUnique({ where: { key: RECORDING_KEY }, select: { value: true } })
  return parseRecording(row?.value)
}

/** Switch recording off. Rows already recorded stay: they are the point. */
export async function stopRecording(): Promise<void> {
  await prisma.platformConfig.deleteMany({ where: { key: RECORDING_KEY } })
}

type LeagueLike = { platform: string | null; platformLeagueId: string | null; sport: unknown }

/**
 * Only a Sleeper NFL league can be recorded, because it is the only kind whose per-player points
 * are refreshed while games are on (`liveSleeperPointsSync.ts`). Anything else would record one
 * frame a day and call it a timeline.
 */
export function isRecordableLeague(league: LeagueLike): boolean {
  return String(league.platform ?? '').toLowerCase() === 'sleeper' && String(league.sport ?? '').toUpperCase() === 'NFL' && Boolean(league.platformLeagueId)
}

/**
 * First and last kickoff of each regular-season NFL week, from the typed schedule rows. A game
 * that will not be played as listed (cancelled, postponed) does not stretch a week. Throws on a
 * failed read: the caller must be able to tell "no schedule" from "could not look".
 */
export async function loadWeekWindows(season: number, fromWeek = 1, toWeek = 30): Promise<WeekWindow[]> {
  const rows = await prisma.sportsGame.findMany({
    where: { sport: 'NFL', season, seasonType: 'regular', week: { gte: fromWeek, lte: toWeek }, startTime: { not: null } },
    select: { week: true, startTime: true, status: true },
    take: 5000,
  })
  const byWeek = new Map<number, WeekWindow>()
  for (const r of rows) {
    if (r.week == null || !r.startTime || gamePhase(r.status) == null) continue
    const w = byWeek.get(r.week)
    if (!w) byWeek.set(r.week, { week: r.week, firstKickoff: r.startTime, lastKickoff: r.startTime })
    else {
      if (r.startTime < w.firstKickoff) w.firstKickoff = r.startTime
      if (r.startTime > w.lastKickoff) w.lastKickoff = r.startTime
    }
  }
  return [...byWeek.values()].sort((a, b) => a.week - b.week)
}

/** Every kickoff of one week as the schedule has it now, one per game: a moved game counts at its new time. */
export async function loadWeekKickoffs(season: number, week: number): Promise<number[]> {
  const rows = await prisma.sportsGame.findMany({
    where: { sport: 'NFL', season, week, OR: [{ seasonType: 'regular' }, { seasonType: null }] },
    select: { homeTeam: true, awayTeam: true, homeScore: true, awayScore: true, status: true, startTime: true, seasonType: true, fetchedAt: true },
    take: 500,
  })
  return mergeFixtures(rows).flatMap((g) => (g.startTime ? [Date.parse(g.startTime)] : []))
}

export type StartRecordingResult =
  | { ok: true; recording: RecordingConfig }
  | { ok: false; reason: 'source_missing' | 'unsupported_league' | 'weeks_not_recordable'; recordableWeeks: number[] }

/** Switch recording on for `fromWeek`–`toWeek` of the source league's season. It stops itself after `toWeek`. */
export async function startRecording(leagueId: string, fromWeek: number, toWeek: number, userId: string, now = new Date()): Promise<StartRecordingResult> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true, platformLeagueId: true, sport: true, season: true, settings: true } })
  if (!league) return { ok: false, reason: 'source_missing', recordableWeeks: [] }
  if (!isRecordableLeague(league)) return { ok: false, reason: 'unsupported_league', recordableWeeks: [] }

  const open = recordableWeeks(await loadWeekWindows(league.season), now, lastLeagueWeek(league.settings))
  const wanted: number[] = []
  for (let w = fromWeek; w <= toWeek; w += 1) wanted.push(w)
  if (!isWeek(fromWeek) || !isWeek(toWeek) || wanted.length === 0 || wanted.some((w) => !open.includes(w))) {
    return { ok: false, reason: 'weeks_not_recordable', recordableWeeks: open }
  }

  const recording: RecordingConfig = { v: 1, leagueId, fromWeek, toWeek, startedAt: now.toISOString(), startedByUserId: userId }
  const value = serializeRecording(recording)
  // Read back through the parser before trusting the write, as the frozen week does: a switch the
  // capture job would read as "off" must fail here, not look on and record nothing.
  const reread = parseRecording(value)
  if (!reread) throw new Error('recording config does not round-trip')
  await prisma.platformConfig.upsert({ where: { key: RECORDING_KEY }, create: { key: RECORDING_KEY, value }, update: { value } })
  return { ok: true, recording: reread }
}

// ── rows ────────────────────────────────────────────────────────────────────────────────────

export function contentHash(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex')
}

/** The newest row of one kind for a week: when it was taken and its hash. Not the payload. */
export async function latestRow(ref: WeekRef, kind: FrameRowKind): Promise<{ capturedAt: Date; contentHash: string } | null> {
  return prisma.demoWeekFrame.findFirst({
    where: { leagueId: ref.leagueId, season: ref.season, week: ref.week, kind },
    orderBy: { capturedAt: 'desc' },
    select: { capturedAt: true, contentHash: true },
  })
}

/** The newest names directory for a week. Empty when none was written yet. */
export async function latestPlayerDirectory(ref: WeekRef): Promise<PlayerDirectory> {
  const row = await prisma.demoWeekFrame.findFirst({
    where: { leagueId: ref.leagueId, season: ref.season, week: ref.week, kind: 'players' },
    orderBy: { capturedAt: 'desc' },
    select: { payload: true },
  })
  return parsePlayerDirectory(row?.payload)
}

export async function saveRow(ref: WeekRef, kind: FrameRowKind, capturedAt: Date, payload: unknown): Promise<void> {
  // Through JSON once, so what is hashed is exactly what is stored (a Date is already a string).
  const json = JSON.parse(JSON.stringify(payload)) as Prisma.InputJsonValue
  await prisma.demoWeekFrame.create({
    data: { leagueId: ref.leagueId, season: ref.season, week: ref.week, kind, capturedAt, contentHash: contentHash(json), payload: json },
  })
}

/**
 * A base row holds the league in the same envelope as the frozen week, so ONE parser decides
 * whether a stored snapshot is whole. That matters more than tidiness: a snapshot missing its
 * `teams` or `users` would give the redactor nothing to hide.
 */
export function basePayload(ref: WeekRef, src: SourceSnapshot, capturedAt: Date, userId: string): unknown {
  return JSON.parse(
    serializeFrozenDemo({
      v: 1, leagueId: ref.leagueId, week: ref.week, season: ref.season, capturedAt: capturedAt.toISOString(), frozenByUserId: userId,
      snapshot: { ...src, pinnedWeek: ref.week },
    }),
  )
}

function parseBase(payload: unknown, leagueId: string): SourceSnapshot | null {
  const parsed = parseFrozenDemo(JSON.stringify(payload ?? null))
  return parsed && parsed.leagueId === leagueId ? parsed.snapshot : null
}

export function parsePlayerDirectory(payload: unknown): PlayerDirectory {
  const out: PlayerDirectory = {}
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return out
  for (const [id, raw] of Object.entries(payload as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object') continue
    const p = raw as Record<string, unknown>
    if (typeof p.name !== 'string' || !p.name) continue
    out[id] = {
      name: p.name,
      position: typeof p.position === 'string' ? p.position : null,
      team: typeof p.team === 'string' ? p.team : null,
      headshotUrl: typeof p.headshotUrl === 'string' ? p.headshotUrl : null,
    }
  }
  return out
}

// ── reading a recorded week back ────────────────────────────────────────────────────────────

export type RecordedMoment = {
  capturedAt: Date
  /** The week was over at this moment. */
  final: boolean
  /** ⚠ REAL league data. Only for `getDemoContextForSnapshot`. */
  snapshot: SourceSnapshot
  /** Every player's points at this moment, by provider player id. Numbers and ids only. */
  frame: WeekFrame
  /** Names for those ids. Player names are public; kept apart from the frame only for size. */
  players: PlayerDirectory
}

/**
 * The league as it looked at `at` (default: the last recorded moment of the week), rebuilt from the
 * newest frame at or before it, the league snapshot in force then, and the names known by the end.
 * Null when the week was not recorded, or a stored row cannot be read whole.
 */
export async function readRecordedMoment(leagueId: string, season: number, week: number, at?: Date): Promise<RecordedMoment | null> {
  const where = { leagueId, season, week }
  const frameRow = await prisma.demoWeekFrame.findFirst({
    where: { ...where, kind: 'frame', ...(at ? { capturedAt: { lte: at } } : {}) },
    orderBy: { capturedAt: 'desc' },
    select: { capturedAt: true, payload: true },
  })
  const frame = parseWeekFrame(frameRow?.payload)
  if (!frameRow || !frame) return null

  const baseRow =
    (await prisma.demoWeekFrame.findFirst({
      where: { ...where, kind: 'base', capturedAt: { lte: frameRow.capturedAt } },
      orderBy: { capturedAt: 'desc' },
      select: { payload: true },
    })) ??
    (await prisma.demoWeekFrame.findFirst({ where: { ...where, kind: 'base' }, orderBy: { capturedAt: 'asc' }, select: { payload: true } }))
  const base = parseBase(baseRow?.payload, leagueId)
  if (!base) return null

  // The directory only ever grows, so the newest one names every player any frame of the week uses.
  const players = await latestPlayerDirectory(where)
  return { capturedAt: frameRow.capturedAt, final: frame.final, snapshot: momentToSnapshot(base, players, frame, week), frame, players }
}

export type RecordedWeek = {
  /** ⚠ REAL league data, like a moment's snapshot. For the wall and for seat lookups, never for a response. */
  base: SourceSnapshot
  players: PlayerDirectory
  /** Every readable frame of the week, oldest first. Ids and numbers only. */
  frames: Array<{ capturedAt: Date; frame: WeekFrame }>
}

/**
 * A whole recorded week at once, for preparing its replay (service.ts `prepareDemoReplay`). Null when
 * the week was not recorded or its league snapshot cannot be read whole. A damaged frame is skipped:
 * one bad row must not cost the week.
 */
export async function readRecordedWeek(leagueId: string, season: number, week: number): Promise<RecordedWeek | null> {
  const where = { leagueId, season, week }
  const rows = await prisma.demoWeekFrame.findMany({
    where: { ...where, kind: 'frame' },
    orderBy: { capturedAt: 'asc' },
    select: { capturedAt: true, payload: true },
    take: 5000,
  })
  const frames = rows.flatMap((r) => {
    const frame = parseWeekFrame(r.payload)
    return frame ? [{ capturedAt: r.capturedAt, frame }] : []
  })
  if (frames.length === 0) return null

  const baseRow = await prisma.demoWeekFrame.findFirst({ where: { ...where, kind: 'base' }, orderBy: { capturedAt: 'desc' }, select: { payload: true } })
  const base = parseBase(baseRow?.payload, leagueId)
  if (!base) return null
  return { base, players: await latestPlayerDirectory(where), frames }
}

/** When each recorded moment of a week was taken, oldest first: the positions a replay can stop at. */
export async function listRecordedMoments(leagueId: string, season: number, week: number): Promise<Date[]> {
  const rows = await prisma.demoWeekFrame.findMany({
    where: { leagueId, season, week, kind: 'frame' },
    orderBy: { capturedAt: 'asc' },
    select: { capturedAt: true },
    take: 5000,
  })
  return rows.map((r) => r.capturedAt)
}

export type RecordingOverview = {
  /** What is switched on, without who switched it. Null = off. */
  recording: { fromWeek: number; toWeek: number; startedAt: string } | null
  /** Weeks with at least one recorded moment, newest first. Counts and times only. */
  recorded: Array<{ season: number; week: number; moments: number; firstAt: string; lastAt: string }>
  /** Weeks that can still be recorded (games left to play, inside the league's own season). Empty when the league cannot be recorded. */
  recordableWeeks: number[]
  /** False for anything but a Sleeper NFL league. */
  supported: boolean
}

/** What the admin screen shows. Never a payload. */
export async function recordingOverview(leagueId: string, now = new Date()): Promise<RecordingOverview> {
  const [rec, league, groups] = await Promise.all([
    getRecording().catch(() => null),
    prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true, platformLeagueId: true, sport: true, season: true, settings: true } }).catch(() => null),
    prisma.demoWeekFrame
      .groupBy({ by: ['season', 'week'], where: { leagueId, kind: 'frame' }, _count: { _all: true }, _min: { capturedAt: true }, _max: { capturedAt: true } })
      .catch(() => []),
  ])
  const supported = Boolean(league && isRecordableLeague(league))
  const open = supported && league ? recordableWeeks(await loadWeekWindows(league.season).catch(() => []), now, lastLeagueWeek(league.settings)) : []
  return {
    recording: rec && rec.leagueId === leagueId ? { fromWeek: rec.fromWeek, toWeek: rec.toWeek, startedAt: rec.startedAt } : null,
    recorded: groups
      .map((g) => ({
        season: g.season,
        week: g.week,
        moments: g._count._all,
        firstAt: (g._min.capturedAt ?? now).toISOString(),
        lastAt: (g._max.capturedAt ?? now).toISOString(),
      }))
      .sort((a, b) => b.season - a.season || b.week - a.week),
    recordableWeeks: open,
    supported,
  }
}
