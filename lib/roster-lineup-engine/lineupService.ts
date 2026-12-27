import { seasonSetupBlocked } from '@/lib/tournament/seasonNativeContract'
import { editableTournamentGameSport, readTournamentGameLineupLocks, refreshNhlTournamentLineups, type TournamentLineupPeriod } from '@/lib/tournament/seasonGameLineupEvidence'
import { loadSeasonDraftContext } from '@/lib/tournament/seasonDraftRuntime'
import { seasonScoringId } from '@/lib/tournament/seasonDraftHandoff'
import { lockAndCheckSeasonRecovery } from '@/lib/tournament/seasonRecoveryState'
/**
 * Persist lineup changes with validation, normalized sync, history, and optional lock cache.
 */
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getRosterTemplateForLeague } from '@/lib/multi-sport/MultiSportRosterService'
import { getFormatTypeForVariant } from '@/lib/sport-defaults/LeagueVariantRegistry'
import { taxiPlayerIds, validateCanonicalRosterPayload } from './rosterValidationService'
import { loadKnownYearsExp } from './playerYearsExp'
import { syncAfRosterLineupAssignments } from './lineupAssignmentSync'
import { syncRedraftSlotTypesForLineup } from './redraftSlotSync'
import { isDailyLineupScoringEnabled, writeDailyLineupForSave } from '@/lib/redraft/dailyLineups'
import { resolveWriteAuthority, sourcePlatformLabel } from '@/lib/league/write-authority'
import { currentSeasonRosterId } from '@/lib/league-runtime/seasonRosterLink'
import { TEAM_NOT_SWITCHED_CODE, lineupTeamNotSwitchedMessage } from '@/lib/league/switching/switchingLeague'
import { mirroredTeamOfRoster } from '@/lib/league/switching/switchedTeamsServer'
import { hashPlayerDataSnapshot, recordAfRosterMoveHistory } from './rosterMoveHistory'
import { lineupLayout, type AutomaticChangeUndo } from '@/lib/lineup-automation/automaticChangeUndo'
import { upsertAfLineupLockState, resolveFullLineupLockContext, resolveLineupSaveWeek } from './lineupLockService'
import type { LineupValidationContext } from './types'
import { isCommissionerRosterLocked } from '@/lib/league/commissioner-roster-lock'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import { buildPlayerDataFromSections, getNormalizedLineupSections, type RosterSectionKey } from '@/lib/roster/LineupTemplateValidation'
import { starterSlotIndexOf } from '@/lib/league/lineupSlotPositions'
import { resolveLineupStarterSlots } from '@/lib/league/lineupStarterSlots'
import { readManagedLineups } from '@/lib/inactive-manager/inactiveManagerMode'
import { checkTaxiSave, logTaxiPromotions, type TaxiSaveCheck } from '@/lib/taxi/taxiRulesService'
import { checkCampusSave } from '@/lib/c2c/campusLineupCheck'
import { BEST_BALL_LINEUP_CODE, BEST_BALL_LINEUP_MESSAGE, lineupSetsItself } from '@/lib/guillotine/guillotineBestBall'
import { lineupVersionOf } from '@/lib/roster/lineupVersion'
import { withEffectivePositions } from '@/lib/league-eligibility/nbaPositionEligibility'
import { collegeLineupSport as collegeLineupSportFor } from '@/lib/c2c/collegeLineupLeague'

/**
 * Locked starters keep their exact slot; a locked bench/IR player stays in that section.
 *
 * A starter's slot is his saved slot position (`slotIndex`, lib/league/lineupSlotPositions.ts) when
 * BOTH lineups carry one — so emptying a slot above him no longer reads as moving him, and moving
 * him into a different slot is caught. Otherwise (a lineup saved before positions, or by a writer
 * that sends none) it is his index in the compacted list, as before.
 */
export function movedLockedLineupPlayer(before: unknown, after: unknown, lockedPlayerIds: readonly string[]): string | null {
  if (lockedPlayerIds.length === 0) return null
  type Spot = { section: RosterSectionKey; compact: number; slot: number | null }
  const locations = (data: unknown) => {
    const sections = getNormalizedLineupSections(data)
    const result = new Map<string, Spot>()
    for (const section of Object.keys(sections) as RosterSectionKey[]) {
      sections[section].forEach((row, index) => {
        result.set(String(row.id), { section, compact: index, slot: section === 'starters' ? starterSlotIndexOf(row) : null })
      })
    }
    return result
  }
  const original = locations(before)
  const proposed = locations(after)
  const moved = (a: Spot | undefined, b: Spot | undefined) => {
    if (!a || !b) return a !== b
    if (a.section !== b.section) return true
    if (a.section !== 'starters') return false
    return a.slot != null && b.slot != null ? a.slot !== b.slot : a.compact !== b.compact
  }
  return lockedPlayerIds.find((id) => moved(original.get(id), proposed.get(id))) ?? null
}

