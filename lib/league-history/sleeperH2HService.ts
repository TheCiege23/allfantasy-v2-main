import 'server-only'

import { prisma } from '@/lib/prisma'

/**
 * sleeperH2HService — the Legacy deep sync: every week's matchups across every
 * season in the league chain → real manager-vs-manager records and scoring
 * profiles. This is the sync the Legacy tab's honesty card promised.
 *
 *  - Head-to-head: W–L–T per manager pair, average margin, closest game.
 *  - Scoring profile per manager: games, average, high, low, consistency
 *    (stdev), top-half weeks (finished above the weekly median — the "would
 *    you have won a random matchup" rate).
 *  - Trend per manager: last-3-completed-weeks average vs season average in
 *    the newest season (up / down / flat), counted, not vibes.
 *
 * Completed seasons cache for a year (they never change); the aggregate and
 * the in-progress season refresh on the 6h cycle. Anything unfetchable lands
 * in `missing` and renders as absence.
 */

const SLEEPER = 'https://api.sleeper.app/v1'
const SEASON_PREFIX = 'h2h:season:v1:'
/** Exported so the weekly recap sweep can tell a league whose history is already cached (cheap) from one that is not. */
export const AGG_PREFIX = 'h2h:v2:'
const AGG_TTL_MS = 6 * 60 * 60 * 1000
const COMPLETE_TTL_MS = 365 * 24 * 60 * 60 * 1000
const MAX_CHAIN = 12
const MAX_WEEKS = 18

