import { prisma } from '@/lib/prisma'
import { getLeagueMatchups } from '@/lib/sleeper-client'
import { openBestBallWeekScorer } from '@/lib/sleeper/openWeekBestBall'
import { readLeagueWeekMetadata } from '@/lib/core-app/leagueWeekMetadata'
import { leagueWeekFromSettings } from '@/lib/core-app/seasonTimeline'
import { changeAwareWritesEnabled } from '@/lib/league-import/changeAwareWrites'

/*
 * ⚠ NO DEFAULT SEASON, ON PURPOSE. This module shipped with
 * `const CURRENT_SEASON = 2025` as the default for every function — once the
 * 2026 season started, any caller that omitted the season would fetch CURRENT
 * Sleeper matchups and write them under seasonYear 2025, poisoning the table
 * while every reader looked at the (frozen) 2026 rows. The season is now a
 * required parameter; callers thread it from the league.
 */

interface CachedWeekStat {
  week: number
  rosterId: string
  pointsFor: number
  pointsAgainst: number
  win: number
  matchupId: number | null
}

const STALE_THRESHOLD_MS = 30 * 60 * 1000

export async function ensureMatchupsCached(
  leagueId: string,
  maxWeek: number,
  seasonYear: number,
  /** Active-game lane may tighten the current-week refresh without changing historical cadence. */
  staleThresholdMs = STALE_THRESHOLD_MS,
): Promise<void> {
  const [existing, metadata] = await Promise.all([prisma.weeklyMatchup.groupBy({
    by: ['week'],
    where: { leagueId, seasonYear },
    _max: { updatedAt: true },
    _sum: { pointsFor: true },
  }), readLeagueWeekMetadata([leagueId], 'platform')])
  const league = metadata.find((row) => row.season === seasonYear)
  const providerWeek = leagueWeekFromSettings(league?.settings)
  const currentWeek = providerWeek != null && providerWeek <= maxWeek &&
    !['complete', 'completed', 'finished'].includes(String(league?.status ?? '').toLowerCase())
    ? providerWeek : null

  const cachedWeeks = new Map<number, { updatedAt: Date; totalPoints: number }>()
  for (const r of existing) {
    cachedWeeks.set(r.week, {
      updatedAt: r._max.updatedAt ?? new Date(0),
      totalPoints: r._sum.pointsFor ?? 0,
    })
  }

  /*
   * ⚠ THE STALENESS REFRESH MUST FOLLOW THE SEASON, NOT THE ARGUMENT. This
   * used to refresh only `maxWeek` — and callers pass maxWeek=18, so once the
   * full schedule was cached as 0-0 rows, weeks 1–17 were "cached" forever and
   * every WeeklyMatchup-backed surface reported unplayed games all season.
   *
   * The frontier is the earliest cached week with zero total points — the week
   * currently being played (or next to play). When stale we refresh the
   * frontier, the week before it (the most recent scoring week: still in
   * progress on a Sunday night, and receiving stat corrections after), and
   * maxWeek as before. That is at most three Sleeper fetches per staleness
   * window instead of refetching the whole season.
   */
  let frontierWeek: number | null = currentWeek
  for (let w = 1; currentWeek == null && w <= maxWeek; w++) {
    const c = cachedWeeks.get(w)
    if (c && c.totalPoints === 0) {
      frontierWeek = w
      break
    }
  }
  const refreshWeeks = new Set<number>([maxWeek])
  if (frontierWeek !== null) {
    refreshWeeks.add(frontierWeek)
    if (frontierWeek > 1) refreshWeeks.add(frontierWeek - 1)
  }

  const now = Date.now()
  const missingWeeks: number[] = []
  for (let w = 1; w <= maxWeek; w++) {
    const cached = cachedWeeks.get(w)
    if (!cached) {
      missingWeeks.push(w)
    } else if (refreshWeeks.has(w) && now - cached.updatedAt.getTime() > staleThresholdMs) {
        missingWeeks.push(w)
    }
  }

  if (missingWeeks.length === 0) return

  const fetchPromises = missingWeeks.map(w =>
    getLeagueMatchups(leagueId, w).then(matchups => ({ week: w, matchups })),
  )
  const results = await Promise.all(fetchPromises)

  // Best ball: until Sleeper closes a week, its team totals are not best ball scores (lib/sleeper/openWeekBestBall.ts).
  const openWeekPoints = league?.bestBall && results.some((r) => r.matchups.length > 0) ? await openBestBallWeekScorer(leagueId) : null

  /*
   * The stored rows of every refetched week that is already cached, read once, so an unchanged week
   * can be recognised as unchanged. A week that is not cached yet has nothing to compare against.
   */
  /* Kill switch: `AF_CHANGE_AWARE_WRITES_OFF=matchups` restores the always-replace behaviour. */
  const refetchedCachedWeeks = changeAwareWritesEnabled('matchups') ? missingWeeks.filter(w => cachedWeeks.has(w)) : []
  const storedRows = refetchedCachedWeeks.length > 0
    ? await prisma.weeklyMatchup.findMany({
        where: { leagueId, seasonYear, week: { in: refetchedCachedWeeks } },
        select: { week: true, rosterId: true, matchupId: true, pointsFor: true, pointsAgainst: true, win: true },
      // Unreadable means "cannot prove unchanged": every week then takes the replace path, as before.
      }).catch(() => null)
    : []
  const storedByWeek = new Map<number, MatchupRowShape[]>()
  for (const row of storedRows ?? []) {
    const list = storedByWeek.get(row.week) ?? []
    list.push(row)
    storedByWeek.set(row.week, list)
  }

  for (const { week, matchups } of results) {
    const matchupMap = new Map<number, typeof matchups>()
    for (const m of matchups) {
      if (!m.matchup_id) continue
      const group = matchupMap.get(m.matchup_id) || []
      group.push(m)
      matchupMap.set(m.matchup_id, group)
    }

    const earned = (m: (typeof matchups)[number]) => (openWeekPoints ? openWeekPoints(week, m) : m.points)
    const rows = matchups.map(m => {
      let oppPoints = 0
      /*
       * 🛑 NO OPPONENT, NO WIN. A roster alone in its matchup (a bye, or a league with no
       * head-to-head pairing) used to be compared against a phantom 0, so every one that scored was
       * stored `win = 1` — fifteen leagues read all twelve teams 1-0 (standingsModel.ts). `win` is 1
       * only for beating a real opponent; a tie stays 0 for both sides, and readers tell it from a
       * loss by the equal points (externalMatchupParity.ts writes the same encoding).
       */
      let hasOpponent = false
      if (m.matchup_id) {
        const group = matchupMap.get(m.matchup_id) || []
        const opp = group.length === 2 ? group.find(x => x.roster_id !== m.roster_id) : undefined
        oppPoints = opp ? opp.custom_points ?? earned(opp) ?? 0 : 0
        hasOpponent = opp != null
      }
      // A score the commissioner set by hand replaces the one the players earned, as Sleeper's standings do.
      const pts = m.custom_points ?? earned(m) ?? 0
      return {
        leagueId,
        seasonYear,
        week,
        // Was a bare number: WeeklyMatchup.rosterId is now String, matching every
        // other provider's LeagueTeam.externalId -- see the migration's README entry.
        rosterId: String(m.roster_id),
        matchupId: m.matchup_id || null,
        pointsFor: pts,
        pointsAgainst: oppPoints,
        win: hasOpponent && pts > oppPoints ? 1 : 0,
      }
    })

    if (rows.length > 0) {
      /*
       * 🛑 AN UNCHANGED WEEK IS NOT DELETED AND REINSERTED — BUT ITS `updatedAt` STILL MOVES.
       *
       * The active lane refreshes the current week every five minutes per league, and between
       * games the provider answers with exactly what is stored. Replacing the week anyway cost a
       * delete and an insert per roster, plus their index entries, every time.
       *
       * `updatedAt` is advanced regardless, in one statement, because it is load-bearing in four
       * places: the staleness test at the top of this function (leave it behind and every call
       * refetches from Sleeper), the season-outlook prewarm's "which leagues moved" scan, the
       * league sync panel's "matchups updated N ago", and the admin pipeline-freshness board.
       * All of them read it as "last confirmed", which is still true.
       */
      if (storedRows && refetchedCachedWeeks.includes(week) && sameWeekRows(storedByWeek.get(week) ?? [], rows)) {
        await prisma.weeklyMatchup.updateMany({
          where: { leagueId, seasonYear, week },
          data: { updatedAt: new Date() },
        })
        continue
      }
      // Keep the last usable scores until a non-empty replacement has arrived.
      // Replacing a week atomically also preserves them if the insert fails.
      await prisma.$transaction(async (tx) => {
        if (cachedWeeks.has(week)) {
          await tx.weeklyMatchup.deleteMany({ where: { leagueId, seasonYear, week } })
        }
        await tx.weeklyMatchup.createMany({ data: rows, skipDuplicates: true })
      })
    }
  }
}

