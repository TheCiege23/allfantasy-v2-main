/**
 * Which poller owns `router.refresh()` for the screen on display.
 *
 * `/core` has two timers that each re-run the whole route: the shell's own
 * (AfCoreShell, every screen) and the matchup board's (MatchupPulseRefresh). On
 * `/core/matchup` both were mounted, so every period paid for TWO full renders of
 * the same route — each one a read across every claimed team in the portfolio.
 *
 * The board's timer is the better-informed of the two — it knows whether any
 * ranked row can still move (`inPlay`) and guards against a refresh still in
 * flight — so while it is mounted it claims the route and the shell stands down.
 *
 * A counter rather than a flag, so a remount that mounts the new board before
 * unmounting the old one cannot release a claim the new one still holds.
 */
let claims = 0

export function claimRouteRefresh(): () => void {
  claims += 1
  let released = false
  return () => {
    if (released) return
    released = true
    claims -= 1
  }
}

export function routeRefreshClaimed(): boolean {
  return claims > 0
}

/*
 * One change, one rebuild (2026-12-24). Several checks on /core each notice changes and rebuild the whole page: the
 * shell's fingerprint, the trade check, the automatic lineup sync. Coming back to a tab asks the first two at the
 * same moment, so one new trade started two identical rebuilds — measured on production, 67 s each, side by side.
 *
 * A check notes when it ASKED. A rebuild that started after that reads the database later than the check did, so it
 * already carries whatever the check found.
 */
let rebuildStartedAt = Number.NEGATIVE_INFINITY

export function noteRouteRebuild(): void {
  rebuildStartedAt = Date.now()
}

/** True when a rebuild started at or after `askedAt`. A start in the future is a clock that moved back, not a rebuild. */
export function routeRebuiltSince(askedAt: number): boolean {
  return rebuildStartedAt >= askedAt && rebuildStartedAt <= Date.now()
}
