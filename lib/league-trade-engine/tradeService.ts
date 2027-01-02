import { isSeatPlaceholderUserId } from '@/lib/orphan-ai-manager/orphan-platform-ids'
import { MAX_TRADE_TEAMS, TOO_MANY_TEAMS_TO_SEND } from '@/lib/decision-os/trade/multiTeamTradeGrade'
import { isRosterManagedBy } from '@/lib/league/rosterManager'
import { assertNotOwnTeamTrade } from '@/lib/league-trade-engine/ownTeamTrade'
import { acceptedCoOwnerRosterId, isAcceptedCoOwnerForRoster } from '@/lib/team-coowners/access'
/**
 * AF league trade orchestration — create, accept, reject, counter, veto, commissioner, process.
 */

import { checkOfferPickTerms } from '@/lib/league-trade-engine/pickTermsService'
import type { Prisma } from '@prisma/client'
import { quoteSettlementAssets } from '@/lib/decision-os/trade/settlementTradeContext'
import { prisma } from '@/lib/prisma'
import { assertLifecycleActionAllowed } from '@/server/services/leagueLifecycleService'
import { isElevatedCommissioner } from '@/server/services/permissionService'
import { tradePositionLimitRefusal } from '@/lib/league-trade-engine/tradePositionLimits'
import { tradeRosterLimitCheck, validateTradeAssets } from '@/lib/league-trade-engine/tradeValidationService'
import {
  TRADE_DROPS_KEY,
  TradeDropsNeededError,
  applyTradeDropsInTransaction,
  normalizeDropIds,
  readTradeDrops,
  tradeDropCandidateIds,
  tradeDropsRefusal,
  withRosterDrops,
  type TradeDrops,
} from '@/lib/league-trade-engine/tradeDrops'
import { resolveLeagueTradeSettings } from '@/lib/league-trade-engine/tradeSettingsResolver'
import { resolveTradeDeadlineStatus, tradeDeadlinePassedMessage } from '@/lib/trade-deadline/tradeDeadlineWindow'
import { applyTradeAssetsInTransaction } from '@/lib/league-trade-engine/tradeProcessor'
import { loadNativeFuturePicks, parseInventoryPickId } from '@/lib/league-trade-engine/nativeFuturePicks'
import {
  CodedTradeError,
  loadRedraftPickBook,
  parseRedraftPickId,
} from '@/lib/league-trade-engine/redraftDraftPicks'
import {
  captureGenericRosterState,
  genericTradeActorRole,
  writeGenericTradeExecutionSnapshot,
} from '@/lib/league-trade-engine/tradeExecutionSnapshot'
import {
  appendAfTradeProcessingEvent,
  appendAfTradeStatusHistory,
  logAfTradeAudit,
} from '@/lib/league-trade-engine/tradeAudit'
import type { CreateLeagueTradeInput, TradeAssetInput } from '@/lib/league-trade-engine/types'
import { assertRosterTransactionsAllowed } from '@/lib/roster-legality/rosterTransactionGates'
import { ENGAGEMENT } from '@/lib/analytics/eventNames'
import { recordProductEvent } from '@/lib/analytics/recordAnalyticsEvent'
import { captureLiveTradeOffer, captureLiveTradeOutcome } from '@/lib/league-trade-engine/tradeLearningCapture'
import { getTradeManagerStrategy } from '@/lib/league-trade-engine/managerStrategy'
import {
  buildTradeDecisionSnapshot,
  writeTradeDecisionSnapshot,
} from '@/lib/league-trade-engine/tradeDecisionSnapshot'
import type { VerifiedProposalEvidence } from '@/lib/league-trade-engine/proposalEvidenceToken'
import { evaluateServerTradeDecision } from '@/lib/league-trade-engine/serverTradeDecision'
import { receiptColumns, receiptColumnsReady } from '@/lib/decision-os/trade/receiptStore'
import { enqueueCollusionScan } from '@/lib/integrity/enqueueCollusionScan'
import { PUBLIC_RECEIPT_SELECT, publicTradeDecisionReceipt } from '@/lib/league-trade-engine/tradeDecisionReceipt'
import { shouldHoldAcceptedTrade } from '@/lib/integrity/holdFlaggedTrades'
import { assertPirateTradeAllowed } from '@/lib/pirate/tradeGuard'
import { isPirateLeague } from '@/lib/pirate/rules'
import { storedVetoRule, vetoVotesNeeded } from './vetoRule'
import { checkSurvivorTradeRules } from '@/lib/survivor/survivorTradeRuleHook'
import { redeemSurvivorTradeBypass, survivorBypassSourceToRedeem } from '@/lib/survivor/survivorTradeRuleBypass'
import { governanceCopy } from '@/lib/survivor/survivorGovernanceCopy'
import { ensureSeasonRosterLinksBeforeMove } from '@/lib/league-runtime/reconcileRosterRedraftLinks'
import { CHIMMY_TRADES_OFF_MESSAGE, CHIMMY_TWO_TEAM_MESSAGE, chimmyRunTeams, resolveChimmyActor } from './chimmyActor'
import { leagueTradeTeamsNotOnAllFantasy } from '@/lib/league/switching/switchedTeamsServer'
import { TRADE_TEAM_NOT_SWITCHED_CODE, tradeTeamNotSwitchedMessage } from '@/lib/league/switching/switchingLeague'
import { sourcePlatformLabel } from '@/lib/league/write-authority'

/**
 * Survivor trade rules (lib/survivor/survivorTradeRuleHook.ts) at proposal and at acceptance. One league
 * read and out for every non-Survivor league; a commissioner's processing of a reviewed trade is the
 * override, as it is for the deadline.
 */
async function assertSurvivorTradeRulesForAfTrade(
  leagueId: string,
  rosterIds: string[],
  items: ReadonlyArray<{ itemType: string; itemReference?: string | null; fromRosterId: string; metadata?: unknown }>,
): Promise<{ holdForCommissioner: boolean }> {
  const check = await checkSurvivorTradeRules({
    leagueId,
    rosterIds,
    rosterIdSpace: 'league',
    players: items.filter((i) => i.itemType === 'player' && i.itemReference).map((i) => {
      const meta = i.metadata && typeof i.metadata === 'object' ? (i.metadata as Record<string, unknown>) : {}
      return { playerId: String(i.itemReference), playerName: typeof meta.playerName === 'string' ? meta.playerName : null, fromRosterId: i.fromRosterId }
    }),
  })
  if (!check.ok) throw new CodedTradeError(check.code, check.message)
  // The check could not run and the league holds such trades for the commissioner (acceptance only).
  return { holdForCommissioner: Boolean(check.holdForCommissioner) }
}

async function fanout(leagueId: string, input: {
  eventType: string
  title: string
  message: string
  actorUserId?: string | null
  meta?: Record<string, unknown>
  dedupeKey?: string
  /** Feed row + realtime only — no bell, push or email to the whole league. */
  skipNotifications?: boolean
}) {
  const { publishLeagueFanoutEvent } = await import('@/lib/league-events/publisher')
  await publishLeagueFanoutEvent({
    leagueId,
    eventType: input.eventType,
    title: input.title,
    message: input.message,
    category: 'league_announcements',
    visibility: 'all_members',
    actorUserId: input.actorUserId,
    meta: input.meta,
    dedupeKey: input.dedupeKey,
    skipNotifications: input.skipNotifications,
  }).catch(() => {})
}

function mapReviewToTradeReviewType(mode: string): string {
  if (mode === 'instant' || mode === 'none') return 'instant'
  if (mode === 'league_vote') return 'league_vote'
  return 'commissioner'
}

async function managedPlatformIds(leagueId: string, userId: string): Promise<Set<string>> {
  const ids = new Set<string>([userId])
  const client = prisma as typeof prisma & {
    leagueTeam?: typeof prisma.leagueTeam
    userProfile?: typeof prisma.userProfile
  }
  const [claimed, profile] = await Promise.all([
    client.leagueTeam
      ? client.leagueTeam
      .findFirst({ where: { leagueId, claimedByUserId: userId }, select: { platformUserId: true } })
      .catch(() => null)
      : Promise.resolve(null),
    client.userProfile
      ? client.userProfile
      .findUnique({ where: { userId }, select: { sleeperUserId: true } })
      .catch(() => null)
      : Promise.resolve(null),
  ])
  if (claimed?.platformUserId) ids.add(claimed.platformUserId)
  if (profile?.sleeperUserId) ids.add(profile.sleeperUserId)
  return ids
}

/**
 * Direct notice to the PROPOSER when their offer is accepted or rejected — the
 * `trade_accept_reject` settings category. The league-wide `fanout` above goes
 * out as `league_announcements`; before this, the accept/reject toggle in
 * notification settings governed an event no code fired. Dynamic import (same
 * pattern as `fanout`) and fire-and-forget: a notification failure must never
 * fail the trade action itself.
 */
async function notifyProposerOfDecision(input: {
  leagueId: string
  tradeId: string
  proposerUserId: string
  type: 'trade_accepted' | 'trade_rejected'
  title: string
  body?: string
}) {
  const { ingest, tradeEvent } = await import('@/lib/notification-engine')
  // The letter the proposer SENT it at — the frozen receipt, not a regrade (see `frozenProposerGrade`).
  const line = gradeNoticeLine(await frozenProposerGrade(input.tradeId), 'sent')
  await ingest(
    tradeEvent({
      userIds: [input.proposerUserId],
      leagueId: input.leagueId,
      type: input.type,
      tradeId: input.tradeId,
      title: line ? `${input.title}${line.titleSuffix}` : input.title,
      body: line ? [input.body, line.bodyLine].filter(Boolean).join(' ') : input.body,
    }),
  ).catch(() => {})
}

/** The part of a trade decision a notice can state for one side. */
export type NoticeGrade = { grade: string | null; valueGiven: number | null; valueReceived: number | null; divisionImpactSummary?: string }

/**
 * THE grade, in a trade notice's words (2026-09-27). PURE.
 *
 * 🛑 A NATIVE TRADE'S EMAIL, PUSH AND IN-APP NOTICE CARRIED NO GRADE. "Someone in your league sent
 * you a trade offer" — while the one grade for that exact offer had been computed seconds earlier
 * (`evaluateServerTradeDecision`) and frozen into its receipt. The Sleeper offer and completed-trade
 * emails already carried it (`lib/trade-intel/tradeGradeEmail.ts`); these did not. Title and body
 * are what every channel renders, so the line goes there.
 *
 * Null — and the notice reads exactly as before — when the side has no letter. A withheld grade is
 * never replaced by a neutral one.
 */
export function gradeNoticeLine(
  d: NoticeGrade | null | undefined,
  when: 'offer' | 'sent',
): { titleSuffix: string; bodyLine: string } | null {
  if (d?.divisionImpactSummary) return { titleSuffix: '', bodyLine: d.divisionImpactSummary }
  if (!d?.grade || !['A', 'B', 'C', 'D', 'F'].includes(d.grade)) return null
  const values =
    d.valueGiven != null && d.valueReceived != null
      ? ` — you get ${Math.round(d.valueReceived).toLocaleString('en-US')} for ${Math.round(d.valueGiven).toLocaleString('en-US')}`
      : ''
  return {
    titleSuffix: ` — ${d.grade} for you`,
    bodyLine:
      when === 'offer'
        ? `AllFantasy grades it ${d.grade} for you on this league’s values${values}.`
        : `You sent it graded ${d.grade} for you on this league’s values${values}.`,
  }
}

