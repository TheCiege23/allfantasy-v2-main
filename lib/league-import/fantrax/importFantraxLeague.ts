import { matchFantraxRoster } from './matchFantraxRoster'
/**
 * Import one Fantrax league from its id, and attach it to a franchise.
 *
 * The same work `scripts/import-fantrax-league.ts` does, callable from a
 * request so the connect-a-league flow can run it.
 *
 * ⚠ THE SECRET ID NEVER REACHES THIS MODULE. Discovery (getFantraxLeagues) hands
 * back league ids and stops; the import works from the league id alone, which is
 * not a credential. Nothing here stores, logs or forwards a Secret ID.
 */

import 'server-only'
import { readFantraxCategoryRulesSummary } from './fantraxCategoryRulesSummary'
import { getCachedFantraxPlayerIds } from './fantraxPlayerDirectoryCache'
import { preserveSnapshotNames } from './preserveSnapshotNames'
import { withFantraxDisplayNames } from './fantraxPlayerName'

import { getFantraxDraftPicks, getFantraxDraftResults } from '@/lib/league-import/fantrax/fantraxApi'
import { mapFantraxDraftResults } from '@/lib/league-import/fantrax/fantraxDraft'
import {
  buildStoredFantraxDraft,
  buildStoredFantraxFuturePicks,
  deriveFantraxMovesBetweenSnapshots,
  mergeFantraxSnapshotHistory,
  readStoredFantraxDraft,
} from '@/lib/league-import/fantrax/fantraxSnapshotHistory'
import type { NormalizedDraftPick } from '@/lib/league-import/types'
import { prisma } from '@/lib/prisma'
import { linkNflFantraxIdentities } from '@/lib/player-identity/linkNflFantraxIdentities'
import { resolveFantraxIdentities } from '@/lib/player-identity/resolveRosterPlayerIdentities'
import { fantraxScoringRules, isFantraxSoccerScoring, type FantraxScoringRule } from './fantraxScoring'
import { fantraxDailyEligibility, fantraxImportSeason, isFantraxSplitSeasonSport, usesFantraxPeriodCalendar } from './fantraxProSports'
import {
  fetchFantraxScheduleWithScores,
  getFantraxLeagueInfo,
  getFantraxStandings,
  getFantraxTeamRosters,
  resolveRosters,
  type FantraxFailure,
  type FantraxLeagueInfo,
  type FantraxPlayerRef,
  type FantraxSport,
  type FantraxStandingRow,
  type ResolvedRoster,
} from './fantraxApi'

export type FantraxImportOutcome =
  | {
      ok: true
      fantraxLeagueId: string
      leagueName: string
      season: number
      teamName: string
      resolved: number
      total: number
      /**
       * The league's scoring settings, read from the same getLeagueInfo call.
       * Returned rather than stored: the snapshot has no column for settings,
       * and the live path re-reads getLeagueInfo on every import anyway.
       */
      scoringRules: FantraxScoringRule[]
      sourceSettings: {
        scoringSystem: Record<string, unknown> | null
        rosterInfo: Record<string, unknown>
        lastPeriod?: number
        firstPlayoffPeriod?: number
        scoringPeriods?: FantraxLeagueInfo['scoringPeriods']
        playoffs?: FantraxLeagueInfo['playoffs']
        categoryRulesSummary?: Awaited<ReturnType<typeof readFantraxCategoryRulesSummary>>
        /** Fantrax team id → division name, when the league has two or more divisions. */
        teamDivisions?: Record<string, string>
      }
      scoringGaps: string[]
      /**
       * What the league's draft board actually contained.
       *
       * ⚠ ALSO STORED NOW: the made picks are written to the snapshot's existing
       * `transactions` column under `fantraxDraft` (see `fantraxSnapshotHistory.ts`),
       * which is what reaches `DraftFact`. This summary is the same board, returned
       * for callers that report on it.
       *
       * `picks` holds only the slots actually used —
       * `NormalizedDraftPick.source_player_id` is required and an unmade slot has
       * no player. `outstanding` says how many remain, so "156 of 192" is
       * reportable rather than the gap being invisible.
       */
      draft: {
        picks: NormalizedDraftPick[]
        slots: number
        made: number
        outstanding: number
        state: string | null
      }
      /**
       * Where the league sits in its own calendar, and how much of it was
       * actually read.
       *
       * ⚠ `scoredPeriodsRead: 0` IS NOT A FAILURE ON A PRESEASON LEAGUE — it is
       * the correct cost of a season that has not started. Separating it from
       * `scoredPeriodsFailed` is what lets a caller tell "nothing to read yet"
       * from "the results endpoint would not answer", which otherwise present
       * identically as a league with no scores.
       */
      seasonState: 'preseason' | 'in_progress' | 'complete' | null
      currentPeriod: number | null
      scoredPeriodsRead: number
      scoredPeriodsFailed: number
    }
  | {
      ok: false
      error: string
      teams?: string[]
      /**
       * The provider-level classification behind this failure, when one exists.
       *
       * ⚠ IT USED TO BE DROPPED HERE, AND THAT IS WHERE A FANTRAX OUTAGE BECAME A MISSING
       * LEAGUE. `FantraxResult` has carried a `kind` all along; this type flattened every
       * one of them to a bare string, so `FantraxLeagueFetchService` had nothing left to
       * decide with and raised `FantraxImportLeagueNotFoundError` for all of them —
       * including a 503. Absent for the failures this module raises itself (an unknown
       * team name, a sport we do not handle), which are genuinely about the league.
       */
      kind?: FantraxFailure['kind']
    }

