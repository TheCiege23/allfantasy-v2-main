import { formatFaab } from '@/lib/waiver-wire/faabBudgetLimit'
import 'server-only'
import { sleeperTransactionTime } from '@/lib/decision-os/trade/tradeTimeCapture'
import { recentTradesTiming } from '@/lib/observability/recentTradesTiming'
import { persistedRecentTrades } from './persistedRecentTrades'

import { prisma } from '@/lib/prisma'
import type { TradeGradesPayload, GradedTrade } from '@/lib/trade-intel/sleeperTradeGradeService'
import { readTradeGradesSlice } from '@/lib/trade-intel/tradeGradesSlice'
import { getReconciledTradeGrades } from '@/lib/core-app/sleeperTradeHistory'
import { loadTradeExpectation } from '@/lib/trade-intel/tradeExpectationLoader'
import { hasNoSignal } from '@/lib/trade-intel/tradeGradeEmail'
import { ledgerNamesFootballPlayers } from '@/lib/trade-intel/ledgerSport'
import { resolveTransactionWeekWindow } from '@/lib/import-os/season'
import { hasUnusedPick } from '@/lib/trade-intel/tradeResult'
import { attachPlayerMediaBatch, buildPlayerMedia, type ResolvedPlayerMedia } from '@/lib/player-media'
import { sleeperAvatarUrl } from '@/lib/sleeper-avatar'
import { completedTradeGraderFor, completedTradeInputs, gradeArchivedTrade, oneGradeForCompletedTrade, type ArchivedPlayer } from '@/lib/decision-os/trade/completedTradeGrade'
import { receiptIdForGrade } from '@/lib/decision-os/trade/recordTradeGrade'
import { gradeMoment, gradeMomentOf, type GradeMomentInput } from '@/lib/decision-os/trade/gradeMoment'
import type { TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import { scanPendingSleeperTrades } from '@/lib/provider-trades/scanPendingSleeperTrades'
import { PUBLIC_RECEIPT_SELECT, publicTradeDecisionReceipt } from '@/lib/league-trade-engine/tradeDecisionReceipt'
import { mapWithConcurrency } from '@/lib/concurrency/mapWithConcurrency'
import { afterResponse } from '@/lib/core-app/afterResponse'
import { loadFrozenCompletedGrades, saveFrozenCompletedGrades, sleeperTradeKey, type FrozenCompletedGrade } from '@/lib/decision-os/trade/frozenCompletedGrade'
import { ungradedBucket, type TradeGradeOutcome } from '@/lib/observability/recentTradesTiming'
import {
  coreTradeGradeFingerprint, coreTradeGradeHit, readCoreTradeGrades, writeCoreTradeGrades,
  type CachedCoreTradeGrade, type CoreTradeGradeHit,
} from './recentTradeGradeCache'

/**
 * Trades that landed in your leagues recently.
 *
 * ⚠ THE DATA WAS NEVER MISSING. The /core home carries a coverage note saying
 * trades are not ingested, and the league home hard-codes its activity feed
 * unavailable "because league transactions are not ingested for this platform
 * yet". Both statements are false: `lib/trade-intel/sleeperTradeGradeService`
 * resolves BOTH sides of a Sleeper trade down to individual players and draft
 * picks, grades them, and caches the result. Two surfaces have been declining
 * to look, and one of them says so in words that are wrong.
 *
 * This reads that cache. One `in` query over the account's Sleeper league ids,
 * no provider call, no per-league fan-out, nothing recomputed.
 *
 * WHAT FILLS THAT CACHE, measured rather than assumed — an earlier version of this note asserted
 * under a 🛑 that nothing did, and that was FALSE. `/api/cron/trade-grade-notify` runs every fifteen minutes
 * (cron-schedule.json, and it is in the live fast-tier loop) and calls `detectAndNotifyAll(12, 8)`,
 * which reaches `getTradeGrades(id, { force: true })` through lib/trade-intel/tradeNotifyService
 * and force-upserts this exact row. Twelve leagues per fire by cursor — so every imported Sleeper
 * league is reached eventually — plus the eight most recently viewed, every fire. It diffs the
 * league's OWN transaction feed, so a trade between two other managers is what triggers it.
 *
 * ⚠ THE CENSUS THAT GOT THIS WRONG IS WORTH MORE THAN THE FACT. It was
 * `grep -rln getTradeGrades app/api/cron` → empty → "no scheduled caller". The cron reaches it one
 * module away, through `tradeNotifyService`. A grep scoped to a directory answers "does this
 * directory MENTION the symbol", never "does anything in it REACH the symbol" — the same failure
 * CLAUDE.md already records four times.
 *
 * ⚠ STILL TRUE, AND THE REASON THIS CACHE IS LOAD-BEARING: the live Sleeper top-up below cannot
 * supply a trade the viewer is not in. `scanPendingSleeperTrades` keeps only transactions whose
 * `roster_ids` include the viewer's, and `liveCompletedTrade` hard-codes one side as "You". So
 * every trade between two OTHER managers reaches this loader through the cache or not at all, and
 * this loader never builds it.
 *
 * ⚠ AND THE CRON REACHING A LEAGUE IS NOT ENOUGH TO WARM IT. `detectAndNotifyLeague` grades only
 * when the feed shows an id it has not seen, and its FIRST fire for a league takes the bootstrap
 * path — it records the seen-set and grades nothing. So a league whose trades all predate that
 * first fire never gets a row from this cron, and a trade landing between import and that fire
 * is marked seen without ever being built. A cold row stays cold until a trade the cron has not
 * seen lands in that league.
 *
 * ⚠ THE SWEEP'S OWN LETTER IS NOT USED, AND THAT IS THE POINT. It is a
 * RETROSPECTIVE grade scored on points already realised: days after a trade it
 * is measuring almost nothing, and a 2027 pick contributes exactly zero
 * because that draft has not happened. Publishing it here would be the "C
 * means we have no data" failure this codebase has already been bitten by.
 *
 * The deal verdict attached below is a different question, asked prospectively: was
 * this deal balanced ON THE DAY, by market value of what each side received?
 * That one CAN be answered now, it is the question a manager actually asks the
 * hour a trade lands, and the canonical engine prices a future pick properly
 * (a 2027 4th is 320 discounted for being a year out, not zero). It is
 * published only when every asset on both sides priced — see gradeOf. Each side
 * also carries its own market or realized letter and an explicit scope note;
 * incomplete contextual evidence never masquerades as a complete league grade.
 */

/** A trade older than this is history, not news. */
const RECENT_DAYS = 14
const CACHE_PREFIX = 'trade-grades:v2:'

export type RecentTradeAsset = {
  kind: 'player' | 'pick' | 'faab'
  playerId: string | null
  name: string
  position: string | null
  team: string | null
  headshotUrl: string | null
  teamLogoUrl: string | null
  /**
   * How THE grade prices this asset, for a trade the graded ledger has not reached yet (the live
   * scan, the durable feed). Structured, never parsed back out of `name`. `null`: it cannot be
   * priced, and the letter is withheld with the reason — never graded as if it were worth zero.
   */
  gradeAs?: { kind: 'player'; name: string } | { kind: 'pick'; season: number; round: number; originalRosterId?: string } | null
}

export type RecentTradeSide = {
  rosterId: number | string
  managerName: string
  teamName: string | null
  avatarUrl: string | null
  received: RecentTradeAsset[]
  grade: 'A' | 'B' | 'C' | 'D' | 'F' | null
  /**
   * 'League' is THE grade — the letter the verdict sentence, the Trade Center and the grade email
   * all show. 'Market' and 'Realized' are the older per-side letters, now used only where THE grade
   * is withheld, so a side can no longer read one letter beside a verdict drawn from another.
   */
  gradeBasis: 'League' | 'Market' | 'Realized' | null
  gradeReason: string
  /**
   * What `gradeReason` was built from, for the two lines the home's trade band can say in Spanish
   * (lib/core-app/homeBandsCopy.ts). The English is unchanged; a line without parts stays English.
   */
  gradeParts?: RecentTradeGradeParts
}

export type RecentTradeGradeParts =
  | {
      kind: 'league'
      got: number
      gave: number
      /** The `gradeMoment` input the English phrase was written from. */
      moment: GradeMomentInput
      /** Today's letter, only when the frozen original has since moved. */
      nowLetter: string | null
      /** Net fantasy points while the assets were held, when the ledger has them. */
      realizedNet: number | null
    }
  | { kind: 'realized'; net: number }

/**
 * A prospective verdict on the deal as struck — market value of what each side
 * received, picks included. NOT the retrospective letter the sweep computes
 * from realised points: see the grade note in the loader below.
 */
export type RecentTradeVerdict = {
  /** Legacy vocabulary: "Fair", "Slightly favors A", … */
  verdict: string
  /** 0–100. Stated beside the verdict, never on its own. */
  fairness: number | null
  /** 0–100 confidence the engine reports in its own inputs. */
  confidence: number
  /** Roster id the verdict favours, or null when it reads as fair. */
  favoursRosterId: number | string | null
}

export type RecentTrade = {
  id: string
  leagueId: string
  leagueName: string
  leagueAvatarUrl: string | null
  sport?: string
  platformLeagueId: string
  acceptedAt: string
  sides: RecentTradeSide[]
  /** True when a side's assets could not all be named — the card says so. */
  partial: boolean
  /**
   * Present only when every asset on both sides could be priced. Absent means
   * exactly that — never a neutral grade standing in for missing data.
   */
  verdict: RecentTradeVerdict | null
  /** The saved receipt for the grade behind `verdict` (Trade OS). Null until the receipts migration is applied. */
  receiptId?: string | null
  /** Native lifecycle state. Provider history omits it because those rows are completed. */
  status?: string
  /**
   * When the letters on this trade were frozen as its original grade (`frozenCompletedGrade.ts`), so
   * the band says WHEN rather than "today". Absent: a live grade.
   */
  gradedAt?: string | null
  /**
   * With `gradedAt`: how those letters were priced — at the time of the trade, or first-graded where
   * no market record covers the trade date (`gradeMoment`). Absent: a live grade, or an older payload.
   */
  gradedMoment?: GradeMomentInput | null
}

export type RecentTradesLeague = {
  id: string
  name: string
  platformLeagueId: string | null
  platform?: string | null
  avatarUrl?: string | null
  sport?: string | null
}

export type RecentTradesLiveOptions = {
  /** App user viewing Core; required to keep private negotiations participant-only. */
  viewerUserId?: string | null
  ownerSleeperId?: string | null
  currentWeek?: number | null
  /** Reconcile the cache with the provider before presenting the latest trades. */
  reconcileLive?: boolean
  /** Add league-specific projected context when realized grading is not available. */
  enrichLeagueContext?: boolean
  /** Provider reads are bounded; the cache remains the source for the rest. */
  maxLeagues?: number
  /**
   * The same scan also finds offers WAITING ON YOU. They are not trades that
   * "landed", so this loader does not render them — but the Trades urgency badge
   * needs them, and a second provider read to learn what this one already knows
   * would be pure cost. Called once per completed pass with every league whose
   * scan actually answered; a league that did not answer is absent, never "0".
   */
  onPendingOffers?: (scanned: Array<{ leagueId: string; waiting: number }>) => void
  /**
   * 🛑 THIS READ RESOLVES WHILE MISSING TRADES, AND ALWAYS HAS. Every source below degrades
   * rather than throwing: the grade-cache query falls back to `[]`, each league's live scan
   * catches its own failure, and a scan that answered for only SOME of its weeks still
   * reports `scanned: true` (see `weeksUnanswered` on PendingTradeScan). So a caller that
   * watches only for a REJECTION cannot tell "nothing traded" from "we could not see most
   * of it".
   *
   * That difference decides whether /core closes the "since your last visit" window, and
   * closing it over trades this read never saw means they never appear in any brief. Called
   * once per OCCURRENCE — three unanswered leagues fire three times — before the returned
   * promise settles. `reason` is a closed vocabulary: never a league id, a provider id or an
   * error message.
   *
   * ⚠ NOR IS IT CALLED FOR ANYTHING PERMANENT, and that rule has three separate applications —
   * the `maxLeagues` cap, a non-Sleeper league, and a scan that came back `unscannedKind:
   * 'identity'` (no roster of yours in that league). A permanent bound reported as a transient
   * failure holds the caller's window open for the life of the league, with nothing able to
   * clear it. Their reasons are all DIFFERENT, and two earlier versions of this note got one or
   * another of them wrong:
   *   - `unscannedKind: 'identity'` costs nothing. The grade cache is read for that league anyway
   *     (`byPlatformId` is built before any filter) and `trade-grades:v2:*` is LEAGUE-scoped, not
   *     viewer-scoped. The live scan could never have added anything either: `completedTrades` is
   *     filtered by the viewer's roster id, and there is no roster id.
   *   - A non-Sleeper league has no trade source here AT ALL. The cache is keyed by Sleeper league
   *     id and written only by lib/trade-intel/sleeperTradeGradeService, so an ESPN or Yahoo
   *     league has no row and never will — it is not "covered by the cache".
   *   - 🛑 THE `maxLeagues` CAP *IS* A BLIND SPOT, AND THIS NOTE SAID OTHERWISE. It claimed "the
   *     exposure is only a trade newer than the 30-minute grade sweep" — the cadence is every fifteen minutes
   *     and the coverage is a cursor page plus the recently-viewed lane (see the module note), but
   *     the shape of the claim was right and only the number was wrong. What it got wrong is that
   *     the exposure is not bounded, it is LOST: a trade lands in capped league #12 at T−5min;
   *     this render does not live-scan it and the cache does not have it yet, so the caller's
   *     boundary closes at T; when the cache is next built, `tradesSince` filters on
   *     `acceptedAt > T` and T−5min never qualifies. The league list is sorted by name, so it is
   *     the same leagues every render.
   *
   *     ⚠ AND THE CAP IS NOT THE ONLY WAY IN. The same loss happens with no cap, on a healthy
   *     read, for a trade between two other managers that lands between the cron reaching that
   *     league and this render — because the live scan cannot see those trades at all. This
   *     callback's complete/incomplete shape cannot express it: a read can be "complete" and still
   *     be vouching for a cache built some minutes ago. What the boundary actually wants is the
   *     instant the read can stand behind, not a boolean. Recorded, not fixed here.
   * What all three share is being PERMANENT and deterministic. Reporting a permanent bound as a
   * transient failure would hold the trade boundary open for the life of the league.
   */
  onIncomplete?: (reason: 'grade-cache-unreadable' | 'league-scan-unanswered' | 'league-scan-partial-weeks') => void
}

/** Native proposals use the same AfLeagueTrade id carried by notifications and league cards. */
async function loadNativeRecentTrades(leagues: RecentTradesLeague[], cutoff: Date, viewerUserId?: string | null): Promise<RecentTrade[]> {
  const client = prisma as typeof prisma & {
    afLeagueTrade?: typeof prisma.afLeagueTrade
    tradeDecisionSnapshot?: typeof prisma.tradeDecisionSnapshot
    roster?: typeof prisma.roster
    appUser?: typeof prisma.appUser
    leagueTeam?: typeof prisma.leagueTeam
  }
  if (!client.afLeagueTrade || !client.roster || !client.appUser) return []
  const leagueById = new Map(leagues.map((league) => [league.id, league]))
  const rows = await client.afLeagueTrade.findMany({
    where: { leagueId: { in: [...leagueById.keys()] }, updatedAt: { gte: cutoff } },
    orderBy: { updatedAt: 'desc' },
    take: 100,
    select: {
      id: true, leagueId: true, status: true, proposerRosterId: true, receiverRosterId: true,
      createdAt: true, updatedAt: true, acceptedAt: true, processedAt: true, rejectedAt: true, cancelledAt: true,
      items: { select: { id: true, itemType: true, itemReference: true, fromRosterId: true, toRosterId: true, faabAmount: true, metadata: true } },
    },
  }).catch(() => [])
  if (!rows.length) return []

  const rosterIds = [...new Set(rows.flatMap((row) => [
    row.proposerRosterId, row.receiverRosterId, ...row.items.flatMap((item) => [item.fromRosterId, item.toRosterId]),
  ]))]
  const rosters = await client.roster.findMany({ where: { id: { in: rosterIds } }, select: { id: true, platformUserId: true } }).catch(() => [])
  const identityIds = [...new Set(rosters.map((row) => row.platformUserId))]
  const [users, teams, snapshots] = await Promise.all([
    client.appUser.findMany({ where: { id: { in: identityIds } }, select: { id: true, displayName: true, username: true, avatarUrl: true } }).catch(() => []),
    client.leagueTeam
      ? client.leagueTeam.findMany({
          where: { leagueId: { in: [...leagueById.keys()] }, OR: [
            { externalId: { in: rosterIds } }, { platformUserId: { in: identityIds } }, { claimedByUserId: { in: identityIds } },
          ] },
          select: { leagueId: true, externalId: true, platformUserId: true, claimedByUserId: true, ownerName: true, teamName: true, avatarUrl: true },
        }).catch(() => [])
      : Promise.resolve([]),
    client.tradeDecisionSnapshot
      ? client.tradeDecisionSnapshot.findMany({ where: { tradeId: { in: rows.map((row) => row.id) } }, select: PUBLIC_RECEIPT_SELECT }).catch(() => [])
      : Promise.resolve([]),
  ])
  const rosterById = new Map(rosters.map((row) => [row.id, row]))
  const userById = new Map(users.map((row) => [row.id, row]))
  const teamByIdentity = new Map<string, (typeof teams)[number]>()
  for (const team of teams) {
    teamByIdentity.set(`${team.leagueId}:${team.externalId}`, team)
    if (team.platformUserId) teamByIdentity.set(`${team.leagueId}:${team.platformUserId}`, team)
    if (team.claimedByUserId) teamByIdentity.set(`${team.leagueId}:${team.claimedByUserId}`, team)
  }
  const receiptByTradeId = new Map(snapshots.map((row) => [row.tradeId, publicTradeDecisionReceipt(row)]))

  const asset = (item: (typeof rows)[number]['items'][number], sport: string): RecentTradeAsset => {
    const meta = item.metadata && typeof item.metadata === 'object' && !Array.isArray(item.metadata)
      ? item.metadata as Record<string, unknown> : {}
    const type = item.itemType.toLowerCase()
    const player = type.includes('player') || type === 'keeper' || type === 'devy'
    const faab = type === 'faab'
    const playerId = player ? item.itemReference : null
    const team = typeof meta.team === 'string' && meta.team.trim() ? meta.team.trim().toUpperCase() : null
    const media = player ? buildPlayerMedia(playerId, team, sport) : { headshotUrl: null, teamLogoUrl: null }
    return {
      kind: faab ? 'faab' : player ? 'player' : 'pick',
      playerId,
      name: faab ? `${item.faabAmount ?? 0} FAAB` : String(meta.playerName ?? meta.pickLabel ?? meta.label ?? item.itemReference ?? 'Asset'),
      position: typeof meta.position === 'string' ? meta.position : null,
      team,
      headshotUrl: typeof meta.headshotUrl === 'string' && meta.headshotUrl.trim() ? meta.headshotUrl : media.headshotUrl,
      teamLogoUrl: media.teamLogoUrl,
    }
  }

  return rows.flatMap((row) => {
    const league = leagueById.get(row.leagueId)
    if (!league) return []
    const participants = [...new Set([row.proposerRosterId, row.receiverRosterId, ...row.items.flatMap((item) => [item.fromRosterId, item.toRosterId])])]
    const publicLeagueFact = row.status === 'processed' || row.status === 'reversed'
    const viewerParticipates = viewerUserId != null && participants.some((rosterId) => {
      const identity = rosterById.get(rosterId)?.platformUserId ?? ''
      const team = teamByIdentity.get(`${row.leagueId}:${rosterId}`) ?? teamByIdentity.get(`${row.leagueId}:${identity}`)
      return identity === viewerUserId || team?.claimedByUserId === viewerUserId
    })
    if (!publicLeagueFact && !viewerParticipates) return []
    const receipt = receiptByTradeId.get(row.id) ?? null
    const sides = participants.map((rosterId): RecentTradeSide => {
      const identity = rosterById.get(rosterId)?.platformUserId ?? ''
      const user = userById.get(identity)
      const team = teamByIdentity.get(`${row.leagueId}:${rosterId}`) ?? teamByIdentity.get(`${row.leagueId}:${identity}`)
      const decision = receipt?.participantDecisions.find((entry) => entry.rosterId === rosterId) ?? null
      return {
        rosterId,
        managerName: user?.displayName?.trim() || user?.username || team?.ownerName || 'Manager',
        teamName: team?.teamName || null,
        avatarUrl: team?.avatarUrl ?? user?.avatarUrl ?? null,
        received: row.items.filter((item) => item.toRosterId === rosterId).map((item) => asset(item, league.sport ?? 'nfl')),
        grade: decision?.grade && ['A', 'B', 'C', 'D', 'F'].includes(decision.grade) ? decision.grade as RecentTradeSide['grade'] : null,
        gradeBasis: decision?.grade ? 'Market' : null,
        gradeReason: decision?.reason ?? 'Original grade unavailable — this trade predates complete decision evidence.',
      }
    })
    return [{
      id: row.id,
      leagueId: row.leagueId,
      leagueName: league.name,
      leagueAvatarUrl: league.avatarUrl ?? null,
      sport: league.sport ?? 'nfl',
      platformLeagueId: `native:${row.leagueId}`,
      acceptedAt: (row.processedAt ?? row.acceptedAt ?? row.rejectedAt ?? row.cancelledAt ?? row.updatedAt ?? row.createdAt).toISOString(),
      sides,
      partial: sides.some((side) => side.received.length === 0),
      verdict: null,
      status: row.status,
    }]
  })
}

/**
 * Report a gap in what this read could see. A throwing listener must never cost the trades
 * this loader exists to return — same rule as `onPendingOffers`, and the same reason.
 */
function reportIncomplete(
  live: RecentTradesLiveOptions | undefined,
  reason: Parameters<NonNullable<RecentTradesLiveOptions['onIncomplete']>>[0],
): void {
  try {
    live?.onIncomplete?.(reason)
  } catch {
    // A listener's failure is not this read's failure.
  }
}

/** A completed trade from a live Sleeper scan, in the band's shape. Exported for the league home. */
export function liveCompletedTrade(
  league: RecentTradesLeague,
  trade: NonNullable<Awaited<ReturnType<typeof scanPendingSleeperTrades>>['completedTrades']>[number],
): RecentTrade | null {
  if (!league.platformLeagueId || !trade.proposedAt) return null
  const viewerRosterId = Number(trade.viewerRosterExternalId)
  const otherRosterId = Number(trade.counterpartyRosterExternalId)
  const toAsset = (asset: (typeof trade.assetsReceived)[number]): RecentTradeAsset => ({
    kind: asset.isPick ? 'pick' : 'player',
    playerId: asset.isPick ? null : asset.playerId ?? null,
    name: asset.isPick ? (asset.pickRound ?? asset.playerName) : asset.playerName,
    position: asset.isPick ? null : asset.position || null,
    team: null,
    headshotUrl: null,
    teamLogoUrl: null,
    gradeAs: asset.isPick
      ? asset.pickYear && asset.pickRoundNumber
        ? { kind: 'pick', season: asset.pickYear, round: asset.pickRoundNumber,
            ...(asset.pickOriginalRosterExternalId ? { originalRosterId: asset.pickOriginalRosterExternalId } : {}) }
        : null
      : asset.faabAmount != null || !asset.playerName ? null : { kind: 'player', name: asset.playerName },
  })
  const sides: RecentTradeSide[] = [
    {
      rosterId: Number.isFinite(viewerRosterId) ? viewerRosterId : 0,
      managerName: 'You',
      teamName: null,
      avatarUrl: null,
      received: trade.assetsReceived.map(toAsset),
      grade: null,
      gradeBasis: null,
      gradeReason: 'League-specific grade is still being prepared.',
    },
    {
      rosterId: Number.isFinite(otherRosterId) ? otherRosterId : -1,
      managerName: trade.proposedBy || 'Another team',
      teamName: null,
      avatarUrl: null,
      received: trade.assetsGiven.map(toAsset),
      grade: null,
      gradeBasis: null,
      gradeReason: 'League-specific grade is still being prepared.',
    },
  ]
  return {
    id: trade.transactionId,
    leagueId: league.id,
    leagueName: league.name,
    leagueAvatarUrl: league.avatarUrl ?? null,
    platformLeagueId: league.platformLeagueId,
    acceptedAt: trade.proposedAt,
    sides,
    partial: sides.some((side) => side.received.length === 0),
    verdict: null,
  }
}

function assetsOf(side: GradedTrade['sides'][number]): RecentTradeAsset[] {
  const players: RecentTradeAsset[] = side.playersIn.map((p) => ({
    kind: 'player' as const,
    playerId: p.playerId,
    name: p.name,
    position: p.position,
    team: null,
    headshotUrl: null,
    teamLogoUrl: null,
  }))
  /*
   * A pick is named by its own label ("2027 4th"), never by whoever it later
   * became — the trade was made for the pick, and resolving it to a player
   * would rewrite what the two managers actually agreed.
   */
  const picks: RecentTradeAsset[] = side.picksIn.map((p) => ({
    kind: 'pick' as const,
    playerId: null,
    name: p.label,
    position: null,
    team: null,
    headshotUrl: null,
    teamLogoUrl: null,
  }))
  // FAAB last — the order `completedTradeInputs` prices a side in. Absent on a pre-2026-09-29 payload.
  const faab: RecentTradeAsset[] = side.faabIn != null && side.faabIn > 0
    ? [{ kind: 'faab' as const, playerId: null, name: `${formatFaab(side.faabIn)} FAAB`, position: null, team: null, headshotUrl: null, teamLogoUrl: null }]
    : []
  return [...players, ...picks, ...faab]
}

/**
 * The verdict sentence for a two-sided trade, read off THE grade, or null.
 *
 * 🛑 IT WAS A SECOND GRADE (until 2026-09-25): `buildLegacyCanonicalGrade` over prices read from
 * `PlayerValueSnapshot` with no format or QB filter — the newest FantasyCalc row per player, dynasty
 * or redraft, 1QB or superflex, whichever was written last — so the band's sentence could disagree
 * with the letter printed on the same card. Now the sentence and the letters come from one grade:
 * `oneGradeForCompletedTrade`, on this league's own chart — the trade's FROZEN ORIGINAL from the
 * first time it was graded, not a re-price on today's values (`frozenCompletedGrade.ts`).
 *
 * ⚠ NULL WHEN THERE IS NO GRADE — a withheld grade (an unpriced player, a used pick, a three-team
 * deal) publishes no verdict, never a neutral one standing in for missing data.
 */
function gradeOf(trade: GradedTrade, grade: TradeGradeView | null): RecentTradeVerdict | null {
  const sides = trade.sides ?? []
  if (sides.length !== 2 || trade.multiTeam) return null
  return verdictFromGrade(grade, sides[0]!.rosterId, sides[1]!.rosterId)
}

/** The verdict, from THE grade taken from side `a`'s point of view (`a` received its `get`). */
function verdictFromGrade(grade: TradeGradeView | null, a: number | string, b: number | string): RecentTradeVerdict | null {
  if (!grade || !grade.graded) return null
  const strong = grade.letter === 'A' || grade.letter === 'F'
  const favours = grade.letter === 'C' ? null : grade.percentDiff > 0 ? a : b
  return {
    verdict: favours == null ? 'Fair' : `${strong ? 'Strongly' : 'Slightly'} favors ${favours === a ? 'A' : 'B'}`,
    // The one grade carries no separate fairness or confidence number; the card states neither.
    fairness: null,
    confidence: 0,
    /*
     * ⚠ PASSED THROUGH AS-IS. Coercing a non-numeric id (the durable feed's fallback) to null would
     * read as "favours nobody" — an even deal the grade never said.
     */
    favoursRosterId: favours,
  }
}

/**
 * THE grade onto each side of the card (2026-09-27).
 *
 * 🛑 THE VERDICT SENTENCE MOVED TO THE ONE GRADE ON 2026-09-25 AND THE LETTERS BESIDE IT DID NOT.
 * Each side kept a Realized-points or Market-projection letter, so one card could read "Slightly
 * favours Hoovi" over a D on Hoovi's own side. Both now come from one grade: `a` reads `letter`,
 * the other side `partnerLetter` — the exact mirror. Realized points, where the ledger has them,
 * stay on the line as a FACT with no letter of their own.
 */
function applyOneGrade(
  trade: RecentTrade,
  grade: Extract<TradeGradeView, { graded: true }>,
  a: number | string,
  /** Net fantasy points the side realised while holding the assets, or null. */
  realizedNet: (side: RecentTradeSide) => number | null = () => null,
): void {
  trade.gradedAt = grade.frozenAt ?? null
  trade.gradedMoment = grade.frozenAt ? gradeMomentOf(grade) : null
  for (const side of trade.sides) {
    const isA = String(side.rosterId) === String(a)
    const got = isA ? grade.getValue : grade.giveValue
    const gave = isA ? grade.giveValue : grade.getValue
    side.grade = isA ? grade.letter : grade.partnerLetter
    side.gradeBasis = 'League'
    const net = realizedNet(side)
    const realized = net != null ? `Realized so far: net ${net.toFixed(1)} fantasy points while the assets were held.` : null
    // A frozen original says WHEN; today's letter rides beside it only when it moved (`frozenCompletedGrade.ts`).
    const nowLetter = grade.current ? (isA ? grade.current.letter : grade.current.partnerLetter) : null
    const moved = nowLetter && nowLetter !== side.grade ? ` On today’s values: ${nowLetter}.` : ''
    side.gradeReason = `Got ${got.toLocaleString()} for ${gave.toLocaleString()} on this league’s values ${gradeMoment(grade)}.${moved}${realized ? ` ${realized}` : ''}`
    side.gradeParts = { kind: 'league', got, gave, moment: gradeMomentOf(grade), nowLetter: moved ? nowLetter : null, realizedNet: net }
  }
}

/**
 * THE grade for a two-sided provider trade the graded ledger has not reached yet, from its own
 * structured assets — side `a` received what `a.received` holds. Any asset without `gradeAs`
 * withholds the letter through the grader's own rule; nothing is priced as zero.
 */
async function gradeFromAssets(
  leagueId: string,
  a: RecentTradeSide,
  b: RecentTradeSide,
  currentSeason: number,
  /** The trade's id (any form ending in Sleeper's transaction id), so its frozen original is read. */
  tradeId: string,
  now: Date,
  /** When it was accepted — used only for a trade whose id is not a Sleeper snowflake (a provider trade). */
  acceptedAt?: string | null,
): Promise<TradeGradeView> {
  const split = (side: RecentTradeSide) => {
    const players: ArchivedPlayer[] = []
    const picks: Array<{ season: number | null; round: number | null; originalRosterId?: string; label: string }> = []
    for (const asset of side.received) {
      const g = asset.gradeAs
      if (g?.kind === 'pick') picks.push({ season: g.season, round: g.round, originalRosterId: g.originalRosterId, label: asset.name })
      // `playerId` is a Sleeper id (set only for NFL Sleeper assets): priced by it, as the live paths are.
      else if (g?.kind === 'player') players.push({ name: g.name, sleeperId: asset.playerId, position: asset.position })
      else if (asset.kind === 'pick') picks.push({ season: null, round: null, label: asset.name })
      else players.push(null)
    }
    return { players, picks }
  }
  const got = split(a)
  const gave = split(b)
  return gradeArchivedTrade(await completedTradeGraderFor(leagueId), {
    received: got.players,
    gave: gave.players,
    picksIn: got.picks,
    picksOut: gave.picks,
    currentSeason,
    // The same frozen original the email and history show for this trade (`frozenCompletedGrade.ts`).
    original: {
      afLeagueId: leagueId,
      tradeId,
      now,
      // A Sleeper id carries its own time; an ESPN/Yahoo/MFL/Fleaflicker id does not, so it is priced on its date.
      ...(acceptedAt && !sleeperTransactionTime(tradeId) ? { tradeAt: acceptedAt } : {}),
    },
  })
}

/**
 * Grade a two-sided PROVIDER trade in place from its own assets: THE letter on each side (mirrored)
 * and the verdict, or the withheld reason on each side. A native trade (`status` set) keeps its
 * frozen receipt and is left alone. Never throws — a grading failure leaves the trade as it was.
 * Shared by the band's loader and the league home, which reads its own live scan.
 */
export async function gradeProviderRecentTrade(t: RecentTrade, now: Date = new Date()): Promise<void> {
  if (t.status || t.sides.length !== 2) return
  const [a, b] = t.sides as [RecentTradeSide, RecentTradeSide]
  const g = await gradeFromAssets(t.leagueId, a, b, now.getUTCFullYear(), t.id, now, t.acceptedAt).catch(() => null)
  if (g?.graded) {
    applyOneGrade(t, g, a.rosterId)
    t.verdict = verdictFromGrade(g, a.rosterId, b.rosterId)
  } else if (g) {
    for (const side of t.sides) {
      side.gradeReason = `League grade withheld: ${g.reason}`
      // A withheld line has no parts: it renders whole, in English, rather than half-translated.
      delete side.gradeParts
    }
  }
}

export async function getRecentTrades(
  leagues: RecentTradesLeague[],
  now: Date = new Date(),
  limit = 20,
  live?: RecentTradesLiveOptions,
): Promise<RecentTrade[]> {
  const timing = recentTradesTiming()
  try { return await loadRecentTrades(leagues, now, limit, live, timing) } finally { timing.finish() }
}

async function loadRecentTrades(
  leagues: RecentTradesLeague[], now: Date, limit: number,
  live: RecentTradesLiveOptions | undefined, timing: ReturnType<typeof recentTradesTiming>,
): Promise<RecentTrade[]> {
  const byPlatformId = new Map<string, RecentTradesLeague>()
  for (const l of leagues) {
    if (l.platformLeagueId && (!l.platform || String(l.platform).toLowerCase() === 'sleeper')) byPlatformId.set(l.platformLeagueId, l)
  }
  const cutoff = now.getTime() - RECENT_DAYS * 24 * 60 * 60 * 1000
  const [nativeRecent, persisted] = await timing.read('ledger', () => Promise.all([
    loadNativeRecentTrades(leagues, new Date(cutoff), live?.viewerUserId),
    persistedRecentTrades(leagues, new Date(cutoff)).catch(() => { reportIncomplete(live, 'league-scan-unanswered'); return [] }),
  ]))

  /*
   * Only the trades inside the window, picked out in the database: a league's row holds every trade it ever made, and
   * reading them whole was 12.7 MB on a 97-league home to show 15 KB of them (`tradeGradesSlice.ts`).
   *
   * ⚠ THIS FALLBACK IS THE READ'S LARGEST BLIND SPOT, NOT A CORNER CASE — it is the PRIMARY
   * source, and the live scan below only tops it up for Sleeper. Failing to `[]` keeps the
   * card up, which is right; letting the caller believe that `[]` meant "nothing traded" is
   * not. A pool timeout here is exactly how /core would close the visit window over every
   * graded trade it holds, so the failure is reported rather than swallowed.
   */
  let rows: { cacheKey: string; data: unknown }[] = byPlatformId.size > 0
    ? await timing.read('grade-cache', () => readTradeGradesSlice(byPlatformId.keys(), { since: new Date(cutoff) })
      .catch(() => {
        reportIncomplete(live, 'grade-cache-unreadable')
        return []
      }))
    : []

  if (live?.reconcileLive) {
    const liveRows: { cacheKey: string; data: unknown }[] = []
    /** Leagues Sleeper just answered for. What was saved for them earlier is dropped, trades or none. */
    const answered = new Set<string>()
    const ids = [...byPlatformId.keys()]
    await timing.read('reconcile', async () => {
      // A pool of four, not lockstep batches (see `grading` below): measured 2.7–3.9s on league trade reads.
      // Results are taken in league order, as the batches gave them.
      const settled = await mapWithConcurrency(ids, 4, async (id) => ({
        id,
        result: await getReconciledTradeGrades(id, { recentSince: new Date(cutoff), keepLists: true }).catch(() => null),
      }))
      for (const item of settled) {
        if (!item.result || item.result.incomplete) reportIncomplete(live, 'league-scan-unanswered')
        if (item.result?.grades) liveRows.push({ cacheKey: `${CACHE_PREFIX}${item.id}`, data: item.result.grades })
        if (item.result?.grades || item.result?.noneRecent) answered.add(`${CACHE_PREFIX}${item.id}`)
      }
    })
    rows = [...liveRows, ...rows.filter((r) => !answered.has(r.cacheKey))]
  }

  const out: RecentTrade[] = [...nativeRecent]
  /** The raw graded rows, kept so only the visible ones get priced. */
  const graded = new Map<string, GradedTrade>()

  for (const row of rows) {
    const payload =
      row.data && typeof row.data === 'object' && !Array.isArray(row.data)
        ? (row.data as unknown as TradeGradesPayload)
        : null
    if (!payload || payload.version !== 2) continue

    const platformLeagueId = row.cacheKey.slice(CACHE_PREFIX.length)
    const league = byPlatformId.get(platformLeagueId)
    if (!league) continue
    // Its trades still show, named from their own sport, through `persistedRecentTrades`.
    if (ledgerNamesFootballPlayers(payload, league.sport)) continue

    for (const trade of payload.trades ?? []) {
      const at = new Date(trade.createdIso).getTime()
      if (!Number.isFinite(at) || at < cutoff) continue

      const sides: RecentTradeSide[] = (trade.sides ?? []).map((s) => ({
        rosterId: s.rosterId,
        managerName: s.managerName,
        teamName: s.teamName,
        avatarUrl: sleeperAvatarUrl(s.avatar),
        received: assetsOf(s),
        grade: null,
        gradeBasis: null,
        gradeReason: 'Grade context is being checked.',
      }))
      /*
       * A side that received nothing we can name is not renderable as a swap —
       * saying so beats drawing an arrow into an empty column.
       */
      const partial = sides.some((s) => s.received.length === 0)
      if (sides.length < 2) continue

      out.push({
        id: trade.id,
        leagueId: league.id,
        leagueName: league.name,
        leagueAvatarUrl: league.avatarUrl ?? null,
        sport: payload.sport ?? league.sport ?? 'nfl',
        platformLeagueId,
        acceptedAt: new Date(at).toISOString(),
        sides,
        partial,
        /* Filled below, once every traded player has been priced in one read. */
        verdict: null,
      })
      graded.set(`${platformLeagueId}:${trade.id}`, trade)
    }
  }

  /*
   * The durable grade cache is filled by the background pipeline. For leagues
   * the manager is actively using, also read the current and adjacent Sleeper
   * transaction weeks. Three weeks per league finds a just-accepted trade in
   * minutes without repeating the old 18-weeks × every-league request fan-out.
   * SleeperCacheLayer persists each transaction response for five minutes, so
   * this remains DB-first on repeated dashboard loads.
   */
  if (live?.ownerSleeperId) {
    const week = Math.min(18, Math.max(1, live.currentWeek ?? 1))
    const weeks = [...new Set([week - 1, week, week + 1].filter((value) => value >= 1 && value <= 18))]
    // `currentWeek` is the NFL's. Another sport is read around its OWN week: NFL week 17 is NBA week 11.
    const weeksFor = (sport: string | null | undefined): number[] => {
      const code = String(sport ?? 'NFL').toUpperCase()
      return code === 'NFL' ? weeks : resolveTransactionWeekWindow({ sport: code, provider: 'sleeper', now }) ?? weeks
    }
    const liveLeagues = leagues
      .filter((league) => String(league.platform ?? '').toLowerCase() === 'sleeper' && league.platformLeagueId)
      .slice(0, live.maxLeagues ?? 8)
    const scans: Array<Awaited<ReturnType<typeof scanPendingSleeperTrades>> | null> = new Array(liveLeagues.length).fill(null)
    const concurrency = 4
    await timing.read('provider', async () => {
      for (let start = 0; start < liveLeagues.length; start += concurrency) {
        await Promise.all(liveLeagues.slice(start, start + concurrency).map(async (league, offset) => {
          scans[start + offset] = await scanPendingSleeperTrades({
            platformLeagueId: league.platformLeagueId!,
            ownerSleeperId: live.ownerSleeperId!,
            sport: league.sport ?? 'NFL',
            weeks: weeksFor(league.sport),
            alertOnNewOffers: true,
          }).catch(() => null)
        }))
      }
    })
    /*
     * What this pass could NOT see, reported before anything is returned. `scanned` alone hides
     * all of it: a league whose scan threw is `null`, one Sleeper refused is `scanned: false`, and
     * one that answered for a single week of three is `scanned: TRUE` with `weeksUnanswered > 0` —
     * its own docblock says "nothing waiting" is weaker than it looks there.
     *
     * ⚠ `scanned: false` is NOT uniformly reportable, though; see the split below.
     */
    for (const scan of scans) {
      if (!scan?.scanned) {
        /*
         * 🛑 ONLY A PROVIDER FAILURE IS WORTH REPORTING. `scanned: false` also covers "this
         * account owns no roster in this league", "we do not know which Sleeper account is
         * yours", and "the league no longer exists on Sleeper" (a 404/410 on the rosters read)
         * — `unscannedKind: 'identity'`, and all three are permanent: same input, same answer,
         * every render for the life of the league. Reporting one as a transient failure holds
         * /core's trade window open forever, which is the rule this file states two hunks up and
         * the reason the `maxLeagues` cap is not reported either.
         *
         * A `null` scan is the loader's own `.catch` on the provider call, so it is `provider`.
         */
        if (scan?.unscannedKind !== 'identity') reportIncomplete(live, 'league-scan-unanswered')
      } else if (scan.weeksUnanswered > 0) reportIncomplete(live, 'league-scan-partial-weeks')
    }
    if (live.onPendingOffers) {
      /*
       * Only leagues whose scan ANSWERED are reported. A scan that failed tells us
       * nothing, and reporting it as zero would clear a badge for an offer that may
       * still be waiting.
       */
      const scanned: Array<{ leagueId: string; waiting: number }> = []
      for (let i = 0; i < liveLeagues.length; i += 1) {
        const scan = scans[i]
        if (!scan?.scanned) continue
        scanned.push({
          leagueId: liveLeagues[i]!.id,
          waiting: scan.trades.filter((t) => !t.proposedByViewer && t.lifecycleStatus !== 'complete').length,
        })
      }
      try {
        live.onPendingOffers(scanned)
      } catch {
        // Recording a badge must never cost the trades this loader exists to return.
      }
    }
    /*
     * 🛑 KEYED ON THE TRANSACTION, NOT ON EACH SOURCE'S OWN ID (2026-09-25). A trade from the
     * graded cache is id'd `<seasonLeagueId>:<transactionId>`; the same trade read live is id'd
     * `<transactionId>`. Keying on the raw id, the two never matched, so a just-accepted trade
     * showed TWICE in the band — once graded, once "still being prepared" — for as long as both
     * sources had it. `leagueHome.ts` already matches on the transaction id; this now does too.
     */
    const txOf = (id: string) => id.slice(id.lastIndexOf(':') + 1)
    const seen = new Set(out.map((trade) => `${trade.platformLeagueId}:${txOf(trade.id)}`))
    for (let i = 0; i < liveLeagues.length; i += 1) {
      for (const trade of scans[i]?.completedTrades ?? []) {
        const converted = liveCompletedTrade(liveLeagues[i], trade)
        if (!converted) continue
        if (new Date(converted.acceptedAt).getTime() < cutoff) continue
        const key = `${converted.platformLeagueId}:${txOf(converted.id)}`
        if (seen.has(key)) continue
        seen.add(key)
        out.push(converted)
      }
    }
  }

  const eventKey = (t: RecentTrade) => `${t.leagueId}:${t.id.split(':').pop()}`
  for (const trade of persisted) {
    const existing = out.find(t => eventKey(t) === eventKey(trade))
    if (existing) { if (Date.parse(trade.acceptedAt) > Date.parse(existing.acceptedAt)) existing.acceptedAt = trade.acceptedAt }
    else out.push(trade)
  }
  out.sort((a, b) => new Date(b.acceptedAt).getTime() - new Date(a.acceptedAt).getTime())
  const visible = out.slice(0, limit)

  /*
   * ⚠ ONE READ, FOR THE VISIBLE TRADES ONLY. Prices are looked up by the
   * Sleeper player id the trade assets already carry — the indexed column —
   * rather than by name, which has no index and would collide across the two
   * athletes this repo already refuses to confuse. Only the trades that will
   * actually render are priced: grading rows nobody sees is pure cost.
   */
  const sportOf = (t: RecentTrade) => String(t.sport ?? 'nfl').toLowerCase()
  const playerIds = new Map<string, Set<string>>()
  for (const t of visible) {
    const src = graded.get(`${t.platformLeagueId}:${t.id}`)
    const ids = playerIds.get(sportOf(t)) ?? new Set<string>()
    for (const side of src?.sides ?? []) {
      for (const p of side.playersIn) if (p.playerId) ids.add(p.playerId)
    }
    if (ids.size > 0) playerIds.set(sportOf(t), ids)
  }

  const currentSeason = now.getUTCFullYear()
  // One read per sport: the results are keyed by id alone, and one id is a different player in each sport.
  const mediaBySport = new Map<string, Map<string, ResolvedPlayerMedia>>()
  if (playerIds.size > 0) {
    await timing.read('media', () => Promise.all([...playerIds].map(async ([sport, ids]) => {
      mediaBySport.set(sport, await attachPlayerMediaBatch(
        [...ids].map((playerId) => ({ playerId, sport })),
      ).catch(() => new Map<string, ResolvedPlayerMedia>()))
    })))
  }
  // Receipt reuse reads before creating. Preserve serialized writes within this
  // read while independent grades and league context run in bounded groups.
  let receiptWrites = Promise.resolve()
  const queueReceipt = (write: () => Promise<string | null>) => {
    const save = receiptWrites.then(write)
    receiptWrites = save.then(() => undefined, () => undefined)
    return save
  }
  /*
   * ⚠ REUSED GRADES FIRST (2026-11-23). The owner's 91-league open graded 20 visible trades in 5.0–7.2s although 11
   * already had their original stored: every open rebuilt each league's grader to show today's letter beside the
   * original. A trade whose grade was computed within `CORE_TRADE_GRADE_FRESH_MS` is shown as computed; one up to
   * `CORE_TRADE_GRADE_STALE_MS` old is shown and re-graded after the card is done. See `recentTradeGradeCache.ts`.
   */
  const ledger: LedgerTrade[] = []
  for (const t of visible) {
    const src = graded.get(`${t.platformLeagueId}:${t.id}`)
    if (src) ledger.push({ t, src, fp: coreTradeGradeFingerprint(src, currentSeason) })
  }
  const reuse = ledger.length > 0
    ? await timing.read('reuse', () => readCoreTradeGrades(ledger.map((x) => x.t.leagueId), now))
    : new Map<string, Record<string, CachedCoreTradeGrade>>()
  const reused = new Map<RecentTrade, CoreTradeGradeHit>()
  const ledgerOf = new Map<RecentTrade, LedgerTrade>()
  for (const x of ledger) {
    ledgerOf.set(x.t, x)
    const hit = coreTradeGradeHit(reuse.get(x.t.leagueId), x.src.id, x.fp, now)
    if (hit) reused.set(x.t, hit)
  }
  /*
   * ⚠ THE STORED ORIGINALS, ONE READ PER LEAGUE (2026-11-22), for the trades graded now. Each visible ledger trade
   * used to read its own original inside `frozenOriginalFor` — two snapshot reads and a league read per trade, on
   * every open. Same rows, same filter (`loadFrozenCompletedGrades`); a failed read is "nothing stored", as before.
   */
  const frozenByLeague = await loadFrozenForLedger(ledger.filter((x) => !reused.has(x.t)), timing)
  const computed = new Map<string, Map<string, CachedCoreTradeGrade>>()
  const toRefresh: LedgerTrade[] = []
  // Grade only visible trades without changing display order or provider scan limits.
  await timing.read('grading', async () => {
    /*
     * ⚠ A POOL OF FOUR, NOT LOCKSTEP BATCHES OF FOUR (2026-11-22). Measured on the owner's 91-league home: grading
     * was 4.1s of a 7.2s trades card. Each trade's grader is per league and per process, so after a deploy a batch
     * waited for its slowest league's grader build before the next four could start. Same bound, same trades, same
     * grades; a trade now starts the moment any running one finishes.
     */
    const gradeConcurrency = 4
    await mapWithConcurrency(visible, gradeConcurrency, async (t) => {
        const src = graded.get(`${t.platformLeagueId}:${t.id}`)
        if (!src) {
          /*
           * A provider trade the graded ledger has not reached yet — just accepted, read live or from the
           * durable feed. These used to sit at "Grade pending" for as long as the ledger lagged; they are
           * graded from their own assets now. A native trade (`status` set) keeps its frozen receipt.
           */
          await gradeProviderRecentTrade(t, now)
          timing.grade('provider')
          return
        }
        let oneGrade: TradeGradeView | null
        const hit = reused.get(t)
        const x = ledgerOf.get(t)!
        if (hit) {
          oneGrade = hit.grade
          timing.grade(hit.stale ? 'reusedStale' : 'reused')
          if (hit.stale) toRefresh.push(x)
        } else {
          const result = await gradeLedgerTrade(t.leagueId, src, currentSeason, frozenByLeague.get(t.leagueId))
          oneGrade = result.grade
          timing.grade(result.outcome)
          if (result.grade && result.cacheable && x.fp) {
            const league = computed.get(t.leagueId) ?? new Map<string, CachedCoreTradeGrade>()
            league.set(src.id, { fp: x.fp, at: now.toISOString(), grade: result.grade })
            computed.set(t.leagueId, league)
          }
        }
        t.verdict = gradeOf(src, oneGrade)
        /*
         * The receipt for that grade (Trade OS). No stored link: completed imported trades have no loader yet.
         * ⚠ FAILURE-CONTAINED: recording a receipt is bookkeeping, and must never cost the card its trade.
         */
        if (oneGrade) {
          try {
            const inputs = completedTradeInputs(src, currentSeason)
            if (inputs) {
              t.receiptId = await queueReceipt(() => receiptIdForGrade({
                surface: 'dashboard-trades',
                leagueId: t.leagueId,
                userId: live?.viewerUserId ?? null,
                give: inputs.give,
                get: inputs.get,
                viewerSide: false,
                grade: oneGrade,
              }))
            }
          } catch {
            t.receiptId = null
          }
        }
        for (const side of t.sides) {
          for (const asset of side.received) {
            if (!asset.playerId) continue
            const media = mediaBySport.get(sportOf(t))?.get(asset.playerId)
            asset.team = media?.teamAbbr ?? null
            asset.headshotUrl = media?.media.headshotUrl ?? null
            asset.teamLogoUrl = media?.media.teamLogoUrl ?? null
          }
        }

        if (oneGrade?.graded && t.verdict) {
          // `t.verdict` set means a two-team trade — the only kind one letter per side can describe.
          const srcByRoster = new Map(src.sides.map((s) => [String(s.rosterId), s]))
          /*
           * ⚠ GUARDED: `hasNoSignal` reads `seasonNets[0]` and THROWS on a ledger row without it. The note
           * is a nicety; an unreadable row means "no realized points to report", never a lost card.
           */
          const noSignal = (() => { try { return hasNoSignal(src) } catch { return true } })()
          applyOneGrade(t, oneGrade, src.sides[0]!.rosterId, (side) => {
            const realized = srcByRoster.get(String(side.rosterId))
            return !noSignal && realized && typeof realized.cumulativeNet === 'number' ? realized.cumulativeNet : null
          })
        } else if (live?.enrichLeagueContext && hasNoSignal(src)) {
          const expectation = await loadTradeExpectation(t.platformLeagueId, src, { afLeagueId: t.leagueId }).catch(() => null)
          for (const side of t.sides) {
            const exp = expectation?.sides.find((s) => s.rosterId === side.rosterId)
            side.grade = exp?.projected?.letter ?? null
            side.gradeBasis = exp?.projected ? 'Market' : null
            const edge = exp?.projected ? Math.round(exp.projected.valueEdge * 100) : null
            const needs = exp?.starterGaps == null
              ? 'Roster needs unavailable.'
              : exp.starterGaps.length === 0
                ? 'No required starter gaps detected.'
                : `Starter gaps: ${exp.starterGaps.map((g) => `${g.position} ${g.rostered}/${g.required}`).join(', ')}.`
            delete side.gradeParts
            side.gradeReason = expectation?.evaluation.withheldReason
              ?? (edge == null
                ? `No complete market grade is available for ${expectation?.leagueNote ?? 'this league'}.`
                : `${edge >= 0 ? '+' : ''}${edge}% market-value edge in ${expectation?.leagueNote}. ${needs} Full context remains withheld until playoff probability and every required league input are available.`)
          }
        } else {
          const srcByRoster = new Map(src.sides.map((s) => [String(s.rosterId), s]))
          for (const side of t.sides) {
            const realized = srcByRoster.get(String(side.rosterId))
            const hasRealizedGrade = Boolean(realized?.currentGrade && typeof realized.cumulativeNet === 'number')
            const waiting = hasRealizedGrade && hasUnusedPick(src)
            side.grade = hasRealizedGrade && !waiting ? realized!.currentGrade : null
            side.gradeBasis = hasRealizedGrade ? 'Realized' : null
            side.gradeReason = hasRealizedGrade
              ? `Net ${realized!.cumulativeNet.toFixed(1)} fantasy points under this league's scoring while the assets were held.${waiting ? ' No result grade until the picks in this trade are used.' : ''}`
              : 'No grade is available for this side.'
            if (hasRealizedGrade) side.gradeParts = { kind: 'realized', net: realized!.cumulativeNet }
          }
        }
    })
  })

  /*
   * After the card: store what was graded now. After the whole page: re-grade what was served stale, so the NEXT open
   * has today's values. Re-grading rebuilds a grader per league, so it must not run beside the cards still rendering.
   * Neither is awaited, and both are failure-contained.
   */
  for (const [leagueId, fresh] of computed) void writeCoreTradeGrades(leagueId, reuse.get(leagueId), fresh)
  if (toRefresh.length > 0) afterResponse(() => refreshStaleCoreTradeGrades(toRefresh, reuse, currentSeason))

  return visible
}

/** `fp` null: the trade's shape could not be read, so it is graded every time and never cached. */
type LedgerTrade = { t: RecentTrade; src: GradedTrade; fp: string | null }

async function loadFrozenForLedger(
  ledger: ReadonlyArray<LedgerTrade>,
  timing?: ReturnType<typeof recentTradesTiming>,
): Promise<Map<string, ReadonlyMap<string, FrozenCompletedGrade>>> {
  const idsByLeague = new Map<string, string[]>()
  for (const x of ledger) {
    const ids = idsByLeague.get(x.t.leagueId) ?? []
    ids.push(x.src.id)
    idsByLeague.set(x.t.leagueId, ids)
  }
  const out = new Map<string, ReadonlyMap<string, FrozenCompletedGrade>>()
  if (idsByLeague.size === 0) return out
  const load = () => Promise.all([...idsByLeague].map(async ([leagueId, ids]) => {
    out.set(leagueId, await loadFrozenCompletedGrades(leagueId, ids).catch(() => new Map()))
  }))
  await (timing ? timing.read('frozen', load) : load())
  return out
}

/**
 * THE grade for one ledger trade, and what happened to it. A new original is saved before it is shown; a failed save
 * shows TODAY's letter, never an original the table did not receive — exactly what `frozenOriginalFor` did when each
 * trade read and saved on its own. Only a grade that neither failed nor lost its save may be reused.
 */
async function gradeLedgerTrade(
  leagueId: string,
  src: GradedTrade,
  currentSeason: number,
  frozen: ReadonlyMap<string, FrozenCompletedGrade> = new Map(),
): Promise<{ grade: TradeGradeView | null; outcome: TradeGradeOutcome; cacheable: boolean }> {
  const wasStored = frozen.has(sleeperTradeKey(src.id))
  let freeze: { row: FrozenCompletedGrade; current: TradeGradeView } | null = null
  const grade = await oneGradeForCompletedTrade(leagueId, src, currentSeason, {
    frozen,
    onFreeze: (row, current) => { freeze = { row, current } },
  }).catch(() => null)
  const pending = freeze as { row: FrozenCompletedGrade; current: TradeGradeView } | null
  if (!grade) return { grade: null, outcome: 'failed', cacheable: false }
  if (pending) {
    if (!(await saveFrozenCompletedGrades(leagueId, [pending.row]))) return { grade: pending.current, outcome: 'saveFailed', cacheable: false }
    return { grade, outcome: pending.row.v === 2 && pending.row.basis === 'first_graded' ? 'firstGraded' : 'tradeDate', cacheable: true }
  }
  if (wasStored) return { grade, outcome: 'stored', cacheable: true }
  if (!grade.graded) return { grade, outcome: `ungraded:${ungradedBucket(grade.reason, 'kind' in grade ? grade.kind : null)}`, cacheable: true }
  return { grade, outcome: 'unfrozen', cacheable: true }
}

/** Re-grade the trades served from a stale entry, two at a time, and store them. Never throws. */
async function refreshStaleCoreTradeGrades(
  stale: ReadonlyArray<LedgerTrade>,
  previous: ReadonlyMap<string, Record<string, CachedCoreTradeGrade>>,
  currentSeason: number,
): Promise<void> {
  try {
    const frozenByLeague = await loadFrozenForLedger(stale)
    const fresh = new Map<string, Map<string, CachedCoreTradeGrade>>()
    await mapWithConcurrency(stale, 2, async (x) => {
      const result = await gradeLedgerTrade(x.t.leagueId, x.src, currentSeason, frozenByLeague.get(x.t.leagueId))
      if (!result.grade || !result.cacheable || !x.fp) return
      const league = fresh.get(x.t.leagueId) ?? new Map<string, CachedCoreTradeGrade>()
      league.set(x.src.id, { fp: x.fp, at: new Date().toISOString(), grade: result.grade })
      fresh.set(x.t.leagueId, league)
    })
    await Promise.all([...fresh].map(([leagueId, grades]) => writeCoreTradeGrades(leagueId, previous.get(leagueId), grades)))
  } catch {
    // The stale grades stay until the window ends; the next open past it grades them itself.
  }
}
