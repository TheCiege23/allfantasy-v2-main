/**
 * Pure shaping for the Record Book reads (lib/league-settings-hub/recordBookReads.ts). No Prisma,
 * no loader imports — so unit tests and client code can use these without the server data chain.
 */

import type { StoryData } from '@/lib/storyline-studio/types'

export type PlayerHighScoreRow = {
  rank: number
  playerId: string
  playerName: string
  teamName: string
  season: number
  week: number
  points: number
}

/**
 * The biggest single-week STARTER scores. Bench points never counted for anyone, and a player the
 * loader could not name is left out (the story loader never writes about an unnamed player either).
 */
export function topPlayerScores(
  data: Pick<StoryData, 'playerWeeks' | 'playerNames' | 'teams'>,
  limit = 10,
): PlayerHighScoreRow[] {
  return data.playerWeeks
    .filter((w) => w.starter && w.points > 0 && data.playerNames.has(w.playerId) && data.teams.has(w.team))
    .slice()
    .sort((a, b) => b.points - a.points || b.season - a.season || a.week - b.week)
    .slice(0, Math.max(0, limit))
    .map((w, i) => ({
      rank: i + 1,
      playerId: w.playerId,
      playerName: data.playerNames.get(w.playerId)!,
      teamName: data.teams.get(w.team)!.name,
      season: w.season,
      week: w.week,
      points: Math.round(w.points * 100) / 100,
    }))
}

export type TeamHighScoreRow = {
  rank: number
  teamName: string
  season: number
  week: number
  points: number
}

/**
 * The biggest single-week TEAM scores from final head-to-head results — both sides of every final
 * fixture. A scheduled or live game (`final: false`) is not a result and never counts.
 */
export function topTeamScores(data: Pick<StoryData, 'fixtures' | 'teams'>, limit = 10): TeamHighScoreRow[] {
  const sides: Array<{ team: string; season: number; week: number; points: number }> = []
  for (const f of data.fixtures) {
    if (!f.final) continue
    sides.push({ team: f.a, season: f.season, week: f.week, points: f.scoreA }, { team: f.b, season: f.season, week: f.week, points: f.scoreB })
  }
  return sides
    .filter((s) => s.points > 0 && data.teams.has(s.team))
    .sort((a, b) => b.points - a.points || b.season - a.season || a.week - b.week)
    .slice(0, Math.max(0, limit))
    .map((s, i) => ({ rank: i + 1, teamName: data.teams.get(s.team)!.name, season: s.season, week: s.week, points: Math.round(s.points * 100) / 100 }))
}

/** One row of the Record Book's "Weekly high scores" list. */
export type WeeklyHighScoreView = { rank: number; holder: string; season: number; week: number; value: string }

/**
 * What the Record Book shows under "Weekly high scores": one team's score in ONE week, from the
 * league's final head-to-head results (`topTeamScores`), and nothing else.
 *
 * ⚠ NOT the record-book engine's `highest_score` rows. This list used to prefer them whenever the
 * engine had run, and they are not weekly scores: lib/record-book-engine/RecordDetector.ts built
 * `highest_score` from `SeasonResult.pointsFor`, a team's points for the whole season, one row per
 * season (the type is retired now, see RETIRED_RECORD_TYPES; old rows remain in the table). A league
 * that had finished a season therefore read "1,650.40" under "Weekly high scores",
 * with a season and no week. A row here must carry a week; a number with no week is not a weekly score.
 *
 * `undefined` = still loading, `null` = the read failed, `[]` = loaded and no final week yet.
 */
export function weeklyHighScores(
  loaded: { teamRows?: readonly TeamHighScoreRow[]; teamSeasons?: readonly number[] } | null | undefined,
): { rows: WeeklyHighScoreView[] | null | undefined; seasons: number[] | null } {
  if (loaded === undefined) return { rows: undefined, seasons: null }
  if (loaded === null) return { rows: null, seasons: null }
  const rows = (loaded.teamRows ?? [])
    .filter((r) => Number.isFinite(r.points) && Number.isInteger(r.week) && r.week > 0)
    .map((r, i) => ({ rank: i + 1, holder: r.teamName, season: r.season, week: r.week, value: r.points.toFixed(2) }))
  return { rows, seasons: rows.length && loaded.teamSeasons?.length ? [...loaded.teamSeasons] : null }
}

/** One starter whose points the league office's stats changed after the week sealed. */
export type CorrectionChange = {
  player: string
  position: string | null
  team: string
  before: number
  after: number
  delta: number
}