/**
 * Fetch, resolve and store one Fantrax league.
 *
 * ⚠ REFUSES TO GUESS WHICH TEAM IS THE USER'S. `teamName` must name a team the
 * league actually contains; the caller shows the list and the user picks.
 * Defaulting to the first roster attributes a stranger's players to them and
 * then grades trades against those players.
 */
export async function importFantraxLeague(args: {
  leagueId: string
  teamName: string
  appUserId: string
  /**
   * The caller's Fantrax Secret ID confirmed, via `getFantraxLeagues`, that this
   * team in this league is theirs. Only set by a real API check — never by user
   * input. See the ownership gate below for what it unlocks and why.
   */
  ownershipVerified?: boolean
  /** Refresh an owned snapshot in place, retaining its downstream league identity. */
  refreshSnapshotId?: string
  /**
   * Fantrax's own id for the caller's team, when the caller knows it. Preferred over
   * `teamName` — see the team lookup below for why a name is not an identity.
   */
  teamId?: string | null
}): Promise<FantraxImportOutcome> {
  const refreshIdentity = args.refreshSnapshotId
    ? await prisma.fantraxLeague.findUnique({
        where: { id: args.refreshSnapshotId },
        select: { id: true, appUserId: true, sourceLeagueId: true, season: true, sport: true, userTeam: true },
      })
    : null
  if (args.refreshSnapshotId && (
    !refreshIdentity || refreshIdentity.appUserId !== args.appUserId ||
    refreshIdentity.sourceLeagueId !== args.leagueId
  )) {
    return { ok: false, error: 'Fantrax league snapshot not found' }
  }
  const info = await getFantraxLeagueInfo(args.leagueId)
  if (!info.ok) return { ok: false, error: info.failure.message, kind: info.failure.kind }
  // The EPL capture identifies the sport in its scoring groups.
  const soccer = isFantraxSoccerScoring(info.data.scoringSystem)
  if (refreshIdentity?.sport?.toLowerCase() === 'soccer' && !soccer) {
    return { ok: false, error: 'The source no longer confirms this is a Fantrax Soccer league', kind: 'unavailable' }
  }
  /* Shared between imports for a short while: the directories are the same for every league, and
     downloading all six on every import was most of this function's traffic. */
  /*
   * 🛑 A REFRESH ALREADY KNOWS THE SPORT, AND USED TO DOWNLOAD ALL SIX DIRECTORIES ANYWAY. The six
   * are fetched because a Fantrax league does not say what sport it is, so the import measures
   * which directory names its players. A snapshot being refreshed was measured when it was first
   * imported and a league does not change sport, so its own directory is asked for first and the
   * other five only if that one turns out not to fit (see `knownDirectoryFits` below).
   */
  const knownSport: FantraxSport | null = refreshIdentity
    ? (KNOWN_SPORT_DIRECTORY[String(refreshIdentity.sport ?? '').trim().toLowerCase()] ?? null)
    : null
  const loadDirectory = (sport: FantraxSport) => soccer ? Promise.resolve(null) : getCachedFantraxPlayerIds(sport)
  const directoryFor = (sport: FantraxSport) =>
    knownSport && sport !== knownSport ? Promise.resolve(null) : loadDirectory(sport)
  // The live endpoint can roll into another season. Never overwrite an archive
  // or stamp its old roster as freshly fetched when that happens.
  // NBA/NHL seasons are keyed by the year they begin, so compare in that key;
  // every other sport keeps the exact comparison it always had.
  const liveSeasonForRefresh = refreshIdentity && (soccer || isFantraxSplitSeasonSport(refreshIdentity.sport))
    ? fantraxImportSeason(info.data, refreshIdentity.sport)
    : Number(info.data.seasonYear)
  if (refreshIdentity && liveSeasonForRefresh !== refreshIdentity.season) {
    return { ok: false, error: 'Fantrax source season differs from the stored snapshot', kind: 'unavailable' }
  }
  // Megabytes, so read only once Fantrax has answered: a refused refresh has no use for them.
  const refreshContent = refreshIdentity
    ? await prisma.fantraxLeague.findUnique({
        where: { id: refreshIdentity.id },
        select: { roster: true, standings: true, transactions: true },
      })
    : null
  if (refreshIdentity && !refreshContent) return { ok: false, error: 'Fantrax league snapshot not found' }
  const refreshTarget = refreshIdentity && refreshContent ? { ...refreshIdentity, ...refreshContent } : null

  /*
   * ⚠ THE SCHEDULE READ IS NOW TWO ENDPOINTS, NOT ONE. `getLeagueInfo` carries
   * the fixtures; the results live on `getMatchupScores?period=N`, which nothing
   * in this repo had ever called. Without it every imported Fantrax league had a
   * full fixture list and no score anywhere on it, so no week could be scored,
   * no current week could be derived, and every record read 0-0.
   *
   * The extra cost is bounded by the league's own calendar — a preseason league
   * spends zero additional requests. See `fetchFantraxScheduleWithScores`.
   */
  /*
   * ⚠ AND THE DRAFT IS A THIRD ENDPOINT NOBODY HAD CALLED. `getDraftResults` was
   * catalogued in `FANTRAX_ENDPOINTS` with no wrapper function, so an imported
   * Fantrax league's draft history reflected traded-pick events only — never the
   * draft itself. Measured on Cream Bowl: a 192-slot board with 156 picks made,
   * none of which reached this import.
   *
   * It fails SOFT, like the sport maps and unlike rosters: a league that has not
   * drafted, or whose draft could not be read, is still worth importing. The
   * coverage note reports which of those happened.
   * A failed read keeps the board already on file rather than erasing it.
   */
  /*
   * ⚠ NBA AND NHL ARE TWO MORE CANDIDATE MAPS, NOT A SPORT SWITCH. Fantrax's
   * league info still does not say which sport it is, so basketball and hockey
   * are detected the same way MLB is: whichever map names the most roster ids.
   * Their `getPlayerIds` shape is not captured (contracts/fantrax/GAPS.md); a
   * map that fails to load fails soft below, exactly like the others.
   */
  const [rosters, standings, cfbFirst, nflFirst, mlbFirst, nbaFirst, nhlFirst, ncaabFirst, schedule, draft, pickInventory] = await Promise.all([
    getFantraxTeamRosters(args.leagueId),
    getFantraxStandings(args.leagueId),
    directoryFor('CFB'),
    directoryFor('NFL'),
    directoryFor('MLB'),
    directoryFor('NBA'),
    directoryFor('NHL'),
    directoryFor('NCAAB'),
    fetchFantraxScheduleWithScores(args.leagueId, info.data),
    getFantraxDraftResults(args.leagueId).catch(() => null),
    /* Future-season picks and who holds them. Fails soft like the board: a league still imports
       without them, and a failed read keeps the inventory already on file. */
    Promise.resolve().then(() => getFantraxDraftPicks(args.leagueId)).catch(() => null),
  ])
  let [cfbRaw, nflRaw, mlbRaw, nbaRaw, nhlRaw, ncaabRaw] = [cfbFirst, nflFirst, mlbFirst, nbaFirst, nhlFirst, ncaabFirst]
  /*
   * ⚠ THE SHORTCUT IS ONLY KEPT WHEN IT IS PLAINLY RIGHT. If the known sport's directory did not
   * load, or names fewer than half of the league's players, every directory is fetched and the
   * sport is measured from scratch exactly as on a first import. So a wrong stored sport, a league
   * with nothing to measure, or one failed request costs the old six downloads — never a refresh
   * that fails, or succeeds against the wrong player list.
   */
  if (knownSport && !soccer) {
    const known = { CFB: cfbRaw, NFL: nflRaw, MLB: mlbRaw, NBA: nbaRaw, NHL: nhlRaw, NCAAB: ncaabRaw }[knownSport as 'CFB']
    if (!knownDirectoryFits(known?.ok ? known.data : null, rosters.ok ? rosters.data : null, info.data.playerInfo)) {
      ;[cfbRaw, nflRaw, mlbRaw, nbaRaw, nhlRaw, ncaabRaw] = await Promise.all([
        loadDirectory('CFB'), loadDirectory('NFL'), loadDirectory('MLB'),
        loadDirectory('NBA'), loadDirectory('NHL'), loadDirectory('NCAAB'),
      ])
    }
  }
  /*
   * Fantrax's directories name players "Last, First"; the season rosters and the draft board store
   * what is read from here on, so it is read in "First Last". The NFL identity link below takes the
   * RAW names, because it tells a team defense from a player by the comma.
   */
  const inDisplayOrder = (r: typeof cfbRaw): typeof cfbRaw => (r?.ok ? { ...r, data: withFantraxDisplayNames(r.data) } : r)
  const cfb = inDisplayOrder(cfbRaw), nfl = inDisplayOrder(nflRaw), mlb = inDisplayOrder(mlbRaw), nba = inDisplayOrder(nbaRaw), nhl = inDisplayOrder(nhlRaw), ncaab = inDisplayOrder(ncaabRaw)
  if (!rosters.ok) return { ok: false, error: rosters.failure.message, kind: rosters.failure.kind }
  /* Only one map has to load. A league is one sport, so failing the whole
     import because the OTHER sport's map was unavailable would be wrong. */
  if (cfb && !cfb.ok && !nfl?.ok && !mlb?.ok && !nba?.ok && !nhl?.ok && !ncaab?.ok) {
    return { ok: false, error: cfb.failure.message, kind: cfb.failure.kind }
  }

  const soccerMap: Record<string, FantraxPlayerRef> = {}
  if (soccer) {
    const ids = [...new Set(Object.values(rosters.data).flatMap((team) => (team.rosterItems ?? []).map((item) => item.id)))]
    const identities = await resolveFantraxIdentities('SOCCER', ids)
    for (const [id, identity] of identities) {
      if (identity.name) {
        soccerMap[id] = { fantraxId: id, name: identity.name, position: identity.position ?? '', team: identity.team ?? '' }
      }
    }
  }

  /*
   * Outside Soccer, measure sport from the player maps. The league info cannot
   * distinguish college from pro football. The id spaces do not overlap at all (measured on a real
   * college league: 0 of 38 ids in the NFL map, 447 of 466 in CFB), so whichever
   * map names more players IS the sport. Hardcoding CFB made every NFL Fantrax
   * league look empty, which is why the tile could only ever claim college.
   */
  /*
   * ⚠ `isDevy` IS FALSE FOR EVERY SPORT, COLLEGE INCLUDED. It was `true` for the CFB map, which filed
   * every college-football league — a plain college redraft league too — as devy (devy scoring label,
   * `isDynasty`, the devy count in chat context). A college player pool says what SPORT a league is,
   * not that it is devy, and `getLeagueInfo` carries no devy/dynasty flag (contracts/fantrax/GAPS.md
   * F-06). The CSV upload's explicit checkbox remains the only way a Fantrax league becomes devy.
   */
  const candidates = [
    cfb?.ok ? { sport: 'cfb' as const, isDevy: false, resolved: resolveRosters(rosters.data, refreshTarget?.sport === 'cfb' ? preserveSnapshotNames(cfb.data, refreshTarget.roster) : cfb.data) } : null,
    nfl?.ok ? { sport: 'nfl' as const, isDevy: false, resolved: resolveRosters(rosters.data, nfl.data) } : null,
    mlb?.ok ? { sport: 'mlb' as const, isDevy: false, resolved: resolveRosters(rosters.data, mlb.data) } : null,
    nba?.ok ? { sport: 'nba' as const, isDevy: false, resolved: resolveRosters(rosters.data, nba.data) } : null,
    nhl?.ok ? { sport: 'nhl' as const, isDevy: false, resolved: resolveRosters(rosters.data, nhl.data) } : null,
    ncaab?.ok ? { sport: 'ncaab' as const, isDevy: false, resolved: resolveRosters(rosters.data, ncaab.data) } : null,
    soccer ? { sport: 'soccer' as const, isDevy: false, resolved: resolveRosters(rosters.data, soccerMap) } : null,
  ].filter((c): c is NonNullable<typeof c> => c !== null)

  /*
   * ⚠ A LEAGUE THAT HAS NOT DRAFTED HAS NO ROSTER IDS TO MEASURE, so every map names zero players
   * and the import used to refuse it — the most common moment to move a league. The league's own
   * player pool (`getLeagueInfo.playerInfo`, every player the league can roster) is the same id
   * space, so when every roster is empty the pool is measured instead. Captured 2026-10-26 on four
   * pre-draft public leagues: 1,287 of 1,287 NBA pool ids are in the NBA map and 0 in NHL; 8,757 of
   * 8,757 NHL ids in NHL and 0 in NBA (tests/fixtures/fantrax/*-public-2026.json).
   */
  const rosterPlayers = candidates[0]?.resolved.reduce((a, r) => a + r.total, 0) ?? 0
  const poolIds = rosterPlayers === 0 ? Object.keys(recordOf(info.data.playerInfo)) : []
  const mapFor: Record<string, Record<string, unknown> | null> = {
    cfb: cfb?.ok ? cfb.data : null, nfl: nfl?.ok ? nfl.data : null, mlb: mlb?.ok ? mlb.data : null,
    nba: nba?.ok ? nba.data : null, nhl: nhl?.ok ? nhl.data : null, ncaab: ncaab?.ok ? ncaab.data : null,
    soccer: soccerMap,
  }
  const scored = candidates
    .map((c) => ({
      ...c,
      named: poolIds.length > 0
        ? poolIds.filter((id) => mapFor[c.sport]?.[id] != null).length
        : c.resolved.reduce((a, r) => a + r.resolved, 0),
    }))
    .sort((a, b) => b.named - a.named)

  const best = scored[0]
  if (!best || (!soccer && (best.named === 0 || scored[1]?.named === best.named))) {
    return {
      ok: false,
      error: rosterPlayers === 0 && poolIds.length === 0
        ? 'The roster player IDs do not identify one supported sport. Populate the source rosters and refresh the import.'
        : best && best.named > 0
          ? 'The roster player IDs do not identify one supported sport. Populate the source rosters and refresh the import.'
          : "This league's players do not match the college football, college basketball, NFL, MLB, NBA or NHL player lists, so it was not imported. Nothing was saved.",
    }
  }
  const resolved = best.resolved
  const total = resolved.reduce((a, r) => a + r.total, 0)
  const named = resolved.reduce((sum, roster) => sum + roster.resolved, 0)

  /*
   * ⚠ A LEAGUE WHERE ALMOST NOTHING RESOLVED IS THE WRONG SPORT MAP, NOT AN
   * EMPTY LEAGUE. Storing it would persist rosters of anonymous ids. Now that
   * both maps are tried, reaching here means NEITHER fits — so the message says
   * that rather than blaming one of them.
   */
  if (!soccer && total > 0 && named / total < 0.5) {
    return {
      ok: false,
      error: `Only ${named} of ${total} players could be named against the college football, college basketball, NFL, MLB, NBA or NHL player maps. Nothing was imported.`,
    }
  }

  /*
   * ⚠ BY FANTRAX TEAM ID FIRST, NAME ONLY AS THE FALLBACK. A refresh is handed the
   * snapshot's stored `userTeam` — the name the team had at the LAST import. Matching on
   * that alone meant a manager who renamed their team on Fantrax could never be refreshed
   * again ("no team named …"), and worse, if another manager had since taken the old
   * name, the refresh silently attributed THAT team's roster to the importer. The stored
   * standings carry each team's durable `fantraxTeamId` (written by `summarise` below),
   * which survives a rename. CSV-era snapshots carry no id, and only they fall back.
   */
  const wantedTeamId =
    String(args.teamId ?? '').trim() ||
    storedTeamIdFor(refreshTarget?.standings, refreshTarget?.userTeam ?? args.teamName)
  const mine = matchFantraxRoster(resolved, info.data.teamInfo, args.teamName, wantedTeamId)
  if (!mine) {
    return {
      ok: false,
      error: `no team named "${args.teamName}" in that league`,
      teams: resolved.map((r) => r.teamName),
    }
  }

  /*
   * ⚠ NBA AND NHL SEASONS SPAN TWO CALENDAR YEARS AND ARE KEYED BY THE YEAR
   * THEY BEGIN (2025-26 → 2025). A bare `seasonYear` is not trusted alone for
   * them — whether Fantrax means the start or the end year is not captured — so
   * the league's own calendar decides. Other sports are unchanged.
   */
  const season = fantraxImportSeason(info.data, best.sport)
  const scoring = fantraxScoringRules(info.data)

  const fantraxUser = refreshTarget ? null : await prisma.fantraxUser.upsert({
    where: { fantraxUsername: mine.teamName },
    create: { fantraxUsername: mine.teamName, displayName: mine.teamName },
    update: {},
    select: { id: true },
  })

  const existing = refreshTarget ? null : await prisma.fantraxLeague.findUnique({
    where: {
      userId_leagueName_season: {
        userId: fantraxUser!.id,
        leagueName: info.data.leagueName,
        season,
      },
    },
    select: { appUserId: true, sourceLeagueId: true, roster: true, standings: true, transactions: true },
  })
  /*
   * ⚠ THIS REFUSED PEOPLE THEIR OWN LEAGUES, AND THE IDENTITY IS WHY.
   *
   * `fantraxUser` above is keyed on `mine.teamName` — a TEAM NAME, not a person.
   * Two unrelated managers in two unrelated leagues can both be "Ciege82", and one
   * CSV snapshot uploaded under any account then owns that string forever. Measured
   * on production 2026-08-27: the single `FantraxLeague` row was the importer's OWN
   * earlier upload, carrying a different `appUserId`, and it blocked them from
   * importing their own league — with no surface anywhere to release it.
   *
   * A Fantrax Secret ID IS a real identity, and `getFantraxLeagues` reports which
   * teams it owns. When the caller has proven ownership of this team, that beats
   * stale snapshot bookkeeping and they take the row over.
   *
   * ⚠ THE GUARD STILL STANDS WITHOUT PROOF, which is the half worth keeping: an
   * unverified caller still cannot overwrite somebody else's snapshot, and
   * `ownershipVerified` is never settable from user input — it comes only from a
   * live API check against a credential the caller had to store first.
   */
  if (existing?.appUserId && existing.appUserId !== args.appUserId && !args.ownershipVerified) {
    return { ok: false, error: 'that league snapshot is already owned by a different AllFantasy account' }
  }

  /*
   * ⚠ `draft` IS A `FantraxResult`, NOT THE BOARD — and it is null when the fetch
   * threw. Unwrapping both here keeps the failure in one place: a league with no
   * readable draft yields an empty summary rather than a thrown import.
   */
  const draftSummary = mapFantraxDraftResults(draft && draft.ok ? draft.data : null, { season })

  /*
   * ⚠ THE BOARD AND THE DERIVED MOVES ARE STORED NOW, in the snapshot's existing `transactions`
   * column beside an uploaded export's groups (see `fantraxSnapshotHistory.ts`). The fetch service
   * reads them into the payload, and `FantraxHistoricalBackfillService` writes them to `DraftFact`
   * / `TransactionFact` like every other source. No migration: the column already exists.
   *
   * The previous roster is only trusted from a snapshot of THIS Fantrax league — a refresh, or a
   * re-import of the row this upsert is about to overwrite. A CSV-era row carries no team names on
   * its roster and derives nothing.
   */
  const prior = refreshTarget ?? (existing && existing.sourceLeagueId === args.leagueId ? existing : null)
  const sportMap = (mapFor[best.sport] ?? null) as Record<string, FantraxPlayerRef | undefined> | null
  const storedDraft = draft && draft.ok
    ? buildStoredFantraxDraft(draft.data, Object.fromEntries(resolved.map((r) => [r.teamId, r.teamName])), sportMap)
    : null
  const boardOnFile = storedDraft ?? readStoredFantraxDraft((refreshTarget ?? existing)?.transactions)
  const observedAt = new Date().toISOString()
  const storedFuturePicks = pickInventory && pickInventory.ok
    ? buildStoredFantraxFuturePicks(
        pickInventory.data.future,
        Object.fromEntries(resolved.map((r) => [r.teamId, r.teamName])),
        observedAt,
      )
    : null
  const observedPeriod = schedule.position?.period ?? null
  const scoringType = String(info.data.scoringSystem?.type ?? '')
  const dailyTradeLeague = ['mlb', 'nba', 'nhl'].includes(best.sport) && /ROTI|CATEGOR|^(H2H|HEAD_TO_HEAD)_POINTS/i.test(scoringType)
  const retainPeriodCalendar = usesFantraxPeriodCalendar(best.sport) || dailyTradeLeague
  const categoryRules = dailyTradeLeague ? await readFantraxCategoryRulesSummary(args.leagueId, season) : null
  const derived = prior
    ? deriveFantraxMovesBetweenSnapshots({
        previousRoster: prior.roster,
        previousStandings: prior.standings,
        current: resolved,
        draftedBy: new Map((boardOnFile?.picks ?? []).map((p) => [p.playerId, p.teamId])),
        period: observedPeriod,
        observedAt,
      })
    : { moves: [], suspectedTrades: [] }
  const history = mergeFantraxSnapshotHistory((refreshTarget ?? existing)?.transactions, {
    draft: storedDraft,
    futurePicks: storedFuturePicks,
    moves: derived.moves,
    suspectedTrades: derived.suspectedTrades,
    period: observedPeriod,
    observedAt,
  })

  const payload = {
    appUserId: args.appUserId,
    /*
     * The id this import was handed, kept so the snapshot can be refreshed.
     *
     * It was previously used and discarded: `FantraxLeague.id` is a local uuid,
     * `League.platformLeagueId` is set to THAT uuid, and no column held Fantrax's
     * own id — so every snapshot was write-once and the scheduled refresh had
     * nothing to re-fetch with. Both the fixtures and the results live behind
     * this id.
     */
    sourceLeagueId: args.leagueId,
    sport: best.sport,
    teamCount: resolved.length,
    userTeam: mine.teamName,
    isDevy: best.isDevy,
    /*
     * ⚠ EVERY TEAM'S ROSTER, NOT JUST THE IMPORTER'S. The CSV export only ever
     * contained your own squad, so the column was shaped for one team and the
     * fetch service gave the other eleven an empty roster. The live API returns
     * all of them in the same call we already make, so throwing eleven away
     * meant importing a league whose opponents had no players — and an opponent
     * with no players cannot be scouted, matched up or traded with.
     *
     * Each row carries `teamName` so the reader can group them. A row without
     * one is a CSV-era roster and still belongs to the uploader's team, which is
     * how the old snapshots keep working.
     */
    roster: resolved.flatMap((r) =>
      r.players.map((pl) => {
        const playerInfo = recordOf(info.data.playerInfo?.[pl.fantraxId])
        const eligiblePositions = fantraxDailyEligibility(best.sport.toUpperCase(), playerInfo.eligiblePos)
        return { ...pl, teamName: r.teamName, ...(r.teamId ? { fantraxTeamId: r.teamId } : {}), ...(eligiblePositions.length ? { eligiblePositions } : {}) }
      }),
    ) as unknown as object,
    standings: summarise(resolved, standings.ok ? standings.data : null) as unknown as object,
    /*
     * ⚠ THE SCHEDULE WAS ALREADY IN A RESPONSE WE FETCH AND WAS BEING DROPPED.
     * `getLeagueInfo` was read for the league name and the team list; it also
     * carries every period's fixtures and the real playoff boundary, so every
     * imported Fantrax league arrived with no schedule and no playoff structure
     * while the data sat in the same object.
     *
     * ⚠ AND THE FIXTURES CARRY RESULTS NOW. An unplayed period keeps null
     * scores rather than 0-0 — the reader in `FantraxLeagueFetchService` already
     * distinguishes the two (`asNumber(matchup.awayScore, null) ?? undefined`),
     * so a null week arrives as "no score on file" instead of a scoreless tie.
     */
    matchups: schedule.rows as unknown as object,
    /* The export's groups, the stored draft board and the derived moves — see above. */
    transactions: history as unknown as object,
  }

  let row: { id: string }
  if (refreshTarget) {
    // Recheck ownership at write time; names can change without changing this UUID.
    const updated = await prisma.fantraxLeague.updateMany({
      where: { id: refreshTarget.id, appUserId: args.appUserId, sourceLeagueId: args.leagueId, season },
      data: { ...payload, leagueName: info.data.leagueName },
    })
    if (updated.count !== 1) return { ok: false, error: 'Fantrax league snapshot ownership changed', kind: 'unavailable' }
    row = { id: refreshTarget.id }
  } else {
    row = await prisma.fantraxLeague.upsert({
      where: {
        userId_leagueName_season: {
          userId: fantraxUser!.id,
          leagueName: info.data.leagueName,
          season,
        },
      },
      create: { userId: fantraxUser!.id, leagueName: info.data.leagueName, season, ...payload },
      update: payload,
      select: { id: true },
    })

  }

  /*
   * ⚠ NFL WAS THE ONE FANTRAX SPORT WHOSE IDS NEVER REACHED `PlayerIdentityMap.fantraxId`, so an
   * NFL Fantrax roster resolved nobody by id. The ids and names are already in hand from the NFL
   * map read above; link this league's rostered and drafted players (by id first, then exact name +
   * team + position — `nflFantraxIdentityPlan.ts`). Never fails the import.
   */
  if (best.sport === 'nfl' && nflRaw?.ok) {
    const nflMap = nflRaw.data as Record<string, FantraxPlayerRef | undefined>
    const leaguePlayerIds = new Set([
      ...resolved.flatMap((r) => r.players.map((p) => p.fantraxId)),
      ...(boardOnFile?.picks ?? []).map((p) => p.playerId),
    ])
    const refs = [...leaguePlayerIds].flatMap((id) => {
      const ref = nflMap[id]
      return ref ? [{ ...ref, fantraxId: String(ref.fantraxId ?? id) }] : []
    })
    await linkNflFantraxIdentities(refs)
  }

  return {
    ok: true,
    fantraxLeagueId: row.id,
    leagueName: info.data.leagueName,
    season,
    teamName: mine.teamName,
    resolved: mine.resolved,
    total: mine.total,
    scoringRules: scoring.rules,
    draft: {
      picks: draftSummary.picks,
      slots: draftSummary.slotCount,
      made: draftSummary.madeCount,
      outstanding: draftSummary.outstandingCount,
      state: draftSummary.draftState,
    },
    scoringGaps: scoring.gaps,
    sourceSettings: {
      scoringSystem: info.data.scoringSystem ?? null,
      rosterInfo: info.data.rosterInfo,
      ...fantraxTeamDivisions(info.data),
      ...(retainPeriodCalendar ? fantraxPeriodCalendar(info.data, categoryRules?.lineupMode) : fantraxPlayoffStart(info.data)),
      ...(categoryRules ? { categoryRulesSummary: categoryRules } : {}),
    },
    seasonState: schedule.position?.state ?? (retainPeriodCalendar ? fantraxSeasonDateState(info.data) : null),
    currentPeriod: schedule.position?.period ?? null,
    scoredPeriodsRead: schedule.periodsRead,
    scoredPeriodsFailed: schedule.periodsFailed,
  }
}

