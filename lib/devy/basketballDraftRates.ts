/**
 * P(drafted | recruiting rank band, position) and the NBA draft slot given drafted, for college basketball —
 * the measured half of the NBA devy option (`contracts/cbbd/GAPS.md` B-02). Football's equivalent is
 * lib/devy/draftRates.generated.ts, written by scripts/devy-draft-rate-backfill.ts; this mirrors its shape.
 *
 * Here: the cell type, the bands, the minimum-n rule, the lookup, and the pure measurement and renderer that
 * scripts/basketball-devy-draft-rate-backfill.ts runs over STORED rows only. The numbers live in
 * lib/devy/basketballDraftRates.generated.ts, which is committed EMPTY until that script has real data.
 *
 * ── ⚠ WHY THE SLOT, NOT A VALUE ─────────────────────────────────────────────────────────────────────────
 * Football's E[value | drafted] is measured on the FantasyCalc NFL board, one fixed scale. The NBA grade has
 * no fixed scale: it is points over replacement under each league's own scoring (`playerDynastyValue`). So the
 * table stores WHERE drafted recruits went (the overall pick, counted), and the price is taken at grade time
 * as E[the league's own `pickDynastyValue` at that slot] — the same curve the league's picks and its ranked
 * prospects use (`nbaMeasuredProspectValue` in lib/decision-os/trade/sportDynastyValue.ts). A generated value
 * would be in no league's units.
 *
 * ── ⚠ NULL IS NOT ZERO ──────────────────────────────────────────────────────────────────────────────────
 * A missing or thin cell returns null and the deal withholds. An empty table therefore prices nobody, which is
 * the correct answer while nothing is measured.
 */
import type { BasketballPosition, StoredBasketballRecruitClass } from './cbbdRecruitsStore'
import type { StoredCbbdDraftHistory } from './cbbdDraftHistoryIngest'
import { BASKETBALL_DRAFT_RATES } from './basketballDraftRates.generated'

/** Recruiting national-rank bands, `[rankMin, rankMax)`. Fixed before measuring, so the data cannot pick them. */
export const RANK_BANDS: ReadonlyArray<readonly [number, number]> = [
  [1, 11],
  [11, 26],
  [26, 51],
  [51, 101],
  [101, 301],
]

/** Years after the class year a recruit may be drafted in: one-and-done (C+1) through a fifth year (C+5). */
export const OUTCOME_WINDOW_YEARS = [1, 2, 3, 4, 5] as const

/** A cell prices only with at least this many recruits behind P(drafted) — football's floor. */
export const BASKETBALL_MIN_RECRUITS = 50
/** ...and at least this many drafted behind the slot distribution, or E[value | drafted] rests on a handful. */
export const BASKETBALL_MIN_DRAFTED = 10

export type BasketballDraftRateCell = {
  position: BasketballPosition
  /** Inclusive lower and exclusive upper recruiting national rank. */
  rankMin: number
  rankMax: number
  /** Ranked recruits in this cell across every measured class. */
  recruits: number
  /** How many of them were drafted inside the outcome window. */
  drafted: number
  /** drafted / recruits. */
  rate: number
  /** Overall NBA pick of each drafted recruit, counted. Sums to `drafted`. */
  slots: Array<{ overall: number; count: number }>
  /**
   * How many were drafted in each draft of the window: index 0 is the first draft after high school (C+1),
   * index 4 the fifth (C+5). Sums to `drafted`. It is what lets a player who has already been through some of
   * those drafts be priced on the rest (`remainingDraftWindow`). Absent on a table measured before then (2026-12-21).
   */
  byDraftOffset?: number[]
}

/**
 * Pure: a recruit of this cell who is still in college with `draftsPassed` drafts of his window behind him.
 * Of the recruits not drafted in those drafts (`atRisk`), `drafted` went in a later one; `byOffset` says which.
 * `draftsPassed` 0 is a freshman before his first draft, and returns the whole cell.
 *
 * Null when the cell carries no per-draft counts, the window is over, or either count is under its floor: the
 * same minimum-n rule as the cell itself, applied to the part of it that is still ahead of him.
 */
