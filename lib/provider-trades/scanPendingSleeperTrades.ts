import 'server-only'

import type { SleeperTransaction } from '@/lib/sleeper-client'
import {
  SleeperHttpError,
  getAllPlayers,
  getLeagueRosters,
  getLeagueTransactions,
  getLeagueUsers,
  getSleeperState,
  type SleeperSportState,
} from '@/lib/api-cache/SleeperCacheLayer'
import { triggerAlertFromScreenRead } from '@/lib/trade-intel/screenTradeAlerts'
import { resolveSleeperRosterPlayers } from '@/lib/player-identity/resolveSleeperRosterPlayers'

/**
 * Pending Sleeper trades, scanned for ONE league.
 *
 * WHY THIS EXISTS: pending (proposed, not yet accepted) trades made on Sleeper
 * were invisible to AllFantasy. The Sleeper importer only fetches users,
 * rosters, draft picks and traded picks — it never calls `/transactions/` — and
 * the league Trades panel reads only `AfLeagueTrade`, the table for trades
 * proposed INSIDE AllFantasy. So a real proposal sitting in a user's Sleeper
 * league showed as "Active Trades 0", and nothing could analyze it because
 * nothing knew it existed.
 *
 * 🛑 IN PRACTICE IT DOES NOT, AND THE SENTENCE THAT STOOD HERE SAID IT DID. Measured on
 * production 2026-09-28: 2,154 Sleeper trades in `provider_trade_offers` (12 days of 5-minute
 * sweeps) and 28,167 trade rows in `dw_transaction_facts`, every one `complete` and not one ever
 * first seen pending. Sleeper's docs list no proposal endpoint and no authenticated API. The
 * pending branch below is kept because it costs nothing if Sleeper ever does publish one, but an
 * empty result is NOT "nothing is waiting" — screens must say Sleeper does not share open offers
 * and offer manual entry (TradeInbox, TradeLeagueStrip).
 *
 * Originally written on the belief that `/league/<id>/transactions/<week>`
 * returns `type: "trade"` rows with `status: "pending"`. This logic already ran
 * in production inside `lib/dashboard-strip/fetchTradesDashboard.ts`, but was
 * trapped in a per-user dashboard loop. It is extracted here verbatim in
 * behavior so any league-scoped surface can reuse it.
 *
 * READ-ONLY BY CONSTRUCTION: Sleeper's public API offers no write endpoint, so
 * AllFantasy can surface and analyze these trades but can never accept, reject
 * or counter them. Callers MUST NOT render accept/reject controls for these
 * rows — link the manager to Sleeper instead. This is the same see-and-advise
 * boundary used for imported-league waiver claims.
 */

export interface PendingTradeAsset {
  playerId: string | null
  playerName: string
  position: string
  team: string
  isPick?: boolean
  pickRound?: string
  /*
   * Machine-readable pick coordinates alongside the human label.
   *
   * WHY BOTH: `pickRound` is "2027 1st", which is right for a panel and wrong
   * for anything that has to rebuild the pick as an asset. A consumer that
   * loads one of these offers into a trade builder needs the year and the round
   * as numbers, and parsing them back out of the label is a regex that breaks
   * the first time the label is reworded.
   */
  pickYear?: number
  pickRoundNumber?: number
  pickOriginalRosterExternalId?: string | null
  /** Set on a FAAB line, in dollars. */
  faabAmount?: number
}

