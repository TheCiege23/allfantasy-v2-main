import 'server-only'
import { realManagerName } from './managerName'
import { composePlayerIdentities } from './playerIdentityCompose'
import { translateProviderIdsToSleeper, type ProviderIdTranslation } from '@/lib/player-identity/providerToSleeperIds'
import { CROSS_LEAGUE_BOOK, valueBookFor, type ValueBook } from './valueBook'

import { prisma } from '@/lib/prisma'
import { loadLatestPickValueSnapshots } from '@/lib/player-values/latestPickValueSnapshots'
import { loadLatestPlayerValueSnapshots } from '@/lib/player-values/latestPlayerValueSnapshots'
import { claimedRowIdentity, keepBestPerRealLeague, preferImportedCopy, realLeagueKey } from './realLeague'
import {
  LATEST_TRADE_ORDER,
  pickAssets,
  pickPricerFrom,
  type PickPricer,
  type TradeAsset,
} from './tradePicks'
import { defenderPricerFrom, type DefenderPricer } from './tradeDefenders'
import { hasIdpScoring } from './scoringNotes'
import { extractScoringSettings } from '@/lib/projections/leagueScoring'
import { readCanonicalDefenderBoard } from '@/lib/values/canonicalDefenderBoardCache'
import { currentSeasonOf } from './todayStrip'
import { leagueWeekFromSettings } from './seasonTimeline'
import { leagueImageUrl } from './leagueArt'
import { leagueDisplayName } from './leagueHome'
import { completedTradeGraderFor, gradeArchivedTrade } from '@/lib/decision-os/trade/completedTradeGrade'
import { oneGradeBreakdown } from '@/lib/decision-os/trade/tradeGradeBreakdown'
import { ledgerKey, loadLedgerSidesForTrades } from './archivedPickOutcomes'
import { draftedPickNamesForRow, withDraftedNames } from './archivedPickMatch'
import type { TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import { assetValues } from '@/lib/decision-os/trade/gradeLineValues'
import { isPirateLeague, isPirateSteal } from '@/lib/trade-intel/pirateSteal'
import { runWithConcurrency } from '@/lib/async-utils'

/**
 * Trades, across every league — the cross-league board at `/core/trades`.
 *
 * 2026-09-07 handoff (`AF Core Trades.dc.html`), RE-AIMED, and this note is the
 * whole reason the screen is not what the design drew.
 *
 * ── The design asks for something that cannot exist here ────────────────────
 *
 * 🛑 THERE ARE NO PENDING TRADES TO RANK. The design is "top-10 pending trades,
 * ranked by deadline". Measured on production 2026-08-25:
 *
 *     af_league_trades          0 rows
 *     redraft_trade_proposals   0 rows
 *     trade_block_entries       0 rows
 *     LeagueTrade           7,781 rows, 100% platform='sleeper'
 *     (true when measured; ESPN trades are ingested now — see `translateForeignTrades`)
 *
 * `LeagueTrade` has **no status column** — it is COMPLETED trade history
 * reconstructed from Sleeper transactions. And Sleeper's own `pending` state is
 * transient: a 31-league sample saw 247 trades, every one `complete`, despite 24
 * of 25 having an active veto window open. So a board ranking pending trades by
 * deadline would render empty forever, on every account, and look broken rather
 * than honest.
 *
 * ── What it does instead, and what it keeps ─────────────────────────────────
 *
 * The subject moves from "pending trades" to **your trade windows closing**:
 * leagues ranked by how near their deadline is, each showing the most recent
 * real trade in that league with both sides flattened and graded. Every visual
 * element of the design survives — the two-sided hairline asset rows, the
 * fairness grade, the deadline ranking, the reasoning line — and the ranking
 * rule in the section label is still true of what is on screen.
 *
 * ⚠ AND THE PENDING SECTION IS BUILT, NOT DELETED. `AfLeagueTrade` with
 * `status = 'pending'` is read on every call and rendered above the windows the
 * moment a row exists. The feature is wired; the table is empty. Those are
 * different things and this file keeps them different.
 *
 * ⚠ A GRADE APPEARS ONLY WITH FULL COVERAGE ON BOTH SIDES. `gradeTrade` will
 * happily return a "C" when no asset on either side could be priced — every net
 * is 0, both sides land in the middle band, and the letter reads as "an average
 * trade" while meaning ZERO DATA. The withheld reason is rendered instead.
 */

/**
 * 🛑 THE DEFINITION MOVED TO `./tradePicks`, AND THE RE-EXPORT IS SO NOTHING ELSE HAD TO.
 * `TradeAsset` gained a `kind` discriminator when picks started rendering, and the rules
 * that build one are pure — they belong somewhere a test can reach without a prisma mock.
 * Every existing `from '@/lib/core-app/tradesBoard'` import keeps working.
 */
export type { TradeAsset }

export type BoardTrade = {
  transactionId: string
  /**
   * The trade's sport (upper-case), so the board draws each player's crest and opens his card from
   * that sport's pool. Optional for older payloads: absent reads as NFL, as the board always assumed.
   */
  sport?: string
  season: number | null
  week: number | null
  at: string | null
  /** The side belonging to the manager whose history this is. */
  fromName: string
  toName: string
  sent: TradeAsset[]
  received: TradeAsset[]
  /** `fromName`'s grade. Null when the trade could not be priced on both sides — see the header. */
  letter: 'A' | 'B' | 'C' | 'D' | 'F' | null
  /**
   * `toName`'s grade — the same grade from the other side (`partnerLetter`, the mirror on league value).
   * 2026-11-14: the board showed only `letter`, labelled "Latest grade", so a reader could not tell whose
   * grade it was and never saw the other team's. Null exactly when `letter` is.
   */
  partnerLetter?: 'A' | 'B' | 'C' | 'D' | 'F' | null
  /** League value `fromName` received and gave, as the grade was taken. Null when ungraded. */
  getValue?: number | null
  giveValue?: number | null
  sharePct: number | null
  withheldReason: string | null
  /**
   * Why it graded that way, in sentences. Empty for an ungraded trade — `withheldReason`
   * is what that card shows, and narrating assets the grader refused to count would be
   * describing a verdict we declined to reach.
   */
  breakdown: string[]
}

export type TradeWindowRow = {
  leagueId: string
  leagueName: string
  platform: string
  logoUrl: string | null
  /**
   * The deadline week, or null when the league keeps trades open all season.
   *
   * ⚠ `trade_deadline_week` OF 99 MEANS "NO DEADLINE", NOT WEEK 99. Four
   * production leagues carry 99 against regular seasons of 14 and 18 weeks — it
   * is the platform's sentinel. Printing "Deadline: week 99" would be a
   * confident, checkable falsehood on a screen people plan around.
   */
  deadlineWeek: number | null
  /** True when the league is configured to allow trades all season. */
  noDeadline: boolean
  /** Weeks from the current week to the deadline. Negative once it has passed. */
  weeksLeft: number | null
  regularSeasonLength: number | null
  /** Trades already done in this league, all seasons on file. */
  tradesOnFile: number
  /** The most recent one, graded. Null when none is on file. */
  latest: BoardTrade | null
  /**
   * The latest trade is from this week or last — see `isFreshTrade`. Such leagues lead the board,
   * newest first, so a trade made today is on screen today. Optional: a board cached before
   * 2026-09-30 does not carry it, and reads as not fresh.
   */
  freshTrade?: boolean
  /**
   * One-way moves on file in a Pirate league: a player went one way and nothing came back on this
   * store's record. Almost always a steal (`lib/trade-intel/pirateSteal.ts`) — but `LeagueTrade` holds
   * no FAAB, so a player sold for FAAB reads the same here (Jameis Winston for $35, same league, week
   * 3). Counted apart from `tradesOnFile`, never the `latest` trade, and never called a steal by this
   * board. The league's own Trades list reads FAAB and names each one. Optional for cached boards.
   */
  oneWayOnFile?: number
  href: string
  reasoning: string
  /**
   * The real league behind this row (`realLeagueKey`), so a caller holding the reader's reachable
   * rows can point the card at THEIR copy — see `pointBoardAtReachableLeagues`. Optional because a
   * board cached before 2026-09-25 does not carry it; such a row keeps its own id.
   */
  realKey?: string
}

export type PendingTrade = {
  id: string
  leagueId: string
  leagueName: string
  platform: string
  logoUrl: string | null
  status: string
  /** When it expires, ISO. Null when the league sets no expiry. */
  expiresAt: string | null
  youProposed: boolean
  items: Array<{ itemType: string; reference: string | null; faabAmount: number | null }>
  /** As on `TradeWindowRow`. */
  realKey?: string
}

export type TradesBoardData = {
  pending: PendingTrade[]
  windows: TradeWindowRow[]
  considered: number
  /** Leagues with no deadline setting ingested at all — a real gap, stated. */
  deadlineUnknown: number
  currentWeek: number | null
}

const EMPTY: TradesBoardData = {
  pending: [],
  windows: [],
  considered: 0,
  deadlineUnknown: 0,
  currentWeek: null,
}

export const ROW_CAP = 10

/** Trades to price per league. Enough to grade the latest without a wide read. */
const TRADES_PER_LEAGUE = 4

/** Leagues graded at once — see the grading pool in `getTradesBoard`. */
export const BOARD_GRADE_CONCURRENCY = 6

type DeadlineInfo = {
  week: number | null
  regularSeasonLength: number | null
  none: boolean
  known: boolean
}

/**
 * The trade deadline, from the canonical import snapshot.
 *
 * Same reading as `trades.ts`'s `resolveDeadline`, deliberately — two surfaces
 * disagreeing about when a league's window shuts is worse than either being
 * absent. Present on 54 of 120 production leagues; the other 66 stay unknown,
 * and "no deadline shown" must never be mistaken for "no deadline exists".
 */
function readDeadline(settings: unknown): DeadlineInfo {
  if (!settings || typeof settings !== 'object') {
    return { week: null, regularSeasonLength: null, none: false, known: false }
  }
  const s = settings as Record<string, unknown>
  const raw = s.trade_deadline_week
  const week = typeof raw === 'number' && Number.isFinite(raw) ? raw : null
  if (week == null) return { week: null, regularSeasonLength: null, none: false, known: false }

  const rsRaw = s.regular_season_length
  const regularSeasonLength =
    typeof rsRaw === 'number' && Number.isFinite(rsRaw) && rsRaw > 0 ? rsRaw : null

  const none = week >= 99 || (regularSeasonLength != null && week > regularSeasonLength)
  return { week: none ? null : week, regularSeasonLength, none, known: true }
}

function idsOf(v: unknown): string[] {
  return Array.isArray(v) ? v.map((x) => String(x)).filter(Boolean) : []
}

/**
 * Collapse the mirrored copies of each trade, per league.
 *
 * 🛑 THE SAME TRADE IS STORED ONCE PER MANAGER. `LeagueTradeHistory` is
 * `@@unique([sleeperLeagueId, sleeperUsername])` — one history per manager per
 * league — and `LeagueTrade` is `@@unique([historyId, transactionId])`. So a
 * league where two managers have both been ingested holds every trade between
 * them TWICE, mirrored, and a per-row count reports "6 trades on file" for
 * three. That is a structural certainty from the two unique constraints, not a
 * guess about the data.
 *
 * ⚠ DEDUPED ON `transactionId` — the platform's own id, and the one field equal
 * across mirrors by definition. The copies are INVERTED (one manager's
 * `playersGiven` is the other's `playersReceived`), so they compare equal on no
 * payload field at all.
 *
 * ⚠ AND THE INPUT MUST ALREADY BE ORDERED, because `firstByLeague` keeps the
 * FIRST row it sees per league and the mirrors are inverted — which copy
 * survives decides which way round the card's two sides read. The caller orders
 * by `LATEST_TRADE_ORDER` — `tradeDate` first, `historyId` last — so that both
 * "which trade is latest" and "which copy of it survives" are stable between
 * renders rather than whatever Postgres returned first.
 *
 * Pure and exported so the rule can be asserted without a database; the loader
 * below is the only caller.
 */
export function collapseMirroredTrades<T extends { leagueId: string; transactionId: string }>(
  ordered: readonly T[],
): { counts: Map<string, number>; firstByLeague: Map<string, T> } {
  const counts = new Map<string, number>()
  const firstByLeague = new Map<string, T>()
  const seen = new Map<string, Set<string>>()

  for (const row of ordered) {
    const forLeague = seen.get(row.leagueId) ?? new Set<string>()
    if (forLeague.has(row.transactionId)) continue
    forLeague.add(row.transactionId)
    seen.set(row.leagueId, forLeague)

    counts.set(row.leagueId, (counts.get(row.leagueId) ?? 0) + 1)
    if (!firstByLeague.has(row.leagueId)) firstByLeague.set(row.leagueId, row)
  }

  return { counts, firstByLeague }
}

/**
 * A manager label we are willing to put on screen.
 *
 * 🛑 AN UNRESOLVED SLEEPER ID IS WORSE THAN ADMITTING WE DO NOT KNOW. This board
 * shipped printing `596439279961588352` where a manager's name belongs, because
 * `LeagueTradeHistory.sleeperUsername` holds a Sleeper user **id** and the column
 * name lies about it. A bare id tells the reader nothing and reads as broken; "a
 * manager" says we could not resolve it, which is true and legible.
 */
export function managerLabel(raw: string | null | undefined, resolved?: string | null): string {
  const r = realManagerName(resolved)
  if (r) return r
  const v = realManagerName(raw) ?? ''
  if (!v) return 'a manager'
  return /^\d{6,}$/.test(v) ? 'a manager' : v
}

/**
 * The order the Trades board shows leagues in.
 *
 * Exported so it can be TESTED. The rule IS the product here, and it lived inside
 * the loader where nothing could reach it while it was getting this wrong.
 *
 * ⚠ SOONEST DEADLINE FIRST, WITH THREE KINDS OF "NO DEADLINE" BELOW IT, NOT AMONG
 * IT. A window shutting this week is the most urgent thing on the screen; a league
 * that never closes, one whose deadline has passed, and one that never told us are
 * all "not urgent" for different reasons, and none may sort above a live window.
 *
 * 🛑 AND WITHIN THE LIVE TIER, HAVING SOMETHING TO SHOW COMES FIRST. Deadline alone
 * put nine leagues with ZERO trades above the one holding 26, on a board whose own
 * blurb promises "the most recent real trade in each league" — with 94 leagues
 * against a 10-row cap the entire screen read "no trade has been made here".
 * Reported from the live screen, not caught by any test. The deadline still orders
 * within each group, so urgency is subordinated to having content, not discarded.
 */
type UrgencyRow = {
  weeksLeft: number | null
  deadlineWeek: number | null
  noDeadline: boolean
  tradesOnFile: number
  freshTrade?: boolean
  latest?: { at: string | null } | null
}

/*
 * 🛑 AND A TRADE MADE THIS WEEK COMES BEFORE ALL OF IT (Guap, 2026-09-30: the board "should show all
 * trades as they come in"). Deadline-first put a league with 8 weeks left at row 11 of a 10-row board,
 * so a 4-for-2 made that morning in Pirate League twinty — emailed, and on the league's own Trades
 * tab — never reached this screen. Fresh leagues lead, NEWEST TRADE FIRST, whatever their window;
 * everything below keeps the deadline rule unchanged.
 */
export function byTradeUrgency(a: UrgencyRow, b: UrgencyRow): number {
  const fa = a.freshTrade ? 0 : 1
  const fb = b.freshTrade ? 0 : 1
  if (fa !== fb) return fa - fb
  if (fa === 0) {
    const ta = Date.parse(a.latest?.at ?? '') || 0
    const tb = Date.parse(b.latest?.at ?? '') || 0
    if (ta !== tb) return tb - ta
  }
  const rank = (w: UrgencyRow) =>
    w.weeksLeft != null && w.weeksLeft >= 0 ? 0 : w.deadlineWeek != null ? 1 : w.noDeadline ? 2 : 3
  const ra = rank(a)
  const rb = rank(b)
  if (ra !== rb) return ra - rb
  if (ra === 0) {
    const ha = a.tradesOnFile > 0 ? 0 : 1
    const hb = b.tradesOnFile > 0 ? 0 : 1
    if (ha !== hb) return ha - hb
    return (a.weeksLeft as number) - (b.weeksLeft as number)
  }
  return b.tradesOnFile - a.tradesOnFile
}

/**
 * Whether a league's latest trade counts as new: this season, from the current week or the one before.
 *
 * ⚠ BY WEEK, NOT BY CLOCK. This board's payload is cached and its source is asserted to hold no clock
 * read (`tradesBoardSummary`), so "new" is measured against the `currentWeek` the caller passes. The
 * week before counts too: Sleeper files a trade made between Monday night and the waiver run under the
 * week just played. PURE.
 */
export function isFreshTrade(
  latest: { season: number | null; week: number | null } | null,
  leagueSeason: number | null | undefined,
  currentWeek: number | null,
): boolean {
  if (!latest || currentWeek == null || latest.week == null) return false
  if (leagueSeason != null && latest.season != null && latest.season !== leagueSeason) return false
  return latest.week >= currentWeek - 1 && latest.week <= currentWeek
}

/**
 * The value printed beside each asset on a board card: the one the grade was taken on, or none.
 *
 * Graded: the league value per asset, index-aligned with the grader's lines (players, then picks);
 * a count mismatch keeps the book's display prices rather than shifting values onto the wrong asset.
 * 🛑 Withheld: NO value on any asset (Guap, 2026-09-25) — a price beside a letter the grade refused
 * answers, per asset, the question the letter declined to. PURE.
 */
export function valuesOnTheGrade(
  assets: readonly TradeAsset[],
  grade: TradeGradeView,
  side: 'give' | 'get',
): TradeAsset[] {
  if (!grade.graded) return assets.map((a) => ({ ...a, value: null }))
  const lines = grade.lines.filter((l) => l.side === side)
  if (lines.length !== assets.length) return [...assets]
  /*
   * By name, then pick year + round, then place (`assetValues`) — never by place alone. The letter is
   * often the FROZEN original, whose lines are in the order of whichever surface froze it, not this
   * board's; by place alone a 1st's value printed beside the 2nd it was traded with.
   */
  const values = assetValues(
    assets.map((a) => ({ label: a.name, gradedAs: (a as TradeAsset & { drafted?: string | null }).drafted ?? null })),
    grade.lines,
    side,
  )
  return assets.map((a, i) => ({ ...a, value: values[i] ?? null }))
}

/**
 * The week each league is in, for its own deadline and its own "new this week".
 *
 * 🛑 NEVER ONE WEEK FOR EVERY LEAGUE. The board took a single number for the whole account, so a league whose
 * deadline was week 11 read "10W LEFT" in week 17 once another league stated week 1, and an NBA league in its week
 * 11 was measured against the NFL's 17. A league answers for itself first; one that states no week borrows the most
 * common week among this account's leagues of the same sport and season; `fallback` is last. PURE.
 */
export function boardWeeksByLeague(
  leagues: ReadonlyArray<{ id: string; sport?: string | null; season?: number | null; settings: unknown }>,
  fallback: number | null,
): Map<string, number | null> {
  const groupOf = (l: { sport?: string | null; season?: number | null }) => `${String(l.sport ?? 'NFL').toUpperCase()}:${l.season ?? ''}`
  const own = new Map(leagues.map((l) => [l.id, leagueWeekFromSettings(l.settings)] as const))
  const counts = new Map<string, Map<number, number>>()
  for (const l of leagues) {
    const week = own.get(l.id)
    if (week == null) continue
    const group = counts.get(groupOf(l)) ?? new Map<number, number>()
    counts.set(groupOf(l), group.set(week, (group.get(week) ?? 0) + 1))
  }
  const common = (l: (typeof leagues)[number]) =>
    [...(counts.get(groupOf(l)) ?? [])].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? null
  return new Map(leagues.map((l) => [l.id, own.get(l.id) ?? common(l) ?? fallback]))
}

/**
 * The one week the board's heading may name: every shown league is in it. With football in week 17 and basketball in
 * week 10 there is no "current week", and naming one made the other sport's deadline look wrong. PURE.
 */
export function sharedBoardWeek(leagueIds: readonly string[], weekByLeague: ReadonlyMap<string, number | null>): number | null {
  const weeks = new Set(leagueIds.map((id) => weekByLeague.get(id) ?? null))
  return weeks.size === 1 ? [...weeks][0]! : null
}

export async function getTradesBoard(
  userId: string,
  currentWeek: number | null,
): Promise<TradesBoardData> {
  /*
   * ⚠ THE ASSETS ARE ALREADY READER-RELATIVE; ONLY THE LABEL IS NOT.
   * `LeagueTrade.playersGiven` is what the HISTORY OWNER gave — the rows are
   * stored from that manager's perspective, one history per manager per league
   * (`@@unique([sleeperLeagueId, sleeperUsername])`). So nothing about the two
   * sides needs re-orienting; the only thing the board could not say was
   * whether that manager is the person reading the screen.
   */
  /* Identity is resolved per league from `LeagueTeam.claimedByUserId`, below. */
  const claimed = await prisma.leagueTeam
    .findMany({
      where: { claimedByUserId: userId },
      select: {
        leagueId: true,
        league: {
          select: {
            id: true,
            name: true,
            platform: true,
            settings: true,
            leagueType: true,
            /* For the crest a league with no artwork shows — see `leagueImageUrl`. */
            sport: true,
            leagueVariant: true,
            isDynasty: true,
            platformLeagueId: true,
            logoUrl: true,
            avatarUrl: true,
            /*
             * ⚠ READ ONLY TO COLLAPSE DUPLICATE COPIES — see `realLeague.ts`. `leagues` is
             * per-user, so one Sleeper league is one row PER IMPORTER and a claim is written
             * into every copy.
             *
             * 🛑 `season` IS PART OF THE KEY AND OMITTING IT MERGES TWO SEASONS INTO ONE CARD.
             * `realLeagueKey` reads it, and an absent value stringifies to '' for every row —
             * so forgetting it here does not fail loudly, it silently hides a season.
             */
            userId: true,
            updatedAt: true,
            season: true,
          },
        },
      },
    })
    .catch(() => [])

  /*
   * 🛑 ONE ROW PER REAL LEAGUE, NOT ONE PER COPY. This was `claimed.filter(c => c.league != null)`,
   * which iterated every copy of every league the reader has claimed a team in — 95 rows for 65
   * leagues on a measured production account. The 30 extras rendered as cards saying "No trade has
   * been made in this league", because trades attach to a single copy below.
   *
   * ⚠ IT WAS INVISIBLE HERE FOR A STRUCTURAL REASON, so do not take this screen's calm as evidence
   * that the other cross-league loaders are fine: the phantoms carry no trades, `byTradeUrgency`
   * sorts them below everything that does, and `ROW_CAP` cuts at ten. They were out of frame, not
   * absent.
   *
   * ⚠ `realLeague.ts` IS THE ONE IMPLEMENTATION OF THIS RULE AND THIS FILE BRIEFLY SHIPPED A
   * SECOND. The replaced helper keyed on `platformLeagueId` alone, which merges a Sleeper and an
   * ESPN league sharing a numeric id, and merges two SEASONS of one league — the exact traps
   * `realLeagueKey` exists to close, and which its docblock already recorded a previous private
   * copy falling into. Only the comparator is this board's.
   */
  const claimedWithLeague = claimed.flatMap((c) => (c.league ? [{ ...c, league: c.league }] : []))
  const mine = keepBestPerRealLeague(
    claimedWithLeague,
    claimedRowIdentity,
    preferImportedCopy(userId),
  )
  if (mine.length === 0) return { ...EMPTY, currentWeek }

  const leagueIds = [...new Set(mine.map((c) => c.leagueId))]
  const platformIds = [
    ...new Set(
      mine.map((c) => c.league!.platformLeagueId).filter((x): x is string => !!x && x.length > 0),
    ),
  ]

  const [pendingRows, histories] = await Promise.all([
    /*
     * ⚠ THIS READ IS NOT DEAD CODE, IT IS AN EMPTY TABLE. `af_league_trades` has
     * zero rows in production because only one of 110 leagues is
     * platform='native' — trades happen on Sleeper, not in AllFantasy. Deleting
     * this would mean the first real AF-native trade renders nowhere.
     */
    prisma.afLeagueTrade
      .findMany({
        where: {
          leagueId: { in: leagueIds },
          status: 'pending',
          OR: [
            { proposedByUserId: userId },
            { receiverRoster: { OR: [{ platformUserId: userId }, { managerUserId: userId }] } },
          ],
        },
        select: {
          id: true,
          leagueId: true,
          status: true,
          expiresAt: true,
          proposedByUserId: true,
          items: { select: { itemType: true, itemReference: true, faabAmount: true } },
        },
        take: 20,
      })
      .catch(() => []),
    platformIds.length > 0
      ? prisma.leagueTradeHistory
          .findMany({
            where: { sleeperLeagueId: { in: platformIds } },
            select: { id: true, sleeperLeagueId: true, sleeperUsername: true },
          })
          .catch(() => [])
      : Promise.resolve([] as Array<{ id: string; sleeperLeagueId: string; sleeperUsername: string }>),
  ])

  /*
   * ⚠ `LeagueTradeHistory.sleeperUsername` HOLDS A SLEEPER USER **ID**, AND THE
   * COLUMN NAME LIES. `persistTradesForSeason` writes `rosterIdToOwner`'s value
   * straight in -- its own docblock says "roster_id -> Sleeper user_id". So this
   * board printed an 18-digit id where a name belongs, and any comparison against
   * a real username could never match.
   *
   * `LeagueTeam` answers both sides per league: `platformUserId` is that same
   * Sleeper id, `externalId` is the roster id `partnerRosterId` refers to, and
   * `claimedByUserId` says which team is the READER'S -- an exact identity rather
   * than a name match.
   */
  const teamRows =
    leagueIds.length > 0
      ? await prisma.leagueTeam
          .findMany({
            where: { leagueId: { in: leagueIds } },
            select: {
              leagueId: true,
              externalId: true,
              ownerName: true,
              teamName: true,
              platformUserId: true,
              claimedByUserId: true,
            },
          })
          .catch(() => [])
      : []

  const managersByLeague = new Map<
    string,
    { byUserId: Map<string, { name: string; mine: boolean }>; byRoster: Map<string, string> }
  >()
  for (const row of teamRows) {
    let e = managersByLeague.get(row.leagueId)
    if (!e) {
      e = { byUserId: new Map(), byRoster: new Map() }
      managersByLeague.set(row.leagueId, e)
    }
    /*
     * TEAM NAME FIRST (2026-11-14), the order the league's own Completed trades list uses
     * (lib/core-app/trades.ts: `team.teamName ?? team.ownerName`). This board put the owner's username
     * first, so one trade read "Angs / Chrundle12" here and "CeeDee's Nutz / Nosey Nabers" one tap away.
     */
    const name = realManagerName(row.teamName) || realManagerName(row.ownerName) || ''
    if (row.platformUserId) {
      e.byUserId.set(String(row.platformUserId), { name, mine: row.claimedByUserId === userId })
    }
    if (row.externalId) e.byRoster.set(String(row.externalId), name)
  }

  const historyIds = histories.map((h) => h.id)
  const rawTrades =
    historyIds.length > 0
      ? await prisma.leagueTrade
          .findMany({
            where: { historyId: { in: historyIds } },
            /*
             * 🛑 `tradeDate` FIRST — see `LATEST_TRADE_ORDER`, which carries the whole
             * account. This read used to be ordered by `(season, week, historyId)`, which
             * is how a July trade held the "latest" slot on a live September screen.
             */
            orderBy: [...LATEST_TRADE_ORDER],
            /*
             * Bounded read: enough to give every league on the board a latest
             * trade without pulling all 7,781 rows. Sliced per league below.
             */
            take: TRADES_PER_LEAGUE * Math.max(1, historyIds.length) * 2,
            select: {
              transactionId: true,
              historyId: true,
              season: true,
              week: true,
              tradeDate: true,
              playersGiven: true,
              playersReceived: true,
              /*
               * ⚠ READ, NOT IGNORED — the two columns this board left on the floor. A
               * picks-for-players trade rendered one side as "no players on this side",
               * which is a sentence about OUR read printed as a fact about the trade.
               */
              picksGiven: true,
              picksReceived: true,
              partnerName: true,
              /* Resolves the OTHER side's manager via LeagueTeam.externalId. */
              partnerRosterId: true,
              /* Which id space `playersGiven`/`playersReceived` are in — see `translateForeignTrades`. */
              platform: true,
              sport: true,
            },
          })
          .catch(() => [])
      : []

  const { trades, foreignLabel } = await translateForeignTrades(rawTrades)

  /*
   * Each league's own value book, and the distinct set the query must cover.
   *
   * ⚠ DERIVED ONCE, FROM `valueBook.ts`, SO THIS BOARD AND THE PER-LEAGUE TRADES
   * SCREEN CANNOT DRIFT. They previously stayed consistent by copying the same
   * two hardcoded literals, which kept them agreeing and made them both wrong on
   * every redraft league.
   */
  const bookByLeagueId = new Map<string, ValueBook>()
  for (const c of mine) {
    if (c.league) bookByLeagueId.set(c.league.id, valueBookFor(c.league.settings, c.league.leagueType))
  }
  const booksInPlay = [...new Map([...bookByLeagueId.values()].map((b) => [`${b.format}:${b.qbFormat}`, b])).values()]
  // A user with no claimed league still runs the query harmlessly rather than
  // building an empty `OR`, which Prisma treats as "match nothing".
  if (booksInPlay.length === 0) booksInPlay.push(CROSS_LEAGUE_BOOK)

  /*
   * 🛑 WHICH LEAGUES MAY PRICE A DEFENDER AT ALL. Replacement level is defined by starting
   * requirements, so the canonical board answers "what is a defender worth in a 12-team league
   * starting three of them". In a league that starts none, that number is a claim about a slot
   * the league does not have — so those leagues keep seeing defenders as unpriced, which is
   * the truth for them.
   *
   * ⚠ FREE, BECAUSE THE SETTINGS ARE ALREADY HERE. `resolveLeagueIdpScoring` is the named
   * authority but costs a query per league; it reaches the same `hasIdpScoring` verdict off
   * the same settings this loader already selected for the value book and the deadline.
   */
  const idpLeagueIds = new Set<string>()
  for (const c of mine) {
    if (!c.league) continue
    const scoring = extractScoringSettings(c.league.settings)
    if (scoring && hasIdpScoring(scoring)) idpLeagueIds.add(c.league.id)
  }
  /* Only the formats an IDP league in this set actually needs — at most two, usually one. */
  const defenderFormats = [
    ...new Set(
      [...idpLeagueIds].map((id) => (bookByLeagueId.get(id) ?? CROSS_LEAGUE_BOOK).format === 'DYNASTY'),
    ),
  ]

  /* Names, faces and values for every asset we are about to print. */
  const assetIds = new Set<string>()
  /*
   * ⚠ AND BY SPORT, FOR THE IDENTITY READ. Sleeper numbers its NFL and NBA pools independently, so a
   * board spanning an NFL and an NBA league can hold one id meaning two players. Each trade's ids are
   * looked up in that trade's own sport and its names come back keyed by sport + id.
   */
  const assetIdsBySport = new Map<string, Set<string>>()
  for (const t of trades) {
    const sport = tradeSport(t)
    const bucket = assetIdsBySport.get(sport) ?? new Set<string>()
    assetIdsBySport.set(sport, bucket)
    for (const id of [...idsOf(t.playersGiven), ...idsOf(t.playersReceived)]) {
      assetIds.add(id)
      bucket.add(id)
    }
  }

  const [players, snaps, pickRowsPerBook, defenderPricers] = await Promise.all([
    assetIds.size > 0
      ? prisma.sportsPlayer
          .findMany({
            where: {
              OR: [...assetIdsBySport]
                .filter(([, ids]) => ids.size > 0)
                .map(([sport, ids]) => ({ sport, sleeperId: { in: [...ids] } })),
            },
            select: { sleeperId: true, sport: true, name: true, position: true, team: true, imageUrl: true, source: true, fetchedAt: true },
          })
          .catch(() => [])
      : Promise.resolve([]),
    assetIds.size > 0
      ? Promise.all(
          /*
           * 🛑 EVERY BOOK THIS USER'S LEAGUES NEED, NOT A PINNED
           * DYNASTY/SUPERFLEX. This was two literals copied from
           * `lib/core-app/trades.ts` so the board and the per-league screen
           * could not disagree — they did not, and both graded a redraft
           * league off the dynasty book. A cross-league board is precisely
           * where this bites: one query priced a dynasty superflex league
           * and a redraft 1QB league identically.
           *
           * ⚠ ONE QUERY PER BOOK NOW (at most four), where it used to be one
           * query with an OR. The OR form returned every dated snapshot for
           * every asset in every book; each of these returns one row per
           * asset. The rows still carry `format`/`qbFormat`, so each is filed
           * under the book it belongs to below.
           */
          booksInPlay.map((b) =>
            loadLatestPlayerValueSnapshots({
              sleeperIds: assetIds,
              /*
               * ⚠ `source: 'FANTASYCALC'` IS A LICENCE BOUNDARY, NOT A TIDY
               * FILTER. DynastyProcess's value files carry FantasyPros ECR
               * derivatives, and FantasyPros' terms prohibit commercial use of
               * any portion of their site. Today only FantasyCalc rows exist so
               * this is a no-op — which is exactly why it is written down: the
               * moment a second source lands, an unfiltered query would start
               * pricing trades on data we may not be licensed to use, and
               * nothing would fail.
               */
              source: 'FANTASYCALC',
              format: b.format,
              qbFormat: b.qbFormat,
            }),
          ),
        )
          .then((perBook) => perBook.flat())
          .catch(() => [])
      : Promise.resolve([]),
    /*
     * 🛑 PICK PRICES, PER BOOK, AND NOT KEYED ON `assetIds`.
     * A pick's id is FantasyCalc's own synthetic token (`FP_2027_early_0`) and a trade stores
     * only `{ season, round }`, so there is no id to ask for — the NAME is the whole join.
     * This is therefore a separate read from the player one above rather than more ids passed
     * into it.
     *
     * ⚠ IT RUNS EVEN WHEN `assetIds` IS EMPTY. A trade can be picks-for-picks with no player
     * on either side — the KBFL trade that started this work is three 2027 picks against two
     * players and a 2027 3rd — so gating this on player ids would leave exactly the trades
     * that are all picks unpriced.
     */
    Promise.all(
      booksInPlay.map((b) =>
        loadLatestPickValueSnapshots({ source: 'FANTASYCALC', format: b.format, qbFormat: b.qbFormat })
          .then((rows) => [`${b.format}:${b.qbFormat}`, rows] as const)
          .catch(() => [`${b.format}:${b.qbFormat}`, []] as const),
      ),
    ).catch(() => []),
    /*
     * The canonical defender board, per format. One `sportsDataCache` read each, and none at
     * all when no league in view scores IDP.
     *
     * ⚠ AN EXPIRED BOARD READS AS ABSENT, by `readCanonicalDefenderBoard`'s own contract —
     * defenders then go back to unpriced rather than being served a silently ancient price.
     */
    Promise.all(
      defenderFormats.map((isDynasty) =>
        readCanonicalDefenderBoard({ prisma, isDynasty })
          .then((board) => [isDynasty, defenderPricerFrom(board)] as const)
          .catch(() => [isDynasty, defenderPricerFrom(null)] as const),
      ),
    ).catch(() => []),
  ])

  /*
   * 🛑 COMPOSED, NOT `new Map(rows)`. `sleeperId` is not unique in `SportsPlayer`: one
   * athlete is a `sleeper`, a `thesportsdb` and a `rolling_insights` row, and the last
   * row returned won. Rolling Insights stores the literal `contact_support` (or, once
   * cleared, nothing) where a headshot belongs, so whenever its row came last a player
   * with two good stored photos rendered as initials — Quinshon Judkins, David
   * Montgomery and Drake Maye on one board, 2026-10-01. Each field now comes from the
   * row that actually holds it; see `playerIdentityCompose.ts`.
   */
  const playerBySport = new Map<string, ReturnType<typeof composePlayerIdentities>>()
  for (const sport of assetIdsBySport.keys()) {
    playerBySport.set(sport, composePlayerIdentities(players.filter((p) => String(p.sport ?? '').toUpperCase() === sport)))
  }
  const playerOf = (sport: string, id: string) => playerBySport.get(sport)?.get(id)
  /*
   * ⚠ KEYED ON BOOK + PLAYER, NOT PLAYER. Two of this user's leagues can want
   * different books for the same man, so a `Map<sleeperId, …>` silently served
   * whichever row sorted first to both of them.
   */
  const valueByBookAndId = new Map<string, { value: number; rank: number | null }>()
  for (const s of snaps) {
    const k = `${s.format}:${s.qbFormat}:${s.sleeperId}`
    if (!valueByBookAndId.has(k)) {
      valueByBookAndId.set(k, { value: s.value, rank: s.overallRank ?? null })
    }
  }

  /*
   * Display prices for a WITHHELD row only. Since 2026-09-25 the grade, the printed values of a
   * graded row and the withheld reason all come from the one grade (`gradeArchivedTrade`), so they
   * cannot disagree about whether an asset is priced — the rank predicate that used to keep three
   * expressions in step is gone with the rank-space grade it served.
   */
  const defenderPricerByFormat = new Map<boolean, DefenderPricer>(defenderPricers)
  const NO_DEFENDERS: DefenderPricer = () => null
  const defendersFor = (leagueId: string, book: ValueBook): DefenderPricer =>
    idpLeagueIds.has(leagueId)
      ? defenderPricerByFormat.get(book.format === 'DYNASTY') ?? NO_DEFENDERS
      : NO_DEFENDERS

  /*
   * The season the prices we are about to quote belong to.
   *
   * ⚠ FROM THE SNAPSHOT'S OWN `capturedAt`, AND THERE IS NO CLOCK FALLBACK — BY CONTRACT.
   * `tradesBoardSummary` caches this board's payload and asserts against this file's SOURCE
   * that it contains no `new Date()` and no `Date.now()`: a cached payload with a clock
   * rendered into it is wrong for every reader after the one who computed it. That test
   * caught the first version of this line.
   *
   * It is also the better claim. "Today's market no longer covers him" is a statement about
   * the BOARD, so it should be dated by the board — and where no snapshot was loaded there is
   * no market to date, so we say nothing about age rather than reaching for the wall clock.
   * `currentSeasonOf` carries the autumn boundary, so a September trade is not mislabelled as
   * last season's. The one grade reads it too, to tell a pick still to be drafted from a used one.
   */
  const newestCapture = snaps.reduce<Date | null>(
    (acc, s) => (acc == null || s.capturedAt > acc ? s.capturedAt : acc),
    null,
  )
  const marketSeason = newestCapture ? currentSeasonOf(newestCapture) : null

  /* One pricer per book, built once — the loop below runs per trade. */
  const pricerByBook = new Map<string, PickPricer>(
    pickRowsPerBook.map(([key, rows]) => [key, pickPricerFrom(rows)] as const),
  )

  function toAsset(id: string, sport: string, book: ValueBook, defenders: DefenderPricer = NO_DEFENDERS): TradeAsset {
    const p = playerOf(sport, id)
    const v = valueByBookAndId.get(`${book.format}:${book.qbFormat}:${id}`)
    /* FantasyCalc first; the defender board only where the book holds nothing for him. */
    const defence = v ? null : defenders(id)
    return {
      id,
      kind: 'player',
      /*
       * ⚠ AN UNRESOLVED ID IS NAMED AS UNRESOLVED, NOT DROPPED. Dropping it
       * would make a 2-for-1 render as a 1-for-1 — a trade the manager never
       * made, shown as fact.
       */
      name: p?.name ?? foreignLabel.get(id)?.name ?? `Player ${id}`,
      position: p?.position ?? foreignLabel.get(id)?.position ?? null,
      team: p?.team ?? foreignLabel.get(id)?.team ?? null,
      imageUrl: p?.imageUrl ?? null,
      value: v?.value ?? defence?.value ?? null,
    }
  }

  const historyById = new Map(histories.map((h) => [h.id, h]))
  const leagueByPlatformId = new Map(
    mine.map((c) => [c.league!.platformLeagueId ?? '', c.league!] as const),
  )

  /*
   * Resolve each row to its league, then collapse the mirrors. `trades` arrives
   * ordered by season, week and historyId, which is what makes the surviving
   * copy — and therefore which way round the card's two sides read — stable.
   */
  const resolved = trades.flatMap((t) => {
    const h = historyById.get(t.historyId)
    if (!h) return []
    const league = leagueByPlatformId.get(h.sleeperLeagueId)
    if (!league) return []
    return [{ ...t, leagueId: league.id, username: h.sleeperUsername, sleeperLeagueId: h.sleeperLeagueId }]
  })

  /*
   * 🛑 A PIRATE STEAL IS NOT A TRADE (Guap, 2026-09-30). The league's steal rule moves a player one way
   * and Sleeper records it as a trade, so Pirate League twinty's card counted its week-3 steals as
   * trades and headlined whichever came last. One-way moves are counted apart and never become
   * `latest` — and are NOT called steals here, because this store cannot see FAAB (see `oneWayOnFile`).
   */
  const pirateLeagueIds = new Set(
    mine.flatMap((c) => (c.league && isPirateLeague({ name: c.league.name, settings: c.league.settings }) ? [c.league.id] : [])),
  )
  const isOneWay = (t: (typeof resolved)[number]) =>
    isPirateSteal({
      pirateLeague: pirateLeagueIds.has(t.leagueId),
      sides: [
        { playersIn: idsOf(t.playersReceived).length, picksIn: pickAssets(t.picksReceived).length },
        { playersIn: idsOf(t.playersGiven).length, picksIn: pickAssets(t.picksGiven).length },
      ],
    })
  const { counts: countByLeague, firstByLeague } = collapseMirroredTrades(resolved.filter((t) => !isOneWay(t)))
  const { counts: oneWayByLeague } = collapseMirroredTrades(resolved.filter(isOneWay))

  /*
   * 🛑 A USED PICK IS THE PLAYER DRAFTED WITH IT (Guap's ruling, 2026-09-25), on this board too. The
   * row stores a pick as `{ season, round }`, which cannot name the player; the league's graded
   * ledger already did (`archivedPickOutcomes.ts`). One DB read for every card, and only for cards
   * that moved a pick. Before this, a 2026 8th swapped for a 2026 6th after that draft graded C at
   * "560 for 560" — both priced off a generic curve as picks that no longer existed.
   */
  const ledgerSides = await loadLedgerSidesForTrades(
    [...firstByLeague.values()]
      .filter((t) => pickAssets(t.picksGiven).length + pickAssets(t.picksReceived).length > 0)
      .map((t) => ({ sleeperLeagueId: t.sleeperLeagueId, transactionId: t.transactionId })),
  )

  /*
   * Latest graded trade per league, built from the surviving copy.
   *
   * ⚠ GRADED SEVERAL LEAGUES AT A TIME (2026-10-03). This was a sequential `for…await`, and each
   * league's first grade builds that league's chart (`completedTradeGraderFor`, memoised 5 min), so
   * the board paid every league's chart load end to end: measured read-only against production, 40
   * leagues took 27.6s cold and 4–5s warm, ~95% of the whole board. The leagues are independent —
   * one grader each, one frozen-original row each — so they run in a bounded pool.
   * `runWithConcurrency` returns results in INPUT order and the map is filled from that array, so
   * the board reads identically to the sequential loop; the bound keeps one board from taking the
   * whole connection pool.
   *
   * 🛑 AND ONLY THE LEAGUES WHOSE CARDS WILL BE SHOWN (2026-10-03). The board returns `ROW_CAP`
   * windows, and graded all 40 of the owner's leagues to show 10 — after the pool, per-league chart
   * builds (1–4s each, cold) were still most of the board. Nothing the ordering reads comes from a
   * grade: `byTradeUrgency` and `isFreshTrade` read the trade row's season, week and date plus the
   * deadline and the trade count. So the shortlist is sorted on those row facts with the same
   * comparator, over `mine` in the same order — `Array.prototype.sort` is stable — and it picks the
   * same ten, in the same order, that sorting the fully graded windows did.
   */
  const rowFacts = new Map<string, { at: string | null; season: number | null; week: number | null }>()
  for (const t of firstByLeague.values()) {
    rowFacts.set(t.leagueId, { at: t.tradeDate ? t.tradeDate.toISOString() : null, season: t.season ?? null, week: t.week ?? null })
  }
  const weekByLeague = boardWeeksByLeague(mine.map((c) => c.league!), currentWeek)
  const shortlist = mine
    .map((c) => {
      const l = c.league!
      const d = readDeadline(l.settings)
      const leagueWeek = weekByLeague.get(l.id) ?? null
      const facts = rowFacts.get(l.id) ?? null
      return {
        leagueId: l.id,
        weeksLeft: d.week != null && leagueWeek != null ? d.week - leagueWeek : null,
        deadlineWeek: d.week,
        noDeadline: d.none,
        tradesOnFile: countByLeague.get(l.id) ?? 0,
        freshTrade: isFreshTrade(facts, l.season, leagueWeek),
        latest: facts,
      }
    })
    .sort(byTradeUrgency)
    .slice(0, ROW_CAP)
  const shownLeagueIds = new Set(shortlist.map((row) => row.leagueId))

  const latestByLeague = new Map<string, BoardTrade>()

  const toGrade = [...firstByLeague.values()].filter((t) => shownLeagueIds.has(t.leagueId))
  const gradedCards = await runWithConcurrency(toGrade, BOARD_GRADE_CONCURRENCY, async (t) => {
    const league = { id: t.leagueId }
    const h = { sleeperUsername: t.username }
    /*
     * This league's book. Falls back to the cross-league default only when the
     * trade's league is not among the user's claimed ones, which the loader's
     * own filter makes unreachable — kept so a future caller widening that
     * filter gets a stated default rather than an undefined lookup.
     */
    const leagueBook = bookByLeagueId.get(t.leagueId) ?? CROSS_LEAGUE_BOOK

    const sentIds = idsOf(t.playersGiven)
    const recvIds = idsOf(t.playersReceived)
    const pickPrice = pricerByBook.get(`${leagueBook.format}:${leagueBook.qbFormat}`)
    const drafted = draftedPickNamesForRow(
      {
        picksIn: pickAssets(t.picksReceived).map((p) => ({ season: p.pickSeason ?? null, round: p.pickRound ?? null })),
        picksOut: pickAssets(t.picksGiven).map((p) => ({ season: p.pickSeason ?? null, round: p.pickRound ?? null })),
        partnerRosterId: t.partnerRosterId ?? null,
      },
      ledgerSides.get(ledgerKey(t.sleeperLeagueId, t.transactionId)),
    )
    const sentPicks = withDraftedNames(pickAssets(t.picksGiven, pickPrice), drafted?.picksOut, drafted?.idsOut)
    const recvPicks = withDraftedNames(pickAssets(t.picksReceived, pickPrice), drafted?.picksIn, drafted?.idsIn)

    const defenders = defendersFor(t.leagueId, leagueBook)

    /*
     * 🛑 THE LETTER IS THE ONE GRADE (2026-09-25) — not rank space on share bands, which is what
     * this board and the /core Trades list used to grade in while every other screen graded on
     * league value. Same deal, same letter, same numbers: `gradeArchivedTrade`, on this league's
     * chart, from this row's point of view — and, through `original` below, the trade's FROZEN
     * ORIGINAL from the first time it was graded, not a re-price on today's values.
     */
    // Priced by the Sleeper id the row keys each player by, as the live paths price him — see `sleeperPlayerInput`.
    const nameOfId = (id: string) => ({ name: playerOf(tradeSport(t), id)?.name?.trim() || null, sleeperId: id })
    const pickRef = (p: TradeAsset & { drafted?: string | null; draftedId?: string | null }) => ({
      season: p.pickSeason ?? null,
      round: p.pickRound ?? null,
      originalRosterId: p.originalRosterId ?? null,
      label: p.name,
      drafted: p.drafted ?? null,
      draftedId: p.draftedId ?? null,
    })
    const g = await gradeArchivedTrade(await completedTradeGraderFor(t.leagueId), {
      received: recvIds.map(nameOfId),
      gave: sentIds.map(nameOfId),
      picksIn: recvPicks.map(pickRef),
      picksOut: sentPicks.map(pickRef),
      /*
       * ⚠ NO CLOCK HERE — see `marketSeason`: this payload is cached, and the source is asserted to
       * hold no clock read. Without a dated market, the trade's own season stands in, which can only
       * treat one of ITS picks as still to come — never a later season's.
       */
      currentSeason: marketSeason ?? (Number(t.season) || 0),
      /*
       * The trade's frozen original — a stored row, so the cached payload stays derived from rows.
       * One read per league (this loop takes each league's first trade). No `now` from this file:
       * the freeze module stamps a first freeze itself.
       */
      original: { afLeagueId: t.leagueId, tradeId: t.transactionId },
    })

    const mgr = managersByLeague.get(league.id)
    const fromEntry = mgr?.byUserId.get(String(h.sleeperUsername))
    const toResolved =
      t.partnerRosterId != null ? mgr?.byRoster.get(String(t.partnerRosterId)) : null

    /*
     * ⚠ NOT `.map(toAsset)`. With a second parameter that form passes the array INDEX as
     * the book — the classic `map` arity trap, and here it would have priced asset 0
     * against one book and asset 1 against another.
     *
     * Players first, then the picks that moved with them — Sleeper's own order.
     */
    const sentBase = [...sentIds.map((id) => toAsset(id, tradeSport(t), leagueBook, defenders)), ...sentPicks]
    const recvBase = [...recvIds.map((id) => toAsset(id, tradeSport(t), leagueBook, defenders)), ...recvPicks]
    /*
     * With a grade, every printed value is the value the grade was taken on — the league value per
     * asset, in the same order the grader was handed them (players, then picks).
     *
     * 🛑 WITHOUT ONE, NO VALUE AT ALL (Guap's ruling, 2026-09-25). This used to print the book's
     * display price beside a withheld letter — Omar Cooper read 15 on a card whose grade had refused
     * to price him — so the card answered, per asset, the exact question its letter declined to. A
     * withheld grade prints the em dash on every asset and lets `withheldReason` say why.
     */
    const sentAssets = valuesOnTheGrade(sentBase, g, 'give')
    const recvAssets = valuesOnTheGrade(recvBase, g, 'get')

    /*
     * "You" only when this league's claimed team IS the reader's -- exact, not a name match.
     * Otherwise the resolved manager, and only then a fallback.
     */
    const fromName = fromEntry?.mine ? 'You' : managerLabel(h.sleeperUsername, fromEntry?.name)
    const toName = managerLabel(t.partnerName, toResolved)

    // Read off the grade's own lines, so the explanation cannot disagree with the letter.
    const breakdown = g.graded
      ? oneGradeBreakdown({ grade: g, receiverLabel: fromName, partnerLabel: toName })
      : []

    const card: BoardTrade = {
      transactionId: t.transactionId,
      sport: tradeSport(t),
      season: t.season ?? null,
      week: t.week ?? null,
      at: t.tradeDate ? t.tradeDate.toISOString() : null,
      fromName,
      toName,
      sent: sentAssets,
      received: recvAssets,
      letter: g.graded ? g.letter : null,
      partnerLetter: g.graded ? g.partnerLetter : null,
      getValue: g.graded ? g.getValue : null,
      giveValue: g.graded ? g.giveValue : null,
      sharePct: g.graded ? Math.round((g.getValue / Math.max(1, g.getValue + g.giveValue)) * 1000) / 10 : null,
      breakdown,
      // The grader's own reason — it names what could not be priced, never a count.
      withheldReason: g.graded ? null : g.reason,
    }
    return [league.id, card] as const
  })
  for (const [leagueId, card] of gradedCards) latestByLeague.set(leagueId, card)

  let deadlineUnknown = 0
  const windows: TradeWindowRow[] = []

  for (const c of mine) {
    const l = c.league!
    const d = readDeadline(l.settings)
    if (!d.known) deadlineUnknown++
    // Counted over every league above; a card is built only for the shortlist.
    if (!shownLeagueIds.has(l.id)) continue

    const leagueWeek = weekByLeague.get(l.id) ?? null
    const weeksLeft =
      d.week != null && leagueWeek != null ? d.week - leagueWeek : null

    const latest = latestByLeague.get(l.id) ?? null
    const tradesOnFile = countByLeague.get(l.id) ?? 0
    const oneWayOnFile = oneWayByLeague.get(l.id) ?? 0
    const freshTrade = isFreshTrade(latest, l.season, leagueWeek)

    const bits: string[] = []
    if (d.none) {
      bits.push('Trades stay open all season in this league.')
    } else if (d.week != null) {
      bits.push(
        weeksLeft == null
          ? `The deadline is week ${d.week}.`
          : weeksLeft > 0
            ? `${weeksLeft} ${weeksLeft === 1 ? 'week' : 'weeks'} until the week ${d.week} deadline.`
            : weeksLeft === 0
              ? `The deadline is this week (week ${d.week}).`
              : `The week ${d.week} deadline has passed.`,
      )
    } else {
      bits.push('This league has never published a trade deadline, so we do not know when it shuts.')
    }
    bits.push(
      tradesOnFile > 0
        ? `${tradesOnFile} ${tradesOnFile === 1 ? 'trade' : 'trades'} on file here.`
        : 'No trade has been made here on any season we hold.',
    )
    if (oneWayOnFile > 0) {
      bits.push(
        `${oneWayOnFile} one-way ${oneWayOnFile === 1 ? 'move' : 'moves'} on file as well — Pirate steals, or a player sold for FAAB, which this list cannot tell apart. They are not counted as trades here; the league's Trades list names each one.`,
      )
    }
    if (latest?.withheldReason) {
      bits.push(`The latest one is ungraded: ${latest.withheldReason}.`)
    }

    windows.push({
      leagueId: l.id,
      leagueName: leagueDisplayName(l.name),
      platform: String(l.platform ?? 'manual').toLowerCase(),
      logoUrl: leagueImageUrl(l),
      deadlineWeek: d.week,
      noDeadline: d.none,
      weeksLeft,
      regularSeasonLength: d.regularSeasonLength,
      tradesOnFile,
      latest,
      freshTrade,
      oneWayOnFile,
      href: `/core/trades?league=${encodeURIComponent(l.id)}`,
      reasoning: bits.join(' '),
      realKey: realLeagueKey({ platform: l.platform, platformLeagueId: l.platformLeagueId, season: l.season, leagueId: l.id }),
    })
  }

  /*
   * ⚠ SOONEST DEADLINE FIRST, WITH THREE DIFFERENT KINDS OF "NO DEADLINE"
   * SORTING BELOW IT AND NOT AMONG IT. A window shutting this week is the most
   * urgent thing on the screen; a league that never closes, a league whose
   * deadline has passed, and a league that never told us are all "not urgent"
   * for three different reasons, and none of them may sort above a live window.
   */
  windows.sort(byTradeUrgency)

  const pending: PendingTrade[] = pendingRows.map((p) => {
    const l = mine.find((c) => c.leagueId === p.leagueId)?.league
    return {
      id: p.id,
      leagueId: p.leagueId,
      realKey: l
        ? realLeagueKey({ platform: l.platform, platformLeagueId: l.platformLeagueId, season: l.season, leagueId: l.id })
        : undefined,
      leagueName: l ? leagueDisplayName(l.name) : 'League',
      platform: String(l?.platform ?? 'native').toLowerCase(),
      logoUrl: l
        ? leagueImageUrl(l)
        : null,
      status: p.status,
      expiresAt: p.expiresAt ? p.expiresAt.toISOString() : null,
      youProposed: p.proposedByUserId === userId,
      items: p.items.map((i) => ({
        itemType: i.itemType,
        reference: i.itemReference,
        faabAmount: i.faabAmount,
      })),
    }
  })

  const shown = windows.slice(0, ROW_CAP)
  return {
    pending,
    windows: shown,
    considered: mine.length,
    deadlineUnknown,
    currentWeek: sharedBoardWeek(shown.map((w) => w.leagueId), weekByLeague),
  }
}

/**
 * Point every card at the READER'S OWN copy of its league.
 *
 * 🛑 THE BOARD LINKED ANOTHER IMPORTER'S ROW (field test, 2026-09-25). One Sleeper league is one
 * `leagues` row per importer, and this board picks the copy the reader CLAIMED a team on — which,
 * when their own copy carries no claim, is someone else's. /core gates `?league=` on the reader's
 * league list (`getDashboardLeagueListForUser` → `toPlayedLeagues`), so "Open trades" on KBFL,
 * Bla bla bla and Guillotine League 26 ($30) bounced the reader straight back to this board.
 *
 * So the caller hands over the rows /core will actually accept, and each card takes the one that is
 * the same real league (`realLeagueKey` — the repo's one identity rule, platform + id + season). A
 * card with no reachable twin, or no key (a board cached before this), keeps its own id: nothing is
 * pointed at a row the reader was not already being sent to. PURE.
 */
export function pointBoardAtReachableLeagues(
  board: TradesBoardData,
  reachable: ReadonlyArray<{
    id: string
    platform?: string | null
    platformLeagueId?: string | null
    season?: number | string | null
  }>,
): TradesBoardData {
  const byKey = new Map<string, string>()
  for (const l of reachable) {
    const key = realLeagueKey({ platform: l.platform, platformLeagueId: l.platformLeagueId, season: l.season, leagueId: l.id })
    if (!byKey.has(key)) byKey.set(key, l.id)
  }
  const idFor = (current: string, key: string | undefined) => (key ? byKey.get(key) : undefined) ?? current
  return {
    ...board,
    windows: board.windows.map((w) => {
      const id = idFor(w.leagueId, w.realKey)
      return id === w.leagueId ? w : { ...w, leagueId: id, href: `/core/trades?league=${encodeURIComponent(id)}` }
    }),
    pending: board.pending.map((p) => {
      const id = idFor(p.leagueId, p.realKey)
      return id === p.leagueId ? p : { ...p, leagueId: id }
    }),
  }
}

/**
 * Put every trade's player ids into the Sleeper id space this board names, prices and grades in.
 *
 * 🛑 THE BOARD RESOLVED SLEEPER IDS ONLY, AND ITS HEADER STILL SAYS `LeagueTrade` IS 100% SLEEPER.
 * That stopped being true when ESPN trades began to be ingested: an ESPN trade printed
 * "Player 4432620" on /core (production audit 2026-09-28), unnamed AND unpriced, because the
 * FantasyCalc book is keyed on Sleeper ids too. So a non-Sleeper id is translated to its Sleeper id
 * through `PlayerIdentityMap` (the platform's own column), and from there the board treats the
 * trade exactly like a Sleeper one.
 *
 * ⚠ AN ID THAT DOES NOT TRANSLATE IS NAMESPACED, NEVER LEFT BARE. A foreign id can equal a real
 * Sleeper id numerically — the collision #1455 audited out of 13 readers — and a bare one would be
 * named and PRICED as whichever Sleeper player owns that number. `foreign:<platform>:<id>` misses
 * every Sleeper-keyed map by construction; `foreignLabel` names it (the identity's own name when it
 * has one without a Sleeper id, otherwise "Unrecognised <Platform> player"), and it stays unpriced.
 */
const FOREIGN_PLATFORM_LABEL: Record<string, string> = { espn: 'ESPN', yahoo: 'Yahoo', mfl: 'MFL', fantrax: 'Fantrax', fleaflicker: 'Fleaflicker' }

/** A trade row's sport, upper-cased as `SportsPlayer.sport` stores it; the column defaults to NFL. */
const tradeSport = (t: { sport?: string | null }) => String(t.sport ?? 'nfl').toUpperCase()

export async function translateForeignTrades<T extends { platform: string | null; sport: string | null; playersGiven: unknown; playersReceived: unknown }>(
  rows: T[],
): Promise<{ trades: T[]; foreignLabel: Map<string, { name: string; position: string | null; team: string | null }> }> {
  const foreignLabel = new Map<string, { name: string; position: string | null; team: string | null }>()
  const platformOf = (t: T) => String(t.platform ?? 'sleeper').toLowerCase()
  const sportOf = (t: T) => String(t.sport ?? 'nfl').toUpperCase()

  const groups = new Map<string, { platform: string; sport: string; ids: string[] }>()
  for (const t of rows) {
    const platform = platformOf(t)
    if (platform === 'sleeper' || platform === 'native') continue
    const key = `${platform}|${sportOf(t)}`
    const g = groups.get(key) ?? { platform, sport: sportOf(t), ids: [] }
    g.ids.push(...idsOf(t.playersGiven), ...idsOf(t.playersReceived))
    groups.set(key, g)
  }
  if (groups.size === 0) return { trades: rows, foreignLabel }

  const translated = new Map<string, ProviderIdTranslation>()
  await Promise.all([...groups.values()].map(async (g) => {
    const found = await translateProviderIdsToSleeper(g.platform, g.ids, g.sport).catch(() => new Map<string, ProviderIdTranslation>())
    for (const [id, x] of found) translated.set(`${g.platform}|${g.sport}|${id}`, x)
  }))

  const trades = rows.map((t) => {
    const platform = platformOf(t)
    if (platform === 'sleeper' || platform === 'native') return t
    const sport = sportOf(t)
    const toSleeper = (ids: string[]) =>
      ids.map((id) => {
        const x = translated.get(`${platform}|${sport}|${id}`)
        if (x?.sleeperId) return x.sleeperId
        const namespaced = `foreign:${platform}:${id}`
        foreignLabel.set(namespaced, {
          name: x?.name || `Unrecognised ${FOREIGN_PLATFORM_LABEL[platform] ?? platform} player`,
          position: x?.position ?? null,
          team: x?.team ?? null,
        })
        return namespaced
      })
    return { ...t, playersGiven: toSleeper(idsOf(t.playersGiven)), playersReceived: toSleeper(idsOf(t.playersReceived)) }
  })
  return { trades, foreignLabel }
}
