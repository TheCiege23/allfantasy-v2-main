/**
 * Traded draft picks, and why a trade carries no grade.
 *
 * 🛑 THIS MODULE EXISTS BECAUSE TWO SCREENS READ THE SAME TWO COLUMNS AND NEITHER READ
 * THEM. `LeagueTrade.picksGiven`/`picksReceived` have been written on every sync since
 * `persistTradesForSeason` was first called, and both `/core/trades` (the cross-league
 * board) and the per-league trades screen built their assets from `playersGiven` and
 * `playersReceived` alone. The board therefore printed "Picks or FAAB only — no players
 * on this side" over a side holding three real 2027 picks, and BOTH screens graded a
 * players-and-picks trade on the players alone — which values the pick at zero and
 * mechanically favours whichever side gave it.
 *
 * It is deliberately pure — no prisma, no `server-only`, no clock — so the rules can be
 * asserted directly rather than through a database mock, and so neither screen has to
 * import the other to share them.
 */
import { describeNoSignal, type TradeGrade } from '@/lib/projections/tradeGrading'

export type TradeAsset = {
  /**
   * A Sleeper player id when `kind` is `'player'`, or a synthetic
   * `pick:<season>:<round>:<n>` key when it is `'pick'`.
   *
   * 🛑 READ `kind` BEFORE READING THIS. A synthetic pick key is a non-empty string, so
   * handing it to a player lookup does not degrade to text — it opens the wrong card.
   * The discriminator is the reason picks were safe to render at all.
   */
  id: string
  /** Which of the two shapes `id` holds. */
  kind: 'player' | 'pick'
  name: string
  position: string | null
  team: string | null
  imageUrl: string | null
  /**
   * Market value, when a snapshot prices him. Null is common and is not zero.
   *
   * ⚠ THIS USED TO READ "ALWAYS NULL FOR A PICK", AND THAT IS NO LONGER TRUE.
   * `ingestPlayerValues` stored FantasyCalc's draft-pick rows from 2026-09-20, so a pick
   * whose (season, round) matches a stored row now carries a real market price from the
   * SAME book as the players beside it. Null still means unpriced and still is not zero.
   */
  value: number | null
  /**
   * The season a pick conveys, as stored — `'2027'`. Set on picks only.
   *
   * ⚠ KEPT AS A FIELD RATHER THAN PARSED BACK OUT OF `id`. The id is a synthetic display
   * key whose trailing index exists to stop two identical picks colliding in React; making
   * the pricing path re-parse it would couple the price to a rendering detail.
   */
  pickSeason?: string
  /** The round a pick conveys, as stored — `1`. Set on picks only. */
  pickRound?: number
  originalRosterId?: string
  receiverRosterId?: string
  numbered?: NumberedArchivedPick
}

type NumberedArchivedPick = { slot: number; overall?: number; drafted?: { playerId: string; name: string }; rerouted?: boolean }

function numberedPick(value: unknown): NumberedArchivedPick | undefined {
  if (!value || typeof value !== 'object') return undefined
  const v = value as Partial<NumberedArchivedPick>
  if (typeof v.slot !== 'number' || !Number.isSafeInteger(v.slot) || v.slot < 1) return undefined
  const drafted = v.drafted
  return { slot: v.slot,
    ...(v.rerouted === true ? { rerouted: true } :
      drafted && typeof drafted.playerId === 'string' && drafted.playerId.trim() && typeof drafted.name === 'string' && drafted.name.trim()
        ? { drafted } : {}),
    ...(typeof v.overall === 'number' && Number.isSafeInteger(v.overall) && v.overall > 0 ? { overall: v.overall } : {}),
  }
}

function ordinal(n: number): string {
  const teens = n % 100
  if (teens >= 11 && teens <= 13) return `${n}th`
  switch (n % 10) {
    case 1:
      return `${n}st`
    case 2:
      return `${n}nd`
    case 3:
      return `${n}rd`
    default:
      return `${n}th`
  }
}

