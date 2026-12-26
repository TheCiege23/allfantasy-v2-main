/**
 * What the Season Outlook build reads, as one short digest. It is part of the saved board's key
 * (`seasonOutlookSummary.ts`): the same digest means the same inputs, so the saved board is served;
 * anything that would change a number changes the digest, and the next read is a cold build.
 *
 * ── ⚠ CONTENT, NEVER TIMESTAMPS ──
 *
 * This used to compare `updatedAt`, and no board was ever served twice. The league syncs rewrite their
 * rows whether or not anything changed. Measured on production, 2026-12-25, on the largest account: in
 * one hour 6,372 of its 42,084 matchup rows, 1,000 imported facts, 2,124 of 2,338 teams, as many rosters
 * and 161 of 177 leagues had a new timestamp. On a 101-league account all 14 loads of one visit rebuilt
 * the page (18.4 s, then about 6 s each), though in 11 of them every simulation's inputs were unchanged.
 *
 * So each table is hashed by the columns the build reads, inside Postgres, and one short value comes
 * back: 47 ms for those 42,084 rows. The hash per row is summed, so row order does not matter and no sort
 * is paid for. `ROW(…)::text` keeps NULL apart from an empty string, which `concat_ws` does not.
 *
 * ── ⚠ EVERYTHING THE BUILD READS HAS TO BE HERE ──
 *
 * The moving timestamps also hid any input this digest forgot, because nothing was ever reused. Now a
 * forgotten input is a stale number. Adding a read to `loadOutlookInputs`, `loadScenarioModel` or the
 * playoff-push loaders means adding its columns here.
 *
 * ⚠ AND SEEN NO SOONER THAN THE BUILD SEES IT. Some of those reads go through a copy this process shares for
 * a few minutes. A digest that noticed a change first would file a board built from the old copy as up to
 * date, for as long as the board lasts. So injuries come from the same shared rows, and our own projections
 * count once the last old copy is gone.
 *
 * Left to the summary's TTL on purpose, because they move rarely and never decide a result: player names,
 * clubs and ages (`SportsPlayer`), byes, the learned projection factors, and the finished bracket after the
 * regular season.
 */

import 'server-only'

import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { injuryAnswers } from '@/lib/injuries/injuryReadPort'
import { starterGameStates, weekFinished } from './matchupGameState'
import { latestProjectionWeek } from './playerProjections'
import { outlookEliminationFormat } from './seasonOutlookStatusRows'
import { nativeWeeklyLeague } from './weeklyCapabilities'

export type FingerprintLeague = {
  id: string
  name?: string | null
  sport?: string | null
  leagueType?: string | null
  guillotineMode?: boolean | null
  platform?: string | null
  platformLeagueId?: string | null
  settings?: unknown
}

const DAY_MS = 86_400_000

/**
 * The longest one process keeps using our own projections after they are recomputed: ten minutes for team
 * defenses (`nflSpecialistRates.ts`), five for everyone else (`AF_NFL_WEEK_TTL_MS`).
 */
const OWN_PROJECTIONS_SHARED_MS = 10 * 60_000

/** One value for every row `from` returns: how many there are, and the sum of a hash of each. */
async function contentOf(columns: Prisma.Sql, from: Prisma.Sql): Promise<string> {
  const rows = await prisma.$queryRaw<Array<{ v: string }>>`
    SELECT COUNT(*)::text || '/' || COALESCE(SUM(hashtextextended(ROW(${columns})::text, 0)::numeric), 0)::text AS v
      FROM ${from}`
  const v = rows[0]?.v
  if (typeof v !== 'string') throw new Error('no digest returned')
  return v
}

/**
 * ⚠ A FAILED READ IS NEVER A HEALTHY VALUE, AND NEVER A LASTING ONE. It cannot match a digest taken from
 * real rows, and it changes every minute, so a board built while a table could not be read is not served
 * for as long as the table stays unreadable. The cost of a failure is a cold build, not a stale board.
 */
function safely(read: () => Promise<string>, now: Date): Promise<string> {
  return Promise.resolve()
    .then(read)
    .catch(() => `err:${Math.floor(now.getTime() / 60_000)}`)
}

const isRecord = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)