type MatchupRowShape = {
  rosterId: string
  matchupId: number | null
  pointsFor: number
  pointsAgainst: number
  win: number
}

/**
 * True when replacing the stored week with `incoming` would leave the table exactly as it is.
 *
 * `createMany({ skipDuplicates: true })` keeps the FIRST row for a repeated roster, so the incoming
 * side is collapsed the same way before comparing. Row order is not data.
 */
export function sameWeekRows(stored: MatchupRowShape[], incoming: MatchupRowShape[]): boolean {
  const next = new Map<string, MatchupRowShape>()
  for (const row of incoming) if (!next.has(row.rosterId)) next.set(row.rosterId, row)
  if (stored.length !== next.size) return false
  for (const row of stored) {
    const other = next.get(row.rosterId)
    if (!other) return false
    if (
      other.matchupId !== row.matchupId ||
      other.pointsFor !== row.pointsFor ||
      other.pointsAgainst !== row.pointsAgainst ||
      other.win !== row.win
    ) return false
  }
  return true
}

export async function getWeekStatsFromCache(
  leagueId: string,
  maxWeek: number,
  seasonYear: number,
): Promise<{
  weekStats: CachedWeekStat[]
  weeklyPointsByRoster: Map<string, number[]>
  weeklyOpponentPointsByRoster: Map<string, number[]>
}> {
  await ensureMatchupsCached(leagueId, maxWeek, seasonYear)

  const rows = await prisma.weeklyMatchup.findMany({
    where: { leagueId, seasonYear, week: { lte: maxWeek } },
    orderBy: [{ week: 'asc' }, { rosterId: 'asc' }],
  })

  const weekStats: CachedWeekStat[] = []
  const weeklyPointsByRoster = new Map<string, number[]>()
  const weeklyOpponentPointsByRoster = new Map<string, number[]>()

  for (const r of rows) {
    weekStats.push({
      week: r.week,
      rosterId: r.rosterId,
      pointsFor: r.pointsFor,
      pointsAgainst: r.pointsAgainst,
      win: r.win,
      matchupId: r.matchupId,
    })

    const pts = weeklyPointsByRoster.get(r.rosterId) || []
    while (pts.length < r.week - 1) pts.push(0)
    pts.push(r.pointsFor)
    weeklyPointsByRoster.set(r.rosterId, pts)

    const opp = weeklyOpponentPointsByRoster.get(r.rosterId) || []
    while (opp.length < r.week - 1) opp.push(0)
    opp.push(r.matchupId !== null ? r.pointsAgainst : 0)
    weeklyOpponentPointsByRoster.set(r.rosterId, opp)
  }

  return { weekStats, weeklyPointsByRoster, weeklyOpponentPointsByRoster }
}

export async function refreshWeekCache(
  leagueId: string,
  week: number,
  seasonYear: number,
): Promise<void> {
  await prisma.weeklyMatchup.deleteMany({
    where: { leagueId, seasonYear, week },
  })
  await ensureMatchupsCached(leagueId, week, seasonYear)
}
