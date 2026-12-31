import { writeDraftSelections } from './writeDraftSelections'
import { isNonplayer } from '@/lib/live-draft-engine/draftInventory'
import { resolveMissingNflPickPlayerId } from '@/lib/draft/resolveMissingPickPlayerId'
import { placeDraftedRookiesOnTaxi, rowsForTaxiPlacement, type DraftedRookieRow } from '@/lib/redraft/offseason/placeDraftedRookiesOnTaxi'
import { DraftBlocker } from '@/lib/live-draft-engine/validateFinalBoard'
import { readGamesPerWeek } from '@/lib/schedule-runtime/gamesPerWeek'
import { createScheduleRowsOnce } from '@/lib/redraft/scheduleWriteLock'
import { sgDraftScoringCalendar } from '@/lib/survivor-guillotine/draftSeason'
import { isZombieLeagueLike } from '@/lib/zombie/isZombieLeagueLike'
import { seasonSetupBlocked } from '@/lib/tournament/seasonNativeContract'
import { seedNullFaabBalances } from '@/lib/waiver-wire/settings-service'
import { reconcileSurvivorDraftPlan } from '@/lib/survivor/reconcileSurvivorDraftPlan'
import { withSurvivorSetupTransaction } from '@/lib/survivor/survivorSetupTransaction'
import { readSurvivorFullSeasonPlan } from '@/lib/survivor/survivorFullSeasonPlan'
import { isNativeTournamentLeague } from '@/lib/bestball/tournamentCalendar'
import { resolveCreatedSeasonWeeks, resolveGuillotineSeasonWeeks } from './createdSeasonLength'
import { seasonHasNoPlayoffs } from './seasonWithoutPlayoffs'
import { maxPlayoffStartWeekFor } from './regularSeasonCap'
import { prisma } from '@/lib/prisma'
import { ANNUAL_C2C_DRAFT } from '@/lib/live-draft-engine/annualC2CDraft'
import { isDraftPickRowEmpty, isDraftPickSkipped } from '@/lib/live-draft-engine/draftPickEmpty'
import { buildRedraftOwnerIdCandidates } from '@/lib/redraft/redraftRosterIdentity'
import { generateSchedule } from '@/lib/redraft/scheduleEngine'
import { loadSeasonRosterDivisions } from '@/lib/league/divisions/loadLeagueDivisions'
import { leagueSportToConfigSport } from '@/lib/redraft/sportKey'
import { tryGetSportConfig } from '@/lib/sportConfig'
import { byeForTeam, resolveTeamByeWeeks } from '@/lib/schedule/teamByeWeeks'
import { getPlatformEvents, EVENT } from '@/lib/events'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { readStartupRookieDraft, STARTUP_ROOKIE_DRAFT_LABEL, STARTUP_VETERAN_DRAFT_LABEL } from '@/lib/draft-defaults/startupRookieDraft'
import { readStartupCollegeDraft, STARTUP_COLLEGE_DRAFT_LABEL, STARTUP_PRO_DRAFT_LABEL, yearlyCollegeDraftSeason } from '@/lib/draft-defaults/startupCollegeDraft'
import { isBigBrotherLeagueLike } from '@/lib/big-brother/isBigBrotherLeagueLike'
import { getGuillotineConfig, isGuillotineLeague } from '@/lib/guillotine/GuillotineLeagueConfig'
import { resolveSeasonStartWeek } from '@/lib/redraft/seasonStartWeek'
import { STANDARD_WEEKLY_SEASON_FORMATS } from '@/lib/season-week/standardSeasonScope'
import { afterDynastyNewSeasonActivated } from '@/lib/redraft/offseason/dynastyRolloverHousekeeping'
import { moveLinksFromFinishedSeason } from '@/lib/league-runtime/seasonRosterLink'
import { reconcileRosterRedraftLinks } from '@/lib/league-runtime/reconcileRosterRedraftLinks'
import { isExtraTeamOwnerKey } from '@/lib/league/rosterManager'
import { matchStarterSlots } from '@/lib/redraft/nativeDraftRosterTemplate'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'
import { allowedPositionsForSlot } from '@/lib/redraft/lineupValidation'
import { relabelSeasonStarters } from '@/lib/redraft/relabelStarters'

export type RedraftDraftFinalizationSummary = {
  skipped: boolean
  reason?: string
  seasonId?: string
  redraftRostersCreated: number
  redraftPlayersCreated: number
  redraftPlayersAlreadyPresent: number
  skippedPicks: number
}

const EMPTY_SUMMARY: RedraftDraftFinalizationSummary = {
  skipped: true,
  redraftRostersCreated: 0,
  redraftPlayersCreated: 0,
  redraftPlayersAlreadyPresent: 0,
  skippedPicks: 0,
}

type DraftPickForRedraftSync = {
  assetType?: string | null
  id: string
  overall: number
  round: number
  rosterId: string
  playerId: string | null
  playerName: string
  position: string
  team: string | null
  byeWeek: number | null
  pickMetadata?: unknown | null
}

function currentSeasonYear(): number {
  return new Date().getFullYear()
}

function objectRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function stablePlayerId(sessionId: string, pick: DraftPickForRedraftSync): string {
  const raw = String(pick.playerId ?? '').trim()
  if (raw) return raw

  const normalizedName = pick.playerName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)

  const normalizedPosition = pick.position
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 24)

  return `draft:${sessionId}:${pick.overall}:${normalizedName || 'player'}:${normalizedPosition || 'pos'}`
}

function textMatchesPick(value: unknown, pick: DraftPickForRedraftSync): boolean {
  if (typeof value !== 'string') return false
  const v = value.trim().toLowerCase()
  if (!v) return false

  const playerId = String(pick.playerId ?? '').trim().toLowerCase()
  const playerName = pick.playerName.trim().toLowerCase()

  return Boolean(
    (playerId && v === playerId) ||
    (playerName && v === playerName),
  )
}

function objectMatchesPick(value: unknown, pick: DraftPickForRedraftSync): boolean {
  const obj = objectRecord(value)
  if (!Object.keys(obj).length) return false

  const playerId = String(pick.playerId ?? '').trim().toLowerCase()
  const playerName = pick.playerName.trim().toLowerCase()

  const candidates = [
    obj.playerId,
    obj.player_id,
    obj.id,
    obj.playerName,
    obj.player_name,
    obj.name,
  ]
    .map((v) => String(v ?? '').trim().toLowerCase())
    .filter(Boolean)

  return candidates.some((candidate) => {
    return Boolean(
      (playerId && candidate === playerId) ||
      (playerName && candidate === playerName),
    )
  })
}

