/**
 * Record Book › League Records and Rivalries: the view model. Pure: no React, no fetch.
 *
 * Both sections read ONE payload: the league's head-to-head history (`LeagueH2HPayload`,
 * /api/league/h2h). That payload is built from every synced game: the live Sleeper chain for a
 * Sleeper league, the imported matchup facts for ESPN, Yahoo, MFL, Fantrax and the rest. Until
 * 2026-12-14 only the Sleeper league page's Legacy tab drew it, so an imported league had the data
 * and no screen. Nothing here recomputes a record; it only picks, orders and labels what the payload
 * already says, so the two screens cannot disagree.
 *
 * ⚠ A manager is the payload's `ownerId`, never a name. Two managers can share a display name, and
 * one manager can change theirs; the name is only what is shown.
 */
import type { H2HManager, H2HOpponentRecord, LeagueH2HPayload } from '@/lib/league-history/sleeperH2HService'

/** What /api/league/h2h answers. */
export type LeagueH2HResponse =
  | { supported: false; platform: string }
  | { supported: true; viewerSleeperUserId: string | null; h2h: LeagueH2HPayload | null; error?: string }

export type LeagueRecordKey =
  | 'highestWeek'
  | 'lowestWeek'
  | 'biggestBlowout'
  | 'closestGame'
  | 'longestWinStreak'
  | 'longestLossStreak'
  | 'mostSeasonPoints'
  | 'bestSeasonAvg'

/** One record, as data. The component turns it into words in the viewer's language. */
export type LeagueRecordRow =
  | { key: 'highestWeek' | 'lowestWeek'; ownerId: string; holder: string; points: number; season: string; week: number }
  | { key: 'biggestBlowout' | 'closestGame'; ownerId: string; holder: string; loser: string; margin: number; season: string; week: number }
  | {
      key: 'longestWinStreak' | 'longestLossStreak'
      ownerId: string
      holder: string
      length: number
      fromSeason: string
      fromWeek: number
      toSeason: string
      toWeek: number
      active: boolean
    }
  | { key: 'mostSeasonPoints'; ownerId: string; holder: string; points: number; season: string; games: number }
  | { key: 'bestSeasonAvg'; ownerId: string; holder: string; avg: number; season: string; games: number }

function nameOf(h2h: LeagueH2HPayload, ownerId: string | null | undefined): string | null {
  if (!ownerId) return null
  return h2h.managers.find((m) => m.ownerId === ownerId)?.name ?? null
}

/**
 * The league's all-time records, in reading order. A record the payload does not have is left out,
 * and so is one whose holder is not among the league's managers: a row that says "Manager" with a
 * number beside it names nobody.
 */
export function buildLeagueRecordRows(h2h: LeagueH2HPayload): LeagueRecordRow[] {
  const r = h2h.records
  const rows: LeagueRecordRow[] = []
  for (const key of ['highestWeek', 'lowestWeek'] as const) {
    const rec = r[key]
    const holder = nameOf(h2h, rec?.ownerId)
    if (rec && holder) rows.push({ key, ownerId: rec.ownerId, holder, points: rec.points, season: rec.season, week: rec.week })
  }
  for (const key of ['biggestBlowout', 'closestGame'] as const) {
    const rec = r[key]
    const holder = nameOf(h2h, rec?.winnerOwnerId)
    const loser = nameOf(h2h, rec?.loserOwnerId)
    if (rec && holder && loser) rows.push({ key, ownerId: rec.winnerOwnerId, holder, loser, margin: Math.abs(rec.margin), season: rec.season, week: rec.week })
  }
  for (const key of ['longestWinStreak', 'longestLossStreak'] as const) {
    const rec = r[key]
    const holder = nameOf(h2h, rec?.ownerId)
    // One game is not a streak.
    if (rec && holder && rec.length >= 2) {
      rows.push({ key, ownerId: rec.ownerId, holder, length: rec.length, fromSeason: rec.fromSeason, fromWeek: rec.fromWeek, toSeason: rec.toSeason, toWeek: rec.toWeek, active: rec.active })
    }
  }
  // The two season records sit together, the total first. `games` is the weeks the manager scored in.
  const most = r.mostSeasonPoints
  const mostHolder = nameOf(h2h, most?.ownerId)
  if (most && mostHolder) rows.push({ key: 'mostSeasonPoints', ownerId: most.ownerId, holder: mostHolder, points: most.points, season: most.season, games: most.games })
  const best = r.bestSeasonAvg
  const bestHolder = nameOf(h2h, best?.ownerId)
  if (best && bestHolder) rows.push({ key: 'bestSeasonAvg', ownerId: best.ownerId, holder: bestHolder, avg: best.avg, season: best.season, games: best.games })
  return rows
}