/**
 * Settings the importer writes about ITSELF: ids it matched, what it covered, when it last ran. They change
 * on every sync, and no rule the outlook applies reads them (checked 2026-12-25 against the playoff format,
 * median game, seeding, elimination, week, roster-slot and scoring readers).
 *
 * ⚠ EXCLUDE, DO NOT INCLUDE. A setting nobody listed stays in the digest, so the worst it can do is rebuild
 * a board. Listing the settings the rules DO read would drop one silently the day a rule reads another.
 */
const IMPORT_BOOKKEEPING: ReadonlySet<string> = new Set([
  'identity_mappings',
  'import_coverage',
  'importCanonical',
  'source_tracking',
  'fantrax_presentation_synced_at',
])

export function rulesInSettings(settings: unknown): unknown {
  if (!isRecord(settings)) return settings ?? null
  const kept = Object.fromEntries(Object.entries(settings).filter(([key]) => !IMPORT_BOOKKEEPING.has(key)))
  const concept = kept.conceptRules
  // `keeperProvenance.at` is the time of the last import, inside an otherwise real rules object.
  if (isRecord(concept) && isRecord(concept.extensions) && 'keeperProvenance' in concept.extensions) {
    const extensions = Object.fromEntries(Object.entries(concept.extensions).filter(([key]) => key !== 'keeperProvenance'))
    kept.conceptRules = { ...concept, extensions }
  }
  return kept
}

const isNfl = (league: FingerprintLeague) => (league.sport?.trim() || 'NFL').toUpperCase() === 'NFL'

type NflGame = {
  season: number
  week: number
  homeTeam: string
  awayTeam: string
  status: string | null
  startTime: Date | null
  fetchedAt: Date
  seasonType: string | null
}

/**
 * The NFL schedule as the outlook sees it: which weeks are fully played, and in a week under way whether each
 * club has played, is playing or is still to play.
 *
 * ⚠ THE ANSWER IS DIGESTED, NOT THE ROWS. Every source re-stamps its games every few minutes, and which row
 * counts depends on the newest one and on the clock (a live game not refreshed for an hour is unknown). So
 * this asks the outlook's own two rules and digests what they say.
 *
 * Only weeks with a game in the last ten days or the next one: an older week cannot change any more, and one
 * that has not kicked off adds nothing to the odds.
 */
async function nflSchedule(now: Date): Promise<{ digest: string; underWay: Array<{ season: number; week: number }> }> {
  const games = await prisma.$queryRaw<NflGame[]>`
    SELECT season, week, "homeTeam", "awayTeam", status, "startTime", "fetchedAt", "seasonType"
      FROM "SportsGame"
     WHERE sport = 'NFL' AND ("seasonType" = 'regular' OR "seasonType" IS NULL)
       AND (season, week) IN (
         SELECT DISTINCT season, week FROM "SportsGame"
          WHERE sport = 'NFL' AND season IS NOT NULL AND week IS NOT NULL
            AND "startTime" BETWEEN ${new Date(now.getTime() - 10 * DAY_MS)} AND ${new Date(now.getTime() + DAY_MS)})`
  const weeks = new Map<string, NflGame[]>()
  for (const g of games) {
    const key = `${g.season}-${g.week}`
    const list = weeks.get(key)
    if (list) list.push(g)
    else weeks.set(key, [g])
  }
  const parts: string[] = []
  const underWay: Array<{ season: number; week: number }> = []
  for (const [key, list] of [...weeks].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (weekFinished(list)) {
      parts.push(`${key}:finished`)
      continue
    }
    if (!list.some((g) => g.startTime && g.startTime <= now)) continue
    underWay.push({ season: list[0].season, week: list[0].week })
    const clubs = [...new Set(list.flatMap((g) => [g.homeTeam, g.awayTeam]))].sort()
    const states = starterGameStates(new Map(clubs.map((club) => [club, { team: club }])), list, now)
    parts.push(`${key}:${clubs.map((club) => `${club}=${states.get(club)}`).join(',')}`)
  }
  return { digest: parts.join(';'), underWay }
}

/** The schedule, and the starters' points in any week under way — the live board (`loadLineupBoards`). */
async function nflBoard(platformIds: readonly string[], now: Date): Promise<string> {
  const { digest, underWay } = await nflSchedule(now)
  if (platformIds.length === 0) return digest
  const lineups = await Promise.all(
    underWay.map(({ season, week }) =>
      contentOf(
        Prisma.sql`"leagueId", week, "playerId", "rosterId", points`,
        Prisma.sql`league_player_weekly_scores
          WHERE "leagueId" = ANY(${platformIds}::text[]) AND "seasonYear" = ${season} AND week = ${week} AND "isStarter"`,
      ),
    ),
  )
  return `${digest}|${lineups.join('|')}`
}