/** Player ids in a lineup payload: one section's, or every section's. */
function lineupPlayerIds(data: unknown, only?: RosterSectionKey): string[] {
  const sections = getNormalizedLineupSections(data)
  const keys = only ? [only] : (Object.keys(sections) as RosterSectionKey[])
  return keys.flatMap((k) => sections[k].map((row) => String(row.id ?? '').trim())).filter(Boolean)
}

/** A player's name from either lineup, for a refusal the manager can read. */
function lineupPlayerNames(...payloads: unknown[]): (playerId: string) => string {
  const names = new Map<string, string>()
  for (const data of payloads) {
    const sections = getNormalizedLineupSections(data)
    for (const k of Object.keys(sections) as RosterSectionKey[]) {
      for (const row of sections[k]) {
        const o = row as Record<string, unknown>
        const name = String(o.name ?? o.playerName ?? '').trim()
        if (name) names.set(String(o.id ?? '').trim(), name)
      }
    }
  }
  return (id) => names.get(id) ?? `Player ${id}`
}

/** The per-slot check is extra safety: a layout that cannot be resolved skips it, never fails the save. */
function lineupStarterSlotsOrUndefined(...args: Parameters<typeof resolveLineupStarterSlots>) {
  try {
    return resolveLineupStarterSlots(...args)
  } catch {
    return undefined
  }
}

function weekFromLeagueSettings(settings: unknown): number {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return 1
  const o = settings as Record<string, unknown>
  const w = o.currentWeek ?? o.current_week ?? o.week
  if (typeof w === 'number' && Number.isFinite(w)) return Math.max(1, w)
  if (typeof w === 'string') {
    const n = parseInt(w, 10)
    return Number.isFinite(n) ? Math.max(1, n) : 1
  }
  return 1
}

export type PersistRosterLineupInput = {
  leagueId: string
  rosterId: string
  actorUserId: string
  nextPlayerData: Record<string, unknown>
  season: number
  week: number
  source: 'user_save' | 'commissioner_override' | 'import' | 'system'
  skipLockCheck?: boolean
  transactionCheck?: (tx: Prisma.TransactionClient) => Promise<void>
  automationAudit?: { id: string; action: string; message: string; metadata: Record<string,unknown> }
  expectedOwnerUserId?: string
  expectedStarters?: string[]
  /**
   * The roster version (lib/roster/lineupVersion.ts) the caller built this lineup on. A mismatch is a 409
   * with `code: 'LINEUP_CONFLICT'`, and a match makes the write conditional on the roster still being the one
   * read here. The lineup screen sends it, which is what keeps an edit queued offline from overwriting a
   * waiver add, a trade or a change made on another device in the meantime.
   */
  expectedLineupVersion?: string
  /** Taxi players this save promotes to answer a steal claim (lib/taxi/taxiStealing.ts). */
  taxiProtection?: readonly string[]
}

function canonicalLineupEventTypeForSource(source: PersistRosterLineupInput['source']): string {
  if (source === 'commissioner_override') return 'commissioner.override'
  if (source === 'import') return 'roster.updated'
  if (source === 'system') return 'lineup.updated'
  return 'lineup.submitted'
}

export async function persistRosterLineupWithEngine(
  input: PersistRosterLineupInput,
): Promise<{ ok: true } | { ok: false; error: string; status?: number; code?: 'LINEUP_CONFLICT' | typeof BEST_BALL_LINEUP_CODE | typeof TEAM_NOT_SWITCHED_CODE }> {
  return runRosterLineupWithEngine(input, true)
}

/** Read-only rehearsal of the same validation, taxi and lock gates as a member save. */
export async function previewRosterLineupWithEngine(
  input: Omit<PersistRosterLineupInput, 'source' | 'skipLockCheck' | 'taxiProtection' | 'transactionCheck'>,
): Promise<{ ok: true } | { ok: false; error: string; status?: number; code?: 'LINEUP_CONFLICT' | typeof BEST_BALL_LINEUP_CODE | typeof TEAM_NOT_SWITCHED_CODE }> {
  return runRosterLineupWithEngine({ ...input, source: 'user_save', skipLockCheck: false, taxiProtection: undefined }, false)
}