/** Managers in the order the pickers list them: by name, the way a person looks one up. */
export function rivalryManagers(h2h: LeagueH2HPayload): H2HManager[] {
  return [...h2h.managers].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.ownerId.localeCompare(b.ownerId))
}

function gamesOf(o: H2HOpponentRecord): number {
  return o.wins + o.losses + o.ties
}

/**
 * The opponent a manager's picker opens on: the one they have played most, then the closest record,
 * then the payload's own order. Null when they have played nobody.
 */
export function topOpponentId(manager: H2HManager, managers: readonly H2HManager[]): string | null {
  const known = new Set(managers.map((m) => m.ownerId))
  const played = manager.byOpponent.filter((o) => o.opponentOwnerId !== manager.ownerId && known.has(o.opponentOwnerId) && gamesOf(o) > 0)
  if (!played.length) return null
  const order = new Map(managers.map((m, i) => [m.ownerId, i]))
  const best = [...played].sort(
    (a, b) =>
      gamesOf(b) - gamesOf(a) ||
      Math.abs(a.wins - a.losses) - Math.abs(b.wins - b.losses) ||
      (order.get(a.opponentOwnerId) ?? 0) - (order.get(b.opponentOwnerId) ?? 0),
  )[0]
  return best?.opponentOwnerId ?? null
}

/**
 * Who the Rivalries section opens on: the viewer when the payload knows them (a Sleeper league),
 * otherwise the first manager by name; against the opponent they have played most.
 */
export function defaultRivalryPair(h2h: LeagueH2HPayload, viewerOwnerId: string | null | undefined): { aId: string; bId: string } | null {
  const managers = rivalryManagers(h2h)
  if (managers.length < 2) return null
  const a = (viewerOwnerId ? managers.find((m) => m.ownerId === viewerOwnerId) : null) ?? managers[0]
  const bId = topOpponentId(a, managers) ?? managers.find((m) => m.ownerId !== a.ownerId)?.ownerId
  return bId ? { aId: a.ownerId, bId } : null
}

export type RivalrySummary = {
  a: H2HManager
  b: H2HManager
  /** From A's side. */
  wins: number
  losses: number
  ties: number
  games: number
  /** A's average margin over B; positive when A outscores B. */
  avgMargin: number
  /** Their closest game: the margin, and which of the two won it. */
  closest: { season: string; week: number; margin: number; winner: 'a' | 'b' | 'tie' } | null
}

/**
 * Two managers, head to head. Null when either is not in the league or they are the same manager.
 * `games` is 0 when they have never met: the caller says so instead of printing 0-0.
 */
export function rivalrySummary(h2h: LeagueH2HPayload, aId: string | null | undefined, bId: string | null | undefined): RivalrySummary | null {
  if (!aId || !bId || aId === bId) return null
  const a = h2h.managers.find((m) => m.ownerId === aId)
  const b = h2h.managers.find((m) => m.ownerId === bId)
  if (!a || !b) return null
  const rec = a.byOpponent.find((o) => o.opponentOwnerId === bId)
  if (!rec) return { a, b, wins: 0, losses: 0, ties: 0, games: 0, avgMargin: 0, closest: null }
  return {
    a,
    b,
    wins: rec.wins,
    losses: rec.losses,
    ties: rec.ties,
    games: gamesOf(rec),
    avgMargin: rec.avgMargin,
    closest: rec.closest
      ? {
          season: rec.closest.season,
          week: rec.closest.week,
          margin: Math.abs(rec.closest.margin),
          // The payload signs the margin from A's side.
          winner: rec.closest.margin > 0 ? 'a' : rec.closest.margin < 0 ? 'b' : 'tie',
        }
      : null,
  }
}

/** "7-4", or "7-4-1" when there is a tie to show. */
export function formatHeadToHead(wins: number, losses: number, ties: number): string {
  return ties > 0 ? `${wins}-${losses}-${ties}` : `${wins}-${losses}`
}

/** A score or a margin, to one decimal unless the league scores in hundredths. */
export function formatPoints(n: number): string {
  if (!Number.isFinite(n)) return '0.0'
  const hundredths = Math.abs(Math.round(n * 100) - Math.round(n * 10) * 10) > 0
  return n.toFixed(hundredths ? 2 : 1)
}
