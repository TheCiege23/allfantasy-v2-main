import { prepareSeasonDraftPool } from '@/lib/tournament/seasonDraftRefresh'
import { loadSeasonDraftContext, loadSeasonDraftPlayers } from '@/lib/tournament/seasonDraftRuntime'
import { selectSeasonAutodraft } from '@/lib/tournament/seasonDraftPolicy'
/**
 * Server-side: when queue-first autopick has no queue pick (empty queue or all attempts failed),
 * resolve best-available / need-based candidate — same rules as POST autopick-expired.
 */

import { prisma } from '@/lib/prisma'
import { getDraftConfigForLeague } from '@/lib/draft-defaults/DraftRoomConfigResolver'
import { getDraftUISettingsForLeague } from '@/lib/draft-defaults/DraftUISettingsResolver'
import { isOfflineDraft } from '@/lib/live-draft-engine/offlineDraft'
import { computeDraftRecommendation } from '@/lib/draft-helper/RecommendationEngine'
import { getRosterSlotLabelsForLeagueDraft } from '@/lib/draft-room'
import { getLiveADP } from '@/lib/adp-data'
import { getPlayerPoolForLeague } from '@/lib/sport-teams/SportPlayerPoolResolver'
import { getResolvedDraftPoolForLeague } from '@/lib/draft-room/getResolvedDraftPoolForLeague'
import { loadNbaSurvivorRosterEligibility, nbaSurvivorPlayerIdMatches } from '@/lib/draft-room/nbaSurvivorRosterEligibility'
import { ensureDraftPoolReady, getWarmDraftPoolSnapshotFast } from '@/lib/draft-room/ensureDraftPoolReady'
import { getAiAdpForLeague } from '@/lib/ai-adp-engine'
import { resolveAiAdpFormatKeyFromSettings } from '@/lib/ai-adp-engine/segment-resolver'
import { resolveCurrentOnTheClock } from '@/lib/live-draft-engine/CurrentOnTheClockResolver'
import { draftPoolRowMatchesEligiblePositions } from '@/lib/draft-room/draft-pool-eligible-positions'
import { resolvePickOwner } from '@/lib/live-draft-engine/PickOwnershipResolver'
import { getAllowedPositionsAndRosterSize } from '@/lib/live-draft-engine/RosterFitValidation'
import { submitPick } from '@/lib/live-draft-engine/PickSubmissionService'
import type { CurrentOnTheClock } from '@/lib/live-draft-engine/types'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { ANNUAL_C2C_DRAFT } from './annualC2CDraft'
import { loadAnnualC2CPickPool } from './annualC2CPickEligibility'
import { filterCandidatesForPlayerPool } from '@/lib/live-draft-engine/serverRookieStatus'
import { guardCandidates, loadStarterGuard } from '@/lib/live-draft-engine/autopickStarterGuard'
import { loadLeagueRosteredPlayers, rosteredHolder } from '@/lib/live-draft-engine/rosteredPlayerGuard'
import { playerPoolForRound, startupTaxiRoundsForDraft } from '@/lib/taxi/startupTaxiRounds'
import { isDevyCollegeRound } from '@/lib/draft-defaults/startupCollegeDraft'
import { filterCandidatesForRound } from '@/lib/live-draft-engine/draftRoundSideFilter'

/** A devy / C2C config that is switched on: its college rounds, not taxi rounds, own the end of the draft. */
function collegeRoundsOn(config: unknown): boolean {
  return Boolean(config && typeof config === 'object' && (config as { enabled?: unknown }).enabled === true)
}

export type AutopickFallbackPoolEntry = {
  playerName: string
  position: string
  team: string | null
  playerId: string | null
  byeWeek: number | null
  adp: number | null
  /** This league's projected points per game, when the pool carries one. Orders players that have no ADP. */
  projectedPointsPerGame?: number | null
  /** A college prospect's national recruiting rank (1 is best). Only a devy league's college entries carry one. */
  recruitingRank?: number | null
  /** College basketball: chance of being drafted in the drafts he has left, 0-100. Listed before rank. */
  draftOutlookPct?: number | null
}

