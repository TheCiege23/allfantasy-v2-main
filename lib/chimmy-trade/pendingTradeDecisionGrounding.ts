import { managedRosterWhere } from '@/lib/league/rosterManager'
import 'server-only'

import { prisma } from '@/lib/prisma'
import { evaluateStoredTrade } from '@/lib/decision-os/trade/evaluateStoredTrade'
import { oneWorldPerBatch } from '@/lib/decision-os/trade/sharedWorld'
import { resolveCanonicalWorld } from '@/lib/decision-os/world'
import type { CanonicalWorld } from '@/lib/decision-os/world/facts'
import type { LoadedTrade, LoadedTradeAsset, TradeRef } from '@/lib/decision-os/trade/tradeRecord'
import { acceptedCoOwnerRosterId } from '@/lib/team-coowners/access'
import { rosterIdMapKeys } from '@/lib/core-app/rosterIdMatch'
import type { ChimmyTradeGrade } from '@/lib/chimmy/tradeGradeCheck'
import { marketEvidenceOf } from '@/lib/chimmy/marketEvidence'
import { letterRecordApplies } from '@/lib/chimmy-outcomes/engineRecord'
import { tradeLetterConfidence, type TradeLetterCalibration } from '@/lib/decision-os/trade/letterCalibration'
import { loadTradeLetterCalibration } from '@/lib/decision-os/trade/letterCalibrationStore'
import { PUBLIC_RECEIPT_SELECT, publicTradeDecisionReceipt } from '@/lib/league-trade-engine/tradeDecisionReceipt'
import {
  MULTI_TEAM_GRADE_WITHHELD,
  describeTradeTeamMoves,
  isMultiTeamTrade,
  joinTeamNames,
  tradePartiesPendingAcceptance,
  tradeTeamMoves,
} from '@/lib/redraft/tradeParticipants'

/**
 * PENDING INCOMING TRADES -> CHIMMY, each with the ONE grade attached.
 *
 * ⚠ WHY THIS EXISTS. `buildTradeContextForChimmy` already knows how to describe a
 * proposal, but only when it is HANDED a `proposalId` — and the chat route calls
 * it with none, so the proposal branch was unreachable on every request. Chimmy
 * could not see a trade sitting in the user's inbox, which is the single question
 * people open it to ask during a season.
 *
 * 🛑 THE LETTER IS THE ONE GRADE (design step 7, 2026-09-27). This used to print the
 * proposal-time `valueSnapshot.grade` — `canonicalFairnessGrade`, an A+..F scale of its
 * own that every other screen had retired — or, with `DECISION_OS_TRADE_LIVE` on, the
 * Decision OS shadow card's letter. Each proposal now goes through `evaluateStoredTrade`,
 * the path the trade screens and the commissioner review use, from the asker's side:
 * the same letter, a saved receipt, and this week's lineup effect while it is pending.
 *
 * ⚠ AllFantasy EVALUATES, IT NEVER ACTS. No create/accept/reject/counter/veto, no roster
 * or FAAB mutation. This module reads, grades, and explains.
 *
 * ⚠ NO NEW ROUTE. Composed into the existing `/api/chat/chimmy` alongside the
 * other `build*ContextForChimmy` adapters.
 */

/**
 * Offers graded in full in one answer. More than a few and the prompt block crowds out the rest of the grounding.
 *
 * 🛑 THIS WAS ALSO THE NUMBER READ (re-score 2026-11-17, build item 6). A user with five offers waiting got three,
 * under a header that said "(3)" — so Chimmy told them they had three trades waiting. Now up to `MAX_LISTED` are read,
 * the most urgent `MAX_GRADED` are graded, the rest are named, and the count is the real one.
 */
const MIN_GRADED = 3
/**
 * Up to this many are graded when time allows (owner's call, 2026-11-20: "grade more than 3"). The block is built
 * inside the packet's first-wave deadline (2,400 ms), and a block that misses it reaches Chimmy as nothing at all, so
 * an offer past the first `MIN_GRADED` is started only while the build is inside `EXTRA_GRADING_BUDGET_MS`. The graded
 * offers are always the soonest-expiring prefix, and the header states how many there are.
 */
const MAX_GRADED = 6
export const EXTRA_GRADING_BUDGET_MS = 1200
/** Offers read per answer; past this the block says there may be more, rather than implying the inbox is complete. */
export const MAX_LISTED = 10

/** Printed under an offer past the graded few, so Chimmy neither grades it itself nor implies it was looked at. */
const NOT_GRADED_HERE =
  '  Grade: not computed in this answer (only the offers expiring soonest are). Do NOT grade it yourself; if the user asks about it, say the trade inbox shows its grade.'