/** AllFantasy's own leagues: their games, seasons and team names. A handful of rows, so they are read whole. */
async function nativeLeagues(ids: string[]): Promise<string> {
  const [games, seasons] = await Promise.all([
    prisma.redraftMatchup.findMany({
      where: { leagueId: { in: ids }, isMedianMatchup: false },
      orderBy: { id: 'asc' },
      select: {
        id: true, leagueId: true, week: true, homeScore: true, awayScore: true, status: true,
        homeRoster: { select: { id: true, ownerId: true, teamName: true, ownerName: true, avatarUrl: true } },
        awayRoster: { select: { id: true, ownerId: true, teamName: true, ownerName: true, avatarUrl: true } },
      },
    }),
    prisma.redraftSeason.findMany({
      where: { leagueId: { in: ids } },
      orderBy: { id: 'asc' },
      select: { id: true, season: true, currentWeek: true, playoffStartWeek: true, medianGame: true, status: true },
    }),
  ])
  return JSON.stringify([games, seasons])
}

/**
 * The week players are priced on, and the two feeds that price them.
 *
 * The provider's lines are compared by content. Our own (`AFProjectionSnapshot`) by when they were computed:
 * one daily job writes them, and hashing 4 MB of rows to learn that is not worth it.
 *
 * ⚠ A RECOMPUTE COUNTS ONLY ONCE NO COPY FROM BEFORE IT IS STILL IN USE. Counted at once, a board priced from
 * the old copy would be saved as if it held the new numbers.
 */
async function projections(now: Date): Promise<string> {
  const at = await latestProjectionWeek()
  if (!at) return 'none'
  const [feed, own] = await Promise.all([
    contentOf(
      Prisma.sql`player_id, source, scoring_preset_id, projected_points, md5(stats::text)`,
      Prisma.sql`fantasy_projections
        WHERE sport = 'NFL' AND season = ${at.season} AND week = ${at.week} AND source <> 'allfantasy'`,
    ),
    prisma.aFProjectionSnapshot.aggregate({
      where: {
        sport: 'NFL',
        season: Number(at.season),
        OR: [{ week: null }, { week: at.week }],
        computedAt: { lte: new Date(now.getTime() - OWN_PROJECTIONS_SHARED_MS) },
      },
      _max: { computedAt: true },
      _count: { _all: true },
    }),
  ])
  return `${at.season}-${at.week}|${feed}|${own._max.computedAt?.getTime() ?? 0}/${own._count._all}`
}

/**
 * The digest. `focusLeagueId` is the league on screen, or null for the board across every league: only the
 * league on screen uses rosters, injuries and projections, so only its digest reads them.
 *
 * Never throws.
 */
