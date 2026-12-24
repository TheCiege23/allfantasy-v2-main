/**
 * Pure helpers for the league tab <-> `?view=` URL sync.
 *
 * Root cause of the Draft/League flicker: the LeagueShell holds `activeTab` in state AND mirrors it
 * to `?view=` in the URL, while a second effect reads `?view=` back into `activeTab`. That is a
 * two-way binding. When a landing effect changes `activeTab` out-of-band, `activeTab` and `?view=`
 * briefly hold each other's values; the two effects then swap them on every render forever
 * (Draft -> League -> Draft -> ...), with a `router.replace` each tick.
 *
 * The fix makes `activeTab` the single source of truth and the URL a one-way mirror: the shell
 * records the `?view=` value it itself wrote, and the URL->tab effect ignores that echo. External
 * navigations / deep-links / back-forward carry a different value and are still honored.
 *
 * Extracted as pure functions so the anti-flicker behavior is unit-testable without rendering the
 * ~2,600-line LeagueShell (matching the repo's `lib/matchup-center/tabTransition` pattern).
 */

/**
 * Should an incoming `?view=` key drive a tab change?
 * - `true`  → it is an external navigation / deep-link (apply it).
 * - `false` → it is the shell's own echo of what it just wrote (ignoring it breaks the oscillation),
 *   or there is no incoming view.
 */
export function shouldApplyIncomingView(
  incomingKey: string | null | undefined,
  lastSyncedView: string | null,
): boolean {
  const key = incomingKey?.trim().toLowerCase() ?? ''
  if (!key) return false
  return key !== lastSyncedView
}

/** A pending external tab must reach React state before the old tab may write the URL. */
export function shouldMirrorActiveView(activeTab: string, pendingIncomingTab: string | null): boolean {
  return pendingIncomingTab == null || activeTab === pendingIncomingTab
}

/** Resolve the public My Team aliases against the current format's actual navigation. */
export function resolveTeamViewTab(preferred: string, availableTabs: ReadonlySet<string>): string {
  if (availableTabs.has(preferred)) return preferred
  return ['team', 'roster', 'squad'].find(tab => availableTabs.has(tab)) ?? preferred
}

/**
 * One screen, the name each sport's tab list gives it (LeagueTabs.tsx). Soccer says Table, Transfers, Fixtures and
 * Squad where the other sports say Standings, Trades, Matchups and Roster, and opens the same screens with them
 * (`nativeScreenFor`). Every link and button is written with the common names.
 */
const SAME_SCREEN_TABS: readonly (readonly string[])[] = [
  ['roster', 'team', 'squad'],
  ['standings', 'table'],
  ['trades', 'transfers'],
  ['matchups', 'matchup', 'fixtures'],
]

/**
 * The tab that opens `wanted`'s screen in this league: `wanted` itself when the league has it, else the name its
 * sport uses. Unchanged when the league has neither (a tab closed or not loaded yet stays closed or pending).
 *
 * 2026-12-24: without it a soccer league's `?view=trades` and `?view=standings` opened the matchup, and its phone
 * bar had no League or Team button at all.
 */
export function resolveSportTab(wanted: string, availableTabs: ReadonlySet<string>): string {
  if (availableTabs.has(wanted)) return wanted
  return SAME_SCREEN_TABS.find(names => names.includes(wanted))?.find(name => availableTabs.has(name)) ?? wanted
}