type PendingProposal = {
  id: string
  seasonId: string
  proposerRosterId: string
  receiverRosterId: string
  status: string
  vetoMode: string
  expiresAt: Date | null
  createdAt: Date
  proposerRoster: { teamName: string | null; ownerName: string } | null
  /** Multi-team trades only (3 or 4 teams): the teams beyond proposer + receiver. Empty or absent for two teams. */
  additionalRosterIds?: string[] | null
  acceptedRosterIds?: string[] | null
  /** The asker's team in this trade. Absent means the receiver, which is every two-team row. */
  viewerRosterId?: string
  /** Every team's display name, by roster id. Filled for multi-team rows. */
  teamNames?: Record<string, string>
  assets: Array<{
    fromRosterId: string
    toRosterId: string
    assetType: string
    playerId: string | null
    playerName: string | null
    metadata: unknown
  }>
}

function assetLabel(a: PendingProposal['assets'][number]): string {
  if (a.playerName) return a.playerName
  if (a.assetType === 'faab') {
    const amount = Number((a.metadata as Record<string, unknown> | null)?.amount ?? 0) || 0
    return `${amount} FAAB`
  }
  return a.assetType
}

function describeAssets(p: PendingProposal): string {
  const incoming = p.assets.filter((a) => a.toRosterId === p.receiverRosterId).map(assetLabel)
  const outgoing = p.assets.filter((a) => a.toRosterId === p.proposerRosterId).map(assetLabel)
  return `you receive [${incoming.join(', ') || 'nothing'}], you send [${outgoing.join(', ') || 'nothing'}]`
}

/**
 * An offer from a source other than the redraft proposal table: a native AllFantasy trade (`AfLeagueTrade`) or a
 * Sleeper offer from the provider ledger (`ProviderTradeOffer`). Graded and described through the stored-trade
 * evaluator, which loads either by reference — so no source needs its own asset shape here.
 */
export type StoredPendingOffer = { ref: TradeRef; from: string; expiresAt: Date | null }

export type PendingTradeDeps = {
  findProposals: (leagueId: string, userId: string) => Promise<PendingProposal[]>
  /** Native and provider offers awaiting this user's answer. */
  findStoredOffers: (leagueId: string, userId: string, limit: number) => Promise<StoredPendingOffer[]>
  evaluate: typeof evaluateStoredTrade
  /** The league's canonical world, loaded ONCE per build and handed to every evaluation as its own copy. */
  resolveWorld: (leagueId: string) => Promise<CanonicalWorld | null>
  /** The clock the extra-grading budget is measured on. */
  now: () => number
  /** Told the letters the one trade engine gave, so the chat route can hold the answer to them. */
  onGrade?: (grade: ChimmyTradeGrade) => void
  /**
   * How sure each letter is, from AllFantasy's graded redraft deals (`letterCalibration.ts`). Read once per build;
   * a null or a failed read means the grades are given exactly as before.
   */
  letterCalibration: () => Promise<TradeLetterCalibration | null>
  /**
   * A native 3, 4 or 5 team offer's grades, from its FROZEN receipt (the letters the offer card shows): each team's
   * letter by roster id, and the deal's fairness read. Null when the offer has no receipt. The stored-trade evaluator
   * grades two sides only and refuses such an offer, so this is where its letters come from.
   */
  multiTeamReceipt: (tradeId: string) => Promise<MultiTeamReceipt | null>
  /** The native rosters this user holds (their own or a co-owned one), to mark "you" in a multi-team offer. */
  viewerRosterIds: (leagueId: string, userId: string) => Promise<string[]>
}

/** Every team's letter in a multi-team offer (null when withheld), and the one-line fairness read. */
export type MultiTeamReceipt = { teams: Array<{ rosterId: string; letter: string | null }>; fairnessLabel: string | null }

/**
 * The Chimmy lines for a 3, 4 or 5 team offer's grades. PURE. Every team on one line with its letter; a team with
 * no letter is named without one, and Chimmy is told not to grade it.
 */
