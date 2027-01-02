import { ANNUAL_C2C_DRAFT, annualC2CDraftSeason } from './annualC2CDraft'
import { contractedRosterIds, finalizeDynastyContraction, forfeitGhostRounds, ghostSlotsForDraft, pendingContraction, readDynastyContractions, withGhostSlots } from '@/lib/redraft/offseason/dynastyContraction'
import { readDynastyExpansion, withExpansionFirst } from '@/lib/redraft/offseason/dynastyExpansion'
import { isC2CVariant } from '@/lib/c2c/campusLineup'
import { getC2CConfig } from '@/lib/merged-devy-c2c/C2CLeagueConfig'
import { getC2CPhaseConfig } from '@/lib/merged-devy-c2c/draft/C2CDraftOrchestration'
import { nativeLeagueStatusPatch } from '@/lib/league/nativeLeagueStatus'
import { readRookieAuctionSettings } from '@/lib/live-draft-engine/auction/rookieAuctionSettings'
import { planRookieAuction } from '@/lib/live-draft-engine/auction/rookieAuctionPickPolicy'
import { readPickTermsRecords, parseFuturePickRef } from '@/lib/league-trade-engine/pickTerms'
import { isWeightedRookieLottery } from '@/lib/draft-lottery/rookieOrderMethod'
import { seasonSetupBlocked } from '@/lib/tournament/seasonNativeContract'
import { pickTimerRulesForNewDraft } from '@/lib/draft-order/pickTimer'
import { SEASON_DRAFT_MUTATION_BLOCKED } from '@/lib/tournament/seasonDraftMutationGate'
/**
 * Create a league's NEXT draft once its current one is complete and its season is over.
 *
 * 🛑 THERE WAS NO WAY TO DO THIS. A league got exactly one draft: `getOrCreateDraftSession`
 * returns any existing row, completed or not, and nothing else created a second. So a dynasty
 * league never held a rookie draft and a keeper or redraft league never drafted for year two —
 * the league simply stopped at the end of its first season.
 *
 *   dynasty / devy / C2C  → a ROOKIE draft: `rookies_only` pool, `DynastyLeagueConfig` rounds and
 *                           type. Ordered by the lottery or the live rookie order when on; worst-to-
 *                           first from last season (champion last, runner-up second to last) only
 *                           under the automatic order, an AF Commissioner setting that is off by
 *                           default; otherwise the league's own order. Whole rosters carry over first.
 *   keeper / everything   → a full draft with last draft's settings, and every LOCKED keeper
 *                           placed on the board in the round it costs.
 *
 * The draft is written into NEXT season: the shell `ensureNextRedraftSeasonShell` creates, which
 * `finalizeDraftToRedraftSeason` picks up because it is the league's newest season. Without the
 * shell, year two's picks would land on year one's completed rosters.
 *
 * A native dynasty league's future picks traded before this draft existed (`future_draft_picks`,
 * written by `transferNativeFuturePick`) are placed on its board as `tradedPicks`, and consumed.
 *
 * ⚠ A SECOND DRAFT NEEDS MIGRATION `20260924160000_draft_session_many_per_league`. Until it is
 * applied a database allows one draft per league ever, and the create fails with P2002; that is
 * reported as NEEDS_DATABASE_UPDATE rather than as a server error.
 */
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { CURRENT_DRAFT_SESSION_ORDER, OPEN_DRAFT_SESSION_STATUSES } from '@/lib/draft-room/currentDraftSession'
import { buildSlotOrderForLeague } from '@/lib/live-draft-engine/DraftSessionService'
import type { SlotOrderEntry } from '@/lib/live-draft-engine/types'
import type { KeeperSelection } from '@/lib/live-draft-engine/keeper/types'
import { ensureNextRedraftSeasonShell } from '@/lib/redraft/offseason/ensureNextRedraftSeasonShell'
import { carryDynastyRostersForward, isDynastyFamilyLeague } from '@/lib/redraft/offseason/carryDynastyRosters'
import {
  consumeNativeFuturePicksForDraft,
  lockNativeFuturePicks,
  isNativeFuturePickLeague,
  resolveRookieDraftRounds,
} from '@/lib/league-trade-engine/nativeFuturePicks'
import { logAction } from '@/server/services/auditService'
import { CHAMPIONSHIP_ROUND_WHERE } from '@/lib/playoff-runtime/playoffRoundWeeks'
import { resolveLiveRookieDraftSlots } from '@/lib/rookie-order/liveRookieOrderService'
import { activeSpecialRookieOrder } from '@/lib/rookie-order/specialRookieOrder'
import { rookieLotteryRevealEnd } from '@/lib/rookie-order/rookieBallLottery'
import { previewSpecialRookieOrder, storedSpecialRookieOrder } from '@/lib/rookie-order/specialRookieOrderService'
import { automaticRookieOrderMethod } from '@/lib/rookie-order/automaticRookieOrder'
import { engineRookieOrderForNextDraft } from '@/lib/rookie-order/nextDraftRookieOrder'
import { ensureRookieDraftLottery } from '@/lib/draft-lottery/rookieDraftLottery'

import { importedDraftRights, UnplacedPickError } from '@/lib/rookie-order/draftRights'

class CombinedDraftPickError extends Error {}

export type NextDraftKind = 'rookie' | 'standard'