/**
 * The draft picks on one side of a trade, as printable assets.
 *
 * ⚠ THE STORED SHAPE IS `{ season, round }` AND NOTHING ELSE. `persistTradesForSeason`
 * writes exactly those two fields, so "2027 1st" is the whole truth we hold — Sleeper's
 * own "2027 1st Rd via Byerly" needs the pick's ORIGINAL owner, which is dropped at
 * write time. Printing an owner we do not have would be worse than printing less.
 *
 * ⚠ AND THE INDEX IS PART OF THE KEY ON PURPOSE. A side can hold TWO 2027 1sts — the
 * KBFL trade that prompted this does — and keyed on season and round alone they collide,
 * so React renders one row where two assets moved.
 *
 * Anything unparseable is dropped rather than guessed at: the column is untyped JSON
 * written by two different importers, and a row that does not carry a season and a
 * finite round is not a pick we can name.
 */
export function pickAssets(v: unknown, price?: PickPricer): TradeAsset[] {
  if (!Array.isArray(v)) return []
  const parsed: Array<{ season: string; round: number; originalRosterId?: string; receiverRosterId?: string; numbered?: NumberedArchivedPick }> = []
  for (const raw of v) {
    if (!raw || typeof raw !== 'object') continue
    const p = raw as Record<string, unknown>
    const season = String(p.season ?? '').trim()
    const round = Number(p.round ?? 0)
    if (!season || !Number.isFinite(round) || round < 1) continue
    const originalRosterId = String(p.originalRosterId ?? '').trim()
    const receiverRosterId = String(p.receiverRosterId ?? '').trim()
    const numbered = numberedPick(p.numbered)
    parsed.push({ season, round, ...(numbered ? { numbered } : {}), ...(originalRosterId ? { originalRosterId } : {}), ...(receiverRosterId ? { receiverRosterId } : {}) })
  }
  parsed.sort((a, b) => (a.season === b.season ? a.round - b.round : a.season < b.season ? -1 : 1))
  return parsed.map((p, i) => ({
    id: `pick:${p.season}:${p.round}:${i}`,
    kind: 'pick' as const,
    name: p.numbered ? `${p.season} ${p.round}.${String(p.numbered.slot).padStart(2, '0')}` : `${p.season} ${ordinal(p.round)}`,
    position: null,
    team: null,
    imageUrl: null,
    value: price?.(p.season, p.round)?.value ?? null,
    pickSeason: p.season,
    pickRound: p.round,
    ...(p.numbered ? { numbered: p.numbered } : {}),
    ...(p.originalRosterId ? { originalRosterId: p.originalRosterId } : {}),
    ...(p.receiverRosterId ? { receiverRosterId: p.receiverRosterId } : {}),
  }))
}

/**
 * What a (season, round) is worth, in the two currencies the screens need.
 *
 * `rank` is the grading currency and `value` is the display one — see `pickPricerFrom`
 * for why the rank is a MEAN OF RANKS rather than a rank derived from the mean value.
 */
type PickPrice = { rank: number; value: number }

/** Prices one stored pick. Returns null when the book holds no row for it. */
export type PickPricer = (season: string, round: number) => PickPrice | null

/** A stored FantasyCalc row, narrowed to what pricing a pick needs. */
type PickValueRow = { name: string; value: number; overallRank: number | null }

/**
 * `"2026 Pick 1.01"` and `"2027 1st (Early)"` → `{ season, round }`.
 *
 * ⚠ FANTASYCALC NAMES PICKS TWO DIFFERENT WAYS AND BOTH ARE LIVE IN ONE RESPONSE.
 * Near picks, whose slot is known once the standings settle, come back per SLOT
 * (`2026 Pick 1.01`); far picks come back per BUCKET (`2027 1st (Early)`). Measured
 * examples are recorded in `lib/chimmy/tools/availablePlayersTool.ts`. A parser that
 * knows only one form silently prices half the board at nothing.
 *
 * Returns null for anything else, including a player name that happens to start with a
 * year — the caller filters on `position === 'PICK'` first, and this is the second gate.
 */
export function parsePickRowName(name: string): { season: string; round: number } | null {
  const text = String(name ?? '').trim()
  // "2026 Pick 1.01" — the slot is deliberately discarded; see `pickPricerFrom`.
  const slot = /^(\d{4})\s+Pick\s+(\d+)\.(\d+)\s*$/i.exec(text)
  if (slot) {
    const round = Number(slot[2])
    return Number.isFinite(round) && round >= 1 ? { season: slot[1], round } : null
  }
  // "2027 1st (Early)", "2027 1st" — bucket optional.
  const bucket = /^(\d{4})\s+(\d+)(?:st|nd|rd|th)\b/i.exec(text)
  if (bucket) {
    const round = Number(bucket[2])
    return Number.isFinite(round) && round >= 1 ? { season: bucket[1], round } : null
  }
  return null
}

