import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'
import { normalizeTeamAbbr } from '@/lib/player-identity/playerIdentityResolution'

/**
 * Order the landing player check's suggestions so the first one is a player we can actually answer for.
 *
 * Measured on production 2026-12-03: typing "lebron" listed two college football players ABOVE LeBron
 * James, and LeBron twice. `/api/players/search` sorts by name, and "Jordan-Lebron Downey" sorts first.
 * A guest who takes the top row then gets "NCAAF teams don't publish injury reports", the weakest
 * answer the box has, on the one screen meant to show what AllFantasy knows.
 *
 * 1. Sports with an injury source first (`coveredSports`, from `injuryCoverageFor` on the server).
 * 2. Then the closer name: starts with what was typed, then a word that does, then anything else.
 * 3. Otherwise the API's own order, unchanged.
 *
 * ⚠ ONE ROW PER PERSON, AND WHY NAME IS SAFE HERE WHEN IT IS NOT IN THE SEARCH API.
 * The API keeps a row per provider (TheSportsDB and Sleeper both carry LeBron) and refuses to merge by
 * name, because same-name players can be different people. Here the merge is narrower:
 * - NEVER for NFL. Every NFL row carries a Sleeper id and the API already folded each person to one
 *   row, so two NFL rows with one name ARE two people (QB Josh Allen and LB Josh Allen).
 * - Only rows from DIFFERENT providers. Two same-name rows from one provider are two people.
 * - Never when the two rows name different teams written the same way (two codes, or two full names).
 *   Those are two people, and `/api/players/status` answers each one separately: it matches the
 *   injury report by name AND team and position (`resolveInjuryFacts`), so hiding one would hide a
 *   different answer. (This line used to say the status matched by name alone, so merging could never
 *   change an answer. That was wrong, and it is how two namesakes on different teams became one row.)
 *   A code against a full name ("LAL" against "Los Angeles Lakers") cannot be compared without a
 *   team table this sport does not have, so those still merge, as they did.
 */
export type GuestSuggestion = {
  id: string
  name: string
  sport: string
  position: string | null
  team: string | null
  source?: string | null
}

export const GUEST_SUGGESTION_LIMIT = 6

/** Both teams written the same way (both short codes, or both full names), and still different. */
function teamsDisagree(a: string | null, b: string | null, sport: string): boolean {
  const ta = normalizeTeamAbbr(a, sport)
  const tb = normalizeTeamAbbr(b, sport)
  if (!ta || !tb) return false
  const isCode = (t: string) => /^[A-Z0-9]{2,4}$/.test(t)
  if (isCode(ta) !== isCode(tb)) return false
  return ta !== tb
}

export function rankGuestSuggestions<T extends GuestSuggestion>(
  rows: readonly T[],
  term: string,
  coveredSports: readonly string[],
  limit = GUEST_SUGGESTION_LIMIT,
): T[] {
  const covered = new Set(coveredSports.map((s) => s.toUpperCase()))
  const q = normalizeMatchName(term)

  const kept: T[] = []
  for (const row of rows) {
    const sport = String(row.sport ?? '').toUpperCase()
    const name = normalizeMatchName(row.name)
    const sameRow = kept.some(
      (k) =>
        sport !== 'NFL' &&
        String(k.sport ?? '').toUpperCase() === sport &&
        normalizeMatchName(k.name) === name &&
        Boolean(row.source) &&
        Boolean(k.source) &&
        k.source !== row.source &&
        !teamsDisagree(k.team, row.team, sport),
    )
    if (!sameRow) kept.push(row)
  }

  const closeness = (name: string): number => {
    const n = normalizeMatchName(name)
    if (!q) return 2
    if (n.startsWith(q)) return 0
    if (n.split(' ').some((word) => word.startsWith(q))) return 1
    return 2
  }

  return kept
    .map((row, index) => ({
      row,
      index,
      covered: covered.has(String(row.sport ?? '').toUpperCase()) ? 0 : 1,
      close: closeness(row.name),
    }))
    .sort((a, b) => a.covered - b.covered || a.close - b.close || a.index - b.index)
    .slice(0, limit)
    .map((r) => r.row)
}
