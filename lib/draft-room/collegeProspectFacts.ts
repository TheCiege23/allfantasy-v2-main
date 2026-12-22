/**
 * What a devy board shows about a college prospect, so the list explains its own order: his class, his national
 * recruiting rank, and (college basketball) the measured chance he is picked in the NBA drafts he has left.
 *
 * The board is ordered by that chance first and rank second (lib/draft-room/adp-ordering.ts). Before these were
 * shown, the list was a column of dashes and nothing on screen said why one name was above another.
 *
 * Pure and framework-free: the desktop table, the phone card and their tests all read it.
 */

export type CollegeProspectFactSource = {
  classYearLabel?: string | null
  recruitingRank?: number | null
  draftOutlookPct?: number | null
  draftOutlookFloor?: boolean | null
}

const positive = (v: number | null | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null)

/** True when the row has anything to show. */
export function hasCollegeProspectFacts(p: CollegeProspectFactSource): boolean {
  return positive(p.recruitingRank) != null || positive(p.draftOutlookPct) != null
}

/**
 * "19%", or "19%+" when the figure is a lower rank group's and he is at least that likely. Under one percent
 * reads "<1%", never a rounded "0%" that would say he cannot be drafted. Null when there is no figure.
 */
export function formatNbaDraftChance(pct: number | null | undefined, floor?: boolean | null): string | null {
  const value = positive(pct)
  if (value == null) return null
  if (value < 1) return floor ? '<1%+' : '<1%'
  return `${Math.round(value)}%${floor ? '+' : ''}`
}

/** The sentence behind the figure, for a tooltip and for screen readers. */
export function nbaDraftChanceTitle(name: string, pct: number | null | undefined, floor?: boolean | null): string {
  const shown = formatNbaDraftChance(pct, floor)
  const who = name.trim() || 'This player'
  if (shown == null) return `${who}: no measured NBA draft chance. Unranked recruits and this season's freshmen have none yet.`
  if (floor) {
    return `${who}: at least a ${shown.replace('+', '')} chance of being picked in the NBA drafts he has left. Too few recruits ranked this high stay in college to measure, so this is the figure for the next rank group down.`
  }
  return `${who}: about a ${shown} chance of being picked in the NBA drafts he has left, measured from recruits of his rank and class since 2017.`
}

/** "#12", or null when he was not a ranked recruit. */
export function formatRecruitRank(rank: number | null | undefined): string | null {
  const value = positive(rank)
  return value == null ? null : `#${Math.round(value)}`
}

/** The phone card's facts, in reading order. The class year is printed by the card itself. */
export function collegeProspectFactLabels(p: CollegeProspectFactSource): string[] {
  const out: string[] = []
  const rank = formatRecruitRank(p.recruitingRank)
  if (rank) out.push(`${rank} recruit`)
  const chance = formatNbaDraftChance(p.draftOutlookPct, p.draftOutlookFloor)
  if (chance) out.push(`${chance} NBA draft chance`)
  return out
}

/**
 * True for a college basketball board in an NBA league: every player on it is a college prospect.
 *
 * College players are listed G, F or C, so the NBA position filters (PG, SG, SF, PF) can never match one: four
 * of the five read 0/0 through a whole college draft. On this board the filters are college basketball's. A
 * mixed board (pros and prospects in one draft) keeps the NBA filters, and an empty one is not yet known.
 */
export function isCollegeBasketballBoard(
  sport: string | null | undefined,
  players: ReadonlyArray<{ isDevy?: boolean | null; poolType?: string | null }>,
): boolean {
  return String(sport ?? '').toUpperCase() === 'NBA' && players.length > 0 && players.every((p) => p.isDevy === true || p.poolType === 'college')
}

const CLASS_ORDER: Record<string, number> = { freshman: 1, sophomore: 2, junior: 3, senior: 4 }

/** Sort value for the CLASS column: 1 for a freshman to 4 for a senior, null when the roster does not say. */
export function collegeClassSortValue(label: string | null | undefined): number | null {
  return CLASS_ORDER[String(label ?? '').trim().toLowerCase()] ?? null
}
