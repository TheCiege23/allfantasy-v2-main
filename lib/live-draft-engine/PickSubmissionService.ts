import { lotName, inventoryLot, isNonplayer, hasPlayerCopy } from './draftInventory'
import { enqueueFinalization } from './finalizationJob'
import { seasonDraftSessionError } from '@/lib/tournament/seasonDraftBoard'
import { pickClockSecondsForOverall } from '@/lib/draft-order/pickTimer'
import { syncDraftProgressPointer } from '@/lib/live-draft-engine/draftProgressPointer'
import { prepareSeasonDraftPool } from '@/lib/tournament/seasonDraftRefresh'
import { loadSeasonDraftContext, validateSeasonDraftPlayer } from '@/lib/tournament/seasonDraftRuntime'
/**
 * Pick submission: validate, persist, advance timer, optional roster append.
 * Uses transaction to avoid race conditions (duplicate picks, wrong order).
 */

import { Prisma } from '@prisma/client'
import { recordArchiveEvent, json } from '@/lib/draft-archive/events'
import { prisma } from '@/lib/prisma'
import { assertDraftSessionBelongsToLeague } from '@/lib/engine-testing/hardening/engineInvariants'
import { logEngineInvariantOptional } from '@/lib/engine-testing/runtime/invariantRuntime'
import { formatPickLabel } from './DraftOrderService'
import { computeTimerEndAt } from './DraftTimerService'
import { absentClockSeconds, normalizeAbsentManagerRule } from '@/lib/draft-day/absentManager'
import { ANNUAL_C2C_DRAFT, annualC2CDraftSeason } from './annualC2CDraft'
import { resolveAnnualC2CPick } from './annualC2CPickEligibility'
import { validatePickSubmission, validateDevyEligibilityAsync, validateC2CEligibilityAsync } from './PickValidation'
import { validateSpecialtyDraftPools } from './SpecialtyDraftPoolValidation'
import { isRookieRestrictedPlayerPool, resolveServerRookieStatus } from './serverRookieStatus'
import { startupTaxiRoundsForDraft, taxiRoundEligible } from '@/lib/taxi/startupTaxiRounds'
import { loadKnownYearsExp } from '@/lib/roster-lineup-engine/playerYearsExp'
import { validateRosterFitForDraftPick } from './RosterFitValidation'
import { resolveCurrentOnTheClock } from './CurrentOnTheClockResolver'
import { resolvePickOwner } from './PickOwnershipResolver'
import { getDraftUISettingsForLeague } from '@/lib/draft-defaults/DraftUISettingsResolver'
import { getManagerColorBySeed } from '@/lib/draft-room'
import { completeDraftSession } from './DraftSessionService'
import { recordTrendSignalByPlayerId, resolveTrendPlayerIds } from '@/lib/player-trend/signal-integration'
import { resolveSportForTrend } from '@/lib/player-trend/SportTrendContextResolver'
import type { SlotOrderEntry } from './types'
import { buildKeeperLocks } from './keeper/KeeperDraftOrder'
import type { KeeperConfig, KeeperSelection } from './keeper/types'
import { signRookieContractForPick } from '@/lib/salary-cap/RookieContractService'
import { isDraftBoardFull, isDraftPickRowEmpty, resolveNextOpenPickOverall } from './draftPickEmpty'
import {
  DRAFT_PICK_AUCTION_DRAFT,
  DRAFT_PICK_DUPLICATE_PLAYER,
  DRAFT_PICK_NOT_LIVE,
  DRAFT_PICK_OFFLINE_DRAFT,
  DRAFT_PICK_RACE_RETRY,
  DRAFT_PICK_ROOKIE_OVERRIDE_REQUIRED,
  DRAFT_PICK_STALE_OVERALL,
  type PickAuthorityCode,
} from './pickAuthorityCodes'
import { loadLeagueRosteredPlayers, rosteredHolder } from './rosteredPlayerGuard'
import { logStructured } from '@/lib/logging/structured'
import { recordEngineTelemetrySample } from '@/lib/analytics/recordAnalyticsEvent'
import { ENGINE } from '@/lib/analytics/eventNames'
import { withPickLock } from '@/lib/draft/draftLock'
import { resolveAdpAtPick } from '@/lib/draft-room/adpAtPick'
import { resolveStoredPickHeadshot } from '@/lib/draft-room/storedPickHeadshot'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { loadNbaSurvivorRosterEligibility, nbaSurvivorPlayerIdMatches } from '@/lib/draft-room/nbaSurvivorRosterEligibility'
import { ESPN_NCAAB_DEVY_ID_PREFIX } from '@/lib/devy/ncaabRosterEvidence'
import { verifyNcaabCollegeDraftPick } from '@/lib/devy/verifyNcaabDraftPick'
import { createDraftCollegeRight } from '@/lib/devy/nbaDraftRights'
import { clearCollegeRightsNobodyHolds } from '@/lib/devy/heldCollegePlayers'
import { isDevyLeague } from '@/lib/devy/DevyLeagueConfig'
import { draftRoundSide } from '@/lib/draft-defaults/startupCollegeDraft'
import { auctionBoardOf, auctionSideOf, auctionSideRefusal, auctionSideRoom } from '@/lib/live-draft-engine/auction/auctionSeatSides'
import { AUCTION_PICK_ERROR, OFFLINE_AUCTION_ERROR, refusesPickInAuction } from '@/lib/live-draft-engine/auction/auctionPickRule'
import { isOfflineDraft } from '@/lib/live-draft-engine/offlineDraft'
import { loadAuctionSeatSides, withAuctionSides } from '@/lib/live-draft-engine/auction/auctionSeatSidesData'
import { isC2CLeague } from '@/lib/merged-devy-c2c/C2CLeagueConfig'

/** `pickMetadata.autopick.reason`, when an automatic pick recorded why it chose this player. */
function autoPickReasonFrom(meta: unknown): string | null {
  const auto = meta && typeof meta === 'object' ? (meta as { autopick?: unknown }).autopick : null
  const reason = auto && typeof auto === 'object' ? (auto as { reason?: unknown }).reason : null
  return typeof reason === 'string' && reason.trim() ? reason.trim() : null
}

/** How close to its deadline an automatic pick still counts as the clock having run out. */
const TIMEOUT_AUTO_GRACE_MS = 3_000

export interface SubmitPickInput {
  leagueId: string
  playerName: string
  position: string
  team?: string | null
  byeWeek?: number | null
  playerId?: string | null
  /** Headshot URL captured at commit (from pool normalization / DB) for stable board & history rendering. */
  playerImageUrl?: string | null
  rosterId?: string | null
  /** User who submitted the pick (manager or commissioner). */
  madeByUserId?: string | null
  source?: 'user' | 'auto' | 'commissioner' | 'keeper' | 'devy' | 'college' | 'promoted_devy'
  tradedPicks?: { round: number; originalRosterId: string; previousOwnerName: string; newRosterId: string; newOwnerName: string }[]
  /** Override asset classification (dispersal, pick_slot, etc.). */
  assetType?: 'player' | 'rookie_pick' | 'devy_pick' | 'dispersal_asset' | 'pick_slot' | 'c2c_college'
  pickMetadata?: Record<string, unknown> | null
  /** Client view of next overall (typically picks.length + 1); stale guard when it differs from server. */
  expectedOverall?: number
  /** When true, commissioner correction flow — on-clock check skipped in validation. */
  commissionerOverride?: boolean
  /**
   * A commissioner's explicit confirmation to enter a non-rookie in a rookies-only draft (owner
   * 2026-11-30: blocked by default, overridable, and recorded on the pick as `rookiePoolOverride`).
   */
  rookieOverride?: boolean
}