/**
 * Build a pricer from this book's stored pick rows.
 *
 * 🛑 THE MEAN IS TAKEN OVER RANKS, NOT OVER VALUES, AND THAT IS A DELIBERATE CHOICE
 * BETWEEN TWO DEFENSIBLE ANSWERS.
 *
 * We store a traded pick as `{ season, round }` and nothing else — Sleeper's slot and
 * original owner are dropped at write time — so a bare "2027 1st" has to stand for every
 * slot in that round. Averaging is the user's decision (2026-09-20): treat an unknown slot
 * as genuinely unknown rather than assuming a good or a bad one.
 *
 * The averaging could happen in either currency, and they do not give the same number
 * because the rank→value curve is convex:
 *
 *   • mean of VALUES, then invert the curve to a rank — the exact expected value, but it
 *     asserts that `DEFAULT_RANK_CURVE`'s value scale IS `PlayerValueSnapshot.value`'s.
 *     Both are FantasyCalc, so that is probably true; "probably" is the problem. A wrong
 *     scale here does not fail — it prices every pick trade confidently and wrongly, which
 *     is the one outcome `tradeGrading.ts` exists to prevent.
 *   • mean of RANKS — needs no scale claim at all. FantasyCalc ranks picks in the SAME
 *     `overallRank` sequence as players, so a pick's rank is already the interchange format
 *     this module is built on, and `sideMath` then converts it exactly as it converts every
 *     player's. The cost is second-order: the mean rank prices slightly differently from the
 *     mean value across the bucket span.
 *
 * The second is taken because its failure mode is a small known bias and the first's is a
 * silent wrong answer. `value` is still the mean of values — it is only ever DISPLAYED,
 * never summed, so it carries no scale risk.
 *
 * ⚠ A ROW WITH NO `overallRank` IS SKIPPED FOR RANK AND STILL COUNTED FOR VALUE. They are
 * different questions, and dropping a priced row from the display average because it lacks
 * a rank would hide a price we hold.
 */
export function pickPricerFrom(rows: readonly PickValueRow[]): PickPricer {
  const ranks = new Map<string, number[]>()
  const values = new Map<string, number[]>()
  for (const r of rows) {
    const parsed = parsePickRowName(r.name)
    if (!parsed) continue
    const key = `${parsed.season}:${parsed.round}`
    if (Number.isFinite(r.value)) {
      const v = values.get(key)
      if (v) v.push(r.value)
      else values.set(key, [r.value])
    }
    if (r.overallRank != null && Number.isFinite(r.overallRank) && r.overallRank >= 1) {
      const a = ranks.get(key)
      if (a) a.push(r.overallRank)
      else ranks.set(key, [r.overallRank])
    }
  }
  const mean = (xs: number[] | undefined) =>
    xs && xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : null

  return (season, round) => {
    const key = `${String(season).trim()}:${round}`
    const rank = mean(ranks.get(key))
    const value = mean(values.get(key))
    // A pick without a RANK cannot be graded, so it is not a price — see `gradeableSide`.
    if (rank == null) return null
    return { rank, value: value ?? 0 }
  }
}

/**
 * A trade's assets for GRADING — every asset carrying whatever rank the book holds.
 *
 * 🛑 PICKS NOW CARRY A RANK WHEN THE BOOK PRICES THEM, AND `price` IS WHAT DECIDES.
 * Omit it and picks enter unpriced, which is the pre-2026-09-20 behaviour and still the
 * honest answer for a caller that has not loaded pick rows: an unpriced asset withholds
 * the letter rather than counting as zero. `tradeGrading.ts` refuses to grade a partially
 * covered trade precisely so that a missing price cannot be silently read as worthless.
 *
 * ⚠ A PICK THE BOOK DOES NOT HOLD STAYS UNPRICED RATHER THAN FALLING BACK TO A MODEL.
 * This repo contains FIVE hand-built pick curves that disagree by up to 4.6x by the third
 * round (see `scripts/probe-pick-curve.ts`), so a fallback would not be a safety net — it
 * would be an arbitrary choice among five, printed with the same confidence as a real
 * market price and indistinguishable from one on screen.
 */
