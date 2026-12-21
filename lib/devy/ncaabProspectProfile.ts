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
 * be linked (`contracts/cbbd/GAPS.md` B-07). They get a class year and nothing else.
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
  const draftsPassed = args.nextDraftYear - classYear - 1
  const own = table.find((c) => c.position === args.position && c.rankMin === band[0])
  const ownLeft = own ? remainingDraftWindow(own, draftsPassed) : null
  if (own && ownLeft) return { pDrafted: ownLeft.rate, atRisk: ownLeft.atRisk, drafted: ownLeft.drafted, slotWeight: slotWeightOf(own), basis: 'position' }
  const pooled = bandCell(band[0], table)
  const pooledLeft = pooled ? remainingDraftWindow(pooled, draftsPassed) : null
  if (pooled && pooledLeft) return { pDrafted: pooledLeft.rate, atRisk: pooledLeft.atRisk, drafted: pooledLeft.drafted, slotWeight: slotWeightOf(pooled), basis: 'band' }
  return null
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
