import { inferGamesPerWeek, readGamesPerWeek } from '@/lib/schedule-runtime/gamesPerWeek'
import { loadSeasonRosterDivisions } from '@/lib/league/divisions/loadLeagueDivisions'
import { loadFantraxNativePresentation } from '@/lib/redraft/fantraxNativePresentation'
import { applyWeeklyWaiverPriorityReset } from '@/lib/waiver-wire/weekly-priority-reset'
import { assignExtraMatchupForWeek } from '@/lib/redraft/oddTeamExtraMatchup'
import { prisma } from '@/lib/prisma'
import { resolveCanonicalLeagueRules } from '@/lib/league-runtime'
import { resolveNflRedraftRosterRuntime } from '@/lib/roster-runtime/resolveNflRedraftRosterRuntime'
import { updateStandings } from '@/lib/redraft/standingsEngine'
import { readMedianGameInPlayoffs } from '@/lib/redraft/medianGame'
import { generateNflRedraftPlayoffRuntimeBracket } from '@/lib/playoff-runtime'
import { BEST_BALL_NO_PLAYOFFS } from '@/lib/bestball/noPlayoffSeason'
import {
  buildCanonicalScheduleRuntimeState,
  buildScheduleGeneratedEvents,
  buildScheduleRuntimeEvent,
  generateCanonicalRegularSeasonSchedule,
  planCanonicalScheduleWeekTransition,
  type CanonicalScheduleRuntimeState,
  type ScheduleRuntimeMatchupInput,
  type ScheduleRuntimeTeamInput,
} from './canonicalScheduleRuntime'
import { runsStandardWeeklySeason, weeklySeasonFormat } from '@/lib/season-week/standardSeasonScope'
import { ensureDailySportSeasonStart } from '@/lib/season-week/deriveDailySportSeasonStart'
import { lastWeekOfPlayoffRound } from '@/lib/playoff-runtime/playoffRoundWeeks'
import { logAction } from '@/server/services/auditService'
import { applyCustomWeeks, inOrder, readCustomWeeks } from './customWeeks'
import { asOwnWeekSchedule, ownWeekShape, withoutPlayoffs } from './ownWeekSchedule'
import { loadImportedLeagueWeeks } from './importedLeagueWeeks'
import { importedPlayoffStartWeek } from '@/lib/league/nativeLeagueNavigation'
import { isImportedPlatform } from '@/lib/league/isNativeLeague'
import { seasonHasNoPlayoffs } from '@/lib/redraft/seasonWithoutPlayoffs'
import {
  SCHEDULE_REGEN_CONFIRMATION_CODE,
  SCHEDULE_REGEN_CONFIRMATION_MESSAGE,
  firstRegenerableWeek,
  scheduleRegenerationLifecycleRefusal,
} from './scheduleRegeneration'

type RedraftRosterRow = {
  id: string
  ownerId: string
  ownerName: string
  teamName: string | null
}

type LeagueTeamDivisionRow = {
  id: string
  externalId: string
  ownerName: string
  teamName: string
  claimedByUserId: string | null
  platformUserId: string | null
  divisionId: string | null
  division: { id: string; name: string | null; tierLevel: number } | null
}

export type NflRedraftScheduleRuntimeCoverage = {
  teams: number
  scheduledWeeks: number
  matchups: number
  byeWeeks: number
  completedWeeks: number
  validationIssues: number
}

export type NflRedraftScheduleRuntimeResolved =
  | {
      ok: true
      rules: NonNullable<Awaited<ReturnType<typeof resolveCanonicalLeagueRules>>>
      state: CanonicalScheduleRuntimeState
      coverage: NflRedraftScheduleRuntimeCoverage
      sourceReadOnly?: boolean
    }
  | {
      ok: false
      reason: 'league_not_found' | 'not_nfl_redraft' | 'season_not_found' | 'rosters_unavailable' | 'schedule_on_platform'
      /** Only with `includeOwnWeekFormats`: what was refused, so the reader can be told why. */
      format?: string
      sport?: string
      platform?: string | null
    }

