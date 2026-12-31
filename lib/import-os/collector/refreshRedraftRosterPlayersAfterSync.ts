/**
 * Fantasy OS — bring `RedraftRosterPlayer` in line with the rosters a sync rewrote.
 *
 * 🛑 THE GAP THIS CLOSES. The collector rewrites `Roster.playerData` on every due league, and
 * nothing followed it into `RedraftRosterPlayer`. A player who left a team on the platform kept
 * an active redraft row forever. Measured 2026-09-13: 1,261 active imported rows for players on
 * no list of their roster, 234 of them also active on another team in the same league, which
 * the waiver engine reads as "already rostered in this season" and denies the claim.
 *
 * ⚠ IT RUNS AFTER THE SYNC, BOUNDED, AND IT NEVER FAILS IT. Materializing a league took ~13s in
 * the 2026-09-13 backfill, and the collector gives each connection a 4-minute run inside a 300s
 * invocation. So the store only RECORDS which leagues' rosters changed, and this pass works
 * afterwards, with a league cap and a time budget, swallowing each league's error — the same
 * contract as the profile and matchup passes in the cron route.
 *
 * 🛑 AND IT WORKS ON LEAGUES THAT NEED IT, NOT ON LEAGUES THAT MERELY CHANGED. The first version
 * materialized changed leagues in the order the collector happened to return them. Measured
 * 2026-09-13 17:29Z: one sync changed rosters in ~40 leagues, 11 of which gained stale or missing
 * rows; the cap and budget reach ~5 leagues a run; nothing was dropped or added, and whatever the
 * pass did touch left no trace. A league past the cap was also simply lost until its rosters
 * changed again. So:
 *   - ONE query finds every imported league whose redraft rows disagree with its rosters —
 *     active imported rows the roster no longer lists, listed players with no active row, or a
 *     roster with no redraft link at all. Measured 152ms on production over 3,161 rosters.
 *   - leagues this sync changed AND that disagree go first, largest gap first;
 *   - leagues that disagree but did NOT change this run come next. That is the carry-over: a
 *     league deferred by the cap still disagrees on the next run, so it is found again, with no
 *     state to persist and nothing to go stale;
 *   - a changed league that already agrees is skipped and counted, because materializing it
 *     would spend ~13s of the budget doing nothing.
 * The whole result is reported in the run record, so the next question about this pass is
 * answered by a row rather than by inference.
 */
import { prisma } from '@/lib/prisma'
import { NATIVE_PLATFORM_VALUES } from '@/lib/dashboard/platform-label'
import { FANTRAX_PERIOD_CALENDAR_SPORTS } from '@/lib/league-import/fantrax/fantraxProSports'
import { IMPORTED_SEASON_SPORTS } from '@/lib/league-import/importedSeasonSports'
import { nameUnknownSeasonRosters, refreshSeasonRosterRecords, type SeasonRosterRecordRefresh } from '@/lib/league-runtime/refreshSeasonRosterRecords'
import type { MaterializeResult } from '@/lib/league-runtime/materializeRedraftRosterPlayers'
import { isOtherSportsPlayer } from '@/lib/player-identity/otherSportSleeperNames'

interface LeagueNeedingWork {
  leagueId: string
  /** Active imported rows for players the roster no longer lists anywhere. */
  stale: number
  /** Players the roster lists with no active redraft row. */
  missing: number
  /** Imported rosters here with no redraft link, in a league where one is free to claim or still to be added. */
  unlinked: number
  /** The league has teams and rosters but no season at all, so there is nothing to link to until one is made. */
  noSeason?: boolean
  /** Active imported rows named after another sport's player with the same Sleeper id. */
  misnamed?: number
}