/**
 * The one extra line a 3, 4 or 5 team offer's notice carries: the team count and the deal's fairness read
 * ("A 3-team trade. Favors 1 team, costs 1 team."). PURE. Null for a two-team offer, and the team count
 * alone when some team has no letter: a notice never says a trade could not be graded.
 */
export function multiTeamNoticeLine(multi: { teamCount: number; fairnessLabel: string | null } | null | undefined): string | null {
  if (!multi || multi.teamCount < 3) return null
  return multi.fairnessLabel ? `A ${multi.teamCount}-team trade. ${multi.fairnessLabel}.` : `A ${multi.teamCount}-team trade.`
}

/**
 * The proposer's side of a trade's FROZEN receipt — the letter shown at proposal. Never throws: a
 * receipt table that is missing or unreadable, or a test double without it, means "no grade line",
 * never a failed notice.
 */
export async function frozenProposerGrade(tradeId: string): Promise<NoticeGrade | null> {
  try {
    const [trade, snapshot] = await Promise.all([
      prisma.afLeagueTrade.findUnique({ where: { id: tradeId }, select: { proposerRosterId: true } }),
      prisma.tradeDecisionSnapshot ? prisma.tradeDecisionSnapshot.findFirst({ where: { tradeId }, select: PUBLIC_RECEIPT_SELECT }) : Promise.resolve(null),
    ])
    if (!trade || !snapshot) return null
    return publicTradeDecisionReceipt(snapshot).participantDecisions.find((p) => p.rosterId === trade.proposerRosterId) ?? null
  } catch {
    return null
  }
}

/**
 * The offer, and every answer to it, in the DM between the two managers — so it sits in the
 * conversation they already have instead of only in a Trades tab they have to go looking for.
 * lib/chat-notifications/tradeOfferDm.ts owns the rules (two-team only, both on AllFantasy, no
 * blocked pair, idempotent per offer and per status).
 *
 * Fire-and-forget through a dynamic import, like `fanout`: the trade is committed before this
 * runs, and nothing in the DM path may fail, slow or roll back a trade action. Each step has its
 * own catch so a failed status line cannot stop the offer card that follows it.
 */
type TradeDmModules = [
  typeof import('@/lib/chat-notifications/tradeOfferDm'),
  typeof import('@/lib/chat-notifications/tradeOfferSources'),
]

function syncTradeDm(label: string, run: (modules: TradeDmModules) => Promise<unknown>): void {
  try {
    void Promise.all([
      import('@/lib/chat-notifications/tradeOfferDm'),
      import('@/lib/chat-notifications/tradeOfferSources'),
    ])
      .then((modules) => run(modules))
      .catch((e: unknown) => {
        console.warn('[tradeService] trade DM step failed', {
          label,
          name: e && typeof e === 'object' && 'name' in e ? String((e as { name: unknown }).name) : typeof e,
        })
      })
  } catch {
    /* never let the DM path reach the trade action */
  }
}

function announceTradeStatusInDm(input: {
  tradeId: string
  status: 'accepted' | 'rejected' | 'cancelled' | 'countered' | 'vetoed'
  actorUserId?: string | null
  actorName?: string | null
  detail?: string | null
}): void {
  syncTradeDm(`status:${input.status}`, ([dm]) =>
    dm.postTradeStatusToDm({
      source: 'native',
      tradeId: input.tradeId,
      status: input.status,
      actorUserId: input.actorUserId ?? null,
      actorName: input.actorName ?? null,
      detail: input.detail ?? null,
    }),
  )
}

/**
 * Chimmy's trade card in LEAGUE chat — the trade, and who won it on paper with the market numbers,
 * as ONE message (lib/league-chat/chimmyTradeMoment.ts). Posted once the last manager accepts, with a
 * line saying where the trade stands when it still has a review or a veto window ahead.
 *
 * Fire-and-forget through a dynamic import, like the DM path above: the trade is committed before this
 * runs, the moment never throws, and it reads market values from the database only — never a vendor.
 */
function announceTradeInLeagueChat(tradeId: string, note: string | null = null): void {
  try {
    void import('@/lib/league-chat/chimmyTradeMoment')
      .then(({ postNativeTradeMoment }) => postNativeTradeMoment({ tradeId, note }))
      .catch((e: unknown) => {
        console.warn('[tradeService] league chat trade card failed', {
          name: e && typeof e === 'object' && 'name' in e ? String((e as { name: unknown }).name) : typeof e,
        })
      })
  } catch {
    /* never let the chat path reach the trade action */
  }
}

type PlannedTradeNotice = {
  userId: string
  type: 'trade_proposed' | 'trade_countered'
  title: string
  body: string
}

/**
 * Creation-time direct notices. Up to two DIFFERENT people can need telling when
 * a trade is created:
 *
 *   the receiver of the new offer                 ->  trade_proposed
 *   the proposer of the offer this one COUNTERS   ->  trade_countered
 *
 * Before this, neither fired. `createAfLeagueTrade` sent one league-wide
 * `af_trade_proposed` fanout to `all_members` and nothing addressed to anyone —
 * so a countered proposer watched their offer go to status 'countered' with no
 * notice at all, and `trade_proposed` was a settings category no code fired.
 * That is the same defect `notifyProposerOfDecision` above was written to fix
 * for accept/reject.
 *
 * 🛑 THE TWO RULES NORMALLY SELECT THE SAME PERSON, AND THAT IS THE DIFFICULTY.
 * You counter whoever offered to you, so a naive implementation pushes twice for
 * one action by one person at one instant.
 *
 * ⚠ AND `if (isCounter) skip the proposal notice` IS THE WRONG FIX, which is why
 * this dedupes instead. The counter route takes proposerRosterId/receiverRosterId
 * from the REQUEST BODY rather than deriving them from the parent, so a counter
 * aimed at a third roster is reachable — and there, two notices to two different
 * people is the correct outcome. Deduping by userId is right in both cases; a
 * branch on "is this a counter" is right only in the common one.
 *
 * ⚠ ORDER IS THE TIE-BREAK, NOT DECORATION. `trade_countered` is planned FIRST so
 * it wins when both rules name one person: it is the more specific fact, and the
 * only one that explains why that person's own offer just disappeared. Swap the
 * two pushes and the common case silently degrades to a generic "new offer".
 *
 * Fire-and-forget, like every other notify path here: a notification failure must
 * never fail the trade itself.
 */
async function notifyOnTradeCreated(input: {
  leagueId: string
  newTradeId: string
  actorUserId: string
  receiverUserIds: string[]
  counteredProposerUserId: string | null
  /** Each recipient's side of THE grade for the NEW offer, keyed by user id. Absent: no grade line. */
  gradeByUserId?: ReadonlyMap<string, NoticeGrade>
  /** A 3, 4 or 5 team offer: how many teams, and the deal's one-line fairness read (null when incomplete). */
  multiTeam?: { teamCount: number; fairnessLabel: string | null } | null
}) {
  const planned: PlannedTradeNotice[] = []
  // The recipient's letter for the new offer, appended to the title and body every channel renders.
  const withGrade = (userId: string, title: string, body: string) => {
    const line = gradeNoticeLine(input.gradeByUserId?.get(userId), 'offer')
    const multi = multiTeamNoticeLine(input.multiTeam)
    const graded = line ? { title: `${title}${line.titleSuffix}`, body: `${body} ${line.bodyLine}` } : { title, body }
    return multi ? { ...graded, body: `${graded.body} ${multi}` } : graded
  }
  // Who sent it, by name and face — "Someone in your league" was all the push ever said.
  const actor = await managerFace(input.actorUserId)

  if (input.counteredProposerUserId) {
    planned.push({
      userId: input.counteredProposerUserId,
      type: 'trade_countered',
      ...withGrade(
        input.counteredProposerUserId,
        'Your trade offer was countered',
        actor.name
          ? `${actor.name} sent one back — open it to accept, counter again, or decline.`
          : 'They sent one back — open it to accept, counter again, or decline.',
      ),
    })
  }
  for (const rawReceiverId of input.receiverUserIds) {
    /*
     * `Roster.platformUserId` is the provider's id in an imported league, which the dispatcher
     * cannot find and skips in silence. Resolve it to the AllFantasy account; the grade map stays
     * keyed by the raw id it was built with.
     */
    planned.push({
      userId: await deliverableUserId(rawReceiverId),
      type: 'trade_proposed',
      ...withGrade(
        rawReceiverId,
        actor.name ? `New trade offer from ${actor.name}` : 'New trade offer',
        actor.name ? `${actor.name} sent you a trade offer.` : 'Someone in your league sent you a trade offer.',
      ),
    })
  }

  /*
   * Seeded with the actor: countering your own offer, or proposing to a roster you
   * own, must not notify you about your own action. An unclaimed roster has a null
   * platformUserId and is simply absent from `planned`.
   */
  const claimed = new Set<string>([input.actorUserId])
  const recipients: PlannedTradeNotice[] = []
  for (const notice of planned) {
    if (claimed.has(notice.userId)) continue
    claimed.add(notice.userId)
    recipients.push(notice)
  }
  if (recipients.length === 0) return

  const { ingest, tradeEvent } = await import('@/lib/notification-engine')
  for (const notice of recipients) {
    await ingest(
      tradeEvent({
        userIds: [notice.userId],
        leagueId: input.leagueId,
        type: notice.type,
        /*
         * Always the NEW trade. For a counter the parent is already dead (status
         * 'countered'), so carrying its id would point the recipient at the one
         * offer they can no longer act on.
         */
        tradeId: input.newTradeId,
        title: notice.title,
        body: notice.body,
        iconUrl: actor.avatarUrl,
      }),
    ).catch(() => {})
  }
}

/** A manager's display name and avatar for a notice. Never throws; nulls when unknown. */
async function managerFace(userId: string | null | undefined): Promise<{ name: string | null; avatarUrl: string | null }> {
  if (!userId) return { name: null, avatarUrl: null }
  try {
    const u = await prisma.appUser.findUnique({
      where: { id: userId },
      select: { displayName: true, username: true, avatarUrl: true },
    })
    const name = (u?.displayName || u?.username || '').replace(/\s+/g, ' ').trim().slice(0, 40)
    return { name: name || null, avatarUrl: typeof u?.avatarUrl === 'string' ? u.avatarUrl : null }
  } catch {
    return { name: null, avatarUrl: null }
  }
}

/** A roster owner id (ours on a native league, the provider's on an imported one) → our account id. */
async function deliverableUserId(rawId: string): Promise<string> {
  try {
    const { resolveRecipients } = await import('@/lib/notifications/resolveAppUserIds')
    const { userIds } = await resolveRecipients([rawId])
    return userIds[0] ?? rawId
  } catch {
    return rawId
  }
}

/**
 * Why a counter to `parent` must be refused, or null when it may go ahead. PURE.
 *
 * 🛑 THE LOOPHOLE (audit 2026-09-24). A counter looked the parent up by id and league and nothing
 * else, then set it to 'countered' unconditionally. So ANY league member — anyone who owns a roster,
 * which the proposer check below proves and nothing more — could "counter" a trade between two other
 * managers and kill it, and could do it to a trade that was already accepted, awaiting review, or
 * processed. The counter route takes both roster ids from the request body, so no UI was needed.
 *
 * A counter is an answer to an offer, so it takes the rules an answer takes (accept and reject):
 *   - the offer is still PENDING and has not expired;
 *   - it comes from a roster the offer was made TO — not the roster that proposed it, which
 *     withdraws its offer rather than countering it, and not a roster outside the trade.
 * Ownership of that roster is proven by the caller's own proposer check on `proposerRosterId`.
 *
 * ⚠ WHERE THE COUNTER GOES IS DELIBERATELY NOT RESTRICTED. A counter aimed at a third roster is
 * reachable and has tested notification semantics (`counter-notification-dispatch.test.ts`); it is
 * no loophole, because the counterer was offered the parent and could reject it anyway.
 */