export type PersistedScheduleGenerationResult =
  | {
      ok: true
      seasonId: string
      created: number
      regenerated: boolean
      /** The first week written; every earlier week was kept as it was. */
      regeneratedFromWeek: number
      warnings: string[]
      state: CanonicalScheduleRuntimeState
      events: ReturnType<typeof buildScheduleGeneratedEvents>
      /** Custom weeks (./customWeeks.ts) kept in place of what the generator drew. */
      customWeeksKept?: number[]
      /** Custom weeks skipped because the league's teams changed since they were set. */
      staleCustomWeeks?: number[]
      /** One per `previewOrders` entry: the first written week as that order would have drawn it. */
      draws?: ScheduleDraw[]
    }
  | {
      ok: false
      code:
        | 'DRAFT_IN_PROGRESS'
        | 'LEAGUE_ARCHIVED'
        | 'LEAGUE_NOT_FOUND'
        | 'NOT_NFL_REDRAFT'
        | 'NO_REGENERABLE_WEEKS'
        | typeof SCHEDULE_REGEN_CONFIRMATION_CODE
        | 'ROSTERS_UNAVAILABLE'
        | 'SCHEDULE_ALREADY_EXISTS'
        | 'SEASON_NOT_FOUND'
        | 'VALIDATION_BLOCKED'
      | 'IMPORTED_SOURCE_READ_ONLY'
      message: string
    }

function coverage(state: CanonicalScheduleRuntimeState): NflRedraftScheduleRuntimeCoverage {
  return {
    teams: state.teams.length,
    scheduledWeeks: state.weeks.filter((week) => week.matchups.length > 0).length,
    matchups: state.weeks.reduce((sum, week) => sum + week.matchups.filter((matchup) => !matchup.bye).length, 0),
    byeWeeks: state.weeks.reduce((sum, week) => sum + week.byeRosterIds.length, 0),
    completedWeeks: state.weeks.filter((week) => week.status === 'completed').length,
    validationIssues: state.validationIssues.length,
  }
}

function normalize(value: unknown): string {
  return String(value ?? '').trim().toLowerCase()
}

function findLeagueTeamForRoster(
  roster: RedraftRosterRow,
  leagueTeams: LeagueTeamDivisionRow[],
): LeagueTeamDivisionRow | null {
  const candidates = new Set(
    [
      roster.ownerId,
      roster.ownerName,
      roster.teamName,
    ]
      .map(normalize)
      .filter(Boolean),
  )

  return leagueTeams.find((team) => {
    return [
      team.id,
      team.externalId,
      team.claimedByUserId,
      team.platformUserId,
      team.ownerName,
      team.teamName,
    ].some((value) => candidates.has(normalize(value)))
  }) ?? null
}

async function buildTeamsForRedraftRosters(
  leagueId: string,
  rosters: RedraftRosterRow[],
): Promise<{ teams: ScheduleRuntimeTeamInput[]; divisionRivalsTwice: boolean }> {
  const leagueTeams = await prisma.leagueTeam.findMany({
    where: { leagueId },
    select: {
      id: true,
      externalId: true,
      ownerName: true,
      teamName: true,
      claimedByUserId: true,
      platformUserId: true,
      divisionId: true,
      division: { select: { id: true, name: true, tierLevel: true } },
    },
  }) as LeagueTeamDivisionRow[]
  // The commissioner's divisions (`settings.division_config`) win over the promotion tier column.
  const commissionerDivisions = await loadSeasonRosterDivisions(leagueId, rosters)

  const teams = rosters.map((roster) => {
    const team = findLeagueTeamForRoster(roster, leagueTeams)
    const division = commissionerDivisions?.byRoster.get(roster.id)
    return {
      rosterId: roster.id,
      displayName: roster.teamName || roster.ownerName,
      ownerName: roster.ownerName,
      divisionId: division ? division.key : commissionerDivisions ? null : team?.divisionId ?? null,
      divisionName: division
        ? division.name
        : commissionerDivisions
          ? null
          : team?.division?.name ?? (team?.division ? `Division ${team.division.tierLevel}` : null),
    }
  })
  // The rematch setting belongs to the commissioner's divisions only, never to the promotion tiers.
  return { teams, divisionRivalsTwice: commissionerDivisions?.rivalsTwice === true }
}

function toScheduleMatchupInput(row: {
  id: string
  week: number
  type: string
  homeRosterId: string
  awayRosterId: string | null
  homeScore: number
  awayScore: number
  status: string
  isMedianMatchup: boolean
  lineupSnapshots?: unknown
}): ScheduleRuntimeMatchupInput {
  return {
    lineupSnapshots: row.lineupSnapshots,
    id: row.id,
    week: row.week,
    type: row.type,
    homeRosterId: row.homeRosterId,
    awayRosterId: row.awayRosterId,
    homeScore: row.homeScore,
    awayScore: row.awayScore,
    status: row.status,
    isMedianMatchup: row.isMedianMatchup,
  }
}