export function remainingDraftWindow(cell: BasketballDraftRateCell, draftsPassed: number): {
  atRisk: number
  drafted: number
  rate: number
  /** [drafts after high school (1-5), count], only the drafts still ahead. */
  byOffset: Array<[number, number]>
} | null {
  const counts = cell.byDraftOffset
  const window = OUTCOME_WINDOW_YEARS.length
  if (!counts || counts.length !== window || !Number.isInteger(draftsPassed) || draftsPassed < 0 || draftsPassed >= window) return null
  if (counts.reduce((a, n) => a + n, 0) !== cell.drafted) return null
  const gone = counts.slice(0, draftsPassed).reduce((a, n) => a + n, 0)
  const atRisk = cell.recruits - gone
  const drafted = cell.drafted - gone
  if (atRisk < BASKETBALL_MIN_RECRUITS || drafted < BASKETBALL_MIN_DRAFTED) return null
  const byOffset: Array<[number, number]> = []
  for (let i = draftsPassed; i < window; i++) if (counts[i]! > 0) byOffset.push([OUTCOME_WINDOW_YEARS[i]!, counts[i]!])
  return { atRisk, drafted, rate: drafted / atRisk, byOffset }
}

export type BasketballDraftRateProvenance = {
  /** False until a completed measurement replaced the empty placeholder. */
  measured: boolean
  status: string
  recruitClasses: number[]
  draftYears: number[]
  outcomeWindowYears: number[]
  totalRecruits: number
  totalDrafted: number
  /** How well the recruit -> pick join landed. Null when nothing was measured. */
  join: { collegePicksInWindow: number; matchedToRecruit: number; matchRate: number } | null
  /** The id link, checked on drafts whose whole feeder window is stored (`recruitLinkCheck`). This is what `--min-join` gates. */
  link?: { draftYears: number[]; collegePicksInWindow: number; matchedToRecruit: number; matchRate: number } | null
  /** Classes left out because too few of their drafts' college picks carry an athlete id (GAPS B-06). Absent on tables measured before the guard. */
  excludedClasses?: Array<{ classYear: number; windowIdShare: number; reason: string }>
  /** The window id share a class had to reach to be measured. */
  minWindowIdShare?: number
}

/**
 * The measured cell for a prospect, or null when there is none or it is too thin. `table` is injectable for
 * tests only; production reads the generated file.
 */
export function basketballDraftRateFor(
  position: string | null | undefined,
  nationalRank: number | null | undefined,
  table: readonly BasketballDraftRateCell[] = BASKETBALL_DRAFT_RATES,
  minRecruits = BASKETBALL_MIN_RECRUITS,
  minDrafted = BASKETBALL_MIN_DRAFTED,
): BasketballDraftRateCell | null {
  const pos = String(position ?? '').trim().toUpperCase()
  if (nationalRank == null || !Number.isInteger(nationalRank) || nationalRank < 1) return null
  const hit = table.find((c) => c.position === pos && nationalRank >= c.rankMin && nationalRank < c.rankMax)
  if (!hit || hit.recruits < minRecruits || hit.drafted < minDrafted) return null
  return hit
}

export class BasketballMeasurementAbort extends Error {}

/**
 * The share of a class's draft window that must carry an athlete id for the class to be measured.
 *
 * `/draft/picks` returns no `athleteId` for most college picks before 2018 (contracts/cbbd GAPS B-06), and a pick
 * with no id can never be matched to a recruit: he counts as undrafted. Measured 2026-12-21, classes 2009-2013
 * read 0 of 25 top-25 recruits drafted. 0.95 keeps 2017 (98%) and later and drops 2016 (92%) and earlier.
 */
export const MIN_WINDOW_ID_SHARE = 0.95