export function multiTeamGradeLines(
  multi: MultiTeamReceipt,
  nameOf: (rosterId: string) => string,
  viewerRosterIds: ReadonlySet<string>,
): { lines: string[]; letters: string[]; summary: string } | null {
  const graded = multi.teams.filter((t) => t.letter)
  if (graded.length === 0) return null
  const who = (rosterId: string) => (viewerRosterIds.has(rosterId) ? `you (${nameOf(rosterId)})` : nameOf(rosterId))
  const list = multi.teams.map((t) => `${who(t.rosterId)} ${t.letter ?? 'no letter'}`).join(', ')
  const withheld = multi.teams.length > graded.length ? ' A team with no letter has no grade; do not grade it yourself.' : ''
  return {
    lines: [
      `  Grades (the one AllFantasy grade, each team on what it sends against what it gets, the same the offer card shows): ${list}.` +
        (multi.fairnessLabel ? ` Across all ${multi.teams.length} teams: ${multi.fairnessLabel}.` : '') + withheld,
    ],
    letters: [...new Set(graded.map((t) => t.letter!))],
    summary: `AllFantasy grades this ${multi.teams.length}-team offer: ${graded.map((t) => `${t.letter} for ${viewerRosterIds.has(t.rosterId) ? 'you' : nameOf(t.rosterId)}`).join(', ')}.`,
  }
}

const PENDING_SELECT = {
  id: true,
  seasonId: true,
  proposerRosterId: true,
  receiverRosterId: true,
  additionalRosterIds: true,
  acceptedRosterIds: true,
  status: true,
  vetoMode: true,
  expiresAt: true,
  createdAt: true,
  proposerRoster: { select: { teamName: true, ownerName: true } },
  assets: {
    select: {
      fromRosterId: true,
      toRosterId: true,
      assetType: true,
      playerId: true,
      playerName: true,
      metadata: true,
    },
  },
} as const

/**
 * The asker's team ids in this league. A multi-team trade lists its third and fourth teams in
 * `additionalRosterIds`, a plain id list rather than a relation, so finding the offers that wait on
 * the asker as one of those teams needs the ids. Unreadable reads as none, which leaves exactly the
 * receiver offers this block always showed.
 */
async function myRedraftRosterIds(leagueId: string, userId: string): Promise<string[]> {
  return Promise.resolve()
    .then(() => prisma.redraftRoster.findMany({ where: { leagueId, ownerId: userId }, select: { id: true } }))
    .then((rows) => rows.map((r) => r.id))
    .catch(() => [])
}

async function teamNamesFor(rosterIds: string[]): Promise<Record<string, string>> {
  if (rosterIds.length === 0) return {}
  const rows = await Promise.resolve()
    .then(() => prisma.redraftRoster.findMany({ where: { id: { in: rosterIds } }, select: { id: true, teamName: true, ownerName: true } }))
    .catch(() => [] as Array<{ id: string; teamName: string | null; ownerName: string }>)
  return Object.fromEntries(rows.map((r) => [r.id, r.teamName?.trim() || r.ownerName || 'a team']))
}

const defaultDeps: PendingTradeDeps = {
  findProposals: async (leagueId, userId) => {
    const incoming = (await prisma.redraftTradeProposal.findMany({
      where: {
        leagueId,
        status: 'pending',
        // Incoming only: a proposal this user SENT is not awaiting their answer.
        // Keyed through the roster relation because proposals carry roster ids,
        // never user ids.
        receiverRoster: { ownerId: userId },
      },
      orderBy: { createdAt: 'desc' },
      take: MAX_LISTED,
      select: PENDING_SELECT,
    })) as unknown as PendingProposal[]
    // A multi-team offer also waits on its third and fourth teams (lib/redraft/tradeParticipants.ts).
    const mine = incoming.length < MAX_LISTED ? await myRedraftRosterIds(leagueId, userId) : []
    const asExtraTeam = mine.length
      ? ((await prisma.redraftTradeProposal.findMany({
          where: { leagueId, status: 'pending', additionalRosterIds: { hasSome: mine } },
          orderBy: { createdAt: 'desc' },
          take: MAX_LISTED,
          select: PENDING_SELECT,
        })) as unknown as PendingProposal[]).map((p) => ({
          ...p,
          viewerRosterId: (p.additionalRosterIds ?? []).find((id) => mine.includes(id)),
        }))
      : []
    const seen = new Set<string>()
    const merged = [...incoming, ...asExtraTeam]
      .filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)))
      .slice(0, MAX_LISTED)
    const multi = merged.filter((p) => isMultiTeamTrade(p))
    if (multi.length === 0) return merged
    const names = await teamNamesFor([
      ...new Set(multi.flatMap((p) => [p.proposerRosterId, p.receiverRosterId, ...(p.additionalRosterIds ?? [])])),
    ])
    return merged.map((p) => (isMultiTeamTrade(p) ? { ...p, teamNames: names } : p))
  },
  findStoredOffers: (leagueId, userId, limit) => findStoredPendingOffers(leagueId, userId, limit),
  evaluate: evaluateStoredTrade,
  resolveWorld: (leagueId) => resolveCanonicalWorld(leagueId),
  now: () => Date.now(),
  letterCalibration: () => loadTradeLetterCalibration(),
  viewerRosterIds: (leagueId, userId) => nativeRosterIdsOf(leagueId, userId),
  multiTeamReceipt: async (tradeId) => {
    const snapshot = prisma.tradeDecisionSnapshot
      ? await prisma.tradeDecisionSnapshot.findFirst({ where: { tradeId }, select: PUBLIC_RECEIPT_SELECT })
      : null
    if (!snapshot) return null
    const receipt = publicTradeDecisionReceipt(snapshot)
    return {
      teams: receipt.participantDecisions.map((p) => ({ rosterId: p.rosterId, letter: p.grade && /^[A-F]$/.test(p.grade) ? p.grade : null })),
      fairnessLabel: receipt.fairness?.label ?? null,
    }
  },
}