/**
 * Injectable fact loaders, matching `DraftRuntimeDeps` on the draft resolver.
 *
 * 🛑 THIS SEAM IS ON THE READ ENTRY POINT ONLY, AND DELIBERATELY NOT ON
 * `generateNflRedraftScheduleForSeason` BELOW. That function takes the same ruleset and PERSISTS a
 * schedule derived from it. A stale ruleset on a read shows someone an old number for a minute; a
 * stale ruleset on a generate writes it into the database, where nothing afterwards reveals that
 * the schedule was built under settings the league had already changed. The write path keeps
 * calling `resolveCanonicalLeagueRules` directly, and should stay that way.
 */
export interface ScheduleRuntimeDeps {
  loadRules: (leagueId: string) => Promise<Awaited<ReturnType<typeof resolveCanonicalLeagueRules>>>
}

const defaultScheduleRuntimeDeps: ScheduleRuntimeDeps = {
  loadRules: (leagueId) => resolveCanonicalLeagueRules(leagueId),
}

export async function resolveNflRedraftScheduleRuntime(input: {
  leagueId?: string | null
  seasonId?: string | null
  now?: Date
  /**
   * For a caller that only READS (the Schedule tab): also answer for a format that sets its own weeks, from
   * its stored matchups (./ownWeekSchedule.ts), and for an imported season from the platform's weeks
   * (./importedLeagueWeeks.ts). 🛑 Never pass it from anything that writes. Advancing,
   * generating and the hourly roller all rely on the refusal below: that format's own engine moves its week.
   */
  includeOwnWeekFormats?: boolean
}, deps: Partial<ScheduleRuntimeDeps> = {}): Promise<NflRedraftScheduleRuntimeResolved> {
  const season = await prisma.redraftSeason.findFirst({
    where: input.seasonId ? { id: input.seasonId } : { leagueId: input.leagueId ?? undefined },
    orderBy: input.seasonId ? undefined : { createdAt: 'desc' },
    include: {
      rosters: { orderBy: { id: 'asc' } },
      schedule: { orderBy: [{ week: 'asc' }, { id: 'asc' }] },
      league: {
        select: {
          medianGame: true, settings: true, leagueType: true, leagueVariant: true, bbContestId: true, bestBallMode: true,
          platform: true, platformLeagueId: true, playoffTeams: true, playoffStartWeek: true, season: true,
        },
      },
    },
  })
  if (!season) return { ok: false, reason: 'season_not_found' }

  const loadRules = deps.loadRules ?? defaultScheduleRuntimeDeps.loadRules
  const rules = await loadRules(season.leagueId)
  if (!rules) return { ok: false, reason: 'league_not_found' }
  if (String(rules.general.sport).toUpperCase() === 'SOCCER') {
    await ensureDailySportSeasonStart('SOCCER', season.season, { db: prisma }).catch(() => null)
  }
  // Any season-capable sport running a standard weekly season — not only NFL redraft, which
  // left every keeper, dynasty and best-ball league (and every NHL/NCAAB one) on week 1 forever.
  // The reason code keeps its name for its consumers; it now means "format not covered".
  // The variant decides over the saved type: a league taken over as Zombie is still saved as redraft.
  const format = weeklySeasonFormat(rules.general)
  const standard = runsStandardWeeklySeason(rules.general.sport, format, season.season)
  if (!standard && !input.includeOwnWeekFormats) return { ok: false, reason: 'not_nfl_redraft' }
  if (standard && !season.rosters.length) return { ok: false, reason: 'rosters_unavailable' }

  const imported = await loadFantraxNativePresentation(season, input.now)
  const stored = imported ? imported.matchups : season.schedule.map(toScheduleMatchupInput)
  // 🛑 The state builder makes up a round robin when it is given no games. A league that is played on another platform
  // has a real schedule, so show the platform's or say where it is.
  const missing = standard && Boolean(input.includeOwnWeekFormats) && !stored.length && isImportedPlatform(season.league?.platform)
  const platformWeeks = missing ? await loadImportedLeagueWeeks(season, season.league ?? {}) : null
  if (missing && !platformWeeks) return { ok: false, reason: 'schedule_on_platform', platform: season.league?.platform }
  const persistedMatchups = platformWeeks?.matchups ?? stored
  // 🛑 Without stored matchups the state builder makes up a round robin, which this format does not play.
  if (!standard && !(season.rosters.length && persistedMatchups.length)) {
    return { ok: false, reason: 'not_nfl_redraft', format, sport: String(rules.general.sport) }
  }

  const { teams, divisionRivalsTwice } = await buildTeamsForRedraftRosters(season.leagueId, season.rosters as RedraftRosterRow[])
  const built = buildCanonicalScheduleRuntimeState({
    rules,
    teams,
    persistedMatchups,
    currentWeek: platformWeeks?.currentWeek ?? imported?.currentWeek ?? season.currentWeek,
    status: season.status,
    totalWeeks: season.totalWeeks,
    playoffStartWeek: imported?.playoffStartWeek ?? season.playoffStartWeek,
    regularSeasonWeeks: imported?.regularSeasonWeeks,
    now: input.now,
    // The same flags `updateStandings` reads: the league's current median setting over the season's copy.
    medianGame: !imported && Boolean(season.league?.medianGame ?? season.medianGame),
    medianInPlayoffs: readMedianGameInPlayoffs(season.league?.settings),
    // `updateStandings` credits a bye in points leagues only; an imported schedule states its own points.
    byeMedianCredit: !imported && isPointsScoring(season.league?.settings),
    divisionRivalsTwice,
    // An imported schedule states its own shape; a native one follows the league's setting.
    gamesPerWeek: imported ? inferGamesPerWeek(imported.matchups) : Math.max(readGamesPerWeek(season.league?.settings), inferGamesPerWeek(season.schedule.map(toScheduleMatchupInput))),
    ...(standard ? {} : ownWeekShape(persistedMatchups)),
    ...(platformWeeks
      ? {
          totalWeeks: platformWeeks.regularSeasonWeeks,
          regularSeasonWeeks: platformWeeks.regularSeasonWeeks,
          playoffStartWeek: platformWeeks.playoffStartWeek ?? platformWeeks.regularSeasonWeeks + 1,
        }
      : {}),
  })
  // Fantrax's own weeks (college football, soccer) fall back to the season's week above, a default of 14 nobody chose.
  const noPlayoffs = platformWeeks
    ? platformWeeks.playoffStartWeek == null
    : seasonHasNoPlayoffs(season.league ?? {}) || (imported != null && importedPlayoffStartWeek(season.league ?? {}) === null)
  const shown = !standard ? asOwnWeekSchedule(built) : noPlayoffs ? withoutPlayoffs(built) : built
  // The platform makes and moves these weeks, so nothing here may edit them.
  const state: CanonicalScheduleRuntimeState = platformWeeks ? { ...shown, readOnly: true, validationIssues: [] } : shown

  return {
    ok: true,
    rules,
    state,
    coverage: coverage(state),
    sourceReadOnly: Boolean(imported || platformWeeks),
  }
}