export type NextDraftOrderSource = 'lottery' | 'nba_lottery' | 'live_rookie_order' | 'standings' | 'draft_wheel' | 'consolation_finish' | 'default'

/**
 * A stored order is seated only when it places every draft roster exactly once — a stale order
 * from before a manager swap must fall through to standings, never seat a roster that is gone.
 */
function seatsEveryRoster(
  order: { slot: number; rosterId: string; displayName: string }[] | null,
  draftRosters: { id: string }[],
): order is SlotOrderEntry[] {
  if (!order || order.length !== draftRosters.length || order.length === 0) return false
  const ids = new Set(draftRosters.map((r) => r.id))
  const seated = new Set(order.map((e) => e.rosterId))
  const slots = new Set(order.map((e) => e.slot))
  return seated.size === order.length && [...seated].every((id) => ids.has(id)) &&
    slots.size === order.length && order.every((e) => Number.isInteger(e.slot) && e.slot >= 1 && e.slot <= order.length)
}

export type CreateNextDraftResult =
  | {
      ok: true
      sessionId: string
      kind: NextDraftKind
      seasonId: string
      season: number
      rounds: number
      /**
       * `lottery` = the stored weighted-lottery result; `live_rookie_order` = the saved live rookie
       * order (AF Commissioner automation); `standings` = worst-to-first from last season;
       * `default` = the league's usual draft order.
       */
      orderSource: NextDraftOrderSource
      keepersPlaced: number
      playersCarried: number
      /** Future picks traded before this draft existed, now on its board with their new owners. */
      tradedPicksApplied: number
    }
  | {
      ok: false
      code:
        | 'TOURNAMENT_RULES_FROZEN'
        | 'LEAGUE_NOT_FOUND'
        | 'NO_PRIOR_DRAFT'
        | 'DRAFT_STILL_OPEN'
        | 'NO_SEASON'
        | 'SEASON_IN_PROGRESS'
        | 'NEEDS_DATABASE_UPDATE'
        | 'ROOKIE_LOTTERY_UNAVAILABLE'
        | 'ROOKIE_ORDER_UNAVAILABLE'
        | 'ROOKIE_LOTTERY_DRAW_REQUIRED'
        | 'ROOKIE_PICKS_UNRESOLVED'
        | 'ROOKIE_AUCTION_PICKS_UNRESOLVED'
        | 'COMBINED_DRAFT_UNAVAILABLE'
        | 'COMBINED_DRAFT_PICKS_UNRESOLVED'
        | 'CONTRACTION_PENDING'
      message: string
    }

type StandingRow = { id: string; wins: number; losses: number; ties: number; pointsFor: number; playoffSeed?: number | null }

/**
 * The fallback order, used only when the rookie-order engine cannot seat the draft
 * (`engineRookieOrderForNextDraft`, which the created draft normally takes).
 *
 * Every team that missed the playoffs first, worst first: `max_pf` on points scored, every other method
 * on record, then points. Then the playoff field, worst seed first, then the runner-up, then the
 * champion. A team is in the playoff field when it holds a playoff seed or reached the final.
 *
 * 🛑 It used to hold back only the champion and the runner-up, so a semifinal or first-round loser was
 * sorted among the teams that missed the playoffs and could pick ahead of one (dynasty walkthrough,
 * 2026-12-01). With no seeds on file it is the old order exactly.
 */
export function rookieOrderFromStandings(
  rows: StandingRow[],
  opts: { method?: string | null; championId?: string | null; runnerUpId?: string | null } = {},
): string[] {
  const winPct = (r: StandingRow) => {
    const games = r.wins + r.losses + r.ties
    return games > 0 ? (r.wins + r.ties / 2) / games : 0
  }
  // Lowest max PF, and a season-total best ball league (`reverse_points`), rank on points alone.
  const byPoints = ['max_pf', 'reverse_points'].includes(String(opts.method ?? '').toLowerCase())
  const finalists = new Set([opts.championId, opts.runnerUpId].filter((x): x is string => Boolean(x)))
  const worstFirst = (a: StandingRow, b: StandingRow) => {
    if (!byPoints && winPct(a) !== winPct(b)) return winPct(a) - winPct(b)
    if (a.pointsFor !== b.pointsFor) return a.pointsFor - b.pointsFor
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  }
  const seeded = (r: StandingRow) => typeof r.playoffSeed === 'number' && r.playoffSeed > 0
  const rest = rows.filter((r) => !finalists.has(r.id))
  const missed = rest.filter((r) => !seeded(r)).sort(worstFirst)
  const playoffField = rest
    .filter(seeded)
    .sort((a, b) => (b.playoffSeed as number) - (a.playoffSeed as number) || worstFirst(a, b))
  const field = [...missed, ...playoffField].map((r) => r.id)
  const ids = new Set(rows.map((r) => r.id))
  if (opts.runnerUpId && ids.has(opts.runnerUpId)) field.push(opts.runnerUpId)
  if (opts.championId && ids.has(opts.championId)) field.push(opts.championId)
  return field
}

/** Maps a season roster's `ownerId` to the league's draft roster — the id a pick is made for. */
export function draftRosterIdForOwner(
  ownerId: string,
  rosters: Array<{ id: string; platformUserId: string | null }>,
): string | null {
  if (ownerId.startsWith('roster:')) {
    const id = ownerId.slice('roster:'.length)
    return rosters.some((r) => r.id === id) ? id : null
  }
  return rosters.find((r) => r.platformUserId === ownerId)?.id ?? null
}