/**
 * 🛑 CHIMMY COULD NOT SEE MOST OFFERS (2026-11-16). `findProposals` reads only `redraft_trade_proposals`, which
 * holds no rows in production. A native AllFantasy offer lives in `AfLeagueTrade`; a Sleeper offer is written to
 * `ProviderTradeOffer` by the 5-minute offer sweep. Neither reached the chat, so "should I accept this trade?"
 * got "you have no pending trades" while the offer sat in the user's inbox. Both are read here, newest first:
 *
 *   - native: `status = 'pending'` and the receiving roster is one this user holds (their own or a co-owned one);
 *   - Sleeper: `status = 'pending'`, the user's team is a party, did not send it and has not agreed yet
 *     (the ledger's "needs you" bucket — `lib/provider-trades/providerTradeOfferReads.ts`).
 *
 * Each read fails on its own: one source being unreadable leaves the other's offers in place.
 */
async function findStoredPendingOffers(leagueId: string, userId: string, limit: number): Promise<StoredPendingOffer[]> {
  if (limit <= 0) return []
  const teamName = async (externalId: string | null | undefined): Promise<string> => {
    if (!externalId) return 'another manager'
    const team = await prisma.leagueTeam
      .findFirst({ where: { leagueId, externalId: { in: rosterIdMapKeys(externalId) } }, select: { teamName: true, ownerName: true } })
      .catch(() => null)
    return team?.teamName?.trim() || team?.ownerName?.trim() || 'another manager'
  }

  const managerName = async (ownerId: string | null | undefined): Promise<string> => {
    if (!ownerId) return 'another manager'
    const [team, user] = await Promise.all([
      prisma.leagueTeam.findFirst({ where: { leagueId, claimedByUserId: ownerId }, select: { teamName: true } }).catch(() => null),
      prisma.appUser.findUnique({ where: { id: ownerId }, select: { displayName: true, username: true } }).catch(() => null),
    ])
    return team?.teamName?.trim() || user?.displayName?.trim() || user?.username?.trim() || 'another manager'
  }

  const native = await (async (): Promise<StoredPendingOffer[]> => {
    const mine = await nativeRosterIdsOf(leagueId, userId)
    if (mine.length === 0) return []
    const rows = await prisma.afLeagueTrade.findMany({
      where: { leagueId, status: 'pending', receiverRosterId: { in: mine } },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: { id: true, expiresAt: true, proposerRoster: { select: { platformUserId: true } } },
    })
    return Promise.all(
      rows.map(async (t) => ({
        ref: { kind: 'af', tradeId: t.id } as TradeRef,
        // A native roster id is ours, not a provider's: the sender is named by the roster's owner.
        from: await managerName(t.proposerRoster?.platformUserId),
        expiresAt: t.expiresAt,
      })),
    )
  })().catch(() => [] as StoredPendingOffer[])

  const provider = await (async (): Promise<StoredPendingOffer[]> => {
    const team = await prisma.leagueTeam.findFirst({ where: { leagueId, claimedByUserId: userId }, select: { externalId: true } })
    if (!team?.externalId) return []
    // The ledger stores the plain provider id ("1"), and an `externalId` can be zero-padded ("0001").
    const me = rosterIdMapKeys(team.externalId).slice(-1)[0]!
    /*
     * Sleeper and ESPN (2026-11-27): the ESPN offer sweep (`lib/provider-trades/syncEspnTradeOffers.ts`)
     * writes the same ledger, holding only offers this user's own team sent or received. An ESPN offer
     * past its stated expiry is gone on ESPN even before the sweep marks it.
     */
    const rows = await prisma.providerTradeOffer.findMany({
      where: { leagueId, provider: { in: ['sleeper', 'espn'] }, status: 'pending', rosterIds: { has: me } },
      orderBy: [{ proposedAt: 'desc' }, { firstSeenAt: 'desc' }],
      take: limit * 2,
      select: { provider: true, providerTradeId: true, proposedByRosterId: true, consentedRosterIds: true, expiresAt: true },
    })
    const nowMs = Date.now()
    const needsMe = rows
      .filter((o) => o.proposedByRosterId !== me && !o.consentedRosterIds.includes(me))
      .filter((o) => !o.expiresAt || o.expiresAt.getTime() > nowMs)
      .slice(0, limit)
    return Promise.all(
      needsMe.map(async (o) => ({
        ref: { kind: 'provider', provider: o.provider === 'espn' ? 'espn' : 'sleeper', providerTradeId: o.providerTradeId } as TradeRef,
        from: await teamName(o.proposedByRosterId),
        expiresAt: o.expiresAt,
      })),
    )
  })().catch(() => [] as StoredPendingOffer[])

  return [...native, ...provider].slice(0, limit)
}