/** Each team's division, by Fantrax team id. Nothing unless the league really is split in two or more. */
function fantraxTeamDivisions(info: FantraxLeagueInfo): { teamDivisions?: Record<string, string> } {
  const teamDivisions: Record<string, string> = {}
  for (const [key, team] of Object.entries(recordOf(info.teamInfo))) {
    const row = recordOf(team)
    const id = String(row.id ?? key ?? '').trim()
    const division = typeof row.division === 'string' ? row.division.trim() : ''
    if (id && division) teamDivisions[id] = division
  }
  return new Set(Object.values(teamDivisions)).size >= 2 ? { teamDivisions } : {}
}

function fantraxSeasonDateState(info: FantraxLeagueInfo, now = new Date()) {
  const start = new Date(info.startDate ?? '').getTime()
  const endDate = info.endDate ?? ''
  const end = new Date(endDate).getTime()
  const endExclusive = /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? end + 86_400_000 : end
  if (now.getTime() < start) return 'preseason'
  if (now.getTime() >= endExclusive) return 'complete'
  return Number.isFinite(start) || Number.isFinite(end) ? 'in_progress' : null
}

/** When the league's own playoffs start. Kept for every sport, football included; the period calendar below is not. */
export function fantraxPlayoffStart(info: Pick<FantraxLeagueInfo, 'playoffs'>) {
  const firstPlayoffPeriod = info.playoffs?.used === true ? info.playoffs.firstPlayoffPeriod : null
  return {
    playoffs: info.playoffs ?? null,
    ...(typeof firstPlayoffPeriod === 'number' && Number.isSafeInteger(firstPlayoffPeriod) && firstPlayoffPeriod > 0
      ? { firstPlayoffPeriod }
      : {}),
  }
}