function normalizeSlotType(sectionName: string, pick: DraftPickForRedraftSync): string {
  const s = sectionName.trim().toLowerCase()
  if (!s) return 'bench'
  if (s === 'starters' || s === 'starter') return pick.position || 'starter'
  if (s === 'lineup') return pick.position || 'starter'
  if (s === 'bench' || s === 'bn') return 'bench'
  if (s === 'reserve') return 'bench'
  if (s === 'taxi') return 'taxi'
  if (s === 'ir') return 'ir'
  if (s === 'devy') return 'devy'
  return s
}

function inferSlotTypeFromGenericRosterPlayerData(
  playerData: unknown,
  pick: DraftPickForRedraftSync,
): string {
  const data = objectRecord(playerData)

  const starters = data.starters
  if (Array.isArray(starters) && starters.some((entry) => textMatchesPick(entry, pick) || objectMatchesPick(entry, pick))) {
    return pick.position || 'starter'
  }

  const lineupSections = objectRecord(data.lineup_sections ?? data.lineupSections)
  for (const [sectionName, sectionValue] of Object.entries(lineupSections)) {
    if (!Array.isArray(sectionValue)) continue
    if (sectionValue.some((entry) => textMatchesPick(entry, pick) || objectMatchesPick(entry, pick))) {
      return normalizeSlotType(sectionName, pick)
    }
  }

  return 'bench'
}

export async function ensureRedraftSeason(leagueId: string, deferActivation = false) {
  const existing = await prisma.redraftSeason.findFirst({
    where: { leagueId },
    orderBy: [{ createdAt: 'desc' }, { season: 'desc' }],
  })
  if (existing) return { season: existing, created: false }

  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: {
      id: true,
      sport: true,
      season: true,
      medianGame: true,
      playoffStartWeek: true,
      playoffTeams: true,
      playoffWeeksPerRound: true,
      leagueType: true,
      leagueVariant: true,
      dynastyConfig: { select: { regularSeasonWeeks: true } },
      bbContestId: true,
      bestBallMode: true,
      settings: true,
    },
  })
  if (!league) throw new Error('League not found')

  const sportKey = leagueSportToConfigSport(String(league.sport ?? 'NFL'))
  const cfg = tryGetSportConfig(sportKey)
  const seasonYear = Number(league.season ?? currentSeasonYear()) || currentSeasonYear()
  // A guillotine league runs until its last chop and has no playoffs. The sport default (NBA 22)
  // would end the season before a week-24 final chop and open playoffs mid-elimination.
  const guillotine = (await isGuillotineLeague(leagueId).catch(() => false))
    ? await getGuillotineConfig(leagueId).catch(() => null)
    : null
  const createdWeeks = resolveCreatedSeasonWeeks(league, cfg?.defaultSeasonWeeks ?? 17)
  const combined = league.leagueVariant === 'survivor_guillotine'
    ? sgDraftScoringCalendar((await prisma.survivorGuillotineLeague.findUniqueOrThrow({ where: { leagueId }, select: { config: true } })).config)
    : null
  const totalWeeks = combined?.totalWeeks ?? (guillotine ? resolveGuillotineSeasonWeeks(guillotine.eliminationEndWeek, createdWeeks) : createdWeeks)
  // The commissioner's playoff start week, when it fits the season; the sport default otherwise.
  // A divisions-tournament conference league has no league playoffs: its bracket weeks are regular
  // weeks the tournament scores (lib/tournament/divisions/conferenceSeasonPlan.ts).
  // It used to be the sport default always, while the bracket read the league setting — so the
  // regular season and the playoffs could overlap or leave a gap.
  const leaguePlayoffStart = Number(league.playoffStartWeek)
  const playoffStartCap = maxPlayoffStartWeekFor(league)
  const playoffStartWeek = combined || guillotine || seasonHasNoPlayoffs(league) ? totalWeeks + 1 :
    Number.isInteger(leaguePlayoffStart) && leaguePlayoffStart >= 2 && leaguePlayoffStart <= totalWeeks &&
    // A redraft or keeper regular season is at most 24 weeks (lib/redraft/regularSeasonCap.ts).
    (playoffStartCap == null || leaguePlayoffStart <= playoffStartCap)
      ? leaguePlayoffStart
      : Math.min(cfg?.defaultPlayoffStartWeek ?? 15, playoffStartCap ?? Infinity)

  const season = await prisma.redraftSeason.create({
    data: {
      leagueId,
      sport: sportKey,
      season: seasonYear,
      /*
       * A Guilly season is scored by how many teams are left, and its teams do not exist yet: the sync
       * below writes them one at a time. Created `active`, a score-sync tick in between read a season
       * with no team or one team as already won, and counted its starting field short. `setup` keeps the
       * scoring jobs off it until the sync has written every team and activates it.
       */
      status: deferActivation || (guillotine && !combined) ? 'setup' : 'active',
      totalWeeks,
      playoffStartWeek,
      currentWeek: readSurvivorFullSeasonPlan(league.settings)?.startWeek ?? 1,
      medianGame: Boolean(league.medianGame ?? false),
    },
  })

  return { season, created: true }
}

/** Every `rosterId` a draft board's slot order names. The column is free-form JSON, so anything else is skipped. */
function slotOrderRosterIds(slotOrder: unknown): string[] {
  if (!Array.isArray(slotOrder)) return []
  return slotOrder.flatMap((entry) => {
    const id = entry && typeof entry === 'object' ? (entry as { rosterId?: unknown }).rosterId : null
    return typeof id === 'string' && id.trim() ? [id.trim()] : []
  })
}

