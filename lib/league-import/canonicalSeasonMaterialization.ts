/**
 * Canonical imported-league lifecycle completion. Reads the `League` and
 * `LeagueTeam` rows already persisted by import, including Fantrax’s
 * period metadata in league settings.
 *
 * Scope, stated honestly: this does NOT touch the renewal engine
 * (`lib/redraft/renewal/**`) and does not create a second lifecycle
 * system. It materializes the exact same `RedraftSeason`/`RedraftRoster`
 * models the renewal engine already uses, so every downstream consumer
 * that reads those tables (Trade Decision OS today; potentially Waiver/
 * Draft/Playoff engines later) works identically whether a league was
 * created natively, drafted, renewed, or imported from any provider.
 */
import { prisma } from '@/lib/prisma'
import { normalizeToSupportedSport } from '@/lib/sport-scope'
import { reconcileRosterRedraftLinks } from '@/lib/league-runtime/reconcileRosterRedraftLinks'
import { materializeRedraftRosterPlayersForLeague, type MaterializeResult } from '@/lib/league-runtime/materializeRedraftRosterPlayers'
import { newSeasonRosterFields, seasonRosterOwnerKeys } from '@/lib/league-runtime/seasonRosterPlan'
import { alignFantraxSeasonCalendars, fantraxDailySeasonCalendar } from './fantrax/fantraxSeasonCalendar'
import { DAILY_SPORT_SEASON_SHAPE, playoffStartWeekFor, type DailySeasonSport } from '@/lib/sportConfig/dailySportSeasonShape'
import { SOCCER_CONFIG } from '@/lib/sportConfig/configs/soccer'
import { NCAAB_CONFIG } from '@/lib/sportConfig/configs/ncaab'
import { usesFantraxPeriodCalendar } from './fantrax/fantraxProSports'
import { IMPORTED_SEASON_SPORTS } from './importedSeasonSports'

function isDailySeasonSport(sport: string): sport is DailySeasonSport {
  return Object.prototype.hasOwnProperty.call(DAILY_SPORT_SEASON_SHAPE, sport)
}