async function hasLiveDraftSession(leagueId: string): Promise<boolean> {
  const live = await prisma.draftSession.findFirst({
    where: { leagueId, status: { in: ['in_progress', 'paused'] } },
    select: { id: true },
  })
  return Boolean(live)
}

/**
 * Would the final, as the league configures it (`championship_length`, weeks per round, playoff
 * team count), end after the season's last week? Regeneration never moves playoff weeks — it writes
 * regular-season weeks only, ending the week before `playoffStartWeek` — so this is reported as a
 * warning, not a refusal: the commissioner's fix is the playoff settings, not the schedule.
 */
function championshipWindowWarning(input: {
  rules: NonNullable<Awaited<ReturnType<typeof resolveCanonicalLeagueRules>>>
  playoffStartWeek: number | null
  totalWeeks: number
}): string | null {
  const teams = Number(input.rules.playoffs.teamCount ?? 0)
  const rounds = teams >= 2 ? Math.ceil(Math.log2(teams)) : 0
  if (rounds < 1 || !input.playoffStartWeek) return null
  const lastWeek = lastWeekOfPlayoffRound({
    playoffStartWeek: input.playoffStartWeek,
    roundNumber: rounds,
    weeksPerRound: input.rules.playoffs.weeksPerRound,
    finalRoundNumber: rounds,
    championshipLength: input.rules.playoffs.championshipLength,
    seriesLengths: input.rules.playoffs.seriesLengths ?? null,
  })
  if (lastWeek <= input.totalWeeks) return null
  return `The playoffs as configured end in week ${lastWeek}, past the season's last week (${input.totalWeeks}). Shorten the final or move the playoffs earlier.`
}