/**
 * Keepers in the round they cost, one per round per team. Two keepers costing the same round
 * would claim the same pick and one would vanish from the board, so the later one moves to the
 * next free round (then the nearest earlier one). A cost beyond the last round takes the last.
 */
export function placeKeeperRounds<T extends { rosterId: string; roundCost: number }>(selections: T[], rounds: number): T[] {
  const taken = new Map<string, Set<number>>()
  const placed: T[] = []
  for (const sel of selections) {
    const used = taken.get(sel.rosterId) ?? new Set<number>()
    const want = Math.min(Math.max(1, sel.roundCost), rounds)
    let round: number | null = null
    for (let r = want; r <= rounds && round == null; r++) if (!used.has(r)) round = r
    for (let r = want - 1; r >= 1 && round == null; r--) if (!used.has(r)) round = r
    if (round == null) continue
    used.add(round)
    taken.set(sel.rosterId, used)
    placed.push({ ...sel, roundCost: round })
  }
  return placed
}

function isThirdPlaceGame(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return false
  return String((metadata as Record<string, unknown>).bracketType ?? '').toLowerCase().replace('-', '_') === 'third_place'
}

export async function championAndRunnerUp(seasonId: string): Promise<{ championId: string | null; runnerUpId: string | null }> {
  const finalRound = await prisma.redraftPlayoffRound
    .findFirst({
      // The title bracket only: consolation rounds share this table at `100 + n`, so without the
      // filter the "final round" was the consolation final and the rookie order ignored the champion.
      where: { seasonId, roundNumber: CHAMPIONSHIP_ROUND_WHERE },
      orderBy: { roundNumber: 'desc' },
      select: {
        matchups: {
          orderBy: { matchupNumber: 'asc' },
          select: { homeRosterId: true, awayRosterId: true, winnerRosterId: true, nextMatchupId: true, metadata: true },
        },
      },
    })
    .catch(() => null)
  // The third-place game shares the final's round row; it is not the title game.
  const title = finalRound?.matchups.find((m) => !m.nextMatchupId && m.winnerRosterId && !isThirdPlaceGame(m.metadata))
  if (!title?.winnerRosterId) return { championId: null, runnerUpId: null }
  const runnerUp = title.homeRosterId === title.winnerRosterId ? title.awayRosterId : title.homeRosterId
  return { championId: title.winnerRosterId, runnerUpId: runnerUp ?? null }
}

class RookieAuctionPickError extends Error {}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { code?: string }).code === 'P2002')
}

