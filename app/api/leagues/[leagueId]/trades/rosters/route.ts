import { rosterSourceTeamId } from '@/lib/league-import/importedRosterIdentity'
import { isRosterManagedBy } from '@/lib/league/rosterManager'
import { isCollegeProspect } from '@/lib/core-app/dynastyRosterMarkers'
import { rosterSlotReader } from '@/lib/trades/rosterSlots'
import type { RosterSlot } from '@/lib/trades/rosterGroups'
import { acceptedCoOwnerRosterId } from '@/lib/team-coowners/access'
import { chimmyTradeTeams } from '@/lib/league-trade-engine/chimmyActor'
import { rosterManagerHandles } from '@/lib/trade-screenshot/managerHandles'
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { assertLeagueMember } from '@/lib/league/league-access'
import { isChimmyHelperOnForLeague } from '@/lib/league/chimmyHelperSwitches'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import { listProposablePicks } from '@/lib/league-trade-engine/tradeValidationService'
import { resolveSleeperRosterPlayers } from '@/lib/player-identity/resolveSleeperRosterPlayers'
import { resolveProviderRosterPlayers } from '@/lib/player-identity/resolveProviderRosterPlayers'
import { resolveNativeRosterPlayers } from '@/lib/player-identity/resolveNativeRosterPlayers'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { byeForTeam, resolveTeamByeWeeks } from '@/lib/schedule/teamByeWeeks'
import { getFantasyCalcValuesDbFirst, readFantasyCalcValuesFromDb } from '@/lib/fantasycalc-db'
import { FANTASYCALC_CHART_MAX_AGE_MS } from '@/lib/fantasycalc-refresh-rule'
import { baseChartLookup } from '@/lib/trade-value/leagueBaseChart'
import { fantasyCalcSettingsForChart, LARGE_LEAGUE_PICK_THRESHOLD } from '@/lib/fantasycalc-profile-capture'
import { marketContextFor } from '@/lib/trade-intel/marketContext'
import { loadPickSlotProjection, priceLeagueTradePick } from '@/lib/trade-value-console/leagueTradePricing'
import { pickPreviewKey, type TradePickPreviewBook } from '@/lib/trade-value-console/pickPreview'
import { loadLeaguePlayerMetrics } from '@/lib/af-projections/leaguePlayerMetrics'
import { loadWaiverPoolEnrichment } from '@/lib/waiver-wire/waiverPoolEnrichment'
import { formatStoredPlayerSeasonStats } from '@/lib/player-data/adapters/waiverPlayerAdapter'
import { resolvePlayerStock, type StockDirection } from '@/lib/trade-intel/playerStock'
import { resolvePlayerForm } from '@/lib/trade-intel/playerForm'
import { rankTradePartners, type PartnerRanking } from '@/lib/trade-intel/partnerRanking'
import { gradePartnerSuggestions } from '@/lib/trade-intel/partnerSuggestionGrades'
import { gradeRebuildPackages, loadRebuildPlan } from '@/lib/trade-intel/rebuildPlanLoader'
import type { RebuildPlan } from '@/lib/trade-intel/rebuildAdvisor'
import { gradeProposalPackages } from '@/lib/league-trade-engine/proposalPackageGrades'
import { createLeagueTradeGrader, gradeDeal } from '@/lib/decision-os/trade/leagueTradeGrader'
import { loadLeagueTradeHistory } from '@/lib/trade-intel/partnerHistory'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import { resolveCoreDepth } from '@/lib/core-app/corePaywall'
import {
  noSportPickMarketUnpricedReason,
  pickUnpricedReason,
  playerUnpricedReason,
  sportHasPickMarket,
  type UnpricedReason,
} from '@/lib/trade-value/unpricedReason'
import { loadImportedFuturePicks, type RosterFuturePick } from '@/lib/league-trade-engine/importedFuturePicks'
import { inventoryPickId, roundOrdinal, type InventoryPick } from '@/lib/league-trade-engine/futurePickInventory'
import { isNativeFuturePickLeague, loadNativeFuturePicks } from '@/lib/league-trade-engine/nativeFuturePicks'
import { isPirateLeague, PIRATE_PICKS_DRAFT_ROOM_ONLY, readPirateRules } from '@/lib/pirate/rules'
import { hasPirateSurface } from '@/lib/pirate/surface'
import { readPirateTradePresentation } from '@/lib/pirate/tradePresentation'
import type { PirateTradePlayer } from '@/lib/pirate/tradeViewTypes'
import { isDraftPickTradingAllowed } from '@/lib/league-trade-engine/tradeSettingsResolver'
import { isCurrentDraftPickLeague } from '@/lib/league/keeper-policy'
import { isDynastyFamilyLeague } from '@/lib/redraft/offseason/dynastyFamily'
import {
  futurePicksReasonFor,
  loadRedraftPickBook,
  type RedraftDraftPick,
} from '@/lib/league-trade-engine/redraftDraftPicks'
import { valueBookFor, describeValueBook, pricesOnDynastyChart } from '@/lib/core-app/valueBook'
import {
  generateMultiTeamTradeSuggestions,
  generateTradePartnerSuggestions,
  type ProposalLeagueMode,
  type ProposalManagerStrategy,
} from '@/lib/league-trade-engine/proposalSuggestions'
import { derivePartnerBehaviorProfiles } from '@/lib/league-trade-engine/proposalLearning'
import { enrichMultiTeamProposalSimulations, enrichProposalSimulations, hasPairedProposalSimulation } from '@/lib/league-trade-engine/proposalSimulation'
import { getTradeManagerStrategy } from '@/lib/league-trade-engine/managerStrategy'
import { signProposalEvidenceToken, type VerifiedProposalAssetEvidence } from '@/lib/league-trade-engine/proposalEvidenceToken'
import type { TradeAssetInput } from '@/lib/league-trade-engine/types'
import type { SuggestedTradeAsset } from '@/lib/league-trade-engine/proposalSuggestions'
import { afJson, readAfIntelligenceAccess } from '@/lib/core-app/afIntelligenceGate'

export const dynamic = 'force-dynamic'

/** How many ranked partners' suggested deals are graded — the cards the Trade Center shows, plus headroom. */
const GRADED_PARTNER_SUGGESTIONS = 5
/** The composer shows 3 partner cards plus the chosen partner's packages; this covers both. */
const GRADED_COMPOSER_PACKAGES = 8

/**
 * A player the picker can offer.
 *
 * 🛑 EVERY FIELD BELOW `position` WAS ALREADY BEING FETCHED AND THEN THROWN AWAY. This route calls
 * `getNormalizedPlayerData` and `serializeUnifiedPlayerForApi`, which return team, headshot, bye
 * week and injury status — and the mapping below kept only `{ id, name, position }`, so the picker
 * had nothing to render but a name and had to be a search box. Widening the type costs no extra
 * query; it stops discarding a payload the request already paid for.
 */