function tournamentGameLineupFailure(error: unknown) {
  if (!(error instanceof Error)) return null
  switch (error.message) {
    case 'TOURNAMENT_WINDOW_CLOSED': return { ok: false as const, error: 'The active tournament lineup or game schedule is unavailable.', status: 409 }
    case 'TOURNAMENT_INCOMPLETE_LINEUP': return { ok: false as const, error: 'Fill the tournament’s starter slots before saving.', status: 422 }
    case 'TOURNAMENT_PREGAME_LOCK': return { ok: false as const, error: 'That player is locked for today’s games.', status: 403 }
    default: return null
  }
}

async function runRosterLineupWithEngine(
  input: PersistRosterLineupInput, persist: boolean,
): Promise<{ ok: true } | { ok: false; error: string; status?: number; code?: 'LINEUP_CONFLICT' | typeof BEST_BALL_LINEUP_CODE | typeof TEAM_NOT_SWITCHED_CODE }> {
  const league = await prisma.league.findUnique({
    where: { id: input.leagueId },
  })
  if (!league) return { ok: false, error: 'League not found', status: 404 }
  const gameLineupSport = editableTournamentGameSport(league)
  if (seasonSetupBlocked(league.settings) && !gameLineupSport) return { ok: false, error: 'Tournament lineup editing is unavailable.', status: 409 }

  const roster = await prisma.roster.findFirst({
    where: { id: input.rosterId, leagueId: input.leagueId },
  })
  if (!roster) return { ok: false, error: 'Roster not found', status: 404 }
  /*
   * 🛑 IN AN OFFICIAL SWITCHING LEAGUE, A TEAM THAT HAS NOT SWITCHED SETS ITS LINEUP ON THE OLD PLATFORM.
   * AllFantasy scores it from the lineup it copies from there, so any change made here (by the manager, the
   * commissioner, Chimmy or an automation) would count until the next copy replaced it. Only the copy itself
   * (`import`) writes that team's lineup. Before the league is official nothing changes.
   */
  if (input.source !== 'import') {
    const mirrored = await mirroredTeamOfRoster(input.leagueId, league.settings, roster.playerData)
    if (mirrored) {
      return { ok: false, error: lineupTeamNotSwitchedMessage(mirrored.name, sourcePlatformLabel(league.platform)), status: 409, code: TEAM_NOT_SWITCHED_CODE }
    }
  }
  if (gameLineupSport && (input.source !== 'user_save' || roster.platformUserId !== input.actorUserId || !roster.redraftRosterId)) {
    return { ok: false, error: 'Only a tournament manager can edit their own lineup.', status: 403 }
  }
  // A lineup save cannot buy, drop or transfer a contract. Preserve server-owned roster metadata
  // (including provider claim identity) and guard the final write against concurrent acquisitions.
  const salaryLineup = input.source !== 'import' && (league.leagueType === 'salary_cap' || league.leagueVariant === 'salary_cap')
  if (gameLineupSport || salaryLineup) {
    const savedSections = getNormalizedLineupSections(roster.playerData)
    const proposal = getNormalizedLineupSections(input.nextPlayerData)
    const players = new Map(Object.values(savedSections).flat().map(player => [String(player.id), player]))
    if (salaryLineup) {
      const flat = getRosterPlayerIds(roster.playerData).map(String)
      const owned = new Set(flat.length ? flat : players.keys())
      const nextFlat = getRosterPlayerIds(input.nextPlayerData).map(String)
      const invalidFlat = 'players' in input.nextPlayerData && (nextFlat.length !== owned.size
        || new Set(nextFlat).size !== owned.size || nextFlat.some(id => !owned.has(id)))
      if (invalidFlat || [...players.keys()].some(id => !owned.has(id))) {
        return { ok: false, error: 'Use waivers, free agency or a trade to change your Salary Cap roster.', status: 409 }
      }
      // Legacy rosters may only have the flat player list before the first lineup save.
      for (const id of owned) if (!players.has(id)) players.set(id, { id })
    }
    const proposedIds = Object.values(proposal).flat().map(player => String(player.id))
    if (proposedIds.length !== players.size || new Set(proposedIds).size !== players.size || proposedIds.some(id => !players.has(id))) {
      return { ok: false, error: salaryLineup ? 'A Salary Cap lineup save must keep the same players.' : 'A tournament lineup save can only move players already on this roster.', status: 409 }
    }
    for (const key of Object.keys(proposal) as RosterSectionKey[]) {
      proposal[key] = proposal[key].map(player => {
        const saved = players.get(String(player.id))!
        const slotIndex = key === 'starters' ? starterSlotIndexOf(player) : null
        return { ...saved, ...(slotIndex == null ? {} : { slotIndex }) }
      })
    }
    input = { ...input, nextPlayerData: buildPlayerDataFromSections(roster.playerData, proposal) }
  }
  if (input.expectedStarters) {
    const current=(roster.playerData as Record<string,unknown> | null)?.starters
    if (!Array.isArray(current) || JSON.stringify(current.map(String))!==JSON.stringify(input.expectedStarters)) return {ok:false,error:'Your lineup changed. Refresh and compare again.',status:409}
  }
  if (input.expectedLineupVersion && lineupVersionOf(roster.playerData) !== input.expectedLineupVersion) {
    return { ok: false, error: 'Your roster changed since these lineup changes were made, so they were not applied.', status: 409, code: 'LINEUP_CONFLICT' }
  }

  if ((input.source === 'user_save' || input.source === 'system') && await isCommissionerRosterLocked(input.leagueId, input.rosterId)) {
    return { ok: false, error: 'This roster is locked by the commissioner.', status: 403 }
  }

  // A Best Ball league, or a best ball Guilly league, sets its own lineup (lib/guillotine/guillotineBestBall.ts
  // `lineupSetsItself`, which is scoring's own test): a starter/bench shuffle would save and change nothing.
  // IR and taxi moves (a player active on only one side) still save, as do a commissioner correcting a roster
  // and an import mirroring the provider's lineup.
  if (input.source !== 'commissioner_override' && input.source !== 'import' && lineupSetsItself(league)) {
    const active = (data: unknown) => new Set([...lineupPlayerIds(data, 'starters'), ...lineupPlayerIds(data, 'bench')])
    const after = active(input.nextPlayerData)
    const stayedActive = [...active(roster.playerData)].filter((id) => after.has(id))
    if (movedLockedLineupPlayer(roster.playerData, input.nextPlayerData, stayedActive)) {
      return { ok: false, error: BEST_BALL_LINEUP_MESSAGE, status: 409, code: BEST_BALL_LINEUP_CODE }
    }
  }

  const sport = String(league.sport ?? 'NFL')
  const formatType = getFormatTypeForVariant(sport, (league.leagueVariant as string | null) ?? undefined)

  let template
  try {
    template = await getRosterTemplateForLeague(sport as never, formatType, input.leagueId)
  } catch {
    return { ok: false, error: 'Could not resolve roster template for this league.', status: 400 }
  }

  const ctx: LineupValidationContext = {
    league: {
      id: league.id,
      sport: league.sport,
      leagueVariant: league.leagueVariant,
      settings: league.settings,
      lifecycleState: league.lifecycleState,
      // The move lock binds members, not the commissioner correcting a roster under it — the same
      // exemption the trade and waiver runtimes give `commissionerOverride`. `skipLockCheck` alone did
      // not reach this validation, so the override tool was refused by the lock it exists to work around.
      lockAllMoves: input.source === 'commissioner_override' ? false : league.lockAllMoves,
      irAllowOut: league.irAllowOut,
      irAllowCovid: league.irAllowCovid,
      irAllowSuspended: league.irAllowSuspended,
      irAllowNA: league.irAllowNA,
      irAllowDNR: league.irAllowDNR,
      irAllowDoubtful: league.irAllowDoubtful,
      taxiSlots: league.taxiSlots,
      taxiAllowNonRookies: league.taxiAllowNonRookies,
      taxiYearsLimit: league.taxiYearsLimit,
      guillotineMode: league.guillotineMode,
      bestBallMode: league.bestBallMode,
    },
    template,
    season: input.season,
    week: input.week,
    // The layout the lineup screen indexes (GET /api/league/roster), for per-slot checks.
    starterSlots: lineupStarterSlotsOrUndefined(
      {
        sport,
        leagueType: league.leagueType,
        isDynasty: league.isDynasty,
        leagueVariant: league.leagueVariant,
        bestBallMode: league.bestBallMode,
        guillotineMode: league.guillotineMode,
        keeperPhaseActive: league.keeperPhaseActive,
        settings: league.settings,
      },
      template,
    ),
    previousPlayerData: roster.playerData,
    taxiYearsExpById: await loadNewTaxiYearsExp(league, roster.playerData, input.nextPlayerData),
  }

  // NBA: check each starter against the commissioner's position log, not the string the client sent.
  const validation = validateCanonicalRosterPayload(
    await withCommissionerPositions(league.id, sport, input.nextPlayerData),
    ctx,
  )
  if (!validation.ok) {
    return {
      ok: false,
      error: validation.issues.map((i) => i.message).join(' '),
      status: 400,
    }
  }

  // The taxi move rules the commissioner switched on (lib/taxi/taxiMoveRules.ts). Native only; a
  // commissioner override or an import is never refused.
  // In the offseason a dynasty team is still linked to the season it finished, and the lineup is next season's.
  const native = resolveWriteAuthority(league) === 'NATIVE'
  const seasonRosterId = native ? await currentSeasonRosterId(prisma, league, roster.redraftRosterId ?? null) : (roster.redraftRosterId ?? null)
  const taxiRosterId = native ? seasonRosterId : null
  let taxiCheck: TaxiSaveCheck | null = null
  if (taxiRosterId && (input.source === 'user_save' || input.source === 'system')) {
    taxiCheck = await checkTaxiSave({
      leagueId: input.leagueId,
      redraftRosterId: taxiRosterId,
      week: input.week,
      beforeTaxi: lineupPlayerIds(roster.playerData, 'taxi'),
      afterTaxi: lineupPlayerIds(input.nextPlayerData, 'taxi'),
      afterRoster: lineupPlayerIds(input.nextPlayerData),
      nameOf: lineupPlayerNames(roster.playerData, input.nextPlayerData),
      protectedPromotions: input.taxiProtection,
    })
    if (taxiCheck.issues.length) return { ok: false, error: taxiCheck.issues.map((i) => i.message).join(' '), status: 400 }
  }

  // The C2C campus lineup (lib/c2c/campusLineup.ts). A commissioner override or an import is never refused.
  if (input.source === 'user_save' || input.source === 'system') {
    const campusIssues = await checkCampusSave(prisma, {
      league,
      redraftRosterId: seasonRosterId,
      before: roster.playerData,
      after: input.nextPlayerData,
      season: input.season,
      week: input.week,
    })
    if (campusIssues.length) return { ok: false, error: campusIssues.map((i) => i.message).join(' '), status: 400 }
  }

  // Survivor's "forced bench" disadvantage (lib/survivor/survivorForcedBench.ts). SURVIVOR LEAGUES ONLY:
  // every other league stops at this boolean and never loads the module. A commissioner override or an
  // import is never refused, as above.
  if (league.survivorMode === true && (input.source === 'user_save' || input.source === 'system')) {
    const { forcedBenchSaveRefusal } = await import('@/lib/survivor/survivorForcedBench')
    const names = lineupPlayerNames(roster.playerData, input.nextPlayerData)
    // 🛑 NOT `input.week`: a hosted league saves every week as week 1, so the bench was never found, the save
    // went through with no word, and the player then scored nothing.
    const week = await resolveLineupSaveWeek({
      leagueId: input.leagueId, rosterId: input.rosterId, settings: league.settings,
      week: input.week, leagueWeek: weekFromLeagueSettings(league.settings),
    })
    const refusal = await forcedBenchSaveRefusal({
      leagueId: input.leagueId, rosterId: input.rosterId, week,
      starterIds: lineupPlayerIds(input.nextPlayerData, 'starters'), language: league.language ?? null, nameOf: names,
    })
    if (refusal) return { ok: false, error: refusal, status: 409 }
  }

  const leagueWeek = weekFromLeagueSettings(league.settings)

  if (!input.skipLockCheck && !gameLineupSport) {
    const lockCtx = await resolveFullLineupLockContext({
      leagueId: input.leagueId,
      rosterId: input.rosterId,
      sport,
      leagueVariant: league.leagueVariant,
      settings: league.settings,
      leagueWeek,
      editingWeek: input.week,
      season: input.season,
      // A client can edit nextPlayerData, including gameTime. Lock from the saved roster only.
      playerData: roster.playerData,
      lockAllMoves: league.lockAllMoves,
      lifecycleState: league.lifecycleState,
    })
    if (lockCtx.locked) {
      return {
        ok: false,
        error: lockCtx.reason ?? 'Lineup is locked.',
        status: 403,
      }
    }
    const movedLockedPlayer = movedLockedLineupPlayer(roster.playerData, input.nextPlayerData, lockCtx.lockedPlayerIds)
    if (movedLockedPlayer) {
      return { ok: false, error: 'That player\'s game has started, so their lineup position is locked.', status: 403 }
    }
  }

  const tournamentRosterId = gameLineupSport ? roster.redraftRosterId : null
  const verifyTournamentLineup = async (tx: Prisma.TransactionClient): Promise<TournamentLineupPeriod | undefined> => {
    if (gameLineupSport && tournamentRosterId) {
      const context = await loadSeasonDraftContext(input.leagueId, tx)
      const rules = context?.config.rules
      const period = rules?.calendar.periods.find(row => row.number === input.week)
      if (!context || !rules || !period || await lockAndCheckSeasonRecovery(tx, context.tournamentId)) throw new Error('TOURNAMENT_WINDOW_CLOSED')
      const seasonId = seasonScoringId(input.leagueId)
      await tx.$queryRaw`SELECT id FROM redraft_seasons WHERE id = ${seasonId} FOR UPDATE`
      const season = await tx.redraftSeason.findUnique({ where: { id: seasonId } })
      if (season?.status !== 'active' || season.currentWeek !== input.week || season.season !== input.season ||
        rules.lineupLock !== 'individual_game' || rules.sport !== gameLineupSport) throw new Error('TOURNAMENT_WINDOW_CLOSED')
      if (lineupPlayerIds(input.nextPlayerData, 'starters').length !== rules.starters.reduce((count, slot) => count + slot.count, 0)) {
        throw new Error('TOURNAMENT_INCOMPLETE_LINEUP')
      }
      const scope = {
        sport: gameLineupSport, tournamentId: context.tournamentId, leagueId: input.leagueId, seasonId, season: input.season,
        period: input.week, manifestHash: context.manifestHash, startsAt: new Date(period.startsAt), endsAt: new Date(period.endsAt),
      }
      const lockedIds = await readTournamentGameLineupLocks(tx, scope, tournamentRosterId, new Date())
      if (!lockedIds) throw new Error('TOURNAMENT_WINDOW_CLOSED')
      if (movedLockedLineupPlayer(roster.playerData, input.nextPlayerData, lockedIds)) throw new Error('TOURNAMENT_PREGAME_LOCK')
      return scope
    }
  }

  // A preview may take read locks to check the clock but never writes roster or audit data.
  if (!persist) {
    if (tournamentRosterId) {
      try { await prisma.$transaction(verifyTournamentLineup) } catch (error) {
        const failure = tournamentGameLineupFailure(error)
        if (failure) return failure
        throw error
      }
    }
    return { ok: true }
  }

  const before = roster.playerData as Prisma.InputJsonValue

  /*
   * 🛑 NATIVE SCORING READS `RedraftRosterPlayer.slotType`, NOT THIS LINEUP. Without the sync below
   * a native manager could bench a ruled-out starter, see "Lineup saved", and still be scored on
   * him — live and at the week's seal. NATIVE only: an imported league is a SHADOW twin
   * (lib/league/write-authority.ts) and must never reach redraft tables. A roster with no linked
   * `RedraftRoster` has no scoring projection to keep.
   */
  const redraftRosterId = native ? seasonRosterId : null

  let campusSnapshot: import('@/lib/c2c/nbaCampusWeekSnapshot').NbaCampusWeekSnapshot | null = null
  const nbaCampusRoster = Boolean(redraftRosterId && sport === 'NBA' && ['c2c', 'merged_devy_c2c'].includes(String(league.leagueVariant ?? '').toLowerCase()))
  if (nbaCampusRoster) {
    const { campusStarterIds } = await import('@/lib/c2c/campusLineup')
    const beforeCampus = campusStarterIds(roster.playerData)
    const afterCampus = campusStarterIds(input.nextPlayerData)
    const changed = beforeCampus.join('\n') !== afterCampus.join('\n')
    {
      try {
        const { prepareNbaCampusWeekSnapshot } = await import('@/lib/c2c/storeNbaCampusWeekSnapshot')
        campusSnapshot = (await prepareNbaCampusWeekSnapshot(prisma, { leagueId: input.leagueId, rosterId: input.rosterId, season: input.season, week: input.week, playerData: input.nextPlayerData, now: new Date() })).snapshot
      } catch {
        campusSnapshot = null
      }
      if (!campusSnapshot && changed) return { ok: false, error: 'College roster information is unavailable; try again when it refreshes.', status: 409 }
    }
  }

  try { await prisma.$transaction(async (tx) => {
    await input.transactionCheck?.(tx)
    const tournamentLineup = await verifyTournamentLineup(tx)
    if (input.expectedStarters || input.expectedLineupVersion || nbaCampusRoster || gameLineupSport || salaryLineup) {
      const result=await tx.roster.updateMany({ where:{id:input.rosterId,...(gameLineupSport?{platformUserId:input.actorUserId}:input.expectedOwnerUserId?{platformUserId:input.expectedOwnerUserId}:{}),playerData:{equals:before}},data:{playerData:input.nextPlayerData as Prisma.InputJsonValue} })
      if(result.count!==1) throw new Error('STALE_TEAM_LINEUP')
    } else await tx.roster.update({
      where: { id: input.rosterId },
      data: { playerData: input.nextPlayerData as Prisma.InputJsonValue },
    })
    if (salaryLineup) {
      const { settlePracticeSquadMove } = await import('@/lib/salary-cap/CapCalculationService')
      const refusal = await settlePracticeSquadMove(tx, input.leagueId, input.rosterId, before, input.nextPlayerData, input.source !== 'commissioner_override')
      if (refusal) throw new PracticeSquadCapRefused(refusal)
    }
    if(input.automationAudit) {
      // Where every player sat before this automatic save, so the owner or commissioner can undo it
      // (lib/lineup-automation/automaticChangeUndo.ts). Placement only, never player details. The
      // fingerprint is of the lineup as the database will return it (JSON drops undefined fields).
      const undo: AutomaticChangeUndo = { layout: lineupLayout(before), afterHash: hashPlayerDataSnapshot(JSON.parse(JSON.stringify(input.nextPlayerData))), season: input.season, week: input.week }
      await tx.automationAuditLog.create({data:{...input.automationAudit, leagueId:input.leagueId,userId:input.actorUserId,entityType:"roster",entityId:input.rosterId,metadata:{...input.automationAudit.metadata, undo} as unknown as Prisma.InputJsonValue}})
    }
    if (campusSnapshot) {
      const { persistNbaCampusWeekSnapshot } = await import('@/lib/c2c/storeNbaCampusWeekSnapshot')
      await persistNbaCampusWeekSnapshot(tx, { leagueId: input.leagueId, rosterId: input.rosterId, snapshot: campusSnapshot, now: new Date() })
    }
    // NFL C2C: record this week's campus starters, so rescoring a past week reads the lineup it had
    // (lib/c2c/footballCampusWeekSnapshot.ts). Native only; a no-op for every other league.
    if (redraftRosterId && collegeLineupSportFor(league) === 'football') {
      const { persistFootballCampusWeekSnapshot } = await import('@/lib/c2c/footballCampusWeekSnapshot')
      await persistFootballCampusWeekSnapshot(tx, { redraftRosterId, season: input.season, week: input.week, playerData: input.nextPlayerData, now: new Date() })
    }
    await syncAfRosterLineupAssignments(
      {
        leagueId: input.leagueId,
        rosterId: input.rosterId,
        season: input.season,
        week: input.week,
        playerData: input.nextPlayerData,
      },
      tx,
    )
    if (redraftRosterId) {
      const dailyLineups = isDailyLineupScoringEnabled(league.settings, sport)
      // The slots this save replaces back-fill the week's earlier days that have no saved lineup yet.
      const before = dailyLineups
        ? new Map(
            (
              await tx.redraftRosterPlayer.findMany({
                where: { rosterId: redraftRosterId, droppedAt: null },
                select: { playerId: true, slotType: true },
              })
            ).map((p) => [p.playerId, p.slotType] as const),
          )
        : undefined
      await syncRedraftSlotTypesForLineup(tx, { redraftRosterId, playerData: input.nextPlayerData, sport, leagueSettings: league.settings })
      if (taxiCheck) await logTaxiPromotions(tx, { leagueId: input.leagueId, redraftRosterId, week: input.week, actorUserId: input.actorUserId, check: taxiCheck })
      // A daily-lineup league is scored per day: pin the synced slots to every day the save decides.
      if (dailyLineups) {
        await writeDailyLineupForSave(tx, {
          before,
          leagueId: input.leagueId,
          redraftRosterId,
          sport,
          season: input.season,
          week: input.week,
          source: input.source === 'commissioner_override' ? 'commissioner' : input.source === 'user_save' ? 'user' : 'system',
        })
      }
    }
    if (tournamentLineup?.sport === 'NHL') {
      await refreshNhlTournamentLineups(tx, tournamentLineup)
      // A save crossing puck drop rolls back both the roster and the refreshed receipt.
      await verifyTournamentLineup(tx)
    }
  }) } catch(e) {
    const tournamentFailure = tournamentGameLineupFailure(e)
    if (tournamentFailure) return tournamentFailure
    if (e instanceof PracticeSquadCapRefused) return { ok: false, error: e.message, status: 409 }
    if(e instanceof Error && e.message==='STALE_TEAM_LINEUP') return {ok:false,error:'Your roster changed while saving. Refresh and compare again.',status:409,...(input.expectedLineupVersion?{code:'LINEUP_CONFLICT' as const}:{})}
    throw e
  }

  await recordAfRosterMoveHistory({
    leagueId: input.leagueId,
    rosterId: input.rosterId,
    season: input.season,
    week: input.week,
    actorUserId: input.actorUserId,
    source: input.source,
    beforePlayerData: before,
    afterPlayerData: input.nextPlayerData,
    metadata: { week: input.week, season: input.season, ...(input.source === 'user_save' ? { starterIds: lineupPlayerIds(input.nextPlayerData, 'starters') } : {}) },
  })

  const lockCtx = await resolveFullLineupLockContext({
    leagueId: input.leagueId,
    rosterId: input.rosterId,
    sport,
    leagueVariant: league.leagueVariant,
    settings: league.settings,
    leagueWeek,
    editingWeek: input.week,
    season: input.season,
    playerData: input.nextPlayerData,
    lockAllMoves: league.lockAllMoves,
    lifecycleState: league.lifecycleState,
  })

  await upsertAfLineupLockState({
    leagueId: input.leagueId,
    rosterId: input.rosterId,
    season: input.season,
    week: input.week,
    globalLocked: lockCtx.locked,
    lockedPlayerIds: lockCtx.lockedPlayerIds,
    policy: lockCtx.policy,
    reason: lockCtx.reason ?? null,
    metadata: { perPlayerReasons: lockCtx.perPlayerReasons },
  })

  const eventType = canonicalLineupEventTypeForSource(input.source)
  void import('@/lib/league-events/publisher').then(({ publishLeagueFanoutEvent }) =>
    publishLeagueFanoutEvent({
      leagueId: input.leagueId,
      eventType,
      title: input.source === 'commissioner_override' ? 'Commissioner roster correction' : 'Lineup updated',
      message:
        input.source === 'commissioner_override'
          ? 'A commissioner applied a roster or lineup correction.'
          : 'A roster lineup was submitted and validated.',
      category: 'league_announcements',
      visibility: 'all_members',
      actorUserId: input.actorUserId,
      meta: {
        rosterId: input.rosterId,
        season: input.season,
        week: input.week,
        source: input.source,
        lockedPlayerIds: lockCtx.lockedPlayerIds,
      },
      dedupeKey: `lineup:${input.rosterId}:${input.season}-w${input.week}:${input.source}`,
      skipNotifications: true,
    }).catch(() => {}),
  ).catch(() => {})

  /*
   * The owner set a lineup of their own: if AllFantasy was setting it while they were away
   * (lib/inactive-manager), they are back and it stops. Only the OWNER's save — AllFantasy's own system
   * save and a commissioner override never end it. Read from the league already loaded, so an ordinary
   * save pays nothing; and best-effort, because the owner's save has already succeeded.
   */
  if (input.source === 'user_save' && roster.platformUserId && input.actorUserId === roster.platformUserId && readManagedLineups(league.settings)[input.rosterId]) {
    try {
      const { endInactiveManagerModeOnOwnerSave } = await import('@/lib/inactive-manager/inactiveManagerService')
      await endInactiveManagerModeOnOwnerSave(input.leagueId, input.rosterId, input.actorUserId)
    } catch (e) {
      console.warn('[lineup] could not end inactive manager mode after the owner saved', e instanceof Error ? e.message : e)
    }
  }

  return { ok: true }
}

