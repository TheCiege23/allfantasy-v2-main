/**
 * Playing a prepared replay (types.ts `DemoReplay`) on the demo home. Pure, and safe to import from a
 * client component: it knows the replay's shape and the scoreboard's, and nothing of where either
 * came from.
 *
 * POSITIONS. A replay with N steps has N + 1 places to stand:
 *
 *   0        before kickoff, every team on 0.0
 *   1 … N-1  after that many steps
 *   N        the end
 *
 * At the end the page shows the frozen week it already had, not the last step: the frozen scores are
 * the ones the standings beside them were built from, and a stat correction made after the last
 * recorded moment would otherwise leave the two a fraction apart.
 */
import type { LeagueScoreboard } from '@/lib/core-app/leagueScoreboard'
import type { DemoReplay, DemoReplayNote } from './types'

/** How long a whole replay takes at normal speed, whatever its number of steps. */
export const REPLAY_TARGET_MS = 75_000
const SLOWEST_STEP_MS = 600
const FASTEST_STEP_MS = 150

/** Milliseconds between steps at normal speed, for a replay of that many steps. */
export function stepMsFor(steps: number): number {
  const even = REPLAY_TARGET_MS / Math.max(1, steps)
  return Math.round(Math.min(SLOWEST_STEP_MS, Math.max(FASTEST_STEP_MS, even)))
}

/** Whole seconds a replay of that many steps runs for at normal speed. The admin screen is told only the count. */
export function secondsFor(steps: number): number {
  return Math.max(1, Math.round((steps * stepMsFor(steps)) / 1000))
}

/** Milliseconds between steps at normal speed. */
export function replayStepMs(replay: DemoReplay): number {
  return stepMsFor(replay.steps.length)
}

/** Whole seconds a replay runs for at normal speed, for the line under the button. */
export function replaySeconds(replay: DemoReplay): number {
  return secondsFor(replay.steps.length)
}

function isFiniteNumber(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n)
}

/** A key moment rebuilt field by field, so nothing but the fields the type names can ride along. */
function parseNote(raw: unknown, slots: readonly number[]): DemoReplayNote | null {
  if (!raw || typeof raw !== 'object') return null
  const n = raw as Record<string, unknown>
  if (!isFiniteNumber(n.slot) || !slots.includes(n.slot)) return null
  const player = typeof n.player === 'string' && n.player ? n.player : null
  if (n.kind === 'play') return player && isFiniteNumber(n.added) ? { kind: 'play', slot: n.slot, player, added: n.added } : null
  if (n.kind !== 'lead' || !isFiniteNumber(n.up)) return null
  return player && isFiniteNumber(n.added) ? { kind: 'lead', slot: n.slot, up: n.up, player, added: n.added } : { kind: 'lead', slot: n.slot, up: n.up }
}

/**
 * Null for anything that is not a whole replay. A damaged stored value must read as "no replay", so
 * the page falls back to the plain frozen week instead of playing half of one.
 */
export function parseDemoReplay(raw: unknown): DemoReplay | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Partial<DemoReplay>
  if (r.v !== 1 || !Number.isInteger(r.season) || !Number.isInteger(r.week)) return null
  if (!Array.isArray(r.slots) || r.slots.length < 2 || !r.slots.every((s) => Number.isInteger(s) && s > 0)) return null
  if (new Set(r.slots).size !== r.slots.length) return null
  if (!Array.isArray(r.steps) || r.steps.length === 0 || !Array.isArray(r.windows) || r.windows.length === 0) return null
  let lastT = -Infinity
  const steps: DemoReplay['steps'] = []
  for (const s of r.steps) {
    if (!s || !isFiniteNumber(s.t) || s.t < lastT) return null
    if (!Array.isArray(s.points) || s.points.length !== r.slots.length || !s.points.every(isFiniteNumber)) return null
    const note = s.note === undefined ? null : parseNote(s.note, r.slots)
    if (s.note !== undefined && !note) return null
    lastT = s.t
    steps.push(note ? { t: s.t, points: [...s.points], note } : { t: s.t, points: [...s.points] })
  }
  let lastFrom = -1
  const windows: DemoReplay['windows'] = []
  for (const w of r.windows) {
    if (!w || typeof w.label !== 'string' || !w.label || !Number.isInteger(w.from) || w.from <= lastFrom || w.from >= steps.length) return null
    lastFrom = w.from
    windows.push({ label: w.label, from: w.from })
  }
  if (windows[0].from !== 0) return null
  return { v: 1, season: r.season as number, week: r.week as number, slots: [...r.slots], windows, steps }
}