export function counterRefusal(
  parent: {
    status: string
    expiresAt?: Date | null
    proposerRosterId: string
    receiverRosterId: string
    items?: Array<{ fromRosterId: string; toRosterId: string }> | null
  },
  counterProposerRosterId: string,
  now: Date = new Date(),
): string | null {
  if (parent.status !== 'pending') return 'Only a pending trade can be countered'
  if (parent.expiresAt && parent.expiresAt < now) return 'Trade expired'
  const offeredTo = new Set([
    parent.receiverRosterId,
    ...(parent.items ?? []).flatMap((i) => [i.fromRosterId, i.toRosterId]),
  ])
  offeredTo.delete(parent.proposerRosterId)
  if (!offeredTo.has(counterProposerRosterId)) {
    return 'Only a manager this trade was offered to can counter it'
  }
  return null
}

type TradeWriter = Pick<typeof prisma, 'afLeagueTrade'>

/**
 * Close the parent as 'countered' — but only if it is STILL pending when the counter is written.
 *
 * ⚠ A CONDITIONAL CLAIM, NOT A READ-THEN-WRITE. The status was checked when the parent was read, and
 * accept runs concurrently: an unconditional update here would overwrite a trade accepted between
 * that read and this write. Cancel and settlement claim the same way. On the production path this
 * runs in the counter's own transaction, so losing the race rolls the counter back with it.
 */
async function claimParentForCounter(db: TradeWriter, parentId: string): Promise<void> {
  const claimed = await db.afLeagueTrade.updateMany({
    where: { id: parentId, status: 'pending' },
    data: { status: 'countered' },
  })
  if (claimed.count === 0) throw new Error('This trade changed before your counter was sent — reload it and try again')
}

async function linkCounterToParent(
  db: TradeWriter,
  parent: { id: string; metadata: Prisma.JsonValue | null },
  counterTradeId: string,
): Promise<void> {
  await db.afLeagueTrade.update({
    where: { id: parent.id },
    data: { metadata: { ...((parent.metadata as object | null) ?? {}), counterTradeId } as Prisma.InputJsonValue },
  })
}

/**
 * The lifecycle refusal as a throwable that keeps its `code` and `status`, so a route can answer
 * `roster_locked_post_draft` with 423 instead of a bare 400 message. The message is unchanged.
 */
function lifecycleGateThrowable(err: { error: string; code: string; status: number }): Error & { code: string; status: number } {
  return Object.assign(new Error(err.error), { code: err.code, status: err.status })
}

/*
 * ⚠ NO `currentWeek` INPUT, ON PURPOSE. It used to be one, and the deadline was only as good as the
 * caller: the Trade Center passed none (deadline skipped), the counter route passed the client's
 * (deadline chosen by the requester). The week is resolved here, from the league's own season —
 * see lib/trade-deadline/tradeDeadlineWindow.ts.
 */
/**
 * A league made official on AllFantasy trades here only between teams that switched (lib/league/switching):
 * a team still on the old platform has its roster copied in from there, so a trade made here would be undone
 * by the next copy. Checked when the offer is made and again when it is processed.
 */
async function assertTradeTeamsSwitched(leagueId: string, platform: string | null | undefined, rosterIds: string[]): Promise<void> {
  const notSwitched = await leagueTradeTeamsNotOnAllFantasy(leagueId, rosterIds)
  if (notSwitched.length === 0) return
  throw new CodedTradeError(
    TRADE_TEAM_NOT_SWITCHED_CODE,
    tradeTeamNotSwitchedMessage(notSwitched.map((t) => t.name), sourcePlatformLabel(platform)),
  )
}

/** Shared proposal checks stop before grades, persistence, messages and analytics.
 * The review can show both teams' drop requirements. Sending still enforces them. */
export async function prepareTradeOffer(input: CreateLeagueTradeInput, mode: 'send' | 'review') {
  const league = await prisma.league.findUnique({ where: { id: input.leagueId } })
  if (!league) throw new Error('League not found')

  // Chimmy making an offer for a team it runs (./chimmyActor.ts). Never a commissioner's override:
  // the lifecycle gate below treats it as the team's own manager.
  const chimmyActing = input.chimmyForRosterId
    ? await resolveChimmyActor(input.leagueId, input.chimmyForRosterId, input.proposedByUserId)
    : null
  if (input.chimmyForRosterId && (!chimmyActing || input.chimmyForRosterId !== input.proposerRosterId)) {
    throw new Error('Chimmy is not running the proposing team')
  }

  const life = await assertLifecycleActionAllowed(input.leagueId, 'trade_act', input.proposedByUserId, {
    isElevatedCommissioner: chimmyActing ? false : await isElevatedCommissioner(input.leagueId, input.proposedByUserId),
    picksOnly: isNativePicksOnlyTrade(input.assets),
  })
  if (!life.ok) throw lifecycleGateThrowable(life.err)

  const participantRosterIds = [...new Set([
    input.proposerRosterId,
    input.receiverRosterId,
    ...input.assets.flatMap((a) => [a.fromRosterId, a.toRosterId]),
  ])]
  // Up to five teams, the grader's cap (lib/decision-os/trade/multiTeamTradeGrade.ts). A sixth is refused in plain words.
  if (participantRosterIds.length > MAX_TRADE_TEAMS) throw new CodedTradeError('TOO_MANY_TEAMS', TOO_MANY_TEAMS_TO_SEND)
  const participants = participantRosterIds.length === 2
    ? (await Promise.all([
        prisma.roster.findFirst({ where: { id: input.proposerRosterId, leagueId: input.leagueId } }),
        prisma.roster.findFirst({ where: { id: input.receiverRosterId, leagueId: input.leagueId } }),
      ])).filter((r): r is NonNullable<typeof r> => Boolean(r))
    : await prisma.roster.findMany({ where: { id: { in: participantRosterIds }, leagueId: input.leagueId } })
  const proposer = participants.find((r) => r.id === input.proposerRosterId) ?? null
  const receiver = participants.find((r) => r.id === input.receiverRosterId) ?? null
  if (!proposer || !receiver) throw new Error('Roster not found')
  if (participants.length !== participantRosterIds.length) throw new Error('Every trade participant must belong to this league')
  const proposerOwnsRoster = Boolean(chimmyActing)
    || isRosterManagedBy(proposer, input.proposedByUserId)
    || (await managedPlatformIds(input.leagueId, input.proposedByUserId)).has(proposer.platformUserId)
    || await isAcceptedCoOwnerForRoster(input.leagueId, proposer.id, input.proposedByUserId)
  if (!proposerOwnsRoster) {
    throw new Error('Proposer must own the proposing roster')
  }
  // One manager, several teams: no moving players between them (lib/league-trade-engine/ownTeamTrade.ts).
  await assertNotOwnTeamTrade(input.proposedByUserId, participants)
  await assertTradeTeamsSwitched(input.leagueId, league.platform, participantRosterIds)

  /*
   * A team Chimmy runs takes offers only as its commissioner allows (lib/inactive-manager), and only in a
   * two-team trade: Chimmy answers offers on the hourly run, and does not join multi-team trades.
   */
  const chimmyTeams = await chimmyRunTeams(input.leagueId).catch(() => new Map<string, string>())
  for (const id of participantRosterIds) {
    if (id === input.proposerRosterId) continue
    const mode = chimmyTeams.get(id)
    if (!mode) continue
    if (mode === 'off') throw new CodedTradeError('RECEIVER_ON_AUTOPILOT', CHIMMY_TRADES_OFF_MESSAGE)
    if (participantRosterIds.length > 2) throw new CodedTradeError('RECEIVER_ON_AUTOPILOT', CHIMMY_TWO_TEAM_MESSAGE)
  }

  const rosterTxGate = await assertRosterTransactionsAllowed({
    leagueId: input.leagueId,
    league,
    rosterIds: participantRosterIds,
    userId: input.proposedByUserId,
    kind: 'trade',
  })
  if (!rosterTxGate.ok) {
    if (mode === 'review') throw new CodedTradeError(rosterTxGate.code, rosterTxGate.error)
    throw new Error(rosterTxGate.error)
  }
  const survivor = await assertSurvivorTradeRulesForAfTrade(input.leagueId, participantRosterIds, input.assets)

  const settings = resolveLeagueTradeSettings(league)
  /*
   * A picks-only offer in a league whose pick trades have their own deadline is held to that one
   * (lib/trade-deadline/pickTradeDeadline.ts), so the validator is given no week and checks no
   * deadline. Every other offer: the validator's check, at the server's week.
   */
  const deadline = await resolveTradeDeadlineStatus(league, settings.tradeDeadlineWeek, {}, { items: input.assets })
  if (deadline.scope === 'picks' && deadline.passed) throw new CodedTradeError('TRADE_DEADLINE', tradeDeadlinePassedMessage(deadline))
  // A native dynasty league's future picks are checked against its inventory, not `playerData`.
  const offersNativePick = input.assets.some((a) => parseInventoryPickId(String(a.itemReference ?? '')) != null)
  const nativePicks = offersNativePick ? await loadNativeFuturePicks(input.leagueId).catch(() => null) : null
  // A redraft league's current-draft picks; a failed read leaves the book null, which refuses them.
  // Also a keeper league's, and a dynasty-family league's open draft: the loader returns null for any league without a book.
  const offersRedraftPick = input.assets.some((a) => parseRedraftPickId(String(a.itemReference ?? '')) != null)
  const redraftPicks = offersRedraftPick ? await loadRedraftPickBook(input.leagueId, undefined, league).catch(() => null) : null
  // The proposer's own drops (./tradeDrops.ts): on its roster now, and not players it is sending anyway.
  const proposerDrops = normalizeDropIds(input.proposerDrops)
  const dropsRefusal = tradeDropsRefusal({ rosterId: proposer.id, playerData: proposer.playerData, dropIds: proposerDrops, items: input.assets })
  if (dropsRefusal) throw new CodedTradeError('INVALID_TRADE_DROPS', dropsRefusal)
  const v = validateTradeAssets({
    league,
    settings,
    proposer,
    receiver,
    participants,
    assets: input.assets,
    currentWeek: deadline.scope === 'picks' || !deadline.window?.inSeason ? null : deadline.window.week,
    nativeFuturePickOwners: nativePicks?.ownerByPickId ?? null,
    redraftDraftPicks: redraftPicks,
    drops: { [proposer.id]: proposerDrops },
  })
  // Over the roster limit: the proposer names its drops (the trade screens show the picker on this error).
  if (mode === 'send' && !v.ok && v.code === 'ROSTER_ILLEGAL' && v.overBy != null && v.limit != null) {
    throw new TradeDropsNeededError(proposer.id, v.overBy, v.limit, tradeDropCandidateIds(proposer.id, proposer.playerData, input.assets).filter((id) => !proposerDrops.includes(id)))
  }
  // The code rides on the error so the route can return it (e.g. `future_picks_not_allowed_in_redraft`).
  if (!v.ok && !(mode === 'review' && v.code === 'ROSTER_ILLEGAL')) throw new CodedTradeError(v.code, v.message)
  // The commissioner's cap on one position, for the proposer; the other teams are checked when they accept.
  if (mode === 'send') {
    const overPosition = await tradePositionLimitRefusal({
      leagueId: input.leagueId, league, rosters: participants, items: input.assets, drops: { [proposer.id]: proposerDrops },
      actingRosterId: proposer.id, skip: new Set(participantRosterIds.filter((id) => id !== proposer.id)),
    })
    if (overPosition) throw new CodedTradeError('POSITION_LIMIT', overPosition)
  }
  if (isPirateLeague(league)) await assertPirateTradeAllowed(input.leagueId, input.assets.map((asset) => ({
    fromRosterId: asset.fromRosterId,
    assetType: asset.itemType,
    playerId: asset.itemType === 'player' ? asset.itemReference : null,
  })), undefined, undefined, { genericRosterIds: true })
  // Conditional and protected picks (./pickTerms.ts): checked against the league, stored in the shape
  // the settlement reads. An offer without terms is returned as it came.
  const offerAssets = await checkOfferPickTerms(input.leagueId, input.assets)

  const parent = input.parentTradeId
    ? await prisma.afLeagueTrade.findFirst({
        where: { id: input.parentTradeId, leagueId: input.leagueId },
        include: { items: true },
      })
    : null
  if (input.parentTradeId && !parent) throw new Error('Parent trade not found')
  if (parent) {
    const refusal = counterRefusal(parent, input.proposerRosterId)
    if (refusal) throw new Error(refusal)
  }

  return { league, participants, proposer, receiver, participantRosterIds, settings, proposerDrops, parent,
    offerAssets, redraftPicks, chimmyActing, deadline, held: survivor.holdForCommissioner }
}