export interface PendingProviderTrade {
  /** Sleeper's transaction id — stable, and the natural idempotency key. */
  transactionId: string
  proposedBy: string
  /**
   * True when the VIEWER created this offer. Without it a trade the user sent
   * would render as incoming — i.e. facing the wrong way, with "given" and
   * "received" reading backwards to them.
   */
  proposedByViewer: boolean
  proposedAt: string | null
  /**
   * When a COMPLETED trade completed (Sleeper's `status_updated`) — the moment its frozen original is
   * priced at (`completedTradeGrade.gradeAtTradeTime`). Absent on a pending offer and on Yahoo.
   */
  completedAt?: string | null
  /** Assets leaving the viewer's roster. */
  assetsGiven: PendingTradeAsset[]
  /** Assets arriving on the viewer's roster. */
  assetsReceived: PendingTradeAsset[]
  /** Always true — AF cannot act on provider-side trades. */
  readOnly: true
  /**
   * Which platform the offer is sitting on. Widened when Yahoo joined: a Yahoo
   * offer labelled `'sleeper'` would send the manager to the wrong site to
   * answer it, which is a worse failure than not showing it at all.
   */
  provider: 'sleeper' | 'yahoo' | 'espn'
  /** Provider roster/team ids, used only to join into canonical rosters. */
  viewerRosterExternalId?: string | null
  counterpartyRosterExternalId?: string | null
  /** The other team's name, when the platform gave one: an offer the viewer sent is `proposedBy` "You". */
  counterpartyName?: string | null
  /** Provider lifecycle. Older callers can omit it and are treated as pending. */
  lifecycleStatus?: 'pending' | 'complete'
}

type SleeperRosterRow = { roster_id?: number; owner_id?: string }
type SleeperUserRow = { user_id: string; display_name?: string; metadata?: { team_name?: string } }
export type SleeperPlayerRow = {
  full_name?: string
  first_name?: string
  last_name?: string
  position?: string
  team?: string
}

/** Sleeper reports pending trades under several spellings across eras. */
export function isPendingTradeStatus(status: string | undefined | null): boolean {
  if (!status) return false
  const s = String(status).toLowerCase()
  return s === 'pending' || s === 'proposed' || s === 'waiting' || s === 'requested'
}

/**
 * How old the CURRENT weeks' transaction lists may be when a scan reads them.
 *
 * 🛑 A NEW TRADE OFFER IS FILED UNDER THE WEEK IT IS SENT IN, and every week shared one five-minute
 * cache window — so an offer sent a minute after the last read stayed invisible on every trade
 * screen for up to five more (longer, before the layer stopped stacking Next's stale-while-revalidate
 * cache on top). Past weeks keep the long window: they change only when an old offer is answered.
 * Sized under the trade screens' 60 s refresh, so each refresh can actually see something new.
 */
export const RECENT_WEEK_MAX_AGE_MS = 45_000

/**
 * The weeks a new transaction can be filed under right now — Sleeper's current `leg` and its
 * neighbours (a week can turn over between two reads). PURE; exported for tests.
 *
 * ⚠ A GUESS HERE ONLY COSTS FRESHNESS, NEVER DATA: every week is still read, a week outside this set
 * just keeps the five-minute window. An empty set is the answer when the clock is unknown.
 */
export function recentWeeksFromState(state: SleeperSportState | null, maxWeek = 18): Set<number> {
  const leg = Number(state?.leg ?? state?.week)
  if (!Number.isFinite(leg)) return new Set()
  const current = Math.min(maxWeek, Math.max(1, Math.trunc(leg)))
  return new Set([current - 1, current, current + 1].filter((w) => w >= 1 && w <= maxWeek))
}