/**
 * Every two-team offer awaiting this user's answer, by reference — the set the counter-offer tool accepts an id
 * from (`lib/chimmy-trade/pendingCounterOffers.ts`). A multi-team proposal is left out: it is not graded, so it
 * has no counter either. Throws when the redraft table cannot be read; unreadable is not "none".
 */
export async function listPendingOfferRefs(leagueId: string, userId: string): Promise<TradeRef[]> {
  const proposals = await defaultDeps.findProposals(leagueId, userId)
  const stored = await findStoredPendingOffers(leagueId, userId, 10)
  return [
    ...proposals.filter((p) => !isMultiTeamTrade(p)).map((p): TradeRef => ({ kind: 'redraft', proposalId: p.id })),
    ...stored.map((o) => o.ref),
  ]
}

/** The native rosters this user holds in the league: their own, and a team they co-own. Never throws. */
async function nativeRosterIdsOf(leagueId: string, userId: string): Promise<string[]> {
  const owned = await prisma.roster
    .findMany({ where: managedRosterWhere(leagueId, userId), select: { id: true } })
    .then((rows) => rows.map((r) => r.id))
    .catch(() => [] as string[])
  const coOwned = await acceptedCoOwnerRosterId(leagueId, userId).catch(() => null)
  return [...new Set([...owned, ...(coOwned ? [coOwned] : [])])]
}

/** The id printed beside an offer, and the one the counter tool takes. */
export function pendingOfferId(ref: TradeRef): string {
  return ref.kind === 'af' ? ref.tradeId : ref.kind === 'redraft' ? ref.proposalId : ref.providerTradeId
}

/** When the user gets less than they give, point Chimmy at the counter engine rather than letting it invent one. */
function counterHint(r: EvaluatedTrade, id: string): string[] {
  const g = r.receipt.grade
  return g.graded && g.getValue < g.giveValue
    ? [`  This offer has the user receiving less than they send. For counter-offers call suggest_counter_offer with offer_id "${id}"; never make one up.`]
    : []
}

function loadedAssetLabel(a: LoadedTradeAsset): string {
  if (a.kind === 'player') return a.name
  if (a.kind === 'pick') return a.label
  return `${a.amount} FAAB`
}

/** "you receive [...], you send [...]" from the evaluator's own loaded trade, on the side the grade is from. */
function describeLoadedTrade(trade: LoadedTrade, perspectiveTeamId: string): string {
  const mine = trade.sideA.teamId === perspectiveTeamId ? trade.sideA : trade.sideB
  const theirs = mine === trade.sideA ? trade.sideB : trade.sideA
  const list = (assets: LoadedTradeAsset[]) => assets.map(loadedAssetLabel).join(', ') || 'nothing'
  // An ESPN conditional drop: released when the trade executes, received by nobody. Named, never folded into a side.
  const drops = [
    ...(theirs.drops?.length ? [`they drop [${list(theirs.drops)}]`] : []),
    ...(mine.drops?.length ? [`you drop [${list(mine.drops)}] (counted in what you give up)`] : []),
  ]
  return `you receive [${list(theirs.gives)}], you send [${list(mine.gives)}]${drops.length ? `, and ${drops.join(', and ')}` : ''}`
}

/**
 * A 3- or 4-team offer: every team and what each gives and gets, the asker's own half, and who has
 * still to accept. 🛑 NOT GRADED, ON PURPOSE: the one grade, the league values and the lineup effect
 * all compare two sides, and a multi-team trade has no "other side". It is not sent to the evaluator
 * (which refuses it anyway) and no letter is handed to the answer check.
 */
