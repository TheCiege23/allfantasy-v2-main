import type { Prisma } from '@prisma/client'
import { rosterIdMapKeys } from '@/lib/core-app/rosterIdMatch'
import { NATIVE_PLAYER_SCORE_SOURCE, nativeRosterSeat } from '@/lib/redraft/nativePlayerWeeklyScores'
import { translateImportedPlayerIds } from '@/lib/league-creation/canonical/importedIdentityPlan'

/**
 * Copy a converted league's past provider weeks into AllFantasy's own score tables — owner decision Q4,
 * docs/league-import/IN_PLACE_NATIVE_CONVERSION_PLAN.md step 4b-2. Runs inside the switch's transaction, BEFORE the
 * flip, while `League.platformLeagueId` still names the provider league the source rows are keyed by.
 *
 * What it writes, and how native readers find it:
 *   - `RedraftMatchup`, one row per provider matchup, `status: 'final'`, on the season's `RedraftRoster`s — what the
 *     schedule, history and recap screens read by `seasonId` + `week`. Playoff weeks get `type: 'playoff'`.
 *   - `LeaguePlayerWeeklyScore` rows re-keyed the native way (`nativePlayerWeeklyScores.ts`): `leagueId` = League.id,
 *     `source` = 'allfantasy', `rosterId` = `nativeRosterSeat(RedraftRoster.id)`, native player ids. The provider's
 *     own rows are left exactly where they are — other members' imports of the same provider league still use them.
 *
 * ⚠ IT SKIPS RATHER THAN GUESSES. A team it cannot match, a week with three sides, or a player with no AllFantasy
 * identity is counted and left out; a matchup with a wrong opponent is worse than a gap.
 *
 * ⚠ AND IT REFUSES TO RUN TWICE. `RedraftMatchup` has no unique key, so if the season already holds any matchups the
 * copy writes none and says why. The player rows are protected by their unique key (`skipDuplicates`).
 *
 * The standings are not recomputed from these rows: the season's records came from the provider and stay as they are.
 */

type Tx = Prisma.TransactionClient

export type ProviderScoreCopy = {
  matchups: number
  /** Provider matchups left out: a team that could not be matched, or more than two sides. */
  matchupsSkipped: number
  playerScores: number
  /** Player rows left out because the player has no AllFantasy identity. */
  playerScoresUnmapped: number
  /** Set when the matchup copy did not run at all. */
  matchupsNotCopied?: 'season_already_has_matchups' | 'no_provider_weeks'
  /** Ids of the matchups written, for undo. */
  matchupIds: string[]
}