export function gradeableSide(
  playerIds: readonly string[],
  rankOf: (id: string) => number | null,
  picks: readonly TradeAsset[],
  price?: PickPricer,
): Array<{ id: string; rank: number | null; rawValue: number | null }> {
  const pickRank = (p: TradeAsset): number | null => {
    if (!price || !p.pickSeason || p.pickRound == null) return null
    return price(p.pickSeason, p.pickRound)?.rank ?? null
  }
  return [
    ...playerIds.map((id) => ({ id, rank: rankOf(id), rawValue: null })),
    ...picks.map((p) => ({ id: p.id, rank: pickRank(p), rawValue: null })),
  ]
}

/** One asset the book could not price, for `withheldTradeReason` to name. */
type UnpricedAsset = {
  kind: 'player' | 'pick'
  /** Display name where the caller has one. Absent is fine — the kind still carries the truth. */
  name?: string | null
}

/**
 * Why a trade carries no letter.
 *
 * 🛑 THIS USED TO INFER THE CAUSE FROM A COUNT, AND IT TOLD A MANAGER A FLAT LIE.
 * The old condition was `unpriced === pickCount` — if the number of unpriced assets happened
 * to equal the number of picks, it announced that the picks were the gap. It never checked
 * WHICH assets were unpriced, so one unpriced PLAYER beside one perfectly priced pick
 * satisfied it exactly.
 *
 * Measured on production 2026-09-20, on the trade that exposed it: "Last League Left" is a
 * dynasty superflex league, its 2027 4th is in the book at value 870 / rank 221, and the
 * asset with no price is DeMarvion Overshown — a linebacker, and FantasyCalc publishes no
 * defenders at any tier (344 of 344 traded IDP players carry zero rows). The card blamed the
 * pick. The pick was the one thing in that trade we could price.
 *
 * ⚠ IT WAS HARMLESS UNTIL PICKS BECAME PRICEABLE, WHICH IS WHY IT SHIPPED. While every pick
 * was unpriced by definition, "the unpriced count equals the pick count" was almost always
 * true BECAUSE of the picks, so the sentence was accidentally right. Storing pick prices made
 * the coincidence and the cause come apart, and a guess that had been right by luck started
 * being wrong with the same confidence.
 *
 * So the caller now passes WHAT it could not price. A name when it has one, the kind when it
 * does not — either beats a count, and neither can attribute the gap to the wrong asset.
 */
/** When the trade happened, against the season the prices describe. */
type WithheldContext = {
  /** The trade's own season, as stored. */
  tradeSeason?: number | null
  /** The season the market snapshot being priced against belongs to. */
  currentSeason?: number | null
}