export async function createAfLeagueTrade(input: CreateLeagueTradeInput & {
  verifiedProposalEvidence?: VerifiedProposalEvidence | null
}): Promise<{ id: string }> {
  const { league, participants, proposer, participantRosterIds, settings, proposerDrops,
    offerAssets, redraftPicks, chimmyActing, parent } = await prepareTradeOffer(input, 'send')
  const expiresHours = input.expiresInHours ?? 48
  const expiresAt = new Date(Date.now() + expiresHours * 3600 * 1000)
  const reviewType = mapReviewToTradeReviewType(settings.tradeReviewMode)

  const rootId = parent?.rootTradeId ?? parent?.id ?? null

  // Runs for suggested and fully custom packages. The result is frozen in the
  // same transaction as the trade; failures degrade the receipt instead of
  // blocking a legal offer.
  const serverDecisionResult = await evaluateServerTradeDecision({
    leagueId: input.leagueId,
    proposerRosterId: input.proposerRosterId,
    receiverRosterId: input.receiverRosterId,
    participantRosterIds,
    assets: input.assets,
    season: league.season,
    // Chimmy's offer is graded for its own team, never for the commissioner who answers for it.
    proposedByUserId: chimmyActing ? null : input.proposedByUserId,
  })

  const createData = {
      leagueId: input.leagueId,
      proposedByUserId: input.proposedByUserId,
      proposerRosterId: input.proposerRosterId,
      receiverRosterId: input.receiverRosterId,
      parentTradeId: input.parentTradeId ?? null,
      rootTradeId: rootId,
      status: 'pending',
      reviewType,
      processingDelayHours: settings.processingDelayHours,
      vetoThresholdPercent: settings.vetoThresholdPercent,
      expiresAt,
      metadata: {
        // `tradeDrops` is never taken from the client's metadata: only the proposer's validated drops.
        ...Object.fromEntries(Object.entries(input.metadata ?? {}).filter(([k]) => k !== TRADE_DROPS_KEY)),
        ...(proposerDrops.length ? { [TRADE_DROPS_KEY]: { [proposer.id]: proposerDrops } } : {}),
        participantRosterIds,
        acceptedRosterIds: [],
        multiTeam: participantRosterIds.length > 2,
        // The league's veto rule when the trade was proposed (./vetoRule.ts): a later settings change
        // never moves the line on a vote already under way.
        vetoRule: settings.vetoRule,
      } as Prisma.InputJsonValue,
      items: {
        create: offerAssets.map((a) => {
          // A native future pick's item carries its own season and round, read from its id, so
          // every reader of the item (grades, history, notices) can price it without the id format.
          const nativePick = parseInventoryPickId(String(a.itemReference ?? ''))
          const redraftPick = parseRedraftPickId(String(a.itemReference ?? ''))
            ? redraftPicks?.picks.find((p) => p.pickId === a.itemReference) ?? null
            : null
          return {
            itemType: a.itemType,
            itemReference: a.itemReference ?? null,
            fromRosterId: a.fromRosterId,
            toRosterId: a.toRosterId,
            faabAmount: a.faabAmount ?? null,
            metadata: (nativePick
              ? {
                  ...(a.metadata ?? {}),
                  pickSeason: nativePick.season,
                  pickRound: nativePick.round,
                  originalRosterId: nativePick.originalRosterId,
                }
              : redraftPick
                ? {
                    ...(a.metadata ?? {}),
                    pickSeason: redraftPick.season,
                    pickRound: redraftPick.round,
                    pickSlot: redraftPick.slot,
                    pickOverall: redraftPick.overall,
                    originalRosterId: redraftPick.originalRosterId,
                    draftSessionId: redraftPick.sessionId,
                  }
                : (a.metadata ?? {})) as Prisma.InputJsonValue,
          }
        }),
      },
    } satisfies Prisma.AfLeagueTradeUncheckedCreateInput

  const decisionStore = (prisma as typeof prisma & {
    tradeDecisionSnapshot?: typeof prisma.tradeDecisionSnapshot
    tradeManagerStrategy?: typeof prisma.tradeManagerStrategy
  }).tradeDecisionSnapshot
  const managerStore = (prisma as typeof prisma & {
    tradeManagerStrategy?: typeof prisma.tradeManagerStrategy
  }).tradeManagerStrategy

  // The engine's receipt rides in this trade's own snapshot row — asked BEFORE the transaction,
  // because writing a column an unmigrated database lacks would abort the trade with it.
  const engineReceipt =
    serverDecisionResult?.evaluationReceipt && decisionStore && (await receiptColumnsReady())
      ? receiptColumns(serverDecisionResult.evaluationReceipt)
      : null

  // Production uses one transaction so a trade can never exist without its
  // proposal-time receipt. Reduced test clients without the new delegate keep
  // exercising the legacy creation path until their generated client updates.
  const trade = decisionStore
    ? await prisma.$transaction(async (tx) => {
        // The claim comes first, so a lost race rolls the counter back rather than orphaning it.
        if (parent) await claimParentForCounter(tx, parent.id)
        const created = await tx.afLeagueTrade.create({ data: createData })
        if (parent) await linkCounterToParent(tx, parent, created.id)
        const managerStrategy = managerStore && !chimmyActing
          ? await getTradeManagerStrategy(input.leagueId, input.proposedByUserId, {
              tradeManagerStrategy: tx.tradeManagerStrategy,
            })
          : null
        // A manager can change strategy after opening the builder. In that case
        // the old signed package remains authentic but no longer represents the
        // user's current plan, so preserve the trade with a partial receipt.
        const verifiedProposalEvidence = input.verifiedProposalEvidence
          && managerStrategy?.active === input.verifiedProposalEvidence.managerStrategy
          ? input.verifiedProposalEvidence
          : null
        const snapshot = buildTradeDecisionSnapshot({
          league,
          rosters: participants,
          assets: input.assets,
          proposedByUserId: input.proposedByUserId,
          managerStrategy,
          tradeSettings: settings as unknown as Record<string, unknown>,
          metadata: input.metadata,
          verifiedProposalEvidence,
          serverDecisionResult,
        })
        await writeTradeDecisionSnapshot(tx, {
          tradeId: created.id,
          leagueId: input.leagueId,
          proposedByUserId: input.proposedByUserId,
          snapshot,
          receipt: engineReceipt,
        })
        return created
      })
    : await (async () => {
        if (parent) await claimParentForCounter(prisma, parent.id)
        const created = await prisma.afLeagueTrade.create({ data: createData })
        if (parent) await linkCounterToParent(prisma, parent, created.id)
        return created
      })()

  await appendAfTradeStatusHistory({
    tradeId: trade.id,
    fromStatus: null,
    toStatus: 'pending',
    actorUserId: input.proposedByUserId,
    reason: 'created',
  })
  await appendAfTradeProcessingEvent({ tradeId: trade.id, eventType: 'trade_created', payload: { assets: input.assets.length } })
  await logAfTradeAudit({
    leagueId: input.leagueId,
    userId: input.proposedByUserId,
    actionType: 'af_trade_created',
    tradeId: trade.id,
    afterState: { status: 'pending' },
  })

  // Trade Learning Phase 8 live capture (docs/TRADE_LEARNING_CAPTURE_ARCHITECTURE_ADR.md):
  // logs this real proposal's acceptance-probability prediction. Fails safe —
  // never throws, never blocks trade creation.
  await captureLiveTradeOffer({
    tradeId: trade.id,
    leagueId: input.leagueId,
    proposerRosterId: input.proposerRosterId,
    receiverRosterId: input.receiverRosterId,
    items: input.assets,
    league,
    // The learning record carries the same letter as the receipt — the one grade, not a fourth rule.
    oneGradeLetter: serverDecisionResult?.participants?.find((p) => p.rosterId === input.proposerRosterId)?.grade ?? null,
  })

  if (input.parentTradeId && parent) {
    // The status and the counter link were written with the counter itself — see claimParentForCounter.
    await appendAfTradeStatusHistory({
      tradeId: parent.id,
      fromStatus: parent.status,
      toStatus: 'countered',
      actorUserId: input.proposedByUserId,
      reason: 'counter_offer',
    })
    await captureLiveTradeOutcome({ tradeId: parent.id, leagueId: input.leagueId, status: 'countered' })
  }

  await fanout(input.leagueId, {
    eventType: 'af_trade_proposed',
    title: 'New trade proposal',
    message: 'A trade has been proposed in your league.',
    actorUserId: input.proposedByUserId,
    meta: { tradeId: trade.id },
    dedupeKey: `af_trade:${trade.id}:created`,
    /*
     * A pending offer is private to the managers in it. This line used to be dispatched
     * to every member (push + email on by default), so the whole league was buzzed about
     * an offer between two people, the proposer was buzzed about their own offer, and the
     * receiver got it twice. The addressed notices below are the only delivery now; the
     * feed row and the realtime hint stay so open screens still refresh.
     */
    skipNotifications: true,
  })

  /*
   * These are the addressed notices: they name a person and land in the trade
   * categories that person's settings actually govern.
   *
   * `parent` is non-null exactly when this creation countered something: a set
   * `parentTradeId` that does not resolve throws above, so there is no third state.
   */
  await notifyOnTradeCreated({
    leagueId: input.leagueId,
    newTradeId: trade.id,
    actorUserId: input.proposedByUserId,
    receiverUserIds: participants
      .filter((r) => r.id !== proposer.id)
      .map((r) => r.platformUserId)
      .filter((id): id is string => Boolean(id)),
    counteredProposerUserId: parent?.proposedByUserId ?? null,
    /*
     * Each participant's side of THE grade, from the decision computed above and frozen into this
     * offer's receipt — the same letter the offer card shows. Keyed the way the recipients are.
     */
    gradeByUserId: new Map(
      (serverDecisionResult?.participants ?? []).flatMap((d) => {
        const uid = participants.find((r) => r.id === d.rosterId)?.platformUserId
        return uid ? [[uid, d] as const] : []
      }),
    ),
    multiTeam: participantRosterIds.length >= 3
      ? { teamCount: participantRosterIds.length, fairnessLabel: serverDecisionResult?.fairness?.label ?? null }
      : null,
  })

  /*
   * The offer card in the two managers' DM. A counter first closes the parent's card there
   * ("countered — the new offer is below"), then posts the new one, in that order.
   */
  const counteredParentId = parent?.id ?? null
  // The proposer can opt out of the offer card ("Send direct message" off in the trade window).
  // A countered parent's card is still closed, so that thread never shows a stale live offer.
  const sendOfferDm = (input.metadata as Record<string, unknown> | undefined)?.sendDirectMessage !== false
  syncTradeDm('offer', async ([dm, sources]) => {
    if (counteredParentId) {
      await dm
        .postTradeStatusToDm({
          source: 'native',
          tradeId: counteredParentId,
          status: 'countered',
          actorUserId: input.proposedByUserId,
        })
        .catch(() => null)
    }
    if (!sendOfferDm) return
    await dm.postTradeOfferToDm({
      source: 'native',
      tradeId: trade.id,
      load: () => sources.loadNativeTradeOffer(trade.id),
    })
  })

  return { id: trade.id }
}

