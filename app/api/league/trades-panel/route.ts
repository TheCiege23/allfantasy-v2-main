import { isPirateLeague } from '@/lib/pirate/rules'
import { latestPirateTradeSeason, projectPirateTradeKeeperCosts } from '@/lib/pirate/tradePresentation'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { resolveNativeRosterPlayers } from '@/lib/player-identity/resolveNativeRosterPlayers'
import type { ResolvedProviderPlayer } from '@/lib/player-identity/resolveProviderRosterPlayers'
import { toPrismaJsonInput } from '@/lib/prisma-json'
import type { LeagueTradeBlockPanelItem, LeagueTradeHistoryItem, LeagueTradeAsset } from '@/components/league/types'
import { rosterIdMapKeys } from '@/lib/core-app/rosterIdMatch'
import { getLeagueTradeLedgerForRoster } from '@/lib/provider-trades/providerTradeOfferReads'
import { buildProviderOfferHistoryRows } from '@/lib/provider-trades/providerOfferHistoryRows'
import { listAfLeagueTrades } from '@/lib/league-trade-engine/tradeService'
import { storedVetoRule, vetoVotesNeeded } from '@/lib/league-trade-engine/vetoRule'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import { readTradeBlock, tradeBlockSupport } from '@/lib/trade-block/importedTradeBlock'
import { getLeagueContext } from '@/lib/league-context/leagueContextService'
import { getMarketValues } from '@/lib/trade-intel/marketValueService'
import {
  scanPendingSleeperTrades,
  type PendingProviderTrade,
  type PendingTradeAsset,
  type PendingTradeScan,
} from '@/lib/provider-trades/scanPendingSleeperTrades'
import { scanPendingYahooTrades } from '@/lib/provider-trades/scanPendingYahooTrades'
import {
  evaluatePendingProviderTrades,
  type ProviderPendingEvaluation,
} from '@/lib/provider-trades/evaluatePendingProviderTrades'
import { priceTradesAtCurrentMarket } from '@/lib/league-trade-engine/tradeLearningCapture'
import { receiptIdForGrade, storedTradeLink } from '@/lib/decision-os/trade/recordTradeGrade'
import { evaluateCanonicalTrade } from '@/lib/decision-os/trade/canonicalEvaluator'
import { resolveCanonicalWorld } from '@/lib/decision-os/world'
import type { TradeAssetSummary } from '@/lib/decision-os/trade/dco'
import { summarizeRosterImpact, type LineupImpactSummary } from '@/lib/decision-os/trade/rosterImpactSummary'
import type { League } from '@prisma/client'
import { PUBLIC_RECEIPT_SELECT, publicTradeDecisionReceipt } from '@/lib/league-trade-engine/tradeDecisionReceipt'
import { sleeperPlayerHeadshot } from '@/lib/sports-data/headshots'
import { createLeagueTradeGrader, gradeDeal, loadNativePlayerNames, type LeagueTradeGrader } from '@/lib/decision-os/trade/leagueTradeGrader'
import { gradeInputsFromNativeItems, gradeInputsFromPending } from '@/lib/decision-os/trade/tradeGradeInputs'
import type { TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import { gradeMultiTeamDeal, gradeTeamWith, multiTeamSides } from '@/lib/decision-os/trade/multiTeamTradeGrade'
import { suggestionGradeFrom } from '@/lib/league-trade-engine/proposalPackageGrades'
import { pairGrades, type DealGrades } from '@/lib/trades/teamGrades'
import { gradeReasons } from '@/lib/trades/gradeReasons'
import { lacksLetters, savedDealGrades, withFinishedLetters } from '@/lib/trades/finishedDealGrades'
import { resolveCoreDepth } from '@/lib/core-app/corePaywall'
import { leagueTypeBasis } from '@/lib/league/leagueTypeGrading'
import { teamLogoUrl } from '@/lib/core-app/teamLogo'
import { loadWaiverPoolEnrichment } from '@/lib/waiver-wire/waiverPoolEnrichment'
import { formatStoredPlayerSeasonStats } from '@/lib/player-data/adapters/waiverPlayerAdapter'
import { getStoredTeamLogoResolver } from '@/lib/sport-teams/storedTeamLogos'
import { getSleeperTradeHistory } from '@/lib/core-app/sleeperTradeHistory'
import { importedTradeTimelineRows } from '@/lib/core-app/importedTradeTimeline'
import { gradeProviderCompletedTrades } from '@/lib/provider-trades/providerCompletedGrades'
import { buildProviderCompletedHistory } from '@/lib/provider-trades/providerCompletedHistory'
import { pickChipFromTradeItem } from '@/lib/dynasty-core/dynastyDetails'
import { roundOrdinal } from '@/lib/league-trade-engine/futurePickInventory'

export const dynamic = 'force-dynamic'

const ACTIVE_STATUSES = new Set(['pending', 'awaiting_votes', 'awaiting_commissioner', 'accepted', 'scheduled'])
const TERMINAL_STATUSES = new Set(['processed', 'rejected', 'cancelled', 'countered', 'expired', 'vetoed', 'reversed'])

async function loadDecisionReceipts(tradeIds: string[]): Promise<Map<string, NonNullable<LeagueTradeHistoryItem['decisionReceipt']>>> {
  if (!tradeIds.length) return new Map()
  const store = (prisma as typeof prisma & { tradeDecisionSnapshot?: typeof prisma.tradeDecisionSnapshot }).tradeDecisionSnapshot
  if (!store) return new Map()
  const rows = await store.findMany({ where: { tradeId: { in: tradeIds } }, select: PUBLIC_RECEIPT_SELECT }).catch(() => [])
  /*
   * `tradeId` is nullable since the one receipt table (2026-09-26): an ad-hoc `evaluateTrade()` row has
   * none. This query selects by tradeId so it never returns one; the check makes the key type say so.
   *
   * ⚠ A LOOP, NOT `rows.filter(isKeyed)`. `.catch(() => [])` makes `rows` a union of two array types,
   * and on a union TypeScript picks `filter`'s non-narrowing overload — the type guard compiled and
   * narrowed nothing, which CI's branch-generated client caught and a local client could not.
   */
  const receipts = new Map<string, NonNullable<LeagueTradeHistoryItem['decisionReceipt']>>()
  for (const row of rows) {
    if (typeof row.tradeId === 'string') receipts.set(row.tradeId, publicTradeDecisionReceipt(row))
  }
  return receipts
}

/**
 * ONE grader per request, loaded only if something open needs grading. It reads the league's chart
 * once and grades every open offer on it — see `lib/decision-os/trade/leagueTradeGrader.ts`.
 */
type GraderSource = () => Promise<LeagueTradeGrader | null>
function lazyGrader(leagueId: string, userId: string): GraderSource {
  let pending: Promise<LeagueTradeGrader | null> | null = null
  return () => (pending ??= createLeagueTradeGrader({ leagueId, userId }).catch(() => null))
}

/**
 * The grade fields an OPEN row carries. The letter, the values under it and the recommendation all
 * come from the one grade, so the "Then → Now" tiles, the advice line and the card letters cannot
 * disagree about the same offer. `decisionCoveragePct` and `rosterImpact` stay with the canonical
 * evaluation, which still runs for the lineup effect and the Decision OS record.
 */
function openGradeFields(grade: TradeGradeView, side: 'viewer' | 'proposer') {
  return {
    leagueGrade: grade,
    leagueGradeSide: side,
    decisionAction: grade.graded ? grade.action : undefined,
    decisionRecommendation: grade.graded ? grade.recommendation : `Not graded: ${grade.reason}`,
    currentGrade: grade.graded ? grade.letter : null,
    currentValueGiven: grade.graded ? grade.giveValue : null,
    currentValueReceived: grade.graded ? grade.getValue : null,
  } satisfies Partial<LeagueTradeHistoryItem>
}

/**
 * Grade OPEN provider offers from the viewer's side (their `assetsGiven` is what they send).
 *
 * A COMPLETED provider trade is not graded here: it shows its frozen original grade, as every other
 * completed-trade surface does — see `gradeProviderCompletedTrades`.
 */
/** Shown when the league grader could not run at all — a withheld grade, never another scale's letter. */
const GRADE_UNAVAILABLE_REASON = 'This trade could not be graded just now.'

async function gradeProviderOffers(
  trades: PendingProviderTrade[],
  grader: GraderSource,
): Promise<Map<string, TradeGradeView>> {
  const out = new Map<string, TradeGradeView>()
  if (trades.length === 0) return out
  const g = await grader()
  await Promise.all(trades.map(async (t) => {
    out.set(t.transactionId, await gradeDeal(g, {
      give: gradeInputsFromPending(t.assetsGiven, t.provider ?? 'sleeper'),
      get: gradeInputsFromPending(t.assetsReceived, t.provider ?? 'sleeper'),
      viewerSide: true,
      partner: t.counterpartyRosterExternalId ?? null,
    }))
  }))
  return out
}

type StoredLogo = ((team: string | null | undefined) => string | null) | null

/**
 * The stored crest lookup for a league's sport, or null for the NFL.
 *
 * Outside the NFL the registry cannot build a working crest from what a trade item carries —
 * "Auburn University", "Memphis Grizzlies", a soccer team id — so those rows drew a broken or
 * empty badge while the crest sat in `SportsTeam.logo`. NFL codes resolve through the registry
 * reliably and stay on it. Cached per sport and never rejects (see `storedTeamLogos`).
 */
async function storedLogoFor(sport: string | null | undefined): Promise<StoredLogo> {
  const s = String(sport ?? '').trim().toUpperCase() || 'NFL'
  if (s === 'NFL') return null
  return getStoredTeamLogoResolver(s).catch(() => null)
}

/**
 * Players named from their ids, for items that carry no name of their own. A Trade Center proposal (and
 * Chimmy's offers) store only the player id, so without this the card showed "114" for Nikola Jokic.
 * Read only in leagues AllFantasy runs, through the collision-safe native resolver: a native NBA, NCAAB
 * or NHL id is a Rolling Insights number, which names someone else if read as a Sleeper id.
 */
type TradePlayerPresentation = ResolvedProviderPlayer & { teamLogoUrl?: string; seasonStatsSummary?: string[] }
type KnownPlayers = ReadonlyMap<string, TradePlayerPresentation>

async function knownPlayersFor(
  leagueId: string,
  sport: string,
  items: ReadonlyArray<{ itemType: string | null; itemReference: string | null; metadata: unknown }>,
): Promise<KnownPlayers> {
  const players = new Map<string, Partial<ResolvedProviderPlayer>>()
  for (const item of items) {
    if (!item.itemReference || !String(item.itemType ?? 'player').toLowerCase().includes('player')) continue
    const meta = item.metadata && typeof item.metadata === 'object' && !Array.isArray(item.metadata)
      ? item.metadata as Record<string, unknown>
      : {}
    const stored = {
      name: typeof meta.playerName === 'string' && meta.playerName.trim() ? meta.playerName.trim() : undefined,
      position: typeof meta.position === 'string' ? meta.position : null,
      team: typeof meta.team === 'string' ? meta.team : null,
      imageUrl: typeof meta.headshotUrl === 'string' ? meta.headshotUrl : null,
    }
    const previous = players.get(item.itemReference)
    if (!previous?.name || (stored.name && !previous.team && stored.team)) players.set(item.itemReference, stored)
  }
  if (!players.size) return new Map()
  const unresolved = [...players].filter(([, player]) => !player.name || !player.team).map(([id]) => id)
  const league = unresolved.length
    ? await Promise.resolve().then(() => prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true } })).catch(() => null)
    : null
  const resolved = league && isNativePlatform(league.platform)
    ? await resolveNativeRosterPlayers(unresolved, sport).catch(() => new Map<string, ResolvedProviderPlayer>())
    : new Map<string, ResolvedProviderPlayer>()
  const rows = [...players].slice(0, 120).flatMap(([id, stored]) => {
    const player = resolved.get(id)
    const name = player?.name || stored.name
    if (!name) return []
    return [{
      player_id: id,
      full_name: name,
      position: player?.position ?? stored.position ?? '',
      team: stored.team || player?.team || null,
      team_abbreviation: null,
      image_url: player?.imageUrl ?? stored.imageUrl ?? null,
      rollingInsightsId: player?.rollingInsightsId ?? null,
    }]
  })
  const display = await loadWaiverPoolEnrichment(sport, rows).catch(() => null)
  const out = new Map<string, TradePlayerPresentation>(resolved)
  for (const row of rows) {
    const player = display?.get(row.player_id)
    const seasonStatsSummary = formatStoredPlayerSeasonStats(sport, player?.sportsPlayerRecord?.stats)
    out.set(row.player_id, {
      name: row.full_name,
      position: row.position || null,
      team: row.team,
      imageUrl: player?.metadata.headshotUrl ?? row.image_url,
      sport,
      ...(player?.metadata.teamLogoUrl ? { teamLogoUrl: player.metadata.teamLogoUrl } : {}),
      ...(seasonStatsSummary.length ? { seasonStatsSummary } : {}),
    })
  }
  return out
}

