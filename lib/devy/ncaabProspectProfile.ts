import type { PrismaClient } from '@prisma/client'
import { OUTCOME_WINDOW_YEARS, RANK_BANDS, remainingDraftWindow, type BasketballDraftRateCell } from '@/lib/devy/basketballDraftRates'
import { BASKETBALL_DRAFT_RATES } from '@/lib/devy/basketballDraftRates.generated'
import { ESPN_NCAAB_DEVY_ID_PREFIX } from '@/lib/devy/ncaabRosterEvidence'
import { loadNbaProspectRecruiting } from '@/lib/devy/nbaProspectRecruiting'
import { currentNcaabSeasonYear, readEspnNcaabClassYears } from '@/lib/espn/ncaabRosterSnapshot'

/**
 * Class year, recruiting rank and draft outlook on college basketball prospects (`DevyPlayer`, sport NCAAB,
 * source `espn_ncaab_roster`). Before this every one of those columns was empty on all 5,545 rows, so a devy
 * draft board had nothing to show or order by.
 *
 * READS STORED ROWS ONLY. No provider is called here:
 *
 *   classYear, classYearLabel   the ESPN roster snapshot for this season (`readEspnNcaabClassYears`): 1-4
 *   draftEligibleYear           this season's NBA draft. Every player on a college roster is eligible for it
 *                               (one year out of high school), so it is the same year for all of them.
 *   recruitingRanking           his national rank as a recruit (`cbbd:recruits:v1:*`), found by id through the
 *                               stored athlete link (`loadNbaProspectRecruiting`). Never by name.
 *   draftProjectionScore        0-100: the measured chance he is drafted in the drafts of his five-draft window
 *                               still ahead of him (`ncaabDraftOutlook`). Null when it cannot be measured.
 *   devyValue                   0-1000: that chance times how high drafted recruits like him went. An ordering
 *                               index for prospect lists, NOT a trade price. Trades are priced in league units
 *                               by `nbaMeasuredProspectValue`. 0 when there is no outlook.
 *
 * ⚠ ONLY ROWS THIS SOURCE OWNS ARE WRITTEN, and only when a value changed. A row with no class evidence keeps
 * the class it has; rank, outlook and value are set to "none" when the evidence is gone, so a stale rank never
 * outlives the link it came from.
 *
 * ⚠ THIS SEASON'S FRESHMEN HAVE NO RANK YET (2026-12-21): CBBD has given class 2026 no athlete ids, so none can
 * be linked (`contracts/cbbd/GAPS.md` B-07). They get a class year and nothing else. The class is asked for again
 * every week (`lib/devy/cbbdRecruitingRefresh.ts`), and their ranks appear here on the tick after CBBD adds the ids.
 */

const SOURCE = 'espn_ncaab_roster'
const CLASS_LABELS: Record<number, string> = { 1: 'Freshman', 2: 'Sophomore', 3: 'Junior', 4: 'Senior' }

export type NcaabDraftOutlook = {
  /** Chance of being drafted in the drafts still ahead, 0-1. */
  pDrafted: number
  /** Recruits like him still undrafted at this point, and how many of them were later drafted. */
  atRisk: number
  drafted: number
  /** Mean of (61 - overall pick) / 60 over the cell's drafted recruits: 1 is first overall, near 0 is last. */
  slotWeight: number
  /** `position`: his own position's cell. `band`: his rank band over every position, used when his own is too thin. */
  basis: 'position' | 'band'
}

function slotWeightOf(cell: BasketballDraftRateCell): number {
  let weighted = 0
  let counted = 0
  for (const { overall, count } of cell.slots) {
    weighted += Math.max(1, 61 - overall) / 60 * count
    counted += count
  }
  return counted === 0 ? 0 : weighted / counted
}

/** One cell for a rank band over every position: recruits, drafted, slots and per-draft counts summed. Null when no position has the band. */
function bandCell(rankMin: number, table: readonly BasketballDraftRateCell[]): BasketballDraftRateCell | null {
  const cells = table.filter((c) => c.rankMin === rankMin)
  if (cells.length === 0 || cells.some((c) => !c.byDraftOffset || c.byDraftOffset.length !== OUTCOME_WINDOW_YEARS.length)) return null
  const slots = new Map<number, number>()
  for (const c of cells) for (const s of c.slots) slots.set(s.overall, (slots.get(s.overall) ?? 0) + s.count)
  const recruits = cells.reduce((a, c) => a + c.recruits, 0)
  const drafted = cells.reduce((a, c) => a + c.drafted, 0)
  return {
    position: cells[0]!.position, rankMin, rankMax: cells[0]!.rankMax, recruits, drafted, rate: recruits ? drafted / recruits : 0,
    slots: [...slots].sort((a, b) => a[0] - b[0]).map(([overall, count]) => ({ overall, count })),
    byDraftOffset: OUTCOME_WINDOW_YEARS.map((_, i) => cells.reduce((a, c) => a + c.byDraftOffset![i]!, 0)),
  }
}