/**
 * Refuse a trade that would put a team over the league's roster limit, read against the rosters as they are now
 * (`tradeRosterLimitCheck`) and credited with the drops each team named (./tradeDrops.ts).
 *
 * `actingRosterId` is the team acting (accepting): when IT is over, the refusal is `TradeDropsNeededError`, so its
 * screen asks it to choose drops. `stillToAccept` are teams that have not accepted yet and will name their own
 * drops when they do — their overage is not a refusal yet.
 */
export function assertTradeFitsRosters(
  league: Parameters<typeof tradeRosterLimitCheck>[0],
  rosters: Parameters<typeof tradeRosterLimitCheck>[1],
  items: ReadonlyArray<{ itemType: string; itemReference: string | null; fromRosterId: string; toRosterId: string }>,
  actingRosterId?: string,
  drops: TradeDrops = {},
  stillToAccept: ReadonlySet<string> = new Set(),
): void {
  const over = tradeRosterLimitCheck(league, rosters, items as Parameters<typeof tradeRosterLimitCheck>[2], drops)
  if (!over) return
  if (actingRosterId != null && over.overRosterIds.includes(actingRosterId)) {
    const acting = rosters.find((r) => r.id === actingRosterId)
    const named = drops[actingRosterId] ?? []
    throw new TradeDropsNeededError(
      actingRosterId,
      over.overBy[actingRosterId] ?? 1,
      over.limit,
      tradeDropCandidateIds(actingRosterId, acting?.playerData ?? null, items).filter((id) => !named.includes(id)),
    )
  }
  if (over.overRosterIds.every((id) => stillToAccept.has(id))) return
  throw new CodedTradeError(
    'ROSTER_ILLEGAL',
    `This trade would put a team over the league's roster limit (${over.limit}). That team has to make room first.`,
  )
}

/**
 * A trade made only of a native dynasty league's future picks (`fdp:` refs) — the one kind a dynasty startup may
 * make before and during its draft (`isStartupPickTradeAllowed`, leagueLifecycleService.ts).
 */
export function isNativePicksOnlyTrade(items: ReadonlyArray<{ itemType: string; itemReference?: string | null }>): boolean {
  return items.length > 0 && items.every((i) => parseInventoryPickId(String(i.itemReference ?? '')) != null)
}

export async function acceptAfLeagueTrade(input: {
  tradeId: string
  userId: string
  leagueId: string
  /** SERVER-ONLY: Chimmy accepts for this team, which it runs (./chimmyActor.ts). Routes never set it. */
  chimmyForRosterId?: string | null
  /**
   * Players the accepting team drops as part of the trade (./tradeDrops.ts). Undefined keeps what it named
   * before; an array replaces it.
   */
  drops?: string[]
}): Promise<{ status: string }> {
  const trade = await prisma.afLeagueTrade.findFirst({
    where: { id: input.tradeId, leagueId: input.leagueId },
    include: { items: true },
  })
  if (!trade) throw new Error('Trade not found')
  if (trade.status !== 'pending') throw new Error('Trade is not pending')
  if (trade.expiresAt && trade.expiresAt < new Date()) throw new Error('Trade expired')

  const participantRosterIds = [...new Set([
    trade.proposerRosterId,
    trade.receiverRosterId,
    ...trade.items.flatMap((i) => [i.fromRosterId, i.toRosterId]),
  ])]
  const participants = await prisma.roster.findMany({ where: { id: { in: participantRosterIds }, leagueId: input.leagueId } })
  const chimmy = input.chimmyForRosterId
    ? await resolveChimmyActor(input.leagueId, input.chimmyForRosterId, input.userId)
    : null
  // Chimmy answers as the team itself, never as whatever else the commissioner runs in this league.
  let acceptingRoster = input.chimmyForRosterId
    ? (chimmy ? participants.find((r) => r.id === input.chimmyForRosterId && r.id !== trade.proposerRosterId) : undefined)
    : participants.find((r) => r.id !== trade.proposerRosterId && isRosterManagedBy(r, input.userId))
  if (!acceptingRoster && !input.chimmyForRosterId) {
    const acceptingIdentityIds = await managedPlatformIds(input.leagueId, input.userId)
    acceptingRoster = participants.find((r) => r.id !== trade.proposerRosterId && acceptingIdentityIds.has(r.platformUserId))
  }
  if (!acceptingRoster && !input.chimmyForRosterId) {
    const coOwnerRosterId = await acceptedCoOwnerRosterId(input.leagueId, input.userId)
    acceptingRoster = participants.find((r) => r.id !== trade.proposerRosterId && r.id === coOwnerRosterId)
  }
  if (!acceptingRoster) throw new Error('Only a participating manager can accept')
  // The DM line names who answered: Chimmy for a team it runs, never the commissioner behind it.
  const dmActor = chimmy ? { actorName: 'Chimmy' } : { actorUserId: input.userId }

  const league = await prisma.league.findUnique({ where: { id: input.leagueId } })
  if (!league) throw new Error('League not found')

  /*
   * 🛑 ACCEPTANCE IS WHERE THE DEADLINE BINDS A TRADE, AND IT WAS NEVER CHECKED HERE. An offer made in
   * week 11 could be accepted in week 14 and settle. Checked before anything is written, so a refused
   * acceptance leaves the offer exactly as it was. Once accepted, the review period (commissioner,
   * league vote, processing delay) may finish after the deadline — see `finalizeAfLeagueTradeProcessing`.
   */
  const deadline = await resolveTradeDeadlineStatus(league, resolveLeagueTradeSettings(league).tradeDeadlineWeek, {}, { items: trade.items })
  if (deadline.passed) throw new CodedTradeError('TRADE_DEADLINE', tradeDeadlinePassedMessage(deadline))
  const storedMetadata = trade.metadata && typeof trade.metadata === 'object' && !Array.isArray(trade.metadata)
    ? trade.metadata as Record<string, unknown>
    : {}
  const alreadyAccepted = new Set(Array.isArray(storedMetadata.acceptedRosterIds) ? storedMetadata.acceptedRosterIds.map(String) : [])
  // The accepting team's drops: its own entry only, checked against its roster now.
  let drops = readTradeDrops(storedMetadata)
  if (input.drops !== undefined) {
    const own = normalizeDropIds(input.drops)
    const refusal = tradeDropsRefusal({ rosterId: acceptingRoster.id, playerData: acceptingRoster.playerData, dropIds: own, items: trade.items })
    if (refusal) throw new CodedTradeError('INVALID_TRADE_DROPS', refusal)
    drops = withRosterDrops(drops, acceptingRoster.id, own)
  }
  // The roster limit, against the rosters as they are now — not only as they were when the offer was made. A team
  // still to accept in a multi-team trade names its own drops when it does.
  const stillToAccept = new Set(participantRosterIds.filter((id) => id !== trade.proposerRosterId && id !== acceptingRoster.id && !alreadyAccepted.has(id)))
  assertTradeFitsRosters(league, participants, trade.items, acceptingRoster.id, drops, stillToAccept)
  const overPosition = await tradePositionLimitRefusal({
    leagueId: trade.leagueId, league, rosters: participants, items: trade.items, drops, actingRosterId: acceptingRoster.id, skip: stillToAccept,
  })
  if (overPosition) throw new CodedTradeError('POSITION_LIMIT', overPosition)

  const metadata: Record<string, unknown> = { ...storedMetadata }
  if (Object.keys(drops).length) metadata[TRADE_DROPS_KEY] = drops
  else delete metadata[TRADE_DROPS_KEY]
  const accepted = new Set(alreadyAccepted)
  accepted.add(acceptingRoster.id)
  const requiredAcceptances = participantRosterIds.filter((id) => id !== trade.proposerRosterId)
  if (!requiredAcceptances.every((id) => accepted.has(id))) {
    await prisma.afLeagueTrade.update({
      where: { id: trade.id },
      data: { metadata: { ...metadata, participantRosterIds, acceptedRosterIds: [...accepted], multiTeam: participantRosterIds.length > 2 } as Prisma.InputJsonValue },
    })
    await appendAfTradeStatusHistory({
      tradeId: trade.id,
      fromStatus: 'pending',
      toStatus: 'pending',
      actorUserId: input.userId,
      reason: 'participant_accepted',
      metadata: { acceptingRosterId: acceptingRoster.id, accepted: accepted.size, required: requiredAcceptances.length },
    })
    return { status: 'pending' }
  }
  await prisma.afLeagueTrade.update({
    where: { id: trade.id },
    data: { metadata: { ...metadata, participantRosterIds, acceptedRosterIds: [...accepted], multiTeam: participantRosterIds.length > 2 } as Prisma.InputJsonValue },
  })

  const rosterTxGateAccept = await assertRosterTransactionsAllowed({
    leagueId: input.leagueId,
    league,
    rosterIds: participantRosterIds,
    userId: input.userId,
    kind: 'trade',
  })
  if (!rosterTxGateAccept.ok) throw new Error(rosterTxGateAccept.error)
  const survivorAtAccept = await assertSurvivorTradeRulesForAfTrade(input.leagueId, participantRosterIds, trade.items)
  const survivorHeld = survivorAtAccept.holdForCommissioner
  // The hold copy follows League.language (lib/survivor/survivorGovernanceCopy.ts).
  const survivorHoldCopy = governanceCopy((league as { language?: string | null } | null)?.language)

  const life = await assertLifecycleActionAllowed(input.leagueId, 'trade_act', input.userId, {
    isElevatedCommissioner: chimmy ? false : await isElevatedCommissioner(input.leagueId, input.userId),
    picksOnly: isNativePicksOnlyTrade(trade.items),
  })
  if (!life.ok) throw lifecycleGateThrowable(life.err)

  // "Hold flagged trades" (lib/integrity/holdFlaggedTrades.ts): a trade the collusion check flags now,
  // before it executes, goes to commissioner review whatever the league's review mode.
  // Survivor "hold it for the commissioner" (the trade-rule check could not run) takes the same route.
  const held = survivorHeld || (
    trade.reviewType !== 'commissioner' &&
    (await shouldHoldAcceptedTrade({ leagueId: input.leagueId, settings: league.settings, ref: { kind: 'af', tradeId: trade.id } })))
  const reviewType = held ? 'commissioner' : trade.reviewType

  if (reviewType === 'instant') {
    await finalizeAfLeagueTradeProcessing({ tradeId: trade.id, actorUserId: input.userId, deadlineChecked: true })
    await notifyProposerOfDecision({
      leagueId: input.leagueId,
      tradeId: trade.id,
      proposerUserId: trade.proposedByUserId,
      type: 'trade_accepted',
      title: 'Your trade offer was accepted',
    })
    announceTradeStatusInDm({ tradeId: trade.id, status: 'accepted', ...dmActor })
    announceTradeInLeagueChat(trade.id)
    return { status: 'processed' }
  }

  if (reviewType === 'commissioner') {
    await prisma.afLeagueTrade.update({
      where: { id: trade.id },
      data: { status: 'awaiting_commissioner', acceptedAt: new Date() },
    })
    await appendAfTradeStatusHistory({
      tradeId: trade.id,
      fromStatus: 'pending',
      toStatus: 'awaiting_commissioner',
      actorUserId: input.userId,
    })
    await fanout(input.leagueId, {
      eventType: 'af_trade_awaiting_commissioner',
      title: 'Trade awaiting commissioner',
      message: 'A trade is waiting for commissioner review.',
      actorUserId: input.userId,
      meta: { tradeId: trade.id },
      dedupeKey: `af_trade:${trade.id}:awaiting_comm`,
    })
    await notifyProposerOfDecision({
      leagueId: input.leagueId,
      tradeId: trade.id,
      proposerUserId: trade.proposedByUserId,
      type: 'trade_accepted',
      title: 'Your trade offer was accepted',
      body: survivorHeld
        ? survivorHoldCopy.tradeHeldForCommissioner
        : held
        ? 'The league integrity check flagged it, so it is held for commissioner review before processing.'
        : 'It now goes to commissioner review before processing.',
    })
    announceTradeStatusInDm({
      tradeId: trade.id,
      status: 'accepted',
      ...dmActor,
      detail: survivorHeld
        ? survivorHoldCopy.tradeHeldForCommissioner
        : held
        ? 'The league integrity check flagged it, so it is held for commissioner review.'
        : 'It goes to commissioner review before it processes.',
    })
    announceTradeInLeagueChat(
      trade.id,
      survivorHeld
        ? survivorHoldCopy.tradeHeldChat
        : held
        ? 'Accepted. Held for commissioner review by the league integrity check.'
        : 'Accepted. It goes to commissioner review before it processes.',
    )
    return { status: 'awaiting_commissioner' }
  }

  if (reviewType === 'league_vote') {
    await prisma.afLeagueTrade.update({
      where: { id: trade.id },
      data: { status: 'awaiting_votes', acceptedAt: new Date() },
    })
    await appendAfTradeStatusHistory({
      tradeId: trade.id,
      fromStatus: 'pending',
      toStatus: 'awaiting_votes',
      actorUserId: input.userId,
    })
    await fanout(input.leagueId, {
      eventType: 'af_trade_veto_window',
      title: 'Trade in veto window',
      message: 'League members may cast a veto vote.',
      actorUserId: input.userId,
      meta: { tradeId: trade.id },
      dedupeKey: `af_trade:${trade.id}:votes`,
    })
    await notifyProposerOfDecision({
      leagueId: input.leagueId,
      tradeId: trade.id,
      proposerUserId: trade.proposedByUserId,
      type: 'trade_accepted',
      title: 'Your trade offer was accepted',
      body: 'It now enters the league veto window before processing.',
    })
    announceTradeStatusInDm({
      tradeId: trade.id,
      status: 'accepted',
      ...dmActor,
      detail: 'The league veto window is open before it processes.',
    })
    announceTradeInLeagueChat(trade.id, 'Accepted. The league veto window is open before it processes.')
    return { status: 'awaiting_votes' }
  }

  await finalizeAfLeagueTradeProcessing({ tradeId: trade.id, actorUserId: input.userId, deadlineChecked: true })
  await notifyProposerOfDecision({
    leagueId: input.leagueId,
    tradeId: trade.id,
    proposerUserId: trade.proposedByUserId,
    type: 'trade_accepted',
    title: 'Your trade offer was accepted',
  })
  announceTradeStatusInDm({ tradeId: trade.id, status: 'accepted', ...dmActor })
  announceTradeInLeagueChat(trade.id)
  return { status: 'processed' }
}