function assetLabel(
  item: { itemType: string; itemReference: string | null; metadata: unknown; fromRosterId?: string | null; faabAmount?: number | null },
  sport = 'NFL',
  storedLogo: StoredLogo = null,
  known: KnownPlayers | null = null,
): {
  label: string; sublabel: string | null; playerId: string | null; team: string | null; headshotUrl: string | null; teamLogoUrl: string | null
  pick?: LeagueTradeAsset['pick']
  faabAmount?: number
  seasonStatsSummary?: string[]
} {
  const meta = item.metadata && typeof item.metadata === 'object' && !Array.isArray(item.metadata)
    ? (item.metadata as Record<string, unknown>)
    : {}
  const itemType = String(item.itemType ?? 'player').toLowerCase()
  const playerId = itemType.includes('player') ? item.itemReference : null
  const resolved = playerId ? known?.get(playerId) ?? null : null
  const name = typeof meta.playerName === 'string' && meta.playerName.trim() ? meta.playerName : resolved?.name ?? null
  const position = typeof meta.position === 'string' && meta.position.trim() ? meta.position : resolved?.position ?? null
  const rawTeam = typeof meta.team === 'string' && meta.team.trim() ? meta.team : resolved?.team ?? null
  const team = rawTeam ? rawTeam.trim().toUpperCase() : null
  const explicitHeadshot = typeof meta.headshotUrl === 'string' && meta.headshotUrl.trim() ? meta.headshotUrl.trim() : resolved?.imageUrl ?? null
  const pick = pickChipFromTradeItem(item)
  // The builder stores neither a pick nor FAAB with a name, so both are worded here: the row's own id is not a label.
  const faabAmount = itemType.includes('faab') ? Number(item.faabAmount ?? meta.faabAmount ?? meta.amount) : NaN
  const pickLabel = pick ? (typeof meta.pickLabel === 'string' && meta.pickLabel.trim() ? meta.pickLabel.trim() : pickText(pick)) : null
  return {
    label: name ?? (faabAmount > 0 ? `$${faabAmount} FAAB` : null) ?? pickLabel ?? item.itemReference ?? 'Asset',
    sublabel: [position, team].filter(Boolean).join(' · ') || null,
    playerId,
    team,
    // The Sleeper CDN path is NFL-only: outside NFL the id is not a Sleeper NFL id, and building the
    // URL anyway shows a stranger's face (lib/player-media-urls.ts `buildHeadshotUrl`). Initials instead.
    headshotUrl: explicitHeadshot ?? (String(sport).trim().toUpperCase() === 'NFL' ? sleeperPlayerHeadshot(playerId) : null),
    teamLogoUrl: resolved?.teamLogoUrl ?? storedLogo?.(team) ?? teamLogoUrl(sport, team),
    ...(resolved?.seasonStatsSummary ? { seasonStatsSummary: resolved.seasonStatsSummary } : {}),
    // A pick's year, round and original team, from its own id; absent on every other asset.
    ...(pick ? { pick } : {}),
    ...(faabAmount > 0 ? { faabAmount } : {}),
  }
}

/** "2027 1st", or "Round 3 pick" for a draft being run now. */
function pickText(pick: NonNullable<LeagueTradeAsset['pick']>): string {
  return pick.season ? `${pick.season} ${roundOrdinal(pick.round)}` : `Round ${pick.round} pick`
}

/**
 * Survivor: the traded players who hold a player-bound idol that moves with them
 * (lib/survivor/playerBoundIdolTransfer.ts moves `hidden`/`revealed`, unused idols). Only idols the viewer may
 * see: revealed or publicly known ones, and the viewer's own. A secret idol stays secret from the other
 * side of a trade. Any other league has no idol rows, so this is one empty indexed read; a failed read is
 * "no chip", never a failed panel.
 */
async function idolRidesAlongPlayers(
  leagueId: string,
  userId: string,
  items: Array<{ itemType?: string | null; itemReference?: string | null }>,
): Promise<Set<string>> {
  const playerIds = [...new Set(items
    .filter((i) => i.itemReference && String(i.itemType ?? '').toLowerCase().includes('player'))
    .map((i) => i.itemReference as string))]
  if (playerIds.length === 0) return new Set()
  try {
    const rows = await prisma.survivorIdol.findMany({
      where: {
        leagueId,
        playerId: { in: playerIds },
        status: { in: ['hidden', 'revealed'] },
        isUsed: false,
        OR: [{ status: 'revealed' }, { isPubliclyKnown: true }, { currentOwnerUserId: userId }],
      },
      select: { playerId: true },
    })
    return new Set(rows.map((row) => row.playerId))
  } catch {
    return new Set()
  }
}

/**
 * Real native-league trade data for the redraft Trades tab: resolves the viewer's roster, pulls
 * every non-terminal `AfLeagueTrade` for the league, and maps each to the shape the tab already
 * renders. Direction/role flags let the tab show accept/reject/cancel/commissioner controls
 * without a second round-trip.
 */