export async function seasonOutlookFingerprint(
  leagues: readonly FingerprintLeague[],
  focusLeagueId: string | null,
  now: Date = new Date(),
): Promise<string> {
  const ids = leagues.map((l) => l.id)
  const platformIdsOf = (list: readonly FingerprintLeague[]) => [
    ...new Set(list.map((l) => l.platformLeagueId).filter((v): v is string => typeof v === 'string' && v.length > 0)),
  ]
  const nativeIds = leagues.filter(nativeWeeklyLeague).map((l) => l.id)
  const eliminationIds = leagues.filter((l) => outlookEliminationFormat(l)).map((l) => l.id)
  const focus = focusLeagueId ? leagues.find((l) => l.id === focusLeagueId) ?? { id: focusLeagueId } : null
  // An emptied roster is how an imported guillotine league says a team is out, so those leagues' rosters count too.
  const rosterIds = [...new Set([...eliminationIds, ...(focus ? [focus.id] : [])])]
  const nfl = leagues.filter(isNfl)
  const read = (fn: () => Promise<string>) => safely(fn, now)
  const none = Promise.resolve('')

  const stamps = await Promise.all([
    read(() =>
      contentOf(
        Prisma.sql`"leagueId", "seasonYear", week, "rosterId", game, "matchupId", "pointsFor", "pointsAgainst", win`,
        Prisma.sql`"WeeklyMatchup" WHERE "leagueId" = ANY(${platformIdsOf(leagues)}::text[])`,
      ),
    ),
    read(() =>
      contentOf(
        Prisma.sql`"leagueId", season, "weekOrPeriod", "teamA", "teamB", "scoreA", "scoreB"`,
        Prisma.sql`dw_matchup_facts WHERE "leagueId" = ANY(${ids}::text[])`,
      ),
    ),
    read(() =>
      contentOf(
        Prisma.sql`"leagueId", "externalId", "teamName", "ownerName", "avatarUrl", wins, losses, ties, "pointsFor",
          "currentRank", "claimedByUserId", "platformUserId"`,
        Prisma.sql`league_teams WHERE "leagueId" = ANY(${ids}::text[])`,
      ),
    ),
    read(() =>
      contentOf(
        Prisma.sql`id, sport, season, status, "leagueType", platform, "playoffTeams", "playoffSeedingRule", "guillotineMode"`,
        Prisma.sql`leagues WHERE id = ANY(${ids}::text[])`,
      ),
    ),
    nfl.length ? read(() => nflBoard(platformIdsOf(nfl), now)) : none,
    nativeIds.length ? read(() => nativeLeagues(nativeIds)) : none,
    eliminationIds.length
      ? read(() =>
          contentOf(
            Prisma.sql`kind, league, who, what`,
            Prisma.sql`(
              SELECT 'chopped' AS kind, "leagueId"::text AS league, "rosterId"::text AS who, "choppedInPeriod"::text AS what
                FROM guillotine_roster_states WHERE "leagueId" = ANY(${eliminationIds}::text[]) AND "choppedAt" IS NOT NULL
              UNION ALL
              SELECT 'out', "leagueId"::text, "eliminatedRosterId"::text || ':' || "eliminatedOwnerId"::text, "scoringPeriod"::text
                FROM guillotine_eliminations WHERE "leagueId" = ANY(${eliminationIds}::text[])
              UNION ALL
              SELECT 'tournament', t."leagueId"::text, p."userId"::text, p.status::text
                FROM tournament_shell_leagues t JOIN tournament_shell_participants p ON p."tournamentId" = t."tournamentId"
               WHERE t."leagueId" = ANY(${eliminationIds}::text[])
            ) AS eliminations`,
          ),
        )
      : none,
    rosterIds.length
      ? read(() =>
          contentOf(
            // The importer stamps every roster it writes; a roster nobody has synced for two days is not used.
            Prisma.sql`"leagueId", "platformUserId", "redraftRosterId", "updatedAt" < ${new Date(now.getTime() - 2 * DAY_MS)},
              CASE WHEN jsonb_typeof("playerData"::jsonb) = 'object'
                   THEN "playerData"::jsonb - '{imported_at,import_batch_id}'::text[] ELSE "playerData"::jsonb END`,
            Prisma.sql`rosters WHERE "leagueId" = ANY(${rosterIds}::text[])`,
          ),
        )
      : none,
    focus ? read(() => injuryAnswers(focus.sport?.trim() || 'NFL', now)) : none,
    focus && isNfl(focus) ? read(() => projections(now)) : none,
    focus
      ? read(() =>
          contentOf(
            // Who has been active lately (`readPushEvidence`): that a team moved, not when its row was written.
            Prisma.sql`season, week, who, what`,
            Prisma.sql`(
              SELECT DISTINCT season, "weekOrPeriod" AS week, "rosterId"::text AS who, type::text AS what
                FROM dw_transaction_facts WHERE "leagueId" = ${focus.id}
              UNION ALL
              SELECT DISTINCT season, week, "rosterId"::text, "actorUserId"::text
                FROM redraft_roster_move_history WHERE "leagueId" = ${focus.id} AND source = 'user'
            ) AS moves`,
          ),
        )
      : none,
  ])

  const digest = createHash('sha1')
  for (const l of leagues) {
    digest.update(
      `${JSON.stringify([l.id, l.name, l.sport, l.leagueType, l.platform, l.platformLeagueId])}:${JSON.stringify(rulesInSettings(l.settings))}|`,
    )
  }
  digest.update(`#${focusLeagueId ?? ''}#${stamps.join('#')}`)
  return digest.digest('hex').slice(0, 16)
}