async function ensureRedraftRosterForGenericRoster(params: {
  seasonId: string
  leagueId: string
  genericRosterId: string
  /** Create the season roster when it is missing and otherwise leave the one that is there exactly as it is. */
  createOnly?: boolean
}) {
  const genericRoster = await prisma.roster.findFirst({
    where: { id: params.genericRosterId, leagueId: params.leagueId },
    select: {
      id: true,
      redraftRosterId: true,
      platformUserId: true,
      managerUserId: true,
      playerData: true,
      faabRemaining: true,
      waiverPriority: true,
    },
  })

  if (!genericRoster) return { redraftRoster: null, created: false, genericRoster: null }

  const teamSelect = { ownerName: true, teamName: true, avatarUrl: true, claimedByUserId: true, platformUserId: true } as const
  // The team that IS this roster first: a manager who runs two teams has claimed both, so a match on
  // who claimed it could hand this roster the other team's name and face.
  const team =
    (await prisma.leagueTeam.findFirst({
      where: { leagueId: params.leagueId, externalId: genericRoster.id },
      select: teamSelect,
    })) ??
    (await prisma.leagueTeam.findFirst({
      where: {
        leagueId: params.leagueId,
        OR: [
          { platformUserId: genericRoster.platformUserId },
          { claimedByUserId: genericRoster.platformUserId },
        ],
      },
      select: teamSelect,
    }))

  /*
   * 🛑 A MANAGER'S SECOND TEAM IS ITS OWN SEASON TEAM. Found on a 36-team walkthrough (2026-11-19):
   * the season came out with 35 teams, one of them holding 26 players. A further team run by the same
   * manager is keyed by a key of its own (lib/league/rosterManager.ts), but the season row was looked
   * up and written under the manager's user id, which is the FIRST team's key, and
   * `(seasonId, ownerId)` is unique: both teams landed on one row. Such a team keeps its own key as
   * the season owner and names its manager beside it, exactly as `assignLeagueSeat` writes it.
   */
  const extraTeam = isExtraTeamOwnerKey(genericRoster.platformUserId)
  const ownerId = extraTeam
    ? genericRoster.platformUserId
    : String(team?.claimedByUserId ?? team?.platformUserId ?? genericRoster.platformUserId ?? '').trim() ||
      `roster:${genericRoster.id}`
  const managerUserId = extraTeam ? genericRoster.managerUserId ?? team?.claimedByUserId ?? null : null

  const ownerIdCandidates = extraTeam
    ? [ownerId]
    : buildRedraftOwnerIdCandidates({
        preferredOwnerId: ownerId,
        claimedByUserId: team?.claimedByUserId,
        teamPlatformUserId: team?.platformUserId,
        genericRosterPlatformUserId: genericRoster.platformUserId,
        genericRosterId: genericRoster.id,
      })

  const existing = await prisma.redraftRoster.findFirst({
    where: {
      seasonId: params.seasonId,
      ownerId: { in: ownerIdCandidates },
    },
  })

  if (existing) {
    if (params.createOnly) return { redraftRoster: existing, created: false, genericRoster }
    if (existing.ownerId !== ownerId) {
      const conflict = await prisma.redraftRoster.findFirst({
        where: {
          seasonId: params.seasonId,
          ownerId,
          NOT: { id: existing.id },
        },
        select: { id: true },
      })

      if (!conflict) {
        const repaired = await prisma.redraftRoster.update({
          where: { id: existing.id },
          data: {
            ownerId,
            ownerName: team?.ownerName ?? existing.ownerName,
            teamName: team?.teamName ?? team?.ownerName ?? existing.teamName,
            avatarUrl: team?.avatarUrl ?? existing.avatarUrl,
            faabBalance: existing.faabBalance ?? genericRoster.faabRemaining,
            waiverPriority: existing.waiverPriority ?? genericRoster.waiverPriority,
          },
        })
        return { redraftRoster: repaired, created: false, genericRoster }
      }
    }

    const refreshed = await prisma.redraftRoster.update({
      where: { id: existing.id },
      data: {
        ownerName: team?.ownerName ?? existing.ownerName,
        teamName: team?.teamName ?? team?.ownerName ?? existing.teamName,
        avatarUrl: team?.avatarUrl ?? existing.avatarUrl,
        faabBalance: existing.faabBalance ?? genericRoster.faabRemaining,
        waiverPriority: existing.waiverPriority ?? genericRoster.waiverPriority,
      },
    })
    return { redraftRoster: refreshed, created: false, genericRoster }
  }

  const redraftRoster = await prisma.redraftRoster.create({
    data: {
      seasonId: params.seasonId,
      leagueId: params.leagueId,
      ownerId,
      ...(managerUserId ? { managerUserId } : {}),
      ownerName: team?.ownerName ?? `Team ${genericRoster.id.slice(0, 6)}`,
      teamName: team?.teamName ?? team?.ownerName ?? `Team ${genericRoster.id.slice(0, 6)}`,
      avatarUrl: team?.avatarUrl ?? null,
      faabBalance: genericRoster.faabRemaining ?? 100,
      waiverPriority: genericRoster.waiverPriority ?? 0,
    },
  })

  return { redraftRoster, created: true, genericRoster }
}

/**
 * The week a FRESH season (no matchups yet) starts on: its sport's next unplayed week for a
 * standard weekly format or zombie, else 1. See lib/redraft/seasonStartWeek.ts.
 *
 * 🛑 ZOMBIE WAS PINNED TO WEEK 1, SO A LEAGUE DRAFTED MID-SEASON NEVER LEFT IT. Its schedule began at
 * week 1 — weeks already played before anyone drafted — and the finalizer looks back only a few
 * weeks, so week 1 never sealed, the zombie week never resolved, and the league sat at week 1 for
 * good. Zombie plays a head-to-head schedule like the standard formats, so it starts the same way.
 * It is deliberately NOT added to `STANDARD_WEEKLY_SEASON_FORMATS`: that set also hands a league to
 * the round-robin roller and playoff runtime, which would fight zombie's own week engine.
 */
export async function resolveStartWeekForFreshSeason(
  leagueId: string,
  season: { id: string; sport: string; season: number; totalWeeks: number; playoffStartWeek: number },
): Promise<number> {
  if ((await prisma.redraftMatchup.count({ where: { seasonId: season.id } })) > 0) return 1
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { leagueType: true, bbContestId: true, bestBallMode: true, settings: true },
  })
  const survivorPlan = readSurvivorFullSeasonPlan(league?.settings)
  if (survivorPlan) return survivorPlan.startWeek
  const format = String(league?.leagueType ?? 'redraft').trim().toLowerCase() || 'redraft'
  const startsOnCurrentWeek = STANDARD_WEEKLY_SEASON_FORMATS.has(format) || format === 'zombie'
  if (!startsOnCurrentWeek || isNativeTournamentLeague(league)) return 1
  const regularSeasonEnd = Math.min(season.totalWeeks, Math.max(1, season.playoffStartWeek - 1))
  const start = await resolveSeasonStartWeek({ sport: season.sport, seasonYear: season.season, regularSeasonEnd })
  if (start.startWeek > 1) {
    console.info('[syncCompletedDraftToRedraftSeason] late start', { leagueId, seasonId: season.id, ...start })
  }
  return start.startWeek
}