async function buildNativeActiveTrades(
  leagueId: string,
  userId: string,
  sport = 'NFL',
  grader: GraderSource = lazyGrader(leagueId, userId),
  pirateKeeper = false,
  email: string | null = null,
): Promise<LeagueTradeHistoryItem[]> {
  // Resolve the viewer's roster. Native AF leagues store the AF user id in
  // `platformUserId`; imported Sleeper leagues store the SLEEPER user id there,
  // so also try the viewer's linked sleeperUserId — otherwise the viewer-role
  // flags (accept/reject controls) never light up on imported leagues.
  const [profile, claimedTeam] = await Promise.all([
    prisma.userProfile
      .findUnique({ where: { userId }, select: { sleeperUserId: true } })
      .catch(() => null),
    prisma.leagueTeam
      .findFirst({ where: { leagueId, claimedByUserId: userId }, select: { platformUserId: true } })
      .catch(() => null),
  ])
  const candidateIds = [userId, profile?.sleeperUserId, claimedTeam?.platformUserId].filter(
    (v): v is string => typeof v === 'string' && v.length > 0,
  )
  const myRoster = await prisma.roster.findFirst({
    where: { leagueId, platformUserId: { in: candidateIds } },
    select: { id: true },
  })
  const myRosterId = myRoster?.id ?? null

  const trades = await listAfLeagueTrades(leagueId, { take: 50 })
  const active = trades.filter((t) => ACTIVE_STATUSES.has(t.status))
  if (active.length === 0) return []
  const [decisionReceipts, storedLogo] = await Promise.all([
    loadDecisionReceipts(active.map((trade) => trade.id)),
    storedLogoFor(sport),
  ])

  const rosterIds = [...new Set(active.flatMap((t) => [
    t.proposerRosterId,
    t.receiverRosterId,
    ...t.items.flatMap((i) => [i.fromRosterId, i.toRosterId]),
  ]))]
  const rosters = await prisma.roster.findMany({
    where: { id: { in: rosterIds } },
    select: { id: true, platformUserId: true },
  })
  const userIds = [...new Set(rosters.map((r) => r.platformUserId))]
  const users = await prisma.appUser.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true, username: true, avatarUrl: true } })
  const leagueTeamStore = (prisma as typeof prisma & { leagueTeam?: typeof prisma.leagueTeam }).leagueTeam
  const leagueTeams = leagueTeamStore && typeof leagueTeamStore.findMany === 'function'
    ? await leagueTeamStore.findMany({
        where: {
          leagueId,
          OR: [
            { externalId: { in: [...rosterIds, ...userIds] } },
            { platformUserId: { in: userIds } },
            { claimedByUserId: { in: userIds } },
          ],
        },
        select: { externalId: true, platformUserId: true, claimedByUserId: true, ownerName: true, teamName: true, avatarUrl: true },
      }).catch(() => [])
    : []
  const nameByUserId = new Map(users.map((u) => [u.id, u.displayName?.trim() || u.username]))
  const avatarByUserId = new Map(users.map((u) => [u.id, u.avatarUrl]))
  const teamByRosterIdentity = new Map(leagueTeams.flatMap((team) => [
    [team.externalId, team] as const,
    ...(team.platformUserId ? [[team.platformUserId, team] as const] : []),
    ...(team.claimedByUserId ? [[team.claimedByUserId, team] as const] : []),
  ]))
  const userIdByRosterId = new Map(rosters.map((r) => [r.id, r.platformUserId]))
  const nameByRosterId = new Map(rosterIds.map((id) => {
    const externalId = userIdByRosterId.get(id) ?? ''
    const team = teamByRosterIdentity.get(id) ?? teamByRosterIdentity.get(externalId)
    return [id, nameByUserId.get(externalId) ?? team?.ownerName ?? team?.teamName ?? 'Manager']
  }))
  const avatarByRosterId = new Map(rosterIds.map((id) => {
    const externalId = userIdByRosterId.get(id) ?? ''
    return [id, teamByRosterIdentity.get(id)?.avatarUrl ?? teamByRosterIdentity.get(externalId)?.avatarUrl ?? avatarByUserId.get(externalId) ?? null]
  }))

  const isCommissioner = await canCommissionerAct(leagueId, userId, 'trades')
  const world = await resolveCanonicalWorld(leagueId).catch(() => null)
  // The veto threshold counts every roster in the league, as `castAfTradeVetoVote` does.
  const teamCount = active.some((t) => t.status === 'awaiting_votes')
    ? await Promise.resolve().then(() => prisma.roster.count({ where: { leagueId } })).catch(() => 0)
    : 0

  /*
   * Names for the grade. A Trade Center proposal carries a Sleeper id and no metadata per player, and
   * the one grader prices players by name — so the ids are resolved here, once for the whole panel.
   * One row per id: `SportsPlayer` holds several for many players (see viewerNeedFactors).
   */
  const nameForId = await loadNativePlayerNames(active.flatMap((t) => t.items), leagueId)
  const [known, tradeDepth, keeperCosts] = await Promise.all([
    knownPlayersFor(leagueId, sport, active.flatMap((t) => t.items)),
    // What each asset does for the reader's roster is trade depth; the letters and each team's standing are not.
    readsTradeDetail(userId, email),
    pirateKeeper ? latestPirateTradeSeason(leagueId).then(season => season ? projectPirateTradeKeeperCosts(leagueId, season) : null).catch(() => null) : null,
  ])
  const idolPlayers = await idolRidesAlongPlayers(leagueId, userId, active.flatMap((t) => t.items))
  /* An asset as the panel draws it, marked when a player-bound Survivor idol rides along with it. */
  const nativeAsset = (item: (typeof active)[number]['items'][number]) => {
    const label = assetLabel(item, sport, storedLogo, known)
    const keeper = pirateKeeper && label.playerId ? { keeperCost: keeperCosts?.get(label.playerId) ?? null } : {}
    return item.itemReference && String(item.itemType ?? '').toLowerCase().includes('player') && idolPlayers.has(item.itemReference)
      ? { ...label, ...keeper, idol: true }
      : { ...label, ...keeper }
  }

  return Promise.all(active
    .filter((t) => {
      const participants = new Set([
        t.proposerRosterId,
        t.receiverRosterId,
        ...t.items.flatMap((i) => [i.fromRosterId, i.toRosterId]),
      ])
      /*
       * A trade in its veto window is the league's business: every member with a roster can vote on
       * it, so every member sees it. An open offer stays private to its parties and the commissioner.
       */
      return isCommissioner || (myRosterId != null && (participants.has(myRosterId) || t.status === 'awaiting_votes'))
    })
    .map(async (t) => {
      const participantIds = [...new Set([
        t.proposerRosterId,
        t.receiverRosterId,
        ...t.items.flatMap((i) => [i.fromRosterId, i.toRosterId]),
      ])]
      const meta = t.metadata && typeof t.metadata === 'object' && !Array.isArray(t.metadata)
        ? t.metadata as Record<string, unknown>
        : {}
      const accepted = new Set(Array.isArray(meta.acceptedRosterIds) ? meta.acceptedRosterIds.map(String) : [])
      // The parties `castAfTradeVetoVote` refuses as voters: proposer, receiver and any recorded participant.
      const tradingParties = new Set([
        ...participantIds,
        ...(Array.isArray(meta.participantRosterIds) ? meta.participantRosterIds.map(String) : []),
      ])
      const inVetoWindow = t.status === 'awaiting_votes'
      const votes = inVetoWindow
        ? {
            veto: t.votes.filter((v) => v.vote === 'veto').length,
            allow: t.votes.filter((v) => v.vote !== 'veto').length,
            needed: vetoVotesNeeded(
              storedVetoRule(t.metadata) ?? { mode: 'percent' as const, value: t.vetoThresholdPercent ?? 50 },
              { teamCount, tradingTeams: tradingParties.size },
            ),
            viewerVote: (() => {
              const mine = myRosterId ? t.votes.find((v) => v.voterRosterId === myRosterId) : null
              return mine ? (mine.vote === 'veto' ? 'veto' as const : 'allow' as const) : null
            })(),
          }
        : null
      const viewerIsProposer = myRosterId != null && t.proposerRosterId === myRosterId
      const viewerIsReceiver = myRosterId != null && participantIds.includes(myRosterId) && !viewerIsProposer && !accepted.has(myRosterId)
      const direction: LeagueTradeHistoryItem['direction'] = viewerIsProposer
        ? 'outgoing'
        : viewerIsReceiver
          ? 'incoming'
          : 'complete'
      const viewRosterId = myRosterId && participantIds.includes(myRosterId) ? myRosterId : t.proposerRosterId
      const partnerName = participantIds.filter((id) => id !== viewRosterId).map((id) => nameByRosterId.get(id) ?? 'Manager').join(' + ')
      const sent: LeagueTradeAsset[] = t.items
        .filter((i) => i.fromRosterId === viewRosterId)
        .map((i) => ({ id: i.id, ...nativeAsset(i), accent: 'blue' as const }))
      const received: LeagueTradeAsset[] = t.items
        .filter((i) => i.toRosterId === viewRosterId)
        .map((i) => ({ id: i.id, ...nativeAsset(i), accent: 'teal' as const }))
      /*
       * ⚠ ONLY WHEN THE VIEWER IS A PARTY. A commissioner looking at someone else's offer falls back
       * to `viewerRosterId: t.proposerRosterId` below, and a lineup effect computed there would be
       * the PROPOSER's lineup rendered under "your projected starting lineup".
       */
      const wantImpact = viewerIsProposer || viewerIsReceiver
      const receipt = decisionReceipts.get(t.id) ?? null
      const frozenDecision = receipt?.participantDecisions.find((row) => row.rosterId === viewRosterId) ?? null
      const participantSides: NonNullable<LeagueTradeHistoryItem['participantSides']> = participantIds.map((rosterId) => {
        const frozen = receipt?.participantDecisions.find((row) => row.rosterId === rosterId) ?? null
        return {
          rosterId,
          name: nameByRosterId.get(rosterId) ?? 'Manager',
          avatarUrl: avatarByRosterId.get(rosterId) ?? null,
          isViewer: rosterId === myRosterId,
          assets: t.items
            .filter((item) => item.fromRosterId === rosterId)
            .map((item) => ({ id: item.id, ...nativeAsset(item), accent: rosterId === viewRosterId ? 'blue' as const : 'teal' as const })),
          // What this manager GETS — the side a trade card lists under their name and letter.
          received: t.items
            .filter((item) => item.toRosterId === rosterId)
            .map((item) => ({ id: item.id, ...nativeAsset(item), accent: item.fromRosterId === viewRosterId ? 'blue' as const : 'teal' as const })),
          grade: frozen?.grade ?? null,
          reason: frozen?.reason ?? null,
        }
      })
      const decision = world ? await evaluateCanonicalTrade({
        leagueId,
        proposalId: t.id,
        proposerRosterId: t.proposerRosterId,
        receiverRosterId: t.receiverRosterId,
        viewerRosterId: myRosterId ?? t.proposerRosterId,
        assets: t.items.map((item): TradeAssetSummary => {
          const metadata = item.metadata && typeof item.metadata === 'object' && !Array.isArray(item.metadata)
            ? item.metadata as Record<string, unknown>
            : {}
          const stringValue = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null
          const numberValue = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null
          return {
            assetType: item.itemType,
            itemReference: item.itemReference,
            fromRosterId: item.fromRosterId,
            toRosterId: item.toRosterId,
            playerId: item.itemType.toLowerCase().includes('player') ? item.itemReference : stringValue(metadata.playerId),
            playerName: stringValue(metadata.playerName ?? metadata.name),
            position: stringValue(metadata.position),
            team: stringValue(metadata.team),
            pickSeason: numberValue(metadata.pickSeason ?? metadata.season),
            pickRound: numberValue(metadata.pickRound ?? metadata.round),
            pickNumber: numberValue(metadata.pickNumber),
            pickOriginalRosterId: stringValue(metadata.originalRosterId),
            pickLabel: stringValue(metadata.pickLabel),
            faabAmount: item.faabAmount ?? numberValue(metadata.faabAmount),
          }
        }),
        currentSeason: world.league.season ?? undefined,
        includeRosterImpact: wantImpact,
      }, { resolveWorld: async () => world }).catch(() => null) : null
      /*
       * THE grade, from the viewer's side when they are in the deal, otherwise from the proposer's —
       * the same side `sent`/`received` are rendered from. With 3 to 5 teams there is no other side to
       * mirror, so every team is graded on what it sends against what it gets (`dealGrades`), and a reader
       * that knows only one letter is told so instead of being handed someone else's.
       */
      const partyView = myRosterId != null && participantIds.includes(myRosterId)
      const openGive = gradeInputsFromNativeItems(t.items.filter((i) => i.fromRosterId === viewRosterId), nameForId)
      const openGet = gradeInputsFromNativeItems(t.items.filter((i) => i.toRosterId === viewRosterId), nameForId)
      const openGrade: TradeGradeView = participantIds.length === 2
        ? await gradeDeal(await grader(), { give: openGive, get: openGet, viewerSide: partyView, partner: participantIds.find((id) => id !== viewRosterId) ?? null })
        : { graded: false, reason: `This is a ${participantIds.length}-team trade, so each team has its own grade.`, basis: null }
      const dealGrades = await (async (): Promise<DealGrades> => {
        const otherId = participantIds.find((id) => id !== viewRosterId)
        if (participantIds.length === 2 && otherId) return {
          teams: pairGrades(suggestionGradeFrom(openGrade), viewRosterId, otherId),
          ...(partyView ? { why: gradeReasons(openGrade, { detail: tradeDepth }) } : {}),
        }
        const multi = await gradeMultiTeamDeal({
          sides: multiTeamSides(participantIds, t.items, (items) => gradeInputsFromNativeItems(items, nameForId)),
          grade: gradeTeamWith(gradeDeal, await grader(), partyView ? myRosterId : null),
        })
        return {
          teams: multi.teams.map((team) => ({ rosterId: team.rosterId, grade: suggestionGradeFrom(team.grade) })),
          fairness: multi.fairness.kind === 'incomplete' ? null : { kind: multi.fairness.kind, label: multi.fairness.label },
          ...(partyView ? { why: gradeReasons(multi.teams.find((team) => team.rosterId === myRosterId)?.grade, { detail: tradeDepth }) } : {}),
        }
      })().catch(() => null)
      const graded = openGradeFields(openGrade, partyView ? 'viewer' : 'proposer')
      // The receipt for exactly this letter (Trade OS). Null until the receipts migration is applied.
      const receiptId = await receiptIdForGrade({
        surface: 'trades-panel',
        leagueId,
        userId,
        give: openGive,
        get: openGet,
        viewerSide: partyView,
        grade: openGrade,
        stored: storedTradeLink({ kind: 'af', tradeId: t.id }, { source: 'af', platform: 'allfantasy', status: t.status }),
      })
      return {
        id: t.id,
        receiptId,
        direction,
        partnerName,
        proposerName: nameByRosterId.get(t.proposerRosterId) ?? 'Manager',
        receiverName: nameByRosterId.get(t.receiverRosterId) ?? 'Manager',
        partnerAvatarUrl: avatarByRosterId.get(participantIds.find((id) => id !== viewRosterId) ?? '') ?? null,
        viewerAvatarUrl: avatarByRosterId.get(viewRosterId) ?? null,
        proposerAvatarUrl: avatarByRosterId.get(t.proposerRosterId) ?? null,
        receiverAvatarUrl: avatarByRosterId.get(t.receiverRosterId) ?? null,
        timestamp: t.createdAt.toISOString(),
        sent,
        received,
        participantSides,
        status: t.status,
        viewerIsCommissioner: isCommissioner,
        viewerIsReceiver,
        viewerIsProposer,
        viewerIsParticipant: myRosterId != null && participantIds.includes(myRosterId),
        viewerRosterId: myRosterId,
        proposerRosterId: t.proposerRosterId,
        expiresAt: t.expiresAt ? t.expiresAt.toISOString() : null,
        acceptedRosterIds: [...accepted],
        votes,
        viewerCanVote: inVetoWindow && myRosterId != null && !tradingParties.has(myRosterId),
        decisionAction: graded.decisionAction,
        decisionRecommendation: graded.decisionRecommendation,
        decisionCoveragePct: frozenDecision?.coveragePct ?? decision?.coveragePct ?? null,
        /*
         * "Then" is the proposal-time RECEIPT when one was written — frozen evidence, left as it was
         * recorded. Without one there is no proposal-time grade, and "Then" is the grade now.
         */
        proposalGrade: frozenDecision?.grade ?? graded.currentGrade,
        proposalValueGiven: frozenDecision?.valueGiven ?? graded.currentValueGiven,
        proposalValueReceived: frozenDecision?.valueReceived ?? graded.currentValueReceived,
        currentGrade: graded.currentGrade,
        currentValueGiven: graded.currentValueGiven,
        currentValueReceived: graded.currentValueReceived,
        leagueGrade: graded.leagueGrade,
        leagueGradeSide: graded.leagueGradeSide,
        dealGrades,
        proposalCapturedAt: receipt?.capturedAt ?? decision?.evaluatedAt ?? null,
        decisionReceipt: receipt,
        // Asked for and the evaluation itself failed is still "asked for, not produced" — `null`.
        rosterImpact: wantImpact ? (decision ? summarizeRosterImpact(decision.rosterImpact) ?? null : null) : undefined,
      }
    }))
}