function fantraxPeriodCalendar(info: FantraxLeagueInfo, lineupMode?: 'daily' | 'weekly' | null) {
  let calendar = info.scoringPeriods ?? []
  // Season-long roto can publish only lineup periods. Preserve weekly locks and group contiguous daily periods for projections.
  if (!calendar.length && info.scoringSystem?.type === 'ROTISSERIE' && lineupMode && info.rosterPeriods?.length) {
    const raw = [...info.rosterPeriods].sort((a, b) => a.number - b.number)
    const contiguous = raw.every((row, index) => {
      const start = Date.parse(row.startDate ?? '')
      const end = Date.parse(row.endDate ?? '')
      const priorEnd = Date.parse(raw[index - 1]?.endDate ?? '')
      return Number.isFinite(start) && end >= start && row.number === index + 1 &&
        (index === 0 || (start > priorEnd && start - priorEnd <= 1000))
    })
    if (contiguous && lineupMode === 'weekly' && raw.length <= 100) calendar = raw
    if (contiguous && lineupMode === 'daily') calendar = raw.flatMap((row, index) => index % 7 === 0
      ? [{ number: index / 7 + 1, startDate: row.startDate, endDate: raw[Math.min(index + 6, raw.length - 1)]?.endDate }] : [])
  }
  const periods = [
    ...calendar.map((period) => period.number),
    ...(info.matchups ?? []).map((period) => period.period),
  ].filter((period) => Number.isSafeInteger(period) && period > 0)
  return {
    ...(periods.length > 0 ? { lastPeriod: Math.max(...periods) } : {}),
    scoringPeriods: calendar,
    ...fantraxPlayoffStart(info),
  }
}