export async function createNextLeagueDraft(leagueId: string, actorUserId: string): Promise<CreateNextDraftResult> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: {
      id: true,
      sport: true,
      season: true,
      platform: true,
      leagueType: true,
      bestBallMode: true,
      isDynasty: true,
      leagueVariant: true,
      keeperCount: true,
      leagueSize: true,
      lifecycleState: true,
      lifecycleMetadata: true,
      settings: true,
      userId: true,
    },
  })
  if (!league) return { ok: false, code: 'LEAGUE_NOT_FOUND', message: 'League not found.' }
  if (seasonSetupBlocked(league.settings)) return { ok: false, code: 'TOURNAMENT_RULES_FROZEN', message: SEASON_DRAFT_MUTATION_BLOCKED }

  const previous = await prisma.draftSession.findFirst({
    where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER,
    include: { finalization: { select: { readyAt: true } } },
  })
  if (!previous) {
    return { ok: false, code: 'NO_PRIOR_DRAFT', message: 'This league has not drafted yet — set up its first draft instead.' }
  }
  const preparation = previous.finalization
  if (previous.status !== 'completed' || (preparation && !preparation.readyAt)) {
    return { ok: false, code: 'DRAFT_STILL_OPEN', message: 'The current draft is not finished yet.' }
  }

  const native = isNativeFuturePickLeague(league)
  const campusLeague = league.leagueType === 'c2c' || isC2CVariant(league.leagueVariant)
  const campus = native && campusLeague ? await getC2CConfig(leagueId) : null
  const combined = campus?.mergedRookieCollegeDraft ? getC2CPhaseConfig(campus, ANNUAL_C2C_DRAFT) : null
  if (combined && ((combined.draftType !== 'snake' && combined.draftType !== 'linear') || !Number.isInteger(combined.rounds) || combined.rounds < 1 || combined.rounds > 50)) {
    return { ok: false, code: 'COMBINED_DRAFT_UNAVAILABLE', message: 'The combined annual draft needs a numbered snake or linear order and 1–50 rounds.' }
  }

  const seasons = await prisma.redraftSeason.findMany({
    where: { leagueId },
    orderBy: [{ createdAt: 'desc' }, { season: 'desc' }],
    take: 2,
    select: { id: true, season: true, status: true },
  })
  const latest = seasons[0]
  if (!latest) return { ok: false, code: 'NO_SEASON', message: 'This league has no season yet.' }

  let incoming: { id: string; season: number }
  let outgoingId: string | null
  if (latest.status === 'setup') {
    incoming = latest
    outgoingId = seasons[1]?.id ?? null
  } else if (latest.status === 'complete') {
    const shell = await ensureNextRedraftSeasonShell(leagueId, latest.id)
    if (!shell) return { ok: false, code: 'NO_SEASON', message: 'Next season could not be created.' }
    incoming = shell
    outgoingId = latest.id
  } else {
    return {
      ok: false,
      code: 'SEASON_IN_PROGRESS',
      message: 'This season is still being played. Finalize it before creating next season’s draft.',
    }
  }

  if (combined && annualC2CDraftSeason(previous) === incoming.season) {
    return { ok: false, code: 'SEASON_IN_PROGRESS', message: 'This season’s combined draft has already been held.' }
  }
  const kind: NextDraftKind = isDynastyFamilyLeague(league) ? 'rookie' : 'standard'
  /*
   * Teams removed in the offseason (lib/redraft/offseason/dynastyContraction.ts): a removal whose dispersal draft
   * is over is finished first; one still waiting on it holds the draft, since the removed teams' players are
   * still being drafted. A removed team is seated only at its ghost slot, and only when another team holds one of
   * its picks — so no other order may seat it, and "seats every team" means every team still in the league.
   */
  let leagueSettings: unknown = league.settings
  if (kind === 'rookie' && readDynastyContractions(leagueSettings).length) {
    if (await finalizeDynastyContraction(leagueId, { fromDraftCreation: true })) {
      leagueSettings = (await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } }))?.settings ?? leagueSettings
    }
    if (pendingContraction(leagueSettings)) {
      return { ok: false, code: 'CONTRACTION_PENDING', message: 'Teams removed this offseason are still in their dispersal draft. Finish it before creating the rookie draft.' }
    }
  }
  const removedTeams = kind === 'rookie' ? contractedRosterIds(leagueSettings) : new Set<string>()
  const draftRosters = await prisma.roster.findMany({
    where: { leagueId },
    select: { id: true, platformUserId: true },
  })
  const activeDraftRosters = draftRosters.filter((r) => !removedTeams.has(r.id))

  /*
   * Teams added for this season (lib/redraft/offseason/dynastyExpansion.ts) pick FIRST, whichever order seats the
   * rest (owner, 2026-12-02). Without this a lottery, a saved order or last season's standings — none of which
   * knows a new team — left it out of the draft entirely.
   */
  const expansionIds = kind === 'rookie' ? readDynastyExpansion(league.settings, incoming.season) : []
  const expansion = expansionIds.length
    ? await prisma.leagueTeam
        .findMany({ where: { leagueId, externalId: { in: expansionIds } }, select: { externalId: true, teamName: true } })
        .then((teams) =>
          expansionIds
            .filter((id) => draftRosters.some((r) => r.id === id))
            .map((id) => ({ rosterId: id, displayName: teams.find((t) => t.externalId === id)?.teamName ?? 'Expansion team' })),
        )
    : []
  const expansionFirst = <T extends SlotOrderEntry>(order: T[] | null): T[] | null =>
    withExpansionFirst(order ? order.filter((o) => !removedTeams.has(o.rosterId)).map((o, i) => ({ ...o, slot: i + 1 })) : null, expansion)

  const special = kind === 'rookie' && native && outgoingId ? activeSpecialRookieOrder(leagueSettings) : null
  if (special === 'nba_lottery') {
    const draw = storedSpecialRookieOrder(leagueSettings).ballLotteries?.[String(incoming.season)]
    if (!draw || rookieLotteryRevealEnd(draw) > Date.now()) {
      return {
        ok: false,
        code: 'ROOKIE_LOTTERY_DRAW_REQUIRED',
        message: 'The rookie draft is waiting for the commissioner to run Draw and finish the reveal. Open the rookie lottery to watch.',
      }
    }
  }

  let playersCarried = 0
  if (kind === 'rookie' && outgoingId) {
    playersCarried = (await carryDynastyRostersForward(leagueId, outgoingId, incoming.id)).playersCopied
  }

  // Order: worst-to-first for a rookie draft, the league's usual order otherwise.
  let providerRights: string[] | undefined
  let slotOrder: SlotOrderEntry[] | null = null
  let orderSource: NextDraftOrderSource = 'default'
  let rounds = previous.rounds
  let draftType = previous.draftType
  let thirdRoundReversal = previous.thirdRoundReversal
  /*
   * 🛑 THE REVERSAL ROUND AND THE ROUND-BY-ROUND TIMER WERE DROPPED HERE (owner, 2026-12-01, keeper list).
   * Only the old on/off `thirdRoundReversal` and the base `timerSeconds` were copied, so a league that
   * reversed at round 4, or gave 10 minutes a pick from round 5, got plain snake (or 3RR) and one flat
   * timer the next season. Both carry now, as the league renewals already carry them.
   */
  let reversalRound = previous.reversalRound ?? null
  if (kind === 'rookie') {
    const dynasty = await prisma.dynastyLeagueConfig
      .findUnique({
        where: { leagueId },
        select: { rookieDraftRounds: true, rookieDraftType: true, rookiePickOrderMethod: true },
      })
      .catch(() => null)
    const imported = leagueSettings as { nativeConversion?: { playedOnHostThrough?: number; sleeperSeasonRosters?: unknown } } | null
    rounds = resolveRookieDraftRounds(dynasty?.rookieDraftRounds, leagueSettings)
    draftType = dynasty?.rookieDraftType === 'auction' ? 'auction' : dynasty?.rookieDraftType === 'snake' ? 'snake' : 'linear'
    if (combined) {
      rounds = combined.rounds
      draftType = combined.draftType
    }
    thirdRoundReversal = false
    reversalRound = null

    /*
     * 🛑 A SAVED ORDER WINS OVER STANDINGS. With the default `max_pf` method this used to go straight
     * to last season's standings, so a weighted-lottery result or the saved live rookie order
     * (`liveRookieOrderService.ts`: "the next rookie draft is seated from it automatically") was
     * silently ignored on exactly the draft it exists for. Same precedence as
     * `buildSlotOrderForLeague`: lottery, then the live order, then worst-to-first.
     *
     * The lottery is THIS draft's draw: one run after the previous draft finished, or — when the
     * league chose the lottery and nobody pressed "Run" — one run now, stored and audited
     * (`rookieDraftLottery.ts`). A league that has not chosen it is not touched.
     */
    if (special) {
      const preview = await previewSpecialRookieOrder(leagueId, special, incoming.season).catch(() => null)
      const order = preview?.slots.map(({ slot, rosterId, displayName }) => ({ slot, rosterId, displayName })) ?? null
      if (!preview?.ready || !seatsEveryRoster(order, activeDraftRosters)) {
        return { ok: false, code: 'ROOKIE_ORDER_UNAVAILABLE', message: preview?.warning ?? 'The selected rookie draft order could not seat every franchise. Review Rookie Draft Order and retry.' }
      }
      slotOrder = order
      orderSource = special
    }
    const lotteryLeague = !special && isWeightedRookieLottery(dynasty?.rookiePickOrderMethod)
    const lotteryDraw = special ? null : (
      await ensureRookieDraftLottery({
        leagueId,
        season: incoming.season,
        previousDraftEndedAt: previous.completedAt ?? previous.updatedAt ?? null,
        actorUserId,
      }).catch((error) => {
        console.warn('[next-draft] rookie lottery unavailable', { leagueId, error: String(error) })
        return null
      })
    )?.slotOrder ?? null
    const lottery = expansionFirst(lotteryDraw)
    if (lotteryLeague && !seatsEveryRoster(lottery, activeDraftRosters)) {
      return { ok: false, code: 'ROOKIE_LOTTERY_UNAVAILABLE', message: 'The weighted rookie lottery could not seat every team. Check the lottery settings and standings, then retry.' }
    }
    if (seatsEveryRoster(lottery, activeDraftRosters)) {
      slotOrder = lottery
      orderSource = 'lottery'
    } else if (!slotOrder) {
      const live = expansionFirst(await resolveLiveRookieDraftSlots(leagueId).catch(() => null))
      if (seatsEveryRoster(live, activeDraftRosters)) {
        slotOrder = live
        orderSource = 'live_rookie_order'
      }
    }

    // Apply the configured standings method only when no saved order takes priority.
    // (lib/rookie-order/automaticRookieOrder.ts). A configured weighted lottery must have produced
    // a complete draw above.
    const method = lotteryLeague
      ? 'weighted_lottery'
      : slotOrder
        ? null
        : await automaticRookieOrderMethod(
            { userId: league.userId ?? null, settings: league.settings, leagueType: league.leagueType, bestBallMode: league.bestBallMode },
            { configMethod: dynasty?.rookiePickOrderMethod ?? null },
          )
    // Imported engine IDs identify LeagueTeam rows, not last season's RedraftRoster.
    if (!slotOrder && league.platform && !native && method && method !== 'weighted_lottery') {
      const { loadRookieOrderInput } = await import('@/lib/rookie-order/loadRookieOrderInput')
      const loaded = await loadRookieOrderInput(leagueId)
      if (loaded?.source==='imported' && loaded.season===incoming.season-1) {
        const { computeRookieOrder } = await import('@/lib/rookie-order/rookieOrderEngine')
        const { engineConfigForMethod } = await import('@/lib/rookie-order/nextDraftRookieOrder')
        const { readLiveRookieOrderSettings } = await import('@/lib/rookie-order/liveRookieOrderService')
        const live = readLiveRookieOrderSettings(leagueSettings)
        const result = computeRookieOrder({...loaded.input,config:live.enabled?live.config:engineConfigForMethod(method)})
        const mapped = expansionFirst(result.slots.map(s=>({
          slot:s.slot,rosterId:loaded.rosterIdForTeam.get(s.teamId)??'',displayName:s.name
        })))
        if (result.phase!=='final' || !seatsEveryRoster(mapped,activeDraftRosters)) {
          return {ok:false, code:'ROOKIE_ORDER_UNAVAILABLE',message:'Wait for the final standings and match every imported team to a draft seat.'}
        }
        if (!dynasty?.rookieDraftRounds && loaded.providerRounds) rounds=resolveRookieDraftRounds(loaded.providerRounds)
        if (loaded.providerTrades === null) {
          return {ok:false, code:'ROOKIE_PICKS_UNRESOLVED', message:'Sleeper pick ownership is unavailable. Retry after the feed refreshes.'}
        }
        providerRights = loaded.providerTrades?.filter(t => t.original !== t.owner || !t.owner)
          .map(t => JSON.stringify([t.round, loaded.rosterIdForTeam.get(t.original), loaded.rosterIdForTeam.get(t.owner)])).sort()
        slotOrder=mapped
        orderSource='standings'
      }
    }
    if (!slotOrder && outgoingId && method) {
      const standings = await prisma.redraftRoster.findMany({
        where: { leagueId, seasonId: outgoingId },
        select: { id: true, ownerId: true, ownerName: true, teamName: true, wins: true, losses: true, ties: true, pointsFor: true, playoffSeed: true },
      })
      // The engine's order — the one the settings preview shows: playoff teams by finish, true Max PF
      // where the league has it. The simple standings sort only when the engine cannot seat the draft.
      const fromEngine =
        method === 'weighted_lottery'
          ? null
          : await engineRookieOrderForNextDraft({ leagueId, method, seasonTeamIds: standings.map((r) => r.id) }).catch((error) => {
              console.warn('[next-draft] rookie order engine unavailable', { leagueId, error: String(error) })
              return null
            })
      if (!fromEngine && imported?.nativeConversion?.sleeperSeasonRosters && imported.nativeConversion.playedOnHostThrough === incoming.season - 1 && method !== 'weighted_lottery') {
        return { ok: false, code: 'ROOKIE_ORDER_UNAVAILABLE', message: 'Review the imported results and rookie order before opening the draft.' }
      }
      const order = fromEngine ?? rookieOrderFromStandings(standings, { method, ...(await championAndRunnerUp(outgoingId)) })
      const byId = new Map(standings.map((r) => [r.id, r]))
      const entries = order.map((id, i) => {
        const row = byId.get(id)!
        return {
          slot: i + 1,
          rosterId: draftRosterIdForOwner(row.ownerId, draftRosters),
          displayName: row.teamName || row.ownerName,
        }
      })
      if (entries.length > 0 && entries.every((e) => e.rosterId)) {
        slotOrder = expansionFirst(entries as SlotOrderEntry[])
        orderSource = 'standings'
      }
    }
  }
  if (!slotOrder) {
    const built = await buildSlotOrderForLeague(leagueId)
    slotOrder = expansionFirst(built) ?? built
  }
  if (combined && !seatsEveryRoster(slotOrder, activeDraftRosters)) {
    return { ok: false, code: 'COMBINED_DRAFT_PICKS_UNRESOLVED', message: 'Seat every team before opening the combined annual draft.' }
  }
  // A removed team's ghost slot, where another team holds one of its picks this season (see above).
  const ghostPlan = kind === 'rookie' && removedTeams.size
    ? await ghostSlotsForDraft(prisma, { leagueId, settings: leagueSettings, season: incoming.season })
    : null
  if (ghostPlan) slotOrder = withGhostSlots(slotOrder, ghostPlan.ghosts, ghostPlan.heldBy)
  const ghostRosterIds = slotOrder.filter((e) => removedTeams.has(e.rosterId)).map((e) => e.rosterId)
  const teamCount = slotOrder.length || previous.teamCount

  // Locked keepers go on the board in the round they cost.
  let keeperSelections: KeeperSelection[] = []
  if (kind === 'standard') {
    const locked = await prisma.keeperRecord.findMany({
      where: { leagueId, seasonId: incoming.id, status: 'locked' },
      orderBy: [{ costRound: 'asc' }, { playerName: 'asc' }],
      select: { rosterId: true, playerId: true, playerName: true, position: true, team: true, costRound: true },
    })
    if (locked.length > 0) {
      const seasonRosters = await prisma.redraftRoster.findMany({
        where: { leagueId, seasonId: incoming.id },
        select: { id: true, ownerId: true },
      })
      const ownerBySeasonRoster = new Map(seasonRosters.map((r) => [r.id, r.ownerId]))
      const mapped: KeeperSelection[] = []
      for (const k of locked) {
        const ownerId = ownerBySeasonRoster.get(k.rosterId)
        const rosterId = ownerId ? draftRosterIdForOwner(ownerId, draftRosters) : null
        // A keeper with no round cost (an auction keeper) has no pick to occupy.
        if (!rosterId || k.costRound == null) continue
        mapped.push({
          rosterId,
          roundCost: k.costRound,
          playerName: k.playerName,
          position: k.position,
          team: k.team ?? null,
          playerId: k.playerId,
        })
      }
      keeperSelections = placeKeeperRounds(mapped, rounds)
    }
  }
  const perRoster = new Map<string, number>()
  for (const k of keeperSelections) perRoster.set(k.rosterId, (perRoster.get(k.rosterId) ?? 0) + 1)
  const maxKeepers = Math.max(league.keeperCount ?? 0, ...perRoster.values(), 0)

  const rookieAuction = readRookieAuctionSettings(league.settings)
  const now = new Date()
  const fromState = league.lifecycleState
  try {
    const created = await prisma.$transaction(async (tx) => {
      if (kind === 'rookie' && native && !special && !combined) await lockNativeFuturePicks(tx, leagueId)
      if (special && !combined) {
        await lockNativeFuturePicks(tx, leagueId)
        const latestDraft = await tx.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER, select: { id: true } })
        if (latestDraft?.id !== previous.id) return null
      }
      if (combined) {
        await lockNativeFuturePicks(tx, leagueId)
        // A concurrent opener must never create another board or consume the same pick rights.
        const latestDraft = await tx.draftSession.findFirst({
          where: { leagueId },
          orderBy: CURRENT_DRAFT_SESSION_ORDER,
          select: { id: true },
        })
        if (latestDraft?.id !== previous.id) return null
        const picks = await tx.futureDraftPick.findMany({
          where: { leagueId, pickSeason: incoming.season, status: { in: ['active', 'forfeited'] }, usedInDraftSessionId: null },
          select: { status: true, round: true, originalRosterId: true, currentOwnerId: true },
        })
        const seated = new Set((slotOrder ?? []).map(entry => entry.rosterId))
        if (picks.some(pick => (pick.status === 'forfeited' || pick.currentOwnerId !== pick.originalRosterId) &&
          (pick.round < 1 || pick.round > rounds || !seated.has(pick.originalRosterId) ||
            (pick.status !== 'forfeited' && !seated.has(pick.currentOwnerId))))) {
          throw new CombinedDraftPickError('Resolve traded or forfeited Canton picks that cannot be placed on this board before creating the combined draft.')
        }
      }
      const session = await tx.draftSession.create({
        data: {
          leagueId,
          sportType: previous.sportType ?? league.sport ?? null,
          status: 'pre_draft',
          draftType,
          rounds,
          teamCount,
          thirdRoundReversal,
          reversalRound,
          timerSeconds: previous.timerSeconds,
          // The league's saved round clocks, else the last draft's (pickTimerRulesForNewDraft): an edit made
          // after the last draft finished reaches only the league's list, and this copied the stale one.
          timerRules: pickTimerRulesForNewDraft(league.settings, previous.timerRules, rounds) as unknown as Prisma.InputJsonValue,
          aiAutoPick: previous.aiAutoPick,
          cpuAutoPick: previous.cpuAutoPick,
          alphabeticalSort: previous.alphabeticalSort,
          playerPool: kind === 'rookie' ? 'rookies_only' : 'all',
          draftModeLabel: combined ? ANNUAL_C2C_DRAFT : kind,
          slotOrder: slotOrder as unknown as Prisma.InputJsonValue,
          auctionBudgetPerTeam: draftType === 'auction' ? (kind === 'rookie' ? rookieAuction.budgetPerTeam : previous.auctionBudgetPerTeam) : null,
          devyConfig: kind === 'standard' && previous.devyConfig != null ? (previous.devyConfig as Prisma.InputJsonValue) : undefined,
          c2cConfig: combined
            ? { annualSeason: incoming.season }
            : kind === 'standard' && previous.c2cConfig != null ? (previous.c2cConfig as Prisma.InputJsonValue) : undefined,
          keeperConfig: keeperSelections.length > 0 ? ({ maxKeepers } as Prisma.InputJsonValue) : undefined,
          keeperSelections: keeperSelections.length > 0 ? (keeperSelections as unknown as Prisma.InputJsonValue) : undefined,
          onClockTradeTimerBehavior: previous.onClockTradeTimerBehavior,
          inDraftPlayerTradesEnabled: previous.inDraftPlayerTradesEnabled,
          customRankingsEnabled: previous.customRankingsEnabled,
        },
        select: { id: true },
      })
      // Auction conversion must not silently discard forfeited or unseated pick rights.
      if (kind === 'rookie' && draftType === 'auction' && native) {
        const rows = await tx.futureDraftPick.findMany({
          where: { leagueId, pickSeason: incoming.season, status: { in: ['active', 'forfeited'] }, usedInDraftSessionId: null },
          select: { status: true, round: true, originalRosterId: true, currentOwnerId: true },
        })
        const seated = new Set((slotOrder ?? []).map(entry => entry.rosterId))
        if (rows.some(row => row.status === 'forfeited' || (row.currentOwnerId !== row.originalRosterId && (row.round > rounds || !seated.has(row.originalRosterId) || !seated.has(row.currentOwnerId))))) {
          throw new RookieAuctionPickError('Resolve forfeited, unseated, or out-of-range rookie picks before creating this auction.')
        }
      }
      // A ghost slot's rounds nobody else holds are forfeited, so the draft skips them.
      if (native && ghostRosterIds.length) {
        await forfeitGhostRounds(tx, { leagueId, season: incoming.season, rounds, ghostRosterIds, removedRosterIds: removedTeams })
      }
      // Only a native league's rows are in Roster.id space; an import's are provider team ids.
      const tradedPicks = native
        ? await consumeNativeFuturePicksForDraft(tx, {
            leagueId,
            season: incoming.season,
            draftSessionId: session.id,
            rounds,
            slotOrder: slotOrder ?? [],
            now,
          })
        : kind === 'rookie'
          ? await importedDraftRights(tx, leagueId, incoming.season, rounds, slotOrder ?? [], draftRosters)
          : []
      if (providerRights) {
        const stored = tradedPicks.map(t => JSON.stringify([t.round, t.originalRosterId, t.newRosterId])).sort()
        if (stored.length !== providerRights.length || providerRights.some((key, i) => key !== stored[i])) {
          throw new UnplacedPickError('Pick ownership differs from Sleeper. Refresh the import and verify trades before opening the draft.')
        }
      }
      if (kind === 'rookie' && draftType === 'auction') {
        // Settle protected/conditional picks in this transaction. Refuse uncertain outcomes; a
        // thrown error rolls the draft, term settlements, and consumed pick rows back together.
        if (native) {
          const latestLeague = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
          const uncertain = Object.entries(readPickTermsRecords(latestLeague?.settings)).some(([id, record]) =>
            parseFuturePickRef(id)?.season === incoming.season && record.result?.outcome === 'conveyed_unjudged')
          if (uncertain) throw new RookieAuctionPickError('A conditional rookie pick could not be settled. Resolve its terms before creating this auction.')
        }
        try {
          const plan = planRookieAuction({ ...rookieAuction, slotOrder: slotOrder ?? [], rounds, trades: tradedPicks })
          await tx.draftSession.update({ where: { id: session.id }, data: { auctionState: { rookieAuction: { ...rookieAuction, trades: plan.trades } } as unknown as Prisma.InputJsonValue } })
        } catch (error) {
          throw new RookieAuctionPickError(error instanceof Error ? error.message : 'The rookie auction pick conversion is invalid.')
        }
      }
      if (tradedPicks.length > 0) {
        await tx.draftSession.update({
          where: { id: session.id },
          data: { tradedPicks: tradedPicks as unknown as Prisma.InputJsonValue },
        })
      }
      // An offseason league refuses every draft action; the new draft needs the league in
      // pre_draft for its settings to be edited, its order set and the draft started.
      // Reusing a pre-created next-season shell bypasses the shell creator's year update.
      // Advance only from the completed predecessor. A concurrent rollover must win.
      if (latest.status === 'setup' && seasons[1]?.status === 'complete' &&
          league.season === seasons[1].season && incoming.season === league.season + 1) {
        await tx.league.update({
          where: { id: leagueId, season: league.season },
          data: { season: incoming.season },
        })
      }
      if (fromState !== 'pre_draft' || (combined && league.season !== incoming.season)) {
        const meta =
          league.lifecycleMetadata && typeof league.lifecycleMetadata === 'object' && !Array.isArray(league.lifecycleMetadata)
            ? (league.lifecycleMetadata as Record<string, unknown>)
            : {}
        await tx.league.update({
          where: { id: leagueId },
          data: {
            ...(combined ? { season: incoming.season } : {}),
            lifecycleState: 'pre_draft',
            ...nativeLeagueStatusPatch(league.platform, 'pre_draft'),
            lifecycleMetadata: {
              ...meta,
              lastTransitionAt: now.toISOString(),
              lastTransitionFrom: fromState,
              nextDraftCreated: session.id,
            } as Prisma.InputJsonValue,
          },
        })
      }
      return { ...session, tradedPicksApplied: tradedPicks.length }
    })

    if (!created) return { ok: false, code: 'DRAFT_STILL_OPEN', message: 'Another draft was just created for this league.' }
    await logAction({
      leagueId,
      userId: actorUserId,
      actionType: 'draft_next_created',
      entityType: 'draft_session',
      entityId: created.id,
      beforeState: { lifecycleState: fromState, previousDraftSessionId: previous.id },
      afterState: { lifecycleState: 'pre_draft', kind, season: incoming.season, rounds, orderSource },
    }).catch(() => null)

    // Every keeper league: the locked keepers are re-placed on the new board under the league's own
    // rules (same-round direction, traded picks, flags; an auction's keepers and prices) —
    // lib/keeper/keeperAutoBoard.ts. A keeper window that is STILL OPEN has nothing locked yet: this
    // places nothing, and the same placement runs when the window locks (lib/keeper/selectionEngine.ts),
    // so a draft created early still ends up with every keeper on the board and his pick used.
    let keepersPlaced = keeperSelections.length
    if (kind === 'standard') {
      const { autoPlaceKeepersIfEnabled } = await import('@/lib/keeper/keeperAutoBoard')
      const auto = await autoPlaceKeepersIfEnabled(leagueId, { seasonId: incoming.id })
      if (auto?.ok) keepersPlaced = auto.summary.placed
    }

    return {
      ok: true,
      sessionId: created.id,
      kind,
      seasonId: incoming.id,
      season: incoming.season,
      rounds,
      orderSource,
      keepersPlaced,
      playersCarried,
      tradedPicksApplied: created.tradedPicksApplied,
    }
  } catch (error) {
    if (error instanceof UnplacedPickError) return { ok: false, code: 'ROOKIE_PICKS_UNRESOLVED', message: error.message }
    if (error instanceof CombinedDraftPickError) return { ok: false, code: 'COMBINED_DRAFT_PICKS_UNRESOLVED', message: error.message }
    if (error instanceof RookieAuctionPickError) return { ok: false, code: 'ROOKIE_AUCTION_PICKS_UNRESOLVED', message: error.message }
    if (!isUniqueViolation(error)) throw error
    const open = await prisma.draftSession.findFirst({
      where: { leagueId, status: { in: [...OPEN_DRAFT_SESSION_STATUSES] } },
      select: { id: true },
    })
    if (open) return { ok: false, code: 'DRAFT_STILL_OPEN', message: 'Another draft was just created for this league.' }
    return {
      ok: false,
      code: 'NEEDS_DATABASE_UPDATE',
      message:
        'This league’s database still allows only one draft per league. It needs the draft-session migration applied before a second draft can be created.',
    }
  }
}