export type AutopickDraftContext = {
  draftSession: {
    id: string
    status: string
    draftType: string
    rounds: number
    teamCount: number
    thirdRoundReversal: boolean
    reversalRound?: number | null
    sportType: string | null
    /** `live` | `mock` — from DraftSession.sessionKind */
    sessionKind: string
    picks: Array<{
      rosterId: string
      playerName: string
      position: string
      team?: string | null
      round?: number
    }>
    slotOrder: unknown
    tradedPicks: unknown
    /** What the starter guard reads of the session: which draft of a Devy or C2C startup this is. */
    draftModeLabel?: string | null
    devyConfig?: unknown
    c2cConfig?: unknown
  }
  current: CurrentOnTheClock
  onClockRosterId: string
  fallbackPool: AutopickFallbackPoolEntry[]
  league: { sport: string; isDynasty: boolean; settings: Record<string, unknown> } | null
  sport: string
  isDynasty: boolean
  isSuperflex: boolean
  aiAdpByKey?: Record<string, number>
  autopickBehavior: string
  overallPick: number
  /** Starter-eligible positions for need-based autopick / recommendation weighting */
  draftEligiblePositions: Set<string> | null
}

export type BestAvailableAutopickResolved = {
  playerName: string
  position: string
  team: string | null
  playerId: string | null
  byeWeek: number | null
  reason: string
  strategy: 'need-based' | 'bpa' | 'draft-as-me'
  /**
   * Chimmy Queue only: which engine chose. `draft-os` = the Draft OS pick decision (what the draft card and Chimmy
   * recommend); `recommender` = the clock's own recommender, when the decision had no pick in time.
   */
  source?: 'draft-os' | 'recommender'
}

function normalizeName(value: string): string {
  return value.trim().toLowerCase()
}

function getIsSuperflexFromSettings(settings: Record<string, unknown>): boolean {
  return (
    settings.is_superflex === true ||
    settings.superflex === true ||
    settings.isSuperflex === true ||
    String(settings.roster_format_type ?? '').toLowerCase().includes('superflex') ||
    String(settings.roster_format ?? '').toLowerCase().includes('superflex')
  )
}

async function loadFallbackCandidatesLegacy(
  leagueId: string,
  sport: string,
): Promise<
  Array<{
    playerName: string
    position: string
    team: string | null
    playerId: string | null
    byeWeek: number | null
    adp: number | null
  }>
> {
  const normalizedSport = String(sport || 'NFL').toUpperCase()
  if (normalizedSport === 'NFL') {
    const adp = await getLiveADP('redraft', 300).catch(() => [])
    return adp.map((entry) => ({
      playerName: String(entry.name ?? '').trim(),
      position: String(entry.position ?? '').trim(),
      team: entry.team ?? null,
      playerId: null,
      byeWeek: entry.bye ?? null,
      adp: entry.adp ?? null,
    }))
  }

  const pool = await getPlayerPoolForLeague(leagueId, normalizedSport as any, {
    limit: 300,
  }).catch(() => [])

  return pool.map((entry: any) => ({
    playerName: String(entry.full_name ?? entry.name ?? '').trim(),
    position: String(entry.position ?? '').trim(),
    team: entry.team_abbreviation ?? null,
    playerId: entry.external_source_id ?? entry.player_id ?? null,
    byeWeek: null,
    adp: null,
  }))
}

type ResolvedPoolEntry = Awaited<ReturnType<typeof getResolvedDraftPoolForLeague>>['entries'][number]

function toFallbackPoolEntry(e: ResolvedPoolEntry): AutopickFallbackPoolEntry {
  return {
    playerName: String(e.name ?? '').trim(),
    position: String(e.position ?? '').trim(),
    team: e.team ?? null,
    playerId: String(e.display?.playerId ?? e.playerId ?? '').trim() || null,
    byeWeek: e.byeWeek ?? e.display?.metadata?.byeWeek ?? null,
    adp: e.adp ?? null,
    projectedPointsPerGame: finiteRate(e.display?.stats?.projectedPointsPerGame),
    recruitingRank: finiteRate(e.recruitingRank),
    draftOutlookPct: finiteRate(e.draftOutlookPct),
  }
}