/**
 * Native trade history for the league timeline.
 *
 * Processed/reversed transactions are league facts and may be shown to every
 * member. An offer that was rejected, cancelled, countered, vetoed or expired
 * is visible only to either participant or a commissioner; this preserves the
 * private negotiation while still giving each manager their own complete log.
 */
type NativeHistoryLeague = Pick<
  League,
  'id' | 'sport' | 'leagueType' | 'leagueVariant' | 'isDynasty' | 'scoring' | 'settings'
>

async function buildNativeTradeHistory(league: NativeHistoryLeague, userId: string): Promise<LeagueTradeHistoryItem[]> {
  const leagueId = league.id
  const [profile, isCommissioner, trades] = await Promise.all([
    prisma.userProfile.findUnique({ where: { userId }, select: { sleeperUserId: true } }).catch(() => null),
    canCommissionerAct(leagueId, userId, 'trades'),
    listAfLeagueTrades(leagueId, { take: 200 }),
  ])
  const terminal = trades.filter((trade) => TERMINAL_STATUSES.has(trade.status))
  const historyKnown = await knownPlayersFor(league.id, String(league.sport), terminal.flatMap((t) => t.items))
  if (terminal.length === 0) return []
  const [decisionReceipts, storedLogo] = await Promise.all([
    loadDecisionReceipts(terminal.map((trade) => trade.id)),
    storedLogoFor(league.sport),
  ])

  const rosterIds = [...new Set(terminal.flatMap((trade) => [
    trade.proposerRosterId,
    trade.receiverRosterId,
    ...trade.items.flatMap((item) => [item.fromRosterId, item.toRosterId]),
  ]))]
  const rosters = await prisma.roster.findMany({
    where: { id: { in: rosterIds } },
    select: { id: true, platformUserId: true },
  })
  const candidateIds = new Set(
    [userId, profile?.sleeperUserId].filter((value): value is string => typeof value === 'string' && value.length > 0),
  )
  const myRosterIds = new Set(rosters.filter((roster) => candidateIds.has(roster.platformUserId)).map((roster) => roster.id))
  const userIds = [...new Set(rosters.map((roster) => roster.platformUserId))]
  const users = await prisma.appUser.findMany({
    where: { id: { in: userIds } },
    select: { id: true, displayName: true, username: true, avatarUrl: true },
  })
  const historyLeagueTeamStore = (prisma as typeof prisma & { leagueTeam?: typeof prisma.leagueTeam }).leagueTeam
  const historyLeagueTeams = historyLeagueTeamStore && typeof historyLeagueTeamStore.findMany === 'function'
    ? await historyLeagueTeamStore.findMany({
        where: {
          leagueId,
          OR: [
            { externalId: { in: [...rosterIds, ...userIds] } },
            { platformUserId: { in: userIds } },
            { claimedByUserId: { in: userIds } },
          ],
        },
        select: { externalId: true, platformUserId: true, claimedByUserId: true, ownerName: true, teamName: true, avatarUrl: true },
      }).catch(() => [])
    : []
  const nameByUserId = new Map(users.map((user) => [user.id, user.displayName?.trim() || user.username]))
  const avatarByUserId = new Map(users.map((user) => [user.id, user.avatarUrl]))
  const historyTeamByIdentity = new Map(historyLeagueTeams.flatMap((team) => [
    [team.externalId, team] as const,
    ...(team.platformUserId ? [[team.platformUserId, team] as const] : []),
    ...(team.claimedByUserId ? [[team.claimedByUserId, team] as const] : []),
  ]))
  const userIdByRosterId = new Map(rosters.map((roster) => [roster.id, roster.platformUserId]))
  const nameOf = (rosterId: string) => {
    const externalId = userIdByRosterId.get(rosterId) ?? ''
    const team = historyTeamByIdentity.get(rosterId) ?? historyTeamByIdentity.get(externalId)
    return nameByUserId.get(externalId) ?? team?.ownerName ?? team?.teamName ?? 'Manager'
  }
  const avatarOf = (rosterId: string) => {
    const externalId = userIdByRosterId.get(rosterId) ?? ''
    return historyTeamByIdentity.get(rosterId)?.avatarUrl ?? historyTeamByIdentity.get(externalId)?.avatarUrl ?? avatarByUserId.get(externalId) ?? null
  }
  const offerEvents = await prisma.tradeOfferEvent.findMany({
    where: { afLeagueTradeId: { in: terminal.map((trade) => trade.id) } },
    select: {
      afLeagueTradeId: true,
      grade: true,
      assetsGiven: true,
      assetsReceived: true,
      createdAt: true,
      modelVersion: true,
    },
  })
  const offerByTradeId = new Map(offerEvents.map((event) => [event.afLeagueTradeId, event]))
  const currentMarket = await priceTradesAtCurrentMarket({
    leagueId,
    league,
    trades: terminal.map((trade) => ({
      id: trade.id,
      proposerRosterId: trade.proposerRosterId,
      items: trade.items,
    })),
  })
  /*
   * The receipt for each history row's "Now" letter (Trade OS). The "Then" letter already has one: the
   * proposal-time row in this same table (`decisionReceipt`). Taken from the proposer's side, without
   * roster need — exactly as `priceTradesAtCurrentMarket` graded it.
   */
  const nowReceiptIds = new Map<string, string | null>()
  await Promise.all(terminal.map(async (trade) => {
    const graded = currentMarket.get(trade.id)?.graded
    if (!graded) return
    nowReceiptIds.set(trade.id, await receiptIdForGrade({
      surface: 'trades-panel',
      leagueId,
      userId,
      give: graded.give,
      get: graded.get,
      viewerSide: false,
      grade: graded.view,
      stored: storedTradeLink({ kind: 'af', tradeId: trade.id }, { source: 'af', platform: 'allfantasy', status: trade.status }),
    }))
  }))
  const valueTotal = (assets: unknown): number | null => {
    if (!Array.isArray(assets)) return null
    const values = assets.map((asset) =>
      asset && typeof asset === 'object' && typeof (asset as { value?: unknown }).value === 'number'
        ? (asset as { value: number }).value
        : null,
    )
    return values.every((value): value is number => value != null)
      ? values.reduce((sum, value) => sum + value, 0)
      : null
  }

  return terminal
    .filter((trade) => {
      if (trade.status === 'processed' || trade.status === 'reversed') return true
      const participants = new Set([
        trade.proposerRosterId,
        trade.receiverRosterId,
        ...trade.items.flatMap((item) => [item.fromRosterId, item.toRosterId]),
      ])
      return isCommissioner || [...myRosterIds].some((rosterId) => participants.has(rosterId))
    })
    .map((trade) => {
      const offer = offerByTradeId.get(trade.id)
      const now = currentMarket.get(trade.id)
      const receipt = decisionReceipts.get(trade.id) ?? null
      const frozenProposer = receipt?.participantDecisions.find((row) => row.rosterId === trade.proposerRosterId) ?? null
      const viewerIsProposer = myRosterIds.has(trade.proposerRosterId)
      const viewerIsReceiver = myRosterIds.has(trade.receiverRosterId)
      const participantIds = [...new Set([
        trade.proposerRosterId,
        trade.receiverRosterId,
        ...trade.items.flatMap((item) => [item.fromRosterId, item.toRosterId]),
      ])]
      const participantSides: NonNullable<LeagueTradeHistoryItem['participantSides']> = participantIds.map((rosterId) => {
        const frozen = receipt?.participantDecisions.find((row) => row.rosterId === rosterId) ?? null
        return {
          rosterId,
          name: nameOf(rosterId),
          avatarUrl: avatarOf(rosterId),
          isViewer: myRosterIds.has(rosterId),
          assets: trade.items
            .filter((item) => item.fromRosterId === rosterId)
            .map((item) => ({ id: item.id, ...assetLabel(item, String(league.sport), storedLogo, historyKnown), accent: rosterId === trade.proposerRosterId ? 'blue' as const : 'teal' as const })),
          received: trade.items
            .filter((item) => item.toRosterId === rosterId)
            .map((item) => ({ id: item.id, ...assetLabel(item, String(league.sport), storedLogo, historyKnown), accent: item.fromRosterId === trade.proposerRosterId ? 'blue' as const : 'teal' as const })),
          grade: frozen?.grade ?? null,
          reason: frozen?.reason ?? null,
        }
      })
      return {
        id: trade.id,
        direction: viewerIsProposer ? 'outgoing' as const : viewerIsReceiver ? 'incoming' as const : 'complete' as const,
        impactRef: viewerIsProposer || viewerIsReceiver ? {kind:'af' as const,tradeId:trade.id} : undefined,
        partnerName: nameOf(viewerIsProposer ? trade.receiverRosterId : trade.proposerRosterId),
        proposerName: nameOf(trade.proposerRosterId),
        receiverName: nameOf(trade.receiverRosterId),
        partnerAvatarUrl: avatarOf(viewerIsProposer ? trade.receiverRosterId : trade.proposerRosterId),
        viewerAvatarUrl: viewerIsProposer ? avatarOf(trade.proposerRosterId) : viewerIsReceiver ? avatarOf(trade.receiverRosterId) : null,
        proposerAvatarUrl: avatarOf(trade.proposerRosterId),
        receiverAvatarUrl: avatarOf(trade.receiverRosterId),
        timestamp: trade.createdAt.toISOString(),
        executedAt: (trade.processedAt ?? trade.rejectedAt ?? trade.cancelledAt ?? trade.updatedAt ?? trade.createdAt).toISOString(),
        sent: trade.items
          .filter((item) => item.fromRosterId === trade.proposerRosterId)
          .map((item) => ({ id: item.id, ...assetLabel(item, String(league.sport), storedLogo, historyKnown), accent: 'blue' as const })),
        received: trade.items
          .filter((item) => item.fromRosterId === trade.receiverRosterId)
          .map((item) => ({ id: item.id, ...assetLabel(item, String(league.sport), storedLogo, historyKnown), accent: 'teal' as const })),
        participantSides,
        // The letters saved when this trade was accepted, one for each team. None when any team's is missing.
        dealGrades: savedDealGrades(receipt?.participantDecisions, participantIds),
        status: trade.status,
        proposalGrade: frozenProposer?.grade ?? offer?.grade ?? null,
        proposalGradeReason: frozenProposer?.reason ?? (offer?.grade
          ? 'Recovered from the proposal-time market values stored with this trade. Complete league-context evidence was not archived.'
          : 'Original grade unavailable — this trade predates immutable decision receipts.'),
        proposalValueGiven: frozenProposer?.valueGiven ?? valueTotal(offer?.assetsGiven),
        proposalValueReceived: frozenProposer?.valueReceived ?? valueTotal(offer?.assetsReceived),
        proposalCapturedAt: receipt?.capturedAt ?? offer?.createdAt.toISOString() ?? null,
        proposalModelVersion: receipt?.policyVersion ?? offer?.modelVersion ?? null,
        decisionReceipt: receipt,
        receiptId: nowReceiptIds.get(trade.id) ?? null,
        currentGrade: now?.grade ?? null,
        currentValueGiven: now?.valueGiven ?? null,
        currentValueReceived: now?.valueReceived ?? null,
        currentPricedAt: now?.pricedAt ?? null,
        currentPricingComplete: now?.fullyPriced ?? false,
        currentUnresolvedAssets: now?.unresolvedAssets ?? [],
        viewerIsCommissioner: isCommissioner,
        viewerIsReceiver,
        viewerIsProposer,
        viewerIsParticipant: participantIds.some((rosterId) => myRosterIds.has(rosterId)),
      }
    })
}