/**
 * Generate the regular-season schedule, or regenerate the weeks that have not started.
 *
 * Covers every league that runs the standard weekly season (`runsStandardWeeklySeason`) — the same
 * scope as the read path above. 🛑 IT WAS NFL-REDRAFT ONLY: a dynasty league (year 1 or a year-2+
 * season opened by `startDynastyNewSeason`) and every NBA/NHL/MLB league were refused with
 * `NOT_NFL_REDRAFT`, so their commissioners had no way to rebuild a schedule after a team was
 * added, divisions changed or the playoff start moved.
 *
 * Regeneration rules (see `scheduleRegeneration.ts`):
 *   - refused while a draft is live and on an archived league;
 *   - weeks up to the last started week are kept exactly; only later weeks are rewritten, from the
 *     same full-season rotation, so regenerating an unchanged league reproduces its schedule;
 *   - only regular-season weeks are written (through `playoffStartWeek - 1`, capped by
 *     `totalWeeks`); odd team counts get the deterministic bye, divisions are prioritised;
 *   - once a week has started it needs `confirmMidSeasonChange` (the scoring/roster editors' flag);
 *   - a regeneration writes a `schedule_regenerated` audit row and a league announcement.
 */
/** One randomization draw, for the league chat: the first week it changes, by team name. */
export type ScheduleDraw = { week: number; pairs: Array<{ home: string; away: string | null }> }