export async function finalizeAfLeagueTradeProcessing(input: {
  tradeId: string
  actorUserId: string
  /** Recorded on this processing's status-history rows — e.g. the commissioner review that was shown. */
  auditMetadata?: Record<string, unknown>
  /** The caller is `acceptAfLeagueTrade`, which checked the deadline at the moment of acceptance. */
  deadlineChecked?: boolean
  /**
   * An elevated commissioner forcing a still-pending offer through past the deadline — the same
   * `commissionerOverride` convention the redraft trade runtime uses (TRADE_DEADLINE_PASSED is
   * skipped when it is set). Only ever set by a route that has already checked the commissioner
   * gate; never by a manager's request.
   */
  commissionerOverride?: boolean
  /**
   * The trade is being pushed through by a commissioner's decision (an approval of a reviewed trade,
   * or the commissioner-only process route). Like `commissionerOverride` it means the Survivor trade
   * rules were waived by the commissioner, so a held free-trade token is not spent.
   */
  commissionerApproved?: boolean
  /**
   * The league-vote window ran out without enough vetoes (the sweep in
   * lib/automation/jobs/trades/processDueScheduledTrades.ts). The trade then goes through on its own, so
   * no commissioner is needed to finish it. Only ever set by that sweep, never from a request.
   */
  vetoWindowElapsed?: boolean
}): Promise<void> {
  const trade = await prisma.afLeagueTrade.findUniqueOrThrow({
    where: { id: input.tradeId },
    include: { items: true },
  })
  if (trade.status === 'processed') return

  const participantRosterIds = [...new Set([
    trade.proposerRosterId,
    trade.receiverRosterId,
    ...trade.items.flatMap((item) => [item.fromRosterId, item.toRosterId]),
  ])]

  const processable = new Set(['pending', 'awaiting_commissioner', 'awaiting_votes', 'scheduled'])
  if (!processable.has(trade.status)) {
    throw new Error('Trade cannot be processed in this state')
  }
  if (trade.status === 'awaiting_votes' && !input.vetoWindowElapsed) {
    const ok = await isElevatedCommissioner(trade.leagueId, input.actorUserId)
    if (!ok) throw new Error('Commissioner must finalize trades after the veto window')
  }

  const league = await prisma.league.findUniqueOrThrow({ where: { id: trade.leagueId } })
  await assertTradeTeamsSwitched(trade.leagueId, league.platform, participantRosterIds)
  // Survivor: a free-trade token this trade relies on is spent once the trade has executed (below).
  // Read BEFORE the assets move, while the played-player facts still describe the trade. Survivor only.
  const survivorBypass = league.survivorMode
    ? await checkSurvivorTradeRules({
      leagueId: trade.leagueId,
      rosterIds: participantRosterIds,
      rosterIdSpace: 'league',
      players: trade.items.filter((i) => i.itemType === 'player' && i.itemReference).map((i) => ({ playerId: String(i.itemReference), fromRosterId: i.fromRosterId })),
    }).catch(() => null)
    : null
  const rosterTxGateFinalize = await assertRosterTransactionsAllowed({
    leagueId: trade.leagueId,
    league,
    rosterIds: participantRosterIds,
    userId: input.actorUserId,
    kind: 'trade',
  })
  if (!rosterTxGateFinalize.ok) throw new Error(rosterTxGateFinalize.error)

  const settings = resolveLeagueTradeSettings(league)

  /*
   * THE DEADLINE AT EXECUTION, FOR A TRADE NOBODY ACCEPTED. `awaiting_commissioner`, `awaiting_votes`
   * and `scheduled` are reached only through an acceptance (or an execution) that already passed the
   * deadline, so they may finish their review period after it — what Sleeper and ESPN do. A trade
   * still `pending` here was never accepted — a commissioner processing the bare offer — and is held
   * to the deadline like a new proposal.
   */
  if (trade.status === 'pending' && !input.deadlineChecked && !input.commissionerOverride) {
    const deadline = await resolveTradeDeadlineStatus(league, settings.tradeDeadlineWeek, {}, { items: trade.items })
    if (deadline.passed) throw new CodedTradeError('TRADE_DEADLINE', tradeDeadlinePassedMessage(deadline))
  }
  const delayH = settings.processingDelayHours ?? trade.processingDelayHours ?? 0

  if (trade.status === 'scheduled' && trade.scheduledProcessAt && trade.scheduledProcessAt > new Date()) {
    throw new Error('Trade is scheduled for a future processing time')
  }

  if (delayH > 0 && !trade.scheduledProcessAt && trade.status !== 'scheduled') {
    const when = new Date(Date.now() + delayH * 3600 * 1000)
    await prisma.afLeagueTrade.update({
      where: { id: trade.id },
      data: { status: 'scheduled', scheduledProcessAt: when },
    })
    await appendAfTradeStatusHistory({
      tradeId: trade.id,
      fromStatus: trade.status,
      toStatus: 'scheduled',
      actorUserId: input.actorUserId,
      reason: 'delayed_processing',
      ...(input.auditMetadata ? { metadata: input.auditMetadata } : {}),
    })
    await appendAfTradeProcessingEvent({
      tradeId: trade.id,
      eventType: 'trade_scheduled',
      payload: { processAt: when.toISOString() },
    })
    return
  }

  const assets: TradeAssetInput[] = trade.items.map((i) => ({
    itemType: i.itemType as TradeAssetInput['itemType'],
    itemReference: i.itemReference,
    fromRosterId: i.fromRosterId,
    toRosterId: i.toRosterId,
    faabAmount: i.faabAmount,
    metadata: (i.metadata as Record<string, unknown>) ?? {},
  }))

  // The roster limit at execution: a review period or a processing delay can end days after the offer, and the
  // rosters may have changed since. Refused before anything moves; the trade keeps its status, so it goes through
  // once the team has made room (a scheduled one is retried by its sweep, which records each refusal).
  const tradeDrops = readTradeDrops(trade.metadata)
  const rostersNow = await prisma.roster.findMany({ where: { id: { in: participantRosterIds }, leagueId: trade.leagueId }, select: { id: true, playerData: true } })
  assertTradeFitsRosters(league, rostersNow, trade.items, undefined, tradeDrops)
  const overPosition = await tradePositionLimitRefusal({ leagueId: trade.leagueId, league, rosters: rostersNow, items: trade.items, drops: tradeDrops })
  if (overPosition) throw new CodedTradeError('POSITION_LIMIT', overPosition)

  // An unlinked team (a league drafted before draft finalization linked every team) would skip the
  // season-roster move inside the transaction below — the traded player kept scoring for his old team.
  await ensureSeasonRosterLinksBeforeMove(trade.leagueId)
  const decisionQuote = participantRosterIds.length === 2
    ? await quoteSettlementAssets(trade.leagueId, trade.proposerRosterId, trade.receiverRosterId,
        assets.map((asset) => ({ ...asset, itemReference: asset.itemReference ?? null }))) : null

  await prisma.$transaction(async (tx) => {
    // 🛑 CLAIM FIRST, AND CONDITIONALLY. This was a bare `update({ where: { id } })` sitting
    // AFTER the asset move, so it processed unconditionally: two concurrent finalizers each read
    // a processable trade, each applied the assets, and each wrote `processed`. Assets applied
    // twice, one row to show for it.
    //
    // That needed two humans acting at once until `processDueScheduledTrades` started sweeping
    // due trades automatically — a cron running beside a manager pressing "process" makes it
    // routine rather than exotic, so the guard lands with the sweep that creates the exposure.
    //
    // Claiming on the status we READ, before any asset moves, means the loser throws here and
    // never touches a roster; the transaction rolls back whatever it had done.
    const claimed = await tx.afLeagueTrade.updateMany({
      where: { id: trade.id, status: trade.status },
      data: { status: 'processed', processedAt: new Date() },
    })
    if (claimed.count === 0) {
      throw new Error('TRADE_ALREADY_PROCESSED')
    }
    // ⚠ BEFORE-STATE IS READ HERE AND NOWHERE LATER. `applyTradeAssetsInTransaction` overwrites
    // `playerData` and `faabRemaining` on both rosters, so inside this transaction these rows stop
    // being "before" the moment it runs. After the claim, so only the race winner captures.
    if (isPirateLeague(league)) await assertPirateTradeAllowed(trade.leagueId, assets.map((asset) => ({
      fromRosterId: asset.fromRosterId,
      assetType: asset.itemType,
      playerId: asset.itemType === 'player' ? asset.itemReference : null,
    })), tx, undefined, { genericRosterIds: true, settle: true })
    const beforeState = await captureGenericRosterState(tx, participantRosterIds)
    const salaryEvidence = await applyTradeAssetsInTransaction(tx, {
      leagueId: trade.leagueId,
      proposerRosterId: trade.proposerRosterId,
      receiverRosterId: trade.receiverRosterId,
      participantRosterIds,
      assets,
      tradeId: trade.id,
    })
    // The drops each team named (./tradeDrops.ts), after the assets moved and in the same transaction: a trade
    // that does not execute never costs anybody a player.
    const droppedInTrade = await applyTradeDropsInTransaction(tx, { leagueId: trade.leagueId, drops: tradeDrops })

    // IMMUTABLE EVIDENCE FOR THE GENERIC PATH. The native redraft route got this first; this side
    // was left explicitly uncovered, with `TradeExecutionSnapshot.genericTradeId` and its relation
    // sitting unused, so half of all executed trades still left a reversal nothing to restore to.
    await writeGenericTradeExecutionSnapshot(tx, {
      tradeId: trade.id,
      leagueId: trade.leagueId,
      proposerRosterId: trade.proposerRosterId,
      receiverRosterId: trade.receiverRosterId,
      executedByActorId: input.actorUserId,
      // From the status that was READ — the same value the claim above is conditional on.
      executedByActorRole: genericTradeActorRole(trade.status),
      governance: {
        statusWhenFinalized: trade.status,
        reviewType: trade.reviewType ?? null,
        vetoThresholdPercent: trade.vetoThresholdPercent ?? null,
        processingDelayHours: delayH,
        scheduledProcessAt: trade.scheduledProcessAt?.toISOString() ?? null,
      },
      validations: { rosterTransactionGate: 'ok' },
      assetSummary: { items: assets.length, assets, ...(Object.keys(droppedInTrade).length ? { drops: droppedInTrade } : {}) },
      beforeState,
      salaryEvidence,
      decisionQuote,
      afterState: await captureGenericRosterState(tx, participantRosterIds),
      executedAt: new Date(),
    })
    await appendAfTradeStatusHistory({
      tradeId: trade.id,
      fromStatus: trade.status,
      toStatus: 'processed',
      actorUserId: input.actorUserId,
      reason: 'processed',
      ...(input.auditMetadata ? { metadata: input.auditMetadata } : {}),
    })
    await appendAfTradeProcessingEvent({ tradeId: trade.id, eventType: 'trade_processed', payload: {} })
    await logAfTradeAudit({
      leagueId: trade.leagueId,
      userId: input.actorUserId,
      actionType: 'af_trade_processed',
      tradeId: trade.id,
      afterState: { status: 'processed' },
    })
  }, { isolationLevel: 'Serializable', timeout: 20_000 })

  // Trade Learning Phase 8 live capture — outside the transaction per the
  // ADR's behavior-preservation strategy (a capture failure must never roll
  // back an already-successful trade). Fails safe, never throws.
  await captureLiveTradeOutcome({ tradeId: trade.id, leagueId: trade.leagueId, status: 'processed' })
  // A commissioner forcing or approving the trade through is the override: a held token stays unspent.
  const survivorRedeemSource = survivorBypassSourceToRedeem(survivorBypass, { commissionerOverride: input.commissionerOverride === true, commissionerApproved: input.commissionerApproved === true })
  if (survivorRedeemSource && survivorBypass?.ok) {
    await redeemSurvivorTradeBypass({ leagueId: trade.leagueId, week: survivorBypass.week ?? 0, tradeRef: `af:${trade.id}`, source: survivorRedeemSource, actorUserId: input.actorUserId })
  }

  // Studio reads processed assets only. Failed chat delivery cannot undo a settled trade.
  void import('@/lib/storyline-studio/storylineService')
    .then(({ onStudioTradeProcessed }) => onStudioTradeProcessed(trade.leagueId, trade.id))
    .catch(() => console.warn('[af-trade] Storyline Studio deferred to the scheduled sweep'))

  // The integrity scan: the trade review, run once the trade has settled. Native trades were never
  // scanned before the scan read real trades (2026-09-27). Fire-and-forget; the worker checks entitlement.
  // Wrapped so neither a sync throw nor a rejection can reach a trade that has already settled.
  void Promise.resolve()
    .then(() => enqueueCollusionScan(trade.leagueId, { kind: 'af', tradeId: trade.id }, [trade.proposerRosterId, trade.receiverRosterId]))
    .catch((e) => console.error('[af-trade] enqueueCollusionScan failed', e))

  recordProductEvent(ENGAGEMENT.TRADE_PROCESSED, {
    userId: input.actorUserId,
    meta: { leagueId: trade.leagueId, tradeId: trade.id, itemCount: trade.items.length },
  })

  await fanout(trade.leagueId, {
    eventType: 'af_trade_processed',
    title: 'Trade processed',
    message: 'A trade has been processed; rosters updated.',
    actorUserId: input.actorUserId,
    meta: { tradeId: trade.id },
    dedupeKey: `af_trade:${trade.id}:processed`,
  })
}