/**
 * Pure: does the athlete id actually link picks to recruits? Asked only of drafts whose WHOLE feeder window is
 * stored: a draft in year Y draws on classes Y-5..Y-1, so a pick from a class that is not stored is not a broken
 * link, it is a class nobody fetched. Counting those as misses is what made the old check read 49% the moment
 * the measured classes were narrowed to 2017-2021 (GAPS B-06).
 *
 * `classes` is EVERY stored class, not only the measured ones. Returns null when no draft qualifies.
 */
export function recruitLinkCheck(args: {
  classes: ReadonlyMap<number, StoredBasketballRecruitClass>
  drafts: ReadonlyMap<number, StoredCbbdDraftHistory>
  draftYears: readonly number[]
}): { draftYears: number[]; collegePicksInWindow: number; matchedToRecruit: number; matchRate: number } | null {
  const recruitIds = new Set<number>()
  for (const c of args.classes.values()) for (const r of c.recruits) if (r.athleteId != null) recruitIds.add(r.athleteId)
  const fed = [...args.draftYears].sort((a, b) => a - b).filter((y) =>
    OUTCOME_WINDOW_YEARS.every((d) => (args.classes.get(y - d)?.recruits.some((r) => r.athleteId != null)) === true),
  )
  if (fed.length === 0) return null
  let collegePicksInWindow = 0
  let matchedToRecruit = 0
  for (const y of fed) {
    for (const p of args.drafts.get(y)?.picks ?? []) {
      if (!p.college || p.athleteId == null) continue
      collegePicksInWindow++
      if (recruitIds.has(p.athleteId)) matchedToRecruit++
    }
  }
  return { draftYears: fed, collegePicksInWindow, matchedToRecruit, matchRate: Number((matchedToRecruit / Math.max(1, collegePicksInWindow)).toFixed(4)) }
}

export type ClassIdCoverage = {
  classYear: number
  /** College picks across the class's five drafts, and how many carry an athlete id. */
  collegePicks: number
  withAthleteId: number
  windowIdShare: number
  /** Recruits in the class that carry an athlete id. */
  recruitsWithId: number
  /** Null when the class may be measured; otherwise why it is left out. */
  excluded: string | null
}

/**
 * Pure: for each stored class, can its drafted recruits be counted? A class is left out when a draft in its
 * window is not stored, when the share of that window's college picks carrying an athlete id is under
 * `minShare`, or when none of its own recruits carries an id (the 2012 class). Leaving a class out is the
 * honest result: including it would lower every rate without saying so, and the join check cannot see it
 * because a pick with no id is in neither its numerator nor its denominator.
 */
export function classIdCoverage(args: {
  classes: ReadonlyMap<number, StoredBasketballRecruitClass>
  drafts: ReadonlyMap<number, StoredCbbdDraftHistory>
  minShare?: number
}): ClassIdCoverage[] {
  const minShare = args.minShare ?? MIN_WINDOW_ID_SHARE
  const out: ClassIdCoverage[] = []
  for (const classYear of [...args.classes.keys()].sort((a, b) => a - b)) {
    let collegePicks = 0
    let withAthleteId = 0
    let missingDraft: number | null = null
    for (const d of OUTCOME_WINDOW_YEARS) {
      const row = args.drafts.get(classYear + d)
      if (!row || row.picks.length === 0) {
        missingDraft = missingDraft ?? classYear + d
        continue
      }
      for (const p of row.picks) {
        if (!p.college) continue
        collegePicks++
        if (p.athleteId != null) withAthleteId++
      }
    }
    const windowIdShare = collegePicks === 0 ? 0 : Number((withAthleteId / collegePicks).toFixed(4))
    const recruitsWithId = args.classes.get(classYear)!.recruits.filter((r) => r.athleteId != null).length
    let excluded: string | null = null
    if (missingDraft != null) excluded = `the ${missingDraft} draft is not stored`
    else if (recruitsWithId === 0) excluded = 'no recruit in the class carries an athlete id'
    else if (windowIdShare < minShare) excluded = `only ${(windowIdShare * 100).toFixed(0)}% of its drafts' college picks carry an athlete id (needs ${(minShare * 100).toFixed(0)}%)`
    out.push({ classYear, collegePicks, withAthleteId, windowIdShare, recruitsWithId, excluded })
  }
  return out
}

