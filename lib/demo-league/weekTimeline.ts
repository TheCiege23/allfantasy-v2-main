/**
 * A recorded demo week: how one NFL week unfolded in the demo's source league, moment by moment,
 * kept so a later replay can show a new visitor a Sunday instead of a final score.
 *
 * Pure: no database, no clock, no provider. `weekTimelineStore.ts` reads and writes; this decides.
 *
 * Three kinds of row per recorded week (table `demo_week_frames`):
 *
 *   base     the league as it stood that day: a whole `SourceSnapshot`, the same REAL, identifying
 *            object the live and frozen demo start from. One a day while the week is recorded.
 *   players  the names behind the player ids the frames use. Rewritten only when a new id appears.
 *   frame    one moment: who each team started and benched, every player's points exactly as the
 *            league's own platform scored them, and the NFL scoreboard. Ids, clubs and numbers; no
 *            manager, team or league name.
 *
 * `momentToSnapshot(base, players, frame)` gives back a `SourceSnapshot`, which is what
 * `buildDemoLeagueView` already takes. So a recorded moment reaches a visitor through the SAME view
 * builder and the SAME redactor as the live and frozen demo. Nothing here anonymizes anything, and
 * nothing here may be sent to a visitor: `getDemoContextForSnapshot` in service.ts is the one exit.
 */
import { rosterIdsMatch } from '@/lib/core-app/rosterIdMatch'
import { playoffFinalWeek } from '@/lib/playoff-runtime/playoffFit'
import { normalizeTeamAbbrev } from '@/lib/team-abbrev'
import { normaliseStatus } from '@/lib/live/rollingInsightsAdapter'
import type { SourcePlayer, SourceSnapshot } from './source'

/** A week stops being recorded this long after its last kickoff: the game, then ~12h of stat corrections. */
export const WEEK_CLOSES_AFTER_LAST_KICKOFF_MS = 36 * 60 * 60 * 1000
/** The last game of a week is over about this long after it kicks off: past it there is nothing left to record. */
export const LAST_GAME_LENGTH_MS = 4 * 60 * 60 * 1000
/** While games are on (or within their correction window) a moment is looked at every tick of the live job. */
export const LIVE_FRAME_INTERVAL_MS = 120_000
/** Otherwise every half hour: enough to see a lineup change or a waiver pickup before kickoff. */
export const QUIET_FRAME_INTERVAL_MS = 30 * 60_000
/** A fresh league snapshot at most this often, so trades, pickups and lineups set mid-week are kept. */
export const BASE_REFRESH_MS = 24 * 60 * 60 * 1000

/** What the admin switch stores (platform_config `demo_league.recording.v1`). Absent means off. */
export type RecordingConfig = {
  v: 1
  leagueId: string
  fromWeek: number
  toWeek: number
  startedAt: string
  startedByUserId: string
}

export function serializeRecording(r: RecordingConfig): string {
  return JSON.stringify(r)
}

/** Null for anything that is not a complete recording config: an unreadable switch reads as OFF. */
export function parseRecording(raw: string | null | undefined): RecordingConfig | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<RecordingConfig>
    if (v.v !== 1 || typeof v.leagueId !== 'string' || !v.leagueId) return null
    if (!isWeek(v.fromWeek) || !isWeek(v.toWeek) || v.fromWeek > v.toWeek) return null
    if (typeof v.startedAt !== 'string' || Number.isNaN(new Date(v.startedAt).getTime())) return null
    return {
      v: 1,
      leagueId: v.leagueId,
      fromWeek: v.fromWeek,
      toWeek: v.toWeek,
      startedAt: v.startedAt,
      startedByUserId: typeof v.startedByUserId === 'string' ? v.startedByUserId : '',
    }
  } catch {
    return null
  }
}

export function isWeek(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 30
}

/** First and last kickoff of one NFL week, as the stored schedule has it. */
export type WeekWindow = { week: number; firstKickoff: Date; lastKickoff: Date }

export function weekIsClosed(w: WeekWindow, now: Date): boolean {
  return now.getTime() > w.lastKickoff.getTime() + WEEK_CLOSES_AFTER_LAST_KICKOFF_MS
}

/**
 * Which week a recording is on right now: the earliest week in its range that has not closed.
 * `finished` once every week in the range has closed, which is how a recording stops itself.
 *
 * ⚠ `unknown` IS NOT `finished`. When the schedule has no kickoff for ANY week in the range (an
 * empty read, a season rolled over) nothing can be decided, and deciding "finished" would switch a
 * recording off for good on one bad read. The caller does nothing and asks again next time.
 */
