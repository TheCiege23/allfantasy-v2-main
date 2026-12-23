import type { PrismaClient } from '@prisma/client'
import { isoDay, scheduleKeyPrefix, type ScheduleGame } from '@/lib/sports-data/riScheduleCache'
import { normalizeGameStatus } from '@/lib/sports/gameStatus'
import type { MissingStatVerdict } from './weekStatEvidence'

type Starter = { playerId: string; sport: string; team: string | null; playerName?: string | null }
type Db = Pick<PrismaClient, 'sportsDataCache' | 'sportsPlayer' | 'playerIdentityMap' | 'sportsGame' | 'playerGameStat'>
type Result = { homeTeam: string; awayTeam: string; homeScore: number | null; awayScore: number | null; status: string | null }
type Line = { team: string | null; opponent: string | null; providerPlayerId: string | null; normalizedStatMap: unknown }
const dayMs = 86_400_000
const key = (s?: string | null) => s?.trim().toUpperCase()
const numeric = (s?: string | null) => !!s && /^\d+$/.test(s)
const record = (v: unknown) => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
const validCount = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0

/** How long after a week ends the provider gets to correct its rounded minutes. */
export const COLLEGE_MINUTES_SETTLE_MS = 7 * dayMs
/**
 * How far a settled box's minutes may sit from a whole game. Measured on production, 2026-11-10 to
 * 2026-12-14: of the ~1,870 team boxes whose points match the final score, every rounding slip was
 * within 4 minutes and the boxes that were really missing somebody started at 6.
 */
export const COLLEGE_MINUTES_TOLERANCE = 4

// A teammate's weekly points cannot establish coverage of a particular game.
// Refuse a partial box, including a missing scoreless contributor. The feed
// rounds minutes, so even a one-minute discrepancy must wait for better evidence.
//
// Judged one team at a time: whether a player appeared is answered by his own team's box. Asking the
// same of the opponent held a whole league's week for a player whose own box was perfect (2026-12-09,
// BYU 200 minutes, Utah State 201). The opponent is still asked how long the game was, because a
// 200-minute box in an overtime game is missing somebody.
//
// `settled` is the owner's limit (2026-12-23): some slips are never corrected, and one would hold a
// league's week for good. Once the provider has had COLLEGE_MINUTES_SETTLE_MS, minutes that are nearly
// a whole game are accepted, and a player listed with no minutes counts as none. The points must still
// match the final score exactly.
export function completeCollegeBox(game: Result, rows: Line[], team: 'home' | 'away', settled = false) {
  if (normalizeGameStatus(game.status) !== 'final' || !game.homeTeam || !game.awayTeam ||
      game.homeTeam === game.awayTeam || !validCount(game.homeScore) || !validCount(game.awayScore) ||
      game.homeScore === game.awayScore || !game.homeScore || !game.awayScore) return false
  const ids = new Set<string>()
  const sides = [game.homeTeam, game.awayTeam]
  const own = team === 'home' ? 0 : 1
  const minutes = [0, 0]
  let points = 0, participants = 0
  for (const row of rows) {
    const side = sides.indexOf(row.team ?? '')
    const id = row.providerPlayerId
    const stats = record(record(row.normalizedStatMap).stats)
    if (side < 0 || row.opponent !== sides[1 - side] || !id || !numeric(id) || ids.has(id) ||
        String(stats.player_id) !== id) return false
    ids.add(id)
    if (side !== own) {
      if (validCount(stats.minutes)) minutes[side] += stats.minutes
      continue
    }
    const played = settled && stats.minutes == null ? 0 : stats.minutes
    if (!validCount(stats.points) || !validCount(played)) return false
    points += stats.points
    minutes[side] += played
    if (played > 0) participants++
  }
  const exact = (minutes[own] - 200) / 25
  const nearest = Math.round(exact)
  const overtimes = settled && Math.abs(exact - nearest) * 25 <= COLLEGE_MINUTES_TOLERANCE ? nearest : exact
  return points === (own ? game.awayScore : game.homeScore) && participants >= 5 &&
    Number.isInteger(overtimes) && overtimes >= 0 && Math.round((minutes[1 - own] - 200) / 25) === overtimes
}

export type CollegeEvidenceCounts = { offWeek: number; noAppearance: number; held: number }

/** Only called for elapsed native college basketball weeks with missing starter scores.
 * Require a provider team ID and the same school in both neighboring fortnight windows.
 * A current roster status cannot establish a player's historical availability. */
