import type { Metadata } from 'next'

/**
 * What the browser tab says on every /demo page. It has to agree with the banner on the page: the tab
 * read "live sample data" while the demo was frozen on a finished week (seen 2026-12-22).
 *
 *   live     the demo follows its league
 *   frozen   the demo is held on one finished week
 *   unknown  the demo could not be read just now; claim neither
 */
export type DemoTitleState = 'live' | 'frozen' | 'unknown'

export function demoTitleState(view: { frozenWeek?: number | null } | null | undefined): DemoTitleState {
  if (!view) return 'unknown'
  return view.frozenWeek != null ? 'frozen' : 'live'
}

const WHAT_IS_IN_IT =
  'with anonymized teams: standings, matchups, rosters, trades, Chimmy and the trade evaluator. No account needed.'

export function demoMetadata(state: DemoTitleState): Metadata {
  const title =
    state === 'live'
      ? 'Demo league — live sample data · AllFantasy'
      : state === 'frozen'
        ? 'Demo league — sample data from a finished week · AllFantasy'
        : 'Demo league — sample data · AllFantasy'
  const description =
    state === 'live'
      ? `Browse a live AllFantasy league ${WHAT_IS_IN_IT}`
      : state === 'frozen'
        ? `Browse a real AllFantasy league, held on one finished week, ${WHAT_IS_IN_IT}`
        : `Browse a real AllFantasy league ${WHAT_IS_IN_IT}`
  return { title, description, robots: { index: false, follow: false } }
}
