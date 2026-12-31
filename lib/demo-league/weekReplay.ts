/**
 * A recorded week, turned into the replay a visitor watches on the demo home. Pure: no database,
 * no clock.
 *
 * The recorder (weekTimelineCapture.ts) saves a frame whenever anything changed, about a thousand a
 * week. A replay needs far less: the moments a TEAM score moved, in order, cut down to a few hundred
 * steps, with the stretches when no game was on left out. That is what this builds.
 *
 * ⚠ WHAT GOES IN DECIDES WHAT CAN LEAK, so this takes no `SourceSnapshot` at all. It gets frames
 * (ids and numbers), the player names (public), and a way to turn a provider roster id into a public
 * seat number. A team, manager or league name, real or alias, is never in reach, and a roster id is
 * used to look things up and never written to the result. The caller still passes the
 * result through the demo's leak check before storing it (service.ts).
 */
import { stepMsFor } from './replayPlayback'
import type { DemoReplay, DemoReplayNote, DemoReplayStep, DemoReplayWindow } from './types'
import { teamPointsInFrame, type PlayerDirectory, type WeekFrame } from './weekTimeline'

/** The most steps a replay holds. About 75 seconds at the speed the page plays them. */
export const REPLAY_MAX_STEPS = 240
/** Fewer score changes than this is not a week worth replaying (a recording that started late, or only caught the end). */
export const REPLAY_MIN_STEPS = 12
/** Kickoffs this close together open one window: the 4:05 and 4:25 games are both "Sun late". */
const SAME_WINDOW_MS = 75 * 60_000
/**
 * One player adding this much between two steps is a play worth a line. Measured on the first real
 * week (NFL week 16, 2026): at 6, one touchdown, a week had 46 of them; at 10 it has 16.
 */
const BIG_PLAY_POINTS = 10
/**
 * How long a key moment stays up at normal speed before another may take its place. On that same week
 * 36 of 59 lines were gone within a second, too fast to read.
 */
export const NOTE_HOLD_MS = 2_000
/** A lead change names the player behind it when one of the new leader's starters added at least this. */
const LEAD_CREDIT_POINTS = 4
const GAME_TIME_ZONE = 'America/New_York'

export type RecordedFrame = { capturedAt: Date; frame: WeekFrame }

export type ReplayInput = {
  season: number
  week: number
  /** Every recorded frame of the week. Order does not matter; they are sorted here. */
  frames: ReadonlyArray<RecordedFrame>
  players: PlayerDirectory
  /** The public seat a provider roster id sits in, or null for one the demo does not show. */
  seatOf: (rosterId: string) => number | null
  /**
   * The week's kickoffs as the schedule has them NOW. A frame keeps the kickoff it was recorded with,
   * which for a game that was moved can be its old slot. Absent or empty: the last frame's own.
   */
  kickoffs?: readonly number[]
  /** Overrides `NOTE_HOLD_MS`. 0 keeps every key moment. */
  noteHoldMs?: number
}

function round1(n: number): number {
  return Math.round(n * 10) / 10
}

function sameNumbers(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

/** "Sun early", "Sun late", "Mon night": the day and part of the day a window kicked off, US Eastern. */
export function windowLabel(kickoffMs: number): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: GAME_TIME_ZONE, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(kickoffMs))
  const day = parts.find((p) => p.type === 'weekday')?.value ?? ''
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0)
  return `${day} ${hour < 15 ? 'early' : hour < 19 ? 'late' : 'night'}`.trim()
}

/** `count` of `items`, evenly spread, always ending on the last one (the score a window finished on). */
function pickEven<T>(items: readonly T[], count: number): T[] {
  if (count >= items.length) return [...items]
  if (count <= 1) return items.slice(-1)
  const out: T[] = []
  for (let i = 1; i <= count; i += 1) out.push(items[Math.round((i * items.length) / count) - 1])
  return [...new Set(out)]
}

