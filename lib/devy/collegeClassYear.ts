/**
 * What year of college a football player is in, and the next NFL draft he can enter. PURE.
 *
 * 🛑 EVERY COLLEGE PLAYER ON FILE WAS A FRESHMAN (measured in production 2026-12-22: 1,755 of 1,773 skill players had
 * `classYear` 1 and `draftEligibleYear` 2029, Arch Manning and Jeremiah Smith among them). CFBD's roster feed says
 * `year: 1` for almost everyone this season, and the import believed it. So the trade grade, the Devy tab and the C2C
 * draft board all read a junior a few months from the NFL as three years away, at 30% of his value.
 *
 * His recruiting class does not move, and we already store it. Checked against 16 players whose class is known, all 15
 * found were exactly right. So the class comes from there, and the roster feed is used only when it is believable:
 *
 *   class year    = the season minus the year he signed, plus one
 *   next draft    = three years after high school at the earliest, and never one already held
 */

export type CollegeRecruit = {
  athleteId: string | number | null
  name: string
  committedTo: string | null
  year: number
  recruitType?: string | null
}

export type RecruitClassIndex = {
  byId: ReadonlyMap<string, number>
  /** Normalized name | school. Two recruits sharing both are left out. */
  byNameAndSchool: ReadonlyMap<string, number>
}

/** A fifth year and beyond all read as a graduate player. */
const LAST_CLASS_YEAR = 5
/** NFL rule: three years out of high school. */
const YEARS_TO_DRAFT = 3
/** A real roster is roughly a quarter to two fifths freshmen. Above this, the feed is defaulting. */
const MAX_FRESHMAN_SHARE = 0.6

export function recruitClassIndex(recruits: readonly CollegeRecruit[], normalize: (name: string) => string): RecruitClassIndex {
  const byId = new Map<string, number>()
  const byNameAndSchool = new Map<string, number>()
  const clashed = new Set<string>()
  for (const r of recruits) {
    if (!Number.isInteger(r.year)) continue
    // A junior-college signing year is not when he left high school.
    if (/juco|junior/i.test(String(r.recruitType ?? ''))) continue
    const id = String(r.athleteId ?? '').trim()
    // The earliest class wins: a player who reclassified or signed twice left high school the first time.
    if (id) byId.set(id, Math.min(r.year, byId.get(id) ?? r.year))
    const name = normalize(r.name)
    if (!name || !r.committedTo) continue
    const key = `${name}|${r.committedTo}`
    const prior = byNameAndSchool.get(key)
    if (prior != null && prior !== r.year) clashed.add(key)
    byNameAndSchool.set(key, r.year)
  }
  for (const key of clashed) byNameAndSchool.delete(key)
  return { byId, byNameAndSchool }
}

/** Whether a team's roster feed carries real class years, or the same one for nearly everybody. */
export function rosterYearsBelievable(years: readonly (number | null | undefined)[]): boolean {
  const known = years.filter((y): y is number => typeof y === 'number' && Number.isInteger(y) && y >= 1)
  return known.length > 0 && known.filter((y) => y === 1).length / known.length <= MAX_FRESHMAN_SHARE
}

/** Null when nothing on file says: an unknown class is never written down as a freshman. */
export function collegeClassFor(args: {
  player: { id?: string | number | null; normalizedName: string; school: string; feedYear?: number | null }
  index: RecruitClassIndex
  feedBelievable: boolean
  /** The college season the roster is for. */
  season: number
}): { classYear: number | null; draftEligibleYear: number | null } {
  const { player, index, season } = args
  const id = String(player.id ?? '').trim()
  const signed = (id ? index.byId.get(id) : undefined) ?? index.byNameAndSchool.get(`${player.normalizedName}|${player.school}`)
  if (signed != null && signed <= season) {
    return { classYear: Math.min(LAST_CLASS_YEAR, season - signed + 1), draftEligibleYear: Math.max(signed + YEARS_TO_DRAFT, season + 1) }
  }
  const feed = player.feedYear
  if (feed != null && Number.isInteger(feed) && feed >= 1 && (args.feedBelievable || feed > 1)) {
    return { classYear: Math.min(LAST_CLASS_YEAR, feed), draftEligibleYear: season + 1 + Math.max(0, YEARS_TO_DRAFT - feed) }
  }
  return { classYear: null, draftEligibleYear: null }
}

export function classYearLabel(classYear: number | null): string | null {
  return classYear == null ? null : ['FR', 'SO', 'JR', 'SR'][classYear - 1] ?? 'GR'
}