interface RefreshAfterSyncResult {
  /** Distinct leagues whose rosters the sync changed this run. */
  changedLeagues: number
  /** Imported leagues whose redraft rows disagree with their rosters, or null when discovery failed. */
  needingWork: number | null
  /** Changed this run, but already in agreement — not materialized. */
  skippedClean: number
  /** Needed work without changing this run: picked up from an earlier run's deferral or drift. */
  carriedOver: number
  /** Of those, leagues listed only because a roster there has no redraft link yet. */
  unlinkedOnly: number
  /** Rows named after another sport's player, across every league listed. 0 once they are all corrected. */
  misnamedRows: number
  refreshed: number
  /** Needed work, but past the league cap or the time budget. Found again next run. */
  deferred: number
  playersDropped: number
  playersCreated: number
  playersRepaired: number
  /** Seasons created for imported leagues that had none. */
  seasonsCreated: number
  /** Season rosters added for teams an imported season had none for. */
  seasonRostersAdded: number
  /** Season rosters that were keyed or labelled as another team, given back to their own. */
  seasonRostersCorrected: number
  /** Season rosters whose record was brought in line with their team's, or null when that step failed. */
  seasonRecords: SeasonRosterRecordRefresh | null
  seasonRecordsError: string | null
  /** Season rosters called "Unknown" that took their team's name, or null when that step failed. */
  seasonRostersNamed: number | null
  discoveryMs: number
  /** Set when discovery failed and the pass fell back to the changed leagues, in collector order. */
  discoveryError: string | null
  errors: Array<{ leagueId: string; error: string }>
}

interface RefreshAfterSyncInput {
  results: ReadonlyArray<{ rosterChangedLeagueIds?: readonly string[] }>
  maxLeagues: number
  budgetMs: number
  /** Injectable for tests. Default = the real materializer. */
  materialize?: (leagueId: string) => Promise<
    Pick<
      MaterializeResult,
      'playersDropped' | 'playersCreated' | 'playersRepaired' | 'seasonRostersAdded' | 'seasonRostersCorrected'
    >
  >
  /** Injectable for tests. Default = the import's own season creator. */
  createSeason?: (leagueId: string) => Promise<CreatedSeason>
  /** Injectable for tests. Default = {@link findLeaguesNeedingWork}. */
  findLeaguesNeedingWork?: () => Promise<LeagueNeedingWork[]>
  /** Injectable for tests. Default = {@link refreshSeasonRosterRecords}. */
  refreshRecords?: () => Promise<SeasonRosterRecordRefresh>
  /** Injectable for tests. Default = {@link nameUnknownSeasonRosters}. */
  nameRosters?: () => Promise<number>
  /** Injectable for tests. */
  now?: () => number
}

type CreatedSeason = {
  created: boolean
  players?: Pick<MaterializeResult, 'playersDropped' | 'playersCreated' | 'playersRepaired'>
}

/**
 * Give an imported league the season its import never made, through the import's own creator.
 *
 * 🛑 THE SEASON WAS CREATED IN ONE PLACE, ONCE: the import commit. A league that missed it there stayed
 * without standings, matchups or rosters on every season-based screen, synced every few minutes, for
 * good. Measured read-only on production 2026-12-24, seven leagues:
 *
 *   - 2 Sleeper leagues imported before the creator existed (added 2026-07-14);
 *   - 1 Fantrax NHL and 2 Fantrax NCAAB leagues imported days before their sport was admitted
 *     (2026-11-07 and 2026-11-09);
 *   - 1 Sleeper league whose import stopped after writing its rosters, and nothing went back for the rest;
 *   - 1 Sleeper league for next season, brought in by `followRenewedSleeperLeagues`, whose import path
 *     has no season step at all. Every league Sleeper renews from here on arrives that way.
 *
 * ⚠ TWO CRONS RUN THIS PASS, SOMETIMES IN THE SAME SECOND. `(leagueId, season)` is unique, so one of
 * them creates the season and the other either finds it or is refused. Both mean "somebody else has it":
 * nothing is reported here, and the next pass finishes whatever is still short.
 */
async function defaultCreateSeason(leagueId: string): Promise<CreatedSeason> {
  if (await prisma.redraftSeason.findFirst({ where: { leagueId }, select: { id: true } })) return { created: false }
  const { materializeRedraftSeasonForImportedLeague } = await import('@/lib/league-import/canonicalSeasonMaterialization')
  try {
    return await materializeRedraftSeasonForImportedLeague(leagueId)
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code === 'P2002') return { created: false }
    throw err
  }
}

async function defaultMaterialize(leagueId: string) {
  const { materializeRedraftRosterPlayersForLeague } = await import(
    '@/lib/league-runtime/materializeRedraftRosterPlayers'
  )
  return materializeRedraftRosterPlayersForLeague(leagueId)
}