function finiteRate(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

/**
 * Below this many undrafted rows a cached snapshot is too thin to choose from. The snapshot is built
 * WITHOUT exclusions and capped at its own limit (300 from `ensureDraftPoolReady`), so late in a big
 * draft most of it is gone; that is when a rebuild with exclusions earns its cost.
 */
export const AUTOPICK_WARM_POOL_MIN_UNDRAFTED = 75

/**
 * The draft room's cached pool snapshot, when one is warm and still deep enough. Building one first
 * when none exists, so the cold build happens once per pool rather than once per pick.
 *
 * Drafted players are not removed here: the caller already filters on `draftedNames`, by the same
 * normalization it always used.
 */
async function loadWarmPoolCandidates(
  leagueId: string,
  draftedNames: Set<string>,
  minUndrafted = AUTOPICK_WARM_POOL_MIN_UNDRAFTED,
): Promise<AutopickFallbackPoolEntry[] | null> {
  // An expired snapshot is still the right pool mid-draft: take it and let the rebuild run behind.
  let snap = await getWarmDraftPoolSnapshotFast(leagueId, { allowStale: true })
  if (!snap.warm) {
    const ensured = await ensureDraftPoolReady(leagueId)
    if (!ensured.ok) return null
    snap = await getWarmDraftPoolSnapshotFast(leagueId)
    if (!snap.warm) return null
  }
  const payload = snap.payload
  if (payload.rosterConfigurationIncomplete || !Array.isArray(payload.entries) || payload.entries.length === 0) {
    return null
  }
  const candidates = (payload.entries as ResolvedPoolEntry[]).map(toFallbackPoolEntry)
  const undrafted = candidates.filter((c) => c.playerName && !draftedNames.has(normalizeName(c.playerName))).length
  if (undrafted < minUndrafted) return null
  return candidates
}

/*
 * 🛑 EVERY AUTOPICK WAS A FULL COLD POOL BUILD. This called `getResolvedDraftPoolForLeague` with the
 * pick's drafted names, which no cache can hold, so each expired timer rebuilt the whole pool —
 * measured 10–22s per pick for a ~1,350-player NBA pool, ~2.5h for one 104-pick board of autopicks.
 * The draft room had a warm snapshot of the same pool the whole time (`ensureDraftPoolReady`'s memory
 * and DB cache). Read it first; rebuild with exclusions only when it is missing or exhausted.
 */
async function loadFallbackCandidates(
  leagueId: string,
  sport: string,
  draftedNames: Set<string>,
): Promise<AutopickFallbackPoolEntry[]> {
  try {
    const warm = await loadWarmPoolCandidates(leagueId, draftedNames)
    if (warm) return warm
  } catch (err) {
    console.warn('[autopick] warm pool snapshot unavailable; rebuilding', err)
  }
  try {
    const resolved = await getResolvedDraftPoolForLeague(leagueId, {
      limit: 400,
      excludeDraftedNames: draftedNames,
    })
    if (!resolved.rosterConfigurationIncomplete && resolved.entries.length > 0) {
      return resolved.entries.map(toFallbackPoolEntry)
    }
  } catch (err) {
    console.warn('[autopick] getResolvedDraftPoolForLeague failed; using legacy fallback pool', err)
  }
  return loadFallbackCandidatesLegacy(leagueId, sport)
}

/**
 * Shared draft + pool context for autopick and AI opponent pick (same validation as legacy BPA).
 */
export async function loadAutopickDraftContextForOnClock(
  leagueId: string,
  onClockRosterId: string
): Promise<AutopickDraftContext | null> {
  const draftSession = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    include: { picks: { orderBy: { overall: 'asc' } } },
  })
  if (!draftSession || draftSession.status !== 'in_progress') return null

  const slotOrder = (draftSession.slotOrder as { slot: number; rosterId: string; displayName: string }[]) ?? []
  const tradedPicks = Array.isArray(draftSession.tradedPicks)
    ? (draftSession.tradedPicks as {
        round: number
        originalRosterId: string
        previousOwnerName: string
        newRosterId: string
        newOwnerName: string
      }[])
    : []
  const teamCount = draftSession.teamCount
  const totalPicks = draftSession.rounds * teamCount
  const progressPicks = draftSession.picks.map((p) => ({
    overall: p.overall,
    playerName: p.playerName,
    position: p.position,
    pickMetadata: (p as { pickMetadata?: unknown | null }).pickMetadata ?? null,
  }))
  const current = resolveCurrentOnTheClock({
    totalPicks,
    picks: progressPicks,
    teamCount,
    draftType: draftSession.draftType as 'snake' | 'linear' | 'auction',
    thirdRoundReversal: draftSession.thirdRoundReversal, reversalRound: draftSession.reversalRound ?? null,
    slotOrder,
  })
  if (!current) return null
  const resolvedOwner = resolvePickOwner(current.round, current.slot, slotOrder, tradedPicks)
  const expectedRosterId = resolvedOwner?.rosterId ?? current.rosterId
  if (expectedRosterId !== onClockRosterId) return null

  const draftConfig = await getDraftConfigForLeague(leagueId)
  const autopickBehavior = String(draftConfig?.autopick_behavior ?? 'queue-first').toLowerCase()

  const rosterRules = await getAllowedPositionsAndRosterSize(leagueId)
  const draftEligiblePositions = rosterRules?.draftEligiblePositions
  const draftedNames = new Set(draftSession.picks.map((p) => p.playerName.trim().toLowerCase()))
  /*
   * Players already on a league roster are refused by pick validation (rosteredPlayerGuard.ts); a refused
   * autopick retries the same player and stalls the clock. So they leave the candidate pool here, by name
   * (which the warm and rebuilt pools both honor) and by id below — the id catches a roster row whose
   * stored name differs from the pool's ("Jr.", a nickname). Keepers and dispersal drafts are not
   * autopicked from this pool, so the guard's exemptions do not apply here.
   */
  const rosteredPlayers = await loadLeagueRosteredPlayers(leagueId).catch(() => null)
  if (rosteredPlayers) for (const name of rosteredPlayers.byName.keys()) draftedNames.add(name)

  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { sport: true, leagueVariant: true, isDynasty: true, settings: true, leagueType: true, taxiSlots: true },
  })
  const sport = String(league?.sport ?? draftSession.sportType ?? 'NFL').toUpperCase()
  const isDynasty = Boolean(league?.isDynasty)
  const settings = (league?.settings as Record<string, unknown>) ?? {}
  const isSuperflex = getIsSuperflexFromSettings(settings)

  const annualCombined = draftSession.draftModeLabel === ANNUAL_C2C_DRAFT
  let fallbackPoolRaw = annualCombined
    ? (await loadWarmPoolCandidates(leagueId, draftedNames, 1)) ?? []
    : await loadFallbackCandidates(leagueId, sport, draftedNames)
  if (annualCombined) {
    const eligible = await loadAnnualC2CPickPool(leagueId)
    fallbackPoolRaw = fallbackPoolRaw.filter(entry => eligible(entry) !== null)
  }
  if (sport === 'NBA' && league?.leagueVariant === 'survivor') {
    const roster = await loadNbaSurvivorRosterEligibility(totalPicks)
    fallbackPoolRaw = fallbackPoolRaw.filter((candidate) =>
      nbaSurvivorPlayerIdMatches(roster, candidate.playerName, candidate.playerId),
    )
  }
  /*
   * A taxi round is rookies-only (lib/taxi/startupTaxiRounds.ts). Pick validation refuses a non-eligible `auto` pick
   * there, and a refused autopick retries the same player and stalls the clock — so the candidates are filtered by
   * the round's pool, not the draft's.
   */
  const taxiRounds = startupTaxiRoundsForDraft({
    settings: league?.settings,
    leagueType: league?.leagueType,
    isDynasty: league?.isDynasty,
    taxiSlots: league?.taxiSlots,
    draftModeLabel: draftSession.draftModeLabel,
    rounds: draftSession.rounds,
    collegeRoundsEnabled: collegeRoundsOn(draftSession.devyConfig) || collegeRoundsOn(draftSession.c2cConfig),
  })
  const poolForRound = await filterCandidatesForPlayerPool(
    leagueId,
    annualCombined ? 'all' : playerPoolForRound(draftSession.playerPool, current.round, taxiRounds),
    fallbackPoolRaw.filter((entry) => {
      if (!entry.playerName || !entry.position) return false
      if (draftedNames.has(normalizeName(entry.playerName))) return false
      if (rosteredPlayers && rosteredHolder(rosteredPlayers, entry)) return false
      if (draftEligiblePositions && !draftPoolRowMatchesEligiblePositions(entry.position, draftEligiblePositions, sport)) {
        return false
      }
      return true
    }),
    // Same verdict pick validation applies to `auto` picks, so autopick never chooses a player it
    // would then be refused — a refused autopick retries the same player and stalls the clock.
    (entry) => ({ playerId: entry.playerId, playerName: entry.playerName }),
  )
  // A Devy or C2C round takes pros only or college players only, and a merged draft's board holds both.
  const fallbackPool = await filterCandidatesForRound({ session: draftSession, round: current.round, sport }, poolForRound, (entry) => entry)

  if (fallbackPool.length === 0) return null

  const uiSettings = await getDraftUISettingsForLeague(leagueId)
  let aiAdpByKey: Record<string, number> | undefined
  if (uiSettings.aiAdpEnabled && league) {
    const formatKey = resolveAiAdpFormatKeyFromSettings(settings)
    const aiAdp = await getAiAdpForLeague(sport, isDynasty, formatKey).catch(() => null)
    if (aiAdp?.entries?.length) {
      aiAdpByKey = {}
      for (const entry of aiAdp.entries) {
        const key = `${(entry.playerName || '').toLowerCase()}|${(entry.position || '').toLowerCase()}|${(entry.team || '').toLowerCase()}`
        aiAdpByKey[key] = Number(entry.adp ?? 0)
      }
    }
  }

  return {
    draftSession: {
      id: draftSession.id,
      status: draftSession.status,
      draftType: draftSession.draftType,
      rounds: draftSession.rounds,
      teamCount: draftSession.teamCount,
      thirdRoundReversal: draftSession.thirdRoundReversal, reversalRound: draftSession?.reversalRound ?? null,
      sportType: draftSession.sportType,
      sessionKind: String(draftSession.sessionKind ?? 'live'),
      picks: draftSession.picks.map((p) => ({
        rosterId: p.rosterId,
        playerName: p.playerName,
        position: p.position,
        team: p.team ?? null,
        round: p.round,
      })),
      slotOrder: draftSession.slotOrder,
      tradedPicks: draftSession.tradedPicks,
      draftModeLabel: draftSession.draftModeLabel,
      devyConfig: draftSession.devyConfig,
      c2cConfig: draftSession.c2cConfig,
    },
    current,
    onClockRosterId,
    fallbackPool,
    league: league ? { sport: String(league.sport), isDynasty: Boolean(league.isDynasty), settings } : null,
    sport,
    isDynasty,
    isSuperflex,
    aiAdpByKey,
    autopickBehavior,
    overallPick: current.overall,
    draftEligiblePositions: draftEligiblePositions ?? null,
  }
}