function positivePeriod(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function fantraxSeasonFields(league: { status: string | null; settings: unknown }, defaultWeeks: number) {
  const settings = league.settings as {
    current_week?: number
    fantrax_settings?: { lastPeriod?: number; firstPlayoffPeriod?: number } | null
  } | null
  const sourcePlayoffStart = positivePeriod(settings?.fantrax_settings?.firstPlayoffPeriod)
  const sourceCurrent = positivePeriod(settings?.current_week)
  const totalWeeks = Math.max(
    positivePeriod(settings?.fantrax_settings?.lastPeriod) ?? defaultWeeks,
    sourceCurrent ?? 1,
    sourcePlayoffStart ?? 1,
  )
  const status = league.status === 'complete' ? 'complete'
    : league.status === 'pre_draft' || league.status === 'off_season' ? 'setup'
    : 'in_season'
  return {
    status,
    totalWeeks,
    playoffStartWeek: sourcePlayoffStart ?? totalWeeks + 1,
    currentWeek: status === 'setup' ? 0 : status === 'complete' ? totalWeeks : sourceCurrent ?? 1,
  }
}

export interface CanonicalSeasonMaterializationResult {
  seasonId: string | null
  created: boolean
  rosterCount: number
  /** What the player projection did, when this call created the season and the projection succeeded. */
  players?: MaterializeResult
  skippedReason?: 'LEAGUE_NOT_FOUND' | 'UNSUPPORTED_SPORT' | 'NO_TEAMS'
}

/**
 * Idempotent: a second call for the same league/season returns the existing
 * `RedraftSeason` id without creating a duplicate. Safe to call from any
 * import commit path (new or `allowUpdateExisting` re-commit) and to retry
 * after a partial failure: a season left short of teams is completed by the
 * player projection below, on this path and on every later sync
 * (`completeImportedSeasonRosters`). The import commit calls this as a
 * best-effort post-commit step.
 */
export async function materializeRedraftSeasonForImportedLeague(
  leagueId: string,
): Promise<CanonicalSeasonMaterializationResult> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { id: true, sport: true, platform: true, season: true, status: true, playoffStartWeek: true, settings: true },
  })
  if (!league) return { seasonId: null, created: false, rosterCount: 0, skippedReason: 'LEAGUE_NOT_FOUND' }

  const sport = normalizeToSupportedSport(league.sport)
  /*
   * ⚠ NHL AND MLB WERE LEFT OUT WHEN NBA JOINED (#2882), AND AN IMPORT WITHOUT A SEASON IS A LEAGUE WITH
   * NOTHING TO PLAY. No `RedraftSeason` means no season rosters, so lineups, scoring, waivers and the
   * standings Chimmy reads ("No standings are stored for this league") had nothing behind them — for
   * every imported NHL and MLB league, from 32 to 256 teams (Fantrax-scale simulation, 2026-11-07).
   * Native NHL and MLB leagues already play full seasons on these same tables.
   */
  const fantraxPeriodSeason = league.platform?.toLowerCase() === 'fantrax' && usesFantraxPeriodCalendar(sport)
  if (!fantraxPeriodSeason && !IMPORTED_SEASON_SPORTS.has(sport)) {
    return { seasonId: null, created: false, rosterCount: 0, skippedReason: 'UNSUPPORTED_SPORT' }
  }
  const seasonYear = league.season ?? new Date().getFullYear()

  const existing = await prisma.redraftSeason.findUnique({
    where: { leagueId_season: { leagueId, season: seasonYear } },
  })
  // Re-imports skip creation. Fill empty portraits and "Unknown" names without replacing what a manager set.
  if (existing) {
    await fillMissingRosterAvatars(leagueId, existing.id).catch((error) => {
      console.warn('[import] Could not fill missing roster images', leagueId, error)
    })
    await nameUnknownSeasonRosters(leagueId, existing.id).catch((error) => {
      console.warn('[import] Could not name every season roster', leagueId, error)
    })
  }
  if (existing && !fantraxPeriodSeason) {
    // A re-import may have just stored Fantrax's periods, or changed ones: the season follows them.
    if (league.platform?.toLowerCase() === 'fantrax') {
      await alignFantraxSeasonCalendars(leagueId).catch((e) => {
        console.warn(
          '[import] Fantrax season calendar could not be aligned; the scheduled sync retries it',
          JSON.stringify({ leagueId, error: e instanceof Error ? e.message : String(e) }),
        )
      })
    }
    const rosterCount = await prisma.redraftRoster.count({ where: { seasonId: existing.id } })
    /*
     * 🛑 THE ALREADY-MATERIALISED PATH NEEDS THE PLAYERS TOO, AND THIS IS WHERE A FORWARD-ONLY FIX
     * WOULD HAVE FAILED. Every league whose season already exists returns here — which is all 3,039
     * empty rosters measured in production. Wiring the projection only into the create path below
     * would have fixed new imports and left every existing league exactly as broken, while looking
     * finished.
     *
     * Safe to run on this path because it is idempotent and create-only: a league that already has
     * its players does nothing but two reads, and one that lost them to a failed import gets them.
     */
    await materializeRedraftRosterPlayersForLeague(leagueId, { sport }).catch((e) => {
      console.warn(
        '[import] redraft roster player backfill failed on an existing season',
        JSON.stringify({ leagueId, error: e instanceof Error ? e.message : String(e) }),
      )
    })
    return { seasonId: existing.id, created: false, rosterCount }
  }

  const teams = await prisma.leagueTeam.findMany({
    /*
     * An archived team has left the league, and gets no season roster — the rule `completeImportedSeasonRosters`
     * follows. A first import has none; a league that gets its season months later can (2026-12-24: a
     * league of 6 teams that also holds 6 archived ones, which would have become a 12-team season).
     */
    where: { leagueId, lifecycleState: { not: 'ARCHIVED' } },
    select: {
      id: true,
      externalId: true,
      ownerName: true,
      teamName: true,
      avatarUrl: true,
      platformUserId: true,
      wins: true,
      losses: true,
      ties: true,
      pointsFor: true,
      currentRank: true,
    },
  })
  if (teams.length === 0) {
    return { seasonId: null, created: false, rosterCount: 0, skippedReason: 'NO_TEAMS' }
  }

  // Real Sleeper/ESPN/etc. status vocabularies all include a 'complete'
  // value; anything else (in_season/pre_draft/drafting/unset) is treated
  // as an active, in-progress season — an imported league is, by
  // definition, already past setup/pre_draft in the source platform.
  const seasonStatus = league.status === 'complete' ? 'complete' : 'in_season'
  // The provider's playoff week when it states one. Otherwise football keeps its week 15, and a daily
  // sport takes its own season shape (what a native league of that sport plays): week 15 would end an
  // NBA, NHL or MLB season after 14 weeks, months before the real one does.
  // Fantrax names one only in its period calendar, never in this column, so an NBA, NHL or MLB league
  // there reads its stored periods first (`fantraxSeasonCalendar.ts`).
  const fantraxPeriods = (league.settings as { fantrax_settings?: Record<string, unknown> | null } | null)?.fantrax_settings
  const fantraxCalendar = league.platform?.toLowerCase() === 'fantrax'
    ? fantraxDailySeasonCalendar({
        sport,
        lastPeriod: fantraxPeriods?.lastPeriod,
        firstPlayoffPeriod: fantraxPeriods?.firstPlayoffPeriod,
        leaguePlayoffStartWeek: league.playoffStartWeek,
      })
    : null
  const playoffStartWeek = fantraxCalendar?.playoffStartWeek
    ?? league.playoffStartWeek
    ?? (isDailySeasonSport(sport) ? playoffStartWeekFor(sport) : 15)
  const totalWeeks = fantraxCalendar?.totalWeeks ?? Math.max(playoffStartWeek - 1, 1)

  const defaultWeeks = sport === 'NCAAB' ? NCAAB_CONFIG.defaultSeasonWeeks : SOCCER_CONFIG.defaultSeasonWeeks
  const seasonFields = fantraxPeriodSeason ? fantraxSeasonFields(league, defaultWeeks) : {
    status: seasonStatus,
    totalWeeks,
    playoffStartWeek,
    currentWeek: seasonStatus === 'complete' ? totalWeeks : 1,
  }
  const seasonData = { leagueId, sport, season: seasonYear, ...seasonFields }
  const season = fantraxPeriodSeason
    ? await prisma.redraftSeason.upsert({
        where: { leagueId_season: { leagueId, season: seasonYear } },
        create: seasonData,
        update: seasonFields,
      })
    : await prisma.redraftSeason.create({ data: seasonData })

  /*
   * 🛑 TWO TEAMS UNDER ONE MANAGER ID USED TO END THE SEASON THERE. `ownerId` is unique per season, so the
   * second insert failed and took the remaining teams with it — and because a season now existed, no
   * later import ever came back for them. Each team gets a key of its own (`seasonRosterPlan.ts`).
   */
  const ownerKeys = seasonRosterOwnerKeys({ allTeams: teams, teams })
  const rosters = await Promise.all(
    teams.map((t) => {
      const data = {
        seasonId: season.id,
        leagueId,
        // The reconciler links a managerless roster by team using its source identity.
        ownerId: ownerKeys.get(t.id) ?? t.id,
        ...newSeasonRosterFields(t),
      }
      return fantraxPeriodSeason
        ? prisma.redraftRoster.upsert({
            where: { seasonId_ownerId: { seasonId: season.id, ownerId: data.ownerId } },
            create: data,
            update: {},
          })
        : prisma.redraftRoster.create({ data })
    }),
  )

  /*
   * Link each `Roster` to the `RedraftRoster` just created for the same manager.
   *
   * This is the moment the correspondence first EXISTS — `Roster` rows were written during league
   * bootstrap, their redraft counterparts only now — so it is the earliest point the link can be
   * set at all. Note `ownerId` above uses the same `platformUserId || id` fallback that
   * `bootstrapLeagueFromNormalizedImport` uses for `Roster.platformUserId`, which is exactly why
   * the two resolve to each other here.
   *
   * ⚠ AN OPTIMIZATION, NOT THE GUARANTEE. `resolveRedraftRosterId` reconciles lazily on the read
   * path, so a league that never passes through this function still resolves the first time
   * something needs it. Enforcing the invariant in one place and warming it here is deliberate:
   * the alternative is the same write copied across twelve `Roster` and eight `RedraftRoster`
   * creation sites, where the next site added silently breaks it.
   *
   * Non-fatal on purpose. A failed reconcile must not fail an import — the lazy path will catch it,
   * and a league that imported is worth more than a link that can be recomputed.
   */
  await reconcileRosterRedraftLinks(leagueId).catch((e) => {
    console.warn(
      '[import] roster link reconcile failed; lazy resolution will retry',
      JSON.stringify({ leagueId, error: e instanceof Error ? e.message : String(e) }),
    )
  })

  /*
   * 🛑 AND GIVE THOSE ROSTERS THEIR PLAYERS, WHICH THIS FUNCTION HAS NEVER DONE.
   *
   * It creates a `RedraftRoster` per team and stopped there. Every writer of `RedraftRosterPlayer`
   * is a transaction path — draft finalisation, waivers, keeper carryover — and none of those runs
   * on an imported league, so an imported roster was materialised empty and stayed empty. Measured
   * on production 2026-09-04: 3,039 of 3,130 redraft rosters (97%) had no players, including 100%
   * of guillotine, zombie and survivor leagues.
   *
   * That is why the trade console could not price a deal. `captureSnapshot` builds its team profile
   * from `roster.players` and reads their positions to judge depth; with none it produces no
   * profile and the verdict degrades to "we could not price enough of this deal". Nothing was wrong
   * with the valuation — there was nothing to value.
   *
   * Non-fatal, like the reconcile above: a league that imported is worth more than a projection
   * that can be re-run, and this is idempotent so a retry costs nothing.
   */
  const players = await materializeRedraftRosterPlayersForLeague(leagueId, {
    sport,
    ...(league.platform?.toLowerCase() === 'sleeper' && !existing ? { freshSleeperSeason: true } : {}),
  }).catch((e) => {
    console.warn(
      '[import] redraft roster player materialization failed',
      JSON.stringify({ leagueId, error: e instanceof Error ? e.message : String(e) }),
    )
    return undefined
  })

  return { seasonId: season.id, created: !existing, rosterCount: rosters.length, ...(players ? { players } : {}) }
}