export async function commissionerAfTradeDecision(input: {
  tradeId: string
  leagueId: string
  userId: string
  decision: 'approve' | 'reject'
  /**
   * The commissioner review they were shown (`GET …/trades/{id}/review` → `reviewId`), logged with the
   * decision (design step 6: "decision logged"). Null when there was none, or it was not saved yet.
   */
  reviewId?: string | null
}): Promise<void> {
  const auditMetadata = { commissionerDecision: input.decision, reviewId: input.reviewId ?? null }
  const elevated = await isElevatedCommissioner(input.leagueId, input.userId)
  if (!elevated) throw new Error('Commissioner only')

  const trade = await prisma.afLeagueTrade.findFirst({
    where: { id: input.tradeId, leagueId: input.leagueId },
  })
  if (!trade) throw new Error('Trade not found')
  if (trade.status !== 'awaiting_commissioner') throw new Error('Trade is not awaiting commissioner')

  if (input.decision === 'reject') {
    // Claimed on the status that was read (as cancel does): a reject that lost a race with settlement
    // must not write `rejected` over `processed` after the rosters moved.
    const claimed = await prisma.afLeagueTrade.updateMany({
      where: { id: trade.id, status: trade.status },
      data: { status: 'rejected', rejectedAt: new Date() },
    })
    if (claimed.count === 0) throw new Error('Trade changed state before it could be rejected')
    await appendAfTradeStatusHistory({
      tradeId: trade.id,
      fromStatus: trade.status,
      toStatus: 'rejected',
      actorUserId: input.userId,
      reason: 'commissioner_reject',
      metadata: auditMetadata,
    })
    await captureLiveTradeOutcome({ tradeId: trade.id, leagueId: input.leagueId, status: 'rejected' })
    await notifyProposerOfDecision({
      leagueId: input.leagueId,
      tradeId: trade.id,
      proposerUserId: trade.proposedByUserId,
      type: 'trade_rejected',
      title: 'Your trade offer was rejected',
      body: 'The commissioner rejected this trade.',
    })
    announceTradeStatusInDm({ tradeId: trade.id, status: 'rejected', actorName: 'The commissioner' })
    return
  }

  await finalizeAfLeagueTradeProcessing({ tradeId: trade.id, actorUserId: input.userId, auditMetadata, commissionerApproved: true })
}

export async function rejectAfLeagueTrade(input: {
  tradeId: string
  leagueId: string
  userId: string
  /** SERVER-ONLY: Chimmy declines for this team, which it runs (./chimmyActor.ts). Routes never set it. */
  chimmyForRosterId?: string | null
  /** Chimmy's one-line reason, shown under its decline in the managers' DM. */
  note?: string | null
}): Promise<void> {
  const trade = await prisma.afLeagueTrade.findFirst({
    where: { id: input.tradeId, leagueId: input.leagueId },
  })
  if (!trade) throw new Error('Trade not found')
  if (trade.status !== 'pending') throw new Error('Trade is not pending')

  const tradeWithItems = await prisma.afLeagueTrade.findFirst({
    where: { id: input.tradeId, leagueId: input.leagueId }, include: { items: true },
  })
  const participantIds = [...new Set([
    trade.proposerRosterId,
    trade.receiverRosterId,
    ...(tradeWithItems?.items ?? []).flatMap((i) => [i.fromRosterId, i.toRosterId]),
  ])]
  const chimmy = input.chimmyForRosterId
    && input.chimmyForRosterId !== trade.proposerRosterId
    && participantIds.includes(input.chimmyForRosterId)
    ? await resolveChimmyActor(input.leagueId, input.chimmyForRosterId, input.userId)
    : null
  if (input.chimmyForRosterId && !chimmy) throw new Error('Chimmy is not running that team')
  let isRecv = Boolean(chimmy) || Boolean(await prisma.roster.findFirst({
    where: { id: { in: participantIds.filter((id) => id !== trade.proposerRosterId) }, platformUserId: input.userId },
  }))
  if (!isRecv && !chimmy) {
    const rejectingIdentityIds = await managedPlatformIds(input.leagueId, input.userId)
    const receivingRosters = await prisma.roster.findMany({
      where: { id: { in: participantIds.filter((id) => id !== trade.proposerRosterId) }, leagueId: input.leagueId },
    })
    isRecv = receivingRosters.some((roster) => rejectingIdentityIds.has(roster.platformUserId))
  }
  const league = await prisma.league.findUnique({ where: { id: input.leagueId } })
  const isComm = league?.userId === input.userId
  const coOwnerRosterId = await acceptedCoOwnerRosterId(input.leagueId, input.userId)
  const isCoOwnerReceiver = !!coOwnerRosterId && participantIds.includes(coOwnerRosterId) && coOwnerRosterId !== trade.proposerRosterId
  if (!isRecv && !isCoOwnerReceiver && !isComm) throw new Error('Only the receiving manager or commissioner can reject')
  isRecv ||= isCoOwnerReceiver

  // Claimed on the status that was read (as cancel does): a decline that lost a race with an accept
  // must not write `rejected` over `processed` after the rosters moved.
  const claimed = await prisma.afLeagueTrade.updateMany({
    where: { id: trade.id, status: trade.status },
    data: { status: 'rejected', rejectedAt: new Date() },
  })
  if (claimed.count === 0) throw new Error('Trade changed state before it could be declined')
  await appendAfTradeStatusHistory({
    tradeId: trade.id,
    fromStatus: trade.status,
    toStatus: 'rejected',
    actorUserId: input.userId,
    reason: 'rejected',
  })
  await captureLiveTradeOutcome({ tradeId: trade.id, leagueId: input.leagueId, status: 'rejected' })
  await notifyProposerOfDecision({
    leagueId: input.leagueId,
    tradeId: trade.id,
    proposerUserId: trade.proposedByUserId,
    type: 'trade_rejected',
    title: 'Your trade offer was rejected',
  })
  // A commissioner who is not a party is named by role, not by account.
  announceTradeStatusInDm(
    chimmy
      ? { tradeId: trade.id, status: 'rejected', actorName: 'Chimmy', detail: input.note ?? null }
      : isRecv
      ? { tradeId: trade.id, status: 'rejected', actorUserId: input.userId }
      : { tradeId: trade.id, status: 'rejected', actorName: 'The commissioner' },
  )
}