/**
 * Best ranked / need-based player for the current on-clock pick (not queue).
 * Call only when queue-first did not yield a pick and autopick_behavior is not `skip`.
 */
export async function resolveBestAvailableAutopickCandidate(
  leagueId: string,
  onClockRosterId: string
): Promise<BestAvailableAutopickResolved | null> {
  const season = await loadSeasonDraftContext(leagueId)
  if (season) {
    const session = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER, include: { picks: { orderBy: { overall: 'asc' } } } })
    if (!session || session.status !== 'in_progress' || session.draftType !== 'snake' || session.rounds !== season.config.rosterSize) return null
    const order = session.slotOrder as Array<{ slot: number; rosterId: string; displayName: string }>
    if (!Array.isArray(order) || order.length !== season.rosterIds.length || order.some((s, i) => s.slot !== i + 1 || s.rosterId !== season.rosterIds[i]) || (Array.isArray(session.tradedPicks) && session.tradedPicks.length > 0)) return null
    const current = resolveCurrentOnTheClock({ totalPicks: session.rounds * session.teamCount, picks: session.picks, teamCount: session.teamCount, draftType: 'snake', thirdRoundReversal: false, reversalRound: null, slotOrder: order })
    if (current?.rosterId !== onClockRosterId) return null
    if (await prepareSeasonDraftPool(leagueId)) return null
    const pool = await loadSeasonDraftPlayers(leagueId, season.config.sport)
    const filled = session.picks.filter(p => p.playerName.trim() && p.position.trim())
    const takenNames = new Set(filled.map(p => normalizeName(p.playerName)))
    const taken = new Set(pool.filter(p => takenNames.has(normalizeName(p.playerName))).map(p => p.playerId))
    const own = filled.filter(p => p.rosterId === onClockRosterId).map(p => ({ playerId: p.playerId ?? '', playerName: p.playerName, position: p.position }))
    const player = selectSeasonAutodraft(season.config, own, pool, taken)
    return player ? { ...player, team: player.team ?? null, byeWeek: null, reason: 'Best available player that preserves the frozen roster requirements.', strategy: 'bpa' } : null
  }
  const ctx = await loadAutopickDraftContextForOnClock(leagueId, onClockRosterId)
  if (!ctx) return null

  const {
    draftSession,
    current,
    onClockRosterId: rid,
    fallbackPool,
    sport,
    isDynasty,
    isSuperflex,
    aiAdpByKey,
    autopickBehavior,
    draftEligiblePositions,
  } = ctx
  // A devy league's college draft, or a merged draft's college round: the pick is a DEVY seat, so the lineup rules
  // below have nothing to read.
  const devyCollegeDraft = isDevyCollegeRound(draftSession, current.round)

  let selected: BestAvailableAutopickResolved | null = null
  /** Set when draft as me was on but had too little history: said in front of the fallback's reason. */
  let draftAsMeNote: string | null = null

  /*
   * One starter guard for every branch below (lib/live-draft-engine/autopickStarterGuard.ts). It bites
   * only once this team's remaining picks just cover its open starting spots; until then `board` is the
   * whole pool and every branch behaves exactly as before.
   */
  const ownPicks = draftSession.picks.filter((pick) => pick.rosterId === rid)
  const ownPositions = ownPicks.map((pick) => pick.position)
  const guard = await loadStarterGuard(leagueId, ownPositions, draftSession.rounds, draftSession, {
    round: current.round,
    ownRounds: ownPicks.map((pick) => pick.round ?? 0),
  })
  const board = guardCandidates(guard, fallbackPool, (entry) => entry.position)

  // Draft as me (AF Commissioner league-wide, or the manager's own AF Pro "Draft like me"): a live
  // draft's missed pick is made the way this manager drafts.
  // Any miss — no plan, no history, no board — falls through to the ordinary autopick below.
  if (draftSession.sessionKind !== 'mock') {
    const { tryDraftAsMePick } = await import('@/lib/draft-room/draftAsMeAutopick')
    const mine = await tryDraftAsMePick({
      leagueId,
      draftSessionId: draftSession.id,
      rosterId: rid,
      overall: ctx.overallPick,
      board,
      ownPositions,
      eligible: draftEligiblePositions,
      // The same open starting slots the starter guard computed from the league template.
      openStarters: guard.open,
      aiAdpByKey,
      sport,
      onNotEnoughHistory: (reason) => {
        draftAsMeNote = reason
      },
    }).catch(() => null)
    if (mine && guard.allows(mine.position)) {
      return { playerName: mine.playerName, position: mine.position, team: mine.team, playerId: mine.playerId, byeWeek: mine.byeWeek, reason: mine.reason, strategy: 'draft-as-me' }
    }
  }

  // Chimmy Queue (the manager's own AF Pro auto-pick mode): with the queue spent, Chimmy picks for this
  // team's needs rather than the league's plain best available. A failed read means the ordinary pick.
  const { chimmyQueueManagerFor, draftOsChimmyQueuePick } = await import('@/lib/live-draft-engine/chimmyQueueAutopick')
  const chimmyManager = await chimmyQueueManagerFor(draftSession.id, rid).catch(() => null)
  const chimmyQueue = chimmyManager !== null

  // "Chimmy's pick" is the Draft OS decision's — the player the draft card and Chimmy name — taken from this
  // clock's vetted pool. Bounded and never throws; with no decision pick the recommender below picks as before.
  if (chimmyManager) {
    const os = await draftOsChimmyQueuePick({ leagueId, userId: chimmyManager, rosterId: rid, draftType: draftSession.draftType, board }).catch(() => null)
    if (os) {
      const picked: BestAvailableAutopickResolved = {
        playerName: os.entry.playerName,
        position: os.entry.position,
        team: os.entry.team,
        playerId: os.entry.playerId,
        byeWeek: os.entry.byeWeek,
        reason: `Chimmy's pick for your team: ${os.reason || 'Draft OS recommendation.'}`,
        strategy: 'need-based',
        source: 'draft-os',
      }
      return draftAsMeNote ? { ...picked, reason: draftAsMeNote } : picked
    }
  }

  const rosterSlots = await getRosterSlotLabelsForLeagueDraft(leagueId, sport)

  // Not in a devy college draft: the recommender weighs the pro lineup's open positions, and a prospect
  // (G / F / C, no ADP) is headed for a DEVY seat. There the best-ranked prospect below is the pick.
  if ((autopickBehavior === 'need-based' || chimmyQueue) && !devyCollegeDraft) {
    const rec = computeDraftRecommendation({
      available: board.map((entry) => ({
        name: entry.playerName,
        position: entry.position,
        team: entry.team,
        adp: entry.adp,
        byeWeek: entry.byeWeek,
      })),
      teamRoster: ownPositions.map((position) => ({ position })),
      rosterSlots,
      round: current.round,
      pick: current.slot,
      totalTeams: draftSession.teamCount,
      sport,
      isDynasty,
      isSF: isSuperflex,
      mode: 'needs',
      aiAdpByKey,
      draftEligiblePositions: draftEligiblePositions ?? undefined,
    })
    const candidate = rec.recommendation?.player
    if (candidate) {
      const fromPool =
        board.find(
          (entry) =>
            normalizeName(entry.playerName) === normalizeName(candidate.name) &&
            String(entry.position).toUpperCase() === String(candidate.position).toUpperCase()
        ) ?? board[0]
      if (fromPool) {
        const why = rec.recommendation?.reason || 'Need-based fallback recommendation.'
        selected = {
          playerName: fromPool.playerName,
          position: fromPool.position,
          team: fromPool.team,
          playerId: fromPool.playerId,
          byeWeek: fromPool.byeWeek,
          reason: chimmyQueue ? `Chimmy's pick for your team: ${why}` : why,
          strategy: 'need-based',
          ...(chimmyQueue ? { source: 'recommender' as const } : {}),
        }
      }
    }
  }

  if (!selected) {
    // Last chance to fill the starting lineup: `board` is already limited to players who can start in an
    // open spot when this team's remaining picks only just cover them.
    const sorted = [...board].sort((a, b) => {
      const keyA = `${normalizeName(a.playerName)}|${(a.position || '').toLowerCase()}|${(a.team || '').toLowerCase()}`
      const keyB = `${normalizeName(b.playerName)}|${(b.position || '').toLowerCase()}|${(b.team || '').toLowerCase()}`
      const adpA = aiAdpByKey?.[keyA] ?? a.adp ?? 999
      const adpB = aiAdpByKey?.[keyB] ?? b.adp ?? 999
      if (adpA !== adpB) return adpA - adpB
      // A devy league's college board: the likelier draftee first, then the better recruit, a ranked
      // prospect before an unranked one. This is the order the draft board lists them in
      // (compareDraftEntriesByStableRank), which never reached auto-pick: with no ADP and no projection a
      // prospect was taken by first name.
      const outlookA = a.draftOutlookPct ?? null
      const outlookB = b.draftOutlookPct ?? null
      if (outlookA != null && outlookB != null && outlookA !== outlookB) return outlookB - outlookA
      if (outlookA != null && outlookB == null) return -1
      if (outlookA == null && outlookB != null) return 1
      const rankA = a.recruitingRank ?? null
      const rankB = b.recruitingRank ?? null
      if (rankA != null && rankB != null && rankA !== rankB) return rankA - rankB
      if (rankA != null && rankB == null) return -1
      if (rankA == null && rankB != null) return 1
      // Same ADP — in a sport with no ADP feed, none on either side: the higher projected scorer,
      // not the earlier name. Alphabetical here drafted a whole college basketball board A to Z.
      const projA = a.projectedPointsPerGame ?? null
      const projB = b.projectedPointsPerGame ?? null
      if (projA != null && projB != null && projA !== projB) return projB - projA
      if (projA != null && projB == null) return -1
      if (projA == null && projB != null) return 1
      return a.playerName.localeCompare(b.playerName)
    })
    const top = sorted[0]
    if (top) {
      selected = {
        playerName: top.playerName,
        position: top.position,
        team: top.team,
        playerId: top.playerId,
        byeWeek: top.byeWeek,
        reason:
          devyCollegeDraft && top.draftOutlookPct != null
            ? 'Queue empty; selected the prospect with the best draft outlook available.'
            : devyCollegeDraft && top.recruitingRank != null
            ? 'Queue empty; selected the best-ranked prospect available.'
            : autopickBehavior === 'need-based' || chimmyQueue
              ? 'Need-based fallback unavailable; selected best ranked available player.'
              : 'Queue empty; selected best ranked available player.',
        strategy: 'bpa',
      }
    }
  }

  // A manager on Chimmy Queue chose Chimmy's pick, so its reason stands; the "not enough history" note
  // (from the league-wide Draft like me stepping aside) would otherwise replace it.
  return selected && draftAsMeNote && !chimmyQueue ? { ...selected, reason: draftAsMeNote } : selected
}