export function withheldTradeReason(
  grade: Extract<TradeGrade, { graded: false }>,
  unpriced: readonly UnpricedAsset[] = [],
  context: WithheldContext = {},
): string {
  /* An empty side is a different fact from an unpriced one, and keeps its own wording. */
  if (grade.reason === 'NO_ASSETS') return describeNoSignal(grade)

  /*
   * 🛑 AN OLD TRADE IS NOT A COVERAGE GAP, AND CALLING IT ONE PROMISES A FIX THAT IS NOT COMING.
   * We hold ONE market — today's. `PlayerValueSnapshot` began accumulating on 2026-08-17, so
   * there is no 2019 board to price a 2019 trade against and there never will be.
   *
   * Measured on production 2026-09-20 — share of trades with every player priced, by season:
   * 2026 96.2% · 2025 93.6% · 2024 75.3% · 2023 62.1% · 2022 35.2% · 2021 20.1% ·
   * 2020 14.9% · 2019 9.4%. That is not a board-depth curve, it is players retiring, and the
   * names behind it are Andrew Luck, Drew Brees, Ben Roethlisberger, Cam Newton.
   *
   * ⚠ THE OLD WORDING WAS TRUE AND MISLEADING AT ONCE. "No market price on file for Drew Brees"
   * reads as patchy data a sync will fill, so a manager could wait for it forever. The cause is
   * that he is not in today's market, which is the only market there is.
   *
   * ⚠ PLAYERS ONLY, AND THE ASYMMETRY IS THE POINT. A pick keeps its own wording: a pick price
   * is not a snapshot of who was good in 2019 — "2028 2nd" means the same thing whenever it was
   * traded — so an unpriced pick in an old trade is a real gap in the book, not an artefact of
   * age, and blaming the calendar for it would be the same error in a new direction.
   */
  const { tradeSeason, currentSeason } = context
  const isPastSeason =
    typeof tradeSeason === 'number' &&
    typeof currentSeason === 'number' &&
    tradeSeason < currentSeason
  if (isPastSeason && unpriced.length > 0 && unpriced.every((u) => u.kind === 'player')) {
    const named = unpriced
      .map((u) => u.name)
      .filter((n): n is string => typeof n === 'string' && n.length > 0)
    const who =
      named.length === unpriced.length && named.length <= 2
        ? named.join(' or ')
        : `${unpriced.length} of its players`
    return `Not graded — this trade is from ${tradeSeason}, and we price against today's market, which no longer covers ${who}.`
  }

  if (unpriced.length > 0) {
    const names = unpriced.map((u) => u.name).filter((n): n is string => typeof n === 'string' && n.length > 0)

    /*
     * Naming them is the whole point, so do it whenever every unpriced asset has a name and
     * the list is short enough to read. Past that, fall to counts by kind rather than a
     * sentence nobody finishes.
     */
    if (names.length === unpriced.length && names.length <= 2) {
      return `Not graded — no market price on file for ${names.join(' or ')}.`
    }

    const players = unpriced.filter((u) => u.kind === 'player').length
    const picks = unpriced.length - players
    const parts: string[] = []
    if (players > 0) parts.push(`${players} player${players === 1 ? '' : 's'}`)
    if (picks > 0) parts.push(`${picks} draft pick${picks === 1 ? '' : 's'}`)
    return `Not graded — no market price on file for ${parts.join(' and ')} in this trade.`
  }

  /*
   * ⚠ "ASSETS", NOT "PLAYERS", AND SAID HERE RATHER THAN IN `describeNoSignal`.
   * `grade.total` counts picks now, so "6 players" would be a wrong noun bolted to a
   * right number.
   *
   * It is restated here because, when this was written, `lib/projections/tradeGrading.ts`
   * carried two decision-engine boundary violations (`gradeTrade`, `evaluateTrade`) and any
   * edit to that file failed CI. Both were deleted on 2026-09-26 — neither had a runtime
   * caller — so the wording could now be corrected at source in `describeNoSignal`.
   */
  if (grade.reason === 'PARTIAL_COVERAGE') {
    return `Not graded — only ${grade.covered} of ${grade.total} assets have values on file.`
  }
  if (grade.reason === 'NO_COVERAGE') {
    return 'Not graded — no values on file for anything in this trade.'
  }
  return describeNoSignal(grade)
}

/**
 * The order that decides which trade is "the latest one", shared by both trade screens.
 *
 * 🛑 IT IS `tradeDate`, AND IT USED TO BE `(season, week, …)` — WHICH IS HOW A JULY TRADE
 * OUTRANKED A SEPTEMBER ONE ON A LIVE SCREEN. Sleeper stamps a trade with the LEG it was
 * fetched under, and every offseason trade in a league lands on the same leg;
 * `persistLiveTrades` writes 0 outright for a provider that carries no week. So "highest
 * week wins" is not "most recent wins", and within one leg the tie fell to `historyId` —
 * a cuid, which is to say it fell to nothing. `tradeDate` is the platform's own `created`
 * timestamp and is the only column that answers the question being asked.
 *
 * ⚠ `nulls: 'last'` IS LOAD-BEARING. Postgres sorts NULLs FIRST under `DESC`, so a
 * historical row with no timestamp would take the "latest" slot outright.
 *
 * ⚠ AND THE TAIL IS DETERMINISM, NOT TIDINESS. The two mirrored copies of one trade tie
 * on `tradeDate` by definition; `historyId` decides which survives the collapse, and the
 * copies are INVERTED, so without it a card's two sides could swap between renders.
 */
export const LATEST_TRADE_ORDER = [
  { tradeDate: { sort: 'desc', nulls: 'last' } },
  { season: 'desc' },
  { week: 'desc' },
  { historyId: 'asc' },
] as const