/**
 * Every imported league whose redraft rows disagree with its rosters — or that holds a roster with
 * no redraft link at all, or has no season to link to — largest gap first.
 *
 * ⚠ THE `LIMIT` IS REACHABLE NOW, AND THE ORDER IS WHAT KEEPS IT SAFE. Link-only leagues are far
 * more numerous than drifting ones (226 eligible against a limit of 200 on staging), so they are
 * ordered strictly BEHIND every league with a row to repair: a league that needs rows fixed can
 * never be pushed off the list by one that merely needs a link.
 *
 * ⚠ A SUPERSET OF WHAT THE MATERIALIZER WILL CHANGE, NEVER A SUBSET. "Listed" here is the flat
 * list, starters, reserve and taxi; the materializer also honours every lineup section, so a
 * player kept only by a lineup section is counted here and then correctly left alone there. That
 * errs toward a wasted refresh, never toward a skipped one. Native leagues are excluded by the
 * same platform values `isNativePlatform` uses: their redraft engines own the roster.
 */
async function findLeaguesOutOfStep(limit: number): Promise<LeagueNeedingWork[]> {
  const native = [...NATIVE_PLATFORM_VALUES]
  const seasonSports = [...IMPORTED_SEASON_SPORTS]
  const fantraxPeriodSports = [...FANTRAX_PERIOD_CALENDAR_SPORTS]
  const rows = await prisma.$queryRaw<
    Array<{ leagueId: string; stale: number; missing: number; unlinked: number; noSeason: boolean }>
  >`
    WITH scope AS (
      SELECT g."leagueId", g."redraftRosterId", g."playerData" AS pd
      FROM rosters g JOIN leagues l ON l.id = g."leagueId"
      WHERE g."redraftRosterId" IS NOT NULL
        AND lower(coalesce(l.platform, 'allfantasy')) <> ALL(${native}::text[])
        AND jsonb_typeof(g."playerData"->'players') = 'array'
        /*
         * 🛑 AN EMPTY ROSTER IS IN SCOPE WHEN ANOTHER ROSTER IN ITS LEAGUE IS NOT (2026-11-29). It used
         * to be excluded outright, so a chopped Guilly team that Sleeper emptied could never be found
         * stale here and its released players stayed live on it forever. Same rule as the
         * materializer's rosterObservedEmpty: a league in which every roster is empty is never in scope.
         */
        AND (jsonb_array_length(g."playerData"->'players') > 0
             OR EXISTS (
               SELECT 1 FROM rosters o
               WHERE o."leagueId" = g."leagueId" AND o.id <> g.id
                 AND jsonb_typeof(o."playerData"->'players') = 'array'
                 AND jsonb_array_length(o."playerData"->'players') > 0))),
    stale AS (
      SELECT s."leagueId", count(*)::int AS n
      FROM scope s JOIN redraft_roster_players p ON p."rosterId" = s."redraftRosterId"
      WHERE p."droppedAt" IS NULL AND p."acquisitionType" = 'imported'
        AND NOT (coalesce(s.pd->'players', '[]'::jsonb) ? p."playerId"
                 OR coalesce(s.pd->'starters', '[]'::jsonb) ? p."playerId"
                 OR coalesce(s.pd->'reserve', '[]'::jsonb) ? p."playerId"
                 OR coalesce(s.pd->'taxi', '[]'::jsonb) ? p."playerId")
      GROUP BY 1),
    missing AS (
      SELECT s."leagueId", count(*)::int AS n
      FROM scope s CROSS JOIN LATERAL jsonb_array_elements_text(s.pd->'players') AS pid
      WHERE NOT EXISTS (
        SELECT 1 FROM redraft_roster_players p
        WHERE p."rosterId" = s."redraftRosterId" AND p."playerId" = pid AND p."droppedAt" IS NULL)
      GROUP BY 1),
    /*
     * 🛑 A ROSTER WITH NO LINK IS INVISIBLE TO "scope", WHICH READS LINKED ROWS ONLY — so neither
     * count above can name its league, the materializer never runs there, and the link is never
     * made. The circle: reconcileRosterRedraftLinks runs INSIDE the materializer.
     *
     * Measured in production 2026-09-18, after #1018 taught the reconciler to place an orphan
     * team's roster by its team: 256 unlinked imported rosters across 35 leagues, 183 of them the
     * orphan rosters #1005 restored. In the hour after that deploy the linked count moved by 24 —
     * only leagues that happened to have stale rows as well — and orphan links moved by 2.
     *
     * ⚠ LISTED ONLY WHERE THE LEAGUE CAN PROGRESS: some redraft roster there must still be free
     * for a roster to claim. Listing one that has nothing to claim would put work in the queue that can
     * never finish, taking a slot from a league that can — on every run, forever. That is the
     * starvation the Season Outlook pre-compute hit (#1006). A league with no redraft season at all is
     * "seasonless" below, which makes the season first.
     *
     * 🛑 OR WHERE THE SEASON IS SHORT OF TEAMS (2026-12-23). A season whose creation failed part-way has
     * one redraft roster, already linked, and nothing free — so its other nine teams were never listed
     * and never got one. The materializer adds them now (completeImportedSeasonRosters), after which
     * the count is even and this stops matching: the same "only where it can progress" rule. A league
     * official on AllFantasy is left out for that reason: its season is not the sync's to complete.
     */
    unlinked AS (
      SELECT g."leagueId", count(*)::int AS n
      FROM rosters g JOIN leagues l ON l.id = g."leagueId"
      WHERE g."redraftRosterId" IS NULL
        AND lower(coalesce(l.platform, 'allfantasy')) <> ALL(${native}::text[])
        AND (
          EXISTS (
            SELECT 1 FROM redraft_rosters rr
            WHERE rr."leagueId" = g."leagueId"
              AND NOT EXISTS (SELECT 1 FROM rosters x WHERE x."redraftRosterId" = rr.id))
          OR EXISTS (
            SELECT 1 FROM redraft_seasons rs
            WHERE rs."leagueId" = g."leagueId" AND rs.season = l.season
              AND l.settings::jsonb #> '{switching,official}' IS NULL
              AND (SELECT count(*) FROM redraft_rosters rr WHERE rr."seasonId" = rs.id)
                < (SELECT count(*) FROM league_teams t
                   WHERE t."leagueId" = g."leagueId" AND t."lifecycleState" <> 'ARCHIVED')))
      GROUP BY 1),
    /*
     * No season of any year: see defaultCreateSeason. Every condition mirrors a case the creator declines
     * or must not take, so a league listed here gets a season and stops matching:
     *   - only the sports it makes seasons for, and at least one team that has not left;
     *   - not a league official on AllFantasy, whose season is not the sync's to make;
     *   - not one with an earlier season only: that league was rolled forward, which is another job's;
     *   - not one still being imported. The import writes its teams, then its season (51 seconds later at
     *     most, over 1,176 Sleeper imports), and must find that place empty.
     */
    seasonless AS (
      SELECT g."leagueId", count(*)::int AS n
      FROM rosters g JOIN leagues l ON l.id = g."leagueId"
      WHERE lower(coalesce(l.platform, 'allfantasy')) <> ALL(${native}::text[])
        AND l.settings::jsonb #> '{switching,official}' IS NULL
        AND l."createdAt" < (now() AT TIME ZONE 'UTC') - interval '15 minutes'
        AND (l.sport::text = ANY(${seasonSports}::text[])
             OR (lower(l.platform) = 'fantrax' AND l.sport::text = ANY(${fantraxPeriodSports}::text[])))
        AND NOT EXISTS (SELECT 1 FROM redraft_seasons rs WHERE rs."leagueId" = l.id)
        AND EXISTS (
          SELECT 1 FROM league_teams t
          WHERE t."leagueId" = l.id AND t."lifecycleState" <> 'ARCHIVED')
      GROUP BY 1),
    nolink AS (
      SELECT "leagueId", n, false AS "noSeason" FROM unlinked
      UNION ALL
      SELECT "leagueId", n, true FROM seasonless WHERE "leagueId" NOT IN (SELECT "leagueId" FROM unlinked))
    SELECT coalesce(stale."leagueId", missing."leagueId", nolink."leagueId") AS "leagueId",
           coalesce(stale.n, 0) AS stale,
           coalesce(missing.n, 0) AS missing,
           coalesce(nolink.n, 0) AS unlinked,
           coalesce(nolink."noSeason", false) AS "noSeason"
    FROM stale
    FULL JOIN missing ON missing."leagueId" = stale."leagueId"
    FULL JOIN nolink ON nolink."leagueId" = coalesce(stale."leagueId", missing."leagueId")
    ORDER BY coalesce(stale.n, 0) + coalesce(missing.n, 0) DESC, coalesce(nolink.n, 0) DESC
    LIMIT ${limit}
  `
  return rows.map((r) => ({
    leagueId: r.leagueId,
    stale: Number(r.stale),
    missing: Number(r.missing),
    unlinked: Number(r.unlinked),
    noSeason: r.noSeason === true,
  }))
}