/** NFL only (the ledger grades NFL); reads the warm pool's projections, never builds the pool. */
async function recordAutopickForLedger(leagueId: string, rosterId: string, selected: BestAvailableAutopickResolved): Promise<void> {
  const session = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    select: { id: true, sessionKind: true, teamCount: true, picks: { where: { rosterId }, orderBy: { overall: 'desc' }, take: 1, select: { overall: true, round: true, playerName: true } } },
  })
  const pick = session?.picks[0]
  if (!session || session.sessionKind === 'mock' || !pick || pick.playerName.trim() !== selected.playerName.trim()) return
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true } })
  if (String(league?.sport ?? '').toUpperCase() !== 'NFL') return
  const { getWarmDraftPoolSnapshotFast } = await import('@/lib/draft-room/ensureDraftPoolReady')
  const snap = await getWarmDraftPoolSnapshotFast(leagueId, { allowStale: true })
  if (!snap.warm) return
  const projections = new Map<string, number>()
  for (const raw of snap.payload.entries as unknown[]) {
    const e = raw as { name?: unknown; position?: unknown; projectedPoints?: unknown; nflDraftProjectionSplits?: { projectedPoints?: unknown } | null }
    if (typeof e.name !== 'string' || typeof e.position !== 'string') continue
    const p = typeof e.projectedPoints === 'number' ? e.projectedPoints : typeof e.nflDraftProjectionSplits?.projectedPoints === 'number' ? e.nflDraftProjectionSplits.projectedPoints : null
    if (p != null && Number.isFinite(p) && p > 0) projections.set(`${e.name}|${e.position}`, p)
  }
  const { recordAutopickDecision } = await import('@/lib/shared-services/draft/recommendationRecorder')
  await recordAutopickDecision({
    sport: 'NFL',
    leagueId,
    sessionKey: session.id,
    rosterKey: rosterId,
    overallPick: pick.overall,
    round: pick.round,
    picked: { name: selected.playerName, position: selected.position, team: selected.team ?? null, adp: null },
    strategy: selected.strategy,
    reason: selected.reason,
    projections,
    poolSize: (snap.payload.entries as unknown[]).length,
  })
}