export interface SubmitPickResult {
  success: boolean
  error?: string
  code?: 'ROSTER_CONFIGURATION_INCOMPLETE' | PickAuthorityCode
  idempotentReplay?: boolean
  snapshot?: { sessionId: string; overall: number; pickLabel: string; rosterId: string }
}

async function resolveCurrentOverallForStalePreflight(leagueId: string): Promise<number | null> {
  const session = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    include: { picks: { orderBy: { overall: 'asc' } } },
  })
  if (!session) return null

  const current = resolveCurrentOnTheClock({
    totalPicks: session.rounds * session.teamCount,
    picks: (session.picks ?? []).map((p) => ({
      overall: p.overall,
      playerName: p.playerName,
      position: p.position,
      pickMetadata: p.pickMetadata ?? null,
    })),
    teamCount: session.teamCount,
    draftType: session.draftType as 'snake' | 'linear' | 'auction',
    thirdRoundReversal: session.thirdRoundReversal, reversalRound: session.reversalRound ?? null,
    slotOrder: (session.slotOrder as unknown as SlotOrderEntry[]) ?? [],
  })
  return current?.overall ?? null
}

/**
 * Internal: pick core logic — validation + transaction. Called under a distributed lock.
 * Not exported; external callers use the `submitPick` wrapper below.
 */