/**
 * Sleeper leagues whose season roster rows are named after another sport's player, with how many.
 *
 * 🛑 WITHOUT THIS THE REPAIR WAITS FOR A ROSTER MOVE. The materializer corrects these rows, but it only
 * visits a league that has a stale, missing or unlinked row, and a league where nobody moves has none. A
 * wrong name is invisible to all three counts: the row exists and its player is on the roster.
 *
 * ⚠ THE RULE IS THE MATERIALIZER'S OWN (`isOtherSportsPlayer`), APPLIED HERE TO WHAT THE QUERY FINDS, NOT
 * WRITTEN AGAIN IN SQL. A league listed here that the materializer then declines to correct would be
 * listed on every run for good, and take a slot from one that can be helped. So a row is only listed when
 * this sport's own Sleeper player is on file, which is all the materializer needs to correct it.
 *
 * ⚠ FOOTBALL LEAGUES ARE NOT ASKED. The football list is the one the wrong names came FROM: 0 of 401,762
 * football rows held a basketball player on 2026-12-30, and joining them all took over 90 seconds against
 * 0.1 for the rest. The materializer still corrects such a row in any league it visits.
 */
async function findOtherSportNames(): Promise<Map<string, number>> {
  const rows = await prisma.$queryRaw<Array<{ leagueId: string; rowId: string; held: string; own: string; other: string }>>`
    WITH held AS MATERIALIZED (
      SELECT g."leagueId", upper(l.sport::text) AS sport, p.id, p."playerId", p."playerName"
      FROM leagues l
      JOIN rosters g ON g."leagueId" = l.id
      JOIN redraft_roster_players p ON p."rosterId" = g."redraftRosterId"
      WHERE lower(l.platform) = 'sleeper' AND l.sport::text <> 'NFL'
        AND l.settings::jsonb #> '{switching,official}' IS NULL
        AND p."droppedAt" IS NULL AND p."acquisitionType" = 'imported'
        AND coalesce(g."playerData"->'players', '[]'::jsonb) ? p."playerId")
    SELECT h."leagueId", h.id AS "rowId", h."playerName" AS held, own.name AS own, other.name AS other
    FROM held h
    JOIN "SportsPlayer" other ON other."sleeperId" = h."playerId" AND other.source = 'sleeper'
                             AND other.sport <> h.sport AND lower(other.name) = lower(h."playerName")
    JOIN "SportsPlayer" own ON own."sleeperId" = h."playerId" AND own.source = 'sleeper' AND own.sport = h.sport
  `
  const byLeague = new Map<string, Set<string>>()
  for (const row of rows) {
    if (!isOtherSportsPlayer(row.held, row.own, [row.other])) continue
    byLeague.set(row.leagueId, (byLeague.get(row.leagueId) ?? new Set()).add(row.rowId))
  }
  return new Map([...byLeague].map(([leagueId, ids]) => [leagueId, ids.size]))
}