/** Season roster owner key → that team's value. Null for a key two teams share. */
function byOwnerKey<T extends { id: string; platformUserId: string | null; claimedByUserId: string | null }, V>(
  teams: readonly T[],
  value: (team: T) => V | null,
): Map<string, V | null> {
  const out = new Map<string, V | null>()
  for (const team of teams) {
    // A claimed roster may still be keyed by its original source manager, or by the team's own row.
    for (const id of new Set([team.claimedByUserId, team.platformUserId, team.id])) {
      if (id) out.set(id, out.has(id) ? null : value(team))
    }
  }
  return out
}

/** What an importer calls a team its provider sent without an owner. */
const UNKNOWN_NAME = 'Unknown'

/**
 * A season roster still called "Unknown" takes its team's name once the team has one.
 *
 * WHY. The season rows are named once, when the season is created. A manager who had already left was "Unknown" then, and
 * the sync that later names the team (sleeper/departedGuillyManagers.ts) writes the team row only: a real best ball
 * Guilly league had 18 named teams and 9 season rosters still reading "Unknown" (2026-12-25).
 */
async function nameUnknownSeasonRosters(leagueId: string, seasonId: string) {
  const nameless = await prisma.redraftRoster.findMany({
    where: { leagueId, seasonId, teamName: UNKNOWN_NAME },
    select: { id: true, ownerId: true },
  })
  if (!nameless.length) return
  const teams = await prisma.leagueTeam.findMany({
    where: { leagueId },
    select: { id: true, platformUserId: true, claimedByUserId: true, teamName: true, ownerName: true },
  })
  const names = byOwnerKey(teams, (team) => {
    const teamName = team.teamName?.trim()
    return teamName && teamName !== UNKNOWN_NAME ? { teamName, ownerName: team.ownerName?.trim() || teamName } : null
  })
  for (const { id, ownerId } of nameless) {
    const name = names.get(ownerId)
    // `teamName` again in the filter: a name somebody set in the meantime is never replaced.
    if (name) await prisma.redraftRoster.updateMany({ where: { id, leagueId, seasonId, teamName: UNKNOWN_NAME }, data: name })
  }
}

async function fillMissingRosterAvatars(leagueId: string, seasonId: string) {
  const missing = await prisma.redraftRoster.findMany({
    where: { leagueId, seasonId, OR: [{ avatarUrl: null }, { avatarUrl: '' }] },
    select: { id: true, ownerId: true },
  })
  if (!missing.length) return
  const teams = await prisma.leagueTeam.findMany({
    where: { leagueId },
    select: { id: true, platformUserId: true, claimedByUserId: true, avatarUrl: true },
  })
  const images = byOwnerKey(teams, (team) => team.avatarUrl?.trim() || null)
  for (const { id, ownerId } of missing) {
    const avatarUrl = images.get(ownerId)
    if (!avatarUrl) continue
    await prisma.redraftRoster.updateMany({
      where: { id, ownerId, leagueId, seasonId, OR: [{ avatarUrl: null }, { avatarUrl: '' }] },
      data: { avatarUrl },
    })
  }
}
