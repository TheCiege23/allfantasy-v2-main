import 'server-only'

import { lastSeasonWeek } from '@/lib/import-os/season'
import type { SleeperTransaction } from '@/lib/sleeper-client'

/**
 * sleeperTradeSync — every direct read of the Sleeper league API used by the
 * trade-notify path, in one place.
 *
 * The DB-first boundary guard (scripts/check-db-first-api-boundary.mjs) requires
 * direct calls to monitored data APIs to live in an ingestion/sync module rather
 * than being scattered through feature code, and that is the right shape: the
 * notify service and the expectation loader are consumers of league data, not
 * owners of how it is fetched. They now import from here and never name a host.
 *
 * Both reads are genuinely live-only. The completed-trade feed is the detection
 * signal itself — reading it from a cache would mean detecting trades as of the
 * last sync rather than as of now — and rosters are read to answer "can this
 * side still fill its starting slots today".
 *
 * Every call is failure-contained: a provider hiccup returns null so one league
 * can never break the sweep.
 */

const SLEEPER = 'https://api.sleeper.app/v1'
const MAX_WEEKS = 18

/**
 * One GET against the Sleeper league API. Null on any failure — callers in this
 * codebase always degrade rather than throw, so a provider blip narrows what a
 * feature can say instead of taking the whole sweep down.
 */
export async function sleeperGet<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${SLEEPER}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) })
    if (!res.ok) return null
    return (await res.json()) as T
  } catch {
    return null
  }
}

const j = sleeperGet

/**
 * `owner_id` is the Sleeper USER id holding the roster. It is how a pending offer is addressed to
 * the managers actually in it — the same roster→owner join the league Trades panel makes — so an
 * offer alert and the "Needs you" list agree about who is involved.
 */
export type SleeperRoster = { roster_id: number; owner_id?: string | null; players?: string[] | null }

/**
 * Completed trade ids in the CURRENT season's feed (cheap: 18 week fetches).
 * Null means the feed itself was unavailable — distinct from "no trades".
 */
/**
 * Trade ids in this league's transaction feed, with the status each one carries.
 *
 * 🛑 THIS USED TO BE `currentCompletedTradeIds` AND KEPT ONLY `status === 'complete'`. That is the
 * reason a manager was never told a trade had been OFFERED to them: an offer awaiting their answer
 * is `pending`, so the one notification they actually need — the one with a decision attached —
 * was the one filtered out. A completed trade is news; a pending one is a request.
 *
 * ⚠ `failed` IS STILL EXCLUDED. A withdrawn or rejected offer is not something to buzz a phone
 * about, and treating an unknown status as notifiable would turn any future Sleeper vocabulary
 * change into a spam incident. The allow-list is explicit for that reason.
 */
export type FeedTrade = {
  id: string
  status: 'complete' | 'pending'
  /**
   * Who is in the trade, what moves, and who proposed it. Carried because a PENDING offer is never
   * in the graded ledger — the ledger reads completed trades only — so the offer alert has to be
   * built from the feed row itself or it cannot be built at all.
   */
  rosterIds: number[]
  creator: string | null
  createdMs: number | null
  /** The week the transaction is filed under — the archive stores it (`LeagueTrade.week`). */
  week?: number
  tx: Partial<Pick<SleeperTransaction, 'adds' | 'drops' | 'draft_picks' | 'waiver_budget'>>
  /**
   * The transaction exactly as Sleeper sent it — for the offer ledger's `payload` and its fields
   * this type does not model (`consenter_ids`, `leg`). Absent on a row built anywhere but here.
   */
  raw?: Record<string, unknown>
}

const NOTIFIABLE_STATUSES = new Set(['complete', 'pending'])

type WireTrade = Partial<Pick<SleeperTransaction, 'adds' | 'drops' | 'draft_picks' | 'waiver_budget'>> & {
  transaction_id: string
  status_updated?: number
  type: string
  status: string
  roster_ids?: number[] | null
  creator?: string | null
  created?: number | null
}

/**
 * The trades in a league's transaction feed — every week, or only `options.weeks`.
 *
 * ⚠ A WEEKS-LIMITED READ IS A SLICE, NOT THE FEED. It is what the 5-minute offer sweep reads
 * (`detectAndNotifyRecent`): a new offer is filed under the week it is sent in, so the current weeks
 * are where one can appear, at 3 requests a league instead of 18. It cannot see an old offer being
 * answered or a trade filed under an earlier week, so nothing may treat "absent from a slice" as
 * "gone" — and a league's first read (the seen-set bootstrap) must never come from one.
 */