export function activeRecordingWeek(
  rec: Pick<RecordingConfig, 'fromWeek' | 'toWeek'>,
  windows: readonly WeekWindow[],
  now: Date,
): { kind: 'week'; week: number } | { kind: 'finished' } | { kind: 'unknown' } {
  const known = windows.filter((w) => w.week >= rec.fromWeek && w.week <= rec.toWeek).sort((a, b) => a.week - b.week)
  if (known.length === 0) return { kind: 'unknown' }
  const open = known.find((w) => !weekIsClosed(w, now))
  return open ? { kind: 'week', week: open.week } : { kind: 'finished' }
}

/**
 * The weeks an admin may still start recording: football left to play in them, and part of the
 * fantasy league's own season (`lastWeek`, null when the league does not say).
 *
 * Stricter than `weekIsClosed` on purpose. That one keeps a RUNNING recording going through stat
 * corrections; starting one after the last game would record a finished score and call it a week. And
 * the NFL plays a week 18 most fantasy leagues do not: recording it would store a week with no matchups.
 */
export function recordableWeeks(windows: readonly WeekWindow[], now: Date, lastWeek: number | null = null): number[] {
  return windows
    .filter((w) => now.getTime() <= w.lastKickoff.getTime() + LAST_GAME_LENGTH_MS && (lastWeek == null || w.week <= lastWeek))
    .map((w) => w.week)
    .sort((a, b) => a - b)
}

/**
 * The week a Sleeper league's final ends, from its stored settings, or null when they do not say.
 * `playoff_round_type`: 0 one week a round, 1 a two-week final, 2 two weeks a round.
 */
export function lastLeagueWeek(settings: unknown): number | null {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return null
  const s = settings as Record<string, unknown>
  const num = (...values: unknown[]) => {
    for (const v of values) {
      const n = typeof v === 'string' && v.trim() ? Number(v) : v
      if (typeof n === 'number' && Number.isInteger(n) && n > 0) return n
    }
    return null
  }
  const playoffStartWeek = num(s.playoff_week_start, s.playoff_start_week)
  const teams = num(s.playoff_teams, s.playoff_team_count)
  if (playoffStartWeek == null || teams == null) return null
  const type = num(s.playoff_round_type) ?? 0
  return playoffFinalWeek({ playoffStartWeek, teams, weeksPerRound: type === 2 ? 2 : 1, championshipLength: type === 1 ? 2 : null })
}

// ── a frame ─────────────────────────────────────────────────────────────────────────────────

/** `[provider player id, points]`. A tuple, because a week is a thousand frames of these. */
export type FramePlayer = [playerId: string, points: number]
export type FrameRoster = { rosterId: string; starters: FramePlayer[]; bench: FramePlayer[] }
export type FrameTeam = { rosterId: string; matchupId: number | null; pointsFor: number }
export type GamePhase = 'scheduled' | 'in_progress' | 'final'
/** One NFL game, merged from every source that describes it (see `mergeFixtures`). Clubs are abbreviations. */
export type FrameGame = {
  home: string
  away: string
  startTime: string | null
  status: GamePhase
  homeScore: number | null
  awayScore: number | null
}
export type WeekFrame = {
  v: 1
  /** Every game of the week is final, by the same schedule rule the rest of the app uses. */
  final: boolean
  rosters: FrameRoster[]
  teams: FrameTeam[]
  games: FrameGame[]
}

/** Names behind the ids in the frames. Real player names are public, not hidden; kept apart only for size. */
export type PlayerDirectory = Record<string, SourcePlayer>

export const UNLISTED_PLAYER: SourcePlayer = { name: 'Unlisted player', position: null, team: null, headshotUrl: null }

export type FrameInput = {
  /** `LeaguePlayerWeeklyScore` rows for the week. */
  scores: ReadonlyArray<{ playerId: string; rosterId: number | null; isStarter: boolean; points: number }>
  /** `WeeklyMatchup` rows for the week: the pairings, and the team total as last synced. */
  matchups: ReadonlyArray<{ rosterId: string; matchupId: number | null; pointsFor: number }>
  /** `SportsGame` rows for the week, from every source: the typed schedule and the untyped live scores. */
  games: ReadonlyArray<GameRow>
  /** Whether the week is over (`loadFinishedNflWeeks`): decided once, by the app's own rule, and stored. */
  final: boolean
}

export type GameRow = {
  homeTeam: string
  awayTeam: string
  homeScore: number | null
  awayScore: number | null
  status: string | null
  startTime: Date | null
  seasonType: string | null
  fetchedAt: Date
}