export async function generateNflRedraftScheduleForSeason(input: {
  seasonId: string
  regenerate?: boolean
  /**
   * Team order for the generator, by roster id (./customWeeks.ts `shuffledOrders`). The generator has no
   * randomness of its own; absent, rosters go in id order and an unchanged league regenerates the same.
   */
  teamOrder?: readonly string[]
  /** Orders to draw in memory only (never written), each reported in `draws` — the randomizer's earlier draws. */
  previewOrders?: ReadonlyArray<readonly string[]>
  /** Legacy name for the mid-season confirmation. It no longer unlocks started weeks. */
  commissionerOverride?: boolean
  confirmMidSeasonChange?: boolean
  actorUserId?: string | null
  now?: Date
}): Promise<PersistedScheduleGenerationResult> {
  const season = await prisma.redraftSeason.findUnique({
    where: { id: input.seasonId },
    include: {
      rosters: { orderBy: { id: 'asc' } },
      schedule: { orderBy: [{ week: 'asc' }, { id: 'asc' }] },
    },
  })
  if (!season) return { ok: false, code: 'SEASON_NOT_FOUND', message: 'Redraft season not found.' }

  const rules = await resolveCanonicalLeagueRules(season.leagueId)
  if (!rules) return { ok: false, code: 'LEAGUE_NOT_FOUND', message: 'League rules could not be resolved.' }
  if (String(rules.general.sport).toUpperCase() === 'SOCCER') {
    await ensureDailySportSeasonStart('SOCCER', season.season, { db: prisma }).catch(() => null)
  }
  if (!runsStandardWeeklySeason(rules.general.sport, weeklySeasonFormat(rules.general), season.season)) {
    return { ok: false, code: 'NOT_NFL_REDRAFT', message: "This league's format schedules its own weeks; a head-to-head schedule can't be generated for it." }
  }
  if (season.rosters.length < 2) {
    return { ok: false, code: 'ROSTERS_UNAVAILABLE', message: 'At least two redraft rosters are required.' }
  }
  const replacing = season.schedule.length > 0
  if (replacing && !input.regenerate) {
    return { ok: false, code: 'SCHEDULE_ALREADY_EXISTS', message: 'Schedule already exists. Use regenerate to rebuild the weeks that have not started.' }
  }

  const league = await prisma.league.findUnique({ where: { id: season.leagueId }, select: { lifecycleState: true, settings: true } })
  if (replacing) {
    const refusal = scheduleRegenerationLifecycleRefusal({
      lifecycleState: league?.lifecycleState ?? null,
      liveDraft: await hasLiveDraftSession(season.leagueId),
    })
    if (refusal) return { ok: false, code: refusal.code, message: refusal.message }
  }

  const { teams, divisionRivalsTwice } = await buildTeamsForRedraftRosters(season.leagueId, season.rosters as RedraftRosterRow[])
  const scheduleLeague = await prisma.league.findUnique({ where: { id: season.leagueId }, select: { settings: true } })
  const draw = (order: readonly string[] | undefined) =>
    generateCanonicalRegularSeasonSchedule({
      rules,
      teams: order ? inOrder(teams, (t) => t.rosterId, order) : teams,
      divisionRivalsTwice,
      gamesPerWeek: readGamesPerWeek(scheduleLeague?.settings),
      totalWeeks: season.totalWeeks,
      playoffStartWeek: season.playoffStartWeek,
    })
  const generated = draw(input.teamOrder)
  if (generated.validationIssues.some((issue) => issue.severity === 'blocking')) {
    return {
      ok: false,
      code: 'VALIDATION_BLOCKED',
      message: generated.validationIssues.map((issue) => issue.message).join(' '),
    }
  }

  const fromWeek = replacing
    ? firstRegenerableWeek({
        currentWeek: season.currentWeek,
        sport: season.sport,
        seasonYear: season.season,
        now: input.now ?? new Date(),
        persisted: season.schedule,
        regularSeasonWeeks: generated.regularSeasonWeeks,
      })
    : 1
  if (fromWeek > generated.regularSeasonWeeks) {
    return {
      ok: false,
      code: 'NO_REGENERABLE_WEEKS',
      message: 'Every regular-season week has already started, so there is nothing left to regenerate.',
    }
  }
  const midSeason = replacing && fromWeek > 1
  if (midSeason && !(input.confirmMidSeasonChange || input.commissionerOverride)) {
    return { ok: false, code: SCHEDULE_REGEN_CONFIRMATION_CODE, message: SCHEDULE_REGEN_CONFIRMATION_MESSAGE }
  }

  // Custom weeks keep their pairings through every regeneration (./customWeeks.ts).
  const customWeeks = readCustomWeeks(league?.settings, season.season)
  const rosterIds = teams.map((t) => t.rosterId)
  const withCustom = (matchups: typeof generated.matchups) =>
    applyCustomWeeks(matchups, customWeeks, { fromWeek, regularSeasonWeeks: generated.regularSeasonWeeks, rosterIds, gamesPerWeek: readGamesPerWeek(scheduleLeague?.settings) })
  const kept = withCustom(generated.matchups)
  const nameOf = new Map(teams.map((t) => [t.rosterId, t.displayName]))
  // A draw is shown by the first week it can change: a custom week reads the same in every draw.
  let previewWeek = fromWeek
  while (kept.applied.includes(previewWeek) && previewWeek < generated.regularSeasonWeeks) previewWeek += 1
  const draws: ScheduleDraw[] | undefined = input.previewOrders?.map((order) => ({
    week: previewWeek,
    pairs: draw(order).matchups
      .filter((m) => m.week === previewWeek)
      .map((m) => ({ home: nameOf.get(m.homeRosterId) ?? 'Team', away: m.awayRosterId ? nameOf.get(m.awayRosterId) ?? 'Team' : null })),
  }))

  const regularMatchups = kept.matchups
    .filter((matchup) => matchup.week >= fromWeek)
    .map((matchup) => ({
      seasonId: season.id,
      leagueId: season.leagueId,
      week: matchup.week,
      type: 'regular',
      homeRosterId: matchup.homeRosterId,
      awayRosterId: matchup.awayRosterId,
      isMedianMatchup: false,
      status: 'scheduled',
    }))

  await prisma.$transaction(async (tx) => {
    if (replacing) {
      // Every row at or after `fromWeek` belongs to a week that has not started (that is what
      // `fromWeek` means), including stale rows past a playoff start that moved earlier.
      await tx.redraftMatchup.deleteMany({ where: { seasonId: season.id, week: { gte: fromWeek } } })
    }
    if (regularMatchups.length > 0) {
      await tx.redraftMatchup.createMany({ data: regularMatchups })
    }
  })

  const resolved = await resolveNflRedraftScheduleRuntime({ seasonId: season.id })
  if (!resolved.ok) {
    return { ok: false, code: 'VALIDATION_BLOCKED', message: `Generated schedule could not be resolved: ${resolved.reason}` }
  }

  const warning = championshipWindowWarning({
    rules,
    playoffStartWeek: generated.playoffStartWeek,
    totalWeeks: season.totalWeeks,
  })

  if (replacing) {
    await recordScheduleRegeneration({
      leagueId: season.leagueId,
      seasonId: season.id,
      actorUserId: input.actorUserId ?? null,
      fromWeek,
      throughWeek: generated.regularSeasonWeeks,
      created: regularMatchups.length,
      midSeason,
    })
  }

  return {
    ok: true,
    seasonId: season.id,
    created: regularMatchups.length,
    regenerated: replacing,
    regeneratedFromWeek: fromWeek,
    warnings: warning ? [warning] : [],
    state: resolved.state,
    events: buildScheduleGeneratedEvents({
      state: resolved.state,
      regenerated: replacing,
      actorUserId: input.actorUserId,
    }),
    customWeeksKept: kept.applied,
    staleCustomWeeks: kept.stale,
    ...(draws ? { draws } : {}),
  }
}

