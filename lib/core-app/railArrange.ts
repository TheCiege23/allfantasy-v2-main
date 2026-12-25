import { NO_LEAGUE_RANKS, type LeagueListGroup, type LeagueListRank, type LeagueListRanks } from './leagueListRank'
import { leagueSportSections, type LeagueSportSection } from './leagueSports'

/**
 * How the league list is arranged on screen: your favorites pinned on top, the rest by sport, an
 * optional filter, and moving a league up or down. Pure and client-safe, so the rail and its tests
 * share one rule.
 *
 * ⚠ FAVORITES ARE THE ACCOUNT'S EXISTING FAVORITES (leaguePreferences.ts), NOT A NEW "PINNED" LIST.
 * The Home's Favorites scope already reads them; pinning a league in the list and starring it for
 * that scope are one act, so the two can never disagree about which leagues are yours.
 */

/** The section key the favorites block uses. Never a sport key (those are upper-case codes or null). */
export const FAVORITES_SECTION = 'favorites'

/**
 * The section key of the "Needs you" block: every league with something to fix (an empty or ruled-out
 * starter, an offer waiting), above favorites and sports (owner, 2026-12-03). With many leagues the
 * alerts elsewhere stop at the top five; this block shows all of them, so none is out of sight.
 */
export const NEEDS_SECTION = 'needs'

/**
 * The blocks of the playoff order (`leagueListRank.ts`). Lower case, so none can be read as a sport key.
 * Leagues of a sport whose playoffs have not started stay under their sport.
 */
export const RANK_SECTIONS = { hunt: 'hunt', place: 'place', picks: 'picks', keeper: 'keepers', redraft: 'redraft' } as const
export type RankSection = (typeof RANK_SECTIONS)[keyof typeof RANK_SECTIONS]

export type RailFilter = 'all' | 'live' | 'commissioner' | 'needs'
/*
 * The chips drawn. No "Needs action" chip since 2026-12-03 (owner): the "Needs you" block heads the
 * list and already gathers every league that needs you, so a chip for it was a second way to the
 * same rows. 'needs' stays a RailFilter so the counts and passesRailFilter still answer for it.
 */
export const RAIL_FILTERS: readonly RailFilter[] = ['all', 'live', 'commissioner']

/** The list shows filter chips from this many leagues up; below it there is nothing to narrow. */
export const RAIL_FILTER_MIN_LEAGUES = 6

export type RailRowFacts = { live: boolean; commissioner: boolean; needs: boolean }

/**
 * "Needs you" first, then favorites, both in the account's own order, then one section per sport.
 * A league sits in exactly one section: one that needs you leaves its favorites or sport block while
 * it does, and goes back on its own once it is fixed. A hub (a connected group drawn as one card) is
 * never pulled out on its own and stays in its sport.
 *
 * Once a sport's playoffs have started (`ranks`), the list is in playoff order instead — see `playoffSections`.
 */
export function railSections<T extends SectionRow>(
  rows: readonly T[],
  favoriteIds: ReadonlySet<string>,
  needsIds: ReadonlySet<string> = new Set(),
  ranks: LeagueListRanks = NO_LEAGUE_RANKS,
): Array<LeagueSportSection<T>> {
  if (ranks.started.length > 0) return playoffSections(rows, favoriteIds, needsIds, ranks)
  const needs = rows.filter((r) => !r.hub && needsIds.has(r.id))
  const afterNeeds = needs.length ? rows.filter((r) => r.hub || !needsIds.has(r.id)) : [...rows]
  const favorites = afterNeeds.filter((r) => !r.hub && favoriteIds.has(r.id))
  const rest = favorites.length ? afterNeeds.filter((r) => r.hub || !favoriteIds.has(r.id)) : afterNeeds
  const sports = leagueSportSections(rest)
  return [
    ...(needs.length ? [{ key: NEEDS_SECTION, rows: needs }] : []),
    ...(favorites.length ? [{ key: FAVORITES_SECTION, rows: favorites }] : []),
    ...sports,
  ]
}

type SectionRow = { id: string; sport?: string | null; hub?: unknown; exileOf?: string }

const GROUP_ORDER: readonly LeagueListGroup[] = ['hunt', 'season', 'place', 'picks', 'keeper', 'redraft']

/**
 * The playoff order (owner, 2026-12-24): leagues you can still win first, best chance on top, so those
 * lineups are the first ones you see. Then what needs you and your favorites among the rest, the sports
 * still in season, and the leagues that are over for you by what is left in them.
 *
 * ⚠ THE HUNT COMES BEFORE "NEEDS YOU", AND A LEAGUE IN IT STAYS IN IT. Its row still carries its own
 * "Fix lineup" flag; pulling it out would split the title race across two blocks.
 *
 * A connected group takes the place of its best league, and an Exile Island stays under its Survivor league.
 */
