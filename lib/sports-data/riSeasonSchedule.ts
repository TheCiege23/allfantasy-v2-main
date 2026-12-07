import { riFetchRows } from '@/lib/workers/providers/rollingInsightsRest'
import { classifyRiSeasonType } from '@/lib/sports-data/riSeasonType'
import { easternCalendarDay, gameDayFromRiGameId } from '@/lib/sports-data/easternGameDay'
import { isoDay, scheduleKeyPrefix, type ScheduleCacheDb, type ScheduleGame } from '@/lib/sports-data/riScheduleCache'
import { RI_SOCCER_LEAGUES } from '@/lib/sports-data/rollingInsightsSupport'
import { deriveVerifiedSoccerCalendar } from '@/lib/sports-data/verifiedSoccerCalendar'
import { reconcileSoccerSeasonFixtures } from '@/lib/sports-data/reconcileSoccerSeasonFixtures'
import { recordVerifiedSoccerGameweeks } from '@/lib/season-week/dailySportSeasonStarts'

// The stored shape and the reader live in the pure leaf so client-reachable code (the lineup lock)
// can read the schedule without pulling in this module's server-only RI client.
export { readRiScheduleWindow, scheduleKeyPrefix, type ScheduleGame } from '@/lib/sports-data/riScheduleCache'

/**
 * A COMPLETE season schedule for the sports whose other feeds are not, from Rolling Insights
 * `/schedule-season/{startYear}/{SPORT}` — for the week finalizer, and nothing else.
 *
 * WHY. The finalizer seals a fantasy week once every SCHEDULED game is final. For NCAAB the
 * schedules in `SportsGame` are incomplete (measured on production 2026-09-24):
 *   - thesportsdb 2025-26: exactly 3,000 games, stopping 2026-02-04 — a fetch cap;
 *   - week 1 of 2025-26: 243 scheduled games against 310 in our own game logs;
 *   - espn_live 2026-27: only the 56 opening-day games, filed under season 2027.
 * On that feed a week can seal while games it never saw still lack stats — wrong results,
 * published. RI's season schedule for 2025-26 (`fixtures/schedule-season.NCAABB.json`) holds
 * 6,027 games and matches our logs exactly: every final/completed game has lines, and no logged
 * game is missing from it.
 *
 * ⚠ WHY NOT `SportsGame`. That table has ~39 readers and most do not filter by source; a feed
 * ranked last still wins a slice where it is the only fresh one. This endpoint carries NO SCORES
 * (import-scores/route.ts records the NFL incident where exactly that rendered "- @ -"), so its
 * rows must not be able to reach a scoreboard. They live in `SportsDataCache` under a prefix only
 * the finalizer reads, one key per US Eastern game day plus a per-season marker. The prefix is not
 * in the cache purge's allow-list, so nothing deletes it.
 *
 * ⚠ A 304 / error / unsupported WRITES NOTHING (CLAUDE.md's 304 rule): 2026-27 NCAABB returned
 * 304 twice on 2026-09-24 — most likely not yet published — and an emptiness written then would
 * read as "no games scheduled".
 */

const str =(v: unknown): string | null => {
  if (v == null) return null
  const t = String(v).trim()
  return t && t.toLowerCase() !== 'null' ? t : null
}

export function parseRiScheduleSeason(rows: unknown[]): ScheduleGame[] {
  const out: ScheduleGame[] = []
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const g = row as Record<string, unknown>
    const gameId = str(g.game_ID ?? g.game_id)
    if (!gameId) continue
    const time = str(g.game_time)
    const parsed = time ? new Date(time) : null
    const instant = parsed && !Number.isNaN(parsed.getTime()) ? parsed : null
    const day = gameDayFromRiGameId(gameId) ?? easternCalendarDay(instant)
    if (!day) continue
    out.push({
      gameId,
      day: isoDay(day),
      startTime: instant ? instant.toISOString() : null,
      status: str(g.status),
      seasonType: classifyRiSeasonType(g.season_type),
      eventName: str(g.event_name),
      replacedBy: str(g.replaced_by),
      homeTeam: str(g.home_team),
      awayTeam: str(g.away_team),
      homeTeamId: str(g.home_team_ID ?? g.home_team_id),
      awayTeamId: str(g.away_team_ID ?? g.away_team_id),
    })
  }
  return out
}