/** Null for a game that will not be played as listed (cancelled, postponed): it is left out. */
export function gamePhase(status: string | null | undefined): GamePhase | null {
  const raw = String(status ?? '').trim().toLowerCase()
  if (/cancel|postpon/.test(raw)) return null
  const n = normaliseStatus(raw)
  // TheSportsDB writes FT / AOT for a finished game; ESPN and Rolling Insights write "final".
  if (n === 'final' || /^(ft|aot|finished|status_final(_ot)?)$/.test(raw)) return 'final'
  if (n === 'in_progress' || /^(live|ht|ot)$/.test(raw)) return 'in_progress'
  return 'scheduled'
}

const PHASE_RANK: Record<GamePhase, number> = { scheduled: 0, in_progress: 1, final: 2 }

/**
 * One entry per NFL game, from the several rows that describe it.
 *
 * ⚠ NO SINGLE SOURCE HAS THE WHOLE GAME (production, week 15 of 2026): the typed schedule rows
 * (`rolling_insights`, `api_sports`) carry the kickoff and never a score, and one of them stays
 * "scheduled" for good; the scores arrive on UNTYPED rows (`espn_live`, `thesportsdb`). So a game
 * is keyed by its two clubs, takes the kickoff from the schedule, the furthest-along status any
 * source reports (a stale "scheduled" must not undo a "final"), and the score from the most
 * recently fetched row that has one.
 *
 * ⚠ A MOVED GAME HAS TWO KICKOFFS. Its old slot stays in the source that stopped updating (NFL week 16
 * of 2026: Bengals at Colts, 7:00 PM in one source, played at 4:30 PM in the other), so the kickoff
 * comes from the most recently fetched schedule row, not the first one read.
 */