/**
 * The audit row and the league announcement for a regeneration — the pair the mid-season
 * scoring/roster editors write. Never throws: the schedule is already saved.
 */
async function recordScheduleRegeneration(args: {
  leagueId: string
  seasonId: string
  actorUserId: string | null
  fromWeek: number
  throughWeek: number
  created: number
  midSeason: boolean
}): Promise<void> {
  const metadata = {
    seasonId: args.seasonId,
    fromWeek: args.fromWeek,
    throughWeek: args.throughWeek,
    matchupsWritten: args.created,
    midSeason: args.midSeason,
    confirmed: args.midSeason,
  }
  await logAction({
    leagueId: args.leagueId,
    userId: args.actorUserId,
    actionType: 'schedule_regenerated',
    entityType: 'redraft_season',
    entityId: args.seasonId,
    metadata,
  }).catch(() => {})

  await import('@/lib/league-events/publisher')
    .then(({ publishLeagueFanoutEvent }) =>
      publishLeagueFanoutEvent({
        leagueId: args.leagueId,
        eventType: 'settings_changed',
        title: 'Schedule regenerated',
        message: args.midSeason
          ? `The commissioner regenerated the schedule from week ${args.fromWeek}. Weeks that already started are unchanged.`
          : 'The commissioner regenerated the league schedule. Check your upcoming matchups.',
        category: 'league_announcements',
        visibility: 'all_members',
        actorUserId: args.actorUserId,
        meta: metadata,
      }),
    )
    .catch(() => {})
}

export async function advanceNflRedraftScheduleWeek(input: {
  seasonId: string
  action: 'open_week' | 'complete_week' | 'advance_week' | 'lock_schedule'
  week?: number | null
  actorUserId?: string | null
  commissionerOverride?: boolean
}): Promise<
  | { ok: true; seasonId: string; status: string; currentWeek: number; events: ReturnType<typeof buildScheduleRuntimeEvent>[] }
  | { ok: false; code: string; message: string }