/**
 * Trades that have already EXECUTED, for a commissioner who may need to reverse one.
 *
 * ⚠ SEPARATE FROM `buildNativeActiveTrades`, AND `activeTrades` IS UNTOUCHED. That list feeds the tab's
 * "Needs your action" section and is filtered to non-terminal statuses; a `processed` trade in it would
 * render as something waiting on someone. Executed trades are a different list with a different
 * audience.
 *
 * ⚠ COMMISSIONER-ONLY ON THE SERVER, not merely hidden by the UI. Reversal is a commissioner action, and
 * a manager has no use for a list of other people's settled trades with a reverse control beside them.
 *
 * The caller gates this to NATIVE write authority as well: on an imported (shadow) league the trade
 * happened on the provider, AllFantasy holds no execution record, and there is nothing it may undo.
 */
async function buildNativeExecutedTrades(
  leagueId: string,
  userId: string,
  sport = 'NFL',
): Promise<LeagueTradeHistoryItem[]> {
  const isCommissioner = await canCommissionerAct(leagueId, userId, 'trades')
  if (!isCommissioner) return []

  const trades = await listAfLeagueTrades(leagueId, { status: 'processed', take: 20 })
  if (trades.length === 0) return []
  // This list used to label every asset as NFL whatever the league played.
  const storedLogo = await storedLogoFor(sport)
  const known = await knownPlayersFor(leagueId, sport, trades.flatMap((t) => t.items))

  const rosterIds = [...new Set(trades.flatMap((t) => [
    t.proposerRosterId,
    t.receiverRosterId,
    ...t.items.flatMap((item) => [item.fromRosterId, item.toRosterId]),
  ]))]
  const rosters = await prisma.roster.findMany({
    where: { id: { in: rosterIds } },
    select: { id: true, platformUserId: true },
  })
  const userIds = [...new Set(rosters.map((r) => r.platformUserId))]
  const users = await prisma.appUser.findMany({
    where: { id: { in: userIds } },
    select: { id: true, displayName: true, username: true, avatarUrl: true },
  })
  const nameByUserId = new Map(users.map((u) => [u.id, u.displayName?.trim() || u.username]))
  const avatarByUserId = new Map(users.map((u) => [u.id, u.avatarUrl]))
  const userIdByRosterId = new Map(rosters.map((r) => [r.id, r.platformUserId]))
  const nameOf = (rosterId: string) => nameByUserId.get(userIdByRosterId.get(rosterId) ?? '') ?? 'Manager'
  const avatarOf = (rosterId: string) => avatarByUserId.get(userIdByRosterId.get(rosterId) ?? '') ?? null

  return trades.map((t) => {
    const participantIds = [...new Set([
      t.proposerRosterId,
      t.receiverRosterId,
      ...t.items.flatMap((item) => [item.fromRosterId, item.toRosterId]),
    ])]
    return {
      id: t.id,
      direction: 'complete' as const,
      impactRef: participantIds.some(id=>userIdByRosterId.get(id)===userId) ? {kind:'af' as const,tradeId:t.id} : undefined,
      partnerName: nameOf(t.receiverRosterId),
      proposerName: nameOf(t.proposerRosterId),
      receiverName: nameOf(t.receiverRosterId),
      timestamp: t.createdAt.toISOString(),
      executedAt: (t.processedAt ?? t.createdAt).toISOString(),
      // What each side SENT: `sent` is the proposer's outgoing assets, `received` the receiver's.
      sent: t.items
        .filter((i) => i.fromRosterId === t.proposerRosterId)
        .map((i) => ({ id: i.id, ...assetLabel(i, sport, storedLogo, known), accent: 'blue' as const })),
      received: t.items
        .filter((i) => i.fromRosterId === t.receiverRosterId)
        .map((i) => ({ id: i.id, ...assetLabel(i, sport, storedLogo, known), accent: 'teal' as const })),
      participantSides: participantIds.map((rosterId) => ({
        rosterId,
        name: nameOf(rosterId),
        avatarUrl: avatarOf(rosterId),
        isViewer: false,
        assets: t.items
          .filter((item) => item.fromRosterId === rosterId)
          .map((item) => ({ id: item.id, ...assetLabel(item, sport, storedLogo, known), accent: rosterId === t.proposerRosterId ? 'blue' as const : 'teal' as const })),
        received: t.items
          .filter((item) => item.toRosterId === rosterId)
          .map((item) => ({ id: item.id, ...assetLabel(item, sport, storedLogo, known), accent: item.fromRosterId === t.proposerRosterId ? 'blue' as const : 'teal' as const })),
        grade: null,
        reason: null,
      })),
      status: t.status,
      viewerIsCommissioner: true,
      viewerIsReceiver: false,
      viewerIsProposer: false,
    }
  })
}

/** Map a provider asset onto the panel's asset shape. */
function providerAsset(
  asset: PendingTradeAsset,
  idx: number,
  accent: 'blue' | 'teal',
  provider: string = 'sleeper',
): LeagueTradeAsset {
  const isPlayer = !asset.isPick && asset.faabAmount == null
  const pickRound = asset.isPick && Number.isInteger(asset.pickRoundNumber) && (asset.pickRoundNumber ?? 0) > 0 ? asset.pickRoundNumber! : null
  return {
    id: `${asset.playerId ?? 'pick'}:${idx}`,
    label: asset.playerName,
    sublabel: asset.isPick ? 'Draft pick' : [asset.position, asset.team].filter((v) => v && v !== '—').join(' · ') || null,
    // ⚠ SLEEPER IDS ONLY. A Yahoo player key fed to Sleeper's CDN is a different player's face, or a 404.
    headshotUrl: isPlayer && provider === 'sleeper' ? sleeperPlayerHeadshot(asset.playerId) : null,
    accent,
    // The sending roster is not on a provider asset, so a provider pick never claims a "via".
    ...(pickRound != null
      ? { pick: { season: Number.isInteger(asset.pickYear) ? asset.pickYear! : null, round: pickRound, originalRosterId: asset.pickOriginalRosterExternalId ?? null, fromRosterId: null } }
      : {}),
  }
}

/**
 * Pending trades proposed ON Sleeper. These were previously invisible: the
 * importer never calls `/transactions/`, and this panel read only
 * `AfLeagueTrade`, so a real proposal sitting in a user's Sleeper league showed
 * as "Active Trades 0" — and nothing could analyze it because nothing knew it
 * existed.
 *
 * They are surfaced READ-ONLY. Sleeper's public API has no write endpoint, so
 * the viewer-role flags that drive accept/reject/cancel are deliberately left
 * unset: AllFantasy advises on these, it cannot execute them. `direction` is
 * still resolved so the tab renders the trade the right way round.
 */
/**
 * The receipt for each provider row's letter (Trade OS). `stored` links only Sleeper offers — the one
 * provider `loadTrade` can load back by id; other providers' receipts still record the grade.
 */
async function providerReceiptIds(
  trades: PendingProviderTrade[],
  grades: Map<string, TradeGradeView>,
  ctx: { leagueId: string; userId: string; completed?: boolean },
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>()
  await Promise.all(trades.map(async (t) => {
    const grade = grades.get(t.transactionId)
    if (!grade) return
    out.set(t.transactionId, await receiptIdForGrade({
      surface: 'trades-panel',
      leagueId: ctx.leagueId,
      userId: ctx.userId,
      give: gradeInputsFromPending(t.assetsGiven),
      get: gradeInputsFromPending(t.assetsReceived),
      viewerSide: !ctx.completed,
      grade,
      stored: t.provider === 'sleeper'
        ? storedTradeLink({ kind: 'provider', provider: 'sleeper', providerTradeId: t.transactionId }, {
            source: 'provider',
            platform: 'sleeper',
            status: t.lifecycleStatus ?? 'pending',
          })
        : null,
    }))
  }))
  return out
}

function mapProviderTrades(
  pending: PendingProviderTrade[],
  evaluations: Map<string, ProviderPendingEvaluation> = new Map(),
  /** THE grade per open offer. Absent for completed trades, which keep their own letters for now. */
  grades: Map<string, TradeGradeView> = new Map(),
  /** The receipt per row, from `providerReceiptIds`. */
  receiptIds: Map<string, string | null> = new Map(),
): LeagueTradeHistoryItem[] {
  return pending.map((trade) => ({
    id: `${trade.provider}:${trade.transactionId}`,
    impactRef: trade.provider === 'sleeper' && trade.lifecycleStatus === 'complete' ? {kind:'provider' as const,provider:'sleeper' as const,providerTradeId:trade.transactionId} : undefined,
    receiptId: receiptIds.get(trade.transactionId) ?? null,
    // Facing matters: a trade the viewer SENT is outgoing. Hardcoding
    // 'incoming' would render their own offer backwards, with given/received
    // reversed relative to how they built it.
    direction: (trade.proposedByViewer ? 'outgoing' : 'incoming') as LeagueTradeHistoryItem['direction'],
    partnerName: trade.lifecycleStatus === 'complete'
      ? trade.proposedBy
      : trade.proposedByViewer ? 'Awaiting response' : trade.proposedBy,
    timestamp: trade.proposedAt ?? new Date().toISOString(),
    sent: trade.assetsGiven.map((a, i) => providerAsset(a, i, 'blue', trade.provider ?? 'sleeper')),
    received: trade.assetsReceived.map((a, i) => providerAsset(a, i, 'teal', trade.provider ?? 'sleeper')),
    status: trade.lifecycleStatus === 'complete'
      ? `completed_on_${trade.provider}`
      : `pending_on_${trade.provider}`,
    executedAt: trade.lifecycleStatus === 'complete' ? (trade.proposedAt ?? undefined) : undefined,
    /*
     * 🛑 THE CANONICAL EVALUATION CONTRIBUTES COVERAGE AND LINEUP IMPACT ONLY — NEVER A LETTER, VALUES OR
     * ADVICE (Phase 5, 2026-09-27). Its `grade`/`valueGiven`/`action` are its own scale. They used to be
     * the defaults here, so when the one grader failed (`gradeProviderOffers` → `.catch(() => new Map())`)
     * the row quietly showed the canonical letter instead. A missing grade is now a withheld grade.
     */
    decisionCoveragePct: evaluations.get(trade.transactionId)?.coveragePct ?? null,
    proposalCapturedAt: evaluations.get(trade.transactionId)?.evaluatedAt ?? null,
    rosterImpact: evaluations.get(trade.transactionId)?.rosterImpact,
    /*
     * An open offer has no proposal-time record, so "Then" and "Now" are both the grade now — and
     * both are THE grade, replacing the canonical fairness letter, which was one letter for both
     * teams (the partner of a lopsided deal saw the same C as the winner).
     */
    ...(() => {
      const g: TradeGradeView = grades.get(trade.transactionId) ?? { graded: false, reason: GRADE_UNAVAILABLE_REASON, basis: null }
      const f = openGradeFields(g, 'viewer')
      if (trade.lifecycleStatus === 'complete') {
        /*
         * A COMPLETED provider trade: its "Now" is THE grade — the frozen original, taken the first
         * time AllFantasy graded it, with today's re-evaluation riding beside it as `current`
         * (`gradeProviderCompletedTrades`). It has no "Then": nothing recorded a grade when it was
         * proposed on the provider, and the canonical letter that used to sit here was computed today
         * and labelled as the past. And it gets no accept/decline advice: the trade is done.
         */
        return {
          leagueGrade: f.leagueGrade,
          leagueGradeSide: f.leagueGradeSide,
          decisionAction: undefined,
          decisionRecommendation: null,
          proposalGrade: null,
          proposalValueGiven: null,
          proposalValueReceived: null,
          currentGrade: f.currentGrade,
          currentValueGiven: f.currentValueGiven,
          currentValueReceived: f.currentValueReceived,
        }
      }
      return {
        ...f,
        proposalGrade: f.currentGrade,
        proposalValueGiven: f.currentValueGiven,
        proposalValueReceived: f.currentValueReceived,
      }
    })(),
    // Intentionally omitted: viewerIsReceiver / viewerIsProposer /
    // viewerIsCommissioner. Leaving them unset suppresses action controls the
    // provider API cannot honor.
  }))
}