export async function currentTradeIds(
  sleeperLeagueId: string,
  options?: {
    requireComplete?: boolean
    weeks?: ReadonlyArray<number>
    /** The season's last week, for a sport that outlasts the NFL's 18 (`lastSeasonWeek`). */
    lastWeek?: number
    /** Called when a weekly list could not be read, so a caller can tell a short feed from a whole one. */
    onUnread?: () => void
    /**
     * Called with the weekly lists that ANSWERED, exactly as Sleeper sent them, and when they were asked for. Whole: the
     * return value keeps two trade statuses, and the offer scan accepts more. A list that could not be read is left out.
     */
    onLists?: (lists: Array<{ week: number; rows: Array<Record<string, unknown>> }>, readAt: number) => void
  },
): Promise<FeedTrade[] | null> {
  const lastWeek = options?.lastWeek ?? MAX_WEEKS
  const weekNumbers = options?.weeks
    ? [...new Set(options.weeks)].filter((w) => Number.isInteger(w) && w >= 1 && w <= lastWeek).sort((a, b) => a - b)
    : Array.from({ length: lastWeek }, (_, i) => i + 1)
  if (weekNumbers.length === 0) return null
  const readAt = Date.now()
  const weeks = await Promise.all(
    weekNumbers.map((week) =>
      j<WireTrade[]>(
        `/league/${sleeperLeagueId}/transactions/${week}`,
      ),
    ),
  )
  if (weeks.some((w) => w == null)) options?.onUnread?.()
  options?.onLists?.(
    weeks.flatMap((rows, i) => (Array.isArray(rows) ? [{ week: weekNumbers[i]!, rows: rows as Array<Record<string, unknown>> }] : [])),
    readAt,
  )
  if (weeks.every((w) => w == null)) return null
  if (options?.requireComplete && weeks.some((w) => w == null)) return null
  const out: FeedTrade[] = []
  for (const [index, w] of weeks.entries()) {
    for (const t of w ?? []) {
      if (t.type !== 'trade') continue
      if (!NOTIFIABLE_STATUSES.has(t.status)) continue
      out.push({ id: t.transaction_id, status: t.status as FeedTrade['status'],
        rosterIds: Array.isArray(t.roster_ids) ? t.roster_ids.map(Number).filter(Number.isFinite) : [],
        creator: typeof t.creator === 'string' && t.creator ? t.creator : null,
        createdMs: t.status === 'complete' && typeof t.status_updated === 'number' && t.status_updated > 0 ? t.status_updated : typeof t.created === 'number' ? t.created : null,
        week: weekNumbers[index],
        tx: { adds: t.adds, drops: t.drops, draft_picks: t.draft_picks, waiver_budget: t.waiver_budget },
        raw: t as unknown as Record<string, unknown>,
      })
    }
  }
  return out
}

/** Compared with the completion time, the same time the saved history dates a trade by. */
function completedSince(feed: ReadonlyArray<FeedTrade>, since: Date): boolean {
  // A completed trade with no time on it cannot be called old.
  return feed.some((t) => t.status === 'complete' && (t.createdMs == null || t.createdMs >= since.getTime()))
}

/**
 * True only when Sleeper's own weekly lists PROVE that no trade completed in this league since `since`.
 *
 * 🛑 FALSE MEANS "ONE DID" OR "COULD NOT TELL", and a caller must treat them alike. An unread list, an unread league
 * or a trade with no date is never "no trades".
 *
 * ⚠ LAST SEASON'S LEAGUE IS READ TOO. Every Sleeper season is its own league with its own lists, and the saved history
 * joins them, so a trade made just before the league moved to its new season is recent and is NOT in the new league's
 * lists. Measured on production 2027-01-01 across 568 saved histories: 141 trades were made in the 14 days before the
 * next season's league existed, and 5 after it did.
 *
 * ⚠ AND THE SEASON'S REAL LENGTH. `current` is the 18-week read callers already make; an NBA season runs to week 25,
 * so its later weeks are read here.
 */
export async function provesNoTradeSince(args: {
  sleeperLeagueId: string
  since: Date
  /** This season's feed, already being read by the caller. `unread`: at least one weekly list did not answer. */
  current: Promise<{ feed: FeedTrade[] | null; unread: boolean }>
}): Promise<boolean> {
  const { sleeperLeagueId, since } = args
  const quietWeeks = async (leagueId: string, from: number, to: number): Promise<boolean> => {
    if (from > to) return true
    let unread = false
    const feed = await currentTradeIds(leagueId, {
      weeks: Array.from({ length: to - from + 1 }, (_, i) => from + i),
      lastWeek: to,
      onUnread: () => { unread = true },
    })
    return feed != null && !unread && !completedSince(feed, since)
  }
  const thisSeason = args.current.then(({ feed, unread }) => feed != null && !unread && !completedSince(feed, since))
  const beyondTheFeed = j<{ previous_league_id?: string | null; sport?: string | null }>(`/league/${sleeperLeagueId}`)
    .then(async (league) => {
      if (!league) return false
      const lastWeek = lastSeasonWeek(league.sport)
      const previous = league.previous_league_id && league.previous_league_id !== '0' ? league.previous_league_id : null
      const [laterWeeks, lastSeason] = await Promise.all([
        quietWeeks(sleeperLeagueId, MAX_WEEKS + 1, lastWeek),
        previous ? quietWeeks(previous, 1, lastWeek) : true,
      ])
      return laterWeeks && lastSeason
    })
  return (await thisSeason) && (await beyondTheFeed)
}

/** Current rosters, for roster-need analysis. Null when unavailable. */
export async function fetchLeagueRosters(sleeperLeagueId: string): Promise<SleeperRoster[] | null> {
  return j<SleeperRoster[]>(`/league/${sleeperLeagueId}/rosters`)
}