export async function classifyCollegeWeek(db: Db, season: number, window: { start: Date; end: Date },
  missing: Starter[], now: Date) {
  const verdicts = new Map<string, MissingStatVerdict>()
  const counts: CollegeEvidenceCounts = { offWeek: 0, noAppearance: 0, held: missing.length }
  const finish = () => ({ verdicts, counts, gapTeams: [...new Set(missing
    .filter(m => verdicts.get(m.sport + '::' + m.playerId) === 'game_box_missing')
    .map(m => m.team).filter((t): t is string => !!t))] })
  for (const p of missing) verdicts.set(p.sport + '::' + p.playerId, 'game_box_missing')
  const ids = missing.filter(p => p.sport === 'NCAAB' && numeric(p.playerId)).map(p => p.playerId)
  const { start, end } = window
  if (!ids.length || end.getTime() - start.getTime() !== 7 * dayMs || now < end) return finish()
  const prefix = scheduleKeyPrefix('NCAAB', season)
  const days = Array.from({ length: 35 }, (_, i) => isoDay(new Date(start.getTime() + (i - 14) * dayMs)))
  const week = days.slice(14, 21)
  const cache = await db.sportsDataCache.findMany({
    where: { cacheKey: { in: [prefix + 'meta', ...days.map(day => prefix + day)] } },
    select: { cacheKey: true, data: true },
  })
  const byKey = new Map(cache.map(row => [row.cacheKey.slice(prefix.length), record(row.data)]))
  const refreshed = Date.parse(String(byKey.get('meta')?.syncedAt))
  if (!Number.isFinite(refreshed) || refreshed < end.getTime() || refreshed > now.getTime()) return finish()
  const fixtures: ScheduleGame[] = []
  const seen = new Set<string>()
  for (const day of days) {
    const games = byKey.get(day)?.games
    if (!Array.isArray(games) || !games.length) {
      if (week.includes(day)) return finish()
      continue
    }
    for (const g of games as ScheduleGame[]) {
      if (!g || g.day !== day || !g.homeTeam || !g.awayTeam || !numeric(g.homeTeamId) || !numeric(g.awayTeamId) ||
          g.gameId !== [day.replace(/-/g, ''), g.awayTeamId, g.homeTeamId].join('-') || seen.has(g.gameId)) {
        if (week.includes(day)) return finish()
        continue
      }
      seen.add(g.gameId)
      fixtures.push(g)
    }
  }

  const [identities, catalog, results] = await Promise.all([
    db.playerIdentityMap.findMany({
      where: { sport: 'NCAAB', OR: [{ rollingInsightsId: { in: ids } }, { sleeperId: { in: ids } }] },
      select: { id: true, rollingInsightsId: true, sleeperId: true, canonicalName: true, currentTeam: true },
    }),
    db.sportsPlayer.findMany({
      where: { sport: 'NCAAB', source: 'rolling_insights', externalId: { in: ids }, expiresAt: { gt: now } },
      select: { externalId: true, name: true, team: true, teamId: true },
    }),
    db.sportsGame.findMany({
      where: { sport: 'NCAAB', season, source: 'rolling_insights',
        OR: week.map(day => ({ externalId: { startsWith: day.replace(/-/g, '') + '-' } })) },
      select: { externalId: true, status: true, homeTeam: true, awayTeam: true, homeScore: true, awayScore: true },
    }),
  ])
  const inWeek = fixtures.filter(g => week.includes(g.day))
  const teamIds = new Set(catalog.map(p => p.teamId))
  const relevant = inWeek.filter(g => teamIds.has(g.homeTeamId ?? null) || teamIds.has(g.awayTeamId ?? null))
  const lines = await db.playerGameStat.findMany({
    where: { sportType: 'NCAAB', season, gameDate: { gte: start, lt: end },
      OR: [{ playerId: { in: [...ids, ...identities.map(p => p.id)] } }, { providerPlayerId: { in: ids } },
        { gameId: { in: relevant.map(g => g.gameId) } }] },
    select: { playerId: true, providerPlayerId: true, team: true, opponent: true, source: true,
      gameId: true, gameDate: true, normalizedStatMap: true },
  })
  const complete = new Set<string>()
  const settled = now.getTime() >= end.getTime() + COLLEGE_MINUTES_SETTLE_MS
  for (const g of relevant) {
    const result = results.find(r => r.externalId === g.gameId)
    if (!result || normalizeGameStatus(g.status) !== 'final' || g.replacedBy) continue
    const box = lines.filter(row => row.gameId === g.gameId && row.source === 'rolling_insights_live' &&
      row.gameDate && isoDay(row.gameDate) === g.day)
    if (completeCollegeBox(result, box, 'home', settled)) complete.add(g.gameId + ':' + g.homeTeamId)
    if (completeCollegeBox(result, box, 'away', settled)) complete.add(g.gameId + ':' + g.awayTeamId)
  }
  for (const p of missing) {
    const id = p.playerId
    const registry = identities.filter(r => r.rollingInsightsId === id || r.sleeperId === id)
    const player = catalog.find(r => r.externalId === id)
    const club = key(p.team), name = key(p.playerName)
    if (p.sport !== 'NCAAB' || !player?.teamId || !numeric(player.teamId) || !name || !club ||
        registry.length !== 1 || registry[0].rollingInsightsId !== id ||
        key(registry[0].canonicalName) !== name || key(player.name) !== name ||
        key(player.team) !== club || key(registry[0].currentTeam) !== club ||
        lines.some(l => l.playerId === id || l.providerPlayerId === id || l.playerId === registry[0].id)) continue
    const tid = player.teamId
    const games = fixtures.filter(g => g.homeTeamId === tid || g.awayTeamId === tid ||
      key(g.homeTeam) === club || key(g.awayTeam) === club)
    if (games.some(g => (g.homeTeamId === tid) !== (key(g.homeTeam) === club) ||
        (g.awayTeamId === tid) !== (key(g.awayTeam) === club))) continue
    const slate = games.filter(g => week.includes(g.day))
    // A result absent from the cached schedule is a contradiction, even on a supposed bye.
    if (results.some(r => r.externalId.split('-').slice(1).includes(tid) &&
        !slate.some(g => g.gameId === r.externalId))) continue
    if (!slate.length) {
      const anchored = games.filter(g => !g.replacedBy && ['scheduled', 'final'].includes(normalizeGameStatus(g.status)))
      if (!anchored.some(g => g.day < week[0]) || !anchored.some(g => g.day > week[6])) continue
      verdicts.set(p.sport + '::' + id, 'no_game')
      counts.offWeek++
    } else {
      if (!slate.every(g => complete.has(g.gameId + ':' + tid))) continue
      verdicts.set(p.sport + '::' + id, 'did_not_play')
      counts.noAppearance++
    }
    counts.held--
  }
  return finish()
}