export type TradeableRosterPlayer = {
  pirate?: PirateTradePlayer
  id: string
  name: string
  position: string | null
  /** Pro club or college team as identified for this player. */
  team: string | null
  /** Headshot. Null is normal — many players have none, and the UI must not gap. */
  imageUrl: string | null
  teamLogoUrl?: string | null
  seasonStatsSummary?: string[]
  /**
   * Bye week, when known.
   *
   * ⚠ NULL IS NOT WEEK 0 AND NOT "NO BYE". It means we do not know, which a roster surface must
   * render as absent rather than as a week the manager could plan around.
   */
  byeWeek: number | null
  /** Designation when one is on file; absence is not a statement of health. */
  injuryStatus: string | null
  /**
   * His spot on this roster: starter, bench, injured reserve, taxi or college. Null: no lineup is on file.
   * Optional for the same rollout reason as `stock`.
   */
  slot?: RosterSlot | null
  /**
   * Which way this player's market value has moved over thirty days.
   *
   * ⚠ NULL IS "WE HAVE NOT MEASURED HIM", NOT "HE HAS NOT MOVED". The two render differently: a
   * player with no reading shows nothing, a player who genuinely held station shows the flat mark.
   * Collapsing them would state a fact about a kicker nobody tracks.
   *
   * ⚠ OPTIONAL BECAUSE IT IS NEW ON THE WIRE, not because the route is lax about setting it. This
   * is an exported response type read by a browser that may still be talking to the previous
   * deploy, and an older server omits the KEY — `undefined`, not `null`. Declaring it required
   * would state that every response carries it, which is false for the length of a rollout.
   */
  stock?: StockDirection | null
  /** The 30-day delta itself, so the arrow can carry a number rather than only a colour. */
  stockDelta?: number | null
  /**
   * What `stock` measures. `market` (NFL): 30-day market value. `form` (NBA, NHL, MLB, owner 2026-11-30): his recent
   * games against his earlier games this season, under this league's scoring — then `stockForm` carries the rates
   * and `stockDelta` is null. Absent on an older server's response; read as `market`.
   */
  stockBasis?: 'market' | 'form'
  stockForm?: { recentPerGame: number; earlierPerGame: number; games: number } | null
  /**
   * AF value in the league board’s units, or null when the player is not on the
   * board.
   *
   * ⚠ NULL IS "NOT PRICED", NEVER 0. A zero would read as a worthless player, and the picker must
   * show those differently — an unpriced asset is exactly what makes a trade verdict decline to
   * judge, so hiding the distinction here would hide the reason downstream.
   */
  value: number | null
  /** Current AF league-scored weekly projection used only for before/after simulation. */
  weeklyProjection: number | null
  /**
   * AllFantasy's own engine for the same week, carried into this league's scoring by the player's
   * provider line (`afEngineForLeague`). DISPLAY ONLY: nothing in the simulation, the proposal
   * evidence or the grade reads it — those stay on `weeklyProjection`. Optional for the same rollout
   * reason as `stock`; absent or null when the engine has no row for him.
   */
  afProjection?: number | null
  /**
   * Why `value` is null, in words the builder prints beside "Unpriced"; null when priced.
   *
   * Optional for the same rollout reason as `stock`: a browser on the previous deploy's bundle
   * reads a response without the key.
   */
  unpricedReason?: UnpricedReason | null
}

/**
 * A pick the picker may offer, already carrying the item type the trade engine
 * expects.
 *
 * ⚠ THE ITEM TYPE IS DECIDED HERE, NOT ON THE CLIENT, because it turns on the
 * league's own season and the client does not have it. Both types are gated by
 * the same `draftPickTradingAllowed` setting today, so the distinction is a
 * label rather than a permission — but it is stored on the trade item and read
 * later, so it should be right rather than uniform.
 */
export type TradeableRosterPick = {
  pickId: string
  season: number | null
  round: number | null
  label: string
  itemType: 'rookie_pick' | 'future_pick'
  /**
   * ⚠ NULL IS "NOT PRICED", exactly as it is on a player — never 0. A pick with no round cannot be
   * placed on the curve, and the builder renders that as an em dash and counts it toward
   * "N unpriced" rather than quietly adding nothing to a total.
   */
  value: number | null
  /** Why `value` is null; null when priced. Optional on the wire, as on a player. */
  unpricedReason?: UnpricedReason | null
  /**
   * False for a pick read from `future_draft_picks` (an imported league): it is shown and valued,
   * but `pickId` is a display id, not one a proposal can reference. Absent means proposable — the
   * `playerData` picks this route has always returned.
   */
  proposable?: boolean
  /** The team the pick originally belonged to, when that is not this roster. */
  fromTeam?: string | null
  /**
   * Whose pick it is, own picks included: the id the grade's draft order, its ownership check and its counters all use.
   * Absent for a pick this league's inventory does not track by team.
   */
  originalRosterId?: string
}
export type TradeableRoster = {
  rosterId: string
  platformUserId: string
  players: TradeableRosterPlayer[]
  /**
   * Picks with a stored id. A pick without one cannot be referenced by a
   * proposal at all — see `listProposablePicks`, which the engine's own
   * ownership check uses, so this list and that check cannot disagree.
   */
  picks: TradeableRosterPick[]
  /**
   * `LeagueTeam.externalId` for this roster's owner.
   *
   * This is the id the trade analyzer means by `opponentTeamExternalId`, and
   * without it the counterparty layer — their roster holes, the waiver wire
   * they would replace from, how they have historically paid for the position —
   * never runs. It is NOT `rosterId` and it is NOT `platformUserId`.
   */
  teamExternalId: string | null
  /** Team name where the league has one, else the AllFantasy account's name. */
  ownerName: string | null
  /** Other names this manager goes by (the manager's own name beside the team name), for matching a screenshot's label. */
  ownerHandles: string[]
  /** Manager avatar from `LeagueTeam`, so the picker can show whose roster it is. */
  avatarUrl: string | null
  /**
   * This manager's record in the league.
   *
   * ⚠ ZEROS ARE REAL AND MEAN 0-0-0, not "unknown" — `LeagueTeam` defaults them, and pre-season
   * every team genuinely is 0-0-0. A surface that hides a 0-0 record would hide the true state.
   */
  wins: number
  losses: number
  ties: number
  /** Latest stored season simulation, expressed as 0–100; null when unavailable or inapplicable. */
  playoffProbability: number | null
  /**
   * FAAB left to spend, when the league tracks it. Null means this league has no FAAB budget on
   * file — which the picker must render as "not available" rather than as $0 to offer.
   */
  faabRemaining: number | null
  /**
   * True only when `platformUserId` is an AllFantasy account id.
   *
   * ⚠ THIS IS THE WHOLE REACH QUESTION FOR A NATIVE PROPOSAL. `platformUserId`
   * holds an AF user id on native leagues and the SLEEPER user id on imported
   * ones, so on an imported league nobody here is reachable — a proposal would
   * be written to a row the counterparty can never open. False means "do not
   * offer to send them anything", not "this roster is unimportant".
   */
  canReceiveProposal: boolean
}

/**
 * The latest stored season simulation's playoff odds, keyed by team id (0–100), or null when the
 * league mode has none to show (guillotine, survivor) or the season is unknown.
 *
 * Two reads, in series because the second needs the first's week. Some deployments and isolated
 * route tests run with a reduced Prisma surface; missing simulation storage must reduce proposal
 * confidence, never take down the roster and partner picker — so every failure is an empty map.
 */
async function loadPlayoffProbabilities(
  leagueId: string,
  currentSeason: number | null,
  proposalMode: ProposalLeagueMode,
): Promise<Map<string, number> | null> {
  if (proposalMode === 'guillotine' || proposalMode === 'survivor' || !currentSeason) return null
  const simulationStore = (prisma as typeof prisma & {
    seasonSimulationResult?: typeof prisma.seasonSimulationResult
  }).seasonSimulationResult
  const latestSimulation = simulationStore
    ? await simulationStore.findFirst({
      where: { leagueId, season: currentSeason },
      orderBy: [{ weekOrPeriod: 'desc' }, { createdAt: 'desc' }],
      select: { weekOrPeriod: true, createdAt: true },
    })
      .catch(() => null)
    : null
  const simulationIsFresh = latestSimulation
    ? Date.now() - latestSimulation.createdAt.getTime() <= 10 * 24 * 60 * 60 * 1000
    : false
  const simulations = latestSimulation && simulationIsFresh && simulationStore
    ? await simulationStore.findMany({
          where: { leagueId, season: currentSeason, weekOrPeriod: latestSimulation.weekOrPeriod },
          select: { teamId: true, playoffProbability: true },
        })
        .catch(() => [])
    : []
  return new Map(simulations.map((row) => {
    const raw = Number(row.playoffProbability)
    return [String(row.teamId), raw <= 1 ? raw * 100 : raw] as const
  }))
}