/**
 * Slow-draft cron: submit best-available after queue-first produced no pick.
 *
 * Commit Q — accepts an optional `expectedOverall` so callers (the
 * cron tick, the autopick-expired route) can pass the overall they
 * computed when resolving the on-clock state. Combined with Commit M's
 * stale-overall guard inside `submitPick`, this short-circuits a
 * doomed-pick race the moment another writer lands a pick first.
 * Falling back to the in-tx `picks.length` guard alone would still be
 * correct, but the explicit pass is cheap and clearer.
 */
export async function submitBestAvailableAutopickForExpiredTimer(
  leagueId: string,
  onClockRosterId: string,
  expectedOverall?: number
): Promise<{ ok: true; pick: BestAvailableAutopickResolved } | { ok: false; error: 'no_pool' | 'submit_failed' | 'offline_draft' }> {
  // The commissioner enters every pick of an offline draft — and the AI try below would spend a model call.
  if (await isOfflineDraft(leagueId)) return { ok: false, error: 'offline_draft' }
  if (!(await loadSeasonDraftContext(leagueId))) {
    const { tryAiOpponentAutopickForExpiredTimer } = await import('@/lib/ai/opponents/liveDraftAiAutopick')
    const aiTry = await tryAiOpponentAutopickForExpiredTimer(leagueId, onClockRosterId)
    if (aiTry.ok) return aiTry
  }

  const selected = await resolveBestAvailableAutopickCandidate(leagueId, onClockRosterId)
  if (!selected) return { ok: false, error: 'no_pool' }

  const result = await submitPick({
    leagueId,
    playerName: selected.playerName.trim(),
    position: selected.position.trim(),
    team: selected.team ?? null,
    playerId: selected.playerId ?? null,
    byeWeek: selected.byeWeek ?? null,
    rosterId: onClockRosterId,
    source: 'auto',
    expectedOverall,
    // Why it was picked, shown on the board's player card (autoPickReason in the session snapshot).
    pickMetadata: { autopick: { strategy: selected.strategy, reason: selected.reason, ...(selected.source ? { source: selected.source } : {}) } },
  })

  if (!result.success) return { ok: false, error: 'submit_failed' }
  // Decision OS ledger (2026-11-22): the pick, why, and the board's projections, so the six-hourly grading
  // can say how Chimmy's auto-picks held up. Background only; never delays or fails the pick.
  void recordAutopickForLedger(leagueId, onClockRosterId, selected).catch(() => undefined)
  return { ok: true, pick: selected }
}
