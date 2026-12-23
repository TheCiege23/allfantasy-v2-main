import 'server-only'

import { loadTradeRosterIds, playerIdSpaceFor, resolveTradePlayers } from '@/lib/decision-os/trade/tradePlayers'
import { FOREIGN_IDS_UNREADABLE } from '@/lib/core-app/foreignIdSpaceCopy'
import { rosterIdSpaceOf } from '@/lib/core-app/rosterIdSpace'
import { extractPlayerNameCandidates, splitSides } from '@/lib/chimmy-trade/tradeSentence'
import { evaluateCanonicalTrade, type CanonicalTradeEvaluation, type EvaluateCanonicalTradeArgs } from '@/lib/decision-os/trade/canonicalEvaluator'
import { evaluateTrade, type TradeEvaluationReceipt } from '@/lib/decision-os/trade/evaluateTrade'
import type { TradeAssetSummary } from '@/lib/decision-os/trade/dco'
import { extractPickMentions, pickLabel, type PickMention } from './tradePickMentions'
import { resolveCanonicalWorld } from '@/lib/decision-os/world'
import type { CanonicalWorld } from '@/lib/decision-os/world/facts'
import { createLeagueTradeGrader, gradeDeal } from '@/lib/decision-os/trade/leagueTradeGrader'
import type { TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import type { loadTradeAdvice } from '@/lib/decision-os/trade/loadTradeAdvice'
import { sharedTradeReviewLines, tradePickBasis } from './sharedTradeReviewText'
import { adjustmentEvidenceOf, marketEvidenceOf } from './marketEvidence'
import { gradePlayerFromRoster, type GradeInputs } from '@/lib/decision-os/trade/tradeGradeInputs'
import {
  allRosteredIds,
  findRosteredByName,
  indexRosterNames,
  viewerRosterOf,
  type LocatedPlayer,
} from './leagueRosterIndex'
import type {
  ScenarioPlayer,
  TradeScenario,
  TradeScenarioLineup,
  TradeScenarioUnresolvedReason,
} from './tradeScenarioTypes'

/**
 * "What happens to my team if I trade X for Y?" — answered from the asker's own league.
 *
 * Chimmy brief item 8 (scenario comparisons). The engines existed; nothing a chat question could
 * reach produced a before/after. This resolves a described trade against the league's real
 * rosters: the VALUE and the GRADE come from the one trade grader (`lib/decision-os/trade/leagueTradeGrader.ts`)
 * — the same letter the Trade Center, the pending-offer cards and /core Trades give this deal — and
 * `evaluateCanonicalTrade` supplies the starting lineup before and after, when it can be computed
 * honestly.
 *
 * 🛑 THE GRADE USED TO COME FROM THE CANONICAL EVALUATOR, and this header claimed that was "the same
 * evaluator the Trade Center uses". By 2026-09-24 it was not: the canonical grader gives ONE fairness
 * letter for both teams, so Chimmy called a 1.5x deal a C while the Trade Center called it an A.
 *
 * 🛑 THE LEAGUE ID MUST BE THE MEMBERSHIP-PROVEN ONE. Every roster in the league is read here, so a
 * caller-supplied id would be a full read of someone else's league. The route passes
 * `leagueSnapshot.id` and nothing else.
 *
 * ⚠ IT REFUSES RATHER THAN GUESSING, and says why. A before/after for a trade nobody proposed is
 * worse than none: a name that matches two rostered players, a side that spans two partner teams,
 * a player who is not on any roster, or a draft pick (not resolved here yet) each return
 * `unresolved` with a reason the prompt states plainly.
 *
 * ⚠ PLAYOFF ODDS ARE NOT COMPUTED, AND THE RESULT SAYS SO. No engine prices a hypothetical trade
 * against real schedules and every other team's real lineup; the forecast sweep derives strength
 * from rankings, not rosters. `playoffOdds.available` is a literal `false` so a renderer cannot
 * mistake absence for a number.
 */

/** Partners in one trade: up to a 5-team deal (owner, 2026-12-02; four teams since 2026-11-30). One less than `MAX_TRADE_TEAMS`. */
export const MAX_TRADE_PARTNERS = 4

const joinNames = (names: string[]) =>
  names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`

/** Covers large 32-team IDP leagues without dropping the later teams' assets. */
const MAX_LEAGUE_PLAYER_IDS = 4096
const pickOwnerKey = (name: string | null | undefined) => String(name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

function pickOwnerTeams(world: Pick<CanonicalWorld, 'teams'>, owner: string | null | undefined) {
  const key = pickOwnerKey(owner)
  return key ? world.teams.filter((team) => pickOwnerKey(team.ownerName) === key || pickOwnerKey(team.displayName) === key) : []
}

export type {
  ReadyTradeScenario,
  ScenarioPlayer,
  TradeScenario,
  TradeScenarioLineup,
  TradeScenarioUnresolvedReason,
} from './tradeScenarioTypes'

export interface TradeScenarioDeps {
  resolveWorld: (leagueId: string) => Promise<CanonicalWorld | null>
  loadPlayerNames: (sport: string, ids: string[], platform?: string | null, membershipCheckedLeagueId?: string) => Promise<Map<string, { name: string | null; position: string | null; sleeperId?: string; externalId?: string }>>
  loadForeignRosterIds?: (leagueId: string) => Promise<Map<string, string[]>>
  evaluate: (args: EvaluateCanonicalTradeArgs, deps: { resolveWorld: (leagueId: string) => Promise<CanonicalWorld | null> }) => Promise<CanonicalTradeEvaluation>
  /** THE grade for the deal, from the viewer's side. */
  grade: (args: { leagueId: string; userId: string; give: GradeInputs; get: GradeInputs }) => Promise<TradeGradeView>
  /** Save the receipt. Default: the one trade engine's own receipt store. */
  loadAdvice?: typeof loadTradeAdvice
  saveReceipt?: (receipt: TradeEvaluationReceipt) => Promise<{ id: string }>
}

const defaultDeps: TradeScenarioDeps = {
  resolveWorld: resolveCanonicalWorld,
  async loadPlayerNames(sport, ids, platform, membershipCheckedLeagueId) {
    const space = playerIdSpaceFor({ platform: platform ?? null, sport })
    const found = await resolveTradePlayers(ids.slice(0, MAX_LEAGUE_PLAYER_IDS), { sport, space, membershipCheckedLeagueId })
    return new Map([...found].flatMap(([id, player]) => player.ok ? [[id, player] as const] : []))
  },
  loadForeignRosterIds: loadTradeRosterIds,
  evaluate: evaluateCanonicalTrade,
  loadAdvice: (input) => import('@/lib/decision-os/trade/loadTradeAdvice').then(({ loadTradeAdvice }) => loadTradeAdvice(input)),
  grade: async ({ leagueId, userId, give, get }) =>
    gradeDeal(await createLeagueTradeGrader({ leagueId, userId }).catch(() => null), { give, get, viewerSide: true }),
}

export const PLAYOFF_ODDS_UNAVAILABLE =
  'Playoff odds are not computed for a hypothetical trade: no engine here prices every team\'s real lineup against the real remaining schedule.'

/*
 * A draft pick anywhere in the sentence — the BROAD detector. Parsing into (season, round) is
 * `extractPickMentions`; this stays as its backstop, so a pick the parser could not read makes the
 * trade refuse instead of being evaluated without it (which would misstate that side's value).
 */
const ORDINAL_NOT_A_PICK = String.raw`(?![\s-]+(?:place|down|quarter|half|string|team|time|look|and\s+goal))`
const PICK_MENTION = new RegExp(
  [
    // "2027 1st", "2026 second"
    String.raw`\b(?:19|20)\d{2}\s+(?:1st|2nd|3rd|4th|first|second|third|fourth)s?\b`,
    // "first-round pick", "2nd rounder"
    String.raw`\b(?:1st|2nd|3rd|4th|first|second|third|fourth)[\s-]+(?:round(?:er)?s?|picks?)\b`,
    // "and a 1st" — dynasty shorthand; "1st place", "3rd down", "2nd string" are not picks
    String.raw`\b(?:1st|2nd|3rd|4th)s?\b` + ORDINAL_NOT_A_PICK,
    // "and a first" — but NOT a bare "first" ("Bijan for Puka first, or wait?")
    String.raw`\ban?\s+(?:first|second|third|fourth)\b` + ORDINAL_NOT_A_PICK,
    String.raw`\bfirsts\b`,
    String.raw`\b(?:draft\s+)?picks?\b(?!\s*up\b)`,
  ].join('|'),
  'i',
)

type Located = LocatedPlayer

/** True when the message has the shape of a trade between named players. */
export function looksLikeDescribedTrade(message: string): boolean {
  if (!splitSides(message)) return false
  return extractPlayerNameCandidates(message).length >= 2
}

/**
 * Evaluate the trade the message describes, or explain why it cannot be.
 * Returns null when the message is not a described trade at all.
 */
export async function buildTradeScenario(
  args: { message: string; leagueId: string; userId: string; playerSides?: { give: string[]; get: string[] }
    review?: { expectedAssetCount?: number; alternatives?: Parameters<typeof loadTradeAdvice>[0]['alternatives'] } },
  deps: TradeScenarioDeps = defaultDeps,
): Promise<TradeScenario | null> {
  const sides = splitSides(args.message)
  if (!sides) return null
  const candidates = args.playerSides
    ? [...args.playerSides.give, ...args.playerSides.get].filter((name) => extractPickMentions(name).picks.length === 0)
    : extractPlayerNameCandidates(args.message)
  /*
   * Picks per SIDE, because a pick belongs to whoever's side of "for" it is written on. A pick counts
   * toward "is this a trade at all", so "my 2027 1st for Puka Nacua" (one name) still qualifies.
   */
  const leftPicks = extractPickMentions(sides.left)
  const rightPicks = extractPickMentions(sides.right)
  const pickCount = leftPicks.picks.length + rightPicks.picks.length
  const mentionsPicks = pickCount > 0 || leftPicks.unclear || rightPicks.unclear || PICK_MENTION.test(args.message)
  if (candidates.length + pickCount < 2) return null

  const world = await deps.resolveWorld(args.leagueId).catch(() => null)
  if (!world) {
    return { status: 'unresolved', reason: 'no_league_world', detail: 'The league could not be loaded to compare rosters.' }
  }

  /*
   * 🛑 PICKS ARE PRICED ONLY WHERE A PICK MARKET EXISTS — A DYNASTY LEAGUE. There the evaluator
   * reads FantasyCalc's own dynasty pick prices, on the same scale as the players. Anywhere else a
   * pick would be priced off a curve in a different currency from the players beside it, so the
   * trade is refused as before rather than graded on a guess.
   */
  if (mentionsPicks) {
    /*
     * ⚠ THE OLD DETECTOR IS KEPT AS A BACKSTOP. If it sees a pick the parser turned into nothing,
     * evaluating would silently drop that asset from its side — so that case is "unclear" too.
     */
    const detectorOnly = pickCount === 0 && !leftPicks.unclear && !rightPicks.unclear
    const refusal = refusePicks(world, leftPicks, detectorOnly ? { ...rightPicks, unclear: true } : rightPicks)
    if (refusal) return refusal
  }

  const viewerRoster = viewerRosterOf(world, args.userId)
  if (!viewerRoster) {
    return {
      status: 'unresolved',
      reason: 'no_viewer_roster',
      detail: 'Your team in this league is not claimed or has no synced roster, so there is no "before" to compare.',
    }
  }
  const platform = world.provenance?.provider ?? null
  const space = playerIdSpaceFor({ platform, sport: world.league.sport })
  const foreign = rosterIdSpaceOf(platform) !== 'sleeper' || world.league.leagueType === 'c2c'
  // The lineup port can translate ESPN IDs to Sleeper IDs. Trade grounding needs the original provider IDs.
  const foreignRosterIds = foreign ? await deps.loadForeignRosterIds?.(args.leagueId).catch(() => null) : null
  if (foreign && !foreignRosterIds?.get(viewerRoster.rosterId)?.length) {
    return {
      status: 'unresolved',
      reason: 'roster_ids_unreadable',
      detail: `${FOREIGN_IDS_UNREADABLE}, so no roster in this league can be read to compare this trade.`,
    }
  }
  const rosterWorld = foreignRosterIds ? {
    ...world,
    rosters: world.rosters.map((roster) => ({ ...roster, playerIds: foreignRosterIds.get(roster.rosterId) ?? [] })),
  } : world
  const names = await deps.loadPlayerNames(world.league.sport, allRosteredIds(rosterWorld), platform, args.leagueId).catch(() => new Map())
  const byName = indexRosterNames(rosterWorld, names)

  const left: Located[][] = []
  const right: Located[][] = []
  const notRostered: string[] = []
  for (const raw of candidates) {
    const { candidate, hits } = findRosteredByName(byName, raw)
    const inLeft = args.playerSides ? args.playerSides.give.includes(raw) : sides.left.includes(candidate)
    const inRight = args.playerSides ? args.playerSides.get.includes(raw) : sides.right.includes(candidate)
    if (hits.length === 0) {
      /*
       * Over-generated candidates ("Should I", a team name) match nothing and are not players.
       * Only a candidate the ADJACENT side text treats as a trade piece could be a missing player,
       * and that cannot be told apart here — so an unmatched candidate is recorded, and it only
       * decides the outcome if a side ends up empty.
       */
      notRostered.push(candidate)
      continue
    }
    if (inLeft) left.push(hits)
    if (inRight) right.push(hits)
  }

  if (args.playerSides && notRostered.length) {
    return { status: 'unresolved', reason: 'players_not_rostered', detail: describeUnresolved('players_not_rostered', notRostered) }
  }

  /*
   * Orientation: the side the viewer GIVES is the one whose players are all on the viewer's
   * roster; the other side must come entirely from ONE other roster. Tried both ways, because
   * "trade X for Y" and "Y for X?" are both how people ask. A name on two rosters (the IDP Josh
   * Allen and the quarterback) is narrowed by which roster that side needs, and refused if that
   * still leaves more than one.
   */
  type Oriented =
    | {
        give: Located[]
        get: Located[]
        givePicks: PickMention[]
        getPicks: PickMention[]
        partnerRosterId: string
        /** Every team the viewer receives from, in mention order; length 1 for a two-team trade. */
        partnerRosterIds: string[]
        /** Which partner sends the received picks (all of them come from one named team). */
        getPicksFrom: string
      }
    | { error: TradeScenarioUnresolvedReason }
  const orient = (
    giveSide: Located[][],
    getSide: Located[][],
    givePicks: PickMention[],
    getPicks: PickMention[],
  ): Oriented => {
    if (giveSide.length + givePicks.length === 0 || getSide.length + getPicks.length === 0) {
      return { error: 'players_not_rostered' }
    }
    /*
     * The partner is identified by the players you would RECEIVE. With only picks on that side, the
     * one other signal is the pick's bracketed original owner — "2028 2nd Rd (JeffersonTD)", as a
     * Sleeper trade card writes it (2026-09-30). Accepted only when every received pick names the
     * same manager and that manager is exactly one other roster; otherwise refused, and the reply
     * asks for a name.
     */
    const pickOwnerRoster = getSide.length === 0 ? rosterNamedByPickOwners(world, getPicks, viewerRoster.rosterId) : null
    if (getSide.length === 0 && !pickOwnerRoster) return { error: 'pick_partner_unclear' }
    const give: Located[] = []
    for (const hits of giveSide) {
      const mine = hits.filter((h) => h.rosterId === viewerRoster.rosterId)
      if (mine.length !== 1) return { error: mine.length > 1 ? 'ambiguous_player' : 'sides_unclear' }
      give.push(mine[0]!)
    }
    const partnerIds = new Set<string>()
    const get: Located[] = []
    for (const hits of getSide) {
      const theirs = hits.filter((h) => h.rosterId !== viewerRoster.rosterId)
      if (theirs.length === 0) return { error: 'sides_unclear' }
      if (theirs.length > 1) return { error: 'ambiguous_player' }
      get.push(theirs[0]!)
      partnerIds.add(theirs[0]!.rosterId)
    }
    if (pickOwnerRoster) partnerIds.add(pickOwnerRoster)
    if (partnerIds.size === 1) {
      const only = [...partnerIds][0]!
      return { give, get, givePicks, getPicks, partnerRosterId: only, partnerRosterIds: [only], getPicksFrom: only }
    }
    /*
     * A 3- or 4-team trade (owner, 2026-11-30: "grade your side"). The viewer's side is fully known —
     * everything given against everything received — so it is graded. Received picks must say whose they
     * are ("2027 1st (TeamB)"): with two or more partners, "a 1st" could be anyone's.
     */
    if (partnerIds.size > MAX_TRADE_PARTNERS) return { error: 'multiple_partners' }
    let picksFrom = pickOwnerRoster
    if (getPicks.length > 0 && !picksFrom) {
      picksFrom = rosterNamedByPickOwners(world, getPicks, viewerRoster.rosterId)
      if (!picksFrom) return { error: 'pick_partner_unclear' }
      partnerIds.add(picksFrom)
      if (partnerIds.size > MAX_TRADE_PARTNERS) return { error: 'multiple_partners' }
    }
    const ids = [...partnerIds]
    return { give, get, givePicks, getPicks, partnerRosterId: ids[0]!, partnerRosterIds: ids, getPicksFrom: picksFrom ?? ids[0]! }
  }

  const forward = orient(left, right, leftPicks.picks, rightPicks.picks)
  const backward = orient(right, left, rightPicks.picks, leftPicks.picks)
  const chosen = 'give' in forward ? forward : 'give' in backward ? backward : null
  if (!chosen) {
    const reason = ('error' in forward ? forward.error : 'sides_unclear') as TradeScenarioUnresolvedReason
    return { status: 'unresolved', reason, detail: describeUnresolved(reason, notRostered) }
  }

  const toAsset = (p: Located, from: string, to: string): TradeAssetSummary => ({
    fromRosterId: from,
    toRosterId: to,
    assetType: 'player',
    playerId: p.playerId,
    itemReference: p.playerId,
    playerName: p.name,
    position: p.position,
    faabAmount: null,
  })
  /*
   * ⚠ ASSUMED TO BE THE GIVING TEAM'S OWN PICK, AND THE PROMPT SAYS SO. "My 2027 1st" is almost
   * always that, but a traded-in pick has a different original owner and so a different likely
   * slot. The value is the round AVERAGE either way, which is exactly the uncertainty an unknown
   * slot carries.
   */
  const toPickAsset = (p: PickMention, from: string, to: string): TradeAssetSummary => ({
    fromRosterId: from,
    toRosterId: to,
    assetType: p.pool === 'devy' ? 'devy_pick' : 'draft_pick',
    playerId: null,
    playerName: null,
    faabAmount: null,
    itemReference: `pick:${p.season}:${p.round}:${from}`,
    pickSeason: p.season,
    pickRound: p.round,
    pickOriginalRosterId: from,
    pickLabel: pickLabel(p),
  })
  const multiTeam = chosen.partnerRosterIds.length > 1
  const assets = [
    ...chosen.give.map((p) => toAsset(p, viewerRoster.rosterId, chosen.partnerRosterId)),
    ...chosen.givePicks.map((p) => toPickAsset(p, viewerRoster.rosterId, chosen.partnerRosterId)),
    ...chosen.get.map((p) => toAsset(p, chosen.partnerRosterId, viewerRoster.rosterId)),
    ...chosen.getPicks.map((p) => toPickAsset(p, chosen.partnerRosterId, viewerRoster.rosterId)),
  ]
  /*
   * A multi-team trade's RECEIVED assets, each from the team that really sends it. What the viewer GIVES has
   * no known destination ("who gets Bijan?" is rarely in the sentence), so no movement is invented for it:
   * the viewer's lineup counts those players as released (`viewerReleasedPlayerIds`), which is all the
   * viewer's own before/after needs.
   */
  const incomingAssets = [
    ...chosen.get.map((p) => toAsset(p, p.rosterId, viewerRoster.rosterId)),
    ...chosen.getPicks.map((p) => toPickAsset(p, chosen.getPicksFrom, viewerRoster.rosterId)),
  ]

  /* Players by name and picks by season/round — what the one grader prices (see `tradeGradeInputs`). */
  const gradeSide = (players: Located[], picks: PickMention[]): GradeInputs => ({
    assets: [
      ...players.map((p) => {
        const identity = names.get(p.playerId)
        return gradePlayerFromRoster({ id: p.playerId, name: p.name, position: p.position, space,
          identity: { ok: true, name: p.name, position: p.position, sleeperId: identity?.sleeperId, externalId: identity?.externalId },
        })
      }),
      ...picks.map((p) => {
        const owners = pickOwnerTeams(world, p.owner)
        const originalRosterId = owners.length === 1 ? owners[0]?.source?.sourceTeamId : null
        return { kind: 'pick' as const, year: p.season as number, round: p.round,
          ...(p.draftSide ? { draftSide: p.draftSide } : {}), ...(p.pool ? { pool: p.pool } : {}),
          ...(originalRosterId ? { originalRosterId } : {}) }
      }),
    ],
    unpriceable: [],
  })
  /*
   * ONE CALL TO THE ONE TRADE ENGINE (design step 7, 2026-09-27). `evaluateTrade` joins the grade and
   * the canonical lineup effect — both the same halves this used to call separately — and saves the
   * receipt every other surface reads, so the letter Chimmy states is a record, not a recital. The
   * already-loaded world is handed to the evaluator so the league is not read twice.
   *
   * ⚠ A LINEUP THAT CANNOT BE COMPUTED NO LONGER REFUSES THE TRADE. It used to return
   * `evaluation_failed` and drop a perfectly good grade with it; the engine now keeps the grade and
   * says why the lineup is missing (`canonicalError`).
   */
  const give = gradeSide(chosen.give, chosen.givePicks)
  const get = gradeSide(chosen.get, chosen.getPicks)
  const receipt = await evaluateTrade(
    {
      surface: 'chimmy',
      leagueId: args.leagueId,
      userId: args.userId,
      give,
      get,
      viewerSide: true,
      // The one engine's lineup half is two-team only; a multi-team lineup is computed below instead.
      canonical: foreign || multiTeam ? null : {
        proposerRosterId: viewerRoster.rosterId,
        receiverRosterId: chosen.partnerRosterId,
        participantRosterIds: [viewerRoster.rosterId, chosen.partnerRosterId],
        assets,
        currentSeason: world.league.season ?? null,
        includeRosterImpact: true,
      },
    },
    {
      grade: (input) => deps.grade({ leagueId: args.leagueId, userId: args.userId, give: input.give, get: input.get }),
      // The world is already loaded; the evaluator must not load it a second time.
      evaluateCanonical: (a) => deps.evaluate(a, { resolveWorld: async () => world }),
      ...(deps.saveReceipt ? { saveReceipt: deps.saveReceipt } : {}),
    },
  )
  const grade = receipt.grade
  const expectedAssets = args.review?.expectedAssetCount
  const advice = !multiTeam && (args.review || foreign) &&
    (expectedAssets == null || expectedAssets === give.assets.length + get.assets.length)
    ? await deps.loadAdvice?.({
        leagueId: args.leagueId, userId: args.userId, viewerRosterId: viewerRoster.rosterId, opponentRosterId: chosen.partnerRosterId,
        grade, give: give.assets, get: get.assets, alternatives: args.review?.alternatives,
      }).catch(() => null)
    : null
  const leagueAdvice = advice?.you ? advice : null
  const teamNameOf = (rosterId: string) => {
    const teamId = world.rosters.find((r) => r.rosterId === rosterId)?.teamId ?? null
    const team = world.teams.find((t) => t.teamId === teamId) ?? null
    return team?.displayName || team?.ownerName || 'another team'
  }
  const partnerTeamId = world.rosters.find((r) => r.rosterId === chosen.partnerRosterId)?.teamId ?? null
  const partnerTeam = world.teams.find((t) => t.teamId === partnerTeamId) ?? null

  const viewerTeam = world.teams.find(t => t.teamId === viewerRoster.teamId)
  /* The viewer's lineup in a multi-team trade: incoming from each real sender, outgoing as released. */
  const multiImpact = multiTeam && !foreign
    ? await deps
        .evaluate(
          {
            leagueId: args.leagueId,
            proposalId: `proposal:${args.leagueId}:chimmy-multi`,
            proposerRosterId: viewerRoster.rosterId,
            receiverRosterId: chosen.partnerRosterId,
            viewerRosterId: viewerRoster.rosterId,
            assets: incomingAssets,
            viewerReleasedPlayerIds: chosen.give.map((p) => p.playerId),
            currentSeason: world.league.season ?? null,
            includeRosterImpact: true,
          },
          { resolveWorld: async () => world },
        )
        .then((e) => e.rosterImpact ?? null)
        .catch(() => null)
    : null
  const impact = multiTeam
    ? multiImpact
    : receipt.canonical?.participants.find((p) => p.rosterId === viewerRoster.rosterId)?.rosterImpact ?? null
  const canonicalLineup: TradeScenarioLineup | null =
    impact &&
    impact.startingPointsBefore != null &&
    impact.startingPointsAfter != null &&
    impact.startingPointsDelta != null
      ? {
          before: impact.startingPointsBefore,
          after: impact.startingPointsAfter,
          delta: impact.startingPointsDelta,
          unit: impact.unit,
        }
      : null

  const lineup = leagueAdvice?.you?.lineup ?? canonicalLineup
  const strip = (p: Located): ScenarioPlayer => ({ playerId: p.playerId, name: p.name, position: p.position })
  const stripPick = (p: PickMention, owner: string): ScenarioPlayer => ({
    playerId: `pick:${p.season}:${p.round}:${owner}`,
    name: pickLabel(p),
    position: null,
  })
  const tradedPicks = chosen.givePicks.length + chosen.getPicks.length
  return {
    kind: 'trade',
    status: 'ready',
    give: [...chosen.give.map(strip), ...chosen.givePicks.map((p) => stripPick(p, viewerRoster.rosterId))],
    get: [...chosen.get.map(strip), ...chosen.getPicks.map((p) => stripPick(p, multiTeam ? chosen.getPicksFrom : chosen.partnerRosterId))],
    partnerTeamName: multiTeam
      ? joinNames(chosen.partnerRosterIds.map(teamNameOf))
      : partnerTeam?.displayName || partnerTeam?.ownerName || 'the other team',
    ...(multiTeam
      ? {
          partners: chosen.partnerRosterIds.map((rosterId) => ({
            teamName: teamNameOf(rosterId),
            sends: [
              ...chosen.get.filter((p) => p.rosterId === rosterId).map(strip),
              ...(chosen.getPicksFrom === rosterId ? chosen.getPicks.map((p) => stripPick(p, rosterId)) : []),
            ],
          })),
        }
      : {}),
    ...(leagueAdvice ? { leagueAdvice, recommendation: {
      action: leagueAdvice.action === 'review' ? 'hold' : leagueAdvice.action,
      explanation: leagueAdvice.headline,
    } } : grade.graded ? { recommendation: { action: grade.action, explanation: grade.recommendation } } : {}),
    ...(viewerTeam?.record ? { competitiveContext: { ...viewerTeam.record, rank: viewerTeam.rank } } : {}),
    unpricedExcluded: leagueAdvice?.you?.lineup
      ? leagueAdvice.you.lineup.missingProjectionCount ?? 0
      : impact?.unpricedExcluded ?? 0,
    depthChanges: impact?.depth?.filter(d => d.rosteredDelta !== 0).map(d => ({ position: d.position,
      before: d.rosteredBefore, after: d.rosteredAfter })) ?? [],
    ...(tradedPicks > 0 ? { picks: tradedPicks } : {}),
    value: grade.graded
      ? {
          given: grade.giveValue,
          received: grade.getValue,
          delta: grade.getValue - grade.giveValue,
          grade: grade.letter,
          coveragePct: 100,
          coverageStatus: 'complete' as const,
          label: grade.label,
          basis: grade.basis,
          withheld: null,
          // A multi-team trade grades the viewer's side only: where the viewer's players go is not known.
          // The letter the Trade Center shows them: their own team's when their roster was read, else league value.
          partnerGrade: multiTeam ? null : grade.partnerLetter,
          ...(!multiTeam && grade.partnerLetterBasis === 'their_team' ? { partnerForTheirTeam: true } : {}),
          ...(!multiTeam && grade.standingNotes ? { standingNotes: grade.standingNotes } : {}),
          marketGrade: grade.letterBasis === 'your_team' && grade.market ? grade.market.letter : null,
          marketEvidence: marketEvidenceOf(grade),
          ...(grade.divisionImpacts ? { divisionImpacts: grade.divisionImpacts } : {}),
          adjustmentReasons: adjustmentEvidenceOf(grade),
          pickEvidence: grade.lines.flatMap((line) => {
            if (line.assetKind !== 'pick') return []
            if (line.source === 'fantasycalc_pick_slot') return [line.name + ' uses its known draft slot.']
            if (line.source === 'fantasycalc_pick_projected') return [line.name + ' uses a projected draft slot based on its original team.']
            if (line.source === 'fantasycalc_pick_overall_estimate') return [line.name + ' uses an estimated overall selection for this league size.']
            return []
          }),
        }
      : {
          given: null,
          received: null,
          delta: null,
          grade: null,
          coveragePct: 0,
          coverageStatus: 'blocked' as const,
          label: null,
          basis: grade.basis,
          withheld: grade.reason,
          ...(grade.divisionImpacts ? { divisionImpacts: grade.divisionImpacts } : {}),
        },
    receiptId: receipt.receiptId,
    lineup,
    lineupWeek: leagueAdvice?.you?.lineup ? null : impact?.week ?? null,
    lineupUnavailable: lineup ? null : leagueAdvice?.you?.rosterGap ?? impact?.blockedReason ?? receipt.canonicalError ?? 'The starting lineup could not be priced for this league.',
    playoffOdds: { available: false, reason: PLAYOFF_ODDS_UNAVAILABLE },
  }
}

/**
 * The one other roster every one of these picks names as its original owner, or null. Names compare
 * on letters and digits only ("@JeffersonTD" and "JeffersonTD" meet), against the team's owner and
 * display name. Exported for tests.
 */
export function rosterNamedByPickOwners(
  world: Pick<CanonicalWorld, 'teams' | 'rosters'>,
  picks: readonly PickMention[],
  viewerRosterId: string,
): string | null {
  if (picks.length === 0) return null
  const owners = new Set(picks.map((p) => pickOwnerKey(p.owner)))
  if (owners.size !== 1 || owners.has('')) return null
  const teamIds = new Set(pickOwnerTeams(world, picks[0]?.owner).map((t) => t.teamId))
  const rosterIds = new Set(
    world.rosters.filter((r) => r.teamId != null && teamIds.has(r.teamId) && r.rosterId !== viewerRosterId).map((r) => r.rosterId),
  )
  return rosterIds.size === 1 ? [...rosterIds][0]! : null
}

/** Why a trade that names picks cannot be evaluated, or null when every pick is usable. */
function refusePicks(
  world: CanonicalWorld,
  left: { picks: PickMention[]; unclear: boolean },
  right: { picks: PickMention[]; unclear: boolean },
): TradeScenario | null {
  if (!world.league.isDynasty) {
    return {
      status: 'unresolved',
      reason: 'includes_picks',
      detail:
        'This trade includes a draft pick. Picks are only compared in dynasty leagues, where they have a market price on the same scale as the players; in this league one would be a guess.',
    }
  }
  if (left.unclear || right.unclear) {
    return {
      status: 'unresolved',
      reason: 'pick_unclear',
      detail: 'A draft pick is mentioned but I could not tell which one — name each pick with its year and round, like "2027 1st".',
    }
  }
  const all = [...left.picks, ...right.picks]
  if (all.some((p) => p.season == null)) {
    return {
      status: 'unresolved',
      reason: 'pick_season_unclear',
      detail: 'A draft pick is named without its year, and picks from different drafts do not price the same — say which year, like "2027 1st".',
    }
  }
  const season = world.league.season
  if (season != null && all.some((p) => (p.season as number) < season)) {
    return {
      status: 'unresolved',
      reason: 'pick_season_past',
      detail: `A draft pick named is from a draft before the ${season} season, so it has already been used.`,
    }
  }
  return null
}

function describeUnresolved(reason: TradeScenarioUnresolvedReason, notRostered: string[]): string {
  switch (reason) {
    case 'players_not_rostered':
      return notRostered.length
        ? `Not every player named is on a roster in this league (${notRostered.slice(0, 4).join(', ')}), so this is not a trade between two teams here.`
        : 'Not every player named is on a roster in this league.'
    case 'ambiguous_player':
      return 'A player name matches more than one rostered player in this league, so the trade is ambiguous.'
    case 'multiple_partners':
      return `The players you would receive are on more than ${MAX_TRADE_PARTNERS} other teams; trades of up to ${MAX_TRADE_PARTNERS + 1} teams are compared.`
    case 'pick_partner_unclear':
      return 'It is not clear whose draft picks you would receive — name the team each pick comes from (or at least one player from the other team).'
    default:
      return 'It is not clear which players you would give and which you would get — one side must be on your roster and the other on one other team.'
  }
}

const fmt = (n: number | null, digits = 1) => (n == null ? 'unknown' : n.toFixed(digits))
const signed = (n: number, digits = 1) => `${n >= 0 ? '+' : ''}${n.toFixed(digits)}`
const list = (ps: ScenarioPlayer[]) => ps.map((p) => (p.position ? `${p.name} (${p.position})` : p.name)).join(', ')

/** The prompt block. Deterministic, so the model repeats numbers rather than inventing them. */
export function renderTradeScenarioBlock(scenario: TradeScenario): string {
  if (scenario.status === 'unresolved') {
    return [
      'TRADE SCENARIO: NOT COMPUTED.',
      scenario.detail,
      'Do not present a before/after comparison for this trade. Say plainly that it was not computed and why.',
    ].join('\n')
  }
  const s = scenario
  const lines = [
    "TRADE SCENARIO (computed from this league's real rosters by the AllFantasy trade evaluator — repeat these numbers, do not estimate your own):",
    ...(s.partners && s.partners.length > 1
      ? [
          `- A ${s.partners.length + 1}-team trade. You give: ${list(s.give)}. You get: ${s.partners.map((p) => `${list(p.sends)} from ${p.teamName}`).join('; ')}.`,
          "- Only YOUR side is graded: the sentence does not say which team receives each player you give, so the other teams' sides are not graded. Say so; do not grade them yourself.",
        ]
      : [`- You give: ${list(s.give)}. You get: ${list(s.get)} from ${s.partnerTeamName}.`]),
    /*
     * THE grade — the letter the Trade Center and the offer cards give this same deal. Said so in the
     * line, so the model does not present it as a second opinion.
     */
    s.value.grade
      ? `- League value (${s.value.basis ?? "this league's chart"}): you send ${fmt(s.value.given, 0)}, you receive ${fmt(s.value.received, 0)}` +
        (s.value.delta != null ? ` (${signed(s.value.delta, 0)})` : '') +
        (s.value.marketGrade
          // A your-team letter: the league values above adjusted for this user's roster need. Both letters are stated so
          // the model can never present the market letter as the user's grade, or the reverse.
          ? `; grade ${s.value.grade} for your team${s.value.label ? ` — ${s.value.label}` : ''}, taken on these league values adjusted for your roster's needs and your place in the standings; market grade ${s.value.marketGrade} on league value alone`
          : `; grade ${s.value.grade}${s.value.label ? ` — ${s.value.label}` : ''}`) +
        (s.value.partnerGrade ? ` (${s.partnerTeamName}'s side grades ${s.value.partnerGrade}${s.value.partnerForTheirTeam ? ' for their own team' : s.value.marketGrade ? ' on the market' : ''})` : '') +
        (s.value.standingNotes?.you ? `. Why your letter leans: ${s.value.standingNotes.you.replace(/\.$/, '')}` : '') +
        (s.value.standingNotes?.partner ? `. Why theirs leans: ${s.value.standingNotes.partner.replace(/\.$/, '')}` : '') +
        '. This is the same grade the Trade Center gives this trade. Quote these letters exactly; state no other grade.'
      : `- Grade: NOT GRADED — ${(s.value.withheld ?? "the trade could not be priced on this league's chart").replace(/\.$/, '')}. Do not grade it yourself.`,
    /*
     * The week and the rules are named in the line itself: this is ONE week under the league's own
     * scoring, and a model left to guess would call it a season rate.
     */
    /*
     * Why the values moved, measured from real completed trades. Chimmy is told to cite it — it is the evidence behind
     * the letter — and to keep the numbers and trade counts exactly as written, so "teams like you paid +8% across 210
     * trades" is never rounded into a different claim.
     */
    ...(s.value.marketEvidence?.length
      ? [
          '- Why values moved, measured from completed trades on AllFantasy (cite one or two of these when you explain the grade; keep every number and trade count exactly as written, and do not add facts that are not here):',
          ...s.value.marketEvidence.map((e) => `  • ${e}`),
        ]
      : []),
    ...(s.value.adjustmentReasons ?? []).map((reason) => '- League or roster adjustment · ' + reason),
    ...(s.leagueAdvice ? sharedTradeReviewLines(s) : []),
    !s.leagueAdvice?.you?.lineup && s.lineup
      ? `- Starting lineup, week ${s.lineupWeek ?? '(unknown)'} projections scored under this league's own rules: ${fmt(s.lineup.before)} before, ${fmt(s.lineup.after)} after (${signed(s.lineup.delta)}). This is one week, not the rest of the season — say so.`
      : s.lineup ? '' : `- Starting lineup unavailable · ${s.lineupUnavailable}`,
    s.leagueAdvice ? '' : s.playoffOdds.available ? `- Playoff scenario estimate: ${s.playoffOdds.before}% before, ${s.playoffOdds.after}% after. ${s.playoffOdds.reason}` : `- Playoff odds: not computed. ${s.playoffOdds.reason} Do not estimate them.`,
    ...(s.value.pickEvidence ?? []).map((note) => '- Draft evidence · ' + note),
    ...(tradePickBasis(s) === 'round'
      ? [
          // A pick the AllFantasy pick market repriced is priced on what managers paid for that round and draft, not
          // the FantasyCalc average — saying "FantasyCalc average" there would contradict the evidence line above.
          s.value.marketEvidence?.some((e) => e.includes('AllFantasy pick market'))
            ? "- Draft picks are valued at that round's price for that draft — on the AllFantasy pick market where shown above, the average dynasty market price (FantasyCalc) otherwise — and the exact slot is not known. Say so, and do not quote a slot."
            : "- Draft picks are valued at that round's average dynasty market price (FantasyCalc) — the exact slot is not known. Say so, and do not quote a slot.",
        ]
      : []),
    ...(tradePickBasis(s) === 'format' ? ['- Use the engine’s stated draft and prospect pricing basis. The comparison does not establish the final draft order.'] : []),
    // The saved evaluation, so the answer is a record every surface can read back.
    ...(s.receiptId ? [`- Evaluation receipt: ${s.receiptId}.`] : []),
  ]
  return lines.filter(Boolean).join('\n')
}