function describeMultiTeamProposal(p: PendingProposal, from: string): string[] {
  const moves = tradeTeamMoves(p, p.assets)
  const nameOf = (id: string) => p.teamNames?.[id] ?? (id === p.proposerRosterId ? from : 'another team')
  const viewer = p.viewerRosterId ?? p.receiverRosterId
  const mine = moves.find((m) => m.rosterId === viewer)
  const waitingOn = tradePartiesPendingAcceptance(p).map(nameOf)
  return [
    `- Proposal ${p.id} from ${from}: a ${moves.length}-team trade between ${joinTeamNames(moves.map((m) => nameOf(m.rosterId)))}. ` +
      `${describeTradeTeamMoves(moves, nameOf, assetLabel).join('; ')}. ` +
      `Your team is ${nameOf(viewer)}: you receive [${mine?.gets.map(assetLabel).join(', ') || 'nothing'}], you send [${mine?.gives.map(assetLabel).join(', ') || 'nothing'}].` +
      (waitingOn.length ? ` Every team has to accept; still waiting on ${joinTeamNames(waitingOn)}.` : '') +
      (p.expiresAt ? ` Expires ${p.expiresAt.toISOString()}.` : '') +
      ` Veto mode: ${p.vetoMode}.`,
    `  Grade: NOT GRADED — ${MULTI_TEAM_GRADE_WITHHELD} This is a ${moves.length}-team trade, so it has no grade, league-value comparison or lineup effect. Do not grade it yourself.`,
  ]
}

const signed = (n: number, digits = 1) => `${n >= 0 ? '+' : ''}${n.toFixed(digits)}`

type EvaluatedTrade = Extract<Awaited<ReturnType<typeof evaluateStoredTrade>>, { ok: true }>

/** The one grade, the values and this week's lineup effect for one evaluated offer — the same lines for every source. */
function gradeLines(
  r: EvaluatedTrade,
  from: string,
  assetsText: string,
  d: PendingTradeDeps,
  calibration: TradeLetterCalibration | null,
): string[] {
  const lines: string[] = []
  const g = r.receipt.grade
  const partner = r.receipt.partnerGrade
  if (g.graded) {
    lines.push(
      `  Grade (the one AllFantasy grade, the same the Trade Center and the offer card give it): you ${g.letter} — ${g.label}; ${from} ${partner.graded ? partner.letter : 'not graded'}. ` +
        `League value: you send ${g.giveValue.toLocaleString()}, you receive ${g.getValue.toLocaleString()}.`
    )
    // Why values moved, measured from completed trades — verbatim from the grade, for Chimmy to cite (`marketEvidence.ts`).
    const evidence = marketEvidenceOf(g)
    if (evidence.length) {
      lines.push(
        '  Why values moved, measured from completed trades on AllFantasy (cite one or two when you explain this grade; keep every number and trade count exactly as written):',
        ...evidence.map((e) => `    • ${e}`),
      )
    }
    // How sure the record makes that letter — only where the ledger grades this kind of deal (NFL redraft).
    const sure = letterRecordApplies({ sport: r.trade.sport, leagueType: g.leagueType?.type }) ? tradeLetterConfidence(g.letter, calibration) : null
    if (sure) {
      lines.push(
        `  How sure that ${sure.letter} is: ${sure.level} — about ${sure.heldPct}% of AllFantasy's ${sure.letter} grades on redraft deals held up (${sure.decided} decided, recent ones weighted more). ` +
          (sure.level === 'low' ? 'Say the deal is closer than the letter suggests. ' : '') +
          'State it beside the grade; it never changes the letter.',
      )
    }
    d.onGrade?.({
      letters: [g.letter, ...(partner.graded ? [partner.letter] : [])],
      summary: `AllFantasy grades the offer from ${from} (${assetsText}): ${g.letter} for you${partner.graded ? `, ${partner.letter} for ${from}` : ''}.`,
    })
  } else {
    lines.push(`  Grade: NOT GRADED — ${g.reason} Do not grade it yourself.`)
  }
  const mine = r.receipt.canonical?.participants.find((x) => x.rosterId === r.receipt.canonical?.proposerRosterId)?.rosterImpact
  if (mine && mine.startingPointsBefore != null && mine.startingPointsAfter != null && mine.startingPointsDelta != null) {
    lines.push(
      `  Your starting lineup, week ${mine.week ?? '(unknown)'} projections under this league's rules: ${mine.startingPointsBefore.toFixed(1)} before, ${mine.startingPointsAfter.toFixed(1)} after (${signed(mine.startingPointsDelta)}). One week, not the season.`
    )
  }
  if (r.receipt.receiptId) lines.push(`  Evaluation receipt: ${r.receipt.receiptId}.`)
  return lines
}