/**
 * Drops key moments until each one left stays up for `holdMs` at the speed a replay of this length
 * plays, the end of the week included (its own line takes over there).
 *
 * Lead changes are placed first, the LATEST of a cluster winning: when a lead changes hands twice in a
 * second, the line that stays must name the team that kept it. Big plays then fill the room that is
 * left, the biggest first.
 */
export function spaceNotes(steps: readonly DemoReplayStep[], holdMs: number): DemoReplayStep[] {
  const gap = Math.ceil(holdMs / stepMsFor(steps.length))
  if (gap <= 0) return [...steps]
  const end = steps.length - 1
  const candidates = steps.flatMap((s, i) => (s.note ? [{ i, note: s.note }] : []))
  const order = [
    ...candidates.filter((c) => c.note.kind === 'lead').sort((a, b) => b.i - a.i),
    ...candidates.filter((c) => c.note.kind === 'play').sort((a, b) => (b.note.added ?? 0) - (a.note.added ?? 0) || a.i - b.i),
  ]
  const kept: number[] = []
  for (const { i } of order) if (end - i >= gap && kept.every((k) => Math.abs(k - i) >= gap)) kept.push(i)
  return steps.map((s, i) => (s.note && !kept.includes(i) ? { t: s.t, points: s.points } : s))
}

type Seat = { rosterId: string; slot: number }
type Moment = { t: number; frame: WeekFrame; points: number[] }

/** Each starter's points on one team at one moment, by provider player id. */
function starterPoints(frame: WeekFrame, rosterId: string): Map<string, number> {
  return new Map(frame.rosters.find((r) => r.rosterId === rosterId)?.starters ?? [])
}

/** The starter who added the most between two moments, when that is at least `atLeast`. */
function topMover(before: WeekFrame, after: WeekFrame, rosterId: string, atLeast: number): { playerId: string; added: number } | null {
  const was = starterPoints(before, rosterId)
  let best: { playerId: string; added: number } | null = null
  for (const [playerId, now] of starterPoints(after, rosterId)) {
    const added = round1(now - (was.get(playerId) ?? 0))
    if (added >= atLeast && (!best || added > best.added)) best = { playerId, added }
  }
  return best
}

/**
 * The replay, or null when the recording cannot carry one: fewer than two teams the demo shows, or
 * too few score changes (`REPLAY_MIN_STEPS`).
 */