export function mergeFixtures(rows: ReadonlyArray<GameRow>): FrameGame[] {
  type Acc = FrameGame & { scoreAt: number; kickoff: { typed: boolean; at: number } | null }
  const byClubs = new Map<string, Acc>()
  for (const g of rows) {
    const home = normalizeTeamAbbrev(g.homeTeam)
    const away = normalizeTeamAbbrev(g.awayTeam)
    const phase = gamePhase(g.status)
    if (!home || !away || phase == null) continue
    const key = [home, away].sort().join('|')
    const f: Acc = byClubs.get(key) ?? { home, away, startTime: null, status: 'scheduled', homeScore: null, awayScore: null, scoreAt: -1, kickoff: null }
    if (PHASE_RANK[phase] > PHASE_RANK[f.status]) f.status = phase
    if (g.startTime) {
      // A schedule row beats an untyped one; then the newest; then the later time, so row order never decides.
      const was = f.kickoff
      const is = { typed: g.seasonType === 'regular', at: g.fetchedAt.getTime() }
      const iso = g.startTime.toISOString()
      const newer = !was || is.at > was.at || (is.at === was.at && iso > (f.startTime ?? ''))
      if (!was || (is.typed !== was.typed ? is.typed : newer)) {
        f.startTime = iso
        f.kickoff = is
      }
    }
    if (g.homeScore != null && g.awayScore != null && g.fetchedAt.getTime() > f.scoreAt) {
      // Take the clubs from the row the score came from, so each number stays with its own side.
      f.home = home
      f.away = away
      f.homeScore = g.homeScore
      f.awayScore = g.awayScore
      f.scoreAt = g.fetchedAt.getTime()
    }
    byClubs.set(key, f)
  }
  return [...byClubs.entries()]
    .sort(([ka, a], [kb, b]) => byText(`${a.startTime ?? ''}|${ka}`, `${b.startTime ?? ''}|${kb}`))
    .map(([, f]) => ({ home: f.home, away: f.away, startTime: f.startTime, status: f.status, homeScore: f.homeScore, awayScore: f.awayScore }))
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * One moment, in a FIXED order. The order is the point: the store saves a frame only when its
 * bytes differ from the last one, so two reads of an unchanged week must serialize identically
 * however the database happened to return the rows.
 */
export function buildWeekFrame(input: FrameInput): WeekFrame {
  const byRoster = new Map<string, FrameRoster>()
  for (const s of input.scores) {
    if (s.rosterId == null || !s.playerId) continue
    const key = String(s.rosterId)
    const r = byRoster.get(key) ?? { rosterId: key, starters: [], bench: [] }
    ;(s.isStarter ? r.starters : r.bench).push([s.playerId, round2(s.points)])
    byRoster.set(key, r)
  }
  const rosters = [...byRoster.values()]
    .map((r) => ({
      rosterId: r.rosterId,
      starters: [...r.starters].sort((a, b) => byText(a[0], b[0])),
      bench: [...r.bench].sort((a, b) => byText(a[0], b[0])),
    }))
    .sort((a, b) => byText(a.rosterId, b.rosterId))

  const teams = input.matchups
    .map((m) => ({ rosterId: String(m.rosterId), matchupId: m.matchupId, pointsFor: round2(m.pointsFor) }))
    .sort((a, b) => byText(a.rosterId, b.rosterId))

  return { v: 1, final: input.final, rosters, teams, games: mergeFixtures(input.games) }
}

/** Null for anything that is not a whole frame, so a damaged row is skipped rather than half-read. */
export function parseWeekFrame(raw: unknown): WeekFrame | null {
  if (!raw || typeof raw !== 'object') return null
  const f = raw as Partial<WeekFrame>
  if (f.v !== 1 || typeof f.final !== 'boolean') return null
  if (!Array.isArray(f.rosters) || !Array.isArray(f.teams) || !Array.isArray(f.games)) return null
  for (const r of f.rosters) {
    if (!r || typeof r.rosterId !== 'string' || !Array.isArray(r.starters) || !Array.isArray(r.bench)) return null
  }
  for (const t of f.teams) {
    if (!t || typeof t.rosterId !== 'string' || typeof t.pointsFor !== 'number') return null
  }
  return f as WeekFrame
}

/** Every player id a frame names. */
export function framePlayerIds(frame: WeekFrame): string[] {
  const ids = new Set<string>()
  for (const r of frame.rosters) {
    for (const [id] of r.starters) ids.add(id)
    for (const [id] of r.bench) ids.add(id)
  }
  return [...ids]
}

/**
 * A team's score at this moment. Its starters' points when the frame has its lineup (on Sleeper the
 * team total IS that sum: checked on production, 12 of 12 teams to the cent), else the team total as
 * the slower league sync last stored it.
 */
export function teamPointsInFrame(frame: WeekFrame, rosterId: string): number {
  const roster = frame.rosters.find((r) => r.rosterId === rosterId)
  if (roster && roster.starters.length > 0) return round2(roster.starters.reduce((sum, [, pts]) => sum + pts, 0))
  return frame.teams.find((t) => t.rosterId === rosterId)?.pointsFor ?? 0
}

// ── a frame, read back ──────────────────────────────────────────────────────────────────────

/**
 * The league as it looked at one recorded moment, in the shape the demo already serves.
 *
 *   - Weeks before `week` keep the base's results. `week` takes the frame's scores. Later weeks
 *     keep only their pairings, at 0–0, exactly as a frozen week does.
 *   - The demo stays on `week` (`pinnedWeek`), and while the week is not final it is marked as the
 *     one being played, so standings do not count it yet.
 *   - A team the frame has a lineup for shows that lineup; a team that has not played yet keeps the
 *     roster from the base.
 *
 * ⚠ The result is as REAL as the base it was built from. It goes to `buildDemoLeagueView` and
 * nowhere else.
 */
export function momentToSnapshot(
  base: SourceSnapshot,
  players: PlayerDirectory,
  frame: WeekFrame,
  week: number,
): SourceSnapshot {
  const final = frame.final
  const season = base.weekRows.length ? Math.max(...base.weekRows.map((r) => r.seasonYear)) : base.league.season

  const frameRows = frame.teams.map((t) => {
    const mine = teamPointsInFrame(frame, t.rosterId)
    const opponent = t.matchupId == null ? null : frame.teams.find((o) => o.matchupId === t.matchupId && o.rosterId !== t.rosterId)
    const theirs = opponent ? teamPointsInFrame(frame, opponent.rosterId) : 0
    return {
      seasonYear: season,
      week,
      rosterId: t.rosterId,
      matchupId: t.matchupId,
      pointsFor: mine,
      pointsAgainst: theirs,
      // Same rule as the league sync: a win needs an opponent, and only a finished week has winners.
      win: final && opponent && mine > theirs ? 1 : 0,
    }
  })

  const weekRows = [
    ...base.weekRows
      .filter((r) => r.week !== week || frameRows.length === 0)
      .map((r) => (r.week <= week ? { ...r } : { ...r, pointsFor: 0, pointsAgainst: 0, win: 0 })),
    ...frameRows,
  ]

  const nameOf = (id: string): SourcePlayer => players[id] ?? UNLISTED_PLAYER
  const rosters = base.rosters.map((r) => {
    const team = base.teams.find((t) => t.key === r.teamKey)
    const inFrame = team ? frame.rosters.find((fr) => rosterIdsMatch(team.externalId, fr.rosterId)) : undefined
    if (!inFrame || inFrame.starters.length + inFrame.bench.length === 0) return r
    const slots = r.starters.length + r.emptyStarterSlots
    return {
      teamKey: r.teamKey,
      starters: inFrame.starters.map(([id]) => nameOf(id)),
      bench: inFrame.bench.map(([id]) => nameOf(id)),
      emptyStarterSlots: Math.max(0, slots - inFrame.starters.length),
    }
  })

  return { ...base, weekRows, rosters, inProgressWeek: final ? null : week, pinnedWeek: week }
}
