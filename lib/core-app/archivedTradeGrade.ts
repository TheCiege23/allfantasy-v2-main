import 'server-only'

import { archivedTradeInputs, completedTradeGraderFor, gradeArchivedTradeWithInputs } from '@/lib/decision-os/trade/completedTradeGrade'
import {
  loadFrozenCompletedGrades,
  saveFrozenCompletedGrades,
  sleeperTradeKey,
  withFrozenOriginal,
  type FrozenCompletedGrade,
} from '@/lib/decision-os/trade/frozenCompletedGrade'
import type { GradeInputs } from '@/lib/decision-os/trade/tradeGradeInputs'
import type { TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import { ledgerKey, loadLedgerSidesForTrades } from './archivedPickOutcomes'
import { draftedPickNamesForRow, withDraftedNames } from './archivedPickMatch'
import { pickAssets, type TradeAsset } from './tradePicks'

/**
 * THE grade for archived `LeagueTrade` rows — shared by the /core Trades grade list and the player
 * card (2026-09-27), so one trade cannot read one letter in the list and another on the card.
 *
 * Extracted from `lib/core-app/trades.ts` rather than copied: this repo has already paid for two
 * implementations of one grading rule once. Behaviour is unchanged from that list:
 *
 *  - graded from the ROW's point of view (what it received against what it gave), on this league's
 *    own chart, without roster need — the trade has happened;
 *  - the letter is each trade's FROZEN ORIGINAL (`frozenCompletedGrade.ts`), taken the first time
 *    it was graded on this AF league row, with today's re-grade beside it as `current` — not a fresh
 *    price on today's values;
 *  - 🛑 a USED pick is graded as the player drafted with it (Guap's ruling, 2026-09-25), named from
 *    the league's graded ledger (`archivedPickOutcomes.ts`), one read for the rows that moved a pick;
 *  - any asset that cannot be priced withholds the letter. Nothing is priced as zero.
 */

/** The `LeagueTrade` columns this reads. */
export type ArchivedTradeRow = {
  transactionId: string
  playersGiven: unknown
  playersReceived: unknown
  picksGiven: unknown
  picksReceived: unknown
  /** Which side of the graded ledger is the OTHER one — see `draftedPickNamesForRow`. */
  partnerRosterId?: number | null
  /**
   * When the trade completed. Read only for a provider league's rows (`sleeperIdOf` given): their ids are not
   * Sleeper snowflakes, so without it a new original could never be priced at the time of the trade.
   */
  tradeDate?: Date | string | null
  /**
   * Waiver budget (FAAB) the row's side gave / received. NULL on both = not read (every row written before the
   * columns existed): the grade then neither prices FAAB nor calls a one-way row a Pirate steal.
   */
  budgetGiven?: number | null
  budgetReceived?: number | null
}

/** The row's FAAB both ways, or null when it was never read. One side read and the other not is read as 0. */
export function archivedRowFaab(t: Pick<ArchivedTradeRow, 'budgetGiven' | 'budgetReceived'>): { received: number; gave: number } | null {
  if (t.budgetGiven == null && t.budgetReceived == null) return null
  return { received: Number(t.budgetReceived ?? 0), gave: Number(t.budgetGiven ?? 0) }
}

/** A printable pick with the drafted player attached where the ledger knows it. */
export type ArchivedPick = TradeAsset & { drafted: string | null; draftedId?: string | null; rerouted?: boolean }

export type ArchivedTradeGrade = {
  grade: TradeGradeView
  picksIn: ArchivedPick[]
  picksOut: ArchivedPick[]
  savedOriginal?: TradeGradeView
  /** What was graded, in the grader's terms — so a caller can record the grade as a receipt (Trade OS). */
  give: GradeInputs
  get: GradeInputs
}

const idsOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : [])