async function recentTransactionWeeks(sport: string | null | undefined): Promise<Set<number>> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    // Bounded: the clock only sharpens freshness, so a slow answer must never hold up the scan.
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), 2_500)
    })
    return recentWeeksFromState(await Promise.race([getSleeperState(sport), timeout]))
  } catch {
    // No clock is not a failed scan — every week is still read, just on the long window.
    return new Set()
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function ordinal(round: number): string {
  return round === 1 ? 'st' : round === 2 ? 'nd' : round === 3 ? 'rd' : 'th'
}

export async function loadSleeperTradePlayers(
  sport: string | null | undefined,
  trades: ReadonlyArray<Partial<Pick<SleeperTransaction, 'adds' | 'drops'>>>,
): Promise<Record<string, SleeperPlayerRow>> {
  // No trade, nobody to name. Football's list is every player, 16 MB, and a scan that found no trade used to load it too.
  if (trades.length === 0) return {}
  const sportKey = String(sport ?? 'NFL').toUpperCase()
  if (sportKey === 'NFL') return (await getAllPlayers().catch(() => ({}))) as Record<string, SleeperPlayerRow>

  const ids = trades.flatMap(tx => [...Object.keys(tx.adds ?? {}), ...Object.keys(tx.drops ?? {})])
  const players = await resolveSleeperRosterPlayers(ids, sportKey).catch(() => new Map())
  return Object.fromEntries([...players].map(([id, player]) => [id, {
    full_name: player.name,
    position: player.position ?? undefined,
    team: player.team ?? undefined,
  }]))
}

function playerName(row: SleeperPlayerRow | undefined, fallbackId: string): string {
  return row?.full_name ?? ([row?.first_name, row?.last_name].filter(Boolean).join(' ') || fallbackId)
}

/**
 * Pure: split one Sleeper trade transaction into given/received from the
 * perspective of a specific roster. Exported for unit tests.
 */
export function buildTradeAssetsForRoster(args: {
  tx: Partial<Pick<SleeperTransaction, 'adds' | 'drops' | 'draft_picks' | 'waiver_budget'>>
  userRosterId: number
  players: Record<string, SleeperPlayerRow>
}): { assetsGiven: PendingTradeAsset[]; assetsReceived: PendingTradeAsset[] } {
  const { tx, userRosterId, players } = args
  const assetsGiven: PendingTradeAsset[] = []
  const assetsReceived: PendingTradeAsset[] = []

  for (const [playerId, rosterId] of Object.entries(tx.drops ?? {})) {
    if (Number(rosterId) !== userRosterId) continue
    const pl = players[playerId]
    assetsGiven.push({
      playerId,
      playerName: playerName(pl, playerId),
      position: pl?.position ?? '—',
      team: pl?.team ?? '—',
    })
  }

  for (const [playerId, rosterId] of Object.entries(tx.adds ?? {})) {
    if (Number(rosterId) !== userRosterId) continue
    const pl = players[playerId]
    assetsReceived.push({
      playerId,
      playerName: playerName(pl, playerId),
      position: pl?.position ?? '—',
      team: pl?.team ?? '—',
    })
  }

  for (const pick of tx.draft_picks ?? []) {
    const label = `${pick.season} ${pick.round}${ordinal(pick.round)}`
    /*
     * 🛑 ON A SLEEPER DRAFT PICK, `roster_id` IS THE ORIGINAL OWNER — NOT THE RECEIVER
     * (2026-09-25). `owner_id` is the roster RECEIVING it and `previous_owner_id` the roster giving
     * it up; `SleeperTradedPicksMapper.ts` documents the same shape. This loop read `roster_id` as
     * the receiver, so a pick you received from its original owner matched neither branch ("You
     * receive: Nothing"), and a pick someone else originally owned was credited to the wrong side
     * of the grade. `roster_id` only coincides with the receiver when a pick comes HOME.
     */
    const receiver = Number((pick as { owner_id?: number }).owner_id)
    const sender = Number((pick as { previous_owner_id?: number }).previous_owner_id)
    const asset: PendingTradeAsset = {
      playerId: null,
      playerName: `${label} round pick`,
      position: 'PICK',
      team: '—',
      isPick: true,
      pickRound: label,
      pickYear: Number(pick.season),
      pickRoundNumber: pick.round,
      pickOriginalRosterExternalId: pick.roster_id == null ? '' : String(pick.roster_id),
    }
    if (receiver === userRosterId) assetsReceived.push(asset)
    else if (sender === userRosterId) assetsGiven.push({ ...asset })
  }

  /*
   * ⚠ FAAB WAS BEING DROPPED ON THE FLOOR. Sleeper carries budget transfers on
   * the same trade under `waiver_budget`, and this function ignored them — so a
   * deal that was "my WR2 for your WR3 plus $40" rendered as a straight player
   * swap, and every side of it read as worse than it was. In a league where
   * FAAB is the scarce asset (guillotine, survivor) that omission is the whole
   * trade.
   */
  for (const move of tx.waiver_budget ?? []) {
    const amount = Number(move.amount)
    if (!Number.isFinite(amount) || amount <= 0) continue
    const line: PendingTradeAsset = {
      playerId: null,
      playerName: `$${amount} FAAB`,
      position: 'FAAB',
      team: '—',
      faabAmount: amount,
    }
    if (Number(move.sender) === userRosterId) assetsGiven.push(line)
    else if (Number(move.receiver) === userRosterId) assetsReceived.push(line)
  }

  return { assetsGiven, assetsReceived }
}

/**
 * What the scan was actually able to do.
 *
 * ⚠ AN EMPTY LIST IS NOT AN ANSWER ON ITS OWN. `scanPendingSleeperTradesForLeague`
 * returns `[]` for five different situations — nothing is pending, we could not
 * work out which roster is the viewer's, Sleeper returned no rosters at all,
 * Sleeper did not answer, or the league was never a Sleeper league. A surface that
 * renders them all as "no offers waiting" states a fact we never established, which
 * is exactly the failure the Trades screen's `inbox.reason` was written to avoid.
 *
 * So the scan reports whether it ran. Callers that want to say "nothing is
 * waiting" must check `scanned` first; callers that only want the rows can keep
 * using the list-returning wrapper below.
 */
export type PendingTradeScan = {
  trades: PendingProviderTrade[]
  /** Recently completed trades involving the viewer, from the same provider read. */
  completedTrades?: PendingProviderTrade[]
  /** True only when Sleeper answered and the viewer's roster was identified. */
  scanned: boolean
  /** Why the scan did not run. Null when it did. */
  reason: string | null
  /**
   * 🛑 WHETHER A CALLER SHOULD EVER EXPECT A DIFFERENT ANSWER. `scanned: false` covers two
   * unrelated situations, and collapsing them is a bug in the caller rather than a nuance:
   *   `provider` — Sleeper refused, or could not be reached. Try again and it may work.
   *   `identity` — this account owns no roster in this league, we do not know which Sleeper
   *                account is theirs, or the league no longer exists on Sleeper (404/410).
   *                Same input, same answer, on every render forever.
   *                ⚠ THREE PRODUCERS, AND THE THIRD CARRIES DIFFERENT USER-FACING COPY: a
   *                caller that renders a remedy must read `reason`, not infer one from the kind.
   *
   * /core's "since your last visit" holds its trade window open while a read is incomplete, so
   * treating an `identity` result as a transient failure holds that window open for the life of
   * the league — re-reporting the same trades on every visit, with nothing able to clear it.
   * Null when `scanned` is true.
   * ⚠ REQUIRED, NOT OPTIONAL, ON PURPOSE. A `?` here means the compiler cannot census the
   * return sites, and this repo has four recorded cases of a grep census giving the wrong
   * answer. A producer that knows the answer and silently omits it is the failure mode.
   */
  unscannedKind: 'provider' | 'identity' | null
  /**
   * Weeks Sleeper refused while others answered. A partial scan still counts as
   * scanned — but "nothing waiting" is weaker than it looks, and the caller
   * should say so rather than round it up to a clean empty.
   */
  weeksUnanswered: number
  /** Requested/answered counts make a successful empty scan auditable in the UI. */
  weeksRequested?: number
  weeksAnswered?: number
}

/**
 * Start what a scan reads besides the weekly lists: the teams, the managers and Sleeper's week.
 *
 * The league page's scan has to wait for the trade check, whose weekly lists it uses again. These three have nothing to
 * do with that check, so started beside it they are in the Sleeper layer by the time the scan asks (2027-01-02).
 *
 * ⚠ IT RETURNS NOTHING ON PURPOSE. The scan still asks for each of them itself, under its own rules: what arrived is
 * reused, what is still on its way is joined, and what FAILED IS ASKED AGAIN. So a failure here can never become "no
 * offers". The player list is left out: it is 16 MB, and reading it would hold up the page being built beside it.
 */
export function startOfferScanReads(args: { platformLeagueId: string; sport?: string | null }): void {
  const { platformLeagueId, sport } = args
  if (!platformLeagueId?.trim()) return
  void Promise.allSettled([getLeagueRosters(platformLeagueId), getLeagueUsers(platformLeagueId), getSleeperState(sport)])
}

/**
 * Scan one Sleeper league for pending trades involving `ownerSleeperId`, and
 * report whether the scan actually happened.
 *
 * Never throws — a provider hiccup comes back as `scanned: false` with a reason.
 */
export async function scanPendingSleeperTrades(args: {
  platformLeagueId: string
  ownerSleeperId: string
  sport?: string | null
  /** Sleeper stores transactions per week; 1–18 covers a full NFL season. */
  weeks?: number[]
  /**
   * A SCREEN's read: when it finds a pending offer, raise the league's trade alerts now rather than
   * at the next sweep (`screenTradeAlerts.ts`). Throttled per league per minute across everyone;
   * never awaited, so the page never waits on it. Off for every non-screen caller.
   */
  alertOnNewOffers?: boolean
  /** Told as each step ends, so a slow scan names the step it waited on (`RenderTimer.lap`). */
  lap?: (step: string) => void
}): Promise<PendingTradeScan> {
  const { platformLeagueId, ownerSleeperId } = args
  if (!platformLeagueId?.trim() || !ownerSleeperId?.trim()) {
    return {
      trades: [],
      scanned: false,
      reason: 'we do not know which Sleeper account is yours in this league',
      unscannedKind: 'identity',
      weeksUnanswered: 0,
    }
  }

  try {
    /*
     * 🛑 THE ROSTERS READ IS NOT CAUGHT HERE, AND THAT IS THE WHOLE POINT.
     *
     * It used to be `.catch(() => [])`, which made "Sleeper refused the rosters call" and "you own
     * no roster in this league" THE SAME VALUE at the lookup below — and once the caller started
     * treating the second as permanent, a 429 during an eight-league fan-out was silently
     * classified as permanent too, and /core closed its trade window over a league it never read.
     * That is the exact bug the `unscannedKind` split was added to prevent, reintroduced by the
     * split itself. Letting it throw sends it to the outer catch, which reports `provider` —
     * unless the status says the league is GONE (404/410), which is the one throw that is
     * permanent. See the classification in that catch.
     *
     * `users` stays caught: it decorates names, and an empty list costs a label, not a verdict.
     */
    const [rosters, users] = await Promise.all([
      getLeagueRosters(platformLeagueId),
      getLeagueUsers(platformLeagueId).catch(() => []),
    ])
    args.lap?.('offerTeams')

    const rosterRows = Array.isArray(rosters) ? (rosters as SleeperRosterRow[]) : []
    /*
     * An empty-but-successful rosters response is not evidence about WHOSE rosters these are — we
     * saw nothing, so we cannot conclude the viewer owns none. Only a list we actually read, with
     * no entry of theirs in it, is an identity answer.
     */
    if (rosterRows.length === 0) {
      return {
        trades: [],
        scanned: false,
        reason: 'Sleeper returned no rosters for this league',
        unscannedKind: 'provider',
        weeksUnanswered: 0,
      }
    }

    const roster = rosterRows.find((r) => String(r.owner_id) === String(ownerSleeperId))
    const userRosterId = Number(roster?.roster_id)
    if (!Number.isFinite(userRosterId)) {
      return {
        trades: [],
        scanned: false,
        reason: 'no roster in this Sleeper league is owned by your linked account',
        unscannedKind: 'identity',
        weeksUnanswered: 0,
      }
    }

    const userById = new Map(
      (Array.isArray(users) ? (users as SleeperUserRow[]) : [])
        .filter((u) => typeof u.user_id === 'string')
        .map((u) => [u.user_id, u]),
    )

    const weeks = args.weeks ?? Array.from({ length: 18 }, (_, i) => i + 1)
    const seen = new Set<string>()
    const out: PendingProviderTrade[] = []
    const completed: PendingProviderTrade[] = []
    let weeksUnanswered = 0

    /*
     * 🛑 THESE WEEKS USED TO BE FETCHED ONE AT A TIME, AND IT COST 10-30 SECONDS OF PAGE LOAD.
     *
     * `for (const week of weeks) { await getLeagueTransactions(...) }` is eighteen strictly
     * sequential HTTP round trips to Sleeper, and the cross-league strip fires EIGHT of these
     * scans at once — so opening /core/trades meant 144 provider calls, with every league gated
     * behind its own 18-deep serial chain. Measured on the dev server: 5,015ms to 23,534ms per
     * league, repeatedly.
     *
     * Fetching is now concurrent and PROCESSING IS STILL IN WEEK ORDER, which is what makes this
     * a pure speed change: `seen` dedup keeps the earliest occurrence of a transaction id and
     * `out` keeps its order, exactly as the serial loop produced them. Reading the results in
     * completion order instead would have quietly reordered the inbox.
     *
     * ⚠ BOUNDED, NOT Promise.all OVER ALL EIGHTEEN. Unbounded would turn one page load into 144
     * simultaneous requests to a third party — trading a latency bug for a rate-limit one, on a
     * provider whose refusal this function is careful to distinguish from an empty week.
     */
    const WEEK_FETCH_CONCURRENCY = 6
    const fetched = new Array<SleeperTransaction[] | null>(weeks.length)
    const recent = await recentTransactionWeeks(args.sport)
    args.lap?.('offerWeek')
    for (let start = 0; start < weeks.length; start += WEEK_FETCH_CONCURRENCY) {
      const slice = weeks.slice(start, start + WEEK_FETCH_CONCURRENCY)
      await Promise.all(
        slice.map(async (week, offset) => {
          try {
            const raw = recent.has(week)
              ? await getLeagueTransactions(platformLeagueId, week, { maxAgeMs: RECENT_WEEK_MAX_AGE_MS })
              : await getLeagueTransactions(platformLeagueId, week)
            fetched[start + offset] = Array.isArray(raw) ? (raw as unknown as SleeperTransaction[]) : []
          } catch {
            /*
             * ⚠ A THROW AND AN EMPTY WEEK ARE DIFFERENT FACTS, and null is how that is carried
             * across the concurrent boundary. The previous `.catch(() => [])` turned "Sleeper
             * refused" into "no transactions this week", which is how an outage became an empty
             * inbox. A null BODY is still treated as empty — that is Sleeper's own spelling for a
             * quiet week, not a failure.
             */
            fetched[start + offset] = null
          }
        }),
      )
    }

    args.lap?.('offerLists')

    const tradeRows = fetched.flatMap(rows => (rows ?? []).filter(tx => tx.type === 'trade' && tx.roster_ids?.includes(userRosterId)))
    const players = await loadSleeperTradePlayers(args.sport, tradeRows)
    args.lap?.('offerPlayers')

    for (let i = 0; i < weeks.length; i += 1) {
      const transactions = fetched[i]
      if (transactions === null) {
        weeksUnanswered += 1
        continue
      }

      for (const tx of transactions) {
        if (tx.type !== 'trade') continue
        const lifecycleStatus = isPendingTradeStatus(tx.status)
          ? 'pending' as const
          : String(tx.status ?? '').toLowerCase() === 'complete'
            ? 'complete' as const
            : null
        if (!lifecycleStatus) continue
        if (!tx.roster_ids?.includes(userRosterId)) continue
        if (seen.has(tx.transaction_id)) continue
        seen.add(tx.transaction_id)

        const { assetsGiven, assetsReceived } = buildTradeAssetsForRoster({
          tx,
          userRosterId,
          players,
        })

        const creator = tx.creator ? userById.get(tx.creator) : undefined
        const proposedByViewer = Boolean(tx.creator && String(tx.creator) === String(ownerSleeperId))
        const otherRosterId = tx.roster_ids?.find((id) => Number(id) !== userRosterId)
        const otherOwnerId = rosterRows
          .find((row) => Number(row.roster_id) === Number(otherRosterId))?.owner_id
        const otherManager = otherOwnerId ? userById.get(otherOwnerId) : undefined
        const row: PendingProviderTrade = {
          transactionId: tx.transaction_id,
          proposedBy: lifecycleStatus === 'complete'
            ? otherManager?.metadata?.team_name || otherManager?.display_name || 'Another team'
            : proposedByViewer
              ? 'You'
              : creator?.metadata?.team_name ||
                creator?.display_name ||
                (tx.creator ? `Manager ${tx.creator.slice(0, 6)}` : 'Another team'),
          proposedByViewer,
          proposedAt: tx.created ? new Date(tx.created).toISOString() : null,
          ...(lifecycleStatus === 'complete' && tx.status_updated > 0
            ? { completedAt: new Date(tx.status_updated).toISOString() }
            : {}),
          assetsGiven,
          assetsReceived,
          readOnly: true,
          provider: 'sleeper',
          lifecycleStatus,
          viewerRosterExternalId: String(userRosterId),
          counterpartyRosterExternalId: String(otherRosterId ?? '') || null,
          counterpartyName: otherManager?.metadata?.team_name || otherManager?.display_name || null,
        }
        if (lifecycleStatus === 'pending') out.push(row)
        else completed.push(row)
      }
    }

    /* Every week refused: we looked at nothing, so we know nothing. */
    if (weeksUnanswered >= weeks.length) {
      return {
        trades: [],
        scanned: false,
        reason: 'Sleeper did not answer for this league',
        unscannedKind: 'provider',
        weeksUnanswered,
        weeksRequested: weeks.length,
        weeksAnswered: 0,
      }
    }

    completed.sort((a, b) => Date.parse(b.proposedAt ?? '') - Date.parse(a.proposedAt ?? ''))
    if (args.alertOnNewOffers && out.length > 0) {
      void triggerAlertFromScreenRead(platformLeagueId, [...recent])
    }
    return {
      trades: out,
      completedTrades: completed.slice(0, 50),
      scanned: true,
      reason: null,
      unscannedKind: null,
      weeksUnanswered,
      weeksRequested: weeks.length,
      weeksAnswered: weeks.length - weeksUnanswered,
    }
  } catch (err) {
    /*
     * Provider unavailability must never break the caller's own panel.
     *
     * 🛑 BUT A 404 IS NOT UNAVAILABILITY. A league id that no longer resolves — deleted on Sleeper,
     * or a shadow/mis-import — answers 404 on every render for the life of the row. Reported as
     * `provider`, that holds /core's trade boundary open forever, which is the exact harm the
     * provider/identity split was added to prevent, reached from the other side. `SleeperHttpError`
     * carries the status as a field so this does not have to parse it back out of a message.
     *
     * 🛑 ONLY 404 AND 410, NOT "4xx EXCEPT 429". A wider cut was tried and is wrong twice over.
     * Sleeper's v1 API is public and unauthenticated, so a 401 or 403 is an edge/WAF block, not a
     * statement about the league; 408 and 425 are transient by definition. And `reason` is rendered
     * VERBATIM to the manager (components/core-app/screens/TradeInbox.tsx), so a wrong permanent
     * verdict does not just hold a boundary — it tells someone their league is gone when it is not.
     * 404 is the one status this repo has actually measured for a deleted league
     * (lib/import-os/collector/leagueGone.ts). 410 is included as the same statement by
     * definition, not because it has been observed — Sleeper is not known to emit it.
     */
    const status = err instanceof SleeperHttpError ? err.status : null
    const gone = status === 404 || status === 410
    return {
      trades: [],
      scanned: false,
      reason: gone ? 'this league no longer exists on Sleeper' : 'Sleeper could not be reached',
      unscannedKind: gone ? 'identity' : 'provider',
      weeksUnanswered: 0,
    }
  }
}

/**
 * The list-only form, kept because most callers just want the rows.
 *
 * ⚠ USE THE SCAN ABOVE IF YOU INTEND TO RENDER AN EMPTY STATE. This returns
 * `[]` for "nothing pending" and for "we never looked", and those must not read
 * the same on screen.
 */
export async function scanPendingSleeperTradesForLeague(args: {
  platformLeagueId: string
  ownerSleeperId: string
  sport?: string | null
  weeks?: number[]
}): Promise<PendingProviderTrade[]> {
  return (await scanPendingSleeperTrades(args)).trades
}