/** Whether this reader sees what each asset does for their roster, not only the letters. */
async function readsTradeDetail(userId: string, email: string | null): Promise<boolean> {
  try { return (await resolveCoreDepth(userId, 'trade_depth', { email })).unlocked } catch { return false }
}

/**
 * Both teams' letters on each finished trade that carries its grade (`lib/trades/finishedDealGrades.ts`), so the
 * league page's Trade history draws the same letters as an open offer. The reader's depth is read only when a
 * row needs it. `readerIsYou` says whether the reader is the row's first team; a platform row always is.
 */
async function finishedLetters<T extends Parameters<typeof lacksLetters>[0]>(
  rows: T[],
  viewer: { userId: string; email: string | null },
  readerIsYou?: (row: T) => boolean,
) {
  if (!rows.some(lacksLetters)) return rows
  return withFinishedLetters(rows, await readsTradeDetail(viewer.userId, viewer.email), readerIsYou)
}

/**
 * The same pending offers, in the shape a trade BUILDER can reload.
 *
 * ⚠ WHY NOT REUSE `activeTrades`. That array is `LeagueTradeHistoryItem`, whose
 * assets are `{ label, sublabel }` — display strings. Turning "2027 1st round
 * pick" back into `{ year: 2027, round: 1 }` means parsing prose, and the first
 * reword of that label silently breaks the reload. This carries the fields the
 * builder needs and leaves the panel's shape alone.
 *
 * `give` and `get` are from the VIEWER's side in both directions: an offer they
 * sent and an offer they received both list what leaves their roster under
 * `give`. Flipping on direction would show their own outgoing offer backwards.
 */
async function builderOffers(
  pending: PendingProviderTrade[],
  evaluations: Map<string, ProviderPendingEvaluation> = new Map(),
  grades: Map<string, TradeGradeView> = new Map(),
  viewer: { userId: string; email: string | null },
) {
  const detail = pending.length > 0 && await readsTradeDetail(viewer.userId, viewer.email)
  const dealGrades = (id: string): DealGrades | null => {
    const grade = grades.get(id)
    return grade ? { teams: pairGrades(suggestionGradeFrom(grade), 'you', 'them'), why: gradeReasons(grade, { detail }) } : null
  }
  const asset = (a: PendingTradeAsset) => ({
    playerId: a.playerId,
    name: a.playerName,
    position: a.position === '—' ? null : a.position,
    team: a.team === '—' ? null : a.team,
    isPick: Boolean(a.isPick),
    pickYear: a.pickYear ?? null,
    pickRound: a.pickRoundNumber ?? null,
    faabAmount: a.faabAmount ?? null,
  })

  return pending.map((t) => ({
    provider: t.provider,
    transactionId: t.transactionId,
    direction: t.proposedByViewer ? ('outgoing' as const) : ('incoming' as const),
    partnerName: t.proposedByViewer ? 'Awaiting response' : t.proposedBy,
    otherTeamName: t.proposedByViewer ? t.counterpartyName ?? null : t.proposedBy,
    proposedAt: t.proposedAt,
    give: t.assetsGiven.map(asset),
    get: t.assetsReceived.map(asset),
    evaluation: evaluations.get(t.transactionId) ?? null,
    /** THE grade for this offer, from the viewer's side — what the inbox shows beside it. */
    leagueGrade: grades.get(t.transactionId) ?? null,
    /** Both teams' letters and the viewer's reasons. The teams are `you` and `them`: an offer names no AF roster. */
    dealGrades: dealGrades(t.transactionId),
  }))
}

/**
 * Trade hub data for the league Trades tab: trade block entries synced to `TradeBlockEntry`, plus active trade count (future).
 */