/**
 * Pure: stored recruit classes + stored draft history -> cells. Aborts rather than measuring a class whose
 * outcome window is not fully stored: a missing draft year would read as "fewer were drafted", invisibly.
 */
export function measureBasketballDraftRates(args: {
  classes: ReadonlyMap<number, StoredBasketballRecruitClass>
  drafts: ReadonlyMap<number, StoredCbbdDraftHistory>
}): { cells: BasketballDraftRateCell[]; provenance: BasketballDraftRateProvenance } {
  const classYears = [...args.classes.keys()].sort((a, b) => a - b)
  if (classYears.length === 0) throw new BasketballMeasurementAbort('no stored recruiting classes (cbbd:recruits:v1:*) — see contracts/cbbd GAPS B-04')
  const draftYears = new Set<number>()
  for (const c of classYears) {
    for (const d of OUTCOME_WINDOW_YEARS) {
      const y = c + d
      const row = args.drafts.get(y)
      if (!row || row.picks.length === 0) {
        throw new BasketballMeasurementAbort(`recruit class ${c} needs the ${y} draft, which is not stored (cbbd:draft-history:v1:${y})`)
      }
      draftYears.add(y)
    }
  }

  type Acc = { recruits: number; drafted: number; slots: Map<number, number>; byOffset: number[] }
  const cells = new Map<string, Acc>()
  let totalRecruits = 0
  let totalDrafted = 0
  const recruitIds = new Set<number>()

  for (const c of classYears) {
    // Earliest pick per athlete inside this class's window.
    const pickByAthlete = new Map<number, { overall: number; offsetIndex: number }>()
    OUTCOME_WINDOW_YEARS.forEach((d, offsetIndex) => {
      for (const p of args.drafts.get(c + d)!.picks) {
        if (!p.college || p.athleteId == null || pickByAthlete.has(p.athleteId)) continue
        pickByAthlete.set(p.athleteId, { overall: p.overall, offsetIndex })
      }
    })
    for (const r of args.classes.get(c)!.recruits) {
      if (r.athleteId != null) recruitIds.add(r.athleteId)
      if (r.position == null || r.nationalRank == null) continue
      const band = RANK_BANDS.find(([lo, hi]) => r.nationalRank! >= lo && r.nationalRank! < hi)
      if (!band) continue
      const key = `${r.position}|${band[0]}`
      const acc = cells.get(key) ?? { recruits: 0, drafted: 0, slots: new Map<number, number>(), byOffset: OUTCOME_WINDOW_YEARS.map(() => 0) }
      acc.recruits++
      totalRecruits++
      const picked = r.athleteId != null ? pickByAthlete.get(r.athleteId) : undefined
      if (picked) {
        acc.drafted++
        totalDrafted++
        acc.slots.set(picked.overall, (acc.slots.get(picked.overall) ?? 0) + 1)
        acc.byOffset[picked.offsetIndex]!++
      }
      cells.set(key, acc)
    }
  }

  // Join check: of the college picks with an athlete id in the measured draft years, how many are a stored recruit.
  let collegePicksInWindow = 0
  let matchedToRecruit = 0
  for (const y of draftYears) {
    for (const p of args.drafts.get(y)!.picks) {
      if (!p.college || p.athleteId == null) continue
      collegePicksInWindow++
      if (recruitIds.has(p.athleteId)) matchedToRecruit++
    }
  }

  const out: BasketballDraftRateCell[] = []
  for (const position of ['G', 'F', 'C'] as const) {
    for (const [rankMin, rankMax] of RANK_BANDS) {
      const acc = cells.get(`${position}|${rankMin}`)
      if (!acc) continue
      out.push({
        position, rankMin, rankMax, recruits: acc.recruits, drafted: acc.drafted,
        rate: Number((acc.drafted / acc.recruits).toFixed(6)),
        slots: [...acc.slots.entries()].sort((a, b) => a[0] - b[0]).map(([overall, count]) => ({ overall, count })),
        byDraftOffset: acc.byOffset,
      })
    }
  }
  return {
    cells: out,
    provenance: {
      measured: true,
      status: 'measured',
      recruitClasses: classYears,
      draftYears: [...draftYears].sort((a, b) => a - b),
      outcomeWindowYears: [...OUTCOME_WINDOW_YEARS],
      totalRecruits,
      totalDrafted,
      join: { collegePicksInWindow, matchedToRecruit, matchRate: Number((matchedToRecruit / Math.max(1, collegePicksInWindow)).toFixed(4)) },
    },
  }
}