/**
 * The standings row per team, as the snapshot column stores it.
 *
 * ⚠ RANK USED TO BE ARRAY POSITION. This function returned only roster counts,
 * so the reader numbered teams 1..N in whatever order `getTeamRosters` happened
 * to return them and reported 0-0 records — a table that looks authoritative,
 * disagrees with the league, and is indistinguishable from a correct preseason
 * one until week one. Fantrax publishes the real thing on `getStandings`.
 *
 * ⚠ AND WHEN STANDINGS COULD NOT BE READ, RANK IS NULL RATHER THAN A GUESS. A
 * missing table should read as missing; inventing an order is what this is
 * fixing.
 */
function summarise(resolved: ResolvedRoster[], standings: FantraxStandingRow[] | null) {
  /* By team id first: both endpoints key teams on Fantrax's own id, and a display name
     is the one field a manager can change. The name is the fallback for a row with no id. */
  const byId = new Map(
    (standings ?? []).filter((row) => row.teamId).map((row) => [row.teamId, row]),
  )
  const byName = new Map(
    (standings ?? []).map((row) => [row.teamName.trim().toLowerCase(), row]),
  )
  return resolved.map((r) => {
    const row = (r.teamId ? byId.get(r.teamId) : undefined) ?? byName.get(r.teamName.trim().toLowerCase()) ?? null
    return {
      team: r.teamName,
      rosterCount: r.total,
      namedCount: r.resolved,
      rank: row?.rank ?? null,
      wins: row?.wins ?? null,
      losses: row?.losses ?? null,
      ties: row?.ties ?? null,
      pointsFor: row?.pointsFor ?? null,
      /* Fantrax reports no points-against, and a zero would read as a real one. */
      pointsAgainst: null,
      /* The durable id, so a team rename does not create a new team. */
      fantraxTeamId: r.teamId ?? row?.teamId ?? null,
    }
  })
}

