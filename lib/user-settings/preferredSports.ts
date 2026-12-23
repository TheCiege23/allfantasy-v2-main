import { isLiveSport } from "@/lib/sport-scope"

/**
 * The sports a user follows: upper-cased, unknown ones dropped, duplicates dropped — IN THE ORDER GIVEN.
 *
 * ⚠ ORDER IS DATA. The first sport is the user's default sport: Settings › Preferences writes
 * `[defaultSport, ...theRest]` and reads `preferredSports[0]` back. Both normalizers (the save in
 * UserProfileService and the read in SharedProfileBootstrapService) used to re-sort into the
 * catalog's order, so with NFL and NBA followed, choosing NBA as the default saved without error and
 * came back as NFL — every time. And because the read re-sorted too and patched the row, fixing only
 * the save would have been undone on the next load. That is why there is ONE implementation here.
 *
 * Returns null for "none", which is how the column stores it.
 */
export function normalizePreferredSports(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  const seen = new Set<string>()
  const sports: string[] = []
  for (const entry of value) {
    const sport = String(entry).toUpperCase()
    if (!isLiveSport(sport) || seen.has(sport)) continue
    seen.add(sport)
    sports.push(sport)
  }
  return sports.length > 0 ? sports : null
}