/** Every league the pass should visit: out of step with its rosters, or holding another sport's names. */
async function findLeaguesNeedingWork(limit = 200): Promise<LeagueNeedingWork[]> {
  const listed = await findLeaguesOutOfStep(limit)
  /* An extra reason to visit a league, so its failure never costs the list the pass already had. */
  const misnamed = await findOtherSportNames().catch((err) => {
    console.warn('[sync] Could not look for rows named after another sport\'s player', err instanceof Error ? err.message.slice(0, 160) : err)
    return new Map<string, number>()
  })
  const out = listed.map((league) => ({ ...league, misnamed: misnamed.get(league.leagueId) ?? 0 }))
  const already = new Set(listed.map((league) => league.leagueId))
  for (const [leagueId, count] of misnamed) {
    if (!already.has(leagueId)) out.push({ leagueId, stale: 0, missing: 0, unlinked: 0, noSeason: false, misnamed: count })
  }
  return out
}

export async function refreshRedraftRosterPlayersAfterSync(
  input: RefreshAfterSyncInput,
): Promise<RefreshAfterSyncResult> {
  const now = input.now ?? Date.now
  const materialize = input.materialize ?? defaultMaterialize
  const createSeason = input.createSeason ?? defaultCreateSeason
  const discover = input.findLeaguesNeedingWork ?? (() => findLeaguesNeedingWork())
  const changed = [...new Set(input.results.flatMap((r) => r.rosterChangedLeagueIds ?? []))]
  const out: RefreshAfterSyncResult = {
    changedLeagues: changed.length,
    needingWork: null,
    skippedClean: 0,
    carriedOver: 0,
    unlinkedOnly: 0,
    misnamedRows: 0,
    refreshed: 0,
    deferred: 0,
    playersDropped: 0,
    playersCreated: 0,
    playersRepaired: 0,
    seasonsCreated: 0,
    seasonRostersAdded: 0,
    seasonRostersCorrected: 0,
    seasonRecords: null,
    seasonRecordsError: null,
    seasonRostersNamed: null,
    discoveryMs: 0,
    discoveryError: null,
    errors: [],
  }

  const deadline = now() + Math.max(0, input.budgetMs)

  /*
   * Records first: one short statement for every league, so it cannot be starved by the league cap or by a
   * materialization that eats the budget. A roster linked further down gets its record on the next run.
   */
  try {
    out.seasonRecords = await (input.refreshRecords ?? refreshSeasonRosterRecords)()
  } catch (err) {
    out.seasonRecordsError = err instanceof Error ? err.message.slice(0, 160) : 'record refresh failed'
  }
  try {
    out.seasonRostersNamed = await (input.nameRosters ?? nameUnknownSeasonRosters)()
  } catch (err) {
    console.warn('[sync] Could not name the season rosters still called "Unknown"', err instanceof Error ? err.message.slice(0, 160) : err)
  }

  let queue: string[]
  /* Known only from discovery. When that fails, a league without a season is left for the next pass. */
  let noSeason = new Set<string>()
  const discoveryStarted = now()
  try {
    const needing = await discover()
    out.discoveryMs = now() - discoveryStarted
    out.needingWork = needing.length
    const gap = (n: LeagueNeedingWork) => n.stale + n.missing + (n.misnamed ?? 0)
    // Rows to repair come first; a league listed only for a missing link is still worth a slot,
    // because until it is materialized once, nothing else will ever give it one.
    const rank = (a: LeagueNeedingWork, b: LeagueNeedingWork) => gap(b) - gap(a) || b.unlinked - a.unlinked
    noSeason = new Set(needing.filter((n) => n.noSeason).map((n) => n.leagueId))
    const changedSet = new Set(changed)
    const needingIds = new Set(needing.map((n) => n.leagueId))
    const changedFirst = needing.filter((n) => changedSet.has(n.leagueId)).sort(rank)
    const carryOver = needing.filter((n) => !changedSet.has(n.leagueId)).sort(rank)
    out.unlinkedOnly = needing.filter((n) => gap(n) === 0 && n.unlinked > 0).length
    out.misnamedRows = needing.reduce((sum, n) => sum + (n.misnamed ?? 0), 0)
    out.skippedClean = changed.filter((id) => !needingIds.has(id)).length
    out.carriedOver = carryOver.length
    queue = [...changedFirst, ...carryOver].map((n) => n.leagueId)
  } catch (err) {
    /*
     * Fail OPEN to the previous behaviour: the changed leagues, in collector order. A broken
     * discovery query must not stop the refresh altogether — and it is reported, not swallowed.
     */
    out.discoveryMs = now() - discoveryStarted
    out.discoveryError = err instanceof Error ? err.message.slice(0, 160) : 'discovery failed'
    queue = changed
  }

  for (const [index, leagueId] of queue.entries()) {
    if (index >= input.maxLeagues || now() >= deadline) {
      out.deferred = queue.length - index
      break
    }
    try {
      if (noSeason.has(leagueId)) {
        // The creator links the rosters and projects their players itself, so there is nothing to repeat.
        const made = await createSeason(leagueId)
        out.refreshed += 1
        out.seasonsCreated += made.created ? 1 : 0
        out.playersDropped += made.players?.playersDropped ?? 0
        out.playersCreated += made.players?.playersCreated ?? 0
        out.playersRepaired += made.players?.playersRepaired ?? 0
        continue
      }
      const r = await materialize(leagueId)
      out.refreshed += 1
      out.playersDropped += r.playersDropped
      out.playersCreated += r.playersCreated
      out.playersRepaired += r.playersRepaired
      out.seasonRostersAdded += r.seasonRostersAdded ?? 0
      out.seasonRostersCorrected += r.seasonRostersCorrected ?? 0
    } catch (err) {
      out.errors.push({ leagueId, error: err instanceof Error ? err.message.slice(0, 160) : 'materialize failed' })
    }
  }
  return out
}