/**
 * Pure: the measured draft outlook for a recruit still in college. His own position's cell when what is left of
 * it reaches the minimum n (50 still undrafted, 10 later drafted); otherwise his rank band over every position,
 * under the same minimum; otherwise null. Nothing is extrapolated past the table.
 */
export function ncaabDraftOutlook(args: {
  position: string | null
  nationalRank: number | null
  /** High-school class year. */
  classYear: number | null
  nextDraftYear: number
  table?: readonly BasketballDraftRateCell[]
}): NcaabDraftOutlook | null {
  const table = args.table ?? BASKETBALL_DRAFT_RATES
  const { nationalRank, classYear } = args
  if (nationalRank == null || classYear == null || !Number.isInteger(classYear)) return null
  const band = RANK_BANDS.find(([lo, hi]) => nationalRank >= lo && nationalRank < hi)
  if (!band) return null
  return outlookAt(args.position, band[0], args.nextDraftYear - classYear - 1, table)
}

/** One rank band at one point of the window: his own position's cell, else the band over every position, else null. */
function outlookAt(position: string | null, rankMin: number, draftsPassed: number, table: readonly BasketballDraftRateCell[]): NcaabDraftOutlook | null {
  const own = table.find((c) => c.position === position && c.rankMin === rankMin)
  const ownLeft = own ? remainingDraftWindow(own, draftsPassed) : null
  if (own && ownLeft) return { pDrafted: ownLeft.rate, atRisk: ownLeft.atRisk, drafted: ownLeft.drafted, slotWeight: slotWeightOf(own), basis: 'position' }
  const pooled = bandCell(rankMin, table)
  const pooledLeft = pooled ? remainingDraftWindow(pooled, draftsPassed) : null
  if (pooled && pooledLeft) return { pDrafted: pooledLeft.rate, atRisk: pooledLeft.atRisk, drafted: pooledLeft.drafted, slotWeight: slotWeightOf(pooled), basis: 'band' }
  return null
}

export type NcaabBoardOutlook = {
  /** 0-100, the chance he is drafted in the drafts he has left. A devy board lists the higher figure first. */
  pct: number
  /** True when his own rank band is too thin to measure, and this is a lower band's figure: he is at least this likely. */
  floor: boolean
}

/**
 * Pure: the figure a devy draft board orders a college basketball prospect by, from his stored row.
 *
 * His stored outlook (`draftProjectionScore`) when he has one. It is why a board ordered by recruiting rank alone
 * was wrong: rank is per class, so a top-ten recruit of four years ago, still in college after three drafts
 * passed him by, was listed above this year's 30th-ranked sophomore.
 *
 * 🛑 BUT THE BEST RECRUITS HAVE NO STORED OUTLOOK, AND "OUTLOOK FIRST" ALONE WOULD LIST THEM LAST. A top-25
 * recruit still in college is rare (most were drafted), so his cell never reaches the minimum n. Production,
 * 2026-12-22: all 38 top-25 recruits on the board had none, against 552 lower-ranked prospects who did. So a
 * ranked prospect with no outlook takes the BEST MEASURED FIGURE OF A LOWER RANK BAND at the same point of the
 * window, marked `floor`. The one assumption: a better-ranked recruit of the same age is at least as likely to be
 * drafted as a worse-ranked one. Nothing is extrapolated past a measured cell, and the board breaks the tie with
 * the lower-ranked recruits he is level with by recruiting rank, so he is listed ahead of them.
 *
 * ⚠ `collegeYear` (1-4, from the roster) stands in for the drafts that have passed him: year - 1. That is exact
 * for a player who never redshirted and one draft generous for one who did. It is read only for the floor; a
 * stored outlook was measured from his real high-school class.
 */
export function ncaabBoardOutlook(args: {
  position: string | null
  recruitingRanking: number | null
  collegeYear: number | null
  draftProjectionScore: number | null
  table?: readonly BasketballDraftRateCell[]
}): NcaabBoardOutlook | null {
  const stored = args.draftProjectionScore
  if (typeof stored === 'number' && Number.isFinite(stored) && stored > 0) return { pct: stored, floor: false }
  const rank = args.recruitingRanking
  const year = args.collegeYear
  if (rank == null || year == null || !Number.isInteger(year) || year < 1) return null
  const bandIndex = RANK_BANDS.findIndex(([lo, hi]) => rank >= lo && rank < hi)
  if (bandIndex < 0) return null
  const table = args.table ?? BASKETBALL_DRAFT_RATES
  let best: number | null = null
  for (const [rankMin] of RANK_BANDS.slice(bandIndex + 1)) {
    const lower = outlookAt(args.position, rankMin, year - 1, table)
    if (lower && (best == null || lower.pDrafted > best)) best = lower.pDrafted
  }
  return best == null ? null : { pct: Math.round(best * 1000) / 10, floor: true }
}