async function _submitPickCore(input: SubmitPickInput): Promise<SubmitPickResult> {
  const session = await prisma.draftSession.findFirst({
    where: { leagueId: input.leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    include: { picks: { orderBy: { overall: 'asc' } } },
  })
  if (!session) return { success: false, error: 'Draft session not found' }
  const seasonContext = await loadSeasonDraftContext(input.leagueId)
  const seasonMode = seasonContext?.config.draftType
  if (seasonContext) {
    const contractError = seasonDraftSessionError(seasonContext, session)
    if (contractError) return { success: false, error: contractError }
    if (session.draftType === 'auction' || input.tradedPicks?.length || (input.assetType && input.assetType !== 'player')) {
      return { success: false, error: 'This tournament pick requires its frozen draft flow.' }
    }
    if (seasonMode === 'offline') {
      const owner = input.source === 'commissioner' && input.madeByUserId &&
        await prisma.tournamentShell.findFirst({ where: { id: seasonContext.tournamentId, commissionerId: input.madeByUserId }, select: { id: true } })
      if (!owner) return { success: false, error: 'The tournament commissioner records offline picks.', code: DRAFT_PICK_OFFLINE_DRAFT }
    } else if (input.commissionerOverride || (input.source && !['user', 'auto'].includes(input.source)) ||
      (seasonMode === 'auto' && (input.source !== 'auto' || input.madeByUserId))) {
      return { success: false, error: 'This tournament pick requires its frozen draft flow.' }
    }
  }
  const offlineAuction = session.draftType === 'auction' && await isOfflineDraft(input.leagueId)
  if (refusesPickInAuction(session.draftType, input.source, offlineAuction)) {
    return { success: false, error: offlineAuction ? OFFLINE_AUCTION_ERROR : AUCTION_PICK_ERROR, code: DRAFT_PICK_AUCTION_DRAFT }
  }

  logEngineInvariantOptional(
    assertDraftSessionBelongsToLeague({
      sessionLeagueId: session.leagueId,
      expectedLeagueId: input.leagueId,
    }),
    'submitPick.draft_session_league',
    { leagueId: input.leagueId, sessionId: session.id },
  )

  const slotOrder = (session.slotOrder as unknown as SlotOrderEntry[]) ?? []
  const tradedPicksRaw = (session as any).tradedPicks
  const tradedPicks = Array.isArray(tradedPicksRaw) ? tradedPicksRaw : []
  const teamCount = session.teamCount
  const totalPicks = session.rounds * teamCount
  // Use the picks array (not just picksCount) so that commissioner-cleared empty slots
  // (gap boards) are skipped and the correct next open overall is resolved.
  const picksForResolver = session.picks.map((p) => ({
    overall: p.overall,
    playerName: p.playerName,
    position: p.position,
    pickMetadata: (p as { pickMetadata?: unknown | null }).pickMetadata ?? null,
  }))
  const current = resolveCurrentOnTheClock({
    totalPicks,
    picks: picksForResolver,
    teamCount,
    draftType: session.draftType as 'snake' | 'linear' | 'auction',
    thirdRoundReversal: session.thirdRoundReversal, reversalRound: session.reversalRound ?? null,
    slotOrder,
  })
  if (!current) {
    return { success: false, error: 'Draft is complete or not started', code: DRAFT_PICK_NOT_LIVE }
  }

  // overall comes from the resolver so it correctly handles boards with gaps
  const overall = current.overall
  if (input.expectedOverall != null && input.expectedOverall !== overall) {
    return {
      success: false,
      error: 'Draft board moved; refresh and retry.',
      code: DRAFT_PICK_STALE_OVERALL,
    }
  }
  const round = Math.ceil(overall / teamCount)
  const slot = current.slot
  const resolvedOwner = resolvePickOwner(round, slot, slotOrder, tradedPicks)
  const effectiveRosterId = input.rosterId ?? resolvedOwner?.rosterId ?? current.rosterId
  const onClockRosterId = resolvedOwner?.rosterId ?? current.rosterId
  const nonplayer = isNonplayer(input)
  const configuredLots = (session.dispersalPoolConfig as { assets?: Array<{ id: string }> } | null)?.assets
  if (!nonplayer && Array.isArray(configuredLots) && configuredLots.some(a => a?.id === input.playerId)) {
    return { success: false, error: 'Dispersal assets cannot be drafted as players.' }
  }
  const lot = nonplayer && inventoryLot(session, { ...input, rosterId: effectiveRosterId })
  if (nonplayer && !lot) {
    return { success: false, error: 'Select an available asset from this dispersal inventory.' }
  }
  if (lot) input = { ...input, position: 'ASSET', playerName: lotName(lot), team: null }
  const playerCopies = seasonContext || (input.assetType && input.assetType !== 'player') ? 1 : session.playerCopies ?? 1
  const validation = validatePickSubmission({
    playerCopies,
    playerName: input.playerName,
    position: input.position,
    rosterId: effectiveRosterId,
    currentOnClockRosterId: onClockRosterId,
    existingPicks: session.picks
      .filter((p) => !isDraftPickRowEmpty(p))
      .map((p) => ({ rosterId: p.rosterId, playerName: p.playerName, position: p.position, playerId: p.playerId ?? null })),
    playerId: input.playerId ?? null,
    sessionStatus: session.status,
    commissionerOverride: !seasonContext && (input.commissionerOverride === true || input.source === 'commissioner'),
  })
  if (!validation.valid) {
    return {
      success: false,
      error: validation.error,
      ...(validation.code ? { code: validation.code } : {}),
    }
  }

  const league = input.source !== 'keeper' ? await prisma.league.findUnique({
    where: { id: input.leagueId },
    select: { sport: true, leagueVariant: true, settings: true, leagueType: true, isDynasty: true, taxiSlots: true, taxiAllowNonRookies: true, taxiYearsLimit: true },
  }) : null
  if (input.source !== 'keeper') {
    if (league?.sport === 'NBA' && league.leagueVariant === 'survivor') {
      const roster = await loadNbaSurvivorRosterEligibility(totalPicks)
      if (!roster.ready || !nbaSurvivorPlayerIdMatches(roster, input.playerName, input.playerId)) {
        return { success: false, error: roster.ready
          ? 'This player is not on the verified current NBA roster. Refresh the draft pool and choose another player.'
          : roster.reason ?? 'Current NBA roster unavailable' }
      }
    }
  }

  const keeperConfig = (session.keeperConfig ?? (session as any).keeperConfig) as KeeperConfig | null
  const keeperSelections = (session.keeperSelections ?? (session as any).keeperSelections) as KeeperSelection[] | null
  if (keeperConfig?.maxKeepers && Array.isArray(keeperSelections) && keeperSelections.length > 0) {
    const keeperLocks = buildKeeperLocks(
      keeperSelections,
      slotOrder,
      tradedPicks,
      teamCount,
      session.rounds,
      session.draftType as 'snake' | 'linear' | 'auction',
      session.thirdRoundReversal,
      session.reversalRound ?? null,
    )
    const lock = keeperLocks.find((item) => item.round === round && item.slot === slot)
    if (lock && input.source !== 'keeper') {
      return { success: false, error: 'This slot is keeper-locked and will be auto-applied.' }
    }
    if (lock && input.source === 'keeper') {
      if (lock.playerName.trim().toLowerCase() !== input.playerName.trim().toLowerCase()) {
        return { success: false, error: 'Keeper lock mismatch for this slot.' }
      }
    }
  }

  /*
   * A player already live on a league roster cannot be drafted again (./rosteredPlayerGuard.ts). The
   * duplicate check above only sees THIS draft's board, so a dynasty rookie draft — rosters carried onto
   * the new season before it opens — took a rostered player, and finalization put him on a second team.
   * Exempt by design: keepers and promoted devy players are the team's own rostered players; a dispersal
   * draft redistributes rostered players; the tournament season flow has its own frozen validation; a
   * SKIP and a non-player asset name no player.
   */
  const managedLots = Object.prototype.hasOwnProperty.call(session.dispersalPoolConfig ?? {}, 'inventoryOrigin')
  const isDispersalDraft = !managedLots && (
    String((session as { draftModeLabel?: string | null }).draftModeLabel ?? '').toLowerCase() === 'dispersal' ||
    (session as { dispersalPoolConfig?: unknown }).dispersalPoolConfig != null)
  const annualCombined = session.draftModeLabel === ANNUAL_C2C_DRAFT
  const skip = (input.position || '').toUpperCase() === 'SKIP'
  const authorizedSkip = skip && (input.source === 'commissioner' || (input.source === 'auto' && !input.madeByUserId))
  const annualAsset = annualCombined && !authorizedSkip
    ? await resolveAnnualC2CPick(prisma, input.leagueId, league?.sport ?? '', input)
    : null
  if (annualCombined && !authorizedSkip && !annualAsset) {
    return { success: false, error: 'Select an available, verified Canton rookie or Campus player from the combined draft board.' }
  }
  const namesAPlayer = !skip &&
    (annualCombined ? annualAsset === 'player' : !input.assetType || input.assetType === 'player')
  if (!seasonContext && !isDispersalDraft && namesAPlayer && input.source !== 'keeper' && input.source !== 'promoted_devy') {
    const holder = rosteredHolder(await loadLeagueRosteredPlayers(input.leagueId), input)
    if (holder) {
      return { success: false, error: `${input.playerName} is already on a roster in this league.`, code: DRAFT_PICK_DUPLICATE_PLAYER }
    }
  }

  const seasonError = await validateSeasonDraftPlayer(input.leagueId, effectiveRosterId, session.picks, input)
  if (seasonError) return { success: false, error: seasonError }

  const rosterFit = nonplayer || seasonContext || annualAsset === 'c2c_college' ? { valid: true } : await validateRosterFitForDraftPick({
    leagueId: input.leagueId,
    rosterId: effectiveRosterId,
    existingPicks: session.picks
      .filter(p => !annualCombined || p.assetType !== 'c2c_college')
      .map(p => ({ rosterId: p.rosterId, position: p.position })),
    newPickPosition: input.position,
    skipPositionLimits: (input.source === 'auto' && !input.madeByUserId) || input.source === 'keeper' || input.source === 'promoted_devy',
  })
  if (!rosterFit.valid) return { success: false, error: rosterFit.error }

  const roundForEligibility = round ?? 1
  const rawC2cConfig = session.c2cConfig ?? (session as any).c2cConfig
  const c2cConfig =
    rawC2cConfig && typeof rawC2cConfig === 'object' && (rawC2cConfig as any).enabled
      ? { enabled: true, collegeRounds: Array.isArray((rawC2cConfig as any).collegeRounds) ? (rawC2cConfig as any).collegeRounds : [] }
      : null
  const rawDevyConfig = session.devyConfig ?? (session as any).devyConfig
  // No round list means any player in any round (`draftRoundSide`). Read as an empty list, which means pro-only, it
  // refused every known college player in a college football Devy league's draft.
  const devyConfig =
    rawDevyConfig && typeof rawDevyConfig === 'object' && (rawDevyConfig as any).enabled && Array.isArray((rawDevyConfig as any).devyRounds)
      ? { enabled: true, devyRounds: (rawDevyConfig as any).devyRounds }
      : null

  // NBA college picks must be identified by provider ID, not an unscoped name lookup.
  // The source is a transport label (autopick, user, commissioner), never asset authority.
  const nbaCollegeId = String(input.playerId ?? '').startsWith(ESPN_NCAAB_DEVY_ID_PREFIX)
  const nba = league?.sport === 'NBA'
  let verifiedNbaCollege: 'c2c_college' | 'devy_pick' | null = null
  if (nbaCollegeId && !annualCombined) {
    if (!nba || seasonContext) return { success: false, error: 'This college player is not eligible in this draft.' }
    const [c2cLeague, devyLeague, verified] = await Promise.all([
      isC2CLeague(input.leagueId), isDevyLeague(input.leagueId),
      verifyNcaabCollegeDraftPick(prisma, { playerId: input.playerId, playerName: input.playerName, position: input.position, now: new Date() }),
    ])
    if (!verified || (!c2cLeague && !devyLeague)) return { success: false, error: 'This college player is not on a verified current roster. Refresh the draft pool.' }
    verifiedNbaCollege = c2cLeague ? 'c2c_college' : 'devy_pick'
  }
  if (!annualCombined && nba && !verifiedNbaCollege && (input.source === 'college' || input.source === 'devy' || input.assetType === 'c2c_college' || input.assetType === 'devy_pick')) {
    return { success: false, error: 'Select a verified current college player.' }
  }
  const nbaCollegeRound = c2cConfig?.collegeRounds.includes(roundForEligibility) ?? devyConfig?.devyRounds.includes(roundForEligibility) ?? false
  // A skipped pick names no player, so no round restriction applies to it.
  if (!annualCombined && nba && !skip && (c2cConfig || devyConfig)) {
    if (nbaCollegeRound && !verifiedNbaCollege) return { success: false, error: 'This round is college-only. Select a verified college player.' }
    if (!nbaCollegeRound && verifiedNbaCollege) return { success: false, error: 'This round is pro-only. Select a pro player.' }
  }

  if (!annualCombined && !nba && !skip && c2cConfig?.enabled) {
    const c2cValidation = await validateC2CEligibilityAsync(
      { currentRound: roundForEligibility, playerName: input.playerName, c2cConfig },
      prisma
    )
    if (!c2cValidation.valid) return { success: false, error: c2cValidation.error }
  } else if (!annualCombined && !nba && !skip && devyConfig?.enabled) {
    const devyValidation = await validateDevyEligibilityAsync(
      {
        currentRound: roundForEligibility,
        playerName: input.playerName,
        position: input.position,
        source: input.source,
        devyConfig,
      },
      prisma
    )
    if (!devyValidation.valid) return { success: false, error: devyValidation.error }
  }

  const owner = resolvePickOwner(round, slot, slotOrder, annualCombined ? tradedPicks : input.tradedPicks ?? tradedPicks)
  const displayName = owner?.displayName ?? current.displayName
  const slotOriginalRosterId = slotOrder.find((s) => s.slot === slot)?.rosterId ?? onClockRosterId

  const draftCollegeAsset = annualAsset === 'c2c_college' ? annualAsset : verifiedNbaCollege
  let assetType: string = annualCombined ? annualAsset ?? 'player' : verifiedNbaCollege ?? input.assetType ?? 'player'
  if (!annualCombined && !input.assetType && !verifiedNbaCollege) {
    /*
     * In a draft with college rounds the ROUND says what was drafted, not who sent the pick: an auto-pick arrives as
     * `auto`, so every football college player it took was filed as a pro on the season roster, over the active limit,
     * and his devy or campus seat stayed empty. (Basketball college players are verified by id above.)
     */
    const side = nba || skip ? null : draftRoundSide({ draftModeLabel: session.draftModeLabel, devyConfig: rawDevyConfig, c2cConfig: rawC2cConfig }, roundForEligibility)
    if (side === 'college') assetType = c2cConfig ? 'c2c_college' : 'devy_pick'
    else if (input.source === 'promoted_devy') assetType = 'devy_pick'
    else if (side === 'pro') assetType = 'player'
    else if (input.source === 'devy') assetType = 'devy_pick'
    else if (input.source === 'college') assetType = 'c2c_college'
    else assetType = 'player'
  }

  // A pick entered straight onto a Devy or C2C auction's board answers to the same two counts as a win there. Its round
  // says nothing: the board fills in the order the lots sold.
  const auctionSides = session.draftType === 'auction' && !seasonContext && !skip ? await loadAuctionSeatSides(input.leagueId, session) : null
  if (auctionSides) {
    const [player] = await withAuctionSides(auctionSides, [{ playerName: input.playerName, position: input.position, team: input.team ?? null, playerId: input.playerId ?? null }])
    const side = auctionSideOf(player!)
    const refusal = auctionSideRefusal(auctionSides, side, auctionSideRoom(auctionSides, auctionBoardOf(session), effectiveRosterId)[side])
    if (refusal) return { success: false, error: refusal }
  }

  // Manager picks and autopicks. Autopick filters its candidates with the same resolver
  // (`filterCandidatesForPlayerPool`), because a refused autopick retries the same player.
  const pickSource = input.source ?? 'user'
  const strictNfl = league?.sport === 'NFL' && !annualCombined &&
    (session.playerPool === 'rookies_only' || session.draftModeLabel === 'rookie')
  const serverRookieStatus =
    (strictNfl || (!annualCombined && isRookieRestrictedPlayerPool(session.playerPool) &&
    (pickSource === 'user' || pickSource === 'auto') &&
    assetType === 'player'))
      ? await resolveServerRookieStatus({ leagueId: input.leagueId, playerId: input.playerId, playerName: input.playerName, sport: league?.sport })
        ?? (session.playerPool === 'rookies_only' ? false : null)
      : null
  if (strictNfl && (serverRookieStatus !== true || assetType !== 'player')) {
    return { success: false, error: 'Select an available NFL rookie from this draft year.' }
  }
  const specialtyPool = validateSpecialtyDraftPools({
    draftModeLabel: (session as { draftModeLabel?: string | null }).draftModeLabel,
    dispersalPoolConfig: (session as { dispersalPoolConfig?: unknown }).dispersalPoolConfig,
    playerPool: annualCombined ? 'all' : session.playerPool ?? 'all',
    effectiveRosterId,
    onClockRosterId,
    playerId: input.playerId,
    playerName: input.playerName,
    position: input.position,
    assetType,
    pickMetadata: input.pickMetadata ?? undefined,
    serverRookieStatus,
    commissionerOverride: input.source === 'commissioner',
  })
  if (!specialtyPool.valid) return { success: false, error: specialtyPool.error }
  /*
   * 🛑 A COMMISSIONER-ENTERED PICK SKIPPED THE ROOKIE CHECK, so an offline rookie draft, a force pick or a
   * pick edit could put a veteran into a rookies-only draft. Owner 2026-11-30: the same check as a manager,
   * and the commissioner may still enter him by confirming an override, which the pick records.
   */
  const commissionerRookiePick =
    pickSource === 'commissioner' && !annualCombined && assetType === 'player' &&
    String(session.playerPool ?? '').toLowerCase() === 'rookies_only' &&
    (input.position || '').toUpperCase() !== 'SKIP'
  const commissionerRookieOverride = commissionerRookiePick && input.rookieOverride === true
  /*
   * TAXI ROUNDS (lib/taxi/startupTaxiRounds.ts): a startup whose commissioner counts taxi spots as draft rounds offers
   * only taxi-eligible players in its last rounds, and those picks go to the taxi squad. Judged by the same rookie
   * verdict as a rookies-only draft, for every source that picks a player: a manager, autopick (whose candidates are
   * filtered the same way, so it never stalls the clock), and a commissioner, who may still confirm an override.
   */
  const taxiRounds = league
    ? startupTaxiRoundsForDraft({
        settings: league.settings,
        leagueType: league.leagueType,
        isDynasty: league.isDynasty,
        taxiSlots: league.taxiSlots,
        draftModeLabel: (session as { draftModeLabel?: string | null }).draftModeLabel,
        rounds: session.rounds,
        collegeRoundsEnabled: Boolean(devyConfig || c2cConfig),
      })
    : []
  let taxiRoundOverride = false
  if (taxiRounds.includes(roundForEligibility) && pickSource !== 'keeper' && assetType === 'player' && (input.position || '').toUpperCase() !== 'SKIP') {
    const rookie = await resolveServerRookieStatus({ leagueId: input.leagueId, playerId: input.playerId, playerName: input.playerName })
    const yearsExp = league?.taxiAllowNonRookies === true && rookie === false && input.playerId
      ? (await loadKnownYearsExp([String(league?.sport ?? 'NFL').toUpperCase()], [String(input.playerId)])).get(String(input.playerId)) ?? null
      : null
    if (!taxiRoundEligible({ rookie, yearsExp, taxiAllowNonRookies: league?.taxiAllowNonRookies, taxiYearsLimit: league?.taxiYearsLimit })) {
      if (pickSource === 'commissioner' && input.rookieOverride === true) {
        taxiRoundOverride = true
      } else {
        return {
          success: false,
          ...(pickSource === 'commissioner' ? { code: DRAFT_PICK_ROOKIE_OVERRIDE_REQUIRED } : {}),
          error: `Round ${roundForEligibility} is a taxi round: only taxi-eligible players (rookies) can be picked, and they go to the taxi squad. ${input.playerName} is not eligible.`,
        }
      }
    }
  }
  if (commissionerRookiePick && input.rookieOverride !== true) {
    const commissionerRookieStatus = await resolveServerRookieStatus({ leagueId: input.leagueId, playerId: input.playerId, playerName: input.playerName, sport: league?.sport })
    if (commissionerRookieStatus !== true) {
      return {
        success: false,
        code: DRAFT_PICK_ROOKIE_OVERRIDE_REQUIRED,
        error: `${input.playerName} could not be verified as a rookie. Confirm the override to include this player in the rookie draft.`,
      }
    }
  }
  const uiSettings = await getDraftUISettingsForLeague(input.leagueId)
  /*
   * An OFFLINE draft is drafted in person and the commissioner enters every pick. Nothing picks
   * automatically there: not an expired clock, an orphan or Chimmy-run team, "Auto-pick me", or the
   * worker. Every one of those submits with source 'auto' through here, so this one refusal covers
   * them all — found on staging, where an expired clock auto-drafted a real manager.
   */
  const offlineDraft = seasonContext ? seasonMode === 'offline' : uiSettings.executionMode === 'offline'
  /*
   * "No timer" is a choice in the commissioner's draft controls. The draft starts with no clock
   * (computeEffectivePickTimerSeconds returns null), but this write then armed one for the next team: with no
   * saved seconds the base below falls back to 90. So an untimed draft put every team on a 90-second clock from
   * its second pick on, and auto-picked for them when it ran out. A tournament season draft keeps its own mode.
   */
  const noTimerDraft = !seasonContext && uiSettings.timerMode === 'none'
  const untimed = offlineDraft || seasonMode === 'auto' || noTimerDraft
  if (offlineDraft && input.source === 'auto') {
    return { success: false, error: 'This is an offline draft: the commissioner enters every pick.', code: DRAFT_PICK_OFFLINE_DRAFT }
  }
  let tradedPickMeta = owner?.tradedPickMeta ? { ...owner.tradedPickMeta } : null
  if (tradedPickMeta) {
    tradedPickMeta.showNewOwnerInRed = Boolean(uiSettings.tradedPickOwnerNameRedEnabled)
    if (uiSettings.tradedPickColorModeEnabled) {
      const seed = String(tradedPickMeta.newOwnerName ?? owner?.rosterId ?? displayName ?? 'manager')
      tradedPickMeta.tintColor = getManagerColorBySeed(seed).tintHex
    } else {
      delete tradedPickMeta.tintColor
    }
  }

  /*
   * The clock by round (step 4b, lib/draft-order/pickTimer.ts). `timerSeconds` is the clock for the pick AFTER this
   * one — the one this write arms — so "10 minutes from round 5" starts on 5.01, not one pick late. The pick being
   * made keeps its own round's clock in its archive.
   */
  const baseTimerSeconds = session.timerSeconds ?? 90
  const nextOverallForClock =
    resolveNextOpenPickOverall(
      [...session.picks.filter((p) => p.overall !== overall), { overall, playerName: input.playerName, position: input.position }],
      totalPicks,
    ) ?? overall + 1
  const timerSeconds = pickClockSecondsForOverall(baseTimerSeconds, session.timerRules, nextOverallForClock, teamCount) ?? baseTimerSeconds
  const thisPickClockSeconds = pickClockSecondsForOverall(baseTimerSeconds, session.timerRules, overall, teamCount) ?? baseTimerSeconds
  // No pick clock in an offline draft: nobody is on the clock in the app.
  const nextTimerEndAt = untimed ? null : computeTimerEndAt(timerSeconds)
  const absentRule = normalizeAbsentManagerRule(uiSettings?.absentManagerRule)
  /** The short clock for the team on the clock AFTER this pick, or null for the normal timer. */
  const absentClockForNextTeam = (picksAfter: Array<{ overall: number; rosterId: string; source?: string | null; playerName: string; position: string; pickMetadata?: unknown }>): number | null => {
    if (!absentRule.enabled) return null
    const next = resolveCurrentOnTheClock({
      totalPicks,
      picks: picksAfter.map((p) => ({ overall: p.overall, playerName: p.playerName, position: p.position, pickMetadata: p.pickMetadata ?? null })),
      teamCount,
      draftType: session.draftType as 'snake' | 'linear' | 'auction',
      thirdRoundReversal: session.thirdRoundReversal, reversalRound: session.reversalRound ?? null,
      slotOrder,
    })
    if (!next) return null
    const nextRound = Math.ceil(next.overall / teamCount)
    const nextRosterId = resolvePickOwner(nextRound, next.slot, slotOrder, tradedPicks)?.rosterId ?? next.rosterId
    return absentClockSeconds({ rule: absentRule, timerMode: uiSettings?.timerMode, timerSeconds, picks: picksAfter, nextRosterId })
  }

  /*
   * A COMMISSIONER CORRECTION MUST NOT RESUME A PAUSED DRAFT.
   *
   * Every successful pick used to write `status: 'in_progress'` and a fresh `timerEndAt`, which is
   * right for a manager picking on the clock and wrong for the commissioner. A pause is exactly
   * when corrections happen — reassigning a pick to the manager it should have gone to, fixing a
   * misdraft — and doing that silently un-paused the draft and started everyone's clock running.
   * The commissioner then had to notice and re-pause, racing the very managers they paused for.
   *
   * `resetTimer()` in DraftSessionService already encodes the correct semantic for this exact
   * situation — "stay paused; only refresh stored remainder (do not resume)" — and `undoPick`
   * calls it when a commissioner removes a player. This is that rule applied to the other half of
   * the pair: reassigning a pick resets the clock the same way removing a player does.
   *
   * Resuming stays an explicit commissioner action (resumeDraftSession), never a side effect of a
   * correction.
   */
  const isCommissionerCorrection =
    input.commissionerOverride === true || input.source === 'commissioner'
  const keepPaused = isCommissionerCorrection && session.status === 'paused'
  const picksCountAtSubmit = session.picks.length
  // Market ADP at this moment, so a manager's reach / value history can be read later.
  // Looked up before the transaction (it is a read of the cached pool) and never throws.
  const adpAtPick =
    assetType === 'player'
      ? await resolveAdpAtPick(input.leagueId, {
          playerId: input.playerId ?? null,
          playerName: input.playerName.trim(),
          position: input.position,
        })
      : null
  // Auto / AI / expired-clock picks arrive without the card's photo; look up the stored one so the
  // board shows a face instead of initials (non-NFL only - see storedPickHeadshot.ts).
  const clientImageUrl = /^https?:\/\//i.test(String(input.playerImageUrl ?? '').trim())
    ? String(input.playerImageUrl).trim()
    : null
  const playerImageUrl =
    clientImageUrl ??
    (assetType === 'player'
      ? await resolveStoredPickHeadshot({
          sport: (session as any).sportType ?? null,
          leagueId: input.leagueId,
          playerId: input.playerId ?? null,
          playerName: input.playerName,
          team: input.team ?? null,
        })
      : null)

  let pick: any
  try {
    pick = await prisma.$transaction(async (tx) => {
      const locked = await (tx as any).draftSession.findUnique({
        where: { id: session.id },
        include: { picks: { orderBy: { overall: 'asc' } } },
      })
      if (!locked) {
        throw new Error('Draft state changed; please retry')
      }
      if ((seasonContext || annualCombined) && (locked.version !== session.version || locked.status !== session.status)) {
        throw new Error('Draft state changed; please retry')
      }
      if (seasonContext && seasonDraftSessionError(seasonContext, locked)) throw new Error('Draft state changed; please retry')
      if (locked.picks.length !== picksCountAtSubmit) {
        throw new Error('Draft state changed; please retry')
      }
      if (playerCopies > 1 && (locked.playerCopies !== playerCopies || !input.playerId ||
          !hasPlayerCopy(locked.picks, input.playerId, effectiveRosterId, playerCopies))) throw new Error('Draft inventory changed')
      if (nonplayer && !inventoryLot(locked, { ...input, rosterId: effectiveRosterId })) throw new Error('Dispersal inventory changed')
      const existingAtOverall = locked.picks.find((p: any) => p.overall === overall)
      // If a real (non-empty) pick already landed at this slot, reject as stale
      if (existingAtOverall && !isDraftPickRowEmpty(existingAtOverall)) {
        throw new Error('Draft state changed; please retry')
      }
      // If a commissioner-cleared empty-slot row exists, delete it before inserting
      if (existingAtOverall) {
        await (tx as any).draftPick.delete({ where: { id: existingAtOverall.id } })
      }
      const { draftCollegeRightsId: _untrustedRightsId, ...clientMetadata } = input.pickMetadata ?? {}
      let draftCollegeRightsId: string | undefined
      if (!annualCombined && !skip && (assetType === 'devy_pick' || assetType === 'c2c_college') && input.playerId && input.source !== 'promoted_devy') {
        await clearCollegeRightsNobodyHolds(tx, input.leagueId, input.playerId)
      }
      if (draftCollegeAsset && input.playerId) {
        draftCollegeRightsId = await createDraftCollegeRight(tx, {
          leagueId: input.leagueId, rosterId: effectiveRosterId, playerId: input.playerId, assetType: draftCollegeAsset,
          seasonYear: annualC2CDraftSeason(session) ?? undefined,
        })
      }
      const created = await (tx as any).draftPick.create({
        data: {
          sessionId: session.id,
          sportType: (session as any).sportType ?? null,
          overall,
          round,
          slot,
          rosterId: effectiveRosterId,
          originalRosterId: slotOriginalRosterId,
          displayName,
          playerName: input.playerName.trim(),
          position: input.position,
          team: input.team ?? null,
          byeWeek: input.byeWeek ?? null,
          playerId: input.playerId ?? null,
          // The pool resolved this face for the card that was picked; the insert used to drop it,
          // so the board rebuilt one from the id — an NFL Sleeper URL for every sport. Only a real
          // URL is kept: the pool's "AF" placeholder is a data: URI, not a photo.
          playerImageUrl,
          tradedPickMeta: tradedPickMeta ? (tradedPickMeta as any) : undefined,
          source: input.source ?? 'user',
          assetType,
          ...(input.pickMetadata != null || commissionerRookieOverride
            ? {
                pickMetadata: {
                  ...clientMetadata,
                  // The commissioner confirmed entering a non-rookie in a rookies-only draft.
                  ...(commissionerRookieOverride || taxiRoundOverride ? { rookiePoolOverride: true } : {}),
                } as Prisma.InputJsonValue,
              }
            : {}),
          ownerUserId: input.madeByUserId ?? null,
        },
      })
      // Draft-day kit: a team whose last picks were all auto-picked gets the short clock.
      const absentSeconds = absentClockForNextTeam([...locked.picks, created])
      const sessionMutation = {
        where: { id: session.id },
        data: keepPaused
          ? {
              /*
               * Clock reset, pause preserved: the stored remainder is refreshed to a full timer so
               * the next manager on the clock gets a whole pick when the commissioner resumes,
               * and `timerEndAt` stays null because nothing is counting down while paused.
               */
              timerEndAt: null,
              pausedRemainingSeconds: timerSeconds,
              status: 'paused',
              version: { increment: 1 },
              updatedAt: new Date(),
            }
          : {
              timerEndAt: untimed ? null : absentSeconds != null ? computeTimerEndAt(absentSeconds) : nextTimerEndAt,
              /*
               * 🛑 A PICK MADE DURING THE NIGHT PAUSE LEFT THE LAST MANAGER'S FROZEN CLOCK BEHIND (2026-12-23).
               * Managers may pick while the overnight window holds the clock. This write armed the next
               * manager's clock and kept `overnightFrozenPickSeconds`, the seconds the PREVIOUS manager had
               * left. The reconciler leaves a frozen session alone, so the room showed that leftover all
               * night and restored it in the morning: the next manager got 40 seconds instead of their
               * 8 hours. Clearing it here is what resetTimer, undoPick and setTimerSeconds already do; the
               * reconciler (reconcileOvernightDraftTimerForLeague) then freezes the fresh clock on its
               * next pass, and the morning restores that one.
               */
              overnightFrozenPickSeconds: null,
              pausedRemainingSeconds: null,
              status: 'in_progress',
              version: { increment: 1 },
              updatedAt: new Date(),
            },
      }
      if (seasonContext || annualCombined) {
        const claim = await tx.draftSession.updateMany({ ...sessionMutation, where: { id: session.id, version: session.version, status: session.status, timerEndAt: session.timerEndAt } })
        if (claim.count !== 1) throw new Error('Draft state changed; please retry')
      } else await (tx as any).draftSession.update(sessionMutation)

      const selectedAt = new Date()
      const nextOverall = resolveNextOpenPickOverall([...locked.picks, created], session.rounds * session.teamCount) ?? session.rounds * session.teamCount + 1
      const archived = await recordArchiveEvent(tx, {...locked, status:keepPaused?'paused':'in_progress'}, 'selection', {
        overall, nextOverall, actorUserId:input.madeByUserId??null,
        owner:effectiveRosterId, originalRosterId:slotOriginalRosterId, pick:created,
      }, selectedAt)
      await tx.draftPick.update({where:{id:created.id},data:{pickedAt:selectedAt,pickMetadata:json({
        ...clientMetadata,
        ...(commissionerRookieOverride || taxiRoundOverride ? { rookiePoolOverride: true } : {}),
        ...(draftCollegeRightsId ? { draftCollegeRightsId } : {}),
        ...(adpAtPick != null ? { adpAtPick } : {}),
        archive:{eventId:archived.eventId,context:archived.context,timing:archived.selected,clockAllowanceSeconds:thisPickClockSeconds,
          selectionRosterId:effectiveRosterId,originalRosterId:slotOriginalRosterId,actorUserId:input.madeByUserId??null},
      })}})
      await syncDraftProgressPointer(tx as any, session.id)

      if (!seasonContext && nextOverall > totalPicks && !session.sleeperDraftId && session.sessionKind === 'live') {
        await enqueueFinalization(tx, input.leagueId, session.id)
      }
      return created
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      // Sampled metric: track race frequency so we can decide if pessimistic
      // Redis locking is warranted (threshold: >2 % of picks in prod).
      recordEngineTelemetrySample(ENGINE.DRAFT_PICK_RACE, {
        meta: { leagueId: input.leagueId, reason: 'p2002_unique' },
      })
      return {
        success: false,
        error: 'Draft state changed; please retry',
        code: DRAFT_PICK_RACE_RETRY,
      }
    }
    if (error instanceof Error && error.message === 'College player already has rights in this league.') {
      return { success: false, error: error.message }
    }
    if (error instanceof Error && /Draft state changed/.test(error.message)) {
      recordEngineTelemetrySample(ENGINE.DRAFT_PICK_RACE, {
        meta: { leagueId: input.leagueId, reason: 'optimistic_sentinel' },
      })
      return {
        success: false,
        error: 'Draft state changed; please retry',
        code: DRAFT_PICK_RACE_RETRY,
      }
    }
    throw error
  }

  // The system picked because this team's clock ran out: the team stays on auto for the rest of the
  // draft (./instantAutopick.ts). Read off the clock this pick was made against, so an instant
  // "Auto-pick me" or Chimmy pick on a running clock is not counted. A few seconds of grace covers
  // the room's own expiry call landing just before the server's deadline.
  if (
    input.source === 'auto' &&
    session.status === 'in_progress' &&
    session.timerEndAt != null &&
    session.timerEndAt.getTime() <= Date.now() + TIMEOUT_AUTO_GRACE_MS
  ) {
    await import('./instantAutopick')
      .then(({ markTeamAutoAfterTimeout }) => markTeamAutoAfterTimeout({ draftSessionId: session.id, rosterId: effectiveRosterId }))
      .catch((error) =>
        logStructured('warn', 'submit_pick', 'mark_auto_after_timeout_failed', {
          leagueId: input.leagueId,
          error: error instanceof Error ? error.message : String(error),
        }),
      )
  }

  // Sampled: record successful pick submission for draft-room analytics.
  recordEngineTelemetrySample(ENGINE.DRAFT_PICK_SUBMITTED, {
    meta: {
      leagueId: input.leagueId,
      sessionId: session.id,
      overall,
      source: input.source ?? 'user',
    },
  })

  // Transition league lifecycle to drafting if this is the first pick and league is in pre_draft
  try {
    const { transitionLeagueState, getLeagueLifecycleState } = await import('@/server/services/leagueLifecycleService')
    const league = await prisma.league.findUnique({
      where: { id: input.leagueId },
      select: { lifecycleState: true, userId: true },
    })
    if (league) {
      const currentState = getLeagueLifecycleState(league)
      if (currentState === 'pre_draft') {
        await transitionLeagueState(input.leagueId, 'drafting', league.userId ?? 'system')
      }
    }
  } catch (e) {
    // Lifecycle transition is best-effort; don't fail the pick if it fails
    logStructured('error', 'submit_pick', 'lifecycle_transition_failed', {
      leagueId: input.leagueId,
      error: e instanceof Error ? e.message : String(e),
    })
  }

  const pickLabel = formatPickLabel(pick.overall, session.teamCount)

  // Trend detection signals are best-effort and should never block draft picks.
  try {
    const league = await prisma.league.findUnique({
      where: { id: input.leagueId },
      select: { sport: true, platform: true },
    })
    const sport = resolveSportForTrend(league?.sport)
    let resolvedPlayerId = pick.playerId ?? input.playerId ?? null
    if (!resolvedPlayerId) {
      /*
       * Bound by name AND the pick's position/team — `findFirst` by name took whichever namesake
       * Postgres returned, so drafting the receiver could log a draft signal on the linebacker.
       * An unverifiable shared name records nothing.
       */
      const [byName] = await resolveTrendPlayerIds(
        [{ name: input.playerName, position: input.position, team: input.team ?? null }],
        sport,
      )
      resolvedPlayerId = byName ?? null
    }

    // Isolated internal leagues use the normal pick path, but their selections
    // must never move public player trends. Only trust the persisted source.
    if (resolvedPlayerId && league?.platform !== 'internal_test') {
      await recordTrendSignalByPlayerId({
        playerId: resolvedPlayerId,
        sport,
        signalType: 'draft_pick',
        leagueId: input.leagueId,
        updateAfter: true,
      })

      if (input.source === 'auto') {
        await recordTrendSignalByPlayerId({
          playerId: resolvedPlayerId,
          sport,
          signalType: 'ai_recommendation',
          leagueId: input.leagueId,
          value: 1,
          updateAfter: false,
        })
      }
    }
  } catch {
    // non-fatal
  }

  // Salary Cap contract writes use the same slot scale as the draft room.
  if (namesAPlayer && !isDispersalDraft) {
    try {
      const signed = await signRookieContractForPick({
        leagueId: input.leagueId,
        rosterId: effectiveRosterId ?? null,
        playerId: pick.playerId ?? input.playerId ?? null,
        playerName: input.playerName,
        position: input.position,
        overall,
        draftRounds: session.rounds,
        rookieDraft: session.playerPool === 'rookies_only' || session.draftModeLabel === 'rookie',
      })
      if (signed && !signed.ok) throw new Error(signed.error ?? 'Could not sign the draft contract')
    } catch (error) {
      logStructured('error', 'submit_pick', 'salary_cap_contract_failed', {
        leagueId: input.leagueId,
        overall,
        error: String(error),
      })
    }
  }

  // ── Devy/C2C: persist the drafted college player as an owned right ──
  // Runs after the pick transaction commits; a failed write is logged loudly but
  // never voids the committed pick. 'promoted_devy' consumes an existing right
  // rather than creating one, so it is skipped.
  if (!draftCollegeAsset && (assetType === 'devy_pick' || assetType === 'c2c_college') && input.source !== 'promoted_devy') {
    try {
      const { recordDraftedDevyRights } = await import('@/lib/devy/rightsWriter')
      const rights = await recordDraftedDevyRights({
        leagueId: input.leagueId,
        rosterId: effectiveRosterId,
        playerName: input.playerName.trim(),
        devyPlayerId: input.playerId ?? null,
        assetType,
      })
      if (!rights.ok) {
        logStructured('error', 'submit_pick', 'devy_rights_write_failed', {
          leagueId: input.leagueId,
          overall,
          rosterId: effectiveRosterId,
          reason: rights.reason ?? 'unknown',
        })
      }
    } catch (e) {
      logStructured('error', 'submit_pick', 'devy_rights_write_failed', {
        leagueId: input.leagueId,
        overall,
        rosterId: effectiveRosterId,
        error: e instanceof Error ? e.message : String(e),
      })
    }
  }

  const attemptCompletion = async () => {
    try { return await completeDraftSession(input.leagueId, session.id) } catch (error) {
      logStructured('error', 'submit_pick', 'tournament_completion_pending', { leagueId: input.leagueId, error: String(error) })
      return false // The pick is committed; checkpoint repair can retry without inserting another pick.
    }
  }

  if (overall >= totalPicks) {
    let completed = await attemptCompletion()
    if (!completed) {
      completed = await attemptCompletion()
    }
    if (!completed) {
      const { repairDraftCompletionIfBoardFull } = await import('@/lib/live-draft-engine/postDraftFinalizeArtifacts')
      completed = seasonContext ? await attemptCompletion() : await repairDraftCompletionIfBoardFull(input.leagueId)
      if (!completed) {
        logStructured('error', 'submit_pick', 'draft_completion_failed', {
          leagueId: input.leagueId,
          overall,
          totalPicks,
          note: 'completion may heal on next state poll',
        })
      }
    }
  } else {
    // For boards with commissioner-cleared gaps: the filled slot may not be the
    // highest overall, but the board might now be complete. Check explicitly.
    const allPickRows = await prisma.draftPick.findMany({
      where: { sessionId: session.id },
      select: { overall: true, playerName: true, position: true, pickMetadata: true },
    })
    if (
      isDraftBoardFull(
        allPickRows.map((p) => ({
          overall: p.overall,
          playerName: p.playerName,
          position: p.position,
          pickMetadata: (p as { pickMetadata?: unknown | null }).pickMetadata ?? null,
        })),
        totalPicks,
      )
    ) {
      await attemptCompletion()
    }
  }

  // The pick's chat card shows a drafted college prospect's school crest, as his board tile does
  // (draftPickSchoolCrests.ts). Resolved inside the fire-and-forget below, so it never delays the
  // pick, and a failure costs the crest, not the chat line.
  const chatSchoolCrest = async (): Promise<string | null> => {
    const { collegeRoundsOfSession, loadSchoolCrestForPicks } = await import('@/lib/draft-room/draftPickSchoolCrests')
    const chatPick = {
      round: Number(pick.round ?? round),
      team: (pick.team ?? input.team ?? null) as string | null,
      playerId: (pick.playerId ?? input.playerId ?? null) as string | null,
      assetType: ((pick as { assetType?: string | null }).assetType ?? null) as string | null,
      source: input.source ?? 'user',
    }
    const crest = await loadSchoolCrestForPicks({
      sport: (session as { sportType?: string | null }).sportType ?? null,
      picks: [chatPick],
      collegeRounds: collegeRoundsOfSession(session),
    })
    return crest(chatPick)
  }

  void import('@/lib/draft-room/postDraftPickChatEvent')
    .then(async ({ postDraftPickChatEvent }) =>
      postDraftPickChatEvent({
        leagueId: input.leagueId,
        rosterId: effectiveRosterId,
        madeByUserId: input.madeByUserId ?? null,
        playerName: input.playerName.trim(),
        position: input.position.trim(),
        rosterDisplayName: typeof displayName === 'string' && displayName.trim() ? displayName.trim() : 'Team',
        overall: pick.overall,
        pickLabel,
        round: pick.round ?? round,
        roundSlot: ((pick.overall - 1) % session.teamCount) + 1,
        playerId: pick.playerId ?? input.playerId ?? null,
        nflTeam: pick.team ?? input.team ?? null,
        // D.6.3 — pick chat card metadata (forwarded to LeagueChatMessage.metadata).
        headshotUrl: pick.playerImageUrl ?? input.playerImageUrl ?? null,
        teamLogoUrl: await chatSchoolCrest().catch(() => null),
        // D.6.3 — flips the AI badge on the rendered card. Mutually exclusive with commissionerOverride below.
        aiManager: input.source === 'auto',
        // Why it was auto-picked (queue / Draft like me / best available), shown under the pick in chat.
        autoPickReason: autoPickReasonFrom(input.pickMetadata),
        // Commit T — flips the Commissioner badge on the rendered card.
        commissionerOverride: input.source === 'commissioner',
      }),
    )
    .catch(() => {})

  return {
    success: true,
    snapshot: { sessionId: session.id, overall: pick.overall, pickLabel, rosterId: effectiveRosterId },
  }
}

/**
 * Submit a pick. Acquires a per-league distributed lock before running
 * validation and the Prisma transaction.
 *
 * Layer order:
 *   1. Redis SET NX (5 s TTL) — prevents concurrent writes across instances
 *   2. Postgres AutomationLock fallback — when Redis unavailable
 *   3. Optimistic sentinel (picksCountAtSubmit) inside transaction
 *   4. Unique constraint on (sessionId, overall) — final DB safety net
 *
 * If both lock layers fail (infra outage), the request proceeds without a
 * lock so active drafts are never blocked by a Redis/DB monitoring issue.
 */
export async function submitPick(input: SubmitPickInput): Promise<SubmitPickResult> {
  if (input.expectedOverall != null) {
    const currentOverall = await resolveCurrentOverallForStalePreflight(input.leagueId)
    if (currentOverall != null && currentOverall !== input.expectedOverall) {
      return {
        success: false,
        error: 'Draft board moved; refresh and retry.',
        code: DRAFT_PICK_STALE_OVERALL,
      }
    }
  }

  const poolError = await prepareSeasonDraftPool(input.leagueId)
  if (poolError) return { success: false, error: poolError }
  // A pick that arrives with no player id (some autopick paths) is given the id its stats are filed
  // under before it is saved; without one the player never scores (lib/draft/resolveMissingPickPlayerId.ts).
  if (!String(input.playerId ?? '').trim() && input.playerName && (!input.assetType || input.assetType === 'player')) {
    try {
      const league = await prisma.league.findUnique({ where: { id: input.leagueId }, select: { sport: true } })
      const { resolveMissingNflPickPlayerId } = await import('@/lib/draft/resolveMissingPickPlayerId')
      const found = await resolveMissingNflPickPlayerId({ sport: league?.sport ? String(league.sport) : null, playerName: input.playerName, position: input.position })
      if (found) input = { ...input, playerId: found }
    } catch {
      // Best-effort: the pick is saved as it came.
    }
  }
  const lockResult = await withPickLock(input.leagueId, () => _submitPickCore(input))
  if (!lockResult.acquired) {
    // Competing instance is writing — tell client to refresh and retry.
    recordEngineTelemetrySample(ENGINE.DRAFT_PICK_RACE, {
      meta: { leagueId: input.leagueId, reason: 'lock_contended' },
    })
    return {
      success: false,
      error: 'Draft state changed; please retry',
      code: DRAFT_PICK_RACE_RETRY,
    }
  }
  // A pick forfeited as a penalty is skipped the moment the board reaches it (./forfeitedPickSkips.ts).
  // Not after a forfeit skip itself: the helper loops on its own.
  if (lockResult.value.success && (input.pickMetadata as { forfeited?: unknown } | null | undefined)?.forfeited !== true) {
    await import('./forfeitedPickSkips')
      .then(({ skipForfeitedPicksOnClock }) => skipForfeitedPicksOnClock(input.leagueId, submitPick))
      .catch((err) => console.error('[draft] forfeited pick skip failed', err))
  }
  return lockResult.value
}