async function j<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${SLEEPER}${path}`, { cache: 'no-store' })
    if (!res.ok) return null
    return (await res.json()) as T
  } catch {
    return null
  }
}

/** One Sleeper GET by path; null when it failed. */
export type SleeperRead = <T>(path: string) => Promise<T | null>

/**
 * The same reader, asking Sleeper once per path. For one short unit of work only: nothing expires.
 * A failed read is not kept, so the next caller still gets its own attempt.
 */
export function reuseSleeperReads(read: SleeperRead): SleeperRead {
  const seen = new Map<string, Promise<unknown>>()
  return <T>(path: string) => {
    let pending = seen.get(path)
    if (!pending) {
      pending = read<T>(path).then((value) => {
        if (value === null) seen.delete(path)
        return value
      })
      seen.set(path, pending)
    }
    return pending as Promise<T | null>
  }
}

type WireLeague = {
  league_id: string
  season: string
  status: string
  previous_league_id?: string | null
  /** Sleeper's league settings; only the two the weekly table awards need are named. */
  settings?: { league_average_match?: number | null; playoff_week_start?: number | null } | null
}
type WireUser = {
  user_id: string
  display_name: string
  avatar: string | null
  metadata?: { team_name?: string | null } | null
}
type WireRoster = { roster_id: number; owner_id: string | null }
type WireMatchup = { roster_id: number; matchup_id: number | null; points: number }

// ── Per-season sync ──────────────────────────────────────────────────────────
export type H2HGame = {
  season: string
  week: number
  aOwnerId: string
  bOwnerId: string
  aPoints: number
  bPoints: number
}
type SeasonSync = {
  version: 1
  season: string
  complete: boolean
  games: H2HGame[]
  /** ownerId → weekly points (in week order) for scoring profiles. */
  weekly: Record<string, { week: number; points: number; topHalf: boolean }[]>
  managers: Record<string, { name: string; avatar: string | null; teamName: string | null }>
  missingWeeks: number
  /** See `H2HSeasonData`. Absent on a season cached before 2026-12-15, which then awards no table move. */
  recordFromGames?: boolean
  playoffWeekStart?: number | null
}

async function syncSeason(league: WireLeague, read: SleeperRead): Promise<SeasonSync | null> {
  const cacheKey = `${SEASON_PREFIX}${league.league_id}`
  const complete = String(league.status).toLowerCase() === 'complete'
  const now = new Date()
  const cached = await prisma.sportsDataCache.findUnique({ where: { cacheKey } }).catch(() => null)
  const cachedPayload =
    cached && cached.data && typeof cached.data === 'object'
      ? (cached.data as unknown as SeasonSync)
      : null
  if (cachedPayload?.version === 1 && cached && cached.expiresAt > now) return cachedPayload

  const weekFetches = Array.from({ length: MAX_WEEKS }, (_, i) =>
    read<WireMatchup[]>(`/league/${league.league_id}/matchups/${i + 1}`),
  )
  const [users, rosters, ...weeks] = await Promise.all([
    read<WireUser[]>(`/league/${league.league_id}/users`),
    read<WireRoster[]>(`/league/${league.league_id}/rosters`),
    ...weekFetches,
  ])
  if (!users || !rosters) return cachedPayload?.version === 1 ? cachedPayload : null

  const ownerOf = new Map(rosters.map((r) => [r.roster_id, r.owner_id ?? null]))
  const managers: SeasonSync['managers'] = {}
  for (const u of users) {
    managers[u.user_id] = {
      name: u.display_name,
      avatar: u.avatar,
      teamName: u.metadata?.team_name?.trim() || null,
    }
  }

  const games: H2HGame[] = []
  const weekly: SeasonSync['weekly'] = {}
  let missingWeeks = 0
  weeks.forEach((rows, i) => {
    const week = i + 1
    if (!rows) {
      missingWeeks += 1
      return
    }
    // A week with no points at all hasn't been played (pre-season / bye chain end).
    const played = rows.some((r) => (r.points ?? 0) > 0)
    if (!played) return
    const median = [...rows].map((r) => r.points).sort((a, b) => a - b)
    const mid =
      median.length % 2 === 1
        ? median[(median.length - 1) / 2]
        : (median[median.length / 2 - 1] + median[median.length / 2]) / 2
    for (const r of rows) {
      const owner = ownerOf.get(r.roster_id)
      if (!owner) continue
      ;(weekly[owner] ??= []).push({ week, points: r.points, topHalf: r.points > mid })
    }
    const byMatchup = new Map<number, WireMatchup[]>()
    for (const r of rows) {
      if (r.matchup_id == null) continue
      const list = byMatchup.get(r.matchup_id)
      if (list) list.push(r)
      else byMatchup.set(r.matchup_id, [r])
    }
    for (const pair of byMatchup.values()) {
      if (pair.length !== 2) continue
      const [a, b] = pair
      const aOwner = ownerOf.get(a.roster_id)
      const bOwner = ownerOf.get(b.roster_id)
      if (!aOwner || !bOwner) continue
      games.push({
        season: league.season,
        week,
        aOwnerId: aOwner,
        bOwnerId: bOwner,
        aPoints: a.points,
        bPoints: b.points,
      })
    }
  })

  const fresh: SeasonSync = {
    version: 1,
    season: league.season,
    complete,
    games,
    weekly,
    managers,
    missingWeeks,
    // A league that plays the weekly median (`league_average_match`) has results that are not in
    // `games`. Without the settings object, say nothing rather than guess.
    ...(league.settings
      ? {
          recordFromGames: Number(league.settings.league_average_match ?? 0) !== 1,
          playoffWeekStart:
            Number.isInteger(league.settings.playoff_week_start) && Number(league.settings.playoff_week_start) > 0
              ? Number(league.settings.playoff_week_start)
              : null,
        }
      : {}),
  }
  await prisma.sportsDataCache
    .upsert({
      where: { cacheKey },
      update: {
        data: fresh as unknown as object,
        expiresAt: new Date(now.getTime() + (complete ? COMPLETE_TTL_MS : AGG_TTL_MS)),
      },
      create: {
        cacheKey,
        data: fresh as unknown as object,
        expiresAt: new Date(now.getTime() + (complete ? COMPLETE_TTL_MS : AGG_TTL_MS)),
      },
    })
    .catch(() => null)
  return fresh
}

// ── Aggregate payload ────────────────────────────────────────────────────────
export type H2HOpponentRecord = {
  opponentOwnerId: string
  wins: number
  losses: number
  ties: number
  avgMargin: number
  closest: { season: string; week: number; margin: number } | null
}
export type H2HManager = {
  ownerId: string
  name: string
  avatar: string | null
  teamName: string | null
  games: number
  avgPoints: number
  high: number
  low: number
  stdev: number
  topHalfPct: number
  trend: 'up' | 'down' | 'flat' | null
  byOpponent: H2HOpponentRecord[]
}
// ── Records book + weekly awards (all counted from synced games) ─────────────
export type RecordWeek = { ownerId: string; points: number; season: string; week: number }
export type RecordGame = {
  winnerOwnerId: string
  loserOwnerId: string
  margin: number
  season: string
  week: number
}
export type RecordStreak = {
  ownerId: string
  length: number
  fromSeason: string
  fromWeek: number
  toSeason: string
  toWeek: number
  /** Still alive as of the newest synced week. */
  active: boolean
}
export type LeagueRecords = {
  highestWeek: RecordWeek | null
  lowestWeek: RecordWeek | null
  biggestBlowout: RecordGame | null
  closestGame: RecordGame | null
  longestWinStreak: RecordStreak | null
  longestLossStreak: RecordStreak | null
  bestSeasonAvg: { ownerId: string; season: string; avg: number; games: number } | null
  /**
   * The most points one manager scored in one season, over every week they scored in it (`games`
   * is that count of weeks). Optional: a payload cached before 2026-12-14 does not have it.
   */
  mostSeasonPoints?: { ownerId: string; season: string; points: number; games: number } | null
}
/** One team's result in one game: its points, and the opponent's. */
export type RecordResult = {
  ownerId: string
  opponentOwnerId: string
  points: number
  opponentPoints: number
  season: string
  week: number
}
/** A team's move in the table over one week. `places` is always positive; ranks are 1-based. */
export type RecordMove = {
  ownerId: string
  places: number
  fromRank: number
  toRank: number
  season: string
  week: number
}
export type WeeklyAwards = {
  season: string
  week: number
  topScore: RecordWeek | null
  lowScore: RecordWeek | null
  narrowEscape: RecordGame | null
  biggestBlowout: RecordGame | null
  /*
   * The four below were added 2026-12-15 and are optional: a payload cached before then, and every
   * caller that builds a `WeeklyAwards` by hand, does not have them. Absent and null both mean "no
   * such award this week".
   */
  /** The highest-scoring team that still lost, when it scored in the top half of the week. */
  toughLuckLoss?: RecordResult | null
  /** The lowest-scoring team that still won, when it scored outside the top half of the week. */
  luckyWin?: RecordResult | null
  /** The team that rose the most places in the table this week (two or more). See `tableMoves`. */
  biggestJump?: RecordMove | null
  /** The team that fell the most places in the table this week (two or more). */
  biggestSlide?: RecordMove | null
}

export type LeagueH2HPayload = {
  version: 2
  fetchedAt: string
  staleAsOf: string | null
  /** For source 'sleeper' this is the Sleeper league id; for 'imported-facts' it is the AllFantasy league id. */
  sleeperLeagueId: string
  /** Where the games came from. Absent on older cached payloads (which are all Sleeper). */
  source?: 'sleeper' | 'imported-facts'
  seasons: string[]
  managers: H2HManager[]
  totalGames: number
  records: LeagueRecords
  latestWeekAwards: WeeklyAwards | null
  missing: string[]
}

/**
 * One season of head-to-head input, source-agnostic: Sleeper's chain walk and
 * the imported-league facts warehouse (Yahoo/ESPN/etc.) both produce this.
 * `ownerId` keys are Sleeper user ids for Sleeper leagues and provider team
 * keys for imported leagues — the aggregation only needs them to be stable.
 */
export type H2HSeasonData = {
  season: string
  games: H2HGame[]
  weekly: Record<string, { week: number; points: number; topHalf: boolean }[]>
  managers: Record<string, { name: string; avatar: string | null; teamName: string | null }>
  /**
   * True only when the source KNOWS this season's standings are decided by `games` alone. False when
   * they also count results that are not in `games` (Sleeper's weekly league-median game). Absent
   * means unknown. The weekly "biggest jump / slide" awards rebuild the table from `games`, so they
   * are given only when this is true: a table rebuilt without the median game would disagree with
   * the one the league sees.
   */
  recordFromGames?: boolean
  /** The first playoff week, when the source knows it. The table stops moving there. */
  playoffWeekStart?: number | null
}

/** The table after `throughWeek`: record first (a tie is half a win), then points scored. */
function tableAfter(season: H2HSeasonData, throughWeek: number): Map<string, number> {
  const rows = new Map<string, { wins: number; points: number }>()
  const row = (id: string) => {
    const cur = rows.get(id) ?? { wins: 0, points: 0 }
    rows.set(id, cur)
    return cur
  }
  for (const g of season.games) {
    if (g.week > throughWeek) continue
    const a = row(g.aOwnerId)
    const b = row(g.bOwnerId)
    a.points += g.aPoints
    b.points += g.bPoints
    if (g.aPoints > g.bPoints) a.wins += 1
    else if (g.bPoints > g.aPoints) b.wins += 1
    else {
      a.wins += 0.5
      b.wins += 0.5
    }
  }
  const order = [...rows.entries()].sort(
    ([idA, a], [idB, b]) => b.wins - a.wins || b.points - a.points || (idA < idB ? -1 : idA > idB ? 1 : 0),
  )
  return new Map(order.map(([id], i) => [id, i + 1]))
}

/**
 * The week's tough-luck loss and lucky win.
 *
 * Losing with the highest score among the losers is only tough luck when that score was a good one,
 * so it must sit in the top half of the week's scores; a week whose losers were all in the bottom
 * half has no tough-luck loss. A lucky win is the mirror: the lowest-scoring winner, and only when
 * it scored outside the top half. A tied game has no winner or loser and is left out.
 */
function luckAwards(season: H2HSeasonData, week: number): Pick<WeeklyAwards, 'toughLuckLoss' | 'luckyWin'> {
  const topHalf = (ownerId: string): boolean =>
    season.weekly[ownerId]?.find((w) => w.week === week)?.topHalf === true
  let toughLuckLoss: RecordResult | null = null
  let luckyWin: RecordResult | null = null
  for (const g of season.games) {
    if (g.week !== week || g.aPoints === g.bPoints) continue
    const aWon = g.aPoints > g.bPoints
    const winner: RecordResult = {
      ownerId: aWon ? g.aOwnerId : g.bOwnerId,
      opponentOwnerId: aWon ? g.bOwnerId : g.aOwnerId,
      points: aWon ? g.aPoints : g.bPoints,
      opponentPoints: aWon ? g.bPoints : g.aPoints,
      season: season.season,
      week,
    }
    const loser: RecordResult = {
      ownerId: winner.opponentOwnerId,
      opponentOwnerId: winner.ownerId,
      points: winner.opponentPoints,
      opponentPoints: winner.points,
      season: season.season,
      week,
    }
    if (topHalf(loser.ownerId) && (toughLuckLoss == null || loser.points > toughLuckLoss.points)) toughLuckLoss = loser
    if (!topHalf(winner.ownerId) && (luckyWin == null || winner.points < luckyWin.points)) luckyWin = winner
  }
  return { toughLuckLoss, luckyWin }
}

/** A move of one place is ordinary; an award needs two or more. */
const MIN_AWARD_MOVE = 2

/**
 * The week's biggest jump and biggest slide in the table, from `tableMoves`. When two teams moved
 * the same distance, the jump goes to the one that finished higher and the slide to the one that
 * finished lower.
 */
function moveAwards(season: H2HSeasonData, week: number): Pick<WeeklyAwards, 'biggestJump' | 'biggestSlide'> {
  let biggestJump: RecordMove | null = null
  let biggestSlide: RecordMove | null = null
  for (const m of tableMoves(season, week)) {
    if (m.places < MIN_AWARD_MOVE) continue
    if (m.toRank < m.fromRank) {
      if (biggestJump == null || m.places > biggestJump.places || (m.places === biggestJump.places && m.toRank < biggestJump.toRank)) biggestJump = m
    } else if (biggestSlide == null || m.places > biggestSlide.places || (m.places === biggestSlide.places && m.toRank > biggestSlide.toRank)) {
      biggestSlide = m
    }
  }
  return { biggestJump, biggestSlide }
}

/**
 * How far each team moved in the table over `week`, for the weekly "biggest jump" and "biggest slide".
 *
 * The table is rebuilt from the season's games, so a move is only reported when that rebuild is the
 * league's real table and the week is an ordinary one:
 *  - the source said so (`recordFromGames`); a median-game league, or an unknown one, reports nothing;
 *  - the week is before the playoffs, when the source knows where they start;
 *  - there was an earlier week this season to move from;
 *  - every team that had played this season played this week (no bye week, no partial slate), so
 *    nobody moved just because others had played a game more.
 * Empty when any of those fails. Exported for its tests.
 */
export function tableMoves(season: H2HSeasonData, week: number): RecordMove[] {
  if (season.recordFromGames !== true) return []
  if (season.playoffWeekStart != null && week >= season.playoffWeekStart) return []
  const earlier = season.games.filter((g) => g.week < week)
  if (earlier.length === 0) return []
  const playedBefore = new Set(earlier.flatMap((g) => [g.aOwnerId, g.bOwnerId]))
  const playedThisWeek = new Set(season.games.filter((g) => g.week === week).flatMap((g) => [g.aOwnerId, g.bOwnerId]))
  if (playedThisWeek.size !== playedBefore.size || [...playedBefore].some((id) => !playedThisWeek.has(id))) return []
  const before = tableAfter(season, week - 1)
  const after = tableAfter(season, week)
  const moves: RecordMove[] = []
  for (const [ownerId, toRank] of after) {
    const fromRank = before.get(ownerId)
    if (fromRank == null || fromRank === toRank) continue
    moves.push({ ownerId, places: Math.abs(fromRank - toRank), fromRank, toRank, season: season.season, week })
  }
  return moves
}

/**
 * Pure aggregation: seasons of games → manager profiles, pair records, the
 * records book, and latest-week awards. Extracted so imported (non-Sleeper)
 * leagues get EXACTLY the same math over their persisted matchup facts.
 * Seasons must be ordered oldest → newest (trend uses the last entry).
 */
export function aggregateH2HSeasons(
  syncs: H2HSeasonData[],
): Pick<LeagueH2HPayload, 'seasons' | 'managers' | 'totalGames' | 'records' | 'latestWeekAwards'> {
  // Merge manager identities (newest season wins name/avatar).
  const identity = new Map<string, { name: string; avatar: string | null; teamName: string | null }>()
  for (const s of syncs) {
    for (const [ownerId, m] of Object.entries(s.managers)) identity.set(ownerId, m)
  }

  type PairAcc = { wins: number; losses: number; ties: number; margins: number[]; closest: H2HOpponentRecord['closest'] }
  const pairAcc = new Map<string, Map<string, PairAcc>>() // ownerId → opponentId → acc
  const acc = (a: string, b: string): PairAcc => {
    const inner = pairAcc.get(a) ?? new Map<string, PairAcc>()
    pairAcc.set(a, inner)
    const cur = inner.get(b) ?? { wins: 0, losses: 0, ties: 0, margins: [], closest: null }
    inner.set(b, cur)
    return cur
  }
  let totalGames = 0
  for (const s of syncs) {
    for (const g of s.games) {
      totalGames += 1
      const margin = g.aPoints - g.bPoints
      const aAcc = acc(g.aOwnerId, g.bOwnerId)
      const bAcc = acc(g.bOwnerId, g.aOwnerId)
      if (margin > 0) {
        aAcc.wins += 1
        bAcc.losses += 1
      } else if (margin < 0) {
        aAcc.losses += 1
        bAcc.wins += 1
      } else {
        aAcc.ties += 1
        bAcc.ties += 1
      }
      aAcc.margins.push(margin)
      bAcc.margins.push(-margin)
      const absMargin = Math.abs(margin)
      if (!aAcc.closest || absMargin < Math.abs(aAcc.closest.margin)) {
        aAcc.closest = { season: g.season, week: g.week, margin: Math.round(margin * 10) / 10 }
      }
      if (!bAcc.closest || absMargin < Math.abs(bAcc.closest.margin)) {
        bAcc.closest = { season: g.season, week: g.week, margin: Math.round(-margin * 10) / 10 }
      }
    }
  }

  const managers: H2HManager[] = [...identity.entries()].map(([ownerId, m]) => {
    const allWeeks = syncs.flatMap((s) => s.weekly[ownerId] ?? [])
    const games = allWeeks.length
    const total = allWeeks.reduce((a, w) => a + w.points, 0)
    const avg = games > 0 ? total / games : 0
    const high = games > 0 ? Math.max(...allWeeks.map((w) => w.points)) : 0
    const low = games > 0 ? Math.min(...allWeeks.map((w) => w.points)) : 0
    const variance =
      games > 0 ? allWeeks.reduce((a, w) => a + (w.points - avg) ** 2, 0) / games : 0
    const topHalf = allWeeks.filter((w) => w.topHalf).length

    // Trend: newest season, last 3 played weeks vs that season's average.
    let trend: H2HManager['trend'] = null
    const newest = syncs[syncs.length - 1]
    const newestWeeks = newest?.weekly[ownerId] ?? []
    if (newestWeeks.length >= 4) {
      const seasonAvg = newestWeeks.reduce((a, w) => a + w.points, 0) / newestWeeks.length
      const last3 = newestWeeks.slice(-3)
      const recentAvg = last3.reduce((a, w) => a + w.points, 0) / last3.length
      trend = recentAvg > seasonAvg + 8 ? 'up' : recentAvg < seasonAvg - 8 ? 'down' : 'flat'
    }

    const byOpponent: H2HOpponentRecord[] = [...(pairAcc.get(ownerId) ?? new Map()).entries()]
      .map(([opp, a]: [string, PairAcc]) => ({
        opponentOwnerId: opp,
        wins: a.wins,
        losses: a.losses,
        ties: a.ties,
        avgMargin:
          a.margins.length > 0
            ? Math.round((a.margins.reduce((x, y) => x + y, 0) / a.margins.length) * 10) / 10
            : 0,
        closest: a.closest,
      }))
      .sort((a, b) => b.wins + b.losses + b.ties - (a.wins + a.losses + a.ties))

    return {
      ownerId,
      name: m.name,
      avatar: m.avatar,
      teamName: m.teamName,
      games,
      avgPoints: Math.round(avg * 10) / 10,
      high: Math.round(high * 10) / 10,
      low: Math.round(low * 10) / 10,
      stdev: Math.round(Math.sqrt(variance) * 10) / 10,
      topHalfPct: games > 0 ? Math.round((topHalf / games) * 100) : 0,
      trend,
      byOpponent,
    }
  })
  managers.sort((a, b) => b.games - a.games || b.avgPoints - a.avgPoints)

  // ── Records book: all-time superlatives from every synced game/week ──
  const allWeekEntries: RecordWeek[] = []
  for (const s of syncs) {
    for (const [ownerId, weeks] of Object.entries(s.weekly)) {
      for (const w of weeks) {
        allWeekEntries.push({ ownerId, points: w.points, season: s.season, week: w.week })
      }
    }
  }
  const highestWeek = allWeekEntries.reduce<RecordWeek | null>(
    (best, e) => (best == null || e.points > best.points ? e : best),
    null,
  )
  const lowestWeek = allWeekEntries
    .filter((e) => e.points > 0)
    .reduce<RecordWeek | null>((worst, e) => (worst == null || e.points < worst.points ? e : worst), null)

  const decidedGames: RecordGame[] = []
  for (const s of syncs) {
    for (const g of s.games) {
      const margin = Math.abs(g.aPoints - g.bPoints)
      if (margin === 0) continue
      const aWon = g.aPoints > g.bPoints
      decidedGames.push({
        winnerOwnerId: aWon ? g.aOwnerId : g.bOwnerId,
        loserOwnerId: aWon ? g.bOwnerId : g.aOwnerId,
        margin: Math.round(margin * 10) / 10,
        season: g.season,
        week: g.week,
      })
    }
  }
  const biggestBlowout = decidedGames.reduce<RecordGame | null>(
    (best, g) => (best == null || g.margin > best.margin ? g : best),
    null,
  )
  const closestGame = decidedGames.reduce<RecordGame | null>(
    (best, g) => (best == null || g.margin < best.margin ? g : best),
    null,
  )

  // Streaks: chronological W/L runs per manager across the whole chain.
  type OwnerGame = { season: string; week: number; order: number; result: 'W' | 'L' | 'T' }
  const gamesByOwner = new Map<string, OwnerGame[]>()
  syncs.forEach((s, seasonIdx) => {
    for (const g of s.games) {
      const order = seasonIdx * 100 + g.week
      const push = (ownerId: string, result: 'W' | 'L' | 'T') => {
        const list = gamesByOwner.get(ownerId) ?? []
        list.push({ season: g.season, week: g.week, order, result })
        gamesByOwner.set(ownerId, list)
      }
      if (g.aPoints > g.bPoints) {
        push(g.aOwnerId, 'W')
        push(g.bOwnerId, 'L')
      } else if (g.aPoints < g.bPoints) {
        push(g.aOwnerId, 'L')
        push(g.bOwnerId, 'W')
      } else {
        push(g.aOwnerId, 'T')
        push(g.bOwnerId, 'T')
      }
    }
  })
  const bestStreak = (want: 'W' | 'L'): RecordStreak | null => {
    let best: RecordStreak | null = null
    for (const [ownerId, list] of gamesByOwner) {
      const sorted = [...list].sort((x, y) => x.order - y.order)
      let run: OwnerGame[] = []
      const consider = (endedAtEnd: boolean) => {
        if (run.length === 0) return
        if (best == null || run.length > best.length) {
          best = {
            ownerId,
            length: run.length,
            fromSeason: run[0].season,
            fromWeek: run[0].week,
            toSeason: run[run.length - 1].season,
            toWeek: run[run.length - 1].week,
            active: endedAtEnd,
          }
        }
      }
      for (const gm of sorted) {
        if (gm.result === want) run.push(gm)
        else {
          consider(false)
          run = []
        }
      }
      consider(true)
    }
    return best
  }
  const longestWinStreak = bestStreak('W')
  const longestLossStreak = bestStreak('L')

  // Both season records need three scored weeks: one week is the highest-week record, not a season.
  // The total is over every week the manager scored, playoffs included, exactly like the average:
  // a season's input carries no regular-season boundary. `games` is the count, so a screen can say it.
  let bestSeasonAvg: LeagueRecords['bestSeasonAvg'] = null
  let mostSeasonPoints: NonNullable<LeagueRecords['mostSeasonPoints']> | null = null
  for (const s of syncs) {
    for (const [ownerId, weeks] of Object.entries(s.weekly)) {
      if (weeks.length < 3) continue
      const total = weeks.reduce((x, w) => x + w.points, 0)
      const avg = total / weeks.length
      if (bestSeasonAvg == null || avg > bestSeasonAvg.avg) {
        bestSeasonAvg = { ownerId, season: s.season, avg: Math.round(avg * 10) / 10, games: weeks.length }
      }
      // Hundredths: 110.1 + 120.2 + 99.9 is 330.20000000000005 in floating point. A tie keeps the earlier season.
      const points = Math.round(total * 100) / 100
      if (mostSeasonPoints == null || points > mostSeasonPoints.points) {
        mostSeasonPoints = { ownerId, season: s.season, points, games: weeks.length }
      }
    }
  }

  // ── Weekly awards: superlatives for the newest played week ──
  let latestWeekAwards: WeeklyAwards | null = null
  for (let i = syncs.length - 1; i >= 0 && !latestWeekAwards; i -= 1) {
    const s = syncs[i]
    const weeksPlayed = new Set(s.games.map((g) => g.week))
    if (weeksPlayed.size === 0) continue
    const week = Math.max(...weeksPlayed)
    const entries = allWeekEntries.filter((e) => e.season === s.season && e.week === week)
    const weekGames = decidedGames.filter((g) => g.season === s.season && g.week === week)
    latestWeekAwards = {
      season: s.season,
      week,
      topScore: entries.reduce<RecordWeek | null>(
        (best, e) => (best == null || e.points > best.points ? e : best),
        null,
      ),
      lowScore: entries.reduce<RecordWeek | null>(
        (worst, e) => (worst == null || e.points < worst.points ? e : worst),
        null,
      ),
      narrowEscape: weekGames.reduce<RecordGame | null>(
        (best, g) => (best == null || g.margin < best.margin ? g : best),
        null,
      ),
      biggestBlowout: weekGames.reduce<RecordGame | null>(
        (best, g) => (best == null || g.margin > best.margin ? g : best),
        null,
      ),
      ...luckAwards(s, week),
      ...moveAwards(s, week),
    }
  }

  return {
    seasons: syncs.map((s) => s.season),
    managers,
    totalGames,
    records: {
      highestWeek,
      lowestWeek,
      biggestBlowout,
      closestGame,
      longestWinStreak,
      longestLossStreak,
      bestSeasonAvg,
      mostSeasonPoints,
    },
    latestWeekAwards,
  }
}

/** `read` lets a caller that needs the same rosters, users or week share this sync's requests. */
export async function getLeagueH2H(sleeperLeagueId: string, read: SleeperRead = j): Promise<LeagueH2HPayload | null> {
  const cacheKey = `${AGG_PREFIX}${sleeperLeagueId}`
  const now = new Date()
  const cached = await prisma.sportsDataCache.findUnique({ where: { cacheKey } }).catch(() => null)
  const cachedPayload =
    cached && cached.data && typeof cached.data === 'object'
      ? (cached.data as unknown as LeagueH2HPayload)
      : null
  if (cachedPayload?.version === 2 && cached && cached.expiresAt > now) return cachedPayload

  const missing: string[] = []
  const chain: WireLeague[] = []
  let cursor: string | null = sleeperLeagueId
  for (let i = 0; i < MAX_CHAIN && cursor; i += 1) {
    // Explicit annotation breaks a circular inference: `cursor` builds the URL
    // that yields `league`, and `league.previous_league_id` reassigns `cursor`.
    const league: WireLeague | null = await read<WireLeague>(`/league/${cursor}`)
    if (!league) {
      missing.push('part of the league chain')
      break
    }
    chain.unshift(league)
    cursor = league.previous_league_id ?? null
  }
  if (chain.length === 0) {
    return cachedPayload?.version === 2 && cached
      ? { ...cachedPayload, staleAsOf: cached.expiresAt.toISOString() }
      : null
  }

  const syncs: SeasonSync[] = []
  for (const league of chain) {
    const sync = await syncSeason(league, read)
    if (sync) syncs.push(sync)
    else missing.push(`${league.season}: matchups`)
  }

  const agg = aggregateH2HSeasons(syncs)

  const fresh: LeagueH2HPayload = {
    version: 2,
    fetchedAt: new Date().toISOString(),
    staleAsOf: null,
    sleeperLeagueId,
    source: 'sleeper',
    ...agg,
    missing,
  }
  await prisma.sportsDataCache
    .upsert({
      where: { cacheKey },
      update: { data: fresh as unknown as object, expiresAt: new Date(now.getTime() + AGG_TTL_MS) },
      create: { cacheKey, data: fresh as unknown as object, expiresAt: new Date(now.getTime() + AGG_TTL_MS) },
    })
    .catch(() => null)
  return fresh
}

/**
 * The cached aggregation ONLY — never a Sleeper call. For render paths (the /core home), where
 * `getLeagueH2H`'s miss path would walk a league chain and sync every season per league per render.
 *
 * ⚠ EXPIRY IS IGNORED ON PURPOSE. A stale payload is still the truth about the weeks it covers, and
 * callers check the week they need (`latestWeekAwards.season` / `.week`) rather than trusting "now".
 * The Tuesday weekly-awards cron refreshes the cache; a league it has never synced is simply absent.
 */
export async function readCachedLeagueH2H(sleeperLeagueIds: readonly string[]): Promise<Map<string, LeagueH2HPayload>> {
  const ids = [...new Set(sleeperLeagueIds.filter((id) => typeof id === 'string' && id.length > 0))]
  if (ids.length === 0) return new Map()
  const rows = await prisma.sportsDataCache.findMany({
    where: { cacheKey: { in: ids.map((id) => `${AGG_PREFIX}${id}`) } },
    select: { cacheKey: true, data: true },
  })
  const out = new Map<string, LeagueH2HPayload>()
  for (const r of rows) {
    const data = r.data as unknown as LeagueH2HPayload | null
    if (!data || typeof data !== 'object' || data.version !== 2) continue
    out.set(r.cacheKey.slice(AGG_PREFIX.length), data)
  }
  return out
}