export type NcaabProspectProfile = {
  classYear: number | null
  classYearLabel: string | null
  draftEligibleYear: number
  recruitingRanking: number | null
  draftProjectionScore: number | null
  devyValue: number
}

/** Pure: what one prospect's row should hold. `collegeYear` is 1-4 from the roster, or null when ESPN does not say. */
export function ncaabProspectProfile(args: {
  collegeYear: number | null
  recruit: { position: string | null; nationalRank: number | null; classYear?: number | null } | null
  seasonYear: number
  table?: readonly BasketballDraftRateCell[]
}): NcaabProspectProfile {
  const outlook = args.recruit
    ? ncaabDraftOutlook({ position: args.recruit.position, nationalRank: args.recruit.nationalRank, classYear: args.recruit.classYear ?? null, nextDraftYear: args.seasonYear, table: args.table })
    : null
  const collegeYear = args.collegeYear != null && CLASS_LABELS[args.collegeYear] ? args.collegeYear : null
  return {
    classYear: collegeYear,
    classYearLabel: collegeYear ? CLASS_LABELS[collegeYear]! : null,
    draftEligibleYear: args.seasonYear,
    recruitingRanking: args.recruit?.nationalRank ?? null,
    draftProjectionScore: outlook ? Math.round(outlook.pDrafted * 1000) / 10 : null,
    devyValue: outlook ? Math.round(1000 * outlook.pDrafted * outlook.slotWeight) : 0,
  }
}

type Db = Pick<PrismaClient, 'sportsDataCache' | 'devyPlayer'>

export type NcaabProfileRefresh = {
  rows: number
  withClassYear: number
  ranked: number
  withOutlook: number
  /** Rows whose stored values differ from what they should be. */
  changed: number
  written: number
  /** True when every changed row was written (or it was a dry run with nothing to write). */
  complete: boolean
}

/**
 * Bring every NCAAB prospect row this source owns up to date. Idempotent: a second run writes nothing. Bounded
 * by `deadlineAt`; a run that stops early is finished by the next one, since only changed rows are written.
 * Rows that should hold the same values are written in one statement.
 */
export async function refreshNcaabProspectProfiles(db: Db, input: { now: Date; deadlineAt?: number; dryRun?: boolean; table?: readonly BasketballDraftRateCell[] }): Promise<NcaabProfileRefresh> {
  const seasonYear = currentNcaabSeasonYear(input.now)
  const [rows, collegeYears, recruiting] = await Promise.all([
    db.devyPlayer.findMany({
      where: { sport: 'NCAAB', source: SOURCE },
      select: { id: true, classYear: true, classYearLabel: true, draftEligibleYear: true, recruitingRanking: true, draftProjectionScore: true, devyValue: true },
    }),
    readEspnNcaabClassYears(db, seasonYear, input.now),
    loadNbaProspectRecruiting({ nextDraftYear: seasonYear, now: input.now, db: db as never }),
  ])

  const groups = new Map<string, { data: NcaabProspectProfile; ids: string[] }>()
  let withClassYear = 0
  let ranked = 0
  let withOutlook = 0
  let changed = 0
  for (const row of rows) {
    const espnId = row.id.startsWith(ESPN_NCAAB_DEVY_ID_PREFIX) ? row.id.slice(ESPN_NCAAB_DEVY_ID_PREFIX.length) : ''
    const want = ncaabProspectProfile({ collegeYear: collegeYears.get(espnId) ?? null, recruit: recruiting.get(row.id) ?? null, seasonYear, table: input.table })
    // No class evidence this run: keep the class the row has rather than blanking it.
    if (want.classYear == null) {
      want.classYear = row.classYear
      want.classYearLabel = row.classYearLabel
    }
    if (want.classYear != null) withClassYear++
    if (want.recruitingRanking != null) ranked++
    if (want.draftProjectionScore != null) withOutlook++
    const same =
      row.classYear === want.classYear && row.classYearLabel === want.classYearLabel && row.draftEligibleYear === want.draftEligibleYear &&
      row.recruitingRanking === want.recruitingRanking && row.draftProjectionScore === want.draftProjectionScore && row.devyValue === want.devyValue
    if (same) continue
    changed++
    const key = JSON.stringify(want)
    const group = groups.get(key) ?? { data: want, ids: [] }
    group.ids.push(row.id)
    groups.set(key, group)
  }

  let written = 0
  let complete = true
  if (!input.dryRun) {
    for (const { data, ids } of groups.values()) {
      if (input.deadlineAt && Date.now() >= input.deadlineAt) {
        complete = false
        break
      }
      const result = await db.devyPlayer.updateMany({ where: { id: { in: ids }, sport: 'NCAAB', source: SOURCE }, data })
      written += result.count
    }
  } else {
    complete = changed === 0
  }
  return { rows: rows.length, withClassYear, ranked, withOutlook, changed, written, complete }
}