const WHERE_TO_ANSWER: Record<TradeRef['kind'], string> = {
  redraft: 'Answer it in AllFantasy.',
  af: "Answer it in AllFantasy's Trade Center.",
  provider: 'Answer it on Sleeper — AllFantasy can read and grade Sleeper offers but cannot answer them.',
}

/**
 * Trades awaiting THIS user's answer in THIS league, each with the Decision OS
 * evaluation when it can be produced. Returns null when there is nothing
 * pending, so the prompt gains no empty section.
 */
export async function buildPendingTradeDecisionContext(
  leagueId: string,
  userId: string,
  deps: Partial<PendingTradeDeps> = {},
): Promise<string | null> {
  if (!leagueId || !userId) return null
  const d: PendingTradeDeps = { ...defaultDeps, ...deps }
  const startedAt = d.now()

  let proposals: PendingProposal[]
  try {
    proposals = await d.findProposals(leagueId, userId)
  } catch {
    /*
     * Unreadable is not "none". Staying silent would let Chimmy answer "you have
     * no pending trades" off a failed query — the same shape of confident-wrong
     * that the league-grounding work closed.
     */
    return 'PENDING TRADES: could not be read just now. Do NOT tell the user whether they have trades waiting; say the trade inbox could not be reached.'
  }
  // Native AllFantasy and Sleeper offers, in the slots the redraft table left. Each source fails on its own.
  const stored = await d.findStoredOffers(leagueId, userId, MAX_LISTED - proposals.length).catch(() => [] as StoredPendingOffer[])

  if (proposals.length === 0 && stored.length === 0) return null

  /*
   * One league world for every offer graded below (2026-11-20). Each evaluation re-resolved it — four queries an
   * offer, three offers in a row, inside the packet's first-wave deadline. Same league, same request: the grades are
   * unchanged, each evaluation gets its own copy, and a miss is retried rather than shared (`sharedWorld.ts`).
   */
  const evaluateDeps = { resolveWorld: oneWorldPerBatch(d.resolveWorld) }
  // The letter record, read once for the build and only once an offer is actually graded. A failure is "no record".
  let calibrationRead: Promise<TradeLetterCalibration | null> | null = null
  const calibration = () => (calibrationRead ??= d.letterCalibration().catch(() => null))

  /*
   * One list across the three sources, the soonest to expire first: those are the ones the user has to answer before
   * they can come back for the rest. An offer with no expiry goes last. The sort is stable, so within a tie each
   * source keeps its own newest-first order.
   */
  type Item = { kind: 'proposal'; p: PendingProposal } | { kind: 'stored'; o: StoredPendingOffer }
  const expiry = (it: Item) => (it.kind === 'proposal' ? it.p.expiresAt : it.o.expiresAt)?.getTime() ?? Number.POSITIVE_INFINITY
  const items: Item[] = [
    ...proposals.map((p): Item => ({ kind: 'proposal', p })),
    ...stored.map((o): Item => ({ kind: 'stored', o })),
  ].sort((a, b) => expiry(a) - expiry(b))
  const total = items.length
  const atCap = total >= MAX_LISTED

  const lines: string[] = []
  /*
   * How far down the soonest-expiring list grading reaches. The first MIN_GRADED always; then one more at a time while
   * the build is inside its budget — once it is past, every later offer is named without a grade, so the graded set
   * stays a prefix and the header below can state it exactly.
   */
  let gradedUpTo = 0

  for (const [i, it] of items.entries()) {
    const graded =
      gradedUpTo === i && (i < MIN_GRADED || (i < MAX_GRADED && d.now() - startedAt < EXTRA_GRADING_BUDGET_MS))
    if (graded) gradedUpTo = i + 1
    if (it.kind === 'proposal') {
      const p = it.p
      const from = p.proposerRoster?.teamName ?? p.proposerRoster?.ownerName ?? 'another manager'
      if (isMultiTeamTrade(p)) {
        lines.push(...describeMultiTeamProposal(p, from))
        continue
      }
      lines.push(
        `- Proposal ${p.id} from ${from}: ${describeAssets(p)}.` +
          (p.expiresAt ? ` Expires ${p.expiresAt.toISOString()}.` : '') +
          ` Veto mode: ${p.vetoMode}.`
      )
      if (!graded) {
        lines.push(NOT_GRADED_HERE)
        continue
      }
      try {
        const r = await d.evaluate({ leagueId, ref: { kind: 'redraft', proposalId: p.id }, userId, surface: 'chimmy-pending' }, evaluateDeps)
        if (!r.ok) {
          lines.push(`  Grade: NOT AVAILABLE — ${r.refusal.reason} Do not grade it yourself.`)
          continue
        }
        lines.push(...gradeLines(r, from, describeAssets(p), d, await calibration()))
        lines.push(...counterHint(r, p.id))
      } catch {
        // Never let the evaluator take down the whole grounding block.
        lines.push('  Grade: evaluation failed. Do not substitute your own grade.')
      }
      continue
    }

    const o = it.o
    const source = o.ref.kind === 'provider' ? 'Sleeper offer' : 'AllFantasy offer'
    const expires = o.expiresAt ? ` Expires ${o.expiresAt.toISOString()}.` : ''
    if (!graded) {
      // Not evaluated, so its assets are not loaded: named by sender and id, which is what the user needs to find it.
      lines.push(`- ${source} ${pendingOfferId(o.ref)} from ${o.from}.${expires} ${WHERE_TO_ANSWER[o.ref.kind]}`)
      lines.push(NOT_GRADED_HERE)
      continue
    }
    try {
      const r = await d.evaluate({ leagueId, ref: o.ref, userId, surface: 'chimmy-pending' }, evaluateDeps)
      if (!r.ok) {
        /*
         * A native 3, 4 or 5 team offer (2026-12-03): the evaluator grades two sides and refuses it, but the offer's
         * own receipt holds every team's grade. Chimmy reports each one, never only the asker's.
         */
        const multi = r.refusal.code === 'multi_team' && o.ref.kind === 'af'
          ? await d.multiTeamReceipt(o.ref.tradeId).catch(() => null)
          : null
        const world = multi ? await evaluateDeps.resolveWorld(leagueId).catch(() => null) : null
        const nameOf = (rosterId: string) => {
          const teamId = world?.rosters.find((x) => x.rosterId === rosterId)?.teamId
          const team = teamId ? world?.teams.find((t) => t.teamId === teamId) : null
          return team?.displayName || team?.ownerName || 'another team'
        }
        const viewerIds = new Set(multi ? await d.viewerRosterIds(leagueId, userId).catch(() => [] as string[]) : [])
        const read = multi ? multiTeamGradeLines(multi, nameOf, viewerIds) : null
        lines.push(`- ${source} ${read ? `${pendingOfferId(o.ref)} ` : ''}from ${o.from}.${expires} ${WHERE_TO_ANSWER[o.ref.kind]}`)
        if (read) {
          lines.push(...read.lines)
          d.onGrade?.({ letters: read.letters, summary: read.summary })
          continue
        }
        lines.push(`  Grade: NOT AVAILABLE — ${r.refusal.reason} Do not grade it yourself.`)
        continue
      }
      const assetsText = describeLoadedTrade(r.trade, r.perspectiveTeamId)
      lines.push(`- ${source} ${pendingOfferId(o.ref)} from ${o.from}: ${assetsText}.${expires} ${WHERE_TO_ANSWER[o.ref.kind]}`)
      lines.push(...gradeLines(r, o.from, assetsText, d, await calibration()))
      lines.push(...counterHint(r, pendingOfferId(o.ref)))
    } catch {
      lines.push(`- ${source} from ${o.from}.${expires}`)
      lines.push('  Grade: evaluation failed. Do not substitute your own grade.')
    }
  }
  lines.unshift(
    total > gradedUpTo
      ? `PENDING INCOMING TRADES (${atCap ? `at least ${total}` : total}) — awaiting this user's answer. The ${gradedUpTo} expiring soonest are graded below; the others are listed without a grade. Use ONLY these numbers and letters.`
      : `PENDING INCOMING TRADES (${total}) — awaiting this user's answer. Use ONLY these numbers and letters.`,
  )
  if (atCap) {
    lines.push(`  …there may be more than ${MAX_LISTED} offers waiting; the trade inbox lists them all. Do not say this is every offer.`)
  }

  lines.push(
    'RULES: AllFantasy never accepts, rejects, counters or vetoes a trade on the user\'s behalf. Explain the evaluation and point the user to where they answer it (named on each offer above). Never present a grade as a decision made on their behalf. ' +
      /*
       * R4b.7 (P4) — same policy the packet's own serializer states for lineup/commissioner-health
       * decisions, restated here because this block is composed into the chat prompt separately
       * from the packet (see the file header) rather than through it — a rule stated only in one
       * surface does not reach a turn built from the other.
       */
      'If manager psychology is available elsewhere in this context, you may use it to explain WHY a manager might want this trade — never to argue the grade above should be different than it is.'
  )

  return lines.join('\n')
}