export async function ensureScheduleForNewSeason(params: {
  seasonId: string
  leagueId: string
  sport: string
  totalWeeks: number
  playoffStartWeek: number
  medianGame: boolean
  /** The first regular-season week to schedule (a season drafted mid-season). Default 1. */
  startWeek?: number
}) {
  const existingScheduleCount = await prisma.redraftMatchup.count({
    where: { seasonId: params.seasonId },
  })
  if (existingScheduleCount > 0) return

  /*
   * A guillotine league has no opponents: every surviving team plays the chop line, scored by
   * `runNativeGuillotineWeek`. A head-to-head schedule would pair survivors with teams that have
   * been chopped and emptied, and those matchups could never go final.
   */
  if (await isGuillotineLeague(params.leagueId).catch(() => false)) return
  const format = await prisma.league.findUnique({ where: { id: params.leagueId }, select: { survivorMode: true, leagueType: true, leagueVariant: true } })
  // Big Brother has no opponents either: every team left plays the same week for Head of Household.
  if (format?.survivorMode || isBigBrotherLeagueLike(format)) return

  // RedraftRoster has no createdAt column; order by id (cuid, roughly
  // creation-ordered) for a deterministic, schema-valid roster sequence so the
  // round-robin schedule is reproducible across runs.
  const rosters = await prisma.redraftRoster.findMany({
    where: { seasonId: params.seasonId },
    select: { id: true, ownerId: true },
    orderBy: { id: 'asc' },
  })

  if (rosters.length < 2) return
  // The commissioner's divisions (best-effort: a failed read schedules without them, as before).
  const divisions = await loadSeasonRosterDivisions(params.leagueId, rosters)
  const scheduleLeague = await prisma.league.findUnique({ where: { id: params.leagueId }, select: { settings: true } }).catch(() => null)

  /*
   * A late start schedules only the weeks left: a full round-robin generated for that many weeks and
   * numbered from `startWeek`, so the rotation begins fresh rather than mid-cycle.
   */
  const regularEnd = Math.min(params.totalWeeks, Math.max(1, params.playoffStartWeek - 1))
  const startWeek = Math.min(Math.max(1, Math.floor(params.startWeek ?? 1)), regularEnd)
  const weeksLeft = regularEnd - startWeek + 1
  const slots = generateSchedule(
    rosters,
    startWeek > 1 ? weeksLeft : params.totalWeeks,
    startWeek > 1 ? weeksLeft + 1 : params.playoffStartWeek,
    params.sport,
    {
      medianGame: params.medianGame,
      divisionByRoster: divisions?.byRoster ?? null,
      divisionRivalsTwice: divisions?.rivalsTwice === true,
      gamesPerWeek: readGamesPerWeek(scheduleLeague?.settings),
    },
  ).map((slot) => ({ ...slot, week: slot.week + startWeek - 1 }))

  const rows = slots
    .filter((slot) => slot.type !== 'median')
    .map((slot) => ({
      seasonId: params.seasonId,
      leagueId: params.leagueId,
      week: slot.week,
      type: 'regular',
      homeRosterId: slot.home,
      awayRosterId: slot.away,
      isMedianMatchup: false,
    }))

  // Re-checked under a per-season lock: two draft syncs racing used to write the schedule twice.
  await createScheduleRowsOnce({
    seasonId: params.seasonId,
    alreadyWritten: async (tx) => (await tx.redraftMatchup.count({ where: { seasonId: params.seasonId } })) > 0,
    rows,
  })
}

/**
 * Bridges the completed canonical DraftSession into redraft season tables.
 *
 * The live draft room already persists DraftPick rows and generic Roster.playerData.
 * Redraft tabs, waivers, trades, scoring, and lineup APIs read RedraftSeason /
 * RedraftRoster / RedraftRosterPlayer. This service keeps those systems aligned.
 *
 * Idempotent: safe to run after draft completion, from post-draft summary reads,
 * or by repair jobs. It does not duplicate active RedraftRosterPlayer rows.
 */