/**
 * Attach an imported league to a franchise, creating the franchise if needed.
 *
 * ⚠ `(platform, leagueId)` IS UNIQUE, so a league already attached to another
 * franchise is refused rather than moved. Silently re-parenting someone's league
 * would empty the franchise it came from.
 */
export async function attachToFranchise(args: {
  ownerUserId: string
  franchiseName: string
  linkId?: string | null
  role: 'pro' | 'college' | 'primary' | 'linked'
  platform: string
  leagueId: string
  teamExternalId: string
  mergeStandalone?: boolean
}, db: Pick<typeof prisma, 'franchiseLeagueMember' | 'franchiseLink'> = prisma): Promise<{ ok: true; linkId: string } | { ok: false; error: string }> {
  const claimed = await db.franchiseLeagueMember.findFirst({
    where: { platform: args.platform, leagueId: args.leagueId },
    select: { linkId: true },
  })
  /*
   * ⚠ THIS TOLD PEOPLE THEIR OWN LEAGUE BELONGED TO SOMEBODY ELSE.
   *
   * The check compared link IDs only, so a league already attached to a franchise
   * THIS SAME USER owns was refused exactly like one owned by a stranger. That is
   * precisely what a re-import hits: the first import creates the franchise link,
   * and every attempt afterwards dies on a message that reads as an ownership
   * conflict with another account. Measured on production 2026-08-27 — the single
   * Fantrax row in `franchise_league_members` is the owner's own Cream Bowl link,
   * and it was blocking that owner.
   *
   * The rule is about the OWNER, not the link id. Someone else's franchise is still
   * refused: silently re-parenting it would empty the franchise it came from, which
   * is what the uniqueness note above is protecting.
   */
  let reclaimedLinkId: string | null = null
  if (claimed && claimed.linkId !== args.linkId) {
    const owner = await db.franchiseLink.findFirst({
      where: { id: claimed.linkId },
      select: { id: true, ownerUserId: true },
    })
    if (!owner || owner.ownerUserId !== args.ownerUserId) {
      return { ok: false, error: 'that league is already part of another franchise' }
    }
    // Their own franchise — reuse it rather than creating a second one for the
    // same league, which is what the unique (platform, leagueId) would reject.
    reclaimedLinkId = owner.id
  }

  const effectiveLinkId = args.linkId ?? reclaimedLinkId

  const link = effectiveLinkId
    ? await db.franchiseLink.findFirst({
        where: { id: effectiveLinkId, ownerUserId: args.ownerUserId },
        select: { id: true },
      })
    : await db.franchiseLink.create({
        data: { ownerUserId: args.ownerUserId, name: args.franchiseName },
        select: { id: true },
      })

  if (!link) return { ok: false, error: 'Franchise not found' }

  const existingMember = await db.franchiseLeagueMember.findFirst({
    where: { platform: args.platform, leagueId: args.leagueId },
    select: { id: true, linkId: true },
  })

  if (args.mergeStandalone && (args.role === 'pro' || args.role === 'college')) {
    const existingSide = await db.franchiseLeagueMember.findFirst({
      where: { linkId: link.id, role: args.role, ...(existingMember ? { id: { not: existingMember.id } } : {}) },
      select: { id: true },
    })
    if (existingSide) return { ok: false, error: `This franchise already has a ${args.role} league.` }
  }

  if (existingMember) {
    if (existingMember.linkId !== link.id) {
      const previous = args.mergeStandalone ? await db.franchiseLink.findFirst({
        where: { id: existingMember.linkId, ownerUserId: args.ownerUserId },
        select: { primaryMemberId: true, _count: { select: { members: true, trades: true } } },
      }) : null
      if (!previous || previous._count.members !== 1 || previous._count.trades !== 0) {
        return { ok: false, error: 'That league already belongs to a franchise with other leagues or trade history.' }
      }
      if (previous.primaryMemberId === existingMember.id) {
        await db.franchiseLink.update({ where: { id: existingMember.linkId }, data: { primaryMemberId: null } })
      }
    }
    await db.franchiseLeagueMember.update({
      where: { id: existingMember.id },
      data: { role: args.role, linkId: link.id, ...(args.teamExternalId ? { teamExternalId: args.teamExternalId } : {}) },
    })
  } else {
    await db.franchiseLeagueMember.create({
      data: {
        linkId: link.id,
        role: args.role,
        platform: args.platform,
        leagueId: args.leagueId,
        teamExternalId: args.teamExternalId,
      },
    })
  }

  return { ok: true, linkId: link.id }
}