> {
  const resolved = await resolveNflRedraftScheduleRuntime({ seasonId: input.seasonId })
  if (!resolved.ok) return { ok: false, code: resolved.reason, message: 'Schedule runtime could not be resolved.' }

  if (resolved.sourceReadOnly) return { ok: false, code: 'IMPORTED_SOURCE_READ_ONLY', message: 'Fantrax controls the scoring calendar for this imported league.' }

  const rosterRuntime = await resolveNflRedraftRosterRuntime({
    leagueId: resolved.state.leagueId,
    scoringWeek: input.week ?? resolved.state.currentWeek,
  }).catch(() => null)

  if (!input.commissionerOverride && resolved.rules.general.sport === 'NFL' &&
      resolved.rules.general.format === 'redraft' && !rosterRuntime?.ok) {
    return { ok: false, code: 'ROSTER_NOT_READY',
      message: 'League rosters could not be verified. Check the saved lineups before advancing.' }
  }

  const transition = planCanonicalScheduleWeekTransition({
    state: resolved.state,
    action: input.action,
    week: input.week,
    actorUserId: input.actorUserId,
    commissionerOverride: input.commissionerOverride,
    draftCompleted: resolved.state.status !== 'setup' && resolved.state.currentWeek > 0,
    rosterReady: rosterRuntime?.ok ? rosterRuntime.coverage.teamsWithPlayers === rosterRuntime.coverage.teams : true,
  })
  if (!transition.ok) {
    if (transition.code === 'ROSTER_NOT_READY' && rosterRuntime?.ok) {
      // The league roster and redraft storage can disagree. Describe both
      // without turning a current bench into a historical starting lineup.
      const { teamsWithPlayers, teams } = rosterRuntime.coverage
      const slots = await prisma.redraftRosterPlayer.findMany({
        where: { roster: { seasonId: input.seasonId }, droppedAt: null },
        select: { rosterId: true, slotType: true },
      }).catch(() => null)
      const detail = slots
        ? ` Redraft has ${slots.length} current players across ${new Set(slots.map(s => s.rosterId)).size} rosters, ${slots.filter(s => s.slotType.toLowerCase() === 'bench').length} benched.`
        : ''
      return { ok: false, code: transition.code,
        message: `League roster records show players for ${teamsWithPlayers} of ${teams} teams.${detail} Check the saved lineup for this week before advancing.` }
    }
    return { ok: false, code: transition.code, message: transition.message }
  }

  await prisma.redraftSeason.update({
    where: { id: input.seasonId },
    data: {
      status: transition.nextStatus,
      currentWeek: transition.currentWeek,
    },
  })

  if (input.action === 'complete_week' || input.action === 'advance_week') {
    await updateStandings(input.seasonId, input.week ?? resolved.state.currentWeek)
  }

  // A new scoring week opened: a league on the weekly priority reset goes back to reverse standings
  // (lib/waiver-wire/weekly-priority-reset.ts — a no-op for rolling, and once per week). After the
  // standings above, so the order reflects the week just finished. Best-effort: the advance stands.
  if ((input.action === 'advance_week' || input.action === 'open_week') && transition.currentWeek > resolved.state.currentWeek) {
    await applyWeeklyWaiverPriorityReset({
      leagueId: resolved.state.leagueId,
      seasonId: input.seasonId,
      week: transition.currentWeek,
    }).catch((error) => {
      console.error('[schedule-runtime] weekly waiver priority reset failed', { seasonId: input.seasonId, error })
    })
    // An odd-team league on the extra matchup fixes this week's leftover-team opponent now, from the
    // week just finished (lib/redraft/oddTeamExtraMatchup.ts — idempotent, a no-op when it is off).
    await assignExtraMatchupForWeek({ seasonId: input.seasonId, week: transition.currentWeek }).catch((error) => {
      console.error('[schedule-runtime] extra matchup assignment failed', { seasonId: input.seasonId, error })
    })
  }

  // The commissioner already made the "regular season is over" call by
  // advancing past the final week (itself gated on every matchup being
  // finalized, above) — auto-generating the bracket here just removes a
  // second, redundant click for the default case. It is not locked, so a
  // commissioner can still `regenerate_bracket` before playoffs actually
  // begin if standings need correcting. Previously this transition fired and
  // nothing downstream ever read it: a season could sit at
  // `regular_season_complete` indefinitely with no bracket until someone
  // remembered to generate one by hand.
  if (transition.nextStatus === 'regular_season_complete' && resolved.state.status !== 'regular_season_complete') {
    try {
      await generateNflRedraftPlayoffRuntimeBracket({
        seasonId: input.seasonId,
        actorUserId: input.actorUserId,
      })
    } catch (error) {
      // A Best Ball league with no playoffs is refused by design: the roller crowns its leader instead.
      if (!(error instanceof Error && error.message === BEST_BALL_NO_PLAYOFFS)) {
        console.error('[schedule-runtime] auto playoff bracket generation failed', {
          seasonId: input.seasonId,
          error,
        })
      }
    }
  }

  if (input.commissionerOverride) {
    transition.events.push(
      buildScheduleRuntimeEvent({
        leagueId: resolved.state.leagueId,
        type: 'commissioner.schedule_override',
        actorUserId: input.actorUserId,
        payload: {
          seasonId: input.seasonId,
          action: input.action,
          week: input.week ?? resolved.state.currentWeek,
        },
      }),
    )
  }

  return {
    ok: true,
    seasonId: input.seasonId,
    status: transition.nextStatus,
    currentWeek: transition.currentWeek,
    events: transition.events,
  }
}

/** `settings.scoring_mode` unset or `points` — the rule `updateStandings` uses for the bye credit. */
function isPointsScoring(settings: unknown): boolean {
  const mode = settings && typeof settings === 'object' ? (settings as Record<string, unknown>).scoring_mode : null
  return mode == null || mode === 'points'
}