export type CorrectionWeek = {
  week: number
  /** Every stored score for the week is finalized — past the stat-correction window. */
  final: boolean
  /** When the week was last rescored after stat corrections, if ever. ISO string. */
  rescoredAt: string | null
  /**
   * The players the stat-correction check found changed (lib/stat-corrections/statCorrectionDetector),
   * biggest change first. `[]` = the week was checked and nothing moved; absent = never checked (an
   * imported league, a sport the check does not cover, or a week it has not reached).
   */
  changes?: CorrectionChange[]
}

/**
 * Joins the detector's stored per-week reviews onto the weeks. A reviewed week the score rows do not
 * list is still shown — the review is the evidence that it was played and checked.
 */
export function attachCorrectionChanges(
  weeks: ReadonlyArray<CorrectionWeek>,
  reviews: ReadonlyArray<{ week: number; changes: ReadonlyArray<CorrectionChange> }>,
): CorrectionWeek[] {
  const byWeek = new Map(weeks.map((w) => [w.week, { ...w }]))
  for (const r of reviews) {
    const w = byWeek.get(r.week) ?? { week: r.week, final: false, rescoredAt: null }
    w.changes = [...r.changes].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.player.localeCompare(b.player))
    byWeek.set(r.week, w)
  }
  return [...byWeek.values()].sort((a, b) => a.week - b.week)
}

/**
 * Per-week finalization from grouped score rows, joined with the reprocess markers. A week is
 * final only when it has finalized rows and NO unfinalized ones — a half-finalized week can move.
 */
export function summarizeCorrectionWeeks(
  groups: ReadonlyArray<{ week: number; isFinalized: boolean; count: number }>,
  reprocessed: ReadonlyArray<{ week: number; createdAt: Date }>,
): CorrectionWeek[] {
  const byWeek = new Map<number, { finalized: number; open: number }>()
  for (const g of groups) {
    const cur = byWeek.get(g.week) ?? { finalized: 0, open: 0 }
    if (g.isFinalized) cur.finalized += g.count
    else cur.open += g.count
    byWeek.set(g.week, cur)
  }
  const latest = new Map<number, Date>()
  for (const r of reprocessed) {
    const prev = latest.get(r.week)
    if (!prev || r.createdAt > prev) latest.set(r.week, r.createdAt)
    if (!byWeek.has(r.week)) byWeek.set(r.week, { finalized: 0, open: 0 })
  }
  return [...byWeek.entries()]
    .sort(([a], [b]) => a - b)
    .map(([week, c]) => ({
      week,
      final: c.finalized > 0 && c.open === 0,
      rescoredAt: latest.get(week)?.toISOString() ?? null,
    }))
}

/** One row of the Record Book's "Past seasons" list. */
export type PastSeasonView = {
  year: number
  champion: string | null
  /** A picture that can be loaded as it is (an http(s) or site-relative URL), else null: the row shows initials. */
  championAvatar: string | null
  runnerUp: string | null
}

const COMPLETE_STATUSES = new Set(['complete', 'completed'])
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)
const loadable = (value: unknown): string | null => {
  const url = text(value)
  return url && (/^https?:\/\//i.test(url) || (url.startsWith('/') && !url.startsWith('//'))) ? url : null
}

/**
 * What the Record Book lists under "Past seasons", newest first, from GET /api/leagues/[id]/history.
 *
 * ⚠ THE SEASON BEING PLAYED IS NOT A PAST SEASON. The history read adds the current season as a live
 * entry (status `active` or `setup`) so other screens can show it. This list used to print it as
 * "2026 Season · Champion not recorded", which reads as a finished season somebody forgot to record.
 * The newest season is left out when it has no champion and its status says it is still going.
 * An OLDER season with no champion stays, whatever its status says: it was played, and "Champion not
 * recorded" is the true thing to say about it.
 *
 * A champion's picture is passed on only when it is a URL the browser can load. Some imports store a
 * bare platform id there, and a broken image is worse than initials.
 *
 * `undefined` = the read has no season list (still loading or failed), `[]` = no past season yet.
 */
export function pastSeasonsFor(rows: ReadonlyArray<Record<string, unknown>> | null | undefined): PastSeasonView[] | undefined {
  if (!rows) return undefined
  const seasons = rows
    .map((s) => ({ year: Number(s.season), champion: text(s.championName), avatar: loadable(s.championAvatar), runnerUp: text(s.runnerUpName), status: text(s.status)?.toLowerCase() ?? null }))
    // A real year only: `Number(null)` and `Number('')` are 0, which would list a season called "0".
    .filter((s) => Number.isInteger(s.year) && s.year >= 1900)
    .sort((a, b) => b.year - a.year)
  const newest = seasons[0]?.year
  return seasons
    .filter((s) => !(s.year === newest && !s.champion && s.status !== null && !COMPLETE_STATUSES.has(s.status)))
    .map((s) => ({ year: s.year, champion: s.champion, championAvatar: s.champion ? s.avatar : null, runnerUp: s.runnerUp }))
}