export async function gradeArchivedTradeRows(args: {
  /** The AllFantasy league row the chart and scoring are read through — the viewer's own copy. */
  afLeagueId: string
  /** The provider's league id, which keys the graded ledger. */
  platformLeagueId: string
  /** The league's newest season, when `platformLeagueId` is an earlier one: its ledger holds these trades' pick outcomes. */
  ledgerLeagueId?: string | null
  rows: ReadonlyArray<ArchivedTradeRow>
  /** A stored player id to a display name, or null — an unnamed player withholds the letter. */
  nameOf: (sleeperId: string) => string | null
  /**
   * The Sleeper id a STORED player id is priced as. Absent: the id itself, which is right for a Sleeper league's
   * rows. 🛑 A provider league's `LeagueTrade` rows (ESPN, Yahoo, MFL, Fleaflicker) carry the PROVIDER's ids, and
   * an MFL id like "13604" is also somebody's Sleeper id — read as one, the deal is priced (and frozen) on the
   * wrong player. Such a caller resolves the id first and returns the linked Sleeper id, or null to price by name.
   */
  sleeperIdOf?: (storedId: string) => string | null
  currentSeason?: number
  /** Explicit current review: return a fresh grade without reading or creating an original. */
  freezeOriginal?: boolean
  /** Read a matched stored original alongside the current grade without creating one. */
  includeSavedOriginal?: boolean
}): Promise<Map<string, ArchivedTradeGrade>> {
  const out = new Map<string, ArchivedTradeGrade>()
  if (args.rows.length === 0) return out
  const currentSeason = args.currentSeason ?? new Date().getUTCFullYear()
  const grader = await completedTradeGraderFor(args.afLeagueId)

  const [ledgerSides, frozen] = await Promise.all([
    loadLedgerSidesForTrades(
      args.rows
        .filter((t) => pickAssets(t.picksGiven).length + pickAssets(t.picksReceived).length > 0)
        .map((t) => ({ sleeperLeagueId: args.platformLeagueId, transactionId: t.transactionId, ledgerLeagueId: args.ledgerLeagueId ?? null })),
    ),
    // Each trade's frozen original on this row, one read for the whole list (`frozenCompletedGrade.ts`).
    args.freezeOriginal === false && !args.includeSavedOriginal ? Promise.resolve(new Map<string, FrozenCompletedGrade>()) : loadFrozenCompletedGrades(args.afLeagueId, args.rows.map((t) => t.transactionId)),
  ])
  const toFreeze: FrozenCompletedGrade[] = []
  const now = new Date()

  await Promise.all(
    args.rows.map(async (t) => {
      const pickRef = (p: TradeAsset) => ({ season: p.pickSeason ?? null, round: p.pickRound ?? null, originalRosterId: p.originalRosterId })
      const termsForPick = (pick: ArchivedPick) => ({ ...pickRef(pick), label: pick.name, drafted: pick.drafted, draftedId: pick.draftedId,
        ...(pick.numbered ? { numbered: pick.numbered } : {}) })
      const drafted = draftedPickNamesForRow(
        {
          picksIn: pickAssets(t.picksReceived).map(pickRef),
          picksOut: pickAssets(t.picksGiven).map(pickRef),
          partnerRosterId: t.partnerRosterId ?? null,
        },
        ledgerSides.get(ledgerKey(args.platformLeagueId, t.transactionId)),
        true,
      )
      const withOutcome = (picks: TradeAsset[], names?: Array<string | null>, ids?: Array<string | null>, rerouted?: boolean[]): ArchivedPick[] =>
        withDraftedNames(picks, picks.map((pick, index) => pick.numbered
          ? pick.numbered.drafted?.name ?? null : rerouted?.[index] ? null : names?.[index] ?? null), ids)
          .map((pick, index) => ({ ...pick, ...((pick.numbered ? pick.numbered.rerouted : rerouted?.[index]) ? { rerouted: true } : {}) }))
      const picksIn = withOutcome(pickAssets(t.picksReceived), drafted?.picksIn, drafted?.idsIn, drafted?.reroutedIn)
      const picksOut = withOutcome(pickAssets(t.picksGiven), drafted?.picksOut, drafted?.idsOut, drafted?.reroutedOut)
      // Priced by the Sleeper id the row keys each player by, as the live paths price him — see `sleeperPlayerInput`.
      const player = (id: string) => ({ name: args.nameOf(id), sleeperId: args.sleeperIdOf ? args.sleeperIdOf(id) : id })
      const terms = {
        received: idsOf(t.playersReceived).map(player),
        gave: idsOf(t.playersGiven).map(player),
        picksIn: picksIn.map(termsForPick),
        picksOut: picksOut.map(termsForPick),
        currentSeason,
        faab: archivedRowFaab(t),
      }
      const { grade, give, get } = await gradeArchivedTradeWithInputs(grader, {
        ...terms,
        original: args.freezeOriginal === false ? undefined : {
          afLeagueId: args.afLeagueId, tradeId: t.transactionId, frozen, onFreeze: (f) => toFreeze.push(f), now,
          ...(args.sleeperIdOf && t.tradeDate ? { tradeAt: t.tradeDate } : {}),
        },
      })
      const baseline = args.includeSavedOriginal ? frozen.get(sleeperTradeKey(t.transactionId)) : undefined
      const saved = baseline ? withFrozenOriginal({ tradeId: t.transactionId, inputs: { give, get },
        atTradeTimeInputs: archivedTradeInputs(terms).atTradeTime, current: grade, frozen: baseline, now }).view : null
      out.set(t.transactionId, { grade, picksIn, picksOut, give, get,
        ...(saved?.graded && saved.frozenAt ? { savedOriginal: saved } : {}) })
    }),
  )
  if (args.freezeOriginal !== false) await saveFrozenCompletedGrades(args.afLeagueId, toFreeze)
  return out
}