export async function syncCompletedDraftToRedraftSeason(
  leagueId: string,
  job?: { sessionId: string; seats: string[]; seasonId?: string; attempt: number },
  /**
   * `boardOnly`: put this finished draft's players on their teams and stop. The season stays in setup, because another
   * draft has opened that it waits for (lib/draft-defaults/followUpBoard.ts).
   */
  options: { boardOnly?: string } = {},
): Promise<RedraftDraftFinalizationSummary> {
  const { boardOnly } = options
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { id: true, survivorMode: true, settings: true, leagueVariant: true, sport: true },
  })

  if (!league) return { ...EMPTY_SUMMARY, reason: 'league_not_found' }
  if (seasonSetupBlocked(league.settings)) return { ...EMPTY_SUMMARY, reason: 'season_tournament_managed' }

  // A FAAB league's teams carry its budget into the season. Without this, a roster that was never
  // seeded entered the season with the hardcoded 100 below instead of the commissioner's budget.


  /*
   * 🛑 THIS GATE READ `leagueType === 'redraft' || isDynasty === false`, WHICH IS NOT A
   * STATEMENT ABOUT REDRAFT — IT IS "EVERYTHING EXCEPT DYNASTY", AND DYNASTY WAS EXCLUDED BY
   * ITS NAME RATHER THAN FOR A REASON.
   *
   * `RedraftSeason` is the generic season shell every format hangs off, not a redraft-only
   * table: guillotine reaches this exact sync and `ensureGuillotineSeason` builds on the
   * `RedraftSeason` it produces, saying so in its own header. Tournament, survivor, zombie,
   * salary-cap and keeper all pass through the second arm the same way. Dynasty was the only
   * format the gate turned away, so a dynasty league finished its draft and got no season, no
   * rosters and no schedule — nothing to score, and nothing said why.
   *
   * ⚠ AND THE BODY BELOW HAS NOTHING REDRAFT-SPECIFIC IN IT. It walks the completed picks,
   * ensures a roster per generic roster, and adds players that are not already active.
   *
   * ⚠ A ROOKIE DRAFT IN YEAR TWO IS SAFE FOR THE SAME REASON, AND THIS WAS CHECKED RATHER
   * THAN ASSUMED: `ensureRedraftSeason` reuses the league's most recent season instead of
   * creating a second, and each player is skipped when an undropped row already exists. So a
   * rookie draft ADDS to the standing rosters; it cannot replace the veterans with a
   * rookies-only roster, which is the failure that would justify excluding dynasty.
   *
   * ⚠ WHAT IS STILL NOT SOLVED, STATED SO IT IS NOT MISTAKEN FOR SOLVED: carrying rosters
   * ACROSS seasons. That is the keeper/carryover engine's job and no native dynasty league
   * has reached a second year — production holds 165 dynasty leagues and every one is an
   * import whose season came from materialization, never from this path.
   *
   * ⚠ NO REPLACEMENT GATE IS ADDED, DELIBERATELY. Every other format already passed, so any
   * new exclusion written here would be removing something that works today on no evidence —
   * `not_redraft_league` therefore stays in the result type and is no longer produced.
   */

  const session = await prisma.draftSession.findFirst({
    where: { leagueId, ...(boardOnly ? { id: boardOnly } : {}) },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    include: {
      finalization: true,
      picks: { orderBy: { overall: 'asc' } },
    },
  })

  if (!session) return { ...EMPTY_SUMMARY, reason: 'draft_session_not_found' }
  if (session.status !== 'completed') return { ...EMPTY_SUMMARY, reason: 'draft_not_completed' }

  if (session.sleeperDraftId || session.sessionKind === 'mock' || (session.finalization && !job) ||
      (job && (session.id !== job.sessionId || session.finalization?.attempt !== job.attempt ||
        session.finalization.state !== 'processing'))) throw new DraftBlocker('authority')
  await seedNullFaabBalances(leagueId)
  // A split startup has two boards and one season. Only the rookie draft immediately
  // following the startup veterans can include that veteran board in this season.
  //
  // The same holds for a Devy / C2C startup, whose pro draft opens a college draft: the college board is the
  // newest session when the season is built, so without this the season held the college picks and none of
  // the pro ones (found by __tests__/devy/nba-devy-draft-db.test.ts: 40 college players, 0 of 168 pros).
  const afterVeterans = session.draftModeLabel === STARTUP_ROOKIE_DRAFT_LABEL && readStartupRookieDraft(league.settings)?.status === 'open'
  const afterPros = String(session.draftModeLabel ?? '').toLowerCase() === STARTUP_COLLEGE_DRAFT_LABEL && readStartupCollegeDraft(league.settings)?.status === 'open'
  // A yearly devy draft follows the rookie draft, whose players joined their teams when it ended. That board is read
  // again only for a rookie who was missed then.
  const afterRookies = yearlyCollegeDraftSeason(session) !== null
  const previousDraft = afterVeterans || afterPros || afterRookies
    ? await prisma.draftSession.findFirst({
        where: {
          leagueId,
          OR: [
            { createdAt: { lt: session.createdAt } },
            { createdAt: session.createdAt, id: { lt: session.id } },
          ],
        },
        orderBy: CURRENT_DRAFT_SESSION_ORDER,
        include: { picks: { orderBy: { overall: 'asc' } } },
      })
    : null
  const firstBoardLabel = afterVeterans ? STARTUP_VETERAN_DRAFT_LABEL : afterRookies ? STARTUP_ROOKIE_DRAFT_LABEL : afterPros ? STARTUP_PRO_DRAFT_LABEL : null
  const veteranDraft = previousDraft?.status === 'completed' && firstBoardLabel != null && String(previousDraft.draftModeLabel ?? '').toLowerCase() === firstBoardLabel
    ? previousDraft
    : null
  const completedBoards = veteranDraft ? [veteranDraft, session] : [session]

  if (league.survivorMode) await withSurvivorSetupTransaction(leagueId, db => reconcileSurvivorDraftPlan(db, leagueId, session.id))
  const { season } = await ensureRedraftSeason(leagueId, Boolean(job))
  if (job) {
    if (job.seasonId && job.seasonId !== season.id) throw new DraftBlocker('season_changed')
    await prisma.draftFinalization.update({
      where: { sessionId: job.sessionId, attempt: job.attempt, state: 'processing' }, data: { seasonId: season.id },
    })
  }

  // A rookie draft fills the league's NEXT season while its teams still point at the finished one. They move first:
  // the mapping below refuses a team that is linked to any other season.
  await moveLinksFromFinishedSeason(leagueId, season.id).catch((err) => {
    if (job) throw err
    console.warn('[syncCompletedDraftToRedraftSeason] teams not moved into the new season', {
      leagueId,
      seasonId: season.id,
      error: err instanceof Error ? err.message : String(err),
    })
  })

  /*
   * 🛑 THE PICK'S OWN `byeWeek` IS NOT A SOURCE, IT IS PASSTHROUGH. `PickSubmissionService` writes
   * whatever `input.byeWeek` the caller sent; nothing looks one up. Measured on production
   * 2026-09-05: of 5,652 draft picks, TWO carried a bye — and both disagreed with the schedule
   * (ATL said 5 against a derived 11, PHI said 9 against a derived 10). Both were unmatched picks
   * in a manual draft, carrying a synthetic `draft:<session>:<n>:<slug>:<pos>` player id, so the
   * team and the week came in as free text.
   *
   * So the schedule leads and the pick is the fallback, which is the opposite order to the
   * materializer's. There the per-player source is a real product view that survives a mid-season
   * trade; here it is unvalidated input with a 0-for-2 record.
   *
   * ⚠ THE LEAGUE'S SPORT, NOT `season.sport`. `season.sport` is the CONFIG key —
   * `leagueSportToConfigSport` maps NCAAF to "NCAAFB" — and `SportsGame.sport` stores "NCAAF".
   * Passing the config key would silently match nothing for the one NCAAF league on file.
   */
  const leagueForBye = await prisma.league
    .findUnique({ where: { id: leagueId }, select: { sport: true } })
    .catch(() => null)
  const byeByTeam = await resolveTeamByeWeeks(
    String(leagueForBye?.sport ?? 'NFL'),
    season.season,
  )

  let redraftRostersCreated = 0
  let redraftPlayersCreated = 0
  let redraftPlayersAlreadyPresent = 0
  let skippedPicks = 0
  // Rows this run created on the bench, in pick order: a rookie draft's go to the taxi squad below.
  const draftedBenchRows: DraftedRookieRow[] = []

  const redraftRosterByGenericRosterId = new Map<string, Awaited<ReturnType<typeof ensureRedraftRosterForGenericRoster>>>()
  const survivorSlotsByPick = new Map<string, string>()
  if (league.leagueVariant === 'survivor_guillotine') {
    const sport = String(league.sport ?? 'NFL')
    const config = resolveRedraftRosterConfig(sport, league.settings)
    const slots = [...config.starterCapacities].flatMap(([slotName, count]) =>
      Array.from({ length: count }, () => ({ slotName, allowedPositions: allowedPositionsForSlot(sport, slotName) })))
    const groups = new Map<string, DraftPickForRedraftSync[]>()
    for (const pick of session.picks as DraftPickForRedraftSync[]) {
      if (isDraftPickSkipped(pick) || isDraftPickRowEmpty({ playerName: pick.playerName, position: pick.position, pickMetadata: pick.pickMetadata ?? null })) continue
      groups.set(pick.rosterId, [...(groups.get(pick.rosterId) ?? []), pick])
    }
    for (const picks of groups.values()) {
      const matching = matchStarterSlots(picks.map(pick => pick.position), slots)
      picks.forEach((pick, index) => survivorSlotsByPick.set(pick.id, matching[index] == null ? 'bench' : slots[matching[index]!].slotName))
    }
  }

  if (job) {
    for (const id of job.seats) {
      const mapping = await ensureRedraftRosterForGenericRoster({ seasonId: season.id, leagueId, genericRosterId: id })
      if (!mapping.redraftRoster || !mapping.genericRoster) throw new DraftBlocker('mapping', id)
      if (mapping.genericRoster.redraftRosterId && mapping.genericRoster.redraftRosterId !== mapping.redraftRoster.id) {
        throw new DraftBlocker('mapping', id)
      }
      if (mapping.created) redraftRostersCreated++
      redraftRosterByGenericRosterId.set(id, mapping)
    }
    if (new Set([...redraftRosterByGenericRosterId.values()].map(m => m.redraftRoster?.id)).size !== job.seats.length) {
      throw new DraftBlocker('mapping')
    }
  }
  const picksToSync = completedBoards.flatMap((board) => board.picks.map((pick) => ({ draftId: board.id, pick })))
  const batched = job && completedBoards.length === 1 && (session.playerCopies ?? 1) === 1
  const selections: Parameters<typeof writeDraftSelections>[2] = []
  for (const { draftId, pick } of picksToSync) {
    if (isNonplayer(pick) || pick.assetType === 'devy_pick' || pick.assetType === 'c2c_college') continue
    if (
      (session.draftModeLabel === ANNUAL_C2C_DRAFT && pick.assetType === 'c2c_college') ||
      isDraftPickSkipped(pick) ||
      isDraftPickRowEmpty({
        playerName: pick.playerName,
        position: pick.position,
        pickMetadata: pick.pickMetadata ?? null,
      })
    ) {
      skippedPicks += 1
      continue
    }

    let mapping = redraftRosterByGenericRosterId.get(pick.rosterId)
    if (!mapping) {
      mapping = await ensureRedraftRosterForGenericRoster({
        seasonId: season.id,
        leagueId,
        genericRosterId: pick.rosterId,
      })
      redraftRosterByGenericRosterId.set(pick.rosterId, mapping)
      if (mapping.created) redraftRostersCreated += 1
    }

    if (!mapping.redraftRoster) {
      skippedPicks += 1
      continue
    }

    // Survivor idols are bound to DraftPick.rosterId (the generic roster). Trades and
    // waivers move RedraftRosterPlayer rows, so retain an unambiguous bridge.
    if (league.survivorMode && mapping.genericRoster) {
      const linkedId = mapping.genericRoster.redraftRosterId
      if (linkedId && linkedId !== mapping.redraftRoster.id) {
        throw new Error(`Survivor draft roster ${pick.rosterId} is linked to a different season roster`)
      }
      if (!linkedId) {
        const linked = await prisma.roster.updateMany({
          where: { id: pick.rosterId, leagueId, redraftRosterId: null },
          data: { redraftRosterId: mapping.redraftRoster.id },
        })
        if (linked.count !== 1) {
          const current = await prisma.roster.findUnique({ where: { id: pick.rosterId }, select: { redraftRosterId: true } })
          if (current?.redraftRosterId !== mapping.redraftRoster.id) {
            throw new Error(`Survivor draft roster ${pick.rosterId} changed its season link during finalization`)
          }
        }
        mapping.genericRoster.redraftRosterId = mapping.redraftRoster.id
      }
    }

    // A pick saved with no player id is looked up before it gets a made-up one: a made-up id matches
    // no stat row, so the player would never score (lib/draft/resolveMissingPickPlayerId.ts).
    const registryId = String(pick.playerId ?? '').trim()
      ? null
      : await resolveMissingNflPickPlayerId({ sport: season.sport || String(session.sportType ?? ''), playerName: pick.playerName, position: pick.position })
    const playerId = registryId ?? stablePlayerId(draftId, pick)

    /*
     * 🛑 A REPLAY MUST NOT RESURRECT A DRAFTED PLAYER WHO WAS LATER DROPPED OR TRADED — IN ANY FORMAT.
     * Any row for this pick on this season roster, active OR dropped, means the pick was already
     * materialized; a dropped one means a roster move happened after it. This replay runs on every
     * post-draft artifact pass (roster and draft-room requests, the draft-room poll), so a filter on
     * `droppedAt: null` re-created the player every time someone opened the league.
     *
     * Measured 2026-11-22, Zombie Chimmy Test (NFL redraft): Kyren Williams dropped for Bhayshul
     * Tuten at 21:02:55, back on the roster as "drafted" at 21:08:36 — the second the next pass ran.
     * `33e4a268e` had fixed exactly this for Survivor Guillotine only; the rule was never format-specific.
     *
     * ⚠ AND A TRADE LEAVES NO ROW BEHIND: it MOVES the row to the receiving roster (applyRedraftRosterMoves,
     * tradeSettlement), so the drafting roster has nothing to find. A player active anywhere in this
     * season is already placed, and re-creating him here puts one player on two teams.
     */
    const slotType = survivorSlotsByPick.get(pick.id) ?? inferSlotTypeFromGenericRosterPlayerData(mapping.genericRoster?.playerData ?? null, pick)

    /*
     * 🛑 THE CHECK AND THE CREATE ARE ONE STEP, BEHIND A LOCK ON (SEASON, PLAYER) (2026-11-29).
     * This replay runs on every post-draft artifact pass, so the moment a draft completes several
     * requests run it at once. Each read "not placed", each created, and nothing in the schema stops
     * it — `redraft_roster_players` has no unique key. Measured in production on The Ciege NBA
     * Redraft: 74 of 144 drafted players live two or three times on the same roster, each copy
     * 0-4 ms apart, and `relabelSeasonStarters` then labelled the copies differently (C vs UTIL).
     *
     * The lock is on the SEASON, not the roster, because the check above is season-wide: a player
     * active on any roster this season is already placed. It is transaction-scoped
     * (`pg_advisory_xact_lock`), so it is released on commit and is safe with a pooled connection,
     * and it serializes only writers of the same player in the same season.
     */
    const rosterId = mapping.redraftRoster.id
    const selection = {
      rosterId,
      playerId,
      playerName: pick.playerName,
      position: pick.position || 'UNK',
      team: pick.team ?? null,
      sport: season.sport || String(session.sportType ?? 'NFL'),
      slotType,
      byeWeek: byeForTeam(byeByTeam, pick.team) ?? pick.byeWeek ?? null,
      acquisitionType: 'drafted',
    }
    if (batched) {
      selections.push(selection)
      continue
    }
    const createdRow = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${season.id}), hashtext(${playerId}))`
      if (job) {
        await tx.draftFinalization.update({
          where: { sessionId: job.sessionId, attempt: job.attempt, step: 'season', state: 'processing' },
          data: { nextAttempt: new Date(Date.now() + 300_000) },
        })
      }
      const copies = session.playerCopies ?? 1
      if (copies > 1 && await tx.redraftRosterPlayer.count({
        where: { playerId, droppedAt: null, roster: { seasonId: season.id }, rosterId: { not: rosterId } },
      }) >= copies) throw new DraftBlocker('inventory', pick.rosterId)
      const existingActive =
        (await tx.redraftRosterPlayer.findFirst({
          where: { rosterId, playerId },
          select: { id: true },
        })) ??
        (copies === 1 && await tx.redraftRosterPlayer.findFirst({
          where: { playerId, droppedAt: null, roster: { seasonId: season.id } },
          select: { id: true },
        }))
      if (existingActive) return null
      // Weeks can pass between a rookie draft and the devy draft after it. A rookie traded or dropped since has a row in
      // this season already, on whichever team moved him: he is not his drafting team's player again.
      if (afterRookies && draftId !== session.id && await tx.redraftRosterPlayer.findFirst({
        where: { playerId, roster: { seasonId: season.id } },
        select: { id: true },
      })) return null
      return tx.redraftRosterPlayer.create({
        data: selection,
      })
    })

    if (!createdRow) {
      redraftPlayersAlreadyPresent += 1
      continue
    }
    redraftPlayersCreated += 1
    if ((draftId === session.id || afterRookies) && slotType === 'bench' && createdRow.id) {
      draftedBenchRows.push({ rowId: createdRow.id, rosterId, playerId })
    }
  }

  if (job && selections.length) {
    const created = await writeDraftSelections(season.id, job, selections)
    redraftPlayersCreated += created.length
    redraftPlayersAlreadyPresent += selections.length - created.length
    for (const row of created) {
      if (row.slotType === 'bench') draftedBenchRows.push({ rowId: row.id, rosterId: row.rosterId, playerId: row.playerId })
    }
  }

  /*
   * 🛑 A TEAM THAT DRAFTED NOBODY IS STILL A TEAM IN THE SEASON (2026-12-15). The loop above makes a season
   * roster only for a team that appears in a pick with a player in it. A skipped pick fills the board
   * (draftPickEmpty.ts), so a draft can complete with a team whose every pick was skipped, and that team got no
   * season roster at all. In a Guilly league the weekly chop then refuses to run for EVERYONE, every week
   * (nativeGuillotineWeek: roster_mapping_incomplete), because a league roster it cannot place would silently
   * escape the chop. Such a team now gets its season roster and link like any other: it scores zero and is the
   * first one chopped.
   *
   * Every team on the board is covered: one named by any pick row, skipped or empty included, or by the board's
   * slot order. The season roster is made by the same function the loop uses, so the owner key, names, FAAB and
   * waiver priority are the ones a drafting team would get. `createOnly` leaves a season roster that already
   * exists untouched, so a re-run (this sync is replayed on every post-draft pass) creates nothing and a team
   * that drafted is not written a second time. A failure here is logged and must not fail draft completion.
   */
  const boardRosterIds = new Set<string>()
  for (const board of completedBoards) {
    for (const pick of board.picks) {
      if (typeof pick.rosterId === 'string' && pick.rosterId) boardRosterIds.add(pick.rosterId)
    }
    for (const id of slotOrderRosterIds(board.slotOrder)) boardRosterIds.add(id)
  }
  for (const genericRosterId of boardRosterIds) {
    if (redraftRosterByGenericRosterId.has(genericRosterId)) continue
    try {
      const ensure = () =>
        ensureRedraftRosterForGenericRoster({ seasonId: season.id, leagueId, genericRosterId, createOnly: true })
      // Two passes can both find no season roster and both create; `(seasonId, ownerId)` is unique, so the
      // second fails. Reading again finds the row the first pass made.
      const mapping = await ensure().catch(() => ensure())
      redraftRosterByGenericRosterId.set(genericRosterId, mapping)
      if (mapping.created) redraftRostersCreated += 1
      // The link the chop reads. Only an empty link is filled, and only for the roster this row was made for.
      if (mapping.redraftRoster && mapping.genericRoster && !mapping.genericRoster.redraftRosterId) {
        const linked = await prisma.roster.updateMany({
          where: { id: genericRosterId, leagueId, redraftRosterId: null },
          data: { redraftRosterId: mapping.redraftRoster.id },
        })
        if (linked.count === 1) mapping.genericRoster.redraftRosterId = mapping.redraftRoster.id
      }
    } catch (err) {
      console.warn('[syncCompletedDraftToRedraftSeason] season roster not created for a team with no drafted players', {
        leagueId,
        seasonId: season.id,
        genericRosterId,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  /*
   * 🛑 LINK EVERY TEAM'S LEAGUE ROSTER TO THE SEASON ROSTER IT JUST GOT, NOT ONLY SURVIVOR'S.
   * Trades, waiver claims, free-agent adds and trade reversals reach the season roster — the one
   * lineups and scoring read — only through `Roster.redraftRosterId` (applyRedraftRosterMoves). With
   * the link unset that write is skipped without an error, so in a league that drafted here a traded
   * player kept scoring for his old team. Only the Survivor branch above linked, and the reconciler's
   * other callers are import paths: a native dynasty or redraft league was never linked at all. Found
   * by the dynasty season simulation (0 of 12 linked when trading opened). This is the moment the
   * reconciler's own doc names — where the correspondence first becomes knowable. Idempotent, fills
   * only NULL links, and must not fail draft completion.
   */
  await reconcileRosterRedraftLinks(leagueId).catch((err) => {
    if (job) throw err
    console.warn('[syncCompletedDraftToRedraftSeason] roster season links not reconciled', {
      leagueId,
      seasonId: season.id,
      error: err instanceof Error ? err.message : String(err),
    })
  })

  /*
   * A season drafted mid-season starts at its sport's next unplayed week (seasonStartWeek.ts) —
   * decided once, on the first sync, while the season has no matchups; a re-sync never moves a
   * running season. Standard weekly formats only: guillotine, tournaments and the other engines keep
   * their own calendars.
   */
  // A failure here must not fail draft completion: it falls back to week 1, the old behavior.
  const scheduleStartWeek = boardOnly ? 1 : await resolveStartWeekForFreshSeason(leagueId, season).catch((err) => {
    if (job) throw err
    console.warn('[syncCompletedDraftToRedraftSeason] start week unresolved; starting at week 1', {
      leagueId,
      seasonId: season.id,
      error: err instanceof Error ? err.message : String(err),
    })
    return 1
  })

  if (!boardOnly && (season.status === 'setup' || season.currentWeek === 0 || scheduleStartWeek > Math.max(1, season.currentWeek ?? 1))) {
    await prisma.redraftSeason.update({
      where: { id: season.id },
      data: {
        ...(job ? {} : { status: 'active' }),
        currentWeek: Math.max(1, season.currentWeek ?? 1, scheduleStartWeek),
      },
    })

  }

  /*
   * A rookie draft's picks go onto the taxi squad while it has room (placeDraftedRookiesOnTaxi.ts).
   * After the housekeeping above, so spots it freed count. Must not fail draft completion.
   */
  const toTaxi = rowsForTaxiPlacement(afterRookies ? veteranDraft?.playerPool : session.playerPool, draftedBenchRows)
  if (toTaxi.length > 0) {
    await placeDraftedRookiesOnTaxi(leagueId, toTaxi).catch((err) => {
      console.warn('[syncCompletedDraftToRedraftSeason] rookies not placed on the taxi squad', {
        leagueId,
        seasonId: season.id,
        error: err instanceof Error ? err.message : String(err),
      })
    })
  }

  /*
   * Starter labels that fit the league's layout (./relabelStarters.ts): the picks above are written as
   * each starter's POSITION, so a FLEX starter read as a third RB and the lineup looked illegal. Labels
   * only — who starts is unchanged. This pass re-runs on roster and draft-room views, so a season
   * drafted before it heals on its next view. Must not fail draft completion.
   */
  await relabelSeasonStarters(prisma, { seasonId: season.id, sport: season.sport || String(session.sportType ?? 'NFL'), leagueSettings: league.settings }).catch((err) => {
    console.warn('[syncCompletedDraftToRedraftSeason] starter labels not normalized', {
      leagueId,
      seasonId: season.id,
      error: err instanceof Error ? err.message : String(err),
    })
  })

  if (!boardOnly) await ensureScheduleForNewSeason({
    seasonId: season.id,
    leagueId,
    sport: season.sport,
    totalWeeks: season.totalWeeks,
    playoffStartWeek: season.playoffStartWeek,
    medianGame: season.medianGame,
    startWeek: scheduleStartWeek,
  }).catch((err) => {
    if (job) throw err
    console.warn('[syncCompletedDraftToRedraftSeason] schedule sync skipped', {
      leagueId,
      seasonId: season.id,
      error: err instanceof Error ? err.message : String(err),
    })
  })

  /*
   * A late start: load the weeks played before the draft, scored on the drafted rosters, so managers
   * can look back at them (lib/redraft/preLeagueWeeks.ts). Not awaited — it pulls one stat payload per
   * missed week, and draft completion must not wait on that or fail with it. Idempotent, so a re-sync
   * fills any week it missed. `scheduleStartWeek > 1` only happens for the formats that start late.
   */
  if (scheduleStartWeek > 1) {
    void import('@/lib/redraft/preLeagueWeeks')
      .then(({ backfillPreLeagueWeeks }) => backfillPreLeagueWeeks({ seasonId: season.id, firstLeagueWeek: scheduleStartWeek }))
      .then((r) => {
        if (r.failures.length > 0) console.warn('[syncCompletedDraftToRedraftSeason] pre-league weeks partly loaded', r)
      })
      .catch((err) => {
        console.warn('[syncCompletedDraftToRedraftSeason] pre-league weeks not loaded', {
          leagueId,
          seasonId: season.id,
          error: err instanceof Error ? err.message : String(err),
        })
      })
  }

  // G15.2 / G12: DRAFT_COMPLETED is now emitted generically from completeDraftSession
  // (all league types). SEASON_ACTIVATED remains here — it carries the season-specific
  // payload and is Redraft-concept-specific.
  if (!job && !boardOnly) await emitSeasonActivated(leagueId, season)

  // The League page's draft recap, once per draft (lib/league/format-artifact-service.ts). Best-effort: a recap that
  // could not be written never undoes a finalized draft.
  try {
    const { ensureDraftRecapArtifact } = await import('@/lib/league/format-artifact-service')
    await ensureDraftRecapArtifact(leagueId, session.id)
  } catch (error) {
    console.warn('[finalizeDraftToRedraftSeason] draft recap not written', { leagueId, error: error instanceof Error ? error.message : String(error) })
  }

  return {
    skipped: false,
    seasonId: season.id,
    redraftRostersCreated,
    redraftPlayersCreated,
    redraftPlayersAlreadyPresent,
    skippedPicks,
  }
}

export async function emitSeasonActivated(leagueId: string, season: { id: string; sport: string; season: number; status: string }) {
  /*
   * A dynasty league's rookie draft starting year two: re-check the carried taxi and IR players
   * and flag any team the draft took over its roster size. A no-op for every other league and for
   * a first season (see `afterDynastyNewSeasonActivated`), and it must not fail draft completion.
   */
  if (season.status === 'setup') {
    await afterDynastyNewSeasonActivated(leagueId, season.id).catch((err) => {
      console.warn('[syncCompletedDraftToRedraftSeason] dynasty rollover housekeeping skipped', {
        leagueId,
        seasonId: season.id,
        error: err instanceof Error ? err.message : String(err),
      })
    })
  }
  const events = getPlatformEvents()
  await events.emit(EVENT.SEASON_ACTIVATED, {
    leagueId,
    seasonId: season.id,
    sport: season.sport ?? null,
    leagueConcept: 'redraft',
    actor: { type: 'system' },
    idempotencyKey: `season.activated:${season.id}`,
    source: 'engine:draft-finalize',
    subjects: [{ kind: 'season', id: season.id }],
    payload: { seasonId: season.id, season: season.season ?? undefined },
  }).catch(() => console.warn('[draft] season event pending', { leagueId }))
}