/** Keep a position inside 0 … N. */
export function clampPosition(replay: DemoReplay, pos: number): number {
  return Math.max(0, Math.min(replay.steps.length, Math.round(pos)))
}

/** The step a position shows, or null before kickoff and at the end. */
function stepAt(replay: DemoReplay, pos: number): DemoReplay['steps'][number] | null {
  return pos >= 1 && pos < replay.steps.length ? replay.steps[pos - 1] : null
}

/** Which window a position is in, or -1 before kickoff and at the end. */
export function windowAt(replay: DemoReplay, pos: number): number {
  if (!stepAt(replay, pos)) return -1
  let w = 0
  replay.windows.forEach((win, i) => {
    if (win.from <= pos - 1) w = i
  })
  return w
}

/** The position that starts a window: the first score of it is on screen. */
export function windowStart(replay: DemoReplay, w: number): number {
  return clampPosition(replay, (replay.windows[w]?.from ?? 0) + 1)
}

/** The newest key moment at or before a position, so the line does not blank between plays. */
export function noteAt(replay: DemoReplay, pos: number): DemoReplayNote | null {
  if (!stepAt(replay, pos)) return null
  for (let i = pos - 1; i >= 0; i -= 1) {
    const note = replay.steps[i].note
    if (note) return note
  }
  return null
}

/** A key moment in words, with the name the page shows for that seat. Plain wording on purpose: these come from rules, not from Chimmy. */
export function noteText(note: DemoReplayNote, teamName: string): string {
  if (note.kind === 'play') return `Big play: ${note.player} adds ${note.added.toFixed(1)} for ${teamName}.`
  const up = note.up.toFixed(1)
  return note.player && note.added != null
    ? `Lead change: ${teamName} now up ${up} after ${note.player} added ${note.added.toFixed(1)}.`
    : `Lead change: ${teamName} now up ${up}.`
}

/** "Sunday 2:14 PM ET". US Eastern on purpose: it is the clock the games were played to. */
export function replayClock(replay: DemoReplay, pos: number): string | null {
  const step = stepAt(replay, pos)
  if (!step) return null
  const text = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date(step.t))
  // Newer runtimes put a narrow no-break space before AM/PM and older ones a plain space; one text either way.
  return `${text.replace(',', '').replace(/[\u202f\u00a0]/g, ' ')} ET`
}

const SEAT_PREFIX = 'demo-'

/** The seat a demo scoreboard team sits in (`demoScoreboard` writes `demo-<slot>`). */
function seatOfTeam(rosterId: string): number | null {
  if (!rosterId.startsWith(SEAT_PREFIX)) return null
  const n = Number(rosterId.slice(SEAT_PREFIX.length))
  return Number.isInteger(n) ? n : null
}

/**
 * The scoreboard as it stood at a position. The board passed in is the frozen week's; it comes back
 * untouched at the end (see the top of this file) and with every score replaced anywhere else. A
 * team the replay does not know keeps the score it had.
 */
export function scoreboardAt(board: LeagueScoreboard, replay: DemoReplay, pos: number): LeagueScoreboard {
  if (pos >= replay.steps.length) return board
  const step = stepAt(replay, pos)
  const pointsOf = (rosterId: string, fallback: number | null): number | null => {
    const seat = seatOfTeam(rosterId)
    const i = seat == null ? -1 : replay.slots.indexOf(seat)
    if (i < 0) return fallback
    return step ? step.points[i] : 0
  }
  const games = board.games.map((g) => {
    const teams = g.teams.map((t) => ({ ...t, points: pointsOf(t.rosterId, t.points) }))
    const [a, b] = teams
    const played = a?.points != null && b?.points != null
    return { ...g, teams, unplayed: false, margin: played ? Math.round(Math.abs(a.points! - b.points!) * 10) / 10 : null }
  })
  return { ...board, games, allUnplayed: false, unpaired: board.unpaired.map((t) => ({ ...t, points: pointsOf(t.rosterId, t.points) })) }
}