function playoffSections<T extends SectionRow>(
  rows: readonly T[],
  favoriteIds: ReadonlySet<string>,
  needsIds: ReadonlySet<string>,
  ranks: LeagueListRanks,
): Array<LeagueSportSection<T>> {
  const before = (a: LeagueListRank, b: LeagueListRank) =>
    GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) || b.score - a.score
  const unranked: LeagueListRank = { group: 'season', score: -Infinity, fact: null }
  const rankOf = (row: T): LeagueListRank => {
    const members = (row.hub as { members?: ReadonlyArray<{ id: string }> } | undefined)?.members ?? [row]
    return members.flatMap((m) => ranks.byLeague[m.id] ?? []).sort(before)[0] ?? unranked
  }
  const present = new Set(rows.map((r) => r.id))
  const isIsland = (r: T) => r.exileOf != null && r.exileOf !== r.id && present.has(r.exileOf)
  const sorted = rows
    .filter((r) => !isIsland(r))
    .map((row) => ({ row, rank: rankOf(row) }))
    .sort((a, b) => before(a.rank, b.rank) || 0)

  const blocks = new Map<string, T[]>()
  const inSeason: T[] = []
  const put = (key: string, units: T[]) => { blocks.set(key, [...(blocks.get(key) ?? []), ...units]) }
  for (const { row, rank } of sorted) {
    const unit = [row, ...rows.filter((r) => isIsland(r) && r.exileOf === row.id)]
    if (rank.group === 'hunt') put(RANK_SECTIONS.hunt, unit)
    else if (!row.hub && needsIds.has(row.id)) put(NEEDS_SECTION, unit)
    else if (!row.hub && favoriteIds.has(row.id)) put(FAVORITES_SECTION, unit)
    else if (rank.group === 'season') inSeason.push(...unit)
    else put(RANK_SECTIONS[rank.group], unit)
  }
  const block = (key: string) => (blocks.has(key) ? [{ key, rows: blocks.get(key)! }] : [])
  return [
    ...block(RANK_SECTIONS.hunt), ...block(NEEDS_SECTION), ...block(FAVORITES_SECTION),
    ...leagueSportSections(inSeason),
    ...block(RANK_SECTIONS.place), ...block(RANK_SECTIONS.picks), ...block(RANK_SECTIONS.keeper), ...block(RANK_SECTIONS.redraft),
  ]
}

/** Does a row pass the filter? A hub card has no single league's facts, so only "all" keeps it. */
export function passesRailFilter(filter: RailFilter, facts: RailRowFacts | null): boolean {
  if (filter === 'all') return true
  if (!facts) return false
  if (filter === 'live') return facts.live
  if (filter === 'commissioner') return facts.commissioner
  return facts.needs
}

export function railFilterCounts(facts: ReadonlyArray<RailRowFacts>): Record<RailFilter, number> {
  return {
    all: facts.length,
    live: facts.filter((f) => f.live).length,
    commissioner: facts.filter((f) => f.commissioner).length,
    needs: facts.filter((f) => f.needs).length,
  }
}

/**
 * The account's whole league order after moving `id` one place up or down WITHIN ITS SECTION — the
 * neighbour it trades places with is the one the reader sees next to it, never a league hidden in
 * another sport. Null when it is already at that end.
 *
 * `fullOrder` is every league id the account plays, in its current order (hidden ones included, so
 * their saved places survive); `sectionIds` is what the reader sees in that section.
 */
export function moveInOrder(
  fullOrder: readonly string[],
  sectionIds: readonly string[],
  id: string,
  direction: -1 | 1,
): string[] | null {
  const at = sectionIds.indexOf(id)
  const neighbour = sectionIds[at + direction]
  if (at < 0 || neighbour == null) return null
  const next = [...fullOrder]
  const a = next.indexOf(id)
  const b = next.indexOf(neighbour)
  if (a < 0 || b < 0) return null
  next[a] = neighbour
  next[b] = id
  return next
}

/** Favorites with `id` added or removed. Added to the end, so earlier favorites keep their places. */
export function toggleFavorite(favorites: readonly string[], id: string): string[] {
  return favorites.includes(id) ? favorites.filter((f) => f !== id) : [...favorites, id]
}

/**
 * The account's whole league order after dragging `id` to `toIndex` WITHIN ITS SECTION, where `toIndex`
 * counts the section's other rows (0 = first). The section's leagues are re-sequenced in the slots
 * they already held in `fullOrder`, so every league outside the section — another sport, a hidden one —
 * keeps its saved place. Null when nothing would change. `moveInOrder` is the one-step case.
 */
export function reorderWithinSection(
  fullOrder: readonly string[],
  sectionIds: readonly string[],
  id: string,
  toIndex: number,
): string[] | null {
  if (!sectionIds.includes(id)) return null
  const seq = sectionIds.filter((x) => x !== id)
  seq.splice(Math.max(0, Math.min(seq.length, Math.trunc(toIndex))), 0, id)
  if (seq.every((x, i) => x === sectionIds[i])) return null
  const slots = sectionIds.map((x) => fullOrder.indexOf(x))
  if (slots.some((pos) => pos < 0)) return null
  slots.sort((a, b) => a - b)
  const next = [...fullOrder]
  slots.forEach((pos, i) => {
    next[pos] = seq[i]
  })
  return next
}

/**
 * The order a swipe walks: the list the swipe opens, top to bottom (audit, 2026-12-03). "Needs you",
 * favorites, then each sport, with hidden leagues already gone from `sections`. A hub (one card for a
 * connected group) stands for every league in it, taken from `leagues` in the account's own order.
 * It used to walk the raw league prop, so "3 / 8" counted hidden leagues, a swipe could land on one,
 * and "next" was not the next row the user had just seen.
 */
export function swipeLeagueOrder<T extends { id: string; hub?: { id: string } | null }>(
  sections: ReadonlyArray<{ rows: readonly T[] }>,
  leagues: readonly T[],
): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const section of sections) {
    for (const row of section.rows) {
      const group = row.hub ? leagues.filter((x) => x.hub?.id === row.hub!.id) : [row]
      for (const x of group) {
        if (seen.has(x.id)) continue
        seen.add(x.id)
        out.push(x)
      }
    }
  }
  return out
}