export async function cancelAfLeagueTrade(input: { tradeId: string; leagueId: string; userId: string }): Promise<void> {
  const trade = await prisma.afLeagueTrade.findFirst({
    where: { id: input.tradeId, leagueId: input.leagueId },
  })
  if (!trade) throw new Error('Trade not found')
  if (!['pending', 'scheduled'].includes(trade.status)) throw new Error('Cannot cancel')

  const isProp = await prisma.roster.findFirst({
    where: { id: trade.proposerRosterId, platformUserId: input.userId },
  })
  const elevated = await isElevatedCommissioner(input.leagueId, input.userId)
  const isCoOwnerProposer = await isAcceptedCoOwnerForRoster(input.leagueId, trade.proposerRosterId, input.userId)
  if (!isProp && !isCoOwnerProposer && !elevated) throw new Error('Only proposer or commissioner can cancel')

  /*
   * 🛑 THE PROPOSER COULD WITHDRAW A TRADE THE OTHER MANAGER HAD ALREADY ACCEPTED. `scheduled` is set only
   * by `finalizeAfLeagueTradeProcessing` when a processing delay applies: the trade was accepted (and
   * approved, where review applies) and is waiting out the delay. Only a PENDING offer is still the
   * proposer's to withdraw.
   *
   * A commissioner may still stop a scheduled trade before it processes — but only one who is not the
   * proposer. A commissioner who proposed the trade is a party to it, and gets the proposer's rule.
   */
  if (trade.status === 'scheduled' && (isProp || !elevated)) {
    throw new Error('This trade was accepted and is scheduled to process; only a commissioner can cancel it')
  }

  /*
   * ⚠ CLAIM ON THE STATUS WE READ. This was a bare `update({ where: { id } })`, so a cancel that read
   * `scheduled` and wrote a moment after the scheduled processor claimed the trade overwrote `processed`
   * with `cancelled` — after the rosters had moved. Settlement claims the same way; the loser throws.
   */
  const claimed = await prisma.afLeagueTrade.updateMany({
    where: { id: trade.id, status: trade.status },
    data: { status: 'cancelled', cancelledAt: new Date() },
  })
  if (claimed.count === 0) throw new Error('Trade changed state before it could be cancelled')
  await appendAfTradeStatusHistory({
    tradeId: trade.id,
    fromStatus: trade.status,
    toStatus: 'cancelled',
    actorUserId: input.userId,
  })
  await captureLiveTradeOutcome({ tradeId: trade.id, leagueId: input.leagueId, status: 'cancelled' })
  announceTradeStatusInDm(
    isProp
      ? { tradeId: trade.id, status: 'cancelled', actorUserId: input.userId }
      : { tradeId: trade.id, status: 'cancelled', actorName: 'The commissioner' },
  )
}

/**
 * A still-pending offer expires when the trade deadline passes (lib/trade-deadline/expireOffersAtDeadline.ts).
 *
 * Nobody could accept it anyway — acceptance re-checks the deadline — but left `pending` it sat in both
 * inboxes as a live offer that would refuse every click, which reads as broken. Only a PENDING offer
 * expires: one already accepted and waiting on review, a vote or a processing delay passed the gate at
 * acceptance and finishes its window (see `acceptAfLeagueTrade`).
 *
 * Claimed on the status read, like cancel, so a manager acting at the same instant wins or loses
 * cleanly. Both sides are told; the notice is idempotent per trade, so a re-run cannot send twice.
 * Returns false when the offer had already moved on.
 */
export async function expireAfLeagueTradeAtDeadline(input: {
  tradeId: string
  leagueId: string
  /** Names the limit that closed trades, for the notice. */
  reason: string
}): Promise<boolean> {
  const trade = await prisma.afLeagueTrade.findFirst({ where: { id: input.tradeId, leagueId: input.leagueId } })
  if (!trade || trade.status !== 'pending') return false
  const claimed = await prisma.afLeagueTrade.updateMany({
    where: { id: trade.id, status: 'pending' },
    data: { status: 'expired' },
  })
  if (claimed.count === 0) return false
  await appendAfTradeStatusHistory({
    tradeId: trade.id,
    fromStatus: 'pending',
    toStatus: 'expired',
    actorUserId: null,
    reason: 'trade_deadline_passed',
    metadata: { detail: input.reason },
  })
  await captureLiveTradeOutcome({ tradeId: trade.id, leagueId: input.leagueId, status: 'expired' })

  try {
    const metadata = trade.metadata && typeof trade.metadata === 'object' && !Array.isArray(trade.metadata)
      ? trade.metadata as Record<string, unknown>
      : {}
    const partyRosterIds = Array.isArray(metadata.participantRosterIds) && metadata.participantRosterIds.length > 0
      ? metadata.participantRosterIds.map(String)
      : [trade.proposerRosterId, trade.receiverRosterId]
    const rosters = await prisma.roster.findMany({
      where: { id: { in: partyRosterIds }, leagueId: input.leagueId },
      select: { platformUserId: true },
    })
    const raw = rosters
      .map((r) => r.platformUserId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0 && !isSeatPlaceholderUserId(id))
    const userIds = [...new Set(await Promise.all(raw.map(deliverableUserId)))]
    if (userIds.length > 0) {
      const { ingest, tradeEvent } = await import('@/lib/notification-engine')
      const event = tradeEvent({
        userIds,
        leagueId: input.leagueId,
        type: 'trade_rejected',
        tradeId: trade.id,
        title: 'Trade offer expired at the deadline',
        body: `${input.reason} Pending offers expire when trades close.`,
      })
      await ingest({ ...event, meta: { ...event.meta, idempotencyKey: `trade-deadline-expiry:${trade.id}` } })
    }
  } catch {
    /* a notice failure never undoes the expiry */
  }
  return true
}

export async function castAfTradeVetoVote(input: {
  tradeId: string
  leagueId: string
  userId: string
  voterRosterId: string
  vote: 'veto' | 'allow'
}): Promise<void> {
  const trade = await prisma.afLeagueTrade.findFirst({
    where: { id: input.tradeId, leagueId: input.leagueId },
    include: { items: true },
  })
  if (!trade) throw new Error('Trade not found')
  if (trade.status !== 'awaiting_votes') throw new Error('Trade is not in veto window')

  const vr = await prisma.roster.findFirst({
    where: { id: input.voterRosterId, leagueId: input.leagueId },
  })
  if (!vr || (!isRosterManagedBy(vr, input.userId) && !await isAcceptedCoOwnerForRoster(input.leagueId, vr.id, input.userId))) throw new Error('Invalid voter roster')
  const tradeMetadata = trade.metadata && typeof trade.metadata === 'object' && !Array.isArray(trade.metadata)
    ? trade.metadata as Record<string, unknown>
    : {}
  const recordedParticipants = Array.isArray(tradeMetadata.participantRosterIds)
    ? tradeMetadata.participantRosterIds.map(String)
    : []
  const tradingParties = new Set([trade.proposerRosterId, trade.receiverRosterId, ...recordedParticipants])
  if (tradingParties.has(vr.id)) {
    throw new Error('Trading parties cannot veto their own trade')
  }

  await prisma.afLeagueTradeVote.upsert({
    where: {
      tradeId_voterRosterId: { tradeId: trade.id, voterRosterId: input.voterRosterId },
    },
    create: {
      tradeId: trade.id,
      voterRosterId: input.voterRosterId,
      vote: input.vote === 'veto' ? 'veto' : 'allow',
    },
    update: { vote: input.vote === 'veto' ? 'veto' : 'allow' },
  })

  const allRosters = await prisma.roster.count({ where: { leagueId: input.leagueId } })
  const vetoCount = await prisma.afLeagueTradeVote.count({
    where: { tradeId: trade.id, vote: 'veto' },
  })
  // The rule stored with the trade; a trade proposed before rules were stored keeps its percent (50% default).
  const rule = storedVetoRule(trade.metadata) ?? { mode: 'percent' as const, value: trade.vetoThresholdPercent ?? 50 }
  const needed = vetoVotesNeeded(rule, { teamCount: allRosters, tradingTeams: tradingParties.size })

  if (input.vote === 'veto' && vetoCount >= needed) {
    const claimed = await prisma.afLeagueTrade.updateMany({
      where: { id: trade.id, status: 'awaiting_votes' },
      data: { status: 'vetoed', rejectedAt: new Date() },
    })
    // Another vote, or the end of the vote window, settled it first.
    if (claimed.count === 0) return
    await appendAfTradeStatusHistory({
      tradeId: trade.id,
      fromStatus: trade.status,
      toStatus: 'vetoed',
      actorUserId: input.userId,
      reason: 'veto_threshold',
    })
    await captureLiveTradeOutcome({ tradeId: trade.id, leagueId: input.leagueId, status: 'vetoed' })
    /*
     * A veto used to tell nobody: the trade simply stopped being pending. Everyone in it
     * hears it from us, and the offer card in their DM stops saying "Pending".
     */
    await notifyTradePartiesOfVeto({ leagueId: input.leagueId, tradeId: trade.id, partyRosterIds: [...tradingParties] })
    announceTradeStatusInDm({ tradeId: trade.id, status: 'vetoed', actorName: 'The league' })
  }
}

async function notifyTradePartiesOfVeto(input: { leagueId: string; tradeId: string; partyRosterIds: string[] }) {
  try {
    const rosters = await prisma.roster.findMany({
      where: { id: { in: input.partyRosterIds }, leagueId: input.leagueId },
      select: { platformUserId: true },
    })
    const raw = rosters
      .map((r) => r.platformUserId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0 && !isSeatPlaceholderUserId(id))
    const userIds = [...new Set(await Promise.all(raw.map(deliverableUserId)))]
    if (userIds.length === 0) return
    const { ingest, tradeEvent } = await import('@/lib/notification-engine')
    await ingest(
      tradeEvent({
        userIds,
        leagueId: input.leagueId,
        type: 'trade_rejected',
        tradeId: input.tradeId,
        title: 'Your trade was vetoed',
        body: 'Enough managers in your league voted to veto it, so it will not go through.',
      }),
    )
  } catch {
    /* a notice failure never reaches the vote */
  }
}

export async function listAfLeagueTrades(leagueId: string, opts?: { status?: string; take?: number }) {
  return prisma.afLeagueTrade.findMany({
    where: {
      leagueId,
      ...(opts?.status ? { status: opts.status } : {}),
    },
    include: { items: true, votes: true },
    orderBy: { createdAt: 'desc' },
    take: opts?.take ?? 50,
  })
}

export async function getAfLeagueTrade(leagueId: string, tradeId: string) {
  return prisma.afLeagueTrade.findFirst({
    where: { id: tradeId, leagueId },
    include: {
      items: true,
      votes: true,
      statusHistory: { orderBy: { createdAt: 'asc' }, take: 50 },
      processingEvents: { orderBy: { createdAt: 'desc' }, take: 20 },
    },
  })
}