/** Rolls the save back; the message is for the manager. */
class PracticeSquadCapRefused extends Error {}

/**
 * Experience on file for players this save moves onto the taxi squad, when the league has a rule it
 * can be judged against. Skipped entirely (no query) for the common save that leaves taxi alone.
 */
async function loadNewTaxiYearsExp(
  league: { sport: unknown; taxiSlots: number | null; taxiAllowNonRookies: boolean | null; taxiYearsLimit: number | null },
  previous: unknown,
  next: unknown,
): Promise<Map<string, number> | undefined> {
  if ((league.taxiSlots ?? 0) <= 0) return undefined
  if (league.taxiAllowNonRookies === true && !((league.taxiYearsLimit ?? 0) > 0)) return undefined
  const already = new Set(taxiPlayerIds(previous))
  const added = [...new Set(taxiPlayerIds(next).filter((id) => !already.has(id)))]
  if (added.length === 0) return undefined
  return loadKnownYearsExp([String(league.sport ?? 'NFL')], added)
}

/**
 * The payload to VALIDATE for an NBA league with commissioner position changes (the saved payload is
 * unchanged). Fails open to the payload as sent: a log that cannot be read must not block every lineup
 * save in the league, and with no log the old single-position rule is exactly what applied before.
 */
async function withCommissionerPositions(leagueId: string, sport: string, playerData: unknown): Promise<unknown> {
  if (String(sport).toUpperCase() !== 'NBA') return playerData
  try {
    const { loadEffectivePositionStrings } = await import('@/lib/league-eligibility/positionEligibilityStore')
    const sections = getNormalizedLineupSections(playerData)
    const rows = Object.values(sections).flat()
    const ids = [...new Set(rows.map((r) => String(r.id ?? '')).filter(Boolean))]
    const rowPosition = new Map(rows.map((r) => [String(r.id ?? ''), typeof r.position === 'string' ? r.position : null]))
    return withEffectivePositions(playerData, await loadEffectivePositionStrings(leagueId, ids, rowPosition))
  } catch {
    return playerData
  }
}