export function buildWeekReplay(input: ReplayInput): DemoReplay | null {
  const frames = [...input.frames].sort((a, b) => a.capturedAt.getTime() - b.capturedAt.getTime())
  const last = frames[frames.length - 1]
  if (!last) return null

  // The teams, from the pairings of the last frame (every team is in them; lineups only appear once a
  // team's players have scored).
  const seats: Seat[] = []
  for (const t of last.frame.teams) {
    const slot = input.seatOf(t.rosterId)
    if (slot != null && !seats.some((s) => s.slot === slot)) seats.push({ rosterId: t.rosterId, slot })
  }
  seats.sort((a, b) => a.slot - b.slot)
  if (seats.length < 2) return null

  // Only the moments a team score moved. The first frame counts when the recording began mid-game.
  const zeros = seats.map(() => 0)
  const moments: Moment[] = []
  let shown: readonly number[] = zeros
  for (const f of frames) {
    const points = seats.map((s) => round1(teamPointsInFrame(f.frame, s.rosterId)))
    if (sameNumbers(points, shown)) continue
    moments.push({ t: f.capturedAt.getTime(), frame: f.frame, points })
    shown = points
  }
  if (moments.length < REPLAY_MIN_STEPS) return null

  // Windows, from the kickoffs of the week. A moment belongs to the last window that had kicked off.
  const listed = input.kickoffs?.length ? input.kickoffs : last.frame.games.map((g) => (g.startTime ? Date.parse(g.startTime) : NaN))
  const kickoffs = [...new Set(listed.filter((ms) => Number.isFinite(ms)))].sort((a, b) => a - b)
  const opens: Array<{ at: number; label: string }> = []
  for (const k of kickoffs) {
    const label = windowLabel(k)
    const open = opens[opens.length - 1]
    if (open && (k - open.at <= SAME_WINDOW_MS || open.label === label)) continue
    opens.push({ at: k, label })
  }
  if (opens.length === 0) opens.push({ at: -Infinity, label: 'Games' })
  const groups: Moment[][] = opens.map(() => [])
  for (const m of moments) {
    let w = 0
    for (let i = 0; i < opens.length; i += 1) if (opens[i].at <= m.t) w = i
    groups[w].push(m)
  }

  // Cut down to the step budget, each window keeping its share and at least its final score.
  const total = moments.length
  let budget = groups.map((g) => (g.length === 0 ? 0 : total <= REPLAY_MAX_STEPS ? g.length : Math.max(1, Math.floor((REPLAY_MAX_STEPS * g.length) / total))))
  while (budget.reduce((a, b) => a + b, 0) > REPLAY_MAX_STEPS) {
    const biggest = budget.indexOf(Math.max(...budget))
    budget = budget.map((b, i) => (i === biggest ? b - 1 : b))
  }

  const pairs = new Map<number, number[]>()
  for (const t of last.frame.teams) {
    const seat = seats.findIndex((s) => s.rosterId === t.rosterId)
    if (seat < 0 || t.matchupId == null) continue
    pairs.set(t.matchupId, [...(pairs.get(t.matchupId) ?? []), seat])
  }
  const games = [...pairs.values()].filter((p) => p.length === 2)
  const playerName = (id: string): string | null => input.players[id]?.name ?? null
  const leader = (points: readonly number[], [a, b]: number[]): number | null => (points[a] === points[b] ? null : points[a] > points[b] ? a : b)

  /** One line for the most telling thing between two steps: a lead changing hands, else one big play. */
  function noteFor(prev: Moment | null, cur: Moment): { note?: DemoReplayNote } {
    if (!prev) return {}
    for (const game of games) {
      const was = leader(prev.points, game)
      const now = leader(cur.points, game)
      if (was == null || now == null || was === now) continue
      const trailing = game[0] === now ? game[1] : game[0]
      const up = round1(cur.points[now] - cur.points[trailing])
      const credit = topMover(prev.frame, cur.frame, seats[now].rosterId, LEAD_CREDIT_POINTS)
      const who = credit ? playerName(credit.playerId) : null
      const slot = seats[now].slot
      return { note: who && credit ? { kind: 'lead', slot, up, player: who, added: credit.added } : { kind: 'lead', slot, up } }
    }
    let best: { seat: number; playerId: string; added: number } | null = null
    seats.forEach((s, seat) => {
      const mover = topMover(prev.frame, cur.frame, s.rosterId, BIG_PLAY_POINTS)
      if (mover && (!best || mover.added > best.added)) best = { seat, ...mover }
    })
    const play = best as { seat: number; playerId: string; added: number } | null
    const who = play ? playerName(play.playerId) : null
    return play && who ? { note: { kind: 'play', slot: seats[play.seat].slot, player: who, added: play.added } } : {}
  }

  const windows: DemoReplayWindow[] = []
  const steps: DemoReplayStep[] = []
  let before: Moment | null = null
  groups.forEach((group, w) => {
    const kept = pickEven(group, budget[w])
    if (kept.length === 0) return
    windows.push({ label: opens[w].label, from: steps.length })
    for (const m of kept) {
      steps.push({ t: m.t, points: m.points, ...noteFor(before, m) })
      before = m
    }
  })
  return { v: 1, season: input.season, week: input.week, slots: seats.map((s) => s.slot), windows, steps: spaceNotes(steps, input.noteHoldMs ?? NOTE_HOLD_MS) }
}
