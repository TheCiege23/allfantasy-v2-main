/**
 * Should a public player page ask search engines to index it? (Work order 2026-12-12 §5.5.)
 *
 * WHY. /players/{slug} resolves for every identity we hold, 14,393 of them on 2026-12-13, and every
 * one was indexable. 10,791 have no team: retired players, practice-squad churn, never-rostered rows.
 * A page with no team, no stats and no projection is a name and a sign-in prompt, and thousands of
 * those is how a whole section gets deprioritised rather than just those pages.
 *
 * THE RULE. Index when the page has at least one thing worth reading: a current team, any season of
 * stats, or a projection. Otherwise `noindex, follow`: the page still works for anyone who lands on
 * it, and its links still count. This matches the sitemap's own filter (team required), so a URL is
 * never submitted in the sitemap and refused by its own robots tag.
 *
 * Unknown means index. If the detail read failed we do not know the page is thin, and dropping a real
 * page from the index on a transient error costs more than keeping a thin one a while longer.
 */
export type PlayerIndexSignals = {
  /** False only when the detail read itself failed. */
  detailLoaded: boolean
  team: string | null | undefined
  hasSeasonStats: boolean
  hasProjection: boolean
}

export function shouldIndexPlayerPage(s: PlayerIndexSignals): boolean {
  if (!s.detailLoaded) return true
  if (s.team && s.team.trim()) return true
  return s.hasSeasonStats || s.hasProjection
}