/**
 * Every roster's tradeable player list, for the native trade-proposal UI. Gated by league
 * membership (not the narrower owner-only check on `/api/league/roster?userId=`) since roster
 * composition is not sensitive within a league — every member can already see opponents' lineups
 * on the Matchups tab.
 */
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ leagueId: string }> },
) {
  const session = (await getServerSession(authOptions as never)) as {
    user?: { id?: string; email?: string | null }
  } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId } = await ctx.params
  const gate = await assertLeagueMember(leagueId, userId)
  if (!gate.ok) return NextResponse.json({ error: 'Forbidden' }, { status: gate.status })

  // Reduced Prisma doubles used by isolated route tests may not expose these newer
  // delegates yet. That means "not confirmed" / "no history", never a request failure.
  const strategyStore = (prisma as typeof prisma & {
    tradeManagerStrategy?: typeof prisma.tradeManagerStrategy
  }).tradeManagerStrategy
  const tradeStore = (prisma as typeof prisma & {
    afLeagueTrade?: typeof prisma.afLeagueTrade
  }).afLeagueTrade

  /*
   * ── WAVE ONE: EVERY READ THAT NEEDS ONLY THE LEAGUE ID AND THE VIEWER ─────────────────────────
   *
   * ⚠ THESE WERE AWAITED ONE AFTER ANOTHER, AND NONE OF THEM READS ANOTHER'S ANSWER. The web
   * service and the database sit in different regions, so every serial round trip is paid in full;
   * on a 32-team league the route spent its first second queuing reads that could all be in flight
   * together. Each read keeps exactly the failure handling it had in series — a `.catch` where it had
   * one, a request failure where it had none — so the only thing that changed is when they start.
   */
  const [rosters, league, savedStrategy, teams, identityIds, historicalTrades, tradeDepth] =
    await Promise.all([
      prisma.roster.findMany({
        where: { leagueId },
        select: { id: true, platformUserId: true, managerUserId: true, playerData: true, faabRemaining: true, redraftRosterId: true },
      }),
      /*
       * The league's own season decides rookie-vs-future on every pick below.
       *
       * ⚠ `sport` IS SELECTED TOO, AND IT IS LOAD-BEARING. `SportsPlayer.externalId` is unique only
       * WITHIN a sport, and a bare Sleeper id collides across them — one measured id resolved to an
       * NFL receiver, an NBA guard and an NCAAB player. The resolver is scoped by this value.
       */
      prisma.league
        // `starters` is the league's own lineup, read by the partner ranking below.
        // `isDynasty` and `settings` (the provider's status) size and date the imported pick inventory.
        .findUnique({
          where: { id: leagueId },
          select: {
            name: true,
            season: true,
            // The provider's league status dates the next draft (`loadPickSlotProjection`).
            status: true,
            platformLeagueId: true,
            sport: true,
            platform: true,
            starters: true,
            isDynasty: true,
            leagueSize: true,
            settings: true,
            leagueType: true,
            leagueVariant: true,
            bestBallMode: true,
            guillotineMode: true,
            waiverBudget: true,
            playoffTeams: true,
            playoffStartWeek: true,
            // Native future picks are offered only where the validator would accept them.
            draftPickTrading: true,
          },
        })
        .catch(() => null),
      strategyStore
        ? getTradeManagerStrategy(leagueId, userId, { tradeManagerStrategy: strategyStore }).catch(() => null)
        : Promise.resolve(null),
      prisma.leagueTeam
        .findMany({
          where: { leagueId },
          select: {
            platformUserId: true, teamName: true, externalId: true,
            // The manager's own Sleeper name; the chips show the TEAM name. A DM screenshot uses this one.
            ownerName: true,
            // Already one query; these ride along rather than costing another.
            avatarUrl: true, wins: true, losses: true, ties: true,
            // The roster↔team join the imported pick inventory needs.
            id: true, claimedByUserId: true,
          },
        })
        .catch(() => []),
      // Which rosters are the viewer's own; see `viewerTeamRosterId` below.
      (async () => {
        const ids = new Set<string>([userId])
        const [claimed, profile] = await Promise.all([
          prisma.leagueTeam
            .findFirst({
              where: { leagueId, claimedByUserId: userId },
              select: { platformUserId: true },
            })
            .catch(() => null),
          prisma.userProfile
            .findUnique({ where: { userId }, select: { sleeperUserId: true } })
            .catch(() => null),
        ])
        if (claimed?.platformUserId) ids.add(claimed.platformUserId)
        if (profile?.sleeperUserId) ids.add(profile.sleeperUserId)
        return ids
      })(),
      tradeStore
        ? tradeStore.findMany({
          where: { leagueId },
          orderBy: { createdAt: 'desc' },
          take: 250,
          select: {
            proposerRosterId: true,
            receiverRosterId: true,
            status: true,
            metadata: true,
            items: { select: { itemType: true, fromRosterId: true, toRosterId: true } },
          },
        })
          .catch(() => [])
        : Promise.resolve([]),
      /*
       * Trade depth (AF Pro, lib/core-app/coreDepthAccess.ts). Read-only and fail-closed inside, so
       * starting it here rather than last changes nothing but the wait. See where it is applied.
       */
      resolveCoreDepth(userId, 'trade_depth', { email: session?.user?.email ?? null }),
    ])
  const currentSeason = Number(league?.season) || null
  const valueBook = valueBookFor(
    league?.settings,
    league?.leagueType ?? (league?.isDynasty ? 'dynasty' : null),
  )
  const managerStrategy: ProposalManagerStrategy = savedStrategy?.active ?? 'balanced'
  const proposalMode: ProposalLeagueMode = (() => {
    const type = `${league?.leagueType ?? ''} ${league?.leagueVariant ?? ''}`.toLowerCase()
    if (league?.guillotineMode || type.includes('guillotine')) return 'guillotine'
    if (type.includes('survivor')) return 'survivor'
    if (league?.bestBallMode || type.includes('best ball') || type.includes('best_ball')) return 'best_ball'
    if (type.includes('dynasty')) return 'dynasty'
    if (type.includes('keeper')) return 'keeper'
    if (type.includes('redraft') || !type.trim()) return 'redraft'
    return 'specialty'
  })()
  const settingsBag = (league?.settings && typeof league.settings === 'object' && !Array.isArray(league.settings))
    ? league.settings as Record<string, unknown>
    : {}
  const nestedSettings = settingsBag.settings && typeof settingsBag.settings === 'object' && !Array.isArray(settingsBag.settings)
    ? settingsBag.settings as Record<string, unknown>
    : settingsBag
  const rosterPositions = (Array.isArray(settingsBag.roster_positions)
    ? settingsBag.roster_positions
    : Array.isArray(nestedSettings.roster_positions)
      ? nestedSettings.roster_positions
      : []).map(String)
  const chartTeams = Number(league?.leagueSize) || 12
  const marketContext = marketContextFor(league?.settings, league?.leagueType ?? null, chartTeams)
  const chartIsDynasty = pricesOnDynastyChart(marketContext.variant)
  const largeLeagueRookiePicks = league?.sport === 'NFL' && chartIsDynasty && chartTeams > LARGE_LEAGUE_PICK_THRESHOLD
  const chartSettings = fantasyCalcSettingsForChart({
    chartIsDynasty,
    isSuperFlex: marketContext.variant.superflex,
    leagueSize: chartTeams,
    pprNfl: marketContext.scoring.format === 'ppr' ? 1 : marketContext.scoring.format === 'half_ppr' ? 0.5 : 0,
  })

  /*
   * Who among these rosters is an actual AllFantasy account, and what to call
   * them. Two lookups rather than one because the two facts come from different
   * places: reachability is an AppUser row, the NAME is the league's own team
   * name where it has one.
   */
  const platformIds = [...new Set(rosters.map((r) => r.platformUserId).filter(Boolean))]
  /*
   * ── WAVE TWO: READS THAT NEED THE ROSTERS OR THE LEAGUE, AND NOTHING ELSE ──────────────────────
   *
   * Same rule as wave one: independent, so in flight together, each with its own failure handling
   * unchanged. The imported pick inventory also needs the team list, which wave one already holds.
   */
  const settingsStatus = (() => {
    const s = league?.settings
    const v = s && typeof s === 'object' && !Array.isArray(s) ? (s as Record<string, unknown>).status : null
    return typeof v === 'string' ? v : null
  })()
  /*
   * 🛑 ONE RESOLVE FOR THE WHOLE LEAGUE, NOT ONE PER ROSTER. This call used to sit INSIDE the
   * per-roster map below, so a twelve-team league fired TWELVE concurrent `sportsPlayer`
   * findMany queries — each an IN-list of ~15 ids against a ~42,000-row table — to answer one
   * question. The resolver has always taken an array; nothing in it had to change.
   *
   * ⚠ DEDUPED ACROSS ROSTERS. The same id cannot appear on two rosters in a healthy league, but
   * a mid-trade snapshot can show one on both, and asking twice for the same player is the
   * habit this commit exists to remove.
   *
   * ⚠ THE MAP IS SHARED AND READ-ONLY. Every roster looks up its own ids and writes nothing
   * back, which is what makes one map safe for all of them.
   */
  const pirate = league != null && hasPirateSurface(league)
  const piratePresentation = league && isPirateLeague(league) && isNativePlatform(league.platform) ? await readPirateTradePresentation(leagueId, league).catch(() => null) : null
  const pirateRoster = (roster: (typeof rosters)[number]) => roster.redraftRosterId ? piratePresentation?.rosters.get(roster.redraftRosterId) : undefined
  const rosterPlayerIds = (roster: (typeof rosters)[number]) => {
    const canonical = pirateRoster(roster)
    return canonical ? [...canonical.keys()] : getRosterPlayerIds(roster.playerData)
  }
  const allRosterPlayerIds = [...new Set(rosters.flatMap(rosterPlayerIds))]
  const platform = String(league?.platform ?? 'sleeper').trim().toLowerCase()
  /*
   * A REDRAFT league trades only its current draft's picks (`redraftDraftPicks.ts`): the picker lists
   * every unmade pick in this season's draft for both sides, and no future pick at all.
   */
  const redraftLeague = Boolean(league) && isCurrentDraftPickLeague({ leagueType: league?.leagueType, isDynasty: league?.isDynasty })
  /*
   * A KEEPER league trades the same way (lib/league/keeper-policy.ts). A dynasty-family league keeps its
   * future inventory and ALSO lists its open draft's picks from the same book: once a rookie or startup
   * draft exists, its picks have left the future inventory, and they trade from the day it is created.
   */
  const listsOpenDraftPicks = redraftLeague || (Boolean(league) && isDynastyFamilyLeague({ leagueType: league?.leagueType, isDynasty: league?.isDynasty }))
  const [accounts, byeByTeam, importedPicks, nativePicks, resolvedForLeague, probabilityByTeam, redraftBook] = await Promise.all([
    prisma.appUser
      .findMany({
        where: { id: { in: platformIds } },
        select: { id: true, displayName: true, username: true },
      })
      .catch(() => []),
    /*
     * One derivation for the whole request. The bye is a property of the TEAM, so 32 rows answer
     * it for every player on every roster; doing it per player would be the same query 241 times.
     */
    resolveTeamByeWeeks(String(league?.sport ?? 'NFL'), league?.season),
    /*
     * 🛑 AN IMPORTED LEAGUE'S PICKS WERE NEVER LISTED. They live in `future_draft_picks`, not in
     * `Roster.playerData`, and on staging 2026-09-17 no league yielded a single pick from the JSON.
     * The loader reads them only for the providers whose pick trades are synced (Sleeper, MFL) — so
     * never for a native league, whose picks come from `loadNativeFuturePicks` below.
     */
    pirate ? Promise.resolve({ picksByRosterId: new Map<string, RosterFuturePick[]>(), coverage: 'none' as const }) : loadImportedFuturePicks({
      leagueId,
      platform: league?.platform,
      isDynasty: Boolean(league?.isDynasty),
      leagueSeason: currentSeason,
      status: settingsStatus,
      teams: teams.map((t) => ({
        id: t.id,
        externalId: String(t.externalId ?? ''),
        platformUserId: t.platformUserId ?? null,
        claimedByUserId: t.claimedByUserId ?? null,
        teamName: t.teamName ?? null,
      })),
      rosters,
    }).catch(() => ({ picksByRosterId: new Map<string, RosterFuturePick[]>(), coverage: 'none' as const })),
    /*
     * 🛑 A NATIVE DYNASTY LEAGUE HAD NO PICK TO OFFER. Its `playerData.draftPicks` holds the players
     * each team drafted, not pick objects, so `listProposablePicks` found nothing and a native team
     * could never trade a future pick. These are every team's own picks in the next three rookie
     * drafts, moved where a trade moved them — and unlike an import's, they ARE proposable: the
     * trade engine settles them (`transferNativeFuturePick`) and the next rookie draft honours them.
     */
    league &&
    isNativeFuturePickLeague({ platform: league.platform, leagueType: league.leagueType, isDynasty: league.isDynasty }) &&
    // A pick the validator would refuse (`PICK_TRADING_BLOCKED`) is not one to offer.
    isDraftPickTradingAllowed(league)
      ? loadNativeFuturePicks(leagueId).catch(() => null)
      : Promise.resolve(null),
    platform === 'sleeper'
      ? resolveSleeperRosterPlayers(allRosterPlayerIds, String(league?.sport ?? 'NFL'))
      // A native league (`manual`) has no provider column: its ids are Sleeper ids in NFL and our
      // player table's ids elsewhere (lib/player-identity/resolveNativeRosterPlayers.ts).
      : isNativePlatform(platform)
        ? resolveNativeRosterPlayers(allRosterPlayerIds, String(league?.sport ?? 'NFL'))
        : resolveProviderRosterPlayers(platform, allRosterPlayerIds, String(league?.sport ?? 'NFL')),
    loadPlayoffProbabilities(leagueId, currentSeason, proposalMode),
    league && listsOpenDraftPicks && isDraftPickTradingAllowed(league)
      ? loadRedraftPickBook(leagueId, undefined, league).catch(() => null)
      : Promise.resolve(null),
  ])
  const redraftPicksByRoster = new Map<string, RedraftDraftPick[]>()
  for (const p of redraftBook?.picks ?? []) {
    const list = redraftPicksByRoster.get(p.ownerRosterId) ?? []
    list.push(p)
    redraftPicksByRoster.set(p.ownerRosterId, list)
  }
  /** In a redraft league a pick for a later season is never offered: the engine refuses it. */
  const offerablePick = (p: { season: number | null }) =>
    !redraftLeague || p.season == null || currentSeason == null || p.season <= currentSeason
  const accountById = new Map(accounts.map((a) => [a.id, a]))
  const namedTeams = teams.filter(
    (t) => typeof t.platformUserId === 'string' && t.platformUserId.length > 0,
  )
  const teamNameByPlatformId = new Map(
    namedTeams.map((t) => [String(t.platformUserId), t.teamName]),
  )
  const managerNameByPlatformId = new Map(
    namedTeams.map((t) => [String(t.platformUserId), t.ownerName ?? null]),
  )
  const externalIdByPlatformId = new Map(
    namedTeams.map((t) => [String(t.platformUserId), String(t.externalId)]),
  )
  /** Manager identity and record, keyed the same way the name and external id already are. */
  const teamMetaByPlatformId = new Map(
    namedTeams.map((t) => [
      String(t.platformUserId),
      { avatarUrl: t.avatarUrl ?? null, wins: t.wins ?? 0, losses: t.losses ?? 0, ties: t.ties ?? 0 },
    ]),
  )

  const teamByExternalId = new Map(teams.map(team => [String(team.externalId), team]))
  const nativePicksByRoster = new Map<string, InventoryPick[]>()
  for (const p of nativePicks?.picks ?? []) {
    const list = nativePicksByRoster.get(p.ownerTeamId) ?? []
    list.push(p)
    nativePicksByRoster.set(p.ownerTeamId, list)
  }
  const teamNameByRosterId = new Map(
    rosters.map((r) => [r.id, teamNameByPlatformId.get(String(r.platformUserId)) ?? null]),
  )

  // Picks are priced below, from the same chart read that supplies the players.
  const itemTypeFor = (season: number | null) =>
    currentSeason != null && season != null && season > currentSeason
      ? ('future_pick' as const)
      : ('rookie_pick' as const)

  /*
   * Teams Chimmy runs and takes offers for (lib/league-trade-engine/chimmyActor.ts): they have no
   * account, so the account check below would hide them, but Chimmy answers offers made to them on the
   * hourly run. A team whose commissioner switched its trades off stays unreachable.
   */
  const presentationSport = String(league?.sport ?? 'NFL')
  const [chimmyTeams, playerPresentation] = await Promise.all([
    chimmyTradeTeams(leagueId).catch(() => new Map<string, unknown>()),
    loadWaiverPoolEnrichment(presentationSport, [...resolvedForLeague].map(([id, player]) => ({
      player_id: id,
      full_name: player.name,
      position: player.position ?? '',
      team: player.team,
      team_abbreviation: null,
      image_url: player.imageUrl,
      rollingInsightsId: 'rollingInsightsId' in player ? player.rollingInsightsId : null,
    }))).catch(() => null),
  ])
  const result: TradeableRoster[] = await Promise.all(
    rosters.map(async (r) => {
      const playerIds = rosterPlayerIds(r)
      const piratePlayers = pirateRoster(r)
      const slotOf = rosterSlotReader(r.playerData)
      let players: TradeableRosterPlayer[] = playerIds.map((id) => ({
        id, name: id, position: null, team: null, imageUrl: null, byeWeek: null,
        injuryStatus: null, value: null, weeklyProjection: null, unpricedReason: null,
      }))
      /*
       * 🛑 THE SAME RULE AS THE MATERIALIZER, AND NOW THE SAME IMPLEMENTATION. This block used to
       * call `getNormalizedPlayerData({ surface: 'roster', … })` and fall back to `name: id`. That
       * source returns ZERO rows — measured for every call shape — so every player on an imported
       * roster arrived here named by their Sleeper id, with no position, team or image.
       *
       * ⚠ AND REPAIRING THE DATABASE DID NOT FIX IT, WHICH IS HOW THE SECOND COPY WAS FOUND. The
       * 58,559-row repair corrected `RedraftRosterPlayer`, which is what the trade VERDICT reads;
       * this route reads `Roster.playerData` and resolved it separately, so the picker went on
       * showing "11619" while pricing worked. One rule written twice, fixed once.
       */
      const resolved = resolvedForLeague
      players = playerIds.map((id) => {
        const hit = resolved.get(id)
        const piratePlayer = piratePlayers?.get(id)
        const display = playerPresentation?.get(id)
        const seasonStatsSummary = formatStoredPlayerSeasonStats(presentationSport, display?.sportsPlayerRecord?.stats)
        return {
          id,
          // Absent stays absent: the picker renders "unknown" differently from a value, and an id
          // masquerading as a name is exactly the bug this replaced.
          name: piratePlayer?.name ?? hit?.name ?? id,
          position: piratePlayer?.position ?? hit?.position ?? null,
          team: piratePlayer?.team ?? hit?.team ?? null,
          ...(piratePlayer ? { pirate: piratePlayer } : {}),
          imageUrl: display?.metadata.headshotUrl ?? hit?.imageUrl ?? null,
          ...(display?.metadata.teamLogoUrl ? { teamLogoUrl: display.metadata.teamLogoUrl } : {}),
          ...(seasonStatsSummary.length ? { seasonStatsSummary } : {}),
          /*
           * DERIVED FROM THE SCHEDULE, not read from a column — there is no bye-week column
           * anywhere that holds data. A team with an incomplete schedule yields null rather than a
           * guess, so blank still means "we do not know" and never "week 0".
           */
          byeWeek: byeForTeam(byeByTeam, hit?.team),
          injuryStatus: null,
          slot: slotOf(id, isCollegeProspect(hit?.sport, league?.sport)),
          weeklyProjection: null,
        stock: null,
        stockDelta: null,
          // Filled in one batch below — see the value pass.
          value: null,
          unpricedReason: null,
        }
      })
      const account = accountById.get(r.platformUserId)
      const teamId = rosterSourceTeamId(r.playerData)
      const meta = (teamId ? teamByExternalId.get(teamId) : undefined) ?? teamMetaByPlatformId.get(String(r.platformUserId))
      return {
        rosterId: r.id,
        platformUserId: r.platformUserId,
        avatarUrl: meta?.avatarUrl ?? null,
        wins: meta?.wins ?? 0,
        losses: meta?.losses ?? 0,
        ties: meta?.ties ?? 0,
        playoffProbability: null,
        faabRemaining: r.faabRemaining ?? null,
        players,
        picks: pirate ? [] : [
          ...listProposablePicks(r.playerData).filter(offerablePick).map((p): TradeableRosterPick => ({
            ...p,
            itemType: itemTypeFor(p.season),
            unpricedReason: p.round != null && Number.isFinite(p.round) ? null : pickUnpricedReason(),
            value: null,
          })),
          ...(importedPicks.picksByRosterId.get(r.id) ?? []).filter(offerablePick).map(
            (p: RosterFuturePick): TradeableRosterPick => ({
              pickId: inventoryPickId(p),
              season: p.season,
              round: p.round,
              label: `${p.season} ${roundOrdinal(p.round)}${p.fromTeamName ? ` (${p.fromTeamName})` : ''}`,
              itemType: itemTypeFor(p.season),
              value: null,
              unpricedReason: null,
              proposable: false,
              fromTeam: p.fromTeamName,
              originalRosterId: p.originalTeamId,
            }),
          ),
          ...(nativePicksByRoster.get(r.id) ?? []).map((p): TradeableRosterPick => {
            const fromTeam =
              p.originalTeamId === r.id ? null : teamNameByRosterId.get(p.originalTeamId) ?? 'another team'
            return {
              pickId: inventoryPickId(p),
              season: p.season,
              round: p.round,
              label: `${p.season} ${roundOrdinal(p.round)}${fromTeam ? ` (${fromTeam})` : ''}`,
              itemType: itemTypeFor(p.season),
              value: null,
              unpricedReason: null,
              proposable: true,
              fromTeam,
              originalRosterId: p.originalTeamId,
            }
          }),
          ...(redraftPicksByRoster.get(r.id) ?? []).map((p): TradeableRosterPick => {
            const fromTeam = p.originalRosterId === r.id ? null : p.originalOwnerName || 'another team'
            return {
              pickId: p.pickId,
              season: p.season,
              round: p.round,
              label: `${p.season ?? ''} Round ${p.round}, Pick ${p.slot}${fromTeam ? ` (${fromTeam})` : ''}`.trim(),
              itemType: 'rookie_pick',
              value: null,
              unpricedReason: null,
              proposable: true,
              fromTeam,
            }
          }),
        ],
        teamExternalId: teamId && teamByExternalId.has(teamId) ? teamId : externalIdByPlatformId.get(r.platformUserId) ?? null,
        ownerName: chimmyTeams.has(r.id)
          ? `${teamNameByPlatformId.get(r.platformUserId) || account?.displayName || account?.username || 'Team'} (Chimmy)`
          : teamNameByPlatformId.get(r.platformUserId) ||
            account?.displayName ||
            account?.username ||
            null,
        ownerHandles: rosterManagerHandles(r.playerData, [managerNameByPlatformId.get(String(r.platformUserId)), account?.username]),
        canReceiveProposal: Boolean(account) || chimmyTeams.has(r.id),
      }
    }),
  )

  /*
   * ⚠ TWO DIFFERENT QUESTIONS, AND ANSWERING BOTH WITH ONE FIELD IS A BUG.
   *
   * `viewerRosterId` — CAN I PROPOSE FROM THIS ROSTER. `createAfLeagueTrade`
   * throws unless `proposer.platformUserId` equals the proposing user id, so
   * this uses that exact equality and nothing looser. Anything looser lights up
   * a Propose button the write then refuses.
   *
   * `viewerTeamRosterId` — WHICH TEAM IS MINE ON SCREEN. On an imported league
   * `Roster.platformUserId` holds the SLEEPER user id, so the strict predicate
   * above is null for every imported league in the product. A UI that filtered
   * "everyone but me" by it filtered nothing, and offered the manager their own
   * team as a trade partner. This resolves identity the way the rest of the
   * league surfaces do — claimed LeagueTeam first, then the linked Sleeper id.
   *
   * They are deliberately separate fields. Collapsing them either breaks the
   * counterparty list on imports or breaks the propose gate on natives.
   */
  const coOwnerRosterId = await acceptedCoOwnerRosterId(leagueId, userId)
  const viewerRosterId = rosters.find((r) => isRosterManagedBy(r, userId) || r.id === coOwnerRosterId) ?? null

  // `identityIds` (claimed team + linked Sleeper id) was read in wave one.
  const viewerTeamRosterId =
    viewerRosterId?.id ?? rosters.find((r) => identityIds.has(r.platformUserId))?.id ?? null

  /*
   * The league's trade history, for the partner ranking below. Needs only the viewer and the team
   * ids, both in hand now, so it runs WHILE the value pass is in flight rather than after it.
   *
   * ⚠ THE FAILURE SEMANTICS ARE THE ONES IT HAD INSIDE THE RANKING'S `try`, ON PURPOSE. A rejected
   * read is `null` history (its own `.catch`), but anything that throws around the call — the loader
   * not returning a promise at all — rejects `historyRead`, and awaiting it inside that `try` costs
   * the ranking exactly as it always did. The no-op handler only stops Node reporting the rejection
   * as unhandled while the value pass runs; the `await` below still sees it.
   */
  const historyRead = viewerTeamRosterId
    ? (async () =>
        loadLeagueTradeHistory({
          leagueId,
          viewerRosterId: viewerTeamRosterId,
          isNative: resolveWriteAuthority({ platform: league?.platform, settings: league?.settings ?? null }) === 'NATIVE',
          teams: result.flatMap((r) =>
            r.teamExternalId ? [{ externalId: r.teamExternalId, rosterId: r.rosterId }] : [],
          ),
        }).catch(() => null))()
    : Promise.resolve(null)
  historyRead.catch(() => undefined)

  const rosterIds = [...new Set(result.flatMap((r) => r.players.map((p) => p.id)).filter(Boolean))]
  const stockIds = league?.sport === 'NFL' && platform === 'sleeper' ? rosterIds.filter(id => resolvedForLeague.has(id)) : []
  const [stock, form, metrics, loadedMarketRows, pickSlots] = await Promise.all([
    stockIds.length ? resolvePlayerStock(stockIds, { format: valueBook.format, qbFormat: valueBook.qbFormat }).catch(() => new Map()) : new Map(),
    // Outside the NFL the arrow is recent FORM under this league's scoring (no market history exists there).
    league?.sport !== 'NFL' && rosterIds.length
      ? resolvePlayerForm({ sport: String(league?.sport ?? ''), platform, leagueType: league?.leagueType, leagueVariant: league?.leagueVariant, settings: league?.settings ?? null, rosterIds }).catch(() => new Map())
      : new Map(),
    rosterIds.length ? readAfIntelligenceAccess(userId).then((a) => loadLeaguePlayerMetrics({ leagueId, rosterIds, limit: rosterIds.length, afIntelligence: a.unlocked })).catch(() => null) : null,
    league?.sport === 'NFL' ? (largeLeagueRookiePicks
      ? readFantasyCalcValuesFromDb(chartSettings, { allowStale: false }).then(row => row.players)
      : getFantasyCalcValuesDbFirst(chartSettings, { maxStaleMs: FANTASYCALC_CHART_MAX_AGE_MS })).catch(() => null) : null,
    // Where each team's next-draft picks are projected to land: the read the grade itself makes.
    league?.sport === 'NFL' && chartIsDynasty && league.season
      ? (async () => loadPickSlotProjection({ leagueId, settings: league.settings, season: league.season, status: league.status }))().catch(() => null)
      : null,
  ])
  const projectionWeek = metrics?.week != null ? { week: metrics.week, season: metrics.season } : null
  const metricByRosterId = new Map(metrics?.rows.map(row => [row.rosterPlayerId, row]))
  const marketRows = loadedMarketRows ?? []
  // A player AllFantasy has too few recent trades for shows the chart price his grade will use.
  const chartPrice = baseChartLookup(marketRows)
  const pickPreviewBook: TradePickPreviewBook = { leagueId, values: {} }
  const requestedPicks = new Map<string, { year: number; round: number; originalRosterId?: string }>()
  const rememberPick = (year: number, round: number, originalRosterId?: string) => {
    if (Number.isInteger(year) && Number.isInteger(round) && round > 0) {
      requestedPicks.set(pickPreviewKey(year, round, originalRosterId), { year, round, ...(originalRosterId ? { originalRosterId } : {}) })
    }
  }
  const calendarYear = new Date().getFullYear()
  // Cover the manual pick fields as well as the league's owned pick inventory.
  for (let year = calendarYear; year <= calendarYear + 5; year++) {
    for (let round = 1; round <= 10; round++) rememberPick(year, round)
  }
  for (const roster of result) {
    for (const pick of roster.picks) {
      if (pick.round == null) continue
      rememberPick(pick.season ?? calendarYear, pick.round)
      // The next draft's picks follow their team's projected finish, in this list as in the grade.
      if (pick.originalRosterId && pick.season === pickSlots?.draftYear) rememberPick(pick.season, pick.round, pick.originalRosterId)
    }
  }
  const pickPricing = {
    fcPlayers: marketRows,
    nflCtx: { asOfDate: new Date().toISOString().slice(0, 10),
      isSuperFlex: chartSettings.numQbs === 2, numTeams: chartTeams, fantasyCalcPlayers: marketRows,
      largeLeagueRookiePicks },
    pickSlots,
  }
  // The pricer's own reason for a pick it refuses (no market in this format), so the preview does not
  // call a pick with no market "could not be loaded".
  const pickRefusals = new Map<string, UnpricedReason>()
  // Outside the NFL nothing prices a pick — the chart is the NFL's — so the preview refuses it with the
  // sport's reason, as the analysis does (`resolveAssets`), rather than quoting a football price.
  const leagueSportForPicks = String(league?.sport ?? 'NFL')
  const pickSportRefusal = sportHasPickMarket(leagueSportForPicks) ? null : noSportPickMarketUnpricedReason(leagueSportForPicks)
  await Promise.all([...requestedPicks].map(async ([key, pick]) => {
    if (pickSportRefusal) {
      pickPreviewBook.values[key] = null
      pickRefusals.set(key, pickSportRefusal)
      return
    }
    const resolved = loadedMarketRows == null ? null
      : await priceLeagueTradePick(pick, pickPricing).catch(() => null)
    pickPreviewBook.values[key] = resolved && !resolved.priced.unpriced
      ? resolved.priced.assetValue.marketValue : null
    if (resolved?.priced.unpriced && resolved.priced.unpricedReason) pickRefusals.set(key, resolved.priced.unpricedReason)
  }))
  for (const roster of result) {
    for (const pick of roster.picks) {
      const teamKey = pickPreviewKey(pick.season ?? calendarYear, pick.round ?? 0, pick.originalRosterId)
      const key = teamKey in pickPreviewBook.values ? teamKey : pickPreviewKey(pick.season ?? calendarYear, pick.round ?? 0)
      pick.value = pick.round != null ? pickPreviewBook.values[key] ?? null : null
      if (pick.value == null && !pick.unpricedReason) {
        pick.unpricedReason = (pick.round != null ? pickRefusals.get(key) : undefined)
          ?? { code: 'priced_on_analysis', label: 'Pick values could not be loaded. Analyze to retry.' }
      }
    }
  }

  const sport = String(league?.sport ?? 'NFL')
  for (const roster of result) {
    for (const player of roster.players) {
      const trend = stock.get(player.id)
      if (trend) {
        player.stock = trend.direction
        player.stockDelta = trend.trend30d
        player.stockBasis = 'market'
      } else {
        const f = form.get(player.id)
        if (f) {
          player.stock = f.direction
          player.stockDelta = null
          player.stockBasis = 'form'
          player.stockForm = { recentPerGame: f.recentPerGame, earlierPerGame: f.earlierPerGame, games: f.recentGames }
        }
      }
      const row = metricByRosterId.get(player.id)
      const quote = resolvedForLeague.has(player.id) ? metrics?.rosterTradeQuotes?.[player.id] : undefined
      const chartValue = resolvedForLeague.has(player.id) && !quote?.reason
        ? chartPrice(quote?.sleeperId ?? (platform === 'sleeper' ? player.id : null), player.position) : null
      player.value = row?.dynastyTradeValue ?? row?.tradeValue ?? quote?.value ?? chartValue
      player.weeklyProjection = metrics?.unit === 'fantasy points' ? row?.weekly ?? null : null
      if (player.weeklyProjection != null) player.afProjection = player.weeklyProjection
      player.unpricedReason = player.value == null
        ? quote?.reason ?? playerUnpricedReason({ identified: resolvedForLeague.has(player.id), position: player.position, sport,
            marketLoaded: Boolean(metrics?.rows.length), leagueDerived: true })
        : null
    }
  }

  // Read in wave two; null where the league mode has no playoff odds to show.
  if (probabilityByTeam) {
    for (const roster of result) {
      const probability = probabilityByTeam.get(String(roster.teamExternalId ?? ''))
        ?? probabilityByTeam.get(roster.rosterId)
      roster.playoffProbability = probability != null && Number.isFinite(probability) ? probability : null
    }
  }

  /*
   * ── WHO TO TRADE WITH (item #8) ────────────────────────────────────────────────────────────
   *
   * Ranked HERE because every input is already in hand — every roster, priced — except the
   * league's lineup (selected above) and its trade history (one light read). No provider is
   * called; the finder that did lives on /af-legacy and fetches Sleeper live.
   *
   * ⚠ FAILURE-CONTAINED. This route's job is the rosters. A ranking that throws costs the ranking
   * (`null`, which the screen reads as "not available") and never the builder.
   *
   * ⚠ ABSENT WITHOUT A VIEWER TEAM. Ranking "partners" for someone who is not in the league would
   * rank everyone, including the team being looked at.
   */
  let partnerRanking: PartnerRanking | null = null
  if (viewerTeamRosterId) {
    try {
      // Started beside the value pass above; see `historyRead`.
      const history = await historyRead
      partnerRanking = rankTradePartners({
        viewerRosterId: viewerTeamRosterId,
        rosters: result.map((r) => ({
          rosterId: r.rosterId,
          ownerName: r.ownerName,
          players: r.players.map((p) => ({ id: p.id, name: p.name, position: p.position, value: p.value })),
          picks: r.picks.map((p) => ({ pickId: p.pickId, label: p.label, value: p.value })),
        })),
        starterSlots: league?.starters ?? null,
        history,
      })
    } catch {
      partnerRanking = null
    }
  }

  /*
   * 🛑 THE GRADE ON A SUGGESTED DEAL (2026-09-27). The finder called a package "fair" on its own
   * roster-value gap (`percentApart`) — and the same deal, loaded into the builder, could grade
   * "Major overpay" (2026-09-25 field test: picks 515 vs 4,818). Each shown suggestion is now graded
   * HERE by the one grader, with exactly the inputs the builder sends for it (`toInput` in
   * TradeCenter.tsx: `{ playerId, name }`, `{ year, round, label }`), on the viewer's side — so the
   * card and the builder read one letter.
   *
   * ⚠ BOUNDED to the cards the screen shows, and FAILURE-CONTAINED like the ranking: a grader that
   * cannot load costs the letter, never the rosters.
   */
  /* One league grader per request, shared by the partner ranking and the composer's packages. */
  let graderPromise: ReturnType<typeof createLeagueTradeGrader> | null = null
  const leagueGrader = () => (graderPromise ??= createLeagueTradeGrader({ leagueId, userId }).catch(() => null))

  if (partnerRanking) {
    try {
      const grader = await leagueGrader()
      await gradePartnerSuggestions({
        ranking: partnerRanking,
        picks: new Map(result.flatMap((r) => r.picks.map((p) => [p.pickId, p] as const))),
        // The viewer's side, roster need included — the same call the builder's verdict makes.
        grade: (give, get) => gradeDeal(grader, { give, get, viewerSide: true }),
        limit: GRADED_PARTNER_SUGGESTIONS,
      })
    } catch {
      /* The ranking stands without letters. */
    }
  }

  /*
   * ── THE REBUILD PLAN (owner decision 2026-11-06, lib/trade-intel/rebuildAdvisor.ts) ────────────
   *
   * The healthy alternative to tanking: for a viewer out of the race, or one who saved "rebuild" as
   * their strategy, in a dynasty or keeper league — what to sell and to whom, what to keep, what to
   * ask contenders for. Built from the rosters already priced above; its packages are graded by the
   * same grader as the partner suggestions. AF Pro, withheld at the response like them (`depthOpen`).
   * Failure-contained: a plan that throws costs the plan, never the builder.
   */
  let rebuildPlan: RebuildPlan | null = null
  if (viewerTeamRosterId) {
    try {
      rebuildPlan = await loadRebuildPlan({
        viewerRosterId: viewerTeamRosterId,
        rosters: result,
        leagueMode: proposalMode,
        settings: league?.settings ?? null,
        starterSlots: league?.starters ?? null,
        savedStrategy: savedStrategy?.active ?? null,
        qbFormat: valueBook.qbFormat,
      })
      if (rebuildPlan && rebuildPlan.packages.length > 0 && tradeDepth.unlocked) {
        const grader = await leagueGrader()
        await gradeRebuildPackages(
          rebuildPlan,
          new Map(result.flatMap((r) => r.picks.map((p) => [p.pickId, p] as const))),
          (give, get) => gradeDeal(grader, { give, get, viewerSide: true }),
        )
      }
    } catch {
      rebuildPlan = null
    }
  }

  // `historicalTrades` was read in wave one.
  const partnerBehavior = derivePartnerBehaviorProfiles(historicalTrades, result.map((roster) => roster.rosterId))
  const rawSuggestions = generateTradePartnerSuggestions({
    viewerRosterId: viewerTeamRosterId,
    rosters: result,
    rosterPositions,
    faabBudget: league?.waiverBudget ?? null,
    leagueMode: proposalMode,
    managerStrategy,
    partnerBehavior,
  })
  const simulatedSuggestions = enrichProposalSimulations({
    suggestions: rawSuggestions,
    rosters: result,
    viewerRosterId: viewerTeamRosterId,
    leagueMode: proposalMode,
    weeksRemaining: Math.max(1, Number(league?.playoffStartWeek ?? 14) - Number(projectionWeek?.week ?? 1)),
    playoffTeams: Math.max(2, Number(league?.playoffTeams ?? Math.min(6, rosters.length))),
  })
  const rawMultiTeamSuggestions = generateMultiTeamTradeSuggestions({
    viewerRosterId: viewerTeamRosterId,
    rosters: result,
    rosterPositions,
  })
  const simulatedMultiTeamSuggestions = enrichMultiTeamProposalSimulations({
    suggestions: rawMultiTeamSuggestions,
    rosters: result,
    viewerRosterId: viewerTeamRosterId,
    leagueMode: proposalMode,
    weeksRemaining: Math.max(1, Number(league?.playoffStartWeek ?? 14) - Number(projectionWeek?.week ?? 1)),
    playoffTeams: Math.max(2, Number(league?.playoffTeams ?? Math.min(6, rosters.length))),
  })
  const rosterById = new Map(result.map((roster) => [roster.rosterId, roster]))
  const toTradeAsset = (asset: SuggestedTradeAsset, fromRosterId: string, toRosterId: string): TradeAssetInput => ({
    itemType: asset.itemType,
    itemReference: asset.kind === 'faab' ? null : asset.id,
    fromRosterId,
    toRosterId,
    faabAmount: asset.kind === 'faab' ? asset.amount : null,
  })
  const toEvidence = (asset: SuggestedTradeAsset, fromRosterId: string, toRosterId: string): VerifiedProposalAssetEvidence => ({
    itemType: asset.itemType,
    itemReference: asset.kind === 'faab' ? null : asset.id,
    fromRosterId,
    toRosterId,
    faabAmount: asset.kind === 'faab' ? asset.amount : null,
    name: asset.name,
    value: asset.value,
    weeklyProjection: asset.kind === 'player'
      ? rosterById.get(fromRosterId)?.players.find((player) => player.id === asset.id)?.weeklyProjection ?? null
      : null,
  })
  const evidenceCapturedAt = new Date().toISOString()
  const suggestions = await Promise.all(simulatedSuggestions.map(async (suggestion) => ({
    ...suggestion,
    packages: await Promise.all(suggestion.packages.map(async (proposal) => {
      const tradeAssets = [
        ...proposal.send.map((asset) => toTradeAsset(asset, viewerTeamRosterId ?? '', suggestion.rosterId)),
        ...proposal.receive.map((asset) => toTradeAsset(asset, suggestion.rosterId, viewerTeamRosterId ?? '')),
      ]
      const evidenceAssets = [
        ...proposal.send.map((asset) => toEvidence(asset, viewerTeamRosterId ?? '', suggestion.rosterId)),
        ...proposal.receive.map((asset) => toEvidence(asset, suggestion.rosterId, viewerTeamRosterId ?? '')),
      ]
      const decisionEvidenceToken = viewerTeamRosterId && proposal.simulation?.available
        ? await signProposalEvidenceToken({
            leagueId,
            proposerRosterId: viewerTeamRosterId,
            tradeAssets,
            assets: evidenceAssets,
            managerStrategy,
            simulation: proposal.simulation,
            modelVersion: 'league-proposal-v3',
            valueSource: `AllFantasy · ${describeValueBook(valueBook)}`,
            projectionSource: projectionWeek ? `AllFantasy league projection · ${projectionWeek.season} week ${projectionWeek.week}` : 'projection feed unavailable',
            capturedAt: evidenceCapturedAt,
          })
        : null
      return { ...proposal, decisionEvidenceToken }
    })),
  })))
  const multiTeamSuggestions = await Promise.all(simulatedMultiTeamSuggestions.map(async (proposal) => {
    const tradeAssets = proposal.legs.map((leg) => toTradeAsset(leg.asset, leg.fromRosterId, leg.toRosterId))
    const evidenceAssets = proposal.legs.map((leg) => toEvidence(leg.asset, leg.fromRosterId, leg.toRosterId))
    const decisionEvidenceToken = viewerTeamRosterId && proposal.simulation?.available
      ? await signProposalEvidenceToken({
          leagueId,
          proposerRosterId: viewerTeamRosterId,
          tradeAssets,
          assets: evidenceAssets,
          managerStrategy,
          simulation: proposal.simulation,
          modelVersion: 'league-proposal-v3',
          valueSource: `AllFantasy · ${describeValueBook(valueBook)}`,
          projectionSource: projectionWeek ? `AllFantasy league projection · ${projectionWeek.season} week ${projectionWeek.week}` : 'projection feed unavailable',
          capturedAt: evidenceCapturedAt,
        })
      : null
    return { ...proposal, decisionEvidenceToken }
  }))
  const hasPairedOutcomeSimulation = hasPairedProposalSimulation({ suggestions, multiTeamSuggestions })
  const hasLeagueRosterContext = Boolean(league && (rosterPositions.length > 0 || (Array.isArray(league.starters) && league.starters.length > 0)))
  const hasPricedSuggestion = suggestions.some((suggestion) => suggestion.packages.some((proposal) => {
    const assets = [...proposal.send, ...proposal.receive]
    return assets.length > 0 && assets.every((asset) => asset.kind === 'faab' || (asset.value != null && asset.value > 0))
  }))
  const hasProjectedSuggestion = suggestions.some((suggestion) => suggestion.packages.some((proposal) => {
    const playerAssets = [...proposal.send, ...proposal.receive].filter((asset) => asset.kind === 'player')
    return playerAssets.every((asset) => rosterById.get(
      proposal.send.includes(asset) ? viewerTeamRosterId ?? '' : suggestion.rosterId,
    )?.players.find((player) => player.id === asset.id)?.weeklyProjection != null)
  }))
  const contextualGradeComplete = Boolean(
    savedStrategy && hasPairedOutcomeSimulation && hasLeagueRosterContext && hasPricedSuggestion && hasProjectedSuggestion,
  )

  /*
   * Trade depth (AF Pro, lib/core-app/coreDepthAccess.ts): who to trade with and the suggested
   * packages. The rosters are the builder and stay free. Withheld at the response, not skipped
   * upstream, because `tradeContext` below is derived from the suggestions and the propose
   * panel reads it — skipping them would change what that context says, not just what is sent.
   * (`tradeDepth` itself was resolved in wave one.)
   */
  const depthOpen = tradeDepth.unlocked
  /*
   * The commissioner's "trade advice" switch (lib/league/chimmyHelperSwitches.ts). Off withholds
   * Chimmy's partners, packages and plan, the same way a locked depth does. The rosters, the builder
   * and the grade on a deal the manager composes (`/trades/grade-preview`) are league features and stay.
   */
  const chimmyTradeHelp = await isChimmyHelperOnForLeague(leagueId, 'trade')
  const adviceOpen = depthOpen && chimmyTradeHelp && !piratePresentation?.protectedOnly && !piratePresentation?.disabled

  /*
   * 🛑 THE GRADE ON THE COMPOSER'S PACKAGES (2026-09-28, lib/league-trade-engine/proposalPackageGrades.ts).
   * The "Propose a Trade" composer showed each package as "N% value match" — `fairness`, this route's
   * own value gap. The packages it can show are now graded by the one grader, on the viewer's side,
   * with the inputs the builder would send. Only when the suggestions are actually sent (`depthOpen`),
   * bounded to GRADED_COMPOSER_PACKAGES, and failure-contained: no grader, no letters, same response.
   */
  if (adviceOpen && suggestions.length > 0) {
    try {
      const grader = await leagueGrader()
      await gradeProposalPackages({
        suggestions,
        picks: new Map(result.flatMap((r) => r.picks.map((p) => [p.pickId, p] as const))),
        grade: (give, get) => gradeDeal(grader, { give, get, viewerSide: true }),
        limit: GRADED_COMPOSER_PACKAGES,
      })
    } catch {
      /* The packages stand without letters. */
    }
  }

  return await afJson(userId, {
    rosters: result,
    ...(pirate ? { pirateTrade: {
      keeper: league?.leagueType === 'keeper',
      protectedOnly: piratePresentation?.protectedOnly ?? false,
      disabled: piratePresentation?.disabled ?? readPirateRules(league?.settings).tradePolicy === 'disabled',
    } } : {}),
    viewerRosterId: viewerRosterId?.id ?? null,
    viewerTeamRosterId,
    partnerRanking: adviceOpen ? partnerRanking : null,
    // The plan when the viewer has AF Pro; otherwise only that one exists, so the screen can say so.
    rebuildPlan: adviceOpen ? rebuildPlan : null,
    rebuildPlanLocked: chimmyTradeHelp && !depthOpen && rebuildPlan != null,
    suggestions: adviceOpen ? suggestions : [],
    multiTeamSuggestions: adviceOpen ? multiTeamSuggestions : [],
    /** False when the commissioner turned Chimmy's trade advice off; the composer says so in one line. */
    chimmyTradeHelp,
    depth: tradeDepth,
    tradeContext: {
      valueBook: describeValueBook(valueBook),
      proposalModel: proposalMode.replace(/_/g, ' '),
      managerStrategy,
      strategyConfirmed: Boolean(savedStrategy),
      rosterPositions,
      faabBudget: league?.waiverBudget ?? null,
      contextualGradeComplete,
      missing: [
        ...(!hasLeagueRosterContext ? ['league roster settings'] : []),
        ...(!hasPricedSuggestion ? ['as-of asset values'] : []),
        ...(!hasProjectedSuggestion ? ['as-of player projections'] : []),
        ...(!hasPairedOutcomeSimulation ? ['paired before/after outcome simulation'] : []),
        ...(!savedStrategy ? ['manager strategy confirmation'] : []),
      ],
    },
    /*
     * How complete the imported pick lists are: `complete`, `traded_only` (the league's rookie-draft
     * size is unknown, so only picks that changed hands are listed) or `none`. The picker says so
     * rather than letting a short list read as a team with no picks.
     */
    pickCoverage: nativePicks || (redraftBook && !redraftBook.closed) ? 'complete' : importedPicks.coverage,
    /*
     * What the picker may offer. In a redraft league only this season's draft trades: future picks
     * are hidden and the hand-entry year is pinned, with the reason said on screen.
     */
    pickPolicy: pirate
      ? { mode: 'redraft_current_draft' as const, season: currentSeason, futurePicksAllowed: false, futurePicksReason: null, draftClosedReason: PIRATE_PICKS_DRAFT_ROOM_ONLY }
      : redraftLeague
      ? {
          mode: 'redraft_current_draft' as const,
          season: redraftBook?.season ?? currentSeason,
          futurePicksAllowed: false,
          futurePicksReason: futurePicksReasonFor({ leagueType: league?.leagueType }),
          draftClosedReason:
            league && !isDraftPickTradingAllowed(league)
              ? 'Draft pick trading is turned off in this league’s settings.'
              : redraftBook?.closedReason ?? null,
        }
      : { mode: 'standard' as const, season: currentSeason, futurePicksAllowed: true, futurePicksReason: null, draftClosedReason: null },
    pickPreviewBook,
  });
}
