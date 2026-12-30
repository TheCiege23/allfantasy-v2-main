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
 * ⚠ A TEAM ALONE STOPPED BEING ENOUGH ONCE THE PAGE ASKED A QUESTION (2026-12-30). A football player well
 * into a season who has never been in an NFL game and is not hurt, with no season totals and no projection,
 * has next to nothing on his page: 424 of 3,069 on 2026-12-30. `nothingToSay` is that check, true
 * only when we looked, and lib/seo/playerSitemap.ts (`withSomethingToSay`) leaves the same players out.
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
  /** We looked, well into the season: he is not hurt, and is with no team this season or has never got into a game. One he sat out does not count. */
  nothingToSay?: boolean
}

export function shouldIndexPlayerPage(s: PlayerIndexSignals): boolean {
  if (!s.detailLoaded) return true
  if (s.hasSeasonStats || s.hasProjection) return true
  return Boolean(s.team && s.team.trim()) && !s.nothingToSay
}