export async function copyProviderWeeklyScores(tx: Tx, args: {
  leagueId: string
  /** `League.platformLeagueId` BEFORE the flip: the provider's league id the source rows are keyed by. */
  providerLeagueId: string
  season: number
  seasonId: string
  playoffStartWeek: number | null
  sport: string
  platform: string
  /** Provider team id (`LeagueTeam.externalId` before the switch) → the season's `RedraftRoster.id`. */
  redraftRosterIdByExternalId: Map<string, string>
  /** Provider player id → native player id, already resolved for the current rosters. */
  idMap: Map<string, string>
  /** A live Zombie cutover must not mark future provider fixtures final. */
  throughWeek?: number
  /** Restore complete future provider pairings with zero scores during a Zombie cutover. */
  scheduleThroughWeek?: number
  redraftRosterIdByTeamId?: Map<string, string>
}): Promise<ProviderScoreCopy> {
  // A WeeklyMatchup roster id loses MFL's zero padding ("0001" → "1"); register every spelling.
  const redraftByRosterKey = new Map<string, string>()
  for (const [externalId, redraftId] of args.redraftRosterIdByExternalId) {
    for (const key of rosterIdMapKeys(externalId)) redraftByRosterKey.set(key, redraftId)
  }
  const resolve = (rosterId: string | number | null | undefined) => (rosterId == null ? undefined : redraftByRosterKey.get(String(rosterId)))
  const result: ProviderScoreCopy = { matchups: 0, matchupsSkipped: 0, playerScores: 0, playerScoresUnmapped: 0, matchupIds: [] }

  // ── Matchups ─────────────────────────────────────────────────────────────────────────────────
  const existing = await tx.redraftMatchup.count({ where: { seasonId: args.seasonId } })
  const weekly = await tx.weeklyMatchup.findMany({
    where: { leagueId: args.providerLeagueId, seasonYear: args.season, ...(args.throughWeek == null ? {} : { week: { lte: args.throughWeek } }) },
    orderBy: [{ week: 'asc' }, { game: 'asc' }, { rosterId: 'asc' }],
    select: { week: true, game: true, matchupId: true, rosterId: true, pointsFor: true },
  })
  if (existing > 0 && args.throughWeek == null) result.matchupsNotCopied = 'season_already_has_matchups'
  else if (!weekly.length) result.matchupsNotCopied = 'no_provider_weeks'
  else {
    const existingWeeks = existing > 0 ? new Set((await tx.redraftMatchup.findMany({
      where: { seasonId: args.seasonId }, select: { week: true }, distinct: ['week'],
    })).map(row => row.week)) : new Set<number>()
    const groups = new Map<string, typeof weekly>()
    for (const row of weekly) {
      if (existingWeeks.has(row.week)) continue
      // A row with no matchup id played nobody that week (a bye, or a median-only week): it stands alone.
      const key = `${row.week}:${row.game}:${row.matchupId ?? `solo-${row.rosterId}`}`
      groups.set(key, [...(groups.get(key) ?? []), row])
    }
    const data: Prisma.RedraftMatchupUncheckedCreateInput[] = []
    for (const sides of groups.values()) {
      const resolved = sides.map((side) => ({ side, redraftId: resolve(side.rosterId) }))
      if (sides.length > 2 || resolved.some((r) => !r.redraftId)) { result.matchupsSkipped++; continue }
      const [home, away] = resolved
      const week = home!.side.week
      data.push({
        seasonId: args.seasonId,
        leagueId: args.leagueId,
        week,
        type: args.playoffStartWeek != null && week >= args.playoffStartWeek ? 'playoff' : 'regular',
        homeRosterId: home!.redraftId!,
        awayRosterId: away?.redraftId ?? null,
        homeScore: home!.side.pointsFor,
        awayScore: away?.side.pointsFor ?? 0,
        status: 'final',
      })
    }
    if (data.length) {
      // createMany returns no ids, and undo needs them: write row by row (a season is a few hundred rows at most).
      for (const row of data) {
        const created = await tx.redraftMatchup.create({ data: row, select: { id: true } })
        result.matchupIds.push(created.id)
      }
      result.matchups = data.length
    }
  }

  if (args.throughWeek != null && args.scheduleThroughWeek != null) {
    const occupied = new Set((await tx.redraftMatchup.findMany({
      where: { seasonId: args.seasonId, week: { gt: args.throughWeek } },
      select: { week: true }, distinct: ['week'],
    })).map(row => row.week))
    const upcoming = await tx.weeklyMatchup.findMany({
      where: { leagueId: args.providerLeagueId, seasonYear: args.season,
        week: { gt: args.throughWeek, lte: args.scheduleThroughWeek } },
      select: { week: true, game: true, rosterId: true, matchupId: true },
      orderBy: [{ week: 'asc' }, { matchupId: 'asc' }, { rosterId: 'asc' }],
    })
    const weeks = new Map<number, typeof upcoming>()
    for (const row of upcoming) weeks.set(row.week, [...(weeks.get(row.week) ?? []), row])
    for (const [week, sides] of weeks) {
      if (occupied.has(week) || sides.length !== args.redraftRosterIdByExternalId.size || sides.some(side => side.game !== 1)) continue
      const seen = new Set<string>()
      const pairs = new Map<string, string[]>()
      for (const side of sides) {
        const id = resolve(side.rosterId)
        if (!id || seen.has(id)) break
        seen.add(id)
        const key = side.matchupId == null ? 'bye:' + id : String(side.matchupId)
        pairs.set(key, [...(pairs.get(key) ?? []), id])
      }
      if (seen.size !== sides.length || [...pairs].some(([key, ids]) => ids.length !== (key.startsWith('bye:') ? 1 : 2))) continue
      await tx.redraftMatchup.createMany({ data: [...pairs.values()].map(([home, away]) => ({
        seasonId: args.seasonId, leagueId: args.leagueId, week, homeRosterId: home!, awayRosterId: away ?? null,
        status: 'scheduled', type: away ? 'regular' : 'bye',
      })) })
    }
  }

  // Normalized imports store played scores under LeagueTeam IDs and unplayed pairings in matchup facts.
  if (args.throughWeek != null && args.scheduleThroughWeek != null && args.redraftRosterIdByTeamId) {
    const rosterByTeam = args.redraftRosterIdByTeamId
    const occupied = new Set((await tx.redraftMatchup.findMany({
      where: { seasonId: args.seasonId }, select: { week: true }, distinct: ['week'],
    })).map(row => row.week))
    const history = await tx.teamPerformance.findMany({
      where: { teamId: { in: [...rosterByTeam.keys()] }, season: args.season, week: { lte: args.throughWeek } },
      select: { week: true, teamId: true, opponent: true, result: true, points: true },
      orderBy: [{ week: 'asc' }, { teamId: 'asc' }],
    })
    const performances = new Map<number, typeof history>()
    for (const row of history) performances.set(row.week, [...(performances.get(row.week) ?? []), row])
    for (const [week, rows] of performances) {
      if (occupied.has(week) || rows.length !== rosterByTeam.size) continue
      const byTeam = new Map(rows.map(row => [row.teamId, row]))
      if (rows.some(row => row.opponent && (!row.result || row.opponent === row.teamId || byTeam.get(row.opponent)?.opponent !== row.teamId))) continue
      for (const row of rows) {
        if (row.opponent && row.teamId > row.opponent) continue
        const opponent = row.opponent ? byTeam.get(row.opponent) : null
        const created = await tx.redraftMatchup.create({ data: {
          seasonId: args.seasonId, leagueId: args.leagueId, week, status: 'final', type: opponent ? 'regular' : 'bye',
          homeRosterId: rosterByTeam.get(row.teamId)!, awayRosterId: opponent ? rosterByTeam.get(opponent.teamId)! : null,
          homeScore: row.points, awayScore: opponent?.points ?? 0,
        }, select: { id: true } })
        result.matchupIds.push(created.id)
        result.matchups++
      }
    }
    if (result.matchups) delete result.matchupsNotCopied

    const upcoming = await tx.matchupFact.findMany({
      where: { leagueId: args.leagueId, season: args.season, weekOrPeriod: { gt: args.throughWeek, lte: args.scheduleThroughWeek },
        scoreA: 0, scoreB: 0, winnerTeamId: null },
      select: { weekOrPeriod: true, teamA: true, teamB: true },
    })
    const weeks = new Map<number, typeof upcoming>()
    for (const row of upcoming) weeks.set(row.weekOrPeriod, [...(weeks.get(row.weekOrPeriod) ?? []), row])
    for (const [week, rows] of weeks) {
      if (occupied.has(week) || rows.length * 2 !== rosterByTeam.size) continue
      const teams = rows.flatMap(row => [row.teamA, row.teamB])
      if (new Set(teams).size !== rosterByTeam.size || teams.some(team => !rosterByTeam.has(team))) continue
      await tx.redraftMatchup.createMany({ data: rows.map(row => ({
        seasonId: args.seasonId, leagueId: args.leagueId, week, status: 'scheduled', type: 'regular',
        homeRosterId: rosterByTeam.get(row.teamA)!, awayRosterId: rosterByTeam.get(row.teamB)!,
      })) })
    }
  }

  // ── Per-player points ────────────────────────────────────────────────────────────────────────
  const playerRows = await tx.leaguePlayerWeeklyScore.findMany({
    where: { leagueId: args.providerLeagueId, seasonYear: args.season, source: { not: NATIVE_PLAYER_SCORE_SOURCE },
      ...(args.throughWeek == null ? {} : { week: { lte: args.throughWeek }, isFinalized: true }) },
    select: { week: true, playerId: true, rosterId: true, isStarter: true, points: true },
  })
  if (playerRows.length) {
    // Past weeks name players no longer on any roster, so the current rosters' map is not enough.
    const missing = [...new Set(playerRows.map((r) => r.playerId).filter((id) => !args.idMap.has(id)))]
    const more = missing.length ? await translateImportedPlayerIds(tx, { sport: args.sport, platform: args.platform, sourceIds: missing }) : null
    const nativeId = (id: string) => args.idMap.get(id) ?? (more?.ambiguous.includes(id) ? undefined : more?.idMap.get(id))
    const data: Prisma.LeaguePlayerWeeklyScoreCreateManyInput[] = []
    for (const row of playerRows) {
      const playerId = nativeId(row.playerId)
      if (!playerId) { result.playerScoresUnmapped++; continue }
      const redraftId = resolve(row.rosterId)
      data.push({
        leagueId: args.leagueId,
        seasonYear: args.season,
        week: row.week,
        playerId,
        rosterId: redraftId ? nativeRosterSeat(redraftId) : null,
        isStarter: row.isStarter,
        points: row.points,
        isFinalized: true,
        source: NATIVE_PLAYER_SCORE_SOURCE,
      })
    }
    if (data.length) {
      const written = await tx.leaguePlayerWeeklyScore.createMany({ data, skipDuplicates: true })
      result.playerScores = written.count
    }
  }
  return result
}