/**
 * The Fantrax team id a stored snapshot recorded for `teamName`, from its standings
 * column (`summarise` writes `{ team, fantraxTeamId }` per team). Empty when the
 * snapshot predates ids or never named that team.
 */
function storedTeamIdFor(standings: unknown, teamName: string | null | undefined): string {
  const wanted = String(teamName ?? '').trim().toLowerCase()
  if (!wanted || !Array.isArray(standings)) return ''
  for (const row of standings) {
    const r = recordOf(row)
    if (String(r.team ?? '').trim().toLowerCase() !== wanted) continue
    const id = r.fantraxTeamId
    return typeof id === 'string' ? id.trim() : ''
  }
  return ''
}

/** Stored snapshot sport -> the Fantrax directory that names its players. Soccer has none here. */
const KNOWN_SPORT_DIRECTORY: Record<string, FantraxSport> = {
  cfb: 'CFB', nfl: 'NFL', mlb: 'MLB', nba: 'NBA', nhl: 'NHL', ncaab: 'NCAAB',
}

/**
 * Whether one directory names at least half of a league's players — the same bar the import uses
 * to accept a sport.
 *
 * Measured on the rostered players, or on the league's own player pool when nobody is rostered yet
 * (a league that has not drafted). With nothing to measure the answer is no, so the caller falls
 * back to measuring every directory.
 */
export function knownDirectoryFits(
  directory: Record<string, unknown> | null,
  rosters: Record<string, { rosterItems?: Array<{ id: string }> | null }> | null,
  playerInfo: unknown,
): boolean {
  if (!directory) return false
  let ids = [...new Set(Object.values(rosters ?? {}).flatMap((team) => (team?.rosterItems ?? []).map((item) => item.id)))]
  if (ids.length === 0) ids = Object.keys(recordOf(playerInfo))
  if (ids.length === 0) return false
  return ids.filter((id) => directory[id] != null).length / ids.length >= 0.5
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}