export const EMPTY_PROVENANCE: BasketballDraftRateProvenance = {
  measured: false,
  status: 'NOT MEASURED: no basketball recruiting rows or NBA draft history are stored yet. Run the owner steps in contracts/cbbd/GAPS.md B-05, then scripts/basketball-devy-draft-rate-backfill.ts.',
  recruitClasses: [],
  draftYears: [],
  outcomeWindowYears: [...OUTCOME_WINDOW_YEARS],
  totalRecruits: 0,
  totalDrafted: 0,
  join: null,
}

/** The generated file's full text. `null` renders the committed EMPTY state. */
export function renderBasketballDraftRatesFile(measured: { cells: BasketballDraftRateCell[]; provenance: BasketballDraftRateProvenance } | null): string {
  const provenance = measured?.provenance ?? EMPTY_PROVENANCE
  const cells = measured?.cells ?? []
  const link = provenance.link
  const left = provenance.excludedClasses ?? []
  const measuredHeader = [
    ` * Measured from stored CBBD recruiting classes ${provenance.recruitClasses.join(', ')}`,
    ` * against stored NBA drafts ${provenance.draftYears.join(', ')}.`,
    link
      ? ` * Athlete-id link: ${link.matchedToRecruit} of ${link.collegePicksInWindow} college picks in drafts ${link.draftYears.join(', ')} matched a stored recruit (${(link.matchRate * 100).toFixed(1)}%).`
      : ` * Recruit -> pick join: ${provenance.join?.matchedToRecruit ?? 0} of ${provenance.join?.collegePicksInWindow ?? 0} college picks matched a stored recruit (${((provenance.join?.matchRate ?? 0) * 100).toFixed(1)}%).`,
    ...(left.length
      ? [` * Classes left out, because their drafts lack athlete ids (contracts/cbbd GAPS B-06): ${left.map((c) => c.classYear).join(', ')}.`]
      : []),
  ].join('\n')
  const header = measured
    ? measuredHeader
    : ` * 🛑 EMPTY ON PURPOSE — NOT MEASURED. No basketball recruiting rows are stored and no rate has been\n * measured, so every lookup returns null and every earlier-class NBA prospect withholds. Do not fill this by\n * hand. Run the steps in contracts/cbbd/GAPS.md B-05, then scripts/basketball-devy-draft-rate-backfill.ts.`
  return `/**
 * GENERATED by scripts/basketball-devy-draft-rate-backfill.ts — do not edit by hand.
 *
 * P(drafted in the NBA draft | recruiting national-rank band, position) for a college basketball recruit, and
 * the overall pick of each one drafted. Lookup and min-n rule: lib/devy/basketballDraftRates.ts.
 *
${header}
 *
 * ⚠ THIS IS "DRAFTED", NOT "FANTASY RELEVANT", and sample sizes are part of the data.
 */
import type { BasketballDraftRateCell, BasketballDraftRateProvenance } from './basketballDraftRates'

export const BASKETBALL_DRAFT_RATE_PROVENANCE: BasketballDraftRateProvenance = ${JSON.stringify(provenance, null, 2)}

export const BASKETBALL_DRAFT_RATES: BasketballDraftRateCell[] = ${JSON.stringify(cells, null, 2)}
`
}