export async function GET(req: NextRequest) {
  if (req.nextUrl.searchParams?.get('mode') === 'category-snapshot') {
    const { getTradeCategorySnapshot } = await import('@/lib/decision-os/trade/categorySnapshotRequest')
    return getTradeCategorySnapshot(req)
  }
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string; email?: string | null } } | null
  const userId = session?.user?.id
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const viewer = { userId, email: session?.user?.email ?? null }

  const leagueId = req.nextUrl.searchParams?.get('leagueId')?.trim()
  if (!leagueId) {
    return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })
  }

  const league = await prisma.league.findFirst({
    where: {
      id: leagueId,
      OR: [{ userId: userId }, { teams: { some: { claimedByUserId: userId } } }],
    },
    select: {
      id: true,
      platform: true,
      platformLeagueId: true,
      name: true,
      sport: true,
      scoring: true,
      isDynasty: true,
      leagueType: true,
      leagueVariant: true,
      settings: true,
    },
  })

  if (!league) {
    return NextResponse.json({ error: 'League not found' }, { status: 404 })
  }

  /*
   * The league type every grade on this panel is priced under, and how we know it — once, for the
   * tab to say beside its grades (the grades carry it too). Every return below includes it.
   */
  const leagueTypeInfo = leagueTypeBasis({ settings: league.settings, leagueType: league.leagueType, platform: league.platform })

  /*
   * The manager's saved draft for this league, if the table is there.
   *
   * ⚠ A MISSING TABLE IS A NULL, NOT A 500. The migration is applied by hand on
   * this project, so this code can land before the column does — and the Trade
   * Center falls back to the browser when it gets null. Letting the read throw
   * would take the whole panel down over a scratchpad.
   */
  const draft = await prisma.tradeDraft
    .findUnique({
      where: { userId_leagueId: { userId, leagueId } },
      select: { payload: true, updatedAt: true },
    })
    .catch(() => null)

  const sleeperLeagueId =
    league.platform === 'sleeper' && league.platformLeagueId ? league.platformLeagueId : null

  if (!sleeperLeagueId) {
    const grader = lazyGrader(leagueId, userId)
    const platform = String(league.platform ?? 'manual').toLowerCase()
    const categoryUpload = ['MLB', 'NHL', 'NBA'].includes(String(league.sport)) && ['espn', 'yahoo', 'fantrax'].includes(platform) &&
      (platform === 'espn' || ['categories', 'roto'].includes((await import('@/lib/core-app/weeklyCapabilities')).weeklyFormat(league)))
    const [activeTrades, nativeHistory, providerHistory] = await Promise.all([
      buildNativeActiveTrades(leagueId, userId, league.sport, grader, isPirateLeague(league) && league.leagueType === 'keeper', viewer.email),
      buildNativeTradeHistory(league, userId),
      /*
       * The league's own completed trades on ESPN / Yahoo / MFL / Fleaflicker — synced into `LeagueTrade`,
       * graded and frozen exactly as /core Trades shows them (`providerCompletedHistory.ts`). Until
       * 2026-11-17 this tab listed only trades made inside AllFantasy, so an imported league's history read
       * empty here while /core Trades listed every deal. Read from the database only; a failure costs this
       * list, never the panel.
       */
      resolveWriteAuthority(league) === 'NATIVE'
        ? Promise.resolve([] as LeagueTradeHistoryItem[])
        : prisma.leagueTeam
            .findFirst({ where: { leagueId, claimedByUserId: userId }, select: { platformUserId: true } })
            .then((team) =>
              buildProviderCompletedHistory({
                leagueId,
                userId,
                platform,
                platformLeagueId: league.platformLeagueId ?? null,
                sport: league.sport ?? null,
                viewerPlatformUserId: team?.platformUserId ?? null,
              }),
            )
            .catch(() => [] as LeagueTradeHistoryItem[]),
    ])
    // Provider-completed first, as on a Sleeper league; AllFantasy-native negotiations follow.
    const historyTrades = await finishedLetters([...providerHistory, ...nativeHistory], viewer)

    /*
     * ── Yahoo ────────────────────────────────────────────────────────────
     *
     * The second platform whose open offers we can read. It goes through the
     * league-import module's own auth and parser rather than a second Yahoo
     * client, so the 401-refresh path is the one already in production.
     *
     * ⚠ NO DIRECTION IS CLAIMED. Yahoo's transactions payload does not name a
     * proposer, so every offer is shown as incoming. Guessing would render a
     * manager's own outgoing offer backwards, which reads as a plausible trade
     * rather than as a bug.
     */
    if (platform === 'yahoo' && league.platformLeagueId) {
      const scan = await scanPendingYahooTrades({
        leagueId,
        platformLeagueId: league.platformLeagueId,
        userId,
      }).catch(() => ({ trades: [], scanned: false, reason: 'Yahoo could not be reached' as string | null }))

      /*
       * The one place a Yahoo offer is read, so it is also where it reaches the two managers' DM —
       * once per offer (a claim row, lib/chat-notifications/tradeOfferDm.ts), only when the other
       * team's manager is on AllFantasy, and never on this response's clock: fire-and-forget.
       */
      if (scan.scanned && scan.trades.length > 0) {
        const platformLeagueId = league.platformLeagueId
        try {
          void import('@/lib/chat-notifications/tradeOfferSources')
            .then(({ postYahooOffersToDms }) =>
              postYahooOffersToDms({ leagueId, platformLeagueId, viewerUserId: userId, trades: scan.trades }),
            )
            .catch(() => undefined)
        } catch {
          /* never reaches the panel */
        }
      }

      const [evaluations, grades] = await Promise.all([
        evaluatePendingProviderTrades({
          leagueId,
          trades: scan.trades,
          includeRosterImpact: true,
        }).catch(() => new Map()),
        gradeProviderOffers(scan.trades, grader).catch(() => new Map<string, TradeGradeView>()),
      ])

      const yahooBase = ({ MLB: 'https://baseball.fantasysports.yahoo.com/b1', NBA: 'https://basketball.fantasysports.yahoo.com/nba',
        NHL: 'https://hockey.fantasysports.yahoo.com/hockey' } as Record<string, string>)[league.sport ?? ''] ?? 'https://football.fantasysports.yahoo.com/f1'
      const yahooLeagueId = /(?:\.l\.|\/)(\d+)\/?(?:[?#].*)?$/.exec(league.platformLeagueId)?.[1] ?? (/^\d+$/.test(league.platformLeagueId) ? league.platformLeagueId : null)
      const yahooLeagueUrl = yahooLeagueId ? `${yahooBase}/${yahooLeagueId}` : null
      return NextResponse.json({
        draft,
        leagueType: leagueTypeInfo,
        tradeBlock: [] as LeagueTradeBlockPanelItem[],
        tradeBlockNote: tradeBlockSupport('yahoo').note,
        activeTrades: [
          ...activeTrades,
          ...mapProviderTrades(scan.trades, evaluations, grades, await providerReceiptIds(scan.trades, grades, { leagueId, userId })),
        ],
        historyTrades,
        activeCount: activeTrades.length + scan.trades.length,
        source: 'yahoo' as const,
        categoryUpload,
        leagueName: league.name ?? 'League',
        providerPendingCount: scan.trades.length,
        providerLeagueUrl: yahooLeagueUrl,
        pending: {
          scanned: scan.scanned,
          reason: scan.reason,
          platform: 'yahoo' as const,
          leagueUrl: yahooLeagueUrl,
          weeksUnanswered: 0,
        },
        pendingOffers: await builderOffers(scan.trades, evaluations, grades, viewer),
      })
    }

    /*
     * ── ESPN ─────────────────────────────────────────────────────────────
     *
     * Read from the ledger the scheduled ESPN offer sweep writes
     * (`lib/provider-trades/syncEspnTradeOffers.ts`) — never from ESPN on this
     * request. Only the viewer's own team's offers are stored (GAPS T-03).
     * Graded on THE grader from the viewer's side, with their own conditional
     * drop counted; a partner's drop is shown, and costs the viewer nothing.
     */
    if (platform === 'espn' && league.platformLeagueId && String(league.sport ?? 'NFL').toUpperCase() === 'NFL') {
      const { loadEspnOfferViewsForViewer, gradeEspnOfferViews } = await import('@/lib/provider-trades/espnOfferView')
      const read = await loadEspnOfferViewsForViewer({ leagueId, userId }).catch(() => ({
        views: [],
        scanned: false,
        reason: 'ESPN offers could not be read just now' as string | null,
        viewerTeamId: null,
      }))
      const trades = read.views.map((v) => v.trade)
      const [{ espnOfferLineupImpacts }, { espnOfferActionsFor }] = await Promise.all([
        import('@/lib/provider-trades/espnOfferLineupImpact'),
        import('@/lib/provider-trades/espnOfferActions'),
      ])
      /*
       * Lineup impact through the canonical evaluator, ESPN ids resolved to Sleeper ids first; an
       * unresolved player is a blocked line ("not computed"), never a guess. Graded separately below.
       */
      const [grades, lineup] = await Promise.all([
        gradeEspnOfferViews(read.views, await grader()).catch(() => new Map<string, TradeGradeView>()),
        espnOfferLineupImpacts(leagueId, read.views).catch(() => new Map<string, LineupImpactSummary | null>()),
      ])
      // Empty while the flag is off or no ESPN write is captured (GAPS.md T-03e): the buttons stay hidden.
      const actionsById = new Map(
        read.views.map((v) => [
          v.trade.transactionId,
          espnOfferActionsFor({ status: 'pending', viewerConsented: v.viewerConsented, proposedByViewer: v.trade.proposedByViewer }),
        ]),
      )
      const dropLines = new Map(read.views.map((v) => [v.trade.transactionId, v.dropLine]))
      const expiries = new Map(read.views.map((v) => [v.trade.transactionId, v.expiresAt]))
      const espnUrl = `https://fantasy.espn.com/football/league?leagueId=${encodeURIComponent(league.platformLeagueId)}`
      return NextResponse.json({
        draft,
        leagueType: leagueTypeInfo,
        tradeBlock: [] as LeagueTradeBlockPanelItem[],
        tradeBlockNote: tradeBlockSupport('espn').note,
        activeTrades: [
          ...activeTrades,
          ...mapProviderTrades(trades, new Map(), grades).map((row) => {
            const id = row.id.slice('espn:'.length)
            return {
              ...row,
              dropNote: dropLines.get(id) ?? null,
              expiresAt: expiries.get(id) ?? null,
              ...(lineup.has(id) ? { rosterImpact: lineup.get(id) ?? null } : {}),
            }
          }),
        ],
        historyTrades,
        activeCount: activeTrades.length + trades.length,
        source: 'espn' as const,
        leagueName: league.name ?? 'League',
        providerPendingCount: trades.length,
        providerLeagueUrl: espnUrl,
        pending: {
          scanned: read.scanned,
          reason: read.reason,
          platform: 'espn' as const,
          leagueUrl: espnUrl,
          weeksUnanswered: 0,
        },
        pendingOffers: (await builderOffers(trades, new Map(), grades, viewer)).map((o) => ({
          ...o,
          dropNote: dropLines.get(o.transactionId) ?? null,
          expiresAt: expiries.get(o.transactionId) ?? null,
          rosterImpact: lineup.has(o.transactionId) ? lineup.get(o.transactionId) ?? null : undefined,
          actions: actionsById.get(o.transactionId) ?? [],
        })),
      })
    }

    const executedTrades =
      resolveWriteAuthority(league) === 'NATIVE' ? await buildNativeExecutedTrades(leagueId, userId, league.sport ?? undefined) : []

    return NextResponse.json({
      draft,
      leagueType: leagueTypeInfo,
      tradeBlock: [] as LeagueTradeBlockPanelItem[],
      /*
       * An imported league's empty block is a platform we cannot read, not a league with nothing on
       * it, so the tab says which. A native league keeps its plain empty state.
       */
      tradeBlockNote: resolveWriteAuthority(league) === 'NATIVE' ? null : tradeBlockSupport(platform).note,
      activeTrades,
      historyTrades,
      executedTrades,
      activeCount: activeTrades.length,
      source: 'native' as const,
      categoryUpload,
      /*
       * ⚠ NOT SCANNED, AND THE ENVELOPE SAYS SO. Only Sleeper exposes pending
       * offers to a read-only client. On every other platform we have not
       * looked, and an inbox that renders empty here would be claiming a fact
       * about the manager's league that we never checked.
       */
      pending: {
        scanned: false,
        reason: `we do not read pending offers on ${platform} yet — Sleeper, Yahoo and ESPN are the ones we can`,
        platform,
        leagueUrl: null as string | null,
        weeksUnanswered: 0,
      },
      pendingOffers: [] as Awaited<ReturnType<typeof builderOffers>>,
    })
  }

  /*
   * The block through the one reader the player card and Chimmy use (2026-09-17). A listing counts only
   * while the roster that listed the player still holds him, and is named by that team. The direct read
   * of the active rows this replaced kept a traded player "on the block" for a team that no longer had
   * him — harmless while the table was empty, which it was until managers could list players.
   */
  const blockRead = await readTradeBlock(league.id)
  // The block's face and crest, by the same rules as a trade asset (`assetLabel`): the Sleeper photo is
  // NFL-only, and the crest is the stored club logo for the league's sport, else the registry's.
  const blockSport = String(league.sport ?? 'NFL').trim().toUpperCase() || 'NFL'
  const blockListings = (blockRead?.listings ?? []).slice(0, 48)
  const blockDisplay = await loadWaiverPoolEnrichment(blockSport, blockListings.map((listing) => ({
    player_id: listing.sleeperId,
    full_name: listing.playerName,
    position: listing.position ?? '',
    team: listing.nflTeam,
    team_abbreviation: null,
  }))).catch(() => null)
  const tradeBlock: LeagueTradeBlockPanelItem[] = blockListings.map((l) => {
    const team = l.nflTeam?.trim() || null
    const display = blockDisplay?.get(l.sleeperId)
    const seasonStatsSummary = formatStoredPlayerSeasonStats(blockSport, display?.sportsPlayerRecord?.stats)
    return {
      id: `${l.rosterId}:${l.sleeperId}`,
      playerId: l.sleeperId,
      name: l.playerName,
      position: (l.position ?? 'FLEX').trim() || 'FLEX',
      team,
      ownerName: l.teamName?.trim() || l.ownerName?.trim() || 'Manager',
      headshotUrl: display?.metadata.headshotUrl ?? (blockSport === 'NFL' ? sleeperPlayerHeadshot(l.sleeperId) : null),
      teamLogoUrl: display?.metadata.teamLogoUrl ?? teamLogoUrl(blockSport, team),
      ...(seasonStatsSummary.length ? { seasonStatsSummary } : {}),
    }
  })
  /*
   * ⚠ "COULD NOT READ" IS NOT "NOBODY LISTED ANYONE", and the tab can only tell them apart if the
   * envelope does. With the note alone the empty state read "No players marked on the trade block in
   * AllFantasy" above "The trade block could not be read right now" — the headline claiming knowledge
   * the sentence under it withdrew.
   */
  const tradeBlockReadable = blockRead != null
  const tradeBlockNote = blockRead ? blockRead.support.note : 'The trade block could not be read right now.'

  // Two independent sources on an imported league:
  //   1. AF-native trades proposed via the AF Trade Center on imported rosters.
  //   2. Pending trades proposed ON Sleeper.
  //
  // (2) used to be missing entirely — the comment here previously claimed
  // pending offers were "not exposed by the read-only public API", which is
  // wrong: `/league/<id>/transactions/<week>` returns them with
  // `status: "pending"`, and AF already reads exactly that on the dashboard.
  // The result was that a real proposal sitting in the user's Sleeper league
  // rendered as "Active Trades 0", so no analysis could run on a trade the app
  // had never heard of.
  // Resolve the viewer's SLEEPER id two ways, because a claimed team is not
  // guaranteed: prefer the claimed LeagueTeam row, then fall back to the id on
  // their profile (the same dual lookup buildNativeActiveTrades does). Without
  // the fallback, an unclaimed-but-owned league silently scans nothing.
  const viewerSleeperId = await (async () => {
    const claimed = await prisma.leagueTeam
      .findFirst({ where: { leagueId, claimedByUserId: userId }, select: { platformUserId: true } })
      .catch(() => null)
    const fromClaim = claimed?.platformUserId?.trim()
    if (fromClaim) return fromClaim
    const profile = await prisma.userProfile
      .findUnique({ where: { userId }, select: { sleeperUserId: true } })
      .catch(() => null)
    return profile?.sleeperUserId?.trim() || null
  })()

  const grader = lazyGrader(leagueId, userId)
  /*
   * 🛑 THE LEAGUE'S COMPLETED HISTORY, ON THE ONE GRADE (2026-09-27, Guap: bring it back, graded).
   * The league Trades tab retired this history on 2026-09-25 because the only copy it could read was
   * the realized-points ledger, whose letter contradicted the one grade. The history now carries THE
   * grade (`getSleeperTradeHistory` → `leagueGrade`), built into rows by the same function the Trade
   * Center uses, so the two screens cannot disagree.
   *
   * ⚠ OPT-IN (`?history=1`). It grades up to sixty trades; the Trade Center already has this history
   * from its page and must not pay for it twice, and the tab's once-a-minute background refresh does
   * not ask for it. A failure is an empty list with a flag, never a failed panel.
   */
  const wantHistory = req.nextUrl.searchParams?.get('history') === '1'
  const importedHistoryPromise = wantHistory
    ? getSleeperTradeHistory(sleeperLeagueId, viewerSleeperId, { afLeagueId: leagueId })
        .then(async (h) => (h
          // A row's first team is the reader whenever the reader is in the trade. Only then are the reasons theirs.
          ? { rows: await finishedLetters(importedTradeTimelineRows(h.history), viewer, (row) => row.sideAYou === true), available: true }
          : { rows: [], available: false }))
        .catch(() => ({ rows: [], available: false }))
    : null
  const [nativeTrades, nativeHistory, pendingScan] = await Promise.all([
    buildNativeActiveTrades(leagueId, userId, league.sport, grader, false, viewer.email).catch((err) => {
      console.error('[trades-panel] native trades for imported league failed', { leagueId, err })
      return [] as LeagueTradeHistoryItem[]
    }),
    buildNativeTradeHistory(league, userId).catch((err) => {
      console.error('[trades-panel] native trade history failed', { leagueId, err })
      return [] as LeagueTradeHistoryItem[]
    }),
    viewerSleeperId
      ? scanPendingSleeperTrades({
          platformLeagueId: sleeperLeagueId,
          ownerSleeperId: viewerSleeperId,
          sport: league.sport,
          alertOnNewOffers: true,
        })
      : Promise.resolve<PendingTradeScan>({
          trades: [],
          scanned: false,
          /*
           * The viewer is in the league but nothing links them to a Sleeper
           * account, so there is no roster to scan FOR. Distinct from "Sleeper
           * refused" and from "nothing pending", and the copy has to keep them
           * apart — this one the manager can fix themselves.
           */
          reason: 'link your Sleeper account, or claim your team, so we know whose offers to read',
          // Permanent until the manager links an account — the same class as the scan module's own
          // identity returns, and never a reason to treat a trade read as transiently incomplete.
          unscannedKind: 'identity',
          weeksUnanswered: 0,
        }),
  ])

  const providerPending: PendingProviderTrade[] = pendingScan.trades
  const providerCompleted: PendingProviderTrade[] = pendingScan.completedTrades ?? []
  /*
   * ⚠ LINEUP EFFECT ON THE PENDING CALL ONLY. A completed trade's roster already holds the result,
   * so there is no honest "before" to compute — see `includeRosterImpact` on the evaluator wrapper.
   */
  const [providerEvaluations, providerGrades] = await Promise.all([
    evaluatePendingProviderTrades({
      leagueId,
      trades: providerPending,
      includeRosterImpact: true,
    }).catch(() => new Map()),
    gradeProviderOffers(providerPending, grader).catch(() => new Map<string, TradeGradeView>()),
  ])
  const [completedEvaluations, completedGrades] = await Promise.all([
    evaluatePendingProviderTrades({ leagueId, trades: providerCompleted }).catch(() => new Map()),
    // The frozen ORIGINAL, as /core Trades, the email and League Buzz show it — never re-graded on today's values.
    gradeProviderCompletedTrades({ afLeagueId: leagueId, trades: providerCompleted }).catch(() => new Map<string, TradeGradeView>()),
  ])

  // Native first (the viewer can act on those); provider proposals follow.
  const [pendingReceiptIds, completedReceiptIds] = await Promise.all([
    providerReceiptIds(providerPending, providerGrades, { leagueId, userId }),
    providerReceiptIds(providerCompleted, completedGrades, { leagueId, userId, completed: true }),
  ])
  const activeTrades = [...nativeTrades, ...mapProviderTrades(providerPending, providerEvaluations, providerGrades, pendingReceiptIds)]

  /*
   * SETTLED PROVIDER OFFERS — the feed the "Declined & expired" filter never had.
   *
   * `TradeInbox` has had five timeline buckets for a while, and on an imported league the last one
   * was permanently empty: `historyTrades` below is native + provider-COMPLETED, an imported league
   * has no native trades, and `scanPendingSleeperTrades` keeps only `pending` and `complete` while
   * dropping `failed` entirely. So a declined Sleeper offer was invisible everywhere in the
   * product, and an expired one was not knowable at all. The UI was starved, not missing.
   *
   * ⚠ SETTLED ONLY — PENDING STAYS LIVE, one line above. `lib/core-app/trades.ts` records why: a
   * cached pending offer goes stale the moment it is accepted, so an offer answered on Sleeper
   * thirty seconds ago must not still sit in an inbox here. The ledger supplies what the live read
   * cannot (what BECAME of an offer); the live read keeps what the ledger cannot (what is true
   * now). Each owns a different question, so the two cannot disagree about one.
   *
   * ⚠ FAILURE-CONTAINED. The ledger is a young table fed by a rotating sweep, so a league it has
   * not reached yet contributes nothing and the panel behaves exactly as it does today. It must
   * never cost the panel its live offers.
   */
  const settledProviderOffers = await (async () => {
    try {
      const viewerTeam = await prisma.leagueTeam.findFirst({
        where: { leagueId, claimedByUserId: userId },
        select: { externalId: true },
      })
      if (!viewerTeam?.externalId) return []
      /*
       * ⚠ NORMALISED, BECAUSE A RAW COMPARISON IS DOCUMENTED AS WRONG HERE. `rosterIdMapKeys`
       * exists because an MFL `externalId` is zero-padded ("0001") while the id written elsewhere
       * is "1". The ledger stores the plain provider form, so the normalised key is the one that
       * matches — see lib/core-app/rosterIdMatch.ts.
       */
      const viewerRosterId = rosterIdMapKeys(viewerTeam.externalId).slice(-1)[0]
      const ledger = await getLeagueTradeLedgerForRoster({ leagueId, rosterId: viewerRosterId })
      const teamRows = await prisma.leagueTeam.findMany({
        where: { leagueId },
        select: { externalId: true, teamName: true, ownerName: true },
      })
      const teamNames = new Map<string, string>()
      for (const t of teamRows) {
        /*
         * ⚠ `teamName` THEN `ownerName` — AND THERE IS NO `name` COLUMN, which is what I first
         * wrote. Both are non-null strings that can still be EMPTY, so the check is truthiness
         * rather than null: an empty label would render the partner as a blank space, which reads
         * as a rendering bug rather than as a team nobody named.
         */
        const label = t.teamName?.trim() || t.ownerName?.trim()
        if (!label) continue
        for (const key of rosterIdMapKeys(t.externalId)) teamNames.set(key, label)
      }
      return buildProviderOfferHistoryRows({
        offers: [...ledger.declined, ...ledger.gone],
        viewerRosterId,
        teamNames,
      })
    } catch {
      return []
    }
  })()

  // Slice 5 wiring: the LeagueContext envelope rides along so every trade
  // surface can label HOW its verdicts are framed (IDP scoring, pirate house
  // rules) — flags are facts from settings/declarations, never inferred.
  const context = await getLeagueContext(sleeperLeagueId).catch(() => null)
  const values = context ? await getMarketValues(context).catch(() => null) : null
  const verdictContext = context
    ? {
        valuation: values
          ? { source: values.source, mode: values.mode, faabFormula: values.faab.formula }
          : null,
        idp: context.variant.idp,
        idpEmphasis: context.scoring.idp.emphasis,
        scoringFormat: context.scoring.format,
        superflex: context.variant.superflex,
        dynasty: context.variant.dynasty,
        adpKeyLabel: context.adpKeyLabel,
        pirate: context.houseRules.pirate
          ? {
              active: context.houseRules.pirate.active,
              source: context.houseRules.pirate.source,
              lines: context.houseRules.pirate.lines,
            }
          : null,
      }
    : null

  return NextResponse.json({
    draft,
    leagueType: leagueTypeInfo,
    tradeBlock,
    tradeBlockNote,
    tradeBlockReadable,
    activeTrades,
    historyTrades: await finishedLetters([
      ...mapProviderTrades(providerCompleted, completedEvaluations, completedGrades, completedReceiptIds),
      ...settledProviderOffers,
      ...nativeHistory,
    ], viewer),
    /* Present only when asked for — see `wantHistory`. `available: false` is "could not read", not "none". */
    ...(importedHistoryPromise ? { importedHistory: await importedHistoryPromise } : {}),
    activeCount: activeTrades.length,
    source: 'sleeper' as const,
    leagueName: league.name ?? 'League',
    verdictContext,
    // Provenance so the tab can label provider rows and link out to Sleeper
    // rather than offering actions AF cannot perform.
    providerPendingCount: providerPending.length,
    providerLeagueUrl: `https://sleeper.com/leagues/${encodeURIComponent(sleeperLeagueId)}`,
    /*
     * ⚠ THE SCAN'S OUTCOME, NOT JUST ITS RESULT. `providerPendingCount: 0` is
     * true whether nothing is pending or nothing was read, and a consumer that
     * only sees the count cannot tell those apart. Everything needed to say
     * which one it was rides here.
     */
    pending: {
      scanned: pendingScan.scanned,
      reason: pendingScan.reason,
      platform: 'sleeper' as const,
      leagueUrl: `https://sleeper.com/leagues/${encodeURIComponent(sleeperLeagueId)}`,
      weeksUnanswered: pendingScan.weeksUnanswered,
      weeksRequested: pendingScan.weeksRequested,
      weeksAnswered: pendingScan.weeksAnswered,
    },
    pendingOffers: await builderOffers(providerPending, providerEvaluations, providerGrades, viewer),
  })
}

/**
 * Save or clear the manager's trade draft for this league.
 *
 * ⚠ NO NEW API ROUTE. This is a second method on the endpoint the Trade Center
 * already calls, not a new path — the repo sits at the platform's route ceiling
 * and a scratchpad is not worth one. It is league-scoped and reuses the same
 * membership gate as the GET above, because a draft belongs to a league the
 * manager is actually in.
 *
 * ⚠ AN EMPTY DEAL DELETES RATHER THAN STORING NOTHING. "Save" on an empty board
 * is how a manager clears a draft, and a row holding two empty arrays would
 * restore as a deal with nothing in it — which reads as "your draft was lost"
 * rather than "there is no draft".
 */
export async function DELETE(req: NextRequest) {
  if (req.nextUrl.searchParams?.get('mode') !== 'category-snapshot') return new NextResponse(null, { status: 405 })
  const { deleteTradeCategorySnapshot } = await import('@/lib/decision-os/trade/categorySnapshotRequest')
  return deleteTradeCategorySnapshot(req)
}

export async function POST(req: NextRequest) {
  if (req.nextUrl.searchParams?.get('mode') === 'category-snapshot') {
    const { saveTradeCategorySnapshot } = await import('@/lib/decision-os/trade/categorySnapshotRequest')
    return saveTradeCategorySnapshot(req)
  }
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const leagueId = req.nextUrl.searchParams?.get('leagueId')?.trim()
  if (!leagueId) return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })

  const member = await prisma.league.findFirst({
    where: {
      id: leagueId,
      OR: [{ userId }, { teams: { some: { claimedByUserId: userId } } }],
    },
    select: { id: true },
  })
  if (!member) return NextResponse.json({ error: 'League not found' }, { status: 404 })

  const body = (await req.json().catch(() => ({}))) as {
    give?: unknown[]
    get?: unknown[]
  }
  const give = Array.isArray(body.give) ? body.give : []
  const get = Array.isArray(body.get) ? body.get : []

  try {
    if (give.length === 0 && get.length === 0) {
      await prisma.tradeDraft
        .delete({ where: { userId_leagueId: { userId, leagueId } } })
        .catch(() => null)
      return NextResponse.json({ ok: true, cleared: true })
    }

    /* A cap, so a scratchpad cannot become a payload. */
    const payload = toPrismaJsonInput({ give: give.slice(0, 24), get: get.slice(0, 24) })
    const saved = await prisma.tradeDraft.upsert({
      where: { userId_leagueId: { userId, leagueId } },
      create: { userId, leagueId, payload },
      update: { payload },
      select: { updatedAt: true },
    })
    return NextResponse.json({ ok: true, updatedAt: saved.updatedAt })
  } catch (err) {
    /*
     * The table may not exist yet — the migration is applied by hand here. Say
     * that plainly so the client falls back to the browser and TELLS the
     * manager, rather than reporting a save that did not happen.
     */
    console.error('[trades-panel] draft save failed', { leagueId, err })
    return NextResponse.json({ error: 'Draft could not be saved to your account.' }, { status: 503 })
  }
}