export type ScheduleSyncResult = {
  sport: string
  season: number
  fetched: boolean
  notModified: boolean
  unsupported: boolean
  error: string | null
  games: number
  days: number
  staleDaysRemoved: number
  statusCounts: Record<string, number>
}

/** A far expiry: `expiresAt` is required, and nothing may treat this schedule as disposable. */
const KEEP_MS = 400 * 86_400_000

export async function syncRiSeasonSchedule(opts: {
  sport: string
  season: number
  db: ScheduleCacheDb
  now?: Date
  fetchImpl?: typeof fetch
}): Promise<ScheduleSyncResult> {
  const sport = opts.sport.toUpperCase()
  const now = opts.now ?? new Date()
  const result: ScheduleSyncResult = {
    sport, season: opts.season, fetched: false, notModified: false, unsupported: false,
    error: null, games: 0, days: 0, staleDaysRemoved: 0, statusCounts: {},
  }

  /*
   * 🛑 SOCCER IS THREE SCHEDULES, AND A PARTIAL ONE IS WORSE THAN NONE. One soccer pool spans EPL,
   * La Liga and Serie A, and the vendor wants one call per league (`?league=`, keyed `data.<LEAGUE>`).
   * Writing after two of three would store days that lack a league's games — a slate that reads
   * complete and SEALS a gameweek whose stats miss them. So every league must come back 200 before
   * anything is written; any other outcome writes nothing, as a single 304 does.
   */
  const leagues: Array<string | undefined> = sport === 'SOCCER' ? [...RI_SOCCER_LEAGUES] : [undefined]
  const games: ScheduleGame[] = []
  const soccerLeagues = new Map<string, ScheduleGame[]>()
  for (const league of leagues) {
    const { rows, notModified, unsupported, error } = await riFetchRows('schedule_season', {
      sport,
      season: opts.season,
      league,
      fetchImpl: opts.fetchImpl,
    })
    if (notModified || unsupported || error) {
      result.notModified = notModified
      result.unsupported = unsupported
      result.error = league && error ? `${league}: ${error}` : error
      return result // never write an emptiness, nor a partial soccer schedule
    }
    const parsed = parseRiScheduleSeason(rows)
    if (league && parsed.length === 0) {
      result.error = `schedule-season ${league} returned 200 with no parseable games — refusing to write the other leagues without it`
      return result
    }
    if (league) {
      const reconciled = reconcileSoccerSeasonFixtures(opts.season, league, parsed)
      if (!reconciled.games) {
        result.error = reconciled.error
        return result
      }
      const scoped = reconciled.games.map((game) => ({ ...game, competition: league }))
      soccerLeagues.set(league, scoped)
      games.push(...scoped)
    } else {
      games.push(...parsed)
    }
  }
  if (games.length === 0) {
    result.error = 'schedule-season returned 200 with no parseable games — refusing to replace a stored schedule with nothing'
    return result
  }
  const soccerCalendar = sport === 'SOCCER' ? deriveVerifiedSoccerCalendar(opts.season, soccerLeagues) : null
  if (sport === 'SOCCER' && !soccerCalendar) {
    result.error = 'SOCCER schedule-season lacks three complete 380-game slates and 38 verified gameweek windows — refusing a partial calendar'
    return result
  }
  // MLB schedules 162 games for each of 30 clubs: 2,430 distinct regular-season games.
  // A partial vendor response could otherwise seal a fantasy week before its missing games
  // finish. Keep the previous complete cache (or no cache) until the whole slate is published.
  if (sport === 'MLB') {
    const regularIds = new Set(games.filter((g) => g.seasonType === 'regular' &&
      !g.replacedBy && !['postponed', 'replaced'].includes(String(g.status ?? '').toLowerCase())).map((g) => g.gameId))
    if (regularIds.size < 2430) {
      result.error = `MLB schedule-season has ${regularIds.size} distinct regular games; expected at least 2430 — refusing a partial slate`
      return result
    }
  }
  if (sport === 'NBA' || sport === 'NHL') {
    const regular = games.filter((game) => game.seasonType === 'regular' || game.seasonType === 'reg')
    const days = regular.map((game) => game.day).sort()
    const minimum = sport === 'NBA' ? 1200 : 1300
    if (new Set(regular.map((game) => game.gameId)).size < minimum ||
      !days[0] || days[0] < `${opts.season}-09-15` || days[0] > `${opts.season}-11-01` ||
      !days.at(-1) || days.at(-1)! < `${opts.season + 1}-03-15` || days.at(-1)! > `${opts.season + 1}-05-01`) {
      result.error = `${sport} schedule-season does not cover the requested regular season`
      return result
    }
  }
  if (sport === 'NCAAB' || sport === 'NCAABB') {
    // A season endpoint returning last season, or only an opening-month preview,
    // cannot be used as the complete slate that authorizes week finalization.
    const regularDays = games.filter(g => g.seasonType === 'regular').map(g => g.day).sort()
    const first = regularDays[0], last = regularDays[regularDays.length - 1]
    if (!first || first < `${opts.season}-10-01` || first > `${opts.season}-11-30` ||
        !last || last < `${opts.season + 1}-03-01` || last > `${opts.season + 1}-04-30`) {
      result.error = `NCAAB schedule-season lacks the requested autumn-to-March regular season (${first ?? 'missing'} to ${last ?? 'missing'}) — refusing a partial or wrong-season slate`
      return result
    }
  }
  result.fetched = true
  result.games = games.length

  const byDay = new Map<string, ScheduleGame[]>()
  for (const g of games) {
    byDay.set(g.day, [...(byDay.get(g.day) ?? []), g])
    const k = g.status ?? '(none)'
    result.statusCounts[k] = (result.statusCounts[k] ?? 0) + 1
  }
  result.days = byDay.size

  const prefix = scheduleKeyPrefix(sport, opts.season)
  const expiresAt = new Date(now.getTime() + KEEP_MS)
  const put = (cacheKey: string, data: unknown) =>
    opts.db.sportsDataCache.upsert({
      where: { cacheKey },
      create: { cacheKey, data, expiresAt },
      update: { data, expiresAt },
    })

  for (const [day, list] of byDay) await put(`${prefix}${day}`, { games: list })

  // A day that held games before and holds none now (a rescheduled slate) must not linger.
  const keep = [...byDay.keys()].map((d) => `${prefix}${d}`)
  const removed = await opts.db.sportsDataCache.deleteMany({
    where: { cacheKey: { startsWith: prefix, notIn: [...keep, `${prefix}meta`, `${prefix}calendar`] } },
  })
  result.staleDaysRemoved = removed.count

  const daysSorted = [...byDay.keys()].sort()
  await put(`${prefix}meta`, {
    syncedAt: now.toISOString(),
    games: games.length,
    firstDay: daysSorted[0],
    lastDay: daysSorted[daysSorted.length - 1],
    statusCounts: result.statusCounts,
  })
  if (soccerCalendar) {
    await put(`${prefix}calendar`, { season: opts.season, starts: soccerCalendar, source: 'rolling-insights:three-league-season-schedule', syncedAt: now.toISOString() })
    recordVerifiedSoccerGameweeks(opts.season, soccerCalendar)
  }
  return result
}

/** The season a sport's schedule sync should fetch now: the year the CURRENT season started. */
export function currentScheduleSeason(now: Date = new Date()): number {
  // College basketball and the winter sports start in the autumn; before August it is last season.
  return now.getUTCMonth() >= 7 ? now.getUTCFullYear() : now.getUTCFullYear() - 1
}
